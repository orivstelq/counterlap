import { useCallback, useMemo, useState } from 'react';
import type { CSSProperties } from 'react';
import { createTelemetryAnalysis } from '../../domain/telemetry/compare.ts';
import type { TelemetryLap } from '../../domain/telemetry/compare.ts';
import { DRIVER_COLORS, formatTime } from '../replay/presentation.ts';
import type { ReplaySession } from '../replay/session.ts';
import type { CanonicalSession } from '../../domain/session/schema.ts';
import { HistoricalTelemetry } from '../historical/HistoricalTelemetry.tsx';
import { Inspection } from './Inspection.tsx';
import { nearestDistance, Plots } from './Plots.tsx';
import { deltaText, distanceText } from './format.ts';
import styles from './Telemetry.module.css';

type Participant = ReplaySession['session']['participants'][number];
type Choice = { participantId: string; lapId: string };

function firstChoice(participantId: string, laps: TelemetryLap[], preferred?: number): Choice {
  const matching = laps.filter((lap) => lap.participantId === participantId);
  const lap = matching.find((item) => item.status === 'complete' && item.lap === preferred)
    ?? matching.find((item) => item.status === 'complete');
  return { participantId, lapId: lap?.id ?? '' };
}

function LapSelector({ side, choice, participants, laps, onChange }: {
  side: 'reference' | 'comparison';
  choice: Choice;
  participants: Participant[];
  laps: TelemetryLap[];
  onChange(choice: Choice): void;
}) {
  const reference = side === 'reference';
  const name = reference ? 'Reference' : 'Comparison';
  const options = laps.filter((lap) => lap.participantId === choice.participantId);
  const selected = options.find((lap) => lap.id === choice.lapId);
  const hasComplete = options.some((lap) => lap.status === 'complete');
  return (
    <fieldset className={styles.selector}>
      <legend className={reference ? styles.referenceTrace : styles.comparisonTrace}>
        <span>{reference ? 'A' : 'B'}</span>{name}
      </legend>
      <div className={styles.fields}>
        <label>Driver
          <select aria-label={name + ' driver'} value={choice.participantId}
            onChange={(event) => onChange(firstChoice(event.currentTarget.value, laps, selected?.lap))}>
            {participants.map((person) => <option key={person.id} value={person.id}>
              {person.displayNumber} · {person.name}
            </option>)}
          </select>
        </label>
        <label>Lap
          <select aria-label={name + ' lap'} value={choice.lapId} disabled={!hasComplete}
            onChange={(event) => onChange({ ...choice, lapId: event.currentTarget.value })}>
            {!hasComplete && <option value="">Unavailable</option>}
            {options.map((lap) => <option key={lap.id} value={lap.id} disabled={lap.status === 'partial'}>
              Lap {lap.lap}{lap.status === 'partial' ? ' · Partial' : lap.pitEvents.length > 0 ? ' · Pit lap' : ''}
            </option>)}
          </select>
        </label>
      </div>
      <p className={styles.observed}>
        <span>Observed lap time</span>
        <strong data-lap-time={side}>{selected?.status === 'complete' ? formatTime(selected.duration.value) : 'Unavailable'}</strong>
        {selected && selected.pitEvents.length > 0 && <span className={styles.pit}>Pit activity</span>}
      </p>
    </fieldset>
  );
}

function ink(participants: Participant[], id: string) {
  const index = participants.findIndex((person) => person.id === id);
  const name = DRIVER_COLORS[index % DRIVER_COLORS.length] ?? 'blue';
  return 'light-dark(var(--driver-' + name + '-light), var(--driver-' + name + '-dark))';
}

export function TelemetryWorkspace({ replay, onInspect }: { replay: ReplaySession; onInspect(): void }) {
  const { session } = replay;
  if (session.schemaVersion === 2) {
    return <main className={styles.workspace} aria-label="Telemetry workspace">
      <header className={styles.session}>
        <div><h1>Telemetry comparison</h1><p>{session.metadata.name}</p></div>
        <span className={styles.source}>Local historical session</span>
      </header>
      <p className={styles.empty} role="status">Distance-aligned comparison is unavailable without a measured centreline and positions.</p>
      <HistoricalTelemetry session={session} onInspect={onInspect} />
    </main>;
  }
  return <DistanceComparison session={session} />;
}

function DistanceComparison({ session }: { session: CanonicalSession }) {
  const analysis = useMemo(() => createTelemetryAnalysis(session), [session]);
  const participants = session.participants;
  const [choices, setChoices] = useState(() => {
    const eligible = participants.filter((person) =>
      analysis.laps.some((lap) => lap.participantId === person.id && lap.status === 'complete'));
    const a = eligible[0]?.id ?? participants[0]?.id ?? '';
    const b = eligible[1]?.id ?? a;
    return { reference: firstChoice(a, analysis.laps), comparison: firstChoice(b, analysis.laps) };
  });
  const [distance, setDistance] = useState(session.circuit.geometry.sectorEndsM[0] ?? 0);
  const referenceId = choices.reference.lapId;
  const comparisonId = choices.comparison.lapId;
  const result = useMemo(() => analysis.compare(referenceId, comparisonId), [analysis, referenceId, comparisonId]);
  const cursor = result ? nearestDistance(result.distances, distance) : 0;
  const onInspect = useCallback((target: number) => {
    if (!result) return;
    const next = result.distances[nearestDistance(result.distances, target)];
    if (next !== undefined) setDistance(next);
  }, [result]);

  const palette = {
    '--reference-ink': ink(participants, choices.reference.participantId),
    '--comparison-ink': ink(participants, choices.comparison.participantId),
  } as CSSProperties;

  return (
    <main className={styles.workspace} aria-label="Telemetry workspace" style={palette}>
      <header className={styles.session}>
        <div>
          <h1>Telemetry comparison</h1>
          <p>{session.metadata.name.replace(/ \(Synthetic\)$/, '')} · {session.circuit.name} · {distanceText(analysis.lengthM)}</p>
        </div>
        <span className={styles.source}>{session.metadata.origin === 'synthetic' ? 'Original synthetic session' : 'Historical session'}</span>
      </header>
      <section className={styles.selection} aria-label="Lap comparison controls">
        <LapSelector side="reference" choice={choices.reference} participants={participants} laps={analysis.laps}
          onChange={(choice) => setChoices((prev) => ({ ...prev, reference: choice }))} />
        <div className={styles.swap}>
          <button type="button" onClick={() => setChoices((prev) => ({ reference: prev.comparison, comparison: prev.reference }))}>
            <span aria-hidden="true">⇄</span> Swap A and B
          </button>
          <div>
            <strong data-total-delta>{result ? deltaText(result.totalDeltaMs) : 'Unavailable'}</strong>
            <span>Observed finish difference · B − A</span>
          </div>
        </div>
        <LapSelector side="comparison" choice={choices.comparison} participants={participants} laps={analysis.laps}
          onChange={(choice) => setChoices((prev) => ({ ...prev, comparison: choice }))} />
      </section>
      {result ? <div className={styles.analysis}>
        <Plots result={result} cursor={cursor} onInspect={onInspect} />
        <Inspection result={result} cursor={cursor} />
      </div> : <p className={styles.empty} role="status">Comparison unavailable. Select laps with a known start, finish and lap duration.</p>}
    </main>
  );
}
