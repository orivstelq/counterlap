import { useMemo, useState } from 'react';
import type { ChangeEvent } from 'react';
import { createInspection, EVIDENCE_CLASSES, EVIDENCE_PAGE_SIZE, temporalCoverage } from '../../domain/inspection/inspect.ts';
import type { Inspection } from '../../domain/inspection/inspect.ts';
import type { Provenance, ValidatedSession } from '../../domain/session/schema.ts';
import type { ReplaySession } from '../replay/session.ts';
import { readLocalSession } from './localSession.ts';
import styles from './Inspector.module.css';

export type EvidenceFocus = { fromMs: number; participantId: string };

const streamOptions = [
  ['session', 'Session fields'], ['events', 'Events'], ['positions', 'Centreline positions'],
  ['speed', 'Speed'], ['gear', 'Gear'], ['throttle', 'Throttle'], ['brake', 'Brake'], ['reports', 'Source reports'],
];

function EvidenceBasis({ data, id }: { data: Inspection; id: string }) {
  const resolved = data.resolve(id);
  if (!resolved) return null;
  const { basis, source } = resolved;
  return <>
    <div className={styles.basis}><strong>{basis.classification}</strong><code>{basis.id}</code><span>{source?.name}</span></div>
    {'method' in basis && <p>{basis.method}</p>}
    {'reason' in basis && <p>Unavailable reason · {basis.reason}</p>}
    {basis.limitations.map((limit, index) => <p key={index}>{limit}</p>)}
    <p>{basis.coverage.length} provenance intervals · Source reference <code>{source?.reference}</code></p>
  </>;
}

export function Inspector({ replay, allowImport, imported, onImport, onReturn, focus, revision }: {
  replay: ReplaySession | null; allowImport: boolean; imported: boolean;
  onImport(replay: ReplaySession): void; onReturn(): void; focus: EvidenceFocus | undefined; revision: number;
}) {
  const [reading, setReading] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  async function selectFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (!file) return;
    setError('');
    setStatus('');
    setReading(true);
    const result = await readLocalSession(file, allowImport);
    setReading(false);
    if (!result.ok) setError(result.message);
    else {
      onImport(result);
      setStatus('Local session loaded. Replay is paused at the beginning.');
    }
  }

  return <main className={styles.workspace} aria-label="Inspector workspace">
    <header className={styles.title}>
      <div><h1>Provenance & quality</h1><p>Sources, observations and coverage for the active session</p></div>
      {replay && <span className={styles.origin}>{replay.session.metadata.origin === 'synthetic' ? 'Original synthetic session' : 'Local historical session'}</span>}
    </header>
    {import.meta.env.MODE === 'local-import' && allowImport && <section className={styles.panel + ' ' + styles.imports} aria-label="Local session import">
      <label>Local canonical JSON
        <input type="file" accept=".json,application/json" disabled={reading} onChange={(event) => void selectFile(event)}
          aria-describedby="import-explanation" />
      </label>
      {imported && <button type="button" disabled={reading} onClick={() => { onReturn(); setError(''); setStatus('Breakwater restored.'); }}>Return to Breakwater</button>}
      <small id="import-explanation">24 MiB maximum. Files stay in this browser tab and are read into memory.</small>
      {reading && <p role="status">Reading and validating the local session…</p>}
      {error && <p role="alert" className={styles.error}>{error}</p>}
      {status && <p role="status">{status}</p>}
    </section>}
    {replay ? <SessionInspection key={revision + ':' + replay.session.id + ':' + (focus?.fromMs ?? '') + ':' + (focus?.participantId ?? '')}
      session={replay.session} engine={replay.engine.version} focus={focus} /> : <p role="status">Session evidence is unavailable until a session loads.</p>}
  </main>;
}

