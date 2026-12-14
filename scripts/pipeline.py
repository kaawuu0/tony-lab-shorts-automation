"""Automated end-to-end Shorts creation & upload pipeline for The Tony Lab.

Uses:
  - Gemini API (search-grounded topic research, script drafting, Vision QA)
  - NVIDIA NIM API (viral scoring, retention critique, shots.js code generation & auto-repair)
  - faceless-shorts skill (Kokoro-82M voice, Whisper word timing, headless Chrome, ffmpeg)
  - YouTube Data API v3 (resumable upload with OAuth2 refresh token)
"""
from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import urllib.request
import xml.etree.ElementTree as ET
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from ai_clients import (
    GEMINI_PRO_MODELS,
    call_gemini,
    call_nvidia,
    extract_code,
    extract_json,
)
from youtube_upload import upload_video

ROOT = Path(__file__).resolve().parent.parent
SKILL_DIR = ROOT / ".agents" / "skills" / "faceless-shorts"
HISTORY_PATH = ROOT / "data" / "history.json"
PROFILE_PATH = ROOT / "branding" / "channel_profile.json"
ALLOWED_STYLES = ("inside-out",)

MIX_CUES = (
    "whoosh, slide, pop, plop, gulp, boing, bubbles, sizzle, "
    "sparkle, thud, slam, tock, zip, alarm, inhale, heartbeat"
)


def _load_env_file(env_path: Path) -> None:
    if not env_path.exists():
        return
    for line in env_path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        os.environ.setdefault(k.strip(), v.strip().strip("\"'"))


def _run(cmd: list[str], cwd: Path | None = None, check: bool = True) -> subprocess.CompletedProcess[str]:
    env = os.environ.copy()
    local_bin = str(ROOT / ".local_bin")
    if (ROOT / ".local_bin").exists():
        env["PATH"] = f"{local_bin}{os.pathsep}{env.get('PATH', '')}"
    chrome_shim = Path("/data/user/0/com.agy/files/runtime/bin/chrome")
    if chrome_shim.exists() and not env.get("CHROME"):
        env["CHROME"] = str(chrome_shim)
    proc = subprocess.run(
        cmd,
        cwd=str(cwd) if cwd else None,
        env=env,
        text=True,
        capture_output=True,
    )
    if check and proc.returncode != 0:
        raise RuntimeError(
            f"Command failed ({proc.returncode}): {' '.join(cmd)}\n"
            f"STDOUT:\n{proc.stdout}\nSTDERR:\n{proc.stderr}"
        )
    return proc


def _py_exec() -> str:
    fh = Path(os.environ.get("FACELESS_HOME", Path.home() / ".faceless-shorts"))
    for cand in (fh / "venv" / "bin" / "python", fh / "venv" / "Scripts" / "python.exe"):
        if cand.exists():
            return str(cand)
    return sys.executable


def _slugify(text: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")
    return slug[:42] or "short-episode"


def load_history() -> dict[str, Any]:
    if HISTORY_PATH.exists():
        return json.loads(HISTORY_PATH.read_text(encoding="utf-8"))
    return {"channel_id": "", "channel_name": "The Tony Lab", "videos": []}


def save_history(history: dict[str, Any]) -> None:
    HISTORY_PATH.parent.mkdir(parents=True, exist_ok=True)
    HISTORY_PATH.write_text(json.dumps(history, indent=2) + "\n", encoding="utf-8")


def _fetch_live_science_trends(per_feed: int = 4) -> list[str]:
    """Fetch fresh $0 US science/space/trend headlines from public RSS feeds."""
    feeds = (
        ("ScienceDaily", "https://www.sciencedaily.com/rss/top/science.xml"),
        ("NASA", "https://www.nasa.gov/rss/dyn/breaking_news.rss"),
        ("Smithsonian", "https://www.smithsonianmag.com/rss/science-nature/"),
        ("GoogleTrendsUS", "https://trends.google.com/trending/rss?geo=US"),
    )
    items: list[str] = []
    for source, url in feeds:
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "TonyLabShortsBot/1.0"})
            raw = urllib.request.urlopen(req, timeout=8).read()
            root = ET.fromstring(raw)
            count = 0
            for el in root.findall(".//item/title"):
                title = " ".join((el.text or "").split())
                if title:
                    items.append(f"[{source}] {title}")
                    count += 1
                    if count >= per_feed:
                        break
        except Exception as exc:
            print(f"[trends] skipped {source}: {exc}", flush=True)
    return items


