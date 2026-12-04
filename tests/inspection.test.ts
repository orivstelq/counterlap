import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { createInspection, EVIDENCE_PAGE_SIZE, intervalSize, temporalCoverage } from '../src/domain/inspection/inspect.ts';
import { createReplayEngine } from '../src/domain/replay/engine.ts';
import { validateSession } from '../src/domain/session/validate.ts';
import { MAX_SESSION_BYTES, permitsLocalImport, readLocalSession } from '../src/app/inspector/localSession.ts';
import type { HistoricalSession } from '../src/domain/session/schema.ts';
import { gapBands, neighboringSampleTime, plotSamples, sampleAt, timeWindow } from '../src/domain/telemetry/timeSamples.ts';

const input = execFileSync('python3', ['tests/python/fictional_openf1.py'], {
  encoding: 'utf8', env: { ...process.env, PYTHONPATH: '.' },
});
const breakwater = readFileSync(new URL('../data/synthetic/breakwater-race.json', import.meta.url), 'utf8');

function historical(): HistoricalSession {
  const result = validateSession(JSON.parse(input));
  if (!result.ok || result.session.schemaVersion !== 2) throw new Error(JSON.stringify(result));
  return result.session;
}

describe('canonical historical bundles', () => {
  it('validates unchanged v1 and actual offline-normalized v2 with different evidence capabilities', () => {
    const original = validateSession(JSON.parse(breakwater));
    expect(original).toMatchObject({ ok: true, session: { schemaVersion: 1 } });
    const session = historical();
    expect(session).toMatchObject({
      schemaVersion: 2, metadata: { origin: 'historical' }, positions: [],
      circuit: { geometry: null, unavailableProvenanceId: 'geometry-unavailable' },
      history: { completeness: { classification: 'partial', laps: 'partial', sectors: 'unavailable',
        pits: 'unavailable', currentTyres: 'unavailable' }, receipts: expect.arrayContaining([
        expect.objectContaining({ sourceId: 'car-data-41', adapterVersion: '1.1.0' }),
      ]) },
    });
    expect(session.telemetry.channels.map((channel) => channel.id)).toEqual(['speed', 'gear']);
    expect(session.history.eventEvidence).toContainEqual({
      eventId: 'rank-2000', participantId: 'driver-41', sourceTimeUtc: '2025-02-02T12:00:02.000300+00:00',
    });
  });

  it('rejects invalid evidence references, source timestamps and exaggerated event coverage', () => {
    const session = historical();
    session.circuit.unavailableProvenanceId = 'reported-lap';
    expect(validateSession(session)).toMatchObject({ ok: false, issue: { code: 'provenance' } });
    const broken = historical();
    broken.history.eventEvidence[0]!.eventId = 'bad';
    expect(validateSession(broken)).toMatchObject({ ok: false, issue: { code: 'reference', path: ['history', 'eventEvidence', 0, 'eventId'] } });
    broken.history.eventEvidence[0]!.eventId = historical().history.eventEvidence[0]!.eventId;
    broken.history.eventEvidence[0]!.sourceTimeUtc = '2030-01-01T00:00:00Z';
    expect(validateSession(broken)).toMatchObject({ ok: false, issue: { code: 'consistency', path: ['history', 'eventEvidence', 0, 'sourceTimeUtc'] } });
    const exaggerated = historical();
    exaggerated.events.coverage = { observed: [{ startMs: 0, endMs: exaggerated.durationMs }], gaps: [] };
    expect(validateSession(exaggerated)).toMatchObject({ ok: false, issue: { code: 'coverage', path: ['events', 'coverage', 'observed'] } });
    const wrongFamily = historical();
    wrongFamily.history.completeness.laps = 'unavailable';
    expect(validateSession(wrongFamily)).toMatchObject({ ok: false, issue: { code: 'consistency', path: ['history', 'completeness', 'laps'] } });
  });

  it('keeps current state unknown across gaps and preserves timestamped prior ranks and completed timing', () => {
    const replay = createReplayEngine(historical());
    expect(replay.at(0).participants[0]).toMatchObject({ laps: { completed: { exact: null } }, pit: { completed: { exact: null } } });
    const first = replay.at(2000);
    expect(first.participants.map((person) => person.classification.rank.value)).toEqual([1, 2]);
    expect(first.participants.map((person) => person.classification.status.value)).toEqual([null, null]);
    expect(replay.at(2001).participants[0]?.classification).toMatchObject({ rank: { value: null },
      latestReport: { rank: { value: 1 }, event: { timeMs: 2000 } } });
    expect(replay.at(5099).participants[0]?.classification).toMatchObject({ rank: { value: null },
      latestReport: { event: { timeMs: 2000 } } });
    expect(replay.at(6099).participants[0]?.classification).toMatchObject({
      rank: { value: null, reason: 'invalid' }, latestReport: { rank: { value: null }, event: { timeMs: 6099 } },
    });
    const nearEnd = replay.at(59_122);
    expect(nearEnd.participants[0]).toMatchObject({
      laps: { completed: { observed: 2, exact: null }, latestCompleted: { completion: { durationMs: { value: 11_001 } } } },
      pit: { completed: { observed: 0, exact: null } }, tyre: { value: null },
    });
    expect(nearEnd).toEqual(createReplayEngine(historical()).at(59_122));
  });

  it('retains ordered end-only completions with their original start evidence and exact reported duration', () => {
    const session = historical();
    const race = createReplayEngine(session);
    expect(race.at(25999).participants[1]?.laps.latestCompleted?.lap).toBe(1);
    expect(race.at(26000).participants[1]?.laps.latestCompleted).toMatchObject({
      lap: 2, start: null, completion: { event: { timeMs: 26000 }, durationMs: { value: 12000 } },
    });
    const end = session.events.entries.find((event) => event.id === 'lap-end-72-2');
    if (end?.type !== 'lap-end') throw new Error('Expected an end-only event.');
    end.durationMs.value = 11999;
    expect(validateSession(session)).toMatchObject({ ok: false, issue: { code: 'consistency' } });
    end.durationMs.value = 12000;
    session.history.eventEvidence = session.history.eventEvidence.filter((reference) => reference.eventId !== end.id);
    expect(validateSession(session)).toMatchObject({ ok: false, issue: { code: 'consistency' } });
  });
});

