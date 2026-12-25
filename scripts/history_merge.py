"""Conflict-safe state & history.json merger with atomic writes and bounded retention."""
from __future__ import annotations

import argparse
import contextlib
import json
import os
import random
import subprocess
import tempfile
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable, Iterator

ROOT = Path(__file__).resolve().parent.parent
HISTORY_PATH = ROOT / "data" / "history.json"
REPLIED_COMMENTS_PATH = ROOT / "data" / "replied_comments.json"

TERMINAL_PRIVACIES = frozenset({"pruned", "deleted", "failed_terminal"})
MAX_PRUNED_IDS = 2000
MAX_ARCHIVED_TOPICS = 2000
MAX_HISTORY_FULL_VIDEOS = 500
MAX_HISTORY_TOTAL_VIDEOS = 5000
MAX_REPLIED_IDS = 2000
MAX_QUESTION_IDEAS = 40
GIT_TIMEOUT_SEC = 60


def load_json_safe(path: Path, default: Any) -> Any:
    """Load JSON from path, returning a shallow copy of default if missing or corrupt."""
    if not path.exists():
        return json.loads(json.dumps(default))
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return json.loads(json.dumps(default))
    if isinstance(default, dict) and not isinstance(data, dict):
        return json.loads(json.dumps(default))
    if isinstance(default, list) and not isinstance(data, list):
        return json.loads(json.dumps(default))
    return data


def atomic_write_json(path: Path, data: Any, *, indent: int = 2) -> None:
    """Atomically write UTF-8 JSON to `path` via sibling temp file + fsync + os.replace."""
    path.parent.mkdir(parents=True, exist_ok=True)
    payload = json.dumps(data, indent=indent) + "\n"
    fd, tmp_name = tempfile.mkstemp(dir=path.parent, prefix=f".{path.name}.", suffix=".tmp")
    tmp_path = Path(tmp_name)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            fh.write(payload)
            fh.flush()
            try:
                os.fsync(fh.fileno())
            except OSError:
                pass
        os.replace(tmp_path, path)
    except Exception:
        try:
            tmp_path.unlink(missing_ok=True)
        except OSError:
            pass
        raise


@contextlib.contextmanager
def file_lock(path: Path, *, timeout: float = 10.0, stale_after: float = 60.0) -> Iterator[None]:
    """Cross-process advisory lock using O_CREAT|O_EXCL lockfile (Windows & POSIX safe)."""
    path.parent.mkdir(parents=True, exist_ok=True)
    lock_path = path.parent / f".{path.name}.lock"
    deadline = time.monotonic() + max(0.5, timeout)
    fd: int | None = None
    while fd is None:
        try:
            fd = os.open(str(lock_path), os.O_CREAT | os.O_EXCL | os.O_WRONLY)
            os.write(fd, f"{os.getpid()}:{time.time()}\n".encode("ascii", errors="ignore"))
        except FileExistsError:
            try:
                age = time.time() - lock_path.stat().st_mtime
                if age > stale_after:
                    lock_path.unlink(missing_ok=True)
                    continue
            except OSError:
                continue
            if time.monotonic() >= deadline:
                raise TimeoutError(f"Timed out waiting for lock {lock_path}")
            time.sleep(0.05 + random.uniform(0.0, 0.05))
    try:
        yield
    finally:
        try:
            os.close(fd)
        except OSError:
            pass
        try:
            lock_path.unlink(missing_ok=True)
        except OSError:
            pass


def is_terminal_video(item: dict[str, Any]) -> bool:
    """Return True if a history record is permanently pruned/deleted and must not be retried."""
    if not isinstance(item, dict):
        return False
    privacy = str(item.get("privacy") or "").strip().lower()
    return privacy in TERMINAL_PRIVACIES or bool(item.get("publish_pruned")) or bool(item.get("terminal"))


def _bounded_unique_list(values: list[Any], limit: int) -> list[str]:
    seen: set[str] = set()
    out: list[str] = []
    for raw in values:
        s = str(raw or "").strip()
        if not s or s in seen:
            continue
        seen.add(s)
        out.append(s)
    if len(out) > limit:
        out = out[-limit:]
    return out


def _video_key(item: dict[str, Any]) -> str:
    vid = str(item.get("video_id") or "").strip()
    if vid:
        return f"vid:{vid}"
    topic = str(item.get("topic") or "").strip()
    pub = str(item.get("published_at") or "").strip()
    if not (topic or pub):
        return ""
    return f"tp:{topic}::{pub}"


