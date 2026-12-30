"""Automated YouTube comment replier for The Tony Lab via YouTube Data API v3."""
from __future__ import annotations

import argparse
import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(Path(__file__).resolve().parent))

from ai_clients import call_gemini, call_nvidia, extract_json  # noqa: E402
from history_merge import (  # noqa: E402
    MAX_QUESTION_IDEAS,
    MAX_REPLIED_IDS,
    _entry_timestamp,
    _parse_iso,
    atomic_write_json,
    file_lock,
    load_json_safe,
)
from youtube_oauth import YouTubeAuthError, fetch_channel_info  # noqa: E402
from youtube_upload import (  # noqa: E402
    TRANSIENT_HTTP_CODES,
    YouTubeQuotaExceededError,
    _backoff_sleep,
    _get_access_token,
    is_permission_error,
    is_quota_or_limit_error,
    is_transient_rate_limit,
    parse_google_error,
)

COMMENT_THREADS_URL = "https://www.googleapis.com/youtube/v3/commentThreads"
COMMENTS_URL = "https://www.googleapis.com/youtube/v3/comments"
HISTORY_FILE = ROOT / "data" / "history.json"
REPLIED_FILE = ROOT / "data" / "replied_comments.json"

MAX_REPLIED_AGE_DAYS = 365
DEFAULT_MAX_PAGES = 5
MAX_REPLY_PAGES = 5
REQUEST_TIMEOUT = 20
THREAD_SKIP_REASONS = frozenset({
    "commentsdisabled",
    "commentnotfound",
    "parentcommentnotfound",
    "videonotfound",
    "forbidden",
    "processingfailure",
})


class _SkipThreadError(RuntimeError):
    """Non-fatal error affecting a single comment thread."""

    def __init__(self, message: str, *, permanent: bool = False, reason: str = "") -> None:
        super().__init__(message)
        self.permanent = permanent
        self.reason = reason


def _load_env_file(path: Path) -> None:
    if not path.exists():
        return
    for raw in path.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))


def _api_request(
    method: str,
    url: str,
    *,
    params: dict[str, Any] | None = None,
    payload: dict[str, Any] | None = None,
    access_token: str,
    token_refresher: Any = None,
) -> dict[str, Any]:
    full_url = f"{url}?{urllib.parse.urlencode(params)}" if params else url
    headers = {"Authorization": f"Bearer {access_token}"}
    data: bytes | None = None
    if payload is not None:
        data = json.dumps(payload).encode("utf-8")
        headers["Content-Type"] = "application/json"

    refreshed = False
    for attempt in range(4):
        req = urllib.request.Request(full_url, data=data, headers=headers, method=method)
        try:
            with urllib.request.urlopen(req, timeout=REQUEST_TIMEOUT) as resp:
                raw = resp.read().decode("utf-8", errors="replace")
                parsed = json.loads(raw) if raw.strip() else {}
                return parsed if isinstance(parsed, dict) else {}
        except urllib.error.HTTPError as exc:
            body = exc.read().decode("utf-8", errors="replace")
            if exc.code == 401 and not refreshed and callable(token_refresher):
                refreshed = True
                headers["Authorization"] = f"Bearer {token_refresher()}"
                continue
            if is_quota_or_limit_error(exc.code, body):
                raise YouTubeQuotaExceededError(f"YouTube quota exceeded on {method} {url}: {body[:200]}") from exc
            if is_permission_error(exc.code, body):
                raise PermissionError(
                    "Missing YouTube comment write permission (youtube.force-ssl). "
                    "Re-run `python scripts/youtube_oauth.py` to grant youtube.force-ssl and update YOUTUBE_REFRESH_TOKEN."
                ) from exc
            reason, msg = parse_google_error(body)
            if (exc.code in TRANSIENT_HTTP_CODES or is_transient_rate_limit(exc.code, body)) and attempt < 3:
                _backoff_sleep(attempt, exc.headers)
                continue
            if exc.code == 404 or reason.lower() in THREAD_SKIP_REASONS:
                raise _SkipThreadError(
                    f"Skipping thread ({exc.code} {reason}): {msg[:160]}",
                    permanent=True,
                    reason=reason or f"http_{exc.code}",
                ) from exc
            raise RuntimeError(f"YouTube {method} {url} failed ({exc.code} {reason}): {msg[:200]}") from exc
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            if attempt < 3:
                _backoff_sleep(attempt)
                continue
            raise RuntimeError(f"YouTube {method} {url} network error: {exc}") from exc
    raise RuntimeError(f"YouTube {method} {url} exhausted retries")


