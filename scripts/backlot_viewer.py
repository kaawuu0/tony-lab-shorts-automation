"""Clean-room read-only local production QA viewer ("Backlot" pattern) for The Tony Lab.

Binds strictly to `127.0.0.1` with `Host` header validation to prevent DNS rebinding.
Auto-discovers production folders inside `work/`, `renders/`, and any optional `--dir`
and renders a live dark-mode dashboard with:
  - Script & caption lines (`script.json`)
  - Storyboard shots & anti-slideshow lint scores (`storyboard.json`)
  - Per-shot contact sheet preview (`review/all.jpg` / `*-sheet.jpg`)
  - Vision QA score & metadata (`vision_qa.json`, `*-meta.json`)
  - Inline MP4 video player with HTTP Range streaming
"""
from __future__ import annotations

import argparse
import json
import mimetypes
import re
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, unquote, urlparse

ROOT = Path(__file__).resolve().parent.parent


def _read_json(path: Path) -> dict[str, Any] | list[Any] | None:
    if not path.exists():
        return None
    try:
        return json.loads(path.read_text(encoding="utf-8-sig"))
    except Exception:
        return None


def discover_projects(scan_dirs: list[Path]) -> list[dict[str, Any]]:
    """Find run folders containing MP4, contact sheet, script, or storyboard artifacts."""
    items: list[dict[str, Any]] = []
    seen: set[Path] = set()
    for base in scan_dirs:
        if not base.exists():
            continue
        candidates = [base, *[p for p in base.rglob("*") if p.is_dir()]]
        for d in candidates:
            if d in seen or d.name in ("stage", "renders", "review"):
                continue
            mp4s = list(d.glob("*.mp4")) + list((d / "renders").glob("*.mp4") if (d / "renders").exists() else [])
            sheets = list(d.glob("*-sheet.jpg")) + ([d / "review" / "all.jpg"] if (d / "review" / "all.jpg").exists() else [])
            has_script = (d / "script.json").exists()
            has_sb = (d / "storyboard.json").exists()
            if not (mp4s or sheets or has_script or has_sb):
                continue
            seen.add(d)
            vqa = _read_json(d / "review" / "vision_qa.json")
            sb = _read_json(d / "storyboard.json")
            qa_score = vqa.get("qa_score") if isinstance(vqa, dict) else None
            sb_lint = sb.get("lint") if isinstance(sb, dict) else None
            meta_file = next(iter(d.glob("*-meta.json")), None)
            meta = _read_json(meta_file) if meta_file else None
            title = (meta.get("title") if isinstance(meta, dict) else None) or d.name
            items.append({
                "id": d.name,
                "path": str(d.resolve()),
                "title": str(title),
                "has_mp4": bool(mp4s),
                "mp4": str(mp4s[0].resolve()) if mp4s else "",
                "sheet": str(sheets[0].resolve()) if sheets else "",
                "qa_score": qa_score,
                "sb_verdict": (sb_lint or {}).get("verdict") if isinstance(sb_lint, dict) else None,
                "mtime": max((p.stat().st_mtime for p in [*mp4s, *sheets, d]), default=d.stat().st_mtime),
            })
    items.sort(key=lambda x: x["mtime"], reverse=True)
    return items


def load_project_detail(proj_dir: Path) -> dict[str, Any]:
    script = _read_json(proj_dir / "script.json")
    storyboard = _read_json(proj_dir / "storyboard.json")
    vision_qa = _read_json(proj_dir / "review" / "vision_qa.json")
    meta_file = next(iter(proj_dir.glob("*-meta.json")), None)
    meta = _read_json(meta_file) if meta_file else None
    mp4s = list(proj_dir.glob("*.mp4")) + list((proj_dir / "renders").glob("*.mp4") if (proj_dir / "renders").exists() else [])
    sheets = list(proj_dir.glob("*-sheet.jpg")) + ([proj_dir / "review" / "all.jpg"] if (proj_dir / "review" / "all.jpg").exists() else [])
    return {
        "id": proj_dir.name,
        "path": str(proj_dir.resolve()),
        "meta": meta,
        "script": script,
        "storyboard": storyboard,
        "vision_qa": vision_qa,
        "mp4_name": mp4s[0].name if mp4s else "",
        "mp4_path": str(mp4s[0].resolve()) if mp4s else "",
        "sheet_path": str(sheets[0].resolve()) if sheets else "",
    }


