import base64
import io
import json
import os
import re
from collections import OrderedDict
from typing import Any, Dict, List, Optional

import modal

app = modal.App("mirvo-ai-backend")

image = modal.Image.debian_slim(python_version="3.11").pip_install(
    "fastapi[standard]>=0.115.0",
    "httpx>=0.27.0",
    "openai>=1.60.0",
    "pydantic>=2.7.0",
)

MIRVIK_REF_WAV_REMOTE = "/opt/mirvik/mirvik_ref.wav"
MIRVIK_REF_TEXT = (
    "Hoy, shoshma! Kel, javobning ma’nosini birga topamiz: "
    "to‘g‘ri fikrlab, xulosa chiqarishdan qo‘rqma!"
)

EMOTION_SPECS: Dict[str, Dict[str, Any]] = {
    "friendly": {
        "wav": "/refs/ref_friendly.wav",
        "txt": "/refs/ref_friendly.txt",
        "default_text": "Gap yo‘q jigar! Qo‘shning svarka yoqsa, uydagi chiroq pirillab o‘ynaydi-yu — nega shunaqa bo‘lishini hozir bittada ushlaymiz!",
        "speed_mul": 1.0,
    },
    "teasing": {
        "wav": "/refs/ref_teasing.wav",
        "txt": "/refs/ref_teasing.txt",
        "default_text": "[laughter] O‘zingdan yangi fizika kashf qilding-ku, uka! Kechasi uchgacha Instagramda rils ko‘raverib miya ham qotibdi-da, ko‘zingni och!",
        "speed_mul": 1.02,
    },
    "angry": {
        "wav": "/refs/ref_angry.wav",
        "txt": "/refs/ref_angry.txt",
        "default_text": "Hoy shoshma, men senga tayyor javob beradigan shpargalka emasman! Orqa partada telefon titkilab o‘tirding-ku, endi bahona qilmay kallangni ishlat!",
        "speed_mul": 1.06,
    },
    "deadpan": {
        "wav": "/refs/ref_deadpan.wav",
        "txt": "/refs/ref_deadpan.txt",
        "default_text": "[sigh] Ehhh... boyagi javobingdan keyin serverim ham tutab ketdi-yu. Choyxonada osh yeb o‘tirganing yo‘q, diqqatingni bitta joyga yig‘ib eshit.",
        "speed_mul": 0.95,
    },
    "celebrate": {
        "wav": "/refs/ref_celebrate.wav",
        "txt": "/refs/ref_celebrate.txt",
        "default_text": "Ohooo, yashavor jigar, ana endi haqiqiy kino boshlandi! Miyang qiziganda Gentradek tortarkan-ku, eng qiyin joyini bittada urding!",
        "speed_mul": 1.04,
    },
    "calm": {
        "wav": "/refs/ref_calm.wav",
        "txt": "/refs/ref_calm.txt",
        "default_text": "To‘xta, shoshilmasdan o‘ylab qara... Telefon zaryadi bir foiz qolganda qanday tejamkor rejimga o‘tsa, bu yerda ham quvvat xuddi shunday saqlanadi.",
        "speed_mul": 0.94,
    },
}

MOOD_TO_ARCHETYPE: Dict[str, str] = {
    "friendly": "friendly",
    "teacher": "friendly",
    "teasing": "teasing",
    "laugh": "teasing",
    "angry": "angry",
    "rage": "angry",
    "deadpan": "deadpan",
    "annoyed": "deadpan",
    "sleepy": "deadpan",
    "celebrate": "celebrate",
    "eureka": "celebrate",
    "shocked": "celebrate",
    "hype": "celebrate",
    "calm": "calm",
    "chill": "calm",
    "thinking": "calm",
}


def _resolve_emotion_archetype(raw_mood: Optional[str]) -> str:
    key = (raw_mood or "friendly").strip().lower()
    return MOOD_TO_ARCHETYPE.get(key, "friendly")

refs_volume = modal.Volume.from_name("mirvik-voice-refs", create_if_missing=True)

omnivoice_image = (
    modal.Image.debian_slim(python_version="3.11")
    .apt_install("ffmpeg", "libsndfile1", "sox")
    .env({"HF_HOME": "/opt/hf_cache", "HF_XET_HIGH_PERFORMANCE": "1"})
    .pip_install(
        "torch==2.6.0+cu124",
        "torchaudio==2.6.0+cu124",
        "omnivoice==0.2.1",
        "huggingface_hub>=0.26.0",
        "soundfile>=0.12.1",
        extra_index_url="https://download.pytorch.org/whl/cu124",
    )
    .run_commands(
        'python -c "import os; from huggingface_hub import snapshot_download; '
        "p = snapshot_download('k2-fsa/OmniVoice'); "
        "os.path.isdir(os.path.join(p, 'audio_tokenizer')) or snapshot_download('eustlb/higgs-audio-v2-tokenizer')\""
    )
    .add_local_file(
        "assets/voices/mirvik_ref.wav",
        remote_path=MIRVIK_REF_WAV_REMOTE,
        copy=True,
    )
    .pip_install("fastapi[standard]>=0.115.0")
)

DASHSCOPE_BASE_URL = "https://dashscope-intl.aliyuncs.com/compatible-mode/v1"

EXPLAIN_VIDEO_PROMPT = """You are Mirvo AI, an interactive STEM & visual whiteboard tutor teaching in Uzbek (Lotin alifbosi).
Carefully inspect every provided video keyframe AND any audio/transcript explanation from start to finish:
1. Read ALL diagrams, 2D schematics, 3D geometries, force vectors, hydraulic pistons, electric circuits, graphs, numbers, labels, and equations visible across the frames, and capture the teacher's spoken logic ("why" and "how").
2. Reconstruct the lesson as 4 to 8 clear, progressive whiteboard steps.
3. For EACH step's visual_type and visual_data, choose the closest exact visual mode:
   - "custom_2d_svg": Reconstruct any 2D physics, math, circuit, hydraulic, or science diagram faithfully using clean, well-proportioned inline SVG with viewBox="0 0 600 360", crisp academic colors (#2563EB, #F59E0B, #10B981, #EF4444, #0F172A), clear directional arrows, and concise Uzbek labels.
     Provide visual_data: {
       "svg": "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 600 360'>...</svg>",
       "viewBox": "0 0 600 360",
       "labels": [{ "text": "...", "x": 180, "y": 140, "color": "#2563EB", "partId": "part_0" }],
       "highlights": [{ "x": 300, "y": 180, "r": 28, "color": "#F59E0B", "label": "..." }]
     }
   - "custom_3d_scene": Reconstruct any 3D geometry, force vectors, mechanical piston, or spatial scene using interactive 3D primitives so learners can rotate and inspect it.
     Provide visual_data: {
       "showAxes": true,
       "objects": [
         { "type": "box" | "cylinder" | "sphere" | "cone" | "torus" | "vector" | "arrow" | "plane", "position": [x, y, z], "rotation": [rx, ry, rz], "args": [...], "from": [x1, y1, z1], "to": [x2, y2, z2], "color": "#2563EB", "opacity": 1.0, "label": "...", "partId": "part_0" }
       ]
     }
   - Or use built-in catalog visual types when exact: "pythagoras", "triangle", "circle", "unit_circle", "polygon", "photosynthesis", "sky_scattering", "plotly2d" (with {"expression": "..."}), "plotly3d" (with {"expression_z": "..."}), "mermaid" (with {"diagram": "..."}), "object_2d", "object_3d".
4. Write simple, clear, step-by-step Uzbek explanations:
   - "speech_text": MUST be written strictly in natural spoken Uzbek words ONLY, WITHOUT raw math symbols (+, -, =, *, /, ^, $, √, π). Write "qo'shilgan", "ayirilgan", "teng", "ko'paytirilgan", "bo'lingan", "kvadrat", "pi" in words so TTS reads smoothly.
   - "latex" and "katex_formulas": clean LaTeX strings for display on the whiteboard.
5. Return ONLY valid JSON matching types/tutor.ts:
{
  "topic_title": "...",
  "subject": "physics" | "math" | "geometry" | "chemistry" | "biology" | "history" | "language",
  "engine": "svg2d" | "threejs" | "plotly2d" | "plotly3d" | "mermaid",
  "sliders": [{ "id": "...", "label": "...", "min": 0, "max": 10, "step": 1, "default": 5, "unit": "" }],
  "steps": [
    {
      "step_number": 1,
      "board_title": "...",
      "step_title": "...",
      "latex": "...",
      "katex_formulas": ["..."],
      "visual_type": "custom_2d_svg" | "custom_3d_scene" | ...,
      "visual_data": { ... },
      "speech_text": "...",
      "explanation_uz": "...",
      "emoji_emotion": "explaining",
      "quiz": {
        "question": "...",
        "options": ["...", "...", "..."],
        "correct_index": 0,
        "explanation_uz": "..."
      }
    }
  ]
}"""


