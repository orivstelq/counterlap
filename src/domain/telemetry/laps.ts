import type { EventReference } from '../replay/state.ts';
import type { CanonicalSession, RaceEvent } from '../session/schema.ts';
import { lowerBound } from './evidence.ts';

type Start = Extract<RaceEvent, { type: 'lap-start' }>;
type End = Extract<RaceEvent, { type: 'lap-end' }>;

type LapIdentity = { id: string; participantId: string; lap: number; pitEvents: EventReference[] };
export type CompleteLap = LapIdentity & {
  status: 'complete';
  start: EventReference;
  end: EventReference;
  duration: { value: number; provenanceId: string };
  previousEnd: EventReference | null;
  nextStart: EventReference | null;
};
export type TelemetryLap = CompleteLap | (LapIdentity & {
  status: 'partial';
  reason: 'missing-start' | 'missing-finish' | 'missing-duration';
  start: EventReference | null;
  end: EventReference | null;
  duration: End['durationMs'] | null;
});

function ref({ id, timeMs, sequence, type, provenanceId }: RaceEvent): EventReference {
  return { id, timeMs, sequence, type, provenanceId };
}

function compareEvents(a: EventReference, b: EventReference) {
  return a.timeMs - b.timeMs || a.sequence - b.sequence;
}

export function extractTelemetryLaps(session: CanonicalSession): TelemetryLap[] {
  const roster = new Map(session.participants.map(({ id }) => [id, {
    laps: new Map<number, { start?: Start; end?: End }>(), pits: [] as EventReference[],
  }]));
  for (const event of session.events.entries) {
    if (event.type === 'classification') continue;
    const driver = roster.get(event.participantId);
    if (!driver) continue;
    if (event.type === 'pit-entry' || event.type === 'pit-exit') driver.pits.push(ref(event));
    if (event.type !== 'lap-start' && event.type !== 'lap-end') continue;
    const lap = driver.laps.get(event.lap) ?? {};
    if (event.type === 'lap-start') lap.start = event;
    else lap.end = event;
    driver.laps.set(event.lap, lap);
  }

  return [...roster].flatMap(([participantId, { laps, pits }]) => [...laps].map(([lap, timing]): TelemetryLap => {
    const first = timing.start, last = timing.end;
    const start = first ? ref(first) : null;
    const end = last ? ref(last) : null;
    const duration = last ? { ...last.durationMs } : null;
    const inLap = start && end ? pits.slice(
      lowerBound(pits, start.timeMs, (event) => event.timeMs),
      lowerBound(pits, end.timeMs + 1, (event) => event.timeMs),
    ).filter((event) => compareEvents(start, event) <= 0 && compareEvents(event, end) <= 0) : [];
    const identity = { id: participantId + ':' + lap, participantId, lap, pitEvents: inLap };
    if (!start || !end || !duration || duration.value === null) {
      return { ...identity, status: 'partial', start, end, duration,
        reason: !start ? 'missing-start' : !end ? 'missing-finish' : 'missing-duration' };
    }
    const earlier = laps.get(lap - 1)?.end;
    const later = laps.get(lap + 1)?.start;
    return {
      ...identity, status: 'complete', start, end, duration: { value: duration.value, provenanceId: duration.provenanceId },
      previousEnd: earlier?.timeMs === start.timeMs ? ref(earlier) : null,
      nextStart: later?.timeMs === end.timeMs ? ref(later) : null,
    };
  }));
}
