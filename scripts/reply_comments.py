"""Automated YouTube comment replier for The Tony Lab via YouTube Data API v3."""
from __future__ import annotations

import argparse
import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(Path(__file__).resolve().parent))

from ai_clients import call_gemini, call_nvidia, extract_json  # noqa: E402
from youtube_oauth import fetch_channel_info  # noqa: E402
from youtube_upload import _get_access_token  # noqa: E402

COMMENT_THREADS_URL = "https://www.googleapis.com/youtube/v3/commentThreads"
COMMENTS_URL = "https://www.googleapis.com/youtube/v3/comments"
HISTORY_FILE = ROOT / "data" / "history.json"
REPLIED_FILE = ROOT / "data" / "replied_comments.json"


def _load_env_file(path: Path) -> None:
    if not path.exists():
        return
    for raw in path.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))


def _api_get(url: str, params: dict[str, Any], access_token: str) -> dict[str, Any]:
    qs = urllib.parse.urlencode(params)
    req = urllib.request.Request(
        f"{url}?{qs}",
        headers={"Authorization": f"Bearer {access_token}"},
    )
    try:
        with urllib.request.urlopen(req, timeout=20) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        body = exc.read().decode("utf-8", errors="replace")
        raise RuntimeError(f"YouTube GET {url} failed ({exc.code}): {body}") from exc


