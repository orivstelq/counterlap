import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createTelemetryAnalysis, extractTelemetryLaps } from '../src/domain/telemetry/compare.ts';
import type { LapComparison, TelemetryAnalysis } from '../src/domain/telemetry/compare.ts';
import type { CanonicalSession, RaceEvent, TelemetryChannel } from '../src/domain/session/schema.ts';
import { validateSession } from '../src/domain/session/validate.ts';
import { displayValue, formatValue } from '../src/app/telemetry/format.ts';

const raw: unknown = JSON.parse(readFileSync(new URL('../data/synthetic/breakwater-race.json', import.meta.url), 'utf8'));

function checked(input = raw): CanonicalSession {
  const result = validateSession(input);
  if (!result.ok) throw new Error(JSON.stringify(result.issue));
  if (result.session.schemaVersion !== 1) throw new Error('Expected the schema v1 test fixture.');
  return result.session;
}

function compare(analysis: TelemetryAnalysis, a = 'arden:1', b = 'mira:1') {
  const result = analysis.compare(a, b);
  if (!result) throw new Error('Expected comparable laps');
  return result;
}

function channel(comparison: LapComparison, key: TelemetryChannel) {
  const result = comparison.channels.find((item) => item.channel === key);
  if (!result) throw new Error('Missing comparison channel');
  return result;
}

function at<T>(comparison: LapComparison, values: T[], distance: number): T {
  const index = comparison.distances.findIndex((d) => Math.abs(d - distance) < 1e-8);
  const value = values[index];
  if (value === undefined) throw new Error('Missing inspection knot ' + distance);
  return value;
}

const span = (startMs: number, endMs: number) => ({ startMs, endMs });
const sample = (value: number | null, provenanceId: string) => ({ value, provenanceId });
const covered = { observed: [span(0, 4000)], gaps: [] };

function fixture() {
  const base = checked();
  const events: RaceEvent[] = [];
  const positions: CanonicalSession['positions'] = [];
  const series: CanonicalSession['telemetry']['series'] = [];
  for (const [id, start, middle, finish, offset] of [
    ['arden', 100, 500, 1100, 0], ['mira', 2000, 2600, 3500, 5],
  ] as const) {
    const event = { sequence: 0, provenanceId: 'clock', participantId: id, lap: 1 };
    events.push({ ...event, id: id + '-start', type: 'lap-start', timeMs: start });
    events.push({ ...event, id: id + '-end', type: 'lap-end', timeMs: finish,
      durationMs: sample(finish - start, 'elapsed') });
    positions.push({ participantId: id, coverage: structuredClone(covered),
      samples: [[start, 0], [middle, 512], [finish, 1280]].map(([timeMs, distanceM]) => ({
        timeMs: timeMs ?? 0, distanceM: sample(distanceM ?? 0, 'positions'),
      })) });
    for (const { id: channel } of base.telemetry.channels) {
      const basis = channel === 'speed' ? 'speed' : 'controls';
      const values = channel === 'speed' ? [10 + offset, 20 + offset, 30 + offset]
        : channel === 'gear' ? [0, 2, 4] : [0, 0.5, 1];
      const times = channel === 'gear' ? [start, (start + middle) / 2, finish] : [start, middle, finish];
      series.push({ participantId: id, channel, coverage: structuredClone(covered),
        samples: times.map((timeMs, i) => ({ timeMs, value: sample(values[i] ?? 0, basis) })) });
    }
  }
  const ids = new Set(['geometry', 'clock', 'elapsed', 'positions', 'controls', 'speed', 'invalid-brake']);
  const provenance = base.provenance.filter((basis) => ids.has(basis.id)).map((basis) => ({
    ...basis, coverage: basis.id === 'geometry' ? [] : [span(0, 4000)],
  }));
  return checked({
    ...base, id: 'controlled-telemetry', durationMs: 4000,
    participants: base.participants.filter(({ id }) => id !== 'ivo'),
    events: { entries: events, coverage: structuredClone(covered) }, positions, provenance,
    telemetry: { channels: base.telemetry.channels, series },
  });
}

function positions(session: CanonicalSession) {
  const series = session.positions[0];
  if (!series) throw new Error('Missing first position series');
  return series;
}

function changeSpeed(session: CanonicalSession) {
  const series = session.telemetry.series.find(({ participantId, channel }) => participantId === 'arden' && channel === 'speed');
  if (!series) throw new Error('Missing speed test series');
  return series;
}

