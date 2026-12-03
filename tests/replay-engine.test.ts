import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createReplayEngine, REPLAY_ENGINE_VERSION } from '../src/domain/replay/engine.ts';
import type { RaceState } from '../src/domain/replay/engine.ts';
import type { ClassificationStatus, TyreCompound } from '../src/domain/replay/state.ts';
import { validateSession } from '../src/domain/session/validate.ts';
import type { CanonicalSession, Interval, Observation, RaceEvent } from '../src/domain/session/validate.ts';

const breakwater: unknown = JSON.parse(
  readFileSync(resolve(import.meta.dirname, '../data/synthetic/breakwater-race.json'), 'utf8'),
);

function validated(input: unknown = breakwater): CanonicalSession {
  const result = validateSession(input);
  if (!result.ok) throw new Error(JSON.stringify(result.issue));
  if (result.session.schemaVersion !== 1) throw new Error('Expected the schema v1 test fixture.');
  return result.session;
}

function driver(state: RaceState, id = 'arden') {
  const participant = state.participants.find((person) => person.participantId === id);
  if (!participant) throw new Error('Missing participant ' + id);
  return participant;
}

function order(state: RaceState) {
  return [...state.participants]
    .sort((a, b) => (a.classification.rank.value ?? Infinity) - (b.classification.rank.value ?? Infinity))
    .map((person) => person.participantId);
}

type ScenarioEvent = {
  [K in RaceEvent['type']]: Omit<Extract<RaceEvent, { type: K }>, 'sequence' | 'provenanceId'>;
}[RaceEvent['type']];

const observation = <T>(value: T, provenanceId = 'clock') => ({ value, provenanceId });
const start = (timeMs: number, lap: number): ScenarioEvent => (
  { id: 'lap-start-' + lap, type: 'lap-start', participantId: 'arden', timeMs, lap }
);
const sector = (timeMs: number, lap: number, durationMs: Observation<number>): ScenarioEvent => (
  { id: 'sector-one-' + lap, type: 'sector-end', participantId: 'arden', timeMs, lap, sector: 1, durationMs }
);
const end = (timeMs: number, lap: number, durationMs: Observation<number>): ScenarioEvent => (
  { id: 'lap-end-' + lap, type: 'lap-end', participantId: 'arden', timeMs, lap, durationMs }
);
const entry = (timeMs: number): ScenarioEvent => (
  { id: 'pit-entry-' + timeMs, type: 'pit-entry', participantId: 'arden', timeMs }
);
const exit = (timeMs: number, entryTime: number | null, compound: TyreCompound | 'unchanged' | null): ScenarioEvent => ({
  id: 'pit-exit-' + timeMs, type: 'pit-exit', participantId: 'arden', timeMs,
  entryEventId: entryTime === null ? observation(null, 'missing-field') : observation('pit-entry-' + entryTime),
  tyreChange: compound === null ? observation(null, 'invalid-field') : observation(compound),
});
const classification = (timeMs: number, rank: number | null, status: ClassificationStatus | null): ScenarioEvent => ({
  id: 'snapshot-' + timeMs + '-' + status, type: 'classification', timeMs,
  standings: [{
    participantId: 'arden',
    rank: observation(rank, rank === null ? 'missing-field' : 'clock'),
    status: observation(status, status === null ? 'invalid-field' : 'clock'),
  }],
});

