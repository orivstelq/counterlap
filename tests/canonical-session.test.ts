import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { validateSession } from '../src/domain/session/validate.ts';
import type { CanonicalSession, RaceEvent, ValidationIssue } from '../src/domain/session/validate.ts';

const input: unknown = JSON.parse(
  readFileSync(resolve(import.meta.dirname, '../data/synthetic/breakwater-race.json'), 'utf8'),
);

function at<T>(items: T[], index = 0): T {
  const item = items[index];
  if (item === undefined) throw new Error('Unexpected test fixture contents at index ' + index);
  return item;
}

function eventOf<T extends RaceEvent['type']>(session: CanonicalSession, type: T) {
  const event = session.events.entries.find(
    (entry): entry is Extract<RaceEvent, { type: T }> => entry.type === type,
  );
  if (!event) throw new Error('Missing fixture event ' + type);
  return { event, path: ['events', 'entries', session.events.entries.indexOf(event)] };
}

function fixture(): CanonicalSession {
  const result = validateSession(input);
  if (!result.ok) throw new Error(JSON.stringify(result.issue));
  if (result.session.schemaVersion !== 1) throw new Error('Expected the schema v1 test fixture.');
  return result.session;
}

function reject(value: unknown, code: ValidationIssue['code'], path: ValidationIssue['path']) {
  const result = validateSession(value);
  expect(result).toMatchObject({ ok: false, issue: { code, path } });
  if (!result.ok) expect(result.issue.message.length).toBeGreaterThan(0);
}

type BadRelationship = {
  name: string;
  code: ValidationIssue['code'];
  mutate: (session: CanonicalSession) => ValidationIssue['path'];
};

