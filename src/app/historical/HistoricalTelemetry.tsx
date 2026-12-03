import { useMemo, useState } from 'react';
import type { PointerEvent } from 'react';
import type { HistoricalSession } from '../../domain/session/schema.ts';
import { gapBands, neighboringSampleTime, plotSamples, sampleAt, timeWindow } from '../../domain/telemetry/timeSamples.ts';
import { formatTime } from '../replay/presentation.ts';
import styles from './Historical.module.css';

type Series = HistoricalSession['telemetry']['series'][number];
const signals = ['speed', 'gear'] as const;
const unit = { speed: 'km/h', gear: 'ordinal' } as const;
const title = { speed: 'Speed', gear: 'Gear' } as const;
const TIME_WINDOW_MS = 30_000;

function displayValue(channel: Series['channel'], raw: number) {
  return channel === 'speed' ? raw * 3.6 : raw;
}

function readingText(channel: typeof signals[number], value: number | null) {
  if (value === null) return 'Unavailable sample';
  if (channel === 'speed') return displayValue(channel, value).toFixed(1) + ' km/h';
  return value === 0 ? '0 · Neutral' : String(value);
}

function Lane({ channel, series, from, to, cursor, onSeek }: {
  channel: typeof signals[number]; series: Series | undefined; from: number; to: number; cursor: number;
  onSeek(time: number): void;
}) {
  const plotted = useMemo(() => plotSamples(series, from, to), [series, from, to]);
  const gaps = useMemo(() => gapBands(series?.coverage, from, to), [series, from, to]);
  const points = plotted.points.flatMap(({ timeMs, value }) => value.value === null ? []
    : [{ timeMs, value: displayValue(channel, value.value) }]);
  const max = channel === 'gear' ? Math.max(8, ...points.map((point) => point.value))
    : Math.max(50, Math.ceil(Math.max(0, ...points.map((point) => point.value)) / 50) * 50);
  const min = channel === 'gear' && points.some((point) => point.value < 0) ? -1 : 0;
  const x = (time: number) => 600 * (time - from) / (to - from);

  function pick(event: PointerEvent<SVGSVGElement>) {
    const bounds = event.currentTarget.getBoundingClientRect();
    if (bounds.width === 0) return;
    const t = from + Math.round((event.clientX - bounds.left) * (to - from) / bounds.width);
    onSeek(Math.max(from, Math.min(to, t)));
  }

  return <div className={styles.lane}>
    <div className={styles.laneHeader}><h3>{title[channel]} <span>{unit[channel]}</span></h3>
      <small>{plotted.length} sample{plotted.length === 1 ? '' : 's'} in window</small></div>
    <div className={styles.lapPlot}>
      <div className={styles.scaleLabels} aria-hidden="true"><span>{max}</span><span>{min}</span></div>
      <svg className={styles.plot} viewBox="0 0 600 84" preserveAspectRatio="none" aria-hidden="true" onPointerDown={pick}>
        {gaps.map((gap) => <rect key={gap.from} x={x(gap.from)} width={Math.max(0.6, x(gap.to) - x(gap.from))}
          y="0" height="84" className={styles.gap} />)}
        {[5, 42, 79].map((y) => <path key={y} d={'M0 ' + y + 'H600'} className={styles.gridline} vectorEffect="non-scaling-stroke" />)}
        {points.map((point) => <path key={point.timeMs} vectorEffect="non-scaling-stroke" className={styles.point}
          d={'M' + x(point.timeMs) + ' ' + (79 - 74 * (point.value - min) / (max - min)) + 'h.01'} />)}
        <line className={styles.cursor} x1={x(cursor)} x2={x(cursor)} y1={0} y2={84} vectorEffect="non-scaling-stroke" />
      </svg>
    </div>
    {plotted.length > plotted.points.length && <p>Showing {plotted.points.length} actual sample positions. The cursor and sample buttons inspect the full stream.</p>}
  </div>;
}

