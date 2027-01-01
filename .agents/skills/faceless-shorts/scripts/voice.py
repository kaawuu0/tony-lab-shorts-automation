"""Narration for $0 on this computer: Kokoro-82M text-to-speech (Apache-2.0) via kokoro-onnx. No account, no API.

  scripts/py scripts/voice.py <project>          script.json -> data/narration.wav + data/lines.json (exact line times)
  scripts/py scripts/voice.py --list             voices that narrate well
  scripts/py scripts/voice.py --download         only fetch the model files (~340 MB, once)

script.json: { "voice": "am_michael", "speed": 1.05, "lead": 0.45, "outro": 0.9, "gap": 0.32,
               "lines": [ { "text": "What if you swallow gum?", "caps": "...", "gap": 0.3 }, ... ] }
One line = one CUT, not one sentence: a sentence can run across several lines ("It slides down your throat and lands
in your stomach," / "where acid gets to work on it."). Lines are grouped into whole sentences and each sentence is
spoken in ONE pass, so the intonation flows naturally; then every cut inside a sentence is found in the audio (snapped
to the nearest pause, else placed by length). "gap" (on a sentence's last line) = the pause after that sentence.
Write numbers the way they're SAID. Then run words.py for the word timings.
"""
import argparse, json, os, re, sys, time, urllib.request
from pathlib import Path
import numpy as np
from scipy.io import wavfile

HOME = Path(os.environ.get('FACELESS_HOME', Path.home() / '.faceless-shorts'))
KDIR = HOME / 'kokoro'
FILES = {
    'kokoro-v1.0.onnx': 'https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/kokoro-v1.0.onnx',
    'voices-v1.0.bin': 'https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/voices-v1.0.bin',
}
GOOD = {
    '0.75*am_onyx+0.25*am_echo': 'US male, deep velvety studio baritone blend (The Tony Lab default)',
    'am_onyx': 'US male, ultra-low authoritative baritone (~90 Hz)',
    'am_echo': 'US male, warm resonant baritone',
    'am_fenrir': 'US male, deeper cinematic',
    'am_adam': 'US male, classic steady narrator',
    'am_michael': 'US male, lighter mid explainer',
    'am_puck': 'US male, lively, playful',
    'af_heart': 'US female, warm (best overall)', 'af_bella': 'US female, bright',
    'af_nicole': 'US female, soft and close', 'bm_george': 'UK male, documentary', 'bm_fable': 'UK male, storyteller',
    'bf_emma': 'UK female, calm',
}
VOICE_ALIASES = {
    'tony_deep': '0.75*am_onyx+0.25*am_echo',
    'deep_male': '0.75*am_onyx+0.25*am_echo',
}
DEFAULT_VOICE = '0.75*am_onyx+0.25*am_echo'
SR = 24000


def parse_voice_spec(voice_spec: str) -> list[tuple[float, str]]:
    """Parse `'0.75*am_onyx+0.25*am_echo'` or `'am_onyx'` into normalized `(weight, voice_id)` pairs."""
    raw = VOICE_ALIASES.get(str(voice_spec or '').strip().lower(), str(voice_spec or '').strip())
    if not raw:
        return [(1.0, 'am_onyx')]
    if '+' not in raw and '*' not in raw:
        return [(1.0, raw)]
    pairs: list[tuple[float, str]] = []
    for part in raw.split('+'):
        part = part.strip()
        if not part:
            continue
        if '*' in part:
            w_str, name = part.split('*', 1)
            try:
                w = max(0.0, float(w_str.strip()))
            except ValueError:
                w = 1.0
            vname = name.strip()
        else:
            w, vname = 1.0, part
        if vname and w > 0:
            pairs.append((w, vname))
    total = sum(w for w, _ in pairs)
    if total <= 0 or not pairs:
        return [(1.0, 'am_onyx')]
    return [(w / total, n) for w, n in pairs]


def resolve_voice_style(kokoro_obj, voice_spec: str):
    """Resolve a single voice name or weighted blend spec into a Kokoro style vector (falling back cleanly)."""
    parts = parse_voice_spec(voice_spec)
    if len(parts) == 1:
        return parts[0][1]
    blended = None
    for weight, vname in parts:
        try:
            vec = np.asarray(kokoro_obj.get_voice_style(vname), dtype=np.float32)
            blended = vec * float(weight) if blended is None else (blended + vec * float(weight))
        except Exception:
            continue
    return blended if blended is not None else parts[0][1]


def ensure_models():
    KDIR.mkdir(parents=True, exist_ok=True)
    for name, url in FILES.items():
        p = KDIR / name
        if p.exists() and p.stat().st_size > 1_000_000: continue
        print(f'downloading {name} (once)...', flush=True)
        tmp = p.with_suffix('.part')
        last_err = None
        for attempt in range(3):
            try:
                req = urllib.request.Request(url, headers={'User-Agent': 'faceless-shorts/1.0'})
                with urllib.request.urlopen(req, timeout=90) as resp, open(tmp, 'wb') as fh:
                    while True:
                        chunk = resp.read(262144)
                        if not chunk: break
                        fh.write(chunk)
                if tmp.stat().st_size < 1_000_000:
                    raise RuntimeError(f'{name} download truncated ({tmp.stat().st_size} bytes)')
                tmp.replace(p)
                last_err = None
                break
            except Exception as exc:
                last_err = exc
                try:
                    tmp.unlink(missing_ok=True)
                except OSError:
                    pass
                if attempt < 2:
                    time.sleep(2.0 * (attempt + 1))
        if last_err is not None:
            raise RuntimeError(f'Failed to download Kokoro model {name} after 3 attempts: {last_err}') from last_err