describe('inspection calculations', () => {
  it('distinguishes evidence rows whose canonical identifiers are unique only within their entity kind', () => {
    const input = JSON.parse(breakwater);
    input.events.entries[0].id = 'geometry';
    const result = validateSession(input);
    if (!result.ok) throw new Error(result.issue.message);
    const matches = createInspection(result.session).page({ query: 'geometry' }, 0).rows;
    expect(matches.map(({ id }) => id)).toContain('session:geometry');
    expect(matches.map(({ id }) => id)).toContain('events:geometry');
    expect(new Set(matches.map(({ id }) => id)).size).toBe(matches.length);
  });
  it('counts shared evidence by observations, retains zero and resolves its source', () => {
    const session = historical();
    const data = createInspection(session);
    const gear = data.page({ stream: 'gear', participantId: 'driver-41' }, 0);
    expect(gear.total).toBe(5);
    expect(gear.rows[0]).toMatchObject({ value: 0, field: 'gear (ordinal)' });
    expect(data.resolve(gear.rows[0]!.provenanceId)).toMatchObject({ basis: { classification: 'recorded' },
      source: { id: 'car-data-41' } });
    expect(new Set(gear.rows.map((row) => row.provenanceId)).size).toBe(1);
    expect(data.page({ stream: 'speed', classification: 'unavailable' }, 0).total).toBe(2);
    expect(data.page({ stream: 'brake' }, 0).total).toBe(0);
    expect(data.eventCounts.get('lap-end')).toBe(4);
    expect(data.streams.filter(({ id }) => id === 'speed').map(({ count }) => count)).toEqual([5, 0]);
    expect(data.observationCounts.unavailable).toBeGreaterThan(0);
  });

  it('uses the union of inclusive intervals and counts the entire integer clock', () => {
    expect(intervalSize([{ startMs: 5, endMs: 8 }, { startMs: 0, endMs: 2 }, { startMs: 2, endMs: 5 }])).toBe(9);
    const data = createInspection(historical());
    const stream = data.streams.find(({ id }) => id === 'speed')!;
    expect(temporalCoverage(stream.coverage, 59_122)).toEqual({ observedMs: 404, clockMs: 59_123 });
  });

  it('paginates evidence without duplicates and filters records by field and basis', () => {
    const result = validateSession(JSON.parse(breakwater));
    if (!result.ok) throw new Error(result.issue.message);
    const data = createInspection(result.session);
    const filter = { stream: 'speed', classification: 'recorded', query: 'm/s' } as const;
    const first = data.page(filter, 0);
    const second = data.page(filter, 1);
    expect(first.rows).toHaveLength(EVIDENCE_PAGE_SIZE);
    expect(second.rows).toHaveLength(EVIDENCE_PAGE_SIZE);
    expect(first.total).toBe(second.total);
    expect(new Set([...first.rows, ...second.rows].map((row) => row.id)).size).toBe(2 * EVIDENCE_PAGE_SIZE);
    expect(second.rows.every((row) => row.field === 'speed (m/s)')).toBe(true);
  });
});

