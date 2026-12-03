import type { CanonicalSession } from '../session/schema.ts';

export const DRY_COMPOUNDS = ['soft', 'medium', 'hard'] as const satisfies readonly NonNullable<
  CanonicalSession['participants'][number]['startingTyre']['value']
>[];
export type DryCompound = (typeof DRY_COMPOUNDS)[number];

export const STRATEGY_LIMITS = {
  minLaps: 2, maxLaps: 200, maxBasePaceMs: 600_000, maxDegradationMs: 120_000, maxPitLossMs: 600_000,
} as const;

type CompoundAssumption = { basePaceMs: number; degradationMsPerLap: number };
export type Assumptions = {
  raceLaps: number;
  pitLossMs: number;
  compounds: Record<DryCompound, CompoundAssumption>;
};

export type ExplicitPlan = { compounds: DryCompound[]; stops: number[] };
export type PitWindow = { fromLap: number; toLap: number };
export type WindowPlan = { compounds: DryCompound[]; windows: PitWindow[] };

type ComparisonRequest = { assumptions: Assumptions } & (
  | { mode: 'explicit'; oneStop: ExplicitPlan; twoStop: ExplicitPlan }
  | { mode: 'windows'; oneStop: WindowPlan; twoStop: WindowPlan }
);

export type StrategyIssue = { field: string; message: string };
export type StrategyValidation<T> = { ok: true; value: T } | { ok: false; issues: StrategyIssue[] };

function validation() {
  const issues: StrategyIssue[] = [];

  function issue(field: string, message: string) {
    issues.push({ field, message });
    return undefined;
  }

  function record(raw: unknown, field: string): Record<string, unknown> | undefined {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
      return issue(field, 'Enter a valid set of fields.');
    }
    return raw as Record<string, unknown>;
  }

  function integer(raw: unknown, field: string, min: number, max: number, seconds = false): number | undefined {
    if (typeof raw !== 'number' || !Number.isSafeInteger(raw) || raw < min || raw > max) {
      return issue(field, seconds
        ? 'Enter ' + (min / 1000) + '–' + (max / 1000) + ' s with up to three decimal places.'
        : 'Enter a whole lap number from ' + min + ' to ' + max + '.');
    }
    return raw === 0 ? 0 : raw;
  }

  function assumptions(input: unknown): Assumptions | undefined {
    const raw = record(input, 'assumptions');
    if (!raw) return undefined;
    const raceLaps = integer(raw.raceLaps, 'assumptions.raceLaps', STRATEGY_LIMITS.minLaps, STRATEGY_LIMITS.maxLaps);
    const pitLossMs = integer(raw.pitLossMs, 'assumptions.pitLossMs', 0, STRATEGY_LIMITS.maxPitLossMs, true);
    const compounds = record(raw.compounds, 'assumptions.compounds');
    if (!compounds) return undefined;
    const [soft, medium, hard] = DRY_COMPOUNDS.map((compound) => {
      const field = 'assumptions.compounds.' + compound;
      const assumption = record(compounds[compound], field);
      if (!assumption) return undefined;
      const basePaceMs = integer(assumption.basePaceMs, field + '.basePaceMs', 1, STRATEGY_LIMITS.maxBasePaceMs, true);
      const degradationMsPerLap = integer(assumption.degradationMsPerLap, field + '.degradationMsPerLap',
        0, STRATEGY_LIMITS.maxDegradationMs, true);
      return basePaceMs === undefined || degradationMsPerLap === undefined ? undefined : { basePaceMs, degradationMsPerLap };
    });
    if (raceLaps === undefined || pitLossMs === undefined || !soft || !medium || !hard) return undefined;
    return { raceLaps, pitLossMs, compounds: { soft, medium, hard } };
  }

  function stopCount(raw: unknown, field: string, expected?: 1 | 2): number | undefined {
    if (!Array.isArray(raw) || (expected === undefined ? raw.length !== 1 && raw.length !== 2 : raw.length !== expected)) {
      return issue(field, expected === undefined ? 'Supply one or two entries.' : 'Supply exactly ' + expected + ' entries.');
    }
    return raw.length;
  }

  function compounds(raw: unknown, field: string, count: number): DryCompound[] | undefined {
    if (!Array.isArray(raw) || raw.length !== count) return issue(field, 'Supply exactly ' + count + ' stint compounds.');
    const result: DryCompound[] = [];
    for (let i = 0; i < count; i++) {
      const compound = DRY_COMPOUNDS.find((name) => name === raw[i]);
      if (compound) result.push(compound);
      else issue(field + '.' + i, 'Select soft, medium, or hard.');
    }
    return result.length === count ? result : undefined;
  }

  function explicit(input: unknown, field: string, raceLaps: number | undefined, expected?: 1 | 2): ExplicitPlan | undefined {
    const raw = record(input, field);
    if (!raw) return undefined;
    const count = stopCount(raw.stops, field + '.stops', expected);
    if (count === undefined || !Array.isArray(raw.stops)) return undefined;
    const tyres = compounds(raw.compounds, field + '.compounds', count + 1);
    const stops: number[] = [];
    for (let i = 0; i < count; i++) {
      const path = field + '.stops.' + i;
      const stop = integer(raw.stops[i], path, 1, (raceLaps ?? STRATEGY_LIMITS.maxLaps) - 1);
      if (stop === undefined) continue;
      const previous = stops.at(-1);
      if (previous !== undefined && stop <= previous) {
        issue(path, 'Each stop must follow the previous stop so every stint has at least one lap.');
      }
      stops.push(stop);
    }
    if (!tyres || stops.length !== count || raceLaps === undefined) return undefined;
    return { compounds: tyres, stops };
  }

  function windowPlan(input: unknown, field: string, raceLaps: number | undefined, expected?: 1 | 2): WindowPlan | undefined {
    const raw = record(input, field);
    if (!raw) return undefined;
    const count = stopCount(raw.windows, field + '.windows', expected);
    if (count === undefined || !Array.isArray(raw.windows)) return undefined;
    const tyres = compounds(raw.compounds, field + '.compounds', count + 1);
    const windows: PitWindow[] = [];
    for (let i = 0; i < count; i++) {
      const path = field + '.windows.' + i;
      const window = record(raw.windows[i], path);
      if (!window) continue;
      const max = (raceLaps ?? STRATEGY_LIMITS.maxLaps) - 1;
      const fromLap = integer(window.fromLap, path + '.fromLap', 1, max);
      const toLap = integer(window.toLap, path + '.toLap', 1, max);
      if (fromLap === undefined || toLap === undefined) continue;
      if (toLap < fromLap) issue(path + '.toLap', 'The last lap must be on or after the first lap.');
      windows.push({ fromLap, toLap });
    }
    if (!tyres || windows.length !== count || raceLaps === undefined) return undefined;
    return { compounds: tyres, windows };
  }

  function finish<T>(value: T | undefined): StrategyValidation<T> {
    if (issues.length || value === undefined) return { ok: false, issues };
    return { ok: true, value };
  }

  return { issue, record, assumptions, explicit, windowPlan, finish };
}