def discover_topic(history: dict[str, Any], forced_style: str) -> dict[str, str]:
    """Use free live RSS signals + Gemini + NVIDIA NIM to select an original high-CTR US topic."""
    past = [v.get("topic", "") for v in history.get("videos", [])]
    past_text = "\n".join(f"- {t}" for t in past[-40:]) or "(none yet)"
    live_trends = _fetch_live_science_trends()
    trends_text = "\n".join(f"- {t}" for t in live_trends) or "(none fetched)"
    print(f"[trends] fetched {len(live_trends)} live headlines", flush=True)
    style_rule = (
        "All candidates MUST be designed specifically for the 'inside-out' Tony Lab style "
        "(cel-shaded host Tony in room/x-ray cutaways, bold flat 2D organs, physics diagrams, and props)."
    )

    gem_prompt = f"""You are the Head of Content Strategy for a viral US YouTube Shorts channel ("The Tony Lab", Zack D. Films-style fact-based 2D explainers).
Find 5 fresh, scroll-stopping, 100% factual US Short topic candidates across science, extreme physics, space, the human body, survival, or weird true history.
{style_rule}

LIVE US TRENDS & SCIENCE SIGNALS (use any strong visual hook as inspiration, or pair with timeless evergreen curiosity hooks):
{trends_text}

AVOID these already-covered topics:
{past_text}

Requirements for every candidate:
- Instant 0.5-second curiosity hook ("What happens if...", "Why does...", "How one...")
- Broad US mass appeal, advertiser-safe (no gore, no politics, no misinformation)
- Easily visualized with clean, bold flat-2D vector graphics: human body/organs/cells, brain/sleep, space/planets, physics/pressure/heat/electricity, timelines, gauges, comparisons, and layered cross-sections. AVOID topics that require drawing complex animals, dinosaurs, or realistic wildlife from scratch.
- Backed by real, verifiable facts from authoritative sources (NASA, Mayo Clinic, NOAA, CDC, Britannica, Smithsonian).

Return ONLY valid JSON array of 5 objects with keys:
"topic", "style" (always "inside-out"), "hook_question", "key_twist", "visual_anchor", "sources" (array of 2 real source strings)."""

    raw_candidates = call_gemini(gem_prompt, use_search=False, json_mode=True, temperature=0.8)
    candidates = extract_json(raw_candidates)

    nv_prompt = f"""Score these 5 YouTube Shorts candidates for a US audience (The Tony Lab 'inside-out' 2D host + X-ray explainer style) and choose the single #1 viral winner.
Evaluate on:
1. Scroll-stop curiosity gap in first 2 seconds
2. Visual clarity in flat 2D animation with Tony (`K.man`), X-ray cutaways, and bold props (can we animate concrete cause-and-effect cleanly?)
3. Fact verifiability & broad US shareability

Candidates:
{json.dumps(candidates, indent=2)}

Return ONLY valid JSON object for the SINGLE winning topic with exact keys:
"topic", "style", "hook_question", "key_twist", "visual_anchor", "sources", "why_it_wins"."""

    winner_raw = call_nvidia(
        nv_prompt,
        system="You are a ruthless YouTube Shorts retention & virality expert. Output strict JSON only.",
        temperature=0.25,
    )
    try:
        winner = extract_json(winner_raw)
    except Exception:
        if isinstance(candidates, list) and candidates:
            winner = dict(candidates[0])
        else:
            winner_raw = call_gemini(nv_prompt, json_mode=True, temperature=0.2)
            winner = extract_json(winner_raw)
    winner["style"] = "inside-out"
    return winner


def write_script(topic_info: dict[str, Any]) -> dict[str, Any]:
    """Draft script.json with Gemini and audit/tighten with NVIDIA NIM."""
    style = "inside-out"
    topic_info["style"] = style
    style_doc = (SKILL_DIR / "styles" / style / "STYLE.md").read_text(encoding="utf-8")
    ex_script = (SKILL_DIR / "styles" / style / "example" / "script.json").read_text(encoding="utf-8")

    voice_default = "am_michael"
    speed_default = 1.07
    music_default = "bed"

    gem_prompt = f"""Write a complete `script.json` for a {style} YouTube Short on:
Topic: {topic_info['topic']}
Hook idea: {topic_info.get('hook_question', topic_info['topic'])}
Twist: {topic_info.get('key_twist', '')}
Verified sources: {json.dumps(topic_info.get('sources', []))}

Style rules excerpt:
{style_doc[:2200]}

Reference `script.json` format (study pacing, conversational flow, and caption chunking):
{ex_script}

STRICT SCRIPT RULES:
1. 90 to 112 spoken words total (~32 to 42 seconds). Conversational US English, like telling a friend a wild true fact ("Well,", "which means", "but if", "except").
2. 9 to 12 lines. A line = ONE VISUAL CUT (1.5-3.5 s), NOT always a full sentence—split longer sentences across 2 lines at natural pauses (commas, "and", "where").
3. Write ALL numbers in `text` the way they're spoken ("seven", "twenty four", "one hundred"), NEVER digits in `text`! Digits are fine in `caps` ("7", "24").
4. Every line's `caps` splits into 1-3 word chunks with `|` and marks EXACTLY ONE keyword with `*` (e.g., "IF YOU *FALL | INTO A *BLACK | *HOLE"). Each chunk must start with the same word (or numeric equivalent) as that moment in `text`.
5. Last line must deliver a punchy twist/loop back to the opening question.
6. Set "voice": "{voice_default}", "speed": {speed_default}, "lead": 0.35, "outro": 0.85, "gap": 0.18, "music": "{music_default}".

Return ONLY valid JSON for `script.json`."""

    draft_raw = call_gemini(gem_prompt, models=GEMINI_PRO_MODELS, json_mode=True, temperature=0.65, max_tokens=8192)
    try:
        draft = extract_json(draft_raw)
    except Exception:
        draft_raw = call_nvidia(
            gem_prompt + "\n\nReturn ONLY strict RFC-8259 valid JSON.",
            system="You output strict valid JSON only.",
            temperature=0.35,
            max_tokens=8192,
        )
        draft = extract_json(draft_raw)

    nv_audit = f"""Audit and polish this `script.json` for maximum YouTube Shorts retention and zero technical flaws:
{json.dumps(draft, indent=2)}

Check every rule:
- No digits in any line's `text` (convert any digits like 3, 100, 1998 to spoken words like "three", "one hundred", "nineteen ninety eight").
- 90-115 total words across `lines[].text`.
- Every `caps` chunk has 1-3 words and EXACTLY ONE `*` marker per chunk.
- Conversational flow (no robotic fragment sentences).
- Keep `voice`: "{voice_default}", `speed`: {speed_default}, `lead`: 0.4, `outro`: 0.9, `gap`: 0.28, `music`: "{music_default}".

Return ONLY the final corrected valid JSON object."""

    try:
        polished_raw = call_nvidia(
            nv_audit,
            system="You are a perfectionist YouTube Shorts script editor. Return strict valid JSON only.",
            temperature=0.2,
            max_tokens=8192,
        )
        final_script = extract_json(polished_raw)
    except Exception:
        try:
            polished_raw = call_gemini(
                nv_audit,
                models=GEMINI_PRO_MODELS,
                json_mode=True,
                temperature=0.2,
                max_tokens=8192,
            )
            final_script = extract_json(polished_raw)
        except Exception:
            print("[write_script] Polish JSON parse failed on both models; using validated draft.")
            final_script = draft
    # Enforce audio defaults cleanly
    final_script.setdefault("voice", voice_default)
    final_script.setdefault("speed", speed_default)
    final_script.setdefault("lead", 0.35)
    final_script.setdefault("outro", 0.85)
    final_script.setdefault("gap", 0.18)
    final_script.setdefault("music", music_default)
    return final_script


