"use strict";
/* playback.js - draws each frame (video, then subtitles, then watermark), keeps the hidden
 * <video>/<audio> elements synced to the playhead, and runs the play/pause loop. */

let previewSeekVersion = 0;

async function syncPreviewFrame(time) {
  const version = ++previewSeekVersion;
  const active = getActiveAt(time);
  const activeSet = new Set(active);
  state.clips.forEach(clip => { if (!activeSet.has(clip)) clip.video.pause(); });

  // A paused seek must move the hidden source videos too. Drawing immediately
  // after assigning currentTime can show the previous decoded frame, so wait
  // for each active source to finish seeking before repainting the canvas.
  const waits = active.map(clip => new Promise(resolve => {
    const video = clip.video;
    video.pause();
    if (video.readyState < 1) {
      video.addEventListener("loadedmetadata", () => resolve(), { once: true });
      return;
    }
    const target = Math.max(0, Math.min(video.duration || Infinity, clip.sourceStart + clipLocalTime(clip, time)));
    if (Math.abs(video.currentTime - target) < 0.015 && video.readyState >= 2) { resolve(); return; }
    let finished = false;
    const done = () => { if (finished) return; finished = true; video.removeEventListener("seeked", done); resolve(); };
    video.addEventListener("seeked", done, { once: true });
    try { video.currentTime = target; } catch { done(); }
    // Some browsers omit `seeked` when the requested frame is already cached.
    setTimeout(done, 1200);
  }));
  await Promise.all(waits);
  if (version === previewSeekVersion && !state.playing) drawFrame(time);
}

function drawFrame(time) {
  const w = els.canvas.width, h = els.canvas.height;
  ctx.fillStyle = "#000"; ctx.fillRect(0, 0, w, h);
  const active = getActiveAt(time);
  let weights = active.map(() => 1);
  if (active.length === 2) {
    const incoming = active[1], blendLen = overlapOf(active[0], incoming);
    const p = blendLen > 0 ? Math.max(0, Math.min(1, (time - incoming.timelineStart) / blendLen)) : 1;
    weights = [1 - p, p];
  }
  active.forEach((clip, i) => {
    const video = clip.video;
    if (video.readyState < 2) return;
    const weight = (weights[i] ?? 1) * endFade(clip, time);
    if (weight <= 0) return;
    const vw = video.videoWidth, vh = video.videoHeight;
    if (!vw || !vh) return;
    const scale = Math.min(w / vw, h / vh), dw = vw * scale, dh = vh * scale;
    ctx.save(); ctx.globalAlpha = weight;
    ctx.drawImage(video, (w - dw) / 2, (h - dh) / 2, dw, dh); ctx.restore();
  });
  drawTexts(ctx, time);   // subtitle.js
  drawOverlays(ctx);      // watermark.js — always on top, every frame
}

function setAudioGains(active, time) {
  const now = state.audioContext?.currentTime || 0;
  let weights = active.map(() => 1);
  if (active.length === 2) {
    const incoming = active[1], blendLen = overlapOf(active[0], incoming);
    const p = blendLen > 0 ? Math.max(0, Math.min(1, (time - incoming.timelineStart) / blendLen)) : 1;
    weights = [1 - p, p];
  }
  state.clips.forEach(c => {
    if (!c.gain) return;
    const i = active.indexOf(c);
    const gain = i >= 0 ? (weights[i] ?? 1) * endFade(c, time) : 0;
    try { c.gain.gain.setTargetAtTime(gain, now, .025); } catch {}
  });
}

async function syncPlaybackAt(time) {
  const active = getActiveAt(time);
  active.forEach(clip => {
    const target = clip.sourceStart + clipLocalTime(clip, time);
    if (Math.abs(clip.video.currentTime - target) > .18 && clip.video.readyState >= 1) {
      try { clip.video.currentTime = Math.min(target, Math.max(0, clip.sourceEnd - .02)); } catch {}
    }
    if (state.playing) clip.video.play().catch(() => {});
  });
  state.clips.filter(c => !active.includes(c)).forEach(c => c.video.pause());
  setAudioGains(active, time);
  syncMusicPlayback(time);   // music.js
  syncTTSPlayback(time);     // tts.js
}

function tick(now) {
  if (!state.playing) return;
  const dt = Math.min(.1, Math.max(0, (now - state.lastTick) / 1000));
  state.lastTick = now;
  state.playhead += dt;
  const max = totalDuration();
  if (state.playhead >= max) { state.playhead = max; pause(); }
  updatePlayhead();
  syncPlaybackAt(state.playhead);
  drawFrame(state.playhead);
  if (state.exporting) updateExportProgress();   // export.js
  if (state.playing) state.raf = requestAnimationFrame(tick);
}

async function play() {
  if (!state.clips.length && !state.music.length && !state.texts.length) { showToast("Add a video, music or text to the timeline first."); return; }
  if (state.playhead >= totalDuration() - .01) state.playhead = 0;
  state.playing = true; state.lastTick = performance.now();
  els.playBtn.textContent = "Ⅱ"; els.playBtn.title = "Pause";
  if (state.audioContext?.state === "suspended") await state.audioContext.resume();
  await syncPlaybackAt(state.playhead);
  state.raf = requestAnimationFrame(tick);
}

function pause() {
  state.playing = false; cancelAnimationFrame(state.raf);
  state.clips.forEach(c => c.video.pause());
  pauseMusic();   // music.js
  pauseTTS();     // tts.js
  els.playBtn.textContent = "▶"; els.playBtn.title = "Play";
  setAudioGains([], state.playhead);
  drawFrame(state.playhead);
}

function togglePlay() { state.playing ? pause() : play(); }

function initPlayback() {
  els.playBtn.addEventListener("click", togglePlay);
}
