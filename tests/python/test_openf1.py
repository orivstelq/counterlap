from datetime import timedelta
from email.utils import format_datetime
import json
from contextlib import redirect_stderr
from io import StringIO
from pathlib import Path
from socket import gaierror
from ssl import SSLCertVerificationError
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from fictional_openf1 import MEETING, NOW, SESSION, SESSION_ROW, at, cached, generated, records, row
from tools.openf1 import client, provider
from tools.openf1.__main__ import fetch, main
from tools.openf1.normalize import normalize


class Transport:
    def __init__(self, responses):
        self.responses = iter(responses)
        self.calls = []
        self.now = 0

    def wait(self, seconds):
        self.now += seconds

    def connect(self, host, timeout):
        test = self
        class Connection:
            sock = None

            def connect(self):
                if host != client.HOST or timeout != 10:
                    raise AssertionError("Unexpected transport configuration.")

            def request(self, method, path, headers):
                test.calls.append((test.now, method, path, headers))

            def close(self):
                pass

            def getresponse(self):
                reply = next(test.responses)
                if isinstance(reply, Exception):
                    raise reply
                status, header, payload = reply
                class Response:
                    def __init__(self):
                        self.status = status
                        self.payload = payload

                    def __enter__(self):
                        return self

                    def __exit__(self, *_):
                        pass

                    def getheader(self, name):
                        return header.get(name)

                    def read1(self, size):
                        first, self.payload = self.payload[:size], self.payload[size:]
                        return first
                return Response()
        return Connection()

    def adapter(self):
        return client.Client(clock=lambda: self.now, wait=self.wait, now=lambda: NOW, connect=self.connect)


def reply(payload=b"[]", code=200, **headers):
    return code, headers, payload


