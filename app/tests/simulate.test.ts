import { describe, it, expect } from 'vitest';
import { createGame, applyAction, applyHostAction, roundComplete } from '../src/engine/engine';
import { botAction } from '../src/engine/bots';
import { Rng } from '../src/engine/rng';
import { validateCards, buildMainDeck, buildVictoryDeck } from '../src/cards';
import type { GameState } from '../src/engine/types';

export function playBotGame(seed: number, n: number): GameState {
  let s = createGame(Array.from({ length: n }, (_, i) => ({ id: `b${i}`, name: `Bot ${i}`, isBot: true })), seed);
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
    expect(buildMainDeck().length).toBe(162);
    expect(buildVictoryDeck().length).toBe(51);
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
        expect(main).toBe(162);
        const vic = s.victoryDeck.length + s.victoryDiscard.length + s.players.reduce((k, p) => k + p.victory.length, 0);
        expect(vic).toBe(51);
        for (const p of s.players) for (const r of ['fish', 'bravery', 'wisdom', 'vp'] as const) expect(p[r]).toBeGreaterThanOrEqual(0);
      }
    });
  }
});
