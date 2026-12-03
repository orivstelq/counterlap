# RaceOps specification

RaceOps is the internal codename for an independent, open-source motorsport analysis
workstation. Its purpose is to make race events repeatable, comparisons inspectable,
and strategy assumptions visible. Choose public branding before release.

## V1 scope and architecture

V1 provides interactive deterministic race replay, race classification and a timing
tower, Canvas 2D circuit visualization, distance-aligned driver telemetry, one-stop
and two-stop strategy comparisons, and a provenance and quality inspector. Historical
sessions may be imported locally through OpenF1 using the offline workflow.

The runtime is a static React and strict TypeScript application built with Vite and
npm. It uses CSS variables and CSS Modules. Keep replay, classification, telemetry
and strategy calculations pure and independent of React, rendering and providers.
Python 3 handles future offline synthetic generation and historical normalization.
The browser reads canonical session bundles, with workers introduced when justified.

V1 excludes live feeds, AI features, machine-learning models, Monte Carlo simulation,
a deployed backend, databases, authentication and a FastF1 runtime dependency.
Development and operation must incur zero additional infrastructure or API expense.
Publish no fabricated benchmarks, predictive accuracy claims or analytical results.

## Data and canonical sessions

The public app and its examples use original synthetic data exclusively unless
redistribution rights are explicitly established. Label synthetic sessions clearly.
Keep permitted historical analysis and imports local. Follow [DATA_POLICY.md](DATA_POLICY.md).

The versioned, provider-independent session format must define stable session and
participant IDs, circuit geometry and distance units, and a session-relative integer
millisecond time base. Document units, event ordering and schema compatibility. The
format must represent timing and classification events, lap and pit events, positions,
telemetry, provenance and known coverage or gaps. Validate bundles at their import
boundary. Provider mappings belong in offline adapters.
See the [canonical session format](docs/canonical-session.md) for schema and generator details.
Schema v2 adds partial historical evidence with explicitly unavailable geometry,
event-family completeness and local import receipts. The default public build ships
the original synthetic session. Local file selection requires loopback import mode.
See the [historical import and provenance guide](docs/historical-import.md).

Each field or segment with a distinct basis must identify its provenance and one of
these data classifications:

| Classification | Meaning |
| --- | --- |
| Recorded | Direct input observations or events from the named source. Synthetic source observations remain labeled synthetic. |
| Reconstructed | A derivation supported by available inputs and a documented method, with coverage and limits exposed. |
| Modeled | Output from explicit assumptions or simulation parameters. |
| Unavailable | Missing, invalid, or outside supported coverage, with a reason when known. |

## Replay and classification

**Identical dataset + identical engine version + identical integer timestamp = identical logical race state.**

Results must match across direct seeks, playback, pause and resume, and reverse
scrubbing. Use deterministic ordering for events at the same timestamp with documented
tie-breaks. Rendering cadence, wall-clock time and selection must never affect logical
state. Use authoritative timing and classification events and applicable rules to
derive order and status. Geometric position serves circuit rendering only. Where
evidence is insufficient, represent the result as unavailable. Keep gaps explicit.
Any reconstruction must stay inside supported coverage and identify its method.
See the [replay engine methodology](docs/replay-engine.md) for query and evidence semantics.

## Strategy model

Compare deterministic one-stop and two-stop scenarios using disclosed pit windows,
pit loss, stint pace and tyre degradation assumptions. Show input units, coverage and
assumed conditions with each result. Treat traffic, weather, reliability and safety
car effects as limitations unless a later in-scope model documents and validates them.
Model outputs are scenario estimates. The model makes no predictive accuracy claims.
See the [strategy methodology](docs/strategy-methodology.md) for equations, assumptions and pit-window search.

## Interface and release

Use a desktop-first analytical layout with compact toolbars, sensible information
density, legible system type, tabular numerals and a 4 px spacing grid. Support both
appearances, keyboard use, visible focus, accessible contrast and reduced motion.
Reserve color for selection and meaning. Take interaction and hierarchy cues from
Apple Instruments, Final Cut Pro, MoTeC i2 and Linear while using original design
and assets. Avoid gradients, glass, decorative motion and simulated window chrome.
See the [replay workspace](docs/replay-workspace.md) for the transport and circuit behavior.
See the [telemetry methodology](docs/telemetry-methodology.md) for lap comparison and coverage.

CI runs clean install, type checking, lint, tests and a production build. Test domain
invariants and boundary cases with original fixtures. Verify keyboard behavior,
contrast and both appearances for interface changes. Before release, verify dataset
licenses, provenance, public naming, artifact contents and credential-free operation.
The production build must work without API keys or external race data.

## Milestones

| Milestone | Deliverable |
| --- | --- |
| M0 | Governing docs, repository and CI, accessible shell and appearance tokens. |
| M1 | Canonical session format, validation and original synthetic generation. |
| M2 | Deterministic replay engine and timing-based classification. |
| M3 | Replay controls, timing tower and Canvas 2D circuit view. |
| M4 | Distance-aligned telemetry comparison and coverage handling. |
| M5 | Transparent one-stop and two-stop strategy scenarios. |
| M6 | Provenance and quality inspection, plus local OpenF1 historical import. |
| M7 | Accessibility, reliability, performance and distribution verification for release. |
