"""Dual-provider AI client (Gemini + NVIDIA NIM) using Python stdlib only."""
from __future__ import annotations

import base64
import json
import os
import re
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

GEMINI_BASE = "https://generativelanguage.googleapis.com/v1beta/models"
NVIDIA_URL = "https://integrate.api.nvidia.com/v1/chat/completions"

GEMINI_MODELS = [
    "gemini-3-flash-preview",
    "gemini-3.5-flash",
    "gemini-flash-latest",
    "gemini-3.5-flash-lite",
    "gemini-flash-lite-latest",
]

GEMINI_PRO_MODELS = [
    "gemini-3-flash-preview",
    "gemini-3.5-flash",
    "gemini-flash-latest",
    "gemini-3.5-flash-lite",
]

NVIDIA_MODELS = [
    "nvidia/nemotron-3.5-super-vl-120b-a12b",
    "nvidia/nemotron-3.5-lightning-30b-a3b",
    "poolside/laguna-xs-2.1",
]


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
    blocks = re.findall(r"```(?:javascript|js)?[ \t]*\r?\n([\s\S]*?)```", cleaned, re.IGNORECASE)
    if blocks:
        code_blocks = [b.strip() for b in blocks if ("import " in b or "export " in b)]
        chosen = max(code_blocks or blocks, key=len)
        return chosen.strip() + "\n"
    m_open = re.search(r"```(?:javascript|js)?[ \t]*\r?\n([\s\S]+)$", cleaned, re.IGNORECASE)
    if m_open:
        cleaned = m_open.group(1).strip()
    idx_imp = cleaned.find("import ")
    if idx_imp > 0 and "export " in cleaned[idx_imp:]:
        cleaned = cleaned[idx_imp:]
    return cleaned.strip() + "\n"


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
    """Read one or more Gemini API keys from GEMINI_API_KEY (comma-separated) and GEMINI_API_KEY_2."""
    raw_values = [
        os.environ.get("GEMINI_API_KEY", ""),
        os.environ.get("GEMINI_API_KEY_2", ""),
    ]
    keys: list[str] = []
    for raw in raw_values:
        for part in re.split(r"[\s,]+", raw.strip()):
            k = part.strip().strip("\"'")
            if k and k not in keys:
                keys.append(k)
    return keys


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
    """Call Gemini generateContent with multi-key rotation, model fallback, and optional NVIDIA fallback."""
    keys = _get_gemini_keys()
    if not keys:
        if fallback_nvidia and image_path is None and os.environ.get("NVIDIA_API_KEY", "").strip():
            return call_nvidia(prompt, system=system, temperature=min(temperature, 0.7), max_tokens=max_tokens)
        raise RuntimeError("GEMINI_API_KEY is not set")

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
        for model in models or GEMINI_MODELS:
            url = f"{GEMINI_BASE}/{model}:generateContent"
            for key_idx, api_key in enumerate(keys, start=1):
                for attempt in range(2):
                    try:
                        print(f"[ai] gemini/{model} (key #{key_idx}, search={with_search})...", flush=True)
                        data = _http_post_json(url, {"x-goog-api-key": api_key}, body, timeout=90)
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
                        return "\n".join(text_parts).strip()
                    except urllib.error.HTTPError as exc:
                        err_body = exc.read().decode("utf-8", errors="replace")
                        last_err = RuntimeError(f"Gemini {model} key#{key_idx} HTTP {exc.code}: {err_body[:300]}")
                        print(f"[ai] gemini/{model} key#{key_idx} error: HTTP {exc.code}", flush=True)
                        if exc.code in (400, 403, 429):
                            break
                        if exc.code in (500, 503) and attempt == 0:
                            time.sleep(2)
                            continue
                        break
                    except Exception as exc:
                        last_err = exc
                        print(f"[ai] gemini/{model} key#{key_idx} error: {exc}", flush=True)
                        if attempt == 0:
                            time.sleep(2)
                            continue
                        break
                if with_search and last_err and "HTTP 429" in str(last_err):
                    break
            if with_search and last_err and "HTTP 429" in str(last_err):
                break

    if fallback_nvidia and image_path is None and os.environ.get("NVIDIA_API_KEY", "").strip():
        print(f"[ai] Gemini unavailable ({last_err}); falling back to NVIDIA NIM...", flush=True)
        return call_nvidia(prompt, system=system, temperature=min(temperature, 0.7), max_tokens=max_tokens)
    raise RuntimeError(f"All Gemini models failed: {last_err}")


def call_nvidia(
    prompt: str,
    *,
    system: str = "",
    models: list[str] | None = None,
    temperature: float = 0.4,
    max_tokens: int = 8192,
    fallback_gemini: bool = True,
) -> str:
    """Call NVIDIA NIM OpenAI-compatible chat completions with fallback."""
    api_key = os.environ.get("NVIDIA_API_KEY", "").strip()
    if not api_key:
        if fallback_gemini and os.environ.get("GEMINI_API_KEY", "").strip():
            return call_gemini(prompt, system=system, temperature=temperature, max_tokens=max_tokens, fallback_nvidia=False)
        raise RuntimeError("NVIDIA_API_KEY is not set")

    messages = []
    if system:
        messages.append({"role": "system", "content": system})
    messages.append({"role": "user", "content": prompt})

    last_err: Exception | None = None
    for model in models or NVIDIA_MODELS:
        body: dict[str, Any] = {
            "model": model,
            "messages": messages,
            "temperature": temperature,
            "max_tokens": max_tokens,
        }
        if model.startswith("nvidia/nemotron-3.5"):
            body["chat_template_kwargs"] = {"enable_thinking": False}
        for attempt in range(2):
            try:
                print(f"[ai] nvidia/{model}...", flush=True)
                data = _http_post_json(
                    NVIDIA_URL,
                    {"Authorization": f"Bearer {api_key}"},
                    body,
                    timeout=90,
                )
                msg = (data.get("choices") or [{}])[0].get("message", {})
                content = (msg.get("content") or "").strip()
                if not content:
                    raise RuntimeError(f"Empty NVIDIA content from {model}: {data}")
                return content
            except urllib.error.HTTPError as exc:
                err_body = exc.read().decode("utf-8", errors="replace")
                last_err = RuntimeError(f"NVIDIA {model} HTTP {exc.code}: {err_body[:300]}")
                print(f"[ai] nvidia/{model} error: HTTP {exc.code}", flush=True)
                if exc.code in (429, 500, 502, 503) and attempt == 0:
                    time.sleep(3)
                    continue
                break
            except Exception as exc:
                last_err = exc
                print(f"[ai] nvidia/{model} error: {exc}", flush=True)
                if attempt == 0:
                    time.sleep(2)
                    continue
                break
    if fallback_gemini and os.environ.get("GEMINI_API_KEY", "").strip():
        print(f"[ai] NVIDIA unavailable ({last_err}); falling back to Gemini...", flush=True)
        return call_gemini(prompt, system=system, temperature=temperature, max_tokens=max_tokens, fallback_nvidia=False)
    raise RuntimeError(f"All NVIDIA models failed: {last_err}")