describe('canonical session boundary', () => {
  it('validates the tracked generator fixture with a provider-independent session type', () => {
    expect(validateSession(input)).toMatchObject({ ok: true, session: {
      schemaVersion: 1, metadata: { origin: 'synthetic' },
      sources: [{ type: 'synthetic', license: 'CC0-1.0' }],
    } });
  });

  it.each([
    { value: [], code: 'type', path: [] },
    { value: {}, code: 'required', path: ['schemaVersion'] },
    { value: { schemaVersion: 3 }, code: 'unsupported-version', path: ['schemaVersion'] },
    { value: { schemaVersion: '1' }, code: 'type', path: ['schemaVersion'] },
    { value: { schemaVersion: 1.5 }, code: 'range', path: ['schemaVersion'] },
    { value: { schemaVersion: 1 }, code: 'required', path: ['id'] },
  ] as const)('reports $code at $path', ({ value, code, path }) => {
    reject(value, code, path);
  });

  it('rejects an unexpected field and a wrong nested field type', () => {
    const session = fixture();
    reject({ ...session, unexpected: 0 }, 'unknown-field', ['unexpected']);
    reject({ ...session, durationMs: '145908' }, 'type', ['durationMs']);
    const { observed } = session.events.coverage;
    reject({ ...session, events: { ...session.events, coverage: { observed } } },
      'required', ['events', 'coverage', 'gaps']);
  });

  it.each<BadRelationship>([
    {
      name: 'duplicate participant identifiers', code: 'duplicate',
      mutate(session) {
        at(session.participants, 1).id = at(session.participants).id;
        return ['participants', 1, 'id'];
      },
    },
    {
      name: 'an event with an unknown participant', code: 'reference',
      mutate(session) {
        const { event, path } = eventOf(session, 'lap-start');
        event.participantId = 'unknown';
        return [...path, 'participantId'];
      },
    },
    {
      name: 'a session origin inconsistent with its source', code: 'consistency',
      mutate(session) {
        session.metadata.origin = 'historical';
        return ['metadata', 'origin'];
      },
    },
    {
      name: 'a timestamp beyond the session', code: 'range',
      mutate(session) {
        const { entries } = session.events;
        at(entries, entries.length - 1).timeMs = session.durationMs + 1;
        return ['events', 'entries', entries.length - 1, 'timeMs'];
      },
    },
    {
      name: 'an unsafe timestamp', code: 'range',
      mutate(session) {
        at(session.events.entries).timeMs = Number.MAX_SAFE_INTEGER + 1;
        return ['events', 'entries', 0, 'timeMs'];
      },
    },
    {
      name: 'events in descending timestamp order', code: 'order',
      mutate(session) {
        const { entries } = session.events;
        const index = entries.findIndex((event) => event.timeMs > 0);
        [entries[index], entries[index - 1]] = [at(entries, index - 1), at(entries, index)];
        return ['events', 'entries', index, 'timeMs'];
      },
    },
    {
      name: 'a duplicated tie-break ordinal', code: 'order',
      mutate(session) {
        at(session.events.entries, 1).sequence = 0;
        return ['events', 'entries', 1, 'sequence'];
      },
    },
    {
      name: 'ranks duplicated within a classification', code: 'duplicate',
      mutate(session) {
        const { event, path } = eventOf(session, 'classification');
        at(event.standings, 1).rank.value = at(event.standings).rank.value;
        return [...path, 'standings', 1, 'rank', 'value'];
      },
    },
    {
      name: 'lap timing that contradicts its event clock', code: 'consistency',
      mutate(session) {
        const { event, path } = eventOf(session, 'lap-end');
        event.durationMs.value = event.timeMs - 1;
        return [...path, 'durationMs', 'value'];
      },
    },
    {
      name: 'a pit exit linked to a lap start', code: 'reference',
      mutate(session) {
        const { event, path } = eventOf(session, 'pit-exit');
        event.entryEventId.value = eventOf(session, 'lap-start').event.id;
        return [...path, 'entryEventId', 'value'];
      },
    },
    {
      name: 'a wrong cumulative geometry distance', code: 'consistency',
      mutate(session) {
        at(session.circuit.geometry.points, 1).distanceM += 4;
        return ['circuit', 'geometry', 'points', 1, 'distanceM'];
      },
    },
    {
      name: 'a position outside the course', code: 'range',
      mutate(session) {
        at(at(session.positions).samples).distanceM.value = -1;
        return ['positions', 0, 'samples', 0, 'distanceM', 'value'];
      },
    },
    {
      name: 'telemetry with the wrong unit', code: 'consistency',
      mutate(session) {
        at(session.telemetry.channels).unit = 'km/h';
        return ['telemetry', 'channels', 0, 'unit'];
      },
    },
    {
      name: 'an out-of-range pedal fraction', code: 'range',
      mutate(session) {
        const index = session.telemetry.series.findIndex((series) => series.channel === 'throttle');
        at(at(session.telemetry.series, index).samples).value.value = 1.01;
        return ['telemetry', 'series', index, 'samples', 0, 'value', 'value'];
      },
    },
    {
      name: 'non-finite telemetry', code: 'range',
      mutate(session) {
        at(at(session.telemetry.series).samples).value.value = Number.NaN;
        return ['telemetry', 'series', 0, 'samples', 0, 'value', 'value'];
      },
    },
    {
      name: 'a sample with an unknown provenance identifier', code: 'reference',
      mutate(session) {
        at(at(session.telemetry.series).samples).value.provenanceId = 'unknown';
        return ['telemetry', 'series', 0, 'samples', 0, 'value', 'provenanceId'];
      },
    },
    {
      name: 'a null sample with recorded provenance', code: 'provenance',
      mutate(session) {
        at(at(session.telemetry.series).samples).value.value = null;
        return ['telemetry', 'series', 0, 'samples', 0, 'value', 'provenanceId'];
      },
    },
    {
      name: 'available samples inside a declared outage', code: 'coverage',
      mutate(session) {
        const index = session.telemetry.series.findIndex((series) => series.coverage.gaps.some(
          (gap) => gap.provenanceId === 'dropout',
        ));
        const { samples } = at(session.telemetry.series, index);
        const position = samples.findIndex((sample) => sample.timeMs > 12000);
        at(samples, position).timeMs = 12000;
        return ['telemetry', 'series', index, 'samples', position, 'timeMs'];
      },
    },
    {
      name: 'observed coverage overlapping a declared gap', code: 'coverage',
      mutate(session) {
        const index = session.telemetry.series.findIndex((series) => series.coverage.gaps.some(
          (gap) => gap.provenanceId === 'dropout',
        ));
        at(at(session.telemetry.series, index).coverage.observed).endMs = 8000;
        return ['telemetry', 'series', index, 'coverage', 'gaps', 0, 'startMs'];
      },
    },
    {
      name: 'a gap outside the bounds of its provenance', code: 'provenance',
      mutate(session) {
        const index = session.telemetry.series.findIndex((series) => series.coverage.gaps.some(
          (gap) => gap.provenanceId === 'dropout',
        ));
        const basis = at(session.provenance, session.provenance.findIndex((item) => item.id === 'dropout'));
        at(basis.coverage).startMs++;
        return ['telemetry', 'series', index, 'coverage', 'gaps', 0, 'provenanceId'];
      },
    },
  ])('rejects $name', ({ code, mutate }) => {
    const session = fixture();
    const path = mutate(session);
    reject(session, code, path);
  });

  it('permits an explicitly unavailable pit entry across a documented timing gap', () => {
    const session = fixture();
    const { event: entry } = eventOf(session, 'pit-entry');
    const { event: exit } = eventOf(session, 'pit-exit');
    session.events.entries = session.events.entries.filter((event) => event.id !== entry.id);
    const id = 'missing-pit-entry';
    session.provenance.push({
      id, sourceId: session.metadata.sourceId, classification: 'unavailable',
      reason: 'missing', limitations: [], coverage: [{ startMs: entry.timeMs, endMs: exit.timeMs }],
    });
    session.events.coverage = {
      observed: [{ startMs: 0, endMs: entry.timeMs - 1 }, {
        startMs: entry.timeMs + 1, endMs: session.durationMs,
      }],
      gaps: [{ startMs: entry.timeMs, endMs: entry.timeMs, provenanceId: id }],
    };
    exit.entryEventId = { value: null, provenanceId: id };
    expect(validateSession(session).ok).toBe(true);
  });

  it('checks a reported sector duration against the lap even with an earlier sector missing', () => {
    const session = fixture();
    const { entries } = session.events;
    const lap = entries.find((event) => event.id === 'arden-lap-2-start');
    const sector = entries.find((event) => event.id === 'arden-lap-2-sector-2');
    if (!lap || sector?.type !== 'sector-end') throw new Error('Missing fixture timing');
    session.events.entries = entries.filter((event) => event.id !== 'arden-lap-2-sector-1');
    expect(validateSession(session).ok).toBe(true);
    sector.durationMs.value = sector.timeMs - lap.timeMs;
    reject(session, 'consistency', ['events', 'entries', session.events.entries.indexOf(sector), 'durationMs', 'value']);
  });

  it('keeps an unknown classification rank explicit', () => {
    const session = fixture();
    const { event } = eventOf(session, 'classification');
    session.provenance.push({
      id: 'unknown-rank', sourceId: session.metadata.sourceId, classification: 'unavailable',
      reason: 'missing', limitations: [], coverage: [{ startMs: event.timeMs, endMs: event.timeMs }],
    });
    at(event.standings).rank = { value: null, provenanceId: 'unknown-rank' };
    expect(validateSession(session)).toMatchObject({ ok: true });
  });
});

