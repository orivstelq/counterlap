export const PLAYBACK_SPEEDS = [0.5, 1, 2, 4] as const;
export type PlaybackSpeed = (typeof PLAYBACK_SPEEDS)[number];
type PlaybackState = Readonly<{ timeMs: number; playing: boolean; speed: PlaybackSpeed }>;

export type PlaybackClock = {
  now(): number;
  requestFrame(callback: () => void): number;
  cancelFrame(handle: number): void;
};

export function createPlayback(durationMs: number, eventTimes: readonly number[], clock: PlaybackClock) {
  let state: PlaybackState = { timeMs: 0, playing: false, speed: 1 };
  let anchorTime = 0;
  let anchorClock = 0;
  let frame: number | null = null;
  let visible = true;
  const listeners = new Set<() => void>();
  const boundaries = [...new Set(eventTimes)];

  function clamp(value: number) {
    return Math.min(durationMs, Math.max(0, Math.floor(value)));
  }

  function current(now: number) {
    return state.playing
      ? Math.min(durationMs, anchorTime + Math.max(0, now - anchorClock) * state.speed)
      : anchorTime;
  }

  function publish(time: number, playing: boolean, speed: PlaybackSpeed) {
    const timeMs = clamp(time);
    playing &&= timeMs < durationMs;
    if (!playing && frame !== null) {
      clock.cancelFrame(frame);
      frame = null;
    }
    if (state.timeMs !== timeMs || state.playing !== playing || state.speed !== speed) {
      state = { timeMs, playing, speed };
      for (const listener of listeners) listener();
    }
    if (state.playing && frame === null) {
      frame = clock.requestFrame(() => {
        frame = null;
        publish(current(clock.now()), true, state.speed);
      });
    }
  }

  function rebase(time: number, playing: boolean, speed = state.speed, now = clock.now()) {
    anchorTime = time;
    anchorClock = now;
    publish(time, playing && visible, speed);
  }

  function pause() {
    if (state.playing) {
      const now = clock.now();
      rebase(current(now), false, state.speed, now);
    }
  }

  function seek(timeMs: number) {
    if (!Number.isNaN(timeMs)) rebase(clamp(timeMs), state.playing);
  }

  return {
    getSnapshot: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    toggle() {
      if (state.playing) pause();
      else if (visible) rebase(state.timeMs === durationMs ? 0 : anchorTime, true);
    },
    pause,
    restart() { rebase(0, true); },
    seek,
    scrub(timeMs: number) {
      if (!Number.isNaN(timeMs)) rebase(clamp(timeMs), false);
    },
    step(direction: -1 | 1) {
      if (direction < 0) seek(boundaries.findLast((time) => time < state.timeMs) ?? 0);
      else seek(boundaries.find((time) => time > state.timeMs) ?? durationMs);
    },
    setSpeed(speed: PlaybackSpeed) {
      if (speed === state.speed) return;
      const now = clock.now();
      const time = state.playing ? current(now) : state.timeMs;
      rebase(time, state.playing, speed, now);
    },
    setVisible(value: boolean) {
      visible = value;
      if (!value) pause();
    },
  };
}

export type Playback = ReturnType<typeof createPlayback>;
