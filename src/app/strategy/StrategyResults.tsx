import { useState } from 'react';
import type { ModeledStrategy, StrategyComparison, TimeComponents } from '../../domain/strategy/engine.ts';
import { StrategyPlots } from './StrategyPlots.tsx';
import styles from './Strategy.module.css';

function seconds(ms: number) { return (ms / 1000).toFixed(3) + ' s'; }

function signed(ms: number) {
  return (ms > 0 ? '+' : ms < 0 ? '−' : '') + seconds(Math.abs(ms));
}

function duration(ms: number) {
  const hours = Math.floor(ms / 3_600_000);
  const minutes = Math.floor((ms % 3_600_000) / 60_000);
  const s = (ms % 60_000 / 1000).toFixed(3).padStart(6, '0');
  return (hours > 0 ? hours + ':' : '') + String(minutes).padStart(2, '0') + ':' + s;
}

function ScenarioSummary({ scenario, title, which }: { scenario: ModeledStrategy; title: string; which: 'one' | 'two' }) {
  return <div className={styles.scenarioSummary} data-scenario={which}>
    <span>{title}</span>
    <strong data-scenario-time={which}>{duration(scenario.totals.totalMs)}</strong>
    <small>{scenario.plan.stops.length === 1 ? 'Stop after lap ' : 'Stops after laps '}{scenario.plan.stops.join(' and ')}</small>
  </div>;
}

function Stints({ scenario, title }: { scenario: ModeledStrategy; title: string }) {
  return <div className={styles.stintRow}>
    <span>{title}</span>
    <div>
      <div className={styles.stintBar} aria-hidden="true">
        {scenario.stints.map((stint) => <span key={stint.stint} data-compound={stint.compound}
          style={{ flexBasis: (stint.toLap - stint.fromLap + 1) / scenario.assumptions.raceLaps * 100 + '%' }}>
          {stint.compound}
        </span>)}
      </div>
      <div className={styles.stintLabels}>{scenario.stints.map((stint) =>
        <span key={stint.stint} data-compound={stint.compound}><i />{stint.compound} · {stint.fromLap}–{stint.toLap}</span>)}</div>
    </div>
  </div>;
}

function Breakdown({ result }: { result: StrategyComparison }) {
  const rows: [keyof TimeComponents, string][] = [
    ['baseMs', 'Base pace'], ['degradationMs', 'Degradation'], ['pitLossMs', 'Pit loss'], ['totalMs', 'Estimated total'],
  ];
  return <section className={styles.breakdown} aria-labelledby="breakdown-title">
    <header className={styles.subhead}><h3 id="breakdown-title">Time breakdown</h3><small>Difference is two stop − one stop</small></header>
    <table className={styles.breakTable} role="table">
      <thead role="rowgroup"><tr role="row"><th scope="col">Component</th><th scope="col">One stop</th><th scope="col">Two stop</th><th scope="col">Difference</th></tr></thead>
      <tbody role="rowgroup">{rows.map(([key, label]) => <tr key={key} data-component={key} role="row">
        <th scope="row" role="rowheader">{label}</th>
        <td role="cell"><span aria-hidden="true">One stop</span><data value={result.oneStop.totals[key]}>{seconds(result.oneStop.totals[key])}</data></td>
        <td role="cell"><span aria-hidden="true">Two stop</span><data value={result.twoStop.totals[key]}>{seconds(result.twoStop.totals[key])}</data></td>
        <td role="cell"><span aria-hidden="true">Difference</span><data value={result.difference[key]}>{signed(result.difference[key])}</data></td>
      </tr>)}</tbody>
    </table>
  </section>;
}

