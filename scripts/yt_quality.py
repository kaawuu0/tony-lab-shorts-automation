"""Deterministic YouTube hook scoring & title/visual pairing linters for The Tony Lab.

Adapted from MIT-licensed `jakeschincariol/youtube-agent-skill` (`hookscore.py` & `title.py`),
tuned for fast-paced Shorts (5-9 word Frame-0 hooks) and Studio 16:9 Deep Dives.
"""
from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any

HOOKS_FILE = Path(__file__).resolve().parent / "hooks.json"

FILLER_WORDS = frozenset({
    "basically", "actually", "literally", "just", "really", "very", "so", "kind", "sort", "like",
    "guys", "hey", "welcome", "today", "video", "subscribe", "channel",
})
VAGUE_WORDS = frozenset({
    "amazing", "incredible", "insane", "crazy", "huge", "massive", "game", "changer", "secret",
    "powerful", "ultimate", "best", "revolutionary", "mind", "blowing", "mindblowing",
    "unbelievable", "epic", "perfect", "complete", "everything",
})
TITLE_STOP_WORDS = frozenset({
    "the", "a", "an", "of", "for", "to", "in", "on", "and", "or", "is", "are", "with",
    "your", "you", "my", "i", "this", "that", "it", "how", "what", "why", "when", "does",
})

CONCRETE_RE = re.compile(
    r"\b(\d[\d,.]*\s?(%|k|m|x|s|h|ft|lb|kg|mph)?|\$\d|"
    r"(?:(?:\d[\d,.]*|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|"
    r"thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|"
    r"forty|fifty|sixty|seventy|eighty|ninety)(?:\s+(?:hundred|thousand|million|billion|trillion))*|"
    r"(?:hundred|thousand|million|billion|trillion))"
    r"\s+(?:percent|degree|celsius|fahrenheit|kelvin|mile|kilometer|meter|foot|feet|inch|inches|"
    r"gram|kilogram|pound|ton|millisecond|microsecond|nanosecond|second|minute|hour|day|week|month|year|"
    r"volt|watt|time|teaspoon)s?|"
    r"absolute zero|zero viscosity|mph)\b",
    re.I,
)
YOU_RE = re.compile(r"\b(you|your|you're|youre|yourself)\b", re.I)
STAKE_RE = re.compile(
    r"\b(lose|lost|wasting|waste|quit|fail|broke|break|snap|snaps|cost|risk|before|stop|never|"
    r"die|dying|dead|burn|boil|shut|bans?|ban|forever|kill|kills|trap|trapped|destroy|rupture)\b",
    re.I,
)
CURIOSITY_RE = re.compile(
    r"\b(why|how|what|which|until|before|but|nobody|almost|except|reason|turns?|actually|designed)\b",
    re.I,
)
THROAT_CLEAR_RE = re.compile(
    r"^(?:we(?:'ve| have) all heard|did you know|have you ever wondered|imagine if|scientists recently|"
    r"today we(?:'re| are)|in this video)\b",
    re.I,
)

_CACHED_FORMULAS: list[dict[str, Any]] | None = None


def load_hook_formulas() -> list[dict[str, Any]]:
    global _CACHED_FORMULAS
    if _CACHED_FORMULAS is None:
        if HOOKS_FILE.exists():
            _CACHED_FORMULAS = json.loads(HOOKS_FILE.read_text(encoding="utf-8")).get("hooks", [])
        else:
            _CACHED_FORMULAS = []
    return _CACHED_FORMULAS


def _hook_words(text: str) -> list[str]:
    return re.findall(r"[a-z0-9'%$.]+", text.lower())


def classify_hook_formula(text: str) -> tuple[str, int]:
    best_name, best_hits = "Unclassified", 0
    for f in load_hook_formulas():
        hits = sum(1 for p in f.get("match", []) if re.search(p, text, re.I))
        if hits > best_hits:
            best_name, best_hits = f["name"], hits
    return best_name, best_hits


