import { validateComparison, validateExplicit, validateWindows } from './inputs.ts';
import type { Assumptions, DryCompound, ExplicitPlan, StrategyValidation, WindowPlan } from './inputs.ts';

export { DRY_COMPOUNDS, STRATEGY_LIMITS, validateComparison } from './inputs.ts';
export type { Assumptions, DryCompound, ExplicitPlan, PitWindow, StrategyIssue, WindowPlan } from './inputs.ts';

export const STRATEGY_MODEL_VERSION = '1.0.0';
export const MODEL_LIMITS = [
  'Fresh tyres at the start and after each stop. Compound pace and linear degradation stay constant.',
  'Traffic, safety cars, red flags, weather changes, reliability, and fuel-mass evolution are outside the model.',
  'Tyre warm-up, nonlinear degradation cliffs, and tyre-life prediction are outside the model.',
  'Repeated compounds are allowed. Competition regulations and tyre allocation rules are outside the model.',
] as const;

export type TimeComponents = {
  baseMs: number;
  degradationMs: number;
  pitLossMs: number;
  totalMs: number;
};

type LapResult = TimeComponents & {
  lap: number;
  stint: number;
  compound: DryCompound;
  tyreAge: number;
  drivingMs: number;
  pitAfterLap: boolean;
  cumulativeMs: number;
};

type StintResult = TimeComponents & {
  stint: number;
  compound: DryCompound;
  fromLap: number;
  toLap: number;
};

export type ModeledStrategy = {
  classification: 'modeled';
  modelVersion: typeof STRATEGY_MODEL_VERSION;
  limitations: string[];
  assumptions: Assumptions;
  plan: ExplicitPlan;
  stints: StintResult[];
  laps: LapResult[];
  totals: TimeComponents;
};

type SearchResult = {
  status: 'found';
  candidatesEvaluated: number;
  windows: WindowPlan['windows'];
  strategy: ModeledStrategy;
} | {
  status: 'infeasible';
  candidatesEvaluated: 0;
  windows: WindowPlan['windows'];
};

export type StrategyComparison = {
  status: 'modeled';
  classification: 'modeled';
  modelVersion: typeof STRATEGY_MODEL_VERSION;
  mode: 'explicit' | 'windows';
  oneStop: ModeledStrategy;
  twoStop: ModeledStrategy;
  difference: TimeComponents;
  cumulativeDelta: { lap: number; differenceMs: number }[];
  lowerTime: 'one-stop' | 'two-stop' | 'equal';
  search: { oneStop: SearchResult; twoStop: SearchResult } | null;
};

type UnavailableComparison = {
  status: 'infeasible';
  search: { oneStop: SearchResult; twoStop: SearchResult };
};

function components(baseMs: number, degradationMs: number, pitLossMs: number): TimeComponents {
  const totalMs = baseMs + degradationMs + pitLossMs;
  if (!Number.isSafeInteger(totalMs)) throw new RangeError('Modeled time exceeded the safe integer range.');
  return { baseMs, degradationMs, pitLossMs, totalMs };
}

function add(a: TimeComponents, b: TimeComponents): TimeComponents {
  return components(a.baseMs + b.baseMs, a.degradationMs + b.degradationMs, a.pitLossMs + b.pitLossMs);
}

function materialize(assumptions: Assumptions, plan: ExplicitPlan): ModeledStrategy {
  let totals = components(0, 0, 0);
  const laps: LapResult[] = [];
  const stints: StintResult[] = [];
  let fromLap = 1;

  for (const [index, compound] of plan.compounds.entries()) {
    const toLap = plan.stops[index] ?? assumptions.raceLaps;
    const stint = index + 1;
    const { basePaceMs, degradationMsPerLap } = assumptions.compounds[compound];
    let stintTotal = components(0, 0, 0);
    for (let lap = fromLap; lap <= toLap; lap++) {
      const tyreAge = lap - fromLap;
      const pitAfterLap = lap === toLap && toLap < assumptions.raceLaps;
      const cost = components(basePaceMs, degradationMsPerLap * tyreAge, pitAfterLap ? assumptions.pitLossMs : 0);
      stintTotal = add(stintTotal, cost);
      totals = add(totals, cost);
      laps.push({ lap, stint, compound, tyreAge, drivingMs: cost.baseMs + cost.degradationMs, pitAfterLap,
        ...cost, cumulativeMs: totals.totalMs });
    }
    stints.push({ stint, compound, fromLap, toLap, ...stintTotal });
    fromLap = toLap + 1;
  }

  return {
    classification: 'modeled', modelVersion: STRATEGY_MODEL_VERSION, limitations: [...MODEL_LIMITS],
    assumptions: structuredClone(assumptions), plan: structuredClone(plan), stints, laps, totals,
  };
}