function LapDetails({ scenario, title, lap }: { scenario: ModeledStrategy; title: string; lap: number }) {
  const row = scenario.laps[lap - 1];
  if (!row) return null;
  return <div className={styles.lapDetails}>
    <h4>{title} · stint {row.stint}</h4>
    <dl>
      <div><dt>Compound</dt><dd>{row.compound}</dd></div>
      <div><dt>Tyre age</dt><dd>{row.tyreAge} laps</dd></div>
      <div><dt>Base pace</dt><dd>{seconds(row.baseMs)}</dd></div>
      <div><dt>Degradation</dt><dd>{seconds(row.degradationMs)}</dd></div>
      <div><dt>Driving pace</dt><dd>{seconds(row.drivingMs)}</dd></div>
      <div><dt>Pit loss after lap</dt><dd>{seconds(row.pitLossMs)}</dd></div>
      <div><dt>Lap total</dt><dd>{seconds(row.totalMs)}</dd></div>
      <div><dt>Cumulative</dt><dd>{duration(row.cumulativeMs)}</dd></div>
    </dl>
  </div>;
}

export function StrategyResults({ result }: { result: StrategyComparison }) {
  const n = result.oneStop.assumptions.raceLaps;
  const [inspection, setInspection] = useState(result.oneStop.plan.stops[0] ?? 1);
  const lap = Math.min(inspection, n);
  const delta = result.cumulativeDelta[lap - 1]?.differenceMs;
  const outcome = result.lowerTime === 'equal' ? 'Equal estimated duration'
    : result.lowerTime === 'one-stop' ? 'One stop has the lower estimate' : 'Two stop has the lower estimate';

  return <section className={styles.panel + ' ' + styles.results} aria-labelledby="strategy-results">
    <header className={styles.panelHead}>
      <h2 id="strategy-results">Scenario comparison</h2>
      <span className={styles.modeled}>Modeled · v{result.modelVersion}</span>
    </header>
    <div className={styles.summary}>
      <ScenarioSummary scenario={result.oneStop} title="One stop" which="one" />
      <div className={styles.difference}>
        <span>Two stop − one stop</span>
        <strong data-strategy-difference={result.difference.totalMs}>{signed(result.difference.totalMs)}</strong>
        <small>{outcome}</small>
      </div>
      <ScenarioSummary scenario={result.twoStop} title="Two stop" which="two" />
    </div>
    <p className={styles.resultMode}>
      {result.search ? <>Best modeled scenarios within the selected windows and compounds.
        {' '}{result.search.oneStop.candidatesEvaluated.toLocaleString('en-US')} one-stop and{' '}
        {result.search.twoStop.candidatesEvaluated.toLocaleString('en-US')} two-stop candidates.</> : 'Entered stops · shared compound assumptions'}
    </p>
    <section className={styles.stints} aria-label="Stint plan">
      <header className={styles.subhead}><h3>Stint plan</h3><small>Completed laps</small></header>
      <Stints scenario={result.oneStop} title="One stop" />
      <Stints scenario={result.twoStop} title="Two stop" />
    </section>
    <StrategyPlots result={result} lap={lap} onLap={setInspection} />
    <section className={styles.inspect} aria-labelledby="strategy-inspection">
      <header className={styles.subhead}>
        <h3 id="strategy-inspection">Inspect lap {lap}</h3>
        {delta !== undefined && <strong data-inspected-delta={delta}>{signed(delta)} cumulative delta</strong>}
      </header>
      <label className={styles.scrub}>
        <span>Completed lap</span>
        <input type="range" min={1} max={n} step={1} value={lap} aria-valuetext={'Lap ' + lap + ' of ' + n}
          onChange={(event) => setInspection(event.currentTarget.valueAsNumber)} />
      </label>
      <details className={styles.details}>
        <summary>Lap contributions and tyre age</summary>
        <div className={styles.lapPair}>
          <LapDetails scenario={result.oneStop} title="One stop" lap={lap} />
          <LapDetails scenario={result.twoStop} title="Two stop" lap={lap} />
        </div>
      </details>
    </section>
    <Breakdown result={result} />
  </section>;
}
