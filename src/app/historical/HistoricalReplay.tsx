import { useState } from 'react';
import type { HistoricalSession } from '../../domain/session/schema.ts';
import type { ParticipantState, RaceState } from '../../domain/replay/state.ts';
import { formatTime } from '../replay/presentation.ts';
import styles from './Historical.module.css';

type Roster = HistoricalSession['participants'];

export function HistoricalTower({ state, roster, selectedId, onSelect }: {
  state: RaceState; roster: Roster; selectedId: string; onSelect(id: string): void;
}) {
  return <section className={styles.panel} aria-labelledby="historical-tower">
    <header className={styles.panelHead}><h2 id="historical-tower">Timing tower</h2><span>Individual rank reports</span></header>
    <div className={styles.scrollTable} tabIndex={0} role="region" aria-label="Scrollable historical timing tower">
      <table aria-describedby="historical-tower-note" className={styles.tower} role="table">
        <thead><tr><th scope="col">Driver</th><th scope="col">Rank / report time</th>
          <th scope="col">Laps</th><th scope="col">Last lap</th><th scope="col">Best lap</th></tr></thead>
        <tbody>{state.participants.map((person, index) => {
          const driver = roster[index];
          if (!driver) return null;
          const report = person.classification.latestReport;
          return <tr key={person.participantId} data-participant={person.participantId} data-selected={selectedId === driver.id}>
            <td><button type="button" data-select-driver={driver.id} aria-label={'Select ' + driver.name}
              aria-pressed={selectedId === driver.id} onClick={() => onSelect(driver.id)}>
              <span className={styles.number}>{driver.displayNumber}</span> {driver.name}
            </button></td>
            <td><span aria-hidden="true" className={styles.mobileLabel}>Rank</span>
              {report?.rank.value != null ? <span className={styles.rankReport}>
                <strong>P{report.rank.value}</strong>
                <time aria-label={'Reported at ' + formatTime(report.event.timeMs) + ' session time'}>{formatTime(report.event.timeMs)}</time>
              </span> : <Missing />}</td>
            <td><span aria-hidden="true" className={styles.mobileLabel}>Laps</span>{person.laps.completed.observed}</td>
            <td><span aria-hidden="true" className={styles.mobileLabel}>Last</span>{lapTime(person.laps.latestCompleted?.completion?.durationMs.value)}</td>
            <td><span aria-hidden="true" className={styles.mobileLabel}>Best</span>{lapTime(person.laps.bestObserved?.completion?.durationMs.value)}</td>
          </tr>;
        })}</tbody>
      </table>
    </div>
    <p id="historical-tower-note" className={styles.towerNote}>Roster order. Rank times are session-relative and reports are asynchronous. Lap counts include supported completions only. Dashes indicate unavailable values.</p>
  </section>;
}

function Missing() {
  return <span><span aria-hidden="true">—</span><span className={styles.srOnly}>Unavailable</span></span>;
}

function lapTime(value: number | null | undefined) {
  return value == null ? <Missing /> : formatTime(value);
}

type ObservedLap = { lap: number; durationMs: number; timeMs: number; eventId: string; provenanceId: string };

function completedLaps(person: ParticipantState | undefined) {
  return person?.laps.history.flatMap((lap): ObservedLap[] => {
    const completion = lap.completion;
    const durationMs = completion?.durationMs.value;
    if (!completion || durationMs == null) return [];
    return [{ lap: lap.lap, durationMs, timeMs: completion.event.timeMs,
      eventId: completion.event.id, provenanceId: completion.event.provenanceId }];
  }) ?? [];
}

function LapPlot({ laps }: { laps: ObservedLap[] }) {
  const durations = laps.map((lap) => lap.durationMs / 1000);
  const min = Math.floor(Math.min(...durations));
  const max = Math.max(min + 1, Math.ceil(Math.max(...durations)));
  const from = laps[0]?.lap ?? 1;
  const to = laps.at(-1)?.lap ?? from;
  return <div className={styles.lapPlot}>
    <div className={styles.scaleLabels} aria-hidden="true"><span>{max} s</span><span>{min} s</span></div>
    <svg viewBox="0 0 400 84" preserveAspectRatio="none" aria-hidden="true" className={styles.plot}>
      {[5, 42, 79].map((y) => <path key={y} d={'M0 ' + y + 'H400'} className={styles.gridline} vectorEffect="non-scaling-stroke" />)}
      {laps.map(({ lap, durationMs }) => {
        const x = from === to ? 200 : 4 + 392 * (lap - from) / (to - from);
        const y = 79 - 74 * (durationMs / 1000 - min) / (max - min);
        return <path className={styles.point} key={lap} d={'M' + x + ' ' + y + 'h.01'} vectorEffect="non-scaling-stroke" />;
      })}
    </svg>
    <span className={styles.axisLabel}>{from === to ? 'Lap ' + from : 'Lap ' + from + '–' + to}</span>
  </div>;
}

