"use strict";
/* music.js - music tracks: add (by dropping an audio file), trim, delete, timeline lane and playback sync.
 * Each track fades out over its last MUSIC_FADE_OUT seconds and never exceeds MUSIC_MAX_VOLUME (app.js). */

// Route a music <audio> element through the shared AudioContext (preview + export).
function setupMusicAudio(m) {
  try {
    if (!ensureAudioContext()) return;
    m.sourceNode = state.audioContext.createMediaElementSource(m.audio);
    m.gainNode = state.audioContext.createGain();
    m.sourceNode.connect(m.gainNode);
    m.gainNode.connect(state.audioContext.destination);
    m.gainNode.connect(state.audioDestination);
  } catch (err) { console.warn("Music audio graph", err); }
}

function addMusicFile(file) {
  const src = URL.createObjectURL(file);
  const a = new Audio(src); a.preload = "metadata";
  a.onloadedmetadata = () => {
    const m = { id: uid(), name: file.name, src, audio: a, sourceStart: 0, sourceEnd: a.duration, timelineStart: state.playhead, duration: a.duration };
    state.music.push(m); setupMusicAudio(m);
    els.previewEmpty.classList.add("hidden"); renderTimeline(); drawFrame(state.playhead);
  };
  a.onerror = () => showToast("Audio file could not be loaded.");
}

// Smart music: trims or loops the track to exactly match the video length.
// If music > video: trim to video length (fade-out handles the end).
// If music < video: loop it, overlapping each repetition by MUSIC_FADE_OUT seconds
//   so the fade-out of one copy overlaps the fade-in of the next.
function addMusicFileSmart(file) {
  const src = URL.createObjectURL(file);
  const a = new Audio(src); a.preload = "metadata";
  a.onerror = () => showToast("Audio file could not be loaded.");
  a.onloadedmetadata = () => {
    const videoLen = totalDuration();
    const trackLen = a.duration;

    if (videoLen <= 0) {
      // No video yet — just add normally at the playhead.
      const m = { id: uid(), name: file.name, src, audio: a, sourceStart: 0, sourceEnd: trackLen, timelineStart: 0, duration: trackLen };
      state.music.push(m); setupMusicAudio(m);
      els.previewEmpty.classList.add("hidden"); renderTimeline(); drawFrame(state.playhead);
      showToast("Music added (no video to fit yet).");
      return;
    }

    if (trackLen >= videoLen) {
      // Music is longer than the video — trim to video length.
      const audio = new Audio(src); audio.preload = "metadata";
      const m = { id: uid(), name: file.name, src, audio, sourceStart: 0, sourceEnd: videoLen, timelineStart: 0, duration: videoLen };
      state.music.push(m); setupMusicAudio(m);
      showToast(`Music trimmed to ${videoLen.toFixed(1)}s to match video.`);
    } else {
      // Music is shorter than the video — loop with crossfade overlap.
      const overlap = Math.min(MUSIC_FADE_OUT, trackLen * 0.5); // overlap = fade zone
      const step    = trackLen - overlap;                        // each copy starts `step` after the last
      let   cursor  = 0;
      let   count   = 0;
      while (cursor < videoLen) {
        const clipEnd = Math.min(trackLen, videoLen - cursor + overlap);
        const audio   = new Audio(src); audio.preload = "auto";
        const m = {
          id: uid(),
          name: count === 0 ? file.name : `${file.name} (${count + 1})`,
          src, audio,
          sourceStart: 0, sourceEnd: clipEnd,
          timelineStart: cursor,
          duration: Math.min(clipEnd, videoLen - cursor)
        };
        state.music.push(m); setupMusicAudio(m);
        cursor += step; count++;
        if (count > 50) break; // safety cap
      }
      showToast(`Music looped ×${count} to fill ${videoLen.toFixed(1)}s.`);
    }

    els.previewEmpty.classList.add("hidden"); renderTimeline(); drawFrame(state.playhead);
  };
}