def _load_words_txt(proj: Path) -> str:
    p = proj / "data" / "words.txt"
    if p.exists():
        return p.read_text(encoding="utf-8")
    words_list = json.loads((proj / "data" / "words.json").read_text(encoding="utf-8"))
    txt = "\n".join(f"{w['s']:7.2f} {w['e']:7.2f}  L{w['line']:<2d} {w['w']}" for w in words_list)
    p.write_text(txt, encoding="utf-8")
    return txt


def plan_storyboard(proj: Path, topic_info: dict[str, Any]) -> list[dict[str, Any]]:
    """Design a bespoke, per-line visual storyboard so every script renders custom scenes beyond the character sheet."""
    script_json = (proj / "script.json").read_text(encoding="utf-8")
    lines_data = json.loads((proj / "data" / "lines.json").read_text(encoding="utf-8"))
    lines = lines_data.get("lines", [])
    n_lines = len(lines)

    prompt = f"""You are the Lead Animation Director for "The Tony Lab" (Zack D. Films-style 2D science/explainer Shorts).
Design a shot-by-shot visual storyboard (`{n_lines}` shots, indices 0..{n_lines - 1}) for this exact script:
Topic: {topic_info.get('topic', '')}
Script:
{script_json}
Timed Lines:
{json.dumps(lines, indent=2)}

CORE VISUAL PRINCIPLE — WATCH-WITH-SOUND-OFF ILLUSTRATED STORYTELLING:
- Every shot MUST look like a frame from a Kurzgesagt / Zack D. Films explainer: a viewer with SOUND OFF and NO CAPTIONS must immediately see WHAT IS HAPPENING visually!
- **ANATOMY vs NON-ANATOMY RULE:**
  - Use `K.man({{ ..., xray: true }})`, `K.stomach`, `K.heart`, `K.brain`, `K.lungs` ONLY when the topic is about the human body / biology / medicine!
  - For space, physics, engineering, nature, or history topics, ONLY show Tony (`K.man`) in Hook shot 0 (`K.labScene(t)`) and Outro shot {n_lines - 1} (`K.labScene(t)`). NEVER put an X-ray human skeleton in a space/tech/physics shot!
- **STRICTLY BANNED:**
  - NEVER design a shot that is just floating words (`"BOUNCE"`, `"DENT"`, `"PLASMA"`, `"SYSTEM FAILURE"`) or plain labeled rectangles (`"BOWLING BALL"` written on a square). Always draw the REAL illustrated objects interacting (e.g., `K.satellite`, `K.explosion`, `K.circuitBoard`, `K.bowlingBall`, `K.loupe`, `K.planet`, `K.dna`, `K.atom`, or custom multi-part Canvas 2D objects like a metal hull cross-section, crater, spacecraft, virus, or ocean wave).
  - NEVER cover Tony's face or chest with a stopwatch, pill, or floating label.
- NEVER use the same background and layout on two consecutive shots.
- Every `header_pill` must be `1-3` uppercase words at `x=540, y=175` (`size >= 44`, never over Tony's face).

Return ONLY a valid JSON array of {n_lines} objects (one per line `0..{n_lines - 1}`), each with keys:
"line" (int), "literal_visual" (string: concrete 1-sentence description of the illustrated scene someone sees with sound off), "scene_mode" (string), "environment" (string), "focal_layout" ("Host Hook"|"X-Ray Cutaway"|"Illustrated Mechanism"|"Microscope Comparison"|"Twist Outro"), "transition" ("cut"|"whip"|"zoomThrough"|"xrayScan"|"irisWipe"), "rim_light" ("cyan"|"gold"|"red"|"none"), "tony" ("full"|"xray"|"none"), "custom_drawings" (array of 2-3 specific illustrated objects/diagrams to draw), "motion" (string), "header_pill" (short 1-3 word uppercase badge or "")."""

    raw = call_gemini(prompt, models=GEMINI_PRO_MODELS, json_mode=True, temperature=0.6, max_tokens=8192)
    try:
        board = extract_json(raw)
    except Exception:
        raw = call_nvidia(prompt + "\n\nReturn ONLY a strict JSON array.", temperature=0.3, max_tokens=8192)
        board = extract_json(raw)

    if not isinstance(board, list):
        board = board.get("shots", []) if isinstance(board, dict) else []
    board = board[:n_lines]
    (proj / "storyboard.json").write_text(json.dumps(board, indent=2) + "\n", encoding="utf-8")
    print(f"[storyboard] planned {len(board)} custom shots", flush=True)
    return board


