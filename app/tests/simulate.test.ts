import { describe, it, expect } from 'vitest';
import { createGame, applyAction, applyHostAction, roundComplete } from '../src/engine/engine';
import { botAction } from '../src/engine/bots';
import { Rng } from '../src/engine/rng';
import { validateCards, buildMainDeck, buildVictoryDeck } from '../src/cards';
import type { BotLevel, GameState } from '../src/engine/types';

export function playBotGame(seed: number, n: number, levels: BotLevel[] = [], teams = false): GameState {
  let s = createGame(
    Array.from({ length: n }, (_, i) => ({ id: `b${i}`, name: `Bot ${i}`, isBot: true, botLevel: levels[i % (levels.length || 1)], team: teams ? i % 2 : undefined })),
    seed,
    teams ? { mode: 'teams' } : {},
  );
  const rng = new Rng(seed ^ 0x5bd1e995);
  for (let step = 0; step < 50000; step++) {
    if (s.phase === 'gameOver') return s;
    let acted = false;
    for (const p of s.players) {
      const a = botAction(s, p.id, () => rng.next());
      if (!a) continue;
      const r = applyAction(s, p.id, a);
      if (r.error) throw new Error(`seed ${seed} step ${step} ${p.id} ${JSON.stringify(a)} -> ${r.error} phase=${s.phase}`);
      s = r.state;
      acted = true;
    }
    if (roundComplete(s)) {
      s = applyHostAction(s, { type: 'advanceRound' }).state;
      acted = true;
    }
    if (!acted) throw new Error(`seed ${seed}: stuck in phase ${s.phase} round ${s.round} ` + JSON.stringify(s.players.map(p => ({ id: p.id, picked: p.picked, drawn: p.drawn, res: p.resolutions.map(r => r.pending?.type ?? 'running'), ready: p.ready }))));
  }
  throw new Error('did not finish');
}

describe('cards', () => {
  it('validate', () => {
    expect(validateCards()).toEqual([]);
    expect(buildMainDeck().length).toBe(166);
    expect(buildVictoryDeck().length).toBe(53);
  });
});

describe('bot simulations', () => {
  for (const n of [2, 3, 4, 6]) {
    it(`completes ${n}-player games`, () => {
      for (let seed = 1; seed <= 15; seed++) {
        const s = playBotGame(seed * 7919 + n, n);
        expect(s.phase).toBe('gameOver');
        expect(s.final!.length).toBe(n);
        // card conservation: every main-deck card is somewhere
        const main = s.deck.length + s.discard.length + s.players.reduce((k, p) => k + p.items.length, 0);
        expect(main).toBe(166);
        const vic = s.victoryDeck.length + s.victoryDiscard.length + s.players.reduce((k, p) => k + p.victory.length, 0);
        expect(vic).toBe(53);
        for (const p of s.players) for (const r of ['fish', 'bravery', 'wisdom', 'vp'] as const) expect(p[r]).toBeGreaterThanOrEqual(0);
      }
    });
  }
});

describe('bot levels', () => {
  const check = (s: GameState, n: number) => {
    expect(s.phase).toBe('gameOver');
    expect(s.players.reduce((k, p) => k + p.items.length, s.deck.length + s.discard.length)).toBe(166);
    expect(s.victoryDeck.length + s.victoryDiscard.length + s.players.reduce((k, p) => k + p.victory.length, 0)).toBe(53);
    expect(s.final!.length).toBe(n);
  };
  it('Regular and Challenge bots finish classic games (mixed with Beginners)', () => {
    for (let seed = 1; seed <= 3; seed++) check(playBotGame(seed * 101, 4, ['challenge', 'regular', 'beginner', 'challenge']), 4);
    check(playBotGame(77, 2, ['challenge', 'regular']), 2);
  });
  it('bots of every level finish teams games, 2v2 and 3v3', () => {
    for (let seed = 1; seed <= 2; seed++) {
      const s = playBotGame(seed * 313, 4, ['challenge', 'beginner', 'regular', 'challenge'], true);
      check(s, 4);
      expect(s.teamFinal!.map((t) => t.members.length)).toEqual([2, 2]);
    }
    check(playBotGame(999, 6, ['challenge', 'regular', 'beginner'], true), 6);
  });
});