DASHBOARD_HTML = """<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>The Tony Lab — Local QA Board</title>
<style>
  :root { --bg:#09111F; --panel:#121E30; --card:#15253B; --border:#26384F; --cyan:#4FD1E8; --gold:#FFD43B; --red:#FF5D6C; --text:#F8FAFC; --muted:#96ACC5; }
  * { box-sizing:border-box; }
  body { margin:0; font-family:Inter,system-ui,sans-serif; background:var(--bg); color:var(--text); display:flex; min-height:100vh; }
  aside { width:310px; border-right:1px solid var(--border); background:#0C1626; padding:18px; overflow-y:auto; }
  main { flex:1; padding:24px; overflow-y:auto; }
  h1 { font-size:18px; margin:0 0 4px; color:var(--gold); letter-spacing:.03em; }
  .sub { font-size:12px; color:var(--muted); margin-bottom:16px; }
  .proj { padding:12px; border:1px solid var(--border); border-radius:10px; margin-bottom:10px; cursor:pointer; background:var(--panel); }
  .proj:hover,.proj.active { border-color:var(--cyan); background:var(--card); }
  .proj .t { font-weight:700; font-size:13px; margin-bottom:4px; word-break:break-word; }
  .badges { display:flex; gap:6px; flex-wrap:wrap; font-size:11px; }
  .b { padding:2px 7px; border-radius:999px; background:#1D324D; color:var(--cyan); font-weight:700; }
  .b.warn { color:var(--gold); } .b.bad { color:var(--red); }
  .grid { display:grid; grid-template-columns:1fr 1fr; gap:18px; }
  .card { background:var(--panel); border:1px solid var(--border); border-radius:12px; padding:16px; margin-bottom:18px; }
  .card h2 { font-size:13px; text-transform:uppercase; letter-spacing:.08em; color:var(--cyan); margin:0 0 12px; }
  video, img.sheet { width:100%; border-radius:8px; background:#000; display:block; }
  .line { padding:6px 0; border-bottom:1px solid rgba(38,56,79,.5); font-size:13px; }
  .line b { color:var(--gold); margin-right:6px; }
  .shot { padding:8px; border:1px solid var(--border); border-radius:8px; margin-bottom:8px; background:var(--card); font-size:12px; }
  @media (max-width:980px){ body{flex-direction:column;} aside{width:100%;border-right:none;border-bottom:1px solid var(--border);} .grid{grid-template-columns:1fr;} }
</style></head>
<body>
<aside>
  <h1>THE TONY LAB</h1>
  <div class="sub">Local Backlot QA Board (read-only)</div>
  <div id="list">Loading runs…</div>
</aside>
<main id="detail"><div class="card">Select a production run on the left.</div></main>
<script>
let activeId = '';
function esc(s){ return String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
async function loadList(){
  const r = await fetch('/api/projects'); const list = await r.json();
  const el = document.getElementById('list');
  if (!list.length){ el.innerHTML = '<div class="sub">No renders or work runs found yet.</div>'; return; }
  el.innerHTML = list.map(p => {
    const qaCls = p.qa_score == null ? '' : (p.qa_score >= 8 ? '' : p.qa_score >= 6 ? 'warn' : 'bad');
    return `<div class="proj ${p.id===activeId?'active':''}" onclick="openProj('${esc(p.id)}')">
      <div class="t">${esc(p.title)}</div>
      <div class="badges">
        ${p.has_mp4 ? '<span class="b">MP4</span>' : ''}
        ${p.sheet ? '<span class="b">SHEET</span>' : ''}
        ${p.qa_score != null ? `<span class="b ${qaCls}">QA ${esc(p.qa_score)}/10</span>` : ''}
        ${p.sb_verdict ? `<span class="b">SB ${esc(p.sb_verdict)}</span>` : ''}
      </div></div>`;
  }).join('');
  if (!activeId && list[0]) openProj(list[0].id);
}
async function openProj(id){
  activeId = id;
  const r = await fetch('/api/project?id=' + encodeURIComponent(id));
  const d = await r.json();
  const shots = (d.storyboard && d.storyboard.shots) || [];
  const lint = (d.storyboard && d.storyboard.lint) || null;
  const lines = (d.script && d.script.lines) || [];
  const qa = d.vision_qa || null;
  document.getElementById('detail').innerHTML = `
    <div class="card">
      <h2>${esc((d.meta && d.meta.title) || d.id)}</h2>
      <div class="sub">${esc(d.path)}</div>
      <div class="badges">
        ${qa ? `<span class="b ${qa.qa_score>=8?'':qa.qa_score>=6?'warn':'bad'}">Vision QA: ${esc(qa.qa_score)}/10 (${qa.qa_ok?'PASS':'REVIEW'})</span>` : ''}
        ${lint ? `<span class="b ${lint.verdict==='strong'||lint.verdict==='acceptable'?'':'warn'}">Storyboard: ${esc(lint.verdict)} (${esc(lint.score)}/5)</span>` : ''}
      </div>
    </div>
    <div class="grid">
      <div class="card"><h2>Final Render</h2>${d.mp4_path ? `<video controls src="/media?file=${encodeURIComponent(d.mp4_path)}"></video>` : '<div class="sub">No MP4 found.</div>'}</div>
      <div class="card"><h2>Contact Sheet</h2>${d.sheet_path ? `<a target="_blank" href="/media?file=${encodeURIComponent(d.sheet_path)}"><img class="sheet" src="/media?file=${encodeURIComponent(d.sheet_path)}"></a>` : '<div class="sub">No contact sheet found.</div>'}</div>
    </div>
    <div class="grid">
      <div class="card"><h2>Script (${lines.length} lines)</h2>${lines.map((l,i)=>`<div class="line"><b>L${i}</b>${esc(l.text)}</div>`).join('') || '<div class="sub">No script.json</div>'}</div>
      <div class="card"><h2>Storyboard (${shots.length} shots)</h2>${shots.map((s,i)=>`<div class="shot"><b>S${String(i+1).padStart(2,'0')}</b> · ${esc(s.environment)} · ${esc(s.focal_layout||'')}<div class="sub">${esc(s.literal_visual||'')}</div></div>`).join('') || '<div class="sub">No storyboard.json</div>'}</div>
    </div>`;
  loadListQuiet();
}
async function loadListQuiet(){
  const r = await fetch('/api/projects'); const list = await r.json();
  document.querySelectorAll('.proj').forEach((n,i)=>{ if(list[i]) n.classList.toggle('active', list[i].id===activeId); });
}
loadList();
setInterval(loadListQuiet, 8000);
</script></body></html>"""


