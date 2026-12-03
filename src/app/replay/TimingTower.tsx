import { useLayoutEffect, useRef } from 'react';
import type { RaceState } from '../../domain/replay/engine.ts';
import type { ClassificationStatus, TyreCompound } from '../../domain/replay/state.ts';
import type { CircuitDriver } from './drawCircuit.ts';
import { formatTime, rankedParticipants } from './presentation.ts';
import styles from './Workspace.module.css';

const statusLabels: Record<ClassificationStatus, string> = {
  running: 'Running', finished: 'Finished', retired: 'Retired', 'not-classified': 'Not classified',
};
const tyreLabels: Record<TyreCompound, string> = {
  soft: 'S', medium: 'M', hard: 'H', intermediate: 'I', wet: 'W',
};

function Unavailable() {
  return <span className={styles.unavailable}><span aria-hidden="true">—</span><span className={styles.srOnly}>Unavailable</span></span>;
}

function duration(value: number | null | undefined) {
  return value == null ? <Unavailable /> : formatTime(value);
}

export function TimingTower({
  state, drivers, selectedId, onSelect, partial = false,
}: {
  state: RaceState; drivers: CircuitDriver[]; selectedId: string; onSelect(id: string): void; partial?: boolean;
}) {
  const report = state.participants[0]?.classification.latestReport;
  const classificationIsHistorical = Boolean(report && state.eventCoverage.latestGap
    && report.event.timeMs < state.eventCoverage.latestGap.startMs);
  const selected = state.participants.find((person) => person.participantId === selectedId);
  const selectedDriver = drivers.find((person) => person.id === selectedId);
  const recentLaps = selected?.laps.history.filter((lap) => lap.completion).slice(-4) ?? [];
  const ordered = partial ? state.participants : rankedParticipants(state);
  const order = ordered.map((person) => person.participantId).join(',');
  const body = useRef<HTMLTableSectionElement>(null);
  const focusedDriver = useRef<string | null>(null);

  useLayoutEffect(() => {
    const active = document.activeElement;
    const id = focusedDriver.current;
    if (!id || !(active instanceof HTMLButtonElement) || !body.current?.contains(active)
      || active.dataset.selectDriver === id) return;
    for (const button of body.current.querySelectorAll<HTMLButtonElement>('[data-select-driver]')) {
      if (button.dataset.selectDriver === id) {
        button.focus({ preventScroll: true });
        break;
      }
    }
  }, [order]);

  return (
    <section className={styles.panel} aria-labelledby="tower-title">
      <header className={styles.panelHead}>
        <h2 id="tower-title">Timing tower</h2>
        <span className={styles.report}>
          {partial ? 'Individual reports · partial coverage'
            : report ? <>{classificationIsHistorical ? 'Prior report' : 'Last reported'} <b>{formatTime(report.event.timeMs)}</b></>
            : 'Awaiting classification'}
        </span>
      </header>
      <table className={styles.timing} aria-label="Reported race classification" role="table">
        <thead>
          <tr>
            <th scope="col">{partial ? 'Reported' : 'Pos'}</th><th scope="col">Driver</th><th scope="col">Tyre</th>
            <th scope="col">Lap</th><th scope="col">Last</th><th scope="col">Best</th><th scope="col">Pits</th>
          </tr>
        </thead>
        <tbody ref={body}>
          {ordered.map((person, slot) => {
            const driver = drivers.find((item) => item.id === person.participantId);
            if (!driver) return null;
            const status = person.classification.status.value;
            const tyre = person.tyre.value;
            const laps = person.laps.completed;
            const stops = person.pit.completed;
            const currentLap = person.laps.current.value;
            const priorReport = person.classification.latestReport;
            return (
              <tr key={slot} data-selected={selectedId === driver.id} data-driver={driver.color} data-participant={driver.id}>
                <td className={styles.rank}>{partial && priorReport?.rank.value != null
                  ? <>{priorReport.rank.value}<small className={styles.driverStatus}>{formatTime(priorReport.event.timeMs)}</small></>
                  : person.classification.rank.value ?? <Unavailable />}</td>
                <td className={styles.driverCell}>
                  <button type="button" className={styles.driverButton} aria-pressed={selectedId === driver.id}
                    aria-label={'Select ' + driver.name} data-select-driver={driver.id}
                    onFocus={() => { focusedDriver.current = driver.id; }} onClick={() => onSelect(driver.id)}>
                    <span className={styles.driverNumber}>{driver.number}</span>
                    <span>{driver.name}</span>
                  </button>
                  <span className={styles.driverStatus} data-status={status ?? 'unavailable'}>
                    {status ? statusLabels[status] : <Unavailable />}
                  </span>
                </td>
                <td>
                  <span className={styles.mobileLabel}>Tyre</span>
                  {tyre ? <span className={styles.tyre} data-tyre={tyre} title={tyre}>
                    <span aria-hidden="true">{tyreLabels[tyre]}</span><span className={styles.srOnly}>{tyre}</span>
                  </span> : <Unavailable />}
                </td>
                <td>
                  <span className={styles.mobileLabel}>Lap</span>
                  {currentLap === null || partial
                    ? <span title={laps.exact === null ? 'Observed completed laps' : 'Completed laps'}>
                      {laps.observed}{laps.exact === null ? '+' : ''}
                      <span className={styles.srOnly}>{laps.exact === null ? ' observed completed laps' : ' completed laps'}</span>
                    </span>
                    : <span title="Current lap">{currentLap}<span className={styles.srOnly}> current lap</span></span>}
                </td>
                <td className={styles.lastCell}>
                  <span className={styles.mobileLabel}>Last lap</span>
                  {duration(person.laps.latestCompleted?.completion?.durationMs.value)}
                </td>
                <td className={styles.bestCell}>
                  <span className={styles.mobileLabel}>Best lap</span>
                  {duration(person.laps.bestObserved?.completion?.durationMs.value)}
                </td>
                <td>
                  <span className={styles.mobileLabel}>Pits</span>
                  {partial ? <Unavailable /> : person.pit.status.value === 'in-pit'
                    ? <span className={styles.inPit}>In<span className={styles.srOnly}> pit lane</span></span>
                    : <span>{stops.observed}{stops.exact === null ? '+' : ''}
                      <span className={styles.srOnly}>{stops.exact === null ? ' observed pit stops' : ' completed pit stops'}</span>
                    </span>}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {selectedDriver && <div className={styles.lapDetail} aria-label={'Observed laps for ' + selectedDriver.name}>
        <header><h3>Recent laps</h3><span>{selectedDriver.name}</span></header>
        <div className={styles.lapDetailBody}>
          {recentLaps.length === 0 ? <p>No completed laps at this time.</p> : <dl>
            {recentLaps.map((lap) => <div key={lap.lap}>
              <dt>Lap {lap.lap}</dt><dd>{duration(lap.completion?.durationMs.value)}</dd>
            </div>)}
          </dl>}
        </div>
      </div>}
    </section>
  );
}
