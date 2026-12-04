# v0.1.0 release verification

The isolated staged-tree export had neither historical files nor installed
skills. Clean install, type checking, lint, 105 Vitest tests, 15 Python tests,
fixture regeneration, production build and the artifact audit passed. All eight
artifact hashes matched the workspace build. The isolated artifact passed the
nested-path browser checks with the network disconnected after load.

## Browser and accessibility

Chrome 158.0.8127.108 and Playwright WebKit 27.2 ran the default production
artifact on a nested loopback path. WebKit testing used Playwright's engine.
The available Firefox builds, including the matching 159.0 build, could not
open a profile under macOS process restrictions. Firefox behavior remains
unverified. This run did not use the Safari application.

All four public workspaces were exercised at 1440×900, 1280×800, 1024×768,
768×1024, 390×844 and 320 px width with 200% text. The checks covered Light,
Dark and System appearance, theme persistence, focus and native keyboard
controls, heading and table roles, textual evidence for plots, reduced-motion
preferences and navigation state. No unintended horizontal page overflow,
console errors, external network requests or post-load offline requests were
observed in the tested flows. The Replay table retained seven accessible
headers at 200% text, including the layout where headers are visually hidden.
Sampled text contrast was at least 6.57:1 in Light and 7.75:1 in Dark
across the four workspaces. The checks sample accessibility behavior and do
not establish full WCAG conformance or cover every assistive technology.

The opt-in nested build loaded the permitted 5,272,079-byte historical bundle
offline in both engines. A malformed import preserved Breakwater, a successful
import initialized historical Replay and Telemetry, and return to Breakwater
reset playback. Historical rank times and exact time-based readings were checked.
Only the appearance key persisted in local storage. Neither an import query
parameter nor the loopback origin enabled imports in the default build.
A failed Breakwater fixture response was followed by a successful Retry test.

The four JPEGs in [docs/assets](assets/) were recaptured from the Counterlap
production build with Breakwater. The README images have alt text and link to
full resolution. Chrome and Playwright WebKit verified the 16 px favicon and
the toolbar in Light and Dark at 1440, 390 and 320 px, including 200% text at
320 px. The wordmark measured 18.12:1 in Light and 14.67:1 in Dark against the
toolbar background. Neither engine reported console errors or horizontal
overflow in those checks.

## Privacy and licensing

The baseline review enumerated the remote refs and local refs, including two
local tooling refs. The remote advertised only `main`. The scan checked
reachable blobs and commit identities for common credential formats, private
machine paths, restricted directories, dataset and cache signatures, and media.
It found no credential matches, private machine paths, provider data or
unexpected media. Commit identity addresses use the GitHub noreply form.
The release review repeated the scan with the staged artifacts, including the
four intentional synthetic screenshots. This is a repository review, not an
independent security certification.

The npm registry audit reported zero known advisories for the lockfile on
December 3, 2026. The three browser dependencies are React 19.3.1, React DOM
19.3.1 and Scheduler 0.28.0, all MIT, with their notices in the static artifact.
The development and optional dependency inventory includes MIT, Apache-2.0,
BSD-2-Clause, BSD-3-Clause, ISC, BlueOak-1.0.0 and MPL-2.0. Installed package
metadata matched the lockfile where both declared a license, and every locked
package had a license identifier. Development packages are outside the published
artifact. The optional Vite preload polyfill is omitted from this single-entry
build. Project software ships with its Apache-2.0 license. Breakwater declares
CC0-1.0. No third-party historical redistribution rights were established.

The Pages workflow consumes only the default build after fixture regeneration
and the static audit, which checks the build mode, known file inventory, relative
references, dataset bytes and licenses. Loopback-only file selection remains an
explicit build opt-in. Provider retrieval remains an offline-tool operation with
verified TLS. GitHub Pages settings, release tags and publication were left alone.

## Artifact inventory

Sizes are in bytes for the approved Counterlap build. Gzip is a local
deterministic compression measurement independent of hosting headers.

| Artifact | Raw | Gzip |
| --- | ---: | ---: |
| Entry HTML | 1,212 | 548 |
| JavaScript | 352,403 | 105,863 |
| CSS | 52,418 | 8,831 |
| Breakwater JSON | 163,765 | 7,165 |
| Apache license | 11,358 | 3,968 |
| Third-party notices | 3,429 | 770 |
| Counterlap SVG mark | 509 | 295 |
| robots.txt | 26 | 46 |

Breakwater SHA-256 is
`6b39eec360ad4955cd7481d9913ca7840fb5745f988f6a914816e09e86327e13`.
The artifact ships no source maps, historical bundles or downloaded skills.

## Domain measurements

Apple M2, 8 GiB RAM, macOS arm64, Node.js 24.14.1. Domain timings used
`performance.now()` after 12 warm-up calls. The values are the median and P95
of per-operation means across 20 batches. This measures the same domain
modules used by the production build, outside browser layout and network.

| Operation | Calls per batch | Median (ms) | P95 (ms) |
| --- | ---: | ---: | ---: |
| Breakwater replay plus positions for all drivers | 750 | 0.004 | 0.007 |
| Historical replay query | 100 | 0.644 | 0.684 |
| Breakwater lap comparison | 40 | 0.841 | 0.866 |
| Strategy example evaluation | 400 | 0.013 | 0.018 |
| Strategy example pit search (7 / 35 candidates) | 300 | 0.020 | 0.021 |
| Breakwater Inspector speed filter | 100 | 0.118 | 0.135 |
| Historical Inspector speed filter | 10 | 8.593 | 9.246 |
| Historical canonical validation, parsed JSON | 2 | 47.499 | 55.005 |
| Historical exact samples and 30-second point windows | 450 | 0.008 | 0.009 |

## Production loading, rendering and lifecycle

M7 baseline measurements used Chrome 158 on the same machine, headless at
1440×900. A local HTTP server
served the default entry under `/raceops/` with no WAN latency. Startup was
measured from navigation until the Breakwater heading, Canvas and replay
cursor were available in 12 fresh browser contexts. The test served raw
assets. The gzip column above characterizes potential deployment transfer
sizes. It is separate from the startup measurements.

| Operation | Samples | Median (ms) | P95 (ms) |
| --- | ---: | ---: | ---: |
| Fresh context to usable Replay | 12 | 86.8 | 179.6 |
| Seek to two browser animation ticks | 24 | 29.45 | 31.00 |
| Playback frame intervals | 599 | 16.70 | 16.80 |
| Offline historical file selection and validation | 12 | 154.3 | 179.1 |

The seek measure includes display scheduling and two animation ticks. It is
not a CPU or paint-duration measurement. Ten seconds of sustained playback at
4× reached 39,994 ms. Instrumentation saw at most one scheduled Replay frame
and zero pending frames after leaving the workspace or reaching the exact end.

Across 12 offline cycles of historical import, workspace navigation and return
to Breakwater, DOM node counts stayed near 4,210 and listener counts were stable
at the comparable checkpoints. Chrome heap usage measurements after forced
collection were 7.37 MB before import, 14.31 MB after two cycles, 14.64 MB after
six and 14.80 MB after twelve. A subsequent collection returned the heap to
8.17 MB. This short run found no continuing accumulation. It does not establish
long-session memory behavior for arbitrary provider bundles.