def _api_get(url: str, params: dict[str, Any], access_token: str, *, token_refresher: Any = None) -> dict[str, Any]:
    return _api_request("GET", url, params=params, access_token=access_token, token_refresher=token_refresher)


def _api_post(url: str, payload: dict[str, Any], access_token: str, *, token_refresher: Any = None) -> dict[str, Any]:
    return _api_request("POST", url, payload=payload, access_token=access_token, token_refresher=token_refresher)


def _load_video_context() -> dict[str, dict[str, str]]:
    data = load_json_safe(HISTORY_FILE, {})
    out: dict[str, dict[str, str]] = {}
    for v in data.get("videos") or []:
        if not isinstance(v, dict):
            continue
        vid = str(v.get("video_id") or "").strip()
        if vid:
            out[vid] = {
                "title": str(v.get("title") or ""),
                "topic": str(v.get("topic") or ""),
            }
    return out


def prune_replied_state(
    doc: dict[str, Any],
    *,
    max_ids: int = MAX_REPLIED_IDS,
    max_age_days: int = MAX_REPLIED_AGE_DAYS,
    max_question_ideas: int = MAX_QUESTION_IDEAS,
    now: datetime | None = None,
) -> dict[str, Any]:
    """Prune expired/corrupt entries and cap size so replied_comments.json stays bounded forever."""
    ref_now = now or datetime.now(timezone.utc)
    cutoff = ref_now - timedelta(days=max_age_days) if max_age_days > 0 else None

    raw_map = doc.get("replied_ids") if isinstance(doc, dict) else {}
    cleaned: dict[str, dict[str, Any]] = {}
    if isinstance(raw_map, dict):
        for tid, val in raw_map.items():
            if not isinstance(tid, str) or not tid.strip() or not isinstance(val, dict):
                continue
            ts_str = _entry_timestamp(val)
            dt = _parse_iso(ts_str)
            if cutoff is not None and dt is not None and dt < cutoff:
                continue
            entry = dict(val)
            if isinstance(entry.get("reply_text"), str) and len(entry["reply_text"]) > 240:
                entry["reply_text"] = entry["reply_text"][:240]
            cleaned[tid] = entry

    if len(cleaned) > max_ids:
        ordered = sorted(cleaned.items(), key=lambda kv: _entry_timestamp(kv[1]))
        cleaned = dict(ordered[-max_ids:])

    raw_ideas = doc.get("question_ideas") if isinstance(doc, dict) else []
    ideas_seen: set[str] = set()
    cleaned_ideas: list[dict[str, Any]] = []
    if isinstance(raw_ideas, list):
        for q in raw_ideas:
            if not isinstance(q, dict):
                continue
            tid = str(q.get("thread_id") or "").strip()
            if tid and tid in ideas_seen:
                continue
            if tid:
                ideas_seen.add(tid)
            cleaned_ideas.append(dict(q))
    if len(cleaned_ideas) > max_question_ideas:
        cleaned_ideas = cleaned_ideas[-max_question_ideas:]

    return {"replied_ids": cleaned, "question_ideas": cleaned_ideas}


def _load_replied() -> dict[str, Any]:
    doc = load_json_safe(REPLIED_FILE, {"replied_ids": {}, "question_ideas": []})
    return prune_replied_state(doc)


def _save_replied(doc: dict[str, Any]) -> None:
    bounded = prune_replied_state(doc)
    with file_lock(REPLIED_FILE):
        atomic_write_json(REPLIED_FILE, bounded)


