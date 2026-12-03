import { describe, expect, it } from 'vitest';
import { compareStrategies, evaluateStrategy, searchStrategy, STRATEGY_LIMITS,
  STRATEGY_MODEL_VERSION, validateComparison } from '../src/domain/strategy/engine.ts';
import type { Assumptions, ExplicitPlan, WindowPlan } from '../src/domain/strategy/engine.ts';
import type { StrategyValidation } from '../src/domain/strategy/inputs.ts';
import { exampleDraft, parseSeconds, runDraft } from '../src/app/strategy/draft.ts';

function common(raceLaps = 20, pitLossMs = 20_000, basePaceMs = 80_000, degradationMsPerLap = 200): Assumptions {
  return { raceLaps, pitLossMs, compounds: {
    soft: { basePaceMs, degradationMsPerLap },
    medium: { basePaceMs, degradationMsPerLap },
    hard: { basePaceMs, degradationMsPerLap },
  } };
}

const one: ExplicitPlan = { compounds: ['soft', 'medium'], stops: [10] };
const two: ExplicitPlan = { compounds: ['soft', 'medium', 'hard'], stops: [7, 14] };

function read<T>(result: StrategyValidation<T>): T {
  if (!result.ok) throw new Error(JSON.stringify(result.issues));
  return result.value;
}
function fields(result: StrategyValidation<unknown>) {
  if (result.ok) throw new Error('Expected invalid strategy input');
  return result.issues.map((issue) => issue.field);
}
function modeled(result: ReturnType<typeof compareStrategies>) {
  const value = read(result);
  if (value.status !== 'modeled') throw new Error('Expected a modeled comparison');
  return value;
}
function entered(assumptions = common()) {
  return { mode: 'explicit', assumptions, oneStop: one, twoStop: two };
}