describe('historical time-based telemetry', () => {
  it('resolves exact observations, null values and temporal gaps separately', () => {
    const streams = historical().telemetry.series.filter((series) => series.participantId === 'driver-41');
    const speed = streams.find((series) => series.channel === 'speed');
    const gear = streams.find((series) => series.channel === 'gear');
    expect(sampleAt(gear, 2004)).toMatchObject({ kind: 'sample', sample: { value: { value: 0 } } });
    expect(sampleAt(speed, 2804)).toMatchObject({ kind: 'sample', sample: { value: { value: null } } });
    expect(sampleAt(speed, 2405)).toMatchObject({ kind: 'gap', gap: { startMs: 2405 } });
    expect(sampleAt(speed, 2200)).toEqual({ kind: 'between' });
    expect(sampleAt(undefined, 2200)).toEqual({ kind: 'unsupported' });
    expect(neighboringSampleTime(streams, 2404, -1)).toBe(2004);
    expect(neighboringSampleTime(streams, 2404, 1)).toBe(2804);
  });

  it('keeps sample rendering bounded without synthesizing samples or hiding gaps', () => {
    const speed = historical().telemetry.series[0];
    expect(plotSamples(speed, 2004, 5800, 2)).toMatchObject({
      length: 5, points: [{ timeMs: 2004 }, { timeMs: 5800 }],
    });
    expect(gapBands(speed?.coverage, 2200, 2806)).toEqual([{ from: 2405, to: 2804 }, { from: 2805, to: 2806 }]);
    expect(timeWindow(60_000, 60_000, 30_000)).toEqual({ from: 30_000, to: 60_000 });
  });
});

describe('local sessions', () => {
  const file = (value: string) => ({ size: Buffer.byteLength(value), text: () => Promise.resolve(value) });

  it('permits only explicit loopback mode and does not read files when disabled or oversized', async () => {
    expect(permitsLocalImport('production', '127.0.0.1')).toBe(false);
    expect(permitsLocalImport('local-import', '127.0.0.1.attacker.invalid')).toBe(false);
    expect(permitsLocalImport('local-import', '[::1]')).toBe(true);
    expect(permitsLocalImport('local-import', 'localhost')).toBe(true);
    const text = vi.fn(() => Promise.resolve(input));
    expect((await readLocalSession({ size: 10, text }, false)).ok).toBe(false);
    expect(await readLocalSession({ size: MAX_SESSION_BYTES + 1, text }, true)).toMatchObject({ ok: false, message: expect.stringContaining('24 MiB') });
    expect(text).not.toHaveBeenCalled();
  });

  it('rejects malformed, oversized-structure and unsupported files and prepares fresh replay state', async () => {
    expect(await readLocalSession(file('{'), true)).toMatchObject({ ok: false, message: expect.stringContaining('JSON') });
    expect(await readLocalSession(file('{"schemaVersion":99}'), true)).toMatchObject({ ok: false, message: expect.stringContaining('1 and 2') });
    expect(await readLocalSession(file('['.repeat(40) + '0' + ']'.repeat(40)), true)).toMatchObject({ ok: false, message: expect.stringContaining('nesting') });
    const imported = await readLocalSession(file(input), true);
    expect(imported).toMatchObject({ ok: true, session: { schemaVersion: 2 }, engine: { version: '1.1.0' } });
    if (!imported.ok) throw new Error(imported.message);
    expect(imported.engine.at(0).timeMs).toBe(0);
    expect(imported.positionAt('driver-41', 2000)).toMatchObject({ reason: 'unsupported-geometry' });
    const original = await readLocalSession(file(breakwater), true);
    expect(original).toMatchObject({ ok: true, session: { schemaVersion: 1 }, engine: { version: '1.0.0' } });
  });
});
