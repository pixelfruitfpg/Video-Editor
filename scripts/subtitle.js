"use strict";
/* subtitle.js - text overlays (subtitles): add/delete, timeline blocks (move/trim with snapping),
 * settings-panel editor with per-word colors, and drawTexts(), which drawFrame() calls.
 * Look and position come from the --text-* variables in styles.css. */

function selectedText() { return state.texts.find(t => t.id === state.selectedTextId) || null; }
function textWords(content) { return (content || "").trim().split(/\s+/).filter(Boolean); }

function selectText(id) {
  state.selectedTextId = id; state.selectedClipId = null; state.selectedIds = new Set(); state.selectedMusicId = null;
  renderTimeline(); updateSettings();
}

function addText() {
  // Place at the playhead, or right after any text already in the way.
  const sorted = [...state.texts].sort((a, b) => a.timelineStart - b.timelineStart);
  let start = state.playhead;
  for (const t of sorted) {
    if (start < t.timelineStart + t.duration && start + TEXT_DEFAULT_DURATION > t.timelineStart) start = t.timelineStart + t.duration;
  }
  const text = { id: uid(), content: "Your text here", timelineStart: start, duration: TEXT_DEFAULT_DURATION };
  state.texts.push(text);
  els.previewEmpty.classList.add("hidden");
  selectText(text.id);
  // Park the playhead where every word is already visible so the preview shows the text.
  const revealed = (textWords(text.content).length - 1) * TEXT_WORD_DELAY + TEXT_FADE_IN;
  seek(start + Math.max(0, Math.min(revealed, text.duration - TEXT_FADE_OUT)));
  els.textInput.focus(); els.textInput.select();
}

// Remove the text overlay only — any TTS clip linked to it stays on the timeline.
function deleteTextOnly() {
  const t = selectedText(); if (!t) return;
  // Unlink: the TTS clip survives but no longer belongs to a text block.
  if (t.ttsId) {
    const ttsItem = state.tts.find(x => x.id === t.ttsId);
    if (ttsItem) { delete ttsItem.textId; }
  }
  state.texts = state.texts.filter(x => x !== t); state.selectedTextId = null;
  if (!state.clips.length && !state.music.length && !state.texts.length && !state.tts.length) els.previewEmpty.classList.remove("hidden");
  seek(Math.min(state.playhead, totalDuration())); renderTimeline(); updateSettings();
  showToast("Text removed — TTS kept.");
}

// Remove the text overlay AND its linked TTS clip (original full-delete behaviour).
function deleteText() {
  const t = selectedText(); if (!t) return;
  if (t.ttsId) {
    const idx = state.tts.findIndex(x => x.id === t.ttsId);
    if (idx >= 0) { state.tts[idx].audio.pause(); state.tts.splice(idx, 1); }
  }
  state.texts = state.texts.filter(x => x !== t); state.selectedTextId = null;
  if (!state.clips.length && !state.music.length && !state.texts.length && !state.tts.length) els.previewEmpty.classList.remove("hidden");
  seek(Math.min(state.playhead, totalDuration())); renderTimeline(); updateSettings();
  showToast("Text and TTS removed.");
}

// ---------------------------------------------------------------------------
// Settings panel
// ---------------------------------------------------------------------------

function updateTextMeta() {
  const t = selectedText();
  if (!t) return;
  els.textMeta.textContent = `${textWords(t.content).length} words · ${t.duration.toFixed(1)} s`;
}

function updateTextPanel() {
  const t = selectedText();
  els.textEditor.classList.toggle("hidden", !t);
  if (!t) return;
  if (els.textInput.value !== t.content) els.textInput.value = t.content;
  updateTextMeta(); renderWordColorList();
}

// wordColors is now keyed by lowercase word string, not by index.
// e.g. t.wordColors = { "hello": "#ff0000", "world": "#00ff00" }
function renderWordColorList() {
  const t = selectedText(), list = $('#wordColorList');
  if (!list) return;
  list.innerHTML = '';
  if (!t || !t.wordColors) return;
  Object.entries(t.wordColors).forEach(([word, color]) => {
    const row = document.createElement('div'); row.className = 'word-color-row';
    const swatch = document.createElement('span'); swatch.className = 'word-color-swatch'; swatch.style.background = color;
    const label = document.createElement('span'); label.textContent = word; label.className = 'word-color-label';
    const del = document.createElement('button'); del.textContent = '×'; del.className = 'word-color-del';
    del.addEventListener('click', () => {
      delete t.wordColors[word];
      renderWordColorList(); drawFrame(state.playhead);
    });
    row.append(swatch, label, del); list.append(row);
  });
}

