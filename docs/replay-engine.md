# Deterministic replay

The [replay engine](../src/domain/replay/engine.ts) exports
`REPLAY_ENGINE_VERSION` (`1.0.0`) and `createReplayEngine(session)`. Pass the
`ValidatedSession` returned by the canonical validator. The resulting engine
exposes `version` and `at(timeMs)`. The timestamp must be a safe integer from
zero through `session.durationMs`, inclusive. Invalid inputs throw
`RangeError`. Negative zero has the same result as zero.

**Identical dataset + identical engine version + identical integer timestamp = identical logical race state.**
Change the engine version when its logical evaluation semantics change.

For partial historical schema v2 sessions the engine reports version `1.1.0`.
It keeps completion totals inexact from the first tick, exposes prior rank reports
with their observed times and leaves current tyre unavailable. Schema v1 still
uses version `1.0.0` and its original replay semantics.
See the [historical import guide](historical-import.md).

## State and evidence

A result includes the session ID, source origin, engine version, evaluated
timestamp, event coverage, and one state per participant in canonical roster
order. Rank is a field on each participant. Roster position carries no
classification meaning.

Scalar fields contain a value and its evidence or `value: null` with a reason.
Canonical unavailable observations retain their source reason and provenance.
Replay-specific reasons include `not-observed`, `coverage-gap`, and
`no-active-lap`. An event reference includes its ID, timestamp, sequence, type,
and event-level provenance ID. Field-level references identify the provenance
of the individual observation. Starting tyre evidence references the participant
and field provenance. Inspect the corresponding canonical provenance and source
records to resolve those IDs.

## Event reduction

Each query starts from the same initial state and reduces the canonical event
prefix through the requested timestamp, including all events at that timestamp
in ascending sequence. Starting tyre comes from participant metadata.
Classification, current lap and pit status initially await their own evidence.

A classification snapshot replaces rank and status for every participant.
A snapshot's null fields replace previous values. Between snapshots, current
classification represents the latest report in uninterrupted event coverage and
includes its observation timestamp. Status, including `finished`, comes from
these snapshots. Lap completion and the session boundary by themselves leave it
as last reported.

A lap start or sector end supports a current lap number. A lap end records the
observed completion and clears the current lap until another timing observation
supports it. A same-timestamp lap start can immediately establish the next lap.
History records the start, completion, and sector evidence that was observed.
Missing anchors stay null, and missing sectors have no timing record. Canonical
duration values and their provenance are preserved, including null durations
with known endpoints. The best observed lap has the smallest available completed
duration through the query, with ties resolved by the first completion in
canonical order.

A pit entry reports in-pit status and starts a visit. A pit exit reports out-of-pit
status and records its explicit entry link and tyre-change observation. Derive
elapsed pit duration as exit timestamp minus linked entry timestamp when both
endpoints are known and the interval has uninterrupted event coverage. Evidence
identifies the reconstruction method, both events and the entry-link provenance.
Unlinked exits remain separate historical visits with unavailable duration. A
visit with an entry and no observed exit stays open in history through the session
boundary. The tyre field holds the last supported compound
under event updates. A reported compound updates it, `unchanged` retains its
prior availability, and an unavailable change clears it.

## Coverage and recovery

An event gap is active from its start through its end, inclusive. At its start,
classification, current lap, pit status and tyre become unavailable with the
gap as evidence. The most recent classification report, lap records, observed
pit endpoints and starting tyre remain available as historical evidence.
Leaving a gap resumes event coverage. Current fields recover individually from
subsequent observations of those fields. A snapshot restores classification, a
lap start or sector end can restore lap progress, and pit events can restore pit
status. A named tyre compound can restore the tyre field. An unchanged tyre
report leaves an unknown prior compound unavailable.

Lap counts count observed lap-end events. Pit counts count observed exits,
including exits with unavailable entries. Exact counts are scoped to the
session clock through the query and are available while event coverage has been
uninterrupted since zero. After the first gap, observed counts continue and
exact counts remain null. A later lap number supplies no evidence that a
missing lap was completed.

## Indexing and integration

Initialization copies the replay-relevant input, builds the unavailable-provenance
lookup, and merges the already ordered event and gap streams. The index is private.
Each call reduces one prefix into a detached result. Changes to the caller's input
or a previously returned result cannot affect future calls.

Initialization is linear in roster, provenance, events and their payloads, and
gaps. Each seek is linear in the prefix and its classification rows, plus one
roster pass per encountered gap. Direct, forward and reverse evaluation share
the same reducer. The engine stores no playback cursor, checkpoints or clocks.

M3 can consume these states for a timing tower and drive queries from its own
playback clock. Position lookup, interpolation and rendering belong to the
visualization layer. This engine reads timing events, participant starting tyres,
and their coverage and provenance. Its outputs are reported states and
documented elapsed durations.