def _build_shots_prompt(proj: Path, style: str, storyboard: list[dict[str, Any]] | None = None) -> str:
    style_md = (SKILL_DIR / "styles" / style / "STYLE.md").read_text(encoding="utf-8")
    lib_js = (proj / "src" / "core" / "lib.js").read_text(encoding="utf-8")
    manifest_path = SKILL_DIR / "styles" / style / "kit_manifest.md"
    kit_ref = manifest_path.read_text(encoding="utf-8") if manifest_path.exists() else (proj / "src" / "core" / "kit.js").read_text(encoding="utf-8")
    ex_shots = (SKILL_DIR / "styles" / style / "example" / "src" / "shots.js").read_text(encoding="utf-8")
    script_json = (proj / "script.json").read_text(encoding="utf-8")
    lines_json = (proj / "data" / "lines.json").read_text(encoding="utf-8")
    n_lines = len(json.loads(lines_json).get("lines", []))
    words_txt = _load_words_txt(proj)
    board_text = json.dumps(storyboard or [], indent=2)

    return f"""Write a complete, expressive, bug-free `src/shots.js` ES module for this {style} YouTube Short.

EXACT LINE COUNT: {n_lines} lines (valid indices: 0 through {n_lines - 1} ONLY).
Create EXACTLY {n_lines} shots (S01..S{n_lines:02d}). NEVER call cut({n_lines}), L({n_lines}), Le({n_lines}), or Wd(..., {n_lines})!

STYLE GUIDE:
{style_md}

AVAILABLE `core/lib.js`:
{lib_js}

AVAILABLE `core/kit.js` MANIFEST (use ONLY these exported helpers; pass `t` and `rim` to `K.man`, and use `trans` / `impulses` on shots):
{kit_ref}

REFERENCE `example/src/shots.js` (follow this exact import/export pattern, `buildShots()`, `cut(i)`, `Wd(word, line)`, and cue style):
{ex_shots}

BESPOKE STORYBOARD FOR THIS VIDEO (IMPLEMENT EVERY SHOT'S CUSTOM ENVIRONMENT, DRAWINGS, AND MOTION):
{board_text}

THIS VIDEO'S `script.json`:
{script_json}

THIS VIDEO'S `data/lines.json`:
{lines_json}

EXACT AVAILABLE WORDS FOR `Wd(word, line)` (`data/words.txt`):
{words_txt}

HARD TECHNICAL RULES:
1. Must export `export function buildShots()` returning `{{ shots: S, cues: CUES }}` matching the reference `example/src/shots.js`.
2. Create ONE shot per line (`S01` at `0`, `S02` at `cut(1)`, ..., up to `S{n_lines:02d}` at `cut({n_lines - 1})`). Every shot MUST keep the camera moving (`cam` + `zoom`), animate shapes smoothly as pure functions of `(lt, d, t)`, and keep all visuals & labels cleanly ABOVE `y = 1180` so they NEVER collide with captions (`y = 1280..1650`)!
3. HIGH-CRAFT ILLUSTRATED STORYTELLING RULES (WATCH-WITH-SOUND-OFF TEST):
   - Every shot MUST feature a large (`400x400px+`), immediately recognizable illustrated scene centered around `(540, 680)` inside `y = 280..1120` so a viewer watching on mute understands the science!
   - **MINIMUM SCALE & LEGIBILITY RULE:** Every focal prop/illustration MUST span `260–460px` (`r >= 120` or `s >= 1.2`) and every label MUST be `>= 32px`! Never draw tiny `30px` icons on an empty split screen or plain unlabeled rectangles.
   - **BANNED:**
     1) Text-only / floating-word shots (e.g., `"BOUNCE"` vs `"DENT"` text, `"PLASMA"` word alone, or plain colored rectangles pretending to be real objects). Always draw the ACTUAL physical objects interacting using `kit.js` (`K.satellite`, `K.circuitBoard`, `K.explosion`, `K.bowlingBall`, `K.loupe`, `K.planet`, `K.dna`, `K.atom`, `K.heart`, `K.lungs`, `K.stomach`, `K.cell`, `K.compareCard`) AND custom multi-part Canvas 2D illustrations!
     2) `K.man({{ xray: true }})` on non-human-body topics (never show a human skeleton for space/physics/tech topics!).
     3) Props, stopwatches, or text labels overlapping Tony's face or chest (`y=260..900`). When Tony appears (`K.man`), pass `t` and `rim: 'cyan'` (or `'gold'`) and keep him unobstructed.
   - Use `K.pill('TEXT', 540, 175, 50, C.ink, C.white, sc)` (`size` 46..56, max 1 pill per shot), `K.redX(540, 680, 0.95, alpha)` (`<= 1.05`), and distinct environments without consecutive repeats.
4. ONLY call `Wd('word', lineIdx)` using words that ACTUALLY APPEAR on that exact `lineIdx` in `data/words.txt` above (lowercase alphabetic word prefix).
5. ONLY use valid cue types from: {MIX_CUES}.
6. Never reference undefined helpers—any topic-specific props not already in `core/kit.js` MUST be cleanly implemented inside `shots.js` using Canvas 2D primitives (`ctx`, `rr`, `circle`, `ell`, `line`, `C`, `TAU`).
7. Output ONLY raw valid JavaScript code for `src/shots.js` (inside a single ```js block or raw JS)."""


