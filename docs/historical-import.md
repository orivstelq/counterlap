# Historical import and provenance inspection

## Access and local workflow

OpenF1's official documentation and access page were checked on December 3, 2026.
The community tier permits unauthenticated historical access from 2023 onward for
personal and educational use. The published limits are 3 requests per second and
30 per minute. OpenF1 treats the period from 30 minutes before the session until
30 minutes after it ends as live. RaceOps uses completed Grand Prix race sessions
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
90-second response deadline. It spaces attempts at least 2.5 seconds apart per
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
npm run build -- --mode local-import --outDir data/local/raceops-site
./node_modules/.bin/vite preview --host 127.0.0.1 --outDir data/local/raceops-site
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
| `laps` | Reported duration and approximate UTC start. An end reconstructed as start plus reported duration is retained only when ordered within the available bounds. Conflicting or unsupported laps are retained as source reports. Sector endpoints require geometry and supported sector timing. |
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
text. It displays 20 rows per page and resolves shared provenance with source,
method and limitations. Select Speed or Gear for time-based rows even when there is
no alignment. Coverage exposes gaps separately from observation counts. Distance
coverage for supported synthetic lap comparisons remains in Telemetry. Strategy
assumptions and its modeled results are independent of the active source dataset.

`python3.14 -m unittest discover -s tests/python` uses fictional provider-shaped
records and injected transports. `npm run test` uses Python 3 to normalize the
fictional source records and checks that output with the production TypeScript
validator. The real smoke command for session 9839 timed out on `sessions` after
three bounded attempts on December 3, 2026. No provider responses were retrieved
and detail requests were stopped. Historical integration with actual provider
data remains unverified.

Local verification passed 101 Vitest tests and 12 offline Python tests.
Chrome 158 exercised local development, local production and public production
at six viewport sizes, including 320 px with 200% text. The fictional bundle passed
file selection, replacement, evidence inspection and return to Breakwater while
the browser was offline. Both configurations made zero requests after their
assets loaded. Direct development-server requests for an ignored fictional
bundle returned HTTP 403 for both URL forms. The production data asset matched
the regenerated Breakwater file byte-for-byte.

On an Apple M2 Mac with 8 GiB RAM, Python 3.14.7 read and normalized a fictional
cache with 10,000 car rows (20,000 canonical speed and gear samples), two drivers,
nine events and 1,624,711 canonical bytes. Five warm-ups followed by 24 timed
calls gave 50.4 ms median and 61.6 ms P95, excluding final JSON serialization.
Node 24.14.1 used 15 warm-ups and 24 timed batches, averaging each batch with
`performance.now()`. Batches contained 20 calls for Breakwater and five for the
fictional stress input. Validation starts with parsed JSON. Inspector timings
cover domain counts or a filtered page and exclude browser layout.

| Input | Validation median / P95 | Inspector counts median / P95 | Filtered page median / P95 |
| --- | ---: | ---: | ---: |
| Breakwater (163,765 bytes) | 0.711 / 0.834 ms | 0.155 / 0.232 ms | 0.129 / 0.146 ms |
| Fictional stress input | 14.643 / 16.332 ms | 2.811 / 2.893 ms | 3.381 / 3.439 ms |