def score_hook(text: str, *, mode: str = "short") -> dict[str, Any]:
    """Score a hook 0-100 across specificity, direct address, stakes, curiosity, and brevity."""
    clean = " ".join(text.strip().split())
    w = _hook_words(clean)
    if not w:
        return {"hook": clean, "properties": {}, "verdict": 0, "band": "WEAK", "formula": "Empty", "matched": 0}

    # Specificity: rewards concrete numbers, named nouns; penalizes vague adjectives & throat-clearing
    nums = len(CONCRETE_RE.findall(clean))
    vague = sum(1 for x in w if x in VAGUE_WORDS)
    filler = sum(1 for x in w if x in FILLER_WORDS)
    proper = sum(1 for x in clean.split()[1:] if x[:1].isupper())
    throat_pen = 35 if THROAT_CLEAR_RE.search(clean) else 0
    spec = max(0, min(100, 38 + nums * 22 + min(18, 6 * proper) - vague * 16 - filler * 5 - throat_pen))

    # Direct address ("you"/"your" early hits higher retention)
    you_n = len(YOU_RE.findall(clean))
    early_you = 30 if YOU_RE.search(" ".join(clean.split()[:6])) else 0
    addr = max(0, min(100, 28 + you_n * 20 + early_you))

    # Stakes / physical consequence
    stake_n = len(STAKE_RE.findall(clean))
    stakes = max(0, min(100, 24 + stake_n * 25 + (14 if nums else 0)))

    # Open curiosity gap (penalize hooks that explain "because..." in sentence 0)
    cur_n = len(CURIOSITY_RE.findall(clean))
    q_bonus = 16 if clean.endswith("?") else 0
    closed_pen = -20 if re.search(r"\b(because|so that|which means)\b", clean, re.I) else 0
    cur = max(0, min(100, 26 + cur_n * 17 + q_bonus + closed_pen))

    # Brevity tuned for format: 5-9 spoken words for Shorts Line 0; 9-24 for Long cold opens
    wc = len(w)
    if mode == "short":
        if 5 <= wc <= 9:
            brev = 100
        elif wc < 5:
            brev = max(35, 100 - (5 - wc) * 18)
        elif wc <= 12:
            brev = max(65, 100 - (wc - 9) * 11)
        else:
            brev = max(15, 100 - (wc - 9) * 12)
    else:
        if 9 <= wc <= 24:
            brev = 100
        elif wc < 9:
            brev = max(30, 100 - (9 - wc) * 11)
        else:
            brev = max(10, 100 - (wc - 24) * 7)

    props = {
        "SPECIFICITY": spec,
        "ADDRESS": addr,
        "STAKES": stakes,
        "CURIOSITY": cur,
        "BREVITY": brev,
    }
    vals = list(props.values())
    verdict = round(0.6 * (sum(vals) / len(vals)) + 0.4 * min(vals))
    if THROAT_CLEAR_RE.search(clean):
        verdict = min(verdict, 35)
    formula, matched = classify_hook_formula(clean)
    band = "STRONG" if verdict >= 72 else "WORKABLE" if verdict >= 55 else "WEAK"
    return {
        "hook": clean,
        "word_count": wc,
        "properties": props,
        "verdict": verdict,
        "band": band,
        "formula": formula,
        "matched": matched,
    }


def pick_best_hook(candidates: list[str], *, mode: str = "short") -> tuple[dict[str, Any] | None, list[dict[str, Any]]]:
    scored = [score_hook(str(c), mode=mode) for c in candidates if str(c).strip()]
    if not scored:
        return None, []
    scored.sort(key=lambda r: (r["verdict"], r["matched"]), reverse=True)
    return scored[0], scored


def _title_words(text: str) -> list[str]:
    clean = re.sub(r"[*!~|]+", " ", text)
    return re.findall(r"[a-z0-9']+", clean.lower())


