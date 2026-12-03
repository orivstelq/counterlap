import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { TimingTower } from '../src/app/replay/TimingTower.tsx';
import { DRIVER_COLORS, formatTime, rankedParticipants } from '../src/app/replay/presentation.ts';
import { prepareReplay } from '../src/app/replay/session.ts';

const raw: unknown = JSON.parse(readFileSync(new URL('../data/synthetic/breakwater-race.json', import.meta.url), 'utf8'));

describe('Breakwater workspace integration', () => {
  it('reports read failures and rejects a malformed session before creating an engine', async () => {
    await expect(prepareReplay(async () => { throw new Error('Asset unavailable.'); }))
      .resolves.toEqual({ ok: false, message: 'Could not load the Breakwater session. Asset unavailable.' });
    await expect(prepareReplay(async () => ({ schemaVersion: 1 }))).resolves.toMatchObject({
      ok: false, message: expect.stringContaining('Invalid Breakwater session at id'),
    });
  });

  it('projects the validated engine state into the tower at the same cursor', async () => {
    const replay = await prepareReplay(async () => raw);
    if (!replay.ok) throw new Error(replay.message);
    expect(replay.session.durationMs).toBe(145908);
    expect(replay.markers.filter((marker) => marker.timeMs === 68847)).toHaveLength(1);
    expect(replay.markers.find((marker) => marker.timeMs === 37430)?.labels).toEqual(['Arden Vale enters pits']);
    for (const [time, expected] of [
      [68847, ['mira', 'arden', 'ivo']], [69272, ['mira', 'ivo', 'arden']],
      [104406, ['ivo', 'mira', 'arden']], [109527, ['ivo', 'arden', 'mira']],
    ] as const) {
      const state = replay.engine.at(time);
      const drivers = replay.session.participants.map((person, index) => ({
        id: person.id, name: person.name, number: person.displayNumber,
        position: replay.positionAt(person.id, time), color: DRIVER_COLORS[index] ?? 'blue',
      }));
      const html = renderToStaticMarkup(<TimingTower state={state} drivers={drivers} selectedId="arden" onSelect={() => {}} />);
      expect([...html.matchAll(/data-participant="([^"]+)"/g)].map((match) => match[1])).toEqual(expected);
      expect(html).toContain(formatTime(time));
      expect(html).toContain('aria-pressed="true" aria-label="Select Arden Vale"');
      expect(replay.engine.at(time)).toEqual(state);
    }
  });

  it('retains stable unranked roster order and keeps the position gap independent of classification and pit updates', async () => {
    const replay = await prepareReplay(async () => raw);
    if (!replay.ok) throw new Error(replay.message);
    const state = replay.engine.at(37431);
    expect(replay.positionAt('arden', state.timeMs)).toMatchObject({ kind: 'unavailable', reason: 'position-gap' });
    const arden = state.participants.find((p) => p.participantId === 'arden');
    expect(arden).toMatchObject({ classification: { rank: { value: 1 } }, pit: { status: { value: 'in-pit' } } });
    for (const participant of state.participants) {
      if (participant.participantId !== 'mira') participant.classification.rank = { value: null, reason: 'not-observed', evidence: null };
    }
    expect(rankedParticipants(state).map((participant) => participant.participantId)).toEqual(['mira', 'arden', 'ivo']);
    expect(state.participants.map((participant) => participant.participantId)).toEqual(['arden', 'mira', 'ivo']);
  });
});
