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

from ai_clients import call_gemini  # noqa: E402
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


def draft_reply(comment_text: str, author_name: str, video_meta: dict[str, str]) -> str:
    """Draft a short, friendly, science-curious reply in The Tony Lab voice."""
    title = video_meta.get("title") or "a Tony Lab Short"
    topic = video_meta.get("topic") or title
    prompt = f"""You run the YouTube channel "The Tony Lab" (curious, friendly science explainer Shorts).
Write ONE short reply to a viewer comment.

Video title: {title}
Video topic: {topic}
Commenter name: {author_name}
Viewer comment: {comment_text}

Rules:
- Keep it 1-2 short sentences (max 220 characters).
- Match the viewer's energy: answer science questions accurately, thank compliments warmly, or riff playfully on jokes.
- Do NOT use hashtags, links, emojis spam (at most 1 emoji), or mention being an AI.
- Output ONLY the reply text, nothing else."""
    reply = call_gemini(prompt, temperature=0.5, max_tokens=1024, fallback_nvidia=True).strip()
    reply = reply.strip('"').strip("'").strip()
    if len(reply) > 300:
        reply = reply[:297].rstrip() + "..."
    return reply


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

    posted = 0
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

        reply_text = draft_reply(comment_text, author_name, video_ctx.get(vid, {}))
        print(f"[reply] video={vid} author={author_name!r} comment={comment_text[:80]!r} -> {reply_text!r}", flush=True)

        if args.dry_run:
            posted += 1
            continue

        res = post_comment_reply(tid, reply_text, access_token)
        replied_map[tid] = {
            "video_id": vid,
            "reply_id": res.get("id", ""),
            "reply_text": reply_text,
            "replied_at": datetime.now(timezone.utc).isoformat(),
        }
        posted += 1

    if not args.dry_run:
        _save_replied(replied_doc)
    print(f"[done] {'would post' if args.dry_run else 'posted'} {posted} reply(s).", flush=True)


if __name__ == "__main__":
    main()