class CacheAndTransportTests(unittest.TestCase):
    def setUp(self):
        self.scratch = TemporaryDirectory()
        self.addCleanup(self.scratch.cleanup)
        patcher = patch.object(client, "LOCAL_ROOT", Path(self.scratch.name).resolve())
        patcher.start()
        self.addCleanup(patcher.stop)
        self.cache = client.Cache(SESSION)

    def test_cache_reuse_refresh_and_rate_limit(self):
        network = Transport([reply(b'[{"version":1}]'), reply(b'[{"version":2}]'), reply()])
        adapter = network.adapter()
        first, receipt = adapter.get(self.cache, "sessions")
        self.assertEqual(adapter.get(self.cache, "sessions"), (first, receipt))
        second, _ = adapter.get(self.cache, "sessions", refresh=True)
        self.assertEqual(second, [{"version": 2}])
        adapter.get(self.cache, "drivers")
        self.assertEqual([call[0] for call in network.calls], [0, 2.5, 5.0])
        self.assertEqual(len(list(Path(self.scratch.name).rglob("manifest.json"))), 2)
        self.assertEqual(receipt["query"], f"/v1/sessions?session_key={SESSION}")
        self.assertNotIn("Authorization", network.calls[0][3])

    def test_transient_timeouts_and_retry_after(self):
        network = Transport([TimeoutError(), reply(code=429, **{"Retry-After": "8"}), reply()])
        self.assertEqual(network.adapter().get(self.cache, "sessions")[0], [])
        self.assertEqual([call[0] for call in network.calls], [0, 2.5, 10.5])
        network = Transport([TimeoutError(), TimeoutError(), TimeoutError()])
        with self.assertRaisesRegex(client.ImportProblem, "after 3 attempts"):
            network.adapter().get(self.cache, "drivers")
        self.assertEqual(len(network.calls), 3)
        self.assertFalse(self.cache.exists("drivers", None))

    def test_progress_reports_safe_cache_bytes_dns_and_read_failures(self):
        payload = b'[{"message":"keep-response-private"}]'
        network = Transport([gaierror("hidden resolver info"), TimeoutError("hidden read info"), reply(payload)])
        adapter = network.adapter()
        messages = []
        adapter.progress = messages.append
        adapter.get(self.cache, "sessions")
        adapter.get(self.cache, "sessions")
        self.assertTrue(any("DNS resolution failed; retrying" in message for message in messages))
        self.assertTrue(any("read timeout (HTTP headers); retrying" in message for message in messages))
        self.assertIn(f"sessions: received {len(payload)} bytes.", messages)
        self.assertIn("sessions: cache hit (1 records).", messages)
        self.assertNotIn("private", " ".join(messages))
        self.assertNotIn("hidden", " ".join(messages))
        failure = Transport([SSLCertVerificationError("certificate internals")])
        with self.assertRaisesRegex(client.ImportProblem, "TLS certificate verification failed"):
            failure.adapter().get(self.cache, "drivers")
        self.assertEqual(len(failure.calls), 1)

    def test_cli_cancellation_leaves_completed_cache_reusable(self):
        self.cache.store("sessions", None, b"[]", NOW)
        output = StringIO()
        with patch("tools.openf1.__main__.fetch", side_effect=KeyboardInterrupt), redirect_stderr(output):
            self.assertEqual(main(["fetch", str(SESSION)]), 130)
        self.assertIn("Completed cache entries are reusable", output.getvalue())
        self.assertEqual(self.cache.read("sessions")[0], [])

    def test_terminal_http_errors_are_not_retried_and_redirects_are_refused(self):
        for status in (302, 401, 403, 404):
            network = Transport([reply(code=status)])
            with self.subTest(status=status), self.assertRaisesRegex(client.ImportProblem, str(status)):
                network.adapter().get(self.cache, "sessions")
            self.assertEqual(len(network.calls), 1)

    def test_retry_after_http_date_is_honored_without_unbounded_wait(self):
        retry = format_datetime(NOW + timedelta(seconds=10), usegmt=True)
        network = Transport([reply(code=429, **{"Retry-After": retry}), reply()])
        network.adapter().get(self.cache, "sessions")
        self.assertEqual([call[0] for call in network.calls], [0, 10])
        network = Transport([reply(code=429, **{"Retry-After": "121"})])
        with self.assertRaisesRegex(client.ImportProblem, "wait before retrying"):
            network.adapter().get(self.cache, "drivers")
        self.assertEqual(len(network.calls), 1)

    def test_malformed_and_oversized_responses_do_not_replace_cache(self):
        adapter = Transport([reply()]).adapter()
        adapter.get(self.cache, "sessions")
        for content in (b"malformed", b"{}", b"[1]", b"[{\"n\":1e999}]", b'[{"n":1,"n":2}]'):
            network = Transport([reply(content)])
            with self.assertRaisesRegex(client.ImportProblem, "expected|not valid"):
                network.adapter().get(self.cache, "sessions", refresh=True)
            self.assertEqual(len(network.calls), 1)
        network = Transport([reply(**{"Content-Length": str(client.MAX_RESPONSE + 1)})])
        with self.assertRaisesRegex(client.ImportProblem, "size limit"):
            network.adapter().get(self.cache, "sessions", refresh=True)
        self.assertEqual(self.cache.read("sessions")[0], [])

    def test_integrity_path_scope_and_refusal_to_follow_symbolic_links(self):
        self.cache.store("sessions", None, b"[]", NOW)
        entry = next(Path(self.scratch.name).rglob("manifest.json"))
        digest = json.loads(entry.read_bytes())["sha256"]
        entry.with_name(digest + ".json").write_bytes(b"[{}]")
        with self.assertRaisesRegex(client.ImportProblem, "response hash"):
            self.cache.read("sessions")
        with self.assertRaises(client.ImportProblem):
            client.local_path("..", "public")
        with self.assertRaises(client.ImportProblem):
            client.resource("location", SESSION)
        link = Path(self.scratch.name) / "link"
        link.symlink_to(Path(self.scratch.name) / "elsewhere", target_is_directory=True)
        with self.assertRaisesRegex(client.ImportProblem, "symbolic links"):
            client.local_path("link", "file")

    def test_fetch_blocks_details_for_live_or_unsupported_sessions(self):
        for update, now, expected in [
            ({}, provider.timestamp(SESSION_ROW["date_end"]) + timedelta(minutes=30), "live-access"),
            ({"session_type": "Qualifying"}, NOW, "completed Grand Prix"),
            ({"is_cancelled": True}, NOW, "cancelled"),
            ({"year": 2022}, NOW, "outside supported seasons"),
        ]:
            network = Transport([reply(client.json_bytes([SESSION_ROW | update]))])
            adapter = network.adapter()
            adapter.now = lambda: now
            with self.assertRaisesRegex(client.ImportProblem, expected):
                fetch(self.cache, [], True, adapter)
            self.assertEqual(len(network.calls), 1)

    def test_completed_fetch_requests_only_the_needed_endpoints_and_selected_driver(self):
        source = records()
        expected = [(name, None) for name in ("sessions", "drivers", "laps", "position", "stints", "pit", "session_result")]
        expected.append(("car_data", 41))
        network = Transport([reply(client.json_bytes(source[key])) for key in expected])
        fetch(self.cache, [41], False, network.adapter())
        self.assertEqual([call[2] for call in network.calls],
                         [client.resource(endpoint, SESSION, driver) for endpoint, driver in expected])
        self.assertEqual(len(normalize(self.cache, [41])["history"]["receipts"]), 8)


