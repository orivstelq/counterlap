"""Bounded, unauthenticated transport and an integrity-checked local cache."""
from datetime import UTC, datetime
from email.utils import parsedate_to_datetime
from hashlib import sha256
from http.client import HTTPException, HTTPSConnection
import json
from math import isfinite
import os
from pathlib import Path
from socket import gaierror
from ssl import SSLError, SSLCertVerificationError
from tempfile import NamedTemporaryFile
from time import monotonic, sleep
from urllib.parse import urlencode

VERSION = "1.1.0"
HOST = "api.openf1.org"
MAX_RESPONSE = 24 * 1024 * 1024
ENDPOINTS = ("sessions", "drivers", "laps", "position", "stints", "pit", "session_result", "car_data")
ROOT = Path(__file__).resolve().parents[2]
LOCAL_ROOT = ROOT / "data/local/openf1"


class ImportProblem(Exception):
    """A reportable import failure containing no raw response contents."""


class TransportProblem(Exception):
    """A sanitized transient failure, classified by transport phase."""


def utc_now():
    return datetime.now(UTC)


def numeric_id(value, name="session key"):
    if type(value) is not int or not 1 <= value <= 999_999_999:
        raise ImportProblem(f"Expected a positive numeric {name}.")
    return value


def resource(endpoint, session, driver=None):
    if endpoint not in ENDPOINTS or (endpoint == "car_data") != (driver is not None):
        raise ImportProblem("Invalid endpoint or driver scope.")
    query = {"session_key": numeric_id(session)}
    if driver is not None:
        query["driver_number"] = numeric_id(driver, "driver number")
    return f"/v1/{endpoint}?{urlencode(query)}"


def json_bytes(value):
    return (json.dumps(value, ensure_ascii=False, allow_nan=False, sort_keys=True,
                       separators=(",", ":")) + "\n").encode()


def decode(payload, endpoint):
    def invalid_constant(_value):
        raise ValueError("Nonfinite JSON number")

    def object_fields(items):
        result = dict(items)
        if len(result) != len(items):
            raise ValueError("Duplicate JSON field")
        return result

    def finite_float(value):
        number = float(value)
        if not isfinite(number):
            return invalid_constant(value)
        return number

    try:
        value = json.loads(payload, parse_constant=invalid_constant, parse_float=finite_float, object_pairs_hook=object_fields)
    except (ValueError, RecursionError) as error:
        raise ImportProblem(f"{endpoint}: response is not valid JSON.") from error
    if not isinstance(value, list) or any(not isinstance(row, dict) for row in value):
        raise ImportProblem(f"{endpoint}: expected a JSON array of records.")
    return value


def local_path(*parts):
    path = LOCAL_ROOT.joinpath(*parts)
    if not path.is_relative_to(LOCAL_ROOT) or path.resolve() != path:
        raise ImportProblem("Local output must stay in data/local/openf1 without symbolic links.")
    return path


def atomic_write(path, payload):
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = None
    try:
        with NamedTemporaryFile(dir=path.parent, delete=False) as stream:
            temporary = Path(stream.name)
            stream.write(payload)
        os.replace(temporary, path)
    finally:
        if temporary is not None:
            temporary.unlink(missing_ok=True)


def read_limited(path, size):
    with path.open("rb") as stream:
        payload = stream.read(size + 1)
    if len(payload) > size:
        raise ImportProblem("Cached response exceeds its size limit.")
    return payload


class Cache:
    def __init__(self, session):
        self.session = numeric_id(session)

    def _path(self, query, filename):
        return local_path(str(self.session), "raw", sha256(query.encode()).hexdigest(), filename)

    def read(self, endpoint, driver=None):
        query = resource(endpoint, self.session, driver)
        try:
            receipt = json.loads(read_limited(self._path(query, "manifest.json"), 8192))
            if not isinstance(receipt, dict):
                raise ValueError
            digest = receipt["sha256"]
            if (receipt["endpoint"] != endpoint or receipt["query"] != query
                    or type(digest) is not str or len(digest) != 64
                    or any(c not in "0123456789abcdef" for c in digest)):
                raise ValueError
            payload = read_limited(self._path(query, digest + ".json"), MAX_RESPONSE)
            if sha256(payload).hexdigest() != digest:
                raise ValueError
        except FileNotFoundError as error:
            raise ImportProblem(f"{endpoint}: cache entry missing. Run fetch first.") from error
        except (KeyError, ValueError) as error:
            raise ImportProblem(f"{endpoint}: invalid cache manifest or response hash.") from error
        return decode(payload, endpoint), receipt

    def exists(self, endpoint, driver):
        return self._path(resource(endpoint, self.session, driver), "manifest.json").is_file()

    def store(self, endpoint, driver, payload, now):
        query = resource(endpoint, self.session, driver)
        if len(payload) > MAX_RESPONSE:
            raise ImportProblem(f"{endpoint}: response exceeds its size limit.")
        rows = decode(payload, endpoint)
        digest = sha256(payload).hexdigest()
        receipt = dict(endpoint=endpoint, query=query, retrievedAtUtc=now.isoformat(), sha256=digest, adapterVersion=VERSION)
        atomic_write(self._path(query, digest + ".json"), payload)
        atomic_write(self._path(query, "manifest.json"), json_bytes(receipt))
        return rows, receipt