describe('explicit strategy', () => {
  it('matches the 20-lap totals and resets tyre age after each charged stop', () => {
    const result = modeled(compareStrategies(entered()));
    expect(result).toMatchObject({ classification: 'modeled', modelVersion: STRATEGY_MODEL_VERSION, lowerTime: 'one-stop' });
    expect(result.oneStop.stints.map(({ fromLap, toLap, totalMs }) => [fromLap, toLap, totalMs]))
      .toEqual([[1, 10, 829_000], [11, 20, 809_000]]);
    expect(result.oneStop.totals).toEqual({ baseMs: 1_600_000, degradationMs: 18_000, pitLossMs: 20_000, totalMs: 1_638_000 });
    expect(result.twoStop.totals).toEqual({ baseMs: 1_600_000, degradationMs: 11_400, pitLossMs: 40_000, totalMs: 1_651_400 });
    expect(result.difference).toEqual({ baseMs: 0, degradationMs: -6_600, pitLossMs: 20_000, totalMs: 13_400 });
    expect(result.twoStop.laps[0]).toMatchObject({ tyreAge: 0, drivingMs: 80_000, cumulativeMs: 80_000 });
    expect(result.twoStop.laps[6]).toMatchObject({ tyreAge: 6, drivingMs: 81_200, pitAfterLap: true,
      pitLossMs: 20_000, totalMs: 101_200, cumulativeMs: 584_200 });
    expect(result.twoStop.laps[7]).toMatchObject({ compound: 'medium', tyreAge: 0, pitAfterLap: false, pitLossMs: 0 });
    expect(result.twoStop.laps[14]).toMatchObject({ compound: 'hard', tyreAge: 0, pitLossMs: 0 });
    expect(result.oneStop.laps[10]).toMatchObject({ tyreAge: 0 });
    expect(result.twoStop.laps.filter((lap) => lap.pitAfterLap).map((lap) => lap.lap)).toEqual([7, 14]);
    expect(result.cumulativeDelta[5]).toEqual({ lap: 6, differenceMs: 0 });
    expect(result.cumulativeDelta[6]).toEqual({ lap: 7, differenceMs: 20_000 });
    expect(result.cumulativeDelta.at(-1)).toEqual({ lap: 20, differenceMs: result.difference.totalMs });
  });

  it('applies the correct pace and degradation for each compound', () => {
    const assumptions: Assumptions = { raceLaps: 5, pitLossMs: 1_200, compounds: {
      soft: { basePaceMs: 10_000, degradationMsPerLap: 100 },
      medium: { basePaceMs: 11_000, degradationMsPerLap: 40 },
      hard: { basePaceMs: 12_000, degradationMsPerLap: 0 },
    } };
    const result = modeled(compareStrategies({ mode: 'explicit', assumptions,
      oneStop: { compounds: ['hard', 'soft'], stops: [2] },
      twoStop: { compounds: ['soft', 'medium', 'hard'], stops: [1, 3] },
    }));
    expect(result.oneStop.laps.map(({ totalMs }) => totalMs)).toEqual([12_000, 13_200, 10_000, 10_100, 10_200]);
    expect(result.twoStop.stints.map(({ totalMs }) => totalMs)).toEqual([11_200, 23_240, 24_000]);
    expect(result.oneStop.totals.totalMs).toBe(55_500);
    expect(result.twoStop.totals.totalMs).toBe(58_440);
    expect(result.difference).toEqual({ baseMs: 2_000, degradationMs: -260, pitLossMs: 1_200, totalMs: 2_940 });
    expect(result.cumulativeDelta.map(({ differenceMs }) => differenceMs)).toEqual([-800, -3_000, -760, 1_140, 2_940]);
  });

  it('supports an exact tie and a lower two-stop estimate, including zero losses', () => {
    const tie = modeled(compareStrategies(entered(common(20, 6_600))));
    expect(tie).toMatchObject({ lowerTime: 'equal', difference: { totalMs: 0 } });
    expect(tie.oneStop.totals.totalMs).toBe(1_624_600);
    const freeStops = modeled(compareStrategies(entered(common(20, 0))));
    expect(freeStops).toMatchObject({ lowerTime: 'two-stop', difference: { totalMs: -6_600 } });
    expect(freeStops.cumulativeDelta.at(-1)?.differenceMs).toBe(-6_600);
    const constant = modeled(compareStrategies(entered(common(20, 0, 80_000, 0))));
    expect(constant.cumulativeDelta.map(({ differenceMs }) => differenceMs)).toEqual(Array(20).fill(0));
    expect(constant.twoStop.laps[6]).toMatchObject({ pitAfterLap: true, pitLossMs: 0, degradationMs: 0 });
  });

  it('returns independent snapshots and leaves authored assumptions and plans untouched', () => {
    const input = { assumptions: common(), plan: structuredClone(one) };
    const original = structuredClone(input);
    const prior = read(evaluateStrategy(input));
    expect(prior.assumptions).toEqual(input.assumptions);
    prior.assumptions.compounds.soft.basePaceMs = 1;
    prior.plan.stops[0] = 1;
    prior.laps[0]!.tyreAge = 90;
    prior.limitations.length = 0;
    expect(read(evaluateStrategy(input))).toMatchObject({
      plan: one, assumptions: original.assumptions, totals: { totalMs: 1_638_000 },
    });
    expect(input).toEqual(original);
  });
});

