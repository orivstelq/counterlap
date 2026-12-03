import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createPositionEvaluator } from '../src/domain/position/evaluate.ts';
import { coordinateAtDistance, fitCircuit } from '../src/domain/position/geometry.ts';
import type { CanonicalSession } from '../src/domain/session/schema.ts';
import { validateSession } from '../src/domain/session/validate.ts';

const raw: unknown = JSON.parse(readFileSync(new URL('../data/synthetic/breakwater-race.json', import.meta.url), 'utf8'));
function validated(input: unknown = raw) {
  const result = validateSession(input);
  if (!result.ok) throw new Error(JSON.stringify(result.issue));
  if (result.session.schemaVersion !== 1) throw new Error('Expected the schema v1 test fixture.');
  return result.session;
}
function arden(session: CanonicalSession) {
  const track = session.positions.find((item) => item.participantId === 'arden');
  if (!track) throw new Error('Missing Arden position series');
  return track;
}

describe('position evaluation', () => {
  it('preserves exact zero and linearly interpolates with both synthetic source references', () => {
    const at = createPositionEvaluator(validated());
    expect(at('arden', 0)).toEqual({ kind: 'sample', distanceM: 0, source: { timeMs: 0, provenanceId: 'positions' } });
    expect(at('arden', 2000)).toEqual({
      kind: 'reconstructed', distanceM: 77.291, method: 'linear-time', crossing: null,
      samples: [{ timeMs: 0, provenanceId: 'positions' }, { timeMs: 4000, provenanceId: 'positions' }],
    });
  });

  it('rejects exact nulls and the intervals on either side of a null', () => {
    const session = validated();
    const sample = arden(session).samples.find((item) => item.timeMs === 4000);
    if (!sample) throw new Error('Missing test sample');
    session.provenance.push({
      id: 'null-position', sourceId: session.metadata.sourceId, classification: 'unavailable',
      reason: 'invalid', limitations: [], coverage: [{ startMs: 4000, endMs: 4000 }],
    });
    sample.distanceM = { value: null, provenanceId: 'null-position' };
    const at = createPositionEvaluator(validated(session));
    for (const t of [3999, 4000, 4001]) {
      expect(at('arden', t)).toEqual({ kind: 'unavailable', reason: 'missing-sample', provenanceIds: ['null-position'] });
    }
  });

  it('respects inclusive pit and finish gaps and refuses to interpolate past available support', () => {
    const at = createPositionEvaluator(validated());
    expect(at('arden', 37430).kind).toBe('sample');
    for (const t of [37431, 49429]) {
      expect(at('arden', t)).toMatchObject({ kind: 'unavailable', reason: 'position-gap', provenanceIds: ['pit-centerline'] });
    }
    expect(at('arden', 49430).kind).toBe('sample');
    expect(at('arden', 143127)).toMatchObject({ kind: 'reconstructed' });
    expect(at('arden', 143128)).toMatchObject({ kind: 'sample', distanceM: 1280 });
    expect(at('arden', 143129)).toMatchObject({ kind: 'unavailable', provenanceIds: ['after-finish'] });
    const session = validated();
    const track = arden(session);
    track.samples = track.samples.slice(1, -1);
    const trimmed = createPositionEvaluator(validated(session));
    for (const t of [3999, 143128, 4000.5]) expect(trimmed('arden', t)).toMatchObject({ reason: 'outside-samples' });
  });

  it('requires each interpolation bracket to be contained in the same position and timing coverage', () => {
    const session = validated();
    const track = arden(session);
    const missing = session.provenance.find((item) => item.id === 'pit-centerline');
    if (!missing) throw new Error('Missing test provenance');
    missing.coverage.unshift({ startMs: 1000, endMs: 1999 });
    track.coverage.gaps.unshift({ startMs: 1000, endMs: 1999, provenanceId: missing.id });
    track.coverage.observed.splice(0, 1, { startMs: 0, endMs: 999 }, { startMs: 2000, endMs: 37430 });
    const positionGap = createPositionEvaluator(validated(session));
    expect(positionGap('arden', 2100)).toMatchObject({ kind: 'unavailable', reason: 'position-gap' });

    const timing = validated();
    timing.provenance.push({
      id: 'timing-gap', sourceId: timing.metadata.sourceId, classification: 'unavailable',
      reason: 'missing', limitations: [], coverage: [{ startMs: 1000, endMs: 1999 }],
    });
    timing.events.coverage = {
      observed: [{ startMs: 0, endMs: 999 }, { startMs: 2000, endMs: timing.durationMs }],
      gaps: [{ startMs: 1000, endMs: 1999, provenanceId: 'timing-gap' }],
    };
    const withTimingGap = createPositionEvaluator(validated(timing));
    expect(withTimingGap('arden', 2100)).toMatchObject({ kind: 'unavailable', reason: 'event-gap' });
    expect(withTimingGap('arden', 4000).kind).toBe('sample');
  });

  it('uses matching lap-end and lap-start events to anchor a single wrap to the finish line', () => {
    const session = validated();
    const track = arden(session);
    track.samples = track.samples.filter((sample) => sample.timeMs !== 32672);
    const at = createPositionEvaluator(validated(session));
    expect(at('arden', 32672)).toMatchObject({ kind: 'reconstructed', distanceM: 0,
      crossing: { timeMs: 32672, lapEndId: 'arden-lap-1-end', lapStartId: 'arden-lap-2-start' } });
    const before = at('arden', 32671);
    const after = at('arden', 32673);
    expect(before.kind === 'reconstructed' ? before.distanceM : -1).toBeGreaterThan(1279);
    expect(after.kind === 'reconstructed' ? after.distanceM : -1).toBeGreaterThan(0);
  });

  it('reports decreasing distances without crossing evidence and brackets with multiple crossings as unavailable', () => {
    const session = validated();
    const track = arden(session);
    const start = track.samples[0], next = track.samples[1];
    if (!start || !next) throw new Error('Missing test bracket');
    start.distanceM.value = 300;
    next.distanceM.value = 100;
    track.samples = track.samples.filter((sample) => sample.timeMs <= 4000 || sample.timeMs >= 80000);
    const at = createPositionEvaluator(validated(session));
    expect(at('arden', 2000)).toMatchObject({ kind: 'unavailable', reason: 'unsupported-crossing' });
    expect(at('arden', 32000)).toMatchObject({ kind: 'unavailable', reason: 'position-gap' });

    const ivo = session.positions.find((item) => item.participantId === 'ivo');
    if (!ivo) throw new Error('Missing non-stopping participant');
    ivo.samples = ivo.samples.filter((sample) => sample.timeMs <= 4000 || sample.timeMs >= 80000);
    expect(createPositionEvaluator(validated(session))('ivo', 32000))
      .toMatchObject({ kind: 'unavailable', reason: 'unsupported-crossing' });
  });
});