class Client:
    def __init__(self, *, clock=monotonic, wait=sleep, now=utc_now, connect=HTTPSConnection, progress=None):
        self.clock, self.wait, self.now, self.connect = clock, wait, now, connect
        self.next_request = 0
        self.progress = progress or (lambda _message: None)

    def _request(self, path, label):
        delay = self.next_request - self.clock()
        if delay > 0:
            self.wait(delay)
        self.next_request = self.clock() + 2.5
        deadline = self.clock() + 90
        connection = self.connect(HOST, timeout=10)
        phase = "connection"
        try:
            connection.connect()
            socket = connection.sock
            phase = "HTTP headers"
            connection.request("GET", path, headers={"Accept": "application/json", "User-Agent": "Counterlap historical adapter/1"})
            with connection.getresponse() as response:
                status = response.status
                if status != 200:
                    return status, response.getheader("Retry-After"), b""
                length = response.getheader("Content-Length")
                if length and (not length.isdecimal() or int(length) > MAX_RESPONSE):
                    raise ImportProblem("Response exceeds its size limit or has an invalid length.")
                phase = "response body"
                payload = bytearray()
                next_bytes = 512 * 1024
                total = f" of {length}" if length else ""
                while True:
                    remaining = deadline - self.clock()
                    if remaining <= 0:
                        raise TimeoutError
                    if socket:
                        socket.settimeout(min(10, remaining))
                    chunk = response.read1(min(65536, MAX_RESPONSE + 1 - len(payload)))
                    if not chunk:
                        if length and len(payload) != int(length):
                            raise ConnectionError
                        self.progress(f"{label}: received {len(payload)}{total} bytes.")
                        return status, None, bytes(payload)
                    payload.extend(chunk)
                    if len(payload) > MAX_RESPONSE:
                        raise ImportProblem("Response exceeds its size limit.")
                    if len(payload) >= next_bytes:
                        self.progress(f"{label}: received {len(payload)}{total} bytes.")
                        next_bytes += 512 * 1024
        except gaierror:
            raise TransportProblem("DNS resolution failed") from None
        except SSLCertVerificationError:
            raise ImportProblem(f"{label}: TLS certificate verification failed.") from None
        except SSLError:
            raise TransportProblem("TLS handshake or connection failed") from None
        except TimeoutError:
            detail = "connection timeout" if phase == "connection" else f"read timeout ({phase})"
            raise TransportProblem(detail) from None
        except HTTPException:
            raise TransportProblem(f"HTTP protocol error ({phase})") from None
        except OSError:
            raise TransportProblem(f"connection failed ({phase})") from None
        finally:
            connection.close()

    def get(self, cache, endpoint, driver=None, *, refresh=False):
        label = endpoint if driver is None else f"{endpoint} (driver {driver})"
        if not refresh and cache.exists(endpoint, driver):
            rows, receipt = cache.read(endpoint, driver)
            self.progress(f"{label}: cache hit ({len(rows)} records).")
            return rows, receipt
        path = resource(endpoint, cache.session, driver)
        for attempt in range(3):
            self.progress(f"{label}: requesting (attempt {attempt + 1}/3).")
            try:
                status, retry_after, payload = self._request(path, label)
                outcome = f"HTTP {status}"
            except TransportProblem as error:
                status, retry_after, outcome = 0, None, str(error)
            if status == 200:
                rows, receipt = cache.store(endpoint, driver, payload, self.now())
                self.progress(f"{label}: cached {len(rows)} records.")
                return rows, receipt
            if status in (401, 403):
                raise ImportProblem(f"{endpoint}: HTTP {status}; authorized free historical access unavailable.")
            if status == 404:
                raise ImportProblem(f"{endpoint}: HTTP 404; the requested resource is unavailable.")
            if status not in (0, 429, 500, 502, 503, 504):
                raise ImportProblem(f"{endpoint}: HTTP {status}; request stopped.")
            if attempt == 2:
                raise ImportProblem(f"{endpoint}: {outcome} after 3 attempts.")
            delay = 2 ** attempt
            if status == 429 and retry_after:
                try:
                    requested = int(retry_after) if retry_after.isdecimal() else (
                        parsedate_to_datetime(retry_after) - self.now()).total_seconds()
                    delay = max(delay, requested)
                except (TypeError, ValueError, OverflowError):
                    raise ImportProblem(f"{endpoint}: invalid Retry-After; wait before retrying.") from None
                if delay > 120:
                    raise ImportProblem(f"{endpoint}: Retry-After exceeds two minutes; wait before retrying.")
            now = self.clock()
            self.next_request = max(self.next_request, now + delay)
            self.progress(f"{label}: {outcome}; retrying in {self.next_request - now:.1f}s.")
        raise AssertionError("bounded request loop")
