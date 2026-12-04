# Historical import and provenance inspection

## Access and local workflow

OpenF1's official documentation and access page were checked on December 3, 2026.
The community tier permits unauthenticated historical access from 2023 onward for
personal and educational use. The published limits are 3 requests per second and
30 per minute. OpenF1 treats the period from 30 minutes before the session until
30 minutes after it ends as live. Counterlap uses completed Grand Prix race sessions
only. Provider software and website licensing do not establish rights to redistribute
underlying motorsport data. Keep the responses, canonical bundles, and any historical
screenshots local. See [OpenF1 access](https://openf1.org/),
[OpenF1 endpoints](https://openf1.org/docs/), and [DATA_POLICY.md](../DATA_POLICY.md).

Use Python 3.14 from the repository root. Replace the numeric example with the
specific completed race and roster number you intend to inspect.

```sh
python3.14 -m tools.openf1 fetch 9839 --driver 44
python3.14 -m tools.openf1 normalize 9839 --driver 44
npm run dev -- --mode local-import --host 127.0.0.1
```

With no `--driver` flags the adapter imports timing and reports. Repeat the flag for
up to three distinct drivers to include speed and gear. Use the same flags for
fetch and normalization. The cache is
`data/local/openf1/<session-key>/raw/<query-sha256>/`. Each current manifest records
the endpoint, query, retrieval UTC time, response SHA-256, and adapter version. The
raw payload filename is its content hash. Atomic replacements keep the previous
manifest usable if a refresh is interrupted. Identical cached bytes and receipts
with identical scope produce identical canonical bytes. The normalized example is
`data/local/openf1/9839/session-44.json`.

The fetch command reuses checked cache entries. Use `fetch --refresh` to explicitly
replace the current receipts. Only the fixed `https://api.openf1.org/v1/` host and
listed endpoints are used. The client sets a 10-second socket timeout and a
90-second response deadline. CLI progress shows endpoint and cache status,
response bytes, and retry delays. Diagnostics distinguish DNS, connection, TLS,
HTTP errors and read timeouts without logging response bodies. Ctrl+C returns
exit status 130 and leaves completed cache entries reusable. It spaces attempts at least 2.5 seconds apart per
process. Run a single fetch process at a time. It makes at most three attempts on
a transient connection or server failure or HTTP 429. It honors a valid
`Retry-After` up to two minutes and otherwise stops with instructions to wait.
Redirects, authorization failures, missing resources, oversized responses, invalid
JSON and invalid top-level response shapes stop the command. The body limit is
24 MiB per response. Normalization uses the cache only.

Open **Inspector**, then choose the normalized JSON file using **Local canonical
JSON**. The browser limit is 24 MiB, with bounded nesting, strings, fields, array
lengths, and total JSON nodes. The browser validates the entire canonical shape and
its references before replacing the session. Session-dependent playback and selections
reset on success. Appearance and Strategy assumptions are preserved. Invalid selection
leaves the active session usable. **Return to Breakwater** restores the original
synthetic session. Imported files are read into memory in the local tab. They are
never uploaded, persisted as application data, added to assets, or put into a URL.

The default `npm run build` publishes the original Breakwater example. Local import
requires both the `local-import` Vite mode and a loopback hostname. To test a local
production build separately, use the following commands.

```sh
npm run build -- --mode local-import --outDir data/local/counterlap-site
./node_modules/.bin/vite preview --host 127.0.0.1 --outDir data/local/counterlap-site
```

The Vite development filesystem allowlist excludes local caches and bundles. Selecting
a file in the loopback workspace is the import path. Keep `public/` restricted to
publishable assets.

## Canonical v2 evidence

The runtime accepts schema v1 as documented in the [canonical session format](canonical-session.md)
and validates v2 with the same boundary. V2 represents a partial historical session
with `circuit.geometry: null`, a reference to unavailable geometry provenance, no
centreline position streams, event-family completeness, source receipts, original
event timestamp references, source reports and quality counts. There is no circuit
length or distance-aligned comparison in this workflow. Approximate Cartesian car
locations do not establish a metric centreline, geographic orientation, or lap
distance. Location and media endpoints are outside the request set.

Provider rows must match the explicit session, meeting, and known participant.
The UTC clock uses the published session metadata start and end. These are
reference boundaries, with the start independent of actual race launch. Offset-aware
timestamps convert to UTC and their relative offsets are floored to integer milliseconds.
Reported durations in seconds are rounded to the nearest millisecond, with half
milliseconds rounded up. Out-of-window or invalid source timestamps are counted.
Events use `(timeMs, sequence)` order. Within one bucket, lap ends precede lap starts,
then rank snapshots, with a stable event ID tie-break. Identical duplicates in mapped
values collapse. Contradictions are counted and withheld.

| Endpoint | Canonical evidence |
| --- | --- |
| `sessions`, `drivers` | Session metadata and stable full roster keyed by driver number. No images or team marks are fetched. |
| `laps` | Reported duration and approximate UTC start. A completion uses the supported source start plus reported duration. When an end overlaps the next approximate start, the later standalone start is withheld. The next completion still requires independently ordered clock evidence. Missing, contradictory, out-of-clock or non-increasing completions stay as untimed source reports. Sector endpoints require supported geometry and sector timing. |
| `position` | Millisecond-bucket snapshots contain only directly reported ranks in that bucket. The snapshot assembly is reconstructed. Unreported rows, conflicting values and duplicate ranks remain unavailable. Status and individual finish times are unavailable. |
| `pit` | Source reports retain lane traversal and stationary time when valid. The documented deprecated equivalent `pit_duration` is a fallback when lane duration is absent. Generic timestamps do not establish entry and exit. |
| `stints` | Lap ranges, compound and starting age remain source reports. A lap range does not timestamp a tyre change, so current Replay tyre remains unavailable. |
| `session_result` | Untimed source report for final standing, reported lap count and available result flags. |
| `car_data` | Speed in km/h divided by 3.6 to give m/s. Gear is ordinal and neutral is 0. The source's engine-power percentage and binary brake-pressed signal leave the canonical pedal channels unsupported. |

V2 pointwise event coverage includes only integer buckets with observations. Current
state becomes unavailable between buckets. Replay engine 1.1.0 preserves separately
timestamped prior ranks and observed lap evidence, with lap and pit totals marked
inexact even on entry to the clock. The timing tower shows these individual reports
in roster order. Replay engine 1.0.0 retains v1 Breakwater behavior. Car signal coverage
groups available samples up to 1,000 ms apart. An explicit unavailable sample is
still inspectable at its timestamp and breaks bridging on either side. Temporal
coverage uses the inclusive union of intervals over `durationMs + 1` integer ticks.
Neither coverage nor sample counts measure accuracy.

## Inspection and verification

Inspector filters field evidence by participant, stream, classification and search
text. It displays 20 rows per page and resolves shared provenance to sources,
methods and limitations. Historical Replay uses an independently scrollable,
roster-ordered timing table. Each prior rank has its own report time. The driver
panel shows supported lap completions up to the cursor, with the original
approximate start available as evidence. Its whole-session source archive is
separate and can include later stint, pit and unsupported timing reports.
Strategy inputs remain independent of the loaded dataset.

Historical Telemetry displays actual speed and discrete gear samples on a
session-relative time axis in 30-second windows. The plots show samples as dots,
shade declared gaps, and cap drawn points at 600 per signal while exact readings
remain available through the slider and sample buttons. The inspection readout
distinguishes a declared gap, an unavailable source value, and a timestamp between
samples. Speed is displayed in km/h. Distance alignment and location remain
unavailable without supporting geometry and position data.

### Real verification for session 9839

The original smoke test timed out at session metadata on December 3, 2026.
After the official Python 3.14 certificate installer was run, all seven timing
endpoints were cached. The corrective pass confirmed no prior fetch was active,
reused those caches, and retrieved the complete single HTTP response for
driver 44's `car_data` request. No time-filtered follow-up was needed.
The 5,576,942-byte response held 33,653 source records. Local normalization and
the TypeScript runtime validator accepted the timing-only and telemetry bundles.

The baseline's 578 untimed laps all had valid source starts and durations.
Their reconstructed ends fell 1–971 ms after the following approximate start,
with a median overlap of 51 ms. Both completions were independently ordered
in all 578 cases. The former restriction discarded the earlier completion.
The corrected adapter keeps both completion times and durations intact and
withholds the later standalone start. Canonical validation requires an end-only
completion to cite a reconstructed basis and an original start that matches its
reported duration and completion timestamp exactly. No laps in this source had
missing durations, missing timestamps, contradictory duplicates, out-of-clock
lap timestamps or non-increasing completion times.

All 20 original out-of-clock timestamps were position records in the same
bucket, 3,280,233 ms before the metadata origin. They remain in the raw cache.
The telemetry response contributed another 11,957 pre-clock records. The
metadata origin and end were preserved.

| Measure | Original timing-only | Corrected timing-only | Corrected with driver 44 |
| --- | ---: | ---: | ---: |
| Participants | 20 | 20 | 20 |
| Metadata duration (ms) | 7,200,000 | 7,200,000 | 7,200,000 |
| Canonical events | 1,454 | 2,032 | 2,032 |
| Observed lap completions | 578 | 1,156 | 1,156 |
| Untimed lap reports | 578 | 0 | 0 |
| Observed event time buckets | 1,450 | 2,004 | 2,004 |
| Recorded evidence rows | 2,476 | 2,476 | 45,868 |
| Reconstructed evidence rows | 876 | 1,454 | 1,454 |
| Unavailable evidence rows | 11,293 | 11,293 | 11,293 |
| Provenance records | 11 | 11 | 13 |

Driver 44 has 21,696 available samples in each of speed and gear at timestamps
138–5,816,037 ms. Each signal has 55 declared gaps and temporal coverage of
5,757,097 of 7,200,001 integer clock ticks (79.96%). This is partial clock
coverage for one driver. Timing completeness remains partial because source
coverage does not establish all event families or a synchronized classification.

Local verification passed 104 Vitest tests and 15 offline Python tests. The
adapter tests exercise original fictional provider-shaped records with no network.
Chrome 158 imported the actual telemetry bundle in loopback mode offline and
verified forward and reverse Replay seeking at 0, 3,607,822 and 5,500,000 ms,
and time-based sample and gap inspection. Light and Dark checks included keyboard
focus, sampled AA contrast, and layouts down to 320 px at 200% text. Public
production retained synthetic Replay, Telemetry and Strategy with import disabled.
