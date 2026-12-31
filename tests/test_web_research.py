"""Unit & integration tests for zero-API-key web research, YouTube VTT transcripts, and pipeline grounding."""
from __future__ import annotations

import json
import subprocess
import sys
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))

import long_pipeline
import pipeline
import reference_analyzer
import web_research


class _FakeResp:
    def __init__(self, body: bytes, headers: dict[str, str] | None = None) -> None:
        self._body = body
        self._pos = 0
        self.headers = headers or {}

    def __enter__(self) -> "_FakeResp":
        return self

    def __exit__(self, *args: object) -> bool:
        return False

    def read(self, n: int = -1) -> bytes:
        if n is None or n < 0:
            out = self._body[self._pos :]
            self._pos = len(self._body)
            return out
        out = self._body[self._pos : self._pos + n]
        self._pos += len(out)
        return out


class TestWebResearchHardening(unittest.TestCase):
    def test_validate_public_http_url_blocks_ssrf_and_control_chars(self) -> None:
        self.assertEqual(
            web_research.validate_public_http_url("https://science.nasa.gov/mission/hubble"),
            "https://science.nasa.gov/mission/hubble",
        )
        for bad in (
            "",
            "file:///etc/passwd",
            "ftp://example.com/a",
            "http://localhost:8080/admin",
            "http://127.0.0.1/secret",
            "http://169.254.169.254/latest/meta-data/",
            "http://10.0.0.1/internal",
            "http://myhost.internal/api",
            "https://example.com/a\r\nInjected: 1",
        ):
            with self.assertRaises(ValueError, msg=f"Should block URL {bad!r}"):
                web_research.validate_public_http_url(bad)

    def test_fetch_rss_trend_items_parses_rss_and_atom_with_urls(self) -> None:
        rss_xml = b"""<?xml version="1.0" encoding="UTF-8"?>
        <rss version="2.0"><channel>
          <item>
            <title>Deep Ocean Squids Glow &amp; Hunt in Pitch Black</title>
            <link>https://www.sciencedaily.com/releases/2026/squid.htm</link>
            <description>&lt;p&gt;Bioluminescent organs produce cold chemical light.&lt;/p&gt;</description>
          </item>
          <item>
            <title>Internal SSRF Link Test</title>
            <link>http://127.0.0.1/private</link>
            <description>Should still sanitize link to empty string.</description>
          </item>
        </channel></rss>"""
        atom_xml = b"""<?xml version="1.0" encoding="UTF-8"?>
        <feed xmlns="http://www.w3.org/2005/Atom">
          <entry>
            <title>NASA Webb Spots Methane Plume</title>
            <link href="https://www.nasa.gov/webb/methane" />
            <summary>Infrared spectrum reveals cold atmospheric jets.</summary>
          </entry>
        </feed>"""

        def _fake_get(url: str, **kwargs: object) -> bytes:
            return rss_xml if "rss" in url else atom_xml

        with mock.patch.object(web_research, "_http_get_bytes", side_effect=_fake_get):
            items = web_research.fetch_rss_trend_items(
                per_feed=2,
                feeds=(("ScienceDaily", "https://example.com/rss"), ("NASA", "https://example.com/atom")),
            )

        self.assertEqual(len(items), 3)
        self.assertEqual(items[0]["url"], "https://www.sciencedaily.com/releases/2026/squid.htm")
        self.assertIn("cold chemical light", items[0]["summary"])
        self.assertEqual(items[1]["url"], "")
        self.assertEqual(items[2]["url"], "https://www.nasa.gov/webb/methane")
        headlines = web_research.format_rss_headlines(items)
        self.assertEqual(headlines[0], "[ScienceDaily] Deep Ocean Squids Glow & Hunt in Pitch Black")

    def test_jina_reader_and_antibot_filtering(self) -> None:
        clean_md = (
            "Title: Why Your Pupils Dilate Under Stress\n"
            "URL Source: https://example.org/pupils\n"
            "Markdown Content:\n"
            "When adrenaline spikes, the iris dilator muscle contracts within two hundred milliseconds, letting up to four times more light reach the retina."
        ).encode("utf-8")
        captcha_md = (
            "Title: Just a moment...\n"
            "Warning: Target URL returned error 403: Forbidden requiring captcha\n"
            "Markdown Content:\nAttention Required! | Cloudflare /cdn-cgi/challenge-platform/"
        ).encode("utf-8")

        with mock.patch.object(web_research, "_http_get_bytes", return_value=clean_md):
            res = web_research.read_via_jina("https://example.org/pupils")
        self.assertIsNotNone(res)
        assert res is not None
        self.assertEqual(res["title"], "Why Your Pupils Dilate Under Stress")
        self.assertIn("two hundred milliseconds", res["excerpt"])

        with mock.patch.object(web_research, "_http_get_bytes", return_value=captcha_md):
            blocked = web_research.read_via_jina("https://example.org/blocked")
        self.assertIsNone(blocked)

    def test_exa_mcp_wikipedia_and_research_topic_facts(self) -> None:
        exa_sse = (
            "event: message\n"
            "data: " + json.dumps({
                "jsonrpc": "2.0",
                "id": 1,
                "result": {
                    "content": [{
                        "type": "text",
                        "text": (
                            "Title: Blue field entoptic phenomenon\n"
                            "URL: https://eyewiki.aao.org/Blue_field\n"
                            "Author: AAO\n\n"
                            "Text:\n"
                            "Tiny bright dots racing in curved paths are white blood cells squeezing through macular capillaries in front of photoreceptors.\n"
                        ),
                    }]
                },
            })
        ).encode("utf-8")
        wiki_open = json.dumps(["blue field", ["Blue field entoptic phenomenon"]]).encode("utf-8")
        wiki_sum = json.dumps({
            "type": "standard",
            "title": "Blue field entoptic phenomenon",
            "extract": "Leukocytes do not absorb short-wavelength blue light like red blood cells do, creating brief moving bright gaps along retinal vessels.",
            "content_urls": {"desktop": {"page": "https://en.wikipedia.org/wiki/Blue_field_entoptic_phenomenon"}},
        }).encode("utf-8")

        with mock.patch("urllib.request.urlopen", return_value=_FakeResp(exa_sse)):
            exa_hits = web_research.search_exa_web("blue field entoptic phenomenon", limit=2)
        self.assertEqual(len(exa_hits), 1)
        self.assertIn("macular capillaries", exa_hits[0]["excerpt"])

        with (
            mock.patch.object(web_research, "read_via_jina", return_value=None),
            mock.patch.object(web_research, "search_exa_web", return_value=[]),
            mock.patch.object(web_research, "_http_get_bytes", side_effect=[wiki_open, wiki_sum]),
        ):
            brief = web_research.research_topic_facts("Why do you see bright dots in a blue sky?")
        self.assertIn("Leukocytes do not absorb", brief["facts_text"])
        self.assertEqual(brief["sources"][0]["source"], "wikipedia")

        # Offline safety: total failures degrade cleanly without exceptions
        with (
            mock.patch.object(web_research, "read_via_jina", return_value=None),
            mock.patch.object(web_research, "search_exa_web", return_value=[]),
            mock.patch.object(web_research, "fetch_wikipedia_summary", return_value=None),
        ):
            empty = web_research.research_topic_facts("Anything offline")
        self.assertEqual(empty["facts_text"], "")
        self.assertEqual(empty["sources"], [])

    def test_vtt_to_text_subtitle_selection_and_ytdlp_fallback(self) -> None:
        vtt_sample = (
            "WEBVTT\n"
            "Kind: captions\n"
            "Language: en\n\n"
            "NOTE skip this comment\n\n"
            "00:00:00.000 --> 00:00:01.800\n"
            "<c>Your</c> pupils shrink in milliseconds.\n\n"
            "00:00:01.800 --> 00:00:03.200\n"
            "Your pupils shrink in milliseconds.\n\n"
            "00:00:03.200 --> 00:00:04.500\n"
            "Your pupils shrink in milliseconds. And optic nerve signals spike!\n"
        )
        txt = web_research.vtt_to_text(vtt_sample)
        self.assertEqual(txt, "Your pupils shrink in milliseconds. And optic nerve signals spike!")

        info = {
            "subtitles": {"en": [{"url": "https://example.com/manual.vtt"}]},
            "automatic_captions": {
                "es": [{"url": "https://example.com/auto?tlang=es"}],
                "en": [{"url": "https://example.com/auto_en.vtt"}],
            },
        }
        self.assertEqual(web_research._pick_subtitle_track(info), ("en", False))
        auto_only = {
            "subtitles": {},
            "automatic_captions": {
                "es": [{"url": "https://example.com/auto?tlang=es"}],
                "en-orig": [{"url": "https://example.com/auto_orig.vtt"}],
            },
        }
        self.assertEqual(web_research._pick_subtitle_track(auto_only), ("en-orig", True))

        def _fake_subproc(cmd: list[str], **kwargs: object) -> subprocess.CompletedProcess[str]:
            if "-J" in cmd:
                return subprocess.CompletedProcess(cmd, 0, json.dumps(auto_only), "")
            cwd = Path(str(kwargs["cwd"]))
            (cwd / "dQw4w9WgXcQ.vtt").write_text(vtt_sample, encoding="utf-8")
            return subprocess.CompletedProcess(cmd, 0, "ok", "")

        with (
            mock.patch.dict(sys.modules, {"youtube_transcript_api": None}),
            mock.patch.object(web_research, "ytdlp_base_argv", return_value=["yt-dlp", "--no-warnings"]),
            mock.patch("subprocess.run", side_effect=_fake_subproc),
        ):
            fetched = reference_analyzer._try_fetch_transcript("https://www.youtube.com/shorts/dQw4w9WgXcQ")
        self.assertIn("optic nerve signals spike", fetched)

    def test_scout_youtube_shorts_filters_long_videos(self) -> None:
        lines = "\n".join([
            json.dumps({"id": "short1", "title": "Why You Hear Your Heartbeat In Silence", "channel": "LabOne", "duration": 42, "view_count": 950000}),
            json.dumps({"id": "long1", "title": "2 Hour Documentary On Sleep", "channel": "DocTwo", "duration": 7200, "view_count": 500000}),
            json.dumps({"id": "short2", "title": "What Happens When You Hold Your Breath", "channel": "SciThree", "duration": 58, "view_count": 410000}),
        ])
        with (
            mock.patch.object(web_research, "ytdlp_base_argv", return_value=["yt-dlp"]),
            mock.patch("subprocess.run", return_value=subprocess.CompletedProcess(["yt-dlp"], 0, lines, "")),
        ):
            shorts = web_research.scout_youtube_shorts("body science shorts", limit=5, max_duration_sec=75)
        self.assertEqual([s["id"] for s in shorts], ["short1", "short2"])
        self.assertEqual(shorts[0]["url"], "https://www.youtube.com/watch?v=short1")

    def test_pipeline_discover_and_write_script_fact_grounding(self) -> None:
        sample_rss = [{
            "source": "NASA",
            "title": "Why Solar Flares Can Knock Out Earth Power Grids",
            "url": "https://www.nasa.gov/solar-flare-power-grid",
            "summary": "Coronal mass ejections induce geomagnetically induced currents.",
        }]
        self.assertEqual(
            pipeline._match_rss_source_urls("What Happens If a Solar Flare Hits Power Grids", sample_rss),
            ["https://www.nasa.gov/solar-flare-power-grid"],
        )

        captured_prompts: list[str] = []
        valid_script = {
            "voice": "0.75*am_onyx+0.25*am_echo",
            "speed": 1.04,
            "lead": 0.08,
            "outro": 0.22,
            "gap": 0.14,
            "music": "tension",
            "lines": [
                {"text": "A solar storm can melt transformer coils.", "caps": "A *SOLAR | STORM CAN | !MELT COILS"},
                {"text": "Three hundred tons of plasma race fast.", "caps": "THREE HUNDRED | TONS OF | ~PLASMA RACE"},
            ],
        }

        def _fake_gem(prompt: str, **kwargs: object) -> str:
            captured_prompts.append(prompt)
            if "Write 5 distinct" in prompt:
                return json.dumps(["Your power grid fails during solar storms."])
            return json.dumps(valid_script)

        def _fake_nv(prompt: str, **kwargs: object) -> str:
            captured_prompts.append(prompt)
            return json.dumps(valid_script)

        with (
            mock.patch.object(
                pipeline,
                "research_topic_facts",
                return_value={
                    "topic": "Solar Flares",
                    "facts_text": "- [NASA Solar Grid Brief] (https://www.nasa.gov/solar-flare-power-grid): Geomagnetic storms induce DC currents inside high-voltage step-up transformers.",
                    "sources": [{"source": "jina", "title": "NASA Solar Grid Brief", "url": "https://www.nasa.gov/solar-flare-power-grid", "excerpt": "Geomagnetic storms induce DC currents."}],
                },
            ),
            mock.patch.object(pipeline, "call_gemini", side_effect=_fake_gem),
            mock.patch.object(pipeline, "call_nvidia", side_effect=_fake_nv),
        ):
            script_out = pipeline.write_script({
                "topic": "Why Solar Flares Can Knock Out Earth Power Grids",
                "style": "deep-dive",
                "music_mood": "tension",
                "source_urls": ["https://www.nasa.gov/solar-flare-power-grid"],
                "sources": ["NASA"],
            })

        self.assertTrue(any("VERIFIED FACTUAL BRIEF" in p for p in captured_prompts))
        self.assertTrue(any("Geomagnetic storms induce DC currents" in p for p in captured_prompts))
        self.assertTrue(any("nasa.gov/solar-flare-power-grid" in s for s in script_out.get("sources", [])))

        # Verify long_pipeline attaches RSS seed URLs onto chapters cleanly
        fake_ep = {
            "episode_topic": "Why Solar Flares Knock Out Power Grids",
            "youtube_title": "Solar Flares vs Power Grids",
            "thumbnail_hook": "GRID MELTDOWN",
            "thumbnail_prop": "earth",
            "thumbnail_mood": "shocked",
            "music_mood": "tension",
            "summary": "Summary",
            "sources": ["NASA"],
            "chapters": [{
                "chapter_title": "Magnetic Shockwave",
                "style": "deep-dive",
                "topic": "How Solar Flares Hit Power Grids",
                "hook_question": "What hits Earth first?",
                "key_twist": "Current melts coils.",
                "visual_anchor": "Earth shield",
                "music_mood": "tension",
            }],
        }
        with (
            mock.patch.object(long_pipeline, "_fetch_live_science_trends", return_value=["[NASA] Why Solar Flares Can Knock Out Earth Power Grids"]),
            mock.patch.object(pipeline, "_LAST_RSS_ITEMS", sample_rss),
            mock.patch.object(long_pipeline, "call_gemini", return_value=json.dumps(fake_ep)),
            mock.patch.object(long_pipeline, "call_nvidia", return_value=json.dumps(fake_ep)),
        ):
            ep = long_pipeline.discover_long_episode({"videos": [], "archived_topics": []}, num_chapters=1)
        self.assertEqual(
            ep["chapters"][0].get("source_urls"),
            ["https://www.nasa.gov/solar-flare-power-grid"],
        )


if __name__ == "__main__":
    unittest.main()
