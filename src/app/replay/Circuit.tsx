import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { CanonicalSession } from '../../domain/session/schema.ts';
import type { Position } from '../../domain/position/evaluate.ts';
import type { Appearance } from '../appearance.ts';
import { drawCircuit } from './drawCircuit.ts';
import type { CircuitDriver } from './drawCircuit.ts';
import styles from './Workspace.module.css';

const positionReasons: Record<Extract<Position, { kind: 'unavailable' }>['reason'], string> = {
  'position-gap': 'Position coverage gap',
  'event-gap': 'Timing coverage gap',
  'outside-samples': 'Outside source samples',
  'missing-sample': 'Missing or invalid sample',
  'unsupported-crossing': 'Unsupported lap crossing',
  'unsupported-geometry': 'Centreline unavailable',
};

export function Circuit({
  circuit, drivers, selectedId, appearance,
}: {
  circuit: CanonicalSession['circuit']; drivers: CircuitDriver[]; selectedId: string; appearance: Appearance;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [surface, setSurface] = useState({ width: 0, height: 0, dpr: 1, systemDark: false });
  const [canvasUnavailable, setCanvasUnavailable] = useState(false);

  useEffect(() => {
    const element = canvas.current;
    if (!element) return;
    const scheme = matchMedia('(prefers-color-scheme: dark)');
    let resolution: MediaQueryList | undefined;
    function measure() {
      if (!element) return;
      const { width, height } = element.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      const systemDark = scheme.matches;
      setSurface((previous) => previous.width === width && previous.height === height
        && previous.dpr === dpr && previous.systemDark === systemDark ? previous : { width, height, dpr, systemDark });
    }
    function monitorResolution() {
      resolution?.removeEventListener('change', monitorResolution);
      resolution = matchMedia('(resolution: ' + window.devicePixelRatio + 'dppx)');
      resolution.addEventListener('change', monitorResolution);
      measure();
    }
    const resize = new ResizeObserver(measure);
    resize.observe(element);
    scheme.addEventListener('change', measure);
    monitorResolution();
    return () => {
      resize.disconnect();
      scheme.removeEventListener('change', measure);
      resolution?.removeEventListener('change', monitorResolution);
    };
  }, []);

  useLayoutEffect(() => {
    const element = canvas.current;
    if (!element || !surface.width || !surface.height) return;
    const dark = appearance === 'dark' || (appearance === 'system' && surface.systemDark);
    const drawn = drawCircuit(element, circuit.geometry, drivers, selectedId, surface.width, surface.height, surface.dpr, dark);
    setCanvasUnavailable(!drawn);
  }, [appearance, circuit, drivers, selectedId, surface]);

  return (
    <section className={styles.panel + ' ' + styles.circuit} aria-labelledby="circuit-title">
      <header className={styles.panelHead}>
        <h2 id="circuit-title">Circuit view</h2>
        <span>North up · 50 m grid</span>
      </header>
      <figure className={styles.circuitFigure}>
        <div className={styles.canvasFrame}>
          <canvas ref={canvas} aria-hidden="true" />
          {canvasUnavailable && <p role="status" className={styles.canvasMessage}>Canvas is unavailable. Positions are listed below.</p>}
        </div>
        <figcaption className={styles.circuitInfo}>
          <p className={styles.srOnly}>
            Closed centreline of {circuit.name}. Direction is east to the right and north up.
            Distances below are measured from the start and finish line along the driving direction.
          </p>
          <ul aria-label="Circuit positions" className={styles.positionList}>
            {drivers.map(({ id, name, number, color, position }) => (
              <li key={id} data-selected={id === selectedId} data-driver={color}>
                <strong><span className={styles.driverDot} /> <span>{number} · {name}</span></strong>
                <span data-position={position.kind}>
                  {position.kind === 'unavailable' ? positionReasons[position.reason]
                    : Math.round(position.distanceM) + ' m · ' + (position.kind === 'sample' ? 'Source sample' : 'Interpolated')}
                </span>
              </li>
            ))}
          </ul>
        </figcaption>
      </figure>
    </section>
  );
}
