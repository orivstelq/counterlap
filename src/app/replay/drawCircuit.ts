import { coordinateAtDistance, fitCircuit } from '../../domain/position/geometry.ts';
import type { Position } from '../../domain/position/evaluate.ts';
import type { CanonicalSession } from '../../domain/session/schema.ts';
import type { DriverColor } from './presentation.ts';

export type CircuitDriver = { id: string; name: string; number: string; color: DriverColor; position: Position };
type Geometry = CanonicalSession['circuit']['geometry'];
type ScreenPoint = { x: number; y: number };

const gridStep = 50;

export function drawCircuit(
  canvas: HTMLCanvasElement, geometry: Geometry, drivers: CircuitDriver[], selectedId: string,
  width: number, height: number, pixelRatio: number, dark: boolean,
) {
  if (width <= 0 || height <= 0) return false;
  const canvasContext = canvas.getContext('2d');
  if (!canvasContext) return false;
  const context = canvasContext;

  const ratio = Math.min(pixelRatio, 2, 4096 / width, 4096 / height);
  const pixelsWide = Math.max(1, Math.round(width * ratio));
  const pixelsHigh = Math.max(1, Math.round(height * ratio));
  if (canvas.width !== pixelsWide) canvas.width = pixelsWide;
  if (canvas.height !== pixelsHigh) canvas.height = pixelsHigh;
  context.setTransform(pixelsWide / width, 0, 0, pixelsHigh / height, 0, 0);
  context.clearRect(0, 0, width, height);

  const style = getComputedStyle(canvas);
  const ink = (name: string) => style.getPropertyValue('--' + name + (dark ? '-dark' : '-light')).trim();
  const { points, sectorEndsM } = geometry;
  const { project, scale } = fitCircuit(points, width, height, 49);

  const gridPixels = scale * gridStep;
  if (gridPixels >= 12) {
    const origin = project({ xM: 0, yM: 0 });
    context.beginPath();
    for (let x = origin.x % gridPixels; x < width; x += gridPixels) {
      context.moveTo(x, 0);
      context.lineTo(x, height);
    }
    for (let y = origin.y % gridPixels; y < height; y += gridPixels) {
      context.moveTo(0, y);
      context.lineTo(width, y);
    }
    context.lineWidth = 1;
    context.strokeStyle = ink('map-grid');
    context.stroke();
  }

  context.beginPath();
  for (const [index, point] of points.entries()) {
    const { x, y } = project(point);
    if (index === 0) context.moveTo(x, y);
    else context.lineTo(x, y);
  }
  context.closePath();
  context.lineJoin = 'round';
  context.lineCap = 'round';
  context.strokeStyle = ink('map-edge');
  context.lineWidth = 22;
  context.stroke();
  context.strokeStyle = ink('map-road');
  context.lineWidth = 18;
  context.stroke();

  const length = points.at(-1)?.distanceM ?? 0;
  context.font = '600 11px ' + style.fontFamily;
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  function gate(distance: number, label: string) {
    const coordinate = coordinateAtDistance(points, distance);
    const ahead = coordinateAtDistance(points, Math.min(distance + 1, length));
    if (!coordinate || !ahead) return;
    const point = project(coordinate), next = project(ahead);
    const magnitude = Math.hypot(next.x - point.x, next.y - point.y);
    if (magnitude === 0) return;
    const dx = (next.y - point.y) / magnitude, dy = (point.x - next.x) / magnitude;
    const start = distance === 0;
    const labelOffset = start ? -27 : 27;
    context.beginPath();
    context.moveTo(point.x - dx * 13, point.y - dy * 13);
    context.lineTo(point.x + dx * 13, point.y + dy * 13);
    context.strokeStyle = ink(start ? 'map-text' : 'map-tick');
    context.lineWidth = start ? 2.5 : 1.5;
    context.stroke();
    context.fillStyle = ink('map-text');
    context.fillText(label, point.x + dx * labelOffset, point.y + dy * labelOffset);
  }
  gate(0, 'S/F');
  for (const [index, sector] of sectorEndsM.entries()) {
    if (sector < length) gate(sector, 'S' + (index + 1));
  }

  // Label displacement is computed in roster order and tethered to the actual centreline point.
  const occupied: ScreenPoint[] = [];
  const markers = drivers.flatMap((driver) => {
    if (driver.position.kind === 'unavailable') return [];
    const coordinate = coordinateAtDistance(points, driver.position.distanceM);
    if (!coordinate) return [];
    const point = project(coordinate);
    const offsets = [[0, 0], [0, -27], [27, 0], [0, 27], [-27, 0], [24, -24], [-24, -24], [24, 24], [-24, 24]];
    const location = offsets.map(([dx = 0, dy = 0]) => ({ x: point.x + dx, y: point.y + dy }))
      .find((test) => test.x >= 14 && test.x <= width - 14 && test.y >= 14 && test.y <= height - 14
        && occupied.every((prior) => Math.abs(prior.x - test.x) >= 26 || Math.abs(prior.y - test.y) >= 23)) ?? point;
    occupied.push(location);
    return [{ point, location, driver }];
  });
  for (const { point, location, driver } of markers) {
    if (point === location || (point.x === location.x && point.y === location.y)) continue;
    context.beginPath();
    context.moveTo(point.x, point.y);
    context.lineTo(location.x, location.y);
    context.strokeStyle = ink('driver-' + driver.color);
    context.lineWidth = 1.5;
    context.stroke();
  }
  // Selection changes paint priority and emphasis only.
  markers.sort((a, b) => Number(a.driver.id === selectedId) - Number(b.driver.id === selectedId));
  for (const { location: { x, y }, driver } of markers) {
    const reconstructed = driver.position.kind === 'reconstructed';
    const color = ink('driver-' + driver.color);
    if (driver.id === selectedId) {
      context.beginPath();
      context.roundRect(x - 15, y - 12, 30, 24, 6);
      context.lineWidth = 2;
      context.strokeStyle = ink('map-text');
      context.stroke();
    }
    context.beginPath();
    context.roundRect(x - 11, y - 8, 22, 16, 3);
    context.fillStyle = reconstructed ? ink('map-label') : color;
    context.fill();
    if (reconstructed) {
      context.strokeStyle = color;
      context.lineWidth = 1.5;
      context.stroke();
    }
    context.fillStyle = reconstructed ? ink('map-text') : ink('map-on-driver');
    context.fillText(driver.number, x, y + 0.5);
  }
  return true;
}
