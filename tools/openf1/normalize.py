"""Deterministic canonical normalization from checked local response manifests."""
from collections import Counter, defaultdict

from .client import ImportProblem, VERSION
from .provider import car_value, clock_ms, duration_ms, integer, roster, scope, session_row, text, timestamp

USAGE = "OpenF1 community access for personal and educational use; local analysis only"
LIMITS = {
    "geometry": "No supported metric centreline, geographic orientation or circuit distance.",
    "position": "Ranks are asynchronous. Each snapshot includes only ranks reported in its timestamp bucket.",
    "timing": "Lap ends use approximate starts plus reported durations. Overlapping starts may be withheld.",
    "pit": "Pit reports do not establish entry and exit endpoints or incremental strategy pit loss.",
    "stint": "Reported lap ranges do not establish an exact tyre-change timestamp.",
    "final": "Final results do not supply individual finish timestamps.",
    "pedals": "Engine-power percentage and binary brake state do not match canonical pedal channels.",
}


def observation(value, basis):
    return {"value": value, "provenanceId": basis}


def spans(points):
    intervals = []
    for start, end in points:
        if intervals and start <= intervals[-1]["endMs"] + 1:
            intervals[-1]["endMs"] = max(intervals[-1]["endMs"], end)
        else:
            intervals.append({"startMs": start, "endMs": end})
    return intervals


def coverage(observed, duration, missing):
    gaps, start = [], 0
    for item in observed + [{"startMs": duration + 1, "endMs": duration}]:
        if start < item["startMs"]:
            gaps.append({"startMs": start, "endMs": item["startMs"] - 1, "provenanceId": missing})
        start = item["endMs"] + 1
    return {"observed": observed, "gaps": gaps}