def _merge_video_record(base: dict[str, Any], incoming: dict[str, Any]) -> dict[str, Any]:
    cur = dict(base)
    base_priv = str(base.get("privacy") or "").strip().lower()
    inc_priv = str(incoming.get("privacy") or "").strip().lower()
    base_term = is_terminal_video(base)
    inc_term = is_terminal_video(incoming)

    for k, v in incoming.items():
        if v is None:
            continue
        if k == "metrics" and isinstance(v, dict) and isinstance(cur.get("metrics"), dict):
            m = dict(cur["metrics"])
            m.update({mk: mv for mk, mv in v.items() if mv is not None})
            cur["metrics"] = m
            continue
        if k == "sources" and isinstance(v, list) and not v and cur.get("sources"):
            continue
        cur[k] = v

    # Never let a stale unlisted/private record resurrect a pruned/deleted or already-published video.
    if base_term and not inc_term and inc_priv in ("", "unlisted", "private"):
        for tk in (
            "privacy",
            "publish_pruned",
            "terminal",
            "publish_error_code",
            "publish_error_reason",
            "publish_error",
            "publish_pruned_at",
        ):
            if tk in base:
                cur[tk] = base[tk]
    elif base_priv in ("public", "scheduled") and not inc_term and inc_priv in ("", "unlisted", "private"):
        cur["privacy"] = base["privacy"]
        if base.get("publish_at"):
            cur["publish_at"] = base["publish_at"]

    # If explicitly restored to public/scheduled without terminal flag, clear stale pruned/retry fields.
    if inc_priv in ("public", "scheduled") and not inc_term:
        for tk in (
            "publish_pruned",
            "terminal",
            "publish_error_code",
            "publish_error_reason",
            "publish_error",
            "publish_pruned_at",
            "publish_retry_count",
            "last_publish_error",
            "last_publish_error_at",
        ):
            if tk not in incoming:
                cur.pop(tk, None)

    return cur


def _compact_video_record(item: dict[str, Any]) -> dict[str, Any]:
    out = dict(item)
    metrics = out.get("metrics")
    if isinstance(metrics, dict):
        slim = {k: v for k, v in metrics.items() if k not in ("ai_calls", "props_used", "vision_qa_scores")}
        out["metrics"] = slim
    return out


def merge_histories(
    base_doc: dict[str, Any],
    incoming_doc: dict[str, Any],
    *,
    compact_after: int = MAX_HISTORY_FULL_VIDEOS,
    max_videos: int = MAX_HISTORY_TOTAL_VIDEOS,
) -> dict[str, Any]:
    """Merge two history.json dicts without losing concurrent uploads or pruned tombstones."""
    base_safe = base_doc if isinstance(base_doc, dict) else {}
    inc_safe = incoming_doc if isinstance(incoming_doc, dict) else {}

    merged = dict(base_safe)
    for k in ("channel_id", "channel_name", "handle"):
        if inc_safe.get(k) and not merged.get(k):
            merged[k] = inc_safe[k]

    by_key: dict[str, dict[str, Any]] = {}
    ordered_keys: list[str] = []
    for src in (base_safe.get("videos") or [], inc_safe.get("videos") or []):
        if not isinstance(src, list):
            continue
        for item in src:
            if not isinstance(item, dict):
                continue
            key = _video_key(item)
            if not key:
                continue
            if key not in by_key:
                ordered_keys.append(key)
                by_key[key] = dict(item)
            else:
                by_key[key] = _merge_video_record(by_key[key], item)

    videos = sorted(
        [by_key[k] for k in ordered_keys],
        key=lambda v: str(v.get("published_at") or ""),
    )

    archived_union: list[Any] = []
    for src_doc in (base_safe, inc_safe):
        if isinstance(src_doc.get("archived_topics"), list):
            archived_union.extend(src_doc["archived_topics"])

    if len(videos) > max_videos:
        evicted = videos[:-max_videos]
        for ev in evicted:
            if ev.get("topic"):
                archived_union.append(ev["topic"])
        videos = videos[-max_videos:]
    if compact_after >= 0 and len(videos) > compact_after:
        cutoff = len(videos) - compact_after
        videos = [_compact_video_record(v) for v in videos[:cutoff]] + videos[cutoff:]

    merged["videos"] = videos

    if archived_union or "archived_topics" in merged:
        merged["archived_topics"] = _bounded_unique_list(archived_union, MAX_ARCHIVED_TOPICS)

    pruned_union: list[Any] = []
    for src_doc in (base_safe, inc_safe):
        if isinstance(src_doc.get("pruned_video_ids"), list):
            pruned_union.extend(src_doc["pruned_video_ids"])
    for v in videos:
        if is_terminal_video(v) and v.get("video_id"):
            pruned_union.append(v["video_id"])
    if pruned_union or "pruned_video_ids" in merged:
        merged["pruned_video_ids"] = _bounded_unique_list(pruned_union, MAX_PRUNED_IDS)

    return merged


