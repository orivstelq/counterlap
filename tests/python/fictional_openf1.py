"""Original fictional provider-shaped observations used by the offline tests."""
from datetime import UTC, datetime
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from tools.openf1 import client
from tools.openf1.normalize import normalize

SESSION = 81_000_001
MEETING = 81_000_002
NOW = datetime(2026, 1, 1, tzinfo=UTC)


def at(sec):
    return f"2025-02-02T12:00:{sec}+00:00"


def row(number, **fields):
    return dict(session_key=SESSION, meeting_key=MEETING, driver_number=number, **fields)


SESSION_ROW = dict(
    session_key=SESSION, meeting_key=MEETING, session_type="Race", session_name="Race", year=2025,
    date_start=at("00.0002"), date_end=at("59.123"), circuit_short_name="Fictional Pebble Reach",
)


def records():
    return {
        ("sessions", None): [SESSION_ROW.copy()],
        ("drivers", None): [row(41, full_name="Fictional Juno Cedar"), row(72, full_name="Fictional Neri Vale")],
        ("laps", None): [
            row(41, lap_number=1, date_start=at("02.0007"), lap_duration=12.400),
            row(41, lap_number=2, date_start=at("15.0000"), lap_duration=11.001),
            row(72, lap_number=1, date_start=at("02.000"), lap_duration=14),
            row(72, lap_number=2, date_start=at("14.001"), lap_duration=12),
        ],
        ("position", None): [
            row(41, date=at("02.0003"), position=1),
            row(72, date=at("02.0006"), position=2),
            row(72, date=at("05.100"), position=1),
            row(41, date=at("06.100"), position=1),
            row(72, date=at("06.100"), position=1),
        ],
        ("pit", None): [row(41, date=at("16.000"), lap_number=2, lane_duration=6.25, stop_duration=1.5, pit_duration=7)],
        ("stints", None): [row(41, lap_start=1, lap_end=1, compound="MEDIUM", tyre_age_at_start=0)],
        ("session_result", None): [row(72, position=1, number_of_laps=2, dnf=False, dns=False, dsq=False)],
        ("car_data", 41): [
            row(41, date=at("02.005"), speed=0, n_gear=0, throttle=0, brake=100),
            row(41, date=at("02.405"), speed=72, n_gear=2, throttle=50, brake=0),
            row(41, date=at("02.805"), speed=None, n_gear=3, throttle=80, brake=100),
            row(41, date=at("05.001"), speed=108, n_gear=4, throttle=80, brake=0),
            row(41, date=at("05.801"), speed=144, n_gear=5, throttle=80, brake=0),
            row(41, date="2025-02-02T13:00:05.801+01:00", speed=161, n_gear=5),
            row(41, date="2025-02-02T11:59:50+00:00", speed=90, n_gear=2),
        ],
    }


def cached(responses):
    cache = client.Cache(SESSION)
    for (endpoint, driver), rows in responses.items():
        cache.store(endpoint, driver, client.json_bytes(rows), NOW)
    return cache


def generated(responses=None):
    with TemporaryDirectory() as directory, patch.object(client, "LOCAL_ROOT", Path(directory).resolve()):
        cache = cached(records() if responses is None else responses)
        return client.json_bytes(normalize(cache, [41]))


if __name__ == "__main__":
    import sys
    sys.stdout.buffer.write(generated())
