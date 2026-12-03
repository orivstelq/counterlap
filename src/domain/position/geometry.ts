export type CoursePoint = { xM: number; yM: number; distanceM: number };
type Coordinate = Pick<CoursePoint, 'xM' | 'yM'>;

export function coordinateAtDistance(points: readonly CoursePoint[], distanceM: number): Coordinate | null {
  if (!Number.isFinite(distanceM) || distanceM < 0) return null;
  const segment = points.findIndex((point) => point.distanceM >= distanceM);
  const after = points[segment];
  if (!after) return null;
  if (after.distanceM === distanceM) return { xM: after.xM, yM: after.yM };
  const before = points[segment - 1];
  if (!before) return null;
  const fraction = (distanceM - before.distanceM) / (after.distanceM - before.distanceM);
  return {
    xM: before.xM + (after.xM - before.xM) * fraction,
    yM: before.yM + (after.yM - before.yM) * fraction,
  };
}

export function fitCircuit(points: readonly Coordinate[], width: number, height: number, padding: number) {
  let west = Infinity, east = -Infinity, south = Infinity, north = -Infinity;
  for (const { xM, yM } of points) {
    west = Math.min(west, xM);
    east = Math.max(east, xM);
    south = Math.min(south, yM);
    north = Math.max(north, yM);
  }
  const dx = east - west, dy = north - south;
  const margin = Math.min(padding, width / 4, height / 4);
  const scale = Math.min((width - 2 * margin) / dx, (height - 2 * margin) / dy);
  const left = (width - dx * scale) / 2;
  const top = (height - dy * scale) / 2;
  return {
    scale,
    project: ({ xM, yM }: Coordinate) => ({ x: left + (xM - west) * scale, y: top + (north - yM) * scale }),
  };
}
