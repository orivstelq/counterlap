# Architecture

The application is a static React and TypeScript workspace. It has one canonical
data boundary and four analytical views. The public build needs only its original
Breakwater asset. The OpenF1 adapter is an offline-capable Python command-line tool
used in the local workflow.

```mermaid
flowchart LR
    Synthetic["Python fixture generator"] --> Breakwater["Bundled Breakwater JSON"]
    Provider["Permitted OpenF1 responses"] --> Cache["Ignored local cache"]
    Cache --> Adapter["Offline Python normalization"]
    Adapter --> File["Canonical JSON file, selected locally"]
    Breakwater --> Validation["TypeScript runtime validator"]
    File --> Validation
    Validation --> Replay["Replay and position"]
    Validation --> Telemetry["Distance or time-based telemetry"]
    Validation --> Inspector["Provenance and quality"]
    Inputs["Illustrative assumptions"] --> Strategy["Strategy evaluation and search"]
    Replay --> UI["React workspaces"]
    Telemetry --> UI
    Inspector --> UI
    Strategy --> UI
```

## Canonical boundary

Schema v1 describes Breakwater geometry, timing events, centreline positions and
compatible telemetry. Schema v2 represents partial historical evidence with an
unavailable circuit, timestamped rank reports, and normalized source signals.
The runtime checks field shapes, IDs, references, units, event ordering,
coverage and provenance. Each timed observation carries its evidence basis.

The browser receives the canonical object after runtime validation. Provider
credentials and raw responses stay outside the app. The command-line adapter
verifies provider TLS certificates and caches bounded responses under an ignored
directory. The browser never connects to the provider.

## Time and analysis

Replay state depends only on the validated dataset, replay engine version and
integer session time. The engine derives classification from timing evidence.
Position evaluation can reconstruct centreline progress between supported
observations, separate from classification.

Telemetry aligns eligible laps against supported circuit distances. Explicit gaps
break traces, and gear remains discrete. Historical telemetry displays exact
time-based samples. Strategy evaluates independent integer-millisecond assumptions,
enumerates ordered stop candidates and reports its results as modeled. Inspector
resolves event and field evidence, reports actual coverage and pages the results.

## Browser state and distribution

React retains workspace selections across navigation. Leaving Replay pauses its
animation loop. Replacing a session resets session-bound state, and appearance
and strategy assumptions remain independent. Canvas draws the synthetic circuit,
and SVG plots have keyboard-operated and textual analytical alternatives.

The default build uses relative asset paths and carries only Breakwater as
dataset content. Local file selection requires an opt-in `local-import` build on
a loopback hostname. Imported sessions are memory-only. The release artifact
audit checks the public file inventory, dataset bytes and build mode.
See the [release guide](release.md) for the publication boundary.
