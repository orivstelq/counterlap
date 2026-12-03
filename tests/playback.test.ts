import { describe, expect, it } from 'vitest';
import { createPlayback } from '../src/app/replay/playback.ts';

function clockHarness() {
  let nowMs = 0;
  let sequence = 0;
  const pending = new Map<number, () => void>();
  return {
    now: () => nowMs,
    requestFrame(callback: () => void) {
      pending.set(++sequence, callback);
      return sequence;
    },
    cancelFrame(handle: number) { pending.delete(handle); },
    elapse(ms: number) { nowMs += ms; },
    frame(ms: number) {
      nowMs += ms;
      const ready = [...pending];
      pending.clear();
      for (const [, callback] of ready) callback();
    },
    pending: () => pending.size,
  };
}

describe('playback clock', () => {
  it('starts paused, samples elapsed time, and resumes without counting the pause', () => {
    const clock = clockHarness();
    const replay = createPlayback(1000, [], clock);
    const get = replay.getSnapshot;
    expect(get()).toEqual({ timeMs: 0, playing: false, speed: 1 });
    expect(clock.pending()).toBe(0);
    replay.toggle();
    const running = get();
    clock.frame(0.75);
    expect(get()).toBe(running);
    clock.frame(49.75);
    expect(get().timeMs).toBe(50);
    clock.elapse(9.5);
    replay.pause();
    expect(get()).toEqual({ timeMs: 60, playing: false, speed: 1 });
    expect(clock.pending()).toBe(0);
    clock.frame(5000);
    replay.toggle();
    clock.frame(35);
    expect(get().timeMs).toBe(95);
  });

  it('rebases the old rate at the speed change and stops exactly at the end', () => {
    const clock = clockHarness();
    const replay = createPlayback(250, [], clock);
    replay.toggle();
    clock.frame(40);
    clock.elapse(10);
    replay.setSpeed(2);
    expect(replay.getSnapshot().timeMs).toBe(50);
    expect(clock.pending()).toBe(1);
    clock.frame(30);
    expect(replay.getSnapshot().timeMs).toBe(110);
    replay.setSpeed(0.5);
    clock.frame(20);
    expect(replay.getSnapshot().timeMs).toBe(120);
    replay.setSpeed(4);
    clock.frame(100);
    expect(replay.getSnapshot()).toEqual({ timeMs: 250, playing: false, speed: 4 });
    expect(clock.pending()).toBe(0);
    replay.setSpeed(1);
    expect(replay.getSnapshot().timeMs).toBe(250);
    replay.toggle();
    expect(replay.getSnapshot().timeMs).toBe(0);
  });

  it('seeks and steps through distinct event boundaries in both directions', () => {
    const clock = clockHarness();
    const replay = createPlayback(300, [0, 15, 15, 50, 50, 150], clock);
    const seen: number[] = [];
    const unsubscribe = replay.subscribe(() => seen.push(replay.getSnapshot().timeMs));
    replay.step(1);
    replay.step(1);
    replay.step(-1);
    replay.step(-1);
    replay.seek(170.8);
    replay.step(1);
    replay.step(-1);
    replay.seek(-40);
    replay.seek(NaN);
    replay.seek(Infinity);
    unsubscribe();
    replay.seek(20);
    expect(seen).toEqual([15, 50, 15, 0, 170, 300, 150, 0, 300]);
  });

  it('keeps intentional jumps playing but pauses scrubbing until explicit restart or play', () => {
    const clock = clockHarness();
    const replay = createPlayback(500, [], clock);
    replay.toggle();
    clock.frame(180);
    replay.seek(60);
    clock.frame(40);
    expect(replay.getSnapshot()).toMatchObject({ timeMs: 100, playing: true });
    replay.scrub(321.4);
    clock.frame(100);
    expect(replay.getSnapshot()).toMatchObject({ timeMs: 321, playing: false });
    expect(clock.pending()).toBe(0);
    replay.restart();
    expect(replay.getSnapshot()).toMatchObject({ timeMs: 0, playing: true });
    replay.seek(1000);
    expect(replay.getSnapshot()).toMatchObject({ timeMs: 500, playing: false });
  });

  it('pauses on visibility loss and cancels the only frame at lifecycle cleanup', () => {
    const clock = clockHarness();
    const replay = createPlayback(1000, [], clock);
    replay.toggle();
    replay.setSpeed(2);
    clock.frame(25);
    replay.setVisible(false);
    expect(replay.getSnapshot()).toMatchObject({ timeMs: 50, playing: false });
    replay.toggle();
    clock.frame(2000);
    replay.setVisible(true);
    expect(clock.pending()).toBe(0);
    expect(replay.getSnapshot().timeMs).toBe(50);
    replay.toggle();
    replay.seek(100);
    replay.setSpeed(1);
    expect(clock.pending()).toBe(1);
    replay.pause();
    replay.pause();
    expect(clock.pending()).toBe(0);
    clock.frame(100);
    expect(replay.getSnapshot()).toMatchObject({ timeMs: 100, playing: false });
  });
});