def _allowed_path(target: Path, allowed_roots: list[Path]) -> bool:
    try:
        res = target.resolve()
        return any(res == root.resolve() or root.resolve() in res.parents for root in allowed_roots)
    except Exception:
        return False


def make_handler(scan_dirs: list[Path], port: int):
    allowed_hosts = {f"127.0.0.1:{port}", f"localhost:{port}", "127.0.0.1", "localhost"}

    class BacklotHandler(BaseHTTPRequestHandler):
        def log_message(self, fmt: str, *args: Any) -> None:
            return

        def _check_host(self) -> bool:
            host = (self.headers.get("Host") or "").strip().lower()
            if host and host not in allowed_hosts:
                self.send_error(HTTPStatus.BAD_REQUEST, "Invalid Host header")
                return False
            return True

        def _send_json(self, obj: Any) -> None:
            raw = json.dumps(obj).encode("utf-8")
            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)

        def _send_file(self, fpath: Path) -> None:
            size = fpath.stat().st_size
            ctype = mimetypes.guess_type(fpath.name)[0] or "application/octet-stream"
            rng = self.headers.get("Range")
            if rng:
                m = re.match(r"bytes=(\d*)-(\d*)", rng)
                if m:
                    start = int(m.group(1)) if m.group(1) else 0
                    end = int(m.group(2)) if m.group(2) else size - 1
                    end = min(end, size - 1)
                    if start <= end:
                        length = end - start + 1
                        self.send_response(HTTPStatus.PARTIAL_CONTENT)
                        self.send_header("Content-Type", ctype)
                        self.send_header("Accept-Ranges", "bytes")
                        self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
                        self.send_header("Content-Length", str(length))
                        self.end_headers()
                        with fpath.open("rb") as f:
                            f.seek(start)
                            self.wfile.write(f.read(length))
                        return
            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", ctype)
            self.send_header("Accept-Ranges", "bytes")
            self.send_header("Content-Length", str(size))
            self.end_headers()
            with fpath.open("rb") as f:
                while chunk := f.read(65536):
                    self.wfile.write(chunk)

        def do_GET(self) -> None:
            if not self._check_host():
                return
            parsed = urlparse(self.path)
            if parsed.path in ("/", "/index.html"):
                body = DASHBOARD_HTML.encode("utf-8")
                self.send_response(HTTPStatus.OK)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
                return
            if parsed.path == "/api/projects":
                self._send_json(discover_projects(scan_dirs))
                return
            if parsed.path == "/api/project":
                pid = (parse_qs(parsed.query).get("id") or [""])[0]
                match = next((p for p in discover_projects(scan_dirs) if p["id"] == pid), None)
                if not match:
                    self.send_error(HTTPStatus.NOT_FOUND, "Project not found")
                    return
                self._send_json(load_project_detail(Path(match["path"])))
                return
            if parsed.path == "/media":
                raw_file = unquote((parse_qs(parsed.query).get("file") or [""])[0])
                fpath = Path(raw_file)
                if not raw_file or not _allowed_path(fpath, scan_dirs) or not fpath.is_file():
                    self.send_error(HTTPStatus.NOT_FOUND, "Media not found")
                    return
                self._send_file(fpath)
                return
            self.send_error(HTTPStatus.NOT_FOUND, "Not found")

    return BacklotHandler


def main() -> None:
    ap = argparse.ArgumentParser(description="Read-only local Backlot QA viewer for The Tony Lab")
    ap.add_argument("--port", type=int, default=4755)
    ap.add_argument("--dir", action="append", default=[], help="Extra artifact directories to scan")
    ap.add_argument("--list", action="store_true", help="Print discovered runs as JSON and exit")
    args = ap.parse_args()

    scan_dirs = [ROOT / "work", ROOT / "renders", *[Path(d) for d in args.dir]]
    if args.list:
        print(json.dumps(discover_projects(scan_dirs), indent=2))
        return
    srv = ThreadingHTTPServer(("127.0.0.1", args.port), make_handler(scan_dirs, args.port))
    print(f"[backlot-viewer] serving http://127.0.0.1:{args.port} (Ctrl+C to stop)", flush=True)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        srv.server_close()


if __name__ == "__main__":
    main()