def _autofix_shots_js(proj: Path) -> None:
    """Deterministically patch missing ./core/lib.js imports and mismatched Wd(word, line) calls."""
    shots_path = proj / "src" / "shots.js"
    code = shots_path.read_text(encoding="utf-8")

    # 1. Auto-add any missing ./core/lib.js exported helpers referenced in shots.js
    lib_exports = [
        "ctx", "C", "W", "H", "clamp", "lerp", "seg", "eo", "eio", "eob",
        "rnd", "TAU", "rr", "circle", "ell", "line", "fillAll", "bigText",
    ]
    lib_imp = re.search(
        r"(import\s*\{)([^}]+)(\}\s*from\s*['\"]\./core/lib\.js['\"]\s*;?)",
        code,
    )
    if lib_imp:
        imported = {s.strip() for s in lib_imp.group(2).split(",") if s.strip()}
        added = []
        for sym in lib_exports:
            if sym in imported:
                continue
            # Avoid colliding with local declarations like `const line = ...` or `function rr(...)`
            shadowed = re.search(rf"\b(?:const|let|var|function)\s+{sym}\b", code)
            used = re.search(rf"(?<![.\w]){sym}\b", code)
            if used and not shadowed:
                added.append(sym)
        if added:
            new_list = ", ".join([*sorted(imported), *added])
            code = code[:lib_imp.start(2)] + f" {new_list} " + code[lib_imp.end(2):]
            print(f"[shots-autofix] added lib.js imports: {added}", flush=True)

    # 2. Validate every Wd('word', lineIdx) against data/words.json identically to timing.js
    words_data = json.loads((proj / "data" / "words.json").read_text(encoding="utf-8"))
    by_line: dict[int, list[str]] = {}
    for w in words_data:
        norm_w = re.sub(r"[^a-z0-9']+", "", str(w["w"]).lower())
        if norm_w:
            by_line.setdefault(int(w["line"]), []).append(norm_w)

    max_line = max(by_line.keys()) if by_line else 0

    def _fix_wd(m: re.Match[str]) -> str:
        quote, raw_word, idx_str = m.group(1), m.group(2), m.group(3)
        line_idx = min(int(idx_str), max_line)
        n = re.sub(r"[^a-z0-9']+", "", raw_word.lower())
        line_words = by_line.get(line_idx) or []
        if line_words and any(lw.startswith(n) for lw in line_words) and n:
            if line_idx != int(idx_str):
                print(f"[shots-autofix] clamped Wd({raw_word!r}, {idx_str}) -> {line_idx}", flush=True)
                return f"Wd({quote}{raw_word}{quote}, {line_idx}"
            return m.group(0)
        if not line_words:
            return m.group(0)
        # Pick the closest substring match or longest informative word on that line
        sub = [lw for lw in line_words if n and (n in lw or lw in n)]
        replacement = sub[0] if sub else max(line_words, key=len)
        print(f"[shots-autofix] Wd({raw_word!r}, {idx_str}) -> ({replacement!r}, {line_idx})", flush=True)
        return f"Wd({quote}{replacement}{quote}, {line_idx}"

    code = re.sub(r"Wd\(\s*(['\"])([^'\"]+)\1\s*,\s*(\d+)", _fix_wd, code)

    # 3. Clamp out-of-range L(n), Le(n), and cut(n) calls to valid line indices (0..max_line)
    def _fix_line_ref(m: re.Match[str]) -> str:
        fn_name, idx_str = m.group(1), m.group(2)
        idx = int(idx_str)
        if idx <= max_line:
            return m.group(0)
        if fn_name in ("L", "Le"):
            print(f"[shots-autofix] clamped {fn_name}({idx}) -> Le({max_line})", flush=True)
            return f"Le({max_line})"
        print(f"[shots-autofix] clamped {fn_name}({idx}) -> {fn_name}({max_line})", flush=True)
        return f"{fn_name}({max_line})"

    code = re.sub(r"\b(Le|L|cut)\(\s*(\d+)\s*\)", _fix_line_ref, code)
    # 4. Replace literal undefined passed to label/pill functions with empty string
    code = re.sub(r"\bundefined\b", "''", code)
    # 5. Guard cue(type, t) against swapped args or non-number t causing `t.toFixed is not a function`
    code = re.sub(r"t\.toFixed\(", "(Number(t) || 0).toFixed(", code)
    code = re.sub(r"\bcue\(\s*([^,'\"\)]+)\s*,\s*(['\"][^'\"]+['\"])", r"cue(\2, \1", code)
    shots_path.write_text(code, encoding="utf-8")


def _shots_has_visuals(code: str) -> bool:
    """Ensure src/shots.js is a complete buildShots ES module with real K.* rig/scene calls, not prose or stubs."""
    head_ok = code.lstrip().startswith(("import ", "//", "/*"))
    return (
        head_ok
        and "buildShots" in code
        and len(code) >= 1200
        and len(re.findall(r"\bK\.\w+\s*\(", code)) >= 4
    )