describe('circuit mapping', () => {
  const points = validated().circuit.geometry.points;

  it('returns canonical endpoints and linearly maps distance within a segment', () => {
    expect(coordinateAtDistance(points, 0)).toEqual({ xM: 0, yM: 0 });
    expect(coordinateAtDistance(points, 320)).toEqual({ xM: 320, yM: 0 });
    expect(coordinateAtDistance(points, 370)).toEqual({ xM: 360, yM: 30 });
    expect(coordinateAtDistance(points, 1280)).toEqual({ xM: 0, yM: 0 });
    expect(coordinateAtDistance(points, 1281)).toBeNull();
  });

  it('centres and fits the whole polyline with the same scale eastward and northward', () => {
    for (const [width, height] of [[900, 510], [260, 410]] as const) {
      const { project, scale } = fitCircuit(points, width, height, 40);
      const westSouth = project({ xM: 0, yM: 0 });
      const eastNorth = project({ xM: 400, yM: 310 });
      expect(eastNorth.x - westSouth.x).toBeCloseTo(400 * scale);
      expect(westSouth.y - eastNorth.y).toBeCloseTo(310 * scale);
      expect(westSouth.x + eastNorth.x).toBeCloseTo(width);
      expect(westSouth.y + eastNorth.y).toBeCloseTo(height);
      for (const point of points.map(project)) {
        const rounding = 1e-9;
        expect(point.x).toBeGreaterThanOrEqual(40 - rounding);
        expect(point.x).toBeLessThanOrEqual(width - 40 + rounding);
        expect(point.y).toBeGreaterThanOrEqual(40 - rounding);
        expect(point.y).toBeLessThanOrEqual(height - 40 + rounding);
      }
    }
  });
});