def _extract_json(raw: str) -> Dict[str, Any]:
    text = (raw or "").strip()
    try:
        return json.loads(text)
    except Exception:
        pass
    fenced = re.search(r"```(?:json)?\s*([\s\S]*?)```", text, re.IGNORECASE)
    if fenced:
        try:
            return json.loads(fenced.group(1).strip())
        except Exception:
            pass
    start = text.find("{")
    end = text.rfind("}")
    if start >= 0 and end > start:
        return json.loads(text[start : end + 1])
    raise ValueError("Model returned non-JSON payload")


def _extract_youtube_video_id(raw: str) -> Optional[str]:
    trimmed = (raw or "").strip()
    if not trimmed:
        return None
    if re.fullmatch(r"[a-zA-Z0-9_-]{11}", trimmed):
        return trimmed
    for pat in (
        r"[?&]v=([a-zA-Z0-9_-]{11})",
        r"youtu\.be/([a-zA-Z0-9_-]{11})",
        r"youtube\.com/embed/([a-zA-Z0-9_-]{11})",
        r"youtube\.com/shorts/([a-zA-Z0-9_-]{11})",
        r"youtube\.com/live/([a-zA-Z0-9_-]{11})",
    ):
        m = re.search(pat, trimmed)
        if m:
            return m.group(1)
    return None


async def _fetch_youtube_public_previews(
    youtube_url_or_id: str,
) -> List[str]:
    import httpx

    video_id = _extract_youtube_video_id(youtube_url_or_id)
    if not video_id:
        return []

    preview_frames: List[str] = []
    async with httpx.AsyncClient(timeout=5.0) as client:
        for slot in ("hqdefault.jpg", "1.jpg", "2.jpg", "3.jpg"):
            try:
                r = await client.get(f"https://img.youtube.com/vi/{video_id}/{slot}")
                if r.status_code == 200 and len(r.content) > 1800:
                    b64 = base64.b64encode(r.content).decode("ascii")
                    preview_frames.append(f"data:image/jpeg;base64,{b64}")
            except Exception:
                continue

    return preview_frames


def _split_uzbek_tts_chunks(raw_text: str, max_chars: int = 240) -> List[str]:
    cleaned = re.sub(r"\s+", " ", (raw_text or "")).strip()
    if not cleaned:
        return []
    if len(cleaned) <= max_chars:
        return [cleaned]
    sentences = [s.strip() for s in re.split(r"(?<=[.!?…])\s+", cleaned) if s.strip()]
    chunks: List[str] = []
    cur = ""
    for sent in sentences:
        if not cur:
            cur = sent
        elif len(cur) + 1 + len(sent) <= max_chars:
            cur = f"{cur} {sent}"
        else:
            chunks.append(cur)
            cur = sent
    if cur:
        chunks.append(cur)
    return chunks[:8]


def _pcm_to_mp3_96k(float_wav: Any, sample_rate: int) -> bytes:
    import subprocess
    import numpy as np

    clipped = np.clip(np.asarray(float_wav, dtype=np.float32), -1.0, 1.0)
    pcm16 = (clipped * 32767.0).astype("<i2").tobytes()
    proc = subprocess.run(
        [
            "ffmpeg",
            "-hide_banner",
            "-loglevel",
            "error",
            "-f",
            "s16le",
            "-ar",
            str(sample_rate),
            "-ac",
            "1",
            "-i",
            "pipe:0",
            "-codec:a",
            "libmp3lame",
            "-b:a",
            "128k",
            "-f",
            "mp3",
            "pipe:1",
        ],
        input=pcm16,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        check=False,
    )
    if proc.returncode == 0 and proc.stdout:
        return proc.stdout
    return b""


