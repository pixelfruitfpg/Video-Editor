"use strict";
/* toolbar.js - toolbar buttons, file import (picker + drag & drop) and keyboard shortcuts. */

// Sends each file where it belongs: .wav -> TTS lane, other audio -> music lane, video -> clip.
async function importFiles(files) {
  for (const file of [...files]) {
    const ext = file.name.toLowerCase().split(".").pop();
    if (ext === "wav" || file.type === "audio/wav" || file.type === "audio/x-wav") addTTSFile(file);
    else if (file.type.startsWith("audio/")) addMusicFile(file);
    else if (file.type.startsWith("video/")) await addMedia(file);
    else showToast(`${file.name} is not a supported video or audio file.`);
  }
}

function initToolbar() {
  els.addClipBtn.addEventListener("click", () => els.fileInput.click());
  els.emptyAddBtn.addEventListener("click", () => els.fileInput.click());
  els.splitBtn.addEventListener("click", splitSelected);
  els.mixBtn.addEventListener("click", applyMixToAll);
  els.deleteBtn.addEventListener("click", deleteSelected);
  els.addMusicBtn.addEventListener("click", async () => {
    els.addMusicBtn.disabled = true; els.addMusicBtn.textContent = "Loading…";
    try {
      const res = await fetch("assets/music/monkeys-spinning-monkeys.mp3");
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const blob = await res.blob();
      const file = new File([blob], "monkeys-spinning-monkeys.mp3", { type: "audio/mpeg" });
      addMusicFileSmart(file);
    } catch (err) {
      showToast("Could not load music — check assets/music/ folder.");
      console.error(err);
    } finally {
      els.addMusicBtn.disabled = false; els.addMusicBtn.textContent = "♫ Music";
    }
  });

  els.fileInput.addEventListener("change", e => { importFiles(e.target.files); e.target.value = ""; });
  [els.previewStage, els.trackArea].forEach(zone => {
    zone.addEventListener("dragover", e => e.preventDefault());
    zone.addEventListener("drop", e => { e.preventDefault(); importFiles(e.dataTransfer.files); });
  });

  document.addEventListener("keydown", e => {
    if (e.target.matches("input,select,textarea")) return;
    const key = e.key.toLowerCase();
    if (e.code === "Space") { e.preventDefault(); togglePlay(); }
    if (e.ctrlKey && key === "b") { e.preventDefault(); splitSelected(); }
    if (e.ctrlKey && e.key === "ArrowLeft") { e.preventDefault(); e.stopImmediatePropagation(); splitSelectLeft(); }
    if (e.ctrlKey && key === "a") { e.preventDefault(); selectAllClips(); }
    if (key === "j") { pause(); seek(state.playhead - 1); }
    if (key === "k") pause();
    if (key === "l") play();
    if (e.key === "Delete" || e.key === "Backspace") deleteSelected();
  });
}
