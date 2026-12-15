"""Inside Out Studio V4 Soundtrack: mastered voice + 4 stereo music moods + stereo Foley SFX.
Pure numpy/scipy/ffmpeg (no external paid APIs).

  python3 tools/mix.py [project=.]          -> data/mix.wav (48 kHz stereo)

Cue types: whoosh slide pop plop gulp boing bubbles sizzle sparkle thud slam tock zip alarm
           inhale heartbeat riser subDrop chime splash laser crunch  (+ gain, dur, pan)
Music moods in script.json "music": "bed" | "tension" | "wonder" | "pulse" | "none" | "audio/file.mp3"
"""
import json, subprocess, sys
from pathlib import Path
import numpy as np
from scipy import signal
from scipy.io import wavfile

P = Path(sys.argv[1] if len(sys.argv) > 1 else '.')
SR = 48000
rng = np.random.default_rng(11)
cj = json.loads((P / 'data/cues.json').read_text(encoding='utf-8-sig'))
script = json.loads((P / 'script.json').read_text(encoding='utf-8-sig'))
DUR = float(cj['duration'])
N = int(DUR * SR) + SR // 10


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
    t = tt(d); f = f0 * (f1 / f0) ** (t / max(1e-4, d)) if shape == 'exp' else f0 + (f1 - f0) * t / max(1e-4, d)
    return np.sin(2 * np.pi * np.cumsum(f) / SR)
def noise(d): return rng.standard_normal(max(1, int(d * SR)))


def master_voice(v: np.ndarray) -> np.ndarray:
    """Studio condenser voice chain: subsonic cleanup, warmth + clarity shelf, soft compression."""
    x = hp(v, 85, o=2)
    # Warmth around 160 Hz + vocal presence clarity around 3.2 kHz
    warmth = bp(x, 110, 240, o=1) * 0.14
    presence = bp(x, 2200, 4800, o=1) * 0.22
    x = x + warmth + presence
    # Smooth soft-knee dynamic leveling
    abs_x = np.abs(x.mean(axis=1))
    b_env, a_env = signal.butter(1, 25 / (SR / 2), 'low')
    env_sig = signal.lfilter(b_env, a_env, abs_x) + 1e-6
    thr = np.percentile(env_sig[env_sig > 1e-4], 65) if np.any(env_sig > 1e-4) else 0.1
    gain = np.where(env_sig > thr, (thr / env_sig) ** 0.45, 1.0)
    x = x * gain[:, None]
    rms = np.sqrt(np.mean(x ** 2) + 1e-12)
    return x * (db(-17.5) / rms)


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


# ---------- 4 Stereo Procedural Music Moods ----------
def _stereo_widen(mono: np.ndarray, delay_ms: float = 11.0) -> np.ndarray:
    d = max(1, int(delay_ms * SR / 1000.0))
    right = np.concatenate([np.zeros(d), mono[:-d]])
    return np.stack([mono, right * 0.94 + mono * 0.06], axis=1)


def music_bed():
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
    fade = np.ones(N); fo = int(1.2 * SR); fade[-fo:] = np.linspace(1, 0, fo)
    x = x / (np.abs(x).max() + 1e-9) * fade
    return _stereo_widen(x, 9.0)


