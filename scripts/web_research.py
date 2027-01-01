"""Zero-API-key web research, factual grounding, and YouTube transcript/hook helpers.

Uses Python stdlib only (with optional `yt-dlp` CLI/module fallback) to give
The Tony Lab automation pipeline grounded scientific facts and competitor framing
without paid scraping APIs or browser-cookie dependencies.
"""
from __future__ import annotations

import html
import ipaddress
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from pathlib import Path
from typing import Any

USER_AGENT = "TonyLabResearchBot/1.0 (+https://github.com/kaawuu0/tony-lab-shorts-automation)"
MAX_FEED_BYTES = 3 * 1024 * 1024
MAX_ARTICLE_BYTES = 512 * 1024
DEFAULT_TIMEOUT_SEC = 8.0
DEFAULT_YT_LANGS = ("en", "en-orig", "en-US")
EXA_MCP_URL = "https://mcp.exa.ai/mcp"
JINA_READER_BASE = "https://r.jina.ai/"
WIKI_REST_SUMMARY = "https://en.wikipedia.org/api/rest_v1/page/summary/"
WIKI_OPENSEARCH = "https://en.wikipedia.org/w/api.php"

SCIENCE_RSS_FEEDS: tuple[tuple[str, str], ...] = (
    ("ScienceDaily", "https://www.sciencedaily.com/rss/top/science.xml"),
    ("NASA", "https://www.nasa.gov/rss/dyn/breaking_news.rss"),
    ("Smithsonian", "https://www.smithsonianmag.com/rss/science-nature/"),
    ("LiveScience", "https://www.livescience.com/feeds/all"),
    ("GoogleTrendsUS", "https://trends.google.com/trending/rss?geo=US"),
)

_BLOCKED_HOSTS = frozenset({"localhost", "127.0.0.1", "0.0.0.0", "::1"})
_HTML_TAG_RE = re.compile(r"<[^>]+>")
_CTRL_CHAR_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")
_VTT_TIME_RE = re.compile(
    r"^(?:\d{2,}:)?\d{2}:\d{2}\.\d{3}[ \t]+-->[ \t]+(?:\d{2,}:)?\d{2}:\d{2}\.\d{3}(?:[ \t]|$)"
)
_YT_ID_RE = re.compile(r"(?:v=|/shorts/|youtu\.be/|/embed/)([A-Za-z0-9_-]{11})")
_BARE_YT_ID_RE = re.compile(r"^[A-Za-z0-9_-]{11}$")
_JINA_STATUS_RE = re.compile(r"^Warning:\s*Target URL returned error\s+(\d{3})\b", re.M)
_EXA_HDR_RE = re.compile(r"^(Title|URL|Published|Author):\s*(.*)$")


def validate_public_http_url(url: str) -> str:
    """Validate and return a clean public http(s) URL, rejecting private/local hosts."""
    raw = str(url or "").strip()
    if not raw or any(ch in raw for ch in ("\r", "\n", "\x00")):
        raise ValueError("Invalid URL control characters")
    parsed = urllib.parse.urlparse(raw)
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        raise ValueError(f"Unsupported URL scheme or empty host: {url!r}")
    host = (parsed.hostname or "").strip().lower().rstrip(".")
    if not host or host in _BLOCKED_HOSTS or host.endswith((".local", ".internal", ".localhost")):
        raise ValueError(f"Blocked non-public hostname: {host!r}")
    try:
        ip_obj = ipaddress.ip_address(host)
        if not ip_obj.is_global:
            raise ValueError(f"Blocked non-global IP target: {host!r}")
    except ValueError as exc:
        if "Blocked non-global" in str(exc):
            raise
    return parsed.geturl()


def clean_research_text(text: str, *, max_chars: int = 2000) -> str:
    """Normalize fetched prose/markdown into compact, single-paragraph plain text."""
    cleaned = html.unescape(_HTML_TAG_RE.sub(" ", str(text or "")))
    cleaned = _CTRL_CHAR_RE.sub(" ", cleaned)
    cleaned = re.sub(r"!\[[^\]]*\]\([^)]+\)", " ", cleaned)
    cleaned = re.sub(r"\[([^\]]+)\]\((?:https?://[^)]+)\)", r"\1", cleaned)
    cleaned = re.sub(r"[ \t\r\n]+", " ", cleaned).strip()
    if len(cleaned) <= max_chars:
        return cleaned
    clipped = cleaned[:max_chars].rsplit(" ", 1)[0].rstrip(" ,;:-")
    return (clipped or cleaned[:max_chars]) + "..."


