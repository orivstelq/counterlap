# Canonical race sessions

This document describes schema **1**, the original provider-independent JSON contract. The schema decoders in
[src/domain/session/schema.ts](../src/domain/session/schema.ts) define its TypeScript
types. The runtime also supports schema **2** for partial historical evidence with
explicitly unavailable geometry. See the [historical import guide](historical-import.md)
for v2 field semantics and compatibility.

## Identity, time and circuit

The root requires `schemaVersion`, `id`, `metadata`, `durationMs`, `sources`,
`provenance`, `participants`, `circuit`, `events`, `positions`, and `telemetry`.
Identifiers are stable lowercase strings of ASCII letters, digits, dots, dashes
and underscores, beginning with a letter or digit. IDs are unique in their
entity collections. The session ID identifies a dataset. Event IDs remain stable
when a bundle is read again. `metadata` holds a display name, origin
(`synthetic` or `historical`) and the primary `sourceId`. The primary source
matches the session origin, and every source in a synthetic session is synthetic.
Participants have an ID, name, display-number string and a starting tyre
observation. Display numbers may preserve leading zeroes.

The integer millisecond clock begins at the session's defined zero. All timestamps
and interval endpoints are safe integers in the inclusive range 0 to the positive
`durationMs`. Timing durations are positive integer milliseconds, and a known
duration agrees with the difference between known endpoints. Source dates use UTC
calendar dates in `YYYY-MM-DD` format for provenance.

The circuit has an ID, name, and shared provenance for its geometry and sector
boundaries. Its ordered polyline uses local metric coordinates with `xM` east, `yM`
north, and no elevation. The origin is arbitrary. The first point is the start/finish
line at `distanceM: 0`. The final point repeats its coordinates at the full lap
length. Intermediate `distanceM` values accumulate planar segment lengths along
the driving direction. Each increment must match its segment length within the
larger of 0.01 m and one part per million. The closed course requires at least
three vertices spanning two dimensions and nonzero segments. `sectorEndsM` is the
ordered list of increasing distance boundaries, ending at the lap length. An empty
list means the course has no supplied sector definitions.

## Timing events and samples

Every event carries `id`, `type`, `timeMs`, `sequence` and `provenanceId`.
Order entries by ascending `(timeMs, sequence)`. At each timestamp, the sequence
is a zero-based contiguous ordinal set by the producer from that source's causal
order. A producer must assign a stable order for ties at normalization time.
The validator rejects unordered entries, duplicate IDs and skipped or repeated
ordinals. In the synthetic feed, ties are ordered by sector end, lap end, lap
start, pit entry, pit exit and classification, then by event ID within each type.

| Event | Payload and meaning |
| --- | --- |
| `lap-start`, `lap-end` | Participant ID and one-based lap number. Lap end includes a duration observation. |
| `sector-end` | Participant ID, one-based lap and sector numbers, and a duration observation since lap start or the preceding sector boundary. |
| `pit-entry` | Participant ID crossing into the pit lane. |
| `pit-exit` | Participant ID, observed preceding unmatched entry event ID, and the tyre-change observation. |
| `classification` | One row per participant with rank and status observations. Rank is a unique one-based place within the participant count when available. Status is `running`, `finished`, `retired` or `not-classified`. |

Missing sector events mean their timings are unavailable. When both are known,
the final sector and its lap end share a timestamp, in that sequence. Incomplete
lap sequences and unavailable pit entries require a relevant event coverage gap.
An unfinished lap or pit visit at session end is valid. Tyre observations use
`soft`, `medium`, `hard`, `intermediate` or `wet`. A pit exit may also report
`unchanged` or explicitly unavailable tyre information. Classification snapshots
are timing-source observations independent of circuit position.

Each participant has one position series with `timeMs` and a `distanceM` observation
per sample. Distance is in metres from the start/finish line, in `[0, lap length]`.
It represents centreline progress within a lap and can wrap at the line. Each declared
telemetry channel has one series per participant, with `timeMs` and a `value`
observation per sample. Samples are strictly ordered by timestamp within their
series. A channel absent from the declaration is unsupported by that bundle.

