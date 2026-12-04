import { Activity, useEffect, useLayoutEffect, useState } from 'react';
import type { CSSProperties } from 'react';
import { parseAppearance, readAppearance, saveAppearance } from './appearance.ts';
import { loadBreakwater } from './replay/breakwater.ts';
import { Workspace } from './replay/Workspace.tsx';
import { TelemetryWorkspace } from './telemetry/TelemetryWorkspace.tsx';
import { StrategyWorkspace } from './strategy/StrategyWorkspace.tsx';
import { Inspector } from './inspector/Inspector.tsx';
import type { EvidenceFocus } from './inspector/Inspector.tsx';
import { permitsLocalImport } from './inspector/localSession.ts';
import type { ReplaySession } from './replay/session.ts';
import brand from './brand.json';
import styles from './App.module.css';

const wordmarkColors = {
  '--wordmark-light': brand.palette.carbon,
  '--wordmark-dark': brand.palette.chalk,
} as CSSProperties;

export function App() {
  const [appearance, setAppearance] = useState(readAppearance);
  const [loaded, setLoaded] = useState<Awaited<ReturnType<typeof loadBreakwater>> | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [workspace, setWorkspace] = useState<'replay' | 'telemetry' | 'strategy' | 'inspector'>('replay');
  const [telemetryOpened, setTelemetryOpened] = useState(false);
  const [strategyOpened, setStrategyOpened] = useState(false);
  const [inspectorOpened, setInspectorOpened] = useState(false);
  const [focus, setFocus] = useState<EvidenceFocus>();
  const [selection, setSelection] = useState<{ local: ReplaySession | null; revision: number }>({ local: null, revision: 0 });
  const active = selection.local ?? (loaded?.ok ? loaded : null);
  const allowImport = import.meta.env.MODE === 'local-import'
    && typeof location !== 'undefined' && permitsLocalImport(import.meta.env.MODE, location.hostname);

  function openInspector(evidence?: EvidenceFocus) {
    setFocus(evidence);
    setInspectorOpened(true);
    setWorkspace('inspector');
  }

  function changeSession(local: ReplaySession | null) {
    setFocus(undefined);
    setSelection((previous) => ({ local, revision: previous.revision + 1 }));
  }

  useLayoutEffect(() => {
    document.documentElement.dataset.appearance = appearance;
  }, [appearance]);

  useEffect(() => {
    let mounted = true;
    void loadBreakwater().then((result) => { if (mounted) setLoaded(result); });
    return () => { mounted = false; };
  }, [attempt]);

  return (
    <div className={styles.shell} data-appearance={appearance}>
      <header className={styles.toolbar}>
        <div className={styles.identity}>
          <span className={styles.productName} role="img" aria-label={brand.name} style={wordmarkColors}>
            <img src={import.meta.env.BASE_URL + brand.icon} alt="" width="24" height="24" />
            {brand.wordmark}
          </span>
          <nav className={styles.navigation} aria-label="Analysis workspaces">
            <button type="button" aria-current={workspace === 'replay' ? 'page' : undefined}
              onClick={() => setWorkspace('replay')}>Replay</button>
            <button type="button" disabled={!active} aria-current={workspace === 'telemetry' ? 'page' : undefined}
              onClick={() => { setTelemetryOpened(true); setWorkspace('telemetry'); }}>Telemetry</button>
            <button type="button" aria-current={workspace === 'strategy' ? 'page' : undefined}
              onClick={() => { setStrategyOpened(true); setWorkspace('strategy'); }}>Strategy</button>
            <button type="button" aria-current={workspace === 'inspector' ? 'page' : undefined}
              onClick={() => openInspector()}>Inspector</button>
          </nav>
        </div>
        <label className={styles.appearance}>
          Appearance
          <select className={styles.select} value={appearance} onChange={(event) => {
            const choice = parseAppearance(event.currentTarget.value);
            setAppearance(choice);
            saveAppearance(choice);
          }}>
            <option value="system">System</option>
            <option value="light">Light</option>
            <option value="dark">Dark</option>
          </select>
        </label>
      </header>
      {active ? <>
        <Activity key={'replay-' + selection.revision} mode={workspace === 'replay' ? 'visible' : 'hidden'}>
          <Workspace replay={active} appearance={appearance} onInspect={openInspector} />
        </Activity>
        {telemetryOpened && <Activity key={'telemetry-' + selection.revision} mode={workspace === 'telemetry' ? 'visible' : 'hidden'}>
          <TelemetryWorkspace replay={active} onInspect={() => openInspector()} />
        </Activity>}
      </>
        : workspace === 'replay' && <main className={styles.message} aria-label="Workspace">
          {loaded && !loaded.ok ? <>
            <h1>Session unavailable</h1>
            <p role="alert">{loaded.message}</p>
            <button type="button" onClick={() => {
              setLoaded(null);
              setAttempt((current) => current + 1);
            }}>Retry session load</button>
          </> : <h1>Loading Breakwater replay</h1>}
        </main>}
      {strategyOpened && <Activity mode={workspace === 'strategy' ? 'visible' : 'hidden'}>
        <StrategyWorkspace />
      </Activity>}
      {inspectorOpened && <Activity mode={workspace === 'inspector' ? 'visible' : 'hidden'}>
        <Inspector replay={active} allowImport={allowImport} imported={selection.local !== null}
          onImport={changeSession} onReturn={() => changeSession(null)} focus={focus} revision={selection.revision} />
      </Activity>}
    </div>
  );
}
