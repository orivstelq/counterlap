import type { CanonicalSession, TelemetryChannel } from '../session/schema.ts';
import type { AlignedTime, alignLap } from './alignment.ts';
import type { CompleteLap } from './laps.ts';
import { lowerBound, missing } from './evidence.ts';
import type { evidenceReader, Missing, SampleEvidence } from './evidence.ts';

export const TELEMETRY_CHANNELS = ['speed', 'throttle', 'brake', 'gear'] as const satisfies readonly TelemetryChannel[];

export type ChannelValue = {
  kind: 'exact' | 'reconstructed';
  value: number;
  alignment: Exclude<AlignedTime, Missing>;
  samples: SampleEvidence[];
} | Missing;

type TelemetrySeries = CanonicalSession['telemetry']['series'][number];

// Roundoff tolerance for a projected time landing on an integer source timestamp.
const timeEpsilon = 1e-7;

export function prepareChannel(
  channel: TelemetryChannel, series: TelemetrySeries | undefined, lap: CompleteLap,
  alignment: ReturnType<typeof alignLap>, read: ReturnType<typeof evidenceReader>,
) {
  if (!series) return { available: false, distances: [] as number[], at: (): ChannelValue => missing('unsupported-channel') };
  const start = lap.start.timeMs, end = lap.end.timeMs;
  const samples = series.samples.slice(
    lowerBound(series.samples, start + (alignment.acceptStartSample ? 0 : 1), (sample) => sample.timeMs),
    lowerBound(series.samples, end + (alignment.acceptEndSample ? 1 : 0), (sample) => sample.timeMs),
  );
  const { gaps, observed } = series.coverage;
  const times = samples.map((sample) => sample.timeMs);
  for (const intervals of [gaps, observed]) {
    const first = lowerBound(intervals, start, (span) => span.endMs);
    for (let i = first; i < intervals.length; i++) {
      const span = intervals[i];
      if (!span || span.startMs > end) break;
      times.push(Math.max(start, span.startMs), Math.min(end, span.endMs));
    }
  }
  const distances = times.flatMap((timeMs) => {
    const distance = alignment.distanceAt(timeMs);
    return distance === undefined ? [] : [distance];
  });

  function at(position: AlignedTime): ChannelValue {
    if (position.kind === 'unavailable') return position;
    const { timeMs } = position;
    const gap = gaps[lowerBound(gaps, timeMs, (item) => item.endMs)];
    if (gap && gap.startMs <= timeMs) return missing('channel-gap', gap.provenanceId);

    const index = lowerBound(samples, timeMs - timeEpsilon, (sample) => sample.timeMs);
    const right = samples[index];
    if (right && Math.abs(right.timeMs - timeMs) <= timeEpsilon) {
      const value = right.value.value;
      if (value === null) return missing('channel-sample', right.value.provenanceId);
      return { kind: position.kind, value, alignment: position, samples: [read(right.timeMs, right.value)] };
    }

    const left = samples[index - 1];
    if (!left || !right) return missing('outside-channel');
    const interval = observed[lowerBound(observed, left.timeMs, (item) => item.endMs)];
    if (!interval || interval.startMs > left.timeMs || interval.endMs < right.timeMs) {
      const between = gaps[lowerBound(gaps, left.timeMs, (item) => item.endMs)];
      return missing('channel-gap', ...(between && between.startMs < right.timeMs ? [between.provenanceId] : []));
    }
    const a = left.value.value, b = right.value.value;
    if (a === null || b === null) return missing('channel-sample',
      ...[left, right].filter((sample) => sample.value.value === null).map((sample) => sample.value.provenanceId));
    if (channel === 'gear') return missing('gear-between-samples');
    const fraction = (timeMs - left.timeMs) / (right.timeMs - left.timeMs);
    return {
      kind: 'reconstructed', value: a + (b - a) * fraction, alignment: position,
      samples: [read(left.timeMs, left.value), read(right.timeMs, right.value)],
    };
  }

  return { available: true, distances, at };
}
