import type { CanonicalSession, Interval } from '../session/schema.ts';
import type { EventReference } from '../replay/state.ts';
import type { CompleteLap } from './laps.ts';
import { lowerBound, missing } from './evidence.ts';
import type { evidenceReader, Missing, SampleEvidence } from './evidence.ts';

type PositionSeries = CanonicalSession['positions'][number];
type Point = { distanceM: number; source: SampleEvidence; boundary: EventReference[] };
type Edge = { from: Point; to: Point };
type Slot = Point | Edge | Missing;

export type AlignedTime = {
  kind: 'exact' | 'reconstructed';
  timeMs: number;
  elapsedMs: number;
  position: SampleEvidence[];
  boundary: EventReference[];
} | Missing;

type Range<T> = { startM: number; endM: number; val: T };

function intervalAt<T extends Interval>(items: readonly T[], time: number): T | undefined {
  const span = items[lowerBound(items, time, (item) => item.endMs)];
  return span && span.startMs <= time ? span : undefined;
}

function touchingGap<T extends Interval>(items: readonly T[], start: number, end: number) {
  const first = items[lowerBound(items, start, (item) => item.endMs)];
  return first && first.startMs <= end ? first : undefined;
}

type Knot = {
  distanceM: number; points: Point[];
  starts: Edge[]; ends: Edge[];
  blockedStarts: Missing[]; blockedEnds: Missing[];
  at: Slot; after: Slot;
};

