"""Automated Studio V4 Shorts & Chapter creation pipeline for The Tony Lab.

Features:
  - Infinite non-repeating US topic engine (6-pillar rotation + live RSS + full history dedup)
  - Resilient Gemini + NVIDIA NIM orchestration (live model discovery + fallback)
  - Optional Kaggle T4x2 offline GPU prop generation (SDXL-Lightning + rembg) with vector fallback
  - Studio V4 3-layer parallax 2D/2.5D engine (9:16 Vertical & 16:9 Widescreen Cinema)
  - Mastered Kokoro-82M voice + Whisper timing + 4 stereo procedural music moods
  - Semantic + visual Vision QA gate with deterministic pre-flight linting & multi-round repair
  - YouTube Data API v3 resumable upload with retry resilience
"""
from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import time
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
    get_ai_telemetry,
)
from kaggle_client import kaggle_configured, run_prop_batch
from open_archive import fetch_media_for_queries
from qa_gate import enforce_fatal_qa_gate, validate_render
from storyboard_qa import check_contact_sheet_frames, lint_storyboard, validate_composition_inputs
from youtube_upload import YouTubeQuotaExceededError, next_peak_publish_at, upload_video
from yt_quality import lint_title_pairing, pick_best_hook, pick_best_title, score_hook

ROOT = Path(__file__).resolve().parent.parent
SKILL_DIR = ROOT / ".agents" / "skills" / "faceless-shorts"
HISTORY_PATH = ROOT / "data" / "history.json"
PROFILE_PATH = ROOT / "branding" / "channel_profile.json"
REPO_PROPS_DIR = ROOT / "assets" / "props"
ALLOWED_STYLES = ("inside-out",)
ALLOWED_MUSIC = ("bed", "tension", "wonder", "pulse", "mystery", "epic")

MIX_CUES = (
    "whoosh, slide, pop, plop, gulp, boing, bubbles, sizzle, sparkle, "
    "thud, slam, tock, zip, alarm, inhale, heartbeat, riser, subDrop, chime, splash, laser, crunch"
)

TOPIC_PILLARS = (
    "Human Body & Brain Mysteries (e.g. sleep, reflexes, organs, immune warfare, sensory illusions)",
    "Extreme Space & Astrophysics (e.g. black holes, neutron stars, orbital debris, planetary storms)",
    "Deep Ocean & Earth Science (e.g. Mariana Trench pressure, hydrothermal vents, volcanoes, lightning)",
    "Extreme Physics & Materials (e.g. hypersonic impacts, absolute zero, pressure, electricity, magnetism)",
    "Survival & Life-or-Death Scenarios (e.g. high altitude, extreme heat/cold, lightning strike, decompression)",
    "Weird True History & Hidden Engineering (e.g. bizarre scientific accidents, ancient tech, aviation records)",
)

CURATED_SVG_ASSETS = (
    "diver, submarine, shark, lanternfish, whale, jellyfish, squid, krill, iceberg, tornado, "
    "lightningCloud, citySkyline, tree, mountain, volcano, rocket, spacecraft, astronaut, comet, "
    "diamond, anvil, prism, magnet, microscope, beaker, airplane, car, clock, hourglass, "
    "neuron, tongue, eye, ear, tooth, redBloodCell, whiteBloodCell, bacteria, virus, tick, "
    "syringe, pill, skull, shield, lock, trophy, bomb, balanceScale, burger, smartphone, "
    "fungiTower, scorpion, fossil, leaf, dnaHelix, lungsDetail, gravityWave, tectonicPlate, "
    "compassRose, telescope, gearSystem, radioDish"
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


def _run(
    cmd: list[str],
    cwd: Path | None = None,
    check: bool = True,
    extra_env: dict[str, str] | None = None,
) -> subprocess.CompletedProcess[str]:
    env = os.environ.copy()
    if extra_env:
        env.update(extra_env)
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


def prune_old_work(keep: int = 3) -> None:
    """Keep disk bounded across infinite runs by pruning older temporary work directories."""
    work_dir = ROOT / "work"
    if not work_dir.exists():
        return
    dirs = sorted([d for d in work_dir.iterdir() if d.is_dir()], key=lambda p: p.stat().st_mtime, reverse=True)
    for old in dirs[keep:]:
        shutil.rmtree(old, ignore_errors=True)


_PIPE_T0 = time.time()


def _available_sprites(proj: Path | None = None, context_text: str = "") -> list[str]:
    names: list[str] = []
    local_custom: list[str] = []
    if proj and (proj / "data" / "props" / "manifest.json").exists():
        try:
            props = json.loads((proj / "data" / "props" / "manifest.json").read_text(encoding="utf-8")).get("props") or {}
            local_custom.extend(str(k) for k in props)
        except Exception:
            pass
    for d in ([REPO_PROPS_DIR, *([proj / "assets" / "props"] if proj else [])]):
        man = d / "manifest.json"
        if man.exists():
            try:
                props = json.loads(man.read_text(encoding="utf-8")).get("props") or {}
                for k in props:
                    if k not in names:
                        names.append(k)
            except Exception:
                pass
    if context_text and names:
        ctx_toks = _topic_tokens(context_text)
        filtered = [k for k in names if _topic_tokens(k.replace("_", " ")) & ctx_toks]
        names = filtered
    for k in local_custom:
        if k not in names:
            names.append(k)
    return names


def _copy_repo_assets(proj: Path) -> None:
    if REPO_PROPS_DIR.exists():
        dst = proj / "assets" / "props"
        dst.mkdir(parents=True, exist_ok=True)
        for p in REPO_PROPS_DIR.iterdir():
            if p.is_file():
                shutil.copy2(p, dst / p.name)


def _topic_tokens(text: str) -> set[str]:
    stop = {"the", "what", "happens", "when", "why", "how", "your", "you", "if", "in", "of", "to", "a", "an", "is", "are", "from", "into"}
    toks = set(re.findall(r"[a-z0-9]+", text.lower())) - stop
    return {t for t in toks if len(t) > 2}


def _is_duplicate_topic(candidate: str, past_topics: list[str]) -> bool:
    cand_norm = re.sub(r"[^a-z0-9]+", " ", candidate.lower()).strip()
    cand_toks = _topic_tokens(candidate)
    for old in past_topics:
        old_norm = re.sub(r"[^a-z0-9]+", " ", old.lower()).strip()
        if not old_norm:
            continue
        if cand_norm == old_norm or (len(cand_norm) > 10 and (cand_norm in old_norm or old_norm in cand_norm)):
            return True
        old_toks = _topic_tokens(old)
        if cand_toks and old_toks:
            inter = len(cand_toks & old_toks)
            union = len(cand_toks | old_toks)
            if union > 0 and (inter / union) >= 0.55:
                return True
    return False


def _fetch_live_science_trends(per_feed: int = 4) -> list[str]:
    """Fetch fresh $0 US science/space/trend headlines from public RSS feeds with full fallback."""
    feeds = (
        ("ScienceDaily", "https://www.sciencedaily.com/rss/top/science.xml"),
        ("NASA", "https://www.nasa.gov/rss/dyn/breaking_news.rss"),
        ("Smithsonian", "https://www.smithsonianmag.com/rss/science-nature/"),
        ("LiveScience", "https://www.livescience.com/feeds/all"),
        ("GoogleTrendsUS", "https://trends.google.com/trending/rss?geo=US"),
    )
    items: list[str] = []
    for source, url in feeds:
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "TonyLabShortsBot/2.0"})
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
    """Select an original, non-repeating high-CTR US topic using pillar rotation + RSS + AI."""
    videos = history.get("videos", [])
    all_past = [str(v.get("topic", "")).strip() for v in videos if v.get("topic")]
    recent_titles = [str(v.get("title", "")).strip() for v in videos if v.get("title")]
    past_text = "\n".join(f"- {t}" for t in all_past[-80:]) or "(none yet)"
    pillar = TOPIC_PILLARS[len(videos) % len(TOPIC_PILLARS)]

    live_trends = _fetch_live_science_trends()
    trends_text = "\n".join(f"- {t}" for t in live_trends) or "(offline/evergreen mode: pick from evergreen high-curiosity pillar)"
    print(f"[trends] fetched {len(live_trends)} live headlines | pillar={pillar.split('(')[0].strip()}", flush=True)

    viewer_questions: list[str] = []
    replied_path = ROOT / "data" / "replied_comments.json"
    if replied_path.exists():
        try:
            rdoc = json.loads(replied_path.read_text(encoding="utf-8"))
            for q in reversed(rdoc.get("question_ideas") or []):
                idea = str(q.get("topic_idea") or q.get("question") or "").strip()
                if idea and not _is_duplicate_topic(idea, all_past):
                    viewer_questions.append(idea)
                if len(viewer_questions) >= 5:
                    break
        except Exception:
            pass
    viewer_q_block = ""
    if viewer_questions:
        viewer_q_block = "\nVIEWER COMMENT QUESTIONS TO CONSIDER:\n" + "\n".join(f"- {q}" for q in viewer_questions) + "\n"

    gem_prompt = f"""You are the Head of Content Strategy for a viral US YouTube Shorts channel ("The Tony Lab", Zack D. Films / Kurzgesagt-style fact-based explainers).
Target content pillar for this slot: {pillar}
Find 5 fresh, scroll-stopping, 100% factual US Short topic candidates matching or inspired by this pillar and live signals.

LIVE US TRENDS & SCIENCE SIGNALS:
{trends_text}
{viewer_q_block}

STRICTLY AVOID ALL ALREADY-COVERED TOPICS (zero repeats or near-duplicates):
{past_text}
Previous titles: {json.dumps(recent_titles[-30:])}

Requirements for every candidate:
- Instant 0.5-second curiosity hook ("What happens if...", "Why does...", "How one...")
- Broad US mass appeal, advertiser-safe (no gore, no politics, no misinformation)
- Strongly visual with concrete objects & clear physical cause-and-effect! Available studio sprites/vectors include: {CURATED_SVG_ASSETS}
- Backed by real, verifiable facts from authoritative sources (NASA, Mayo Clinic, NOAA, CDC, Britannica, Smithsonian).

Return ONLY valid JSON array of 5 objects with keys:
"topic", "style" (always "inside-out"), "hook_question", "key_twist", "visual_anchor", "music_mood" (one of "bed", "tension", "wonder", "pulse"), "sources" (array of 2 real source strings)."""

    raw_candidates = call_gemini(gem_prompt, use_search=False, json_mode=True, temperature=0.85)
    candidates = extract_json(raw_candidates)
    if isinstance(candidates, list):
        fresh = [c for c in candidates if isinstance(c, dict) and not _is_duplicate_topic(str(c.get("topic", "")), all_past)]
        if fresh:
            candidates = fresh

    nv_prompt = f"""Score these YouTube Shorts candidates for a US audience (The Tony Lab Studio V4 explainer style) and choose the single #1 viral winner.
Evaluate on:
1. Scroll-stop curiosity gap in first 2 seconds
2. Concrete visual clarity (can we animate concrete cause-and-effect cleanly with Tony `K.man` and studio illustrations?)
3. Fact verifiability & broad US shareability

Candidates:
{json.dumps(candidates, indent=2)}

Return ONLY valid JSON object for the SINGLE winning topic with exact keys:
"topic", "style", "hook_question", "key_twist", "visual_anchor", "music_mood", "sources", "why_it_wins"."""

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

    if _is_duplicate_topic(str(winner.get("topic", "")), all_past) and isinstance(candidates, list):
        for c in candidates:
            if isinstance(c, dict) and not _is_duplicate_topic(str(c.get("topic", "")), all_past):
                winner = dict(c)
                break
    winner["style"] = "inside-out"
    if winner.get("music_mood") not in ALLOWED_MUSIC:
        winner["music_mood"] = "bed"
    return winner


