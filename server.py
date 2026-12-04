import base64
import io
import uuid
import threading
import numpy as np
import soundfile as sf
import uvicorn
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from kokoro import KPipeline
from pydantic import BaseModel

SAMPLE_RATE = 24000
DEFAULT_VOICE = "am_adam"

app = FastAPI()
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])

print("Loading Kokoro pipeline into memory...")
pipeline = KPipeline(lang_code="a")
print("Kokoro pipeline ready.")

class TTSRequest(BaseModel):
    text: str
    voice: str = DEFAULT_VOICE
    speed: float = 1.0

JOBS = {}
JOBS_LOCK = threading.Lock()

def _to_1d_float32(audio) -> np.ndarray:
    if hasattr(audio, "detach"):
        audio = audio.detach().cpu().numpy()
    return np.squeeze(np.asarray(audio, dtype=np.float32))

def run_tts_job(job_id: str, req: TTSRequest):
    try:
        clean_text = req.text.strip()
        if not clean_text:
            raise ValueError("Text is empty.")
        estimated_chunks = max(1, len(clean_text.split()) // 12 + 1)
        chunks = []
        print(f"[TTS {job_id[:8]}] Generating speech ({len(clean_text.split())} words)...", flush=True)
        for _, _, audio in pipeline(clean_text, voice=req.voice, speed=req.speed):
            chunk = _to_1d_float32(audio)
            if chunk.size:
                chunks.append(chunk)
            progress = min(95, int(len(chunks) / estimated_chunks * 95))
            with JOBS_LOCK:
                JOBS[job_id]["progress"] = progress
            print(f"[TTS {job_id[:8]}] Progress: {progress}% (audio chunks: {len(chunks)})", flush=True)
        if not chunks:
            raise RuntimeError("Kokoro returned no audio.")
        merged = np.concatenate(chunks) if len(chunks) > 1 else chunks[0]
        duration = float(merged.shape[0]) / SAMPLE_RATE
        buf = io.BytesIO()
        sf.write(buf, merged, SAMPLE_RATE, format="WAV")
        result = {"duration": duration, "sample_rate": SAMPLE_RATE,
                  "audio_base64": base64.b64encode(buf.getvalue()).decode("ascii")}
        with JOBS_LOCK:
            JOBS[job_id].update(state="done", progress=100, result=result)
        print(f"[TTS {job_id[:8]}] Complete — {duration:.2f}s audio.", flush=True)
    except Exception as exc:
        with JOBS_LOCK:
            JOBS[job_id].update(state="error", error=str(exc))
        print(f"[TTS {job_id[:8]}] ERROR: {exc}", flush=True)

@app.post("/api/tts/start")
def start_tts(req: TTSRequest):
    if not req.text.strip():
        raise HTTPException(status_code=400, detail="Text is empty.")
    job_id = uuid.uuid4().hex
    with JOBS_LOCK:
        JOBS[job_id] = {"state": "generating", "progress": 0}
    thread = threading.Thread(target=run_tts_job, args=(job_id, req), daemon=True)
    thread.start()
    return {"job_id": job_id}

@app.get("/api/tts/status/{job_id}")
def tts_status(job_id: str):
    with JOBS_LOCK:
        job = JOBS.get(job_id)
        if job is None:
            raise HTTPException(status_code=404, detail="TTS job not found.")
        return dict(job)

# Legacy endpoint retained for compatibility with older clients.
@app.post("/api/tts")
def generate_tts(req: TTSRequest):
    job_id = uuid.uuid4().hex
    with JOBS_LOCK:
        JOBS[job_id] = {"state": "generating", "progress": 0}
    run_tts_job(job_id, req)
    job = JOBS[job_id]
    if job["state"] == "error":
        raise HTTPException(status_code=500, detail=job["error"])
    return job["result"]

app.mount("/", StaticFiles(directory=".", html=True), name="static")

if __name__ == "__main__":
    uvicorn.run("server:app", host="127.0.0.1", port=8000, reload=False)