def _read_bounded(resp: Any, *, max_bytes: int, deadline: float) -> bytes:
    cl_raw = resp.headers.get("Content-Length") if getattr(resp, "headers", None) else None
    if cl_raw:
        try:
            if int(cl_raw) > max_bytes:
                raise ValueError(f"Content-Length {cl_raw} exceeds cap {max_bytes}")
        except ValueError as exc:
            if "exceeds cap" in str(exc):
                raise
    buf = bytearray()
    chunk_sz = 65536
    while True:
        if time.monotonic() > deadline:
            raise TimeoutError("HTTP response read exceeded deadline")
        chunk = resp.read(chunk_sz)
        if not chunk:
            break
        buf.extend(chunk)
        if len(buf) > max_bytes:
            raise ValueError(f"HTTP payload exceeded {max_bytes} byte cap")
    return bytes(buf)


def _http_get_bytes(
    url: str,
    *,
    timeout: float = DEFAULT_TIMEOUT_SEC,
    max_bytes: int = MAX_ARTICLE_BYTES,
    headers: dict[str, str] | None = None,
) -> bytes:
    safe_url = validate_public_http_url(url)
    hdrs = {"User-Agent": USER_AGENT, **(headers or {})}
    req = urllib.request.Request(safe_url, headers=hdrs)
    hard_to = max(1.0, min(20.0, float(timeout)))
    deadline = time.monotonic() + hard_to * 1.5
    with urllib.request.urlopen(req, timeout=hard_to) as resp:
        return _read_bounded(resp, max_bytes=max_bytes, deadline=deadline)


def is_antibot_challenge(text: str, *, url: str = "") -> bool:
    """Detect Cloudflare/CAPTCHA/Reddit block pages so junk never enters prompts."""
    sample = str(text or "")[:4096].casefold()
    if not sample.strip():
        return True
    if "warning:" in sample and "requiring captcha" in sample:
        return True
    if any(
        marker in sample
        for marker in (
            "title: just a moment...",
            "## performing security verification",
            "title: attention required! | cloudflare",
            "/cdn-cgi/challenge-platform/",
        )
    ):
        return True
    if "reddit.com" in url.lower() or "redd.it" in url.lower():
        if "blocked by network security" in sample or "whoa there, pardner!" in sample:
            return True
    return False


def fetch_rss_trend_items(
    per_feed: int = 4,
    *,
    feeds: tuple[tuple[str, str], ...] = SCIENCE_RSS_FEEDS,
    timeout: float = DEFAULT_TIMEOUT_SEC,
) -> list[dict[str, str]]:
    """Fetch live RSS/Atom science & US trend items preserving source, title, url, and summary."""
    items: list[dict[str, str]] = []
    for source, feed_url in feeds:
        try:
            raw = _http_get_bytes(feed_url, timeout=timeout, max_bytes=MAX_FEED_BYTES)
            root = ET.fromstring(raw)
        except Exception as exc:
            print(f"[trends] skipped {source}: {exc}", flush=True)
            continue

        entries = root.findall(".//item") or root.findall(".//{http://www.w3.org/2005/Atom}entry")
        count = 0
        for el in entries:
            title_el = el.find("title")
            if title_el is None:
                title_el = el.find("{http://www.w3.org/2005/Atom}title")
            title = clean_research_text(title_el.text if title_el is not None else "", max_chars=180)
            if not title:
                continue

            link_url = ""
            link_el = el.find("link")
            if link_el is None:
                link_el = el.find("{http://www.w3.org/2005/Atom}link")
            if link_el is not None:
                link_url = (link_el.text or link_el.attrib.get("href") or "").strip()
            if link_url:
                try:
                    link_url = validate_public_http_url(link_url)
                except ValueError:
                    link_url = ""

            desc_el = el.find("description")
            if desc_el is None:
                desc_el = el.find("{http://www.w3.org/2005/Atom}summary")
            summary = clean_research_text(desc_el.text if desc_el is not None else "", max_chars=240)

            items.append({
                "source": source,
                "title": title,
                "url": link_url,
                "summary": summary,
            })
            count += 1
            if count >= per_feed:
                break
    return items


