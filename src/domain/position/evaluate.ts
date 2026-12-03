import type { CanonicalSession, RaceEvent } from '../session/schema.ts';

type LapTiming = Extract<RaceEvent, { type: 'lap-start' | 'lap-end' }>;
type SampleSupport = { timeMs: number; provenanceId: string };
type MissingReason = 'position-gap' | 'event-gap' | 'outside-samples' | 'missing-sample' | 'unsupported-crossing' | 'unsupported-geometry';

type Crossing = { timeMs: number; lapEndId: string; lapStartId: string; provenanceIds: [string, string] };

export type Position =
  | { kind: 'sample'; distanceM: number; source: SampleSupport }
  | {
    kind: 'reconstructed';
    distanceM: number;
    method: 'linear-time';
    samples: [SampleSupport, SampleSupport];
    crossing: Crossing | null;
  }
  | { kind: 'unavailable'; reason: MissingReason; provenanceIds: string[] };

function unavailable(reason: MissingReason, ...provenanceIds: string[]): Position {
  return { kind: 'unavailable', reason, provenanceIds };
}

function interpolate(from: number, to: number, start: number, end: number, at: number) {
  return from + (to - from) * ((at - start) / (end - start));
}

export function createPositionEvaluator(session: CanonicalSession) {
  const series = new Map(session.positions.map((item) => [item.participantId, item]));
  const timing = new Map<string, LapTiming[]>();
  for (const event of session.events.entries) {
    if (event.type === 'lap-start' || event.type === 'lap-end') {
      const lapEvents = timing.get(event.participantId);
      if (lapEvents) lapEvents.push(event);
      else timing.set(event.participantId, [event]);
    }
  }
  const length = session.circuit.geometry.points.at(-1)?.distanceM ?? 0;

  return (participantId: string, timeMs: number): Position => {
    if (!Number.isSafeInteger(timeMs) || timeMs < 0 || timeMs > session.durationMs) return unavailable('outside-samples');
    const track = series.get(participantId);
    if (!track) return unavailable('outside-samples');
    const gap = track.coverage.gaps.find((item) => item.startMs <= timeMs && item.endMs >= timeMs);
    if (gap) return unavailable('position-gap', gap.provenanceId);
    const index = track.samples.findIndex((sample) => sample.timeMs >= timeMs);
    const right = track.samples[index];
    if (!right) return unavailable('outside-samples');

    const rightValue = right.distanceM.value;
    const rightSource = { timeMs: right.timeMs, provenanceId: right.distanceM.provenanceId };
    if (right.timeMs === timeMs) {
      return rightValue === null ? unavailable('missing-sample', rightSource.provenanceId)
        : { kind: 'sample', distanceM: rightValue, source: rightSource };
    }

    const left = track.samples[index - 1];
    if (!left) return unavailable('outside-samples');
    const leftValue = left.distanceM.value;
    const leftSource = { timeMs: left.timeMs, provenanceId: left.distanceM.provenanceId };
    const samples: [SampleSupport, SampleSupport] = [leftSource, rightSource];
    if (!track.coverage.observed.some((item) => item.startMs <= left.timeMs && item.endMs >= right.timeMs)) {
      const interrupted = track.coverage.gaps.filter((item) => item.startMs < right.timeMs && item.endMs > left.timeMs);
      return unavailable('position-gap', ...interrupted.map((item) => item.provenanceId));
    }
    if (leftValue === null || rightValue === null) {
      return unavailable('missing-sample', ...samples.filter((_, i) =>
        (i === 0 ? leftValue : rightValue) === null).map((source) => source.provenanceId));
    }
    const clockGap = session.events.coverage.gaps.find((item) => item.startMs <= right.timeMs && item.endMs >= left.timeMs);
    if (clockGap) return unavailable('event-gap', clockGap.provenanceId);

    const lapEvents = timing.get(participantId) ?? [];
    // A finish-line distance at the left endpoint can need its simultaneous crossing pair.
    const cuts = lapEvents.filter((event) => event.timeMs <= right.timeMs
      && (event.timeMs > left.timeMs || (event.timeMs === left.timeMs && leftValue === length)));
    const [end, start] = cuts;
    const finishAtRight = cuts.length === 1 && end?.type === 'lap-end'
      && end.timeMs === right.timeMs && rightValue === length;
    if ((cuts.length === 0 || finishAtRight) && leftValue <= rightValue) {
      return { kind: 'reconstructed', method: 'linear-time', samples, crossing: null,
        distanceM: interpolate(leftValue, rightValue, left.timeMs, right.timeMs, timeMs) };
    }
    if (cuts.length !== 2 || end?.type !== 'lap-end' || start?.type !== 'lap-start'
      || end.timeMs !== start.timeMs || start.lap !== end.lap + 1
      || (end.timeMs === right.timeMs && rightValue !== 0 && rightValue !== length)) {
      return unavailable('unsupported-crossing', leftSource.provenanceId, rightSource.provenanceId);
    }

    const crossing: Crossing = { timeMs: end.timeMs, lapEndId: end.id, lapStartId: start.id,
      provenanceIds: [end.provenanceId, start.provenanceId] };
    return {
      kind: 'reconstructed', method: 'linear-time', samples, crossing,
      distanceM: timeMs < end.timeMs
        ? interpolate(leftValue, length, left.timeMs, end.timeMs, timeMs)
        : interpolate(0, rightValue, end.timeMs, right.timeMs, timeMs),
    };
  };
}
