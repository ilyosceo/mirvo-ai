#!/usr/bin/env python3
"""
One-time generator for Mirvik's 10 zero-latency Web Audio reflex SFX clips (`public/sfx/*.mp3`).
Uses your own Modal OmniVoice (`mirvo-ai-backend`) voice clone at `num_step=20` so main lesson speech
and 0ms reflex reactions share the exact same Mirvik voice!

Usage:
  MODAL_TTS_URL="https://<your-modal-endpoint>/speak" python scripts/generate_sfx.py
"""

from __future__ import annotations

import base64
import json
import os
import pathlib
import sys
import time
import urllib.error
import urllib.request
from typing import Dict, List

DEFAULT_MODAL_ENDPOINT = (
    "https://ilyosbekorolov135--mirvo-ai-backend-mirvikomnivoice-tts-app.us-east.modal.run/speak"
)

SFX_MANIFEST: List[Dict[str, str]] = [
    {
        "filename": "warm_1.mp3",
        "state": "eureka",
        "tts_mood": "celebrate",
        "text": "Aha, issiq, issiq!",
    },
    {
        "filename": "warm_2.mp3",
        "state": "friendly",
        "tts_mood": "friendly",
        "text": "Ana, juda yaqin qoldi!",
    },
    {
        "filename": "overshoot_1.mp3",
        "state": "teasing",
        "tts_mood": "friendly",
        "text": "E, o‘tib ketding-ku!",
    },
    {
        "filename": "overshoot_2.mp3",
        "state": "shocked",
        "tts_mood": "angry",
        "text": "Voy, sal ortga qayt!",
    },
    {
        "filename": "bullseye.mp3",
        "state": "celebrate",
        "tts_mood": "celebrate",
        "text": "Ana xolos, xuddi shu joy!",
    },
    {
        "filename": "shake.mp3",
        "state": "angry",
        "tts_mood": "angry",
        "text": "Hoy, doskani sindirasan!",
    },
    {
        "filename": "idle.mp3",
        "state": "sleepy",
        "tts_mood": "calm",
        "text": "Hey, uxlab qoldingmi?",
    },
    {
        "filename": "hmm_1.mp3",
        "state": "thinking",
        "tts_mood": "calm",
        "text": "Hmm, qani ko‘raylik...",
    },
    {
        "filename": "hmm_2.mp3",
        "state": "thinking",
        "tts_mood": "friendly",
        "text": "Shoshma-chi, hozir!",
    },
    {
        "filename": "deadpan.mp3",
        "state": "deadpan",
        "tts_mood": "calm",
        "text": "Bu yoqda nima qilyapsan?",
    },
]


def resolve_speak_url() -> str:
    raw = (
        os.environ.get("MODAL_TTS_URL")
        or os.environ.get("VITE_MODAL_TTS_URL")
        or DEFAULT_MODAL_ENDPOINT
    ).strip().rstrip("/")
    if not raw.endswith(("/speak", "/tts", "/mirvik/tts", "/api/speech/tts")):
        raw = f"{raw}/speak"
    return raw


def synthesize_clip(speak_url: str, text: str, tts_mood: str, num_step: int = 20) -> bytes:
    payload = json.dumps(
        {
            "text": text,
            "mood": tts_mood,
            "num_step": num_step,
            "format": "mp3",
        }
    ).encode("utf-8")

    headers = {
        "Content-Type": "application/json",
        "Accept": "audio/mpeg, application/json",
    }
    secret = os.environ.get("MIRVO_INTERNAL_SECRET", "").strip()
    if secret:
        headers["x-mirvo-secret"] = secret

    req = urllib.request.Request(speak_url, data=payload, headers=headers, method="POST")
    with urllib.request.urlopen(req, timeout=90) as resp:
        ctype = (resp.headers.get("Content-Type") or "").lower()
        raw_body = resp.read()
        if "application/json" in ctype:
            parsed = json.loads(raw_body.decode("utf-8"))
            b64 = parsed.get("audioBase64") or ""
            return base64.b64decode(b64) if b64 else b""
        return raw_body


def main() -> int:
    repo_root = pathlib.Path(__file__).resolve().parent.parent
    out_dir = repo_root / "public" / "sfx"
    out_dir.mkdir(parents=True, exist_ok=True)

    speak_url = resolve_speak_url()
    print(f"[generate_sfx] Endpoint: {speak_url}")
    print(f"[generate_sfx] Output:   {out_dir}")

    for idx, item in enumerate(SFX_MANIFEST, start=1):
        out_path = out_dir / item["filename"]
        t0 = time.time()
        try:
            audio_bytes = synthesize_clip(
                speak_url=speak_url,
                text=item["text"],
                tts_mood=item["tts_mood"],
                num_step=20,
            )
        except urllib.error.URLError as exc:
            print(f"  [{idx:02d}/10] FAILED {item['filename']}: {exc}", file=sys.stderr)
            return 1

        if not audio_bytes or len(audio_bytes) < 256:
            print(f"  [{idx:02d}/10] EMPTY  {item['filename']}", file=sys.stderr)
            return 1

        out_path.write_bytes(audio_bytes)
        elapsed = time.time() - t0
        print(
            f"  [{idx:02d}/10] OK {item['filename']:<16} ({len(audio_bytes) / 1024:5.1f} KB, {elapsed:.2f}s) -> {item['text']}"
        )

    print("[generate_sfx] All 10 Mirvik SFX MP3 files generated successfully!")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