def _entry_timestamp(entry: dict[str, Any]) -> str:
    for key in ("replied_at", "checked_at", "asked_at", "updated_at"):
        val = entry.get(key)
        if isinstance(val, str) and val.strip():
            return val.strip()
    return ""


def _parse_iso(ts: str) -> datetime | None:
    if not ts:
        return None
    try:
        dt = datetime.fromisoformat(ts.replace("Z", "+00:00"))
        return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
    except Exception:
        return None


def merge_replied_comments(
    base_doc: dict[str, Any],
    incoming_doc: dict[str, Any],
    *,
    max_replied_ids: int = MAX_REPLIED_IDS,
    max_question_ideas: int = MAX_QUESTION_IDEAS,
) -> dict[str, Any]:
    """Merge and bound two replied_comments.json documents."""
    base_safe = base_doc if isinstance(base_doc, dict) else {}
    inc_safe = incoming_doc if isinstance(incoming_doc, dict) else {}

    replied_map: dict[str, dict[str, Any]] = {}
    for src_doc in (base_safe, inc_safe):
        src_map = src_doc.get("replied_ids")
        if not isinstance(src_map, dict):
            continue
        for tid, raw in src_map.items():
            if not isinstance(tid, str) or not tid.strip() or not isinstance(raw, dict):
                continue
            prev = replied_map.get(tid)
            if prev is None:
                replied_map[tid] = dict(raw)
            else:
                prev_has_reply = bool(prev.get("reply_id") or prev.get("reply_text"))
                new_has_reply = bool(raw.get("reply_id") or raw.get("reply_text"))
                if new_has_reply and not prev_has_reply:
                    replied_map[tid] = dict(raw)
                elif prev_has_reply and not new_has_reply:
                    continue
                elif _entry_timestamp(raw) >= _entry_timestamp(prev):
                    replied_map[tid] = dict(raw)

    if len(replied_map) > max_replied_ids:
        ordered = sorted(
            replied_map.items(),
            key=lambda kv: _entry_timestamp(kv[1]),
        )
        replied_map = dict(ordered[-max_replied_ids:])

    ideas_by_tid: dict[str, dict[str, Any]] = {}
    ordered_ideas: list[dict[str, Any]] = []
    for src_doc in (base_safe, inc_safe):
        src_ideas = src_doc.get("question_ideas")
        if not isinstance(src_ideas, list):
            continue
        for q in src_ideas:
            if not isinstance(q, dict):
                continue
            tid = str(q.get("thread_id") or "").strip()
            if tid:
                if tid not in ideas_by_tid:
                    ideas_by_tid[tid] = dict(q)
                else:
                    merged_q = dict(ideas_by_tid[tid])
                    merged_q.update({k: v for k, v in q.items() if v is not None})
                    ideas_by_tid[tid] = merged_q
            else:
                ordered_ideas.append(dict(q))

    all_ideas = sorted(
        list(ideas_by_tid.values()) + ordered_ideas,
        key=lambda q: _entry_timestamp(q),
    )
    if len(all_ideas) > max_question_ideas:
        all_ideas = all_ideas[-max_question_ideas:]

    return {
        "replied_ids": replied_map,
        "question_ideas": all_ideas,
    }


def _git_relpath(path: Path) -> str:
    try:
        return path.resolve().relative_to(ROOT.resolve()).as_posix()
    except ValueError:
        return path.as_posix()


def _run_git(args: list[str], *, check: bool = False) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        ["git", *args],
        cwd=str(ROOT),
        capture_output=True,
        text=True,
        check=check,
        timeout=GIT_TIMEOUT_SEC,
    )