def _sanitize_script_caps(script_data: dict[str, Any]) -> dict[str, Any]:
    """Ensure every line has valid 1-3 word chunks, natural caps, and clean music mood."""
    if script_data.get("music") not in (*ALLOWED_MUSIC, "none"):
        script_data["music"] = "bed"
    for ln in script_data.get("lines") or []:
        caps = str(ln.get("caps") or "").strip()
        if not caps:
            continue
        fixed_chunks: list[str] = []
        for ch in caps.split("|"):
            words = ch.strip().split()
            if not words:
                continue
            # Ensure max 3 words per chunk and at least one emphasis marker (*, !, ~)
            if len(words) > 3:
                for i in range(0, len(words), 3):
                    sub = words[i : i + 3]
                    if not any(w[0] in "*!~" for w in sub if w):
                        longest = max(range(len(sub)), key=lambda idx: len(re.sub(r"[^A-Za-z0-9]", "", sub[idx])))
                        sub[longest] = "*" + sub[longest]
                    fixed_chunks.append(" ".join(sub))
            else:
                if not any(w[0] in "*!~" for w in words if w):
                    longest = max(range(len(words)), key=lambda idx: len(re.sub(r"[^A-Za-z0-9]", "", words[idx])))
                    words[longest] = "*" + words[longest]
                fixed_chunks.append(" ".join(words))
        ln["caps"] = " | ".join(fixed_chunks)
    return script_data


def _draft_best_line0_hook(topic_info: dict[str, Any]) -> dict[str, Any] | None:
    """Draft 5 Line-0 hook candidates across proven formulas and pick the highest-scoring opener."""
    hook_prompt = f"""Write 5 distinct 0-1.5s scroll-stop opening sentences (Line 0 ONLY) for a YouTube Short on:
Topic: {topic_info['topic']}
Core curiosity question: {topic_info.get('hook_question', topic_info['topic'])}
Twist: {topic_info.get('key_twist', '')}

Rules for EVERY candidate:
- EXACTLY 5 to 9 spoken words (spell all numbers out as words, zero digits!).
- Directly address "you"/"your" OR state a shocking physical consequence/statistic immediately.
- ZERO throat-clearing ("Did you know", "Imagine if", "We've all heard", "Scientists discovered").
- Use distinct angles: (1) Warning, (2) Specific Number/Statistic, (3) Contrarian Flip, (4) Direct Physical Consequence, (5) Question/Impossible Claim.

Return ONLY valid JSON array of 5 strings."""
    try:
        raw = call_gemini(hook_prompt, models=GEMINI_PRO_MODELS, json_mode=True, temperature=0.75, max_tokens=1024)
        cands = extract_json(raw)
        if not isinstance(cands, list):
            return None
        best, all_scored = pick_best_hook([str(c) for c in cands], mode="short")
        if best:
            print(
                f"[hook-score] picked={best['hook']!r} ({best['verdict']}/100, {best['band']}, formula={best['formula']}) "
                f"from {len(all_scored)} candidates",
                flush=True,
            )
        return best
    except Exception as exc:
        print(f"[hook-score] candidate generation skipped ({exc})", flush=True)
        return None


def write_script(topic_info: dict[str, Any]) -> dict[str, Any]:
    """Draft script.json with Gemini and audit/tighten grammar & pacing with NVIDIA NIM."""
    style = "inside-out"
    topic_info["style"] = style
    style_doc = (SKILL_DIR / "styles" / style / "STYLE.md").read_text(encoding="utf-8")
    ex_script = (SKILL_DIR / "styles" / style / "example" / "script.json").read_text(encoding="utf-8")

    voice_default = "am_michael"
    speed_default = 1.09
    music_default = topic_info.get("music_mood") if topic_info.get("music_mood") in ALLOWED_MUSIC else "bed"
    best_hook = _draft_best_line0_hook(topic_info)
    locked_hook_note = (
        f"\n- PRE-SCORED WINNING LINE 0 OPENER (use this verbatim or tighten slightly without losing specificity/stakes): {best_hook['hook']!r} [formula={best_hook['formula']}, score={best_hook['verdict']}/100]"
        if best_hook else ""
    )

    gem_prompt = f"""Write a complete `script.json` for a {style} YouTube Short on:
Topic: {topic_info['topic']}
Hook idea: {topic_info.get('hook_question', topic_info['topic'])}
Twist: {topic_info.get('key_twist', '')}
Verified sources: {json.dumps(topic_info.get('sources', []))}
{locked_hook_note}

Style rules excerpt:
{style_doc[:2200]}

Reference `script.json` format (study pacing, conversational flow, and caption chunking):
{ex_script}

STRICT SCRIPT RULES (ZERO-SWIPE-AWAY HOOK & LOOP):
1. **0-1.5s SCROLL-STOP LINE 0:** Line 0 MUST be **5 to 9 words MAX** delivering an immediate shocking premise, paradox, or physical visual ("This tiny bone is built to snap." / "One tick bite bans red meat forever."). NEVER open with slow throat-clearing ("We've all heard...", "Did you know...", "Imagine if...", "Have you ever wondered...", "Scientists recently discovered...").
2. **Instant Escalation:** Line 1 (~1.6s-3.2s) immediately deepens the mechanism or visual stake.
3. 85 to 108 spoken words total (~30 to 40 seconds). Conversational US English, like telling a friend a wild true fact ("Well,", "which means", "but if", "except").
4. 9 to 12 lines. A line = ONE VISUAL CUT (1.4-3.3 s), NOT always a full sentence—split longer sentences across 2 lines at natural pauses (commas, "and", "where").
5. Write ALL numbers in `text` the way they're spoken ("seven", "twenty four", "one hundred"), NEVER digits in `text`! Digits are fine in `caps` ("7", "24").
6. Every line's `caps` splits into 1-3 word chunks with `|` and marks ONE keyword with `*` (gold) or `!` (danger red) or `~` (science cyan) — e.g. "IF YOU *FALL | INTO A *BLACK | !HOLE". Keep natural grammar in `caps` (never drop articles so it sounds broken like "HERE IS TWIST"; write "HERE'S THE *TWIST").
7. **Seamless Loop Ending:** Last line ends on a punchy cliffhanger or circular bridge that loops cleanly right back into Line 0 on replay!
8. Set "voice": "{voice_default}", "speed": {speed_default}, "lead": 0.08, "outro": 0.22, "gap": 0.14, "music": "{music_default}".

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

    nv_audit = f"""Audit and polish this `script.json` for maximum YouTube Shorts retention and zero technical or grammar flaws:
{json.dumps(draft, indent=2)}

Check every rule:
- Line 0 MUST be <= 9 words with zero throat-clearing (cut "We've all heard...", "Did you know...", "Imagine if...") so narration hooks within 1.5 seconds!
- Last line must connect cleanly back into Line 0 for a seamless replay loop.
- No digits in any line's `text` (convert any digits like 3, 100, 1998 to spoken words like "three", "one hundred", "nineteen ninety eight").
- 85-108 total words across `lines[].text`.
- Every `caps` chunk has 1-3 words matching the exact wording of `text` (no typos like "LONE STICK" for "LONE STAR"), natural English, and EXACTLY ONE `*`/`!`/`~` marker per chunk.
- Conversational flow (no robotic fragment sentences).
- Keep `voice`: "{voice_default}", `speed`: {speed_default}, `lead`: 0.08, `outro`: 0.22, `gap`: 0.14, `music`: "{music_default}".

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
    final_script["voice"] = final_script.get("voice") or voice_default
    final_script["speed"] = float(final_script.get("speed") or speed_default)
    final_script["lead"] = 0.08
    final_script["outro"] = 0.22
    final_script["gap"] = 0.14
    final_script["music"] = music_default
    cleaned = _sanitize_script_caps(final_script)
    line0_text = str(((cleaned.get("lines") or [{}])[0]).get("text") or "")
    if line0_text:
        l0 = score_hook(line0_text, mode="short")
        print(f"[hook-score final] line0={l0['hook']!r} ({l0['verdict']}/100, {l0['band']}, formula={l0['formula']})", flush=True)
    return cleaned