def _api_post(url: str, payload: dict[str, Any], access_token: str) -> dict[str, Any]:
    req = urllib.request.Request(
        url,
        data=json.dumps(payload).encode("utf-8"),
        headers={
            "Authorization": f"Bearer {access_token}",
            "Content-Type": "application/json",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=20) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        body = exc.read().decode("utf-8", errors="replace")
        if exc.code == 403 and "insufficientPermissions" in body:
            raise PermissionError(
                "Missing YouTube comment write permission (youtube.force-ssl). "
                "Re-run `python scripts/youtube_oauth.py` to grant youtube.force-ssl and update YOUTUBE_REFRESH_TOKEN."
            ) from exc
        raise RuntimeError(f"YouTube POST {url} failed ({exc.code}): {body}") from exc


def _load_video_context() -> dict[str, dict[str, str]]:
    if not HISTORY_FILE.exists():
        return {}
    data = json.loads(HISTORY_FILE.read_text(encoding="utf-8"))
    out: dict[str, dict[str, str]] = {}
    for v in data.get("videos", []):
        vid = str(v.get("video_id") or "").strip()
        if vid:
            out[vid] = {
                "title": str(v.get("title") or ""),
                "topic": str(v.get("topic") or ""),
            }
    return out


def _load_replied() -> dict[str, Any]:
    if not REPLIED_FILE.exists():
        return {"replied_ids": {}}
    try:
        doc = json.loads(REPLIED_FILE.read_text(encoding="utf-8"))
        if isinstance(doc, dict) and isinstance(doc.get("replied_ids"), dict):
            return doc
    except Exception:
        pass
    return {"replied_ids": {}}


def _save_replied(doc: dict[str, Any]) -> None:
    REPLIED_FILE.parent.mkdir(parents=True, exist_ok=True)
    REPLIED_FILE.write_text(json.dumps(doc, indent=2) + "\n", encoding="utf-8")


def _channel_already_replied(thread: dict[str, Any], channel_id: str, access_token: str) -> bool:
    replies_obj = thread.get("replies") or {}
    inline_replies = replies_obj.get("comments") or []
    for rep in inline_replies:
        author = (rep.get("snippet") or {}).get("authorChannelId", {}).get("value", "")
        if author == channel_id:
            return True
    total_replies = int((thread.get("snippet") or {}).get("totalReplyCount", 0))
    if total_replies > len(inline_replies):
        resp = _api_get(
            COMMENTS_URL,
            {"part": "snippet", "parentId": thread["id"], "maxResults": 100, "textFormat": "plainText"},
            access_token,
        )
        for rep in resp.get("items", []):
            author = (rep.get("snippet") or {}).get("authorChannelId", {}).get("value", "")
            if author == channel_id:
                return True
    return False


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

    raw = call_gemini(prompt, json_mode=True, temperature=0.45, max_tokens=1024, fallback_nvidia=True)
    try:
        parsed = extract_json(raw)
    except Exception:
        raw2 = call_nvidia(prompt + "\n\nReturn strict valid JSON only.", temperature=0.25, max_tokens=512)
        parsed = extract_json(raw2)

    pile = str(parsed.get("pile") or "praise").lower().strip()
    if pile not in ("question", "correction", "praise", "bait"):
        pile = "praise"
    reply_raw = str(parsed.get("reply") or "").strip()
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


def post_comment_reply(parent_id: str, text: str, access_token: str) -> dict[str, Any]:
    return _api_post(
        f"{COMMENTS_URL}?part=snippet",
        {"snippet": {"parentId": parent_id, "textOriginal": text}},
        access_token,
    )


def main() -> None:
    _load_env_file(ROOT / ".env")

    parser = argparse.ArgumentParser(description="Reply to unanswered YouTube comments on The Tony Lab")
    parser.add_argument("--video-id", default="", help="Optional specific YouTube video ID")
    parser.add_argument("--max-replies", type=int, default=10, help="Max replies to post in one run")
    parser.add_argument("--dry-run", action="store_true", help="Fetch and draft replies without posting")
    args = parser.parse_args()

    access_token = _get_access_token()
    ch_info = fetch_channel_info(access_token)
    items = ch_info.get("items") or []
    if not items:
        raise RuntimeError(f"Could not resolve authenticated YouTube channel: {ch_info}")
    channel_id = items[0]["id"]
    channel_title = (items[0].get("snippet") or {}).get("title", channel_id)
    print(f"[channel] {channel_title} ({channel_id})", flush=True)

    params: dict[str, Any] = {
        "part": "snippet,replies",
        "maxResults": 50,
        "order": "time",
        "textFormat": "plainText",
    }
    if args.video_id:
        params["videoId"] = args.video_id
    else:
        params["allThreadsRelatedToChannelId"] = channel_id

    threads_resp = _api_get(COMMENT_THREADS_URL, params, access_token)
    threads = threads_resp.get("items") or []
    print(f"[comments] fetched {len(threads)} thread(s)", flush=True)

    video_ctx = _load_video_context()
    replied_doc = _load_replied()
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
    for th in threads:
        if posted >= args.max_replies:
            break
        tid = str(th.get("id") or "")
        sn = th.get("snippet") or {}
        if not tid or not sn.get("canReply", True) or tid in replied_map:
            continue
        top = (sn.get("topLevelComment") or {}).get("snippet") or {}
        author_cid = (top.get("authorChannelId") or {}).get("value", "")
        if author_cid == channel_id:
            continue
        if _channel_already_replied(th, channel_id, access_token):
            replied_map[tid] = {"status": "already_replied", "checked_at": datetime.now(timezone.utc).isoformat()}
            continue

        vid = str(sn.get("videoId") or "")
        author_name = str(top.get("authorDisplayName") or "viewer")
        comment_text = str(top.get("textDisplay") or "").strip()
        if not comment_text:
            continue

        triaged = triage_and_draft_reply(comment_text, author_name, video_ctx.get(vid, {}), recent_replies)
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
            if len(question_ideas) > 40:
                del question_ideas[:-40]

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
            continue

        reply_text = triaged["reply"]
        print(f"[reply:{pile}] video={vid} author={author_name!r} comment={comment_text[:80]!r} -> {reply_text!r}", flush=True)

        if args.dry_run:
            recent_replies.append(reply_text)
            posted += 1
            continue

        res = post_comment_reply(tid, reply_text, access_token)
        recent_replies.append(reply_text)
        replied_map[tid] = {
            "video_id": vid,
            "pile": pile,
            "reply_id": res.get("id", ""),
            "reply_text": reply_text,
            "replied_at": datetime.now(timezone.utc).isoformat(),
        }
        posted += 1

    if not args.dry_run:
        _save_replied(replied_doc)
    print(f"[done] {'would post' if args.dry_run else 'posted'} {posted} reply(s), skipped={skipped_bait} bait/noise.", flush=True)


if __name__ == "__main__":
    main()