function search(assumptions: Assumptions, plan: WindowPlan): SearchResult {
  const longest = assumptions.raceLaps;
  const costs = plan.compounds.map((compound) => {
    const { basePaceMs, degradationMsPerLap } = assumptions.compounds[compound];
    return Array.from({ length: longest + 1 }, (_, laps) =>
      laps * basePaceMs + degradationMsPerLap * (laps * (laps - 1) / 2));
  });

  const [first, second] = plan.windows;
  const [firstCost, secondCost, thirdCost] = costs;
  if (!first || !firstCost || !secondCost) throw new Error('Validated pit windows are missing.');
  let candidatesEvaluated = 0;
  let best = Infinity;
  let bestStops: number[] | undefined;
  const pit = assumptions.pitLossMs;

  // Lookup indexes are positive stint lengths bounded by the validated race length.
  function cost(table: number[], length: number) {
    const value = table[length];
    if (value === undefined) throw new RangeError('Stint length exceeded the validated race length.');
    return value;
  }
  for (let a = first.fromLap; a <= first.toLap; a++) {
    const leading = cost(firstCost, a);
    if (second && thirdCost) {
      for (let b = Math.max(second.fromLap, a + 1); b <= second.toLap; b++) {
        const total = leading + cost(secondCost, b - a) + cost(thirdCost, longest - b) + 2 * pit;
        candidatesEvaluated++;
        if (total < best) { best = total; bestStops = [a, b]; }
      }
    } else {
      const total = leading + cost(secondCost, longest - a) + pit;
      candidatesEvaluated++;
      if (total < best) { best = total; bestStops = [a]; }
    }
  }
  const windows = structuredClone(plan.windows);
  if (!bestStops) return { status: 'infeasible', candidatesEvaluated: 0, windows };
  return { status: 'found', candidatesEvaluated, windows,
    strategy: materialize(assumptions, { compounds: plan.compounds, stops: bestStops }) };
}

function combine(oneStop: ModeledStrategy, twoStop: ModeledStrategy, searches: StrategyComparison['search']): StrategyComparison {
  const a = oneStop.totals, b = twoStop.totals;
  const difference = components(b.baseMs - a.baseMs, b.degradationMs - a.degradationMs, b.pitLossMs - a.pitLossMs);
  const cumulativeDelta = oneStop.laps.map((lap, index) => {
    const other = twoStop.laps[index];
    if (!other) throw new Error('Compared strategies must have the same race length.');
    return { lap: lap.lap, differenceMs: other.cumulativeMs - lap.cumulativeMs };
  });
  return {
    status: 'modeled', classification: 'modeled', modelVersion: STRATEGY_MODEL_VERSION,
    mode: searches ? 'windows' : 'explicit', oneStop, twoStop, difference, cumulativeDelta, search: searches,
    lowerTime: difference.totalMs === 0 ? 'equal' : difference.totalMs > 0 ? 'one-stop' : 'two-stop',
  };
}

export function evaluateStrategy(input: unknown): StrategyValidation<ModeledStrategy> {
  const result = validateExplicit(input);
  return result.ok ? { ok: true, value: materialize(result.value.assumptions, result.value.plan) } : result;
}

export function searchStrategy(input: unknown): StrategyValidation<SearchResult> {
  const result = validateWindows(input);
  return result.ok ? { ok: true, value: search(result.value.assumptions, result.value.plan) } : result;
}

export function compareStrategies(input: unknown): StrategyValidation<StrategyComparison | UnavailableComparison> {
  const result = validateComparison(input);
  if (!result.ok) return result;
  const { assumptions } = result.value;
  if (result.value.mode === 'explicit') {
    return { ok: true, value: combine(materialize(assumptions, result.value.oneStop),
      materialize(assumptions, result.value.twoStop), null) };
  }
  const oneStop = search(assumptions, result.value.oneStop);
  const twoStop = search(assumptions, result.value.twoStop);
  const searches = { oneStop, twoStop };
  const value = oneStop.status === 'found' && twoStop.status === 'found'
    ? combine(oneStop.strategy, twoStop.strategy, searches)
    : { status: 'infeasible' as const, search: searches };
  return { ok: true, value };
}
