# RaceOps

RaceOps is the internal codename for an independent motorsport analysis workstation.
It replays a race deterministically and shows the evidence behind each analytical
result. This project is independent and is unaffiliated with Formula 1, the FIA,
any team, driver, or data provider.

**Public demo** — pending publication approval and deployment verification.

[![Breakwater replay with timing tower, circuit and synchronized playback](docs/assets/replay.jpg)](docs/assets/replay.jpg)

## Workspaces

- **Replay** evaluates a versioned canonical session at a specific millisecond. It uses reported timing for classification and represents gaps explicitly.
- **Telemetry** compares synthetic laps on a shared distance axis, exposes interpolation evidence, and shows time delta where both laps have support. Imported historical samples can be inspected by time.
- **Strategy** compares hypothetical one- and two-stop scenarios with explicit tyre and pit-loss assumptions. It searches bounded windows deterministically.
- **Inspector** surfaces source records, provenance, validation issues, coverage and data limitations.

<details>
<summary>Telemetry, Strategy and Inspector screenshots</summary>

[![Breakwater distance-aligned telemetry showing speed, pedals, gear and lap delta](docs/assets/telemetry.jpg)](docs/assets/telemetry.jpg)

[![Strategy workspace with tyre assumptions, stint windows and modeled time differences](docs/assets/strategy.jpg)](docs/assets/strategy.jpg)

[![Breakwater Inspector with coverage filters and expanded speed provenance](docs/assets/inspector.jpg)](docs/assets/inspector.jpg)

</details>

Open any screenshot for its full resolution. The screenshots use the original synthetic Breakwater session and show the internal
codename. Public screenshots will be recaptured under the approved brand.

## Quick start

Use Node.js 24, npm 11 and Python 3.14. The default Vite build runs as a static
browser application. Python runs the offline tools and the adapter test fixture.

```sh
npm ci
npm run dev
```

Open the loopback URL printed by Vite. To verify the project and build:

```sh
npm run typecheck
npm run lint
npm run test
python3.14 -m unittest discover -s tests/python
python3.14 tools/check_synthetic_session.py
npm run build
python3.14 tools/audit_public_build.py
npm audit
```

The reproducibility check regenerates Breakwater and compares it byte-for-byte.
See the [canonical session guide](docs/canonical-session.md#breakwater-fixture-and-regeneration)
for the generation command and file layout.

## Architecture and data

Python normalizes local provider responses into versioned canonical bundles.
The TypeScript runtime validator checks their shape and evidence relationships
before a React workspace can use them. Pure replay, position, telemetry, strategy
and inspection modules are separated from React, Canvas and SVG.
See the [architecture overview](docs/architecture.md).

The public build ships only original Breakwater data. For permitted historical
analysis, run the [OpenF1 tools](docs/historical-import.md), serve the application
on loopback with `npm run dev -- --mode local-import --host 127.0.0.1`, and open
the normalized JSON in Inspector. The raw cache and historical files stay local.

Historical imports support partial timing, rank reports and compatible time-based
signals. Circuit geometry, distance-aligned comparisons and exact pit endpoints
require evidence the current adapter cannot establish. Strategy values are
hypothetical and use the assumptions entered in the workspace.

Original software is [Apache-2.0](LICENSE). The original Breakwater dataset is
CC0-1.0. Third-party historical data retains its own terms and is subject to
[DATA_POLICY.md](DATA_POLICY.md). The production build includes the runtime
dependency notices.

[Replay engine](docs/replay-engine.md) · [Replay workspace](docs/replay-workspace.md) ·
[Telemetry](docs/telemetry-methodology.md) · [Strategy](docs/strategy-methodology.md) ·
[Historical import and provenance](docs/historical-import.md) · [Contributing](CONTRIBUTING.md) ·
[Release preparation](docs/release.md)
