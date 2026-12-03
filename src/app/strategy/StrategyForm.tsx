import { DRY_COMPOUNDS } from '../../domain/strategy/engine.ts';
import type { StrategyIssue } from '../../domain/strategy/engine.ts';
import type { ScenarioKey, StrategyDraft, StrategyMode } from './draft.ts';
import styles from './Strategy.module.css';

const compoundName = { soft: 'Soft', medium: 'Medium', hard: 'Hard' } as const;

type Fields = {
  draft: StrategyDraft;
  issues: StrategyIssue[];
  onChange(field: string, value: string): void;
};

function Field({
  field, label, fields, decimal = false, hiddenLabel = false, select = false, shortLabel,
}: {
  field: string; label: string; fields: Fields; decimal?: boolean; hiddenLabel?: boolean; select?: boolean; shortLabel?: string;
}) {
  const error = fields.issues.find((issue) => issue.field === field);
  const errorId = 'strategy-error-' + field;
  const shared = {
    name: field, value: fields.draft[field] ?? '', 'aria-invalid': error ? true : undefined,
    'aria-describedby': error ? errorId : undefined,
  };
  return <div className={styles.field}>
    <label>
      <span className={hiddenLabel ? styles.srOnly : undefined}>{label}</span>
      {shortLabel && <span aria-hidden="true" className={styles.shortLabel}>{shortLabel}</span>}
      {select ? <select {...shared} onChange={(event) => fields.onChange(field, event.currentTarget.value)}>
        {DRY_COMPOUNDS.map((compound) => <option key={compound} value={compound}>{compoundName[compound]}</option>)}
      </select> : <input {...shared} type="text" inputMode={decimal ? 'decimal' : 'numeric'}
        onChange={(event) => fields.onChange(field, event.currentTarget.value)} />}
    </label>
    {error && <small id={errorId} className={styles.fieldError}>{error.message}</small>}
  </div>;
}

function PlanEditor({ fields, scenario, stopCount, title }: {
  fields: Fields; scenario: ScenarioKey; stopCount: 1 | 2; title: string;
}) {
  return <fieldset className={styles.plan}>
    <legend>{title}</legend>
    <div className={styles.compounds} data-count={stopCount + 1}>
      {Array.from({ length: stopCount + 1 }, (_, i) => <Field key={i} fields={fields}
        field={scenario + '.compounds.' + i} label={title + ' stint ' + (i + 1)} select />)}
    </div>
    <div className={styles.stops}>
      <div className={styles.stopLabels} aria-hidden="true"><span>Stop</span><span>After lap</span><span>Earliest</span><span>Latest</span></div>
      {Array.from({ length: stopCount }, (_, i) => {
        const name = title + ', pit stop ' + (i + 1);
        return <div key={i} className={styles.stop}>
          <span>{'Stop ' + (i + 1)}</span>
          <Field fields={fields} field={scenario + '.stops.' + i} label={name + ' after lap'} shortLabel="After lap" hiddenLabel />
          <Field fields={fields} field={scenario + '.windows.' + i + '.fromLap'} label={name + ' earliest lap'} shortLabel="Earliest" hiddenLabel />
          <Field fields={fields} field={scenario + '.windows.' + i + '.toLap'} label={name + ' latest lap'} shortLabel="Latest" hiddenLabel />
        </div>;
      })}
    </div>
  </fieldset>;
}

export function StrategyForm({
  fields, onEvaluate, onReset,
}: {
  fields: Fields; onEvaluate(mode: StrategyMode): void; onReset(): void;
}) {
  const first = fields.issues[0];
  return <form className={styles.panel + ' ' + styles.form} noValidate
    onSubmit={(event) => { event.preventDefault(); onEvaluate('explicit'); }}>
    <header className={styles.panelHead}>
      <h2>Assumptions</h2>
      <button type="button" onClick={onReset}>Reset to example</button>
    </header>
    <div className={styles.formBody}>
      <p className={styles.note}>Illustrative inputs. Strategy assumptions are independent of the loaded session.</p>
      <div className={styles.raceFields}>
        <Field fields={fields} field="assumptions.raceLaps" label="Race length (laps)" />
        <Field fields={fields} field="assumptions.pitLossMs" label="Incremental pit loss (s)" decimal />
      </div>
      <table className={styles.compoundTable} role="table">
        <thead role="rowgroup"><tr role="row"><th scope="col">Compound</th><th scope="col">Fresh pace (s)</th><th scope="col">Degradation (s/lap)</th></tr></thead>
        <tbody role="rowgroup">{DRY_COMPOUNDS.map((compound) => <tr key={compound} data-compound={compound} role="row">
          <th scope="row" role="rowheader"><span className={styles.swatch} />{compoundName[compound]}</th>
          <td role="cell"><Field fields={fields} field={'assumptions.compounds.' + compound + '.basePaceMs'}
            label={compoundName[compound] + ' fresh pace (s)'} shortLabel="Fresh pace (s)" decimal hiddenLabel /></td>
          <td role="cell"><Field fields={fields} field={'assumptions.compounds.' + compound + '.degradationMsPerLap'}
            label={compoundName[compound] + ' degradation (s/lap)'} shortLabel="Degradation (s/lap)" decimal hiddenLabel /></td>
        </tr>)}</tbody>
      </table>
      <div className={styles.scheduleHeader}>
        <h3>Stint plans</h3>
        <p>Enter stops after completed laps. Search uses inclusive windows.</p>
      </div>
      <PlanEditor fields={fields} scenario="oneStop" stopCount={1} title="One stop" />
      <PlanEditor fields={fields} scenario="twoStop" stopCount={2} title="Two stop" />
      {first && <p className={styles.alert} role="alert">Review the highlighted inputs. {first.message}</p>}
      <div className={styles.actions}>
        <button type="submit">Evaluate entered stops</button>
        <button type="button" onClick={() => onEvaluate('windows')}>Find best within windows</button>
      </div>
    </div>
  </form>;
}