def format_rss_headlines(items: list[dict[str, str]]) -> list[str]:
    """Format parsed RSS trend dicts as concise `[Source] Title` lines."""
    return [f"[{it['source']}] {it['title']}" for it in items if it.get("title")]


def read_via_jina(url: str, *, timeout: float = DEFAULT_TIMEOUT_SEC) -> dict[str, str] | None:
    """Fetch clean Markdown article text using Jina Reader, rejecting challenge/error pages."""
    try:
        target = validate_public_http_url(url)
        raw = _http_get_bytes(
            f"{JINA_READER_BASE}{target}",
            timeout=timeout,
            max_bytes=MAX_ARTICLE_BYTES,
            headers={"Accept": "text/plain"},
        )
    except Exception:
        return None
    body = raw.decode("utf-8", errors="replace")
    header, _, content = body.partition("Markdown Content:")
    status_m = _JINA_STATUS_RE.search(header)
    if status_m and int(status_m.group(1)) >= 400:
        return None
    if is_antibot_challenge(body, url=target):
        return None
    title_m = re.search(r"^Title:\s*(.*)$", header, re.M)
    title = clean_research_text(title_m.group(1) if title_m else "", max_chars=140)
    excerpt = clean_research_text(content if content else body, max_chars=1100)
    if len(excerpt) < 80:
        return None
    return {"source": "jina", "title": title or target, "url": target, "excerpt": excerpt}


def search_exa_web(query: str, *, limit: int = 3, timeout: float = DEFAULT_TIMEOUT_SEC) -> list[dict[str, str]]:
    """Query Exa's free zero-key hosted MCP endpoint for high-signal web excerpts."""
    q = str(query or "").strip()
    if not q:
        return []
    payload = json.dumps({
        "jsonrpc": "2.0",
        "id": 1,
        "method": "tools/call",
        "params": {"name": "web_search_exa", "arguments": {"query": q, "numResults": max(1, min(5, int(limit)))}},
    }).encode("utf-8")
    req = urllib.request.Request(
        EXA_MCP_URL,
        data=payload,
        headers={
            "User-Agent": USER_AGENT,
            "Content-Type": "application/json",
            "Accept": "application/json, text/event-stream",
        },
        method="POST",
    )
    hard_to = max(1.0, min(15.0, float(timeout)))
    try:
        with urllib.request.urlopen(req, timeout=hard_to) as resp:
            raw = _read_bounded(resp, max_bytes=MAX_ARTICLE_BYTES, deadline=time.monotonic() + hard_to * 1.5)
    except Exception:
        return []
    text = raw.decode("utf-8", errors="replace")
    data_lines = [ln[5:].strip() for ln in text.splitlines() if ln.startswith("data:")]
    try:
        msg = json.loads(data_lines[-1] if data_lines else text)
    except json.JSONDecodeError:
        return []
    result = msg.get("result") or {}
    if msg.get("error") or result.get("isError"):
        return []
    joined = "\n".join(str(c.get("text") or "") for c in (result.get("content") or []) if c.get("type") == "text")
    return _parse_exa_blocks(joined)[:limit]


def _parse_exa_blocks(text: str) -> list[dict[str, str]]:
    items: list[dict[str, str]] = []
    for block in re.split(r"\n(?=Title: )", "\n" + text.strip()):
        block = block.strip()
        if not block.startswith("Title:"):
            continue
        fields: dict[str, str] = {}
        body: list[str] = []
        lines = block.splitlines()
        idx = 0
        while idx < len(lines):
            hdr = _EXA_HDR_RE.match(lines[idx])
            if not hdr:
                break
            fields[hdr.group(1).lower()] = hdr.group(2).strip()
            idx += 1
        for line in lines[idx:]:
            if line.strip() not in ("Highlights:", "Text:"):
                body.append(line)
        url = fields.get("url") or ""
        try:
            url = validate_public_http_url(url) if url else ""
        except ValueError:
            url = ""
        excerpt = clean_research_text(" ".join(body), max_chars=700)
        if excerpt:
            items.append({
                "source": "exa",
                "title": clean_research_text(fields.get("title") or "", max_chars=140),
                "url": url,
                "excerpt": excerpt,
            })
    return items