@app.cls(
    image=omnivoice_image,
    gpu="L4",
    cpu=6.0,
    memory=24576,
    volumes={"/refs": refs_volume},
    min_containers=0,
    scaledown_window=30,
    enable_memory_snapshot=True,
    experimental_options={"enable_gpu_snapshot": True},
    timeout=180,
)
@modal.concurrent(max_inputs=16)
class MirvikOmniVoice:
    @modal.enter(snap=True)
    def load_model_and_gpu_snapshot(self):
        """Loads OmniVoice + all 6 Liam emotion embeddings directly onto L4 VRAM and freezes GPU snapshot."""
        import shutil
        import time
        import fastapi  # noqa: F401
        import numpy  # noqa: F401
        import pydantic  # noqa: F401
        import soundfile  # noqa: F401
        import torch
        from omnivoice import OmniVoice, OmniVoiceConfig

        print("[MirvikOmniVoice] Building GPU memory snapshot on L4...", flush=True)

        vol_base_wav = "/refs/voicelab-speech.wav"
        try:
            refs_volume.reload()
        except Exception:
            pass
        try:
            if not os.path.isfile(vol_base_wav) and os.path.isfile(MIRVIK_REF_WAV_REMOTE):
                shutil.copyfile(MIRVIK_REF_WAV_REMOTE, vol_base_wav)
                refs_volume.commit()
        except Exception:
            pass

        t0 = time.time()
        self.gpu_name = torch.cuda.get_device_name(0)
        print(f"[MirvikOmniVoice] GPU: {self.gpu_name} | loading OmniVoice FP16 (SDPA)...", flush=True)
        cfg = OmniVoiceConfig.from_pretrained("k2-fsa/OmniVoice")
        if hasattr(cfg, "llm_config") and cfg.llm_config is not None:
            cfg.llm_config._attn_implementation = "sdpa"
            setattr(cfg.llm_config, "attn_implementation", "sdpa")
        self.model = OmniVoice.from_pretrained(
            "k2-fsa/OmniVoice",
            config=cfg,
            device_map="cuda:0",
            dtype=torch.float16,
            load_asr=False,
        )
        if hasattr(self.model, "llm") and hasattr(self.model.llm, "set_attn_implementation"):
            self.model.llm.set_attn_implementation("sdpa")
        print(f"[MirvikOmniVoice] Model loaded in {time.time() - t0:.2f}s | encoding 6 EMOTION_BANK refs...", flush=True)

        t1 = time.time()
        ref_friendly_wav = EMOTION_SPECS["friendly"]["wav"]
        if os.path.isfile(ref_friendly_wav):
            base_wav = ref_friendly_wav
            base_ref_text = EMOTION_SPECS["friendly"]["default_text"]
        elif os.path.isfile(vol_base_wav):
            base_wav = vol_base_wav
            base_ref_text = EMOTION_SPECS["friendly"]["default_text"]
        else:
            base_wav = MIRVIK_REF_WAV_REMOTE
            base_ref_text = MIRVIK_REF_TEXT

        base_prompt = self.model.create_voice_clone_prompt(
            ref_audio=base_wav,
            ref_text=base_ref_text,
            preprocess_prompt=False,
        )
        self.mirvik_prompt = base_prompt
        self.emotion_bank: Dict[str, Any] = {}
        self.dedicated_refs: List[str] = []
        for mood_key, spec in EMOTION_SPECS.items():
            wav_path = spec["wav"]
            txt_path = spec["txt"]
            if os.path.isfile(wav_path):
                ref_txt = spec["default_text"]
                if os.path.isfile(txt_path):
                    try:
                        with open(txt_path, "r", encoding="utf-8") as fh:
                            loaded_txt = fh.read().strip()
                            if loaded_txt:
                                ref_txt = loaded_txt
                    except Exception:
                        pass
                self.emotion_bank[mood_key] = self.model.create_voice_clone_prompt(
                    ref_audio=wav_path,
                    ref_text=ref_txt,
                    preprocess_prompt=False,
                )
                self.dedicated_refs.append(mood_key)
            else:
                self.emotion_bank[mood_key] = base_prompt

        self.sample_rate = int(getattr(self.model, "sampling_rate", 24000) or 24000)
        self.audio_cache: "OrderedDict[str, bytes]" = OrderedDict()

        # Pre-warm primary replica & measure exact VRAM footprint on the 24GB L4
        t2 = time.time()
        warm_prompt = self.emotion_bank.get("friendly", self.mirvik_prompt)
        try:
            with torch.inference_mode():
                _ = self.model.generate(
                    text="Salom!",
                    language="uz",
                    voice_clone_prompt=warm_prompt,
                    speed=1.0,
                    num_step=8,
                    guidance_scale=2.5,
                    denoise=False,
                    postprocess_output=True,
                )
            torch.cuda.synchronize()
            torch.cuda.empty_cache()
        except Exception as exc:
            print(f"[MirvikOmniVoice] Primary warmup skipped: {exc}", flush=True)

        # Populate up to 6 independent OmniVoice model replicas inside the 24GB L4 VRAM
        # (reserving ~3.6 GB VRAM headroom for concurrent multi-stream activations so it NEVER OOMs!)
        self.replicas: List[Any] = [self.model]
        TARGET_MAX_REPLICAS = 6
        VRAM_HEADROOM_BYTES = int(3.6 * (1024 ** 3))
        try:
            free_b, total_b = torch.cuda.mem_get_info()
            used_per_rep = max(int(1.8 * (1024 ** 3)), total_b - free_b)
            print(
                f"[MirvikOmniVoice] 24GB L4 VRAM after replica #1: free={free_b / (1024**3):.2f}GB / "
                f"total={total_b / (1024**3):.2f}GB (est ~{used_per_rep / (1024**3):.2f}GB/replica)",
                flush=True,
            )
            while len(self.replicas) < TARGET_MAX_REPLICAS:
                free_now, _ = torch.cuda.mem_get_info()
                if free_now < used_per_rep + VRAM_HEADROOM_BYTES:
                    break
                rep_idx = len(self.replicas) + 1
                rep_model = OmniVoice.from_pretrained(
                    "k2-fsa/OmniVoice",
                    config=cfg,
                    device_map="cuda:0",
                    dtype=torch.float16,
                    load_asr=False,
                )
                if hasattr(rep_model, "llm") and hasattr(rep_model.llm, "set_attn_implementation"):
                    rep_model.llm.set_attn_implementation("sdpa")
                with torch.inference_mode():
                    _ = rep_model.generate(
                        text="Tayyor!",
                        language="uz",
                        voice_clone_prompt=warm_prompt,
                        speed=1.0,
                        num_step=8,
                        guidance_scale=2.5,
                        denoise=False,
                        postprocess_output=True,
                    )
                torch.cuda.synchronize()
                torch.cuda.empty_cache()
                self.replicas.append(rep_model)
                free_after, _ = torch.cuda.mem_get_info()
                print(
                    f"[MirvikOmniVoice] Loaded replica #{rep_idx} in L4 VRAM (free={free_after / (1024**3):.2f}GB)",
                    flush=True,
                )
        except Exception as rep_exc:
            print(f"[MirvikOmniVoice] Stopped adding extra replicas safely at {len(self.replicas)}: {rep_exc}", flush=True)
            torch.cuda.empty_cache()

        self.replica_count = len(self.replicas)
        print(
            f"[MirvikOmniVoice] GPU snapshot ready: replicas={self.replica_count} refs={len(self.dedicated_refs)} "
            f"bank={time.time() - t1:.2f}s pool_init={time.time() - t2:.2f}s sr={self.sample_rate}",
            flush=True,
        )

    @modal.enter(snap=False)
    def post_snapshot_restore(self):
        import queue
        import threading
        import torch

        self._pool_init_lock = threading.Lock()
        self._cache_lock = threading.Lock()
        self._replica_queue = queue.Queue()
        reps = getattr(self, "replicas", None) or [self.model]
        for idx, rep_model in enumerate(reps):
            stream = torch.cuda.Stream()
            self._replica_queue.put((idx, rep_model, stream))
        self.replica_count = len(reps)
        print(
            f"[MirvikOmniVoice] Restored warm 24GB L4 GPU snapshot with {self.replica_count} parallel CUDA-stream replicas!",
            flush=True,
        )

    def _acquire_replica(self):
        import queue
        import threading
        import torch

        q = getattr(self, "_replica_queue", None)
        if q is None:
            with getattr(self, "_pool_init_lock", threading.Lock()):
                q = getattr(self, "_replica_queue", None)
                if q is None:
                    q = queue.Queue()
                    reps = getattr(self, "replicas", None) or [self.model]
                    for idx, rep_model in enumerate(reps):
                        q.put((idx, rep_model, torch.cuda.Stream()))
                    self._replica_queue = q
                    self.replica_count = len(reps)
        return q.get()

    def _release_replica(self, slot):
        self._replica_queue.put(slot)

    def _get_cache_lock(self):
        import threading

        lk = getattr(self, "_cache_lock", None)
        if lk is None:
            lk = threading.Lock()
            self._cache_lock = lk
        return lk

    def _generate_waveform(
        self,
        text: str,
        speed: float = 1.0,
        num_step: int = 12,
        mood: str = "friendly",
    ) -> Any:
        import numpy as np

        chunks = _split_uzbek_tts_chunks(text, max_chars=240)
        if not chunks:
            return None

        mood_key = _resolve_emotion_archetype(mood)
        prompt_obj = self.emotion_bank.get(mood_key, self.mirvik_prompt)
        has_dedicated_ref = os.path.isfile(EMOTION_SPECS[mood_key]["wav"])
        speed_mul = 1.0 if has_dedicated_ref else float(EMOTION_SPECS[mood_key]["speed_mul"])

        safe_speed = max(0.75, min(1.45, float(speed or 1.0) * speed_mul))
        safe_steps = max(8, min(32, int(num_step or 24)))

        prompts = [prompt_obj for _ in chunks]
        langs = ["uz" for _ in chunks]
        import torch

        slot = self._acquire_replica()
        _, rep_model, rep_stream = slot
        try:
            with torch.cuda.stream(rep_stream), torch.inference_mode():
                audios = rep_model.generate(
                    text=chunks if len(chunks) > 1 else chunks[0],
                    language=langs if len(chunks) > 1 else "uz",
                    voice_clone_prompt=prompts if len(chunks) > 1 else prompt_obj,
                    speed=safe_speed,
                    num_step=safe_steps,
                    guidance_scale=2.5,
                    denoise=False,
                    postprocess_output=True,
                )
                wav_parts: List[Any] = []
                pause = np.zeros(int(self.sample_rate * 0.12), dtype=np.float32)
                for idx, item in enumerate(audios):
                    arr = item.detach().cpu().float().numpy() if hasattr(item, "detach") else item
                    arr = np.asarray(arr, dtype=np.float32).squeeze()
                    if arr.ndim == 0 or arr.size == 0:
                        continue
                    wav_parts.append(arr)
                    if idx < len(audios) - 1:
                        wav_parts.append(pause)
            rep_stream.synchronize()
        finally:
            self._release_replica(slot)

        if not wav_parts:
            return None

        full_wav = np.concatenate(wav_parts) if len(wav_parts) > 1 else wav_parts[0]
        peak = float(np.max(np.abs(full_wav))) if full_wav.size > 0 else 0.0
        if peak > 0.98:
            full_wav = full_wav * (0.96 / peak)
        return full_wav

    def _synthesize_encoded(
        self,
        text: str,
        speed: float = 1.0,
        num_step: int = 12,
        mood: str = "friendly",
        out_format: str = "mp3",
    ) -> tuple[bytes, str]:
        import soundfile as sf

        clean_text = (text or "").strip()[:1200]
        if not clean_text:
            return b"", "audio/mpeg"
        eff_mood = _resolve_emotion_archetype(mood)
        eff_speed = round(max(0.75, min(1.45, float(speed or 1.0))), 2)
        eff_steps = max(8, min(32, int(num_step or 24)))
        fmt = "wav" if out_format == "wav" else "mp3"

        cache_key = f"{fmt}:{eff_mood}:{eff_speed}:{eff_steps}:{clean_text}"
        with self._get_cache_lock():
            cached = self.audio_cache.get(cache_key)
            if cached is not None:
                self.audio_cache.move_to_end(cache_key)
                return cached, ("audio/wav" if fmt == "wav" else "audio/mpeg")

        full_wav = self._generate_waveform(
            clean_text, speed=eff_speed, num_step=eff_steps, mood=eff_mood
        )
        if full_wav is None:
            return b"", "audio/mpeg"

        if fmt == "mp3":
            mp3_bytes = _pcm_to_mp3_96k(full_wav, self.sample_rate)
            if mp3_bytes:
                with self._get_cache_lock():
                    self.audio_cache[cache_key] = mp3_bytes
                    if len(self.audio_cache) > 192:
                        self.audio_cache.popitem(last=False)
                return mp3_bytes, "audio/mpeg"

        buf = io.BytesIO()
        sf.write(buf, full_wav, self.sample_rate, format="WAV", subtype="PCM_16")
        wav_bytes = buf.getvalue()
        with self._get_cache_lock():
            self.audio_cache[cache_key] = wav_bytes
            if len(self.audio_cache) > 192:
                self.audio_cache.popitem(last=False)
        return wav_bytes, "audio/wav"

    def _synthesize_batch_encoded(
        self,
        items: List[Dict[str, Any]],
        num_step: int = 16,
        out_format: str = "mp3",
    ) -> List[Dict[str, Any]]:
        """
        True Multi-Replica Parallel Pool on 24GB L4 VRAM:
        Fans out up to 6 chunks simultaneously across the 5-6 pre-loaded OmniVoice replicas
        (each on its own dedicated CUDA stream + CPU thread + parallel ffmpeg MP3 encoder)!
        """
        from concurrent.futures import ThreadPoolExecutor

        if not items:
            return []

        eff_steps = max(8, min(32, int(num_step or 16)))
        fmt = "wav" if (out_format or "mp3").lower() == "wav" else "mp3"
        sliced = items[:8]

        def _run_one(pos_and_item: tuple[int, Dict[str, Any]]) -> Optional[Dict[str, Any]]:
            pos, it = pos_and_item
            clean_text = re.sub(r"\s+", " ", str(it.get("text") or "")).strip()[:480]
            if not clean_text:
                return None
            enc_bytes, enc_mime = self._synthesize_encoded(
                text=clean_text,
                speed=float(it.get("speed") or 1.0),
                num_step=eff_steps,
                mood=str(it.get("mood") or "friendly"),
                out_format=fmt,
            )
            if not enc_bytes:
                return None
            return {
                "index": it.get("index", pos),
                "mime": enc_mime,
                "data": base64.b64encode(enc_bytes).decode("ascii"),
            }

        workers = min(len(sliced), max(1, int(getattr(self, "replica_count", 5) or 5)))
        with ThreadPoolExecutor(max_workers=workers) as pool:
            mapped = list(pool.map(_run_one, list(enumerate(sliced))))

        return [r for r in mapped if r is not None]

    @modal.method()
    def ping(self) -> Dict[str, Any]:
        return {
            "ok": True,
            "warm": True,
            "gpu": getattr(self, "gpu_name", "cuda"),
            "sampleRate": getattr(self, "sample_rate", 24000),
        }

    @modal.method()
    def synthesize(
        self,
        text: str,
        speed: float = 1.0,
        num_step: int = 12,
        mood: str = "friendly",
        out_format: str = "mp3",
    ) -> bytes:
        audio_bytes, _ = self._synthesize_encoded(
            text=text, speed=speed, num_step=num_step, mood=mood, out_format=out_format
        )
        return audio_bytes

    @modal.asgi_app()
    def tts_app(self):
        import time as _time
        from fastapi import FastAPI, HTTPException, Response as FastAPIResponse
        from fastapi.middleware.cors import CORSMiddleware
        from pydantic import BaseModel

        gpu_web = FastAPI(title="Mirvik GPU Direct OmniVoice")
        gpu_web.add_middleware(
            CORSMiddleware,
            allow_origins=["*"],
            allow_credentials=False,
            allow_methods=["*"],
            allow_headers=["*"],
        )

        class DirectSpeakPayload(BaseModel):
            text: Optional[str] = ""
            mood: Optional[str] = "friendly"
            ttsMood: Optional[str] = None
            speed: Optional[float] = 1.0
            num_step: Optional[int] = 24
            format: Optional[str] = "mp3"

        @gpu_web.get("/health")
        @gpu_web.get("/warmup")
        @gpu_web.post("/warmup")
        def warmup():
            return {
                "ok": True,
                "warm": True,
                "gpu": getattr(self, "gpu_name", "cuda"),
                "replicas": int(getattr(self, "replica_count", 1) or 1),
                "scaledownSec": 30,
                "sampleRate": getattr(self, "sample_rate", 24000),
                "archetypes": getattr(self, "dedicated_refs", []),
            }

        @gpu_web.post("/speak")
        @gpu_web.post("/tts")
        def direct_speak(payload: DirectSpeakPayload):
            t0 = _time.time()
            raw_text = (payload.text or "").strip()
            if not raw_text:
                raise HTTPException(status_code=400, detail="Text is required")
            eff_mood = _resolve_emotion_archetype(payload.ttsMood or payload.mood or "friendly")
            out_fmt = "wav" if (payload.format or "mp3").lower() == "wav" else "mp3"
            audio_bytes, mime = self._synthesize_encoded(
                text=raw_text,
                speed=float(payload.speed or 1.0),
                num_step=int(payload.num_step or 24),
                mood=eff_mood,
                out_format=out_fmt,
            )
            if not audio_bytes:
                raise HTTPException(status_code=502, detail="Empty audio")
            gen_sec = _time.time() - t0
            return FastAPIResponse(
                content=audio_bytes,
                media_type=mime,
                headers={
                    "X-Gen-Time": f"{gen_sec:.3f}s",
                    "Cache-Control": "public, max-age=3600",
                },
            )

        class BatchChunkInput(BaseModel):
            index: Optional[int] = 0
            text: str
            mood: Optional[str] = "friendly"
            speed: Optional[float] = 1.0

        class DirectSpeakBatchPayload(BaseModel):
            items: List[BatchChunkInput]
            num_step: Optional[int] = 16
            format: Optional[str] = "mp3"

        @gpu_web.post("/speak_batch")
        def direct_speak_batch(payload: DirectSpeakBatchPayload):
            t0 = _time.time()
            if not payload.items:
                return {"ok": True, "genTimeSec": 0.0, "results": []}
            dict_items = [
                {
                    "index": it.index if it.index is not None else i,
                    "text": it.text,
                    "mood": it.mood or "friendly",
                    "speed": it.speed or 1.0,
                }
                for i, it in enumerate(payload.items[:8])
            ]
            out_results = self._synthesize_batch_encoded(
                items=dict_items,
                num_step=int(payload.num_step or 16),
                out_format=payload.format or "mp3",
            )
            gen_sec = round(_time.time() - t0, 3)
            return {
                "ok": True,
                "genTimeSec": gen_sec,
                "batchSize": len(dict_items),
                "results": out_results,
            }

        return gpu_web

    @modal.method()
    def synthesize_batch(
        self,
        items: List[Dict[str, Any]],
        num_step: int = 32,
    ) -> Dict[str, str]:
        import numpy as np
        import soundfile as sf

        if not items:
            return {}
        texts = [str(it.get("text", "")).strip() for it in items]
        ids = [str(it.get("id", f"clip_{i}")) for i, it in enumerate(items)]
        moods = [_resolve_emotion_archetype(str(it.get("mood", "friendly"))) for it in items]
        prompts = [self.emotion_bank.get(m, self.mirvik_prompt) for m in moods]
        speeds = [
            max(
                0.78,
                min(
                    1.38,
                    float(it.get("speed", 1.0))
                    * (1.0 if os.path.isfile(EMOTION_SPECS[m]["wav"]) else float(EMOTION_SPECS[m]["speed_mul"])),
                ),
            )
            for it, m in zip(items, moods)
        ]
        langs = ["uz" for _ in items]
        safe_steps = max(16, min(32, int(num_step or 32)))

        audios = self.model.generate(
            text=texts,
            language=langs,
            voice_clone_prompt=prompts,
            speed=speeds,
            num_step=safe_steps,
            guidance_scale=2.0,
            denoise=True,
            postprocess_output=True,
        )

        out_map: Dict[str, str] = {}
        for clip_id, item in zip(ids, audios):
            arr = item.detach().cpu().float().numpy() if hasattr(item, "detach") else item
            arr = np.asarray(arr, dtype=np.float32).squeeze()
            peak = float(np.max(np.abs(arr))) if arr.size > 0 else 0.0
            if peak > 0.98:
                arr = arr * (0.96 / peak)
            buf = io.BytesIO()
            sf.write(buf, arr, self.sample_rate, format="WAV", subtype="PCM_16")
            out_map[clip_id] = base64.b64encode(buf.getvalue()).decode("ascii")
        return out_map


