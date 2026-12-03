import type { CanonicalSession, TelemetryChannel } from '../session/schema.ts';
import { alignLap } from './alignment.ts';
import type { AlignedTime } from './alignment.ts';
import { prepareChannel, TELEMETRY_CHANNELS } from './channels.ts';
import { evidenceReader, lowerBound } from './evidence.ts';
import type { Missing, SampleEvidence } from './evidence.ts';
import { extractTelemetryLaps } from './laps.ts';
import type { CompleteLap } from './laps.ts';

export { TELEMETRY_CHANNELS } from './channels.ts';
export { extractTelemetryLaps } from './laps.ts';
export type { ChannelValue } from './channels.ts';
export type { MissingReason } from './evidence.ts';
export type { CompleteLap, TelemetryLap } from './laps.ts';

type Span = { startM: number; endM: number };
type Value = { kind: 'exact' | 'reconstructed'; value: number; samples?: SampleEvidence[] } | Missing;

export type DeltaValue = {
  kind: 'exact' | 'reconstructed';
  value: number;
  reference: Exclude<AlignedTime, Missing>;
  comparison: Exclude<AlignedTime, Missing>;
} | Missing;

export type TraceSegment = { fromM: number; toM: number; fromValue: number; toValue: number };
export type Trace<T extends Value> = {
  values: T[];
  segments: TraceSegment[];
  supported: Span[];
  unavailable: (Span & { reason: Missing['reason']; provenanceIds: string[] })[];
  exactCount: number;
  sourceCount: number;
  continuousM: number;
};

function trace<T extends Value>(axis: number[], evaluate: (distanceM: number) => T, discrete = false): Trace<T> {
  const values = axis.map(evaluate);
  const segments: TraceSegment[] = [];
  const supported: Span[] = [];
  const unavailable: Trace<T>['unavailable'] = [];

  function appendMissing(startM: number, endM: number, value: Missing, joins: boolean) {
    const prior = unavailable.at(-1);
    if (joins && prior?.endM === startM && prior.reason === value.reason
      && prior.provenanceIds.join(',') === value.provenanceIds.join(',')) prior.endM = endM;
    else unavailable.push({ startM, endM, reason: value.reason, provenanceIds: value.provenanceIds });
  }

  let continuousM = 0;
  for (let i = 1; i < axis.length; i++) {
    const startM = axis[i - 1], endM = axis[i], left = values[i - 1], right = values[i];
    if (startM === undefined || endM === undefined || !left || !right) continue;
    const midpoint = evaluate((startM + endM) / 2);
    if (midpoint.kind === 'unavailable') {
      appendMissing(startM, endM, midpoint, left.kind === 'unavailable');
    } else if (!discrete) {
      const previous = supported.at(-1);
      if (previous?.endM === startM && left.kind !== 'unavailable') previous.endM = endM;
      else supported.push({ startM, endM });
      continuousM += endM - startM;

      // Draw a visible break at an unavailable knot, using supported interior evaluations.
      const inset = Math.min(0.6, (endM - startM) / 4);
      const fromM = left.kind === 'unavailable' ? startM + inset : startM;
      const toM = right.kind === 'unavailable' ? endM - inset : endM;
      const from = fromM === startM ? left : evaluate(fromM);
      const to = toM === endM ? right : evaluate(toM);
      if (from.kind !== 'unavailable' && to.kind !== 'unavailable') {
        segments.push({ fromM, toM, fromValue: from.value, toValue: to.value });
      }
    }
  }
  // Preserve isolated unavailable knots and their evidence without counting them as distance.
  const isolated: Trace<T>['unavailable'] = [];
  for (const [i, value] of values.entries()) {
    const d = axis[i];
    if (d === undefined || value.kind !== 'unavailable') continue;
    const near = unavailable[lowerBound(unavailable, d, (item) => item.endM)];
    if (!near || d < near.startM || d > near.endM || near.reason !== value.reason
      || near.provenanceIds.join(',') !== value.provenanceIds.join(',')) {
      isolated.push({ startM: d, endM: d, reason: value.reason, provenanceIds: value.provenanceIds });
    }
  }
  unavailable.push(...isolated);
  unavailable.sort((a, b) => a.startM - b.startM || a.endM - b.endM);
  const sourceIds = new Set<string>();
  for (const value of values) {
    if (value.kind !== 'unavailable' && value.samples?.length === 1) {
      const source = value.samples[0];
      if (source) sourceIds.add(source.timeMs + ':' + source.provenanceId);
    }
  }
  return { values, segments, supported, unavailable, continuousM,
    exactCount: values.filter((value) => value.kind === 'exact').length, sourceCount: sourceIds.size };
}