function trimMusic(event, m, edge) {
  event.preventDefault(); event.stopPropagation(); pause();
  const sx = event.clientX, os = m.sourceStart, oe = m.sourceEnd;
  const move = e => {
    const d = (e.clientX - sx) / state.pxPerSecond;
    if (edge === "start") m.sourceStart = Math.max(0, Math.min(oe - .1, os + d));
    else m.sourceEnd = Math.max(os + .1, oe + d);
    m.duration = m.sourceEnd - m.sourceStart;
    m.timelineStart = edge === "start" ? Math.max(0, m.timelineStart + d) : m.timelineStart;
    renderTimeline();
  };
  const up = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); };
  window.addEventListener("pointermove", move); window.addEventListener("pointerup", up);
}

function selectMusic(id) {
  state.selectedMusicId = id; state.selectedClipId = null; state.selectedIds = new Set(); state.selectedTextId = null;
  renderTimeline(); updateSettings();
}

function deleteMusic() {
  const m = state.music.find(x => state.selectedMusicId === x.id); if (!m) return;
  m.audio.pause(); state.music = state.music.filter(x => x !== m); state.selectedMusicId = null;
  if (!state.clips.length && !state.music.length && !state.texts.length) els.previewEmpty.classList.remove("hidden");
  seek(Math.min(state.playhead, totalDuration())); renderTimeline(); updateSettings();
  showToast("Music removed.");
}

// ---------------------------------------------------------------------------
// Timeline lane + playback
// ---------------------------------------------------------------------------

function renderMusicBlocks() {
  els.musicClips.innerHTML = "";
  state.music.forEach(m => {
    const b = document.createElement("div"); b.className = "music-block" + (m.id === state.selectedMusicId ? " selected" : "");
    b.style.left = `${m.timelineStart * state.pxPerSecond}px`; b.style.width = `${Math.max(24, m.duration * state.pxPerSecond)}px`;
    b.textContent = m.name; b.title = m.name;
    b.addEventListener("click", e => { if (e.target.classList.contains("trim-handle")) return; selectMusic(m.id); });
    const l = document.createElement("div"), r = document.createElement("div");
    l.className = "trim-handle left"; r.className = "trim-handle right"; b.append(l, r);
    l.addEventListener("pointerdown", e => trimMusic(e, m, "start"));
    r.addEventListener("pointerdown", e => trimMusic(e, m, "end"));
    b.addEventListener("pointerdown", e => {
      if (e.target.classList.contains("trim-handle") || e.button !== 0) return;
      const sx = e.clientX, old = m.timelineStart;
      const move = ev => { m.timelineStart = Math.max(0, old + (ev.clientX - sx) / state.pxPerSecond); renderTimeline(); };
      const up = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); };
      window.addEventListener("pointermove", move); window.addEventListener("pointerup", up);
    });
    els.musicClips.append(b);
  });
}

// Called every frame from syncPlaybackAt() in playback.js.
function syncMusicPlayback(time) {
  state.music.forEach(m => {
    const inside = time >= m.timelineStart && time < m.timelineStart + m.duration;
    if (inside && state.playing) {
      const local = time - m.timelineStart;
      const sourceT = m.sourceStart + local;
      if (Math.abs(m.audio.currentTime - sourceT) > .25) try { m.audio.currentTime = sourceT; } catch {}
      m.audio.play().catch(() => {});
      const remaining = m.duration - local;
      const gain = MUSIC_MAX_VOLUME * Math.max(0, Math.min(1, remaining / Math.min(MUSIC_FADE_OUT, m.duration)));
      if (m.gainNode) m.gainNode.gain.setTargetAtTime(gain, state.audioContext.currentTime, .025);
      else m.audio.volume = Math.max(0, Math.min(1, gain));
    } else {
      m.audio.pause();
      if (m.gainNode) m.gainNode.gain.setTargetAtTime(0, state.audioContext.currentTime, .025);
      else m.audio.volume = 1;
    }
  });
}

function pauseMusic() { state.music.forEach(m => { m.audio.pause(); m.audio.volume = 1; }); }
