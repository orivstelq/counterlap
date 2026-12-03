import { useState } from 'react';
import { MODEL_LIMITS } from '../../domain/strategy/engine.ts';
import { exampleDraft, runDraft } from './draft.ts';
import type { StrategyMode, StrategyRun } from './draft.ts';
import { StrategyForm } from './StrategyForm.tsx';
import { StrategyResults } from './StrategyResults.tsx';
import styles from './Strategy.module.css';

export function StrategyWorkspace() {
  const [draft, setDraft] = useState(exampleDraft);
  const [run, setRun] = useState<StrategyRun | null>(() => runDraft(exampleDraft(), 'explicit'));
  const value = run?.ok ? run.value : null;

  function reset() {
    const example = exampleDraft();
    setDraft(example);
    setRun(runDraft(example, 'explicit'));
  }

  function evaluate(mode: StrategyMode) {
    setRun(runDraft(draft, mode));
  }

  return <main className={styles.workspace} aria-label="Strategy workspace">
    <header className={styles.session}>
      <div>
        <h1>Race strategy</h1>
        <p>Hypothetical one-stop and two-stop scenarios with fresh tyres and constant conditions</p>
      </div>
      <span className={styles.modeled}>Modeled data</span>
    </header>
    <div className={styles.analysis}>
      <div className={styles.editor}>
        <StrategyForm fields={{
          draft, issues: run && !run.ok ? run.issues : [],
          onChange(field, next) {
            setDraft((previous) => ({ ...previous, [field]: next }));
            setRun(null);
          },
        }} onEvaluate={evaluate} onReset={reset} />
        <details className={styles.panel + ' ' + styles.limitations}>
          <summary>Assumptions and limitations</summary>
          <p>This is an illustrative model. Pit loss adds time relative to ordinary driving pace.</p>
          <ul>{MODEL_LIMITS.map((limit) => <li key={limit}>{limit}</li>)}</ul>
        </details>
      </div>
      {value?.status === 'modeled' ? <StrategyResults result={value} />
        : <section className={styles.panel + ' ' + styles.empty} aria-labelledby="strategy-empty-result">
          <header className={styles.panelHead}><h2 id="strategy-empty-result">Scenario comparison</h2></header>
          {value?.status === 'infeasible' ? <div role="status">
            <strong>Infeasible pit windows</strong>
            <p>{value.search.oneStop.candidatesEvaluated} one-stop and {value.search.twoStop.candidatesEvaluated} two-stop
              candidates. An ordered stop combination must leave at least one lap in every stint.</p>
          </div>
            : <div role="status"><strong>{run && !run.ok ? 'Inputs need attention' : 'Inputs changed'}</strong>
              <p>{run && !run.ok ? 'Correct the highlighted inputs and evaluate again.' : 'Evaluate entered stops or search the windows to see the new comparison.'}</p>
            </div>}
        </section>}
    </div>
  </main>;
}