describe('lap timing and Breakwater boundaries', () => {
  it('extracts participant-specific starts, ends and pit events from the validated fixture', () => {
    const laps = extractTelemetryLaps(checked());
    expect(laps.map((lap) => [lap.id, lap.start?.timeMs, lap.end?.timeMs])).toEqual([
      ['arden:1', 0, 32672], ['arden:2', 32672, 75922], ['arden:3', 75922, 109527], ['arden:4', 109527, 143128],
      ['mira:1', 0, 34295], ['mira:2', 34295, 68847], ['mira:3', 68847, 111223], ['mira:4', 111223, 145908],
      ['ivo:1', 0, 34582], ['ivo:2', 34582, 69272], ['ivo:3', 69272, 104406], ['ivo:4', 104406, 138771],
    ]);
    expect(laps.filter((lap) => lap.pitEvents.length).map((lap) => [lap.id, lap.pitEvents.map((e) => e.timeMs)]))
      .toEqual([['arden:2', [37430, 49430]], ['mira:3', [73751, 84251]]]);
    expect(laps[0]).toMatchObject({ status: 'complete', duration: { value: 32672, provenanceId: 'elapsed' },
      end: { id: 'arden-lap-1-end' }, nextStart: { id: 'arden-lap-2-start', timeMs: 32672 } });
  });

  it('rejects partial timing when the start, finish, or authoritative duration is missing', () => {
    const missingStart = fixture();
    missingStart.events.entries = missingStart.events.entries.filter((event) => event.id !== 'arden-start');
    missingStart.events.coverage = { observed: [span(0, 99), span(101, 4000)],
      gaps: [{ ...span(100, 100), provenanceId: 'invalid-brake' }] };
    const missingFinish = fixture();
    missingFinish.events.entries = missingFinish.events.entries.filter((event) => event.id !== 'arden-end');
    const missingDuration = fixture();
    const end = missingDuration.events.entries.find((event) => event.type === 'lap-end');
    if (end?.type !== 'lap-end') throw Error('Missing lap end');
    end.durationMs = sample(null, 'invalid-brake');
    for (const [session, reason] of [[missingStart, 'missing-start'], [missingFinish, 'missing-finish'],
      [missingDuration, 'missing-duration']] as const) {
      const analysis = createTelemetryAnalysis(checked(session));
      expect(analysis.laps.find((lap) => lap.id === 'arden:1')).toMatchObject({ status: 'partial', reason });
      expect(analysis.compare('arden:1', 'mira:1')).toBeNull();
    }
  });

  it('anchors the paired finish without using the next lap’s telemetry sample', () => {
    const analysis = createTelemetryAnalysis(checked());
    const first = compare(analysis);
    expect(at(first, first.delta.values, 1280)).toMatchObject({
      value: 1623, reference: { elapsedMs: 32672, position: [{ value: 0, timeMs: 32672 }],
        boundary: [{ id: 'arden-lap-1-end' }, { id: 'arden-lap-2-start' }] },
    });
    expect(at(first, channel(first, 'speed').reference.values, 1280)).toMatchObject({ reason: 'outside-channel' });
    const sameDriver = compare(analysis, 'arden:1', 'arden:2');
    expect(at(sameDriver, channel(sameDriver, 'speed').comparison.values, 0)).toMatchObject({
      kind: 'exact', samples: [{ timeMs: 32672 }],
    });
  });

  it('keeps a finish unaligned when its position cannot anchor the full circuit', () => {
    const session = fixture();
    const last = positions(session).samples.at(-1);
    if (!last) throw Error('Missing position at finish');
    last.distanceM.value = 0;
    const result = compare(createTelemetryAnalysis(checked(session)));
    expect(result.totalDeltaMs).toBe(500);
    expect(at(result, result.delta.values, 1280)).toMatchObject({ kind: 'unavailable', reason: 'outside-position' });
  });
});

