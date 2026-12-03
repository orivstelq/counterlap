import { createReplayEngine } from '../../domain/replay/engine.ts';
import { createPositionEvaluator } from '../../domain/position/evaluate.ts';
import type { Position } from '../../domain/position/evaluate.ts';
import { validateSession } from '../../domain/session/validate.ts';
import type { RaceEvent, ValidatedSession } from '../../domain/session/schema.ts';

type TimelineMarker = { timeMs: number; classification: boolean; pit: boolean; labels: string[] };

function markers(events: RaceEvent[], names: Map<string, string>, historical: boolean) {
  let previous: Map<string, string> | undefined;
  const grouped = new Map<number, TimelineMarker>();
  for (const event of events) {
    let label: string;
    if (event.type === 'classification') {
      const reported = new Map(event.standings.map((row) => [row.participantId, String(row.rank.value) + '/' + row.status.value]));
      const first = previous === undefined;
      const change = first || [...reported].some(([id, value]) => previous?.get(id) !== value);
      const finishers = event.standings.filter((row) => row.status.value === 'finished'
        && !previous?.get(row.participantId)?.endsWith('/finished')).map((row) => names.get(row.participantId));
      previous = reported;
      if (!change) continue;
      label = historical ? 'Asynchronous rank report' : first ? 'Initial classification' : finishers.length
        ? 'Finished · ' + finishers.join(', ') : 'Classification change';
    } else if (event.type === 'pit-entry' || event.type === 'pit-exit') {
      label = names.get(event.participantId) + (event.type === 'pit-entry' ? ' enters pits' : ' exits pits');
    } else continue;
    const marker = grouped.get(event.timeMs) ?? { timeMs: event.timeMs, classification: false, pit: false, labels: [] };
    if (event.type === 'classification') marker.classification = true;
    else marker.pit = true;
    marker.labels.push(label);
    grouped.set(event.timeMs, marker);
  }
  return [...grouped.values()];
}

export function buildReplay(session: ValidatedSession) {
  const names = new Map(session.participants.map((driver) => [driver.id, driver.name]));
  return {
    ok: true as const, session, engine: createReplayEngine(session),
    positionAt: session.schemaVersion === 1 ? createPositionEvaluator(session) : (): Position => ({
      kind: 'unavailable', reason: 'unsupported-geometry', provenanceIds: [session.circuit.unavailableProvenanceId],
    }),
    eventTimes: session.events.entries.map((event) => event.timeMs),
    markers: markers(session.events.entries, names, session.schemaVersion === 2),
  };
}

export async function prepareReplay(read: () => Promise<unknown>) {
  let raw: unknown;
  try {
    raw = await read();
  } catch (error) {
    return { ok: false as const, message: 'Could not load the Breakwater session. '
      + (error instanceof Error ? error.message : 'Try again.') };
  }
  const result = validateSession(raw);
  if (!result.ok) {
    const path = result.issue.path.join('.') || 'session';
    return { ok: false as const, message: 'Invalid Breakwater session at ' + path + '. ' + result.issue.message };
  }
  return buildReplay(result.session);
}

export type ReplaySession = Extract<Awaited<ReturnType<typeof prepareReplay>>, { ok: true }>;
