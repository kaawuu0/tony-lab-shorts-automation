"""Inside Out Studio V5 Soundtrack: broadcast mastered voice, 6 stereo music moods, lookahead spectral ducking & 2-pass -14 LUFS loudness.
Pure numpy/scipy/ffmpeg (no external paid APIs).

  python3 tools/mix.py [project=.]               -> data/mix.wav (48 kHz stereo, -14.0 LUFS / -1.5 dBTP)
  python3 tools/mix.py --bumper-sting <out.wav>  -> broadcast chapter transition sting (-14.0 LUFS)

Cue types: whoosh slide pop plop gulp boing bubbles sizzle sparkle thud slam tock zip alarm
           inhale heartbeat riser subDrop chime splash laser crunch (+ gain, dur, pan)
Music moods in script.json "music": "bed" | "tension" | "wonder" | "pulse" | "mystery" | "epic" | "none" | "audio/file.mp3"
"""
import argparse, json, math, re, shutil, subprocess, sys, tempfile
from pathlib import Path
import numpy as np
from scipy import signal
from scipy.io import wavfile

SR = 48000
TRUE_PEAK_CEILING_DB = -1.0
TRUE_PEAK_TARGET_DB = -1.5
rng = np.random.default_rng(11)


def lp(x, f, o=2): b, a = signal.butter(o, min(f, SR / 2 - 100) / (SR / 2), 'low'); return signal.lfilter(b, a, x, axis=0)
def hp(x, f, o=2): b, a = signal.butter(o, max(20, f) / (SR / 2), 'high'); return signal.lfilter(b, a, x, axis=0)
def bp(x, f0, f1, o=2): b, a = signal.butter(o, [max(20, f0) / (SR / 2), min(SR / 2 - 100, f1) / (SR / 2)], 'band'); return signal.lfilter(b, a, x, axis=0)
def db(x): return 10 ** (x / 20)
def tt(d): return np.arange(max(1, int(d * SR))) / SR
def env(n, a=0.005, r=None):
    e = np.ones(n); na = max(1, min(n, int(a * SR))); e[:na] = np.linspace(0, 1, na)
    rest = n - na
    if rest > 0:
        e[na:] = np.exp(-np.linspace(0, r or 5, rest))
    return e
def sweep(f0, f1, d, shape='exp'):
    d = max(0.01, float(d)) if np.isfinite(d) else 0.1
    f0 = max(20.0, float(f0)) if np.isfinite(f0) else 220.0
    f1 = max(20.0, float(f1)) if np.isfinite(f1) else 220.0
    t = tt(d); f = f0 * (f1 / f0) ** (t / max(1e-4, d)) if shape == 'exp' else f0 + (f1 - f0) * t / max(1e-4, d)
    return np.sin(2 * np.pi * np.cumsum(f) / SR)
def noise(d): return rng.standard_normal(max(1, int(d * SR)))


def _asymmetric_envelope(abs_sig: np.ndarray, attack_ms: float, release_ms: float) -> np.ndarray:
    a_att = float(np.exp(-1.0 / max(1.0, attack_ms * SR / 1000.0)))
    a_rel = float(np.exp(-1.0 / max(1.0, release_ms * SR / 1000.0)))
    out = np.empty_like(abs_sig)
    cur = 0.0
    for i, v in enumerate(abs_sig):
        coef = a_att if v > cur else a_rel
        cur = coef * cur + (1.0 - coef) * v
        out[i] = cur
    return out


def master_voice(v: np.ndarray) -> np.ndarray:
    """Broadcast deep-baritone studio condenser chain: 62Hz HPF, chest warmth/clarity EQ, subtle tube body, de-esser, 2.6:1 RMS compressor."""
    x = hp(v, 62, o=2)
    warmth = bp(x, 85, 185, o=1) * 0.34
    mud_cut = bp(x, 340, 580, o=1) * 0.14
    presence = bp(x, 2400, 4500, o=1) * 0.25
    air = hp(x, 9500, o=1) * 0.14
    x = np.tanh((x + warmth - mud_cut + presence + air) * 1.08) / 1.08

    # Dynamic de-esser on 6-9.5 kHz sibilance band
    sib = bp(x, 6000, 9500, o=2)
    sib_env = np.maximum(lp(np.abs(sib.mean(axis=1)), 45), 1e-6)
    pos = sib_env[sib_env > 1e-4]
    sib_thr = float(np.percentile(pos, 82)) if len(pos) else 0.08
    sib_cut = np.clip((sib_thr / sib_env) ** 0.55, 0.38, 1.0)
    x = x - sib * (1.0 - sib_cut[:, None])

    # Asymmetric RMS compressor (12ms attack / 140ms release, ~2.6:1 soft knee) preserving 5-7 LU dynamics
    abs_m = np.abs(x.mean(axis=1))
    env_sig = np.maximum(_asymmetric_envelope(abs_m, attack_ms=12.0, release_ms=140.0), 1e-6)
    pos_e = env_sig[env_sig > 1e-4]
    thr = float(np.percentile(pos_e, 68)) if len(pos_e) else 0.12
    ratio_exp = 1.0 - (1.0 / 2.6)
    gain = np.where(env_sig > thr, (thr / env_sig) ** ratio_exp, 1.0)
    x = x * gain[:, None]
    rms = max(float(np.sqrt(np.mean(x ** 2) + 1e-12)), 1e-6)
    out = x * (db(-16.2) / rms)
    if not np.isfinite(out).all():
        raise RuntimeError("master_voice produced non-finite samples")
    return out


