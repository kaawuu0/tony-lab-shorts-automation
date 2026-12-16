"""Resilient Dual-Provider AI Client (Gemini + NVIDIA NIM) with live model discovery.

Uses Python stdlib only. Automatically discovers active Gemini & NVIDIA models at runtime
so deprecated preview model IDs never break scheduled runs over infinite time.
"""
from __future__ import annotations

import base64
import json
import os
import random
import re
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

GEMINI_BASE = "https://generativelanguage.googleapis.com/v1beta/models"
NVIDIA_URL = "https://integrate.api.nvidia.com/v1/chat/completions"
NVIDIA_MODELS_URL = "https://integrate.api.nvidia.com/v1/models"

FALLBACK_GEMINI_MODELS = [
    "gemini-3-flash-preview",
    "gemini-3.5-flash",
    "gemini-2.5-flash",
    "gemini-flash-latest",
    "gemini-3.5-flash-lite",
    "gemini-2.5-flash-lite",
    "gemini-flash-lite-latest",
]

FALLBACK_GEMINI_PRO_MODELS = [
    "gemini-3-flash-preview",
    "gemini-3.5-flash",
    "gemini-2.5-pro",
    "gemini-2.5-flash",
    "gemini-flash-latest",
    "gemini-3.5-flash-lite",
]

FALLBACK_NVIDIA_MODELS = [
    "nvidia/nemotron-3.5-super-vl-120b-a12b",
    "nvidia/nemotron-3.5-lightning-30b-a3b",
    "qwen/qwen2.5-coder-32b-instruct",
    "meta/llama-3.3-70b-instruct",
    "poolside/laguna-xs-2.1",
]

GEMINI_MODELS = list(FALLBACK_GEMINI_MODELS)
GEMINI_PRO_MODELS = list(FALLBACK_GEMINI_PRO_MODELS)
NVIDIA_MODELS = list(FALLBACK_NVIDIA_MODELS)

_DISCOVERED_GEMINI: dict[str, list[str]] | None = None
_DISCOVERED_NVIDIA: list[str] | None = None
_GEMINI_COOLDOWN: dict[tuple[str, int], float] = {}
AI_TELEMETRY: dict[str, Any] = {"gemini_ok": 0, "gemini_err": 0, "nvidia_ok": 0, "nvidia_err": 0, "models_used": []}


def get_ai_telemetry() -> dict[str, Any]:
    return {
        "gemini_ok": AI_TELEMETRY["gemini_ok"],
        "gemini_err": AI_TELEMETRY["gemini_err"],
        "nvidia_ok": AI_TELEMETRY["nvidia_ok"],
        "nvidia_err": AI_TELEMETRY["nvidia_err"],
        "models_used": list(AI_TELEMETRY["models_used"][-12:]),
    }


def extract_json(text: str) -> Any:
    """Parse JSON from raw text or a ```json fenced block."""
    cleaned = text.strip()
    fence = re.search(r"```(?:json)?\s*([\s\S]*?)```", cleaned, re.IGNORECASE)
    if fence:
        cleaned = fence.group(1).strip()
    try:
        return json.loads(cleaned)
    except json.JSONDecodeError:
        for open_ch, close_ch in (("{", "}"), ("[", "]")):
            i = cleaned.find(open_ch)
            j = cleaned.rfind(close_ch)
            if i != -1 and j > i:
                return json.loads(cleaned[i : j + 1])
        raise


def extract_code(text: str) -> str:
    """Extract JavaScript code from the longest fenced block or raw module."""
    cleaned = text.strip()
    blocks = re.findall(r"```(?:javascript|js|mjs)?[ \t]*\r?\n([\s\S]*?)```", cleaned, re.IGNORECASE)
    if blocks:
        code_blocks = [b.strip() for b in blocks if ("import " in b or "export " in b)]
        chosen = max(code_blocks or blocks, key=len)
        return chosen.strip() + "\n"
    m_open = re.search(r"```(?:javascript|js|mjs)?[ \t]*\r?\n([\s\S]+)$", cleaned, re.IGNORECASE)
    if m_open:
        cleaned = m_open.group(1).strip()
    idx_imp = cleaned.find("import ")
    if idx_imp > 0 and "export " in cleaned[idx_imp:]:
        cleaned = cleaned[idx_imp:]
    return cleaned.strip() + "\n"