def music_tension():
    t = np.arange(N) / SR; x = np.zeros(N)
    for f, g in [(55, 0.52), (82.4, 0.3), (110, 0.22), (130.8, 0.12)]:
        x += np.sin(2 * np.pi * f * t + np.sin(t * 0.3) * 0.5) * g
    x *= 0.55 + 0.45 * np.sin(2 * np.pi * t / 8) ** 2
    beat = 60 / 84; ping = lambda f: (np.sin(2 * np.pi * f * tt(1.2)) + 0.3 * np.sin(4 * np.pi * f * tt(1.2))) * env(int(1.2 * SR), 0.01, 5)
    seq = [220.0, 261.6, 196.0, 174.6]
    for k in range(int(DUR / (beat * 2))):
        i = int(k * beat * 2 * SR); pg = ping(seq[(k // 2) % 4]) * 0.35
        if i + len(pg) < N: x[i:i + len(pg)] += pg
    x = lp(x, 2200); fade = np.ones(N); fo = int(1.5 * SR); fade[-fo:] = np.linspace(1, 0, fo); fi = int(0.8 * SR); fade[:fi] *= np.linspace(0, 1, fi)
    x = x / (np.abs(x).max() + 1e-9) * fade
    return _stereo_widen(x, 14.0)


def music_wonder():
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
    x = lp(x, 2600); fade = np.ones(N); fo = int(1.4 * SR); fade[-fo:] = np.linspace(1, 0, fo)
    x = x / (np.abs(x).max() + 1e-9) * fade
    return _stereo_widen(x, 16.0)


def music_pulse():
    """High-energy scientific rhythmic pulse for extreme physics & speed explainers."""
    bpm = 118; step = 60 / bpm / 2; x = np.zeros(N)
    roots = [110.0, 110.0, 130.8, 146.8]
    for k in range(int(DUR / step)):
        f = roots[(k // 8) % len(roots)] * (2.0 if k % 4 == 2 else 1.0)
        st = int(k * step * SR); n = int(0.22 * SR)
        if st + n >= N: break
        pt = tt(0.22); hit = (np.sin(2 * np.pi * f * pt) + 0.4 * np.sin(4 * np.pi * f * pt)) * env(n, 0.002, 9) * (0.28 if k % 2 == 0 else 0.16)
        x[st:st + n] += hit
    x = lp(x, 3100); fade = np.ones(N); fo = int(1.0 * SR); fade[-fo:] = np.linspace(1, 0, fo)
    x = x / (np.abs(x).max() + 1e-9) * fade
    return _stereo_widen(x, 8.0)


def load_audio(f):
    out = subprocess.run(['ffmpeg', '-v', 'error', '-i', str(f), '-f', 'f32le', '-ac', '2', '-ar', str(SR), '-'], capture_output=True, check=True).stdout
    return np.frombuffer(out, dtype=np.float32).reshape(-1, 2).astype(np.float64)


mix = np.zeros((N, 2))
vf = P / 'data/narration.wav'
voice = None
if vf.exists():
    v = load_audio(vf)[:N]; voice_raw = np.zeros((N, 2)); voice_raw[:len(v)] = v
    voice = master_voice(voice_raw)
    mix += voice

mus = script.get('music', 'bed')
if mus and mus != 'none':
    m_fn = {'bed': music_bed, 'tension': music_tension, 'wonder': music_wonder, 'pulse': music_pulse}.get(mus)
    if m_fn is not None:
        m = m_fn()
    else:
        a = load_audio(P / mus)[:N]; m_mono = np.zeros(N); m_mono[:len(a)] = a.mean(1); m_mono /= np.abs(m_mono).max() + 1e-9
        m = np.stack([m_mono, m_mono], 1)
    m = m * db(-23 if voice is not None else -19)
    if voice is not None:
        lev = np.abs(voice.mean(1)); lev = signal.lfilter([1 - 0.9994], [1, -0.9994], lev); lev /= lev.max() + 1e-9
        m *= (1 - 0.58 * np.clip(lev * 3.2, 0, 1))[:, None]
    mix += m

for c in cj['cues']:
    fn = FX.get(c['type'])
    if not fn:
        print('unknown cue type, skipped:', c['type'])
        continue
    x = fn(**({'d': c['dur']} if c.get('dur') else {}))
    x = lp(x, 5000) * db(LEVEL.get(c['type'], -14)) * float(c.get('gain', 1.0)) / (np.abs(x).max() + 1e-9) * 0.9
    i = int(float(c['t']) * SR); n = min(len(x), N - i)
    if n > 0 and i >= 0:
        pan = float(c.get('pan', 0.0))
        mix[i:i + n, 0] += x[:n] * (1 - max(0.0, pan))
        mix[i:i + n, 1] += x[:n] * (1 + min(0.0, pan))

# Master soft-clip + true peak -1 dBFS
mix = np.tanh(mix * 1.18) / 1.18
mix *= db(-1.0) / (np.abs(mix).max() + 1e-9)
wavfile.write(P / 'data/mix.wav', SR, (mix * 32767).astype(np.int16))
print(f"data/mix.wav: {DUR:.2f} s · voice: {'mastered' if voice is not None else 'NO (captions-only)'} · music: {mus} · {len(cj['cues'])} cues")