def sidechain_envelope(voice_mono: np.ndarray, lookahead_ms: float = 40.0, attack_ms: float = 25.0, release_ms: float = 380.0) -> np.ndarray:
    """40ms lookahead asymmetric ducking envelope driven by mastered narration."""
    la = max(0, int(lookahead_ms * SR / 1000.0))
    shifted = np.concatenate([np.abs(voice_mono[la:]), np.zeros(la)]) if la < len(voice_mono) else np.abs(voice_mono)
    env_out = _asymmetric_envelope(shifted, attack_ms=attack_ms, release_ms=release_ms)
    pos = env_out[env_out > 1e-5]
    ref = float(np.percentile(pos, 92)) if len(pos) else 1.0
    return np.clip(env_out / max(ref, 1e-6), 0.0, 1.0)


# ---------- Studio Foley SFX ----------
def whoosh(d=0.38, **_):
    n = noise(d); lo, hi = lp(n, 480), lp(n, 3200)
    k = np.sin(np.pi * np.linspace(0, 1, len(n)))
    x = (lo * (1 - k) + hi * k) * (k ** 1.35)
    sub = sweep(150, 52, d) * (k ** 2) * 0.30
    out = x / (np.abs(x).max() + 1e-9) * 0.55 + sub
    return np.tanh(1.35 * out)
def slide(d=1.0, **_):
    n = lp(noise(d), 750); e = np.sin(np.pi * np.linspace(0, 1, len(n))) ** 2
    return n / (np.abs(n).max() + 1e-9) * e * 0.36 + sweep(260, 120, d) * e * 0.10
def pop(**_):
    x = sweep(680, 200, 0.11) * env(int(0.11 * SR), 0.001, 6.5)
    click = lp(noise(0.025), 3400) * env(int(0.025 * SR), 0.001, 14) * 0.25
    x[:len(click)] += click
    return lp(np.tanh(1.45 * x), 3600) * 0.72
def plop(**_): x = sweep(700, 180, 0.14) * env(int(0.14 * SR), 0.002, 5); return lp(x, 2600) * 0.62
def gulp(**_):
    a = sweep(320, 140, 0.16) * env(int(0.16 * SR), 0.01, 4); b = sweep(240, 90, 0.2) * env(int(0.2 * SR), 0.01, 4)
    x = np.concatenate([a, np.zeros(int(0.04 * SR)), b]); return lp(x, 1800) * 0.8
def boing(**_):
    d = 0.42; t = tt(d); f = 200 * (1 + 0.6 * t / d) * (1 + 0.08 * np.sin(2 * np.pi * 18 * t))
    return lp(np.sin(2 * np.pi * np.cumsum(f) / SR) * env(len(t), 0.004, 4), 2200) * 0.56
def bubbles(d=2.0, **_):
    x = np.zeros(max(1, int(d * SR)))
    for _ in range(max(1, int(d * 8))):
        st = rng.integers(0, max(1, len(x) - int(0.08 * SR))); f = rng.uniform(360, 940)
        b = sweep(f, f * 1.65, 0.06) * env(int(0.06 * SR), 0.003, 5)
        n = min(len(b), len(x) - st)
        if n > 0: x[st:st + n] += b[:n] * rng.uniform(0.2, 0.5)
    return lp(x, 2700) * 0.52
def sizzle(d=1.0, **_):
    n = bp(noise(d), 1800, 4600); crack = (rng.random(len(n)) < 0.002).astype(float); crack = lp(crack, 300) * 40
    e = np.minimum(1, np.linspace(0, 6, len(n))) * np.linspace(1, 0.2, len(n)); return n * (0.4 + crack) * e * 0.13