function scenario(events: ScenarioEvent[], gaps: Interval[] = [], startingTyre: Observation<TyreCompound> = observation('medium')) {
  const base = validated();
  const person = base.participants.find((item) => item.id === 'arden');
  const geometry = base.provenance.find((basis) => basis.id === base.circuit.geometry.provenanceId);
  if (!person || !geometry) throw new Error('Missing synthetic scenario inputs');

  const durationMs = 1000;
  const full = [{ startMs: 0, endMs: durationMs }];
  const observed: Interval[] = [];
  let left = 0;
  for (const gap of gaps) {
    if (gap.startMs > left) observed.push({ startMs: left, endMs: gap.startMs - 1 });
    left = gap.endMs + 1;
  }
  if (left <= durationMs) observed.push({ startMs: left, endMs: durationMs });

  let lastTime = -1;
  let sequence = 0;
  const entries = events.map((event) => {
    sequence = event.timeMs === lastTime ? sequence + 1 : 0;
    lastTime = event.timeMs;
    return { ...event, sequence, provenanceId: 'clock' };
  });
  const basis = { sourceId: base.metadata.sourceId, coverage: full, limitations: [] };
  return validated({
    ...base, id: 'replay-test', durationMs, participants: [{ ...person, startingTyre }],
    provenance: [
      geometry,
      { ...basis, id: 'clock', classification: 'recorded' },
      { ...basis, id: 'missing-field', classification: 'unavailable', reason: 'missing' },
      { ...basis, id: 'invalid-field', classification: 'unavailable', reason: 'invalid' },
      { ...basis, id: 'event-outage', classification: 'unavailable', reason: 'outside-coverage', coverage: gaps },
    ],
    events: { entries, coverage: { observed, gaps: gaps.map((gap) => ({ ...gap, provenanceId: 'event-outage' })) } },
    positions: [{
      participantId: 'arden', samples: [],
      coverage: { observed: [], gaps: [{ startMs: 0, endMs: durationMs, provenanceId: 'missing-field' }] },
    }],
    telemetry: { channels: [], series: [] },
  });
}

