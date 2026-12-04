"use strict";
/* export.js - records the preview canvas + mixed audio with MediaRecorder while the timeline plays
 * from 0 to the end, then offers a .webm download. updateExportProgress() is called from tick(). */

let exportStartedAt = 0, exportDuration = 0, exportRecorder = null, exportChunks = [];

function resetExportButton() {
  els.exportBtn.disabled = false; els.exportBtn.textContent = "Export";
}

// Export owns its recording stream until it completes, fails, or the user cancels it.
async function exportVideo() {
  if (!state.clips.length && !state.music.length && !state.texts.length) { showToast("Add a video, music or text to the timeline before exporting."); return; }
  if (!("MediaRecorder" in window) || !els.canvas.captureStream) { showToast("This browser does not support canvas video recording."); return; }
  pause();
  state.exportAbort = false;
  const mime = ["video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm"].find(t => MediaRecorder.isTypeSupported(t));
  if (!mime) { showToast("No supported WebM recording format was found in this browser."); return; }
  try {
    ensureAudioContext();
    state.clips.forEach(ensureAudioGraph);
    if (state.audioContext?.state === "suspended") await state.audioContext.resume();
    const canvasStream = els.canvas.captureStream(30);
    const tracks = [...canvasStream.getVideoTracks()];
    if (state.audioDestination) tracks.push(...state.audioDestination.stream.getAudioTracks());
    const stream = new MediaStream(tracks);
    exportChunks = [];
    exportRecorder = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 8_000_000 });
    exportRecorder.ondataavailable = e => { if (e.data && e.data.size) exportChunks.push(e.data); };
    exportRecorder.onerror = e => finishExportError(e.error || new Error("Recording failed."));
    exportRecorder.onstop = () => {
      if (state.exportAbort) {
        state.exportAbort = false; state.exporting = false; exportChunks = [];
        els.exportModal.classList.add("hidden"); els.cancelExportBtn.classList.add("hidden");
        els.cancelExportBtn.disabled = false;
        resetExportButton();
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      const blob = new Blob(exportChunks, { type: mime });
      if (!blob.size) { finishExportError(new Error("The browser produced an empty recording.")); return; }
      const url = URL.createObjectURL(blob); state.objectUrls.add(url);
      const filename = `frame-export-${new Date().toISOString().replace(/[:.]/g, "-")}.webm`;
      els.exportTitle.textContent = "Export complete";
      els.exportMessage.textContent = "";
      els.exportProgress.style.width = "100%"; els.exportPercent.textContent = "100%"; els.exportEta.textContent = `${(blob.size / 1024 / 1024).toFixed(1)} MB`;
      els.exportResult.innerHTML = "";
      const link = document.createElement("a"); link.href = url; link.download = filename; link.textContent = `Download ${filename}`;
      els.exportResult.append(link);
      els.exportResult.classList.remove("hidden"); els.closeExportBtn.classList.remove("hidden");
      state.exporting = false; els.cancelExportBtn.classList.add("hidden"); els.cancelExportBtn.disabled = false;
      resetExportButton();
      stream.getTracks().forEach(track => track.stop());
    };
    exportDuration = totalDuration(); state.playhead = 0; drawFrame(0); updatePlayhead();
    els.exportModal.classList.remove("hidden"); els.exportResult.classList.add("hidden"); els.closeExportBtn.classList.add("hidden");
    els.exportTitle.textContent = "Exporting your video"; els.exportMessage.textContent = "";
    els.exportProgress.style.width = "0%"; els.exportPercent.textContent = "0%"; els.exportEta.textContent = "Preparing…";
    state.exporting = true; exportStartedAt = performance.now(); els.exportBtn.disabled = true;
    els.cancelExportBtn.disabled = false; els.cancelExportBtn.classList.remove("hidden");
    els.exportBtn.textContent = "Exporting…";
    exportRecorder.start(250);
    await play();
  } catch (error) { finishExportError(error); }
}

function updateExportProgress() {
  const p = Math.min(1, state.playhead / Math.max(.01, exportDuration));
  els.exportProgress.style.width = `${p * 100}%`; els.exportPercent.textContent = `${Math.round(p * 100)}%`;
  const elapsed = (performance.now() - exportStartedAt) / 1000;
  const remaining = p > .01 ? Math.max(0, elapsed / p - elapsed) : 0;
  els.exportEta.textContent = p > .01 ? `About ${Math.ceil(remaining)}s remaining` : "Recording…";
  if (!state.playing && state.exporting && state.playhead >= exportDuration - .001) {
    state.clips.forEach(c => c.video.pause());
    if (exportRecorder && exportRecorder.state !== "inactive") exportRecorder.stop();
  }
}

function finishExportError(error) {
  console.error(error); state.exporting = false; pause();
  state.exportAbort = false; els.cancelExportBtn.disabled = false; els.cancelExportBtn.classList.add("hidden");
  if (exportRecorder && exportRecorder.state !== "inactive") { try { exportRecorder.stop(); } catch {} }
  els.exportTitle.textContent = "Export failed"; els.exportMessage.textContent = error?.message || "The browser could not finish the export.";
  els.exportEta.textContent = "Error"; els.exportResult.classList.add("hidden"); els.closeExportBtn.classList.remove("hidden");
  resetExportButton();
}

function cancelExport() {
  if (!state.exporting) return;
  state.exportAbort = true;
  els.exportTitle.textContent = "Canceling export";
  els.cancelExportBtn.disabled = true;
  // Stop playback first, then discard the recorder output in its onstop handler.
  pause();
  try {
    if (exportRecorder) {
      if (exportRecorder.state !== "inactive") exportRecorder.stop();
    } else {
      state.exportAbort = false; state.exporting = false;
      els.exportModal.classList.add("hidden");
      els.cancelExportBtn.disabled = false; els.cancelExportBtn.classList.add("hidden");
      resetExportButton();
    }
  } catch (error) {
    finishExportError(error);
  }
}

function closeExport() {
  if (state.exporting) { showToast("Wait for the export to finish."); return; }
  els.exportModal.classList.add("hidden");
}

function initExport() {
  els.exportBtn.addEventListener("click", exportVideo);
  els.cancelExportBtn.addEventListener("click", cancelExport);
  els.closeExportBtn.addEventListener("click", closeExport);
}