function SessionInspection({ session, engine, focus }: {
  session: ValidatedSession; engine: string; focus: EvidenceFocus | undefined;
}) {
  const data = useMemo(() => createInspection(session), [session]);
  const [participant, setParticipant] = useState(focus?.participantId ?? '');
  const [stream, setStream] = useState(focus ? 'events' : '');
  const [fromMs, setFromMs] = useState(focus?.fromMs);
  const [classification, setClassification] = useState('');
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);
  const [recordId, setRecordId] = useState(session.provenance[0]?.id ?? '');
  const filtered = useMemo(() => data.page({
    participantId: participant, stream,
    ...(classification ? { classification: classification as Provenance['classification'] } : {}),
    ...(fromMs === undefined ? {} : { fromMs }),
    query,
  }, index), [data, participant, stream, classification, query, fromMs, index]);
  const historical = session.schemaVersion === 2 ? session.history : null;
  const participants = new Map(session.participants.map((person) => [person.id, person.name]));
  const coverage = data.streams.filter((item) => (!stream || item.id === stream)
    && (!participant || item.participantId === null || item.participantId === participant));
  const [coveragePage, setCoveragePage] = useState(0);
  const coverageIndex = Math.max(0, Math.min(coveragePage, Math.ceil(coverage.length / EVIDENCE_PAGE_SIZE) - 1));

  function update(set: (value: string) => void, value: string) {
    set(value);
    setIndex(0);
    setCoveragePage(0);
  }

  return <>
    <div className={styles.summary}>
      <section className={styles.panel} aria-labelledby="dataset-heading">
        <header className={styles.panelHead}><h2 id="dataset-heading">Dataset</h2></header>
        <div className={styles.body}>
          <h3>{session.metadata.name}</h3><code>{session.id}</code>
          <dl className={styles.metrics}>
            <div><dt>Schema</dt><dd>v{session.schemaVersion}</dd></div>
            <div><dt>Replay engine</dt><dd>{engine}</dd></div>
            <div><dt>Clock duration</dt><dd>{session.durationMs.toLocaleString('en-US')} ms</dd></div>
            <div><dt>Participants</dt><dd>{session.participants.length}</dd></div>
            <div><dt>Events</dt><dd>{session.events.entries.length}</dd></div>
            <div><dt>Provenance records</dt><dd>{session.provenance.length}</dd></div>
          </dl>
          <details><summary>Event counts by type</summary>
            {[...data.eventCounts].map(([type, count]) => <p key={type}>{type} · {count}</p>)}
            {!data.eventCounts.size && <p>No timing events.</p>}
          </details>
          {historical && <details><summary>Historical clock and completeness</summary>
            <p>{historical.clockOriginUtc} · {historical.clockBasis}</p>
            {Object.entries(historical.completeness).map(([family, support]) => <p key={family}>{family} · {support}</p>)}
          </details>}
        </div>
      </section>
      <section className={styles.panel} aria-labelledby="sources-heading">
        <header className={styles.panelHead}><h2 id="sources-heading">Sources & usage</h2></header>
        <div className={styles.body}>
          {session.sources.slice(0, 20).map((source) => <details key={source.id}
            open={source.id === session.metadata.sourceId ? true : undefined}>
            <summary>{source.name} · {source.type}</summary>
            <p><code>{source.id}</code> · {source.date}</p><p>{source.license}</p>
            <p>Reference · <code>{source.reference}</code></p>
            {source.generator && <p>Generator {source.generator.version} · Seed {source.generator.seed}</p>}
            {historical?.receipts.filter((item) => item.sourceId === source.id).slice(0, 12).map((item) => <div key={item.query}>
              <p>Retrieved {item.retrievedAtUtc} · Cache adapter {item.adapterVersion}</p>
              <p>Response SHA-256 · <code>{item.responseSha256}</code></p>
            </div>)}
          </details>)}
          {session.sources.length > 20 && <p>Showing 20 of {session.sources.length} sources. Evidence details resolve their own source.</p>}
          <p>Strategy outputs are modeled from their own assumptions and are independent of this dataset.</p>
        </div>
      </section>
    </div>
    {historical && <section className={styles.panel} aria-labelledby="limits-heading">
      <header className={styles.panelHead}><h2 id="limits-heading">Import limitations</h2></header>
      <ul className={styles.limits}>{historical.quality.slice(0, 30).map((item) =>
        <li key={item.id}>{item.message}{item.count > 0 ? ' Count · ' + item.count : ''}</li>)}</ul>
    </section>}
    <section className={styles.panel} aria-labelledby="evidence-heading">
      <header className={styles.panelHead}><h2 id="evidence-heading">Field evidence</h2>
        <small>{Object.entries(data.observationCounts).map(([kind, count]) => count.toLocaleString('en-US') + ' ' + kind).join(' · ')}</small>
      </header>
      <div className={styles.body}>
        <div className={styles.filters}>
          <label><span id="inspector-participant-label">Participant</span>
            <select aria-labelledby="inspector-participant-label" value={participant} onChange={(e) => update(setParticipant, e.target.value)}>
            <option value="">All participants</option>
            {session.participants.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}
          </select></label>
          <label><span id="inspector-stream-label">Stream</span>
            <select aria-labelledby="inspector-stream-label" value={stream} onChange={(e) => update(setStream, e.target.value)}>
            <option value="">All streams</option>
            {streamOptions.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select></label>
          <label><span id="inspector-class-label">Evidence class</span>
            <select aria-labelledby="inspector-class-label" value={classification} onChange={(e) => update(setClassification, e.target.value)}>
            <option value="">All evidence classes</option>
            {EVIDENCE_CLASSES.map((item) => <option key={item}>{item}</option>)}
          </select></label>
          <label>Search fields<input type="search" maxLength={120} value={query} onChange={(e) => update(setQuery, e.target.value)} /></label>
        </div>
        {fromMs !== undefined && <p>From {fromMs} ms <button type="button" onClick={() => { setFromMs(undefined); setIndex(0); }}>Clear time filter</button></p>}
        <p>One row per evidenced event, field, sample or source report. A provenance record can support many rows.</p>
        {filtered.rows.map((row) => <details key={row.id} className={styles.evidence}>
          <summary><span>{row.field}</span><strong>{row.value ?? 'Unavailable'}</strong>
            <small>{row.participantId ? participants.get(row.participantId) : 'Session'}{row.timeMs !== null ? ' · ' + row.timeMs + ' ms' : ''}</small></summary>
          <EvidenceBasis data={data} id={row.provenanceId} />
          {row.sourceTimeUtc && <p>Original UTC timestamp · {row.sourceTimeUtc}</p>}
          {row.details?.map((item, i) => <p key={i}>{item.label} · {item.value}</p>)}
        </details>)}
        {!filtered.total && <p role="status">No observations match these filters. The stream may be unsupported or outside coverage.</p>}
        <Paging name="Evidence" index={index} total={filtered.total} onPage={setIndex} />
      </div>
    </section>
    <section className={styles.panel} aria-labelledby="coverage-heading">
      <header className={styles.panelHead}><h2 id="coverage-heading">Stream coverage</h2>
        <small>Temporal support · inclusive millisecond clock</small></header>
      <div className={styles.body}>
        <p>Distance-alignment coverage is shown per lap comparison in Telemetry when centreline evidence exists. Gear is discrete.</p>
        {coverage.slice(coverageIndex * EVIDENCE_PAGE_SIZE, (coverageIndex + 1) * EVIDENCE_PAGE_SIZE).map((item) => {
          const covered = temporalCoverage(item.coverage, session.durationMs);
          return <details className={styles.evidence} key={item.id + ':' + item.participantId}>
            <summary><span>{item.label}{item.participantId ? ' · ' + participants.get(item.participantId) : ''}</span>
              <strong>{item.count} {item.id === 'events' ? 'events' : 'samples'}</strong>
              <small>{covered.observedMs.toLocaleString('en-US')} / {covered.clockMs.toLocaleString('en-US')} ms</small></summary>
            <Intervals name="Observed intervals" intervals={item.coverage.observed} />
            <Intervals name="Declared gaps" intervals={item.coverage.gaps} />
          </details>;
        })}
        {!coverage.length && <p>There is no declared coverage stream for this selection.</p>}
        <Paging name="Stream" index={coverageIndex} total={coverage.length} onPage={setCoveragePage} />
      </div>
    </section>
    <section className={styles.panel} aria-labelledby="records-heading">
      <header className={styles.panelHead}><h2 id="records-heading">Provenance records</h2></header>
      <div className={styles.body}>
        <label>Provenance identifier<input value={recordId} maxLength={120} onChange={(event) => setRecordId(event.target.value)} /></label>
        {data.resolve(recordId.trim()) ? <EvidenceBasis data={data} id={recordId.trim()} /> : <p>Enter an identifier shown in an evidence row.</p>}
      </div>
    </section>
  </>;
}