describe('distance and channel evidence', () => {
  it('uses chronological monotonic position brackets and independent channel interpolation', () => {
    const result = compare(createTelemetryAnalysis(fixture()));
    const speed = channel(result, 'speed');
    expect(at(result, speed.reference.values, 256)).toMatchObject({
      kind: 'reconstructed', value: 15, samples: [{ timeMs: 100, classification: 'recorded' }, { timeMs: 500 }],
      alignment: { elapsedMs: 200, position: [{ timeMs: 100 }, { timeMs: 500 }], kind: 'reconstructed' },
    });
    expect(at(result, speed.reference.values, 512)).toMatchObject({ kind: 'exact', value: 20 });
    expect(at(result, speed.reference.values, 1280)).toMatchObject({ kind: 'exact', value: 30 });
    expect(speed.reference.supported).toEqual([{ startM: 0, endM: 1280 }]);
    expect(displayValue('speed', 20)).toBe(72);
    expect(formatValue('throttle', 0.5)).toBe('50.0 %');
  });

  it('keeps zeros and only emits discrete gear when a telemetry sample exists at the aligned time', () => {
    const result = compare(createTelemetryAnalysis(fixture()));
    for (const key of ['throttle', 'brake'] as const) {
      expect(at(result, channel(result, key).reference.values, 0)).toMatchObject({ kind: 'exact', value: 0 });
    }
    const gear = channel(result, 'gear').reference;
    expect(at(result, gear.values, 0)).toMatchObject({ kind: 'exact', value: 0 });
    expect(at(result, gear.values, 256)).toMatchObject({
      kind: 'reconstructed', value: 2, samples: [{ timeMs: 300, classification: 'modeled' }],
      alignment: { kind: 'reconstructed' },
    });
    expect(at(result, gear.values, 250)).toMatchObject({ reason: 'gear-between-samples' });
    expect(gear.sourceCount).toBe(3);
    expect(gear.continuousM).toBe(0);
    expect(gear.segments).toEqual([]);
    expect(formatValue('gear', 0)).toBe('N (0)');
  });

  it('distinguishes unsupported channels, coverage gaps, null observations and outside support', () => {
    const session = fixture();
    session.telemetry.channels = session.telemetry.channels.filter(({ id }) => id !== 'throttle');
    session.telemetry.series = session.telemetry.series.filter(({ channel }) => channel !== 'throttle');
    const speed = changeSpeed(session);
    speed.samples.splice(1, 0, { timeMs: 300, value: sample(null, 'invalid-brake') });
    const result = compare(createTelemetryAnalysis(checked(session)));
    expect(channel(result, 'throttle').reference.available).toBe(false);
    expect(at(result, channel(result, 'throttle').reference.values, 0)).toMatchObject({ reason: 'unsupported-channel' });
    const values = channel(result, 'speed').reference.values;
    for (const d of [250, 256, 260]) expect(at(result, values, d)).toMatchObject({
      reason: 'channel-sample', provenanceIds: ['invalid-brake'],
    });

    const withGap = fixture();
    changeSpeed(withGap).coverage = { observed: [span(0, 249), span(351, 4000)],
      gaps: [{ ...span(250, 350), provenanceId: 'invalid-brake' }] };
    const gap = compare(createTelemetryAnalysis(checked(withGap)));
    expect(at(gap, channel(gap, 'speed').reference.values, 256)).toMatchObject({ reason: 'channel-gap' });
    expect(channel(gap, 'speed').reference.supported).toEqual([{ startM: 512, endM: 1280 }]);
  });

  it('splits coverage at position and event gaps and null positions without extrapolating', () => {
    const positionGap = fixture();
    positions(positionGap).coverage = { observed: [span(0, 299), span(400, 4000)],
      gaps: [{ ...span(300, 399), provenanceId: 'invalid-brake' }] };
    const timeGap = fixture();
    timeGap.events.coverage = { observed: [span(0, 299), span(400, 4000)],
      gaps: [{ ...span(300, 399), provenanceId: 'invalid-brake' }] };
    const missingPoint = fixture();
    positions(missingPoint).samples.splice(1, 0, { timeMs: 300, distanceM: sample(null, 'invalid-brake') });
    for (const [session, reason] of [[positionGap, 'position-gap'], [timeGap, 'timing-gap'],
      [missingPoint, 'position-sample']] as const) {
      const result = compare(createTelemetryAnalysis(checked(session)));
      expect(at(result, result.delta.values, 250)).toMatchObject({ reason });
      expect(result.delta.supported).toEqual([{ startM: 512, endM: 1280 }]);
      expect(result.delta.segments.every((item) => item.fromM >= 512)).toBe(true);
      expect(at(result, result.delta.values, 0)).toMatchObject({ value: 0 });
    }
    const clipped = fixture();
    positions(clipped).samples.shift();
    const result = compare(createTelemetryAnalysis(checked(clipped)));
    expect(at(result, result.delta.values, 0)).toMatchObject({ reason: 'outside-position' });
  });

  it('rejects ambiguous inversions and exact plateaus while retaining unambiguous ranges', () => {
    const reverse = fixture();
    positions(reverse).samples.splice(1, 0,
      { timeMs: 300, distanceM: sample(500, 'positions') }, { timeMs: 400, distanceM: sample(320, 'positions') });
    const a = compare(createTelemetryAnalysis(checked(reverse)));
    expect(at(a, a.delta.values, 400)).toMatchObject({ reason: 'ambiguous-distance' });
    expect(at(a, a.delta.values, 200).kind).not.toBe('unavailable');
    expect(at(a, a.delta.values, 600).kind).not.toBe('unavailable');
    const plateau = fixture();
    positions(plateau).samples.splice(1, 0,
      { timeMs: 300, distanceM: sample(320, 'positions') }, { timeMs: 350, distanceM: sample(320, 'positions') });
    const b = compare(createTelemetryAnalysis(checked(plateau)));
    expect(at(b, b.delta.values, 320)).toMatchObject({ reason: 'ambiguous-distance' });
    expect(b.delta.segments.some(({ fromM, toM }) => fromM <= 320 && toM >= 320)).toBe(false);
  });
});