describe('Breakwater synthetic session', () => {
  it('orders a shared timestamp across sector end, lap end, lap start and classification', () => {
    const session = fixture();
    const { event: lapEnd } = eventOf(session, 'lap-end');
    const tied = session.events.entries.filter((entry) => entry.timeMs === lapEnd.timeMs);
    expect(tied.map(({ type, sequence }) => [type, sequence])).toEqual([
      ['sector-end', 0], ['lap-end', 1], ['lap-start', 2], ['classification', 3],
    ]);
    expect(tied.map(({ id }) => id)).toEqual([
      'arden-lap-1-sector-3', 'arden-lap-1-end', 'arden-lap-2-start', 'classification-32672',
    ]);
  });

  it('ties lap variation, pit records and synthetic classifications to one timeline', () => {
    const session = fixture();
    const laps = session.events.entries.filter((event) => event.type === 'lap-end');
    expect(laps).toHaveLength(12);
    expect(new Set(laps.map(({ durationMs }) => durationMs.value)).size).toBeGreaterThan(3);
    const rankings = session.events.entries.filter((event) => event.type === 'classification');
    expect(new Set(rankings.map(({ standings }) => at(standings).participantId)).size).toBe(3);
    const pits = session.events.entries.filter((event) => event.type === 'pit-exit');
    expect(pits.map(({ tyreChange }) => tyreChange.value)).toEqual(['hard', 'medium']);
    for (const pit of pits) {
      const entry = session.events.entries.find((event) => event.id === pit.entryEventId.value);
      const positions = session.positions.find((series) => series.participantId === pit.participantId);
      const speeds = session.telemetry.series.find(
        (series) => series.participantId === pit.participantId && series.channel === 'speed',
      );
      expect(positions?.coverage.gaps.find((gap) => gap.provenanceId === 'pit-centerline')).toEqual({
        startMs: (entry?.timeMs ?? 0) + 1, endMs: pit.timeMs - 1, provenanceId: 'pit-centerline',
      });
      expect(speeds?.samples.some((sample) => sample.timeMs > (entry?.timeMs ?? 0)
        && sample.timeMs < pit.timeMs && sample.value.value === 0)).toBe(true);
    }
  });

  it('distinguishes an observed zero, an invalid point and a telemetry outage', () => {
    const session = fixture();
    const brake = session.telemetry.series.find(
      ({ participantId, channel }) => participantId === 'mira' && channel === 'brake',
    );
    const throttle = session.telemetry.series.find(
      ({ participantId, channel }) => participantId === 'arden' && channel === 'throttle',
    );
    expect(brake?.samples.find((sample) => sample.timeMs === 0)?.value.value).toBe(0);
    expect(brake?.samples.find((sample) => sample.timeMs === 4000)?.value).toEqual({
      value: null, provenanceId: 'invalid-brake',
    });
    expect(throttle?.coverage.gaps[0]).toEqual({ startMs: 8000, endMs: 12000, provenanceId: 'dropout' });
    expect(throttle?.samples.some(({ timeMs }) => timeMs >= 8000 && timeMs <= 12000)).toBe(false);
  });
});