function reportTitle(report: HistoricalSession['history']['reports'][number]) {
  const read = (label: string) => report.details.find((item) => item.label === label)?.value ?? 'Unavailable';
  if (report.kind === 'stint') return 'Reported stint · ' + read('Compound') + ' · laps ' + read('First lap') + '–' + read('Last lap');
  if (report.kind === 'pit') return 'Reported pit observation · lap ' + read('Lap');
  return 'Untimed lap report · lap ' + read('Lap');
}

export function HistoricalAnalysis({ session, person, name }: {
  session: HistoricalSession; person: ParticipantState | undefined; name: string;
}) {
  const [lapNumber, setLapNumber] = useState(0);
  const [reportPage, setReportPage] = useState(0);
  const laps = completedLaps(person);
  const lap = laps.find((item) => item.lap === lapNumber) ?? laps.at(-1);
  const sourceTime = lap && session.history.eventEvidence.find((row) => row.eventId === lap.eventId)?.sourceTimeUtc;
  const reports = session.history.reports.filter((item) => item.participantId === person?.participantId
    && (item.kind === 'stint' || item.kind === 'pit' || item.kind === 'lap'));
  const pageSize = 8;

  return <section className={styles.panel} aria-labelledby="historical-analysis">
    <header className={styles.panelHead}><h2 id="historical-analysis">Driver analysis</h2><span>{name}</span></header>
    <div className={styles.historyBody}>
      <h3>Observed lap duration history</h3>
      {lap ? <>
        <LapPlot laps={laps} />
        <div className={styles.lapSelection}>
          <label>Inspect completed lap<select aria-label="Inspect completed lap" value={lap.lap}
            onChange={(event) => setLapNumber(Number(event.currentTarget.value))}>
            {laps.map((item) => <option key={item.lap} value={item.lap}>Lap {item.lap}</option>)}
          </select></label>
          <dl className={styles.metrics}>
            <div><dt>Reported duration</dt><dd>{formatTime(lap.durationMs)}</dd></div>
            <div><dt>Reconstructed end</dt><dd data-lap-end={lap.timeMs}>{formatTime(lap.timeMs)}</dd></div>
          </dl>
        </div>
        <p>{sourceTime && <>Approximate source start {sourceTime}. </>}Clock evidence <code>{lap.provenanceId}</code>.</p>
      </> : <p>No supported lap completions at this cursor.</p>}
      <details className={styles.reports}>
        <summary>Whole-session source reports · {reports.length}</summary>
        <p>This archive is independent of the replay cursor and can include later records. Stint ranges do not timestamp tyre changes. Pit reports do not establish entry or exit times.</p>
        {reports.slice(reportPage * pageSize, (reportPage + 1) * pageSize).map((item) =>
          <details key={item.id}>
            <summary>{reportTitle(item)}</summary>
            <dl className={styles.metrics}>{item.details.map(({ label, value }, index) =>
              <div key={index}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
            <p>{item.sourceTimeUtc ? <>Source timestamp {item.sourceTimeUtc} · </> : 'Precise event time unavailable · '}
              Evidence <code>{item.provenanceId}</code></p>
          </details>)}
        {!reports.length && <p>No stint, pit, or untimed lap reports for this driver.</p>}
        {reports.length > pageSize && <div className={styles.actions}>
          <button type="button" disabled={!reportPage} onClick={() => setReportPage(reportPage - 1)}>Previous reports</button>
          <button type="button" disabled={(reportPage + 1) * pageSize >= reports.length}
            onClick={() => setReportPage(reportPage + 1)}>Next reports</button>
        </div>}
      </details>
      <p>Geometry and centreline distance are unavailable for this session.</p>
    </div>
  </section>;
}