def _load_words_txt(proj: Path) -> str:
    p = proj / "data" / "words.txt"
    if p.exists():
        return p.read_text(encoding="utf-8")
    words_list = json.loads((proj / "data" / "words.json").read_text(encoding="utf-8"))
    txt = "\n".join(f"{w['s']:7.2f} {w['e']:7.2f}  L{w['line']:<2d} {w['w']}" for w in words_list)
    p.write_text(txt, encoding="utf-8")
    return txt


def plan_storyboard(proj: Path, topic_info: dict[str, Any], aspect: str = "9x16") -> list[dict[str, Any]]:
    """Design a bespoke Studio V4 storyboard with 3-layer depth & optional Kaggle prop specs."""
    script_json = (proj / "script.json").read_text(encoding="utf-8")
    lines_data = json.loads((proj / "data" / "lines.json").read_text(encoding="utf-8"))
    lines = lines_data.get("lines", [])
    n_lines = len(lines)
    ctx_blob = f"{topic_info.get('topic', '')} " + " ".join(str(l.get("text", "")) for l in lines)
    sprites = _available_sprites(proj, ctx_blob)
    sprite_list = ", ".join(sprites) if sprites else "(none — use CURATED_SVG_ASSETS below!)"
    aspect_note = (
        "16:9 WIDESCREEN CINEMA (1920x1080): place Tony on left third (K.SAFE.hostX) and wide focal scenes on right two-thirds (K.SAFE.stageX)!"
        if aspect == "16x9"
        else "9:16 VERTICAL SHORTS (1080x1920): center focal art inside x=80..1000, y=250..1170 above captions!"
    )

    prompt = f"""You are the Lead Animation Director for "The Tony Lab" (Kurzgesagt / Zack D. Films Studio V4 explainers).
Target format: {aspect_note}
Design a shot-by-shot visual storyboard (`{n_lines}` shots, indices 0..{n_lines - 1}) for this exact script:
Topic: {topic_info.get('topic', '')}
Script:
{script_json}
Timed Lines:
{json.dumps(lines, indent=2)}

AVAILABLE PRELOADED PNG SPRITES (`K.sprite(name, ...)`): {sprite_list}
AVAILABLE CURATED STUDIO VECTORS (`K.sprite(name, ...)` / `K.asset(name, ...)`): {CURATED_SVG_ASSETS}

CORE STUDIO V4 PRINCIPLES — WATCH-WITH-SOUND-OFF ILLUSTRATED STORYTELLING:
- Every shot MUST look like a frame from a Kurzgesagt / Zack D. Films studio video using 3-layer parallax (`drawBg`, `drawMid`, `drawFg`), atmospheric lighting, and rich illustrated props (`K.sprite(...)`, `K.asset(...)`, `K.planet`, `K.satellite`, `K.circuitBoard`, `K.explosion`, `K.lungs`, `K.heart`, `K.brain`, `K.stomach`, `K.dna`, `K.atom`, `K.loupe`, `K.compareCard`, `K.barChart`, `K.explodedLayers`, `K.thermometer`, `K.gauge`).
- **ANATOMY vs NON-ANATOMY RULE:**
  - Use `K.man({{ ..., xray: true, organ: 'lungs'|'heart'|'brain'|'stomach'|'nerves'|'digestive' }})` ONLY when the narration is explicitly about the human body/organs/biology! Always pick the EXACT matching `organ` (NEVER leave `organ` as default `'stomach'` when talking about lungs, brain, or body temperature!).
  - For space, ocean, physics, engineering, or tech topics, show Tony (`K.man`) ONLY in Hook shot 0 and Outro shot {n_lines - 1} (`K.labScene(t)`). NEVER put an X-ray skeleton in a space/ocean/physics shot!
- **STRICTLY BANNED:**
  - NEVER design floating words alone (`"BOUNCE"`, `"DENT"`, `"PLASMA"`), plain empty boxes (`"H2O"`, `"BIOMASS"` rectangles), or stick lollipops.
  - NEVER draw a second sun when using `K.skyScene(t)` (pass `sun: false` to `K.skyScene` if the shot animates its own sun!).
  - NEVER cover Tony's face or chest with a stopwatch, pill, Earth, or floating label!
- NEVER repeat the same environment (`K.labScene`, `K.room`, `K.xray`, `K.spaceScene`, `K.oceanScene`, `K.abyssScene`, `K.bloodstreamScene`, `K.blueprintScene`, `K.skyScene`, `K.macroBg`, `K.insideStomach`, `K.splitScreen`) on two consecutive shots.
- **S01 SCROLL-STOP HOOK MANDATE (0.00s–1.8s):** NEVER start `S01` with Tony standing passively alone! Shot 0 (`t = 0.00s`) MUST show Tony (`K.man`, `eyes: 'wide'` or `'squint'`, dynamic pose `ARM.shrug`/`ARM.point`) beside a **LARGE pulsing/moving hero prop or danger effect** (`K.sprite`, `K.xrayHotspot`, `K.explosion`, or active `xrayMix` scan) ALREADY animating on Frame 0 so viewers don't swipe away!
- Every `header_pill` must be `1-3` uppercase words at `(K.SAFE.cx, K.SAFE.pillY)`.

Return ONLY a valid JSON object:
{{
  "kaggle_props": [{{"name": "snake_case_name", "subject": "1-line visual description for SDXL cel-shaded illustration"}}],
  "shots": [
    {{
      "line": 0,
      "literal_visual": "Concrete 1-sentence description of the illustrated scene visible with sound off",
      "environment": "labScene|room|xray|spaceScene|oceanScene|abyssScene|bloodstreamScene|blueprintScene|skyScene|macroBg|insideStomach|splitScreen",
      "focal_layout": "Host Hook|X-Ray Cutaway|Illustrated Mechanism|Microscope Comparison|Twist Outro",
      "transition": "cut|whip|zoomThrough|xrayScan|irisWipe",
      "rim_light": "cyan|gold|red|none",
      "tony": "full|xray|none",
      "organ": "none|stomach|heart|lungs|brain|nerves|digestive",
      "sprites_or_assets": ["assetName1", "assetName2"],
      "motion": "Specific animation & 3-layer parallax motion",
      "header_pill": "1-3 WORDS"
    }}
  ]
}}
(`kaggle_props` should list 0-3 novel hero objects NOT already in the curated vector/sprite lists above.)"""

    raw = call_gemini(prompt, models=GEMINI_PRO_MODELS, json_mode=True, temperature=0.55, max_tokens=8192)
    try:
        parsed = extract_json(raw)
    except Exception:
        raw = call_nvidia(prompt + "\n\nReturn ONLY strict valid JSON.", temperature=0.25, max_tokens=8192)
        parsed = extract_json(raw)

    if isinstance(parsed, list):
        board = parsed
        kaggle_props: list[dict[str, Any]] = []
    elif isinstance(parsed, dict):
        board = parsed.get("shots") or []
        kaggle_props = parsed.get("kaggle_props") or []
    else:
        board = []
        kaggle_props = []

    board = board[:n_lines]
    script_text = " ".join(str(ln.get("text", "")) for ln in lines)
    sb_lint = lint_storyboard(
        board,
        topic=str(topic_info.get("topic", "")),
        script_text=script_text,
        aspect=aspect,
        available_sprites=sprites,
        curated_assets=CURATED_SVG_ASSETS,
    )
    print(f"[storyboard-lint] score={sb_lint['score']}/5.0 verdict={sb_lint['verdict']} issues={len(sb_lint['violations'])}", flush=True)
    if sb_lint["verdict"] in ("revise", "fail") and sb_lint["violations"]:
        fix_sb_prompt = f"""Fix EVERY anti-slideshow & quality violation in this storyboard JSON (keep exact length {n_lines}):
VIOLATIONS:
{json.dumps(sb_lint['violations'], indent=2)}
SUGGESTIONS:
{json.dumps(sb_lint['suggestions'], indent=2)}
AVAILABLE PRELOADED PNG SPRITES: {sprite_list}
AVAILABLE CURATED STUDIO VECTORS: {CURATED_SVG_ASSETS}
CURRENT STORYBOARD:
{json.dumps({"shots": board, "kaggle_props": kaggle_props}, indent=2)}
Return ONLY valid JSON with keys "kaggle_props" and "shots"."""
        try:
            rep_raw = call_gemini(fix_sb_prompt, models=GEMINI_PRO_MODELS, json_mode=True, temperature=0.35, max_tokens=8192)
            rep_doc = extract_json(rep_raw)
            rep_board = (rep_doc.get("shots") if isinstance(rep_doc, dict) else rep_doc) or []
            rep_board = rep_board[:n_lines]
            if len(rep_board) == len(board):
                rep_lint = lint_storyboard(
                    rep_board,
                    topic=str(topic_info.get("topic", "")),
                    script_text=script_text,
                    aspect=aspect,
                    available_sprites=sprites,
                    curated_assets=CURATED_SVG_ASSETS,
                )
                print(f"[storyboard-lint] repaired score={rep_lint['score']}/5.0 verdict={rep_lint['verdict']}", flush=True)
                if rep_lint["score"] <= sb_lint["score"]:
                    board = rep_board
                    sb_lint = rep_lint
                    if isinstance(rep_doc, dict) and rep_doc.get("kaggle_props"):
                        kaggle_props = rep_doc["kaggle_props"]
        except Exception as exc:
            print(f"[storyboard-lint] auto-repair skipped ({exc})", flush=True)

    (proj / "storyboard.json").write_text(
        json.dumps({"shots": board, "kaggle_props": kaggle_props, "lint": sb_lint}, indent=2) + "\n",
        encoding="utf-8",
    )
    print(f"[storyboard] planned {len(board)} Studio V4 shots (aspect={aspect}, novel_props={len(kaggle_props)}, lint={sb_lint['verdict']})", flush=True)
    return board