describe('Breakwater replay', () => {
  const session = validated();
  const replay = createReplayEngine(session);

  it('evaluates session zero with the original roster, ranks, and starting compounds', () => {
    const initial = replay.at(0);
    expect(session.durationMs).toBe(145908);
    expect(replay.version).toBe(REPLAY_ENGINE_VERSION);
    expect(initial).toMatchObject({
      sessionId: 'breakwater-f38dba3b80970451', origin: 'synthetic', timeMs: 0, engineVersion: '1.0.0',
      eventCoverage: { observed: true, latestGap: null },
    });
    expect(initial.participants.map((person) => [
      person.participantId, person.classification.rank.value, person.classification.status.value,
      person.laps.current.value, person.tyre.value,
    ])).toEqual([
      ['arden', 1, 'running', 1, 'medium'],
      ['mira', 2, 'running', 1, 'hard'],
      ['ivo', 3, 'running', 1, 'medium'],
    ]);
    expect(driver(initial).classification.latestReport?.event).toMatchObject({ timeMs: 0, sequence: 3 });
    expect(driver(initial).laps.completed).toEqual({ observed: 0, exact: 0 });
    expect(driver(initial).pit).toMatchObject({ status: { value: null, reason: 'not-observed' }, visits: [] });
  });

  it('applies each specified rank change at its exact snapshot and carries its timestamp to the next millisecond', () => {
    const expected = [
      { time: 68847, before: ['arden', 'mira', 'ivo'], after: ['mira', 'arden', 'ivo'] },
      { time: 69272, before: ['mira', 'arden', 'ivo'], after: ['mira', 'ivo', 'arden'] },
      { time: 104406, before: ['mira', 'ivo', 'arden'], after: ['ivo', 'mira', 'arden'] },
      { time: 109527, before: ['ivo', 'mira', 'arden'], after: ['ivo', 'arden', 'mira'] },
    ];
    for (const { time, before, after } of expected) {
      expect(order(replay.at(time - 1))).toEqual(before);
      for (const query of [time, time + 1]) {
        const state = replay.at(query);
        expect(order(state)).toEqual(after);
        expect(driver(state).classification.latestReport?.event).toMatchObject({
          id: 'classification-' + time, timeMs: time, provenanceId: 'clock',
        });
      }
    }
  });

  it('applies the final sector, lap end, next lap start and classification in canonical sequence', () => {
    const before = driver(replay.at(32671));
    expect(before.laps).toMatchObject({ current: { value: 1 }, latestCompleted: null });
    expect(before.laps.history[0]?.sectors).toHaveLength(2);
    const atEnd = driver(replay.at(32672));
    expect(atEnd.laps.latestCompleted).toMatchObject({
      lap: 1, completion: { event: { sequence: 1 }, durationMs: { value: 32672, evidence: { provenanceId: 'elapsed' } } },
    });
    expect(atEnd.laps.latestCompleted?.sectors.at(-1)).toMatchObject({
      sector: 3, end: { sequence: 0 }, durationMs: { value: 9019 },
    });
    expect(atEnd.laps.current).toMatchObject({ value: 2, evidence: { event: { sequence: 2 } } });
    expect(atEnd.classification.latestReport?.event.sequence).toBe(3);
    expect(driver(replay.at(32673)).laps.completed).toEqual({ observed: 1, exact: 1 });
  });

  it('changes pit status and tyres at the reported endpoints with reconstructed elapsed duration', () => {
    const visits = [
      { id: 'arden', entryMs: 37430, exitMs: 49430, prior: 'medium', next: 'hard', duration: 12000 },
      { id: 'mira', entryMs: 73751, exitMs: 84251, prior: 'hard', next: 'medium', duration: 10500 },
    ];
    for (const { id, entryMs, exitMs, prior, next, duration } of visits) {
      expect(driver(replay.at(entryMs - 1), id).pit.visits).toHaveLength(0);
      for (const time of [entryMs, entryMs + 1, exitMs - 1]) {
        const inPit = driver(replay.at(time), id);
        expect(inPit.tyre.value).toBe(prior);
        expect(inPit.pit).toMatchObject({
          status: { value: 'in-pit' }, completed: { observed: 0, exact: 0 },
          visits: [{ entry: { timeMs: entryMs }, exit: null, durationMs: { value: null, reason: 'not-observed' } }],
        });
      }
      for (const time of [exitMs, exitMs + 1]) {
        const out = driver(replay.at(time), id);
        expect(out.tyre.value).toBe(next);
        expect(out.pit).toMatchObject({
          status: { value: 'out-of-pit' }, completed: { observed: 1, exact: 1 },
          visits: [{ exit: { timeMs: exitMs }, durationMs: { value: duration, evidence: {
            classification: 'reconstructed', method: 'exit-time-minus-entry-time',
            entry: { timeMs: entryMs }, exit: { timeMs: exitMs }, linkProvenanceId: 'clock',
          } } }],
        });
      }
    }
    expect(driver(replay.at(145908), 'ivo').pit).toMatchObject({ visits: [], completed: { observed: 0, exact: 0 } });
  });

  it('applies source finish statuses and exposes final completed and best observed laps', () => {
    for (const [id, time] of [['ivo', 138771], ['arden', 143128], ['mira', 145908]] as const) {
      expect(driver(replay.at(time - 1), id).classification.status.value).toBe('running');
      const atFinish = driver(replay.at(time), id);
      expect(atFinish.classification.status).toMatchObject({ value: 'finished', evidence: { event: { timeMs: time } } });
      expect(atFinish.laps.current).toMatchObject({ value: null, reason: 'no-active-lap' });
      expect(atFinish.laps.latestCompleted).toMatchObject({ lap: 4, completion: { event: { timeMs: time } } });
      if (time < session.durationMs) expect(driver(replay.at(time + 1), id).classification.status.value).toBe('finished');
    }
    const final = replay.at(145908);
    expect(order(final)).toEqual(['ivo', 'arden', 'mira']);
    expect(final.participants.map((person) => person.laps.completed)).toEqual(
      Array.from({ length: 3 }, () => ({ observed: 4, exact: 4 })),
    );
    expect(final.participants.map((person) => person.laps.bestObserved?.completion?.durationMs.value))
      .toEqual([32672, 34295, 34365]);
  });

  it('rejects invalid timestamps consistently and accepts both session boundaries', () => {
    for (const time of [-1, 145909, 0.5, NaN, Infinity, -Infinity, Number.MAX_SAFE_INTEGER + 1]) {
      expect(() => replay.at(time)).toThrow(RangeError);
    }
    expect(replay.at(-0).timeMs).toBe(0);
    expect(replay.at(145908).timeMs).toBe(145908);
  });
});

