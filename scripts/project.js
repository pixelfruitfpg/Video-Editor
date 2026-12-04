"use strict";
/* project.js - save and load a full project snapshot as a .fpgproject file (JSON).
 *
 * Everything that matters is serialized:
 *   - All video clips (file data as base64, source trim points, transition)
 *   - All text blocks (content, timing, word colors)
 *   - All music tracks (audio data as base64, trim, timeline position)
 *   - All TTS clips  (audio data as base64, timing, link to text block)
 *   - Playhead position, pxPerSecond zoom level
 *
 * On import every ObjectURL is recreated from the base64 data, audio/video
 * elements are rebuilt, and the full state is restored exactly.
 */

// ---------------------------------------------------------------------------
// Save
// ---------------------------------------------------------------------------

async function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload  = () => resolve(reader.result.split(",")[1]);
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

async function fileToBase64(file) {
  return blobToBase64(file);
}

async function urlToBase64(url) {
  const res  = await fetch(url);
  const blob = await res.blob();
  return { base64: await blobToBase64(blob), type: blob.type };
}

async function saveProject() {
  const btn = $("#projectExportBtn");
  btn.disabled = true; btn.textContent = "Saving…";
  try {
    // Serialize media files (deduplicated by mediaId so we don't encode the
    // same video multiple times when it has multiple clips).
    const mediaMap = {};
    for (const m of state.media) {
      if (!mediaMap[m.id]) {
        const { base64, type } = await urlToBase64(m.url);
        mediaMap[m.id] = { id: m.id, name: m.name, base64, type, duration: m.duration, width: m.width, height: m.height };
      }
    }

    const clips = state.clips.map(c => ({
      id: c.id, mediaId: c.mediaId, name: c.name,
      sourceStart: c.sourceStart, sourceEnd: c.sourceEnd,
      transition: c.transition, transitionDuration: c.transitionDuration,
      timelineStart: c.timelineStart
    }));

    const texts = state.texts.map(t => ({
      id: t.id, content: t.content,
      timelineStart: t.timelineStart, duration: t.duration,
      wordColors: t.wordColors || {}, ttsId: t.ttsId || null
    }));

    // Music — encode audio
    const music = [];
    for (const m of state.music) {
      const { base64, type } = await urlToBase64(m.src);
      music.push({ id: m.id, name: m.name, base64, type, sourceStart: m.sourceStart, sourceEnd: m.sourceEnd, timelineStart: m.timelineStart, duration: m.duration });
    }

    // TTS — encode audio (data: URIs already base64, strip prefix)
    const tts = [];
    for (const t of state.tts) {
      let base64, type;
      if (t.src && t.src.startsWith("data:")) {
        const comma = t.src.indexOf(",");
        const meta  = t.src.slice(5, comma); // "audio/wav;base64"
        type   = meta.split(";")[0];
        base64 = t.src.slice(comma + 1);
      } else if (t.src) {
        const r = await urlToBase64(t.src);
        base64 = r.base64; type = r.type;
      }
      tts.push({ id: t.id, textId: t.textId || null, name: t.name, base64, type, sourceStart: t.sourceStart, sourceEnd: t.sourceEnd, timelineStart: t.timelineStart, duration: t.duration });
    }

    const project = {
      version: 1,
      savedAt: new Date().toISOString(),
      playhead: state.playhead,
      pxPerSecond: state.pxPerSecond,
      media: Object.values(mediaMap),
      clips, texts, music, tts
    };

    const json = JSON.stringify(project);
    const blob = new Blob([json], { type: "application/json" });
    const url  = URL.createObjectURL(blob);
    const a    = document.createElement("a");
    a.href = url; a.download = `fpg-project-${new Date().toISOString().slice(0,10)}.fpgproject`;
    a.click(); setTimeout(() => URL.revokeObjectURL(url), 5000);
    showToast("Project saved.");
  } catch (err) {
    console.error("Save project failed:", err);
    showToast("Save failed — check console.");
  } finally {
    btn.disabled = false; btn.textContent = "Save project";
  }
}

// ---------------------------------------------------------------------------
// Load
// ---------------------------------------------------------------------------

function base64ToObjectURL(base64, type) {
  const binary = atob(base64);
  const bytes  = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  const blob = new Blob([bytes], { type });
  const url  = URL.createObjectURL(blob);
  state.objectUrls.add(url);
  return url;
}