def _build_shots_prompt(
    proj: Path,
    style: str,
    storyboard: list[dict[str, Any]] | None = None,
    *,
    aspect: str = "9x16",
) -> str:
    style_md = (SKILL_DIR / "styles" / style / "STYLE.md").read_text(encoding="utf-8")
    lib_js = (proj / "src" / "core" / "lib.js").read_text(encoding="utf-8")
    manifest_path = SKILL_DIR / "styles" / style / "kit_manifest.md"
    kit_ref = manifest_path.read_text(encoding="utf-8") if manifest_path.exists() else (proj / "src" / "core" / "kit.js").read_text(encoding="utf-8")
    ex_shots = (SKILL_DIR / "styles" / style / "example" / "src" / "shots.js").read_text(encoding="utf-8")
    script_json = (proj / "script.json").read_text(encoding="utf-8")
    lines_json = (proj / "data" / "lines.json").read_text(encoding="utf-8")
    n_lines = len(json.loads(lines_json).get("lines", []))
    words_txt = _load_words_txt(proj)
    ctx_blob = f"{script_json} {json.dumps(storyboard or [])}"
    sprites = _available_sprites(proj, ctx_blob)
    media_cards: list[str] = []
    media_man = proj / "data" / "media" / "manifest.json"
    if media_man.exists():
        try:
            md = json.loads(media_man.read_text(encoding="utf-8"))
            media_cards = sorted((md.get("media") or {}).keys())
        except Exception:
            pass
    media_note = f"\nPRELOADED OPEN-ARCHIVE PHOTOS (`K.mediaCard(name, x, y, w, h, {{ t, label, borderCol }}`): {json.dumps(media_cards)}\n" if media_cards else ""
    board_text = json.dumps(storyboard or [], indent=2)

    wide_rules = (
        """WIDESCREEN 16:9 CINEMA MODE (`K.IS_WIDE === true`, `W = 1920, H = 1080`):
- Use `K.SAFE.cx` (`960`), `K.SAFE.cy` (`465`), `K.SAFE.pillY` (`88`), `K.SAFE.hostX` (`380`), `K.SAFE.stageX` (`1220`).
- Place `K.man` on the left third (`x: 380, y: 780, s: 0.95`) and large illustrated props/charts at `x: 1220, y: 465` so the full 1920x1080 canvas feels alive!
- Keep ALL props/labels above `y = 795` so bottom widescreen captions (`y = 810..1025`) are unobstructed."""
        if aspect == "16x9"
        else """VERTICAL 9:16 SHORTS MODE (`W = 1080, H = 1920`):
- Use `K.SAFE.cx` (`540`), `K.SAFE.cy` (`680`), `K.SAFE.pillY` (`175`).
- Place focal illustrations centered around `(540, 680)` inside `y = 250..1170`.
- Keep ALL props/labels cleanly ABOVE `y = 1180` so bottom captions (`y = 1260..1580`) NEVER overlap."""
    )

    return f"""Write a complete, Studio-V4-quality, bug-free `src/shots.js` ES module for this {style} YouTube video.

EXACT LINE COUNT: {n_lines} lines (valid indices: 0 through {n_lines - 1} ONLY).
Create EXACTLY {n_lines} shots (S01..S{n_lines:02d}). NEVER call cut({n_lines}), L({n_lines}), Le({n_lines}), or Wd(..., {n_lines})!

{wide_rules}

PRELOADED PNG SPRITES IN `assets/props/` & `data/props/` (usable via `K.sprite(name, x, y, size, opts)`):
{json.dumps(sprites)}{media_note}

STUDIO V4 KIT REFERENCE (`import * as K from './core/kit.js'`):
{kit_ref}

AVAILABLE `core/lib.js`:
{lib_js}

REFERENCE `example/src/shots.js`:
{ex_shots}

STYLE GUIDE:
{style_md[:1600]}

BESPOKE STORYBOARD FOR THIS VIDEO (IMPLEMENT EVERY SHOT'S ENVIRONMENT, 3-LAYER PARALLAX, AND MOTION):
{board_text}

THIS VIDEO'S `script.json`:
{script_json}

THIS VIDEO'S `data/lines.json`:
{lines_json}

EXACT AVAILABLE WORDS FOR `Wd(word, line)` (`data/words.txt`):
{words_txt}

HARD STUDIO QUALITY & TECHNICAL RULES:
1. Must export `export function buildShots()` returning `{{ shots: S, cues: CUES }}`.
2. Create ONE shot per line (`S01` at `0`, `S02` at `cut(1)`, ..., up to `S{n_lines:02d}` at `cut({n_lines - 1})`).
3. **USE 3-LAYER PARALLAX & FRAME-0 HOOK MOTION** (`drawBg(lt, d, t)`, `drawMid(lt, d, t)`, `drawFg(lt, d, t)`): Put environment backgrounds in `drawBg`, secondary depth elements/glows in `drawMid`, and focal props + Tony + `K.pill` in `drawFg`. Ensure `S01` is ALREADY in motion at `lt = 0` with an expressive `K.man` (`eyes: 'wide'`, `t`, `rim: 'cyan'`), a big `320–440px` scrolling/pulsing hero prop, and a `pop`/`whoosh` cue right at `0.02s` to kill swipe-away!
4. **USE `K.sprite(...)` / `K.asset(...)` / `kit.js` PROPS INSTEAD OF CRUDE BOXES/OVALS!**
   - Available `K.sprite` / `K.asset` vector names: {CURATED_SVG_ASSETS}.
   - Every focal prop MUST be large and clear (`280–480px`, e.g. `K.sprite('lanternfish', x, y, 420, {{ t, bob: true, rim: 'cyan' }})` or `s >= 1.25`).
   - **NEVER place a planet/prop behind Tony's head!** When `K.man` shares a 9:16 frame with a planet or large prop, place Tony to the left (`x = 320, y = 1020, s = 0.88`) and the prop to the right (`x = 750, y = 700`), OR hold a small prop with `holding:`. Keep full-body `K.man` in 9:16 around `y = 1020, s = 0.88` (or chest-up) so hands stay above bottom captions (`y < 1380`).
   - **STRICTLY TOPIC-MATCHED SPRITES ONLY:** NEVER toss random unrelated sprites (`tectonic_crust_slice`, `nuclear_fusion_core`, `tardigrade_waterbear`, `solar_flare_corona`, `hydraulic_anvil_press`) into corners on unrelated biology/everyday topics! If no preloaded PNG matches a shot's concept, use the matching vector from `CURATED_SVG_ASSETS` or draw a clean bespoke Canvas 2D object.
   - **Domain match & variety:** Choose ONLY assets that belong in the topic's environment (never put ocean creatures like `lanternfish` or `shark` in space/Jupiter!), and never repeat the same central sprite across 3+ consecutive shots.
   - **Never leave a bare `K.counter` alone** on an empty background — pair numeric counters with an illustrated scene (`K.planet`, `K.thermometer`, `K.flame`, `K.explosion`, `K.sprite`).
   - NEVER use `K.skyScene(t)` together with another custom sun circle unless you pass `K.skyScene(t, {{ sun: false }})`!
   - NEVER show `K.man({{ xray: true }})` on non-human-body topics! And when using `xray: true`, ALWAYS pass the exact matching `organ` (`'lungs'|'heart'|'brain'|'stomach'|'nerves'|'digestive'`).
   - NEVER place props, stopwatches, planets, or tags overlapping Tony's face or body (`K.man` center `x=540, y<1000`).
   - Use `K.pill('TEXT', K.SAFE.cx, K.SAFE.pillY, 48, C.ink, C.white, sc)` (1-3 uppercase words, max 1 pill per shot).
   - Never repeat the same background function on two consecutive shots.
5. ONLY call `Wd('word', lineIdx)` using words that ACTUALLY APPEAR on that exact `lineIdx` in `data/words.txt`.
6. ONLY use valid cue types from: {MIX_CUES}.
7. Output ONLY raw valid JavaScript code for `src/shots.js` (inside a single ```js block or raw JS)."""