function Paging({ name, index, total, onPage }: { name: string; index: number; total: number; onPage(index: number): void }) {
  const offset = index * EVIDENCE_PAGE_SIZE;
  return total > 0 && <div className={styles.paging}>
    <button type="button" aria-label={'Previous ' + name.toLowerCase() + ' page'} disabled={index === 0}
      onClick={() => onPage(index - 1)}>Previous</button>
    <span aria-live="polite">{offset + 1}–{Math.min(offset + EVIDENCE_PAGE_SIZE, total)} of {total}</span>
    <button type="button" aria-label={'Next ' + name.toLowerCase() + ' page'} disabled={offset + EVIDENCE_PAGE_SIZE >= total}
      onClick={() => onPage(index + 1)}>Next</button>
  </div>;
}

function Intervals({ name, intervals }: { name: string; intervals: { startMs: number; endMs: number; provenanceId?: string }[] }) {
  const [index, setIndex] = useState(0);
  return <details>
    <summary>{name} · {intervals.length}</summary>
    {intervals.slice(index * EVIDENCE_PAGE_SIZE, (index + 1) * EVIDENCE_PAGE_SIZE).map((item) =>
      <p key={item.startMs}>{item.startMs}–{item.endMs} ms{item.provenanceId ? ' · ' + item.provenanceId : ''}</p>)}
    <Paging name={name} index={index} total={intervals.length} onPage={setIndex} />
  </details>;
}
