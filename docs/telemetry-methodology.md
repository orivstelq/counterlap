# Distance-aligned telemetry

Open **Telemetry** in Counterlap to compare two laps from the validated Breakwater
session. A is the reference. Choose either driver's lap, including two laps
from one driver, or swap the comparison. The original synthetic session is
the only bundled dataset.

## Domain API and lap timing

[createTelemetryAnalysis(session)](../src/domain/telemetry/compare.ts) accepts
a validated schema-1 `CanonicalSession`. It returns the lap catalogue, circuit
length in metres, and `compare(referenceId, comparisonId)`. A successful result
contains the two lap records, a shared distance axis, channel and delta traces,
point values with evidence, and coverage. Unsupported selections return
`null`. Catalogue and comparison lap records are detached from the input.

Lap starts and ends come from canonical events for the same participant and
one-based lap number. Eligibility requires both endpoints and an available
canonical duration. The lap record preserves event and duration provenance.
A lap with either endpoint or its duration missing is listed as partial.
A complete timing record can still have gaps in alignment or individual
channels. Pit activity is identified by entry and exit events within the
lap's ordered event bounds.

## Inverting the centreline

Position samples stay in timestamp order. A forward edge requires two
available distances in one observed position interval, uninterrupted event
coverage, and a strictly increasing distance. Time is linear in centreline
distance along that edge. Exact source positions are retained where their
inverse is unique. Position samples in a timing gap have no alignment basis.
Repeats make that distance ambiguous. Backward samples obstruct the intervening
distance range, and overlapping supported edges have an ambiguous inverse.
The evaluator neither extrapolates from its support nor joins disconnected
ranges.

At a paired lap end and next lap start, an exact source position of zero or
full circuit length locates the same physical line. Both laps may use the
appropriate distance anchor with the paired events retained as evidence.
Telemetry ownership follows the source distance. Zero belongs to the opening
lap and full length to the closing lap. Each sample is excluded from the other
lap's channel brackets. A shared endpoint without a position observation that
identifies ownership supplies no channel sample. A non-shared endpoint can
support its lap when the exact distance agrees with that endpoint.

## Channels, delta, and coverage

Speed is in m/s, throttle and brake are ratios, and gear is an ordinal.
The interface converts speed to km/h and pedal ratios to percent. A continuous
channel is evaluated at the aligned timestamp, using an exact observation or
linear interpolation between available, same-lap samples in one observed
channel interval. Null samples and declared gaps break the interpolation
support. Gear uses exact source timestamps only. Neutral is a real zero.
Each value preserves both position support and telemetry sample provenance.
Source origins and recorded or modeled classifications stay explicit.
An aligned value is labeled reconstructed when either distance inversion or
channel evaluation uses interpolation.

At distance d, cumulative delta is **elapsed B(d) − elapsed A(d)**. A positive
value means B took longer to reach the distance. Both elapsed times are
relative to their own lap start and both require a unique supported inverse.
Swapping laps reverses the sign. The separate observed finish difference
subtracts the two canonical lap durations. The distance-aligned delta reaches
that difference only where both endpoints are supported.

The shared axis includes original position knots, projected channel sample and
coverage boundaries, and a regular grid with a step of 5 m or circuit length
divided by 512, whichever is greater. The grid is an inspection resolution.
It does not change source sampling. Every open distance cell is checked for
support before a segment is drawn. An unavailable knot can split a line even
when its adjacent cells have support. Supported distance percentages sum the
union of positive-length supported cells divided by circuit length. The
coverage panel lists unavailable spans and source point counts separately.
Gear has discrete support and no continuous coverage.

## Interaction and performance

The plots use responsive SVG. Solid and dashed traces distinguish A and B.
Round marks and short ticks distinguish their source points. Gear uses those
points alone. The delta plot includes a zero reference line. Pointer interaction
and the native distance slider share one cursor. Arrow keys at the slider move
to neighbouring grid or source knots. Home and End select the circuit
boundaries. The inspection panel gives textual values, reasons, coverage,
and source evidence. The appearance preference and Replay state survive
workspace changes. Leaving Replay pauses it and returning keeps it paused.

The UI recomputes comparisons when the two laps change. Cursor updates reuse
the comparison and memoized trace art. Per-pair preparation sorts distance
boundaries and sweeps the candidate edges, keeping sample traversal in time
order. Indexed position and channel lookups use binary search. With N selected
sample and boundary records and K distinct inspection knots, comparison work
is bounded by sorting, plus a constant number of binary searches per knot
and channel. Sparse Breakwater channels can leave substantial unsupported
distance, even when the lap clock and finish delta are available.

The local measurement uses Apple M2 hardware with 8 GB RAM. For Breakwater,
run the development build in Chrome 158 at 1440 × 900, DPR 1. Warm the
Arden 1–Mira 1 and Arden 2–Mira 3 comparisons, then alternate them for 120
comparison measurements with `performance.now()`. For inspection, use a
native slider value change and time to the inspection element's DOM
attribute commit using `MutationObserver`, after 10 warm-up changes.
The latter measures event handling and browser DOM updates without
compositor or paint timing. A separate Node 24 stress run uses an in-memory
validated generated session with 2,001 points per loaded series. These
measurements describe the stated workloads and do not establish performance
on historical sessions.

The measured Breakwater fixture had 142 position samples and 605 channel
samples. The two comparisons used 275 and 271 inspection knots. Comparison
time was 0.80 ms median and 1.10 ms p95. Across 80 cursor updates, time to
DOM commit was 2.70 ms median and 8.30 ms p95. The generated Node stress
input had 4,002 position samples, 16,008 channel samples, and 2,241 knots.
Across 12 comparisons after four warm-ups, it took 26.49 ms median and
38.61 ms p95.