def generate_and_verify_shots(proj: Path, style: str, topic_info: dict[str, Any] | None = None) -> bool:
    """Plan bespoke storyboard, generate src/shots.js, auto-repair via capture.mjs check, and QA via Gemini Vision."""
    storyboard = plan_storyboard(proj, topic_info or {})
    prompt = _build_shots_prompt(proj, style, storyboard)
    shots_path = proj / "src" / "shots.js"

    raw_js = call_gemini(
        prompt,
        models=GEMINI_PRO_MODELS,
        system="You are an expert HTML5 Canvas 2D animator and JavaScript engineer. Output valid ES module code only.",
        temperature=0.35,
        max_tokens=12288,
        fallback_nvidia=True,
    )
    initial_code = extract_code(raw_js)
    if not _shots_has_visuals(initial_code):
        print("[shots] initial generation lacked K.* visuals, retrying...", flush=True)
        raw_js = call_gemini(
            prompt,
            models=GEMINI_PRO_MODELS,
            system="You are an expert HTML5 Canvas 2D animator and JavaScript engineer. Output valid ES module code only.",
            temperature=0.45,
            max_tokens=12288,
            fallback_nvidia=True,
        )
        initial_code = extract_code(raw_js)
    shots_path.write_text(initial_code, encoding="utf-8")

    lines_raw = (proj / "data" / "lines.json").read_text(encoding="utf-8")
    n_lines = len(json.loads(lines_raw).get("lines", []))
    words_txt = _load_words_txt(proj)
    last_err = ""
    for attempt in range(1, 5):
        _autofix_shots_js(proj)
        syntax = _run(["node", "--check", "src/shots.js"], cwd=proj, check=False)
        if syntax.returncode != 0:
            ok = False
            last_err = f"SYNTAX ERROR (`node --check src/shots.js`):\n{syntax.stderr}\n{syntax.stdout}"
        else:
            chk = _run(["node", "tools/capture.mjs", "check"], cwd=proj, check=False)
            if chk.returncode == 0 and "CHECK OK" in chk.stdout:
                cues = _run(["node", "tools/capture.mjs", "cues"], cwd=proj, check=False)
                ok = cues.returncode == 0
                last_err = f"CUES ERROR:\n{cues.stdout}\n{cues.stderr}"
            else:
                ok = False
                last_err = f"STDOUT:\n{chk.stdout}\nSTDERR:\n{chk.stderr}"
        if ok:
            print(f"[check] attempt {attempt}: CHECK OK", flush=True)
            break
        print(f"[check] attempt {attempt} failed, auto-repairing...\n{last_err[-800:]}", flush=True)
        current_js = shots_path.read_text(encoding="utf-8")
        repair_prompt = f"""Fix the JavaScript / timing / line-count / missing-word errors in `src/shots.js` below.
Requirements:
- VALID LINE INDICES: 0 through {n_lines - 1} ONLY ({n_lines} total lines). Delete or merge any shot referencing line {n_lines} or higher!
- Output ONLY one complete ```js code block starting with `import` and ending with `export function buildShots() {{ ... return {{ shots: S, cues: CUES }}; }}`.
- Each shot in `S` MUST have `{{ id: 'S01', at: st, cam: [cx, cy], zoom, note: '...', draw(lt, d, t) {{ ... }} }}`.
- CRITICAL: Preserve ALL rich visual drawing code inside every `draw(lt, d, t)` (`K.labScene`, `K.man`, `K.xray`, `K.pill`, custom props). NEVER strip out visuals or replace shot bodies with empty stubs.
- Do NOT write prose or truncated snippets.

ERROR OUTPUT:
{last_err[-2500:]}

VALID LINES (`data/lines.json`):
{lines_raw}

EXACT AVAILABLE WORDS (`data/words.txt`):
{words_txt}

CURRENT `src/shots.js`:
```js
{current_js}
```

Return ONLY the COMPLETE fixed `src/shots.js` ES module."""
        if attempt == 1 and syntax.returncode != 0:
            print("[check] initial shots.js had syntax/prose error, regenerating from storyboard...", flush=True)
            fixed = call_gemini(
                prompt,
                models=GEMINI_PRO_MODELS,
                system="You are an expert HTML5 Canvas 2D animator and JavaScript engineer. Output ONLY raw ES module code starting with `import`.",
                temperature=0.35,
                max_tokens=12288,
                fallback_nvidia=True,
            )
        elif attempt in (1, 2):
            fixed = call_nvidia(
                repair_prompt,
                system="You output ONLY a complete valid ES module in one ```js block. No commentary.",
                temperature=0.2,
                max_tokens=12288,
            )
        else:
            fixed = call_gemini(
                repair_prompt,
                models=["gemini-3-flash-preview", "gemini-flash-latest", "gemini-3.5-flash-lite"],
                temperature=0.2,
                max_tokens=12288,
            )
        extracted = extract_code(fixed)
        if _shots_has_visuals(extracted):
            # Guard against truncated/stubbed LLM code overwriting runnable code
            tmp = proj / "src" / "_tmp_check.mjs"
            tmp.write_text(extracted, encoding="utf-8")
            syn2 = _run(["node", "--check", "src/_tmp_check.mjs"], cwd=proj, check=False)
            tmp.unlink(missing_ok=True)
            if syn2.returncode == 0 or syntax.returncode != 0:
                shots_path.write_text(extracted, encoding="utf-8")
            else:
                print("[check] candidate fix had syntax error, keeping previous file for next repair", flush=True)
        else:
            print("[check] candidate fix lacked K.* visuals, keeping previous file", flush=True)
    else:
        raise RuntimeError(f"Failed capture.mjs check after 4 attempts:\n{last_err}")

    # Render high-res per-shot keyframe contact sheet (360x640 per tile) and run rubric-based Gemini Vision QA
    _run(["node", "tools/capture.mjs", "sheet-shots", "review/all.jpg", "4"], cwd=proj)
    sheet_path = proj / "review" / "all.jpg"
    qa_prompt = """Inspect this per-shot keyframe sheet of our 9:16 Tony Lab Short (`review/all.jpg`, 360x640 tiles labeled S01..SN).
Score 1-10 on these 5 rubric criteria and check for CRITICAL visual bugs:
1. framing (1-10): One clear focal point inside y=260..1160, no corner clutter or clipped graphics
2. legibility (1-10): No "undefined"/"NaN", no clipped pills/labels, zero overlap with bottom captions y=1260..1580
3. character_lighting (1-10): Tony rendered via K.man with clean rim contrast on dark scenes (never hand-drawn ovals)
4. variety (1-10): Distinct environments/compositions across consecutive cuts
5. fidelity (1-10): WATCH-WITH-SOUND-OFF TEST — Every shot must show rich, recognizable illustrated objects interacting (satellite, explosion, circuit board, organs, etc.), NOT floating words ("BOUNCE", "PLASMA"), NOT plain labeled boxes, NOT X-ray skeletons on non-anatomy topics, and NOT props covering Tony's face!

Reply ONLY with JSON:
{"status": "PASS" | "FIX", "overall_score": 1-10, "scores": {"framing": 8, "legibility": 8, "character_lighting": 8, "variety": 8, "fidelity": 8}, "issues": ["specific issue with shot ID if status is FIX"]}
Set status to "FIX" if overall_score < 8 or any critical defect (blank frames, "undefined", overlapping text, clipped X/labels) exists."""

    qa_passed = True
    try:
        for qa_round in range(1, 3):
            qa_raw = call_gemini(qa_prompt, image_path=sheet_path, json_mode=True, temperature=0.2)
            qa = extract_json(qa_raw)
            print(f"[vision-qa round {qa_round}]", qa, flush=True)
            if qa.get("status") != "FIX" and int(qa.get("overall_score", 8)) >= 8:
                qa_passed = True
                break
            qa_passed = False
            issues_text = " ".join(str(x) for x in (qa.get("issues") or [])).lower()
            bad_ids = sorted(set(re.findall(r"\bS\d{2}\b", " ".join(str(x) for x in (qa.get("issues") or [])))))
            is_empty_frames = any(
                w in issues_text
                for w in ("empty", "blank", "missing all", "plain background", "plain canvas")
            ) or not _shots_has_visuals(shots_path.read_text(encoding="utf-8"))
            if is_empty_frames:
                print(f"[vision-qa] round {qa_round} detected empty frames; regenerating full shots.js from storyboard...", flush=True)
                improved = call_gemini(
                    prompt,
                    models=GEMINI_PRO_MODELS,
                    system="You are an expert HTML5 Canvas 2D animator and JavaScript engineer. Output valid ES module code only.",
                    temperature=0.4,
                    max_tokens=12288,
                    fallback_nvidia=True,
                )
            else:
                focus_note = (
                    f"FOCUS SURGICALLY on fixing ONLY the failing shots ({', '.join(bad_ids)}) and keep all passing shots intact."
                    if bad_ids else "Fix every listed issue."
                )
                fix_prompt = f"""Improve `src/shots.js` to fix these visual QA issues observed in the rendered frames:
{json.dumps(qa.get('issues', []), indent=2)}

{focus_note}
Remember:
- Use `K.asset('diver'|'submarine'|'shark'|'tick'|'virus'|'rocket'|'airplane'|'volcano'|'neuron'|'burger'|'smartphone'|'skull', x, y, s)` or `K.lungs` / `K.satellite` / `K.circuitBoard` / `K.explosion` / `K.bowlingBall` / `K.compareCard` / `K.loupe` instead of plain boxes or tiny ovals!
- Trigger key animations 1-2 frames early (`Wd('word', line) - 0.05`) and pass `t` + `rim` to `K.man`.
- ONE focal subject centered around (540, 680) per shot—never cover Tony's face (`y=260..900`) and keep visuals above `y=1180`.
- Every `K.pill` MUST use `size` 46..56 centered at `x=540, y=175`; all other labels `>= 32px` and props `260–460px`.
- Storyboard reference: {json.dumps(storyboard, ensure_ascii=False)}
Current `src/shots.js`:
```js
{shots_path.read_text(encoding='utf-8')}
```
Return ONLY the complete updated `src/shots.js`."""
                improved = call_gemini(
                    fix_prompt,
                    models=GEMINI_PRO_MODELS,
                    temperature=0.2,
                    max_tokens=12288,
                    fallback_nvidia=True,
                )
            backup = shots_path.read_text(encoding="utf-8")
            extracted_fix = extract_code(improved)
            if _shots_has_visuals(extracted_fix):
                shots_path.write_text(extracted_fix, encoding="utf-8")
                _autofix_shots_js(proj)
            syn2 = _run(["node", "--check", "src/shots.js"], cwd=proj, check=False)
            chk2 = _run(["node", "tools/capture.mjs", "check"], cwd=proj, check=False) if syn2.returncode == 0 else syn2
            cues2 = _run(["node", "tools/capture.mjs", "cues"], cwd=proj, check=False) if (chk2.returncode == 0 and "CHECK OK" in chk2.stdout) else chk2
            if chk2.returncode == 0 and "CHECK OK" in chk2.stdout and cues2.returncode == 0:
                _run(["node", "tools/capture.mjs", "sheet-shots", "review/all.jpg", "4"], cwd=proj)
                if qa_round == 2:
                    qa_verify_raw = call_gemini(qa_prompt, image_path=sheet_path, json_mode=True, temperature=0.2)
                    qa_verify = extract_json(qa_verify_raw)
                    print("[vision-qa final]", qa_verify, flush=True)
                    qa_passed = qa_verify.get("status") != "FIX" and int(qa_verify.get("overall_score", 8)) >= 8
            else:
                print(f"[vision-qa] round {qa_round} patch failed check, reverting to verified version", flush=True)
                shots_path.write_text(backup, encoding="utf-8")
                _run(["node", "tools/capture.mjs", "check"], cwd=proj)
                _run(["node", "tools/capture.mjs", "cues"], cwd=proj)
    except Exception as exc:
        print(f"[vision-qa] skipped non-fatal QA error: {exc}", flush=True)
    return qa_passed