function applyWordColor() {
  const t = selectedText(); if (!t) return;
  const word = $('#wordColorTarget').value.trim().toLowerCase();
  const color = $('#wordColorPicker').value;
  if (!word) { showToast('Type a word first.'); return; }
  t.wordColors = t.wordColors || {};
  t.wordColors[word] = color;
  $('#wordColorTarget').value = '';
  renderWordColorList(); drawFrame(state.playhead);
}

// ---------------------------------------------------------------------------
// Timeline blocks
// ---------------------------------------------------------------------------

function renderTextBlocks() {
  els.textClips.innerHTML = "";
  state.texts.forEach(t => {
    const block = document.createElement("div");
    block.className = "text-block" + (t.id === state.selectedTextId ? " selected" : "");
    block.style.left = `${t.timelineStart * state.pxPerSecond}px`;
    block.style.width = `${Math.max(24, t.duration * state.pxPerSecond)}px`;
    const label = document.createElement("span"); label.className = "text-label";
    label.textContent = t.content.trim() || "Empty text"; block.title = label.textContent;
    const l = document.createElement("div"), r = document.createElement("div");
    l.className = "trim-handle left"; r.className = "trim-handle right";
    block.append(label, l, r);
    l.addEventListener("pointerdown", e => dragText(e, t, "start"));
    r.addEventListener("pointerdown", e => dragText(e, t, "end"));
    block.addEventListener("pointerdown", e => { if (!e.target.classList.contains("trim-handle")) dragText(e, t, "move"); });
    els.textClips.append(block);
  });
}

// Move or trim a text block. Texts share one row, so they can't overlap.
function dragText(event, t, mode) {
  if (event.button !== 0) return;
  event.preventDefault(); event.stopPropagation(); pause();
  if (state.selectedTextId !== t.id) selectText(t.id);
  const start0 = t.timelineStart, end0 = t.timelineStart + t.duration;
  const others = state.texts.filter(o => o !== t);
  const prevEnd = others.reduce((m, o) => { const e = o.timelineStart + o.duration; return e <= start0 + 1e-6 ? Math.max(m, e) : m; }, 0);
  const nextStart = others.reduce((m, o) => o.timelineStart >= end0 - 1e-6 ? Math.min(m, o.timelineStart) : m, Infinity);
  const startX = event.clientX;
  const snap = (value, excludedEdge) => {
    const targets = [0, state.playhead];
    state.clips.forEach(c => { targets.push(c.timelineStart, c.timelineStart + durationOf(c)); });
    state.tts.forEach(a => { targets.push(a.timelineStart, a.timelineStart + a.duration); });
    state.texts.filter(o => o !== t).forEach(o => { targets.push(o.timelineStart, o.timelineStart + o.duration); });
    const threshold = 8 / state.pxPerSecond;
    let best = value, dist = threshold;
    for (const target of targets) { const d = Math.abs(target - value); if (d < dist) { best = target; dist = d; } }
    return best;
  };
  const move = e => {
    const d = (e.clientX - startX) / state.pxPerSecond;
    if (mode === "move") {
      const raw = Math.max(prevEnd, Math.min(nextStart - t.duration, start0 + d));
      t.timelineStart = Math.max(prevEnd, Math.min(nextStart - t.duration, snap(raw)));
    } else if (mode === "start") {
      const raw = Math.max(prevEnd, Math.min(end0 - TEXT_MIN_DURATION, start0 + d));
      const s = Math.max(prevEnd, Math.min(end0 - TEXT_MIN_DURATION, snap(raw)));
      t.timelineStart = s; t.duration = end0 - s;
    } else {
      const raw = Math.min(nextStart, Math.max(start0 + TEXT_MIN_DURATION, end0 + d));
      const en = Math.min(nextStart, Math.max(start0 + TEXT_MIN_DURATION, snap(raw)));
      t.duration = en - start0;
    }
    renderTimeline(); updateTextMeta(); drawFrame(state.playhead);
  };
  const up = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); };
  window.addEventListener("pointermove", move); window.addEventListener("pointerup", up);
}

// ---------------------------------------------------------------------------
// Canvas rendering
// ---------------------------------------------------------------------------