describe('strategy input validation', () => {
  it('rejects malformed requests and validates race length and arithmetic bounds', () => {
    expect(fields(validateComparison(null))).toEqual(['comparison']);
    expect(fields(validateComparison({ ...entered(), mode: 'random' }))).toEqual(['mode']);
    for (const raceLaps of [0, 201, 12.5, NaN, Infinity]) {
      expect(fields(validateComparison(entered(common(raceLaps))))).toContain('assumptions.raceLaps');
    }
    const assumptions = common(20, -1);
    assumptions.compounds.soft.basePaceMs = 0;
    assumptions.compounds.medium.basePaceMs = Number.MAX_SAFE_INTEGER;
    assumptions.compounds.medium.degradationMsPerLap = -1;
    assumptions.compounds.hard.degradationMsPerLap = Infinity;
    expect(fields(validateComparison(entered(assumptions)))).toEqual([
      'assumptions.pitLossMs', 'assumptions.compounds.soft.basePaceMs', 'assumptions.compounds.medium.basePaceMs',
      'assumptions.compounds.medium.degradationMsPerLap', 'assumptions.compounds.hard.degradationMsPerLap',
    ]);
    expect(fields(validateComparison(entered(common(20, 1.5))))).toEqual(['assumptions.pitLossMs']);
  });

  it('rejects unsupported compounds, wrong counts and empty or unordered stints', () => {
    const plan = (compounds: unknown[], stops: number[]) => evaluateStrategy({ assumptions: common(), plan: { compounds, stops } });
    expect(fields(plan(['wet', 'soft'], [10]))).toEqual(['plan.compounds.0']);
    expect(fields(plan(['soft'], [10]))).toEqual(['plan.compounds']);
    expect(fields(plan(['soft'], []))).toEqual(['plan.stops']);
    for (const stops of [[7, 7], [10, 2], [2, 20], [2, 3.5]]) {
      expect(fields(plan(two.compounds, stops))).toEqual(['plan.stops.1']);
    }
    expect(fields(plan(one.compounds, [0]))).toEqual(['plan.stops.0']);
    expect(fields(validateComparison({ ...entered(), oneStop: two }))).toEqual(['oneStop.stops']);
    const minimal = read(evaluateStrategy({ assumptions: common(2), plan: { compounds: ['soft', 'soft'], stops: [1] } }));
    expect(minimal.laps.map((lap) => lap.tyreAge)).toEqual([0, 0]);
  });

  it('converts decimal seconds exactly, preserves zeros and rejects invalid draft values', () => {
    expect(['80.001', '.2', ' 6.600 ', '0', '20.012'].map(parseSeconds)).toEqual([80_001, 200, 6_600, 0, 20_012]);
    expect(['-1', '20.0001', 'NaN', '1e3', '', '9007199254740995'].map(parseSeconds)).toEqual(Array(6).fill(NaN));
    const form = exampleDraft();
    expect(modeled(runDraft(form, 'explicit')).difference.totalMs).toBe(13_400);
    form['assumptions.pitLossMs'] = '6.6';
    expect(modeled(runDraft(form, 'explicit')).difference.totalMs).toBe(0);
    form['twoStop.stops.1'] = '';
    expect(fields(runDraft(form, 'explicit'))).toEqual(['twoStop.stops.1']);
    expect(modeled(runDraft(exampleDraft(), 'explicit')).difference.totalMs).toBe(13_400);
  });
});

const window = (fromLap: number, toLap: number) => ({ fromLap, toLap });

