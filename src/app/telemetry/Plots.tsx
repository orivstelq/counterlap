import { memo, useMemo } from 'react';
import type { PointerEvent } from 'react';
import type { TelemetryChannel } from '../../domain/session/schema.ts';
import type { ChannelValue, DeltaValue, LapComparison, Trace } from '../../domain/telemetry/compare.ts';
import { lowerBound } from '../../domain/telemetry/evidence.ts';
import { CHANNEL_LABELS, displayValue, distanceText } from './format.ts';
import styles from './Telemetry.module.css';

const WIDTH = 1000, HEIGHT = 90, INSET = 8;
const lanes = [0, 0.25, 0.5, 0.75, 1];

export function nearestDistance(axis: readonly number[], distance: number) {
  const i = lowerBound(axis, distance, (value) => value);
  const after = axis[i], before = axis[i - 1];
  if (after === undefined) return Math.max(0, i - 1);
  if (before === undefined) return i;
  return distance - before <= after - distance ? i - 1 : i;
}

type Channel = TelemetryChannel | 'delta';
type PlotTrace = Trace<ChannelValue | DeltaValue>;

function domain(channel: Channel, traces: PlotTrace[]): [number, number] {
  if (channel === 'brake' || channel === 'throttle') return [0, 100];
  let maximum = 0, minimum = 0;
  for (const trace of traces) {
    for (const item of trace.values) {
      if (item.kind === 'unavailable') continue;
      const value = displayValue(channel, item.value);
      maximum = Math.max(maximum, value);
      minimum = Math.min(minimum, value);
    }
  }
  if (channel === 'gear') return [minimum, Math.max(1, maximum)];
  if (channel === 'delta') {
    const span = Math.max(0.5, Math.ceil(Math.max(maximum, -minimum) * 2) / 2);
    return [-span, span];
  }
  return [0, Math.max(20, Math.ceil(maximum / 20) * 20)];
}

function axisLabel(channel: Channel, value: number) {
  if (channel === 'delta' && value > 0) return '+' + value;
  if (channel === 'gear' && value === -1) return 'R';
  if (channel === 'gear' && value === 0) return 'N';
  return String(value).replace('-', '−');
}

function paths(
  trace: PlotTrace, axis: number[], x: (distance: number) => number, y: (value: number) => number,
) {
  const segments: string[] = [];
  let previousM: number | undefined, previousValue: number | undefined;
  for (const segment of trace.segments) {
    if (previousM !== segment.fromM || previousValue !== segment.fromValue) {
      segments.push('M' + x(segment.fromM) + ',' + y(segment.fromValue));
    }
    segments.push('L' + x(segment.toM) + ',' + y(segment.toValue));
    previousM = segment.toM;
    previousValue = segment.toValue;
  }
  const samples: string[] = [];
  for (const [index, item] of trace.values.entries()) {
    const distance = axis[index];
    if (distance === undefined || item.kind === 'unavailable') continue;
    const measured = 'samples' in item && item.samples.length === 1;
    if (measured) samples.push('M' + x(distance) + ',' + (y(item.value) - 1.2) + 'v2.4');
  }
  return { lines: segments.join(''), samples: samples.join('') };
}

type PlotGeometry = ReturnType<typeof makePlot>;

function makePlot(channel: Channel, axis: number[], lengthM: number, reference: PlotTrace, comparison?: PlotTrace) {
  const range = domain(channel, comparison ? [reference, comparison] : [reference]);
  const [min, max] = range;
  const x = (distance: number) => distance / lengthM * WIDTH;
  const y = (value: number) => {
    const fraction = (displayValue(channel, value) - min) / (max - min);
    return HEIGHT - INSET - fraction * (HEIGHT - 2 * INSET);
  };
  return {
    min, max, y, x,
    reference: paths(reference, axis, x, y),
    comparison: comparison ? paths(comparison, axis, x, y) : undefined,
  };
}