export function validateComparison(input: unknown): StrategyValidation<ComparisonRequest> {
  const validate = validation();
  const raw = validate.record(input, 'comparison');
  let value: ComparisonRequest | undefined;
  if (raw) {
    const assumptions = validate.assumptions(raw.assumptions);
    if (raw.mode === 'explicit') {
      const oneStop = validate.explicit(raw.oneStop, 'oneStop', assumptions?.raceLaps, 1);
      const twoStop = validate.explicit(raw.twoStop, 'twoStop', assumptions?.raceLaps, 2);
      if (assumptions && oneStop && twoStop) value = { mode: 'explicit', assumptions, oneStop, twoStop };
    } else if (raw.mode === 'windows') {
      const oneStop = validate.windowPlan(raw.oneStop, 'oneStop', assumptions?.raceLaps, 1);
      const twoStop = validate.windowPlan(raw.twoStop, 'twoStop', assumptions?.raceLaps, 2);
      if (assumptions && oneStop && twoStop) value = { mode: 'windows', assumptions, oneStop, twoStop };
    } else validate.issue('mode', 'Select entered stops or pit-window search.');
  }
  return validate.finish(value);
}

export function validateExplicit(input: unknown): StrategyValidation<{ assumptions: Assumptions; plan: ExplicitPlan }> {
  const validate = validation();
  const raw = validate.record(input, 'strategy');
  const assumptions = raw && validate.assumptions(raw.assumptions);
  const plan = raw && validate.explicit(raw.plan, 'plan', assumptions?.raceLaps);
  return validate.finish(assumptions && plan ? { assumptions, plan } : undefined);
}

export function validateWindows(input: unknown): StrategyValidation<{ assumptions: Assumptions; plan: WindowPlan }> {
  const validate = validation();
  const raw = validate.record(input, 'strategy');
  const assumptions = raw && validate.assumptions(raw.assumptions);
  const plan = raw && validate.windowPlan(raw.plan, 'plan', assumptions?.raceLaps);
  return validate.finish(assumptions && plan ? { assumptions, plan } : undefined);
}
