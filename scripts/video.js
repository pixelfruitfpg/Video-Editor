"use strict";
/* video.js - video clips: layout, import, selection, trim, split, delete, end fade-out. */

// ---------------------------------------------------------------------------
// Clip model
// ---------------------------------------------------------------------------

function durationOf(clip) { return Math.max(0, clip.sourceEnd - clip.sourceStart); }

// Mix transition: two adjacent clips share a 0.5s overlap where both play simultaneously.
function overlapOf(clip, next) {
  return next && next.transition === "mix" ? Math.min(0.5, durationOf(clip), durationOf(next)) : 0;
}

function layoutClips() {
  let cursor = 0;
  state.clips.forEach((clip, i) => {
    clip.timelineStart = cursor;
    cursor += durationOf(clip) - overlapOf(clip, state.clips[i + 1]);
  });
  return state.clips.length ? state.clips[state.clips.length - 1].timelineStart + durationOf(state.clips[state.clips.length - 1]) : 0;
}

function selectedClip() { return state.clips.find(c => c.id === state.selectedClipId) || null; }
function selectedClips() { return state.clips.filter(c => state.selectedIds.has(c.id)); }
function mediaForClip(clip) { return state.media.find(m => m.id === clip.mediaId); }

function getActiveAt(time) {
  // During a mix overlap both the outgoing and incoming clip are active.
  for (let i = 1; i < state.clips.length; i++) {
    const incoming = state.clips[i], outgoing = state.clips[i - 1];
    const blendLen = overlapOf(outgoing, incoming);
    if (blendLen > 0 && time >= incoming.timelineStart && time < incoming.timelineStart + blendLen)
      return [outgoing, incoming];
  }
  return state.clips.filter(c => time >= c.timelineStart - .0001 && time < c.timelineStart + durationOf(c) - .0001);
}

function clipLocalTime(clip, time) {
  return Math.max(0, Math.min(durationOf(clip), time - clip.timelineStart));
}

// The last clip on the timeline fades out (picture and sound) over its final 0.5s.
function endFade(clip, time) {
  if (clip !== state.clips[state.clips.length - 1]) return 1;
  const len = Math.min(VIDEO_FADE_OUT, durationOf(clip)); if (len <= 0) return 1;
  return Math.max(0, Math.min(1, (clip.timelineStart + durationOf(clip) - time) / len));
}

// ---------------------------------------------------------------------------
// Importing
// ---------------------------------------------------------------------------

function makeVideo(url, name) {
  const video = document.createElement("video");
  video.src = url; video.preload = "auto"; video.playsInline = true; video.muted = false;
  video.crossOrigin = "anonymous"; video.style.display = "none";
  document.body.appendChild(video);
  video.addEventListener("error", () => showToast(`Could not decode ${name || "video"}.`));
  return video;
}

// Every video file becomes its own clip, added to the end of the timeline in the order picked.
function addMedia(file) {
  return new Promise(resolve => {
    if (!file.type.startsWith("video/")) { showToast(`${file.name} is not a supported video file.`); resolve(); return; }
    const url = URL.createObjectURL(file); state.objectUrls.add(url);
    const video = makeVideo(url, file.name);
    const item = { id: uid(), name: file.name, file, url, video, duration: 0, width: 0, height: 0, ready: false };
    state.media.push(item);
    video.addEventListener("loadedmetadata", () => {
      if (!Number.isFinite(video.duration) || video.duration <= 0) { showToast(`Could not read duration for ${file.name}.`); resolve(); return; }
      item.duration = video.duration; item.width = video.videoWidth; item.height = video.videoHeight; item.ready = true;
      addClip(item); resolve();
    }, { once: true });
    video.addEventListener("error", () => resolve(), { once: true });
  });
}

// Route each clip's sound through the shared AudioContext so it can be mixed and recorded on export.
function ensureAudioGraph(clip) {
  if (!ensureAudioContext()) return;
  if (!clip.audioSource) {
    try {
      clip.audioSource = state.audioContext.createMediaElementSource(clip.video);
      clip.gain = state.audioContext.createGain();
      clip.audioSource.connect(clip.gain);
      clip.gain.connect(state.audioContext.destination);
      clip.gain.connect(state.audioDestination);
    } catch (error) { console.warn("Audio graph unavailable", error); }
  }
}

function addClip(media) {
  if (!media.ready) { showToast("Wait for the video metadata to load."); return; }
  const clip = {
    id: uid(), mediaId: media.id, name: media.name, url: media.url,
    sourceStart: 0, sourceEnd: media.duration, transition: "none", transitionDuration: 0.5,
    video: makeVideo(media.url, media.name), audioSource: null, gain: null, timelineStart: 0
  };
  state.clips.push(clip); ensureAudioGraph(clip);
  state.selectedIds = new Set([clip.id]); state.selectedClipId = clip.id; state.selectedTextId = null; state.selectedMusicId = null;
  layoutClips(); renderTimeline(); updateSettings();
  els.previewEmpty.classList.add("hidden"); drawFrame(state.playhead);
  showToast("Video loaded.");
}

// ---------------------------------------------------------------------------
// Selection
// ---------------------------------------------------------------------------

// Click selects one clip, Ctrl/Cmd+click toggles, Shift+click selects a range.
function setSelected(id, event) {
  const toggle = event && (event.ctrlKey || event.metaKey), range = event && event.shiftKey;
  if (range && state.selectedClipId) {
    const a = state.clips.findIndex(c => c.id === state.selectedClipId), b = state.clips.findIndex(c => c.id === id);
    if (a >= 0 && b >= 0) state.selectedIds = new Set(state.clips.slice(Math.min(a, b), Math.max(a, b) + 1).map(c => c.id));
  } else if (toggle) {
    if (state.selectedIds.has(id)) { state.selectedIds.delete(id); state.selectedClipId = [...state.selectedIds].at(-1) || null; }
    else { state.selectedIds.add(id); state.selectedClipId = id; }
  } else { state.selectedIds = new Set([id]); state.selectedClipId = id; }
  state.selectedTextId = null; state.selectedMusicId = null;
  renderTimeline(); updateSettings();
}