def fetch_wikipedia_summary(topic: str, *, timeout: float = 6.0) -> dict[str, str] | None:
    """Fetch a concise authoritative Wikipedia summary via REST/OpenSearch with zero CAPTCHA risk."""
    q = re.sub(r"^(?:what happens if|why does|why do|how does|how do|why|how)\s+", "", str(topic or "").strip(), flags=re.I)
    q = re.sub(r"[?!.]+$", "", q).strip()
    if len(q) < 3:
        return None
    slug_title = q.replace(" ", "_")
    candidates = [slug_title]
    # Use OpenSearch when phrasing is question-like so Wikipedia resolves canonical article titles
    try:
        os_qs = urllib.parse.urlencode({"action": "opensearch", "search": q, "limit": "2", "namespace": "0", "format": "json"})
        raw_os = _http_get_bytes(f"{WIKI_OPENSEARCH}?{os_qs}", timeout=timeout, max_bytes=131072)
        parsed_os = json.loads(raw_os.decode("utf-8", errors="replace"))
        if isinstance(parsed_os, list) and len(parsed_os) >= 2 and isinstance(parsed_os[1], list):
            for t in reversed(parsed_os[1]):
                if isinstance(t, str) and t.strip():
                    candidates.insert(0, t.strip().replace(" ", "_"))
    except Exception:
        pass

    seen: set[str] = set()
    for title in candidates:
        if title in seen:
            continue
        seen.add(title)
        try:
            url = f"{WIKI_REST_SUMMARY}{urllib.parse.quote(title, safe='_()-')}"
            raw = _http_get_bytes(url, timeout=timeout, max_bytes=262144, headers={"Accept": "application/json"})
            doc = json.loads(raw.decode("utf-8", errors="replace"))
        except Exception:
            continue
        if not isinstance(doc, dict) or doc.get("type") == "disambiguation":
            continue
        extract = clean_research_text(doc.get("extract") or "", max_chars=900)
        if len(extract) < 60:
            continue
        page_url = ((doc.get("content_urls") or {}).get("desktop") or {}).get("page") or ""
        return {
            "source": "wikipedia",
            "title": str(doc.get("title") or q),
            "url": page_url,
            "excerpt": extract,
        }
    return None


def research_topic_facts(
    topic: str,
    *,
    seed_urls: tuple[str, ...] | list[str] = (),
    sources_hint: tuple[str, ...] | list[str] = (),
    max_chars: int = 1800,
    budget_sec: float = 10.0,
) -> dict[str, Any]:
    """Gather fail-soft, time-bounded factual excerpts for a video topic with zero API keys."""
    deadline = time.monotonic() + max(1.0, float(budget_sec))
    findings: list[dict[str, str]] = []
    seen_urls: set[str] = set()

    def _add_finding(item: dict[str, str] | None) -> None:
        if not item or not item.get("excerpt"):
            return
        u = item.get("url") or ""
        if u and u in seen_urls:
            return
        if u:
            seen_urls.add(u)
        findings.append(item)

    for raw_url in seed_urls or ():
        if time.monotonic() >= deadline or len(findings) >= 2:
            break
        rem = max(1.0, min(6.0, deadline - time.monotonic()))
        _add_finding(read_via_jina(raw_url, timeout=rem))

    if len(findings) < 2 and time.monotonic() < deadline:
        rem = max(1.0, min(5.0, deadline - time.monotonic()))
        for exa_item in search_exa_web(f"{topic} mechanism measurements facts", limit=2, timeout=rem):
            _add_finding(exa_item)
            if len(findings) >= 2:
                break

    if not findings and time.monotonic() < deadline:
        rem = max(1.0, min(5.0, deadline - time.monotonic()))
        _add_finding(fetch_wikipedia_summary(topic, timeout=rem))

    if not findings:
        return {"topic": topic, "facts_text": "", "sources": []}

    lines: list[str] = []
    total = 0
    for f in findings:
        line = f"- [{f['title']}] ({f['url']}): {f['excerpt']}" if f.get("url") else f"- [{f['title']}]: {f['excerpt']}"
        if total + len(line) > max_chars and lines:
            break
        lines.append(line[:max_chars])
        total += len(line) + 1
    return {
        "topic": topic,
        "facts_text": "\n".join(lines),
        "sources": findings,
    }


