import type { Coverage, HistoricalSession } from '../session/schema.ts';

type Series = HistoricalSession['telemetry']['series'][number];
type Sample = Series['samples'][number];

export function lowerTime<T>(items: readonly T[], target: number, time: (item: T) => number) {
  let first = 0;
  let end = items.length;
  while (first < end) {
    const middle = first + Math.floor((end - first) / 2);
    if (time(items[middle]!) < target) first = middle + 1;
    else end = middle;
  }
  return first;
}

const sampleTime = (sample: Sample) => sample.timeMs;

export function sampleAt(series: Series | undefined, timeMs: number) {
  if (!series?.samples.length) return { kind: 'unsupported' } as const;
  const index = lowerTime(series.samples, timeMs, sampleTime);
  const sample = series.samples[index];
  if (sample?.timeMs === timeMs) return { kind: 'sample', sample } as const;
  const gap = series.coverage.gaps[lowerTime(series.coverage.gaps, timeMs, (item) => item.endMs)];
  return gap && gap.startMs <= timeMs ? { kind: 'gap', gap } as const : { kind: 'between' } as const;
}

export function neighboringSampleTime(series: readonly Series[], timeMs: number, direction: -1 | 1) {
  const times = series.flatMap(({ samples }) => {
    const index = lowerTime(samples, timeMs + (direction === 1 ? 1 : 0), sampleTime);
    const sample = samples[direction === 1 ? index : index - 1];
    return sample ? [sample.timeMs] : [];
  });
  return times.length ? (direction === 1 ? Math.min(...times) : Math.max(...times)) : null;
}

export function timeWindow(cursor: number, duration: number, size: number) {
  const from = Math.floor(Math.min(cursor, duration - 1) / size) * size;
  return { from, to: Math.min(duration, from + size) };
}

export function plotSamples(series: Series | undefined, from: number, to: number, limit = 600) {
  const items = series?.samples ?? [];
  const first = lowerTime(items, from, sampleTime);
  const past = lowerTime(items, to + 1, sampleTime);
  const length = past - first;
  const count = Math.min(length, limit);
  return { length, points: Array.from({ length: count }, (_, index) =>
    items[first + Math.floor(index * (length - 1) / Math.max(1, count - 1))]!) };
}

export function gapBands(coverage: Coverage | undefined, from: number, to: number) {
  if (!coverage) return [{ from, to }];
  const gaps = coverage.gaps;
  let index = lowerTime(gaps, from, (gap) => gap.endMs);
  const bands: { from: number; to: number }[] = [];
  // Draw at most one band per visible millisecond-scale column. Dense subpixel
  // gaps remain inspectable individually at the cursor and in Inspector.
  for (let gap = gaps[index]; gap && gap.startMs <= to; gap = gaps[++index]) {
    const start = Math.max(from, gap.startMs);
    const end = Math.min(to, gap.endMs + 1);
    const last = bands.at(-1);
    const pixel = (time: number) => Math.floor(600 * (time - from) / (to - from));
    if (last && pixel(last.to) === pixel(start)) last.to = end;
    else bands.push({ from: start, to: end });
  }
  return bands;
}
