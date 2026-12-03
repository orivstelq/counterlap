# Strategy methodology

Strategy model **1.0.0** compares illustrative one-stop and two-stop scenarios.
The preset uses a hypothetical 20-lap race. Breakwater is a separate four-lap
synthetic source session. Preset pace, degradation and pit-loss values are
illustrative inputs without calibration to any session. Every scenario result has
the `modeled` classification and includes the model version and limitations.

## Inputs and public API

The pure TypeScript entry point is `src/domain/strategy/engine.ts`.

- `evaluateStrategy({ assumptions, plan })` evaluates an explicit plan with
  `compounds` in stint order and one or two `stops` after completed laps.
- `searchStrategy({ assumptions, plan })` takes ordered `compounds` and one
  inclusive `{ fromLap, toLap }` window per stop. The result reports the feasible
  candidate count and the best modeled plan, or an infeasible status.
- `validateComparison(input)` validates and returns a normalized request.
  `compareStrategies(input)` also validates, then evaluates both plans with
  shared `assumptions`. Use `{ mode, assumptions, oneStop, twoStop }` with
  `mode: 'explicit'` for entered stops or `mode: 'windows'` for search.
- Results use `{ ok: true, value }` for accepted inputs and
  `{ ok: false, issues: [{ field, message }] }` for malformed inputs. A valid
  search with no feasible pair returns `status: 'infeasible'` and candidate
  counts without a comparison estimate.

`assumptions` contains `raceLaps` (integer 2–200), `pitLossMs` (integer
0–600,000) and `compounds`. Each of `soft`, `medium` and `hard` has
`basePaceMs` (integer 1–600,000) and `degradationMsPerLap` (integer 0–120,000).
Stops use strictly increasing completed laps in `[1, raceLaps − 1]`. Each stint
has at least one lap, so a two-stop plan requires at least three laps.
The bounds keep every intermediate and total in safe integer range. Even
the conservative bound for a total is 2,509,200,000 ms.

Time fields in the workspace accept seconds with a decimal point and up to
three fractional digits. The form pads the fractional part to convert exactly
to integer milliseconds and rejects extra precision. Lap fields accept whole
lap numbers. Model inputs are validated without clamping. Repeated compounds
are allowed, and each stop still fits a fresh set.

## Calculation

For compound `c` and completed tyre age `a` at the start of a lap:

```text
drivingMs = basePaceMs[c] + degradationMsPerLap[c] × a
raceTimeMs = Σ drivingMs + Σ incrementalPitLossMs
stintDrivingMs(n, c) = n × basePaceMs[c] + degradationMsPerLap[c] × n(n − 1) / 2
```

Tyre age starts at zero and resets on the lap after each stop. Incremental pit
loss is extra elapsed time relative to ordinary driving pace. An observed
pit-entry-to-exit duration measures a different quantity. The model charges
the loss once, on the completed lap immediately before the next stint.
That loss is included in the outgoing stint’s time and the cumulative time at
the stop boundary. Results include per-lap age, driving pace, pit loss and
cumulative time alongside the stint and race breakdowns.

Search keeps the compound sequences fixed. It enumerates inclusive stop windows
in ascending lap order and scores feasible combinations with lookup tables
computed from the closed-form stint equation. Equal costs keep the
lexicographically earliest stop laps. Explicit evaluation is O(n) in race
length. Search is O(n + W₁) for one stop or O(n + W₁ + C) for two stops, where W₁
is the first window width and C is the number of feasible ordered pairs.
C is at most 19,701 at 200 laps. The engine uses O(n) space and materializes
per-lap details only for explicit plans and the selected search results.

The comparison uses **two-stop elapsed time minus one-stop elapsed time** at
each completed lap and at the finish. A positive result favors the one-stop
estimate, a negative result favors the two-stop estimate and zero is a tie.
The base pace, degradation and pit-loss differences sum exactly to the final
difference.

## Worked checks

The preset uses 80,000 ms fresh pace, 200 ms per lap of age, and 20,000 ms of
pit loss on a 20-lap horizon. The one-stop plan stops at lap 10. The two-stop
plan stops at laps 7 and 14.

| Scenario | Base driving | Degradation | Pit loss | Total |
| --- | ---: | ---: | ---: | ---: |
| One stop, 10 + 10 laps | 1,600,000 ms | 18,000 ms | 20,000 ms | 1,638,000 ms |
| Two stop, 7 + 7 + 6 laps | 1,600,000 ms | 11,400 ms | 40,000 ms | 1,651,400 ms |
| Two stop minus one stop | 0 ms | −6,600 ms | +20,000 ms | +13,400 ms |

With 6,600 ms pit loss, both explicit plans take 1,624,600 ms. With zero pit
loss, the two-stop plan is 6,600 ms lower. The default windows are laps 7–13
for one stop and laps 5–10 and 10–15 for two stops. They produce 7 one-stop
and 35 two-stop candidates, and select lap 10 and laps 6/13 respectively.

## Workspace

Edit the shared assumptions and each plan, then evaluate entered stops or
search the windows. Editing clears the previous comparison until the next
evaluation. Reset restores and evaluates the example. The shared completed-lap
cursor is operated by clicking either plot or by using the labeled slider with
the arrow, Home and End keys. The plots use discrete modeled lap values.
Solid and dashed traces distinguish scenarios, and pit marks indicate where
incremental loss is charged. The driving-pace plot shows base plus
degradation. The cumulative delta and numerical lap inspection include pit
loss. Stint labels and the breakdown table provide textual equivalents.

The model assumes fresh tyres and constant conditions. Traffic, safety cars,
red flags, weather, reliability, fuel-mass evolution, tyre warm-up, nonlinear
degradation and tyre-life prediction are outside its scope. Competition
regulations and tyre allocation rules are outside the model. Results illustrate
the entered assumptions and carry no predictive accuracy claims.

## Measured engine cost

Single run on Apple M2, 8 GiB RAM, macOS arm64, Node.js 24.14.1. Each case used
100 untimed warm-up calls and 31 timed batches using `performance.now()`.
Values are the median and 95th percentile of per-batch mean
`compareStrategies` latency, including validation and output allocation.
The 200-lap cases use preset pace and losses, with entered stops at lap 100
versus 67/134 and inclusive windows 1–199 for every search stop.

| Case | Calls per batch | Search candidates (one/two) | Median | P95 |
| --- | ---: | ---: | ---: | ---: |
| 20-lap entered plans | 500 | — | 0.009 ms | 0.015 ms |
| 20-lap default windows | 500 | 7 / 35 | 0.015 ms | 0.016 ms |
| 200-lap entered plans | 100 | — | 0.030 ms | 0.032 ms |
| 200-lap full windows | 50 | 199 / 19,701 | 0.099 ms | 0.108 ms |

These measurements cover the domain engine on one machine. Browser layout and
rendering are outside the timings.
