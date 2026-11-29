#!/usr/bin/env python3
"""nmcGen Universal Story3D Renderer (Three.js + Indonesian Neural TTS + NumPy Foley + Chrome CDP + FFmpeg).

Compiles ANY nmcGen Story3D JSON specification (story3d.json) into a deterministic 1080p H.264/AAC MP4:
- Strict narration vs dialogue lip-sync separation:
  * speech.kind == "narration" -> narrated voiceover only (ZERO character mouth lip-sync)
  * speech.kind == "dialogue"  -> character-voiced speech + 30fps vocal envelope driving that character's 3D mouth
- Automatic outdoor vs muffled-indoor weather acoustics following each shot's isIndoor flag
- Mood-matched procedural 48 kHz soundtrack + synced Foley SFX + sidechain ducking
- Offline Three.js ESM + shared story3d_runtime.mjs (100% identical to nmcGen browser preview)
"""

from __future__ import annotations

import argparse
import asyncio
import base64
import http.server
import json
import mimetypes
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import time
import urllib.request
import wave
from pathlib import Path

import numpy as np
import websockets

SR = 48000

CHROME_CANDIDATES = [
    Path(r"C:\Program Files\Google\Chrome\Application\chrome.exe"),
    Path(r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe"),
    Path(r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"),
    Path(r"C:\Program Files\Microsoft\Edge\Application\msedge.exe"),
    Path("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"),
    Path("/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge"),
    Path("/usr/bin/google-chrome"),
    Path("/usr/bin/chromium"),
    Path("/usr/bin/chromium-browser"),
]

SHELL_HTML = """<!doctype html>
<html lang="id">
<head>
  <meta charset="utf-8" />
  <title>nmcGen Story3D Renderer</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body { width: 100%; height: 100%; overflow: hidden; background: #04070a; }
    #stage { position: relative; }
    #gl, #hud { position: absolute; left: 0; top: 0; display: block; }
    #hud { pointer-events: none; }
  </style>
  <script type="importmap">
  {
    "imports": {
      "three": "/vendor/three/three.module.js"
    }
  }
  </script>
</head>
<body>
  <div id="stage">
    <canvas id="gl"></canvas>
    <canvas id="hud"></canvas>
  </div>
  <script type="module">
    import * as THREE from "three";
    import { createStory3DStage } from "/story3d_runtime.mjs";

    async function boot() {
      try {
        const spec = await (await fetch("/story3d.json")).json();
        let voiceEnv = null;
        try {
          const vRes = await fetch("/voice_envelope.json");
          if (vRes.ok) voiceEnv = await vRes.json();
        } catch {}

        const stageEl = document.getElementById("stage");
        const gl = document.getElementById("gl");
        const hud = document.getElementById("hud");
        stageEl.style.width = spec.width + "px";
        stageEl.style.height = spec.height + "px";
        gl.width = spec.width;
        gl.height = spec.height;
        hud.width = spec.width;
        hud.height = spec.height;

        const ctrl = createStory3DStage(THREE, { glCanvas: gl, hudCanvas: hud, spec, voiceEnv });
        window.setVideoTime = (t) => ctrl.setTime(t);
        ctrl.setTime(0);
        window.__SCENE_READY__ = true;
      } catch (err) {
        window.__SCENE_ERROR__ = String(err && err.stack ? err.stack : err);
        console.error(err);
      }
    }
    boot();
  </script>
</body>
</html>
"""


def find_chrome() -> Path:
    for p in CHROME_CANDIDATES:
        if p.exists():
            return p
    for name in ("chrome", "google-chrome", "chromium", "msedge"):
        found = shutil.which(name)
        if found:
            return Path(found)
    raise FileNotFoundError("Chrome/Edge tidak ditemukan untuk render 3D CDP.")


def free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


def smoothstep(e0: float, e1: float, x: np.ndarray) -> np.ndarray:
    if e1 <= e0:
        return (x >= e1).astype(np.float64)
    t = np.clip((x - e0) / (e1 - e0), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def band_noise(n: int, seed: int, fast_win: int = 12, slow_win: int = 90) -> np.ndarray:
    rng = np.random.default_rng(seed)
    w = rng.standard_normal(n)
    lo = np.convolve(w, np.ones(fast_win, dtype=np.float64) / fast_win, mode="same")
    vlo = np.convolve(w, np.ones(slow_win, dtype=np.float64) / slow_win, mode="same")
    return lo - vlo


def highpass_simple(x: np.ndarray, win: int = 36) -> np.ndarray:
    return x - np.convolve(x, np.ones(win, dtype=np.float64) / win, mode="same")


def lowpass_simple(x: np.ndarray, win: int = 12) -> np.ndarray:
    return np.convolve(x, np.ones(win, dtype=np.float64) / win, mode="same")


def add_delay_tap(dst: np.ndarray, src: np.ndarray, delay_ms: float, gain: float) -> None:
    d = int(round(delay_ms * 0.001 * SR))
    if d <= 0 or d >= len(dst):
        return
    m = min(len(src), len(dst) - d)
    dst[d : d + m] += src[:m] * gain


def add_event(left: np.ndarray, right: np.ndarray, ts: float, sig_l: np.ndarray, sig_r: np.ndarray | None = None) -> None:
    if sig_r is None:
        sig_r = sig_l
    idx = int(round(ts * SR))
    if idx < 0 or idx >= len(left):
        return
    end = min(len(left), idx + len(sig_l))
    m = end - idx
    if m > 0:
        left[idx:end] += sig_l[:m]
        right[idx:end] += sig_r[:m]


def decode_audio_to_mono_f64(audio_path: Path, tempo: float = 1.0) -> np.ndarray:
    cmd = ["ffmpeg", "-v", "error", "-y", "-i", str(audio_path)]
    if abs(tempo - 1.0) > 1e-3:
        t_val = max(0.85, min(1.48, tempo))
        cmd += ["-af", f"atempo={t_val:.4f}"]
    cmd += ["-ac", "1", "-ar", str(SR), "-f", "f32le", "-"]
    proc = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, check=False)
    if proc.returncode != 0:
        raise RuntimeError(f"FFmpeg audio decode failed: {proc.stderr.decode('utf-8', 'replace')}")
    return np.frombuffer(proc.stdout, dtype=np.float32).astype(np.float64)


def trim_silence(sig: np.ndarray, thresh: float = 0.008, pad_sec: float = 0.035) -> np.ndarray:
    if len(sig) == 0:
        return sig
    idx = np.flatnonzero(np.abs(sig) > thresh)
    if len(idx) == 0:
        return sig
    pad = int(pad_sec * SR)
    lo = max(0, int(idx[0]) - pad)
    hi = min(len(sig), int(idx[-1]) + pad)
    out = sig[lo:hi].copy()
    fade = min(int(0.015 * SR), len(out) // 4)
    if fade > 1:
        ramp = np.linspace(0.0, 1.0, fade)
        out[:fade] *= ramp
        out[-fade:] *= ramp[::-1]
    return out


def apply_vocal_fx(mono: np.ndarray, fx_kind: str, gain: float) -> tuple[np.ndarray, np.ndarray]:
    peak = max(float(np.max(np.abs(mono))), 1e-6)
    x = mono * (0.76 / peak)
    tail = int(0.32 * SR)
    buf_l = np.zeros(len(x) + tail, dtype=np.float64)
    buf_r = np.zeros(len(x) + tail, dtype=np.float64)

    if fx_kind == "whisper":
        breath = highpass_simple(x, 26)
        dark = lowpass_simple(x, 22)
        core = x * 0.62 + breath * 0.68 + dark * 0.42
        buf_l[: len(core)] += core * 1.05
        buf_r[: len(core)] += core * 0.72
        add_delay_tap(buf_r, core, 19.0, 0.62)
        add_delay_tap(buf_l, breath, 48.0, 0.28)
        add_delay_tap(buf_r, breath, 67.0, 0.30)
        add_delay_tap(buf_l, dark, 125.0, 0.16)
        add_delay_tap(buf_r, dark, 145.0, 0.16)
    elif fx_kind == "elder_room":
        warm = x * 0.88 + lowpass_simple(x, 18) * 0.28
        buf_l[: len(warm)] += warm * 0.96
        buf_r[: len(warm)] += warm * 0.90
        add_delay_tap(buf_l, warm, 29.0, 0.22)
        add_delay_tap(buf_r, warm, 37.0, 0.24)
        add_delay_tap(buf_l, lowpass_simple(warm, 14), 78.0, 0.14)
        add_delay_tap(buf_r, lowpass_simple(warm, 14), 92.0, 0.14)
    elif fx_kind in ("indoor", "panic_shout"):
        pres = x + highpass_simple(x, 42) * (0.18 if fx_kind == "panic_shout" else 0.10)
        buf_l[: len(pres)] += pres
        buf_r[: len(pres)] += pres
        tap_g = 0.22 if fx_kind == "panic_shout" else 0.15
        add_delay_tap(buf_l, pres, 24.0, tap_g)
        add_delay_tap(buf_r, pres, 31.0, tap_g)
    else:
        # Clean intimate narrator / outdoor voice
        pres = x + highpass_simple(x, 48) * 0.10
        buf_l[: len(pres)] += pres
        buf_r[: len(pres)] += pres
        add_delay_tap(buf_l, lowpass_simple(pres, 16), 50.0, 0.08)
        add_delay_tap(buf_r, lowpass_simple(pres, 16), 60.0, 0.08)

    return buf_l * gain, buf_r * gain


async def generate_narration_and_envelopes(
    spec: dict, work_dir: Path, enable_tts: bool = True
) -> tuple[np.ndarray, np.ndarray, dict]:
    dur = float(spec["duration"])
    fps = int(spec.get("fps", 30))
    total_samples = int(round(dur * SR))
    total_frames = int(round(dur * fps))
    final_cut = float(spec.get("finalCutSec", dur))
    voice_l = np.zeros(total_samples, dtype=np.float64)
    voice_r = np.zeros(total_samples, dtype=np.float64)

    cast_by_id = {c["id"]: c for c in spec.get("cast", [])}
    # Lip-sync envelopes ONLY exist for cast character IDs (NEVER for "narrator"!)
    speaker_dry: dict[str, np.ndarray] = {cid: np.zeros(total_samples, dtype=np.float64) for cid in cast_by_id}

    if not enable_tts:
        return voice_l, voice_r, {"fps": fps, "frames": total_frames, "envelopes": {}}

    try:
        import edge_tts  # type: ignore
    except Exception:
        print("edge-tts tidak tersedia; lanjutkan render 3D tanpa suara TTS.", file=sys.stderr)
        return voice_l, voice_r, {"fps": fps, "frames": total_frames, "envelopes": {}}

    narrator_voice = str(spec.get("narratorVoice") or "id-ID-ArdiNeural")
    shots = spec.get("shots", [])
    tts_dir = work_dir / "tts_clips"
    tts_dir.mkdir(parents=True, exist_ok=True)

    for i, sh in enumerate(shots):
        sp = sh.get("speech") or {}
        kind = sp.get("kind", "none")
        spoken = str(sp.get("spokenText") or sp.get("text") or "").strip()
        if kind == "none" or not spoken:
            continue
        if kind == "narration" and narrator_voice == "none":
            continue

        speaker_id = str(sp.get("speakerId") or "narrator")
        is_dialogue = kind == "dialogue" and bool(sp.get("lipSync", False))
        whisper = bool(sp.get("whisper", False))
        is_indoor = bool(sh.get("isIndoor", True))

        if kind == "narration":
            voice_name = narrator_voice
            rate = "+8%"
            pitch = "-3Hz" if "Ardi" in voice_name else "-2Hz"
            fx_kind = "narrator"
            gain = 1.06
        else:
            ch = cast_by_id.get(speaker_id) or {}
            vp = ch.get("voice") or {}
            voice_name = str(vp.get("voice") or "id-ID-ArdiNeural")
            rate = str(vp.get("rate") or "+10%")
            pitch = str(vp.get("pitch") or "-2Hz")
            if whisper:
                pitch = "-22Hz"
                rate = "+2%"
                fx_kind = "whisper"
                gain = 1.24
            elif sh.get("action") == "run_escape":
                rate = "+15%"
                pitch = "+5Hz"
                fx_kind = "panic_shout"
                gain = 1.16
            else:
                fx_kind = str(vp.get("fx") or ("indoor" if is_indoor else "outdoor"))
                gain = 1.12

        mp3_path = tts_dir / f"shot_{i:03d}_{kind}.mp3"
        try:
            comm = edge_tts.Communicate(text=spoken, voice=voice_name, rate=rate, pitch=pitch)
            await comm.save(str(mp3_path))
            raw = trim_silence(decode_audio_to_mono_f64(mp3_path, tempo=1.0))
        except Exception as exc:
            print(f"TTS dilewati pada shot {i + 1}: {exc}", file=sys.stderr)
            continue

        start_s = float(sp.get("start", float(sh["start"]) + 0.25))
        max_end = min(float(sh["end"]) - 0.12, final_cut - 0.14)
        if i + 1 < len(shots):
            nxt_sp = shots[i + 1].get("speech") or {}
            if nxt_sp.get("kind", "none") != "none":
                max_end = min(max_end, float(nxt_sp.get("start", shots[i + 1]["start"])) - 0.12)
        avail = max(0.75, max_end - start_s)
        raw_dur = len(raw) / SR
        if raw_dur > avail:
            tempo = min(1.45, (raw_dur / avail) * 1.02)
            raw = trim_silence(decode_audio_to_mono_f64(mp3_path, tempo=tempo))

        fx_l, fx_r = apply_vocal_fx(raw, fx_kind, gain)
        idx = int(round(start_s * SR))
        end_idx = min(total_samples, idx + len(fx_l))
        m = end_idx - idx
        if m > 0:
            voice_l[idx:end_idx] += fx_l[:m]
            voice_r[idx:end_idx] += fx_r[:m]

        # STRICT RULE: Only dialogue shots feed character lip-sync envelopes; narration leaves mouths still!
        if is_dialogue and speaker_id in speaker_dry:
            m_dry = min(total_samples - idx, len(raw))
            if m_dry > 0:
                speaker_dry[speaker_id][idx : idx + m_dry] += np.abs(raw[:m_dry])

    spf = SR // fps
    envelopes: dict[str, list[float]] = {}
    for cid, arr in speaker_dry.items():
        if not np.any(arr > 0.005):
            envelopes[cid] = [0.0] * total_frames
            continue
        p92 = max(float(np.percentile(arr[arr > 0.005], 92)), 0.05)
        vals = []
        for f in range(total_frames):
            seg = arr[f * spf : (f + 1) * spf]
            rms = float(np.sqrt(np.mean(seg * seg))) if len(seg) > 0 else 0.0
            vals.append(round(min(1.0, max(0.0, (rms / p92) ** 0.72)), 3))
        envelopes[cid] = vals

    return voice_l, voice_r, {"fps": fps, "frames": total_frames, "envelopes": envelopes}


# ---------- 48 kHz Procedural Indoor/Outdoor Weather + Mood Score + Synced Foley ----------

def make_scissor_snip(seed: int, intense: bool = False) -> np.ndarray:
    dur = 0.22 if not intense else 0.34
    n = int(dur * SR)
    tau = np.arange(n, dtype=np.float64) / SR
    rng = np.random.default_rng(seed)
    scrape = (
        0.16 * np.sin(2.0 * np.pi * (2850.0 + 1100.0 * tau) * tau)
        + 0.12 * np.sin(2.0 * np.pi * 4620.0 * tau)
        + 0.14 * rng.standard_normal(n)
    ) * np.exp(-tau * (26.0 if not intense else 18.0)) * smoothstep(0.0, 0.008, tau)
    click_t = np.maximum(0.0, tau - 0.032)
    click = (tau >= 0.032).astype(np.float64) * (
        0.34 * np.sin(2.0 * np.pi * 3920.0 * click_t) + 0.22 * np.sin(2.0 * np.pi * 5840.0 * click_t)
    ) * np.exp(-click_t * 85.0)
    return (scrape + click) * (1.42 if intense else 0.92)


def make_wet_footstep(seed: int) -> np.ndarray:
    n = int(0.16 * SR)
    tau = np.arange(n, dtype=np.float64) / SR
    thud = 0.24 * np.sin(2.0 * np.pi * (95.0 - 45.0 * tau / 0.16) * tau) * np.exp(-tau * 28.0)
    splash = band_noise(n, seed, 6, 36) * 0.20 * np.exp(-tau * 22.0) * smoothstep(0.0, 0.015, tau)
    return thud + splash


def make_door_creak() -> np.ndarray:
    dur = 0.95
    n = int(dur * SR)
    tau = np.arange(n, dtype=np.float64) / SR
    f = 240.0 + 95.0 * np.sin(2.0 * np.pi * 1.4 * tau) + 45.0 * tau
    ph = 2.0 * np.pi * np.cumsum(f) / SR
    return (0.14 * np.sin(ph) + 0.08 * np.sin(2.0 * ph)) * np.sin(np.pi * tau / dur)


def make_sub_boom(dur: float = 0.85, amp: float = 0.48) -> np.ndarray:
    n = int(dur * SR)
    tau = np.arange(n, dtype=np.float64) / SR
    ph = 2.0 * np.pi * (88.0 * tau - 0.5 * (56.0 / dur) * tau * tau)
    return amp * np.sin(ph) * np.exp(-tau * 3.8) * smoothstep(0.0, 0.015, tau)


def make_horror_riser(dur: float = 1.25, amp: float = 0.20) -> np.ndarray:
    n = int(dur * SR)
    tau = np.arange(n, dtype=np.float64) / SR
    p1 = 2.0 * np.pi * np.cumsum(440.0 + 240.0 * (tau / dur) ** 2) / SR
    p2 = 2.0 * np.pi * np.cumsum(466.16 + 275.0 * (tau / dur) ** 2) / SR
    env = smoothstep(0.0, dur * 0.72, tau) * (1.0 - smoothstep(dur * 0.86, dur, tau))
    return amp * (0.55 * np.sin(p1) + 0.45 * np.sin(p2)) * env


def build_final_soundtrack(
    spec: dict,
    voice_l: np.ndarray,
    voice_r: np.ndarray,
    out_wav: Path,
    custom_audio: Path | None = None,
) -> Path:
    dur = float(spec["duration"])
    mood = str(spec.get("mood", "horror"))
    weather = str(spec.get("weather", "rain"))
    shots = spec.get("shots", [])
    n = int(round(dur * SR))
    t = np.arange(n, dtype=np.float64) / SR

    # 1. Dynamic Outdoor vs Muffled-Indoor Ambience Mask computed directly from each shot's isIndoor flag!
    outdoor_raw = np.ones(n, dtype=np.float64)
    neon_mask = np.zeros(n, dtype=np.float64)
    for sh in shots:
        i0 = max(0, int(round(float(sh["start"]) * SR)))
        i1 = min(n, int(round(float(sh["end"]) * SR)))
        if sh.get("isIndoor", True):
            outdoor_raw[i0:i1] = 0.36
        if sh.get("lighting") in ("neon_flicker", "red_alert", "neon_cold") and sh.get("isIndoor", True):
            neon_mask[i0:i1] = 1.0
    # Smooth 280ms indoor/outdoor acoustic crossfade
    sm_win = max(1, int(0.28 * SR))
    outdoor_gain = np.convolve(outdoor_raw, np.ones(sm_win, dtype=np.float64) / sm_win, mode="same")

    left = np.zeros(n, dtype=np.float64)
    right = np.zeros(n, dtype=np.float64)

    if weather == "rain":
        left += band_noise(n, 3101, 12, 84) * 0.21 * outdoor_gain
        right += band_noise(n, 3102, 12, 84) * 0.21 * outdoor_gain
    elif weather in ("mist", "snow"):
        wind = band_noise(n, 3103, 36, 220) * (0.14 + 0.04 * np.sin(2.0 * np.pi * 0.22 * t)) * outdoor_gain
        left += wind
        right += wind * 0.92

    # 2. Mood Score Bed (or custom external audio file)
    if custom_audio and custom_audio.exists():
        ext = decode_audio_to_mono_f64(custom_audio, tempo=1.0)
        if len(ext) > 0:
            tiled = np.resize(ext, n)
            pk = max(float(np.max(np.abs(tiled))), 1e-6)
            bgm = tiled * (0.28 / pk)
            left += bgm
            right += bgm
    elif mood == "horror":
        tension = 0.52 + 0.48 * smoothstep(0.0, max(1.0, dur * 0.85), t)
        drone = (
            0.22 * np.sin(2.0 * np.pi * 46.0 * t)
            + 0.16 * np.sin(2.0 * np.pi * 48.2 * t)
            + 0.07 * np.sin(2.0 * np.pi * 69.3 * t)
        ) * tension
        left += drone * (1.0 + 0.07 * np.sin(2.0 * np.pi * 0.19 * t))
        right += drone * (1.0 - 0.07 * np.sin(2.0 * np.pi * 0.19 * t))
        buzz = (0.026 * np.sin(2.0 * np.pi * 100.0 * t) + 0.012 * np.sin(2.0 * np.pi * 200.0 * t)) * neon_mask
        left += buzz
        right += buzz * 0.85
        # Accelerating subtle heartbeat through middle/late acts
        bc = max(2.5, dur * 0.24)
        while bc < dur - 0.8:
            prog = (bc / max(1.0, dur))
            interval = max(0.62, 1.22 - prog * 0.52)
            for off, f0, f1, amp in ((0.0, 66.0, 29.0, 0.22), (0.19, 55.0, 27.0, 0.15)):
                d = int(0.17 * SR)
                tau = np.arange(d, dtype=np.float64) / SR
                ph = 2.0 * np.pi * (f0 * tau + 0.5 * (f1 - f0) / 0.17 * tau * tau)
                thump = amp * np.sin(ph) * np.exp(-tau * 18.0) * smoothstep(0.0, 0.014, tau)
                add_event(left, right, bc + off, thump)
            bc += interval
    elif mood == "action":
        pulse = (0.20 * np.sin(2.0 * np.pi * 55.0 * t) + 0.10 * np.sin(2.0 * np.pi * 110.0 * t)) * (
            0.55 + 0.45 * np.sin(2.0 * np.pi * 1.8 * t)
        )
        left += pulse
        right += pulse * 0.96
    elif mood == "studio":
        pad = 0.12 * np.sin(2.0 * np.pi * 110.0 * t) + 0.08 * np.sin(2.0 * np.pi * 164.81 * t) + 0.06 * np.sin(2.0 * np.pi * 220.0 * t)
        left += pad
        right += pad
    else:
        # Warm cinema drama pad
        swell = 0.65 + 0.35 * np.sin(2.0 * np.pi * 0.12 * t)
        pad = (
            0.14 * np.sin(2.0 * np.pi * 130.81 * t)
            + 0.11 * np.sin(2.0 * np.pi * 196.0 * t)
            + 0.07 * np.sin(2.0 * np.pi * 246.94 * t)
            + 0.05 * np.sin(2.0 * np.pi * 329.63 * t)
        ) * swell
        left += pad
        right += pad

    # 3. Synchronized Foley SFX Track (never dulled by voice ducking)
    fx_l = np.zeros(n, dtype=np.float64)
    fx_r = np.zeros(n, dtype=np.float64)
    fx_idx = 0
    for sh in shots:
        for ev in sh.get("sfx", []):
            kind = ev.get("kind")
            ts = float(ev.get("at", 0.0))
            fx_idx += 1
            if kind == "footstep":
                st = make_wet_footstep(4400 + fx_idx)
                add_event(fx_l, fx_r, ts, st * (0.85 if fx_idx % 2 == 0 else 1.0), st * (1.0 if fx_idx % 2 == 0 else 0.85))
            elif kind == "door_creak":
                cr = make_door_creak()
                add_event(fx_l, fx_r, ts, cr * 0.88, cr * 0.72)
            elif kind == "door_bang":
                add_event(fx_l, fx_r, ts, make_sub_boom(0.55, 0.58))
            elif kind == "snip":
                sn = make_scissor_snip(8800 + fx_idx, intense=bool(ev.get("intense", False)))
                add_event(fx_l, fx_r, ts, sn * 0.85, sn)
            elif kind == "sting":
                add_event(fx_l, fx_r, ts, make_sub_boom(1.0, 0.48) + make_horror_riser(1.0, 0.16)[: int(1.0 * SR)])
            elif kind == "spark":
                sn = int(0.24 * SR)
                sp = band_noise(sn, 9912 + fx_idx, 4, 24) * 0.42 * np.exp(-np.arange(sn) / SR * 14.0)
                add_event(fx_l, fx_r, ts, sp + make_sub_boom(0.7, 0.42)[:sn])
            elif kind == "boom":
                add_event(fx_l, fx_r, ts, make_sub_boom(0.75, 0.46))

    # 4. Mix Narration/Dialogue Stem with Smooth Sidechain Ducking (-4.5 dB on ambience bed)
    has_voice = float(np.max(np.abs(voice_l))) > 1e-4 or float(np.max(np.abs(voice_r))) > 1e-4
    if has_voice:
        v_mag = np.maximum(np.abs(voice_l), np.abs(voice_r))
        d_win = int(0.14 * SR)
        v_env = np.convolve(v_mag, np.ones(d_win, dtype=np.float64) / d_win, mode="same")
        duck = 1.0 - 0.44 * np.clip(v_env * 8.0, 0.0, 1.0)
        left = left * duck * 0.78 + fx_l * 0.86 + voice_l * 1.18
        right = right * duck * 0.78 + fx_r * 0.86 + voice_r * 1.18
    else:
        left = left * 0.90 + fx_l * 0.92
        right = right * 0.90 + fx_r * 0.92

    final_cut = float(spec.get("finalCutSec", dur))
    fade_out_env = 1.0 - smoothstep(final_cut - 0.04, final_cut + 0.04, t) if final_cut < dur - 0.05 else 1.0 - smoothstep(dur - 0.45, dur, t)
    env = smoothstep(0.0, 0.30, t) * fade_out_env
    left *= env
    right *= env

    left = np.tanh(left * 1.10) / np.tanh(1.10)
    right = np.tanh(right * 1.10) / np.tanh(1.10)
    peak = max(float(np.max(np.abs(left))), float(np.max(np.abs(right))), 1e-9)
    vol = min(1.0, max(0.2, float(spec.get("audioVolume", 0.88))))
    scale = (0.89 * vol) / peak
    pcm = np.clip(np.round(np.column_stack((left * scale, right * scale)) * 32767.0), -32768, 32767).astype("<i2")

    out_wav.parent.mkdir(parents=True, exist_ok=True)
    with wave.open(str(out_wav), "wb") as wf:
        wf.setnchannels(2)
        wf.setsampwidth(2)
        wf.setframerate(SR)
        wf.writeframes(pcm.tobytes())
    return out_wav


# ---------- Deterministic Chrome Headless CDP Capture -> FFmpeg MP4 ----------

def resolve_runtime_assets(spec_path: Path) -> tuple[Path, Path]:
    script_dir = Path(__file__).resolve().parent
    spec_dir = spec_path.resolve().parent

    runtime_candidates = [
        spec_dir / "story3d_runtime.mjs",
        script_dir / "story3d_runtime.mjs",
        script_dir.parent.parent / "lib" / "story3dRuntime.mjs",
    ]
    runtime_js = next((p for p in runtime_candidates if p.exists()), None)
    if not runtime_js:
        raise FileNotFoundError("story3d_runtime.mjs tidak ditemukan di dekat spec atau public/scripts.")

    vendor_candidates = [
        spec_dir / "vendor" / "three",
        script_dir.parent / "vendor" / "three",
        script_dir.parent.parent / "node_modules" / "three" / "build",
    ]
    three_dir = next((p for p in vendor_candidates if (p / "three.module.js").exists()), None)
    if not three_dir:
        raise FileNotFoundError("three.module.js tidak ditemukan di vendor/three atau node_modules/three/build.")
    return runtime_js, three_dir


def start_http_server(serve_dir: Path) -> tuple[http.server.ThreadingHTTPServer, int]:
    mimetypes.add_type("application/javascript", ".mjs")
    mimetypes.add_type("application/javascript", ".js")

    class QuietHandler(http.server.SimpleHTTPRequestHandler):
        def __init__(self, *args, **kwargs):
            super().__init__(*args, directory=str(serve_dir), **kwargs)

        def log_message(self, fmt, *args):
            return

    port = free_port()
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", port), QuietHandler)
    th = threading.Thread(target=srv.serve_forever, daemon=True)
    th.start()
    return srv, port


async def cdp_send(ws, cid: int, method: str, params: dict | None = None) -> dict:
    await ws.send(json.dumps({"id": cid, "method": method, "params": params or {}}))
    while True:
        msg = json.loads(await ws.recv())
        if msg.get("id") == cid:
            if "error" in msg:
                raise RuntimeError(f"CDP {method} error: {msg['error']}")
            return msg.get("result", {})


def wait_cdp_ws(debug_port: int, timeout: float = 20.0) -> str:
    deadline = time.time() + timeout
    url = f"http://127.0.0.1:{debug_port}/json/list"
    while time.time() < deadline:
        try:
            with urllib.request.urlopen(url, timeout=2) as r:
                pages = json.loads(r.read().decode("utf-8"))
                for pg in pages:
                    if pg.get("type") == "page" and pg.get("webSocketDebuggerUrl"):
                        return pg["webSocketDebuggerUrl"]
        except Exception:
            time.sleep(0.25)
    raise RuntimeError("Timeout menunggu Chrome CDP WebSocket.")


async def render_story3d_mp4(
    spec_path: Path,
    out_mp4: Path,
    custom_audio: Path | None = None,
    use_cpu: bool = False,
    enable_tts: bool = True,
    preview_dir: Path | None = None,
    quiet: bool = False,
) -> dict:
    t0 = time.perf_counter()
    spec = json.loads(spec_path.read_text(encoding="utf-8"))
    width = int(spec["width"])
    height = int(spec["height"])
    fps = int(spec.get("fps", 30))
    dur = float(spec["duration"])
    total_frames = int(round(dur * fps))

    runtime_js, three_dir = resolve_runtime_assets(spec_path)
    chrome_bin = find_chrome()

    with tempfile.TemporaryDirectory(prefix="nmcgen-story3d-") as td:
        work_dir = Path(td)
        serve_dir = work_dir / "www"
        (serve_dir / "vendor" / "three").mkdir(parents=True, exist_ok=True)

        shutil.copyfile(runtime_js, serve_dir / "story3d_runtime.mjs")
        shutil.copyfile(three_dir / "three.module.js", serve_dir / "vendor" / "three" / "three.module.js")
        if (three_dir / "three.core.js").exists():
            shutil.copyfile(three_dir / "three.core.js", serve_dir / "vendor" / "three" / "three.core.js")
        (serve_dir / "story3d.json").write_text(json.dumps(spec, indent=2), encoding="utf-8")
        (serve_dir / "index.html").write_text(SHELL_HTML, encoding="utf-8")

        # 1. Generate Indonesian TTS narration/dialogue + 30fps dialogue lip-sync envelopes + soundtrack WAV
        voice_l, voice_r, voice_env = await generate_narration_and_envelopes(spec, work_dir, enable_tts=enable_tts)
        (serve_dir / "voice_envelope.json").write_text(json.dumps(voice_env), encoding="utf-8")
        audio_wav = work_dir / "soundtrack.wav"
        build_final_soundtrack(spec, voice_l, voice_r, audio_wav, custom_audio=custom_audio)

        # 2. Launch local HTTP + Chrome Headless CDP
        srv, http_port = start_http_server(serve_dir)
        debug_port = free_port()
        profile_dir = work_dir / "chrome_profile"
        chrome_args = [
            str(chrome_bin),
            "--headless=new",
            "--no-sandbox",
            "--disable-gpu-sandbox",
            "--disable-background-timer-throttling",
            "--disable-renderer-backgrounding",
            f"--remote-debugging-port={debug_port}",
            f"--user-data-dir={profile_dir}",
            f"--window-size={width},{height}",
            "--hide-scrollbars",
            "--mute-audio",
        ]
        if use_cpu:
            chrome_args += ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"]
        else:
            chrome_args += ["--use-gl=angle", "--use-angle=d3d11", "--ignore-gpu-blocklist"]
        chrome_args.append(f"http://127.0.0.1:{http_port}/index.html")

        chrome_proc = subprocess.Popen(chrome_args, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        ff_proc = None
        ff_log_f = None
        try:
            ws_url = wait_cdp_ws(debug_port)
            async with websockets.connect(ws_url, max_size=32 * 1024 * 1024) as ws:
                cid = 1
                await cdp_send(ws, cid, "Page.enable")
                cid += 1
                await cdp_send(
                    ws,
                    cid,
                    "Emulation.setDeviceMetricsOverride",
                    {"width": width, "height": height, "deviceScaleFactor": 1, "mobile": False},
                )
                cid += 1

                # Wait until Three.js scene boots cleanly
                for _ in range(120):
                    res = await cdp_send(
                        ws,
                        cid,
                        "Runtime.evaluate",
                        {"expression": "window.__SCENE_ERROR__ || (window.__SCENE_READY__ ? 'READY' : '')", "returnByValue": True},
                    )
                    cid += 1
                    val = res.get("result", {}).get("value", "")
                    if val == "READY":
                        break
                    if val:
                        raise RuntimeError(f"Story3D scene boot error: {val}")
                    await asyncio.sleep(0.15)
                else:
                    raise RuntimeError("Timeout menunggu inisialisasi Three.js Story3D.")

                if preview_dir is not None:
                    preview_dir.mkdir(parents=True, exist_ok=True)
                    shots = spec.get("shots", [])
                    saved = []
                    for sh in shots:
                        mid_t = float(sh["start"]) + float(sh["duration"]) * 0.55
                        await cdp_send(ws, cid, "Runtime.evaluate", {"expression": f"window.setVideoTime({mid_t:.4f})", "returnByValue": True})
                        cid += 1
                        shot_res = await cdp_send(ws, cid, "Page.captureScreenshot", {"format": "jpeg", "quality": 90})
                        cid += 1
                        p_out = preview_dir / f"{sh['id']}.jpg"
                        p_out.write_bytes(base64.b64decode(shot_res["data"]))
                        saved.append(str(p_out))
                    return {"ok": True, "previews": saved, "render_sec": round(time.perf_counter() - t0, 2)}

                out_mp4.parent.mkdir(parents=True, exist_ok=True)
                ff_log_path = work_dir / "ffmpeg.log"
                ff_log_f = open(ff_log_path, "wb")
                ff_cmd = [
                    "ffmpeg",
                    "-y",
                    "-v",
                    "warning",
                    "-f",
                    "image2pipe",
                    "-vcodec",
                    "mjpeg",
                    "-r",
                    str(fps),
                    "-i",
                    "-",
                    "-i",
                    str(audio_wav),
                    "-map",
                    "0:v:0",
                    "-map",
                    "1:a:0",
                    "-c:v",
                    "libx264",
                    "-preset",
                    "medium",
                    "-crf",
                    "19",
                    "-maxrate",
                    "12M",
                    "-bufsize",
                    "24M",
                    "-pix_fmt",
                    "yuv420p",
                    "-c:a",
                    "aac",
                    "-b:a",
                    "192k",
                    "-ar",
                    str(SR),
                    "-movflags",
                    "+faststart",
                    "-shortest",
                    str(out_mp4),
                ]
                ff_proc = subprocess.Popen(ff_cmd, stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=ff_log_f)
                assert ff_proc.stdin is not None

                for f in range(total_frames):
                    t_sec = f / fps
                    await cdp_send(
                        ws,
                        cid,
                        "Runtime.evaluate",
                        {"expression": f"window.setVideoTime({t_sec:.6f})", "returnByValue": True},
                    )
                    cid += 1
                    shot_res = await cdp_send(ws, cid, "Page.captureScreenshot", {"format": "jpeg", "quality": 92})
                    cid += 1
                    ff_proc.stdin.write(base64.b64decode(shot_res["data"]))
                    if not quiet and ((f + 1) % 60 == 0 or f + 1 == total_frames):
                        print(f"Rendered {f + 1}/{total_frames} frames ({time.perf_counter() - t0:.1f}s)", flush=True)

                ff_proc.stdin.close()
                rc = ff_proc.wait(timeout=120)
                ff_log_f.close()
                ff_log_f = None
                if rc != 0:
                    err_txt = ff_log_path.read_text(encoding="utf-8", errors="replace")
                    raise RuntimeError(f"FFmpeg encode failed (exit {rc}): {err_txt[-500:]}")
        finally:
            if ff_log_f is not None:
                try:
                    ff_log_f.close()
                except Exception:
                    pass
            if ff_proc is not None and ff_proc.poll() is None:
                ff_proc.kill()
            if chrome_proc.poll() is None:
                chrome_proc.terminate()
                try:
                    chrome_proc.wait(timeout=5)
                except Exception:
                    chrome_proc.kill()
            srv.shutdown()

    return {
        "ok": True,
        "output": str(out_mp4.resolve()),
        "width": width,
        "height": height,
        "fps": fps,
        "frames": total_frames,
        "duration_sec": round(dur, 3),
        "size_bytes": out_mp4.stat().st_size,
        "render_sec": round(time.perf_counter() - t0, 2),
    }


def main() -> int:
    ap = argparse.ArgumentParser(description="nmcGen Universal Story3D Chrome CDP + FFmpeg MP4 Renderer")
    ap.add_argument("--spec", required=True, help="Path ke story3d.json")
    ap.add_argument("--out", default="story3d_1080p.mp4", help="Path output MP4")
    ap.add_argument("--audio", default=None, help="Opsional file musik latar kustom (MP3/WAV)")
    ap.add_argument("--cpu", action="store_true", help="Gunakan SwiftShader CPU WebGL")
    ap.add_argument("--no-tts", action="store_true", help="Nonaktifkan sintesis suara narasi/dialog TTS")
    ap.add_argument("--preview", default=None, help="Hanya simpan preview keyframe JPG ke folder ini")
    ap.add_argument("--json", action="store_true", help="Cetak hasil JSON ringkas di baris terakhir stdout")
    args = ap.parse_args()

    res = asyncio.run(
        render_story3d_mp4(
            spec_path=Path(args.spec),
            out_mp4=Path(args.out),
            custom_audio=Path(args.audio) if args.audio else None,
            use_cpu=args.cpu,
            enable_tts=not args.no_tts,
            preview_dir=Path(args.preview) if args.preview else None,
            quiet=args.json,
        )
    )
    print(json.dumps(res))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