def _autofix_shots_js(proj: Path, topic_text: str = "") -> None:
    """Deterministically patch lib imports, Wd()/L() indices, double suns, and cue bugs."""
    shots_path = proj / "src" / "shots.js"
    code = shots_path.read_text(encoding="utf-8")

    # 0. Rewrite hallucinated K.<libFn>(...) calls to bare lib.js helpers BEFORE import autofix
    lib_only_fns = (
        "line", "circle", "ell", "rr", "fillAll", "bigText",
        "linGrad", "radGrad", "vignette", "softShadow", "withClip",
    )
    for fn_name in lib_only_fns:
        code = re.sub(rf"\bK\.{fn_name}\s*\(", f"{fn_name}(", code)
    code = re.sub(r"\bK\.gridScene\s*\(", "K.blueprintScene(", code)
    code = re.sub(r"\bK\.(?:spark|sparks)\s*\(", "K.burst(", code)

    # 1. Auto-add missing ./core/lib.js imports
    lib_exports = [
        "ctx", "C", "W", "H", "IS_WIDE", "SAFE", "clamp", "lerp", "seg", "eo", "eio", "eob",
        "rnd", "TAU", "rr", "circle", "ell", "line", "fillAll", "bigText",
        "linGrad", "radGrad", "vignette", "softShadow", "withClip", "glow", "emitParticles",
        "spring", "springPop", "squash", "additiveGlow", "particleField",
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
            shadowed = re.search(rf"\b(?:const|let|var|function)\s+{sym}\b", code)
            used = re.search(rf"(?<![.\w]){sym}\b", code)
            if used and not shadowed:
                added.append(sym)
        if added:
            new_list = ", ".join([*sorted(imported), *added])
            code = code[:lib_imp.start(2)] + f" {new_list} " + code[lib_imp.end(2):]
            print(f"[shots-autofix] added lib.js imports: {added}", flush=True)

    # 2. Validate Wd('word', lineIdx) against data/words.json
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
                return f"Wd({quote}{raw_word}{quote}, {line_idx}"
            return m.group(0)
        if not line_words:
            return m.group(0)
        sub = [lw for lw in line_words if n and (n in lw or lw in n)]
        replacement = sub[0] if sub else max(line_words, key=len)
        print(f"[shots-autofix] Wd({raw_word!r}, {idx_str}) -> ({replacement!r}, {line_idx})", flush=True)
        return f"Wd({quote}{replacement}{quote}, {line_idx}"

    code = re.sub(r"Wd\(\s*(['\"])([^'\"]+)\1\s*,\s*(\d+)", _fix_wd, code)

    # 3. Clamp out-of-range L/Le/cut indices
    def _fix_line_ref(m: re.Match[str]) -> str:
        fn_name, idx_str = m.group(1), m.group(2)
        idx = int(idx_str)
        if idx <= max_line:
            return m.group(0)
        return f"Le({max_line})" if fn_name in ("L", "Le") else f"{fn_name}({max_line})"

    code = re.sub(r"\b(Le|L|cut)\(\s*(\d+)\s*\)", _fix_line_ref, code)
    code = re.sub(r"\bundefined\b", "''", code)
    code = re.sub(r"t\.toFixed\(", "(Number(t) || 0).toFixed(", code)
    code = re.sub(r"\bcue\(\s*([^,'\"\)]+)\s*,\s*(['\"][^'\"]+['\"])", r"cue(\2, \1", code)

    # 4. Prevent double-sun when K.skyScene(t) is used alongside a custom sun planet/circle
    if "K.skyScene(" in code and ("'sun'" in code or '"sun"' in code):
        code = re.sub(r"K\.skyScene\(\s*([^,)]+)\s*\)", r"K.skyScene(\1, { sun: false })", code)

    # 5. Strip caption-only emphasis tokens (*, ~) accidentally copied into K.pill / K.tag / bigText
    def _strip_emphasis_lit(m: re.Match[str]) -> str:
        fn_head, quote, body = m.group(1), m.group(2), m.group(3)
        cleaned = re.sub(r"(^|\s)[*!~]+(?=[A-Za-z0-9])", r"\1", body)
        cleaned = re.sub(r"\*", "", cleaned).strip()
        return f"{fn_head}{quote}{cleaned}{quote}"

    code = re.sub(
        r"(K\.(?:pill|tag)|bigText)\(\s*(['\"])([^'\"]*[*~][^'\"]*)\2",
        _strip_emphasis_lit,
        code,
    )

    shots_path.write_text(code, encoding="utf-8")


def _shots_has_visuals(code: str) -> bool:
    head_ok = code.lstrip().startswith(("import ", "//", "/*"))
    return (
        head_ok
        and "buildShots" in code
        and len(code) >= 1400
        and len(re.findall(r"\bK\.\w+\s*\(", code)) >= 5
    )


MIN_PUBLISH_QA_SCORE = 6

VALID_KIT_EXPORTS = frozenset({
    "asset", "ASSET_NAMES", "SAFE", "IS_WIDE", "spring", "springPop", "springEase", "squash",
    "fabrik", "ikArmPose", "mocapPose", "registerMedia", "mediaCard",
    "shadowPill", "glow", "emitParticles", "particleField", "additiveGlow",
    "registerSprites", "hasSprite", "sprite", "backdropImg", "gum", "stomach",
    "stomachTop", "heart", "stopwatch", "calendar", "pill", "tag", "redX",
    "arrow", "warning", "chomper", "burst", "speedLines", "shockLines", "room",
    "xray", "insideStomach", "labScene", "skyScene", "spaceScene", "oceanScene",
    "abyssScene", "bloodstreamScene", "blueprintScene", "macroBg", "splitScreen",
    "brain", "cell", "earth", "gauge", "barCompare", "bolt", "flame", "drop",
    "dotGrid", "timelinePill", "barChart", "explodedLayers", "xrayHotspot",
    "makeGut", "gutTube", "ARM", "armPose", "MOUTH", "FOOD_PATH", "man",
    "foodAt", "loupe", "counter", "compareCard", "progressRing", "planet",
    "dna", "atom", "thermometer", "satellite", "circuitBoard", "explosion",
    "lungs", "bowlingBall",
})

FOCAL_RE = re.compile(
    r"K\.(?:sprite|asset|man|planet|satellite|circuitBoard|explosion|bowlingBall|"
    r"dna|atom|thermometer|brain|heart|stomach|lungs|earth|loupe|compareCard|"
    r"barChart|barCompare|explodedLayers|gauge|calendar|stopwatch|dotGrid|progressRing|timelinePill|mediaCard)\s*\("
)
PROP_ONLY_RE = re.compile(
    r"K\.(?:sprite|asset|planet|satellite|circuitBoard|explosion|bowlingBall|"
    r"dna|atom|thermometer|brain|heart|stomach|lungs|earth|loupe|compareCard|"
    r"barChart|barCompare|explodedLayers|gauge|calendar|stopwatch|dotGrid|progressRing|timelinePill|"
    r"mediaCard|gum|bolt|flame|drop|warning|redX|arrow)\s*\("
)


def _lint_shots_visuals(code: str, aspect: str = "9x16") -> list[str]:
    """Catch obvious layout/visual quality issues before rendering."""
    warnings: list[str] = []
    unknown_kit = sorted({
        m.group(1)
        for m in re.finditer(r"\bK\.([A-Za-z_][A-Za-z0-9_]*)\b", code)
        if m.group(1) not in VALID_KIT_EXPORTS
    })
    if unknown_kit:
        warnings.append(f"Unknown kit.js helpers (not exported): {', '.join('K.' + k for k in unknown_kit)}.")
    shot_matches = list(re.finditer(r"id:\s*['\"](S\d+)['\"]", code))
    if not FOCAL_RE.search(code) or len(FOCAL_RE.findall(code)) < 4:
        warnings.append("Too few rich kit/sprite visual primitives across shots.")
    for i, m in enumerate(shot_matches):
        sid = m.group(1)
        start = m.start()
        end = shot_matches[i + 1].start() if i + 1 < len(shot_matches) else len(code)
        block = code[start:end]
        if not FOCAL_RE.search(block):
            warnings.append(f"{sid}: empty shot — has no focal K.sprite/K.asset/K.man/diagram primitive.")
        elif re.search(r"K\.man\s*\(", block) and not PROP_ONLY_RE.search(block):
            warnings.append(f"{sid}: Tony-only shot — K.man has ZERO paired props/sprites/diagrams! Add a concrete topic visual beside Tony.")
        if re.search(r"(?:K\.(?:pill|tag)|bigText)\(\s*['\"][^'\"]*[*~][^'\"]*['\"]", block):
            warnings.append(f"{sid}: literal caption token (* or ~) inside K.pill/K.tag/bigText.")
        pill_m = re.search(r"K\.pill\(\s*['\"]([^'\"]+)['\"]", block)
        big_m = re.search(r"bigText\(\s*['\"]([^'\"]+)['\"]", block)
        if pill_m and big_m and pill_m.group(1).strip().upper() == big_m.group(1).strip().upper():
            warnings.append(f"{sid}: duplicate text {pill_m.group(1)!r} in both K.pill and bigText.")
    if aspect == "9x16":
        for m in re.finditer(r"K\.(?:pill|tag)\([^)]*?,\s*[^,]+,\s*(\d{4})", code):
            if int(m.group(1)) > 1180:
                warnings.append(f"Pill/tag placed at y={m.group(1)} which collides with bottom captions (y>1180).")
    else:
        for m in re.finditer(r"K\.(?:pill|tag)\([^)]*?,\s*[^,]+,\s*(\d{3,4})", code):
            if int(m.group(1)) > 800:
                warnings.append(f"16:9 pill/tag placed at y={m.group(1)} which collides with widescreen captions (y>800).")
    if shot_matches and len(shot_matches) < 3:
        warnings.append("Fewer than 3 shot blocks detected.")
    return warnings


def generate_and_verify_shots(
    proj: Path,
    style: str,
    topic_info: dict[str, Any] | None = None,
    *,
    aspect: str = "9x16",
    storyboard: list[dict[str, Any]] | None = None,
) -> tuple[bool, int]:
    """Plan bespoke storyboard, generate src/shots.js, run static/runtime checks, and run Vision QA."""
    if storyboard is None:
        storyboard = plan_storyboard(proj, topic_info or {}, aspect=aspect)
    prompt = _build_shots_prompt(proj, style, storyboard, aspect=aspect)
    shots_path = proj / "src" / "shots.js"
    asp_flags = ["--aspect", "16x9"] if aspect == "16x9" else []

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
    lines_list = json.loads(lines_raw).get("lines", [])
    n_lines = len(lines_list)
    words_txt = _load_words_txt(proj)
    last_err = ""

    for attempt in range(1, 6):
        _autofix_shots_js(proj, (topic_info or {}).get("topic", ""))
        syntax = _run(["node", "--check", "src/shots.js"], cwd=proj, check=False)
        if syntax.returncode != 0:
            ok = False
            last_err = f"SYNTAX ERROR (`node --check src/shots.js`):\n{syntax.stderr}\n{syntax.stdout}"
        else:
            chk = _run(["node", "tools/capture.mjs", "check", *asp_flags], cwd=proj, check=False)
            if chk.returncode == 0 and "CHECK OK" in chk.stdout:
                cues = _run(["node", "tools/capture.mjs", "cues", *asp_flags], cwd=proj, check=False)
                ok = cues.returncode == 0
                last_err = f"CUES ERROR:\n{cues.stdout}\n{cues.stderr}"
            else:
                ok = False
                last_err = f"STDOUT:\n{chk.stdout}\nSTDERR:\n{chk.stderr}"
        if ok:
            comp_val = validate_composition_inputs(
                proj,
                aspect=aspect,
                curated_assets=CURATED_SVG_ASSETS,
                extra_props_dirs=(REPO_PROPS_DIR,),
            )
            if comp_val["warnings"]:
                print(f"[comp-val] warnings: {comp_val['warnings'][:6]}", flush=True)
            lint_issues = [*_lint_shots_visuals(shots_path.read_text(encoding="utf-8"), aspect), *comp_val["errors"]]
            if lint_issues and attempt <= 4:
                print(f"[lint] static visual/composition warnings (auto-improving): {lint_issues}", flush=True)
                last_err = "STATIC VISUAL/COMPOSITION LINT WARNINGS:\n" + "\n".join(lint_issues)
                ok = False
            else:
                print(f"[check] attempt {attempt}: CHECK OK", flush=True)
                break
        print(f"[check] attempt {attempt} failed, auto-repairing...\n{last_err[-800:]}", flush=True)
        current_js = shots_path.read_text(encoding="utf-8")
        repair_prompt = f"""Fix the JavaScript / timing / line-count / visual-lint errors in `src/shots.js` below.
Requirements:
- VALID LINE INDICES: 0 through {n_lines - 1} ONLY ({n_lines} total lines). Delete or merge any shot referencing line {n_lines} or higher!
- Output ONLY one complete ```js code block starting with `import` and ending with `export function buildShots() {{ ... return {{ shots: S, cues: CUES }}; }}`.
- Each shot in `S` MUST have `{{ id: 'S01', at: st, cam: [K.SAFE.cx, K.SAFE.cy], zoom, note: '...', drawBg/drawMid/drawFg or draw }}`.
- CRITICAL: Preserve ALL rich visual drawing code inside every shot (`K.sprite`, `K.asset`, `K.labScene`, `K.man`, `K.pill`, `K.planet`, etc.).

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
                models=GEMINI_PRO_MODELS,
                temperature=0.2,
                max_tokens=12288,
                fallback_nvidia=True,
            )
        extracted = extract_code(fixed)
        if _shots_has_visuals(extracted):
            tmp = proj / "src" / "_tmp_check.mjs"
            tmp.write_text(extracted, encoding="utf-8")
            syn2 = _run(["node", "--check", "src/_tmp_check.mjs"], cwd=proj, check=False)
            tmp.unlink(missing_ok=True)
            if syn2.returncode == 0 or syntax.returncode != 0:
                shots_path.write_text(extracted, encoding="utf-8")
    else:
        raise RuntimeError(f"Failed capture.mjs check after 5 attempts:\n{last_err}")

    # Render per-shot keyframe sheet & run semantic + visual Gemini Vision QA
    sheet_cols = "2" if aspect == "16x9" else "4"
    _run(["node", "tools/capture.mjs", "sheet-shots", "review/all.jpg", sheet_cols, *asp_flags], cwd=proj)
    sheet_path = proj / "review" / "all.jpg"
    narration_map = "\n".join(f"S{idx + 1:02d} (L{idx}): {ln['text']}" for idx, ln in enumerate(lines_list))
    sprites_avail = ", ".join(_available_sprites(proj, f"{(topic_info or {}).get('topic', '')} {narration_map}")) or "none — use CURATED_SVG_ASSETS"

    qa_prompt = f"""Inspect this per-shot keyframe sheet (`review/all.jpg`, tiles labeled S01..S{n_lines:02d}, aspect={aspect}) against the exact narration lines below:
{narration_map}

Score 1-10 on these 5 rubric criteria and list SPECIFIC defects:
1. framing (1-10): Clear focal point, zero clipped gauges/pills/text, zero overlap with bottom captions.
2. legibility (1-10): No "undefined"/"NaN", readable labels (`>=32px`), crisp pills, no text overlapping Tony's head/chest.
3. character_lighting (1-10): Tony rendered via `K.man` cleanly separated with rim lighting; NEVER X-ray skeleton on non-anatomy topics; if X-ray is used, organ matches narration (lungs vs heart vs brain vs stomach).
4. variety (1-10): Distinct backgrounds across consecutive shots; NO double suns!
5. fidelity (1-10): STUDIO WATCH-WITH-SOUND-OFF TEST — Every shot must show rich illustrated objects (`K.sprite`/`K.asset`/rich `kit.js` scenes) matching its narration line, NEVER bare words ("BOUNCE", "PLASMA"), NEVER plain colored boxes/ovals pretending to be objects!

Reply ONLY with JSON:
{{"status": "PASS" | "FIX", "overall_score": 1-10, "scores": {{"framing": 8, "legibility": 8, "character_lighting": 8, "variety": 8, "fidelity": 8}}, "issues": ["S0X: exact concrete issue and how to fix it"]}}
Set status to "FIX" if overall_score < 8 or any defect (plain boxes, floating words, wrong organ, clipped label, double sun, overlapping text) exists."""

    qa_passed = False
    qa_score = 0
    det_check = check_contact_sheet_frames(
        sheet_path,
        n_lines,
        aspect=aspect,
        shots_code=shots_path.read_text(encoding="utf-8"),
    )
    print(f"[frame-qa] passed={det_check['passed']} flagged={det_check['flagged_shots']} issues={len(det_check['issues'])}", flush=True)
    if det_check["issues"]:
        for iss in det_check["issues"][:8]:
            print(f"[frame-qa]   - {iss}", flush=True)

    max_qa_rounds = 2 if (time.time() - _PIPE_T0) > 720 else 3
    try:
        for qa_round in range(1, max_qa_rounds + 1):
            qa_raw = call_gemini(qa_prompt, image_path=sheet_path, json_mode=True, temperature=0.2)
            qa = extract_json(qa_raw)
            qa_score = int(qa.get("overall_score", 8))
            if det_check["issues"]:
                merged_issues = list(det_check["issues"]) + [str(x) for x in (qa.get("issues") or [])]
                qa["issues"] = merged_issues
                qa["status"] = "FIX"
                qa_score = min(qa_score, 4 if any("blank/black" in i for i in det_check["issues"]) else 5)
            print(f"[vision-qa round {qa_round}]", qa, flush=True)
            if qa.get("status") != "FIX" and qa_score >= 8 and det_check["passed"]:
                qa_passed = True
                break
            qa_passed = False
            issues_text = " ".join(str(x) for x in (qa.get("issues") or [])).lower()
            bad_ids = sorted(set(re.findall(r"\bS\d{2}\b", " ".join(str(x) for x in (qa.get("issues") or [])))))
            is_empty_frames = any(
                w in issues_text
                for w in ("completely blank", "all blank", "empty canvas", "missing all frames")
            ) or not _shots_has_visuals(shots_path.read_text(encoding="utf-8"))

            if is_empty_frames:
                print(f"[vision-qa] round {qa_round} detected empty frames; regenerating shots.js...", flush=True)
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
                    f"SURGICAL FIX: upgrade ONLY the failing shots ({', '.join(bad_ids)}) to Studio V4 quality while keeping passing shots intact."
                    if bad_ids else "Upgrade every listed issue across the shots."
                )
                fix_prompt = f"""Upgrade `src/shots.js` to fix EVERY visual QA issue observed in `review/all.jpg`:
{json.dumps(qa.get('issues', []), indent=2)}

{focus_note}
Available preloaded PNG sprites (`K.sprite(name, ...)`): {sprites_avail}
Available curated cel-shaded vectors (`K.sprite`/`K.asset`): {CURATED_SVG_ASSETS}
Rules reminder:
- Replace any plain boxes/ovals/floating words with `K.sprite(...)`, `K.asset(...)`, `K.planet`, `K.satellite`, `K.circuitBoard`, `K.explosion`, `K.lungs`, `K.heart`, `K.brain`, `K.loupe`, `K.compareCard`, `K.barChart`, `K.explodedLayers`.
- If `K.skyScene` is used with a custom sun, pass `K.skyScene(t, {{ sun: false }})`!
- Keep `K.man` unobstructed and match `organ` (`'lungs'|'heart'|'brain'|'stomach'|'nerves'|'digestive'`) to the line (no X-ray on space/ocean/physics topics!).
- Keep all visuals inside safe bounds (`K.SAFE`), pills at `(K.SAFE.cx, K.SAFE.pillY)`, and use 3-layer parallax (`drawBg`, `drawMid`, `drawFg`).

Narration lines:
{narration_map}
Available `Wd(word, line)` words (`data/words.txt`):
{words_txt}

Current `src/shots.js`:
```js
{shots_path.read_text(encoding='utf-8')}
```
Return ONLY the complete valid updated `src/shots.js` ES module."""
                improved = call_gemini(
                    fix_prompt,
                    models=GEMINI_PRO_MODELS,
                    temperature=0.22,
                    max_tokens=12288,
                    fallback_nvidia=True,
                )

            backup = shots_path.read_text(encoding="utf-8")
            extracted_fix = extract_code(improved)
            if _shots_has_visuals(extracted_fix):
                shots_path.write_text(extracted_fix, encoding="utf-8")
                _autofix_shots_js(proj, (topic_info or {}).get("topic", ""))
            syn2 = _run(["node", "--check", "src/shots.js"], cwd=proj, check=False)
            chk2 = _run(["node", "tools/capture.mjs", "check", *asp_flags], cwd=proj, check=False) if syn2.returncode == 0 else syn2
            cues2 = _run(["node", "tools/capture.mjs", "cues", *asp_flags], cwd=proj, check=False) if (chk2.returncode == 0 and "CHECK OK" in chk2.stdout) else chk2
            if chk2.returncode == 0 and "CHECK OK" in chk2.stdout and cues2.returncode == 0:
                _run(["node", "tools/capture.mjs", "sheet-shots", "review/all.jpg", sheet_cols, *asp_flags], cwd=proj)
                det_check = check_contact_sheet_frames(
                    sheet_path,
                    n_lines,
                    aspect=aspect,
                    shots_code=shots_path.read_text(encoding="utf-8"),
                )
                print(f"[frame-qa round {qa_round}] passed={det_check['passed']} flagged={det_check['flagged_shots']}", flush=True)
                if qa_round == max_qa_rounds:
                    qa_verify_raw = call_gemini(qa_prompt, image_path=sheet_path, json_mode=True, temperature=0.2)
                    qa_verify = extract_json(qa_verify_raw)
                    qa_score = int(qa_verify.get("overall_score", 8))
                    if det_check["issues"]:
                        qa_score = min(qa_score, 4 if any("blank/black" in i for i in det_check["issues"]) else 5)
                    print("[vision-qa final]", qa_verify, flush=True)
                    qa_passed = qa_verify.get("status") != "FIX" and qa_score >= 8 and det_check["passed"]
            else:
                err_txt = (chk2.stderr or chk2.stdout or cues2.stderr or cues2.stdout)[-1000:]
                print(f"[vision-qa] round {qa_round} patch failed check ({err_txt[:180]}), repairing patch...", flush=True)
                repair_patch_prompt = f"""Fix the syntax/timing error in this patched `src/shots.js` without reverting the visual improvements:
ERROR:
{err_txt}
VALID WORDS (`data/words.txt`):
{words_txt}
CODE:
```js
{shots_path.read_text(encoding='utf-8')}
```
Return ONLY the complete fixed `src/shots.js`."""
                try:
                    repaired = extract_code(call_nvidia(repair_patch_prompt, temperature=0.15, max_tokens=12288))
                    if _shots_has_visuals(repaired):
                        shots_path.write_text(repaired, encoding="utf-8")
                        _autofix_shots_js(proj, (topic_info or {}).get("topic", ""))
                        chk3 = _run(["node", "tools/capture.mjs", "check", *asp_flags], cwd=proj, check=False)
                        cues3 = _run(["node", "tools/capture.mjs", "cues", *asp_flags], cwd=proj, check=False)
                        if chk3.returncode == 0 and "CHECK OK" in chk3.stdout and cues3.returncode == 0:
                            _run(["node", "tools/capture.mjs", "sheet-shots", "review/all.jpg", sheet_cols, *asp_flags], cwd=proj)
                            continue
                except Exception:
                    pass
                print(f"[vision-qa] round {qa_round} reverting to previous verified version", flush=True)
                shots_path.write_text(backup, encoding="utf-8")
                _run(["node", "tools/capture.mjs", "check", *asp_flags], cwd=proj)
                _run(["node", "tools/capture.mjs", "cues", *asp_flags], cwd=proj)
    except Exception as exc:
        print(f"[vision-qa] non-fatal QA exception: {exc}", flush=True)
        if not det_check["passed"]:
            qa_passed = False
            qa_score = min(qa_score or 4, 4 if any("blank/black" in i for i in det_check["issues"]) else 5)
    return qa_passed, qa_score


def generate_metadata(topic_info: dict[str, Any], script_data: dict[str, Any]) -> dict[str, Any]:
    """Generate high-CTR US Shorts title, SEO description, and tags with deterministic pairing lint."""
    frame0_caps = str(((script_data.get("lines") or [{}])[0]).get("caps") or "").replace("|", " ")
    prompt = f"""Create viral US YouTube Shorts metadata for "The Tony Lab" (@thetonylab).
Topic: {topic_info['topic']}
Frame-0 on-screen caption (do NOT repeat verbatim in the title!): {frame0_caps}
Script:
{json.dumps(script_data.get('lines', []), indent=2)}
Sources:
{json.dumps(script_data.get('sources', []), indent=2)}

Rules:
- Generate 4 distinct `title_candidates`: each <= 56 chars (front-load the concrete subject in the first 40 chars for mobile feeds), NO vague hype words ("amazing", "incredible", "insane", "crazy", "secret", "mindblowing"), <= 2 all-caps words, zero clickbait lies, 0-1 emoji max, and do NOT echo multiple words from the Frame-0 caption.
- `description`: 2 short engaging lines summarizing the wild fact + credit/sources summary + end with `#shorts #whatif #facts #science`.
- `tags`: 7 relevant US search tags (strings without `#`).

Return ONLY valid JSON: {{"title_candidates": ["...", "...", "...", "..."], "title": "...", "description": "...", "tags": [...]}}."""

    raw = call_gemini(prompt, json_mode=True, temperature=0.55)
    try:
        meta = extract_json(raw)
    except Exception:
        raw = call_nvidia(prompt + "\n\nReturn ONLY strict valid JSON.", temperature=0.3)
        meta = extract_json(raw)

    raw_cands = [str(c) for c in (meta.get("title_candidates") or []) if str(c).strip()]
    if meta.get("title"):
        raw_cands.append(str(meta["title"]))
    best_title, _ = pick_best_title(raw_cands, visual_text=frame0_caps, max_len=58)
    if best_title:
        if best_title["issues"]:
            issue_str = "; ".join(f"{k}: {msg}" for k, msg in best_title["issues"])
            fix_prompt = (
                f"Rewrite this YouTube Shorts title to fix every lint issue below.\n"
                f"Current title: {best_title['title']!r}\n"
                f"Frame-0 on-screen text (avoid repeating these words): {frame0_caps!r}\n"
                f"Issues: {issue_str}\n"
                f"Reply ONLY with strict valid JSON: {{\"title\": \"...\"}} (<= 56 chars)."
            )
            try:
                fixed = extract_json(call_nvidia(fix_prompt, temperature=0.2, max_tokens=256))
                cand = str(fixed.get("title") or "").strip()
                if cand:
                    re_lint = lint_title_pairing(cand, visual_text=frame0_caps, max_len=58)
                    if re_lint["score"] >= best_title["score"]:
                        best_title = re_lint
            except Exception:
                pass
        meta["title"] = best_title["title"]
        print(
            f"[title-lint] title={best_title['title']!r} ({best_title['chars']} chars, "
            f"score={best_title['score']}/100, issues={[k for k, _ in best_title['issues']]})",
            flush=True,
        )
    meta.pop("title_candidates", None)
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
    # Ensure an immediate scroll-stop SFX cue lands right at 0.02s so audio grabs attention before 0.2s
    if not any(float(c.get("t", 99.0)) <= 0.15 for c in clean_cues):
        clean_cues.insert(0, {"t": 0.02, "type": "whoosh", "gain": 0.72})
    cues_doc["cues"] = clean_cues
    cues_path.write_text(json.dumps(cues_doc, indent=1), encoding="utf-8")


def produce_segment(
    topic_info: dict[str, Any],
    *,
    no_voice: bool = False,
    slug_prefix: str = "",
    draft: bool = False,
    aspect: str = "9x16",
    use_kaggle: bool = False,
    fetch_media: bool = False,
    chapter_idx: int = 0,
    chapter_total: int = 0,
) -> tuple[Path, dict[str, Any], Path, bool]:
    """Script, voice, optional Kaggle props, animate, Vision QA, mix, and render one MP4."""
    style = "inside-out"
    topic_info["style"] = style
    print(f"[2/6] Writing & auditing script.json ({topic_info['topic']}, aspect={aspect})...", flush=True)
    script_data = write_script(topic_info)

    ts = datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%S")
    base_slug = _slugify(topic_info["topic"])
    slug = f"{ts}-{slug_prefix}{base_slug}" if slug_prefix else f"{ts}-{base_slug}"
    work_parent = ROOT / "work"
    work_parent.mkdir(parents=True, exist_ok=True)
    _run(["bash", str(SKILL_DIR / "scripts" / "new_video.sh"), style, slug, "--dir", str(work_parent)])
    proj = work_parent / slug
    _copy_repo_assets(proj)
    (proj / "script.json").write_text(json.dumps(script_data, indent=2) + "\n", encoding="utf-8")

    print("[3/6] Generating mastered voiceover & word timestamps...", flush=True)
    py = _py_exec()
    if no_voice:
        _run([py, str(SKILL_DIR / "scripts" / "estimate.py"), str(proj)])
    else:
        _run([py, str(SKILL_DIR / "scripts" / "voice.py"), str(proj)])
        _run([py, str(SKILL_DIR / "scripts" / "words.py"), str(proj)])

    # Optional Kaggle offline GPU prop batch before storyboard/shots if requested & configured
    pre_board: list[dict[str, Any]] | None = None
    want_media = fetch_media or os.environ.get("AUTO_OPEN_ARCHIVE", "").strip() == "1"
    want_kaggle = (use_kaggle or os.environ.get("AUTO_KAGGLE_PROPS", "").strip() == "1") and kaggle_configured()
    if want_kaggle or want_media:
        try:
            pre_board = plan_storyboard(proj, topic_info, aspect=aspect)
            sb_doc = json.loads((proj / "storyboard.json").read_text(encoding="utf-8"))
            novel = [p for p in (sb_doc.get("kaggle_props") or []) if isinstance(p, dict) and p.get("name")][:4]
            if want_kaggle and novel:
                print(f"[kaggle] generating {len(novel)} custom cel-shaded studio props on T4x2...", flush=True)
                run_prop_batch(novel, target_dir=proj / "data" / "props", timeout_sec=480)
            if want_media:
                queries = novel or [{"name": _slugify(topic_info.get("topic", "science")), "query": str(topic_info.get("topic", ""))}]
                added_m = fetch_media_for_queries(
                    [{"name": p["name"], "query": str(p.get("subject") or p["name"]).replace("_", " ")} for p in queries],
                    proj / "data" / "media",
                    prefer_landscape=(aspect == "16x9"),
                    max_items=3,
                )
                print(f"[open-archive] fetched {len(added_m)} PD/CC0 media card(s): {list(added_m.keys())}", flush=True)
        except Exception as exc:
            print(f"[assets] optional prop/media fetch skipped ({exc}); using vector bank.", flush=True)

    print(f"[4/6] Generating Studio V4 3-layer animation (src/shots.js, aspect={aspect})...", flush=True)
    qa_ok, qa_score = generate_and_verify_shots(proj, style, topic_info, aspect=aspect, storyboard=pre_board)
    if not qa_ok and qa_score < 6 and (time.time() - _PIPE_T0) < 720:
        shots_file = proj / "src" / "shots.js"
        verified_backup = shots_file.read_text(encoding="utf-8")
        print(f"[qa-retry] Vision QA score {qa_score}/10 too low; running 1 fresh storyboard+shots pass...", flush=True)
        try:
            qa_ok2, qa_score2 = generate_and_verify_shots(proj, style, topic_info, aspect=aspect)
            if qa_score2 >= qa_score:
                qa_ok, qa_score = qa_ok2, qa_score2
            else:
                shots_file.write_text(verified_backup, encoding="utf-8")
                _run(["node", "tools/capture.mjs", "cues"], cwd=proj)
        except Exception as exc:
            print(f"[qa-retry] fresh pass failed ({exc}); restoring verified {qa_score}/10 shots.js", flush=True)
            shots_file.write_text(verified_backup, encoding="utf-8")
            _run(["node", "tools/capture.mjs", "check"], cwd=proj)
            _run(["node", "tools/capture.mjs", "cues"], cwd=proj)
    (proj / "review").mkdir(parents=True, exist_ok=True)
    (proj / "review" / "vision_qa.json").write_text(
        json.dumps({"qa_ok": qa_ok, "qa_score": qa_score}, indent=2),
        encoding="utf-8",
    )
    sanitize_cues(proj)

    if not no_voice:
        print("[5/6] Mastering narration, stereo music bed & Foley SFX...", flush=True)
        _run([py, str(proj / "tools" / "mix.py"), "."], cwd=proj)
    else:
        print("[5/6] --no-voice mode: skipping mix.py", flush=True)

    out_mp4 = proj / "renders" / f"{slug}.mp4"
    res_label = "1920x1080" if aspect == "16x9" else "1080x1920"
    print(f"[5b/6] Rendering {res_label} MP4...", flush=True)
    cap_cmd = ["node", "tools/capture.mjs", "video", str(out_mp4)]
    if aspect == "16x9":
        cap_cmd.extend(["--aspect", "16x9"])
    if draft:
        cap_cmd.append("--draft")
    cap_env = {"QS": f"&ch={chapter_idx}&chs={chapter_total}"} if (chapter_idx > 0 and chapter_total > 0) else None
    _run(cap_cmd, cwd=proj, extra_env=cap_env)
    return proj, script_data, out_mp4, qa_ok


def main() -> None:
    _load_env_file(ROOT / ".env")
    prune_old_work(keep=3)

    parser = argparse.ArgumentParser(description="The Tony Lab automated Studio V4 Shorts pipeline")
    parser.add_argument("--topic", default="", help="Optional fixed topic")
    parser.add_argument("--style", default="inside-out", choices=("inside-out", "auto"))
    parser.add_argument("--privacy", default="public", choices=("public", "unlisted", "private"))
    parser.add_argument("--publish-mode", default="schedule", choices=("schedule", "immediate"))
    parser.add_argument("--dry-run", action="store_true", help="Render video without uploading to YouTube")
    parser.add_argument("--no-voice", action="store_true", help="Use estimate.py instead of Kokoro+Whisper")
    parser.add_argument("--draft", action="store_true", help="Render in fast draft mode")
    parser.add_argument("--use-kaggle", action="store_true", help="Use Kaggle T4x2 for per-Short novel props if configured")
    parser.add_argument("--fetch-media", action="store_true", help="Fetch free NASA/Wikimedia/Openverse PD/CC0 imagery for novel props")
    parser.add_argument("--out-dir", default="", help="Optional output copy folder for rendered MP4 & sheet")
    args = parser.parse_args()

    history = load_history()
    t_wall0 = time.time()

    if args.topic:
        topic_info = {
            "topic": args.topic,
            "style": "inside-out",
            "hook_question": args.topic,
            "key_twist": "",
            "visual_anchor": "",
            "music_mood": "bed",
            "sources": [],
        }
    else:
        print("[1/6] Discovering viral US topic with pillar rotation + Gemini + NVIDIA...", flush=True)
        topic_info = discover_topic(history, "inside-out")

    style = "inside-out"
    print(f"[topic] {topic_info['topic']} (style={style}, mood={topic_info.get('music_mood', 'bed')})", flush=True)

    proj, script_data, out_mp4, qa_ok = produce_segment(
        topic_info,
        no_voice=args.no_voice,
        draft=args.draft,
        aspect="9x16",
        use_kaggle=args.use_kaggle,
        fetch_media=args.fetch_media,
    )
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

    gate = validate_render(out_mp4, aspect="9x16")
    print(f"[qa-gate] render={gate['passed']} issues={gate['issues']} metrics={gate['metrics']}", flush=True)
    enforce_fatal_qa_gate(gate)

    if args.dry_run:
        print(f"[done] Dry run complete. Rendered: {out_mp4}", flush=True)
        return

    qa_score = 0
    vqa_path = proj / "review" / "vision_qa.json"
    if vqa_path.exists():
        qa_score = int(json.loads(vqa_path.read_text(encoding="utf-8")).get("qa_score", 0))
    if args.privacy == "public" and qa_score < MIN_PUBLISH_QA_SCORE:
        print(
            f"[qa-floor] Vision QA score {qa_score}/10 < {MIN_PUBLISH_QA_SCORE}/10; "
            f"refusing to publish low-quality Short to YouTube (artifact preserved at {out_mp4}).",
            flush=True,
        )
        raise SystemExit(1)

    privacy = args.privacy
    publish_at: str | None = None
    if privacy == "public" and args.publish_mode == "schedule":
        occupied_dates = {
            str(v.get("publish_at") or v.get("published_at") or "")[:10]
            for v in history.get("videos", [])
            if v.get("format", "short") == "short" and v.get("privacy") in ("public", "scheduled")
        }
        publish_at = next_peak_publish_at(hour_utc=20, minute_utc=0, min_lead_minutes=30, occupied_dates=occupied_dates)
        print(f"[schedule] Scheduling Short to go PUBLIC at {publish_at} (3:00 PM EST / 12:00 PM PST)", flush=True)

    print(f"[6/6] Uploading Short to YouTube ({'scheduled:' + publish_at if publish_at else privacy})...", flush=True)
    try:
        res = upload_video(
            out_mp4,
            title=meta["title"],
            description=meta["description"],
            tags=meta.get("tags", ["shorts", "whatif", "facts", "science"]),
            category_id="27",
            privacy_status=privacy,
            publish_at=publish_at,
        )
    except YouTubeQuotaExceededError as exc:
        print(f"[upload-quota] {exc}; rendered MP4 preserved without crash.", flush=True)
        return
    vid = res.get("id", "")
    yt_url = f"https://www.youtube.com/shorts/{vid}" if vid else ""
    print(f"[uploaded] {yt_url}", flush=True)

    props_used: list[str] = []
    if (proj / "src" / "shots.js").exists():
        shots_src = (proj / "src" / "shots.js").read_text(encoding="utf-8")
        props_used = sorted(set(re.findall(r"K\.sprite\(\s*['\"]([^'\"]+)['\"]", shots_src)))

    line0_text = str(((script_data.get("lines") or [{}])[0]).get("text") or "")
    frame0_caps = str(((script_data.get("lines") or [{}])[0]).get("caps") or "").replace("|", " ")
    hook_eval = score_hook(line0_text, mode="short") if line0_text else {}
    title_eval = lint_title_pairing(str(meta.get("title") or ""), visual_text=frame0_caps, max_len=58)

    history.setdefault("videos", []).append(
        {
            "schema_version": 2,
            "format": "short",
            "topic": topic_info["topic"],
            "title": meta["title"],
            "style": style,
            "music_mood": script_data.get("music", "bed"),
            "video_id": vid,
            "url": yt_url,
            "privacy": "scheduled" if publish_at else privacy,
            "publish_at": publish_at or datetime.now(timezone.utc).isoformat(),
            "published_at": datetime.now(timezone.utc).isoformat(),
            "metrics": {
                "duration_sec": gate.get("metrics", {}).get("duration_sec"),
                "lufs": gate.get("metrics", {}).get("lufs"),
                "true_peak_dbtp": gate.get("metrics", {}).get("true_peak"),
                "lra_lu": gate.get("metrics", {}).get("lra"),
                "qa_gate_passed": gate["passed"],
                "vision_qa_ok": qa_ok,
                "vision_qa_score": qa_score,
                "hook_score": hook_eval.get("verdict"),
                "hook_formula": hook_eval.get("formula"),
                "title_score": title_eval.get("score"),
                "render_wall_sec": round(time.time() - t_wall0, 1),
                "props_used": props_used,
                "ai_calls": get_ai_telemetry(),
            },
            "sources": script_data.get("sources", []),
        }
    )
    save_history(history)


if __name__ == "__main__":
    main()
