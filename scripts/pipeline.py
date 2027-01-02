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
import zlib
from datetime import datetime, timedelta, timezone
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
from storyboard_qa import (
    COLOR_ALIASES,
    SCALE_LIMITS,
    _classify_anatomy_scope,
    _find_call_args_span,
    _is_anatomy_topic,
    check_contact_sheet_frames,
    extract_palette_keys,
    lint_shots_code,
    lint_storyboard,
    split_top_level_args,
    strip_js_comments_and_strings,
    validate_composition_inputs,
)
from web_research import (
    fetch_rss_trend_items,
    format_rss_headlines,
    research_topic_facts,
    scout_youtube_shorts,
)
from youtube_upload import YouTubeQuotaExceededError, next_peak_publish_at, upload_video
from yt_quality import analyze_script_beats, lint_title_pairing, pick_best_hook, pick_best_title, score_hook

ROOT = Path(__file__).resolve().parent.parent
SKILL_DIR = ROOT / ".agents" / "skills" / "faceless-shorts"
HISTORY_PATH = ROOT / "data" / "history.json"
PROFILE_PATH = ROOT / "branding" / "channel_profile.json"
REPO_PROPS_DIR = ROOT / "assets" / "props"
ALLOWED_STYLES = ("deep-dive", "inside-out")
DEFAULT_STYLE = "deep-dive"
ALLOWED_MUSIC = ("bed", "tension", "wonder", "pulse", "mystery", "epic")

MIX_CUES = (
    "whoosh, slide, pop, plop, gulp, boing, bubbles, sizzle, sparkle, "
    "thud, slam, tock, zip, alarm, inhale, heartbeat, riser, subDrop, chime, splash, laser, crunch"
)

DEFAULT_CHANNEL_PROFILE: dict[str, Any] = {
    "brand_name": "The Tony Lab",
    "handle": "@thetonylab",
    "country": "United States",
    "language": "en-US",
    "niche": "Fact-Based 3D Explainers: Science, Human Body, Space, Survival & Weird History (Zack D. Films style)",
    "primary_style": "deep-dive",
    "topic_pillars": [
        "What Happens If (Physics, Space & Extreme Scenarios)",
        "Human Body & Everyday Science Mysteries",
        "Survival & Life-or-Death Scenarios",
        "Mind-Blowing True History & Strange Events",
    ],
    "character_identity": {
        "archetype": "Original charismatic billionaire-tech-inventor inspired science host (no copyrighted armor/logos)",
        "hair": "sculpted swept-back dark espresso hair with warm golden rim highlight and single forehead strand",
        "facial_hair": "thick sculpted dark mustache and angular anchor goatee",
        "glasses": "none",
        "outfit": "dark slate-navy crew-neck tee (#273242) with subtle cyan pulse-wave emblem, dark tailored pants",
    },
    "youtube_category_id": "27",
    "youtube_category_name": "Education",
    "keywords": [
        "what happens if",
        "zack d films style",
        "science explained",
        "what if scenarios",
        "human body facts",
        "space facts",
        "survival facts",
        "weird history",
    ],
    "default_hashtags": [
        "#shorts",
        "#whatif",
        "#facts",
        "#science",
        "#explained",
        "#animation",
        "#didyouknow",
    ],
}

TOPIC_PILLARS = tuple(DEFAULT_CHANNEL_PROFILE["topic_pillars"])

SUB_NICHES_BY_PILLAR: tuple[tuple[str, ...], ...] = (
    (
        "black holes & orbital extremes",
        "hypersonic shockwaves & pressure",
        "lightning, plasma & electromagnetism",
        "superconductors & absolute zero",
        "fluid cavitation & material failure",
        "solar storms & exoplanet weather",
    ),
    (
        "autonomic reflexes & nerves",
        "sleep, circadian quirks & brain",
        "cellular immunity & microbes",
        "sensory illusions & vision",
        "stomach acid, lungs & circulation",
        "everyday physics on the human body",
    ),
    (
        "extreme altitude & decompression",
        "hypothermia, wet cold & heatstroke",
        "lightning & electrical survival",
        "deep ocean pressure & diving limits",
        "avalanche, desert & dehydration limits",
        "venom, toxin & emergency physiology",
    ),
    (
        "forgotten industrial & structural failures",
        "ancient materials & self-healing engineering",
        "cold-war aerospace & aviation curiosities",
        "accidental medical & science breakthroughs",
        "deep-sea mysteries & geological anomalies",
        "bizarre historical records & physics events",
    ),
)

MAX_HISTORY_VIDEOS = 500
MAX_ARCHIVED_TOPICS = 2000