def sparkle(d=1.2, **_):
    notes = [784, 880, 1047, 1175, 1319, 1568]; x = np.zeros(max(1, int(d * SR) + SR // 2))
    for k, f in enumerate(notes):
        st = int(k * d / len(notes) * SR); n = int(0.4 * SR); t = tt(0.4)
        if st + n <= len(x):
            x[st:st + n] += (np.sin(2 * np.pi * f * t) + 0.3 * np.sin(4 * np.pi * f * t)) * env(n, 0.004, 6) * 0.22
    return lp(x, 4600)
def thud(**_):
    d = 0.38; t = tt(d)
    sub = np.sin(2 * np.pi * (55 + 55 * np.exp(-t * 28)) * t) * env(len(t), 0.001, 6.5)
    punch = lp(noise(d), 260) * env(len(t), 0.001, 12) * 0.42
    return np.tanh(1.55 * (sub * 0.95 + punch))
def slam(**_):
    d = 0.58; t = tt(d)
    sub = np.sin(2 * np.pi * (46 + 78 * np.exp(-t * 24)) * t) * env(len(t), 0.001, 5.2)
    snap = bp(noise(d), 420, 2800) * env(len(t), 0.001, 14) * 0.48
    return np.tanh(1.9 * (sub + snap)) * 0.94
def tock(**_): d = 0.09; t = tt(d); return (np.sin(2 * np.pi * 420 * t) + 0.3 * np.sin(2 * np.pi * 840 * t)) * env(len(t), 0.001, 9) * 0.36
def zip_(**_):
    d = 0.32; n = bp(noise(d), 400, 3200); k = np.linspace(0, 1, len(n))
    return (n / (np.abs(n).max() + 1e-9) * 0.35 + sweep(300, 1150, d) * 0.14) * np.sin(np.pi * k) ** 1.2
def alarm(d=2.0, **_):
    x = np.zeros(max(1, int(d * SR))); one = np.sin(2 * np.pi * 155 * tt(0.22)) * env(int(0.22 * SR), 0.02, 5)
    for st in np.arange(0, max(0.25, d - 0.25), 0.5):
        i = int(st * SR); n = min(len(one), len(x) - i)
        if n > 0: x[i:i + n] += one[:n]
    return lp(x, 950) * 0.56
def inhale(d=1.0, **_):
    n = bp(noise(d), 300, 2600); k = np.linspace(0, 1, len(n)); e = np.sin(np.pi * np.minimum(1, k * 1.15)) ** 1.5 * (0.6 + 0.4 * k)
    return n / (np.abs(n).max() + 1e-9) * e * 0.5
def heartbeat(**_):
    one = lambda d, f: np.sin(2 * np.pi * f * tt(d)) * env(int(d * SR), 0.004, 7)
    x = np.concatenate([one(0.16, 58), np.zeros(int(0.09 * SR)), one(0.2, 52) * 0.78]); return lp(x, 300) * 1.0
def riser(d=1.2, **_):
    n = bp(noise(d), 220, 3800); k = np.linspace(0, 1, len(n)) ** 2.2
    tonal = sweep(110, 520, d) * k * 0.35
    return lp(n / (np.abs(n).max() + 1e-9) * k * 0.5 + tonal, 4200)
def subDrop(d=0.85, **_):
    t = tt(d); return np.tanh(1.6 * np.sin(2 * np.pi * (88 * np.exp(-t * 2.8) + 32) * t) * env(len(t), 0.002, 3.6))
def chime(**_):
    d = 0.65; t = tt(d); f = 880.0
    return lp((np.sin(2 * np.pi * f * t) + 0.4 * np.sin(2 * np.pi * f * 1.5 * t)) * env(len(t), 0.002, 5.5), 4200) * 0.55
def splash(d=0.65, **_):
    n = bp(noise(d), 450, 3600); t = tt(d); e = env(len(t), 0.008, 4.5)
    out = (n / (np.abs(n).max() + 1e-9)) * e * 0.58
    sw_d = min(d, 0.18)
    sw = sweep(320, 120, sw_d) * env(max(1, int(sw_d * SR)), 0.003, 7)
    m = min(len(sw), len(out))
    out[:m] += sw[:m] * 0.35
    return out
def laser(d=0.35, **_):
    return lp(sweep(1600, 260, d) * env(max(1, int(d * SR)), 0.003, 5.5), 3800) * 0.6
def crunch(**_):
    d = 0.28; n = bp(noise(d), 380, 3400); t = tt(d)
    bursts = np.maximum(0, np.sin(2 * np.pi * 24 * t))
    return n * bursts * env(len(t), 0.002, 7.5) * 0.55


FX = dict(
    inhale=inhale, heartbeat=heartbeat, whoosh=whoosh, slide=slide, pop=pop, plop=plop,
    gulp=gulp, boing=boing, bubbles=bubbles, sizzle=sizzle, sparkle=sparkle, thud=thud,
    slam=slam, tock=tock, zip=zip_, alarm=alarm, riser=riser, subDrop=subDrop,
    chime=chime, splash=splash, laser=laser, crunch=crunch,
)
LEVEL = dict(
    inhale=-15, heartbeat=-8, whoosh=-16, slide=-19, pop=-14, plop=-15, gulp=-11, boing=-15,
    bubbles=-21, sizzle=-18, sparkle=-17, thud=-10, slam=-8, tock=-18, zip=-14, alarm=-17,
    riser=-14, subDrop=-9, chime=-14, splash=-14, laser=-15, crunch=-12,
)


# ---------- 6 Stereo Procedural Music Moods ----------
def _stereo_widen(mono: np.ndarray, delay_ms: float = 11.0) -> np.ndarray:
    d = max(1, int(delay_ms * SR / 1000.0))
    right = np.concatenate([np.zeros(d), mono[:-d]])
    return np.stack([mono, right * 0.94 + mono * 0.06], axis=1)


def music_bed(DUR: float, N: int):
    bpm = 104; beat = 60 / bpm; bar = beat * 4
    chords = [[261.6, 329.6, 392.0], [220.0, 261.6, 329.6], [174.6, 220.0, 261.6], [196.0, 246.9, 293.7]]
    x = np.zeros(N); nb = int(np.ceil(DUR / bar)) + 1
    for b in range(nb):
        ch = chords[b % 4]; st = int(b * bar * SR); n = int(bar * SR)
        if st >= N: break
        t = tt(bar); e = np.minimum(1, t / 0.35) * np.minimum(1, (bar - t) / 0.35)
        sub = np.sin(2 * np.pi * (ch[0] / 4) * t) * e * 0.16
        pad = sum(np.sin(2 * np.pi * f / 2 * t) + 0.25 * np.sin(2 * np.pi * f * t) for f in ch) * e * 0.09
        m = min(n, N - st)
        x[st:st + m] += (sub + pad)[:m]
        for k in range(8):
            f = ch[[0, 1, 2, 1, 2, 0, 1, 2][k]] * (2 if k % 4 == 2 else 1)
            ps = st + int(k * beat / 2 * SR); pn = int(0.48 * SR)
            if ps + pn >= N: continue
            pt = tt(0.48); pl = (np.sin(2 * np.pi * f * pt) + 0.35 * np.sin(4 * np.pi * f * pt)) * env(pn, 0.003, 7) * 0.12
            x[ps:ps + pn] += pl
    x = lp(x, 3400)
    fade = np.ones(N); fo = min(N // 2, int(1.2 * SR)); fade[-fo:] = np.linspace(1, 0, fo)
    x = x / (np.abs(x).max() + 1e-9) * fade
    return _stereo_widen(x, 9.0)


def music_tension(DUR: float, N: int):
    t = np.arange(N) / SR; x = np.zeros(N)
    for f, g in [(55, 0.52), (82.4, 0.3), (110, 0.22), (130.8, 0.12)]:
        x += np.sin(2 * np.pi * f * t + np.sin(t * 0.3) * 0.5) * g
    x *= 0.55 + 0.45 * np.sin(2 * np.pi * t / 8) ** 2
    beat = 60 / 84; ping = lambda f: (np.sin(2 * np.pi * f * tt(1.2)) + 0.3 * np.sin(4 * np.pi * f * tt(1.2))) * env(int(1.2 * SR), 0.01, 5)
    seq = [220.0, 261.6, 196.0, 174.6]
    for k in range(int(DUR / (beat * 2))):
        i = int(k * beat * 2 * SR); pg = ping(seq[(k // 2) % 4]) * 0.35
        if i + len(pg) < N: x[i:i + len(pg)] += pg
    x = lp(x, 2200); fade = np.ones(N); fo = min(N // 2, int(1.5 * SR)); fade[-fo:] = np.linspace(1, 0, fo); fi = min(N // 2, int(0.8 * SR)); fade[:fi] *= np.linspace(0, 1, fi)
    x = x / (np.abs(x).max() + 1e-9) * fade
    return _stereo_widen(x, 14.0)


def music_wonder(DUR: float, N: int):
    """Cosmic / deep-ocean suspended lush pad with slow crystalline chimes."""
    t = np.arange(N) / SR; x = np.zeros(N)
    chords = [[130.8, 196.0, 246.9, 293.7], [146.8, 220.0, 261.6, 329.6]]
    bar = 4.0
    for b in range(int(np.ceil(DUR / bar)) + 1):
        ch = chords[b % 2]; st = int(b * bar * SR); n = int(bar * SR)
        if st >= N: break
        bt = tt(bar); e = np.sin(np.pi * np.linspace(0, 1, len(bt))) ** 0.7
        pad = sum(np.sin(2 * np.pi * f * bt) * (0.35 if idx == 0 else 0.2) for idx, f in enumerate(ch)) * e
        m = min(n, N - st)
        x[st:st + m] += pad[:m]
    x = lp(x, 2600); fade = np.ones(N); fo = min(N // 2, int(1.4 * SR)); fade[-fo:] = np.linspace(1, 0, fo)
    x = x / (np.abs(x).max() + 1e-9) * fade
    return _stereo_widen(x, 16.0)


def music_pulse(DUR: float, N: int):
    """High-energy scientific rhythmic pulse for extreme physics & speed explainers."""
    bpm = 118; step = 60 / bpm / 2; x = np.zeros(N)
    roots = [110.0, 110.0, 130.8, 146.8]
    for k in range(int(DUR / step)):
        f = roots[(k // 8) % len(roots)] * (2.0 if k % 4 == 2 else 1.0)
        st = int(k * step * SR); n = int(0.22 * SR)
        if st + n >= N: break
        pt = tt(0.22); hit = (np.sin(2 * np.pi * f * pt) + 0.4 * np.sin(4 * np.pi * f * pt)) * env(n, 0.002, 9) * (0.28 if k % 2 == 0 else 0.16)
        x[st:st + n] += hit
    x = lp(x, 3100); fade = np.ones(N); fo = min(N // 2, int(1.0 * SR)); fade[-fo:] = np.linspace(1, 0, fo)
    x = x / (np.abs(x).max() + 1e-9) * fade
    return _stereo_widen(x, 8.0)


def music_mystery(DUR: float, N: int):
    """Plucked marimba + dark cello pulse for unsolved science / forensic explainers."""
    bpm = 92; step = 60 / bpm / 2; x = np.zeros(N)
    pattern = [196.0, 233.1, 293.7, 261.6, 174.6, 207.7, 261.6, 233.1]
    t_all = np.arange(N) / SR
    cello = (np.sin(2 * np.pi * 65.4 * t_all) * 0.45 + np.sin(2 * np.pi * 98.0 * t_all) * 0.22) * (0.5 + 0.5 * np.sin(2 * np.pi * t_all / 4.0))
    x += cello * 0.28
    for k in range(int(DUR / step)):
        f = pattern[k % len(pattern)]
        st = int(k * step * SR); pn = int(0.32 * SR)
        if st + pn >= N: break
        pt = tt(0.32); pluck = (np.sin(2 * np.pi * f * pt) + 0.28 * np.sin(3 * np.pi * f * pt)) * env(pn, 0.002, 10)
        x[st:st + pn] += pluck * 0.26
    x = lp(x, 2800); fade = np.ones(N); fo = min(N // 2, int(1.2 * SR)); fade[-fo:] = np.linspace(1, 0, fo)
    x = x / (np.abs(x).max() + 1e-9) * fade
    return _stereo_widen(x, 12.0)


def music_epic(DUR: float, N: int):
    """Cinematic low-brass swell + orchestral timpani pulse for cosmic & monumental scale."""
    bpm = 96; bar = (60 / bpm) * 4; x = np.zeros(N)
    roots = [73.4, 82.4, 98.0, 87.3]
    for b in range(int(np.ceil(DUR / bar)) + 1):
        r = roots[b % len(roots)]; st = int(b * bar * SR); n = int(bar * SR)
        if st >= N: break
        bt = tt(bar); swell = np.sin(np.pi * np.linspace(0, 1, len(bt))) ** 0.85
        brass = (np.sin(2 * np.pi * r * bt) * 0.45 + np.sin(2 * np.pi * r * 1.5 * bt) * 0.30 + np.sin(2 * np.pi * r * 2.0 * bt) * 0.20) * swell
        m = min(n, N - st)
        x[st:st + m] += brass[:m] * 0.55
        td = int(0.45 * SR); tim = np.sin(2 * np.pi * (r * np.exp(-tt(0.45) * 3.0) + 45) * tt(0.45)) * env(td, 0.002, 6.5) * 0.45
        tn = min(td, N - st)
        x[st:st + tn] += tim[:tn]
    x = lp(x, 3000); fade = np.ones(N); fo = min(N // 2, int(1.3 * SR)); fade[-fo:] = np.linspace(1, 0, fo)
    x = x / (np.abs(x).max() + 1e-9) * fade
    return _stereo_widen(x, 15.0)


def load_audio(f):
    out = subprocess.run(['ffmpeg', '-v', 'error', '-i', str(f), '-f', 'f32le', '-ac', '2', '-ar', str(SR), '-'], capture_output=True, check=True).stdout
    return np.frombuffer(out, dtype=np.float32).reshape(-1, 2).astype(np.float64)


def _measure_loudness(wav_path: Path) -> dict[str, float]:
    """Measure integrated LUFS, true peak (dBTP), and LRA via ffmpeg loudnorm (matches scripts/qa_gate.py)."""
    res = subprocess.run(
        [
            'ffmpeg', '-hide_banner', '-i', str(wav_path),
            '-af', 'loudnorm=I=-14:TP=-1.5:LRA=7:print_format=json',
            '-f', 'null', '-',
        ],
        capture_output=True, text=True, check=False,
    )
    matches = re.findall(r'\{[\s\S]*?\}', res.stderr or '')
    if not matches:
        return {}
    try:
        m = json.loads(matches[-1])
        vals = {
            'lufs': float(m['input_i']),
            'true_peak': float(m['input_tp']),
            'lra': float(m['input_lra']),
            'thresh': float(m['input_thresh']),
            'offset': float(m['target_offset']),
        }
        return vals
    except Exception:
        return {}


def _oversampled_limiter_filter(limit_db: float = -1.8, attack_ms: float = 2.0, release_ms: float = 60.0) -> str:
    """4x oversampled lookahead limiter at 192 kHz with auto-makeup disabled so inter-sample peaks stay bounded."""
    lim_lin = min(0.8913, max(0.0625, 10 ** (float(limit_db) / 20.0)))
    return f"aresample=192000,alimiter=limit={lim_lin:.4f}:attack={attack_ms}:release={release_ms}:level=false,aresample={SR}"


def _numpy_true_peak_clamp(wav_path: Path, ceiling_db: float = -1.6) -> None:
    """Pure scipy/numpy fallback that clamps 4x-oversampled true peak below ceiling_db."""
    sr_in, data = wavfile.read(wav_path)
    arr = data.astype(np.float64) / 32768.0
    if arr.ndim == 1:
        arr = np.stack([arr, arr], axis=1)
    if not np.isfinite(arr).all():
        arr = np.nan_to_num(arr, nan=0.0, posinf=0.0, neginf=0.0)
    up = signal.resample_poly(arr, 4, 1, axis=0) if len(arr) > 0 else arr
    tp = float(np.abs(up).max()) if up.size else 0.0
    target = float(db(ceiling_db))
    if tp > target and tp > 1e-9:
        arr *= target / tp
    arr = np.clip(arr, -1.0, 1.0)
    wavfile.write(wav_path, sr_in, (arr * 32767.0).astype(np.int16))


def _normalize_2pass_lufs(
    raw_wav: Path,
    out_wav: Path,
    target_i: float = -14.0,
    target_tp: float = TRUE_PEAK_TARGET_DB,
    target_lra: float = 7.0,
) -> None:
    """Apply true 2-pass EBU R128 loudnorm + 4x oversampled true-peak limiter + verified ceiling <= -1.0 dBTP."""
    out_wav.parent.mkdir(parents=True, exist_ok=True)
    effective_tp = min(float(target_tp), TRUE_PEAK_TARGET_DB)
    lim_db = effective_tp - 0.30  # e.g. -1.8 dB at 192 kHz so downsampling & AAC stay well under -1.0 dBTP
    lim_chain = _oversampled_limiter_filter(lim_db)
    wrote = False

    m = _measure_loudness(raw_wav)
    ln_ok = m and all(
        math.isfinite(m.get(k, float('nan')))
        for k in ('lufs', 'true_peak', 'lra', 'thresh', 'offset')
    ) and m['lufs'] > -60.0

    if ln_ok:
        af_2pass = (
            f"loudnorm=I={target_i}:TP={effective_tp}:LRA={target_lra}:"
            f"measured_I={m['lufs']}:measured_TP={m['true_peak']}:"
            f"measured_LRA={m['lra']}:measured_thresh={m['thresh']}:"
            f"offset={m['offset']}:linear=true,{lim_chain}"
        )
        res = subprocess.run(
            ['ffmpeg', '-v', 'error', '-y', '-i', str(raw_wav), '-af', af_2pass, '-ar', str(SR), '-ac', '2', '-c:a', 'pcm_s16le', str(out_wav)],
            capture_output=True, text=True, check=False,
        )
        wrote = res.returncode == 0 and out_wav.exists() and out_wav.stat().st_size > 1000

    if not wrote:
        af_1pass = f"loudnorm=I={target_i}:TP={effective_tp}:LRA={target_lra},{lim_chain}"
        res = subprocess.run(
            ['ffmpeg', '-v', 'error', '-y', '-i', str(raw_wav), '-af', af_1pass, '-ar', str(SR), '-ac', '2', '-c:a', 'pcm_s16le', str(out_wav)],
            capture_output=True, text=True, check=False,
        )
        wrote = res.returncode == 0 and out_wav.exists() and out_wav.stat().st_size > 1000

    if not wrote:
        res = subprocess.run(
            ['ffmpeg', '-v', 'error', '-y', '-i', str(raw_wav), '-af', lim_chain, '-ar', str(SR), '-ac', '2', '-c:a', 'pcm_s16le', str(out_wav)],
            capture_output=True, text=True, check=False,
        )
        wrote = res.returncode == 0 and out_wav.exists() and out_wav.stat().st_size > 1000

    if not wrote:
        shutil.copy2(raw_wav, out_wav)
        _numpy_true_peak_clamp(out_wav, ceiling_db=lim_db)
        return

    # Verified post-render true-peak ceiling loop: never allow > -1.0 dBTP (aim for <= effective_tp)
    for attempt in range(3):
        after = _measure_loudness(out_wav)
        tp = after.get('true_peak')
        if tp is None or not math.isfinite(tp):
            break
        if tp <= TRUE_PEAK_CEILING_DB and tp <= effective_tp + 0.15:
            return
        tight_db = lim_db - 0.55 * (attempt + 1)
        excess_db = max(0.0, tp - (effective_tp - 0.15))
        vol_prefix = f"volume=-{excess_db:.2f}dB," if (attempt >= 1 or excess_db > 0.8) else ""
        af_fix = f"{vol_prefix}{_oversampled_limiter_filter(tight_db, attack_ms=1.5, release_ms=60.0)}"
        with tempfile.NamedTemporaryFile(suffix='.wav', delete=False) as tf:
            fixed_tmp = Path(tf.name)
        try:
            res = subprocess.run(
                ['ffmpeg', '-v', 'error', '-y', '-i', str(out_wav), '-af', af_fix, '-ar', str(SR), '-ac', '2', '-c:a', 'pcm_s16le', str(fixed_tmp)],
                capture_output=True, text=True, check=False,
            )
            if res.returncode == 0 and fixed_tmp.exists() and fixed_tmp.stat().st_size > 1000:
                shutil.move(str(fixed_tmp), str(out_wav))
            else:
                break
        finally:
            fixed_tmp.unlink(missing_ok=True)

    # Last-resort mathematical ceiling guarantee via 4x oversampled scipy attenuation
    final_m = _measure_loudness(out_wav)
    final_tp = final_m.get('true_peak')
    if final_tp is not None and math.isfinite(final_tp) and final_tp > TRUE_PEAK_CEILING_DB:
        _numpy_true_peak_clamp(out_wav, ceiling_db=effective_tp - 0.25)


def render_bumper_sting(out_wav: Path, dur: float = 1.4) -> None:
    """Synthesize a mastered studio chapter-transition sting (-14 LUFS) replacing raw sine beeps."""
    dur = max(0.2, float(dur))
    n = max(1, int(dur * SR))
    t = tt(dur)
    sub = np.sin(2 * np.pi * (92 * np.exp(-t * 2.5) + 54) * t) * env(n, 0.004, 4.5) * 0.55
    bell = (np.sin(2 * np.pi * 587.33 * t) + 0.45 * np.sin(2 * np.pi * 880.0 * t)) * env(n, 0.004, 5.2) * 0.35
    swish = bp(noise(dur), 320, 3200)
    swish = swish / (np.abs(swish).max() + 1e-9) * (np.sin(np.pi * np.linspace(0, 1, n)) ** 2) * 0.25
    mono = lp(sub + bell + swish, 4200)
    stereo = _stereo_widen(mono, 11.0)
    stereo *= db(-1.8) / (np.abs(stereo).max() + 1e-9)
    stereo = np.clip(stereo, -1.0, 1.0)
    out_wav.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(suffix='.wav', delete=False) as tf:
        tmp = Path(tf.name)
    try:
        wavfile.write(tmp, SR, (stereo * 32767).astype(np.int16))
        _normalize_2pass_lufs(tmp, out_wav, target_i=-14.0, target_tp=TRUE_PEAK_TARGET_DB, target_lra=6.0)
    finally:
        tmp.unlink(missing_ok=True)


def _safe_float(val, default: float = 0.0) -> float:
    try:
        f = float(val)
        return f if math.isfinite(f) else default
    except Exception:
        return default


def mix_project(P: Path) -> None:
    (P / 'data').mkdir(parents=True, exist_ok=True)
    cj = json.loads((P / 'data/cues.json').read_text(encoding='utf-8-sig'))
    script = json.loads((P / 'script.json').read_text(encoding='utf-8-sig'))
    DUR = _safe_float(cj.get('duration'), 0.0)
    vf = P / 'data/narration.wav'
    voice_probe = None
    if vf.exists():
        voice_probe = load_audio(vf)
        if DUR <= 0.1:
            DUR = len(voice_probe) / SR
    if DUR <= 0.1:
        DUR = 10.0
    N = int(DUR * SR) + SR // 10

    mix = np.zeros((N, 2))
    voice = None
    if voice_probe is not None and len(voice_probe) > 0:
        v = voice_probe[:N]; voice_raw = np.zeros((N, 2)); voice_raw[:len(v)] = v
        voice = master_voice(voice_raw)
        mix += voice

    mus = script.get('music', 'bed')
    if mus and mus != 'none':
        # Prefer curated CC0 stem from assets/music/ (mood or mood_*) when present; else procedural synth
        stem_file = None
        for cand_dir in (P / 'data/music', P.parent.parent / 'assets/music'):
            if cand_dir.is_dir():
                matches = sorted(
                    p for p in cand_dir.iterdir()
                    if p.is_file() and p.suffix.lower() in ('.wav', '.mp3', '.m4a', '.ogg', '.flac')
                    and (p.stem.lower() == mus.lower() or p.stem.lower().startswith((f'{mus.lower()}_', f'{mus.lower()}-')))
                )
                if matches:
                    stem_file = matches[0]
                    break
        m = None
        if stem_file is not None:
            try:
                raw_m = load_audio(stem_file)
                if len(raw_m) > 0:
                    if len(raw_m) < N:
                        reps = int(np.ceil(N / max(1, len(raw_m))))
                        raw_m = np.tile(raw_m, (reps, 1))
                    m = raw_m[:N].copy()
                    m /= np.abs(m).max() + 1e-9
                    print(f"music stem: {stem_file.name}")
            except Exception as exc:
                print(f"music stem load failed ({stem_file.name}): {exc}; falling back to synth")
        if m is None:
            m_fn = {
                'bed': music_bed, 'tension': music_tension, 'wonder': music_wonder,
                'pulse': music_pulse, 'mystery': music_mystery, 'epic': music_epic,
            }.get(mus)
            if m_fn is not None:
                m = m_fn(DUR, N)
            elif (P / mus).is_file():
                try:
                    a = load_audio(P / mus)[:N]; m_mono = np.zeros(N); m_mono[:len(a)] = a.mean(1); m_mono /= np.abs(m_mono).max() + 1e-9
                    m = np.stack([m_mono, m_mono], 1)
                except Exception as exc:
                    print(f"custom music load failed ({mus}): {exc}; falling back to bed")
                    m = music_bed(DUR, N)
            else:
                print(f"music mood/file not found ({mus!r}); falling back to bed")
                m = music_bed(DUR, N)
        m = m * db(-21 if voice is not None else -17)
        if voice is not None:
            sc_env = sidechain_envelope(voice.mean(1), lookahead_ms=40.0, attack_ms=25.0, release_ms=380.0)
            # Mid-band vocal pocket (-7.5 dB -> ~0.42x) vs full-band music (-3.0 dB -> ~0.71x)
            mid_pocket = bp(m, 300, 3500, o=1)
            non_mid = m - mid_pocket
            mid_ducker = 1.0 - (1.0 - db(-7.5)) * sc_env
            full_ducker = 1.0 - (1.0 - db(-3.0)) * sc_env
            m = non_mid * full_ducker[:, None] + mid_pocket * mid_ducker[:, None]
        mix += m

    cues_list = [c for c in (cj.get('cues') or []) if isinstance(c, dict) and c.get('type')]
    # Auto-inject subtle pre-lapped transition whoosh on scene transitions lacking nearby manual cues
    for st in (cj.get('transitions') or []):
        if not isinstance(st, dict):
            continue
        t_cut = _safe_float(st.get('t'), -1.0)
        if t_cut > 0.25 and not any(abs(_safe_float(c.get('t'), -9.0) - t_cut) <= 0.25 for c in cues_list):
            tr = st.get('trans', 'whip')
            if tr in ('whip', 'zoomThrough', 'xrayScan', 'irisWipe'):
                cues_list.append({'type': 'zip' if tr == 'xrayScan' else 'whoosh', 't': max(0.0, t_cut - 0.08), 'gain': 0.42})

    for c in cues_list:
        ctype = str(c.get('type', ''))
        fn = FX.get(ctype)
        if not fn:
            print('unknown cue type, skipped:', ctype)
            continue
        dur_kw = {}
        if c.get('dur') is not None:
            dur_kw['d'] = min(30.0, max(0.02, _safe_float(c.get('dur'), 0.35)))
        x = fn(**dur_kw)
        gain = max(0.0, min(3.0, _safe_float(c.get('gain'), 1.0)))
        x = lp(x, 5200) * db(LEVEL.get(ctype, -14)) * gain / (np.abs(x).max() + 1e-9) * 0.9
        i = int(_safe_float(c.get('t'), -1.0) * SR); n = min(len(x), N - i)
        if n > 0 and i >= 0:
            pan = max(-1.0, min(1.0, _safe_float(c.get('pan'), 0.0)))
            mix[i:i + n, 0] += x[:n] * (1 - max(0.0, pan))
            mix[i:i + n, 1] += x[:n] * (1 + min(0.0, pan))

    if not np.isfinite(mix).all():
        raise RuntimeError("mix buffer contains NaN/Inf samples")
    mix = np.tanh(mix * 1.12) / 1.12
    peak = float(np.abs(mix).max())
    if (voice is not None or (mus and mus != 'none')) and peak < 1e-5:
        raise RuntimeError(f"mix buffer is silent (peak={peak:.2e})")
    if peak > 0.85:
        mix *= 0.85 / peak
    mix = np.clip(mix, -1.0, 1.0)

    with tempfile.NamedTemporaryFile(suffix='.wav', delete=False) as tf:
        raw_wav = Path(tf.name)
    try:
        wavfile.write(raw_wav, SR, (mix * 32767).astype(np.int16))
        _normalize_2pass_lufs(raw_wav, P / 'data/mix.wav', target_i=-14.0, target_tp=TRUE_PEAK_TARGET_DB, target_lra=7.0)
    finally:
        raw_wav.unlink(missing_ok=True)
    print(f"data/mix.wav: {DUR:.2f} s · voice: {'mastered' if voice is not None else 'NO (captions-only)'} · music: {mus} · {len(cues_list)} cues")


if __name__ == '__main__':
    ap = argparse.ArgumentParser()
    ap.add_argument('project', nargs='?', default='.')
    ap.add_argument('--bumper-sting', dest='bumper_sting', default='')
    args = ap.parse_args()
    if args.bumper_sting:
        render_bumper_sting(Path(args.bumper_sting))
    else:
        mix_project(Path(args.project))