describe('delta and coverage regressions', () => {
  it('uses lap-relative time, has the expected sign, negates on swap and is zero against itself', () => {
    const analysis = createTelemetryAnalysis(fixture());
    const result = compare(analysis);
    expect(at(result, result.delta.values, 0)).toMatchObject({ value: 0 });
    expect(at(result, result.delta.values, 256)).toMatchObject({ value: 100,
      reference: { timeMs: 300, elapsedMs: 200 }, comparison: { timeMs: 2300, elapsedMs: 300 } });
    expect(at(result, result.delta.values, 512)).toMatchObject({ value: 200 });
    expect(at(result, result.delta.values, 1280)).toMatchObject({ value: 500 });
    const reverse = compare(analysis, 'mira:1', 'arden:1');
    for (const [i, delta] of result.delta.values.entries()) {
      const swapped = reverse.delta.values[i];
      if (delta.kind !== 'unavailable' && swapped && swapped.kind !== 'unavailable') {
        expect(delta.value + swapped.value).toBeCloseTo(0, 10);
      }
    }
    const same = compare(analysis, 'arden:1', 'arden:1');
    expect(same.delta.values.every((value) => value.kind === 'unavailable' || value.value === 0)).toBe(true);
  });

  it('retains fixture gaps and deltas without changing the input', () => {
    const session = checked();
    const original = structuredClone(session);
    const analysis = createTelemetryAnalysis(session);
    const first = compare(analysis);
    expect(first.totalDeltaMs).toBe(1623);
    expect(at(first, first.delta.values, 420)).toMatchObject({ value: 601,
      reference: { timeMs: 10868 }, comparison: { timeMs: 11469 } });
    expect(compare(analysis, 'mira:1', 'arden:1').totalDeltaMs).toBe(-1623);
    expect(compare(analysis, 'arden:1', 'ivo:1').totalDeltaMs).toBe(1910);
    expect(at(first, channel(first, 'throttle').reference.values, 420)).toMatchObject({
      reason: 'channel-gap', provenanceIds: ['dropout'],
    });
    expect(at(first, channel(first, 'brake').comparison.values, 146.481)).toMatchObject({
      reason: 'channel-sample', provenanceIds: ['invalid-brake'],
    });
    const pits = compare(analysis, 'arden:2', 'mira:3');
    expect(at(pits, pits.delta.values, 220)).toMatchObject({ reason: 'position-gap' });
    expect(pits.delta.supported).toEqual([{ startM: 0, endM: 180 }, { startM: 260, endM: 1280 }]);
    expect(pits.delta.continuousM).toBe(1200);
    expect(pits.delta.segments.some(({ fromM, toM }) => fromM < 260 && toM > 180)).toBe(false);
    expect(compare(analysis)).toEqual(first);
    const beforeMutation = structuredClone(first);
    first.reference.start.timeMs = 1;
    const listed = analysis.laps[0];
    if (listed?.start) listed.start.timeMs = 2;
    expect(compare(analysis)).toEqual(beforeMutation);
    expect(session).toEqual(original);
  });

  it('handles a validated generated stress case with 2,001 observations per loaded series', () => {
    const session = fixture();
    session.durationMs *= 4;
    const coverage = { observed: [span(0, session.durationMs)], gaps: [] };
    session.events.coverage = coverage;
    for (const basis of session.provenance) {
      if (basis.coverage.length) basis.coverage = coverage.observed;
    }
    for (const event of session.events.entries) {
      event.timeMs *= 4;
      if (event.type === 'lap-end' && event.durationMs.value !== null) event.durationMs.value *= 4;
    }
    for (const track of session.positions) {
      const arden = track.participantId === 'arden';
      const start = arden ? 400 : 8000;
      const step = arden ? 2 : 3;
      track.coverage = coverage;
      track.samples = Array.from({ length: 2001 }, (_, i) => ({
        timeMs: start + i * step, distanceM: sample(i * 1280 / 2000, 'positions'),
      }));
      for (const series of session.telemetry.series.filter((item) => item.participantId === track.participantId)) {
        series.coverage = coverage;
        series.samples = track.samples.map(({ timeMs }, i) => ({ timeMs, value: series.channel === 'speed'
          ? sample(30 + (i % 400) / 20, 'speed')
          : sample(series.channel === 'gear' ? i % 7 : (i % 200) / 200, 'controls') }));
      }
    }
    const result = compare(createTelemetryAnalysis(checked(session)));
    expect(result.distances.length).toBeGreaterThan(2001);
    expect(at(result, result.delta.values, 640)).toMatchObject({ value: 1000 });
    expect(at(result, result.delta.values, 1280)).toMatchObject({ value: 2000 });
    expect(channel(result, 'speed').reference.continuousM).toBe(1280);
  });
});