def _extract_yt_id(target: str) -> str:
    s = str(target or "").strip()
    if _BARE_YT_ID_RE.match(s):
        return s
    m = _YT_ID_RE.search(s)
    return m.group(1) if m else ""


def ytdlp_base_argv() -> list[str] | None:
    """Return a yt-dlp base invocation with proxy TLS + Node.js runtime flags when available."""
    cmd_head: list[str] | None = None
    exe = shutil.which("yt-dlp")
    if exe:
        cmd_head = [exe]
    else:
        probe = subprocess.run(
            [sys.executable, "-c", "import yt_dlp"],
            capture_output=True,
            check=False,
        )
        if probe.returncode == 0:
            cmd_head = [sys.executable, "-m", "yt_dlp"]
    if cmd_head is None:
        return None
    flags: list[str] = ["--no-warnings"]
    if os.environ.get("SSL_CERT_FILE") or os.environ.get("SSL_CERT_DIR"):
        flags.extend(["--compat-options", "no-certifi"])
    if shutil.which("deno") is None and shutil.which("node"):
        flags.extend(["--js-runtimes", "node"])
    return [*cmd_head, *flags]


def _pick_subtitle_track(info: dict[str, Any], wanted: tuple[str, ...] = DEFAULT_YT_LANGS) -> tuple[str, bool] | None:
    manual = {k: v for k, v in (info.get("subtitles") or {}).items() if v}
    auto = {k: v for k, v in (info.get("automatic_captions") or {}).items() if v}
    # Prefer human-authored captions before auto-captions; skip machine-translated tracks (`tlang=`)
    for lang in wanted:
        if lang in manual:
            return lang, False
    spoken = [
        k for k, fmts in auto.items()
        if not any("tlang=" in str(f.get("url", "")) for f in (fmts or []))
    ]
    for lang in wanted:
        if lang in spoken:
            return lang, True
        orig = f"{lang}-orig"
        if orig in spoken:
            return orig, True
    if spoken:
        return spoken[0], True
    if manual:
        return next(iter(manual)), False
    return None


def vtt_to_text(vtt: str) -> str:
    """Extract clean deduplicated transcript text from a WebVTT file."""
    out: list[str] = []
    in_cue = False
    block_start = True
    metadata = False
    for raw_line in str(vtt or "").splitlines():
        line = raw_line.strip()
        if not line:
            in_cue, block_start, metadata = False, True, False
            continue
        if block_start:
            block_start = False
            metadata = line in {"NOTE", "STYLE", "REGION"} or line.startswith(("NOTE ", "NOTE\t"))
        if metadata:
            continue
        if _VTT_TIME_RE.match(line):
            in_cue = True
            continue
        if not in_cue:
            continue
        cleaned = " ".join(html.unescape(_HTML_TAG_RE.sub("", line)).split())
        if not cleaned or (out and out[-1] == cleaned):
            continue
        # YouTube auto-captions often emit a rolling line followed by itself plus new words
        if out and cleaned.startswith(out[-1] + " "):
            out[-1] = cleaned
        else:
            out.append(cleaned)
    return " ".join(out).strip()