def trim(x, thr=0.008):
    """cut leading/trailing silence and apply 5ms cosine fades to prevent splice clicks"""
    idx = np.where(np.abs(x) > thr)[0]
    if not len(idx): return x
    a = max(0, idx[0] - int(0.01 * SR)); b = min(len(x), idx[-1] + int(0.03 * SR))
    seg_x = np.array(x[a:b], dtype=np.float64, copy=True)
    fn = min(len(seg_x) // 4, int(0.005 * SR))
    if fn > 1:
        win = 0.5 * (1.0 - np.cos(np.pi * np.arange(fn) / fn))
        seg_x[:fn] *= win
        seg_x[-fn:] *= win[::-1]
    return seg_x


def silences(x, thr=0.012, min_len=0.06):
    """pauses inside speech: [(start_s, end_s)] where the 10 ms RMS stays under thr for >= min_len"""
    hop = int(0.01 * SR); n = len(x) // hop
    rms = np.sqrt(np.mean(x[:n * hop].reshape(n, hop) ** 2, axis=1)); quiet = rms < thr * np.abs(x).max()
    out, st = [], None
    for f, q in enumerate(quiet):
        if q and st is None: st = f
        if (not q or f == n - 1) and st is not None:
            if (f - st) * 0.01 >= min_len: out.append((st * 0.01, f * 0.01))
            st = None
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('project', nargs='?'); ap.add_argument('--list', action='store_true'); ap.add_argument('--download', action='store_true')
    ap.add_argument('--voice'); ap.add_argument('--speed', type=float)
    a = ap.parse_args()
    if a.list:
        for k, v in GOOD.items(): print(f'{k:12s} {v}')
        return
    ensure_models()
    if a.download: return
    if not a.project: ap.error('project folder missing')
    from kokoro_onnx import Kokoro
    P = Path(a.project); S = json.loads((P / 'script.json').read_text())
    voice = a.voice or S.get('voice', DEFAULT_VOICE); speed = a.speed or S.get('speed', 1.04)
    k = Kokoro(str(KDIR / 'kokoro-v1.0.onnx'), str(KDIR / 'voices-v1.0.bin'))
    style_obj = resolve_voice_style(k, voice)
    lead_v = parse_voice_spec(voice)[0][1]
    lang = 'en-gb' if lead_v.startswith('b') else 'en-us'
    say = lambda text, sp=speed: trim(np.asarray(k.create(text, voice=style_obj, speed=float(sp), lang=lang)[0], dtype=np.float64))
    # group lines into sentences; split if explicit per-line speed overrides differ
    groups, cur = [], []
    for i, ln in enumerate(S['lines']):
        cur.append(i)
        next_sp = S['lines'][i + 1].get('speed') if i + 1 < len(S['lines']) else None
        cur_sp = ln.get('speed')
        speed_break = next_sp is not None and next_sp != cur_sp
        if re.search(r'[.?!]["\')]*$', ln['text'].strip()) or ln.get('break') or speed_break or i == len(S['lines']) - 1:
            groups.append(cur); cur = []
    out = [np.zeros(int(S.get('lead', 0.4) * SR))]; t = len(out[0]) / SR; lines = [None] * len(S['lines'])
    for g in groups:
        g_speed = float(S['lines'][g[0]].get('speed', speed))
        x = say(' '.join(S['lines'][i]['text'] for i in g), g_speed)
        cuts = [0.0]
        if len(g) > 1:                                    # find each cut inside the sentence
            lens = np.array([len(say(S['lines'][i]['text'], g_speed)) for i in g], dtype=float)
            pauses = silences(x)
            for c in np.cumsum(lens)[:-1] / lens.sum() * len(x) / SR:
                near = [p for p in pauses if abs((p[0] + p[1]) / 2 - c) < 0.4]
                if near: p = min(near, key=lambda p: abs((p[0] + p[1]) / 2 - c)); cuts.append((p[0], p[1]))
                else: cuts.append((c, c))
        n = len(x) / SR
        for j, i in enumerate(g):
            a = 0.0 if j == 0 else cuts[j][1]; b = n if j == len(g) - 1 else cuts[j + 1][0]
            lines[i] = {'i': i, 'text': S['lines'][i]['text'], 'start': round(t + a, 3), 'end': round(t + b, 3)}
            print(f'{i:2d} {lines[i]["start"]:6.2f}-{lines[i]["end"]:6.2f}  {S["lines"][i]["text"]}', flush=True)
        gap = np.zeros(int(float(S['lines'][g[-1]].get('gap', S.get('gap', 0.3))) * SR))
        out += [x, gap]; t += (len(x) + len(gap)) / SR
    outro = np.zeros(int(float(S.get('outro', 0.9)) * SR)); out.append(outro)
    y = np.concatenate(out); y = y / (np.abs(y).max() + 1e-9) * 0.9
    (P / 'data').mkdir(exist_ok=True)
    wavfile.write(P / 'data/narration.wav', SR, (y * 32767).astype(np.int16))
    dur = len(y) / SR
    (P / 'data/lines.json').write_text(json.dumps({'duration': round(dur, 3), 'voice': voice, 'speed': speed, 'lines': lines}, indent=1))
    print(f'data/narration.wav ({dur:.2f} s, {voice} x{speed}) + data/lines.json. Next: words.py')


if __name__ == '__main__':
    main()
