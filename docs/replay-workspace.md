# Replay workspace

From the repository root with Node 24 and npm 11:

```sh
npm ci
npm run dev
```

For the production build:

```sh
npm run build
npm exec -- vite preview
```

Vite writes the static site to `dist/`. Serve that directory over HTTP. The
relative base supports hosting under a subdirectory. The page uses system fonts.

## Session and state

The workspace fetches the original CC0 Breakwater fixture as a same-origin,
Vite-managed asset. Parsed JSON enters `validateSession` as `unknown`. A successful
load creates a shared replay engine and position evaluator. The loading and error
states cover fetch, JSON parsing, and validation failures. The error state supports
a retry. Development Strict Mode shares the in-flight request. The replay has
no further data requests after loading.

The workspace subscribes to the playback controller's integer millisecond cursor.
The tower receives the M2 `RaceState` at that timestamp. Position evaluation uses
the same cursor independently. Selection is presentation state shared by the tower
and the circuit. Known ranks are sorted numerically. Stable canonical roster order
breaks ties among unranked participants. The tower shows the observation timestamp
of the reported classification. On counts, a trailing plus indicates an observed
count with an unavailable exact total. Rank changes update fixed table slots and
retain keyboard focus on the same driver. The toolbar retains the stored appearance.

## Transport and keyboard

The controller starts paused at zero. It uses a monotonic time anchor and schedules
one animation frame while playing. It multiplies elapsed time since that anchor
by the selected speed and publishes a clamped integer timestamp. Pause cancels the
scheduled frame. Resume excludes time spent paused. A speed change accrues elapsed
time at the previous rate before rebasing. Seeking also rebases the clock. Playback
stops at the final integer timestamp. Play at the end starts again from zero.

Restart rewinds and starts playing. Start, End, and previous and next event buttons
seek and preserve the playback mode, except that reaching the end pauses. Event
navigation uses distinct timestamps from the entire canonical event log. The timeline
marks reported rank or status changes and pit events, grouping coincident markers
at the same timestamp. The native range pauses playback while scrubbing and leaves
it paused when released. A hidden tab pauses playback and waits for an explicit
resume when visible. The workspace cancels playback and detaches its listeners on
unmount.

Press Space to toggle play or pause when focus is outside interactive controls.
Use Tab to reach the slider and buttons. On the slider, arrows seek by a millisecond
and Home and End seek to the session limits. The transport buttons can be activated
with their native keyboard controls. The interface uses no decorative motion.

## Positions and circuit

An exact available sample preserves its canonical provenance ID. Reconstruction
between consecutive samples is linear in time and retains both supporting sample
timestamps and provenance IDs. Both samples must be available and share one observed
position interval. Reconstruction also requires uninterrupted timing coverage in
the bracket. A lone lap end can support a forward segment ending at a source sample
on the finish line. A wrap needs one same-time lap end and next-lap start pair in
canonical order, with compatible endpoint distances. That pair anchors the two
segments at circuit length and then zero, and its event IDs and provenance travel
with the result. Unsupported decreases, ambiguous crossings, coverage gaps and
missing source values leave the position unavailable. Exact available source
positions remain usable even if the timing feed has a gap.

Distance maps to a point along the canonical polyline, including both representations
of the start/finish line. The Canvas transform fits the complete course with one
scale for both axes, points east right and north up, and inverts the vertical
projection for screen coordinates. It draws the source centreline and sector gates
on a 50 m local grid. Native canvas backing dimensions follow the display ratio up
to 2× and are capped at 4096 pixels per edge. A resize observer and palette changes
trigger redraws. The workspace releases its observers on unmount.

Labels for overlapping markers can be displaced in roster order, with tethers to
their actual coordinates. Selection changes emphasis and paint priority. An outlined
marker identifies linear reconstruction, and the text beneath the circuit exposes the
distance and availability for each participant. The fixture supplies only a planar
centreline, so pit-lane position and positions after source coverage are unavailable.
Position cards and timing remain independently usable if the canvas is unavailable.

## Verification and performance methodology

Use the existing npm checks and `python3.14 tools/check_synthetic_session.py`.
For browser verification, serve the dev and static preview builds over loopback.
Exercise exact classification and pit boundaries, native keyboard and pointing
controls, both themes and System appearance, responsive and enlarged text layouts,
and Canvas backing dimensions at 1× and 2×. After the production assets have loaded,
disable browser networking and play from zero to the exact end at 4×.

For a CPU-side spot check, profile the dev modules in Chrome on the actual Breakwater
fixture at a 1440 × 900 viewport and DPR 1. Warm the replay evaluation, positions
and Canvas draw, then time an evenly spaced timestamp sweep with `performance.now()`.
Record medians and 95th percentiles separately for `engine.at`, all driver position
lookups, and synchronous drawing into an attached canvas of the workspace's size.
This draw measurement includes JS and Canvas command submission. Separately sample
the production playback animation-frame timestamps and layout shifts during the
full offline run. Frame intervals include browser scheduling. These measurements cover
one compact three-driver synthetic fixture in headless Chrome. GPU composition and
performance with larger sessions require separate measurements.