def fetch_youtube_transcript(
    url_or_id: str,
    *,
    langs: tuple[str, ...] = DEFAULT_YT_LANGS,
    timeout: float = 25.0,
) -> str:
    """Fetch a YouTube video's English/original transcript via youtube_transcript_api or yt-dlp VTT."""
    vid = _extract_yt_id(url_or_id)
    if not vid:
        return ""
    try:
        from youtube_transcript_api import YouTubeTranscriptApi  # type: ignore

        if hasattr(YouTubeTranscriptApi, "get_transcript"):
            items = YouTubeTranscriptApi.get_transcript(vid, languages=list(langs))
            txt = " ".join(str(x.get("text", "")).strip() for x in items).strip()
            if txt:
                return txt
        elif hasattr(YouTubeTranscriptApi, "fetch"):
            fetched = YouTubeTranscriptApi().fetch(vid, languages=list(langs))
            txt = " ".join(str(getattr(x, "text", "")).strip() for x in fetched).strip()
            if txt:
                return txt
    except Exception:
        pass

    base_cmd = ytdlp_base_argv()
    if not base_cmd:
        return ""
    yt_url = f"https://www.youtube.com/watch?v={vid}"
    deadline = time.monotonic() + max(5.0, float(timeout))
    with tempfile.TemporaryDirectory(prefix="tl-vtt-") as tmp:
        info_res = subprocess.run(
            [*base_cmd, "-J", "--no-playlist", yt_url],
            capture_output=True,
            text=True,
            check=False,
            timeout=max(5, int(deadline - time.monotonic())),
        )
        if info_res.returncode != 0 or not info_res.stdout.strip():
            return ""
        try:
            info = json.loads(info_res.stdout.splitlines()[-1])
        except json.JSONDecodeError:
            return ""
        choice = _pick_subtitle_track(info, wanted=langs)
        if choice is None or time.monotonic() >= deadline:
            return ""
        code, is_auto = choice
        info_path = Path(tmp) / "info.json"
        info_path.write_text(json.dumps(info), encoding="utf-8")
        sub_res = subprocess.run(
            [
                *base_cmd,
                "--load-info-json", str(info_path),
                "--skip-download", "--no-simulate",
                "--write-auto-subs" if is_auto else "--write-subs",
                "--sub-langs", re.escape(code),
                "--sub-format", "vtt",
                "-o", "%(id)s.%(ext)s",
            ],
            cwd=tmp,
            capture_output=True,
            text=True,
            check=False,
            timeout=max(5, int(deadline - time.monotonic())),
        )
        if sub_res.returncode != 0:
            return ""
        vtts = sorted(Path(tmp).glob("*.vtt"))
        if not vtts:
            return ""
        return vtt_to_text(vtts[0].read_text(encoding="utf-8", errors="replace"))


def scout_youtube_shorts(
    query: str,
    *,
    limit: int = 5,
    max_duration_sec: int = 75,
    timeout: float = 12.0,
) -> list[dict[str, Any]]:
    """Search YouTube via yt-dlp flat-playlist to sample real viral Shorts hooks & pacing metadata."""
    q = str(query or "").strip()
    if not q:
        return []
    base_cmd = ytdlp_base_argv()
    if not base_cmd:
        return []
    search_n = max(limit, min(12, limit * 2))
    try:
        res = subprocess.run(
            [*base_cmd, "--flat-playlist", "--dump-json", f"ytsearch{search_n}:{q}"],
            capture_output=True,
            text=True,
            check=False,
            timeout=max(3.0, float(timeout)),
        )
    except Exception:
        return []
    if res.returncode != 0 or not res.stdout.strip():
        return []
    out: list[dict[str, Any]] = []
    for line in res.stdout.splitlines():
        line = line.strip()
        if not line:
            continue
        try:
            info = json.loads(line)
        except json.JSONDecodeError:
            continue
        dur = info.get("duration")
        if max_duration_sec > 0 and isinstance(dur, (int, float)) and dur > max_duration_sec:
            continue
        vid = str(info.get("id") or "").strip()
        url = str(info.get("url") or "").strip() or (f"https://www.youtube.com/watch?v={vid}" if vid else "")
        title = clean_research_text(info.get("title") or "", max_chars=120)
        if not title:
            continue
        out.append({
            "id": vid,
            "title": title,
            "url": url,
            "channel": str(info.get("channel") or info.get("uploader") or ""),
            "duration_sec": int(dur) if isinstance(dur, (int, float)) else 0,
            "view_count": int(info["view_count"]) if isinstance(info.get("view_count"), (int, float)) else 0,
        })
        if len(out) >= limit:
            break
    return out