def generate_metadata(topic_info: dict[str, Any], script_data: dict[str, Any]) -> dict[str, Any]:
    """Generate high-CTR US Shorts title, SEO description, and tags."""
    prompt = f"""Create viral US YouTube Shorts metadata for "The Tony Lab" (@thetonylab).
Topic: {topic_info['topic']}
Script:
{json.dumps(script_data.get('lines', []), indent=2)}
Sources:
{json.dumps(script_data.get('sources', []), indent=2)}

Rules:
- Title: <= 58 chars, punchy curiosity gap, sentence case or title case, NO clickbait lies, NO emojis spam (0-1 max).
- Description: 2 short engaging lines summarizing the wild fact + credit/sources summary + end with `#shorts #whatif #facts #science`.
- Tags: 7 relevant US search tags (strings without `#`).

Return ONLY valid JSON: {{"title": "...", "description": "...", "tags": [...]}}."""

    raw = call_gemini(prompt, json_mode=True, temperature=0.5)
    try:
        meta = extract_json(raw)
    except Exception:
        raw = call_nvidia(prompt + "\n\nReturn ONLY strict valid JSON.", temperature=0.3)
        meta = extract_json(raw)
    return meta


def sanitize_cues(proj: Path) -> None:
    """Guard data/cues.json against negative/zero durations or unknown cue types from LLM shots.js."""
    cues_path = proj / "data" / "cues.json"
    if not cues_path.exists():
        return
    cues_doc = json.loads(cues_path.read_text(encoding="utf-8"))
    allowed_cues = {c.strip() for c in MIX_CUES.split(",")}
    clean_cues = []
    for c in cues_doc.get("cues", []):
        ctype = c.get("type")
        if ctype not in allowed_cues:
            continue
        c = dict(c)
        c["t"] = max(0.0, float(c.get("t", 0.0)))
        if "dur" in c:
            try:
                d_val = float(c["dur"])
                if d_val <= 0.02:
                    del c["dur"]
                else:
                    c["dur"] = min(d_val, 6.0)
            except (TypeError, ValueError):
                del c["dur"]
        clean_cues.append(c)
    cues_doc["cues"] = clean_cues
    cues_path.write_text(json.dumps(cues_doc, indent=1), encoding="utf-8")