describe('pit-window search', () => {
  it('counts inclusive feasible candidates and selects lexicographically earliest ties', () => {
    const assumptions = common(8, 0, 80_000, 0);
    const onePlan = { compounds: one.compounds, windows: [window(2, 4)] };
    const twoPlan = { compounds: two.compounds, windows: [window(2, 4), window(3, 5)] };
    expect(read(searchStrategy({ assumptions, plan: onePlan }))).toMatchObject({
      status: 'found', candidatesEvaluated: 3, strategy: { plan: { stops: [2] } },
    });
    expect(read(searchStrategy({ assumptions, plan: twoPlan }))).toMatchObject({
      status: 'found', candidatesEvaluated: 6, strategy: { plan: { stops: [2, 3] } },
    });
    expect(modeled(runDraft(exampleDraft(), 'windows')).search).toMatchObject({
      oneStop: { candidatesEvaluated: 7, strategy: { plan: { stops: [10] } } },
      twoStop: { candidatesEvaluated: 35, strategy: { plan: { stops: [6, 13] } } },
    });
  });

  it('distinguishes malformed windows from a well-formed unavailable comparison', () => {
    const assumptions = common(8);
    const oneStop = { compounds: one.compounds, windows: [window(2, 4)] };
    const bad = { compounds: two.compounds, windows: [window(4, 3), window(2.5, 8)] };
    expect(fields(searchStrategy({ assumptions, plan: bad }))).toEqual([
      'plan.windows.0.toLap', 'plan.windows.1.fromLap', 'plan.windows.1.toLap',
    ]);
    const twoStop = { compounds: two.compounds, windows: [window(4, 6), window(1, 4)] };
    const result = read(compareStrategies({ mode: 'windows', assumptions, oneStop, twoStop }));
    expect(result).toMatchObject({ status: 'infeasible',
      search: { oneStop: { candidatesEvaluated: 3 }, twoStop: { status: 'infeasible', candidatesEvaluated: 0 } },
    });
    expect(result).not.toHaveProperty('difference');
  });

  it('agrees with an independent lap-by-lap exhaustive calculation for varied small races', () => {
    function reference(assumptions: Assumptions, plan: WindowPlan) {
      const candidates: { stops: number[]; time: number }[] = [];
      function visit(stops: number[]) {
        const bounds = plan.windows[stops.length];
        if (bounds) {
          for (let stop = bounds.fromLap; stop <= bounds.toLap; stop++) {
            if (stop > (stops.at(-1) ?? 0)) visit([...stops, stop]);
          }
          return;
        }
        let stint = 0;
        let age = 0;
        let time = 0;
        for (let lap = 1; lap <= assumptions.raceLaps; lap++) {
          const tyre = assumptions.compounds[plan.compounds[stint]!];
          time += tyre.basePaceMs + tyre.degradationMsPerLap * age++;
          if (stops.includes(lap)) { stint++; age = 0; time += assumptions.pitLossMs; }
        }
        candidates.push({ stops, time });
      }
      visit([]);
      candidates.sort((a, b) => a.time - b.time);
      return { count: candidates.length, best: candidates[0]! };
    }

    for (const raceLaps of [4, 7, 10]) {
      const assumptions = common(raceLaps, 12_345, 82_100, 0);
      assumptions.compounds.soft = { basePaceMs: 80_300, degradationMsPerLap: 712 };
      assumptions.compounds.hard = { basePaceMs: 83_190, degradationMsPerLap: 17 };
      for (const plan of [
        { compounds: one.compounds, windows: [window(1, raceLaps - 1)] },
        { compounds: two.compounds, windows: [window(1, raceLaps - 1), window(2, raceLaps - 1)] },
        { compounds: [...two.compounds].reverse(), windows: [window(1, 2), window(2, raceLaps - 1)] },
      ]) {
        const expected = reference(assumptions, plan);
        expect(read(searchStrategy({ assumptions, plan }))).toMatchObject({
          status: 'found', candidatesEvaluated: expected.count,
          strategy: { plan: { stops: expected.best.stops }, totals: { totalMs: expected.best.time } },
        });
      }
    }
  });

  it('keeps maximum-length search bounded and extreme explicit sums exact', () => {
    const assumptions = common(STRATEGY_LIMITS.maxLaps, STRATEGY_LIMITS.maxPitLossMs,
      STRATEGY_LIMITS.maxBasePaceMs, STRATEGY_LIMITS.maxDegradationMs);
    const full = window(1, 199);
    const result = modeled(compareStrategies({ mode: 'windows', assumptions,
      oneStop: { compounds: one.compounds, windows: [full] },
      twoStop: { compounds: two.compounds, windows: [full, full] },
    }));
    expect(result.search).toMatchObject({ oneStop: { candidatesEvaluated: 199 }, twoStop: { candidatesEvaluated: 19_701 } });
    expect(result.twoStop.plan.stops).toEqual([66, 133]);
    const extreme = read(evaluateStrategy({ assumptions, plan: { ...two, stops: [1, 2] } }));
    expect(extreme.totals).toEqual({ baseMs: 120_000_000, degradationMs: 2_340_360_000, pitLossMs: 1_200_000,
      totalMs: 2_461_560_000 });
    expect(extreme.laps.at(-1)?.cumulativeMs).toBe(extreme.totals.totalMs);
  });
});
