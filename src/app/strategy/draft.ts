import { compareStrategies, DRY_COMPOUNDS } from '../../domain/strategy/engine.ts';

export type StrategyDraft = Record<string, string>;
export type StrategyMode = 'explicit' | 'windows';
export type ScenarioKey = 'oneStop' | 'twoStop';

export function exampleDraft(): StrategyDraft {
  return {
    'assumptions.raceLaps': '20',
    'assumptions.pitLossMs': '20',
    ...Object.fromEntries(DRY_COMPOUNDS.flatMap((compound) => [
      ['assumptions.compounds.' + compound + '.basePaceMs', '80'],
      ['assumptions.compounds.' + compound + '.degradationMsPerLap', '0.2'],
    ])),
    'oneStop.compounds.0': 'soft',
    'oneStop.compounds.1': 'medium',
    'oneStop.stops.0': '10',
    'oneStop.windows.0.fromLap': '7',
    'oneStop.windows.0.toLap': '13',
    'twoStop.compounds.0': 'soft',
    'twoStop.compounds.1': 'medium',
    'twoStop.compounds.2': 'hard',
    'twoStop.stops.0': '7',
    'twoStop.stops.1': '14',
    'twoStop.windows.0.fromLap': '5',
    'twoStop.windows.0.toLap': '10',
    'twoStop.windows.1.fromLap': '10',
    'twoStop.windows.1.toLap': '15',
  };
}

export function parseSeconds(text: string): number {
  const trimmed = text.trim();
  if (!/^(?:\d+(?:\.\d{1,3})?|\.\d{1,3})$/.test(trimmed)) return NaN;
  const [whole = '', fraction = ''] = trimmed.split('.');
  const value = Number(whole) * 1000 + Number(fraction.padEnd(3, '0'));
  return Number.isSafeInteger(value) ? value : NaN;
}

function parseLaps(text: string) {
  const value = text.trim();
  return /^\d+$/.test(value) ? Number(value) : NaN;
}

export function runDraft(draft: StrategyDraft, mode: StrategyMode) {
  const field = (key: string) => draft[key] ?? '';
  const laps = (key: string) => parseLaps(field(key));
  const seconds = (key: string) => parseSeconds(field(key));
  function scenario(key: ScenarioKey, stops: 1 | 2) {
    const compounds = Array.from({ length: stops + 1 }, (_, i) => field(key + '.compounds.' + i));
    return mode === 'explicit'
      ? { compounds, stops: Array.from({ length: stops }, (_, i) => laps(key + '.stops.' + i)) }
      : { compounds, windows: Array.from({ length: stops }, (_, i) => ({
        fromLap: laps(key + '.windows.' + i + '.fromLap'), toLap: laps(key + '.windows.' + i + '.toLap'),
      })) };
  }

  return compareStrategies({
    mode,
    assumptions: {
      raceLaps: laps('assumptions.raceLaps'), pitLossMs: seconds('assumptions.pitLossMs'),
      compounds: Object.fromEntries(DRY_COMPOUNDS.map((compound) => {
        const key = 'assumptions.compounds.' + compound;
        return [compound, {
          basePaceMs: seconds(key + '.basePaceMs'),
          degradationMsPerLap: seconds(key + '.degradationMsPerLap'),
        }];
      })),
    },
    oneStop: scenario('oneStop', 1), twoStop: scenario('twoStop', 2),
  });
}

export type StrategyRun = ReturnType<typeof runDraft>;