def lint_title_pairing(
    title: str,
    visual_text: str = "",
    *,
    max_len: int = 58,
    mobile_cut: int = 40,
    min_len: int = 14,
) -> dict[str, Any]:
    """Lint YouTube title length, mobile truncation, hype words, and duplication with Frame-0/thumbnail text."""
    t = " ".join(title.strip().split())
    n = len(t)
    issues: list[tuple[str, str]] = []
    good: list[str] = []

    if n < min_len:
        issues.append(("too-short", f"{n} chars is too brief for curiosity framing"))
    elif n > 100:
        issues.append(("length", f"{n} characters exceeds YouTube 100-char hard limit"))
    elif n > max_len:
        issues.append(("length", f"{n} characters exceeds {max_len}-char target ceiling"))
    else:
        good.append(f"{n} chars inside {max_len}-char limit")

    if n > mobile_cut:
        head = t[:mobile_cut].rsplit(" ", 1)[0]
        good.append(f"mobile head preview: '{head}...'")
        # Warn mildly if subject is buried past char 40 without front-loading
    else:
        good.append(f"fits inside {mobile_cut}-char mobile feed without truncation")

    caps = [w for w in t.split() if len(w) > 2 and w.isupper()]
    if len(caps) > 2:
        issues.append(("shouting", f"{len(caps)} all-caps words (>2 reads as clickbait spam)"))

    t_words = _title_words(t)
    vague = sorted({w for w in t_words if w in VAGUE_WORDS})
    if vague:
        issues.append(("vague", f"vague clickbait word(s): {', '.join(vague)}"))

    front = [w for w in t_words[:3] if w not in TITLE_STOP_WORDS]
    if t_words and not front:
        issues.append(("front-load", "first 3 words are all filler — move the concrete subject forward"))

    if visual_text.strip():
        tw = set(t_words) - TITLE_STOP_WORDS
        vw = set(_title_words(visual_text)) - TITLE_STOP_WORDS
        shared = sorted(w for w in (tw & vw) if len(w) >= 4)
        # Allow 1 shared core noun if unavoidable; flag >=2 content words duplicated verbatim
        if len(shared) >= 2:
            issues.append((
                "duplicate",
                f"title repeats visual/Frame-0 text on {', '.join(shared)} — keep on-screen text and title complementary",
            ))
        elif not shared:
            good.append("title and visual hook use distinct words")

    nums = re.findall(r"\d[\d,.]*%?", t)
    bonus = 6 if nums else 0
    if nums:
        good.append(f"concrete figure ({', '.join(nums[:2])})")

    score = max(0, min(100, 92 - 18 * len(issues) + 3 * len(good) + bonus))
    return {"title": t, "chars": n, "score": score, "issues": issues, "good": good}


def pick_best_title(
    candidates: list[str],
    visual_text: str = "",
    *,
    max_len: int = 58,
) -> tuple[dict[str, Any] | None, list[dict[str, Any]]]:
    scored = [lint_title_pairing(str(c), visual_text=visual_text, max_len=max_len) for c in candidates if str(c).strip()]
    if not scored:
        return None, []
    scored.sort(key=lambda r: (len(r["issues"]) == 0, r["score"], -abs(44 - r["chars"])), reverse=True)
    return scored[0], scored


X_CONTRAST_RE = re.compile(
    r"\b(?:not|no|never|neither|nor|cannot|can't|won't|wouldn't|doesn't|isn't|zero|without)\b",
    re.I,
)
SCALE_WORD_RE = re.compile(
    r"\b(?:one|two|three|four|five|six|seven|eight|nine|ten|hundred|thousand|million|billion|trillion|"
    r"percent|feet|foot|miles?|meters?|kilometers?|tons?|pounds?|degrees?|seconds?|minutes?|hours?|years?)\b|\d",
    re.I,
)


def analyze_script_beats(script_data: dict[str, Any]) -> dict[str, Any]:
    """Check 9-beat explainer retention structure (hook, X-contrast, concrete scale, pivot ?, loop)."""
    lines = [str(ln.get("text") or "").strip() for ln in (script_data.get("lines") or []) if str(ln.get("text") or "").strip()]
    if not lines:
        return {"score": 0, "beats": {}, "x_list_lines": [], "pivot_lines": [], "scale_lines": []}

    l0 = score_hook(lines[0], mode="short")
    x_list_lines = [i for i, t in enumerate(lines) if i >= 1 and X_CONTRAST_RE.search(t)]
    scale_lines = [i for i, t in enumerate(lines) if SCALE_WORD_RE.search(t)]
    pivot_lines = [i for i, t in enumerate(lines) if i >= 2 and "?" in t]
    word_total = sum(len(t.split()) for t in lines)
    last_wc = len(lines[-1].split())
    loop_ok = 4 <= last_wc <= 16

    beats = {
        "hook_strong": l0["verdict"] >= 55 and l0["word_count"] <= 9,
        "has_x_contrast": len(x_list_lines) >= 1,
        "has_concrete_scale": len(scale_lines) >= 1,
        "has_pivot_question": len(pivot_lines) >= 1,
        "word_budget_ok": 85 <= word_total <= 155,
        "loop_tail_ok": loop_ok,
    }
    score = round(sum(1 for v in beats.values() if v) / len(beats) * 100)
    return {
        "score": score,
        "word_total": word_total,
        "beats": beats,
        "x_list_lines": x_list_lines,
        "scale_lines": scale_lines,
        "pivot_lines": pivot_lines,
    }