describe('authoritative evidence and event gaps', () => {
  it('waits for a classification, replaces fields with null, and applies the last same-timestamp snapshot', () => {
    const replay = createReplayEngine(scenario([
      start(0, 1), classification(20, 1, 'running'), classification(30, null, null),
      classification(40, 1, 'running'), classification(40, null, 'retired'),
      classification(50, null, 'not-classified'), end(100, 1, observation(100)),
    ]));
    expect(driver(replay.at(19)).classification).toMatchObject({
      latestReport: null, rank: { value: null, reason: 'not-observed' }, status: { value: null },
    });
    expect(driver(replay.at(29)).classification).toMatchObject({ rank: { value: 1 }, status: { value: 'running' } });
    expect(driver(replay.at(30)).classification).toMatchObject({
      latestReport: { event: { timeMs: 30 } },
      rank: { value: null, reason: 'missing', evidence: { provenanceId: 'missing-field' } },
      status: { value: null, reason: 'invalid', evidence: { provenanceId: 'invalid-field' } },
    });
    expect(driver(replay.at(40)).classification).toMatchObject({
      latestReport: { event: { sequence: 1 } }, rank: { value: null }, status: { value: 'retired' },
    });
    expect(driver(replay.at(1000)).classification.status.value).toBe('not-classified');
    const running = createReplayEngine(scenario([start(0, 1), classification(0, 1, 'running'), end(100, 1, observation(100))]));
    expect(driver(running.at(1000)).classification.status.value).toBe('running');
  });

  it('invalidates only current state at an inclusive gap and only restores fields with new evidence', () => {
    const replay = createReplayEngine(scenario([
      start(0, 1), classification(0, 1, 'running'), sector(40, 1, observation(40)),
      end(100, 1, observation(100)), start(100, 2), entry(120),
      classification(201, 1, 'running'), exit(210, 120, 'unchanged'),
      sector(220, 2, observation(null, 'invalid-field')), end(240, 2, observation(null, 'missing-field')),
      start(350, 4), exit(360, null, 'hard'), entry(370), end(380, 4, observation(30)),
    ], [{ startMs: 150, endMs: 199 }, { startMs: 300, endMs: 349 }]));
    const before = driver(replay.at(149));
    expect(before.pit.status.value).toBe('in-pit');
    expect(before.laps.completed).toEqual({ observed: 1, exact: 1 });
    for (const time of [150, 199, 200]) {
      const state = replay.at(time);
      expect(state.eventCoverage).toEqual({
        observed: time >= 200, latestGap: { startMs: 150, endMs: 199, provenanceId: 'event-outage' },
      });
      const person = driver(state);
      expect(person.classification.latestReport?.event.timeMs).toBe(0);
      expect(person.classification.latestReport?.rank.value).toBe(1);
      expect(person.startingTyre.value).toBe('medium');
      expect(person.laps.latestCompleted?.completion?.durationMs.value).toBe(100);
      expect(person.pit.visits[0]?.entry?.timeMs).toBe(120);
      for (const field of [person.classification.rank, person.classification.status,
        person.tyre, person.laps.current, person.pit.status, person.pit.visits[0]?.durationMs]) {
        expect(field).toMatchObject({ value: null, reason: 'coverage-gap', evidence: { gap: { startMs: 150 } } });
      }
    }
    const freshRank = driver(replay.at(201));
    expect(freshRank.classification.rank.value).toBe(1);
    expect([freshRank.tyre.value, freshRank.pit.status.value, freshRank.laps.current.value]).toEqual([null, null, null]);

    const linked = driver(replay.at(210));
    expect(linked.pit).toMatchObject({
      status: { value: 'out-of-pit' }, completed: { observed: 1, exact: null },
      visits: [{ entry: { timeMs: 120 }, exit: { timeMs: 210 },
        durationMs: { value: null, reason: 'coverage-gap' }, tyreChange: { value: 'unchanged' } }],
    });
    expect(linked.tyre.value).toBeNull();
    expect(linked.laps.current.value).toBeNull();

    const sectorRecovery = driver(replay.at(220));
    expect(sectorRecovery.laps.current).toMatchObject({ value: 2, evidence: { event: { type: 'sector-end' } } });
    expect(sectorRecovery.laps.history[1]?.sectors[0]?.durationMs).toMatchObject({ value: null, reason: 'invalid' });
    const lapEnd = driver(replay.at(240));
    expect(lapEnd.laps.latestCompleted?.completion?.durationMs).toMatchObject({ value: null, reason: 'missing' });
    expect(lapEnd.laps.bestObserved?.lap).toBe(1);
    expect(lapEnd.laps.completed).toEqual({ observed: 2, exact: null });

    const missingEntry = driver(replay.at(360));
    expect(missingEntry.pit.visits[1]).toMatchObject({
      entry: null, exit: { timeMs: 360 }, entryLink: { value: null, reason: 'missing' },
      durationMs: { value: null, reason: 'missing', evidence: { provenanceId: 'missing-field' } },
    });
    expect(missingEntry.tyre.value).toBe('hard');
    expect(missingEntry.classification.rank.value).toBeNull();

    const final = driver(replay.at(1000));
    expect(final.laps.history.map((lap) => lap.lap)).toEqual([1, 2, 4]);
    expect(final.laps.completed).toEqual({ observed: 3, exact: null });
    expect(final.laps.bestObserved?.completion?.durationMs.value).toBe(30);
    expect(final.pit.status.value).toBe('in-pit');
    expect(final.pit.visits.at(-1)).toMatchObject({ entry: { timeMs: 370 }, exit: null });
    expect(final.pit.completed).toEqual({ observed: 2, exact: null });
  });

  it('keeps a missing lap start explicit when later sector and lap evidence exists', () => {
    const replay = createReplayEngine(scenario([
      sector(15, 1, observation(null, 'missing-field')), end(30, 1, observation(25)),
    ], [{ startMs: 0, endMs: 9 }]));
    const initial = driver(replay.at(0));
    expect(initial.tyre).toMatchObject({ value: null, reason: 'coverage-gap' });
    expect(initial.startingTyre.value).toBe('medium');
    expect(initial.laps.completed).toEqual({ observed: 0, exact: null });
    expect(driver(replay.at(15)).laps.current.value).toBe(1);
    expect(driver(replay.at(30)).laps).toMatchObject({
      current: { value: null, reason: 'no-active-lap' },
      completed: { observed: 1, exact: null },
      latestCompleted: { start: null, completion: { durationMs: { value: 25 } } },
    });
  });

  it('retains a supported compound when unchanged and clears it when the change is unavailable', () => {
    const replay = createReplayEngine(scenario([
      entry(20), exit(40, 20, 'unchanged'), entry(60), exit(80, 60, null),
      entry(100), exit(120, 100, 'unchanged'), entry(140), exit(160, 140, 'wet'),
    ]));
    expect(driver(replay.at(40)).tyre).toMatchObject({ value: 'medium', evidence: { kind: 'starting-tyre' } });
    expect(driver(replay.at(79)).tyre.value).toBe('medium');
    const unknown = driver(replay.at(80)).tyre;
    expect(unknown).toMatchObject({ value: null, reason: 'invalid', evidence: { provenanceId: 'invalid-field' } });
    expect(driver(replay.at(120)).tyre).toEqual(unknown);
    expect(driver(replay.at(160)).tyre).toMatchObject({ value: 'wet', evidence: { event: { timeMs: 160 } } });
    expect(driver(replay.at(160)).pit.completed).toEqual({ observed: 4, exact: 4 });
    const unavailableStart = createReplayEngine(scenario([], [], observation(null, 'invalid-field')));
    expect(driver(unavailableStart.at(0)).tyre).toMatchObject({ value: null, reason: 'invalid' });
  });
});

