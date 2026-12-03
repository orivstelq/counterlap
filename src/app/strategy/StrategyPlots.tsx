import { useMemo } from 'react';
import type { CSSProperties, PointerEvent } from 'react';
import type { StrategyComparison } from '../../domain/strategy/engine.ts';
import styles from './Strategy.module.css';

const WIDTH = 1000, HEIGHT = 88, INSET = 8;

function lapTicks(n: number) {
  return [...new Set([0, ...[0.25, 0.5, 0.75].map((part) => Math.round(n * part)), n])];
}

function line(values: number[], y: (value: number) => number, initial?: number) {
  const x = (index: number) => WIDTH * index / values.length;
  const [first] = values;
  if (first === undefined) return '';
  if (initial !== undefined) {
    return 'M0,' + y(initial) + values.map((value, i) => 'H' + x(i + 1) + 'V' + y(value)).join('');
  }
  return 'M0,' + y(first) + values.map((value, i) => 'V' + y(value) + 'H' + x(i + 1)).join('');
}

function profiles(result: StrategyComparison) {
  const values = result.cumulativeDelta.map(({ differenceMs }) => differenceMs);
  const one = result.oneStop.laps.map(({ drivingMs }) => drivingMs);
  const two = result.twoStop.laps.map(({ drivingMs }) => drivingMs);
  const cap = Math.max(1000, Math.ceil(Math.max(...values.map(Math.abs)) / 1000) * 1000);
  const low = Math.floor(Math.min(...one, ...two) / 1000) * 1000;
  const high = Math.max(low + 1000, Math.ceil(Math.max(...one, ...two) / 1000) * 1000);
  const scale = (min: number, max: number) =>
    (value: number) => HEIGHT - INSET - (value - min) / (max - min) * (HEIGHT - 2 * INSET);
  return [
    { id: 'delta', title: 'Cumulative delta', unit: 's · two − one',
      ticks: ['+' + cap / 1000, '0', '−' + cap / 1000], paths: [{ style: styles.deltaLine, data: line(values, scale(-cap, cap), 0) }] },
    { id: 'pace', title: 'Driving pace', unit: 's / lap', ticks: [String(high / 1000), String(low / 1000)],
      paths: [{ style: styles.oneLine, data: line(one, scale(low, high)) }, { style: styles.twoLine, data: line(two, scale(low, high)) }] },
  ];
}

function PlotArt({ result, plot }: { result: StrategyComparison; plot: ReturnType<typeof profiles>[number] }) {
  const n = result.oneStop.laps.length;
  const x = (lap: number) => WIDTH * lap / n;
  return <>
    {lapTicks(n).map((tick) => <line key={tick} className={styles.grid}
      x1={x(tick)} x2={x(tick)} y1={0} y2={HEIGHT} vectorEffect="non-scaling-stroke" />)}
    {[INSET, HEIGHT / 2, HEIGHT - INSET].map((row) => <line key={row}
      className={plot.id === 'delta' && row === HEIGHT / 2 ? styles.zero : styles.grid}
      x1={0} x2={WIDTH} y1={row} y2={row} vectorEffect="non-scaling-stroke" />)}
    {plot.paths.map((path) => <path key={path.style} className={path.style} d={path.data} vectorEffect="non-scaling-stroke" />)}
    {[result.oneStop, result.twoStop].map((scenario, index) => scenario.plan.stops.map((stop) =>
      <line key={index + '-' + stop} className={index === 0 ? styles.oneStopMark : styles.twoStopMark}
        x1={x(stop)} x2={x(stop)} y1={index === 0 ? 0 : HEIGHT - 8} y2={index === 0 ? 8 : HEIGHT}
        vectorEffect="non-scaling-stroke" />))}
  </>;
}

export function StrategyPlots({ result, lap, onLap }: {
  result: StrategyComparison; lap: number; onLap(lap: number): void;
}) {
  const n = result.oneStop.laps.length;
  const plots = useMemo(() => profiles(result).map((plot) => ({
    ...plot, art: <PlotArt result={result} plot={plot} />,
  })), [result]);
  const axisWidth = Math.max(...plots.flatMap(({ ticks: values }) => values.map((tick) => tick.length)));
  const cursor = lap / n * WIDTH;
  const ticks = lapTicks(n);

  function inspect(event: PointerEvent<SVGSVGElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width > 0) onLap(Math.max(1, Math.min(n, Math.round(n * (event.clientX - rect.left) / rect.width))));
  }

  return <section className={styles.profiles} aria-label="Modeled lap plots"
    style={{ '--scale-width': axisWidth + 'ch' } as CSSProperties}>
    <header className={styles.subhead}>
      <h3>Lap profiles</h3>
      <div className={styles.plotLegend}>
        <span className={styles.oneKey}>One stop</span><span className={styles.twoKey}>Two stop</span>
        <span>Ticks mark stops</span>
      </div>
    </header>
    {plots.map((plot) => <div className={styles.lane} key={plot.id} data-plot={plot.id}>
      <h4 className={styles.axisTitle}>{plot.title}<small>{plot.unit}</small></h4>
      <div className={styles.axisLabels}>{plot.ticks.map((tick) => <span key={tick}>{tick}</span>)}</div>
      <svg className={styles.plot} viewBox={'0 0 ' + WIDTH + ' ' + HEIGHT} preserveAspectRatio="none"
        aria-hidden="true" onPointerDown={inspect}>
        {plot.art}
        <line className={styles.cursor} x1={cursor} x2={cursor} y1={0} y2={HEIGHT} vectorEffect="non-scaling-stroke" />
      </svg>
    </div>)}
    <div className={styles.lapTicks} aria-label="Completed lap axis">
      {ticks.map((tick) => <span key={tick} style={{ left: tick / n * 100 + '%' }}>{tick}</span>)}
    </div>
    <div className={styles.axisCaption}>Completed laps</div>
  </section>;
}