function difference(a: AlignedTime, b: AlignedTime): DeltaValue {
  if (a.kind === 'unavailable') return a;
  if (b.kind === 'unavailable') return b;
  return { kind: a.kind === 'exact' && b.kind === 'exact' ? 'exact' : 'reconstructed',
    value: b.elapsedMs - a.elapsedMs, reference: a, comparison: b };
}

export function createTelemetryAnalysis(session: CanonicalSession) {
  const laps = extractTelemetryLaps(session);
  const complete = new Map(laps.filter((lap) => lap.status === 'complete').map((lap) => [lap.id, lap]));
  const positions = new Map(session.positions.map((series) => [series.participantId, series]));
  const channels = new Map(session.telemetry.series.map((series) => [series.participantId + ':' + series.channel, series]));
  const read = evidenceReader(session);
  const lengthM = session.circuit.geometry.points.at(-1)?.distanceM ?? 0;

  function prepare(lap: CompleteLap) {
    const series = positions.get(lap.participantId);
    if (!series) throw new Error('Validated lap is missing a position series.');
    const alignment = alignLap(lap, series, session.events.coverage, lengthM, read);
    return {
      alignment,
      channels: TELEMETRY_CHANNELS.map((channel) => ({
        channel, ...prepareChannel(channel, channels.get(lap.participantId + ':' + channel), lap, alignment, read),
      })),
    };
  }

  return {
    laps: structuredClone(laps), lengthM,
    compare(referenceId: string, comparisonId: string) {
      const timingA = complete.get(referenceId), timingB = complete.get(comparisonId);
      if (!timingA || !timingB) return null;
      const reference = structuredClone(timingA), comparison = timingA === timingB ? reference : structuredClone(timingB);
      const a = prepare(reference), b = reference === comparison ? a : prepare(comparison);
      const step = Math.max(5, lengthM / 512);
      const measurements = new Set([0, lengthM, ...a.alignment.distances, ...b.alignment.distances]);
      for (let d = step; d < lengthM; d += step) measurements.add(d);
      for (const channel of [...a.channels, ...b.channels]) {
        for (const d of channel.distances) measurements.add(Math.max(0, Math.min(lengthM, d)));
      }

      const distances = [...measurements].sort((left, right) => left - right);
      function channelResult(profile: typeof a, channel: TelemetryChannel) {
        const series = profile.channels.find((item) => item.channel === channel);
        if (!series) throw new Error('Expected a telemetry channel profile.');
        return { available: series.available,
          ...trace(distances, (d) => series.at(profile.alignment.at(d)), channel === 'gear') };
      }

      return {
        reference, comparison, lengthM, distances, totalDeltaMs: comparison.duration.value - reference.duration.value,
        channels: TELEMETRY_CHANNELS.map((channel) => ({
          channel, reference: channelResult(a, channel), comparison: channelResult(b, channel),
        })),
        delta: trace(distances, (d) => difference(a.alignment.at(d), b.alignment.at(d))),
      };
    },
  };
}

export type TelemetryAnalysis = ReturnType<typeof createTelemetryAnalysis>;
export type LapComparison = NonNullable<ReturnType<TelemetryAnalysis['compare']>>;