describe('determinism and isolation', () => {
  it('matches fresh seeks and a source-event scan at every boundary and 128 seeded intermediate times', () => {
    const session = validated();
    const cases = new Set<number>();
    for (const { timeMs } of session.events.entries) {
      for (const time of [timeMs - 1, timeMs, timeMs + 1]) {
        if (time >= 0 && time <= session.durationMs) cases.add(time);
      }
    }
    expect(cases.size).toBe(121);
    let seed = 20261203;
    while (cases.size < 249) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      cases.add(seed % (session.durationMs + 1));
    }
    const expected = new Map([...cases].map((time) => [time, createReplayEngine(session).at(time)]));
    const forward = [...cases].sort((left, right) => left - right);
    const reverse = [...forward].reverse();
    const alternating = forward.flatMap((time, i) => [time, reverse[i] ?? time, time]);
    for (const history of [forward, reverse, alternating]) {
      const replay = createReplayEngine(session);
      for (const time of history) expect(replay.at(time)).toEqual(expected.get(time));
    }

    for (const [time, state] of expected) {
      const past = session.events.entries.filter((event) => event.timeMs <= time);
      const snapshot = past.findLast((event) => event.type === 'classification');
      for (const person of state.participants) {
        const row = snapshot?.standings.find((standing) => standing.participantId === person.participantId);
        const laps = past.filter((event): event is Extract<RaceEvent, { type: 'lap-end' }> =>
          event.type === 'lap-end' && event.participantId === person.participantId);
        const validDurations = laps.flatMap((lap) => lap.durationMs.value === null ? [] : [lap.durationMs.value]);
        const pitExits = past.filter((event) => event.type === 'pit-exit' && event.participantId === person.participantId);
        expect(person.classification.rank.value).toBe(row?.rank.value ?? null);
        expect(person.classification.status.value).toBe(row?.status.value ?? null);
        expect(person.classification.latestReport?.event.id).toBe(snapshot?.id);
        expect(person.laps.completed).toEqual({ observed: laps.length, exact: laps.length });
        expect(person.laps.latestCompleted?.completion?.event.id).toBe(laps.at(-1)?.id);
        expect(person.laps.bestObserved?.completion?.durationMs.value ?? null)
          .toBe(validDurations.length > 0 ? Math.min(...validDurations) : null);
        expect(person.pit.completed).toEqual({ observed: pitExits.length, exact: pitExits.length });
      }
    }
  });

  it('gives identical race state with different circuit geometry, positions and telemetry', () => {
    const original = validated();
    const altered = validated();
    for (const point of altered.circuit.geometry.points) point.xM += 100;
    for (const series of altered.positions) {
      for (const sample of series.samples) if (sample.distanceM.value !== null) sample.distanceM.value = 0;
    }
    for (const series of altered.telemetry.series) {
      for (const sample of series.samples) if (sample.value.value !== null) sample.value.value = 0;
    }
    const left = createReplayEngine(original);
    const right = createReplayEngine(validated(altered));
    for (const time of [0, 68847, 69272, 109527, 145908]) expect(left.at(time)).toEqual(right.at(time));
  });

  it('leaves the input intact and isolates queries from mutations to input or returned state', () => {
    const session = scenario([start(0, 1), classification(0, 1, 'running'), entry(20),
      exit(30, 20, 'hard'), end(40, 1, observation(40))], [{ startMs: 100, endMs: 199 }]);
    const untouched = structuredClone(session);
    const replay = createReplayEngine(session);
    const early = replay.at(40);
    const late = replay.at(300);
    const expectedEarly = structuredClone(early);
    const expectedLate = structuredClone(late);
    expect(session).toEqual(untouched);

    const person = driver(early);
    const report = person.classification.latestReport;
    const completion = person.laps.latestCompleted?.completion;
    const visit = person.pit.visits[0];
    if (!report || !completion || !visit?.entry || !late.eventCoverage.latestGap) throw new Error('Missing test evidence');
    report.event.id = 'changed';
    report.rank.value = 99;
    completion.durationMs.value = 1;
    visit.entry.timeMs = 0;
    late.eventCoverage.latestGap.endMs = 1000;
    person.laps.history.length = 0;
    early.participants.length = 0;
    const originalEntry = session.events.entries[0];
    const originalGap = session.events.coverage.gaps[0];
    const originalDriver = session.participants[0];
    if (!originalEntry || !originalGap || !originalDriver) throw new Error('Missing original test data');
    originalEntry.id = 'changed-source';
    originalGap.endMs = 1000;
    originalDriver.startingTyre.value = 'wet';
    session.events.entries.length = 0;
    session.events.coverage.gaps.length = 0;
    session.participants.length = 0;

    expect(replay.at(40)).toEqual(expectedEarly);
    expect(replay.at(300)).toEqual(expectedLate);
  });
});