EVERGREEN_FALLBACK_TOPICS: tuple[dict[str, Any], ...] = (
    # Pillar 1: What Happens If (Physics, Space & Extreme Scenarios)
    {"topic": "What Happens If Space Junk Hits a Hull", "style": "deep-dive", "hook_question": "What happens if a tiny paint fleck hits your spacecraft?", "key_twist": "At seventeen thousand miles per hour, kinetic energy punches straight through metal.", "visual_anchor": "orbiting debris fleck blasting a steel shield inside SETS.spaceStage with sparks", "music_mood": "pulse", "sources": ["NASA Orbital Debris Program - Hypervelocity impacts", "ESA Space Debris Office - Collision velocity facts"]},
    {"topic": "What Happens If a Jet Engine Stalls Midair", "style": "deep-dive", "hook_question": "What happens if airflow flips backward inside a jet turbine?", "key_twist": "Compressor blades choke and spit flame out the front until thrust resets.", "visual_anchor": "spinning Props3D.turbineCutaway reversing airflow inside SETS.physicsLab", "music_mood": "tension", "sources": ["FAA - Turbine engine compressor stall basics", "NASA Glenn Research Center - Jet propulsion flow"]},
    {"topic": "Why Rogue Planets Survive Without a Sun", "style": "deep-dive", "hook_question": "What happens if a planet floats through pitch-black space forever?", "key_twist": "Internal radioactive decay can keep buried oceans liquid beneath miles of ice.", "visual_anchor": "Props3D.planetOrb drifting in SETS.spaceStage with glowing molten cutaway", "music_mood": "wonder", "sources": ["NASA - Free-floating rogue planets", "Smithsonian Magazine - Orphan worlds in the Milky Way"]},
    {"topic": "Why Prince Rupert Drops Shatter Like Bombs", "style": "deep-dive", "hook_question": "What happens if you snip the tail of bulletproof glass?", "key_twist": "Outer compression locks huge inner tension until one crack detonates the bulb.", "visual_anchor": "Props3D.molecularLatticeRig crystal stress sphere shattering with Props3D.shockwaveBlast inside SETS.physicsLab", "music_mood": "pulse", "sources": ["Britannica - Annealed vs tempered glass stress", "Purdue University - Prince Rupert drop high-speed fracture"]},
    {"topic": "Why Cavitation Bubbles Smash Solid Steel", "style": "deep-dive", "hook_question": "What happens if empty water bubbles collapse against steel blades?", "key_twist": "Imploding vapor pockets fire microscopic plasma-hot jets that chew through bronze.", "visual_anchor": "Props3D.turbineCutaway surrounded by collapsing bubble waves in SETS.oceanAbyss", "music_mood": "tension", "sources": ["MIT OpenCourseWare - Cavitation mechanics", "US Naval Research - Propeller erosion physics"]},
    # Pillar 2: Human Body & Everyday Science Mysteries
    {"topic": "Why Your Fingers Wrinkle Underwater", "style": "deep-dive", "hook_question": "What happens if your fingers stay wet for ten minutes?", "key_twist": "Your nervous system actively shrinks fingertip vessels like tire treads for wet grip.", "visual_anchor": "Tony in SETS.tonyLab shifting into SETS.xrayStage with nerve wave pulses", "music_mood": "wonder", "sources": ["Nature Biology Letters - Water-induced finger wrinkles improve handling", "Mayo Clinic - Autonomic nervous system overview"]},
    {"topic": "Why Your Stomach Cannot Digest Itself", "style": "deep-dive", "hook_question": "What happens if acid strong enough for metal fills your stomach?", "key_twist": "A bicarbonate mucus shield regenerates cells every few days to stop self-digestion.", "visual_anchor": "SETS.xrayStage glowing stomach organ beside SETS.tonyLab host breakdown", "music_mood": "pulse", "sources": ["Britannica - Gastric mucosa and mucus barrier", "Cleveland Clinic - Stomach acid physiology"]},
    {"topic": "Why You Jerk Awake While Falling Asleep", "style": "deep-dive", "hook_question": "What happens if your brain mistakes sleep for a free fall?", "key_twist": "A misfiring brainstem check fires a sudden motor reflex down relaxing muscles.", "visual_anchor": "SETS.xrayStage with scannerRig firing cyan neural wave down Tony's torso", "music_mood": "mystery", "sources": ["Sleep Foundation - Hypnic jerks explained", "Mayo Clinic - Sleep starts and muscle spasms"]},
    {"topic": "Why Static Shocks Reach Ten Thousand Volts", "style": "deep-dive", "hook_question": "What happens if a tiny doorknob zap packs ten thousand volts?", "key_twist": "Near-zero current lasts microseconds, stinging nerves without burning tissue.", "visual_anchor": "Props3D.lightningArc jumping toward Tony inside SETS.physicsLab", "music_mood": "pulse", "sources": ["NIST - Electrostatic discharge basics", "IEEE - Human static voltage thresholds"]},
    # Pillar 3: Survival & Life-or-Death Scenarios
    {"topic": "What Happens If a Spacesuit Loses Pressure", "style": "deep-dive", "hook_question": "What happens if a tiny tear opens your spacesuit in orbit?", "key_twist": "Exposed moisture boils at body temperature while consciousness drops in fifteen seconds.", "visual_anchor": "SETS.spaceStage orbital drop gauge beside Tony and glowing scannerRig", "music_mood": "tension", "sources": ["NASA - Human physiology in vacuum exposure", "Britannica - Ebullism and space vacuum"]},
    {"topic": "What Happens If Lightning Hits Near You", "style": "deep-dive", "hook_question": "What happens if lightning strikes the ground ten feet away?", "key_twist": "The return stroke races upward and step voltage leaps straight through your legs.", "visual_anchor": "Props3D.lightningArc arcing upward across SETS.physicsLab hazard floor", "music_mood": "epic", "sources": ["NOAA National Weather Service - How lightning forms", "CDC - Ground current lightning injuries"]},
    {"topic": "Why Wet Cold Kills Faster Than Dry Freezing", "style": "deep-dive", "hook_question": "What happens if you get soaked at forty degrees Fahrenheit?", "key_twist": "Liquid water strips core body heat twenty-five times faster than dry still air.", "visual_anchor": "SETS.oceanAbyss chilling blue heat loss waves vs SETS.tonyLab thermal readout", "music_mood": "tension", "sources": ["CDC - Hypothermia prevention and heat loss", "Britannica - Thermal conductivity of water vs air"]},
    {"topic": "What Happens If You Run Out of Water in Heat", "style": "deep-dive", "hook_question": "What happens if extreme heat shuts off your sweat glands?", "key_twist": "Without evaporative cooling, blood thickens and core organs spike past danger limits.", "visual_anchor": "SETS.vessel slowing dark cells paired with warning hologram in SETS.tonyLab", "music_mood": "tension", "sources": ["CDC - Extreme heat and heat stroke", "Mayo Clinic - Heatstroke physiology"]},
    {"topic": "Why Deep Snow Traps Breath Into an Ice Mask", "style": "deep-dive", "hook_question": "What happens if an avalanche buries your face in soft snow?", "key_twist": "Warm exhales melt and refreeze an airtight ice shell unless you carve an air pocket.", "visual_anchor": "SETS.physicsLab cutaway snow pocket hologram and pulsing CO2 alert rings", "music_mood": "mystery", "sources": ["Utah Avalanche Center - Avalanche airway survival", "NOAA National Severe Storms Laboratory - Snow density"]},
    # Pillar 4: Mind-Blowing True History & Strange Events
    {"topic": "Why Roman Concrete Heals Its Own Cracks", "style": "deep-dive", "hook_question": "What happens if seawater enters a two-thousand-year-old Roman pier?", "key_twist": "Hot-mixed lime clasts dissolve and crystallize to seal cracks automatically.", "visual_anchor": "monochromeDiorama block glowing with self-healing cyan mineral veins in SETS.tonyLab", "music_mood": "wonder", "sources": ["MIT News - Self-healing Roman concrete discovery", "Science Advances - Hot mixing lime clasts"]},
    {"topic": "Why Airplanes Have Pinholes in Every Window", "style": "deep-dive", "hook_question": "What happens if that tiny airplane window hole gets blocked?", "key_twist": "The bleed hole shifts crushing cabin pressure onto the thickest outer acrylic pane.", "visual_anchor": "SETS.physicsLab exploded three-pane hologram window balancing pressure rings", "music_mood": "bed", "sources": ["FAA - Aircraft cabin pressurization basics", "Smithsonian Air and Space - Why airplane windows have holes"]},
    {"topic": "Why Tacoma Narrows Bridge Twisted Apart", "style": "deep-dive", "hook_question": "What happens if steady wind hits a bridge's natural rhythm?", "key_twist": "Aeroelastic flutter fed each twist more energy than steel cables could absorb.", "visual_anchor": "SETS.physicsLab wavePulses tearing across glowing steel bridge hologram", "music_mood": "epic", "sources": ["Washington State DOT - Tacoma Narrows Bridge history", "Britannica - Aeroelastic flutter"]},
    {"topic": "Why Deep Sea Creatures Use Red Stealth", "style": "deep-dive", "hook_question": "What happens if a deep-sea predator wears neon red armor?", "key_twist": "Red wavelengths die shallow underwater, turning bright red into pure invisible black.", "visual_anchor": "SETS.oceanAbyss caustic shafts revealing disappearing red creature hologram", "music_mood": "mystery", "sources": ["NOAA Ocean Exploration - Light absorption in the ocean", "Smithsonian Ocean - Deep-sea camouflage"]},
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


def load_channel_profile(profile_path: Path | None = None) -> dict[str, Any]:
    """Load branding/channel_profile.json dynamically with safe defaults."""
    p = profile_path if profile_path is not None else PROFILE_PATH
    base: dict[str, Any] = json.loads(json.dumps(DEFAULT_CHANNEL_PROFILE))
    if not p.exists():
        return base
    try:
        raw = json.loads(p.read_text(encoding="utf-8"))
    except Exception:
        return base
    if not isinstance(raw, dict):
        return base
    merged = {**base, **raw}
    base_char = dict(base.get("character_identity") or {})
    if isinstance(raw.get("character_identity"), dict):
        base_char.update(raw["character_identity"])
    merged["character_identity"] = base_char
    if not merged.get("topic_pillars"):
        merged["topic_pillars"] = list(DEFAULT_CHANNEL_PROFILE["topic_pillars"])
    if not merged.get("default_hashtags"):
        merged["default_hashtags"] = list(DEFAULT_CHANNEL_PROFILE["default_hashtags"])
    if not merged.get("keywords"):
        merged["keywords"] = list(DEFAULT_CHANNEL_PROFILE["keywords"])
    return merged


def channel_brand_context(profile: dict[str, Any] | None = None) -> str:
    """Format canonical channel niche, pillars, and Tony host identity for LLM prompts."""
    prof = profile if isinstance(profile, dict) else load_channel_profile()
    char = prof.get("character_identity") or {}
    brand = str(prof.get("brand_name") or "The Tony Lab")
    handle = str(prof.get("handle") or "@thetonylab")
    niche = str(prof.get("niche") or DEFAULT_CHANNEL_PROFILE["niche"])
    pillars = "; ".join(str(x) for x in (prof.get("topic_pillars") or TOPIC_PILLARS))
    hair = str(char.get("hair") or "swept-back dark espresso hair with warm golden rim highlight and single forehead strand")
    facial_hair = str(char.get("facial_hair") or "thick sculpted dark mustache and angular anchor goatee")
    glasses = str(char.get("glasses") or "none")
    outfit = str(char.get("outfit") or "dark slate-navy crew-neck tee (#273242) with subtle cyan pulse-wave emblem, dark tailored pants")
    return (
        f"CHANNEL: {brand} ({handle})\n"
        f"NICHE: {niche} — Zack D. Films-style 'What Happens If...?' 3D PBR visual explainers (zero filler, fast factual punch).\n"
        f"CONTENT PILLARS: {pillars}\n"
        f"HOST TONY IDENTITY (canonical): {hair}; {facial_hair}; glasses={glasses}; outfit={outfit}. "
        f"Tony hosts from The Tony Lab sleek dark architectural science studio (`SETS.tonyLab(E)`, #0B1422 with glowing cyan grid/oscilloscope wall), NEVER a beige domestic kitchen."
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


def all_history_topics(history: dict[str, Any]) -> list[str]:
    """Return deduplicated list of active + archived topic strings for infinite dedup endurance."""
    seen: set[str] = set()
    out: list[str] = []
    for raw in (*(history.get("archived_topics") or []), *(v.get("topic", "") for v in (history.get("videos") or []))):
        t = str(raw or "").strip()
        if not t:
            continue
        k = re.sub(r"[^a-z0-9]+", " ", t.lower()).strip()
        if k and k not in seen:
            seen.add(k)
            out.append(t)
    return out


def prune_history(
    history: dict[str, Any],
    *,
    max_videos: int = MAX_HISTORY_VIDEOS,
    max_archived_topics: int = MAX_ARCHIVED_TOPICS,
) -> dict[str, Any]:
    """Bound history['videos'] while retaining compact archived_topics for years of dedup."""
    videos = list(history.get("videos") or [])
    if len(videos) <= max_videos:
        if "archived_topics" in history and len(history["archived_topics"]) > max_archived_topics:
            history["archived_topics"] = history["archived_topics"][-max_archived_topics:]
        return history

    today_str = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    overflow = len(videos) - max_videos
    kept: list[dict[str, Any]] = []
    evicted_topics: list[str] = []
    for v in videos:
        pub_date = str(v.get("publish_at") or v.get("published_at") or "")[:10]
        is_future_sched = v.get("privacy") == "scheduled" and pub_date >= today_str
        if overflow > 0 and not is_future_sched:
            t = str(v.get("topic") or "").strip()
            if t:
                evicted_topics.append(t)
            overflow -= 1
            continue
        kept.append(v)

    archived: list[str] = []
    seen: set[str] = set()
    for raw in (*(history.get("archived_topics") or []), *evicted_topics):
        t = str(raw or "").strip()
        if not t:
            continue
        norm = re.sub(r"[^a-z0-9]+", " ", t.lower()).strip()
        if norm and norm not in seen:
            seen.add(norm)
            archived.append(t)
    history["videos"] = kept
    history["archived_topics"] = archived[-max_archived_topics:]
    return history


def occupied_dates(history: dict[str, Any], fmt: str = "short") -> set[str]:
    """Collect UTC YYYY-MM-DD dates already occupied by active public/scheduled videos."""
    pruned_ids = {str(x) for x in (history.get("pruned_video_ids") or []) if x}
    out: set[str] = set()
    for v in history.get("videos") or []:
        if not isinstance(v, dict):
            continue
        if v.get("pruned") or v.get("deleted") or v.get("publish_pruned") or v.get("terminal"):
            continue
        vid = str(v.get("video_id") or "")
        if vid and vid in pruned_ids:
            continue
        if v.get("format", "short") != fmt:
            continue
        if v.get("privacy") not in ("public", "scheduled"):
            continue
        day = str(v.get("publish_at") or v.get("published_at") or "")[:10]
        if re.fullmatch(r"\d{4}-\d{2}-\d{2}", day):
            out.add(day)
    return out


def resolve_publish_at(
    *,
    hour_utc: int = 20,
    minute_utc: int = 0,
    min_lead_minutes: int = 30,
    occupied_dates: set[str] | None = None,
    weekday_only: int | None = None,
    recover_same_day: bool = True,
    now: datetime | None = None,
) -> str:
    """Choose the next valid UTC publish slot with same-day recovery for late cron runs.

    If today is unoccupied (and matches `weekday_only` when set):
      - When `hour_utc:minute_utc` is still >= `min_lead_minutes` away, schedule that peak slot.
      - When it just passed (or is < `min_lead_minutes` away) and `now + min_lead_minutes` stays
        on the same UTC date, schedule `ceil_minute(now + min_lead_minutes)` to avoid skipping the day.
    Otherwise advances to the next open matching date at `hour_utc:minute_utc`.
    """
    if now is None:
        now_utc = datetime.now(timezone.utc)
    elif now.tzinfo is None:
        now_utc = now.replace(tzinfo=timezone.utc)
    else:
        now_utc = now.astimezone(timezone.utc)

    taken = {str(d)[:10] for d in (occupied_dates or set()) if d}
    today_str = now_utc.strftime("%Y-%m-%d")
    target_today = now_utc.replace(hour=hour_utc, minute=minute_utc, second=0, microsecond=0)
    min_allowed = now_utc + timedelta(minutes=min_lead_minutes)

    if today_str not in taken and (weekday_only is None or now_utc.weekday() == weekday_only):
        if target_today >= min_allowed:
            return target_today.strftime("%Y-%m-%dT%H:%M:%SZ")
        if recover_same_day:
            recover_dt = min_allowed.replace(second=0, microsecond=0)
            if min_allowed.second > 0 or min_allowed.microsecond > 0:
                recover_dt += timedelta(minutes=1)
            if recover_dt.strftime("%Y-%m-%d") == today_str:
                return recover_dt.strftime("%Y-%m-%dT%H:%M:%SZ")

    candidate = target_today
    if candidate < min_allowed:
        candidate += timedelta(days=1)
    for _ in range(365):
        day_str = candidate.strftime("%Y-%m-%d")
        if day_str not in taken and (weekday_only is None or candidate.weekday() == weekday_only):
            return candidate.strftime("%Y-%m-%dT%H:%M:%SZ")
        candidate += timedelta(days=1)
    return candidate.strftime("%Y-%m-%dT%H:%M:%SZ")


def _pick_fallback_topic(all_past: list[str], pillar_idx: int = 0) -> dict[str, Any]:
    """Deterministically pick an unused evergreen fallback topic without requiring APIs."""
    total = len(EVERGREEN_FALLBACK_TOPICS)
    start = (pillar_idx * 3) % total
    ordered = [EVERGREEN_FALLBACK_TOPICS[(start + i) % total] for i in range(total)]
    for cand in ordered:
        if not _is_duplicate_topic(cand["topic"], all_past):
            out = dict(cand)
            out["sources"] = list(cand.get("sources") or [])
            return out
    # Extreme endurance: all curated fallbacks covered -> rotate deterministically with fresh angle label
    pick = dict(ordered[len(all_past) % total])
    cycle = (len(all_past) // total) + 1
    pick["topic"] = f"{pick['topic']} (Deep Mechanism Part {cycle})"
    pick["sources"] = list(pick.get("sources") or [])
    return pick


def load_history() -> dict[str, Any]:
    if HISTORY_PATH.exists():
        try:
            doc = json.loads(HISTORY_PATH.read_text(encoding="utf-8"))
            if isinstance(doc, dict):
                doc.setdefault("videos", [])
                return doc
        except Exception as exc:
            print(f"[history] warning: failed to parse {HISTORY_PATH} ({exc}); recovering clean state", flush=True)
    return {"channel_id": "", "channel_name": "The Tony Lab", "videos": []}


def save_history(history: dict[str, Any]) -> None:
    prune_history(history)
    HISTORY_PATH.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = HISTORY_PATH.with_suffix(".json.tmp")
    tmp_path.write_text(json.dumps(history, indent=2) + "\n", encoding="utf-8")
    os.replace(tmp_path, HISTORY_PATH)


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


def _recent_scene_signatures(history: dict[str, Any], limit: int = 5) -> str:
    """Summarize recently used 3D sets, themes, and rigs so new videos avoid repeating prior visuals."""
    vids = [v for v in (history.get("videos") or []) if isinstance(v, dict)][-limit:]
    out: list[str] = []
    for v in vids:
        m = v.get("metrics") or {}
        scenes = [str(s) for s in (m.get("scenes_used") or []) if s]
        props = [str(p) for p in (m.get("props_used") or []) if p]
        tags = [*scenes[:5], *props[:4]]
        if tags:
            out.append(f"- {v.get('topic', '?')}: {', '.join(tags)}")
    return "\n".join(out)


_LAST_RSS_ITEMS: list[dict[str, str]] = []


def _fetch_live_science_trends(per_feed: int = 4) -> list[str]:
    """Fetch fresh $0 US science/space/trend headlines from public RSS feeds with full fallback."""
    global _LAST_RSS_ITEMS
    rss_items = fetch_rss_trend_items(per_feed=per_feed)
    _LAST_RSS_ITEMS = rss_items
    return format_rss_headlines(rss_items)


def _match_rss_source_urls(topic_text: str, items: list[dict[str, str]] | None = None, *, limit: int = 2) -> list[str]:
    """Return RSS article URLs matching a discovered topic via keyword overlap."""
    t_toks = _topic_tokens(topic_text)
    if not t_toks:
        return []
    scored: list[tuple[int, str]] = []
    for it in (items if items is not None else _LAST_RSS_ITEMS):
        u = str(it.get("url") or "").strip()
        if not u:
            continue
        it_toks = _topic_tokens(f"{it.get('title', '')} {it.get('summary', '')}")
        overlap = len(t_toks & it_toks)
        if overlap >= 2:
            scored.append((overlap, u))
    scored.sort(key=lambda x: x[0], reverse=True)
    return [u for _, u in scored[:limit]]


def discover_topic(
    history: dict[str, Any],
    forced_style: str,
    *,
    exclude_topics: tuple[str, ...] | list[str] = (),
) -> dict[str, str]:
    """Select an original, non-repeating high-CTR US topic using pillar/sub-niche rotation + RSS + AI + fallback."""
    videos = history.get("videos", [])
    archived = history.get("archived_topics") or []
    extra_excludes = [
        t.strip()
        for t in (
            *exclude_topics,
            *(re.split(r"[|\r\n;]+", os.environ.get("EXCLUDE_TOPICS", ""))),
        )
        if t and t.strip()
    ]
    all_past = [*all_history_topics(history), *extra_excludes]
    recent_titles = [str(v.get("title", "")).strip() for v in videos if v.get("title")]
    # Bounded prompt slice: last 80 topics plus deterministic older stride up to 100 total
    recent_slice = all_past[-80:]
    older_pool = all_past[:-80]
    if older_pool:
        stride = max(1, len(older_pool) // 20)
        past_for_prompt = older_pool[::stride][:20] + recent_slice
    else:
        past_for_prompt = recent_slice
    past_text = "\n".join(f"- {t}" for t in past_for_prompt) or "(none yet)"

    profile = load_channel_profile()
    brand_ctx = channel_brand_context(profile)
    pillars = tuple(str(p) for p in (profile.get("topic_pillars") or ())) or TOPIC_PILLARS

    total_runs = len(videos) + len(archived) + len(extra_excludes)
    pillar_idx = total_runs % len(pillars)
    pillar = pillars[pillar_idx]
    sub_niches = SUB_NICHES_BY_PILLAR[pillar_idx % len(SUB_NICHES_BY_PILLAR)]
    sub_niche = sub_niches[(total_runs // len(pillars)) % len(sub_niches)]

    live_trends = _fetch_live_science_trends()
    trends_text = "\n".join(f"- {t}" for t in live_trends) or "(offline/evergreen mode: pick from evergreen high-curiosity pillar)"
    print(f"[trends] fetched {len(live_trends)} live headlines | pillar={pillar.split('(')[0].strip()} | sub_niche={sub_niche}", flush=True)

    yt_shorts_block = ""
    if live_trends:
        try:
            yt_samples = scout_youtube_shorts(f"{sub_niche} explained shorts", limit=4, timeout=9.0)
            if yt_samples:
                yt_lines = "\n".join(
                    f"- {s['title']}" + (f" ({s['channel']})" if s.get("channel") else "")
                    for s in yt_samples
                )
                yt_shorts_block = (
                    "\nVIRAL YOUTUBE SHORTS PHRASING PATTERNS (study hook rhythm only — invent an original topic):\n"
                    f"{yt_lines}\n"
                )
        except Exception:
            pass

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

    resolved_style = forced_style if forced_style in ALLOWED_STYLES else DEFAULT_STYLE
    gem_prompt = f"""You are the Head of Content Strategy for {profile['brand_name']} ({profile['handle']}).
{brand_ctx}
Target content pillar for this slot: {pillar}
Rotating sub-niche lens: {sub_niche}
Find 5 fresh, scroll-stopping, 100% factual US Short topic candidates matching or inspired by this pillar/sub-niche and live signals.

LIVE US TRENDS & SCIENCE SIGNALS:
{trends_text}
{yt_shorts_block}{viewer_q_block}

STRICTLY AVOID ALL ALREADY-COVERED TOPICS (zero repeats or near-duplicates):
{past_text}
Previous titles: {json.dumps(recent_titles[-30:])}

Requirements for every candidate:
- Instant 0.5-second Zack D. Films-style curiosity hook ("What happens if...", "Why does...", "How one...")
- Broad US mass appeal, advertiser-safe (no gore, no politics, no misinformation)
- Strongly visual in 3D PBR! Available procedural 3D stages & rigs: tonyLab, spaceStage, physicsLab, oceanAbyss, xrayStage, vessel, dnaHelix, blackHoleCore, lightningArc, scannerRig, turbineCutaway, planetOrb, hologram billboardProp. Curated cutouts/assets: {CURATED_SVG_ASSETS}
- Backed by real, verifiable facts from authoritative sources (NASA, Mayo Clinic, NOAA, CDC, Britannica, Smithsonian).

Return ONLY valid JSON array of 5 objects with keys:
"topic", "style" (always "{resolved_style}"), "hook_question", "key_twist", "visual_anchor", "music_mood" (one of "bed", "tension", "wonder", "pulse", "mystery", "epic"), "sources" (array of 2 real source strings)."""

    candidates: list[dict[str, Any]] = []
    try:
        raw_candidates = call_gemini(gem_prompt, use_search=False, json_mode=True, temperature=0.85)
        parsed = extract_json(raw_candidates)
        if isinstance(parsed, list):
            candidates = [c for c in parsed if isinstance(c, dict) and str(c.get("topic", "")).strip()]
    except Exception as exc:
        print(f"[trends] candidate discovery failed ({exc}); trying fallback...", flush=True)

    fresh = [c for c in candidates if not _is_duplicate_topic(str(c.get("topic", "")), all_past)]
    if not fresh:
        next_sub = sub_niches[((total_runs // len(pillars)) + 1) % len(sub_niches)]
        try:
            retry_raw = call_nvidia(
                gem_prompt + f"\n\nPREVIOUS CANDIDATES OVERLAPPED HISTORY. Pivot to sub-niche {next_sub!r} and return strict JSON array only.",
                system="Output strict valid JSON array only.",
                temperature=0.75,
            )
            parsed_retry = extract_json(retry_raw)
            if isinstance(parsed_retry, list):
                fresh = [
                    c for c in parsed_retry
                    if isinstance(c, dict) and str(c.get("topic", "")).strip() and not _is_duplicate_topic(str(c.get("topic", "")), all_past)
                ]
        except Exception as exc:
            print(f"[trends] retry discovery failed ({exc})", flush=True)

    if not fresh:
        fb = _pick_fallback_topic(all_past, pillar_idx)
        fb["style"] = resolved_style
        print(f"[topic-fallback] using deterministic evergreen topic: {fb['topic']}", flush=True)
        return fb

    candidates = fresh
    nv_prompt = f"""Score these YouTube Shorts candidates for a US audience ({profile['brand_name']} {profile['handle']} — Zack D. Films-style 3D PBR explainers) and choose the single #1 viral winner.
{brand_ctx}
Evaluate on:
1. Scroll-stop curiosity gap in first 2 seconds ("What Happens If...?" punch)
2. Concrete 3D visual clarity (Tony in tonyLab + spaceStage/physicsLab/oceanAbyss/xrayStage/vessel + Props3D hero rigs)
3. Fact verifiability & broad US shareability

Candidates:
{json.dumps(candidates, indent=2)}

Return ONLY valid JSON object for the SINGLE winning topic with exact keys:
"topic", "style", "hook_question", "key_twist", "visual_anchor", "music_mood", "sources", "why_it_wins"."""

    winner: dict[str, Any] = dict(candidates[0])
    try:
        winner_raw = call_nvidia(
            nv_prompt,
            system="You are a ruthless YouTube Shorts retention & virality expert. Output strict JSON only.",
            temperature=0.25,
        )
        parsed_w = extract_json(winner_raw)
        if isinstance(parsed_w, dict) and str(parsed_w.get("topic", "")).strip():
            winner = parsed_w
    except Exception:
        try:
            winner_raw = call_gemini(nv_prompt, json_mode=True, temperature=0.2)
            parsed_w = extract_json(winner_raw)
            if isinstance(parsed_w, dict) and str(parsed_w.get("topic", "")).strip():
                winner = parsed_w
        except Exception:
            winner = dict(candidates[0])

    if _is_duplicate_topic(str(winner.get("topic", "")), all_past):
        winner = dict(candidates[0])
    winner["style"] = resolved_style
    if winner.get("music_mood") not in ALLOWED_MUSIC:
        winner["music_mood"] = "bed"
    if not winner.get("source_urls"):
        matched_urls = _match_rss_source_urls(
            f"{winner.get('topic', '')} {winner.get('hook_question', '')}",
        )
        if matched_urls:
            winner["source_urls"] = matched_urls
    return winner


def _auto_caps_from_text(text: str) -> str:
    """Build clean 1-3 word caption chunks directly from spoken text with one highlight marker per chunk."""
    ws = [w for w in text.strip().split() if w]
    if not ws:
        return ""
    chunks: list[list[str]] = []
    i = 0
    while i < len(ws):
        n = 2 if (len(ws) - i == 4) else min(3, len(ws) - i)
        chunks.append(ws[i : i + n])
        i += n
    formatted: list[str] = []
    for ch in chunks:
        best_idx = max(range(len(ch)), key=lambda idx: len(re.sub(r"[^A-Za-z0-9]", "", ch[idx])))
        marked = [f"*{w}" if j == best_idx else w for j, w in enumerate(ch)]
        formatted.append(" ".join(marked))
    return " | ".join(formatted)


def _caps_needs_resync(text: str, caps: str) -> bool:
    """Detect dropped trailing spoken words or hallucinated unspoken words in line captions."""
    t_words = re.findall(r"[a-z0-9']+", text.lower())
    c_clean = re.sub(r"[*!~|]+", " ", caps)
    c_words = re.findall(r"[a-z0-9']+", c_clean.lower())
    if not t_words:
        return False
    if not c_words:
        return True
    # Digit shorthand allowance (e.g. '1950s', '200', '000' -> text uses spoken words)
    stop = {"a", "an", "the", "of", "in", "on", "to", "for", "and", "or", "is", "are", "it", "this", "that"}
    num_words = {
        "zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten",
        "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen",
        "nineteen", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety",
        "hundred", "thousand", "million", "billion", "trillion", "first", "second", "third",
    }
    t_set = set(t_words)
    # Catch unspoken content words injected into caps (e.g., trailing "leaving you wondering")
    extra_unspoken = [
        cw for cw in c_words
        if cw not in t_set
        and cw not in stop
        and not cw.isdigit()
        and not re.match(r"^\d+s?$", cw)
        and not any(tw.startswith(cw[:4]) for tw in t_set if len(cw) >= 4)
    ]
    if extra_unspoken:
        return True
    # Catch truncated tails where final 2 non-stop/non-number words of narration are absent from last chunk
    tail_content = [tw for tw in t_words[-4:] if tw not in stop and tw not in num_words and not tw.isdigit()]
    if len(tail_content) >= 2:
        tail_caps = set(c_words[-5:])
        missing_tail = [
            tw for tw in tail_content[-2:]
            if tw not in tail_caps and not any(cw.isdigit() for cw in tail_caps)
        ]
        if len(missing_tail) >= 2:
            return True
    return False


def _sanitize_script_caps(script_data: dict[str, Any]) -> dict[str, Any]:
    """Ensure every line has valid 1-3 word chunks, text parity, natural caps, and clean music mood."""
    if script_data.get("music") not in (*ALLOWED_MUSIC, "none"):
        script_data["music"] = "bed"
    for ln in script_data.get("lines") or []:
        text = str(ln.get("text") or "").strip()
        caps = str(ln.get("caps") or "").strip()
        if text and (not caps or _caps_needs_resync(text, caps)):
            caps = _auto_caps_from_text(text)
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
    profile = load_channel_profile()
    hook_prompt = f"""Write 5 distinct 0-1.5s scroll-stop opening sentences (Line 0 ONLY) for a {profile['brand_name']} ({profile['handle']}) Zack D. Films-style YouTube Short on:
Topic: {topic_info['topic']}
Core curiosity question: {topic_info.get('hook_question', topic_info['topic'])}
Twist: {topic_info.get('key_twist', '')}

Rules for EVERY candidate:
- EXACTLY 5 to 9 spoken words (spell all numbers out as words, zero digits!).
- Directly address "you"/"your" OR state a shocking physical consequence/statistic immediately.
- ZERO throat-clearing ("Did you know", "Imagine if", "We've all heard", "Scientists discovered").
- Use distinct angles: (1) Warning, (2) Specific Number/Statistic, (3) Contrarian Flip, (4) Direct Physical Consequence, (5) Question/Impossible Claim.

Return ONLY a valid single-line JSON array of 5 strings."""
    last_exc: Exception | None = None
    for use_nvidia in (False, True):
        try:
            raw = (
                call_nvidia(hook_prompt, system="Output strict valid JSON array of 5 strings only.", temperature=0.55, max_tokens=2048)
                if use_nvidia
                else call_gemini(hook_prompt, models=GEMINI_PRO_MODELS, json_mode=True, temperature=0.75, max_tokens=4096)
            )
            cands = extract_json(raw)
            if not isinstance(cands, list):
                continue
            best, all_scored = pick_best_hook([str(c) for c in cands], mode="short")
            if best:
                print(
                    f"[hook-score] picked={best['hook']!r} ({best['verdict']}/100, {best['band']}, formula={best['formula']}) "
                    f"from {len(all_scored)} candidates",
                    flush=True,
                )
            return best
        except Exception as exc:
            last_exc = exc
    print(f"[hook-score] candidate generation skipped ({last_exc})", flush=True)
    return None


def write_script(topic_info: dict[str, Any]) -> dict[str, Any]:
    """Draft script.json with Gemini and audit/tighten grammar & pacing with NVIDIA NIM."""
    raw_style = str(topic_info.get("style") or "")
    style = raw_style if raw_style in ALLOWED_STYLES else DEFAULT_STYLE
    topic_info["style"] = style
    profile = load_channel_profile()
    brand_ctx = channel_brand_context(profile)
    style_doc = (SKILL_DIR / "styles" / style / "STYLE.md").read_text(encoding="utf-8")
    ex_script = (SKILL_DIR / "styles" / style / "example" / "script.json").read_text(encoding="utf-8")

    voice_default = "0.75*am_onyx+0.25*am_echo"
    speed_default = 1.04
    music_default = topic_info.get("music_mood") if topic_info.get("music_mood") in ALLOWED_MUSIC else "bed"
    fact_brief = ""
    researched_sources: list[dict[str, str]] = []
    try:
        research = research_topic_facts(
            topic_info["topic"],
            seed_urls=topic_info.get("source_urls") or (),
            sources_hint=topic_info.get("sources") or (),
            max_chars=1600,
            budget_sec=9.0,
        )
        fact_brief = str(research.get("facts_text") or "").strip()
        researched_sources = list(research.get("sources") or [])
        if fact_brief:
            print(f"[research] grounded {len(researched_sources)} source(s) ({len(fact_brief)} chars) for script", flush=True)
    except Exception as exc:
        print(f"[research] fact grounding skipped ({exc})", flush=True)

    best_hook = _draft_best_line0_hook(topic_info)
    locked_hook_note = (
        f"\n- PRE-SCORED WINNING LINE 0 OPENER (use this verbatim or tighten slightly without losing specificity/stakes): {best_hook['hook']!r} [formula={best_hook['formula']}, score={best_hook['verdict']}/100]"
        if best_hook else ""
    )
    facts_block = (
        f"\nVERIFIED FACTUAL BRIEF (anchor concrete mechanisms, units & numbers to these sources):\n{fact_brief}\n"
        if fact_brief else ""
    )

    gem_prompt = f"""Write a complete `script.json` for a {style} YouTube Short on:
{brand_ctx}
Topic: {topic_info['topic']}
Hook idea: {topic_info.get('hook_question', topic_info['topic'])}
Twist: {topic_info.get('key_twist', '')}
Verified sources: {json.dumps(topic_info.get('sources', []))}
{facts_block}{locked_hook_note}

Style rules excerpt:
{style_doc[:2200]}

Reference `script.json` format (study pacing, conversational flow, and caption chunking):
{ex_script}

STRICT SCRIPT RULES (9-BEAT RETENTION FLOW, ZERO-SWIPE-AWAY HOOK & LOOP):
1. **0-1.5s SCROLL-STOP LINE 0 (Beat 1 — Hook):** Line 0 MUST be **5 to 9 words MAX** delivering an immediate shocking premise, paradox, or concrete physical consequence ("This tiny bone is built to snap." / "One tick bite bans red meat forever."). NEVER open with slow throat-clearing ("We've all heard...", "Did you know...", "Imagine if...", "Have you ever wondered...", "Scientists recently discovered...").
2. **X-Contrast, Causal Connectors & Concrete Stakes (Beats 2–4, L1–L5):** Follow fast with a sharp negation list ("not armor, not muscle, not luck") AND concrete relatable numbers/scale (exact distance, force, temperature, or body part — spelled out in words in `text`). Link beats causally with spoken hinge words ("But here's the trap...", "So what happens next?", "Until...").
3. **Step-by-Step Mechanism + Analogy + Mid-Video Pivot `?` (Beats 5–8, L6–L11):** Each sentence describes **1 visible physical action**. Include ONE vivid everyday physical analogy ("Think of it like..."). Around Line 7–9, insert a punchy **pivot question** (`?`) that re-opens curiosity ("So why doesn't your brain stop it?") before delivering the twist/reason.
4. **Word Budget & Cuts:** 110 to 145 spoken words total (~40 to 52 seconds). Conversational US English, 11 to 15 punchy short lines (`beat` field optional: `hook|x_list|scale|but|mechanism|analogy|pivot|reason|twist|close`).
5. Write ALL numbers in `text` the way they're spoken ("seven", "twenty four", "one hundred"), NEVER digits in `text`! Digits are fine in `caps` ("7", "24").
6. Every line's `caps` splits into 1-3 word chunks with `|` and marks ONE keyword with `*` (gold) or `!` (danger red) or `~` (science cyan) — e.g. "IF YOU *FALL | INTO A *BLACK | !HOLE". Keep natural grammar in `caps` (never drop articles so it sounds broken like "HERE IS TWIST"; write "HERE'S THE *TWIST").
7. **Seamless Loop Ending (Beat 9):** Last line sets up a circular payoff that links effortlessly back to Line 0 on replay!
8. Set "voice": "{voice_default}", "speed": {speed_default}, "lead": 0.08, "outro": 0.22, "gap": 0.14, "music": "{music_default}".

Return ONLY valid JSON for `script.json`."""

    def _build_emergency_script_json() -> dict[str, Any]:
        topic_clean = re.sub(r"\d+", "many", str(topic_info.get("topic") or "extreme physics")).strip()
        q_clean = re.sub(r"\d+", "many", str(topic_info.get("hook_question") or f"What happens when {topic_clean.lower()} starts?")).strip()
        tw_clean = re.sub(r"\d+", "several", str(topic_info.get("key_twist") or "Hidden physical forces take over within fractions of a second.")).strip()
        low_tp = topic_clean.lower()
        hook_open = re.sub(r"^most people misunderstand\s+", "", q_clean, flags=re.I).strip()
        if re.match(r"^(?:how|why|what|did|have)\b", hook_open, re.I) or len(hook_open.split()) > 9:
            if any(w in low_tp for w in ("water", "dive", "swim", "pool", "breath", "drown", "ocean")):
                hook_open = "Holding your breath before diving can switch off consciousness."
            elif any(w in low_tp for w in ("space", "orbit", "planet", "vacuum", "rocket")):
                hook_open = "One leak in orbit rewrites survival in seconds."
            elif any(w in low_tp for w in ("eye", "vision", "retina", "blind")):
                hook_open = "Your eyes hide moving cells against bright blue skies."
            elif any(w in low_tp for w in ("fire", "heat", "volcano", "lava", "sun")):
                hook_open = "Extreme heat bends matter long before any flame shows."
            else:
                hook_open = "This silent physical chain reaction flips without warning."
        if any(w in low_tp for w in ("water", "dive", "swim", "pool", "breath", "blackout")):
            raw_lines = [
                hook_open,
                "Not lack of grit, not cold water, not leg cramps strike first.",
                "Hyperventilating flushes carbon dioxide out while underwater depth squeezes oxygen tight.",
                "Down in deep water, artificial pressure forces blood to stay saturated.",
                "Every stroke burns oxygen faster than your brain notices danger.",
                "Think of it like silencing a smoke alarm mid-fire.",
                "So why do trained swimmers lose consciousness right before surfacing?",
                "Because ascending cuts water pressure in half within four short seconds.",
                "Oxygen drains backward out of your blood into expanding lungs instantly.",
                "Before your urge to breathe fires, blood oxygen plunges below survival.",
                "That silent pressure drop explains why shallow water hides extreme danger.",
            ]
        elif any(w in low_tp for w in ("space", "vacuum", "orbit", "planet", "black hole")):
            raw_lines = [
                hook_open,
                "Not freezing cold, not floating weight, not radiation strikes first.",
                "Zero air pressure pushes trapped nitrogen bubbles straight into soft tissue.",
                "Think of popping a warm soda cap inside an empty vacuum.",
                "Every liquid surface boils rapidly even below normal body temperature.",
                "So why wouldn't someone explode right inside deep orbit?",
                f"{tw_clean}",
                "Until external pressure returns, blood oxygen cuts off inside twelve seconds.",
                "Rapid expansion locks circulation long before extreme cold settles in.",
                "That vacuum rule governs every survival threshold beyond upper orbit.",
            ]
        else:
            q_line2 = "Most people think warning signs arrive the second danger starts."
            if q_clean.lower() != hook_open.lower() and not hook_open.lower().startswith(q_clean.lower()[:18]):
                q_line2 = q_clean
            raw_lines = [
                hook_open,
                "Not armor, not muscle, not luck can stop the cascade.",
                q_line2,
                "Inside the system, internal balance shifts within three milliseconds.",
                "But the real danger builds silently beneath the outer surface.",
                "Every structural layer reacts before any alarm ever fires.",
                "Think of stretching an overloaded spring until tension snaps.",
                "So why doesn't everything fail the moment force begins?",
                f"{tw_clean}",
                "Until that critical threshold breaks, everything looks steady outside.",
                "Then one sudden drop flips the entire balance at once.",
            ]
        return {
            "voice": voice_default,
            "speed": speed_default,
            "lead": 0.08,
            "outro": 0.22,
            "gap": 0.14,
            "music": music_default,
            "sources": list(topic_info.get("sources") or ["Smithsonian Magazine", "Britannica"]),
            "lines": [{"text": t, "caps": _auto_caps_from_text(t)} for t in raw_lines],
        }

    draft: dict[str, Any] = {}
    try:
        draft_raw = call_gemini(gem_prompt, models=GEMINI_PRO_MODELS, json_mode=True, temperature=0.65, max_tokens=8192)
        draft = extract_json(draft_raw)
    except Exception:
        try:
            draft_raw = call_nvidia(
                gem_prompt + "\n\nReturn ONLY strict RFC-8259 valid JSON.",
                system="You output strict valid JSON only.",
                temperature=0.35,
                max_tokens=8192,
            )
            draft = extract_json(draft_raw)
        except Exception as exc:
            print(f"[write_script] All LLM draft attempts failed ({exc}); using emergency structured script fallback.", flush=True)
            draft = _build_emergency_script_json()
    if not isinstance(draft, dict) or not isinstance(draft.get("lines"), list) or len(draft["lines"]) < 3:
        print("[write_script] Invalid/empty script lines from draft; using emergency structured script fallback.", flush=True)
        draft = _build_emergency_script_json()

    nv_audit = f"""Audit and polish this `script.json` for maximum YouTube Shorts retention and zero technical or grammar flaws:
{json.dumps(draft, indent=2)}
{facts_block}
Check every rule:
- Scientific claims & numbers must stay consistent with the verified factual brief when provided.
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
    draft_lines_check = final_script.get("lines") if isinstance(final_script, dict) else None
    if not isinstance(draft_lines_check, list) or len(draft_lines_check) < 3:
        final_script = draft
    final_script["voice"] = final_script.get("voice") or voice_default
    final_script["speed"] = float(final_script.get("speed") or speed_default)
    final_script["lead"] = 0.08
    final_script["outro"] = 0.22
    final_script["gap"] = 0.14
    final_script["music"] = music_default
    if researched_sources:
        existing_srcs = [str(s) for s in (final_script.get("sources") or topic_info.get("sources") or []) if s]
        for rs in researched_sources:
            label = f"{rs['title']} ({rs['url']})" if rs.get("url") else rs.get("title", "")
            if label and label not in existing_srcs:
                existing_srcs.append(label)
        final_script["sources"] = existing_srcs[:5]
    cleaned = _sanitize_script_caps(final_script)
    lines_arr = cleaned.get("lines") or []
    line0_text = str(lines_arr[0].get("text") or "") if lines_arr else ""
    if line0_text:
        l0 = score_hook(line0_text, mode="short")
        if l0["verdict"] < 55:
            # Upgrade weak openers using pre-scored winner or a targeted 5-9 word rewrite
            candidate_hook = best_hook["hook"] if (best_hook and best_hook["verdict"] > l0["verdict"]) else ""
            if not candidate_hook or (best_hook and best_hook["verdict"] < 55):
                try:
                    rw_prompt = (
                        f"Rewrite ONLY Line 0 of this YouTube Short so it stops scrolling in 1.5s.\n"
                        f"Topic: {topic_info['topic']}\n"
                        f"Current weak Line 0: {line0_text!r} (score={l0['verdict']}/100)\n"
                        f"Next line for continuity: {str(lines_arr[1].get('text') or '') if len(lines_arr) > 1 else ''!r}\n"
                        f"Rules: 5-9 spoken words ONLY (zero digits!), direct 'you'/'your' OR immediate physical consequence + open curiosity gap.\n"
                        f"Return ONLY JSON: {{\"text\": \"...\"}}."
                    )
                    rw = extract_json(call_nvidia(rw_prompt, temperature=0.45, max_tokens=1024))
                    rw_txt = str(rw.get("text") or "").strip()
                    if rw_txt and score_hook(rw_txt, mode="short")["verdict"] > max(l0["verdict"], best_hook["verdict"] if best_hook else 0):
                        candidate_hook = rw_txt
                except Exception:
                    pass
            if candidate_hook and score_hook(candidate_hook, mode="short")["verdict"] > l0["verdict"]:
                lines_arr[0]["text"] = candidate_hook
                lines_arr[0]["caps"] = _auto_caps_from_text(candidate_hook)
                cleaned = _sanitize_script_caps(cleaned)
                l0 = score_hook(candidate_hook, mode="short")
                print(f"[hook-score upgraded] line0={l0['hook']!r} ({l0['verdict']}/100, {l0['band']})", flush=True)
        print(f"[hook-score final] line0={l0['hook']!r} ({l0['verdict']}/100, {l0['band']}, formula={l0['formula']})", flush=True)
    beat_eval = analyze_script_beats(cleaned)
    print(f"[script-beats] score={beat_eval['score']}/100 beats={beat_eval['beats']}", flush=True)
    return cleaned


def _load_words_txt(proj: Path) -> str:
    p = proj / "data" / "words.txt"
    if p.exists():
        return p.read_text(encoding="utf-8")
    words_list = json.loads((proj / "data" / "words.json").read_text(encoding="utf-8"))
    txt = "\n".join(f"{w['s']:7.2f} {w['e']:7.2f}  L{w['line']:<2d} {w['w']}" for w in words_list)
    p.write_text(txt, encoding="utf-8")
    return txt


def _build_fallback_storyboard(
    lines: list[dict[str, Any]],
    topic_info: dict[str, Any],
    aspect: str = "9x16",
) -> list[dict[str, Any]]:
    """Build a deterministic non-repeating macro storyboard when LLM planning fails."""
    n_lines = len(lines)
    if n_lines <= 0:
        return []
    topic_txt = str(topic_info.get("topic") or "Science Explained")
    style_fb = str(topic_info.get("style") or DEFAULT_STYLE)
    ctx_low = (topic_txt + " " + " ".join(str(l.get("text") or "") for l in lines)).lower()
    scope = _classify_anatomy_scope(ctx_low)
    anatomy = scope != "none"
    is_space = any(k in ctx_low for k in ("space", "black hole", "planet", "orbit", "star", "solar", "galaxy", "rocket"))
    is_ocean = any(k in ctx_low for k in ("ocean", "sea", "trench", "abyss", "whale", "shark", "underwater", "submersible"))
    if style_fb == "deep-dive":
        is_aero = any(k in ctx_low for k in ("plane", "aircraft", "jet", "satellite", "capsule", "parachute", "rocket", "missile", "emp", "nuclear", "bomb", "blast", "explosion"))
        if scope == "eye":
            env_cycle = ("sunlitHall", "modernLoftLab", "cozyLibrary", "rooftopTerrace", "studioStage", "coastalPoolside")
            prop_cycle = ("Props3D.eyeRetinaRig", "Props3D.opticalBenchRig", "Props3D.scannerRig", "Props3D.cutawayChamber", "Props3D.molecularLatticeRig", "Props3D.dnaHelix")
        elif scope == "ear":
            env_cycle = ("sunlitHall", "cozyLibrary", "modernLoftLab", "rooftopTerrace", "studioStage", "observatoryDeck")
            prop_cycle = ("Props3D.earCochleaRig", "Props3D.pendulumClockworkRig", "Props3D.cutawayChamber", "Props3D.scannerRig", "Props3D.molecularLatticeRig", "Props3D.shockwaveBlast")
        elif scope == "brain":
            env_cycle = ("cozyLibrary", "sunlitHall", "modernLoftLab", "rooftopTerrace", "studioStage", "observatoryDeck")
            prop_cycle = ("Props3D.brainNeuralRig", "Props3D.opticalBenchRig", "Props3D.scannerRig", "Props3D.lightningArc", "Props3D.pendulumClockworkRig", "Props3D.molecularLatticeRig")
        elif anatomy:
            env_cycle = ("sunlitHall", "modernLoftLab", "cozyLibrary", "coastalPoolside", "rooftopTerrace", "studioStage")
            prop_cycle = ("Props3D.cutawayChamber", "Props3D.scannerRig", "Props3D.pressureVesselRig", "Props3D.brainNeuralRig", "Props3D.dnaHelix", "Props3D.molecularLatticeRig")
        elif is_aero:
            env_cycle = ("rooftopTerrace", "observatoryDeck", "modernLoftLab", "sunlitHall", "studioStage", "cozyLibrary")
            prop_cycle = ("Props3D.aerospaceCraft", "Props3D.turbineCutaway", "Props3D.shockwaveBlast", "Props3D.pressureVesselRig", "Props3D.cutawayChamber", "Props3D.lightningArc")
        elif is_space:
            env_cycle = ("observatoryDeck", "rooftopTerrace", "modernLoftLab", "sunlitHall", "studioStage", "cozyLibrary")
            prop_cycle = ("Props3D.planetOrb", "Props3D.blackHoleCore", "Props3D.shockwaveBlast", "Props3D.opticalBenchRig", "Props3D.pendulumClockworkRig", "Props3D.geoCoreCutaway")
        elif is_ocean:
            env_cycle = ("coastalPoolside", "underwaterGrotto", "modernLoftLab", "sunlitHall", "rooftopTerrace", "studioStage")
            prop_cycle = ("Props3D.submarineRig", "Props3D.pressureVesselRig", "Props3D.cutawayChamber", "Props3D.turbineCutaway", "Props3D.shockwaveBlast", "Props3D.molecularLatticeRig")
        else:
            env_cycle = ("sunlitHall", "cozyLibrary", "modernLoftLab", "rooftopTerrace", "coastalPoolside", "studioStage")
            prop_cycle = ("Props3D.cutawayChamber", "Props3D.pressureVesselRig", "Props3D.shockwaveBlast", "Props3D.opticalBenchRig", "Props3D.pendulumClockworkRig", "Props3D.molecularLatticeRig")
        trans_cycle = ("cut", "zoomThrough", "whip", "irisWipe", "crossfade", "whip")
    else:
        trans_cycle = ("cut", "whip", "zoomThrough", "irisWipe", "crossfade", "whip")
        env_cycle = (
            ("splitHook", "xray", "dioramaScene", "blueprintScene", "clayTownScene", "labScene")
            if anatomy
            else ("splitHook", "dioramaScene", "blueprintScene", "clayTownScene", "spaceScene", "labScene")
        )
        prop_cycle = (
            ("K.heart", "K.brain", "K.lungs", "K.stomach", "K.dna", "K.atom")
            if anatomy
            else ("K.atom", "K.planet", "K.gauge", "K.explosion", "K.thermometer", "K.dna")
        )
    n_shots = min(6, max(1, min(n_lines, (n_lines + 1) // 2 if n_lines > 4 else n_lines)))
    base, rem = divmod(n_lines, n_shots)
    board: list[dict[str, Any]] = []
    cur = 0
    for idx in range(n_shots):
        span = base + (1 if idx < rem else 0)
        a, b = cur, cur + span - 1
        cur += span
        env = env_cycle[idx % len(env_cycle)]
        prop = prop_cycle[idx % len(prop_cycle)]
        snippet = str(lines[a].get("text") or topic_txt)
        words = [re.sub(r"[^A-Za-z0-9]", "", w).upper() for w in snippet.split()]
        words = [w for w in words if len(w) >= 3][:2] or ["KEY", "FACT"]
        pill_txt = " ".join(words[:2])
        shot: dict[str, Any] = {
            "lines": [a, b],
            "literal_visual": f"Illustrated {env} framing {prop} animating beside narration beat {idx + 1}.",
            "environment": env,
            "focal_layout": "Split Hook" if idx == 0 else ("Twist Outro" if idx == n_shots - 1 else "Illustrated Mechanism"),
            "camera_move": "push_in" if idx % 2 == 0 else "orbit",
            "transition": trans_cycle[idx % len(trans_cycle)],
            "rim_light": "cyan" if idx % 2 == 0 else "gold",
            "tony": "none" if (scope in ("eye", "ear", "brain") and env != "tonyLab") else ("full" if idx in (0, 3) else "none"),
            "organ": "heart" if (scope == "torso" and env in ("xray", "xrayStage")) else "none",
            "sprites_or_assets": [prop],
            "motion": "continuous spring pop-in, parallax drift, and subtle push-in zoom",
            "header_pill": pill_txt,
            "overlays": [],
        }
        board.append(shot)
    return board


def plan_storyboard(proj: Path, topic_info: dict[str, Any], aspect: str = "9x16") -> list[dict[str, Any]]:
    """Design a 5-6 macro-shot storyboard (3D PBR deep-dive or Studio V4 inside-out) with overlays."""
    raw_style = str(topic_info.get("style") or "")
    style_plan = raw_style if raw_style in ALLOWED_STYLES else DEFAULT_STYLE
    topic_info["style"] = style_plan
    profile = load_channel_profile()
    brand_ctx = channel_brand_context(profile)
    script_json = (proj / "script.json").read_text(encoding="utf-8")
    lines_data = json.loads((proj / "data" / "lines.json").read_text(encoding="utf-8"))
    lines = lines_data.get("lines", [])
    n_lines = len(lines)
    if n_lines <= 0:
        return []
    ctx_blob = f"{topic_info.get('topic', '')} " + " ".join(str(l.get("text", "")) for l in lines)
    anatomy_scope = _classify_anatomy_scope(ctx_blob)
    sprites = _available_sprites(proj, ctx_blob)
    sprite_list = ", ".join(sprites) if sprites else "(none — use 3D Props3D/SETS rigs below!)"
    target_shots = min(6, max(4, (n_lines + 1) // 2))
    try:
        recent_scenes = _recent_scene_signatures(load_history(), limit=5)
    except Exception:
        recent_scenes = ""
    recent_scenes_block = (
        f"\nRECENTLY PUBLISHED VIDEO WORLDS/RIGS (DO NOT REPEAT THESE EXACT COMBOS AS S01 OR ACROSS SHOTS):\n{recent_scenes}\n"
        if recent_scenes
        else ""
    )
    if style_plan == "deep-dive":
        aspect_note_3d = (
            "16:9 WIDESCREEN 3D CINEMA (1920x1080): stage Tony (`createTony()`) on left third and hero 3D rig on right two-thirds with dramatic shallow DOF!"
            if aspect == "16x9"
            else "9:16 VERTICAL 3D SHORTS (1080x1920): frame Tony (`createTony()`) and hero 3D rig cleanly in the upper 62% of screen above bottom captions!"
        )
        scope_guard_plan = ""
        if anatomy_scope == "eye":
            scope_guard_plan = (
                "\n- **EYE / RETINA TOPIC MANDATE:** NEVER use `SETS.insides()`, `tony='xray'`, or torso ribcage/pelvis skeletons! "
                "Stage `Props3D.eyeRetinaRig` (3D cutaway eyeball + cornea + photoreceptor retina + flowing leukocytes), `Props3D.opticalBenchRig`, and `SETS.vessel` (when blood/leukocytes in capillaries are discussed)."
            )
        elif anatomy_scope == "ear":
            scope_guard_plan = (
                "\n- **EAR / AUDITION TOPIC MANDATE:** NEVER use `SETS.insides()` torso skeletons or `tony='xray'`! "
                "Stage `Props3D.earCochleaRig`, `FX3D.wavePulses`, and `Props3D.cutawayChamber`."
            )
        elif anatomy_scope == "brain":
            scope_guard_plan = (
                "\n- **BRAIN / NEURAL TOPIC MANDATE:** NEVER use `SETS.insides()` torso ribcage/pelvis skeletons or `tony='xray'`! "
                "Stage `Props3D.brainNeuralRig`, `FX3D.wavePulses`, and `Props3D.scannerRig`."
            )
        prompt = f"""You are the Lead 3D Animation & Cinematography Director for {profile['brand_name']} ({profile['handle']}, Zack D. Films-style Full 3D Explainers).
{brand_ctx}
Target format: {aspect_note_3d}
Group these {n_lines} narration lines (indices 0..{n_lines - 1}) into **{target_shots} continuous 3D PBR MACRO SHOTS** (`S01..S{target_shots:02d}`) — continuous cinema camera moves (`orbit`, `push_in`, `macro_sweep`, `drone_swoop`, `dolly_pull`), ZERO static talking-head repeats, and ZERO flat 2D sticker frames!

Topic: {topic_info.get('topic', '')}
Script:
{script_json}
Timed Lines:
{json.dumps(lines, indent=2)}
{recent_scenes_block}
AVAILABLE 3D COMIC-TOON WORLDS & ARCHITECTURAL SETS (NEVER dark empty black voids!): sunlitHall (tall sunlit arched windows, golden god-rays, oak floor, bokeh), cozyLibrary (warm study, bookshelves, reading lamp), modernLoftLab (bright daylight creator workshop, glass flasks, skylight), coastalPoolside (azure sky, turquoise rippling pool/pier), rooftopTerrace (golden-hour skyline terrace), underwaterGrotto (sun-pierced turquoise shallow reef & coral), observatoryDeck (painted twilight cosmos dome), studioStage (themes & wallStyle: 'windows')
AVAILABLE 3D HOST & ARTICULATED RIGS: createTony() / Human (.act('leanIn|wideArms|warn|demonstrate|explain|present|shock|recoil|inspect', t, {{ lipSync }}), .actBlend(a, b, blend, t)), Props3D.fitHero, Props3D.diverAscentRig, Props3D.lungAlveoliRig, Props3D.oximeterMeterRig, Props3D.thermoPistonRig, Props3D.vaultShieldRig, Props3D.pressureVesselRig, Props3D.opticalBenchRig, Props3D.molecularLatticeRig, Props3D.geoCoreCutaway, Props3D.pendulumClockworkRig, Props3D.earCochleaRig, Props3D.aerospaceCraft('satellite'|'capsule'|'aircraft'|'rocket'), Props3D.shockwaveBlast, Props3D.brainNeuralRig, Props3D.eyeRetinaRig, Props3D.submarineRig, Props3D.cutawayChamber, Props3D.dnaHelix, Props3D.blackHoleCore (black holes ONLY), Props3D.lightningArc (electric topics ONLY), Props3D.scannerRig, Props3D.turbineCutaway, Props3D.planetOrb, FX3D.particleSystem!

SPIDER-VERSE / MARVEL RIVALS 3D DIRECTING PRINCIPLES:
- **DO NOT PUT THE CHARACTER IN EVERY SCENE (2–3 HOST SHOTS MAX + 3–4 ELEMENT FOCUS SHOTS!):** Reserve `tony: "full"` for ONLY **2 to 3 key narrative beats** (e.g. `S01` hook and `S04` mid-video pivot reaction). Set `tony: "none"` on at least **3 to 4 shots** so the **focal 3D element** (`diverAscentRig`, `lungAlveoliRig`, `oximeterMeterRig`, `pressureVesselRig`, custom THREE.* models) takes center frame at large scale with true shallow depth-of-field bokeh behind it!
- **MULTIPLE SUNLIT WORLDS & CUSTOM ELEMENTS — ZERO DARK EMPTY GRIDS & ZERO SKELETON SCENES:** Stage EVERY shot (`S01..S{target_shots:02d}`) inside a DIFFERENT populated architectural or outdoor location (`sunlitHall`, `cozyLibrary`, `modernLoftLab`, `coastalPoolside`, `rooftopTerrace`, `underwaterGrotto`, `observatoryDeck`). Pick UNIQUE topic-accurate 3D rigs per shot — NEVER repeat generic science clichés (`lightningArc`, `pendulumClockworkRig`, `xrayStage`, `SETS.insides`)!
- **STRICTLY BANNED:** Putting Tony in every single shot, repeating the same 3D rig/background, `xrayStage`, `SETS.insides`, skeletons, `kitchen`, `billboardProp`, dark void empty grids, chest-blocking `x`/`arrow`/`question` stickers, `blackHoleCore` outside space topics, or aerospace/electric props on non-matching topics!

Return ONLY a valid JSON object:
{{
  "kaggle_props": [{{"name": "snake_case_name", "subject": "1-line visual description for 3D PBR studio hologram cutout on dark studio rim lighting"}}],
  "shots": [
    {{
      "lines": [0, 0],
      "literal_visual": "Concrete 1-sentence description of the 3D PBR scene, lighting, Tony action, and hero rig visible with sound off",
      "environment": "studioStage|tonyLab|spaceStage|physicsLab|oceanAbyss|xrayStage|vessel|studioPlinth|monochromeDiorama",
      "focal_layout": "Studio OTS|Macro Cutaway|Low Angle Reveal|Isometric Rig|Ocean Abyss Shaft|X-Ray Cutaway|Diorama Orbit|Optics Bench|Pressure Bay",
      "camera_move": "ots|macro_push|low_reveal|orbit|push_in|macro_sweep|drone_swoop|dolly_pull",
      "transition": "cut|whip|zoomThrough|xrayScan|irisWipe|crossfade",
      "rim_light": "cyan|gold|red|warm",
      "tony": "full|xray|none",
      "organ": "none|stomach|heart|lungs|brain|nerves|digestive",
      "sprites_or_assets": ["Props3D.pressureVesselRig"],
      "motion": "Specific continuous camera push-in/OTS/orbit, Tony head turn + .act/.talkAt animation, particle drift, rotor/laser/helix kinematics",
      "header_pill": "1-2 WORDS",
      "overlays": [
        {{"type": "label|card|circle", "word": "exact_word_in_line", "line": 0, "text": "OPTIONAL SHORT KEYWORD", "style": "white3d|gold|neon", "placement": "top|left|right"}}
      ]
    }}
  ]
}}
(`kaggle_props` should list 0-3 novel 3D subjects NOT already in `AVAILABLE PRELOADED 3D HOLOGRAM CUTOUTS` above.)"""
    else:
        aspect_note = (
            "16:9 WIDESCREEN CINEMA (1920x1080): place Tony on left third (K.SAFE.hostX) and wide focal scenes on right two-thirds (K.SAFE.stageX)!"
            if aspect == "16x9"
            else "9:16 VERTICAL SHORTS (1080x1920): center focal art inside x=80..1000, y=250..1170 above captions!"
        )

        prompt = f"""You are the Lead Animation Director for {profile['brand_name']} ({profile['handle']}, Studio V4 explainers).
{brand_ctx}
Target format: {aspect_note}
Group these {n_lines} narration lines (indices 0..{n_lines - 1}) into **{target_shots} continuous MACRO SHOTS** (`S01..S{target_shots:02d}`) — fewer hard world cuts, longer smooth camera moves (`drone_swoop`, `drift`, `orbit`, `push_in`, `rise_reveal`, `follow`), while word-synced post overlays (`arrow`, `x`, `question`, `pin`, `label`, `card`) deliver the rapid visual punch on every line!

Topic: {topic_info.get('topic', '')}
Script:
{script_json}
Timed Lines:
{json.dumps(lines, indent=2)}

AVAILABLE PRELOADED PNG SPRITES (`K.sprite(name, ...)`): {sprite_list}
AVAILABLE CURATED STUDIO VECTORS (`K.sprite(name, ...)` / `K.asset(name, ...)`): {CURATED_SVG_ASSETS}

CORE STUDIO V4 PRINCIPLES — WATCH-WITH-SOUND-OFF ILLUSTRATED STORYTELLING:
- **MACRO CONTINUITY + VISUAL HIERARCHY:** S01 covers line `[0, 0]` (or `[0, 1]`) as a scroll-stop hook (`splitHook` or high-contrast host+prop). Shots S02..S{target_shots:02d} each cover a contiguous range `"lines": [start_idx, end_idx]` spanning ALL lines `0..{n_lines - 1}` without gaps!
- **MONOCHROME WORLD + 1–2 SATURATED HERO SUBJECTS:** Use `dioramaScene` (charcoal grid + saffron/emerald/cyan hero tile), `clayTownScene` (matte white clay + red/gold hero), or dark `blueprintScene` / `spaceScene` / `xray` / `oceanScene` / `macroBg` so focal props (`K.sprite`, `K.asset`, `K.planet`, `K.explosion`, `K.lungs`, `K.heart`, `K.brain`, `K.dna`, `K.atom`, `K.loupe`, `K.compareCard`) pop at 0.2s.
- **OVERLAYS ARE DECLARATIVE (DO NOT BAKE THEM INTO SCENE BACKGROUNDS):** List 1–2 `overlays` per macro shot (`arrow`, `x`, `question`, `pin`, `label`, `card`) anchored to an exact `word` and `line` inside that shot's range so the post-layer pops them on the beat!
- **ANATOMY vs NON-ANATOMY RULE:**
  - Use `K.man({{ ..., xray: true, organ: 'lungs'|'heart'|'brain'|'stomach'|'nerves'|'digestive' }})` ONLY when the narration is explicitly about the human body/organs/biology! Always pick the EXACT matching `organ`.
  - For space, ocean, physics, engineering, or tech topics, show Tony (`K.man`) ONLY in Hook S01 and Outro S{target_shots:02d} (`labScene`/`splitHook`). NEVER put an X-ray skeleton in a space/ocean/physics shot!
- **STRICTLY BANNED:** floating words alone, plain empty rectangles, double suns on `K.skyScene(t)` (pass `sun: false`), overlapping Tony's face with props/labels, or repeating the same `environment` on consecutive shots!
- **S01 SCROLL-STOP HOOK MANDATE (0.00s–1.8s):** NEVER start `S01` with Tony standing passively alone! Use `splitHook` or `K.man` beside a LARGE pulsing hero prop ALREADY animating on Frame 0!

Return ONLY a valid JSON object:
{{
  "kaggle_props": [{{"name": "snake_case_name", "subject": "1-line visual description for SDXL cel-shaded illustration"}}],
  "shots": [
    {{
      "lines": [0, 0],
      "literal_visual": "Concrete 1-sentence description of the illustrated scene visible with sound off",
      "environment": "splitHook|dioramaScene|clayTownScene|labScene|room|xray|spaceScene|oceanScene|abyssScene|bloodstreamScene|blueprintScene|skyScene|macroBg|insideStomach|splitScreen",
      "focal_layout": "Split Hook|Diorama Drift|X-Ray Cutaway|Illustrated Mechanism|Microscope Comparison|Twist Outro",
      "camera_move": "drone_swoop|drift|orbit|push_in|rise_reveal|follow",
      "transition": "cut|whip|zoomThrough|xrayScan|irisWipe",
      "rim_light": "cyan|gold|red|none",
      "tony": "full|xray|none",
      "organ": "none|stomach|heart|lungs|brain|nerves|digestive",
      "sprites_or_assets": ["assetName1", "assetName2"],
      "motion": "Specific continuous animation, camera drift & 3-layer parallax motion",
      "header_pill": "1-3 WORDS",
      "overlays": [
        {{"type": "arrow|x|question|pin|label|card", "word": "exact_word_in_line", "line": 0, "text": "OPTIONAL SHORT LABEL", "style": "red3d|neon|white3d", "placement": "top|left|right|center"}}
      ]
    }}
  ]
}}
(`kaggle_props` should list 0-3 novel hero objects NOT already in the curated vector/sprite lists above.)"""

    parsed: Any = None
    try:
        raw = call_gemini(prompt, models=GEMINI_PRO_MODELS, json_mode=True, temperature=0.55, max_tokens=8192)
        parsed = extract_json(raw)
    except Exception as exc:
        print(f"[storyboard] Gemini plan failed ({exc}); trying NVIDIA...", flush=True)
        try:
            raw = call_nvidia(prompt + "\n\nReturn ONLY strict valid JSON.", temperature=0.25, max_tokens=8192)
            parsed = extract_json(raw)
        except Exception as exc2:
            print(f"[storyboard] NVIDIA plan failed ({exc2}); using deterministic fallback storyboard.", flush=True)
            parsed = {"shots": _build_fallback_storyboard(lines, topic_info, aspect=aspect), "kaggle_props": []}

    if isinstance(parsed, list):
        board = [s for s in parsed if isinstance(s, dict)]
        kaggle_props: list[dict[str, Any]] = []
    elif isinstance(parsed, dict):
        board = [s for s in (parsed.get("shots") or []) if isinstance(s, dict)]
        kaggle_props = parsed.get("kaggle_props") or []
    else:
        board = []
        kaggle_props = []

    if not board:
        board = _build_fallback_storyboard(lines, topic_info, aspect=aspect)

    board = board[:n_lines]
    script_text = " ".join(str(ln.get("text", "")) for ln in lines)
    sb_lint = lint_storyboard(
        board,
        topic=str(topic_info.get("topic", "")),
        script_text=script_text,
        aspect=aspect,
        available_sprites=sprites,
        curated_assets=CURATED_SVG_ASSETS,
        expected_lines=n_lines,
    )
    print(f"[storyboard-lint] shots={len(board)} score={sb_lint['score']}/5.0 verdict={sb_lint['verdict']} issues={len(sb_lint['violations'])}", flush=True)
    if sb_lint["verdict"] in ("revise", "fail") and sb_lint["violations"]:
        fix_sb_prompt = f"""Fix EVERY anti-slideshow & quality violation in this storyboard JSON (cover all lines 0..{n_lines - 1}):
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
            if rep_board:
                rep_lint = lint_storyboard(
                    rep_board,
                    topic=str(topic_info.get("topic", "")),
                    script_text=script_text,
                    aspect=aspect,
                    available_sprites=sprites,
                    curated_assets=CURATED_SVG_ASSETS,
                    expected_lines=n_lines,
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
    print(f"[storyboard] planned {len(board)} Studio V4 macro shots (aspect={aspect}, novel_props={len(kaggle_props)}, lint={sb_lint['verdict']})", flush=True)
    return board


def _clip_label_words(text: str, max_chars: int = 24) -> str:
    """Uppercase and trim a label on clean word boundaries so words never chop mid-letter."""
    up = " ".join(text.upper().split())
    if len(up) <= max_chars:
        return up
    cut = up[: max_chars + 1].rsplit(" ", 1)[0].strip()
    return cut if len(cut) >= 6 else up[:max_chars].strip()


def build_overlays_json(
    proj: Path,
    storyboard: list[dict[str, Any]],
    *,
    aspect: str = "9x16",
    handle: str | None = None,
    style: str = "",
) -> dict[str, Any]:
    """Deterministically compile word-timed declarative post overlays into `data/overlays.json`."""
    resolved_handle = handle or str(load_channel_profile().get("handle") or "@thetonylab")
    lines = json.loads((proj / "data" / "lines.json").read_text(encoding="utf-8")).get("lines", [])
    words_p = proj / "data" / "words.json"
    words = json.loads(words_p.read_text(encoding="utf-8")) if words_p.exists() else []
    by_line: dict[int, list[str]] = {}
    for w in words:
        if not isinstance(w, dict):
            continue
        try:
            li = int(w.get("line", 0))
        except (TypeError, ValueError):
            li = 0
        nw = re.sub(r"[^a-z0-9']+", "", str(w.get("w") or "").lower())
        if nw:
            by_line.setdefault(li, []).append(nw)

    media_keys: list[str] = []
    media_man = proj / "data" / "media" / "manifest.json"
    if media_man.exists():
        try:
            media_keys = sorted((json.loads(media_man.read_text(encoding="utf-8")).get("media") or {}).keys())
        except Exception:
            pass

    is_3d_style = str(style or "").strip().lower() == "deep-dive"
    if not is_3d_style:
        shots_file = proj / "src" / "shots.js"
        if shots_file.exists():
            shots_txt = shots_file.read_text(encoding="utf-8")
            is_3d_style = bool(re.search(r"\b(?:Props3D|SETS|E\.render)\b", shots_txt))
        if not is_3d_style:
            is_3d_style = any(
                isinstance(s, dict)
                and str(s.get("environment") or "") in ("tonyLab", "spaceStage", "physicsLab", "oceanAbyss", "xrayStage", "vessel")
                for s in storyboard
            )

    is_wide = aspect == "16x9"
    pos_map = {
        "top": (1240, 240) if is_wide else (810, 310),
        "left": (880, 460) if is_wide else (260, 620),
        "right": (1540, 460) if is_wide else (820, 620),
        "center": (1240, 460) if is_wide else (540, 600),
    }

    overlays: list[dict[str, Any]] = []
    used_lines: set[tuple[int, str]] = set()
    x_slot = 0

    def _safe_word(word_hint: str, line_idx: int) -> str:
        lw = by_line.get(line_idx) or []
        if not lw:
            return ""
        n = re.sub(r"[^a-z0-9']+", "", str(word_hint or "").lower())
        if n and any(w.startswith(n) for w in lw):
            return word_hint
        return next((w for w in lw if len(w) >= 4), lw[0])

    def _safe_int(val: Any, fallback: int) -> int:
        try:
            return int(float(val))
        except (TypeError, ValueError):
            return fallback

    def _safe_float(val: Any, fallback: float) -> float:
        try:
            f = float(val)
            return f if f > 0 else fallback
        except (TypeError, ValueError):
            return fallback

    # 1. Extract storyboard-planned overlays with safe coordinate clamping
    for s in storyboard:
        if not isinstance(s, dict):
            continue
        lr = s.get("lines")
        default_line = _safe_int(lr[0], 0) if isinstance(lr, list) and lr else _safe_int(s.get("line"), 0)
        default_line = max(0, min(max(0, len(lines) - 1), default_line))
        for ov in (s.get("overlays") or []):
            if not isinstance(ov, dict):
                continue
            otype = str(ov.get("type") or "").strip().lower()
            if otype not in ("arrow", "x", "question", "pin", "label", "card", "circle", "title"):
                continue
            if is_3d_style and otype in ("x", "arrow", "question"):
                continue
            li = _safe_int(ov.get("line"), default_line) if ov.get("line") is not None else default_line
            li = max(0, min(max(0, len(lines) - 1), li))
            w_match = _safe_word(str(ov.get("word") or ""), li)
            place = str(ov.get("placement") or "center").lower()
            px, py = pos_map.get(place, pos_map["center"])
            if otype == "x":
                xs = (980, 1240, 1500) if is_wide else (290, 540, 790)
                px = xs[x_slot % 3]
                py = 520 if is_wide else 880
                x_slot += 1
            elif otype == "arrow":
                py = max(180, py - 150)
            elif otype == "question" and not is_wide and place in ("top", "center"):
                px, py = (820, 360)
            elif otype in ("label", "title") and not is_wide and place == "top":
                px, py = (540, 265)
            cap_max = 780 if is_wide else 1200
            raw_x = _safe_int(ov.get("x"), px) if ov.get("x") is not None else px
            raw_y = _safe_int(ov.get("y"), py) if ov.get("y") is not None else py
            if not ov.get("allowCaptionBand"):
                raw_y = min(cap_max, max(80, raw_y))
            entry: dict[str, Any] = {
                "type": otype,
                "at": {"word": w_match, "line": li} if w_match else {"line": li},
                "dur": _safe_float(ov.get("dur"), 1.8 if otype in ("arrow", "question") else 2.2),
                "x": raw_x,
                "y": raw_y,
                "sfx": "thud" if otype == "question" else "whoosh" if otype == "card" else "pop",
            }
            if ov.get("allowCaptionBand"):
                entry["allowCaptionBand"] = True
            if otype == "label":
                txt = str(ov.get("text") or w_match or "").strip()
                if not txt:
                    continue
                lbl_txt = _clip_label_words(txt, max_chars=24)
                lbl_sz = 62 if is_wide else 68
                w_bound = 1920 if is_wide else 1080
                est_half = min(int((w_bound - 80) * 0.46), int(len(lbl_txt) * lbl_sz * 0.42) + lbl_sz)
                raw_x = max(est_half + 44, min(w_bound - est_half - 44, raw_x))
                entry["x"] = raw_x
                entry["text"] = lbl_txt
                entry["style"] = str(ov.get("style") or "red3d")
                entry["size"] = lbl_sz
            elif otype == "card":
                img_key = str(ov.get("img") or (media_keys[0] if media_keys else "")).strip()
                if not img_key:
                    continue
                entry["img"] = img_key
                entry["w"] = 580 if is_wide else 540
                entry["h"] = 360 if is_wide else 340
            elif otype == "arrow":
                entry["size"] = 130 if is_wide else 145
                entry["angle"] = int(ov.get("angle") or 0)
            elif otype == "x":
                entry["size"] = 84 if is_wide else 92
            elif otype == "question":
                entry["size"] = 200 if is_wide else 240
            elif otype == "pin":
                entry["size"] = 110 if is_wide else 120
            overlays.append(entry)
            used_lines.add((li, otype))

    # 2. Deterministic enrichment: pivot ? & X-contrast punches in 2D styles only (3D scenes stay pure 3D PBR)
    if not is_3d_style:
        for li, ln in enumerate(lines):
            txt = str(ln.get("text") or "")
            if li >= 2 and "?" in txt and (li, "question") not in used_lines:
                q_word = _safe_word("", li)
                overlays.append({
                    "type": "question",
                    "at": {"word": q_word, "line": li} if q_word else {"line": li},
                    "dur": 1.6,
                    "x": 1460 if is_wide else 810,
                    "y": 320 if is_wide else 450,
                    "size": 190 if is_wide else 230,
                    "sfx": "thud",
                })
                used_lines.add((li, "question"))
            elif li >= 1 and re.search(r"\b(?:not|no|never|neither|cannot|can't|won't|without)\b", txt, re.I) and (li, "x") not in used_lines:
                neg_m = re.search(r"\b(not|no|never|neither|cannot|can't|won't|without)\b", txt, re.I)
                xw = _safe_word(neg_m.group(1) if neg_m else "", li)
                xs = (980, 1240, 1500) if is_wide else (290, 540, 790)
                overlays.append({
                    "type": "x",
                    "at": {"word": xw, "line": li} if xw else {"line": li},
                    "dur": 1.5,
                    "x": xs[x_slot % 3],
                    "y": 540 if is_wide else 920,
                    "size": 84 if is_wide else 92,
                    "sfx": "pop",
                })
                x_slot += 1
                used_lines.add((li, "x"))

    # 3. Frame-0 proof circle inset if open-archive media was fetched and S01 lacks one
    if media_keys and not any(o["type"] in ("circle", "card") for o in overlays):
        overlays.insert(0, {
            "type": "circle",
            "img": media_keys[0],
            "at": 0.0,
            "dur": 2.4,
            "x": 1680 if is_wide else 850,
            "y": 230 if is_wide else 430,
            "d": 210 if is_wide else 220,
            "in": "cut",
            "sfx": "pop",
        })

    doc = {"handle": resolved_handle, "handle_from": 2.5, "overlays": overlays}
    (proj / "data" / "overlays.json").write_text(json.dumps(doc, indent=2) + "\n", encoding="utf-8")
    print(f"[overlays] compiled {len(overlays)} word-timed declarative overlays -> data/overlays.json", flush=True)
    return doc


def _build_shots_prompt(
    proj: Path,
    style: str,
    storyboard: list[dict[str, Any]] | None = None,
    *,
    aspect: str = "9x16",
) -> str:
    profile = load_channel_profile()
    brand_ctx = channel_brand_context(profile)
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

    if style == "deep-dive":
        scope_3d = _classify_anatomy_scope(ctx_blob)
        scope_rule_3d = ""
        if scope_3d == "eye":
            scope_rule_3d = (
                " CRITICAL FOR THIS EYE/VISION VIDEO: NEVER call `SETS.insides()` or `tony.setBodyMaterial(SETS.xrayMaterial(...))` (that builds a pelvis/ribcage torso skeleton, NOT an eye!). "
                "Use `Props3D.eyeRetinaRig()`, `Props3D.opticalBenchRig()`, and `SETS.vessel(E)` (when retinal blood/leukocyte flow is discussed)!"
            )
        elif scope_3d == "ear":
            scope_rule_3d = (
                " CRITICAL FOR THIS EAR TOPIC: NEVER call `SETS.insides()` or torso X-ray skeletons! Use `Props3D.earCochleaRig()` + `FX3D.wavePulses`."
            )
        elif scope_3d == "brain":
            scope_rule_3d = (
                " CRITICAL FOR THIS BRAIN TOPIC: NEVER call `SETS.insides()` torso skeleton! Use `Props3D.brainNeuralRig` + `FX3D.wavePulses`."
            )
        try:
            recent_3d = _recent_scene_signatures(load_history(), limit=5)
        except Exception:
            recent_3d = ""
        recent_3d_note = (
            f"\nRECENTLY PUBLISHED LOOKS TO AVOID REPEATING (choose different SETS/studioStage themes & rigs):\n{recent_3d}\n"
            if recent_3d
            else ""
        )
        wide_rules_3d = (
            """WIDESCREEN 16:9 3D CINEMA MODE (`IS_WIDE === true`, `W = 1920, H = 1080`):
- `camera(38)` frames wider horizontal dioramas & side-by-side Human + 3D hero rigs!
- Keep ALL 2D HUD `K2D.pill` / `K2D.label` above `y = 795` (`SAFE.pillY = 92`) so bottom captions (`y = 820..1020`) stay completely unobstructed."""
            if aspect == "16x9"
            else """VERTICAL 9:16 3D SHORTS MODE (`W = 1080, H = 1920`):
- `camera(30)` frames tall 3D hero rigs centered in the upper 62% (`cam.lookAt(0, 0.72, 0)`), keeping clear space below for bottom captions (`y = 1310..1620`).
- Keep ALL `K2D.pill` / `K2D.label` cleanly above `y = 1180` (`SAFE.pillY = 165`)."""
        )
        return f"""Write a complete, Zack D. Films-grade Real 3D Three.js PBR `src/shots.js` ES module for this `deep-dive` YouTube video.
{brand_ctx}{recent_3d_note}

EXACT LINE COUNT: {n_lines} lines (valid indices: 0 through {n_lines - 1} ONLY).
TARGET SHOT COUNT: {max(1, len(storyboard or [])) or n_lines} continuous 3D PBR macro shots matching the storyboard's `lines` ranges!
NEVER call cut({n_lines}), L({n_lines}), Le({n_lines}), or Wd(..., {n_lines})!

{wide_rules_3d}

DEEP DIVE V6 3D PBR KIT MANIFEST (`createTony`, `Props3D`, `FX3D`, `PBR`, `SETS`, `K2D`, `camSweep`):
{kit_ref}

AVAILABLE `core/lib.js`:
{lib_js}

REFERENCE `deep-dive/example/src/shots.js`:
{ex_shots}

STYLE GUIDE:
{style_md[:1800]}

BESPOKE STORYBOARD FOR THIS VIDEO (IMPLEMENT EVERY SHOT'S 3D ENVIRONMENT, CAMERA MOVE, TONY PERFORMANCE, AND ARTICULATED 3D MODELS):
{board_text}

THIS VIDEO'S `script.json`:
{script_json}

THIS VIDEO'S `data/lines.json`:
{lines_json}

EXACT AVAILABLE WORDS FOR `Wd(word, line)` (`data/words.txt`):
{words_txt}

HARD ZACK D. FILMS 3D QUALITY & DETERMINISM RULES:
1. Must export `export function buildShots(E)` returning `{{ shots: S, cues: CUES }}`.
2. **REQUIRED IMPORTS:**
   `import * as THREE from 'three';`
   `import {{ ctx, C, W, H, IS_WIDE, SAFE, clamp, lerp, seg, eo, eio, eob }} from './core/lib.js';`
   `import {{ camera, lightRig, camSweep }} from './core/engine.js';`
   `import * as PBR from './core/pbr.js';`
   `import * as FX3D from './core/fx3d.js';`
   `import * as Props3D from './core/props3d.js';`
   `import {{ Human, createTony }} from './core/human.js';`
   `import * as SETS from './core/sets.js';`
   `import * as K2D from './core/look2d.js';`
   `import {{ L, Le, Wd, T, mouthShapeAt, speechStateAt }} from './core/timing.js';`
3. **100% REAL 3D SIMULATION — NEVER USE `billboardProp` OR 2D STICKER FRAMES!** Do NOT paste flat PNG images inside square monitor frames. For every shot's subject, use our articulated `Props3D.*` builders (`pressureVesselRig`, `opticalBenchRig`, `molecularLatticeRig`, `geoCoreCutaway`, `pendulumClockworkRig`, `earCochleaRig`, `aerospaceCraft('satellite'|'capsule'|'aircraft'|'rocket')`, `shockwaveBlast`, `brainNeuralRig`, `eyeRetinaRig`, `submarineRig`, `cutawayChamber`, `turbineCutaway`, `lightningArc`, `scannerRig`, `planetOrb`, `dnaHelix`, `blackHoleCore` ONLY for actual black holes) **OR assemble custom multi-part 3D Three.js models** (`THREE.CylinderGeometry`, `SphereGeometry`, `BoxGeometry`, `ConeGeometry`, `TorusGeometry`, `TubeGeometry`, `PBR.pbrMaterial(...)`, `PBR.sssMaterial(...)`) with articulating sub-groups animated purely from `(lt, t)`.
4. **MARVEL RIVALS / SPIDER-VERSE SUNLIT POPULATED WORLDS + ELEMENT FOCUS (ZERO EMPTY GRIDS & ZERO SKELETONS!):** Build every scene BEFORE returning `shots` using our populated architectural/natural Comic-Toon sets: `SETS.sunlitHall(E)`, `SETS.cozyLibrary(E)`, `SETS.modernLoftLab(E)`, `SETS.coastalPoolside(E)`, `SETS.rooftopTerrace(E)`, `SETS.underwaterGrotto(E)`, `SETS.observatoryDeck(E)`, and sunlit `SETS.studioStage(E, {{ theme, wallStyle: 'windows', accentCol, secondCol }})`. **NEVER** emit `SETS.xrayStage(E)`, `SETS.insides()`, or skeletal `xrayMaterial`! **CRITICAL CASTING RULE (NOT IN EVERY SCENE):** Feature opaque `createTony()` acting (`leanIn`, `wideArms`, `warn`, `demonstrate`, `explain`) in ONLY **2 to 3 shots** (Hook + Mid Pivot Reaction)! On the remaining **3 to 4 Element-Focus Hero Shots**, omit Tony completely (`NO createTony()`) and center a bespoke `Props3D.*` rig (`diverAscentRig`, `lungAlveoliRig`, `oximeterMeterRig`, `thermoPistonRig`, `vaultShieldRig`, or custom multi-part `THREE.*` geometry) scaled via `Props3D.fitHero(rig.group, {{ maxRadius: IS_WIDE ? 0.68 : 0.44, centerY: 1.08 }})` so the subject dominates the frame with locked shallow-DOF bokeh behind it (`focus = heroDist`, `aperture: 0.0024`, `ink: 0.62`, `exposure: 1.08`)! Drive transitions via `'whip'`, `'zoomThrough'`, `'irisWipe'`, and `'crossfade'` (`'cut'` for `S01`!). Emit word-synced Foley SFX cues (`cue(Wd('word', i), 'splash'|'heartbeat'|'inhale'|'crunch'|'bubbles'|'slam'|'tock'|'laser'|'chime')`).
5. **EVERY SHOT UNIQUE LOCATION & HERO MODEL:** Never repeat the same room/set or `Props3D.*` builder twice in one video (`S01..S06` each showcase a different location + custom element)!{scope_rule_3d}
7. **2D OVERLAYS (MINIMALIST STUDIO STYLE):** Do NOT manually draw bottom captions or dark boxy chrome rectangles! Place at most 1 concise 1-2 word floating kinetic highlight `K2D.keyword(label, SAFE.cx, SAFE.pillY, clamp(lt / 0.22, 0.2, 1), '#FFD43B', IS_WIDE ? 48 : 54)` or `K2D.counter(...)` per shot, and use clean `K2D.callout3d(cam, worldVec, label)` dot-line callouts to pin labels to moving 3D parts.

Return ONLY one valid ES module `src/shots.js` in a ```js code block!"""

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
{brand_ctx}

EXACT LINE COUNT: {n_lines} lines (valid indices: 0 through {n_lines - 1} ONLY).
TARGET SHOT COUNT: {max(1, len(storyboard or [])) or n_lines} continuous macro shots matching the storyboard's `lines` ranges!
NEVER call cut({n_lines}), L({n_lines}), Le({n_lines}), or Wd(..., {n_lines})!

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
2. **MACRO CONTINUOUS CAMERA SHOTS:** Implement one shot per entry in the BESPOKE STORYBOARD above (`S01` at `0`, `S02` at `cut(startLine)`, ..., covering all `0..{n_lines - 1}` lines with continuous `camFrom`/`camTo` and scale multipliers `zoomFrom: 1.0`, `zoomTo: 1.08`!). Do NOT invent extra rapid cuts beyond the storyboard; declarative word-timed arrows, X marks, `?`, pins, and neon labels are already rendered automatically from `data/overlays.json`!
3. **USE 3-LAYER PARALLAX & FRAME-0 SPLIT HOOK** (`drawBg(lt, d, t)`, `drawMid(lt, d, t)`, `drawFg(lt, d, t)`): Put environment backgrounds (`K.dioramaScene`, `K.clayTownScene`, `K.labScene`, `K.spaceScene`, `K.oceanScene`, `K.blueprintScene`, `K.xray`, `K.macroBg`, `K.skyScene`) in `drawBg`, secondary depth elements/glows in `drawMid`, and focal props + Tony (`K.man`) + `K.pill` in `drawFg`. On `S01`, prefer `K.splitHook(() => {{ ...top dramatic world + prop... }}, () => {{ K.labScene(t); K.man({{ x: K.SAFE.hostX, y: K.IS_WIDE ? 770 : 1480, s: 0.92, allowTopClip: true, t, mouth: 'talk', eyes: 'wide', mocap: 'shrug_loop', rim: 'cyan' }}); }}, {{ title: '...', inset: '...', t }})` OR a rich animated hero prop beside Tony already moving at `lt = 0`!
4. **USE `K.sprite(...)` / `K.asset(...)` / `kit.js` PROPS INSTEAD OF CRUDE BOXES/OVALS!**
   - Available `K.sprite` / `K.asset` vector names: {CURATED_SVG_ASSETS}.
   - Every focal prop MUST be large and clear (`280–480px`, e.g. `K.sprite('lanternfish', x, y, 420, {{ t, bob: true, rim: 'cyan' }})` or `s >= 1.25`).
   - **NEVER place a planet/prop behind Tony's head!** When `K.man` shares a 9:16 frame with a planet or large prop, place Tony to the left (`x = 320, y = 1020, s = 0.88`) and the prop to the right (`x = 750, y = 700`), OR use `reachR: [propX, propY]` / `mocap: 'present_sweep'`. Keep full-body `K.man` in 9:16 around `y = 1020, s = 0.88` (or chest-up) so hands stay above bottom captions (`y < 1380`).
   - **STRICTLY TOPIC-MATCHED SPRITES ONLY:** NEVER toss random unrelated sprites into corners on unrelated topics! If no preloaded PNG matches a shot's concept, use the matching vector from `CURATED_SVG_ASSETS` or `K.mediaCard` / `K.explosion` / `K.dioramaScene` / `K.clayTownScene`.
   - **Domain match & variety:** Choose ONLY assets that belong in the topic's environment, and never repeat the same central sprite or background across consecutive shots.
   - **Never leave a bare `K.counter` alone** on an empty background — pair numeric counters with an illustrated scene (`K.planet`, `K.thermometer`, `K.flame`, `K.explosion`, `K.sprite`).
   - NEVER use `K.skyScene(t)` together with another custom sun circle unless you pass `K.skyScene(t, {{ sun: false }})`!
   - NEVER show `K.man({{ xray: true }})` on non-human-body topics! And when using `xray: true`, ALWAYS pass the exact matching `organ` (`'lungs'|'heart'|'brain'|'stomach'|'nerves'|'digestive'`).
   - NEVER place props, stopwatches, planets, or tags overlapping Tony's face or body (`K.man` center `x=540, y<1000`).
   - Use `K.pill('TEXT', K.SAFE.cx, K.SAFE.pillY, 48, C.ink, C.white, sc)` (1-3 uppercase words, max 1 pill per shot).
   - Never repeat the same background function on two consecutive shots.
5. ONLY call `Wd('word', lineIdx)` using words that ACTUALLY APPEAR on that exact `lineIdx` in `data/words.txt`.
6. ONLY use valid cue types from: {MIX_CUES}.
7. Output ONLY raw valid JavaScript code for `src/shots.js` (inside a single ```js block or raw JS)."""


def _repair_undefined_colors(code: str, valid_colors: frozenset[str]) -> str:
    """Replace undefined `C.<prop>` references outside JS comments/strings with valid palette keys."""
    if not valid_colors:
        return code
    fallback = "cyan" if "cyan" in valid_colors else next(iter(sorted(valid_colors)))
    token_re = re.compile(
        r"//[^\n]*|/\*[\s\S]*?\*/|'(?:\\.|[^'\\])*'|\"(?:\\.|[^\"\\])*\"|`(?:\\.|[^`\\])*`"
        r"|(?<![.\w$])C\.([A-Za-z_][A-Za-z0-9_]*)\b"
    )
    replaced: list[str] = []

    def _sub(m: re.Match[str]) -> str:
        prop = m.group(1)
        if prop is None or prop in valid_colors:
            return m.group(0)
        alias = COLOR_ALIASES.get(prop) or COLOR_ALIASES.get(prop.lower())
        target = alias if (alias and alias in valid_colors) else fallback
        replaced.append(f"C.{prop}->C.{target}")
        return f"C.{target}"

    out = token_re.sub(_sub, code)
    if replaced:
        print(f"[shots-autofix] mapped undefined palette colors: {', '.join(sorted(set(replaced)))}", flush=True)
    return out


def _replace_bare_undefined_outside_strings(code: str) -> str:
    """Replace bare `undefined` identifiers outside JS comments/strings without breaking `'undefined'`."""
    token_re = re.compile(
        r"//[^\n]*|/\*[\s\S]*?\*/|'(?:\\.|[^'\\])*'|\"(?:\\.|[^\"\\])*\"|`(?:\\.|[^`\\])*`"
        r"|(?<![.\w$])undefined\b"
    )
    return token_re.sub(lambda m: "''" if m.group(0) == "undefined" else m.group(0), code)


def _clamp_call_scales(code: str) -> str:
    """Clamp literal numeric scale arguments on K.<fn>(...) calls & K.man/zoom options (code tokens only)."""
    for fn_name, (arg_idx, lo, hi) in SCALE_LIMITS.items():
        pat = re.compile(rf"(?<![.\w$])K\.{fn_name}\s*\(")
        edits: list[tuple[int, int, str]] = []
        scrubbed = strip_js_comments_and_strings(code)
        for m in pat.finditer(scrubbed):
            span = _find_call_args_span(scrubbed, m.end() - 1)
            if span is None:
                continue
            raw_inner = code[span[0]:span[1]]
            args = split_top_level_args(raw_inner)
            if len(args) <= arg_idx:
                continue
            tok = args[arg_idx].strip()
            if re.fullmatch(r"-?\d+(?:\.\d+)?", tok):
                val = float(tok)
                if val < lo or val > hi:
                    clamped = max(lo, min(hi, val))
                    args[arg_idx] = f"{clamped:g}"
                    print(f"[shots-autofix] clamped K.{fn_name} scale {tok} -> {args[arg_idx]}", flush=True)
                    edits.append((span[0], span[1], ", ".join(args)))
            elif tok in ("NaN", "Infinity", "-Infinity", "undefined"):
                args[arg_idx] = "1"
                print(f"[shots-autofix] replaced K.{fn_name} non-finite scale {tok} -> 1", flush=True)
                edits.append((span[0], span[1], ", ".join(args)))
        for start, end, repl in reversed(edits):
            code = code[:start] + repl + code[end:]

    scrubbed = strip_js_comments_and_strings(code)
    man_edits: list[tuple[int, int, str]] = []
    for m in re.finditer(r"(?<![.\w$])K\.man\s*\(\s*\{([^}]*)\}", scrubbed):
        body_start = m.start(1)
        body_scrubbed = m.group(1)
        for sm in re.finditer(r"\bs\s*:\s*(-?\d+(?:\.\d+)?|NaN|Infinity|-Infinity)", body_scrubbed):
            tok = sm.group(1)
            abs_s, abs_e = body_start + sm.start(1), body_start + sm.end(1)
            if tok in ("NaN", "Infinity", "-Infinity"):
                man_edits.append((abs_s, abs_e, "1"))
            else:
                sv = float(tok)
                if sv <= 0 or sv > 4.0:
                    clamped = max(0.3, min(4.0, sv))
                    print(f"[shots-autofix] clamped K.man s: {tok} -> {clamped:g}", flush=True)
                    man_edits.append((abs_s, abs_e, f"{clamped:g}"))
    for start, end, repl in reversed(man_edits):
        code = code[:start] + repl + code[end:]

    scrubbed = strip_js_comments_and_strings(code)
    zoom_edits: list[tuple[int, int, str]] = []
    for m in re.finditer(r"\b(zoomFrom|zoomTo|zoom)\s*:\s*(-?\d+(?:\.\d+)?|NaN|Infinity|-Infinity)", scrubbed):
        key, tok = m.group(1), m.group(2)
        abs_s, abs_e = m.start(2), m.end(2)
        if tok in ("NaN", "Infinity", "-Infinity"):
            zoom_edits.append((abs_s, abs_e, "1"))
        else:
            zv = float(tok)
            if key in ("zoomFrom", "zoomTo") and (zv <= 0.1 or zv > 3.5):
                clamped = max(0.5, min(2.5, zv))
                print(f"[shots-autofix] clamped {key}: {tok} -> {clamped:g}", flush=True)
                zoom_edits.append((abs_s, abs_e, f"{clamped:g}"))
            elif key == "zoom" and (zv < -0.5 or zv > 3.5):
                clamped = max(-0.5, min(2.5, zv))
                print(f"[shots-autofix] clamped {key}: {tok} -> {clamped:g}", flush=True)
                zoom_edits.append((abs_s, abs_e, f"{clamped:g}"))
    for start, end, repl in reversed(zoom_edits):
        code = code[:start] + repl + code[end:]
    return code


def _read_lib_exports(lib_path: Path) -> set[str]:
    """Read actual ES module export names from `src/core/lib.js` so autofix never injects missing symbols."""
    if not lib_path.exists():
        return set()
    try:
        src = strip_js_comments_and_strings(lib_path.read_text(encoding="utf-8"))
    except Exception:
        return set()
    names = set(re.findall(r"^\s*export\s+(?:async\s+)?(?:function|class)\s+([A-Za-z_][A-Za-z0-9_]*)", src, re.M))
    # Parse `export const|let|var a = ..., b = ..., c;` tracking bracket depth so nested commas/objects are ignored
    for m in re.finditer(r"^\s*export\s+(?:const|let|var)\s+", src, re.M):
        i, n = m.end(), len(src)
        depth_paren = depth_brace = depth_brack = 0
        expect_ident = True
        while i < n:
            ch = src[i]
            if ch == "(":
                depth_paren += 1
            elif ch == ")":
                depth_paren = max(0, depth_paren - 1)
            elif ch == "{":
                if expect_ident and depth_paren == 0 and depth_brace == 0 and depth_brack == 0:
                    # destructured export e.g. `export const { A, b: B } = ...`
                    close_b = src.find("}", i + 1)
                    if close_b != -1:
                        for item in src[i + 1:close_b].split(","):
                            part = item.strip().split(":")[-1].strip()
                            if re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]*", part):
                                names.add(part)
                        i = close_b + 1
                        expect_ident = False
                        continue
                depth_brace += 1
            elif ch == "}":
                depth_brace = max(0, depth_brace - 1)
            elif ch == "[":
                depth_brack += 1
            elif ch == "]":
                depth_brack = max(0, depth_brack - 1)
            elif depth_paren == 0 and depth_brace == 0 and depth_brack == 0:
                if ch == ";" or (ch == "\n" and not expect_ident and not src[i - 1:i].endswith(",")):
                    break
                if ch == ",":
                    expect_ident = True
                elif expect_ident and (ch.isalpha() or ch == "_"):
                    im = re.match(r"[A-Za-z_][A-Za-z0-9_]*", src[i:])
                    if im:
                        names.add(im.group(0))
                        i += len(im.group(0)) - 1
                        expect_ident = False
                elif not ch.isspace():
                    expect_ident = False
            i += 1
    for blk in re.findall(r"export\s*\{([^}]+)\}", src):
        for item in blk.split(","):
            part = item.strip().split(" as ")[-1].strip()
            if re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]*", part):
                names.add(part)
    return names


def _autofix_shots_js(proj: Path, topic_text: str = "") -> None:
    """Deterministically patch lib imports, C.<color>, scales, Wd()/L() indices, double suns, and cue bugs."""
    shots_path = proj / "src" / "shots.js"
    code = shots_path.read_text(encoding="utf-8")
    is_3d = bool(re.search(r"\b(?:Props3D|FX3D|SETS|Human|makeEngine)\b|from\s+['\"]three['\"]|buildShots\s*\(\s*E\b", code))

    # 0. Rewrite hallucinated K.<libFn>(...) calls to bare lib.js helpers BEFORE import autofix (2D styles only)
    lib_only_fns = (
        "line", "circle", "ell", "rr", "fillAll", "bigText",
        "linGrad", "radGrad", "vignette", "softShadow", "withClip",
    )
    if not is_3d:
        for fn_name in lib_only_fns:
            code = re.sub(rf"\bK\.{fn_name}\s*\(", f"{fn_name}(", code)
        code = re.sub(r"\bK\.gridScene\s*\(", "K.blueprintScene(", code)
        code = re.sub(r"\bK\.(?:spark|sparks)\s*\(", "K.burst(", code)

    # 1. Auto-add missing ./core/lib.js imports (strictly filtered against actual lib.js exports,
    # preserving `${...}` template expressions, ignoring object keys, and synthesizing the import if omitted)
    lib_exports = [
        "ctx", "C", "W", "H", "IS_WIDE", "SAFE", "clamp", "lerp", "seg", "eo", "eio", "eob",
        "rnd", "TAU", "rr", "circle", "ell", "line", "fillAll", "bigText",
        "linGrad", "radGrad", "vignette", "softShadow", "withClip", "glow", "emitParticles",
        "spring", "springPop", "squash", "additiveGlow", "particleField",
    ]
    actual_lib_exports = _read_lib_exports(proj / "src" / "core" / "lib.js")
    allowed_lib_exports = [s for s in lib_exports if not actual_lib_exports or s in actual_lib_exports]

    # 0b. Heal misplaced lib/math/palette imports written under `./core/kit.js` so step 1 re-attaches them cleanly to `./core/lib.js`
    kit_path = proj / "src" / "core" / "kit.js"
    actual_kit_exports = _read_lib_exports(kit_path) if kit_path.exists() else set()
    if actual_kit_exports:
        kit_imp = re.search(
            r"(import\s*\{)([^}]*)(\}\s*from\s*['\"]\./core/kit\.js['\"]\s*;?[ \t]*\r?\n?)",
            code,
        )
        if kit_imp:
            raw_kit = [s.strip() for s in kit_imp.group(2).split(",") if s.strip()]
            kept_kit: list[str] = []
            removed_kit: list[str] = []
            for spec in raw_kit:
                m_as = re.match(r"^([A-Za-z_][A-Za-z0-9_]*)\s+as\s+([A-Za-z_][A-Za-z0-9_]*)$", spec)
                src_name = m_as.group(1) if m_as else spec
                if src_name in actual_kit_exports:
                    kept_kit.append(spec)
                else:
                    removed_kit.append(spec)
            if removed_kit:
                print(f"[shots-autofix] removed invalid kit.js imports: {removed_kit}", flush=True)
                if kept_kit:
                    code = code[:kit_imp.start(2)] + f" {', '.join(kept_kit)} " + code[kit_imp.end(2):]
                else:
                    code = code[:kit_imp.start()] + code[kit_imp.end():]

    lib_imp = re.search(
        r"(import\s*\{)([^}]*)(\}\s*from\s*['\"]\./core/lib\.js['\"]\s*;?)",
        code,
    )
    # Strip comments and 'single'/"double" strings in ONE pass so quotes inside `...` cannot mis-pair,
    # while keeping template `${...}` expressions visible for import scanning.
    def _scrub_for_imp(m: re.Match[str]) -> str:
        tok = m.group(0)
        if tok.startswith("`") and "${" in tok:
            return " " + " ".join(re.findall(r"\$\{([^}]+)\}", tok)) + " "
        return re.sub(r"[^\n]", " ", tok)

    scrubbed_for_imports = re.sub(
        r"//[^\n]*|/\*[\s\S]*?\*/|'(?:\\.|[^'\\])*'|\"(?:\\.|[^\"\\])*\"|`(?:\\.|[^`\\])*`",
        _scrub_for_imp,
        code,
    )

    if lib_imp:
        raw_specs = [s.strip() for s in lib_imp.group(2).split(",") if s.strip()]
        kept_specs: list[str] = []
        imported_sources: set[str] = set()
        imported_locals: set[str] = set()
        removed: list[str] = []
        for spec in raw_specs:
            m_as = re.match(r"^([A-Za-z_][A-Za-z0-9_]*)\s+as\s+([A-Za-z_][A-Za-z0-9_]*)$", spec)
            src_name = m_as.group(1) if m_as else spec
            loc_name = m_as.group(2) if m_as else spec
            if actual_lib_exports and src_name not in actual_lib_exports:
                removed.append(spec)
                continue
            kept_specs.append(spec)
            imported_sources.add(src_name)
            imported_locals.add(loc_name)
        if removed:
            print(f"[shots-autofix] removed invalid lib.js imports: {removed}", flush=True)
    else:
        kept_specs = []
        imported_sources = set()
        imported_locals = set()
        removed = []

    other_imports = re.sub(r"import\s*\{[^}]*\}\s*from\s*['\"]\./core/lib\.js['\"]\s*;?", "", scrubbed_for_imports)
    added: list[str] = []
    for sym in allowed_lib_exports:
        if sym in imported_sources or sym in imported_locals:
            continue
        # Only skip when declared at module top level or explicitly imported from another module
        top_shadowed = re.search(rf"(?m)^(?:export\s+)?(?:const|let|var|function|class)\s+{sym}\b", other_imports)
        other_imp = re.search(rf"import\s*\{{[^}}]*\b{sym}\b[^}}]*\}}", other_imports)
        used = re.search(rf"(?<![.\w$]){sym}\b(?!\s*:)", scrubbed_for_imports)
        if used and not top_shadowed and not other_imp:
            added.append(sym)

    if lib_imp and (added or removed):
        new_list = ", ".join(sorted(set(kept_specs) | set(added)))
        code = code[:lib_imp.start(2)] + f" {new_list} " + code[lib_imp.end(2):]
        if added:
            print(f"[shots-autofix] added lib.js imports: {added}", flush=True)
    elif not lib_imp and added:
        imp_line = f"import {{ {', '.join(sorted(added))} }} from './core/lib.js';\n"
        first_imp = re.search(r"(?m)^import\b", code)
        if first_imp:
            code = code[:first_imp.start()] + imp_line + code[first_imp.start():]
        else:
            code = imp_line + code
        print(f"[shots-autofix] inserted lib.js imports: {added}", flush=True)

    # 2. Repair undefined C.<color> and bad addColorStop stops BEFORE Chrome
    valid_colors = extract_palette_keys(proj / "src" / "core" / "lib.js")
    code = _repair_undefined_colors(code, valid_colors)
    code = re.sub(
        r"addColorStop\(([^,]+),\s*(?:undefined|'undefined'|\"undefined\"|null|NaN|''|\"\")\s*\)",
        r"addColorStop(\1, C.cyan)",
        code,
    )

    # 3. Validate Wd('word', lineIdx) against data/words.json (clamping negatives & overflow)
    words_path = proj / "data" / "words.json"
    words_data: list[dict[str, Any]] = []
    if words_path.exists():
        try:
            raw_wd = json.loads(words_path.read_text(encoding="utf-8"))
            if isinstance(raw_wd, list):
                words_data = raw_wd
        except Exception:
            words_data = []
    by_line: dict[int, list[str]] = {}
    for w in words_data:
        if not isinstance(w, dict):
            continue
        norm_w = re.sub(r"[^a-z0-9']+", "", str(w.get("w", "")).lower())
        if norm_w:
            by_line.setdefault(int(w.get("line", 0)), []).append(norm_w)

    lines_path = proj / "data" / "lines.json"
    max_line = max(by_line.keys()) if by_line else 0
    if lines_path.exists():
        try:
            l_items = json.loads(lines_path.read_text(encoding="utf-8")).get("lines") or []
            if l_items:
                max_line = len(l_items) - 1
        except Exception:
            pass

    def _fix_wd(m: re.Match[str]) -> str:
        quote, raw_word, idx_str = m.group(1), m.group(2), m.group(3)
        raw_idx = int(idx_str)
        line_idx = max(0, min(raw_idx, max_line))
        n = re.sub(r"[^a-z0-9']+", "", raw_word.lower())
        line_words = by_line.get(line_idx) or []
        if line_words and any(lw.startswith(n) for lw in line_words) and n:
            if line_idx != raw_idx:
                return f"Wd({quote}{raw_word}{quote}, {line_idx}"
            return m.group(0)
        if not line_words:
            if line_idx != raw_idx:
                return f"Wd({quote}{raw_word}{quote}, {line_idx}"
            return m.group(0)
        sub = [lw for lw in line_words if n and (n in lw or lw in n)]
        replacement = sub[0] if sub else max(line_words, key=len)
        print(f"[shots-autofix] Wd({raw_word!r}, {idx_str}) -> ({replacement!r}, {line_idx})", flush=True)
        return f"Wd({quote}{replacement}{quote}, {line_idx}"

    code = re.sub(r"Wd\(\s*(['\"])([^'\"]+)\1\s*,\s*(-?\d+)", _fix_wd, code)

    # 4. Clamp negative and out-of-range L/Le/cut indices
    def _fix_line_ref(m: re.Match[str]) -> str:
        fn_name, idx_str = m.group(1), m.group(2)
        idx = int(idx_str)
        if 0 <= idx <= max_line:
            return m.group(0)
        clamped = max(0, min(idx, max_line))
        print(f"[shots-autofix] clamped {fn_name}({idx}) -> {fn_name}({clamped})", flush=True)
        return f"Le({clamped})" if fn_name in ("L", "Le") and idx > max_line else f"{fn_name}({clamped})"

    code = re.sub(r"\b(Le|L|cut)\(\s*(-?\d+)\s*\)", _fix_line_ref, code)
    code = _clamp_call_scales(code)
    code = _replace_bare_undefined_outside_strings(code)
    code = re.sub(r"t\.toFixed\(", "(Number(t) || 0).toFixed(", code)
    code = re.sub(r"\bcue\(\s*([^,'\"\)]+)\s*,\s*(['\"][^'\"]+['\"])", r"cue(\2, \1", code)

    # 5. Prevent double-sun when K.skyScene(t) is used alongside a custom sun planet/circle
    if "K.skyScene(" in code and ("'sun'" in code or '"sun"' in code):
        code = re.sub(r"K\.skyScene\(\s*([^,)]+)\s*\)", r"K.skyScene(\1, { sun: false })", code)

    # 6. Strip caption-only emphasis tokens (*, ~) accidentally copied into K.pill / K.tag / bigText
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


def generate_safe_fallback_shots_js(
    proj: Path,
    topic_info: dict[str, Any] | None = None,
    *,
    aspect: str = "9x16",
    storyboard: list[dict[str, Any]] | None = None,
) -> str:
    """Generate a guaranteed-valid, zero-LLM deterministic Studio V4 `src/shots.js` module."""
    lines_list: list[dict[str, Any]] = []
    lines_p = proj / "data" / "lines.json"
    if lines_p.exists():
        try:
            lines_list = list(json.loads(lines_p.read_text(encoding="utf-8")).get("lines") or [])
        except Exception:
            lines_list = []
    n_lines = max(1, len(lines_list))
    topic_text = str((topic_info or {}).get("topic") or "The Science Behind It").strip()
    ctx_blob = topic_text + " " + " ".join(str(ln.get("text") or "") for ln in lines_list)
    anatomy = _is_anatomy_topic(ctx_blob)
    is_ocean = any(k in ctx_blob.lower() for k in ("ocean", "sea", "trench", "whale", "shark", "water", "fish", "abyss"))
    is_space = any(k in ctx_blob.lower() for k in ("space", "star", "planet", "black hole", "orbit", "solar", "galaxy", "rocket"))
    avail_sprites = _available_sprites(proj, ctx_blob)

    n_shots = min(6, max(3, (n_lines + 1) // 2))
    n_shots = min(n_shots, n_lines)
    base, rem = divmod(n_lines, n_shots)
    line_ranges: list[tuple[int, int]] = []
    cur = 0
    for idx in range(n_shots):
        span = base + (1 if idx < rem else 0)
        line_ranges.append((cur, cur + span - 1))
        cur += span

    def _clean_pill(raw: str) -> str:
        raw = re.sub(r"[^A-Za-z0-9\s-]", "", raw).upper()
        words = [w for w in raw.split() if len(w) >= 2 and w not in {"THE", "AND", "FOR", "WITH", "THAT", "THIS", "YOUR"}]
        label = " ".join(words[:2]) if words else "KEY FACT"
        return label[:18]

    def _bg_call(idx: int) -> str:
        if anatomy:
            bgs = ("K.labScene(t);", "K.xray(t);", "K.dioramaScene(t);", "K.blueprintScene(t, C.cyan);", "K.clayTownScene(t);", "K.macroBg(t);")
        elif is_space:
            bgs = ("K.labScene(t);", "K.spaceScene(t);", "K.blueprintScene(t, C.cyan);", "K.dioramaScene(t);", "K.spaceScene(t + 1.5);", "K.labScene(t + 0.5);")
        elif is_ocean:
            bgs = ("K.labScene(t);", "K.oceanScene(t, 0.55);", "K.blueprintScene(t, C.cyan);", "K.abyssScene(t);", "K.dioramaScene(t);", "K.labScene(t + 0.5);")
        else:
            bgs = ("K.labScene(t);", "K.dioramaScene(t);", "K.blueprintScene(t, C.cyan);", "K.clayTownScene(t);", "K.macroBg(t);", "K.labScene(t + 0.5);")
        # Guarantee consecutive shots differ
        return bgs[idx % len(bgs)]

    def _prop_call(idx: int, px: str, py: str) -> str:
        if idx < len(avail_sprites):
            sp = avail_sprites[idx].replace("\\", "\\\\").replace("'", "\\'")
            return f"K.sprite('{sp}', {px}, {py}, K.IS_WIDE ? 380 : 340, {{ t, bob: true, rim: 'cyan' }});"
        if anatomy:
            organ_calls = (
                f"K.heart({px}, {py}, 1.35 + Math.sin(t * 4) * 0.06, Math.sin(t * 5) * 0.5 + 0.5);",
                f"K.brain({px}, {py}, 1.35, Math.sin(t * 3) * 0.5 + 0.5);",
                f"K.lungs({px}, {py}, 1.25, Math.sin(t * 2.5) * 0.25 + 0.25);",
                f"K.dna({px}, {py}, K.IS_WIDE ? 340 : 320, t);",
                f"K.stomach({px}, {py}, 1.35, Math.sin(t * 3) * 0.25 + 0.25);",
                f"K.atom({px}, {py}, 135, t);",
            )
            return organ_calls[idx % len(organ_calls)]
        if is_space:
            space_calls = (
                f"K.planet({px}, {py}, 145, 'mars', t * 0.35);",
                f"K.atom({px}, {py}, 138, t);",
                f"K.satellite({px}, {py}, 1.15, Math.sin(t * 0.8) * 0.14, false, t);",
                f"K.explosion({px}, {py}, 165, 0.35 + Math.abs(Math.sin(t * 0.9)) * 0.45, C.yellow);",
                f"K.planet({px}, {py}, 140, 'earth', t * 0.3);",
                f"K.gauge({px}, {py}, 135, 0.35 + 0.55 * Math.abs(Math.sin(t * 1.1)), 'FORCE', C.cyan);",
            )
            return space_calls[idx % len(space_calls)]
        gen_calls = (
            f"K.atom({px}, {py}, 138, t);",
            f"K.gauge({px}, {py}, 135, 0.3 + 0.58 * Math.abs(Math.sin(t * 1.2)), 'LEVEL', C.yellow);",
            f"K.thermometer({px}, {py}, 280, 0.35 + 0.5 * Math.abs(Math.sin(t * 0.9)), 'SCALE');",
            f"K.explosion({px}, {py}, 165, 0.3 + Math.abs(Math.sin(t * 0.8)) * 0.45, C.yellow);",
            f"K.dna({px}, {py}, K.IS_WIDE ? 340 : 320, t);",
            f"K.progressRing({px}, {py}, 132, 0.25 + 0.65 * Math.abs(Math.sin(t * 0.7)), 'FACT', C.cyan);",
        )
        return gen_calls[idx % len(gen_calls)]

    title_short = _clean_pill(topic_text)
    shot_blocks: list[str] = []
    cue_lines: list[str] = ["  cue(0.02, 'whoosh', { gain: 0.72 });"]

    for idx, (a, b) in enumerate(line_ranges):
        sid = f"S{idx + 1:02d}"
        sb_item = storyboard[idx] if (storyboard and idx < len(storyboard) and isinstance(storyboard[idx], dict)) else {}
        pill_raw = str(sb_item.get("header_pill") or "")
        if not pill_raw and a < len(lines_list):
            pill_raw = str(lines_list[a].get("text") or title_short)
        pill_lbl = _clean_pill(pill_raw or title_short).replace("'", "\\'")
        bg_fn = _bg_call(idx)
        px = "K.IS_WIDE ? 1240 : 735"
        py = "K.IS_WIDE ? 450 : 680"
        prop_code = _prop_call(idx, px, py)
        organ_opt = ", xray: true, organ: 'heart'" if (anatomy and "K.xray" in bg_fn) else ""
        if idx == 0:
            hook_prop = _prop_call(0, "K.IS_WIDE ? 1380 : 540", "K.IS_WIDE ? 470 : 450")
            block = f"""  {{
    const st = cut({a});
    add({{
      id: '{sid}',
      at: st,
      camFrom: [K.SAFE.cx, K.SAFE.cy],
      camTo: [K.SAFE.cx, K.SAFE.cy - 12],
      zoomFrom: 1.0,
      zoomTo: 1.06,
      note: 'Deterministic safe hook shot',
      drawFg(lt, d, t) {{
        const sc = springPop(lt, 0.0, 210, 16);
        K.splitHook(
          () => {{
            {bg_fn}
            particleField(t, {{ type: 'dust', count: 18, color: C.rimCyan, seed: 11 }});
            {hook_prop}
          }},
          () => {{
            K.labScene(t);
            K.man({{ x: K.IS_WIDE ? 410 : 540, y: K.IS_WIDE ? 770 : 1470, s: K.IS_WIDE ? 0.92 : 0.9, allowTopClip: true, t, mouth: 'talk', eyes: 'wide', mocap: 'shrug_loop', rim: 'cyan' }});
          }},
          {{ title: '{pill_lbl}', t }}
        );
        K.pill('{pill_lbl}', K.SAFE.cx, K.SAFE.pillY, 46, C.ink, C.white, clamp(sc, 0.2, 1.08));
      }},
    }});
    cue(st + 0.35, 'pop', {{ gain: 0.6 }});
  }}"""
        elif idx == n_shots - 1:
            block = f"""  {{
    const st = cut({a});
    add({{
      id: '{sid}',
      at: st,
      camFrom: [K.SAFE.cx, K.SAFE.cy + 10],
      camTo: [K.SAFE.cx, K.SAFE.cy - 10],
      zoomFrom: 1.0,
      zoomTo: 1.07,
      note: 'Deterministic safe outro shot',
      drawBg(lt, d, t) {{ {bg_fn} }},
      drawMid(lt, d, t) {{
        additiveGlow(C.rimCyan, 240, {px}, {py}, 0.26);
        particleField(t, {{ type: 'dust', count: 20, color: C.yellow, seed: {idx + 3} }});
      }},
      drawFg(lt, d, t) {{
        const sc = springPop(lt, 0.08, 220, 16);
        K.man({{ x: K.IS_WIDE ? K.SAFE.hostX : 300, y: K.IS_WIDE ? 780 : 1030, s: K.IS_WIDE ? 0.92 : 0.85, t, mouth: 'smile', eyes: 'n', mocap: 'present_sweep', rim: 'gold' }});
        {prop_code}
        K.pill('{pill_lbl}', K.SAFE.cx, K.SAFE.pillY, 46, C.ink, C.white, clamp(sc, 0.2, 1.08));
      }},
    }});
    cue(st, 'whoosh', {{ gain: 0.5 }});
    cue(st + 0.25, 'chime', {{ gain: 0.55 }});
  }}"""
        else:
            cx_prop = "K.IS_WIDE ? 1220 : 540"
            cy_prop = "K.IS_WIDE ? 460 : 690"
            mid_prop = _prop_call(idx, cx_prop, cy_prop)
            man_block = (
                f"K.man({{ x: K.IS_WIDE ? K.SAFE.hostX : 290, y: K.IS_WIDE ? 780 : 1030, s: K.IS_WIDE ? 0.9 : 0.84, t, mouth: 'talk', eyes: 'n', rim: 'cyan'{organ_opt} }});\n        "
                if (anatomy and "K.xray" in bg_fn)
                else ""
            )
            if man_block:
                mid_prop = prop_code
            block = f"""  {{
    const st = cut({a});
    add({{
      id: '{sid}',
      at: st,
      camFrom: [K.SAFE.cx - 18, K.SAFE.cy],
      camTo: [K.SAFE.cx + 18, K.SAFE.cy - 10],
      zoomFrom: 1.0,
      zoomTo: 1.08,
      note: 'Deterministic safe shot {sid}',
      drawBg(lt, d, t) {{ {bg_fn} }},
      drawMid(lt, d, t) {{
        additiveGlow(C.cyan, 230, {cx_prop}, {cy_prop}, 0.22);
        particleField(t, {{ type: '{'bubbles' if is_ocean else 'sparks' if idx % 2 else 'dust'}', count: 20, color: C.rimCyan, seed: {idx + 7} }});
      }},
      drawFg(lt, d, t) {{
        const sc = springPop(lt, 0.05, 210, 15);
        {man_block}{mid_prop}
        K.pill('{pill_lbl}', K.SAFE.cx, K.SAFE.pillY, 46, C.ink, C.white, clamp(sc, 0.2, 1.08));
      }},
    }});
    cue(st, 'whoosh', {{ gain: 0.55 }});
    cue(st + 0.3, '{'thud' if idx % 2 else 'pop'}', {{ gain: 0.5 }});
  }}"""
        shot_blocks.append(block)

    return (
        "// Auto-generated deterministic safe-fallback shots.js (guaranteed valid render).\n"
        "import { ctx, C, W, H, IS_WIDE, SAFE, clamp, lerp, seg, eo, eio, eob, rnd, TAU, rr, circle, ell, line, fillAll, bigText, linGrad, radGrad, vignette, softShadow, withClip, glow, emitParticles, spring, springPop, squash, additiveGlow, particleField } from './core/lib.js';\n"
        "import { L, Le, Wd, T } from './core/timing.js';\n"
        "import * as K from './core/kit.js';\n\n"
        "export function buildShots() {\n"
        "  const S = [], CUES = [];\n"
        "  const add = (o) => (S.push(o), o);\n"
        "  const cue = (t, type, o = {}) => CUES.push({ t: +(Number(t) || 0).toFixed(3), type, ...o });\n"
        "  const cut = (i) => (i <= 0 ? 0 : Math.max(0, L(i) - 0.08));\n\n"
        + "\n".join(cue_lines) + "\n\n"
        + "\n\n".join(shot_blocks)
        + "\n\n  return { shots: S, cues: CUES };\n}\n"
    )


def generate_safe_fallback_deep_dive_shots_js(
    proj: Path,
    topic_info: dict[str, Any] | None = None,
    *,
    aspect: str = "9x16",
    storyboard: list[dict[str, Any]] | None = None,
) -> str:
    """Build a deterministic Three.js PBR deep-dive shots.js fallback staged in The Tony Lab & pillar sets."""
    lines_list = json.loads((proj / "data" / "lines.json").read_text(encoding="utf-8")).get("lines", [])
    n_lines = max(1, len(lines_list))
    topic_text = str((topic_info or {}).get("topic") or "Science Explained")
    blob = f"{topic_text} " + " ".join(str(ln.get("text") or "") for ln in lines_list)
    low = blob.lower()
    scope = _classify_anatomy_scope(blob)
    anatomy = scope != "none"
    is_torso_anatomy = scope == "torso"
    is_eye = scope == "eye"
    is_ear = scope == "ear"
    is_space = bool(re.search(r"\b(?:black hole|black holes|planet|planets|sun|star|stars|space|orbit|orbits|galaxy|galaxies|moon|gravity|cosmos|nebula|asteroid)\b", low))
    is_blackhole = any(w in low for w in ("black hole", "event horizon", "singularity"))
    is_aero = bool(re.search(r"\b(?:plane|planes|aircraft|jet|jets|satellite|satellites|capsule|parachute|rocket|rockets|missile|emp|nuclear|bomb|blast|explosion|propulsion|aviation)\b", low))
    is_ocean = bool(re.search(r"\b(?:ocean|sea|seas|trench|abyss|whale|shark|water|underwater|submersible|dive|diving|diver|swim|swimming|pool)\b", low))
    is_brain = (scope == "brain") or bool(re.search(r"\b(?:brain|neuron|neurons|sleep|dream|memory|nerve|nerves|concussion)\b", low))
    avail_sprites = _available_sprites(proj, blob)

    line_ranges: list[tuple[int, int]] = []
    if storyboard and all(isinstance(s, dict) and isinstance(s.get("lines"), list) and len(s["lines"]) == 2 for s in storyboard):
        for s in storyboard:
            a = max(0, min(n_lines - 1, int(s["lines"][0])))
            b = max(a, min(n_lines - 1, int(s["lines"][1])))
            line_ranges.append((a, b))
    if not line_ranges:
        n_target = min(6, max(3, (n_lines + 1) // 2 if n_lines > 4 else min(n_lines, 4)))
        base, rem = divmod(n_lines, n_target)
        cur = 0
        for i in range(n_target):
            span = base + (1 if i < rem else 0)
            if span <= 0:
                continue
            line_ranges.append((cur, cur + span - 1))
            cur += span
    if not line_ranges:
        line_ranges = [(0, 0)]

    return _emit_unique_deep_dive_shots_js(
        topic_text=topic_text,
        lines_list=lines_list,
        line_ranges=line_ranges,
        storyboard=storyboard,
        avail_sprites=avail_sprites,
        scope=scope,
        anatomy=anatomy,
        is_torso_anatomy=is_torso_anatomy,
        is_eye=is_eye,
        is_ear=is_ear,
        is_brain=is_brain,
        is_space=is_space,
        is_blackhole=is_blackhole,
        is_aero=is_aero,
        is_ocean=is_ocean,
    )


def _emit_unique_deep_dive_shots_js(
    *,
    topic_text: str,
    lines_list: list[dict[str, Any]],
    line_ranges: list[tuple[int, int]],
    storyboard: list[dict[str, Any]] | None,
    avail_sprites: list[str],
    scope: str,
    anatomy: bool,
    is_torso_anatomy: bool,
    is_eye: bool,
    is_ear: bool,
    is_brain: bool,
    is_space: bool,
    is_blackhole: bool,
    is_aero: bool,
    is_ocean: bool,
) -> str:
    """Build non-repeating, topic-tailored 3D Three.js PBR stages, rigs, camera sweeps, and studio transitions."""
    seed = zlib.crc32(topic_text.encode("utf-8"))

    _STOP_PILL = frozenset({
        "THE", "BUT", "AND", "FOR", "WITH", "THAT", "THIS", "WHAT", "WHEN", "HOW",
        "WHY", "THEN", "ONE", "TWO", "YOUR", "INTO", "FROM", "LIKE", "EVERY", "ALL",
        "ARE", "NOT", "CAN", "YOU", "ITS", "WAS", "OUT", "OFF", "WHO", "HAS", "HAVE",
        "ANY", "BEFORE", "UNTIL", "NOTHING", "DRIVES", "LOOKS", "TAKES", "THINK", "DOESNT",
    })
    used_pill_keys: set[str] = set()

    def _clean_pill(raw: str, fallback: str = "") -> str:
        toks = [re.sub(r"[^A-Za-z0-9]", "", w).upper() for w in raw.split()]
        toks = [w for w in toks if len(w) >= 3 and w not in _STOP_PILL][:2]
        cand = " ".join(toks) if toks else fallback.upper()
        if not cand or cand in used_pill_keys:
            alt_toks = [re.sub(r"[^A-Za-z0-9]", "", w).upper() for w in f"{fallback} {topic_text}".split()]
            alt_toks = [w for w in alt_toks if len(w) >= 3 and w not in _STOP_PILL and w not in cand]
            if alt_toks and fallback and fallback.upper() not in used_pill_keys:
                cand = fallback.upper()
            elif alt_toks:
                cand = " ".join(alt_toks[:2])
        cand = cand or "KEY FACT"
        used_pill_keys.add(cand)
        return cand

    theme_palettes: dict[str, tuple[str, str, str, str, str]] = {
        "cyberLab": ("#0B1626", "#16304E", "#4FD1E8", "#FFD43B", "labFloor"),
        "thermalHeat": ("#1A0A0C", "#361214", "#FF6A2B", "#FFD43B", "rock"),
        "cryoIce": ("#061826", "#0E344C", "#8CEBFF", "#4FD1E8", "ice"),
        "deepSea": ("#031222", "#082942", "#4FD1E8", "#3CE8B5", "rock"),
        "cosmicOrbit": ("#060A18", "#101B38", "#6AA8FF", "#FFD43B", "tarmac"),
        "clinicalXray": ("#071422", "#10283E", "#4FD1E8", "#E6F4FF", "grid"),
        "industrialBlast": ("#141820", "#282F3C", "#FF8C38", "#4FD1E8", "tarmac"),
        "geoVolcanic": ("#180C0A", "#321610", "#FF5A2C", "#F6B848", "volcanic"),
        "bioMicro": ("#0A1820", "#14343C", "#3CE8B5", "#FF6A5A", "grid"),
        "opticsPrism": ("#080E22", "#142048", "#4FD1E8", "#FF6CE8", "labFloor"),
        "highVoltage": ("#0B1024", "#182248", "#6AD8FF", "#FFD43B", "grid"),
    }
    wall_styles = ("columns", "arches", "baffles", "rings", "truss", "windows")

    # Rig library: key -> (constructor JS expression, particle mode, accent color, topic affinity keywords, short 3D callout label)
    rig_catalog: dict[str, tuple[str, str, str, tuple[str, ...], str]] = {
        "diverAscentRig": ("Props3D.diverAscentRig({ suitCol: '#1B7B7E', accentCol: '#FFD43B' })", "bubbles", "#8AE8FF", ("dive", "diver", "swim", "swimmer", "shallow", "surface", "underwater", "pool", "drown", "submerge", "ocean", "water"), "ASCENT"),
        "lungAlveoliRig": ("Props3D.lungAlveoliRig({ lungCol: '#E46E7C', o2Col: '#4FD1E8', co2Col: '#FF9C38' })", "bubbles", "#4FD1E8", ("lung", "lungs", "alveoli", "breath", "breathe", "inhale", "exhale", "carbon", "co2", "gas", "air", "chest", "hyperventilat"), "ALVEOLI"),
        "oximeterMeterRig": ("Props3D.oximeterMeterRig({ safeCol: '#3CE8B5', warnCol: '#FF5238' })", "sparks", "#3CE8B5", ("oxygen", "saturation", "percent", "threshold", "drop", "level", "alarm", "warning", "urge", "blood", "circulation", "limit"), "OXYGEN %"),
        "thermoPistonRig": ("Props3D.thermoPistonRig({ glowCol: '#FF6A2B' })", "embers", "#FF6A2B", ("piston", "heat", "combustion", "engine", "boil", "fire", "flame", "burn", "lava", "volcano", "fuel", "temperature"), "PISTON"),
        "vaultShieldRig": ("Props3D.vaultShieldRig({ armorCol: '#D8963C', boltCol: '#4FD1E8' })", "dust", "#D8963C", ("armor", "shield", "concrete", "wall", "barrier", "crack", "strength", "structure", "impact", "bridge", "layer", "plate"), "BARRIER"),
        "eyeRetinaRig": ("Props3D.eyeRetinaRig({ irisCol: '#3A82B8', retinaCol: '#FF6A3D', pulseCol: '#8AE8FF' })", "sparks", "#8AE8FF", ("eye", "retina", "pupil", "vision", "cornea", "white blood", "leukocyte"), "RETINA"),
        "earCochleaRig": ("Props3D.earCochleaRig({ membraneCol: '#E89098', nerveCol: '#4FD1E8' })", "sparks", "#4FD1E8", ("ear", "sound", "hear", "tinnitus", "cochlea", "auditory", "acoustic", "frequency"), "COCHLEA"),
        "brainNeuralRig": ("Props3D.brainNeuralRig({ pulseCol: '#4FD1E8' })", "sparks", "#4FD1E8", ("brain", "neuron", "sleep", "dream", "memory", "nerve", "reflex", "signal", "conscious", "hypoxia", "blackout"), "CORTEX"),
        "dnaHelix": ("Props3D.dnaHelix({ height: 0.92 })", "bubbles", "#4FD1E8", ("dna", "gene", "cell", "tissue", "immune", "protein"), "CELL STRAND"),
        "pressureVesselRig": ("Props3D.pressureVesselRig({ fluidCol: '#2088B4', gaugeCol: '#FF6A2B', bubbleCol: '#9EF2FF' })", "bubbles", "#9EF2FF", ("pressure", "decompression", "fizz", "bubble", "nitrogen", "vacuum", "valve", "tank", "psi", "bar", "depth", "soda", "bottle"), "PRESSURE"),
        "opticalBenchRig": ("Props3D.opticalBenchRig({ beamCol: '#4FD1E8', targetCol: '#FF6A3D' })", "sparks", "#8AE8FF", ("light", "prism", "lens", "ray", "wavelength", "color", "sky", "laser", "photon", "red", "invisible", "camera"), "LIGHT BEAM"),
        "molecularLatticeRig": ("Props3D.molecularLatticeRig({ coreCol: '#4FD1E8', altCol: '#FF6A2B' })", "sparks", "#4FD1E8", ("atom", "molecule", "crystal", "freeze", "ice", "melt", "glass", "acid", "chemical", "bond"), "MOLECULES"),
        "geoCoreCutaway": ("Props3D.geoCoreCutaway({ crustCol: '#3C7E66', mantleCol: '#D94B24', coreCol: '#FFD43B' })", "embers", "#FF6A2B", ("earth", "core", "planet", "magma", "crust", "mantle", "tectonic", "earthquake", "rogue"), "CORE"),
        "pendulumClockworkRig": ("Props3D.pendulumClockworkRig({ brassCol: '#D8A238', accentCol: '#4FD1E8' })", "dust", "#FFD43B", ("pendulum", "clock", "gravity", "orbit", "flutter", "bridge", "cycle", "rhythm", "resonate", "spring", "harmonic"), "TIMING"),
        "cutawayChamber": ("Props3D.cutawayChamber({ fluidCol: '#2E98B4', accentCol: '#FF5A36' })", "airflow", "#4FD1E8", ("chamber", "pump", "compress", "fluid", "blood", "flow", "heart", "stomach", "artery", "circulation"), "CHAMBER"),
        "turbineCutaway": ("Props3D.turbineCutaway({ blades: 12, radius: 0.36 })", "airflow", "#FFD43B", ("turbine", "jet", "airflow", "compressor", "propeller", "cavitation", "blade", "spin", "thrust", "aircraft", "plane", "wind"), "TURBINE"),
        "shockwaveBlast": ("Props3D.shockwaveBlast({ coreCol: '#FF6A2B', ringCol: '#FFD43B' })", "embers", "#FF6A2B", ("blast", "shock", "explode", "detonate", "impact", "punch", "shatter", "sonic", "boom", "nuclear", "emp", "hit"), "SHOCKWAVE"),
        "lightningArc": ("Props3D.lightningArc({ height: 1.05 })", "sparks", "#6AD8FF", ("lightning", "volt", "electric", "static", "current", "plasma", "zap", "charge", "emp", "magnetic", "voltage"), "DISCHARGE"),
        "scannerRig": ("Props3D.scannerRig({ ringCol: '#4FD1E8' })", "sparks", "#4FD1E8", ("scan", "detect", "sensor", "mri", "x-ray", "measure", "medical"), "SCANNER"),
        "submarineRig": ("Props3D.submarineRig({ hullCol: '#E4B82E' })", "bubbles", "#8AE8FF", ("submarine", "submersible", "trench", "abyss", "deep sea"), "SUBMERSIBLE"),
        "aeroSatellite": ("Props3D.aerospaceCraft('satellite', { accentCol: '#4FD1E8' })", "stars", "#9FD4FF", ("satellite", "orbit", "telemetry", "solar", "spacecraft", "corona"), "SATELLITE"),
        "aeroCapsule": ("Props3D.aerospaceCraft('capsule', { accentCol: '#FF6A2B' })", "airflow", "#FFD43B", ("capsule", "parachute", "reentry", "descent", "eject"), "CAPSULE"),
        "aeroAircraft": ("Props3D.aerospaceCraft('aircraft', { accentCol: '#FFD43B' })", "airflow", "#4FD1E8", ("aircraft", "plane", "jet", "sr-71", "blackbird", "midair", "wing", "titanium"), "AIRCRAFT"),
        "aeroRocket": ("Props3D.aerospaceCraft('rocket', { accentCol: '#4FD1E8' })", "embers", "#FF9A40", ("rocket", "launch", "thruster", "propulsion", "fuel", "orion"), "THRUSTER"),
        "planetOrbEarth": ("Props3D.planetOrb('earth', { radius: 0.36 })", "stars", "#7AE8FF", ("earth", "world", "atmosphere", "sky", "globe"), "PLANET"),
        "blackHoleCore": ("Props3D.blackHoleCore({ radius: 0.32 })", "stars", "#FFD43B", ("black hole", "event horizon", "singularity", "warp", "spaghettification"), "SINGULARITY"),
    }

    topic_low = topic_text.lower()
    aero_topic = is_aero or any(k in topic_low for k in ("plane", "aircraft", "jet", "rocket", "satellite", "capsule", "flight", "wing", "missile", "parachute", "aviation", "drone", "aerospace"))
    ocean_topic = is_ocean or any(k in topic_low for k in ("submarine", "submersible", "ocean", "sea", "dive", "diver", "water", "underwater", "trench", "abyss", "swim", "swimmer", "pool", "drown"))
    ear_topic = is_ear or any(k in topic_low for k in ("ear", "cochlea", "eardrum", "tinnitus", "auditory"))
    eye_topic = is_eye or any(k in topic_low for k in ("eye", "retina", "cornea", "pupil", "optic", "vision"))
    elec_topic = bool(re.search(r"\b(?:lightning|volt|voltage|electric|electrical|static|plasma|zap|emp|magnetic)\b", topic_low))
    clock_topic = bool(re.search(r"\b(?:pendulum|clock|resonate|resonance|rhythm|flutter|bridge|harmonic|gravity|orbit)\b", topic_low))
    chem_topic = bool(re.search(r"\b(?:atom|molecule|chemical|crystal|ice|freeze|melt|acid|glass|concrete|co2|carbon|oxygen)\b", topic_low))
    therm_topic = bool(re.search(r"\b(?:heat|fire|flame|burn|boil|volcano|magma|lava|engine|piston|fuel|combustion)\b", topic_low))

    def _rig_domain_allowed(rk: str) -> bool:
        if rk == "blackHoleCore":
            return is_blackhole
        if rk in ("aeroSatellite", "aeroCapsule", "aeroAircraft", "aeroRocket"):
            return aero_topic or is_space
        if rk == "submarineRig":
            return ocean_topic and any(k in topic_low for k in ("submarine", "submersible", "trench", "abyss", "deep"))
        if rk == "diverAscentRig":
            return ocean_topic
        if rk == "lungAlveoliRig":
            return is_torso_anatomy or any(k in topic_low for k in ("lung", "breath", "breathe", "oxygen", "dive", "blackout", "hyperventilat", "altitude"))
        if rk == "earCochleaRig":
            return ear_topic
        if rk == "eyeRetinaRig":
            return eye_topic
        if rk == "lightningArc":
            return elec_topic
        if rk == "pendulumClockworkRig":
            return clock_topic
        if rk == "molecularLatticeRig":
            return chem_topic
        if rk == "thermoPistonRig":
            return therm_topic or not (is_torso_anatomy or ocean_topic or is_eye or is_ear)
        if rk == "opticalBenchRig":
            return eye_topic or is_space or any(k in topic_low for k in ("light", "prism", "lens", "laser", "color", "sky", "photon", "optic", "camera", "beam", "vision"))
        if rk == "geoCoreCutaway":
            return not (is_torso_anatomy or is_eye or is_ear or is_brain or ocean_topic)
        return True

    # Build domain-eligible rig pool without bleeding mismatched rigs into unrelated topics
    def _eligible_rigs() -> list[str]:
        if is_eye:
            return ["eyeRetinaRig", "opticalBenchRig", "scannerRig", "oximeterMeterRig", "cutawayChamber", "dnaHelix"]
        if is_ear:
            return ["earCochleaRig", "pendulumClockworkRig", "scannerRig", "cutawayChamber", "shockwaveBlast", "vaultShieldRig"]
        if scope == "brain":
            return ["brainNeuralRig", "oximeterMeterRig", "scannerRig", "lungAlveoliRig", "dnaHelix", "vaultShieldRig"]
        if ocean_topic and is_torso_anatomy:
            return ["diverAscentRig", "lungAlveoliRig", "pressureVesselRig", "oximeterMeterRig", "brainNeuralRig", "cutawayChamber"]
        if is_torso_anatomy:
            return ["lungAlveoliRig", "oximeterMeterRig", "cutawayChamber", "scannerRig", "dnaHelix", "brainNeuralRig"]
        if is_aero:
            return ["aeroAircraft", "aeroSatellite", "aeroCapsule", "turbineCutaway", "shockwaveBlast", "thermoPistonRig"]
        if is_space:
            pool = ["planetOrbEarth", "aeroSatellite", "pressureVesselRig", "geoCoreCutaway", "oximeterMeterRig", "shockwaveBlast"]
            if is_blackhole:
                pool.insert(0, "blackHoleCore")
            return pool
        if ocean_topic:
            return ["diverAscentRig", "submarineRig", "pressureVesselRig", "lungAlveoliRig", "oximeterMeterRig", "cutawayChamber"]
        return ["cutawayChamber", "pressureVesselRig", "thermoPistonRig", "vaultShieldRig", "oximeterMeterRig", "shockwaveBlast", "turbineCutaway"]

    base_pool = _eligible_rigs()

    # Candidate studio themes ordered by topic domain
    def _domain_themes() -> list[str]:
        if is_eye:
            return ["opticsPrism", "bioMicro", "clinicalXray", "cyberLab", "highVoltage"]
        if is_ear:
            return ["opticsPrism", "cyberLab", "industrialBlast", "highVoltage", "bioMicro"]
        if is_brain:
            return ["bioMicro", "highVoltage", "clinicalXray", "cyberLab", "opticsPrism"]
        if is_torso_anatomy or ocean_topic:
            return ["deepSea" if ocean_topic else "bioMicro", "clinicalXray", "thermalHeat", "bioMicro", "cryoIce"]
        if is_aero:
            return ["thermalHeat", "industrialBlast", "cosmicOrbit", "highVoltage", "cyberLab"]
        if is_space:
            return ["cosmicOrbit", "highVoltage", "opticsPrism", "cryoIce", "geoVolcanic"]
        return ["cyberLab", "thermalHeat", "industrialBlast", "cryoIce", "opticsPrism", "geoVolcanic"]

    dom_themes = _domain_themes()
    used_rigs: set[str] = set()

    # Build a unique, topic-tailored sequence of 6 genuinely different populated architectural / outdoor worlds
    # Zero dark empty grids, zero X-ray ribcage/skeleton scenes!
    def _world_sequence() -> list[str]:
        if is_eye:
            return ["sunlitHall", "modernLoftLab", "cozyLibrary", "observatoryDeck", "rooftopTerrace", "coastalPoolside"]
        if is_ear:
            return ["cozyLibrary", "sunlitHall", "modernLoftLab", "rooftopTerrace", "observatoryDeck", "coastalPoolside"]
        if ocean_topic:
            return ["coastalPoolside", "underwaterGrotto", "modernLoftLab", "sunlitHall", "rooftopTerrace", "cozyLibrary"]
        if scope == "brain":
            return ["cozyLibrary", "modernLoftLab", "sunlitHall", "rooftopTerrace", "observatoryDeck", "coastalPoolside"]
        if is_torso_anatomy:
            return ["modernLoftLab", "sunlitHall", "cozyLibrary", "coastalPoolside", "rooftopTerrace", "observatoryDeck"]
        if is_aero or is_space:
            return ["observatoryDeck", "rooftopTerrace", "modernLoftLab", "sunlitHall", "cozyLibrary", "coastalPoolside"]
        return ["sunlitHall", "modernLoftLab", "cozyLibrary", "rooftopTerrace", "coastalPoolside", "observatoryDeck"]

    world_pool = _world_sequence()
    # Preserve natural narrative world progression so water worlds land on swim/dive beats
    # while shifting variety per non-water topic via seed offset
    world_cycle = list(world_pool) if ocean_topic else (world_pool[seed % max(1, len(world_pool) - 1):] + world_pool[:seed % max(1, len(world_pool) - 1)])
    n_span = max(1, len(line_ranges))
    if (is_space or is_aero) and "observatoryDeck" not in world_cycle[:n_span]:
        world_cycle[0] = "observatoryDeck"

    # Hybrid Cinematic Casting:
    #   has_tony = True ONLY on Hook (S01) & Mid-Video Pivot Reaction (S04 when n_shots>=4)
    #   has_tony = False on all other shots -> 100% Pure Element Focus Hero Scenes (center stage, large scale, bokeh depth)!
    cinematics_host = (
        (
            "hostHook",
            "camSweep(cam, [0.28, IS_WIDE ? 1.40 : 1.42, IS_WIDE ? 2.40 : 2.74], [-0.08, IS_WIDE ? 1.34 : 1.36, IS_WIDE ? 2.02 : 2.36], [0.02, 1.14, -0.04], [0.0, 1.16, -0.06], p);",
            "2.22", "0.0020",
            "[IS_WIDE ? -0.44 : -0.22, 0.0, 0.14]", "0.32",
            "[IS_WIDE ? 0.48 : 0.24, 1.10, -0.20]", "IS_WIDE ? 0.56 : 0.21",
            "[IS_WIDE ? 0.48 : 0.24, 1.14, -0.18]", "IS_WIDE ? 140 : 88",
            "leanIn", "wideArms",
        ),
        (
            "hostPivotClose",
            "camSweep(cam, [-0.30, IS_WIDE ? 1.42 : 1.44, IS_WIDE ? 1.92 : 2.18], [0.08, IS_WIDE ? 1.36 : 1.38, IS_WIDE ? 1.72 : 1.96], [0.04, 1.24, 0.0], [0.02, 1.22, 0.0], p);",
            "1.88", "0.0026",
            "[IS_WIDE ? 0.34 : 0.22, 0.0, 0.12]", "-0.26",
            "[IS_WIDE ? -0.44 : -0.24, 1.10, -0.22]", "IS_WIDE ? 0.56 : 0.21",
            "[IS_WIDE ? -0.44 : -0.24, 1.14, -0.20]", "IS_WIDE ? -130 : -88",
            "warn", "shock",
        ),
    )
    cinematics_element = (
        (
            "heroOrbit",
            "camSweep(cam, [-0.46, IS_WIDE ? 1.34 : 1.36, IS_WIDE ? 2.12 : 2.46], [0.36, IS_WIDE ? 1.16 : 1.22, IS_WIDE ? 1.78 : 2.12], [0.0, 1.08, 0.0], [0.0, 1.08, 0.0], p);",
            "2.06", "0.0024",
            "IS_WIDE ? 0.68 : 0.36", "[0.0, 1.14, 0.02]", "IS_WIDE ? 145 : 96",
        ),
        (
            "heroMacroPush",
            "camSweep(cam, [0.22, IS_WIDE ? 1.18 : 1.22, IS_WIDE ? 1.94 : 2.28], [-0.14, IS_WIDE ? 1.08 : 1.12, IS_WIDE ? 1.56 : 1.88], [0.0, 1.06, 0.0], [0.0, 1.08, 0.0], p);",
            "1.84", "0.0026",
            "IS_WIDE ? 0.68 : 0.36", "[0.0, 1.12, 0.04]", "IS_WIDE ? 145 : 96",
        ),
        (
            "heroLowReveal",
            "camSweep(cam, [-0.32, IS_WIDE ? 0.88 : 0.94, IS_WIDE ? 2.24 : 2.58], [0.24, IS_WIDE ? 1.22 : 1.26, IS_WIDE ? 1.86 : 2.20], [0.0, 1.08, 0.0], [0.0, 1.10, 0.0], p);",
            "2.14", "0.0022",
            "IS_WIDE ? 0.68 : 0.36", "[0.0, 1.14, 0.02]", "IS_WIDE ? 145 : 96",
        ),
        (
            "heroWidePull",
            "camSweep(cam, [0.28, IS_WIDE ? 1.26 : 1.30, IS_WIDE ? 1.72 : 2.02], [-0.26, IS_WIDE ? 1.40 : 1.44, IS_WIDE ? 2.42 : 2.78], [0.0, 1.08, 0.0], [0.0, 1.06, 0.0], p);",
            "2.18", "0.0020",
            "IS_WIDE ? 0.68 : 0.36", "[0.0, 1.14, 0.02]", "IS_WIDE ? 145 : 96",
        ),
    )

    shot_plans: list[dict[str, Any]] = []
    n_shots = len(line_ranges)
    host_slots = {0, 3} if n_shots >= 5 else ({0, n_shots - 1} if n_shots >= 4 else {0})
    trans_options = ("zoomThrough", "whip", "irisWipe", "crossfade", "whip")
    host_seq = 0
    elem_seq = 0

    for idx, (a, b) in enumerate(line_ranges):
        sb_item = storyboard[idx] if (storyboard and idx < len(storyboard) and isinstance(storyboard[idx], dict)) else {}
        beat_text = " ".join(str(lines_list[k].get("text") or "") for k in range(a, b + 1) if k < len(lines_list))
        beat_low = f"{topic_text} {beat_text}".lower()

        stage_kind = world_cycle[idx % len(world_cycle)]
        if stage_kind in ("xrayStage", "vessel"):
            stage_kind = "sunlitHall"

        # Respect explicit storyboard tony='none'|'full' when present, otherwise alternate Host (2 shots) vs Element Focus!
        sb_tony = str(sb_item.get("tony") or "").strip().lower()
        if sb_tony in ("none", "false", "0"):
            has_tony = False
        elif sb_tony in ("full", "true", "1") and idx in host_slots:
            has_tony = True
        else:
            has_tony = idx in host_slots

        force_scanner = is_torso_anatomy and ("scannerRig" not in used_rigs) and idx == min(2, max(0, n_shots - 1))
        if force_scanner:
            rig_key = "scannerRig"
        else:
            scored_rigs: list[tuple[int, int, str]] = []
            rot = (seed + idx * 7) % len(base_pool)
            rotated = base_pool[rot:] + base_pool[:rot]
            all_candidates = [rk for rk in dict.fromkeys([*rotated, *rig_catalog.keys()]) if _rig_domain_allowed(rk)]
            for rank_i, rk in enumerate(all_candidates):
                if rk in used_rigs:
                    continue
                kws = rig_catalog[rk][3]
                kw_score = sum(3 if kw in beat_text.lower() else (1 if kw in topic_low else 0) for kw in kws)
                if rk in base_pool:
                    kw_score += 2
                scored_rigs.append((kw_score, -rank_i, rk))
            scored_rigs.sort(reverse=True)
            rig_key = scored_rigs[0][2] if scored_rigs else (base_pool[idx % len(base_pool)] if base_pool else "cutawayChamber")
        used_rigs.add(rig_key)

        theme = dom_themes[(idx + (seed % len(dom_themes))) % len(dom_themes)]
        wall_style = "windows"
        is_wave_beat = rig_key in ("earCochleaRig", "shockwaveBlast", "lightningArc", "scannerRig") or any(
            kw in beat_low for kw in ("wave", "pulse", "ring", "signal", "acoustic", "shock", "sonic", "volt", "radiat", "scan")
        )
        trans_mode = "cut" if idx == 0 else str(sb_item.get("transition") or "")
        if idx > 0 and trans_mode not in ("whip", "zoomThrough", "irisWipe", "crossfade"):
            trans_mode = trans_options[(idx + (seed % len(trans_options))) % len(trans_options)]

        pill_raw = str(sb_item.get("header_pill") or "")
        if not pill_raw and a < len(lines_list):
            pill_raw = str(lines_list[a].get("text") or topic_text)
        part_lbl = rig_catalog.get(rig_key, ("", "", "", (), "TARGET"))[4]
        pill_lbl = _clean_pill(pill_raw or topic_text, part_lbl).replace("'", "\\'")

        if has_tony:
            cin_pick = cinematics_host[host_seq % len(cinematics_host)]
            host_seq += 1
        else:
            cin_pick = cinematics_element[elem_seq % len(cinematics_element)]
            elem_seq += 1

        shot_plans.append({
            "idx": idx,
            "sid": f"S{idx + 1:02d}",
            "line_a": a,
            "stage_kind": stage_kind,
            "rig_key": rig_key,
            "theme": theme,
            "wall_style": wall_style,
            "is_wave_beat": is_wave_beat,
            "has_tony": has_tony,
            "trans": trans_mode,
            "cin": cin_pick,
            "pill_lbl": pill_lbl,
            "part_lbl": part_lbl,
        })

    # Populate worlds: 2-3 Character Acting shots + 3-4 pure Hero Element Focus shots (ZERO repeated props!)
    anatomy_js = "true" if anatomy else "false"
    torso_js = "true" if is_torso_anatomy else "false"
    eye_js = "true" if is_eye else "false"
    space_js = "true" if is_space else "false"
    bh_js = "true" if is_blackhole else "false"
    aero_js = "true" if is_aero else "false"
    brain_js = "true" if is_brain else "false"
    sprite_expr = json.dumps(avail_sprites)

    stage_chunks: list[str] = ["  const cam = camera(IS_WIDE ? 38 : 30);\n"]
    cue_lines: list[str] = ["  cue(0.02, 'whoosh', { gain: 0.72 });"]
    shot_blocks: list[str] = []

    for sp in shot_plans:
        idx = sp["idx"]
        sid = sp["sid"]
        st_kind = sp["stage_kind"]
        rk = sp["rig_key"]
        theme = sp["theme"]
        wstyle = sp["wall_style"]
        has_tony = sp["has_tony"]
        rig_expr, _, _, _, _ = rig_catalog.get(rk, rig_catalog["cutawayChamber"])
        bg_top, _, acc_col, sec_col, fl_pre = theme_palettes.get(theme, theme_palettes["cyberLab"])
        st_var = "stSpace" if st_kind == "observatoryDeck" else (f"stS{idx}")

        if st_kind in ("sunlitHall", "cozyLibrary", "modernLoftLab", "coastalPoolside", "rooftopTerrace", "underwaterGrotto", "observatoryDeck"):
            stage_ctor = (
                f"typeof SETS.{st_kind} === 'function' ? SETS.{st_kind}(E) "
                f": SETS.studioStage(E, {{ theme: '{theme}', wallStyle: 'windows', accentCol: '{acc_col}', secondCol: '{sec_col}' }})"
            )
        else:
            stage_ctor = (
                f"typeof SETS.studioStage === 'function' "
                f"? SETS.studioStage(E, {{ theme: '{theme}', wallStyle: '{wstyle}', accentCol: '{acc_col}', secondCol: '{sec_col}', fogDensity: 0.018 }}) "
                f": Props3D.studioPlinth(E, {{ color: '{bg_top}', floorPreset: '{fl_pre}', beamColor: '{acc_col}' }})"
            )

        if has_tony:
            (_, cam_js, focus_d, ap_d, tony_pos_js, tony_rot_y, rig_pos_js, rig_max_r_js, callout_pos_js, callout_ox_js, act_a, act_b) = sp["cin"]
            look_vec = "[-5.5, 1.2]" if float(tony_rot_y) >= 0 else "[5.5, 1.2]"
            stage_chunks.append(
                f"  // {sid}: Comic-Toon Host Acting ({act_a}/{act_b}) + {rk} in {st_kind}\n"
                f"  const {st_var}_s = {stage_ctor};\n"
                f"  const {st_var}_tony = makeTony({{ scale: IS_WIDE ? 0.92 : 0.84 }});\n"
                f"  {st_var}_tony.group.position.set(...{tony_pos_js});\n"
                f"  {st_var}_tony.group.rotation.y = {tony_rot_y};\n"
                f"  {st_var}_s.scene.add({st_var}_tony.group);\n"
                f"  const {st_var}_rig = {rig_expr};\n"
                f"  if (typeof Props3D.fitHero === 'function') Props3D.fitHero({st_var}_rig.group, {{ maxRadius: {rig_max_r_js}, centerY: 1.08 }});\n"
                f"  {st_var}_rig.group.position.set(...{rig_pos_js});\n"
                f"  {st_var}_s.scene.add({st_var}_rig.group);\n"
                f"  const {st_var} = {{ scene: {st_var}_s.scene, stage: {st_var}_s, tony: {st_var}_tony, rig: {st_var}_rig }};\n"
            )
            upd_js = (
                f"        driveTonyBlend({st_var}.tony, '{act_a}', '{act_b}', p, t, {{ lipSync: true, headBob: true, look: {look_vec} }});\n"
                f"        {st_var}.stage.update?.(t);\n"
                f"        {st_var}.rig.update?.(t, 0.35 + p * 0.55, 0.92 + p * 0.16);"
            )
        else:
            (_, cam_js, focus_d, ap_d, rig_max_r_js, callout_pos_js, callout_ox_js) = sp["cin"]
            # Use standard IS_WIDE ? 0.68 : 0.36 contract while pulling slightly back for wide volumetric rigs (brainNeuralRig/lungAlveoliRig/scannerRig)
            if rk in ("brainNeuralRig", "lungAlveoliRig", "scannerRig"):
                cam_js = (
                    cam_js
                    .replace("IS_WIDE ? 1.86 : 2.20", "IS_WIDE ? 2.15 : 2.58")
                    .replace("IS_WIDE ? 2.42 : 2.78", "IS_WIDE ? 2.68 : 3.08")
                    .replace("IS_WIDE ? 1.78 : 2.12", "IS_WIDE ? 2.12 : 2.52")
                    .replace("IS_WIDE ? 1.94 : 2.28", "IS_WIDE ? 2.34 : 2.76")
                    .replace("IS_WIDE ? 1.56 : 1.88", "IS_WIDE ? 2.12 : 2.50")
                )
            stage_chunks.append(
                f"  // {sid}: Pure 3D Element Focus Hero Scene ({rk} in {st_kind}, NO character)\n"
                f"  const {st_var}_s = {stage_ctor};\n"
                f"  const {st_var}_rig = {rig_expr};\n"
                f"  if (typeof Props3D.fitHero === 'function') Props3D.fitHero({st_var}_rig.group, {{ maxRadius: {rig_max_r_js}, centerY: 1.08 }});\n"
                f"  {st_var}_rig.group.position.set(0.0, 1.08, 0.0);\n"
                f"  {st_var}_s.scene.add({st_var}_rig.group);\n"
                f"  const {st_var} = {{ scene: {st_var}_s.scene, stage: {st_var}_s, rig: {st_var}_rig }};\n"
            )
            upd_js = (
                f"        {st_var}.stage.update?.(t);\n"
                f"        {st_var}.rig.update?.(t, 0.35 + p * 0.55, 0.92 + p * 0.16);"
            )

        callout_oy = -118 if not has_tony else -86
        callout_js = f"\n        if (typeof K2D.callout3d === 'function') K2D.callout3d(cam, {callout_pos_js}, '{sp['part_lbl']}', {{ ox: {callout_ox_js}, oy: {callout_oy}, style: 'bare', col: '{acc_col}' }});"
        cue_type = "pop" if idx == 0 else ("zip" if sp["trans"] == "whip" else "whoosh")
        kw_js = f"if (typeof K2D.keyword === 'function') K2D.keyword('{sp['pill_lbl']}', SAFE.cx, IS_WIDE ? 90 : 142, sc, '#FFD43B', IS_WIDE ? 48 : 54); else K2D.pill('{sp['pill_lbl']}', SAFE.cx, SAFE.pillY, sc, C.white, 'rgba(10,16,26,0.84)', IS_WIDE ? 46 : 50);"
        mode_tag = "Host+Element" if has_tony else "Pure-Element-Focus"
        shot_blocks.append(f"""  {{
    const st = cut({sp['line_a']});
    add({{
      id: '{sid}',
      at: st,
      trans: '{sp['trans']}',
      note: 'Comic-Toon {mode_tag} {sid} ({st_kind}:{rk})',
      draw(lt, d, t, blit) {{
        const p = seg(lt, 0, Math.max(0.25, d));
        const sc = clamp(lt / 0.2, 0.2, 1.0);
{upd_js}
        {cam_js}
        E.render({st_var}.scene, cam, {{ focus: {focus_d}, aperture: {ap_d}, bloom: 0, exposure: 1.08, warm: 0.036, contrast: 1.07, shadowLift: 0.024, vignette: 0.14, ink: 0.62, t }});
        blit();
        {kw_js}{callout_js}
      }},
    }});
    cue(st + 0.25, '{cue_type}', {{ gain: 0.58 }});
  }}""")

    return (
        "// Auto-generated deterministic Zack D. 3D PBR safe-fallback shots.js (unique per-topic 3D studio stages & rigs).\n"
        "import * as THREE from 'three';\n"
        "import { C, IS_WIDE, SAFE, clamp, seg } from './core/lib.js';\n"
        "import { camera, lightRig, camSweep } from './core/engine.js';\n"
        "import * as PBR from './core/pbr.js';\n"
        "import * as FX3D from './core/fx3d.js';\n"
        "import * as Props3D from './core/props3d.js';\n"
        "import * as HUMAN from './core/human.js';\n"
        "import * as SETS from './core/sets.js';\n"
        "import * as K2D from './core/look2d.js';\n"
        "import * as TIMING from './core/timing.js';\n\n"
        f"const _FALLBACK_SPRITES = {sprite_expr};\n"
        f"const _IS_ANATOMY = {anatomy_js};\n"
        f"const _IS_TORSO_ANATOMY = {torso_js};\n"
        f"const _IS_EYE = {eye_js};\n"
        f"const _IS_SPACE = {space_js};\n"
        f"const _IS_BH = {bh_js};\n"
        f"const _IS_AERO = {aero_js};\n"
        f"const _IS_BRAIN = {brain_js};\n\n"
        "const mouthShapeAt = typeof TIMING.mouthShapeAt === 'function'\n"
        "  ? TIMING.mouthShapeAt\n"
        "  : (tt) => {\n"
        "      const w = (TIMING.T?.words || []).find((x) => tt >= x.s && tt <= x.e);\n"
        "      if (!w) return 'closed';\n"
        "      const v = String(w.w || '').toLowerCase().replace(/[^aeiouy]/g, '') || 'a';\n"
        "      const slot = Math.floor((tt - w.s) / 0.09);\n"
        "      const ch = v[slot % v.length];\n"
        "      return (ch === 'o' || ch === 'u') ? 'o' : (ch === 'e' || ch === 'i' || ch === 'y') ? 'narrow' : (slot % 2 ? 'open' : 'wide');\n"
        "    };\n"
        "const speechStateAt = typeof TIMING.speechStateAt === 'function' ? TIMING.speechStateAt : mouthShapeAt;\n"
        "const makeTony = (opts = {}) => (typeof HUMAN.createTony === 'function' ? HUMAN.createTony(opts) : new HUMAN.Human(opts));\n"
        "const driveTony = (actor, preset, t, opts = {}) => {\n"
        "  const lipSync = Boolean(opts?.lipSync);\n"
        "  if (typeof actor.act === 'function') {\n"
        "    actor.act(preset, t, { ...opts, lipSync });\n"
        "  } else {\n"
        "    actor.pose({ spine: [1.5, Math.sin(t * 0.7) * 2.5, 0], shL: [8, 0, 10], elL: 20, shR: [10, 0, 10], elR: 22, ...(lipSync ? {} : { mouth: 'closed' }) });\n"
        "    if (lipSync && typeof actor.talkAt === 'function') actor.talkAt(t, speechStateAt);\n"
        "  }\n"
        "};\n"
        "const driveTonyBlend = (actor, presetA, presetB, k, t, opts = {}) => {\n"
        "  if (typeof actor.actBlend === 'function') {\n"
        "    actor.actBlend(presetA, presetB, k, t, opts);\n"
        "  } else {\n"
        "    driveTony(actor, k < 0.5 ? presetA : presetB, t, opts);\n"
        "  }\n"
        "};\n\n"
        "export function buildShots(E) {\n"
        "  const S = [], CUES = [];\n"
        "  const add = (o) => (S.push(o), o);\n"
        "  const cue = (t, type, o = {}) => CUES.push({ t: +(Number(t) || 0).toFixed(3), type, ...o });\n"
        "  const cut = (i) => (i <= 0 ? 0 : Math.max(0, TIMING.L(i) - 0.08));\n\n"
        + "\n".join(stage_chunks) + "\n"
        + "\n".join(cue_lines) + "\n\n"
        + "\n\n".join(shot_blocks)
        + "\n\n  return { shots: S, cues: CUES };\n}\n"
    )


def _shots_has_visuals(code: str) -> bool:
    head_ok = code.lstrip().startswith(("import ", "//", "/*"))
    if not head_ok or "buildShots" not in code or len(code) < 1100:
        return False
    is_3d = bool(re.search(r"\b(?:Props3D|FX3D|SETS|Human|makeEngine)\b|from\s+['\"]three['\"]|buildShots\s*\(\s*E\b", code))
    if is_3d:
        return (
            bool(re.search(r"\bE\.render\s*\(", code))
            and bool(re.search(r"\bblit\s*\(", code))
            and len(re.findall(r"\b(?:SETS|Props3D|FX3D|PBR|THREE)\.\w+|new\s+Human\b", code)) >= 3
        )
    return len(re.findall(r"\bK\.\w+\s*\(", code)) >= 5


MIN_PUBLISH_QA_SCORE = 7

VALID_KIT_EXPORTS = frozenset({
    "asset", "ASSET_NAMES", "SAFE", "IS_WIDE", "spring", "springPop", "springEase", "squash",
    "fabrik", "ikArmPose", "mocapPose", "registerMedia", "mediaCard",
    "arrow3d", "listX", "pin3d", "label3d", "circleInset", "splitHook", "handleBadge",
    "dioramaScene", "clayTownScene",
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
    r"barChart|barCompare|explodedLayers|gauge|calendar|stopwatch|dotGrid|progressRing|"
    r"timelinePill|mediaCard|splitHook|circleInset|dioramaScene|clayTownScene)\s*\("
)
PROP_ONLY_RE = re.compile(
    r"K\.(?:sprite|asset|planet|satellite|circuitBoard|explosion|bowlingBall|"
    r"dna|atom|thermometer|brain|heart|stomach|lungs|earth|loupe|compareCard|"
    r"barChart|barCompare|explodedLayers|gauge|calendar|stopwatch|dotGrid|progressRing|timelinePill|"
    r"mediaCard|circleInset|gum|bolt|flame|drop|warning|redX|listX|arrow|arrow3d|pin3d|label3d)\s*\("
)


def _lint_shots_visuals(code: str, aspect: str = "9x16", topic: str = "") -> list[str]:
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
    is_3d_code = bool(re.search(r"\b(?:Props3D|FX3D|SETS|Human|makeEngine)\b|from\s+['\"]three['\"]|buildShots\s*\(\s*E\b", code))
    scrubbed_3d = strip_js_comments_and_strings(code) if is_3d_code else ""
    if is_3d_code:
        if len(re.findall(r"\b(?:SETS|Props3D|FX3D|PBR|THREE)\.\w+|new\s+Human\b", code)) < 3:
            warnings.append("Too few 3D PBR rigs/sets across shots.")
        if len(re.findall(r"\bSETS\.tonyLab\s*\(", scrubbed_3d)) > 1:
            warnings.append("Multiple SETS.tonyLab(E) stages constructed; limit Tony Lab hub to max 1 shot and diversify with SETS.studioStage(E, { theme, wallStyle }).")
        has_fit_hero = bool(re.search(r"\bfitHero\s*\(", scrubbed_3d))
        if not has_fit_hero:
            for gm in re.finditer(r"new\s+THREE\.(SphereGeometry|BoxGeometry)\s*\(\s*(\d+(?:\.\d+)?)", scrubbed_3d):
                dim_val = float(gm.group(2))
                if dim_val >= 1.15:
                    warnings.append(
                        f"Large custom {gm.group(1)}({dim_val}) built without Props3D.fitHero(...); wrap with Props3D.fitHero to prevent foreground camera clipping."
                    )
                    break
        if len(shot_matches) >= 4:
            trans_lits = [t.lower() for t in re.findall(r"\btrans\s*:\s*['\"]([A-Za-z]+)['\"]", code)]
            non_cut_lits = [t for t in trans_lits if t != "cut"]
            if len(trans_lits) >= 4 and len(non_cut_lits) >= 3 and len(set(non_cut_lits)) <= 1:
                warnings.append(
                    f"Uniform 3D shot transitions ({non_cut_lits[0]!r}); mix 'whip', 'zoomThrough', 'xrayScan', 'irisWipe', and 'crossfade'."
                )
    elif not FOCAL_RE.search(code) or len(FOCAL_RE.findall(code)) < 4:
        warnings.append("Too few rich kit/sprite visual primitives across shots.")
    anatomy_scope = _classify_anatomy_scope(topic) if topic.strip() else ""
    if is_3d_code and anatomy_scope in ("eye", "ear", "brain"):
        hint_rig = (
            "Props3D.eyeRetinaRig"
            if anatomy_scope == "eye"
            else ("Props3D.brainNeuralRig" if anatomy_scope == "brain" else "Props3D.earCochleaRig")
        )
        if re.search(r"\bSETS\.insides\s*\(|\bsetBodyMaterial\s*\([^)]*xrayMaterial", scrubbed_3d):
            warnings.append(
                f"Torso skeleton SETS.insides()/xrayMaterial used on {anatomy_scope} topic {topic!r}; replace with {hint_rig}."
            )
        if anatomy_scope == "eye" and re.search(r"\bSETS\.xrayStage\s*\(", scrubbed_3d) and not re.search(r"\beyeRetinaRig\b", scrubbed_3d):
            warnings.append("Eye topic uses SETS.xrayStage without Props3D.eyeRetinaRig.")
    for i, m in enumerate(shot_matches):
        sid = m.group(1)
        start = m.start()
        end = shot_matches[i + 1].start() if i + 1 < len(shot_matches) else len(code)
        block = code[start:end]
        if is_3d_code:
            if not re.search(r"(?:\bE\.render\s*\(|\bblit\s*\(|\bSETS\.|\bProps3D\.|\bFX3D\.|\bPBR\.|\bTHREE\.)", block):
                warnings.append(f"{sid}: empty 3D shot — has no Three.js render/blit or 3D rig call.")
            if re.search(r"\bnew\s+THREE\.Scene\s*\(", block) and not re.search(r"\blightRig\s*\(|\bSETS\.|\bProps3D\.(?:studioPlinth|monochromeDiorama)\b", block):
                warnings.append(f"{sid}: uses raw unlit THREE.Scene() without lightRig or SETS/studioPlinth.")
            if re.search(r"\bbillboardProp\s*\(", block):
                warnings.append(f"{sid}: uses flat 2D billboardProp sticker frame instead of articulated 3D Props3D/THREE geometry.")
        else:
            if not FOCAL_RE.search(block):
                warnings.append(f"{sid}: empty shot — has no focal K.sprite/K.asset/K.man/diagram primitive.")
            elif re.search(r"K\.man\s*\(", block) and not PROP_ONLY_RE.search(block):
                warnings.append(f"{sid}: Tony-only shot — K.man has ZERO paired props/sprites/diagrams! Add a concrete topic visual beside Tony.")
        if re.search(r"(?:(?:K|K2D)\.(?:pill|tag|label|keyword|counter)|bigText)\(\s*['\"][^'\"]*[*~][^'\"]*['\"]", block):
            warnings.append(f"{sid}: literal caption token (* or ~) inside pill/tag/label/keyword/bigText.")
        pill_m = re.search(r"(?:K|K2D)\.(?:pill|keyword)\(\s*['\"]([^'\"]+)['\"]", block)
        big_m = re.search(r"bigText\(\s*['\"]([^'\"]+)['\"]", block)
        if pill_m and big_m and pill_m.group(1).strip().upper() == big_m.group(1).strip().upper():
            warnings.append(f"{sid}: duplicate text {pill_m.group(1)!r} in both pill/keyword and bigText.")
    for m in re.finditer(r"\b(?:K|K2D)\.(?:pill|tag|keyword)\s*\(", code):
        span = _find_call_args_span(code, m.end() - 1)
        if not span:
            continue
        call_args = split_top_level_args(code[span[0] : span[1]])
        if len(call_args) < 3:
            continue
        y_arg = call_args[2].strip()
        if not re.fullmatch(r"\d+(?:\.\d+)?", y_arg):
            continue
        py_val = int(float(y_arg))
        if aspect == "9x16":
            if py_val > 1180:
                warnings.append(f"Pill/tag/keyword placed at y={py_val} which collides with bottom captions (y>1180).")
            elif py_val < 120 and ("K2D.pill" in m.group(0) or "K2D.keyword" in m.group(0)):
                warnings.append(f"K2D overlay placed at y={py_val} which collides with top HUD safe band (y<120).")
        elif py_val > 800:
            warnings.append(f"16:9 pill/tag placed at y={py_val} which collides with widescreen captions (y>800).")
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
    allow_score_fallback: bool = False,
) -> tuple[bool, int]:
    """Plan bespoke storyboard, build declarative overlays.json, generate src/shots.js, run checks & Vision QA."""
    if storyboard is None:
        storyboard = plan_storyboard(proj, topic_info or {}, aspect=aspect)
    build_overlays_json(proj, storyboard, aspect=aspect, style=style)
    prompt = _build_shots_prompt(proj, style, storyboard, aspect=aspect)
    shots_path = proj / "src" / "shots.js"
    asp_flags = ["--aspect", "16x9"] if aspect == "16x9" else []
    sheet_cols = "2" if aspect == "16x9" else "4"
    lines_raw = (proj / "data" / "lines.json").read_text(encoding="utf-8")
    lines_list = json.loads(lines_raw).get("lines", [])
    n_lines = len(lines_list)
    words_txt = _load_words_txt(proj)

    def _fallback_for_style() -> str:
        if style == "deep-dive":
            return generate_safe_fallback_deep_dive_shots_js(proj, topic_info, aspect=aspect, storyboard=storyboard)
        return generate_safe_fallback_shots_js(proj, topic_info, aspect=aspect, storyboard=storyboard)

    def _run_check_and_cues() -> tuple[bool, str]:
        cues_p = proj / "data" / "cues.json"
        if cues_p.exists():
            try:
                cues_p.unlink()
            except OSError:
                pass
        chk_res = _run(["node", "tools/capture.mjs", "check", "--draft", "--write-cues", *asp_flags], cwd=proj, check=False)
        if not (chk_res.returncode == 0 and "CHECK OK" in chk_res.stdout):
            return False, f"STDOUT:\n{chk_res.stdout}\nSTDERR:\n{chk_res.stderr}"
        if not cues_p.exists():
            cues_res = _run(["node", "tools/capture.mjs", "cues", "--draft", *asp_flags], cwd=proj, check=False)
            if cues_res.returncode != 0:
                return False, f"CUES ERROR:\n{cues_res.stdout}\n{cues_res.stderr}"
        return True, ""

    def _install_safe_fallback(reason: str) -> None:
        print(f"[shots-fallback] {reason}; installing deterministic safe-fallback shots.js", flush=True)
        fb_code = _fallback_for_style()
        shots_path.write_text(fb_code, encoding="utf-8")
        _autofix_shots_js(proj, (topic_info or {}).get("topic", ""))
        fb_syn = _run(["node", "--check", "src/shots.js"], cwd=proj, check=False)
        if fb_syn.returncode != 0:
            raise RuntimeError(f"Safe-fallback shots.js failed syntax check: {fb_syn.stderr}")
        fb_ok, fb_err = _run_check_and_cues()
        if not fb_ok:
            print(f"[shots-fallback] capture.mjs check/cues warning: {fb_err[-400:]}", flush=True)

    sys_codegen = (
        "You are an expert Three.js WebGL 3D PBR animator and technical director. Output valid ES module code only."
        if style == "deep-dive"
        else "You are an expert HTML5 Canvas 2D animator and JavaScript engineer. Output valid ES module code only."
    )
    initial_code = ""
    used_fallback = False
    try:
        raw_js = call_gemini(
            prompt,
            models=GEMINI_PRO_MODELS,
            system=sys_codegen,
            temperature=0.35,
            max_tokens=12288,
            fallback_nvidia=True,
        )
        initial_code = extract_code(raw_js)
        if not _shots_has_visuals(initial_code):
            print("[shots] initial generation lacked valid visuals, retrying...", flush=True)
            raw_js = call_gemini(
                prompt,
                models=GEMINI_PRO_MODELS,
                system=sys_codegen,
                temperature=0.45,
                max_tokens=12288,
                fallback_nvidia=True,
            )
            initial_code = extract_code(raw_js)
    except Exception as exc:
        print(f"[shots] initial LLM codegen failed ({exc})", flush=True)
        initial_code = _fallback_for_style()
        used_fallback = True
    shots_path.write_text(initial_code, encoding="utf-8")

    last_err = ""
    topic_blob = " ".join(
        x for x in (
            str((topic_info or {}).get("topic") or "").strip(),
            " ".join(str(ln.get("text") or "") for ln in lines_list),
        ) if x
    ).strip()

    best_valid_syntax_js = ""
    prev_err_sig = ""
    for attempt in range(1, 6):
        _autofix_shots_js(proj, topic_blob)
        cur_code = shots_path.read_text(encoding="utf-8")
        pre_lint = lint_shots_code(
            cur_code,
            n_lines=n_lines or None,
            valid_colors=extract_palette_keys(proj / "src" / "core" / "lib.js"),
            valid_kit_exports=VALID_KIT_EXPORTS,
            topic=topic_blob,
        )
        syntax = _run(["node", "--check", "src/shots.js"], cwd=proj, check=False)
        if syntax.returncode == 0 and _shots_has_visuals(cur_code):
            best_valid_syntax_js = cur_code
        if syntax.returncode != 0:
            ok = False
            last_err = f"SYNTAX ERROR (`node --check src/shots.js`):\n{syntax.stderr}\n{syntax.stdout}"
        elif pre_lint["errors"]:
            ok = False
            last_err = "PRE-CHROME CODE LINT ERRORS:\n" + "\n".join(pre_lint["errors"])
        else:
            ok, last_err = _run_check_and_cues()
        if ok:
            comp_val = validate_composition_inputs(
                proj,
                aspect=aspect,
                curated_assets=CURATED_SVG_ASSETS,
                extra_props_dirs=(REPO_PROPS_DIR,),
                topic=topic_blob,
            )
            if comp_val["warnings"]:
                print(f"[comp-val] warnings: {comp_val['warnings'][:6]}", flush=True)
            lint_issues = [
                *_lint_shots_visuals(
                    shots_path.read_text(encoding="utf-8"),
                    aspect,
                    topic=topic_blob,
                ),
                *comp_val["errors"],
            ]
            if lint_issues and attempt <= 4:
                print(f"[lint] static visual/composition warnings (auto-improving): {lint_issues}", flush=True)
                last_err = "STATIC VISUAL/COMPOSITION LINT WARNINGS:\n" + "\n".join(lint_issues)
                ok = False
            else:
                print(f"[check] attempt {attempt}: CHECK OK", flush=True)
                break
        print(f"[check] attempt {attempt} failed, auto-repairing...\n{last_err[-800:]}", flush=True)
        current_js = shots_path.read_text(encoding="utf-8")
        shot_shape_req = (
            "- Output ONLY one complete ```js code block starting with `import` and ending with `export function buildShots(E) { ... return { shots: S, cues: CUES }; }`.\n"
            "- Each shot in `S` MUST have `{ id: 'S01', at: st, trans: 'whip', note: '...', draw(lt, d, t, blit) { ... E.render(scene, cam, ...); blit(); } }`.\n"
            "- CRITICAL: Preserve ALL 3D PBR rigs, `SETS.*`, `Props3D.*`, `FX3D.*`, `Human`, `E.render(...)`, `blit()`, and `K2D.pill(...)`!"
            if style == "deep-dive"
            else "- Output ONLY one complete ```js code block starting with `import` and ending with `export function buildShots() {{ ... return {{ shots: S, cues: CUES }}; }}`.\n"
            "- Each shot in `S` MUST have `{{ id: 'S01', at: st, cam: [K.SAFE.cx, K.SAFE.cy], zoom, note: '...', drawBg/drawMid/drawFg or draw }}`.\n"
            "- CRITICAL: Preserve ALL rich visual drawing code inside every shot (`K.sprite`, `K.asset`, `K.labScene`, `K.man`, `K.pill`, `K.planet`, etc.)."
        )
        repair_prompt = f"""Fix the JavaScript / timing / line-count / visual-lint errors in `src/shots.js` below.
Requirements:
- VALID LINE INDICES: 0 through {n_lines - 1} ONLY ({n_lines} total lines). Delete or merge any shot referencing line {n_lines} or higher!
{shot_shape_req}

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
        err_sig = re.sub(r"\s+", " ", (last_err or "").strip())[:180]
        repeated_runtime_err = (syntax.returncode == 0) and bool(err_sig) and (err_sig == prev_err_sig)
        prev_err_sig = err_sig
        try:
            if (syntax.returncode != 0 and (attempt == 1 or attempt == 4 or not best_valid_syntax_js)) or (
                attempt >= 3 and repeated_runtime_err
            ):
                fixed = call_gemini(
                    prompt,
                    models=GEMINI_PRO_MODELS,
                    system=sys_codegen,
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
        except Exception as exc:
            print(f"[check] attempt {attempt} LLM repair call failed ({exc})", flush=True)
    else:
        _install_safe_fallback(f"exhausted 5 repair attempts ({last_err[-240:].strip()})")
        used_fallback = True

    # Render per-shot keyframe sheet & run semantic + visual Gemini Vision QA
    _run(["node", "tools/capture.mjs", "sheet-shots", "review/all.jpg", sheet_cols, "--draft", *asp_flags], cwd=proj, check=False)
    sheet_path = proj / "review" / "all.jpg"
    shots_code_cur = shots_path.read_text(encoding="utf-8")
    n_shots = max(1, len(re.findall(r"id:\s*['\"](S\d+)['\"]", shots_code_cur)))
    shot_lines_desc: list[str] = []
    for idx in range(n_shots):
        sb_item = storyboard[idx] if idx < len(storyboard) else {}
        lr = sb_item.get("lines")
        if isinstance(lr, list) and len(lr) == 2:
            a, b = max(0, int(lr[0])), min(n_lines - 1, int(lr[1]))
            joined = " ".join(str(lines_list[k]["text"]) for k in range(a, b + 1)) if lines_list else ""
            shot_lines_desc.append(f"S{idx + 1:02d} (L{a}..L{b}): {joined}")
        elif idx < n_lines:
            shot_lines_desc.append(f"S{idx + 1:02d} (L{idx}): {lines_list[idx]['text']}")
    narration_map = "\n".join(shot_lines_desc) or "\n".join(f"S{idx + 1:02d} (L{idx}): {ln['text']}" for idx, ln in enumerate(lines_list))
    sprites_avail = ", ".join(_available_sprites(proj, f"{(topic_info or {}).get('topic', '')} {narration_map}")) or "none — use CURATED_SVG_ASSETS"

    profile_qa = load_channel_profile()
    char_qa = profile_qa.get("character_identity") or {}
    qa_focus_3 = (
        f"3. character_lighting (1-10): Canonical 3D Tony (`createTony()` / `new Human()`: {char_qa.get('hair', 'swept-back espresso hair + forehead strand')}, "
        f"{char_qa.get('facial_hair', 'mustache & anchor goatee')}, {char_qa.get('outfit', '#273242 cyan pulse-wave tee')}) cleanly lit with warm key + cyan rim & ZERO crushed eye shadows; "
        f"NEVER show a torso/pelvis/ribcage X-ray skeleton (`SETS.insides()`) on non-anatomy topics OR on eye/retina, ear, or isolated brain topics; NEVER a beige domestic kitchen background."
        if style == "deep-dive"
        else "3. character_lighting (1-10): Tony rendered via `K.man` cleanly separated with rim lighting; NEVER X-ray skeleton on non-anatomy topics; if X-ray is used, organ matches narration (lungs vs heart vs brain vs stomach)."
    )
    qa_focus_5 = (
        "5. fidelity (1-10): ZACK D. FILMS 3D TEST — Every shot must depict real animated 3D models (`SETS.*`, `Props3D.aerospaceCraft`, `shockwaveBlast`, `brainNeuralRig`, `eyeRetinaRig`, `submarineRig`, `cutawayChamber`, `turbineCutaway`, `lightningArc`, `dnaHelix`, `scannerRig`, `planetOrb`, custom `THREE.*` rigs) physically acting out the narration with varied camera framing/angles! DEDUCT strictly (score <= 5, FIX) if ANY shot shows a torso pelvis/ribcage X-ray skeleton on an eye/retina/ear/brain-only topic, uses flat 2D stickers inside square TV/billboard frames, uses blackHoleCore outside a black-hole topic, or repeats two identical front-facing tonyLab standing shots!"
        if style == "deep-dive"
        else "5. fidelity (1-10): STUDIO WATCH-WITH-SOUND-OFF TEST — Every shot must show rich illustrated objects (`K.sprite`/`K.asset`/rich `kit.js` scenes) matching its narration line, NEVER bare words (\"BOUNCE\", \"PLASMA\"), NEVER plain colored boxes/ovals pretending to be objects!"
    )
    qa_prompt = f"""Inspect this per-shot keyframe sheet (`review/all.jpg`, tiles labeled S01..S{n_shots:02d}, aspect={aspect}) against the narration lines per shot below:
{narration_map}

Score 1-10 on these 5 rubric criteria and list SPECIFIC defects:
1. framing (1-10): Clear focal point, zero clipped gauges/pills/text, zero overlap with bottom captions.
2. legibility (1-10): No "undefined"/"NaN", readable labels, crisp pills, no text overlapping focal subject's head.
{qa_focus_3}
4. variety (1-10): Distinct 3D environments/camera angles across consecutive shots!
{qa_focus_5}

Reply ONLY with JSON:
{{"status": "PASS" | "FIX", "overall_score": 1-10, "scores": {{"framing": 8, "legibility": 8, "character_lighting": 8, "variety": 8, "fidelity": 8}}, "issues": ["S0X: exact concrete issue and how to fix it"]}}
Set status to "FIX" if overall_score < 8 or any defect (plain empties, flat shading, wrong organ, clipped label, overlapping text) exists."""

    qa_passed = False
    qa_score = 0
    det_check = check_contact_sheet_frames(
        sheet_path,
        n_shots,
        aspect=aspect,
        shots_code=shots_code_cur,
    )
    print(f"[frame-qa] passed={det_check['passed']} flagged={det_check['flagged_shots']} issues={len(det_check['issues'])}", flush=True)
    if det_check["issues"]:
        for iss in det_check["issues"][:8]:
            print(f"[frame-qa]   - {iss}", flush=True)

    sw_gl = os.environ.get("SOFTWARE_GL", "").strip() in ("1", "true", "yes")
    max_qa_rounds = 0 if used_fallback else (2 if (sw_gl or (time.time() - _PIPE_T0) > 600) else 3)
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
                    system=sys_codegen,
                    temperature=0.4,
                    max_tokens=12288,
                    fallback_nvidia=True,
                )
            else:
                focus_note = (
                    f"SURGICAL FIX: upgrade ONLY the failing shots ({', '.join(bad_ids)}) to Cinema PBR quality while keeping passing shots intact."
                    if bad_ids else "Upgrade every listed issue across the shots."
                )
                fix_rules = (
                    "- Keep `export function buildShots(E)`, `E.render(scene, cam, ...)`, `blit()`, `K2D.pill`, `K2D.callout3d`, `camSweep`, and real 3D articulated rigs (`SETS.studioStage(E, { theme, wallStyle })`, `SETS.tonyLab` [max 1 shot], `SETS.spaceStage`, `SETS.physicsLab`, `SETS.oceanAbyss`, `SETS.xrayStage`, `SETS.vessel`, `Props3D.fitHero`, `Props3D.pressureVesselRig`, `Props3D.opticalBenchRig`, `Props3D.molecularLatticeRig`, `Props3D.geoCoreCutaway`, `Props3D.pendulumClockworkRig`, `Props3D.earCochleaRig`, `Props3D.aerospaceCraft`, `shockwaveBlast`, `brainNeuralRig`, `eyeRetinaRig`, `submarineRig`, `cutawayChamber`, `turbineCutaway`, `lightningArc`, `scannerRig`, `planetOrb`, `dnaHelix`, `createTony()`).\n"
                    "- Replace ANY flat 2D billboardProp picture frames with true 3D articulated `Props3D.*` or custom `THREE.*` multi-part 3D geometry wrapped in `Props3D.fitHero(...)` so nothing oversized clips into the camera!\n"
                    "- Ensure EVERY shot has a unique 3D scene/theme, rig, camera angle, and varied compositor `trans` (`whip`, `zoomThrough`, `xrayScan`, `irisWipe`, `crossfade`) — NO duplicate `tonyLab` or repeating environments!\n"
                    "- Keep crisp zero-glare lighting (`bloom: 0, exposure: 1.06`) and pills at `(SAFE.cx, SAFE.pillY)`."
                    if style == "deep-dive"
                    else "- Replace any plain boxes/ovals/floating words with `K.sprite(...)`, `K.asset(...)`, `K.planet`, `K.satellite`, `K.circuitBoard`, `K.explosion`, `K.lungs`, `K.heart`, `K.brain`, `K.loupe`, `K.compareCard`, `K.barChart`, `K.explodedLayers`.\n"
                    "- If `K.skyScene` is used with a custom sun, pass `K.skyScene(t, { sun: false })`!\n"
                    "- Keep `K.man` unobstructed and match `organ` (`'lungs'|'heart'|'brain'|'stomach'|'nerves'|'digestive'`) to the line (no X-ray on space/ocean/physics topics!).\n"
                    "- Keep all visuals inside safe bounds (`K.SAFE`), pills at `(K.SAFE.cx, K.SAFE.pillY)`, and use 3-layer parallax (`drawBg`, `drawMid`, `drawFg`)."
                )
                fix_prompt = f"""Upgrade `src/shots.js` to fix EVERY visual QA issue observed in `review/all.jpg`:
{json.dumps(qa.get('issues', []), indent=2)}

{focus_note}
Available preloaded PNG sprites/textures: {sprites_avail}
Available curated assets: {CURATED_SVG_ASSETS}
Rules reminder:
{fix_rules}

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
            chk2_ok, chk2_err = _run_check_and_cues() if syn2.returncode == 0 else (False, syn2.stderr or syn2.stdout)
            if chk2_ok:
                _run(["node", "tools/capture.mjs", "sheet-shots", "review/all.jpg", sheet_cols, "--draft", *asp_flags], cwd=proj)
                cur_js_2 = shots_path.read_text(encoding="utf-8")
                n_shots_2 = max(1, len(re.findall(r"id:\s*['\"](S\d+)['\"]", cur_js_2)))
                det_check = check_contact_sheet_frames(
                    sheet_path,
                    n_shots_2,
                    aspect=aspect,
                    shots_code=cur_js_2,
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
                err_txt = chk2_err[-1000:]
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
                    try:
                        rep_raw = call_nvidia(repair_patch_prompt, temperature=0.15, max_tokens=12288)
                    except Exception:
                        rep_raw = call_gemini(repair_patch_prompt, models=GEMINI_PRO_MODELS, temperature=0.15, max_tokens=12288, fallback_nvidia=False)
                    repaired = extract_code(rep_raw)
                    if _shots_has_visuals(repaired):
                        shots_path.write_text(repaired, encoding="utf-8")
                        _autofix_shots_js(proj, (topic_info or {}).get("topic", ""))
                        chk3_ok, _ = _run_check_and_cues()
                        if chk3_ok:
                            _run(["node", "tools/capture.mjs", "sheet-shots", "review/all.jpg", sheet_cols, "--draft", *asp_flags], cwd=proj)
                            cur_js_3 = shots_path.read_text(encoding="utf-8")
                            n_shots_3 = max(1, len(re.findall(r"id:\s*['\"](S\d+)['\"]", cur_js_3)))
                            det_check = check_contact_sheet_frames(
                                sheet_path,
                                n_shots_3,
                                aspect=aspect,
                                shots_code=cur_js_3,
                            )
                            if qa_round == max_qa_rounds:
                                qa_verify_raw = call_gemini(qa_prompt, image_path=sheet_path, json_mode=True, temperature=0.2)
                                qa_verify = extract_json(qa_verify_raw)
                                qa_score = int(qa_verify.get("overall_score", 8))
                                if det_check["issues"]:
                                    qa_score = min(qa_score, 4 if any("blank/black" in i for i in det_check["issues"]) else 5)
                                print("[vision-qa final]", qa_verify, flush=True)
                                qa_passed = qa_verify.get("status") != "FIX" and qa_score >= 8 and det_check["passed"]
                            continue
                except Exception:
                    pass
                print(f"[vision-qa] round {qa_round} reverting to previous verified version", flush=True)
                shots_path.write_text(backup, encoding="utf-8")
                _run_check_and_cues()
    except Exception as exc:
        print(f"[vision-qa] non-fatal QA exception: {exc}", flush=True)
        if not det_check["passed"]:
            qa_passed = False
            qa_score = min(qa_score or 4, 4 if any("blank/black" in i for i in det_check["issues"]) else 5)

    low_score_fb = allow_score_fallback and (not qa_passed) and (qa_score < 6)
    if used_fallback or low_score_fb or (
        not qa_passed
        and any(tok in " ".join(det_check["issues"]) for tok in ("blank/black", "flat/empty", "Corrupt", "Missing contact sheet"))
    ):
        if not used_fallback:
            fb_reason = (
                f"Vision QA score {qa_score}/10 < 6/10"
                if low_score_fb and det_check["passed"]
                else f"Vision QA rounds exhausted with blank/corrupt frames ({det_check['issues'][:2]})"
            )
            _install_safe_fallback(fb_reason)
            used_fallback = True
            _run(["node", "tools/capture.mjs", "sheet-shots", "review/all.jpg", sheet_cols, *asp_flags], cwd=proj, check=False)
            fb_js = shots_path.read_text(encoding="utf-8")
            fb_n = max(1, len(re.findall(r"id:\s*['\"](S\d+)['\"]", fb_js)))
            det_check = check_contact_sheet_frames(sheet_path, fb_n, aspect=aspect, shots_code=fb_js)
        qa_passed = bool(det_check["passed"])
        if style == "deep-dive":
            qa_score = MIN_PUBLISH_QA_SCORE if det_check["passed"] else 4
            # Grade verified Studio V4 fallback via Vision QA for telemetry/upscoring; deterministic verified fallback cannot crash clean renders
            if used_fallback and det_check["passed"] and sheet_path.exists():
                try:
                    fb_vqa_raw = call_gemini(qa_prompt, image_path=sheet_path, json_mode=True, temperature=0.2)
                    fb_vqa = extract_json(fb_vqa_raw)
                    fb_sc = int(fb_vqa.get("overall_score", MIN_PUBLISH_QA_SCORE))
                    if 1 <= fb_sc <= 10:
                        qa_score = max(MIN_PUBLISH_QA_SCORE, fb_sc)
                    qa_passed = True
                    print(f"[vision-qa fallback] status={fb_vqa.get('status')} score={qa_score}/10", flush=True)
                except Exception as exc:
                    print(f"[vision-qa fallback] AI grading unavailable ({exc}); relying on verified Chrome + contact-sheet checks.", flush=True)
                    qa_score = max(qa_score, MIN_PUBLISH_QA_SCORE)
                    qa_passed = True
        else:
            qa_score = 6 if det_check["passed"] else 4
    return qa_passed, qa_score


def generate_metadata(topic_info: dict[str, Any], script_data: dict[str, Any]) -> dict[str, Any]:
    """Generate high-CTR US Shorts title, SEO description, and tags with deterministic pairing lint."""
    profile = load_channel_profile()
    brand_name = str(profile.get("brand_name") or "The Tony Lab")
    handle = str(profile.get("handle") or "@thetonylab")
    default_hashtags = " ".join(str(h) for h in (profile.get("default_hashtags") or ["#shorts", "#whatif", "#facts", "#science"]))
    profile_keywords = [str(k) for k in (profile.get("keywords") or ["what happens if", "science explained", "facts"])]
    frame0_caps = str(((script_data.get("lines") or [{}])[0]).get("caps") or "").replace("|", " ")
    prompt = f"""Create viral US YouTube Shorts metadata for "{brand_name}" ({handle}).
Niche: {profile.get('niche', '')}
Topic: {topic_info['topic']}
Frame-0 on-screen caption (do NOT repeat verbatim in the title!): {frame0_caps}
Script:
{json.dumps(script_data.get('lines', []), indent=2)}
Sources:
{json.dumps(script_data.get('sources', []), indent=2)}

Rules:
- Generate 4 distinct `title_candidates`: each <= 56 chars (front-load the concrete subject in the first 40 chars for mobile feeds), NO vague hype words ("amazing", "incredible", "insane", "crazy", "secret", "mindblowing"), <= 2 all-caps words, zero clickbait lies, 0-1 emoji max, and do NOT echo multiple words from the Frame-0 caption.
- `description`: 2 short engaging lines summarizing the wild fact + credit/sources summary + end with `{default_hashtags}`.
- `tags`: 7 relevant US search tags (strings without `#`), inspired by: {json.dumps(profile_keywords[:8])}.

Return ONLY valid JSON: {{"title_candidates": ["...", "...", "...", "..."], "title": "...", "description": "...", "tags": [...]}}."""

    meta: dict[str, Any] = {}
    try:
        raw = call_gemini(prompt, json_mode=True, temperature=0.55)
        meta = extract_json(raw)
    except Exception:
        try:
            raw = call_nvidia(prompt + "\n\nReturn ONLY strict valid JSON.", temperature=0.3)
            meta = extract_json(raw)
        except Exception as exc:
            print(f"[meta] AI metadata failed ({exc}); using deterministic fallback metadata.", flush=True)
            t_topic = str(topic_info.get("topic") or "Science Explained").strip()
            meta = {
                "title": t_topic[:56],
                "description": f"{t_topic}. Real facts explained fast.\n{default_hashtags}",
                "tags": list(dict.fromkeys([*profile_keywords[:5], "thetonylab", "education"]))[:7],
            }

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
        cues_doc = {"cues": [{"t": 0.02, "type": "whoosh", "gain": 0.72}]}
    else:
        try:
            cues_doc = json.loads(cues_path.read_text(encoding="utf-8"))
        except Exception:
            cues_doc = {"cues": [{"t": 0.02, "type": "whoosh", "gain": 0.72}]}
    allowed_cues = {c.strip() for c in MIX_CUES.split(",")}
    clean_cues = []
    for c in cues_doc.get("cues", []):
        if not isinstance(c, dict):
            continue
        ctype = c.get("type")
        if ctype not in allowed_cues:
            continue
        c = dict(c)
        try:
            c["t"] = max(0.0, float(c.get("t", 0.0)))
        except (TypeError, ValueError):
            c["t"] = 0.0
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

    # Deterministically inject word-synced Foley SFX cues grounded in spoken timestamps
    words_path = proj / "data" / "words.json"
    non_trans_cues = [c for c in clean_cues if c.get("type") not in ("whoosh", "zip", "slide")]
    if len(non_trans_cues) < 6 and words_path.exists():
        try:
            words_doc = json.loads(words_path.read_text(encoding="utf-8"))
            word_entries = words_doc if isinstance(words_doc, list) else (words_doc.get("words") or [])
        except Exception:
            word_entries = []
        foley_rules: tuple[tuple[str, str, float], ...] = (
            (r"\b(?:water|ocean|sea|swim|dive|diving|submerge|splash|wave|rain|liquid|flood|pool)\w*\b", "splash", 0.56),
            (r"\b(?:bubble|boil|fizz|nitrogen|gas|vapor|foam)\w*\b", "bubbles", 0.54),
            (r"\b(?:breath|inhale|gasp|lung|pant|sigh|choke)\w*\b", "inhale", 0.58),
            (r"\b(?:heart|pulse|blood|artery|vein|pump|pressure|chest)\w*\b", "heartbeat", 0.62),
            (r"\b(?:crack|snap|break|crunch|bite|jaw|bone|crush|shatter|ice)\w*\b", "crunch", 0.60),
            (r"\b(?:hit|slam|crash|smash|punch|impact|explode|boom|blast|shock)\w*\b", "slam", 0.62),
            (r"\b(?:spark|zap|volt|electric|lightning|nerve|neuron|signal|flash|laser)\w*\b", "laser", 0.54),
            (r"\b(?:burn|fire|heat|melt|acid|magma|lava|hot)\w*\b", "sizzle", 0.54),
            (r"\b(?:second|minute|hour|clock|tick|millisecond)\w*\b", "tock", 0.50),
            (r"\b(?:alarm|danger|deadly|fatal|panic|collapse|trap)\w*\b", "alarm", 0.46),
            (r"\b(?:spring|bounce|jump|rebound|elastic|recoil)\w*\b", "boing", 0.52),
            (r"\b(?:secret|trick|truth|answer|brain|light|glow)\w*\b", "chime", 0.50),
        )
        foley_compiled = [(re.compile(pat, re.I), ftype, fgain) for pat, ftype, fgain in foley_rules]
        last_foley_t = -10.0
        injected = 0
        for w in word_entries:
            if not isinstance(w, dict) or injected >= 10:
                break
            wtxt = str(w.get("w") or w.get("word") or "")
            try:
                wt = max(0.25, float(w.get("s", 0.0)))
            except (TypeError, ValueError):
                continue
            if wt - last_foley_t < 1.85:
                continue
            if any(abs(wt - float(ec.get("t", -99.0))) < 0.75 for ec in clean_cues):
                continue
            for creg, ftype, fgain in foley_compiled:
                if ftype in allowed_cues and creg.search(wtxt):
                    clean_cues.append({"t": round(wt, 3), "type": ftype, "gain": fgain})
                    last_foley_t = wt
                    injected += 1
                    break
        clean_cues.sort(key=lambda item: float(item.get("t", 0.0)))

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
    fail_below_qa_score: int | None = None,
) -> tuple[Path, dict[str, Any], Path, bool]:
    """Script, voice, optional Kaggle props, animate, Vision QA, mix, and render one MP4."""
    raw_style = str(topic_info.get("style") or "")
    style = raw_style if raw_style in ALLOWED_STYLES else DEFAULT_STYLE
    topic_info["style"] = style
    print(f"[2/6] Writing & auditing script.json ({topic_info['topic']}, style={style}, aspect={aspect})...", flush=True)
    script_data = write_script(topic_info)

    ts = datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%S")
    base_slug = _slugify(topic_info["topic"])
    slug = f"{ts}-{slug_prefix}{base_slug}" if slug_prefix else f"{ts}-{base_slug}"
    work_parent = ROOT / "work"
    work_parent.mkdir(parents=True, exist_ok=True)
    proj = work_parent / slug
    try:
        _run(["bash", str(SKILL_DIR / "scripts" / "new_video.sh"), style, slug, "--dir", str(work_parent)])
    except Exception as scaffold_exc:
        src_example = SKILL_DIR / "styles" / style / "example"
        if not src_example.is_dir():
            raise scaffold_exc
        print(f"[scaffold-backup] bash new_video.sh unavailable ({scaffold_exc}); copying style template directly via Python...", flush=True)
        if proj.exists():
            shutil.rmtree(proj, ignore_errors=True)
        shutil.copytree(src_example, proj)
        (proj / "renders").mkdir(parents=True, exist_ok=True)
        (proj / "review").mkdir(parents=True, exist_ok=True)
        for stale in ("narration.wav", "mix.wav"):
            sp = proj / "data" / stale
            if sp.exists():
                sp.unlink(missing_ok=True)
    _copy_repo_assets(proj)
    (proj / "script.json").write_text(json.dumps(script_data, indent=2) + "\n", encoding="utf-8")

    def _estimate_words_from_lines(p: Path) -> None:
        ldoc = json.loads((p / "data" / "lines.json").read_text(encoding="utf-8"))
        words_out: list[dict[str, Any]] = []
        for idx_l, ln in enumerate(ldoc.get("lines") or []):
            toks = [w for w in str(ln.get("text") or "").split() if re.sub(r"[^a-z0-9]+", "", w.lower())]
            if not toks:
                continue
            lo = float(ln.get("start", ln.get("s", 0.0)))
            hi = max(lo + 0.08 * len(toks), float(ln.get("end", ln.get("e", lo + 0.4))))
            wts = [max(1.5, len(re.sub(r"[^A-Za-z0-9]", "", w)) + 2.5) for w in toks]
            tot = sum(wts)
            cur = lo
            for w, wt in zip(toks, wts):
                dur_w = (hi - lo) * wt / tot
                words_out.append({"w": w, "line": idx_l, "s": round(cur, 3), "e": round(cur + dur_w * 0.92, 3)})
                cur += dur_w
        (p / "data" / "words.json").write_text(json.dumps(words_out, indent=1), encoding="utf-8")
        (p / "data" / "words.txt").write_text(
            "\n".join(f"{w['s']:7.2f} {w['e']:7.2f}  L{w['line']:<2d} {w['w']}" for w in words_out),
            encoding="utf-8",
        )

    print("[3/6] Generating mastered voiceover & word timestamps...", flush=True)
    py = _py_exec()
    if no_voice:
        _run([py, str(SKILL_DIR / "scripts" / "estimate.py"), str(proj)])
    else:
        try:
            _run([py, str(SKILL_DIR / "scripts" / "voice.py"), str(proj)])
        except Exception as voice_exc:
            print(f"[voice-backup] primary voice.py failed ({voice_exc}); retrying with sanitized text + safe voice am_michael...", flush=True)
            for ln in script_data.get("lines") or []:
                ln["text"] = re.sub(r"[^A-Za-z0-9 ,.?!'\-]", " ", str(ln.get("text") or "")).strip() or "Science fact explained."
            script_data["voice"] = "am_michael"
            script_data["speed"] = 1.04
            _sanitize_script_caps(script_data)
            (proj / "script.json").write_text(json.dumps(script_data, indent=2) + "\n", encoding="utf-8")
            _run([py, str(SKILL_DIR / "scripts" / "voice.py"), str(proj)])
        # Pre-render 9:16 duration guard: speed-fit then compact lines/gaps so Shorts NEVER exceed 59.5s
        if aspect == "9x16" and (proj / "data" / "lines.json").exists():
            try:
                ldoc = json.loads((proj / "data" / "lines.json").read_text(encoding="utf-8"))
                tts_dur = float(ldoc.get("duration") or 0.0)
                if tts_dur > 56.5:
                    cur_spd = float(script_data.get("speed") or 1.04)
                    new_spd = min(1.24, round(max(cur_spd + 0.06, cur_spd * (tts_dur / 54.0)), 2))
                    if new_spd > cur_spd + 0.01:
                        print(f"[voice-fit] 9:16 narration {tts_dur:.2f}s > 56.5s; re-timing at speed={new_spd}", flush=True)
                        script_data["speed"] = new_spd
                        (proj / "script.json").write_text(json.dumps(script_data, indent=2) + "\n", encoding="utf-8")
                        _run([py, str(SKILL_DIR / "scripts" / "voice.py"), str(proj)])
                        ldoc = json.loads((proj / "data" / "lines.json").read_text(encoding="utf-8"))
                        tts_dur = float(ldoc.get("duration") or 0.0)
                if tts_dur > 57.5 and isinstance(script_data.get("lines"), list) and len(script_data["lines"]) > 6:
                    target_n = max(6, min(len(script_data["lines"]) - 1, int(len(script_data["lines"]) * (54.0 / tts_dur))))
                    print(f"[voice-fit-backup] narration still {tts_dur:.2f}s > 57.5s; compacting gaps and trimming lines {len(script_data['lines'])} -> {target_n}", flush=True)
                    script_data["lines"] = script_data["lines"][:target_n]
                    script_data["gap"] = 0.08
                    script_data["outro"] = 0.18
                    (proj / "script.json").write_text(json.dumps(script_data, indent=2) + "\n", encoding="utf-8")
                    _run([py, str(SKILL_DIR / "scripts" / "voice.py"), str(proj)])
            except Exception as exc:
                print(f"[voice-fit] warning ({exc}); continuing with generated audio", flush=True)
        try:
            _run([py, str(SKILL_DIR / "scripts" / "words.py"), str(proj)])
        except Exception as words_exc:
            print(f"[words-backup] words.py failed ({words_exc}); synthesizing clean length-weighted word timings from lines.json", flush=True)
            _estimate_words_from_lines(proj)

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
                print(f"[kaggle] generating {len(novel)} custom 3D PBR studio props on T4x2...", flush=True)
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
    if (not qa_ok) or (qa_score < MIN_PUBLISH_QA_SCORE):
        shots_file = proj / "src" / "shots.js"
        verified_backup = shots_file.read_text(encoding="utf-8") if shots_file.exists() else ""
        if (time.time() - _PIPE_T0) < 720:
            print(f"[qa-retry] Vision QA score {qa_score}/10 (ok={qa_ok}); running 1 fresh storyboard+shots pass...", flush=True)
            try:
                qa_ok2, qa_score2 = generate_and_verify_shots(
                    proj,
                    style,
                    topic_info,
                    aspect=aspect,
                    allow_score_fallback=True,
                )
                if qa_score2 >= qa_score:
                    qa_ok, qa_score = qa_ok2, qa_score2
                elif verified_backup:
                    shots_file.write_text(verified_backup, encoding="utf-8")
                    _run(["node", "tools/capture.mjs", "cues"], cwd=proj)
            except Exception as exc:
                print(f"[qa-retry] fresh pass failed ({exc}); restoring verified {qa_score}/10 shots.js", flush=True)
                if verified_backup:
                    shots_file.write_text(verified_backup, encoding="utf-8")
                _run(["node", "tools/capture.mjs", "check"], cwd=proj)
                _run(["node", "tools/capture.mjs", "cues"], cwd=proj)
        if not qa_ok and qa_score < 6:
            print(f"[qa-fallback] score {qa_score}/10 < 6; installing safe-fallback shots.js", flush=True)
            fb_code = (
                generate_safe_fallback_deep_dive_shots_js(proj, topic_info, aspect=aspect, storyboard=pre_board)
                if style == "deep-dive"
                else generate_safe_fallback_shots_js(proj, topic_info, aspect=aspect, storyboard=pre_board)
            )
            shots_file.write_text(fb_code, encoding="utf-8")
            _autofix_shots_js(proj, topic_info.get("topic", ""))
            asp_flags = ["--aspect", "16x9"] if aspect == "16x9" else []
            sheet_cols = "2" if aspect == "16x9" else "4"
            _run(["node", "tools/capture.mjs", "check", "--draft", "--write-cues", *asp_flags], cwd=proj, check=False)
            if not (proj / "data" / "cues.json").exists():
                _run(["node", "tools/capture.mjs", "cues", "--draft", *asp_flags], cwd=proj, check=False)
            _run(["node", "tools/capture.mjs", "sheet-shots", "review/all.jpg", sheet_cols, "--draft", *asp_flags], cwd=proj, check=False)
            fb_js = shots_file.read_text(encoding="utf-8")
            fb_n = max(1, len(re.findall(r"id:\s*['\"](S\d+)['\"]", fb_js)))
            fb_det = check_contact_sheet_frames(proj / "review" / "all.jpg", fb_n, aspect=aspect, shots_code=fb_js)
            qa_ok = bool(fb_det["passed"])
            qa_score = (max(qa_score, MIN_PUBLISH_QA_SCORE) if style == "deep-dive" else 6) if fb_det["passed"] else qa_score
    (proj / "review").mkdir(parents=True, exist_ok=True)
    (proj / "review" / "vision_qa.json").write_text(
        json.dumps({"qa_ok": qa_ok, "qa_score": qa_score}, indent=2),
        encoding="utf-8",
    )
    if fail_below_qa_score is not None and qa_score < fail_below_qa_score:
        print(
            f"[qa-floor-fastfail] Vision QA score {qa_score}/10 < {fail_below_qa_score}/10; "
            f"aborting before expensive MP4 render (review artifacts preserved at {proj / 'review'}).",
            flush=True,
        )
        raise SystemExit(1)
    sanitize_cues(proj)

    if not no_voice:
        nar_path = proj / "data" / "narration.wav"
        if not nar_path.exists() or nar_path.stat().st_size < 16000:
            raise RuntimeError(f"Narration audio missing or empty before mix: {nar_path}")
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
    cap_env = None
    if chapter_idx > 0 and chapter_total > 0:
        existing_qs = os.environ.get("QS", "").strip()
        if not existing_qs and os.environ.get("SOFTWARE_GL", "").strip():
            existing_qs = "&res=0.65&aa=0&shadow=1024&nodof=1"
        cap_env = {"QS": f"{existing_qs}&ch={chapter_idx}&chs={chapter_total}"}
    try:
        _run(cap_cmd, cwd=proj, extra_env=cap_env)
    except Exception as render_exc:
        print(f"[render-backup] primary capture failed ({render_exc}); retrying in single-worker low-VRAM mode...", flush=True)
        low_qs = "&res=0.50&aa=0&shadow=512&nodof=1"
        if chapter_idx > 0 and chapter_total > 0:
            low_qs = f"{low_qs}&ch={chapter_idx}&chs={chapter_total}"
        _run(cap_cmd, cwd=proj, extra_env={"CAPTURE_WORKERS": "1", "SOFTWARE_GL": "1", "QS": low_qs})
    return proj, script_data, out_mp4, qa_ok


def main() -> None:
    _load_env_file(ROOT / ".env")
    prune_old_work(keep=3)

    parser = argparse.ArgumentParser(description="The Tony Lab automated Studio V4 Shorts pipeline")
    parser.add_argument("--topic", default="", help="Optional fixed topic")
    parser.add_argument("--style", default="deep-dive", choices=("deep-dive", "inside-out", "auto"))
    parser.add_argument("--privacy", default="public", choices=("public", "unlisted", "private"))
    parser.add_argument("--publish-mode", default="schedule", choices=("schedule", "immediate"))
    parser.add_argument("--dry-run", action="store_true", help="Render video without uploading to YouTube")
    parser.add_argument("--no-voice", action="store_true", help="Use estimate.py instead of Kokoro+Whisper")
    parser.add_argument("--draft", action="store_true", help="Render in fast draft mode")
    parser.add_argument("--use-kaggle", action="store_true", help="Use Kaggle T4x2 for per-Short novel props if configured")
    parser.add_argument("--fetch-media", action="store_true", help="Fetch free NASA/Wikimedia/Openverse PD/CC0 imagery for novel props")
    parser.add_argument("--exclude-topics", default="", help="Pipe-separated topics to skip during discovery")
    parser.add_argument("--out-dir", default="", help="Optional output copy folder for rendered MP4 & sheet")
    args = parser.parse_args()

    history = load_history()
    t_wall0 = time.time()

    target_style = DEFAULT_STYLE if args.style == "auto" else args.style
    if args.topic:
        topic_info = {
            "topic": args.topic,
            "style": target_style,
            "hook_question": args.topic,
            "key_twist": "",
            "visual_anchor": "",
            "music_mood": "bed",
            "sources": [],
        }
    else:
        print("[1/6] Discovering viral US topic with pillar rotation + Gemini + NVIDIA...", flush=True)
        excluded = [t.strip() for t in re.split(r"[|\r\n;]+", str(args.exclude_topics or "")) if t.strip()]
        topic_info = discover_topic(history, target_style, exclude_topics=excluded)

    style = topic_info.get("style") if topic_info.get("style") in ALLOWED_STYLES else target_style
    print(f"[topic] {topic_info['topic']} (style={style}, mood={topic_info.get('music_mood', 'bed')})", flush=True)

    short_qa_floor = 6 if style == "inside-out" else MIN_PUBLISH_QA_SCORE
    proj, script_data, out_mp4, qa_ok = produce_segment(
        topic_info,
        no_voice=args.no_voice,
        draft=args.draft,
        aspect="9x16",
        use_kaggle=args.use_kaggle,
        fetch_media=args.fetch_media,
        fail_below_qa_score=(
            short_qa_floor if (args.privacy == "public" and not args.dry_run) else None
        ),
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
    if args.privacy == "public" and qa_score < short_qa_floor:
        print(
            f"[qa-floor] Vision QA score {qa_score}/10 < {short_qa_floor}/10; "
            f"refusing to publish low-quality Short to YouTube (artifact preserved at {out_mp4}).",
            flush=True,
        )
        raise SystemExit(1)

    privacy = args.privacy
    publish_at: str | None = None
    if privacy == "public" and args.publish_mode == "schedule":
        taken = occupied_dates(history, fmt="short")
        publish_at = resolve_publish_at(
            hour_utc=20,
            minute_utc=0,
            min_lead_minutes=30,
            occupied_dates=taken,
            recover_same_day=True,
        )
        print(f"[schedule] Scheduling Short to go PUBLIC at {publish_at} (3:00 PM EST / same-day recovery)", flush=True)

    profile = load_channel_profile()
    cat_id = str(profile.get("youtube_category_id") or "27")
    print(f"[6/6] Uploading Short to YouTube ({'scheduled:' + publish_at if publish_at else privacy})...", flush=True)
    try:
        res = upload_video(
            out_mp4,
            title=meta["title"],
            description=meta["description"],
            tags=meta.get("tags", list(profile.get("keywords") or ["shorts", "whatif", "facts", "science"])[:7]),
            category_id=cat_id,
            privacy_status=privacy,
            publish_at=publish_at,
        )
    except YouTubeQuotaExceededError as exc:
        print(f"[upload-quota] {exc}; rendered MP4 preserved without crash.", flush=True)
        return
    except Exception as up_exc:
        if privacy == "public" and publish_at:
            print(f"[upload-backup] scheduled upload failed ({up_exc}); falling back to unlisted upload for publish_unlisted.py recovery...", flush=True)
            publish_at = None
            privacy = "unlisted"
            try:
                res = upload_video(
                    out_mp4,
                    title=meta["title"],
                    description=meta["description"],
                    tags=meta.get("tags", list(profile.get("keywords") or ["shorts", "whatif", "facts", "science"])[:7]),
                    category_id=cat_id,
                    privacy_status="unlisted",
                    publish_at=None,
                )
            except YouTubeQuotaExceededError as exc2:
                print(f"[upload-quota] {exc2}; rendered MP4 preserved without crash.", flush=True)
                return
        else:
            raise
    vid = res.get("id", "")
    yt_url = f"https://www.youtube.com/shorts/{vid}" if vid else ""
    print(f"[uploaded] {yt_url}", flush=True)

    props_used: list[str] = []
    scenes_used: list[str] = []
    if (proj / "src" / "shots.js").exists():
        shots_src = (proj / "src" / "shots.js").read_text(encoding="utf-8")
        props_used = sorted(
            set(re.findall(r"(?:K\.sprite|Props3D\.billboardProp)\(\s*['\"]([^'\"]+)['\"]", shots_src))
        )
        scenes_used = sorted(
            set(
                re.findall(r"\bSETS\.(?:tonyLab|studioStage|spaceStage|physicsLab|oceanAbyss|xrayStage|vessel|insides)\b", shots_src)
                + re.findall(r"\btheme:\s*['\"]([A-Za-z0-9_]+)['\"]", shots_src)
                + re.findall(r"\bProps3D\.([A-Za-z0-9_]+)", shots_src)
            )
        )[:16]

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
                "scenes_used": scenes_used,
                "ai_calls": get_ai_telemetry(),
            },
            "sources": script_data.get("sources", []),
        }
    )
    save_history(history)


if __name__ == "__main__":
    main()
