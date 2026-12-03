import { PLAYBACK_SPEEDS } from './playback.ts';
import type { Playback } from './playback.ts';
import { formatTime } from './presentation.ts';
import type { ReplaySession } from './session.ts';
import styles from './Workspace.module.css';

export function Timeline({
  playback, timeMs, playing, speed, durationMs, markers, historical = false,
}: {
  playback: Playback; timeMs: number; playing: boolean; speed: number;
  durationMs: number; markers: ReplaySession['markers'];
  historical?: boolean;
}) {
  const elapsed = formatTime(timeMs);
  const total = formatTime(durationMs);
  return (
    <section className={styles.panel} aria-labelledby="timeline-title">
      <header className={styles.panelHead}>
        <h2 id="timeline-title">Replay timeline</h2>
        <div className={styles.markerKey}>
          {historical ? <span>Rank report</span> : <><span>Classification</span><span>Pit event</span></>}
        </div>
      </header>
      <div className={styles.timelineBody}>
        <div className={styles.scrubTrack}>
          <div className={styles.scrubber}>
            <div aria-hidden="true" className={styles.scrubRail}><span style={{ width: timeMs / durationMs * 100 + '%' }} /></div>
            <input aria-label="Session position" aria-describedby="timeline-help" aria-valuetext={elapsed + ' of ' + total}
              type="range" min={0} max={durationMs} step={1} value={timeMs}
              onPointerDown={playback.pause} onChange={(event) => playback.scrub(event.currentTarget.valueAsNumber)} />
          </div>
          <div aria-hidden="true" className={styles.timelineMarks}>
            {markers.map((marker) => <span key={marker.timeMs} data-pit={marker.pit} data-classification={marker.classification}
              style={{ left: marker.timeMs / durationMs * 100 + '%' }} title={formatTime(marker.timeMs) + ' · ' + marker.labels.join(', ')} />)}
          </div>
        </div>
        <p className={styles.srOnly} id="timeline-help">Use arrow keys to adjust the position. Home and End seek to the session boundaries.</p>
        <ul className={styles.srOnly} aria-label="Timeline event markers">
          {markers.map((marker) => <li key={marker.timeMs}>{formatTime(marker.timeMs)} {marker.labels.join(', ')}</li>)}
        </ul>
        <div className={styles.transport}>
          <div className={styles.timeDisplay} aria-label="Elapsed and total session time">
            <strong data-replay-time={timeMs}>{elapsed}</strong><span> / {total}</span>
          </div>
          <div className={styles.transportButtons} role="group" aria-label="Transport">
            <button type="button" title="Restart playback" aria-label="Restart playback" onClick={playback.restart}><span aria-hidden="true">↺</span></button>
            <button type="button" title="Seek to start" aria-label="Seek to start" onClick={() => playback.seek(0)}><span aria-hidden="true">|◀</span></button>
            <button type="button" title="Previous event" aria-label="Previous event" onClick={() => playback.step(-1)}><span aria-hidden="true">◀</span></button>
            <button type="button" className={styles.play} aria-label={playing ? 'Pause' : 'Play'} onClick={playback.toggle}>
              <span aria-hidden="true">{playing ? 'Ⅱ' : '▶'}</span><span>{playing ? 'Pause' : 'Play'}</span>
            </button>
            <button type="button" title="Next event" aria-label="Next event" onClick={() => playback.step(1)}><span aria-hidden="true">▶</span></button>
            <button type="button" title="Seek to end" aria-label="Seek to end" onClick={() => playback.seek(durationMs)}><span aria-hidden="true">▶|</span></button>
          </div>
          <label className={styles.speed}>Speed
            <select value={speed} onChange={(event) => {
              const choice = PLAYBACK_SPEEDS.find((rate) => rate === Number(event.currentTarget.value));
              if (choice !== undefined) playback.setSpeed(choice);
            }}>
              {PLAYBACK_SPEEDS.map((rate) => <option key={rate} value={rate}>{rate}×</option>)}
            </select>
          </label>
        </div>
      </div>
    </section>
  );
}