| Channel ID | Canonical unit | Valid values |
| --- | --- | --- |
| `speed` | `m/s` | Finite, nonnegative speed. |
| `throttle`, `brake` | `ratio` | Finite pedal application fraction from 0 through 1. |
| `gear` | `ordinal` | Safe integer. −1 is reverse, 0 neutral, and positive values are forward gears. |

## Coverage and provenance

The event log and each sample series declare ordered `observed` intervals and `gaps`.
Together they partition the inclusive session clock, with no overlaps or undeclared
holes. Each gap has unavailable provenance. A wholly missing series has no samples
and a gap covering the entire session. Events and points occur only within observed
intervals. Coverage describes where the source reports data. Between-point values
remain unknown unless a documented reconstruction has supporting evidence.

An observation has `value` and `provenanceId`. A numeric zero is a value. A `null`
value uses unavailable provenance, including for a known invalid point within
observed coverage. Required containers and fields are present even in incomplete
bundles. Missing scalar values use `null`, missing supported series use a full gap,
and optional sectors and unsupported channels may be absent as described above.

Sources have an `id`, `type`, display `name`, external or local `reference`, UTC
retrieval or generation `date`, and `license` identifier or usage terms. The
`generator` field is null where inapplicable. A generated source provides its
version and a nonnegative 32-bit integer seed. Historical sources use a null
generator. Source origin and observation classification are separate dimensions.

Each provenance record references a source and contains a `classification`,
`coverage` intervals, and known `limitations` (an array, possibly empty).
`recorded` identifies source observations, including from explicitly synthetic
sources. `reconstructed` and `modeled` require a `method` describing a supported
derivation or its model assumptions. `unavailable` requires the `reason` `missing`,
`invalid`, or `outside-coverage`. One provenance interval must enclose each
referencing timestamp or gap. Untimed attributes may reference a basis with empty
coverage. Share a reference only for observations with the same basis.

## Validation and compatibility

Call `validateSession(input)` from
[src/domain/session/validate.ts](../src/domain/session/validate.ts) with parsed JSON
typed as `unknown`. Success returns a validated `CanonicalSession`. Failure
returns the first structured issue with a machine-readable `code`, a `path` of
object keys and array indices, and a field-specific `message`. A file reader handles
JSON syntax errors before validation. Schema 1 uses exact object fields and rejects
an unsupported version before decoding its payload. A change that would alter what
v1 consumers can safely read or how they interpret it requires a new version.
Consumers must explicitly support that version before using the bundle.

## Breakwater fixture and regeneration

The original CC0-1.0 fixture is
[data/synthetic/breakwater-race.json](../data/synthetic/breakwater-race.json).
The source stays outside the `public/` directory. M3 publishes this fixture as a
local asset in the replay build. The generator uses the
CPython 3.14.x standard library and UTF-8 JSON with stable key ordering and LF
line endings. Identical generator version, seed, date, lap count, and sample
interval produce identical bytes in this environment. The output path has no
effect on the content. The provenance date is supplied explicitly as a generation
date label. The generator draws no inputs from the system clock.

From the repository root, regenerate and check the fixture with

```sh
python3.14 tools/generate_synthetic_session.py \
  --seed 20261203 --date 2026-12-03 --laps 4 --sample-ms 4000 \
  --output data/synthetic/breakwater-race.json
python3.14 tools/check_synthetic_session.py
```

`--seed` accepts 0 through 4294967295 and is required alongside `--date`.
`--laps` accepts 3 through 8 and defaults to 4. `--sample-ms` accepts 1000 through
6000 and defaults to 4000. Without `--output`, JSON goes to standard output.
The checker generates twice in separate processes with different Python hash
seeds, then compares both outputs with the fixture. The Vitest suite validates
the tracked fixture using the same contract.

The scripted event feed and position and speed observations share one fictional
timeline. It includes two tyre changes with different pit laps, a non-stopping
driver, classification changes from lap timing, a throttle outage, and an invalid
brake point. The centreline is unavailable within the pit lane and streams end at
each participant's finish. Elapsed timing is reconstructed from clock endpoints.
Pedal and gear readings use simple illustrative assumptions, and the circuit is
a fictional planar model. The generator produces fictional observations for testing
the contract. Its motion and control assumptions have undergone no physical validation.