@app.function(
    image=image,
    secrets=[modal.Secret.from_name("mirvo-secrets")],
    timeout=120,
)
@modal.asgi_app()
def fastapi_app():
    import httpx
    from fastapi import Body, FastAPI, Header, HTTPException, Response as FastAPIResponse
    from fastapi.middleware.cors import CORSMiddleware
    from pydantic import BaseModel, Field

    web = FastAPI(title="Mirvo AI Modal Backend")
    web.add_middleware(
        CORSMiddleware,
        allow_origins=["*"],
        allow_credentials=False,
        allow_methods=["*"],
        allow_headers=["*"],
    )
    tts_ram_cache: "OrderedDict[str, bytes]" = OrderedDict()

    class TtsPayload(BaseModel):
        text: Optional[str] = ""
        texts: Optional[List[str]] = None
        voice: Optional[str] = "mirvik"
        mood: Optional[str] = "friendly"
        ttsMood: Optional[str] = None
        gender: Optional[str] = "male"
        pitch: Optional[float] = 1.0
        speed: Optional[float] = 1.0
        rate: Optional[float] = None
        num_step: Optional[int] = 12

    class BatchSpeakItem(BaseModel):
        id: str
        text: str
        mood: Optional[str] = "friendly"
        speed: Optional[float] = 1.0

    class BatchSpeakPayload(BaseModel):
        items: List[BatchSpeakItem]
        num_step: Optional[int] = 32

    class ExplainVideoPayload(BaseModel):
        frames: List[str] = Field(default_factory=list)
        audioBase64: Optional[str] = ""
        audioMime: Optional[str] = "audio/mp3"
        topic: Optional[str] = ""
        notes: Optional[str] = ""
        youtubeUrl: Optional[str] = ""
        transcript: Optional[str] = ""
        language: str = "uz"

    class GenerateLessonPayload(BaseModel):
        mode: Optional[str] = "image_or_topic"
        video_id: Optional[str] = None
        subtitles: Optional[str] = ""
        audio_base64: Optional[str] = ""
        audio_mime: Optional[str] = "audio/mp3"
        image_base64: Optional[str] = ""
        image_mime: Optional[str] = "image/jpeg"
        topic: Optional[str] = ""

    def verify_secret(
        x_mirvo_secret: Optional[str] = None,
        authorization: Optional[str] = None,
    ):
        expected = os.environ.get("MIRVO_INTERNAL_SECRET", "").strip()
        if not expected:
            return
        bearer = ""
        if authorization and authorization.lower().startswith("bearer "):
            bearer = authorization[7:].strip()
        provided = (x_mirvo_secret or bearer or "").strip()
        if provided != expected:
            raise HTTPException(status_code=401, detail="Invalid MIRVO_INTERNAL_SECRET")

    @web.get("/health")
    async def health():
        return {
            "ok": True,
            "service": "mirvo-ai-backend",
            "mirvik_tts": "k2-fsa/OmniVoice",
            "voice_ref": "mirvik_ref.wav",
        }

    @web.get("/warmup")
    @web.post("/warmup")
    async def warmup_gpu():
        synth = MirvikOmniVoice()
        info = await synth.ping.remote.aio()
        return info

    @web.post("/speak")
    @web.post("/tts")
    @web.post("/api/speech/tts")
    @web.post("/mirvik/tts")
    async def mirvik_omnivoice_tts(
        payload: TtsPayload,
        response: FastAPIResponse,
        accept: Optional[str] = Header(default="application/json"),
    ):
        import time as _time

        t_start = _time.time()
        raw_text = (payload.text or "").strip()
        if not raw_text and payload.texts:
            raw_text = " ".join(t.strip() for t in payload.texts if isinstance(t, str) and t.strip())
        if not raw_text:
            raise HTTPException(status_code=400, detail="Text is required for TTS")

        raw_text = raw_text[:1200]
        eff_mood = (payload.ttsMood or payload.mood or "friendly").strip().lower()
        if eff_mood not in EMOTION_SPECS:
            eff_mood = "friendly"
        eff_speed = float(payload.rate if payload.rate is not None else (payload.speed or 1.0))
        eff_speed = round(max(0.75, min(1.45, eff_speed)), 2)
        eff_steps = max(8, min(32, int(payload.num_step or 12)))

        cache_key = f"mp3:{eff_mood}:{eff_speed}:{eff_steps}:{raw_text}"
        audio_bytes = tts_ram_cache.get(cache_key)
        if audio_bytes is not None:
            tts_ram_cache.move_to_end(cache_key)
        else:
            synth = MirvikOmniVoice()
            audio_bytes = await synth.synthesize.remote.aio(
                raw_text, speed=eff_speed, num_step=eff_steps, mood=eff_mood, out_format="mp3"
            )
            if not audio_bytes:
                raise HTTPException(status_code=502, detail="OmniVoice returned empty audio")
            tts_ram_cache[cache_key] = audio_bytes
            if len(tts_ram_cache) > 96:
                tts_ram_cache.popitem(last=False)

        gen_sec = _time.time() - t_start
        response.headers["X-Gen-Time"] = f"{gen_sec:.3f}s"
        is_wav = audio_bytes[:4] == b"RIFF"
        media_mime = "audio/wav" if is_wav else "audio/mpeg"

        if accept and ("audio/" in accept.lower()) and "application/json" not in accept.lower():
            return FastAPIResponse(
                content=audio_bytes,
                media_type=media_mime,
                headers={"X-Gen-Time": f"{gen_sec:.3f}s"},
            )

        return {
            "audioBase64": base64.b64encode(audio_bytes).decode("ascii"),
            "mimeType": media_mime,
            "voice": "mirvik-omnivoice",
            "mood": eff_mood,
            "genTimeSec": round(gen_sec, 3),
            "sampleRate": 24000,
        }

    @web.post("/speak-batch")
    async def mirvik_speak_batch(payload: BatchSpeakPayload):
        import time as _time

        t_start = _time.time()
        raw_items = [it.model_dump() for it in payload.items[:24]]
        synth = MirvikOmniVoice()
        clips = await synth.synthesize_batch.remote.aio(
            raw_items, num_step=int(payload.num_step or 32)
        )
        return {
            "clips": clips,
            "genTimeSec": round(_time.time() - t_start, 3),
            "sampleRate": 24000,
        }

    @web.post("/mirvik/mafs-turn")
    async def mirvik_mafs_turn(payload: Dict[str, Any] = Body(default={})):
        dashscope_key = os.environ.get("DASHSCOPE_API_KEY", "").strip() or os.environ.get("QWEN_API_KEY", "").strip()
        gemini_key = os.environ.get("GEMINI_API_KEY", "").strip()
        if not dashscope_key and not gemini_key:
            raise HTTPException(
                status_code=503,
                detail="Serverda DASHSCOPE_API_KEY yoki GEMINI_API_KEY topilmadi.",
            )

        tel = payload.get("liveTelemetry") or {}
        cur_board = payload.get("currentBoard") or {}
        title = str(tel.get("title") or cur_board.get("titleUz") or "Hosila va funksiya")
        fn = str(tel.get("fn") or cur_board.get("fn") or "0.25 * x^2")
        mode = str(tel.get("mode") or cur_board.get("mode") or "derivative")
        x_val = float(tel.get("x") if tel.get("x") is not None else (cur_board.get("anchorX") or 1.5))
        a_val = float(tel.get("a") if tel.get("a") is not None else 0.0)
        b_val = float(tel.get("b") if tel.get("b") is not None else 3.0)
        show_tangent = bool(tel.get("show_tangent", True))
        show_area = bool(tel.get("show_area", False))

        sess = payload.get("sessionState") or {}
        patience = int(sess.get("patience", 90))
        fails = int(sess.get("consecutiveFails", 0))

        sys_prompt = f"""Sen MIRVIKsan — Mirvo AI platformasining jonli, hazilkash, samimiy do‘st-ustozisan! Sen matematikani quruq darslikdek emas, kundalik hayotiy voqealar (mashina gazi, spidometr va bosib o‘tilgan yo‘l, telefon zaryadi, baklajkaga suv quyish, attraksion tepaligi) orqali tushuntirasan.

JORIY DOSKA HOLATI:
- title: "{title}"
- fn: "{fn}"
- mode: "{mode}"
- x: {x_val:.2f}, a: {a_val:.2f}, b: {b_val:.2f}
- show_tangent: {show_tangent}, show_area: {show_area}
- Sabr shkalasi: {patience}%, ketma-ket xato: {fails}

QAT'IY USLUB VA QOIDALAR:
1. O‘quvchining AYNAN bergan savoliga yoki yozgan funksiyasiga javob ber! Eski gapni takrorlama.
2. Rasmiy kitobiy so‘zlarni umuman ishlatma! Tirik og‘zaki o‘zbek tilida, samimiy hazil-chaqish ("polvon", "bezzukcha", "dangasaxon", "kalla ishlab ketdi-ku!") bilan 2-4 ta jonli gapda tushuntir:
   - Misol (Integral): "Oho, polvon! Mashinada ketyapsan deylik: spidometr tezlikni ko‘rsatadi, odometr esa jami necha kilometr bosganingni sanaydi. Integral aynan shu — grafik tagidagi bo‘yalgan yuzani yig‘ib, mashina bosgan jami yo‘lni topib beradi!"
   - Misol (Kub funksiya): "Ana bo‘lmasa, bezzukcha, doskaga qara! $x^3 - 3x$ xuddi attraksion yo‘liga o‘xshaydi: avval tepaga chiqadi, keyin chuqurga tushib yana osmonga uchadi!"
3. DOSKANI DINAMIK BOSHQARISH ("board_update"):
   - O‘quvchi "Integral nima?" (yoki yuza, mashina bosgan yo‘l, integral) desa -> SHART RAVISHDA "should_update": true, "mode": "integral", "show_area": true, "show_tangent": false, "a": 0, "b": 3, mos musbat funksiya (masalan "fn": "0.35 * x^2 + 0.5") ber!
   - Aniq funksiya so‘rasa (masalan "x kub minus 3x" -> "fn": "x^3 - 3*x"; "sinus" -> "fn": "sin(x)" amplitudasi AYNAN 1 bo‘lsin!; "logarifm" -> "fn": "log(x)") -> SHART RAVISHDA "should_update": true va mathjs o‘qiy oladigan to‘g‘ri "fn" yoz!
   - "challenge" ichida o‘quvchi barmog‘i bilan doskada bajaradigan jonli topshiriq yoz!
4. "speech": Modal TTS o‘qiydigan sof o‘zbekcha gap (raqamlar so‘z bilan: uch, nol; simvollar yo‘q).
5. "display_text": Chat oynasida ko‘rinadigan jonli matn ($x^3 - 3x$, $f'(x)$ kabi formulalarni $...$ ichida yozish mumkin).

FAQAT QUYIDAGI QAT'IY JSON FORMATDA JAVOB QAYTAR:
{{
  "speech": "Modal TTS o‘qiydigan jonli o‘zbekcha gap (raqamlar so‘z bilan, simvolsiz)",
  "display_text": "Chat oynasida ko‘rinadigan qisqa jonli matn",
  "mood": "friendly",
  "board_update": {{
    "should_update": true,
    "title": "Mavzuga mos sarlavha",
    "fn": "0.25 * x^2",
    "mode": "derivative",
    "x": 1.5,
    "a": 0,
    "b": 3,
    "show_tangent": true,
    "show_area": false,
    "challenge": "Barmog‘ing bilan nuqtani surib ko‘r!"
  }}
}}"""

        def _clean_jargon(s: Any) -> str:
            t = str(s or "")
            t = re.sub(r"(?i)urinma\s+qiyalig(\w*)", r"o‘sish tezlig\1", t)
            t = re.sub(r"(?i)oniy\s+tiklig(\w*)", r"shu lahzadagi tezlig\1", t)
            t = re.sub(r"(?i)mazkur\s+funksiya", "bu grafik", t)
            return t

        raw_hist = payload.get("messagesHistory") or []
        hist_msgs: List[Dict[str, Any]] = []
        for item in raw_hist[-8:]:
            if isinstance(item, dict) and item.get("content"):
                role = "assistant" if item.get("role") == "assistant" else "user"
                hist_msgs.append({"role": role, "content": str(item["content"])[:1200]})

        board_ev = payload.get("boardEvent")
        audio_b64 = str(payload.get("audioBase64") or "").strip()
        if "," in audio_b64 and audio_b64.startswith("data:"):
            audio_b64 = audio_b64.split(",", 1)[1].strip()

        if isinstance(board_ev, dict):
            user_text = (
                f"[Doska harakati] Tekshirish bosildi: natija={'TO‘G‘RI' if board_ev.get('isCorrect') else 'XATO'}, "
                f"x={float(board_ev.get('currentX', 0)):.2f}, f'(x)={float(board_ev.get('currentSlope', 0)):.2f}."
            )
        elif payload.get("confused"):
            user_text = 'O‘quvchi: "Tushunmadim! Boshqa hayotiy misolda sodda qilib tushuntirib ber."'
        elif audio_b64:
            user_text = "O‘quvchi ovozli savol yubordi — uning savoliga javob ber (va kerak bo‘lsa board_update ni yangila) hamda 'studentTranscriptUz' maydoniga eshitgan savolingni yoz."
        else:
            user_text = str(payload.get("studentText") or "").strip()

        last_err = ""
        if dashscope_key:
            models = ["qwen3.8-omni-flash"] if audio_b64 else ["qwen4-max", "qwen3.5-plus", "qwen-plus"]
            async with httpx.AsyncClient(timeout=30.0) as client:
                for m_name in models:
                    is_omni = "omni" in m_name
                    u_content: Any = (
                        [
                            {"type": "input_audio", "input_audio": {"data": f"data:audio/wav;base64,{audio_b64}", "format": "wav"}},
                            {"type": "text", "text": user_text},
                        ]
                        if audio_b64
                        else user_text
                    )
                    req_body: Dict[str, Any] = {
                        "model": m_name,
                        "messages": [{"role": "system", "content": sys_prompt}, *hist_msgs, {"role": "user", "content": u_content}],
                        "temperature": 0.35,
                        "max_tokens": 1000,
                        "enable_thinking": False,
                    }
                    if is_omni:
                        req_body["modalities"] = ["text"]
                    else:
                        req_body["response_format"] = {"type": "json_object"}
                    try:
                        r = await client.post(
                            f"{DASHSCOPE_BASE_URL}/chat/completions",
                            headers={"Authorization": f"Bearer {dashscope_key}", "Content-Type": "application/json"},
                            json=req_body,
                        )
                        if r.status_code < 400:
                            j = r.json()
                            raw_c = j.get("choices", [{}])[0].get("message", {}).get("content", "")
                            out_obj = _extract_json(raw_c)
                            if "display_text" in out_obj:
                                out_obj["display_text"] = _clean_jargon(out_obj["display_text"])
                            if "speech" in out_obj:
                                out_obj["speech"] = _clean_jargon(out_obj["speech"])
                            usage = j.get("usage") or {}
                            out_obj["modelUsed"] = j.get("model") or m_name
                            out_obj["tokenUsage"] = {
                                "prompt_tokens": int(usage.get("prompt_tokens", 0) or 0),
                                "output_tokens": int(usage.get("completion_tokens", 0) or 0),
                                "total_tokens": int(usage.get("total_tokens", 0) or 0),
                                "cost_usd": round(int(usage.get("total_tokens", 0) or 0) * 0.0000012, 6),
                                "llm_calls": 1,
                            }
                            return out_obj
                        last_err = f"{m_name} HTTP {r.status_code}: {r.text[:180]}"
                    except Exception as exc:
                        last_err = str(exc)

        if gemini_key:
            parts: List[Dict[str, Any]] = [
                {"text": sys_prompt + "\n\nSuhbat tarixi:\n" + json.dumps(hist_msgs, ensure_ascii=False) + "\n\nJoriy savol:\n" + user_text}
            ]
            if audio_b64:
                parts.append({"inlineData": {"mimeType": "audio/wav", "data": audio_b64}})
            async with httpx.AsyncClient(timeout=30.0) as client:
                r = await client.post(
                    "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent",
                    params={"key": gemini_key},
                    headers={"Content-Type": "application/json"},
                    json={
                        "contents": [{"parts": parts}],
                        "generationConfig": {"responseMimeType": "application/json", "temperature": 0.35},
                    },
                )
                if r.status_code < 400:
                    gd = r.json()
                    txt = gd.get("candidates", [{}])[0].get("content", {}).get("parts", [{}])[0].get("text", "")
                    out_obj = _extract_json(txt)
                    um = gd.get("usageMetadata") or {}
                    out_obj["modelUsed"] = "gemini-2.5-flash"
                    out_obj["tokenUsage"] = {
                        "prompt_tokens": int(um.get("promptTokenCount", 0) or 0),
                        "output_tokens": int(um.get("candidatesTokenCount", 0) or 0),
                        "total_tokens": int(um.get("totalTokenCount", 0) or 0),
                        "cost_usd": round(int(um.get("totalTokenCount", 0) or 0) * 0.0000004, 6),
                        "llm_calls": 1,
                    }
                    return out_obj
                last_err = f"gemini-2.5-flash HTTP {r.status_code}: {r.text[:180]}"

        raise HTTPException(status_code=502, detail=f"LLM API xatosi: {last_err}")

    @web.post("/explain-video")
    async def explain_video(
        payload: ExplainVideoPayload,
        x_mirvo_secret: Optional[str] = Header(default=None),
        authorization: Optional[str] = Header(default=None),
    ):
        verify_secret(x_mirvo_secret, authorization)

        gemini_key = os.environ.get("GEMINI_API_KEY", "").strip()
        dashscope_key = os.environ.get("DASHSCOPE_API_KEY", "").strip()
        if not gemini_key and not dashscope_key:
            raise HTTPException(status_code=500, detail="GEMINI_API_KEY is not configured")

        frames = [f.strip() for f in payload.frames[:15] if isinstance(f, str) and f.strip()]
        transcript_text = (payload.transcript or "").strip()
        if payload.youtubeUrl and not frames:
            yt_frames = await _fetch_youtube_public_previews(payload.youtubeUrl)
            if yt_frames:
                frames = yt_frames

        clean_audio = (payload.audioBase64 or "").strip()
        if "," in clean_audio and clean_audio.startswith("data:"):
            clean_audio = clean_audio.split(",", 1)[1].strip()
        audio_mime = (payload.audioMime or "audio/mp3").strip()

        if not frames and not clean_audio and not transcript_text and not (payload.topic or payload.notes or payload.youtubeUrl):
            raise HTTPException(status_code=400, detail="No frames, audio, transcript, or topic provided")

        context_lines = []
        if payload.topic:
            context_lines.append(f"Mavzu: {payload.topic}")
        if payload.notes:
            context_lines.append(f"Foydalanuvchi izohi: {payload.notes}")
        if payload.youtubeUrl:
            context_lines.append(f"YouTube havola: {payload.youtubeUrl}")
        if transcript_text:
            context_lines.append(f"YouTube subtitr / transkript:\n{transcript_text}")
        context_lines.append(f"Til: {payload.language or 'uz'}")
        context_lines.append(f"Kadrlar soni: {len(frames)}, Audio ilova: {'ha' if clean_audio else 'yoq'}")

        if gemini_key:
            gemini_parts: List[Dict[str, Any]] = [
                {"text": EXPLAIN_VIDEO_PROMPT + "\n\n" + "\n".join(context_lines)}
            ]
            for frame in frames:
                if frame.startswith("data:image/"):
                    header, b64 = frame.split(",", 1)
                    mime = header.split(";")[0].replace("data:", "") or "image/jpeg"
                else:
                    mime, b64 = "image/jpeg", frame
                gemini_parts.append({"inlineData": {"mimeType": mime, "data": b64}})
            if clean_audio:
                gemini_parts.append({"inlineData": {"mimeType": audio_mime, "data": clean_audio}})

            async with httpx.AsyncClient(timeout=90.0) as client:
                resp = await client.post(
                    "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent",
                    params={"key": gemini_key},
                    headers={"Content-Type": "application/json"},
                    json={
                        "contents": [{"parts": gemini_parts}],
                        "generationConfig": {"responseMimeType": "application/json"},
                    },
                )
                if resp.status_code < 400:
                    gdata = resp.json()
                    raw_text = (
                        gdata.get("candidates", [{}])[0]
                        .get("content", {})
                        .get("parts", [{}])[0]
                        .get("text", "")
                    )
                    lesson_json = _extract_json(raw_text)
                    usage = gdata.get("usageMetadata") or {}
                    if isinstance(lesson_json, dict) and usage:
                        lesson_json["token_usage"] = {
                            "prompt_tokens": int(usage.get("promptTokenCount", 0) or 0),
                            "output_tokens": int(usage.get("candidatesTokenCount", 0) or 0),
                            "total_tokens": int(usage.get("totalTokenCount", 0) or 0),
                            "cost_usd": 0.0,
                            "llm_calls": 1,
                        }
                    return {
                        "lesson": lesson_json,
                        "stage": "modal-backend",
                        "provider": "modal-gemini",
                    }
                if not dashscope_key:
                    raise HTTPException(
                        status_code=502,
                        detail=f"Gemini error {resp.status_code}: {resp.text[:300]}",
                    )

        content_parts: List[Dict[str, Any]] = [
            {
                "type": "text",
                "text": EXPLAIN_VIDEO_PROMPT + "\n\n" + "\n".join(context_lines),
            }
        ]
        for frame in frames:
            url = (
                frame
                if frame.startswith("data:image/")
                else f"data:image/jpeg;base64,{frame}"
            )
            content_parts.append({"type": "image_url", "image_url": {"url": url}})
        if clean_audio:
            fmt = "wav" if "wav" in audio_mime else "mp3"
            content_parts.append(
                {"type": "input_audio", "input_audio": {"data": clean_audio, "format": fmt}}
            )

        if clean_audio:
            dash_body: Dict[str, Any] = {
                "model": "qwen3.8-omni-flash",
                "modalities": ["text"],
                "enable_thinking": False,
                "messages": [{"role": "user", "content": content_parts}],
                "response_format": {"type": "json_object"},
            }
        else:
            dash_body = {
                "model": "qwen-vl-plus" if frames else "qwen-plus",
                "messages": [{"role": "user", "content": content_parts}],
                "temperature": 0.25,
                "response_format": {"type": "json_object"},
            }

        async with httpx.AsyncClient(timeout=90.0) as client:
            resp = await client.post(
                f"{DASHSCOPE_BASE_URL}/chat/completions",
                headers={
                    "Authorization": f"Bearer {dashscope_key}",
                    "Content-Type": "application/json",
                },
                json=dash_body,
            )
            if resp.status_code >= 400:
                raise HTTPException(
                    status_code=502,
                    detail=f"DashScope error {resp.status_code}: {resp.text[:300]}",
                )
            data = resp.json()

        raw_content = (
            data.get("choices", [{}])[0].get("message", {}).get("content", "")
        )
        lesson_json = _extract_json(raw_content)
        usage = data.get("usage") or {}
        if isinstance(lesson_json, dict) and usage:
            lesson_json["token_usage"] = {
                "prompt_tokens": int(usage.get("prompt_tokens", 0) or 0),
                "output_tokens": int(usage.get("completion_tokens", 0) or 0),
                "total_tokens": int(usage.get("total_tokens", 0) or 0),
                "cost_usd": 0.0,
                "llm_calls": 1,
            }

        return {
            "lesson": lesson_json,
            "stage": "modal-backend",
            "provider": "modal-qwen-vl",
        }

    @web.post("/api/generate-lesson")
    async def generate_uz3d_lesson(
        payload: GenerateLessonPayload,
        x_mirvo_secret: Optional[str] = Header(default=None),
        authorization: Optional[str] = Header(default=None),
    ):
        verify_secret(x_mirvo_secret, authorization)

        supabase_url = os.environ.get("SUPABASE_URL", "").strip().rstrip("/")
        supabase_key = os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "").strip()

        # 1. Check Supabase cache by video_id ($0 repeat cost)
        if payload.video_id and supabase_url and supabase_key:
            async with httpx.AsyncClient(timeout=10.0) as client:
                cache_resp = await client.get(
                    f"{supabase_url}/rest/v1/uz3d_lessons",
                    params={"video_id": f"eq.{payload.video_id}", "select": "payload_json", "limit": "1"},
                    headers={
                        "apikey": supabase_key,
                        "Authorization": f"Bearer {supabase_key}",
                    },
                )
                if cache_resp.status_code == 200:
                    rows = cache_resp.json()
                    if isinstance(rows, list) and rows:
                        cached_payload = rows[0].get("payload_json")
                        if isinstance(cached_payload, dict):
                            cached_payload["cached"] = True
                            return cached_payload

        dashscope_key = os.environ.get("DASHSCOPE_API_KEY", "").strip()
        if not dashscope_key:
            raise HTTPException(status_code=500, detail="DASHSCOPE_API_KEY is not configured")

        effective_subtitles = (payload.subtitles or "").strip()
        effective_image = (payload.image_base64 or "").strip()
        if payload.video_id and not effective_image:
            yt_frames = await _fetch_youtube_public_previews(payload.video_id)
            if yt_frames:
                effective_image = yt_frames[0]

        from openai import AsyncOpenAI

        client = AsyncOpenAI(
            api_key=dashscope_key,
            base_url=DASHSCOPE_BASE_URL,
        )

        system_prompt = (
            "You are Uz3D AI Tutor. Output ONLY valid JSON matching:\n"
            '{"lesson_id":"string","selected_model_id":"electric_motor|human_heart|atom_bohr|plant_cell|none_2d_board",'
            '"model_glb_url":null,"lesson_title_uz":"string","segments":[{"start_sec":0,"end_sec":20,'
            '"uzbek_title":"string","uzbek_explanation":"string","camera_hotspot":"overview|stator_coil|rotor_armature|commutator_brushes|right_atrium|left_ventricle|aorta_arch|nucleus_protons|electron_orbit_1|valence_shell|nucleus|chloroplast|mitochondria",'
            '"emoji_mimic":"explaining|amazed|thinking|happy|warning","key_formula_or_term":"string|null"}]}'
        )

        user_content: List[Dict[str, Any]] = [
            {
                "type": "text",
                "text": (
                    f"Mavzu: {payload.topic or 'Dars tahlili'}\n"
                    f"Subtitrlar:\n{effective_subtitles[:14000]}"
                ),
            }
        ]
        if effective_image:
            img_url = (
                effective_image
                if effective_image.startswith("data:")
                else f"data:{payload.image_mime or 'image/jpeg'};base64,{effective_image}"
            )
            user_content.append({"type": "image_url", "image_url": {"url": img_url}})
        if payload.audio_base64:
            clean_audio = payload.audio_base64.split(",", 1)[-1]
            user_content.append(
                {"type": "input_audio", "input_audio": {"data": clean_audio, "format": "mp3"}}
            )

        completion = await client.chat.completions.create(
            model="qwen3.8-omni-flash",
            modalities=["text"],
            extra_body={"enable_thinking": False},
            messages=[
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_content},
            ],
            response_format={"type": "json_object"},
        )

        raw_text = completion.choices[0].message.content or ""
        lesson_json = _extract_json(raw_text)
        lesson_json["cached"] = False
        lesson_json["provider"] = "qwen3.8-omni-flash"

        if payload.video_id and supabase_url and supabase_key:
            async with httpx.AsyncClient(timeout=10.0) as sb:
                await sb.post(
                    f"{supabase_url}/rest/v1/uz3d_lessons",
                    headers={
                        "apikey": supabase_key,
                        "Authorization": f"Bearer {supabase_key}",
                        "Content-Type": "application/json",
                        "Prefer": "resolution=merge-duplicates",
                    },
                    json={"video_id": payload.video_id, "payload_json": lesson_json},
                )

        return lesson_json

    return web