def _channel_already_replied(
    thread: dict[str, Any],
    channel_id: str,
    access_token: str,
    *,
    token_refresher: Any = None,
) -> bool | None:
    """Return True if channel replied, False if not, None if reply check transiently failed."""
    replies_obj = thread.get("replies") or {}
    inline_replies = replies_obj.get("comments") or []
    for rep in inline_replies:
        author = ((rep.get("snippet") or {}).get("authorChannelId") or {}).get("value", "")
        if author == channel_id:
            return True
    total_replies = int((thread.get("snippet") or {}).get("totalReplyCount", 0) or 0)
    if total_replies > len(inline_replies):
        page_token = ""
        seen_tokens: set[str] = set()
        for _ in range(MAX_REPLY_PAGES):
            params: dict[str, Any] = {
                "part": "snippet",
                "parentId": thread["id"],
                "maxResults": 100,
                "textFormat": "plainText",
            }
            if page_token:
                params["pageToken"] = page_token
            try:
                resp = _api_get(COMMENTS_URL, params, access_token, token_refresher=token_refresher)
            except (YouTubeQuotaExceededError, PermissionError, YouTubeAuthError):
                raise
            except Exception as exc:
                print(f"[warn] reply lookup failed for {thread.get('id')}: {exc}", flush=True)
                return None
            for rep in resp.get("items") or []:
                author = ((rep.get("snippet") or {}).get("authorChannelId") or {}).get("value", "")
                if author == channel_id:
                    return True
            nxt = str(resp.get("nextPageToken") or "").strip()
            if not nxt or nxt in seen_tokens:
                break
            seen_tokens.add(nxt)
            page_token = nxt
    return False


def fetch_comment_threads(
    *,
    channel_id: str,
    access_token: str,
    video_id: str = "",
    max_pages: int = DEFAULT_MAX_PAGES,
    token_refresher: Any = None,
) -> list[dict[str, Any]]:
    """Fetch comment threads with bounded pagination and duplicate-pageToken loop guard."""
    threads: list[dict[str, Any]] = []
    page_token = ""
    seen_tokens: set[str] = set()
    pages = max(1, int(max_pages))
    for _ in range(pages):
        params: dict[str, Any] = {
            "part": "snippet,replies",
            "maxResults": 50,
            "order": "time",
            "textFormat": "plainText",
        }
        if video_id:
            params["videoId"] = video_id
        else:
            params["allThreadsRelatedToChannelId"] = channel_id
        if page_token:
            params["pageToken"] = page_token

        resp = _api_get(COMMENT_THREADS_URL, params, access_token, token_refresher=token_refresher)
        items = resp.get("items") or []
        if isinstance(items, list):
            threads.extend(x for x in items if isinstance(x, dict))
        nxt = str(resp.get("nextPageToken") or "").strip()
        if not nxt or nxt in seen_tokens:
            break
        seen_tokens.add(nxt)
        page_token = nxt
    return threads


def _trim_reply_words(text: str, max_words: int = 30, max_chars: int = 210) -> str:
    clean = " ".join(text.strip().strip('"').strip("'").split())
    words = clean.split()
    if len(words) > max_words:
        clean = " ".join(words[:max_words]).rstrip(",;:") + "."
    if len(clean) > max_chars:
        clean = clean[: max_chars - 3].rsplit(" ", 1)[0].rstrip(",;:") + "..."
    return clean


def triage_and_draft_reply(
    comment_text: str,
    author_name: str,
    video_meta: dict[str, str],
    recent_replies: list[str] | None = None,
) -> dict[str, Any]:
    """Classify a viewer comment into 4 piles (question/correction/praise/bait) and draft an on-voice reply."""
    title = video_meta.get("title") or "a Tony Lab Short"
    topic = video_meta.get("topic") or title
    recent_block = "\n".join(f"- {r}" for r in (recent_replies or [])[-8:]) or "(none yet)"

    prompt = f"""You run "The Tony Lab" (curious, accurate science explainer Shorts). Triage this YouTube comment into 4 piles BEFORE drafting any reply.

Video title: {title}
Video topic: {topic}
Commenter: {author_name}
Comment: {comment_text}

Recent replies already posted (DO NOT repeat these openings or phrasing):
{recent_block}

4-PILE TRIAGE RULES:
1. "question": Viewer asks a genuine science/topic question. Set should_reply=true. Answer their actual question directly in sentence 1, under 30 words total, and set `topic_idea` to a concise <=60-char future Short idea if worth making (otherwise "").
2. "correction": Viewer catches an error, nuance, or caveat. Set should_reply=true. If plausible/valid, thank them plainly and clarify honestly in <30 words; never argue facts you cannot verify.
3. "praise": Supportive reaction/compliment/laugh. Set should_reply=true EXCEPT for empty bot-like noise ("first", random @handle with no context). Keep <20 words and reference something specific to their comment or the topic — NEVER output generic "Thanks for the love!" / "Glad you liked it!" repetition.
4. "bait": Trolls, hostility, insults, spam links, self-promo, or meaningless noise. Set should_reply=false and reply="" (never fight bait).

Global style rules:
- Strictly < 30 words, plain authentic tone matching Tony Lab, 0-1 emoji max, zero hashtags, zero links, never say you're an AI, never promise to make a video.

Reply ONLY with valid JSON:
{{"pile": "question"|"correction"|"praise"|"bait", "should_reply": true|false, "reply": "...", "topic_idea": "..."}}"""

    raw = call_gemini(prompt, json_mode=True, temperature=0.45, max_tokens=2048, fallback_nvidia=True)
    try:
        parsed = extract_json(raw)
    except Exception:
        raw2 = call_nvidia(prompt + "\n\nReturn strict valid JSON only.", temperature=0.25, max_tokens=1024)
        parsed = extract_json(raw2)

    pile = str(parsed.get("pile") or "praise").lower().strip()
    if pile not in ("question", "correction", "praise", "bait"):
        pile = "praise"
    reply_raw = str(parsed.get("reply") or "").strip()
    low_reply = reply_raw.lower()
    if any(bad in low_reply for bad in ("only* the reply", "reply only with", "as an ai")) or len(reply_raw.split()) < 2:
        reply_raw = ""
    should_reply = bool(parsed.get("should_reply", True)) and pile != "bait" and bool(reply_raw)
    reply_clean = _trim_reply_words(reply_raw) if should_reply else ""
    topic_idea = " ".join(str(parsed.get("topic_idea") or "").split())[:65]
    return {
        "pile": pile,
        "should_reply": should_reply,
        "reply": reply_clean,
        "topic_idea": topic_idea if pile == "question" else "",
    }