def normalize(cache, drivers):
    rows, session_receipt = cache.read("sessions")
    snapshot_time = timestamp(session_receipt.get("retrievedAtUtc"))
    session = session_row(rows, cache.session, snapshot_time)
    origin = timestamp(session["date_start"])
    duration = clock_ms(timestamp(session["date_end"]) - origin)
    meeting = session["meeting_key"]
    if duration < 1:
        raise ImportProblem("Race clock must span at least one millisecond.")
    missing = "no-evidence"
    counts = Counter()
    sources, receipts, bases, events, references, reports = [], [], [], [], [], []
    source_rows = {}

    def fetch_cached(endpoint, driver=None):
        key = endpoint.replace("_", "-") + (f"-{driver}" if driver is not None else "")
        records, receipt = cache.read(endpoint, driver)
        retrieved = timestamp(receipt.get("retrievedAtUtc"))
        adapter_version = receipt.get("adapterVersion")
        if not isinstance(adapter_version, str) or not adapter_version:
            raise ImportProblem("Invalid adapter version in cache receipt.")
        sources.append(dict(id=key, type="historical", name=f"OpenF1 · {endpoint}", reference=receipt["query"],
                            date=retrieved.date().isoformat(), license=USAGE, generator=None))
        receipts.append(dict(sourceId=key, retrievedAtUtc=retrieved.isoformat(), adapterVersion=adapter_version,
                             query=receipt["query"], responseSha256=receipt["sha256"]))
        source_rows[key] = records
        return key

    def basis(key, source, classification, intervals, limits=(), **extra):
        bases.append(dict(id=key, sourceId=source, classification=classification,
                          coverage=intervals, limitations=list(limits), **extra))
        return key

    def sample_time(value, stream, *, retain_outside=False):
        try:
            source_time = timestamp(value)
        except ImportProblem:
            counts["invalid-time"] += 1
            return None
        time = clock_ms(source_time - origin)
        if not 0 <= time <= duration:
            counts["outside-clock"] += 1
            counts[f"{stream}-" + ("before-clock" if time < 0 else "after-clock")] += 1
            if not retain_outside:
                return None
        return time, source_time.isoformat()

    def participant(number):
        return f"driver-{number}"

    def report(kind, number, provenance, source_time, fields):
        details = [{"label": label, "value": str(value) if value is not None else "Unavailable"}
                   for label, value in fields]
        reports.append(dict(kind=kind, participantId=participant(number), provenanceId=provenance,
                            sourceTimeUtc=source_time, details=details))

    fetch_cached("sessions")
    roster_key = fetch_cached("drivers")
    people = roster(source_rows[roster_key], cache.session, meeting)
    if len(drivers) > 3 or len(set(drivers)) != len(drivers) or not set(drivers) <= people.keys():
        raise ImportProblem("Select up to three distinct telemetry drivers from the session roster.")
    for endpoint in ("laps", "position", "stints", "pit", "session_result"):
        fetch_cached(endpoint)
    for driver in sorted(drivers):
        fetch_cached("car_data", driver)

    def records(key, driver=None):
        return scope(source_rows[key], cache.session, meeting, people, driver)

    all_clock = [{"startMs": 0, "endMs": duration}]
    basis(missing, "sessions", "unavailable", all_clock,
          ["No supported observation in this window or field."], reason="missing")
    basis("invalid-observation", "sessions", "unavailable", all_clock,
          ["An invalid or conflicting source value was withheld."], reason="invalid")
    basis("geometry-unavailable", "sessions", "unavailable", [], [LIMITS["geometry"]], reason="missing")

    candidates = defaultdict(dict)
    for number, row in records("laps"):
        lap = integer(row.get("lap_number"), 1, 1000)
        if lap is None:
            counts["invalid-lap"] += 1
            continue
        raw_start = row.get("date_start")
        raw_duration = row.get("lap_duration")
        start = sample_time(raw_start, "lap", retain_outside=True)
        milliseconds = duration_ms(raw_duration)
        issue = (
            "lap-start-missing" if raw_start is None else
            "lap-start-invalid" if start is None else
            "lap-start-outside-clock" if not 0 <= start[0] <= duration else
            "lap-duration-missing" if raw_duration is None else
            "lap-duration-invalid" if not milliseconds else
            "lap-end-outside-clock" if start[0] + milliseconds > duration else None
        )
        observations = candidates[number].setdefault(lap, set())
        record = (start, milliseconds, issue)
        if record in observations:
            counts["lap-duplicate"] += 1
        observations.add(record)

    lap_times, end_times = [], []
    for number, laps in sorted(candidates.items()):
        prior_start, prior_end = -1, -1
        for lap, observations in sorted(laps.items()):
            if len(observations) != 1:
                reason = "lap-conflicting"
            else:
                (start, milliseconds, reason), = observations
                if reason is None:
                    begin, source_time = start
                    end = begin + milliseconds
                    if begin <= prior_start or end <= prior_end:
                        reason = "lap-order-conflict"
            if reason is not None:
                counts[reason] += 1
                counts["unsupported-lap-endpoint"] += 1
                for at, observed, _ in sorted(observations, key=str):
                    report("lap", number, "reported-lap", at[1] if at else None,
                           [("Lap", lap), ("Reported duration (ms)", observed), ("Replay endpoint", "Unsupported")])
                continue

            # Overlap can arise from the provider's approximate starts. Keep the
            # ordered completion and its actual duration, withholding the later
            # standalone start instead of changing either timestamp.
            if begin < prior_end:
                counts["lap-overlapping-start"] += 1
            else:
                event_id = f"lap-start-{number}-{lap}"
                events.append(dict(id=event_id, type="lap-start", timeMs=begin, participantId=participant(number),
                                   lap=lap, provenanceId="lap-start-clock"))
                references.append(dict(eventId=event_id, participantId=participant(number), sourceTimeUtc=source_time))
                lap_times.append(begin)
            event_id = f"lap-end-{number}-{lap}"
            events.append(dict(id=event_id, type="lap-end", timeMs=end, participantId=participant(number), lap=lap,
                               provenanceId="lap-end-clock", durationMs=observation(milliseconds, "reported-lap")))
            references.append(dict(eventId=event_id, participantId=participant(number), sourceTimeUtc=source_time))
            end_times.append(end)
            prior_start, prior_end = begin, end
    basis("lap-start-clock", "laps", "recorded", spans((t, t) for t in sorted(lap_times)), [LIMITS["timing"]])
    basis("lap-end-clock", "laps", "reconstructed", spans((t, t) for t in sorted(end_times)),
          [LIMITS["timing"]], method="Approximate source start floored to ms plus reported duration rounded to ms.")
    basis("reported-lap", "laps", "recorded", spans((t, t) for t in sorted(end_times)), ["Race lap duration as reported by the source."])

    position = defaultdict(lambda: defaultdict(set))
    for number, row in records("position"):
        at = sample_time(row.get("date"), "position")
        if at is not None:
            time, at_utc = at
            position[time][number].add((at_utc, integer(row.get("position"), 1, len(people))))
    for time, updates in sorted(position.items()):
        candidates = {number: next(iter(items))[1] for number, items in updates.items() if len(items) == 1}
        rank_counts = Counter(rank for rank in candidates.values() if rank is not None)
        standings = []
        event_id = f"rank-{time}"
        for number in people:
            rank = candidates.get(number)
            conflict = number in updates and (rank is None or rank_counts[rank] > 1)
            if conflict:
                counts["rank-conflict"] += 1
                rank = None
            rank_basis = "reported-rank" if rank is not None else ("invalid-observation" if conflict else missing)
            standings.append(dict(participantId=participant(number), rank=observation(rank, rank_basis),
                                  status=observation(None, missing)))
            if number in updates and len({at for at, _ in updates[number]}) == 1:
                source_time = next(iter(updates[number]))[0]
                references.append(dict(eventId=event_id, participantId=participant(number), sourceTimeUtc=source_time))
        events.append(dict(id=event_id, type="classification", timeMs=time, standings=standings, provenanceId="rank-bucket"))
    rank_intervals = spans((t, t) for t in sorted(position))
    basis("reported-rank", "position", "recorded", rank_intervals, [LIMITS["position"]])
    basis("rank-bucket", "position", "reconstructed", rank_intervals, [LIMITS["position"]],
          method="Group observations in integer millisecond buckets; withhold contradictory ranks and unreported rows.")

    for number, row in records("pit"):
        at = sample_time(row.get("date"), "pit")
        lane = row.get("lane_duration") if row.get("lane_duration") is not None else row.get("pit_duration")
        report("pit", number, "pit-report", at[1] if at else None, [
            ("Lap", integer(row.get("lap_number"), 1, 1000)), ("Lane traversal (ms)", duration_ms(lane)),
            ("Stationary duration (ms)", duration_ms(row.get("stop_duration"))),
        ])
    for number, row in records("stints"):
        compound = row.get("compound")
        if compound not in ("SOFT", "MEDIUM", "HARD", "INTERMEDIATE", "WET"):
            compound = None
        report("stint", number, "stint-report", None, [
            ("Compound", compound), ("First lap", integer(row.get("lap_start"), 1, 1000)),
            ("Last lap", integer(row.get("lap_end"), 1, 1000)), ("Starting tyre age (laps)", integer(row.get("tyre_age_at_start"), 0, 1000)),
        ])
    for number, row in records("session-result"):
        report("final-result", number, "final-report", None, [
            ("Final position", integer(row.get("position"), 1, len(people))),
            ("Reported laps", integer(row.get("number_of_laps"), 0, 1000)),
            *((label, row.get(key) if type(row.get(key)) is bool else None)
              for label, key in (("Did not finish", "dnf"), ("Did not start", "dns"), ("Disqualified", "dsq"))),
        ])
    for name, key, limit in (("pit-report", "pit", "pit"), ("stint-report", "stints", "stint"),
                             ("final-report", "session-result", "final")):
        basis(name, key, "recorded", [], [LIMITS[limit]])

    channels = ({"id": "speed", "unit": "m/s"}, {"id": "gear", "unit": "ordinal"}) if drivers else ()
    series = []
    for number in people:
        key = f"car-data-{number}"
        sample_buckets = defaultdict(set)
        if number in drivers:
            for _, row in records(key, number):
                at = sample_time(row.get("date"), "telemetry")
                if at is not None:
                    sample_buckets[at[0]].add((car_value(row, "speed"), car_value(row, "gear")))
        for index, channel in enumerate(channels):
            channel_id = channel["id"]
            evidence_id = f"{key}-{channel_id}"
            samples, support = [], []
            previous = None
            for time, values in sorted(sample_buckets.items()):
                distinct = {item[index] for item in values}
                value = next(iter(distinct)) if len(distinct) == 1 else None
                if value is None:
                    counts[f"{channel_id}-unavailable"] += 1
                support.append((previous if previous is not None and time - previous <= 1000 and value is not None else time, time))
                previous = time if value is not None else None
                samples.append(dict(timeMs=time, value=observation(value, evidence_id if value is not None else "invalid-observation")))
            intervals = spans(support)
            if number in drivers:
                basis(evidence_id, key, "recorded", intervals, [
                    "Source speed in km/h converted to m/s by dividing by 3.6." if channel_id == "speed"
                    else "Discrete gear selection as reported; ordinal 0 is neutral.",
                    "Coverage groups adjacent available samples at most 1,000 ms apart.",
                ])
            series.append(dict(participantId=participant(number), channel=channel_id,
                               coverage=coverage(intervals, duration, missing), samples=samples))

    priority = {"lap-end": 0, "lap-start": 1, "classification": 2}
    events.sort(key=lambda event: (event["timeMs"], priority[event["type"]], event["id"]))
    previous = -1
    for event in events:
        sequence = sequence + 1 if event["timeMs"] == previous else 0
        event["sequence"], previous = sequence, event["timeMs"]
    reports = sorted({str(item): item for item in reports}.values(),
                     key=lambda item: (item["kind"], item["participantId"], item["sourceTimeUtc"] or "", str(item["details"])))
    for index, item in enumerate(reports):
        item["id"] = f"report-{index + 1}"

    quality = [dict(id=key, count=0, message=message) for key, message in LIMITS.items()]
    messages = {
        "invalid-time": "Missing or invalid source timestamps.",
        "outside-clock": "Source timestamps outside the metadata clock interval.",
        "invalid-lap": "Lap records without a valid lap number.",
        "unsupported-lap-endpoint": "Laps kept as untimed source reports because reconstruction was unsupported.",
        "rank-conflict": "Invalid, contradictory or duplicate ranks withheld.",
        "speed-unavailable": "Unavailable speed samples.",
        "gear-unavailable": "Unavailable gear samples.",
        "lap-start-missing": "Laps without a source start timestamp.",
        "lap-start-invalid": "Laps with an invalid source start timestamp.",
        "lap-start-outside-clock": "Laps whose source start is outside the metadata clock.",
        "lap-duration-missing": "Laps without a reported duration.",
        "lap-duration-invalid": "Laps without a valid positive reported duration.",
        "lap-end-outside-clock": "Laps whose reconstructed end is outside the metadata clock.",
        "lap-conflicting": "Lap identities with contradictory source observations.",
        "lap-order-conflict": "Laps with non-increasing start or completion times.",
        "lap-overlapping-start": "Standalone starts withheld because their approximate time overlaps the preceding reconstructed lap.",
        "lap-duplicate": "Equivalent duplicate lap records collapsed.",
    }
    for stream in ("lap", "position", "pit", "telemetry"):
        messages[f"{stream}-before-clock"] = f"{stream.title()} timestamps before the metadata clock."
        messages[f"{stream}-after-clock"] = f"{stream.title()} timestamps after the metadata clock."
    quality.extend(dict(id=key, count=count, message=messages[key]) for key, count in sorted(counts.items()))

    circuit = text(session.get("circuit_short_name"), "Circuit name unavailable")
    year = session["year"]
    return dict(
        schemaVersion=2, id=f"openf1-{cache.session}",
        metadata=dict(name=f"{circuit} · {year} Race", origin="historical", sourceId="sessions"),
        durationMs=duration, sources=sources, provenance=bases,
        participants=[dict(id=participant(n), name=name, displayNumber=str(n), startingTyre=observation(None, missing))
                      for n, name in people.items()],
        circuit=dict(id=f"circuit-{meeting}", name=circuit, geometry=None, unavailableProvenanceId="geometry-unavailable"),
        positions=[], events=dict(entries=events, coverage=coverage(spans((e["timeMs"], e["timeMs"]) for e in events), duration, missing)),
        telemetry=dict(channels=list(channels), series=series),
        history=dict(clockOriginUtc=origin.isoformat(),
                     clockBasis=f"Published session metadata interval in UTC, normalized by OpenF1 adapter {VERSION}. Scheduled boundaries do not establish actual race start or finish.",
                     completeness=dict(classification="partial" if position else "unavailable", laps="partial" if lap_times else "unavailable",
                                       sectors="unavailable", pits="unavailable", currentTyres="unavailable"),
                     receipts=receipts, eventEvidence=sorted(references, key=lambda item: (item["eventId"], item["participantId"])),
                     reports=reports, quality=quality),
    )
