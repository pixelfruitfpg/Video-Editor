"use strict";
/* tts.js - text-to-speech track: generates speech through server.py (Kokoro), puts it on the TTS lane,
 * fits the text block to the speech, and handles dropped .wav files and TTS playback sync. */

// Route a TTS <audio> element through the shared AudioContext so it is heard
// in preview and captured in the export. Starts at `initialGain`.
function connectTTSAudio(item, initialGain) {
  try {
    if (ensureAudioContext()) {
      item.sourceNode = state.audioContext.createMediaElementSource(item.audio);
      item.gainNode = state.audioContext.createGain();
      item.sourceNode.connect(item.gainNode);
      item.gainNode.connect(state.audioContext.destination);
      item.gainNode.connect(state.audioDestination);
      item.gainNode.gain.value = initialGain;
    }
  } catch (err) { console.warn("TTS audio graph", err); }
}

// A .wav dropped/imported by the user goes straight onto the TTS lane.
function addTTSFile(file) {
  const url = URL.createObjectURL(file), audio = new Audio(url); audio.preload = "metadata";
  audio.onloadedmetadata = () => {
    const t = { id: uid(), name: file.name, audio, src: url, sourceStart: 0, sourceEnd: audio.duration, timelineStart: state.playhead, duration: audio.duration, gainNode: null };
    state.tts.push(t);
    connectTTSAudio(t, 0);
    renderTimeline(); drawFrame(state.playhead); showToast(`${file.name} added to the TTS track.`);
  };
  audio.onerror = () => showToast(`Could not load ${file.name}.`);
}

// Speech generated for a text block. Replaces that text's previous TTS clip, if any.
function attachGeneratedTTS(textItem, audioSrc, durationSec) {
  if (textItem.ttsId) {
    const prevIdx = state.tts.findIndex(item => item.id === textItem.ttsId);
    if (prevIdx >= 0) {
      const [prev] = state.tts.splice(prevIdx, 1);
      prev.audio?.pause();
    }
  }
  const audio = new Audio(audioSrc);
  audio.preload = "auto";
  const ttsItem = {
    id: uid(), textId: textItem.id, name: textItem.content.trim() || "TTS clip",
    audio, src: audioSrc, sourceStart: 0, sourceEnd: durationSec,
    timelineStart: textItem.timelineStart, duration: durationSec,
    gainNode: null, sourceNode: null
  };
  textItem.ttsId = ttsItem.id;
  state.tts.push(ttsItem);
  connectTTSAudio(ttsItem, 1);
}

async function generateTTSForSelectedText() {
  const t = selectedText();
  if (!t) { showToast("Select a text block first."); return; }
  const content = t.content.trim();
  if (!content) { showToast("Write some text before generating TTS."); return; }

  const btn = els.generateTtsBtn;
  const original = btn?.textContent || "Generate TTS & Fit Text";
  if (btn) { btn.disabled = true; btn.textContent = "Generating speech · 0%"; }
  showToast("Generating speech… 0%");
  try {
    const startRes = await fetch("/api/tts/start", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: content, voice: "am_adam", speed: 1.0 })
    });
    if (!startRes.ok) throw new Error(await startRes.text());
    const { job_id } = await startRes.json();
    let data;
    while (true) {
      const statusRes = await fetch(`/api/tts/status/${job_id}`);
      if (!statusRes.ok) throw new Error(`TTS status request failed (${statusRes.status})`);
      const status = await statusRes.json();
      const pct = Math.max(0, Math.min(99, Math.round(status.progress || 0)));
      if (btn) btn.textContent = `Generating speech · ${pct}%`;
      if (status.state === "error") throw new Error(status.error || "Speech generation failed");
      if (status.state === "done") { data = status.result; break; }
      await new Promise(resolve => setTimeout(resolve, 350));
    }
    const audioDuration = Number(data.duration);
    if (!Number.isFinite(audioDuration) || audioDuration <= 0) throw new Error("Invalid audio duration returned.");

    // Stretch the text to match the speech, but never into the next text block.
    const end0 = t.timelineStart + t.duration;
    const nextStart = state.texts.filter(o => o !== t)
      .reduce((m, o) => o.timelineStart >= end0 - 1e-6 ? Math.min(m, o.timelineStart) : m, Infinity);
    const maxAllowed = Number.isFinite(nextStart) ? Math.max(TEXT_MIN_DURATION, nextStart - t.timelineStart) : audioDuration;
    const stretchedDuration = Math.max(TEXT_MIN_DURATION, Math.min(maxAllowed, audioDuration));
    t.duration = stretchedDuration;
    attachGeneratedTTS(t, `data:audio/wav;base64,${data.audio_base64}`, audioDuration);
    els.previewEmpty.classList.add("hidden");
    seek(t.timelineStart);   // park playhead at the start of the text so you hear it immediately
    renderTimeline(); updateTextMeta(); drawFrame(state.playhead);
    showToast(stretchedDuration < audioDuration - 0.01
      ? `TTS generated (${audioDuration.toFixed(2)}s); text capped at ${stretchedDuration.toFixed(2)}s by next text.`
      : `TTS generated and text stretched to ${stretchedDuration.toFixed(2)}s.`);
  } catch (err) {
    console.error("TTS generation failed:", err);
    showToast("TTS failed. Check terminal for details.");
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = original; }
  }
}

// ---------------------------------------------------------------------------
// Timeline lane + playback
// ---------------------------------------------------------------------------

function renderTTSBlocks() {
  const ttsLane = $("#ttsClips");
  if (!ttsLane) return;
  ttsLane.innerHTML = "";
  state.tts.forEach(t => {
    const b = document.createElement("div"); b.className = "tts-block"; b.style.left = `${t.timelineStart * state.pxPerSecond}px`; b.style.width = `${Math.max(24, t.duration * state.pxPerSecond)}px`; b.textContent = t.name; b.title = `${t.name} · ${t.duration.toFixed(2)}s`;
    b.addEventListener("pointerdown", e => {
      if (e.button !== 0) return; e.preventDefault(); pause(); const sx = e.clientX, old = t.timelineStart;
      const move = ev => { t.timelineStart = Math.max(0, old + (ev.clientX - sx) / state.pxPerSecond); renderTimeline(); };
      const up = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); };
      window.addEventListener("pointermove", move); window.addEventListener("pointerup", up);
    });
    ttsLane.append(b);
  });
}

// Called every frame from syncPlaybackAt() in playback.js.
function syncTTSPlayback(time) {
  state.tts.forEach(t => {
    const inside = time >= t.timelineStart && time < t.timelineStart + t.duration;
    if (inside && state.playing) {
      const local = time - t.timelineStart;
      const sourceT = t.sourceStart + local;
      if (Math.abs(t.audio.currentTime - sourceT) > .2) try { t.audio.currentTime = sourceT; } catch {}
      t.audio.play().catch(() => {});
      if (t.gainNode) t.gainNode.gain.setTargetAtTime(1, state.audioContext.currentTime, .02);
    } else {
      t.audio.pause();
      if (t.gainNode) t.gainNode.gain.setTargetAtTime(0, state.audioContext.currentTime, .02);
    }
  });
}

function pauseTTS() { state.tts.forEach(t => t.audio.pause()); }

function initTTS() {
  els.generateTtsBtn?.addEventListener("click", generateTTSForSelectedText);
}
