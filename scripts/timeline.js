"use strict";
/* timeline.js - ruler, video blocks, playhead, seeking, timeline auto-scroll. */

function totalDuration() {
  const videoDuration = layoutClips();
  const musicDuration = state.music.reduce((end, m) => Math.max(end, m.timelineStart + m.duration), 0);
  const textDuration  = state.texts.reduce((end, t) => Math.max(end, t.timelineStart + t.duration), 0);
  const ttsDuration   = state.tts.reduce((end, t) => Math.max(end, t.timelineStart + t.duration), 0);
  return Math.max(videoDuration, musicDuration, textDuration, ttsDuration);
}

function renderTimeline() {
  const duration = totalDuration();
  const width = Math.max(700, (duration + 5) * state.pxPerSecond);
  els.timelineCanvas.style.width = `${LABEL_W + width}px`;
  els.timelineCanvas.style.setProperty("--pps", `${state.pxPerSecond}px`);
  els.timelineClips.style.width = `${width}px`;
  els.trackArea.style.width     = `${width}px`;
  els.timelineRuler.style.width = `${width}px`;

  renderRuler(duration);
  els.timelineClips.innerHTML = "";
  renderMusicBlocks();
  renderTTSBlocks();
  renderTextBlocks();
  renderVideoBlocks();

  els.totalTime.textContent = formatTime(duration);
  updatePlayhead();
}

function renderRuler(duration) {
  els.timelineRuler.innerHTML = "";
  const step = duration > 180 ? 30 : duration > 60 ? 10 : 5;
  for (let t = 0; t <= Math.max(duration, 5) + step; t += step) {
    const mark = document.createElement("span");
    mark.className = "ruler-mark";
    mark.style.left = `${t * state.pxPerSecond}px`;
    mark.textContent = `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`;
    els.timelineRuler.append(mark);
  }
}

function renderVideoBlocks() {
  state.clips.forEach(clip => {
    const block = document.createElement("div");
    block.className = "clip-block" + (state.selectedIds.has(clip.id) ? " selected" : "");
    block.dataset.id = clip.id;
    block.style.left  = `${clip.timelineStart * state.pxPerSecond}px`;
    block.style.width = `${Math.max(12, durationOf(clip) * state.pxPerSecond)}px`;
    block.draggable = true;
    block.title = clip.name;
    if (clip.transition === "mix") {
      const chip = document.createElement("span"); chip.className = "mix-chip"; chip.textContent = "MIX"; block.append(chip);
    }
    const left = document.createElement("div"); left.className = "trim-handle left";
    const right = document.createElement("div"); right.className = "trim-handle right";
    block.append(left, right);
    block.addEventListener("click", e => { if (e.target.classList.contains("trim-handle")) return; setSelected(clip.id, e); });
    left.addEventListener("pointerdown",  e => startTrim(e, clip, "start"));
    right.addEventListener("pointerdown", e => startTrim(e, clip, "end"));
    block.addEventListener("dragstart", e => { e.dataTransfer.setData("text/plain", clip.id); block.classList.add("dragging"); });
    block.addEventListener("dragend",   () => block.classList.remove("dragging"));
    block.addEventListener("dragover",  e => e.preventDefault());
    block.addEventListener("drop", e => {
      e.preventDefault();
      const from = state.clips.findIndex(c => c.id === e.dataTransfer.getData("text/plain"));
      const to   = state.clips.indexOf(clip);
      if (from >= 0 && from !== to) { const [moved] = state.clips.splice(from, 1); state.clips.splice(to, 0, moved); layoutClips(); renderTimeline(); showToast("Clips reordered."); }
    });
    els.timelineClips.append(block);
  });
}

// ---------------------------------------------------------------------------
// Playhead + seeking
// ---------------------------------------------------------------------------

function updatePlayhead() {
  const x = state.playhead * state.pxPerSecond;
  els.playhead.style.left = `${x}px`;
  els.currentTime.textContent = formatTime(state.playhead);
  if (state.playing) keepPlayheadCentered(x);
}

// While playing: keep the playhead pinned to the center of the visible area
// by scrolling the timeline under it rather than letting it walk off-screen.
function keepPlayheadCentered(x) {
  const scroll = els.timelineScroll;
  if (!scroll) return;
  const center = scroll.clientWidth / 2;
  // Only start scrolling once the playhead would go past the center point.
  const target = x - center;
  if (target > 0) scroll.scrollLeft = target;
}

function seek(time) {
  const max = totalDuration();
  state.playhead = Math.max(0, Math.min(max, time));
  updatePlayhead();
  if (state.playing) syncPlaybackAt(state.playhead);
  else syncPreviewFrame(state.playhead);
}

function seekFromPointer(event) {
  const rect = els.trackArea.getBoundingClientRect();
  seek((event.clientX - rect.left) / state.pxPerSecond);
}

function startScrub(e) {
  seekFromPointer(e);
  const move = ev => seekFromPointer(ev);
  const up   = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup",   up);
}

function initTimeline() {
  els.trackArea.addEventListener("pointerdown", e => {
    if (e.target.closest(".clip-block, .music-block, .text-block, .playhead")) return;
    startScrub(e);
  });
  els.playhead.addEventListener("pointerdown", e => {
    e.preventDefault(); pause();
    const move = ev => seekFromPointer(ev);
    const up   = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup",   up);
  });
  els.timelineRuler.addEventListener("pointerdown", startScrub);
}