def safe_git_sync_state(
    state_path: Path,
    commit_msg: str,
    *,
    merge_fn: Callable[[dict[str, Any], dict[str, Any]], dict[str, Any]] | None = None,
    max_attempts: int = 5,
    branch: str = "main",
) -> bool:
    """Conflict-safe atomic merge + pull-rebase + push loop for JSON state files."""
    if not state_path.exists():
        return False

    rel = _git_relpath(state_path)
    merger = merge_fn or merge_histories
    tag = f"[state:{Path(rel).name}]"

    with file_lock(state_path):
        local_doc = load_json_safe(state_path, {})
        if not isinstance(local_doc, dict):
            print(f"{tag} warn: local state is not a JSON object; aborting sync.", flush=True)
            return False

    for attempt in range(max(1, max_attempts)):
        try:
            fetch = _run_git(["fetch", "origin", branch])
            if fetch.returncode != 0:
                print(f"{tag} fetch failed ({attempt + 1}/{max_attempts}): {fetch.stderr.strip()[:160]}", flush=True)
        except Exception as exc:
            print(f"{tag} fetch error ({attempt + 1}/{max_attempts}): {exc}", flush=True)

        remote_doc: dict[str, Any] = {}
        try:
            show = _run_git(["show", f"origin/{branch}:{rel}"])
            if show.returncode == 0 and show.stdout.strip():
                parsed = json.loads(show.stdout)
                if isinstance(parsed, dict):
                    remote_doc = parsed
        except Exception:
            remote_doc = {}

        merged = merger(remote_doc, local_doc)
        if remote_doc == merged:
            print(f"{tag} already synced with origin/{branch}; no commit needed.", flush=True)
            return True

        try:
            # Reset only our target state file before rebase so pull-rebase cannot conflict on it.
            _run_git(["checkout", "--", rel])
            pull = _run_git(["pull", "--rebase", "--autostash", "origin", branch])
            if pull.returncode != 0:
                _run_git(["rebase", "--abort"])
                print(
                    f"{tag} pull --rebase failed ({attempt + 1}/{max_attempts}): {pull.stderr.strip()[:160]}",
                    flush=True,
                )
                time.sleep(min(15.0, (2 ** attempt) + random.random()))
                continue

            with file_lock(state_path):
                # Re-merge against whatever landed during pull --rebase so concurrent commits are never clobbered.
                post_pull_doc = load_json_safe(state_path, {})
                if isinstance(post_pull_doc, dict) and post_pull_doc:
                    merged = merger(post_pull_doc, local_doc)
                atomic_write_json(state_path, merged)
            _run_git(["add", rel], check=True)
            diff = _run_git(["diff", "--cached", "--quiet", "--", rel])
            if diff.returncode == 0:
                print(f"{tag} no staged diff after merge; already synced.", flush=True)
                return True

            commit = _run_git(["commit", "-m", commit_msg])
            if commit.returncode != 0:
                print(f"{tag} commit failed ({attempt + 1}/{max_attempts}): {commit.stderr.strip()[:160]}", flush=True)
                time.sleep(min(15.0, (2 ** attempt) + random.random()))
                continue

            push = _run_git(["push", "origin", f"HEAD:{branch}"])
            if push.returncode == 0:
                print(f"{tag} cleanly merged & pushed {rel}.", flush=True)
                return True
            print(f"{tag} push rejected ({attempt + 1}/{max_attempts}): {push.stderr.strip()[:160]}", flush=True)
            # Undo the unpushed commit we just created so the next retry rebases cleanly without stacking/conflicting commits.
            _run_git(["reset", "--mixed", "HEAD~1"])
        except Exception as exc:
            print(f"{tag} sync error ({attempt + 1}/{max_attempts}): {exc}", flush=True)

        time.sleep(min(15.0, (2 ** attempt) + random.random()))

    # Restore merged local doc atomically so workspace state is never lost on push exhaustion.
    try:
        with file_lock(state_path):
            atomic_write_json(state_path, merged)
    except Exception:
        pass
    print(f"{tag} warn: could not push {rel} after {max_attempts} attempts.", flush=True)
    return False


def safe_git_sync_history(commit_msg: str, *, max_attempts: int = 5) -> bool:
    """Conflict-safe history.json merge & push helper."""
    return safe_git_sync_state(
        HISTORY_PATH,
        commit_msg,
        merge_fn=merge_histories,
        max_attempts=max_attempts,
    )


def main() -> None:
    ap = argparse.ArgumentParser(description="Conflict-safe JSON state merger & Git push helper")
    ap.add_argument("--commit-message", default="chore: update analytics history [skip ci]")
    ap.add_argument("--state-file", default="data/history.json", help="Path to JSON state file relative to repo root")
    ap.add_argument("--max-attempts", type=int, default=5)
    args = ap.parse_args()

    target = Path(args.state_file)
    if not target.is_absolute():
        target = ROOT / target

    if target.name == "replied_comments.json":
        ok = safe_git_sync_state(
            target,
            args.commit_message,
            merge_fn=merge_replied_comments,
            max_attempts=args.max_attempts,
        )
    else:
        ok = safe_git_sync_state(
            target,
            args.commit_message,
            merge_fn=merge_histories,
            max_attempts=args.max_attempts,
        )
    if not ok:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
