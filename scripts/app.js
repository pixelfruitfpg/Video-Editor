"use strict";
/* app.js - base structure. Loaded first: DOM refs, state, constants, shared helpers,
 * and init(), which calls each feature file's init function. All scripts are classic
 * scripts sharing one global scope, so feature files only define functions at load. */

const $ = (selector) => document.querySelector(selector);

// Centralized DOM references keep the rendering and event handlers in sync with the editor UI.
const els = {
  fileInput: $("#fileInput"), previewStage: $("#previewStage"), previewEmpty: $("#previewEmpty"), emptyAddBtn: $("#emptyAddBtn"),
  canvas: $("#previewCanvas"), currentTime: $("#currentTime"), totalTime: $("#totalTime"), playBtn: $("#playBtn"),
  addClipBtn: $("#addClipBtn"), addMusicBtn: $("#addMusicBtn"), musicInput: $("#musicInput"), splitBtn: $("#splitBtn"), mixBtn: $("#mixBtn"), deleteBtn: $("#deleteBtn"),
  timelineCanvas: $("#timelineCanvas"), timelineScroll: $("#timelineScroll"), timelineClips: $("#timelineClips"), textClips: $("#textClips"), musicClips: $("#musicClips"),
  trackArea: $("#trackArea"), playhead: $("#playhead"), timelineRuler: $("#timelineRuler"),
  textInput: $("#textContent"), textEditor: $("#textEditor"), textMeta: $("#textMeta"),
  addTextPanelBtn: $("#addTextPanelBtn"), generateTtsBtn: $("#generateTtsBtn"), watermarkStyleSource: $("#watermarkStyleSource"),
  exportBtn: $("#exportBtn"), toast: $("#toast"), exportModal: $("#exportModal"), exportTitle: $("#exportTitle"),
  exportMessage: $("#exportMessage"), exportProgress: $("#exportProgress"), exportPercent: $("#exportPercent"),
  exportEta: $("#exportEta"), exportResult: $("#exportResult"), cancelExportBtn: $("#cancelExportBtn"), closeExportBtn: $("#closeExportBtn")
};

const state = {
  media: [], clips: [], music: [], tts: [], texts: [], selectedClipId: null, selectedIds: new Set(), selectedTextId: null, playhead: 0, playing: false,
  raf: 0, lastTick: 0, pxPerSecond: 70, audioContext: null,
  audioDestination: null, exporting: false, exportAbort: false, selectedMusicId: null,
  toastTimer: 0, objectUrls: new Set()
};
const ctx = els.canvas.getContext("2d", { alpha: false });

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

// Text animation timing. Position and look live in styles.css (--text-*).
const TEXT_FADE_IN = 0.3;        // each word fades in over 0.3s
const TEXT_WORD_DELAY = 0.1;     // 0.1s between one word starting and the next
const TEXT_FADE_OUT = 0.5;       // the whole text fades out over its last 0.5s
const TEXT_DEFAULT_DURATION = 3;
const TEXT_MIN_DURATION = 0.5;
const LABEL_W = 64;              // must match --label-w in styles.css
const MUSIC_FADE_OUT = 10;       // every music track fades to silence over its last 10s
const MUSIC_MAX_VOLUME = 0.35;   // music never plays louder than this
const VIDEO_FADE_OUT = 0.5;      // the last clip on the timeline fades out over 0.5s

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

function uid() { return Math.random().toString(36).slice(2, 10); }

function formatTime(seconds, centiseconds = true) {
  if (!Number.isFinite(seconds) || seconds < 0) seconds = 0;
  const mins = Math.floor(seconds / 60), secs = Math.floor(seconds % 60);
  const frac = centiseconds ? "." + String(Math.floor((seconds % 1) * 100)).padStart(2, "0") : "";
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}${frac}`;
}

function showToast(message) {
  els.toast.textContent = message; els.toast.classList.add("show");
  clearTimeout(state.toastTimer); state.toastTimer = setTimeout(() => els.toast.classList.remove("show"), 2600);
}

// One shared AudioContext + recording destination for video, music and TTS.
// Returns the context, or null when the browser has no Web Audio support.
function ensureAudioContext() {
  if (!state.audioContext) {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;
    state.audioContext = new AudioCtx();
    state.audioDestination = state.audioContext.createMediaStreamDestination();
  }
  return state.audioContext;
}

function updateSettings() { updateTextPanel(); }

// ---------------------------------------------------------------------------
// Startup
// ---------------------------------------------------------------------------

function init() {
  initProject();     // project.js
  initToolbar();     // toolbar.js
  initPlayback();    // playback.js
  initTimeline();    // timeline.js
  initTTS();         // tts.js
  initSubtitles();   // subtitle.js
  initExport();      // export.js
  renderTimeline(); updateSettings(); drawFrame(0);
}

window.addEventListener("beforeunload", () => {
  pause(); state.clips.forEach(c => c.video.remove()); state.media.forEach(m => m.video.remove());
  state.objectUrls.forEach(url => URL.revokeObjectURL(url));
});

// Fires after every script in index.html has run, so all feature files are loaded.
document.addEventListener("DOMContentLoaded", init);
