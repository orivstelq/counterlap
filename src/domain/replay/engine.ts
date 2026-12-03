import type { CanonicalSession, Observation, RaceEvent, ValidatedSession } from '../session/schema.ts';
import type {
  EventGap, EventReference, ObservationEvidence, ParticipantState, RaceState, ReplayValue, SourceUnavailableReason,
  Unavailable,
} from './state.ts';

export type { LapRecord, ParticipantState, PitVisit, RaceState, ReplayValue } from './state.ts';

export const REPLAY_ENGINE_VERSION = '1.0.0';
export const PARTIAL_REPLAY_ENGINE_VERSION = '1.1.0';

export type ReplayEngine = {
  readonly version: typeof REPLAY_ENGINE_VERSION | typeof PARTIAL_REPLAY_ENGINE_VERSION;
  at(timeMs: number): RaceState;
};

type Action = { timeMs: number; event: RaceEvent } | { timeMs: number; gap: EventGap };
type ReadObservation = <T>(observation: Observation<T>, evidence: ObservationEvidence) => ReplayValue<T>;

function orderedActions(entries: RaceEvent[], gaps: EventGap[]): Action[] {
  const actions: Action[] = [];
  let gapIndex = 0;
  for (const event of entries) {
    let gap = gaps[gapIndex];
    while (gap && gap.startMs < event.timeMs) {
      actions.push({ timeMs: gap.startMs, gap });
      gap = gaps[++gapIndex];
    }
    actions.push({ timeMs: event.timeMs, event });
  }
  for (const gap of gaps.slice(gapIndex)) actions.push({ timeMs: gap.startMs, gap });
  return actions;
}

function eventReference({ id, type, timeMs, sequence, provenanceId }: RaceEvent): EventReference {
  return { id, type, timeMs, sequence, provenanceId };
}

function eventEvidence(event: EventReference, provenanceId = event.provenanceId): ObservationEvidence {
  return { kind: 'event', event, provenanceId };
}

function notObserved(): Unavailable {
  return { value: null, reason: 'not-observed', evidence: null };
}

function acrossGap(gap: EventGap): Unavailable {
  return { value: null, reason: 'coverage-gap', evidence: { kind: 'gap', gap } };
}

function initialParticipant(
  { id, startingTyre }: Pick<CanonicalSession['participants'][number], 'id' | 'startingTyre'>,
  read: ReadObservation,
): ParticipantState {
  const tyre = read(startingTyre, { kind: 'starting-tyre', participantId: id, provenanceId: startingTyre.provenanceId });
  return {
    participantId: id,
    classification: { rank: notObserved(), status: notObserved(), latestReport: null },
    laps: { current: notObserved(), history: [], latestCompleted: null, bestObserved: null, completed: { observed: 0, exact: 0 } },
    pit: { status: notObserved(), visits: [], completed: { observed: 0, exact: 0 } },
    startingTyre: tyre,
    tyre,
  };
}

function applyGap(participants: ParticipantState[], gap: EventGap) {
  const unavailable = acrossGap(gap);
  for (const participant of participants) {
    participant.classification.rank = unavailable;
    participant.classification.status = unavailable;
    participant.laps.current = unavailable;
    participant.laps.completed.exact = null;
    if (participant.pit.status.value === 'in-pit') {
      const visit = participant.pit.visits.at(-1);
      if (visit) visit.durationMs = unavailable;
    }
    participant.pit.status = unavailable;
    participant.pit.completed.exact = null;
    participant.tyre = unavailable;
  }
}

function applyLap(
  participant: ParticipantState, event: Extract<RaceEvent, { lap: number }>,
  reference: EventReference, read: ReadObservation,
) {
  const { laps } = participant;
  let lap = laps.history.at(-1);
  if (lap?.lap !== event.lap) {
    lap = { lap: event.lap, start: null, completion: null, sectors: [] };
    laps.history.push(lap);
  }
  const evidence = eventEvidence(reference);
  switch (event.type) {
    case 'lap-start':
      lap.start = reference;
      laps.current = { value: event.lap, evidence };
      break;
    case 'sector-end':
      lap.sectors.push({
        sector: event.sector, end: reference,
        durationMs: read(event.durationMs, eventEvidence(reference, event.durationMs.provenanceId)),
      });
      laps.current = { value: event.lap, evidence };
      break;
    case 'lap-end': {
      const durationMs = read(event.durationMs, eventEvidence(reference, event.durationMs.provenanceId));
      lap.completion = { event: reference, durationMs };
      laps.latestCompleted = lap;
      laps.completed.observed++;
      if (laps.completed.exact !== null) laps.completed.exact++;
      laps.current = { value: null, reason: 'no-active-lap', evidence };
      const best = laps.bestObserved?.completion?.durationMs.value;
      if (durationMs.value !== null && (best == null || durationMs.value < best)) laps.bestObserved = lap;
      break;
    }
  }
}