function readTextStyle() {
  const cs = getComputedStyle(document.documentElement);
  const v = (name, fallback) => cs.getPropertyValue(name).trim() || fallback;
  const font = v("--text-font", '700 56px Arial, sans-serif');
  const size = parseFloat((font.match(/(\d+(?:\.\d+)?)px/) || [])[1]) || 56;
  return {
    font, size,
    color: v("--text-color", "#fff"),
    x: (parseFloat(v("--text-x", "50%")) || 50) / 100,
    y: (parseFloat(v("--text-y", "82%")) || 82) / 100,
    align: v("--text-align", "center"),
    maxWidth: (parseFloat(v("--text-max-width", "80%")) || 80) / 100,
    lineHeight: parseFloat(v("--text-line-height", "1.25")) || 1.25,
    transform: v("--text-transform", "none"),
    shadowColor: v("--text-shadow-color", "rgba(0,0,0,.6)"),
    shadowBlur: parseFloat(v("--text-shadow-blur", "12px")) || 0,
    shadowX: parseFloat(v("--text-shadow-x", "2px")) || 0,
    shadowY: parseFloat(v("--text-shadow-y", "3px")) || 0
  };
}

function drawTexts(context, time) {
  const active = state.texts.filter(t => time >= t.timelineStart && time < t.timelineStart + t.duration);
  if (!active.length) return;
  const s = readTextStyle(), W = els.canvas.width, H = els.canvas.height;
  context.save();
  context.font = s.font; context.fillStyle = s.color;
  context.textBaseline = "middle"; context.textAlign = "left";
  context.shadowColor = s.shadowColor; context.shadowBlur = s.shadowBlur; context.shadowOffsetY = s.shadowY;
  const space = context.measureText(" ").width, limit = W * s.maxWidth, lineH = s.size * s.lineHeight;
  active.forEach(t => {
    let words = textWords(t.content);
    if (s.transform === "uppercase") words = words.map(w => w.toUpperCase());
    else if (s.transform === "lowercase") words = words.map(w => w.toLowerCase());
    if (!words.length) return;
    const local = time - t.timelineStart;
    const fadeOut = Math.max(0, Math.min(1, (t.duration - local) / TEXT_FADE_OUT));
    // Wrap words into lines.
    const lines = []; let line = { items: [], width: 0 };
    words.forEach((word, i) => {
      const w = context.measureText(word).width;
      if (line.items.length && line.width + space + w > limit) { lines.push(line); line = { items: [], width: 0 }; }
      line.width = line.items.length ? line.width + space + w : w;
      line.items.push({ word, i, w });
    });
    lines.push(line);
    const anchor = W * s.x, top = H * s.y - (lines.length * lineH) / 2 + lineH / 2;
    lines.forEach((ln, row) => {
      let x = s.align === "left" ? anchor : s.align === "right" ? anchor - ln.width : anchor - ln.width / 2;
      const y = top + row * lineH;
      ln.items.forEach(item => {
        const wordColor = (t.wordColors && t.wordColors[item.word.toLowerCase()]) || s.color;
        const wordAlpha = (t.id === state.selectedTextId && document.activeElement === els.textInput) ? 1 : Math.max(0, Math.min(1, (local - item.i * TEXT_WORD_DELAY) / TEXT_FADE_IN));
        const alpha = wordAlpha * fadeOut;
        if (alpha > 0) {
          context.globalAlpha = alpha;
          context.save();
          // 1. colour-matched glow (soft, spread wide)
          context.shadowColor = wordColor;
          context.shadowBlur = 28;
          context.shadowOffsetX = 0;
          context.shadowOffsetY = 0;
          context.fillStyle = wordColor;
          context.fillText(item.word, x, y);
          // 2. sharp dark shadow on top (keeps legibility)
          context.shadowColor = s.shadowColor;
          context.shadowBlur = s.shadowBlur;
          context.shadowOffsetX = s.shadowX;
          context.shadowOffsetY = s.shadowY;
          context.fillText(item.word, x, y);
          context.restore();
        }
        x += item.w + space;
      });
    });
  });
  context.restore();
}

// ---------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------

function initSubtitles() {
  els.addTextPanelBtn.addEventListener("click", addText);

  $('#textBaseColor').addEventListener('input', e => {
    document.documentElement.style.setProperty('--text-color', e.target.value);
    drawFrame(state.playhead);
  });

  $('#wordColorAddBtn').addEventListener('click', applyWordColor);
  $('#wordColorTarget').addEventListener('keydown', e => { if (e.key === 'Enter') applyWordColor(); });

  $("#deleteTextOnlyBtn").addEventListener("click", deleteTextOnly);
  $("#deleteTextAndTtsBtn").addEventListener("click", deleteText);

  els.textInput.addEventListener("input", e => {
    const t = selectedText(); if (!t) return;
    t.content = e.target.value;
    // Word colors keyed by string persist across edits — only stale if the word is fully removed.
    renderTimeline(); updateTextMeta(); drawFrame(state.playhead);
  });
}
