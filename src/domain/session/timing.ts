import { invalid } from './decode.ts';
import type { Path } from './decode.ts';
import type { Coverage, RaceEvent } from './schema.ts';

type LapEvent = Extract<RaceEvent, { lap: number }>;
type PitEntry = Extract<RaceEvent, { type: 'pit-entry' }>;

type LapState = {
  lap: number;
  previousTime: number;
  latestTime: number;
  start: number | null;
  end: number | null;
  sector: { number: number; time: number } | null;
};

type PitState = { time: number; entry: PitEntry | null };

function intersectsGap(coverage: Coverage, after: number, before: number): boolean {
  return coverage.gaps.some((gap) => gap.endMs > after && gap.startMs < before);
}

function checkDuration(value: number | null, start: number | null, end: number, path: Path) {
  if (start !== null && end <= start) {
    invalid([...path, 'timeMs'], 'consistency', 'Timing endpoint must follow its start.');
  }
  if (value !== null && start !== null && value !== end - start) {
    invalid([...path, 'durationMs', 'value'], 'consistency', 'Duration must match the known timing endpoints.');
  }
}

function checkLap(event: LapEvent, state: LapState, sectorCount: number, coverage: Coverage, path: Path, partialLaps: boolean) {
  if (state.end !== null) invalid([...path, 'lap'], 'order', 'No further timing events can follow a lap end for that lap.');
  const time = event.timeMs;

  if (event.type === 'lap-start') {
    if (state.start !== null) invalid(path, 'duplicate', 'This lap already has a start.');
    if (state.sector !== null) invalid(path, 'order', 'Lap start must precede its sector timings.');
    state.start = time;
  } else {
    if (state.start === null && !(partialLaps && event.type === 'lap-end')
      && !intersectsGap(coverage, state.previousTime, time)) {
      invalid(path, 'consistency', 'Timing without a lap start requires an earlier event coverage gap.');
    }
    if (event.durationMs.value !== null && event.durationMs.value > time) {
      invalid([...path, 'durationMs', 'value'], 'range', 'Duration would begin before the session clock.');
    }

    if (event.type === 'sector-end') {
      if (event.sector > sectorCount) {
        invalid([...path, 'sector'], 'reference', 'Sector is not defined by the circuit.');
      }
      const previous = state.sector;
      if (previous && (previous.number >= event.sector || previous.time >= time)) {
        invalid([...path, 'sector'], 'order', 'Sector numbers and end times must increase within a lap.');
      }
      if (event.sector === 1 || previous?.number === event.sector - 1) {
        checkDuration(event.durationMs.value, previous?.time ?? state.start, time, path);
      } else {
        const earlier = previous?.time ?? state.start;
        if (earlier !== null && time <= earlier) {
          invalid([...path, 'timeMs'], 'consistency', 'Sector end must follow its known starting bounds.');
        }
        if (earlier !== null && event.durationMs.value !== null && event.durationMs.value >= time - earlier) {
          invalid([...path, 'durationMs', 'value'], 'consistency', 'Duration must leave room for earlier sectors in this lap.');
        }
      }
      state.sector = { number: event.sector, time };
    } else {
      checkDuration(event.durationMs.value, state.start, time, path);
      if (state.sector) {
        const { number, time: sectorTime } = state.sector;
        if (number === sectorCount ? time !== sectorTime : time <= sectorTime) {
          invalid([...path, 'timeMs'], 'consistency', 'Final sector end must coincide with lap end. Earlier sectors must precede it.');
        }
      }
      state.end = time;
    }
  }
  state.latestTime = time;
}

export function validateTiming(entries: RaceEvent[], sectorCount: number, coverage: Coverage, partialLaps = false) {
  const laps = new Map<string, LapState>();
  const pits = new Map<string, PitState>();

  for (const [index, event] of entries.entries()) {
    if (event.type === 'classification') continue;
    const path = ['events', 'entries', index];
    if ('lap' in event) {
      let state = laps.get(event.participantId);
      if (state && event.lap < state.lap) {
        invalid([...path, 'lap'], 'order', 'Lap numbers must progress for each participant.');
      }
      if (!state || state.lap !== event.lap) {
        const previousTime = state?.latestTime ?? -1;
        const previousLap = state?.lap ?? 0;
        const skippedTiming = event.lap > previousLap + 1 || (state !== undefined && state.end === null);
        if (skippedTiming && !partialLaps && !intersectsGap(coverage, previousTime, event.timeMs)) {
          invalid([...path, 'lap'], 'consistency', 'Skipped laps or a missing lap end require an event coverage gap.');
        }
        state = { lap: event.lap, previousTime, latestTime: previousTime, start: null, end: null, sector: null };
        laps.set(event.participantId, state);
      }
      checkLap(event, state, sectorCount, coverage, path, partialLaps);
      continue;
    }

    const previous = pits.get(event.participantId);
    const hasGap = intersectsGap(coverage, previous?.time ?? -1, event.timeMs);
    if (event.type === 'pit-entry') {
      if (previous?.entry && !hasGap) {
        invalid(path, 'consistency', 'A second pit entry requires a pit exit or a coverage gap.');
      }
      pits.set(event.participantId, { time: event.timeMs, entry: event });
    } else {
      const referencePath = [...path, 'entryEventId', 'value'];
      const entryId = event.entryEventId.value;
      if (entryId === null) {
        if (!hasGap) invalid(referencePath, 'consistency', 'An unavailable pit entry requires an earlier coverage gap.');
      } else if (previous?.entry?.id !== entryId) {
        invalid(referencePath, 'reference', 'Expected the preceding unmatched pit entry for this participant.');
      } else if (previous.time >= event.timeMs) {
        invalid([...path, 'timeMs'], 'consistency', 'Pit exit must be later than its entry.');
      }
      pits.set(event.participantId, { time: event.timeMs, entry: null });
    }
  }
}