def _http_get_json(url: str, headers: dict[str, str], timeout: int = 12) -> dict:
    req = urllib.request.Request(url, headers=headers, method="GET")
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def _http_post_json(url: str, headers: dict[str, str], body: dict, timeout: int = 90) -> dict:
    req = urllib.request.Request(
        url,
        data=json.dumps(body).encode("utf-8"),
        headers={"Content-Type": "application/json", **headers},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def _get_gemini_keys() -> list[str]:
    """Read Gemini API keys from GEMINI_API_KEY (comma/whitespace-separated) and GEMINI_API_KEY_2/3."""
    raw_values = [
        os.environ.get("GEMINI_API_KEY", ""),
        os.environ.get("GEMINI_API_KEY_2", ""),
        os.environ.get("GEMINI_API_KEY_3", ""),
    ]
    keys: list[str] = []
    for raw in raw_values:
        for part in re.split(r"[\s,]+", raw.strip()):
            k = part.strip().strip("\"'")
            if k and k not in keys:
                keys.append(k)
    return keys


def _rank_gemini_model(name: str, prefer_pro: bool) -> tuple[int, str]:
    low = name.lower()
    if any(bad in low for bad in ("embedding", "aqa", "imagen", "veo", "tts", "audio", "robotics", "thinking-exp")):
        return (999, low)
    # Extract major.minor version if present (e.g. 3.5 -> 35, 2.5 -> 25)
    m = re.search(r"gemini-(\d+)(?:\.(\d+))?", low)
    ver = int(m.group(1)) * 10 + int(m.group(2) or 0) if m else 10
    score = -ver * 10
    if prefer_pro:
        if "pro" in low:
            score -= 8
        elif "flash" in low and "lite" not in low:
            score -= 5
    else:
        if "flash" in low and "lite" not in low:
            score -= 8
        elif "pro" in low:
            score -= 4
    if "preview" in low or "exp" in low:
        score += 2
    if "lite" in low:
        score += 4
    return (score, low)


def _discover_gemini_models(keys: list[str]) -> dict[str, list[str]]:
    global _DISCOVERED_GEMINI
    if _DISCOVERED_GEMINI is not None:
        return _DISCOVERED_GEMINI
    discovered: list[str] = []
    for api_key in keys[:2]:
        try:
            data = _http_get_json(GEMINI_BASE, {"x-goog-api-key": api_key}, timeout=10)
            for m in data.get("models") or []:
                methods = m.get("supportedGenerationMethods") or []
                if "generateContent" not in methods:
                    continue
                mid = str(m.get("name") or "").replace("models/", "").strip()
                if mid and mid.startswith("gemini-"):
                    discovered.append(mid)
            if discovered:
                break
        except Exception:
            continue

    if not discovered:
        _DISCOVERED_GEMINI = {"flash": list(FALLBACK_GEMINI_MODELS), "pro": list(FALLBACK_GEMINI_PRO_MODELS)}
        return _DISCOVERED_GEMINI

    flash_ranked = sorted(
        [m for m in discovered if _rank_gemini_model(m, False)[0] < 500],
        key=lambda m: _rank_gemini_model(m, False),
    )
    pro_ranked = sorted(
        [m for m in discovered if _rank_gemini_model(m, True)[0] < 500],
        key=lambda m: _rank_gemini_model(m, True),
    )

    def _merge(primary: list[str], fallback: list[str]) -> list[str]:
        out: list[str] = []
        # Keep proven fast fallbacks first if present in discovered, then remaining discovered
        for cand in [*fallback, *primary]:
            if cand in discovered and cand not in out:
                out.append(cand)
        for cand in fallback:
            if cand not in out:
                out.append(cand)
        return out[:8]

    _DISCOVERED_GEMINI = {
        "flash": _merge(flash_ranked, FALLBACK_GEMINI_MODELS),
        "pro": _merge(pro_ranked, FALLBACK_GEMINI_PRO_MODELS),
    }
    return _DISCOVERED_GEMINI


def _discover_nvidia_models(api_key: str) -> list[str]:
    global _DISCOVERED_NVIDIA
    if _DISCOVERED_NVIDIA is not None:
        return _DISCOVERED_NVIDIA
    try:
        data = _http_get_json(NVIDIA_MODELS_URL, {"Authorization": f"Bearer {api_key}"}, timeout=10)
        avail = {str(m.get("id") or "").strip() for m in (data.get("data") or []) if m.get("id")}
        if avail:
            ordered = [m for m in FALLBACK_NVIDIA_MODELS if m in avail]
            for extra_pat in ("nemotron", "qwen", "llama-3.3", "deepseek"):
                for mid in sorted(avail):
                    if extra_pat in mid.lower() and mid not in ordered and "embed" not in mid.lower():
                        ordered.append(mid)
                        if len(ordered) >= 8:
                            break
            if ordered:
                _DISCOVERED_NVIDIA = ordered[:8]
                return _DISCOVERED_NVIDIA
    except Exception:
        pass
    _DISCOVERED_NVIDIA = list(FALLBACK_NVIDIA_MODELS)
    return _DISCOVERED_NVIDIA


def call_gemini(
    prompt: str,
    *,
    system: str = "",
    models: list[str] | None = None,
    use_search: bool = False,
    json_mode: bool = False,
    image_path: Path | None = None,
    temperature: float = 0.7,
    max_tokens: int = 8192,
    fallback_nvidia: bool = True,
) -> str:
    """Call Gemini generateContent with live model discovery, multi-key rotation, and backoff."""
    keys = _get_gemini_keys()
    if not keys:
        if fallback_nvidia and image_path is None and os.environ.get("NVIDIA_API_KEY", "").strip():
            return call_nvidia(prompt, system=system, temperature=min(temperature, 0.7), max_tokens=max_tokens)
        raise RuntimeError("GEMINI_API_KEY is not set")

    disc = _discover_gemini_models(keys)
    if models is None:
        model_list = disc["flash"]
    elif models is GEMINI_PRO_MODELS:
        model_list = disc["pro"]
    else:
        # Preserve caller list, append live-discovered backups if all fail
        model_list = list(dict.fromkeys([*models, *disc["flash"]]))

    parts: list[dict[str, Any]] = [{"text": prompt}]
    if image_path is not None and image_path.exists():
        mime = "image/png" if image_path.suffix.lower() == ".png" else "image/jpeg"
        b64 = base64.b64encode(image_path.read_bytes()).decode("ascii")
        parts.append({"inline_data": {"mime_type": mime, "data": b64}})

    def _build_body(with_search: bool) -> dict[str, Any]:
        b: dict[str, Any] = {
            "contents": [{"role": "user", "parts": parts}],
            "generationConfig": {
                "temperature": temperature,
                "maxOutputTokens": max_tokens,
            },
        }
        if system:
            b["systemInstruction"] = {"parts": [{"text": system}]}
        if with_search:
            b["tools"] = [{"google_search": {}}]
        elif json_mode:
            b["generationConfig"]["responseMimeType"] = "application/json"
        return b

    last_err: Exception | None = None
    search_modes = [True, False] if use_search else [False]
    for with_search in search_modes:
        body = _build_body(with_search)
        for model in model_list:
            url = f"{GEMINI_BASE}/{model}:generateContent"
            for key_idx, api_key in enumerate(keys, start=1):
                now = time.monotonic()
                if _GEMINI_COOLDOWN.get((model, key_idx), 0.0) > now:
                    continue
                for attempt in range(3):
                    try:
                        print(f"[ai] gemini/{model} (key #{key_idx}, search={with_search})...", flush=True)
                        data = _http_post_json(url, {"x-goog-api-key": api_key}, body, timeout=65)
                        cands = data.get("candidates") or []
                        if not cands:
                            raise RuntimeError(f"Empty Gemini candidates from {model}: {data}")
                        text_parts = [
                            p["text"]
                            for p in cands[0].get("content", {}).get("parts", [])
                            if "text" in p
                        ]
                        if not text_parts:
                            raise RuntimeError(f"No text in Gemini response from {model}: {data}")
                        AI_TELEMETRY["gemini_ok"] += 1
                        if f"gemini/{model}" not in AI_TELEMETRY["models_used"]:
                            AI_TELEMETRY["models_used"].append(f"gemini/{model}")
                        return "\n".join(text_parts).strip()
                    except urllib.error.HTTPError as exc:
                        AI_TELEMETRY["gemini_err"] += 1
                        err_body = exc.read().decode("utf-8", errors="replace")
                        last_err = RuntimeError(f"Gemini {model} key#{key_idx} HTTP {exc.code}: {err_body[:300]}")
                        print(f"[ai] gemini/{model} key#{key_idx} error: HTTP {exc.code}", flush=True)
                        if exc.code in (400, 403, 404):
                            if exc.code == 404:
                                _GEMINI_COOLDOWN[(model, key_idx)] = time.monotonic() + 3600.0
                            break
                        if exc.code == 429:
                            is_daily = any(k in err_body.lower() for k in ("perday", "daily", "resource_exhausted"))
                            _GEMINI_COOLDOWN[(model, key_idx)] = time.monotonic() + (86400.0 if is_daily else 120.0)
                            if not is_daily and attempt == 0 and len(keys) == 1:
                                time.sleep(2.5 + random.random())
                                continue
                            break
                        if exc.code in (500, 502, 503, 504):
                            if attempt == 0:
                                time.sleep(1.5 + random.random())
                                continue
                            _GEMINI_COOLDOWN[(model, key_idx)] = time.monotonic() + 90.0
                            break
                    except Exception as exc:
                        AI_TELEMETRY["gemini_err"] += 1
                        last_err = exc
                        print(f"[ai] gemini/{model} key#{key_idx} error: {exc}", flush=True)
                        if "timed out" in str(exc).lower():
                            _GEMINI_COOLDOWN[(model, key_idx)] = time.monotonic() + 120.0
                            break
                        if attempt < 2:
                            time.sleep((1.5 * (attempt + 1)) + random.random())
                            continue
                        break

    if fallback_nvidia and os.environ.get("NVIDIA_API_KEY", "").strip():
        print(f"[ai] Gemini unavailable ({last_err}); falling back to NVIDIA NIM...", flush=True)
        return call_nvidia(prompt, system=system, image_path=image_path, temperature=min(temperature, 0.7), max_tokens=max_tokens)
    raise RuntimeError(f"All Gemini models failed: {last_err}")


def call_nvidia(
    prompt: str,
    *,
    system: str = "",
    models: list[str] | None = None,
    image_path: Path | None = None,
    temperature: float = 0.4,
    max_tokens: int = 8192,
    fallback_gemini: bool = True,
) -> str:
    """Call NVIDIA NIM OpenAI-compatible chat completions with live discovery & fallback."""
    api_key = os.environ.get("NVIDIA_API_KEY", "").strip()
    if not api_key:
        if fallback_gemini and _get_gemini_keys():
            return call_gemini(prompt, system=system, image_path=image_path, temperature=temperature, max_tokens=max_tokens, fallback_nvidia=False)
        raise RuntimeError("NVIDIA_API_KEY is not set")

    model_list = models or _discover_nvidia_models(api_key)
    messages: list[dict[str, Any]] = []
    if system:
        messages.append({"role": "system", "content": system})
    if image_path is not None and image_path.exists():
        mime = "image/png" if image_path.suffix.lower() == ".png" else "image/jpeg"
        b64 = base64.b64encode(image_path.read_bytes()).decode("ascii")
        messages.append({
            "role": "user",
            "content": [
                {"type": "text", "text": prompt},
                {"type": "image_url", "image_url": {"url": f"data:{mime};base64,{b64}"}},
            ],
        })
    else:
        messages.append({"role": "user", "content": prompt})

    last_err: Exception | None = None
    for model in model_list:
        body: dict[str, Any] = {
            "model": model,
            "messages": messages,
            "temperature": temperature,
            "max_tokens": max_tokens,
        }
        if model.startswith("nvidia/nemotron-3.5"):
            body["chat_template_kwargs"] = {"enable_thinking": False}
        for attempt in range(3):
            try:
                print(f"[ai] nvidia/{model}...", flush=True)
                data = _http_post_json(
                    NVIDIA_URL,
                    {"Authorization": f"Bearer {api_key}"},
                    body,
                    timeout=100,
                )
                msg = (data.get("choices") or [{}])[0].get("message", {})
                content = (msg.get("content") or "").strip()
                if not content:
                    raise RuntimeError(f"Empty NVIDIA content from {model}: {data}")
                AI_TELEMETRY["nvidia_ok"] += 1
                if f"nvidia/{model}" not in AI_TELEMETRY["models_used"]:
                    AI_TELEMETRY["models_used"].append(f"nvidia/{model}")
                return content
            except urllib.error.HTTPError as exc:
                AI_TELEMETRY["nvidia_err"] += 1
                err_body = exc.read().decode("utf-8", errors="replace")
                last_err = RuntimeError(f"NVIDIA {model} HTTP {exc.code}: {err_body[:300]}")
                print(f"[ai] nvidia/{model} error: HTTP {exc.code}", flush=True)
                if exc.code in (429, 500, 502, 503, 504) and attempt < 2:
                    time.sleep((2 ** attempt) + random.random())
                    continue
                break
            except Exception as exc:
                AI_TELEMETRY["nvidia_err"] += 1
                last_err = exc
                print(f"[ai] nvidia/{model} error: {exc}", flush=True)
                if attempt < 2:
                    time.sleep((1.5 * (attempt + 1)) + random.random())
                    continue
                break
    if fallback_gemini and _get_gemini_keys():
        print(f"[ai] NVIDIA unavailable ({last_err}); falling back to Gemini...", flush=True)
        return call_gemini(prompt, system=system, temperature=temperature, max_tokens=max_tokens, fallback_nvidia=False)
    raise RuntimeError(f"All NVIDIA models failed: {last_err}")
