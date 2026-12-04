#!/usr/bin/env python3
"""Generate Counterlap's original schema v1 fixture offline."""
import argparse
from bisect import bisect_right
from dataclasses import dataclass
from datetime import date
from hashlib import sha256
from itertools import groupby
import json
from math import isqrt
from pathlib import Path
from random import Random
import sys

VERSION = "1.0.0"
COURSE = ((0, 0), (320, 0), (400, 60), (400, 220), (280, 310), (80, 310), (0, 250), (0, 0))
SECTOR_ENDS = (420, 930, 1280)
CHANNELS = {"speed": "m/s", "throttle": "ratio", "brake": "ratio", "gear": "ordinal"}
EVENT_PRIORITY = {
    "sector-end": 0, "lap-end": 1, "lap-start": 2, "pit-entry": 3, "pit-exit": 4, "classification": 5,
}
SOURCE = "breakwater-generator"


@dataclass(frozen=True)
class Driver:
    id: str
    name: str
    number: str
    starting_tyre: str
    pace_offset_ms: int
    pit_lap: int | None = None
    pit_tyre: str | None = None
    service_ms: int = 0


DRIVERS = (
    Driver("arden", "Arden Vale", "18", "medium", 0, 2, "hard", 6400),
    Driver("mira", "Mira Flint", "27", "hard", 180, 3, "medium", 4900),
    Driver("ivo", "Ivo Morrow", "42", "medium", 380),
)


@dataclass(frozen=True)
class Lap:
    number: int
    # (session milliseconds, cumulative metres from the lap start)
    anchors: tuple[tuple[int, int], ...]
    sector_times: tuple[int, int, int]
    pit: tuple[int, int] | None

    @property
    def start(self):
        return self.anchors[0][0]

    @property
    def end(self):
        return self.anchors[-1][0]


def make_laps(driver, lap_count, rng):
    laps = []
    start = 0
    for number in range(1, lap_count + 1):
        sector_spans = [
            baseline + driver.pace_offset_ms + rng.randint(-360, 360) + (number - 1) * 45
            for baseline in (11100, 13100, 9200)
        ]
        anchors = [(start, 0)]
        pit = None
        first_sector_end = start + sector_spans[0]
        if number == driver.pit_lap:
            enter = start + sector_spans[0] * 180 // SECTOR_ENDS[0]
            stop = enter + 2800
            pull_away = stop + driver.service_ms
            exit_time = pull_away + 2800
            first_sector_end = exit_time + sector_spans[0] * (SECTOR_ENDS[0] - 260) // SECTOR_ENDS[0]
            pit = (enter, exit_time)
            anchors.extend(((enter, 180), (stop, 220), (pull_away, 220), (exit_time, 260)))
        second_sector_end = first_sector_end + sector_spans[1]
        third_sector_end = second_sector_end + sector_spans[2]
        sector_times = (first_sector_end, second_sector_end, third_sector_end)
        anchors.extend(zip(sector_times, SECTOR_ENDS))
        laps.append(Lap(number, tuple(anchors), sector_times, pit))
        start = third_sector_end
    return laps


def observation(value, provenance):
    return {"value": value, "provenanceId": provenance}


def interval(start, end):
    return {"startMs": start, "endMs": end}


def gap(start, end, provenance):
    return {**interval(start, end), "provenanceId": provenance}


def coverage(duration, gaps=()):
    observed = []
    start = 0
    for missing in gaps:
        if start < missing["startMs"]:
            observed.append(interval(start, missing["startMs"] - 1))
        start = missing["endMs"] + 1
    if start <= duration:
        observed.append(interval(start, duration))
    return {"observed": observed, "gaps": list(gaps)}


def course_points():
    points = []
    distance = 0
    previous_x, previous_y = COURSE[0]
    for x, y in COURSE:
        distance += isqrt((x - previous_x) ** 2 + (y - previous_y) ** 2)
        points.append({"xM": x, "yM": y, "distanceM": distance})
        previous_x, previous_y = x, y
    return points


