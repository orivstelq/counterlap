import type { ParticipantState, RaceState } from '../../domain/replay/engine.ts';

export function formatTime(timeMs: number): string {
  const minutes = Math.floor(timeMs / 60_000);
  const seconds = Math.floor(timeMs / 1000) % 60;
  const milliseconds = timeMs % 1000;
  return String(minutes).padStart(2, '0') + ':' + String(seconds).padStart(2, '0')
    + '.' + String(milliseconds).padStart(3, '0');
}

export function rankedParticipants(state: RaceState): ParticipantState[] {
  return [...state.participants].sort((first, second) => {
    const a = first.classification.rank.value, b = second.classification.rank.value;
    if (a === null) return b === null ? 0 : 1;
    return b === null ? -1 : a - b;
  });
}

export const DRIVER_COLORS = ['blue', 'amber', 'violet'] as const;
export type DriverColor = (typeof DRIVER_COLORS)[number];