function selectAllClips() {
  if (!state.clips.length) return;
  state.selectedIds = new Set(state.clips.map(c => c.id)); state.selectedClipId = state.clips[state.clips.length - 1].id;
  state.selectedTextId = null; state.selectedMusicId = null;
  renderTimeline(); updateSettings();
}

// ---------------------------------------------------------------------------
// Editing: trim, split, delete
// ---------------------------------------------------------------------------

function startTrim(event, clip, edge) {
  event.preventDefault(); event.stopPropagation(); pause();
  const startX = event.clientX, originalStart = clip.sourceStart, originalEnd = clip.sourceEnd;
  const onMove = e => {
    const delta = (e.clientX - startX) / state.pxPerSecond;
    if (edge === "start") clip.sourceStart = Math.max(0, Math.min(originalEnd - .1, originalStart + delta));
    else clip.sourceEnd = Math.min(mediaForClip(clip).duration, Math.max(originalStart + .1, originalEnd + delta));
    layoutClips(); renderTimeline(); updateSettings(); drawFrame(state.playhead);
  };
  const onUp = () => { window.removeEventListener("pointermove", onMove); window.removeEventListener("pointerup", onUp); showToast("Clip trim updated."); };
  window.addEventListener("pointermove", onMove); window.addEventListener("pointerup", onUp);
}

function splitSelected() {
  const clip = selectedClip(); if (!clip) { showToast("Select a clip first."); return; }
  const local = state.playhead - clip.timelineStart;
  if (local <= .05 || local >= durationOf(clip) - .05) { showToast("Place the playhead inside the selected clip to split it."); return; }
  const splitSource = clip.sourceStart + local;
  const oldEnd = clip.sourceEnd;
  clip.sourceEnd = splitSource;
  const next = {
    id: uid(), mediaId: clip.mediaId, name: clip.name, url: clip.url,
    sourceStart: splitSource, sourceEnd: oldEnd, transition: clip.transition, transitionDuration: clip.transitionDuration,
    video: makeVideo(clip.url, clip.name), audioSource: null, gain: null, timelineStart: 0
  };
  clip.transition = "none";
  ensureAudioGraph(next);
  state.clips.splice(state.clips.indexOf(clip) + 1, 0, next);
  state.selectedClipId = next.id; state.selectedIds = new Set([next.id]);
  layoutClips(); renderTimeline(); updateSettings(); seek(clip.timelineStart + durationOf(clip));
  showToast("Clip split into two parts.");
}

// Ctrl+Left: split at playhead, then select the LEFT portion (the part before the cut).
function splitSelectLeft() {
  const clip = selectedClip();
  if (!clip) { showToast("Select a clip first."); return; }
  const local = state.playhead - clip.timelineStart;
  if (local <= .05) { showToast("Playhead is already at the start of the clip."); return; }
  if (local >= durationOf(clip) - .05) { showToast("Place the playhead inside the selected clip."); return; }

  const splitSource = clip.sourceStart + local;
  const oldEnd = clip.sourceEnd;
  clip.sourceEnd = splitSource;                       // clip is now the LEFT portion
  const right = {
    id: uid(), mediaId: clip.mediaId, name: clip.name, url: clip.url,
    sourceStart: splitSource, sourceEnd: oldEnd,
    transition: clip.transition, transitionDuration: clip.transitionDuration,
    video: makeVideo(clip.url, clip.name), audioSource: null, gain: null, timelineStart: 0
  };
  clip.transition = "none";
  ensureAudioGraph(right);
  state.clips.splice(state.clips.indexOf(clip) + 1, 0, right);

  // Select the left portion (clip) so the user can review or delete it.
  state.selectedClipId = clip.id; state.selectedIds = new Set([clip.id]);
  layoutClips(); seek(clip.timelineStart); renderTimeline(); updateSettings();
  showToast("Split — left portion selected. Press Delete to remove it.");
}

// Deletes whatever is selected: a text block, a music block, or the selected video clips.
function deleteSelected() {
  if (state.selectedTextId) { deleteText(); return; }
  if (state.selectedMusicId) { deleteMusic(); return; }
  const doomed = selectedClips(); if (!doomed.length) { showToast("Select a clip first."); return; }
  doomed.forEach(clip => { clip.video.pause(); clip.video.remove(); });
  state.clips = state.clips.filter(c => !state.selectedIds.has(c.id));
  state.selectedClipId = null; state.selectedIds = new Set();
  layoutClips(); seek(Math.min(state.playhead, totalDuration())); renderTimeline(); updateSettings();
  if (!state.clips.length) {
    if (!state.music.length && !state.texts.length) els.previewEmpty.classList.remove("hidden");
    state.media.forEach(m => { m.video.pause(); m.video.remove(); }); state.media = [];
  }
  showToast(doomed.length > 1 ? `${doomed.length} clips removed.` : "Clip removed.");
}

function applyMixToAll() {
  if (state.clips.length < 2) { showToast("Add at least two clips first."); return; }
  state.clips.forEach((clip, i) => { clip.transition = i > 0 ? "mix" : "none"; clip.transitionDuration = 0.5; });
  layoutClips(); renderTimeline(); drawFrame(state.playhead); seek(state.playhead);
  showToast("0.5s mix applied to every cut.");
}