class NormalizationTests(unittest.TestCase):
    def test_provider_scope_and_conflicting_identifiers(self):
        malformed = records()
        malformed["drivers", None].append(row(41, full_name="A different driver"))
        with self.assertRaisesRegex(client.ImportProblem, "Conflicting records"):
            generated(malformed)
        malformed = records()
        malformed["laps", None][0]["meeting_key"] = MEETING + 1
        with self.assertRaisesRegex(client.ImportProblem, "conflicts"):
            generated(malformed)
        malformed = records()
        malformed["sessions", None].append(SESSION_ROW)
        with self.assertRaisesRegex(client.ImportProblem, "exactly one"):
            generated(malformed)

    def test_clock_timing_conflict_and_unavailable_geometry(self):
        self.assertEqual(provider.timestamp("2025-02-02T13:00:00+01:00").hour, 12)
        with self.assertRaises(client.ImportProblem):
            provider.timestamp("2025-02-02T12:00:00")
        session = json.loads(generated())
        self.assertIsNone(session["circuit"]["geometry"])
        self.assertEqual(session["positions"], [])
        self.assertEqual(session["durationMs"], 59_122)
        events = {event["id"]: event for event in session["events"]["entries"]}
        self.assertEqual(events["lap-start-41-1"]["timeMs"], 2000)
        self.assertEqual(events["lap-end-41-1"]["timeMs"], 14400)
        self.assertEqual(events["lap-end-41-1"]["durationMs"]["value"], 12400)
        self.assertEqual(events["lap-end-72-1"]["timeMs"], 15999)
        self.assertNotIn("lap-start-72-2", events)
        self.assertEqual(events["lap-end-72-2"]["timeMs"], 26000)
        self.assertEqual(events["lap-end-72-2"]["durationMs"]["value"], 12000)
        counts = {item["id"]: item["count"] for item in session["history"]["quality"]}
        self.assertEqual(counts["lap-overlapping-start"], 1)
        self.assertNotIn("unsupported-lap-endpoint", counts)

    def test_missing_conflicting_and_unordered_laps_stay_untimed(self):
        source = records()
        source["laps", None] += [
            row(41, lap_number=3, date_start=None, lap_duration=7),
            row(41, lap_number=4, date_start="invalid", lap_duration=7),
            row(41, lap_number=5, date_start=at("31"), lap_duration=None),
            row(41, lap_number=6, date_start=at("33"), lap_duration=0),
            row(41, lap_number=7, date_start=at("33"), lap_duration=9),
            row(41, lap_number=7, date_start=at("33"), lap_duration=10),
            row(41, lap_number=8, date_start=at("20"), lap_duration=1),
            row(41, lap_number=9, date_start=at("55"), lap_duration=10),
            row(41, lap_number=10, date_start="2025-02-02T11:59:50+00:00", lap_duration=1),
        ]
        session = json.loads(generated(source))
        counts = {item["id"]: item["count"] for item in session["history"]["quality"]}
        self.assertEqual(counts["unsupported-lap-endpoint"], 8)
        for reason in ("start-missing", "start-invalid", "duration-missing", "duration-invalid", "conflicting",
                       "order-conflict", "end-outside-clock", "start-outside-clock"):
            self.assertEqual(counts["lap-" + reason], 1)
        self.assertEqual(counts["lap-before-clock"], 1)
        self.assertEqual(sum(event["type"] == "lap-end" for event in session["events"]["entries"]), 4)

    def test_ranks_reports_and_sample_semantics(self):
        session = json.loads(generated())
        ranks = {event["id"]: event["standings"] for event in session["events"]["entries"] if event["type"] == "classification"}
        self.assertEqual([item["rank"]["value"] for item in ranks["rank-2000"]], [1, 2])
        self.assertEqual([item["rank"]["value"] for item in ranks["rank-5099"]], [None, 1])
        self.assertEqual([item["rank"]["value"] for item in ranks["rank-6099"]], [None, None])
        self.assertTrue(all(item["status"]["value"] is None for rank in ranks.values() for item in rank))
        self.assertFalse(any(event["type"].startswith("pit") for event in session["events"]["entries"]))
        reports = {r["kind"]: r for r in session["history"]["reports"]}
        self.assertIsNone(reports["final-result"]["sourceTimeUtc"])
        self.assertIn({"label": "Lane traversal (ms)", "value": "6250"}, reports["pit"]["details"])
        self.assertEqual([c["id"] for c in session["telemetry"]["channels"]], ["speed", "gear"])
        speed, gear = session["telemetry"]["series"][:2]
        self.assertEqual([s["value"]["value"] for s in speed["samples"]], [0, 20, None, 30, None])
        self.assertEqual(gear["samples"][0]["value"]["value"], 0)
        self.assertEqual(gear["samples"][-1]["value"]["value"], 5)
        self.assertTrue(any(gap["startMs"] == 2805 and gap["endMs"] == 4999 for gap in speed["coverage"]["gaps"]))

    def test_offline_cache_round_trip_is_deterministic_and_rejects_missing_cache(self):
        with TemporaryDirectory() as directory, patch.object(client, "LOCAL_ROOT", Path(directory).resolve()):
            cache = cached(records())
            with patch.object(client.Client, "get", side_effect=AssertionError("Network is forbidden")):
                first = client.json_bytes(normalize(cache, [41]))
                self.assertEqual(first, client.json_bytes(normalize(cache, [41])))
                self.assertEqual(first, generated())
                with self.assertRaisesRegex(client.ImportProblem, "cache entry missing"):
                    normalize(client.Cache(SESSION + 1), [])
        reversed_records = {key: list(reversed(value)) for key, value in records().items()}
        left, right = json.loads(generated()), json.loads(generated(reversed_records))
        for session in (left, right):
            for receipt in session["history"]["receipts"]:
                del receipt["responseSha256"]
        self.assertEqual(left, right)