export function alignLap(
  lap: CompleteLap, series: PositionSeries, eventCoverage: CanonicalSession['events']['coverage'],
  lengthM: number, read: ReturnType<typeof evidenceReader>,
) {
  const knots = new Map<number, Knot>();
  const edges: Edge[] = [];
  const chronological: Point[] = [];
  const outside = missing('outside-position');

  function knot(distanceM: number) {
    let node = knots.get(distanceM);
    if (!node) {
      node = { distanceM, points: [], starts: [], ends: [], blockedStarts: [], blockedEnds: [], at: outside, after: outside };
      knots.set(distanceM, node);
    }
    return node;
  }

  function block({ startM, endM, val }: Range<Missing>) {
    if (startM >= endM) return;
    knot(startM).blockedStarts.push(val);
    knot(endM).blockedEnds.push(val);
  }

  knot(0);
  knot(lengthM);
  let previous: Point | undefined;
  let nullIds: string[] = [];

  const samples = series.samples.slice(
    lowerBound(series.samples, lap.start.timeMs, (sample) => sample.timeMs),
    lowerBound(series.samples, lap.end.timeMs + 1, (sample) => sample.timeMs),
  );
  for (const sample of samples) {
    const value = sample.distanceM.value;
    if (value === null) {
      nullIds.push(sample.distanceM.provenanceId);
      continue;
    }

    let distanceM = value;
    let boundary: EventReference[] = [];
    if (sample.timeMs === lap.start.timeMs) {
      if (value === lengthM && lap.previousEnd) {
        distanceM = 0;
        boundary = [lap.previousEnd, lap.start];
      } else if (value === 0) boundary = [lap.start];
      else continue;
    }
    if (sample.timeMs === lap.end.timeMs) {
      if (value === 0 && lap.nextStart) {
        distanceM = lengthM;
        boundary = [lap.end, lap.nextStart];
      } else if (value === lengthM) boundary = [lap.end];
      else continue;
    }

    const timingGap = intervalAt(eventCoverage.gaps, sample.timeMs);
    if (timingGap) continue;
    const point = { distanceM, source: read(sample.timeMs, sample.distanceM), boundary };
    chronological.push(point);
    knot(distanceM).points.push(point);

    if (!previous && nullIds.length) {
      block({ startM: 0, endM: distanceM, val: missing('position-sample', ...nullIds) });
    }
    if (previous) {
      const from = previous.source.timeMs, to = sample.timeMs;
      const observed = intervalAt(series.coverage.observed, from);
      const positionGap = touchingGap(series.coverage.gaps, from, to);
      const clockGap = touchingGap(eventCoverage.gaps, from, to);
      const reason = !observed || observed.endMs < to ? missing('position-gap', ...(positionGap ? [positionGap.provenanceId] : []))
        : clockGap ? missing('timing-gap', clockGap.provenanceId)
        : nullIds.length ? missing('position-sample', ...nullIds)
        : distanceM < previous.distanceM ? missing('ambiguous-distance', previous.source.provenanceId, point.source.provenanceId)
        : undefined;

      if (reason) {
        block({ startM: Math.min(previous.distanceM, distanceM), endM: Math.max(previous.distanceM, distanceM), val: reason });
      } else if (distanceM > previous.distanceM) {
        const edge = { from: previous, to: point };
        edges.push(edge);
        knot(previous.distanceM).starts.push(edge);
        knot(distanceM).ends.push(edge);
      }
    }
    previous = point;
    nullIds = [];
  }

  const firstPoint = chronological[0];
  if (firstPoint && firstPoint.distanceM > 0) {
    const gap = touchingGap(eventCoverage.gaps, lap.start.timeMs, firstPoint.source.timeMs);
    const positionGap = touchingGap(series.coverage.gaps, lap.start.timeMs, firstPoint.source.timeMs);
    if (gap) block({ startM: 0, endM: firstPoint.distanceM, val: missing('timing-gap', gap.provenanceId) });
    else if (positionGap) block({ startM: 0, endM: firstPoint.distanceM, val: missing('position-gap', positionGap.provenanceId) });
  }
  if (previous && previous.distanceM < lengthM) {
    const gap = touchingGap(eventCoverage.gaps, previous.source.timeMs, lap.end.timeMs);
    const positionGap = touchingGap(series.coverage.gaps, previous.source.timeMs, lap.end.timeMs);
    if (gap) block({ startM: previous.distanceM, endM: lengthM, val: missing('timing-gap', gap.provenanceId) });
    else if (positionGap) block({ startM: previous.distanceM, endM: lengthM, val: missing('position-gap', positionGap.provenanceId) });
    else if (nullIds.length) block({ startM: previous.distanceM, endM: lengthM, val: missing('position-sample', ...nullIds) });
  }
  if (!firstPoint) {
    const gap = touchingGap(eventCoverage.gaps, lap.start.timeMs, lap.end.timeMs);
    const positionGap = touchingGap(series.coverage.gaps, lap.start.timeMs, lap.end.timeMs);
    if (gap) block({ startM: 0, endM: lengthM, val: missing('timing-gap', gap.provenanceId) });
    else if (positionGap) block({ startM: 0, endM: lengthM, val: missing('position-gap', positionGap.provenanceId) });
    else if (nullIds.length) block({ startM: 0, endM: lengthM, val: missing('position-sample', ...nullIds) });
  }

  const ordered = [...knots.values()].sort((a, b) => a.distanceM - b.distanceM);
  const active = new Set<Edge>(), blocked = new Set<Missing>();
  const inversions = new Set<Missing>();
  function resolve(points: Point[]): Slot {
    const inversion = inversions.values().next().value;
    if (inversion) return inversion;
    if (active.size + points.length > 1) {
      const sampleIds = points.slice(0, 2).map((point) => point.source.provenanceId);
      for (const edge of active) {
        if (sampleIds.length >= 3) break;
        sampleIds.push(edge.from.source.provenanceId, edge.to.source.provenanceId);
      }
      return missing('ambiguous-distance', ...sampleIds);
    }
    const candidate = points[0] ?? active.values().next().value;
    const obstruction = blocked.values().next().value;
    if (candidate && obstruction) return missing('ambiguous-distance', ...obstruction.provenanceIds);
    return candidate ?? obstruction ?? outside;
  }

  // Sweep sorted distance boundaries, with chronological observations kept intact.
  for (const node of ordered) {
    for (const edge of node.ends) active.delete(edge);
    for (const gap of node.blockedEnds) {
      blocked.delete(gap);
      inversions.delete(gap);
    }
    node.at = resolve(node.points);
    for (const edge of node.starts) active.add(edge);
    for (const gap of node.blockedStarts) {
      blocked.add(gap);
      if (gap.reason === 'ambiguous-distance') inversions.add(gap);
    }
    node.after = resolve([]);
  }

  return {
    distances: ordered.map((node) => node.distanceM),
    at(distanceM: number): AlignedTime {
      if (distanceM < 0 || distanceM > lengthM) return outside;
      const index = lowerBound(ordered, distanceM, (node) => node.distanceM);
      const next = ordered[index];
      const slot = next?.distanceM === distanceM ? next.at : ordered[index - 1]?.after ?? outside;
      if ('kind' in slot) return slot;
      if ('source' in slot) return {
        kind: 'exact', timeMs: slot.source.timeMs, elapsedMs: slot.source.timeMs - lap.start.timeMs,
        position: [slot.source], boundary: slot.boundary,
      };
      const { from, to } = slot;
      const fraction = (distanceM - from.distanceM) / (to.distanceM - from.distanceM);
      const timeMs = from.source.timeMs + (to.source.timeMs - from.source.timeMs) * fraction;
      return { kind: 'reconstructed', timeMs, elapsedMs: timeMs - lap.start.timeMs,
        position: [from.source, to.source], boundary: [...from.boundary, ...to.boundary] };
    },
    distanceAt(timeMs: number) {
      const sample = chronological[lowerBound(chronological, timeMs, (point) => point.source.timeMs)];
      if (sample?.source.timeMs === timeMs) return sample.distanceM;
      const edge = edges[lowerBound(edges, timeMs, (item) => item.to.source.timeMs)];
      if (!edge || edge.from.source.timeMs >= timeMs) return undefined;
      const fraction = (timeMs - edge.from.source.timeMs) / (edge.to.source.timeMs - edge.from.source.timeMs);
      return edge.from.distanceM + (edge.to.distanceM - edge.from.distanceM) * fraction;
    },
    acceptStartSample: !lap.previousEnd || firstPoint?.source.timeMs === lap.start.timeMs && firstPoint.source.value === 0,
    acceptEndSample: !lap.nextStart || previous?.source.timeMs === lap.end.timeMs && previous.source.value === lengthM,
  };
}
