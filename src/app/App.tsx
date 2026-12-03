import { useEffect, useLayoutEffect, useState } from 'react';
import { parseAppearance, readAppearance, saveAppearance } from './appearance.ts';
import { loadBreakwater } from './replay/breakwater.ts';
import { Workspace } from './replay/Workspace.tsx';
import styles from './App.module.css';

export function App() {
  const [appearance, setAppearance] = useState(readAppearance);
  const [loaded, setLoaded] = useState<Awaited<ReturnType<typeof loadBreakwater>> | null>(null);
  const [attempt, setAttempt] = useState(0);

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
          <span className={styles.productName}>RaceOps</span>
          <span className={styles.workspaceName}>Replay</span>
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
      {loaded?.ok ? <Workspace replay={loaded} appearance={appearance} />
        : <main className={styles.message} aria-label="Workspace">
          {loaded ? <>
            <h1>Session unavailable</h1>
            <p role="alert">{loaded.message}</p>
            <button type="button" onClick={() => {
              setLoaded(null);
              setAttempt((current) => current + 1);
            }}>Retry session load</button>
          </> : <h1>Loading Breakwater replay</h1>}
        </main>}
    </div>
  );
}