def draft_reply(comment_text: str, author_name: str, video_meta: dict[str, str]) -> str:
    """Compatibility wrapper returning drafted reply text (or empty string if bait/skipped)."""
    return triage_and_draft_reply(comment_text, author_name, video_meta).get("reply", "")


def post_comment_reply(
    parent_id: str,
    text: str,
    access_token: str,
    *,
    token_refresher: Any = None,
) -> dict[str, Any]:
    return _api_post(
        f"{COMMENTS_URL}?part=snippet",
        {"snippet": {"parentId": parent_id, "textOriginal": text}},
        access_token,
        token_refresher=token_refresher,
    )


def main() -> None:
    _load_env_file(ROOT / ".env")

    parser = argparse.ArgumentParser(description="Reply to unanswered YouTube comments on The Tony Lab")
    parser.add_argument("--video-id", default="", help="Optional specific YouTube video ID")
    parser.add_argument("--max-replies", type=int, default=10, help="Max replies to post in one run")
    parser.add_argument("--max-pages", type=int, default=DEFAULT_MAX_PAGES, help="Max commentThread pages to scan")
    parser.add_argument("--dry-run", action="store_true", help="Fetch and draft replies without posting")
    args = parser.parse_args()

    max_replies = max(0, int(args.max_replies))
    max_pages = max(1, int(args.max_pages))

    token_box = {"token": _get_access_token()}

    def _refresh() -> str:
        token_box["token"] = _get_access_token()
        return token_box["token"]

    ch_info = fetch_channel_info(token_box["token"])
    items = ch_info.get("items") or []
    if not items:
        raise RuntimeError(f"Could not resolve authenticated YouTube channel: {ch_info}")
    channel_id = items[0]["id"]
    channel_title = (items[0].get("snippet") or {}).get("title", channel_id)
    print(f"[channel] {channel_title} ({channel_id})", flush=True)

    try:
        threads = fetch_comment_threads(
            channel_id=channel_id,
            access_token=token_box["token"],
            video_id=args.video_id,
            max_pages=max_pages,
            token_refresher=_refresh,
        )
    except YouTubeQuotaExceededError as exc:
        print(f"[quota] {exc}; stopping cleanly.", flush=True)
        return
    except _SkipThreadError as exc:
        print(f"[skip-unavailable] video={args.video_id!r}: {exc}", flush=True)
        return
    print(f"[comments] fetched {len(threads)} thread(s)", flush=True)

    video_ctx = _load_video_context()
    raw_existing = load_json_safe(REPLIED_FILE, None)
    replied_doc = _load_replied()
    pruned_on_load = isinstance(raw_existing, dict) and raw_existing != replied_doc
    replied_map: dict[str, Any] = replied_doc.setdefault("replied_ids", {})
    question_ideas: list[dict[str, Any]] = replied_doc.setdefault("question_ideas", [])
    existing_q_ids = {str(q.get("thread_id") or "") for q in question_ideas if isinstance(q, dict)}
    recent_replies = [
        str(v.get("reply_text") or "")
        for v in replied_map.values()
        if isinstance(v, dict) and v.get("reply_text")
    ][-10:]

    posted = 0
    skipped_bait = 0
    dirty = False
    try:
        for th in threads:
            if posted >= max_replies:
                break
            tid = str(th.get("id") or "").strip()
            sn = th.get("snippet") or {}
            if not tid or not sn.get("canReply", True) or tid in replied_map:
                continue
            top = (sn.get("topLevelComment") or {}).get("snippet") or {}
            author_cid = (top.get("authorChannelId") or {}).get("value", "")
            if author_cid == channel_id:
                continue
            try:
                already = _channel_already_replied(th, channel_id, token_box["token"], token_refresher=_refresh)
            except YouTubeQuotaExceededError as exc:
                print(f"[quota] {exc}; stopping cleanly and saving progress.", flush=True)
                break
            if already is None:
                continue
            if already:
                replied_map[tid] = {"status": "already_replied", "checked_at": datetime.now(timezone.utc).isoformat()}
                dirty = True
                continue

            vid = str(sn.get("videoId") or "")
            author_name = str(top.get("authorDisplayName") or "viewer")
            comment_text = str(top.get("textDisplay") or "").strip()
            if not comment_text:
                continue

            try:
                triaged = triage_and_draft_reply(comment_text, author_name, video_ctx.get(vid, {}), recent_replies)
            except Exception as exc:
                print(f"[warn] draft failed for thread={tid}: {exc}; will retry next run.", flush=True)
                continue

            pile = triaged["pile"]
            if pile == "question" and tid not in existing_q_ids:
                question_ideas.append({
                    "thread_id": tid,
                    "video_id": vid,
                    "question": comment_text[:180],
                    "topic_idea": triaged["topic_idea"] or comment_text[:65],
                    "asked_at": datetime.now(timezone.utc).isoformat(),
                })
                existing_q_ids.add(tid)
                dirty = True
                if len(question_ideas) > MAX_QUESTION_IDEAS:
                    del question_ideas[:-MAX_QUESTION_IDEAS]

            if not triaged["should_reply"]:
                skipped_bait += 1
                print(f"[skip-{pile}] video={vid} author={author_name!r} comment={comment_text[:80]!r}", flush=True)
                if not args.dry_run:
                    replied_map[tid] = {
                        "video_id": vid,
                        "pile": pile,
                        "status": f"skipped_{pile}",
                        "checked_at": datetime.now(timezone.utc).isoformat(),
                    }
                    dirty = True
                continue

            reply_text = triaged["reply"]
            print(f"[reply:{pile}] video={vid} author={author_name!r} comment={comment_text[:80]!r} -> {reply_text!r}", flush=True)

            if args.dry_run:
                recent_replies.append(reply_text)
                posted += 1
                continue

            try:
                res = post_comment_reply(tid, reply_text, token_box["token"], token_refresher=_refresh)
            except _SkipThreadError as exc:
                print(f"[skip-unavailable] thread={tid}: {exc}", flush=True)
                if exc.permanent:
                    replied_map[tid] = {
                        "video_id": vid,
                        "status": "skipped_unavailable",
                        "reason": exc.reason,
                        "checked_at": datetime.now(timezone.utc).isoformat(),
                    }
                    dirty = True
                continue
            except YouTubeQuotaExceededError as exc:
                print(f"[quota] {exc}; stopping cleanly and saving progress.", flush=True)
                break
            except (PermissionError, YouTubeAuthError):
                raise
            except Exception as exc:
                print(f"[warn] post failed for thread={tid}: {exc}; continuing.", flush=True)
                continue

            recent_replies.append(reply_text)
            replied_map[tid] = {
                "video_id": vid,
                "pile": pile,
                "reply_id": res.get("id", ""),
                "reply_text": reply_text,
                "replied_at": datetime.now(timezone.utc).isoformat(),
            }
            dirty = True
            posted += 1
            _save_replied(replied_doc)
    finally:
        if not args.dry_run and (dirty or pruned_on_load):
            _save_replied(replied_doc)

    print(f"[done] {'would post' if args.dry_run else 'posted'} {posted} reply(s), skipped={skipped_bait} bait/noise.", flush=True)


if __name__ == "__main__":
    main()