async function loadProject(file) {
  const btn = $("#projectImportBtn");
  btn.disabled = true; btn.textContent = "Loading…";
  try {
    const text = await file.text();
    const project = JSON.parse(text);
    if (project.version !== 1) throw new Error("Unknown project version.");

    // Tear down existing state cleanly.
    pause();
    state.clips.forEach(c => { c.video.pause(); c.video.remove(); });
    state.music.forEach(m => m.audio.pause());
    state.tts.forEach(t => t.audio.pause());
    state.media = []; state.clips = []; state.music = []; state.tts = []; state.texts = [];
    state.selectedClipId = null; state.selectedIds = new Set();
    state.selectedTextId = null; state.selectedMusicId = null;

    // Rebuild media library from base64.
    const mediaById = {};
    for (const m of project.media) {
      const url   = base64ToObjectURL(m.base64, m.type);
      const video = makeVideo(url, m.name);
      const item  = { id: m.id, name: m.name, file: null, url, video, duration: m.duration, width: m.width, height: m.height, ready: true };
      state.media.push(item);
      mediaById[m.id] = item;
      // Prime the video element so it's ready to decode.
      await new Promise(resolve => {
        if (video.readyState >= 1) { resolve(); return; }
        video.addEventListener("loadedmetadata", resolve, { once: true });
        video.addEventListener("error", resolve, { once: true });
      });
    }

    // Rebuild clips.
    for (const c of project.clips) {
      const media = mediaById[c.mediaId];
      if (!media) continue;
      const video = makeVideo(media.url, c.name);
      const clip  = { id: c.id, mediaId: c.mediaId, name: c.name, url: media.url, sourceStart: c.sourceStart, sourceEnd: c.sourceEnd, transition: c.transition || "none", transitionDuration: c.transitionDuration || 0.5, video, audioSource: null, gain: null, timelineStart: c.timelineStart };
      state.clips.push(clip);
      ensureAudioGraph(clip);
    }

    // Rebuild texts.
    for (const t of project.texts) {
      state.texts.push({ id: t.id, content: t.content, timelineStart: t.timelineStart, duration: t.duration, wordColors: t.wordColors || {}, ttsId: t.ttsId || null });
    }

    // Rebuild music.
    for (const m of project.music) {
      const url   = base64ToObjectURL(m.base64, m.type);
      const audio = new Audio(url); audio.preload = "auto";
      const track = { id: m.id, name: m.name, src: url, audio, sourceStart: m.sourceStart, sourceEnd: m.sourceEnd, timelineStart: m.timelineStart, duration: m.duration };
      state.music.push(track);
      setupMusicAudio(track);
    }

    // Rebuild TTS.
    for (const t of project.tts) {
      const src   = `data:${t.type};base64,${t.base64}`;
      const audio = new Audio(src); audio.preload = "auto";
      const item  = { id: t.id, textId: t.textId || null, name: t.name, audio, src, sourceStart: t.sourceStart, sourceEnd: t.sourceEnd, timelineStart: t.timelineStart, duration: t.duration, gainNode: null, sourceNode: null };
      state.tts.push(item);
      connectTTSAudio(item, 1);
      // Restore ttsId link on the matching text block.
      if (t.textId) {
        const textBlock = state.texts.find(tx => tx.id === t.textId);
        if (textBlock) textBlock.ttsId = t.id;
      }
    }

    state.pxPerSecond = project.pxPerSecond || 70;
    layoutClips();
    els.previewEmpty.classList.toggle("hidden", state.clips.length > 0 || state.texts.length > 0 || state.music.length > 0);
    renderTimeline(); updateSettings();
    seek(project.playhead || 0);
    showToast("Project loaded.");
  } catch (err) {
    console.error("Load project failed:", err);
    showToast("Load failed — file may be corrupt.");
  } finally {
    btn.disabled = false; btn.textContent = "Load project";
  }
}

// ---------------------------------------------------------------------------
// UI wiring
// ---------------------------------------------------------------------------

function initProject() {
  const menuBtn  = $("#projectMenuBtn");
  const menu     = $("#projectMenu");
  const fileInput = $("#projectFileInput");

  // Toggle dropdown.
  menuBtn.addEventListener("click", e => {
    e.stopPropagation();
    menu.classList.toggle("hidden");
  });
  // Close on outside click.
  document.addEventListener("click", () => menu.classList.add("hidden"));
  menu.addEventListener("click", e => e.stopPropagation());

  $("#projectExportBtn").addEventListener("click", () => { menu.classList.add("hidden"); saveProject(); });
  $("#projectImportBtn").addEventListener("click", () => { menu.classList.add("hidden"); fileInput.click(); });
  fileInput.addEventListener("change", e => {
    const f = e.target.files[0];
    if (f) loadProject(f);
    e.target.value = "";
  });
}