const PlotArt = memo(function PlotArt({ model, delta }: { model: PlotGeometry; delta: boolean }) {
  return (
    <>
      {lanes.map((tick) => <line key={tick} className={styles.grid} x1={tick * WIDTH} x2={tick * WIDTH} y1={0} y2={HEIGHT}
        vectorEffect="non-scaling-stroke" />)}
      {[INSET, HEIGHT / 2, HEIGHT - INSET].map((y) => <line key={y}
        className={delta && y === HEIGHT / 2 ? styles.zero : styles.grid}
        x1={0} x2={WIDTH} y1={y} y2={y} vectorEffect="non-scaling-stroke" />)}
      <g className={delta ? styles.deltaTrace : styles.referenceTrace}>
        <path d={model.reference.lines} className={styles.traceLine} vectorEffect="non-scaling-stroke" />
        {model.reference.samples && <path d={model.reference.samples} className={styles.sourceDot} vectorEffect="non-scaling-stroke" />}
      </g>
      {model.comparison && <g className={styles.comparisonTrace}>
        <path d={model.comparison.lines} className={styles.traceLine} vectorEffect="non-scaling-stroke" />
        {model.comparison.samples && <path d={model.comparison.samples} className={styles.sourceTick} vectorEffect="non-scaling-stroke" />}
      </g>}
    </>
  );
});

function Lane({ label, unit, channel, model, distanceM, lengthM, onInspect }: {
  label: string; unit: string; channel: Channel; model: PlotGeometry;
  distanceM: number; lengthM: number; onInspect(distanceM: number): void;
}) {
  const x = model.x(distanceM);
  function inspect(event: PointerEvent<SVGSVGElement>) {
    if (event.type === 'pointermove' && event.pointerType !== 'mouse' && event.buttons === 0) return;
    const box = event.currentTarget.getBoundingClientRect();
    if (box.width > 0) onInspect((event.clientX - box.left) / box.width * lengthM);
  }
  return (
    <div className={styles.lane} data-channel={channel}>
      <div className={styles.axisLabels}>
        <h3>{label}<small>{unit}</small></h3>
        <div aria-label="Vertical axis">
          <span>{axisLabel(channel, model.max)}</span>
          <span>{axisLabel(channel, model.min)}</span>
        </div>
      </div>
      <svg className={styles.plot} viewBox={'0 0 ' + WIDTH + ' ' + HEIGHT} preserveAspectRatio="none" aria-hidden="true"
        onPointerDown={inspect} onPointerMove={inspect}>
        <PlotArt model={model} delta={channel === 'delta'} />
        <line className={styles.crosshair} x1={x} x2={x} y1={0} y2={HEIGHT} vectorEffect="non-scaling-stroke" />
      </svg>
    </div>
  );
}

export function Plots({ result, cursor, onInspect }: {
  result: LapComparison; cursor: number; onInspect(distanceM: number): void;
}) {
  const { distances, lengthM } = result;
  const distanceM = distances[cursor] ?? 0;
  const models = useMemo(() => [
    ...result.channels.map(({ channel, reference, comparison }) => ({
      channel, ...CHANNEL_LABELS[channel], model: makePlot(channel, result.distances, result.lengthM, reference, comparison),
    })),
    { channel: 'delta' as const, label: 'Time delta', unit: 's · B − A',
      model: makePlot('delta', result.distances, result.lengthM, result.delta) },
  ], [result]);

  return (
    <section className={styles.panel} aria-labelledby="telemetry-traces">
      <header className={styles.panelHead}>
        <h2 id="telemetry-traces">Distance traces</h2>
        <div className={styles.legend}>
          <span className={styles.referenceTrace}><i />A · Reference</span>
          <span className={styles.comparisonTrace}><i />B · Comparison</span>
        </div>
      </header>
      <div className={styles.lanes}>
        {models.map((item) => <Lane key={item.channel} {...item} distanceM={distanceM} lengthM={lengthM} onInspect={onInspect} />)}
        <div className={styles.distanceTicks} aria-label="Circuit distance in metres">
          {lanes.map((fraction) => <span key={fraction}>{Math.round(fraction * lengthM)}</span>)}
        </div>
      </div>
      <label className={styles.scrub}>
        <span>Inspect distance</span>
        <input type="range" min={0} max={lengthM} step="any" value={distanceM} aria-valuetext={distanceText(distanceM)}
          onChange={(event) => onInspect(event.currentTarget.valueAsNumber)}
          onKeyDown={(event) => {
            if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
            const up = event.key === 'ArrowRight' || event.key === 'ArrowUp';
            const down = event.key === 'ArrowLeft' || event.key === 'ArrowDown';
            if (!up && !down) return;
            event.preventDefault();
            onInspect(distances[cursor + (up ? 1 : -1)] ?? distanceM);
          }} />
      </label>
    </section>
  );
}
