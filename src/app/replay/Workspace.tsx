import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import type { Appearance } from '../appearance.ts';
import type { EvidenceFocus } from '../inspector/Inspector.tsx';
import { HistoricalAnalysis, HistoricalTower } from '../historical/HistoricalReplay.tsx';
import { Circuit } from './Circuit.tsx';
import { createPlayback } from './playback.ts';
import { DRIVER_COLORS } from './presentation.ts';
import type { ReplaySession } from './session.ts';
import { Timeline } from './Timeline.tsx';
import { TimingTower } from './TimingTower.tsx';
import styles from './Workspace.module.css';

export function Workspace({ replay, appearance, onInspect }: {
  replay: ReplaySession; appearance: Appearance; onInspect(evidence: EvidenceFocus): void;
}) {
  const { session, engine, eventTimes, positionAt, markers } = replay;
  const { durationMs, circuit, participants } = session;
  const [selectedId, setSelectedId] = useState(participants[0]?.id ?? '');
  const [playback] = useState(() => createPlayback(durationMs, eventTimes, {
    now: () => performance.now(),
    requestFrame: (callback) => requestAnimationFrame(callback),
    cancelFrame: (handle) => cancelAnimationFrame(handle),
  }));
  const { timeMs, speed, playing } = useSyncExternalStore(
    playback.subscribe, playback.getSnapshot, playback.getSnapshot,
  );

  useEffect(() => {
    const onVisibility = () => playback.setVisible(!document.hidden);
    const onKey = (event: KeyboardEvent) => {
      if (event.code !== 'Space' || event.defaultPrevented || event.repeat || event.isComposing
        || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (event.target instanceof Element && event.target.closest(
        'button, input, select, textarea, a[href], summary, [contenteditable]:not([contenteditable="false"]), [role="button"]',
      )) return;
      event.preventDefault();
      playback.toggle();
    };
    onVisibility();
    document.addEventListener('visibilitychange', onVisibility);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      document.removeEventListener('keydown', onKey);
      playback.pause();
    };
  }, [playback]);

  const state = useMemo(() => engine.at(timeMs), [engine, timeMs]);
  const drivers = useMemo(() => participants.map((person, index) => ({
    id: person.id, name: person.name, number: person.displayNumber,
    color: DRIVER_COLORS[index % DRIVER_COLORS.length] ?? 'blue', position: positionAt(person.id, timeMs),
  })), [participants, positionAt, timeMs]);
  const geometry = circuit.geometry;
  const length = geometry?.points.at(-1)?.distanceM;
  const source = session.sources.find((item) => item.id === session.metadata.sourceId);
  const synthetic = session.metadata.origin === 'synthetic';
  const historical = session.schemaVersion === 2;

  return (
    <>
      <main className={styles.workspace} aria-label="Workspace">
        <header className={styles.session}>
          <div>
            <h1>{synthetic ? session.metadata.name.replace(/ \(Synthetic\)$/, '') : session.metadata.name}</h1>
            <ul className={styles.sessionMeta} aria-label="Session details">
              <li>{circuit.name}</li><li>{participants.length} drivers</li>
              {length !== undefined && geometry ? <>
                <li>{(length / 1000).toFixed(3)} km</li><li>{geometry.sectorEndsM.length} sectors</li>
              </> : <li>Circuit distance unavailable</li>}
            </ul>
          </div>
          <div>
            <span className={styles.source}>{synthetic ? 'Original synthetic session' : 'Local historical session'}</span>{' '}
            <button className={styles.evidenceButton} type="button" onClick={() => {
              const driver = state.participants.find((item) => item.participantId === selectedId);
              const fromMs = driver?.classification.latestReport?.event.timeMs ?? 0;
              onInspect({ participantId: selectedId, fromMs });
            }}>Inspect timing evidence</button>
          </div>
        </header>
        {historical ? <>
          <div className={styles.historicalAnalysis}>
            <HistoricalTower state={state} roster={participants} selectedId={selectedId} onSelect={setSelectedId} />
            <HistoricalAnalysis session={session} key={selectedId}
              person={state.participants.find((person) => person.participantId === selectedId)}
              name={participants.find((person) => person.id === selectedId)?.name ?? ''} />
          </div>
          <div className={styles.historicalTransport}>
            <Timeline playback={playback} timeMs={timeMs} speed={speed} playing={playing} durationMs={durationMs} markers={markers} historical />
          </div>
        </> : <>
          <div className={styles.analysis}>
            <TimingTower state={state} drivers={drivers} selectedId={selectedId} onSelect={setSelectedId} />
            <Circuit circuit={session.circuit} drivers={drivers} selectedId={selectedId} appearance={appearance} />
          </div>
          <Timeline playback={playback} timeMs={timeMs} speed={speed} playing={playing} durationMs={durationMs} markers={markers} />
        </>}
      </main>
      <footer className={styles.statusbar}>
        <span><b>{source?.license}</b> dataset</span>
        <span>Engine {state.engineVersion}</span>
        <span className={styles.coverage} data-observed={state.eventCoverage.observed}>
          {session.schemaVersion === 2 ? 'Partial timing evidence' : state.eventCoverage.observed ? 'Timing coverage available' : 'Timing coverage gap'}
        </span>
      </footer>
    </>
  );
}