export function HistoricalTelemetry({ session, onInspect }: { session: HistoricalSession; onInspect(): void }) {
  const supported = session.telemetry.series.filter((series) => signals.some((signal) => signal === series.channel) && series.samples.length);
  const [participant, setParticipant] = useState(supported[0]?.participantId ?? session.participants[0]?.id ?? '');
  const [cursor, setCursor] = useState(() => supported[0]?.samples[0]?.timeMs ?? 0);
  const series = supported.filter((stream) => stream.participantId === participant);
  const { from, to } = timeWindow(cursor, session.durationMs, TIME_WINDOW_MS);
  const previous = neighboringSampleTime(series, cursor, -1);
  const next = neighboringSampleTime(series, cursor, 1);
  const format = (time: number) => formatTime(time) + ' session time';

  function changeParticipant(id: string) {
    setParticipant(id);
    setCursor(neighboringSampleTime(supported.filter((item) => item.participantId === id), -1, 1) ?? 0);
  }

  return <section className={styles.panel} aria-labelledby="historical-telemetry">
    <header className={styles.panelHead}><h2 id="historical-telemetry">Time-based telemetry</h2><span>Source samples · 30-second window</span></header>
    <div className={styles.telemetryBody}>
      <div className={styles.actions}>
        <label>Driver<select aria-label="Historical telemetry driver" value={participant}
          onChange={(event) => changeParticipant(event.currentTarget.value)}>
          {session.participants.map((driver) => <option key={driver.id} value={driver.id}>
            {driver.displayNumber} · {driver.name}{supported.some((item) => item.participantId === driver.id) ? '' : ' · No samples'}
          </option>)}
        </select></label>
        <button type="button" onClick={onInspect}>Inspect time-based observations</button>
      </div>
      {series.length ? <>
        <p>Dots mark source samples. Shading marks declared gaps. Distance and location are unavailable.</p>
        <label>Session-relative time
          <input aria-label="Session-relative time" type="range" min={0} max={session.durationMs} step={1} value={cursor}
            aria-valuetext={format(cursor)} onChange={(event) => setCursor(event.currentTarget.valueAsNumber)} />
        </label>
        <div className={styles.actions}>
          <button type="button" onClick={() => setCursor(Math.max(0, from - TIME_WINDOW_MS))} disabled={from === 0}>Previous window</button>
          <button type="button" onClick={() => setCursor(to)} disabled={to >= session.durationMs}>Next window</button>
          <button type="button" onClick={() => { if (previous !== null) setCursor(previous); }} disabled={previous === null}>Previous sample</button>
          <button type="button" onClick={() => { if (next !== null) setCursor(next); }} disabled={next === null}>Next sample</button>
        </div>
        {signals.map((channel) => <Lane key={channel} channel={channel} series={series.find((item) => item.channel === channel)}
          from={from} to={to} cursor={cursor} onSeek={setCursor} />)}
        <div className={styles.timeAxis}><span>{formatTime(from)}</span><span>Session-relative time</span><span>{formatTime(to)}</span></div>
        <h3>Sample evidence at {formatTime(cursor)} <small>({cursor} ms)</small></h3>
        <dl className={styles.readings}>
          {signals.map((channel) => {
            const evidence = sampleAt(series.find((item) => item.channel === channel), cursor);
            const basisId = evidence.kind === 'sample' ? evidence.sample.value.provenanceId
              : evidence.kind === 'gap' ? evidence.gap.provenanceId : undefined;
            const basis = session.provenance.find((item) => item.id === basisId);
            const source = session.sources.find((item) => item.id === basis?.sourceId);
            return <div key={channel} data-historical-reading={channel}><dt>{title[channel]}</dt><dd>
              <strong>{evidence.kind === 'sample' ? readingText(channel, evidence.sample.value.value)
                : evidence.kind === 'gap' ? 'Declared gap' : evidence.kind === 'between' ? 'No sample at this time' : 'Unavailable stream'}</strong>
              {evidence.kind === 'gap' && <span>{formatTime(evidence.gap.startMs)}–{formatTime(evidence.gap.endMs)}</span>}
              {basis && <span>{basis.classification} · <code>{basis.id}</code>{source && ' · ' + source.name}</span>}
            </dd></div>;
          })}
        </dl>
      </> : <p role="status">No speed or gear samples were imported for this driver.</p>}
    </div>
  </section>;
}