def make_events(timelines):
    events = []

    def add(time, kind, event_id, **fields):
        events.append({"id": event_id, "type": kind, "timeMs": time, "provenanceId": "clock", **fields})

    classification_times = {0}
    for driver, laps in timelines.items():
        for lap in laps:
            prefix = f"{driver.id}-lap-{lap.number}"
            subject = {"participantId": driver.id, "lap": lap.number}
            add(lap.start, "lap-start", f"{prefix}-start", **subject)
            add(lap.end, "lap-end", f"{prefix}-end", **subject,
                durationMs=observation(lap.end - lap.start, "elapsed"))
            previous = lap.start
            for sector, end in enumerate(lap.sector_times, 1):
                add(end, "sector-end", f"{prefix}-sector-{sector}", **subject, sector=sector,
                    durationMs=observation(end - previous, "elapsed"))
                previous = end
            if lap.pit:
                enter, exit_time = lap.pit
                entry_id = f"{prefix}-pit-entry"
                add(enter, "pit-entry", entry_id, participantId=driver.id)
                add(exit_time, "pit-exit", f"{prefix}-pit-exit", participantId=driver.id,
                    entryEventId=observation(entry_id, "clock"), tyreChange=observation(driver.pit_tyre, "clock"))
            classification_times.add(lap.end)

    for time in sorted(classification_times):
        # Script the fictional timing feed from its own lap clocks.
        completions = {driver: [lap.end for lap in laps if lap.end <= time]
                       for driver, laps in timelines.items()}
        order = sorted(timelines, key=lambda driver: (
            -len(completions[driver]), completions[driver][-1] if completions[driver] else 0,
            DRIVERS.index(driver),
        ))
        add(time, "classification", f"classification-{time}", standings=[
            {"participantId": driver.id, "rank": observation(rank, "clock"),
             "status": observation("finished" if len(completions[driver]) == len(timelines[driver])
                                   else "running", "clock")}
            for rank, driver in enumerate(order, 1)
        ])

    events.sort(key=lambda event: (event["timeMs"], EVENT_PRIORITY[event["type"]], event["id"]))
    for _, same_time in groupby(events, key=lambda event: event["timeMs"]):
        for sequence, event in enumerate(same_time):
            event["sequence"] = sequence
    return events


def speed_mm_per_s(start, end):
    return (end[1] - start[1]) * 1_000_000 // (end[0] - start[0])