def produce_segment(
    topic_info: dict[str, Any],
    *,
    no_voice: bool = False,
    slug_prefix: str = "",
    draft: bool = False,
) -> tuple[Path, dict[str, Any], Path, bool]:
    """Script, voice, animate, QA, mix, and render one complete Short/chapter MP4."""
    style = "inside-out"
    topic_info["style"] = style
    print(f"[2/6] Writing & auditing script.json ({topic_info['topic']}, style={style})...", flush=True)
    script_data = write_script(topic_info)

    ts = datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%S")
    base_slug = _slugify(topic_info["topic"])
    slug = f"{ts}-{slug_prefix}{base_slug}" if slug_prefix else f"{ts}-{base_slug}"
    work_parent = ROOT / "work"
    work_parent.mkdir(parents=True, exist_ok=True)
    _run(["bash", str(SKILL_DIR / "scripts" / "new_video.sh"), style, slug, "--dir", str(work_parent)])
    proj = work_parent / slug
    (proj / "script.json").write_text(json.dumps(script_data, indent=2) + "\n", encoding="utf-8")

    print("[3/6] Generating voiceover & word timestamps...", flush=True)
    py = _py_exec()
    if no_voice:
        _run([py, str(SKILL_DIR / "scripts" / "estimate.py"), str(proj)])
    else:
        _run([py, str(SKILL_DIR / "scripts" / "voice.py"), str(proj)])
        _run([py, str(SKILL_DIR / "scripts" / "words.py"), str(proj)])

    print("[4/6] Planning bespoke storyboard & generating 2D animation (src/shots.js)...", flush=True)
    qa_ok = generate_and_verify_shots(proj, style, topic_info)
    sanitize_cues(proj)

    if not no_voice:
        print("[5/6] Mixing narration, SFX & music bed...", flush=True)
        _run([py, str(proj / "tools" / "mix.py"), "."], cwd=proj)
    else:
        print("[5/6] --no-voice mode: skipping mix.py", flush=True)

    out_mp4 = proj / "renders" / f"{slug}.mp4"
    print("[5b/6] Rendering 1080x1920 MP4...", flush=True)
    cap_cmd = ["node", "tools/capture.mjs", "video", str(out_mp4)]
    if draft:
        cap_cmd.append("--draft")
    _run(cap_cmd, cwd=proj)
    return proj, script_data, out_mp4, qa_ok


def main() -> None:
    _load_env_file(ROOT / ".env")

    parser = argparse.ArgumentParser(description="The Tony Lab automated Shorts pipeline")
    parser.add_argument("--topic", default="", help="Optional fixed topic")
    parser.add_argument("--style", default="inside-out", choices=("inside-out", "auto"))
    parser.add_argument("--privacy", default="public", choices=("public", "unlisted", "private"))
    parser.add_argument("--dry-run", action="store_true", help="Render video without uploading to YouTube")
    parser.add_argument("--no-voice", action="store_true", help="Use estimate.py instead of Kokoro+Whisper")
    parser.add_argument("--draft", action="store_true", help="Render in fast draft mode")
    parser.add_argument("--out-dir", default="", help="Optional output copy folder for rendered MP4 & sheet")
    args = parser.parse_args()

    history = load_history()

    if args.topic:
        topic_info = {
            "topic": args.topic,
            "style": "inside-out",
            "hook_question": args.topic,
            "key_twist": "",
            "visual_anchor": "",
            "sources": [],
        }
    else:
        print("[1/6] Discovering viral US topic with Gemini + NVIDIA...", flush=True)
        topic_info = discover_topic(history, "inside-out")

    style = "inside-out"
    print(f"[topic] {topic_info['topic']} (style={style})", flush=True)

    proj, script_data, out_mp4, qa_ok = produce_segment(topic_info, no_voice=args.no_voice, draft=args.draft)
    slug = proj.name

    meta = generate_metadata(topic_info, script_data)
    print(f"[meta] title={meta['title']!r}", flush=True)

    if args.out_dir:
        od = Path(args.out_dir)
        od.mkdir(parents=True, exist_ok=True)
        shutil.copy2(out_mp4, od / out_mp4.name)
        if (proj / "review" / "all.jpg").exists():
            shutil.copy2(proj / "review" / "all.jpg", od / f"{slug}-sheet.jpg")
        (od / f"{slug}-meta.json").write_text(json.dumps(meta, indent=2), encoding="utf-8")

    if args.dry_run:
        print(f"[done] Dry run complete. Rendered: {out_mp4}", flush=True)
        return

    privacy = args.privacy
    if not qa_ok and privacy == "public":
        print("[qa-gate] Vision QA repair could not be verified; downgrading upload privacy to 'unlisted'", flush=True)
        privacy = "unlisted"

    print(f"[6/6] Uploading Short to YouTube ({privacy})...", flush=True)
    res = upload_video(
        out_mp4,
        title=meta["title"],
        description=meta["description"],
        tags=meta.get("tags", ["shorts", "whatif", "facts", "science"]),
        category_id="27",
        privacy_status=privacy,
    )
    vid = res.get("id", "")
    yt_url = f"https://www.youtube.com/shorts/{vid}" if vid else ""
    print(f"[uploaded] {yt_url}", flush=True)

    history.setdefault("videos", []).append(
        {
            "topic": topic_info["topic"],
            "title": meta["title"],
            "style": style,
            "video_id": vid,
            "url": yt_url,
            "privacy": privacy,
            "published_at": datetime.now(timezone.utc).isoformat(),
            "sources": script_data.get("sources", []),
        }
    )
    save_history(history)


if __name__ == "__main__":
    main()
