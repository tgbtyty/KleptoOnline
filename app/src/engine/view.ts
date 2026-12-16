/**
 * What each player is allowed to see. The host sends viewFor(state, pid) to
 * every client. Hidden: deck order, RNG seed, other players' Victory cards
 * and the Victory discard pile (until the game ends) and other players'
 * private decisions.
 */
import type { Decision, GameState, PlayerState } from './types';

export interface GameView extends Omit<GameState, 'deck' | 'victoryDeck' | 'seed'> {
  me: string;
  deckCount: number;
  victoryDeckCount: number;
}

export const HIDDEN = '?';

function redactDecision(d: Decision | null): Decision | null {
  if (!d) return d;
  if (d.type === 'viewVictory') return { ...d, cards: [] };
  if (d.type === 'chooseVictory') return { ...d, options: d.options.map(() => HIDDEN) };
  if (d.type === 'chooseCopy') return { ...d, source: HIDDEN, options: [] };
  return d;
}

export function viewFor(s: GameState, pid: string): GameView {
  const reveal = s.phase === 'gameOver';
  const players: PlayerState[] = s.players.map((p) => {
    if (p.id === pid || reveal) return p;
    return {
      ...p,
      victory: p.victory.map(() => HIDDEN),
      resolutions: p.resolutions.map((r) => ({ ...r, frames: [], pendingOp: undefined, ctx: { ...r.ctx, vars: {} }, pending: redactDecision(r.pending) })),
    };
  });
  const { deck, victoryDeck, seed: _seed, ...rest } = s;
  void _seed;
  return {
    ...rest,
    players,
    // Discarded Victory cards would tell others what you did NOT keep.
    victoryDiscard: reveal ? s.victoryDiscard : s.victoryDiscard.map(() => HIDDEN),
    me: pid,
    deckCount: deck.length,
    victoryDeckCount: victoryDeck.length,
  };
}