def motion_at(lap, time):
    segment = min(bisect_right(lap.anchors, time, key=lambda anchor: anchor[0]) - 1, len(lap.anchors) - 2)
    start, end = lap.anchors[segment:segment + 2]
    distance_mm = (start[1] * 1000
                   + (time - start[0]) * (end[1] - start[1]) * 1000 // (end[0] - start[0]))
    speed = speed_mm_per_s(start, end)
    next_speed = speed
    if segment + 2 < len(lap.anchors):
        next_speed = speed_mm_per_s(end, lap.anchors[segment + 2])
    brake = min(1000, max(0, speed - next_speed) // 35) if end[0] - time <= 1500 else 0
    throttle = 0 if speed == 0 or brake else min(900, 160 + speed // 66)
    gear = 0 if speed == 0 else min(6, 1 + speed // 7800)
    return distance_mm / 1000, {"speed": speed / 1000, "throttle": throttle / 1000,
                                "brake": brake / 1000, "gear": gear}


def make_series(timelines, duration, step):
    positions, telemetry = [], []
    for driver, laps in timelines.items():
        finish = laps[-1].end
        after_finish = [gap(finish + 1, duration, "after-finish")] if finish < duration else []
        pits = [gap(lap.pit[0] + 1, lap.pit[1] - 1, "pit-centerline") for lap in laps if lap.pit]
        throttle_dropout = [gap(2 * step, 3 * step, "dropout")] if driver.id == "arden" else []
        stamps = set(range(0, finish + 1, step))
        stamps.update(time for lap in laps for time, _ in lap.anchors)
        position_samples = []
        channel_samples = {channel: [] for channel in CHANNELS}
        for time in sorted(stamps):
            lap = laps[bisect_right(laps, time, key=lambda item: item.start) - 1]
            distance, signals = motion_at(lap, time)
            if not any(window["startMs"] <= time <= window["endMs"] for window in pits):
                position_samples.append({"timeMs": time, "distanceM": observation(distance, "positions")})
            for channel, value in signals.items():
                if channel == "throttle" and throttle_dropout and 2 * step <= time <= 3 * step:
                    continue
                basis = "speed" if channel == "speed" else "controls"
                if driver.id == "mira" and channel == "brake" and time == step:
                    value, basis = None, "invalid-brake"
                channel_samples[channel].append({"timeMs": time, "value": observation(value, basis)})

        positions.append({"participantId": driver.id, "coverage": coverage(duration, pits + after_finish),
                          "samples": position_samples})
        for channel, samples in channel_samples.items():
            gaps = throttle_dropout + after_finish if channel == "throttle" else after_finish
            telemetry.append({"participantId": driver.id, "channel": channel,
                              "coverage": coverage(duration, gaps), "samples": samples})

    return positions, telemetry


def make_provenance(duration, step, positions):
    full = [interval(0, duration)]
    position_gaps = [window for series in positions for window in series["coverage"]["gaps"]]
    pit_bounds = sorted(
        (interval(window["startMs"], window["endMs"])
         for window in position_gaps if window["provenanceId"] == "pit-centerline"),
        key=lambda window: window["startMs"],
    )
    finish_bounds = [window["startMs"] for window in position_gaps if window["provenanceId"] == "after-finish"]
    after_finish = [interval(min(finish_bounds), duration)] if finish_bounds else []

    def basis(id_, classification, bounds, limitation, **fields):
        return {"id": id_, "sourceId": SOURCE, "classification": classification, "coverage": bounds,
                "limitations": [limitation], **fields}

    return [
        basis("geometry", "modeled", [], "Planar centerline without elevation or pit-lane geometry.",
              method="Original piecewise-linear fictional circuit."),
        basis("clock", "recorded", full, "Events and classification belong to the fictional timing feed."),
        basis("elapsed", "reconstructed", full, "Computed only from known clock endpoints.",
              method="Subtract the preceding timing endpoint on the session clock."),
        basis("positions", "recorded", full, "Samples of the fictional centerline trajectory."),
        basis("speed", "recorded", full, "Speed observations sampled from the fictional trajectory clock."),
        basis("controls", "modeled", full, "Illustrative signals with no vehicle dynamics or validation.",
              method="Map segment speed and upcoming speed changes to illustrative gear and pedal signals."),
        basis("dropout", "unavailable", [interval(2 * step, 3 * step)], "Scripted throttle recorder outage.",
              reason="missing"),
        basis("invalid-brake", "unavailable", [interval(step, step)], "Scripted invalid brake observation.",
              reason="invalid"),
        basis("pit-centerline", "unavailable", pit_bounds, "Pit-lane coordinates are outside centerline coverage.",
              reason="outside-coverage"),
        basis("after-finish", "unavailable", after_finish, "Sampling ends at each participant's finishing timestamp.",
              reason="outside-coverage"),
    ]


def generate(seed: int, generated_on: str, lap_count: int, step: int):
    rng = Random(seed)
    timelines = {driver: make_laps(driver, lap_count, rng) for driver in DRIVERS}
    duration = max(laps[-1].end for laps in timelines.values())
    positions, series = make_series(timelines, duration, step)
    config = f"{VERSION}:{seed}:{generated_on}:{lap_count}:{step}"
    key = "breakwater-" + sha256(config.encode("ascii")).hexdigest()[:16]
    return {
        "schemaVersion": 1, "id": key, "durationMs": duration,
        "metadata": {"name": "Breakwater Club Race (Synthetic)", "origin": "synthetic", "sourceId": SOURCE},
        "sources": [{
            "id": SOURCE, "type": "synthetic", "name": "RaceOps Breakwater generator",
            "reference": key, "date": generated_on, "license": "CC0-1.0",
            "generator": {"version": VERSION, "seed": seed},
        }],
        "provenance": make_provenance(duration, step, positions),
        "participants": [{"id": driver.id, "name": driver.name, "displayNumber": driver.number,
                          "startingTyre": observation(driver.starting_tyre, "clock")} for driver in DRIVERS],
        "circuit": {"id": "breakwater", "name": "Breakwater Test Circuit",
                    "geometry": {"provenanceId": "geometry", "points": course_points(),
                                 "sectorEndsM": list(SECTOR_ENDS)}},
        "events": {"coverage": coverage(duration), "entries": make_events(timelines)},
        "positions": positions,
        "telemetry": {"channels": [{"id": channel, "unit": unit} for channel, unit in CHANNELS.items()],
                      "series": series},
    }


def source_date(value):
    try:
        canonical = date.fromisoformat(value).isoformat()
    except ValueError:
        canonical = None
    if canonical != value:
        raise argparse.ArgumentTypeError("expected a calendar date in YYYY-MM-DD format")
    return canonical


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--seed", required=True, type=int, help="seed in the range 0 through 4294967295")
    parser.add_argument("--date", required=True, type=source_date, help="provenance date (YYYY-MM-DD)")
    parser.add_argument("--laps", type=int, default=4, help="laps per participant, 3 through 8 (default 4)")
    parser.add_argument("--sample-ms", type=int, default=4000,
                        help="regular sampling interval, 1000 through 6000 ms (default 4000)")
    parser.add_argument("--output", type=Path, help="write JSON to this path instead of standard output")
    args = parser.parse_args()
    if not 0 <= args.seed <= 0xffffffff:
        parser.error("--seed must be in the range 0 through 4294967295")
    if not 3 <= args.laps <= 8:
        parser.error("--laps must be in the range 3 through 8")
    if not 1000 <= args.sample_ms <= 6000:
        parser.error("--sample-ms must be in the range 1000 through 6000")
    data = generate(args.seed, args.date, args.laps, args.sample_ms)
    payload = (json.dumps(data, indent=2, sort_keys=True) + "\n").encode("utf-8")
    if args.output:
        args.output.write_bytes(payload)
    else:
        sys.stdout.buffer.write(payload)


if __name__ == "__main__":
    main()