function applyPit(
  participant: ParticipantState, event: Extract<RaceEvent, { type: 'pit-entry' | 'pit-exit' }>,
  reference: EventReference, read: ReadObservation, latestGap: EventGap | null,
) {
  const { pit } = participant;
  if (event.type === 'pit-entry') {
    pit.status = { value: 'in-pit', evidence: eventEvidence(reference) };
    pit.visits.push({ entry: reference, exit: null, entryLink: null, durationMs: notObserved(), tyreChange: null });
    return;
  }

  const entryLink = read(event.entryEventId, eventEvidence(reference, event.entryEventId.provenanceId));
  const tyreChange = read(event.tyreChange, eventEvidence(reference, event.tyreChange.provenanceId));
  if (entryLink.value === null) {
    pit.visits.push({ entry: null, exit: reference, entryLink, durationMs: entryLink, tyreChange });
  } else {
    const visit = pit.visits.at(-1);
    if (!visit?.entry || visit.entry.id !== entryLink.value) {
      throw new Error('Validated pit exit is missing its referenced entry.');
    }
    const { entry } = visit;
    visit.exit = reference;
    visit.entryLink = entryLink;
    visit.tyreChange = tyreChange;
    visit.durationMs = latestGap && latestGap.startMs > entry.timeMs
      ? acrossGap(latestGap)
      : {
        value: reference.timeMs - entry.timeMs,
        evidence: {
          kind: 'pit-duration', classification: 'reconstructed', method: 'exit-time-minus-entry-time',
          entry, exit: reference, linkProvenanceId: event.entryEventId.provenanceId,
        },
      };
  }
  pit.status = { value: 'out-of-pit', evidence: eventEvidence(reference) };
  pit.completed.observed++;
  if (pit.completed.exact !== null) pit.completed.exact++;

  if (tyreChange.value === null) participant.tyre = tyreChange;
  else if (tyreChange.value !== 'unchanged') participant.tyre = { value: tyreChange.value, evidence: tyreChange.evidence };
}

export function createReplayEngine(session: ValidatedSession): ReplayEngine {
  const { id: sessionId, durationMs, metadata: { origin } } = session;
  const partial = session.schemaVersion === 2;
  const version = partial ? PARTIAL_REPLAY_ENGINE_VERSION : REPLAY_ENGINE_VERSION;
  const roster = structuredClone(session.participants.map(({ id, startingTyre }) => ({ id, startingTyre })));
  const actions = orderedActions(structuredClone(session.events.entries), structuredClone(session.events.coverage.gaps));
  const reasons = new Map<string, SourceUnavailableReason>();
  for (const basis of session.provenance) {
    if (basis.classification === 'unavailable') reasons.set(basis.id, basis.reason);
  }
  const read: ReadObservation = (observation, evidence) => {
    if (observation.value !== null) return { value: observation.value, evidence };
    const reason = reasons.get(observation.provenanceId);
    if (!reason) throw new Error('Validated unavailable observation is missing its provenance reason.');
    return { value: null, reason, evidence };
  };

  return {
    version,
    at(timeMs) {
      if (!Number.isSafeInteger(timeMs) || timeMs < 0 || timeMs > durationMs) {
        throw new RangeError('Replay time must be a safe integer from 0 to ' + durationMs + ' ms.');
      }

      const participants = roster.map((person) => initialParticipant(person, read));
      if (partial) {
        for (const person of participants) {
          person.laps.completed.exact = null;
          person.pit.completed.exact = null;
          person.tyre = notObserved();
        }
      }
      const byId = new Map(participants.map((person) => [person.participantId, person]));
      function participantFor(id: string): ParticipantState {
        const participant = byId.get(id);
        if (!participant) throw new Error('Validated event is missing its referenced participant.');
        return participant;
      }

      let latestGap: EventGap | null = null;
      for (const action of actions) {
        if (action.timeMs > timeMs) break;
        if ('gap' in action) {
          latestGap = { ...action.gap };
          applyGap(participants, latestGap);
          continue;
        }

        const { event } = action;
        const reference = eventReference(event);
        if (event.type === 'classification') {
          for (const row of event.standings) {
            const report = {
              event: reference,
              rank: read(row.rank, eventEvidence(reference, row.rank.provenanceId)),
              status: read(row.status, eventEvidence(reference, row.status.provenanceId)),
            };
            const participant = participantFor(row.participantId);
            const latestReport = partial && report.rank.value === null && report.rank.reason === 'missing'
              ? participant.classification.latestReport : report;
            participant.classification = { rank: report.rank, status: report.status, latestReport };
          }
        } else if ('lap' in event) {
          applyLap(participantFor(event.participantId), event, reference, read);
        } else {
          applyPit(participantFor(event.participantId), event, reference, read, latestGap);
        }
      }

      return {
        sessionId, origin, engineVersion: version, timeMs: timeMs + 0,
        eventCoverage: { observed: latestGap === null || timeMs > latestGap.endMs, latestGap },
        participants,
      };
    },
  };
}
