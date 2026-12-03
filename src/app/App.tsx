import { useLayoutEffect, useState } from 'react';
import { parseAppearance, readAppearance, saveAppearance } from './appearance';
import styles from './App.module.css';

export function App() {
  const [appearance, setAppearance] = useState(readAppearance);

  useLayoutEffect(() => {
    document.documentElement.dataset.appearance = appearance;
  }, [appearance]);

  return (
    <div className={styles.shell}>
      <header className={styles.toolbar}>
        <span className={styles.productName}>RaceOps</span>
        <label className={styles.appearance}>
          Appearance
          <select
            className={styles.select}
            value={appearance}
            onChange={(event) => {
              const choice = parseAppearance(event.currentTarget.value);
              setAppearance(choice);
              saveAppearance(choice);
            }}
          >
            <option value="system">System</option>
            <option value="light">Light</option>
            <option value="dark">Dark</option>
          </select>
        </label>
      </header>
      <main className={styles.workspace} aria-label="Workspace">
        <div className={styles.workspaceBar} aria-hidden="true">Workspace</div>
        <div className={styles.emptyState}>
          <h1>Race analysis is in development</h1>
          <p>Future milestones will add race replay, telemetry comparison, and strategy analysis.</p>
        </div>
      </main>
    </div>
  );
}
