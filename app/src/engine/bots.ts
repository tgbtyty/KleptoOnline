/**
 * Bot players. botAction looks at the state and returns ONE action, or null
 * if the bot has nothing to do.
 *
 *  - beginner:  simple rules (this file). Easy to beat.
 *  - regular:   looks one decision ahead and plans around its Victory cards (ai.ts).
 *  - challenge: like regular, but more careful (several dice samples), uses its
 *               dice items, watches the leaders, and in teams mode passes items
 *               and Fish to teammates.
 */
import { defOf, itemDefOf } from '../cards';
import { paymentOptions, pendingDecision, canActivate, sameTeam } from './engine';
import { smartAction } from './ai';
import { beginnerAnswer, itemScore } from './botBasics';
import type { Action, GameState } from './types';

export function botAction(s: GameState, pid: string, rnd: () => number = Math.random): Action | null {
  const p = s.players.find((q) => q.id === pid);
  if (!p) return null;
  const level = p.botLevel ?? 'beginner';
  if (level !== 'beginner') return smartAction(s, p, level, rnd);

  // Answer pending decisions first.
  const d = pendingDecision(p);
  if (d) return { type: 'answer', value: beginnerAnswer(s, p, d, rnd) };
  if (p.resolutions.length) return null;

  // Respond to trades: accept only clearly favourable ones (teammates get some slack).
  const incoming = s.trades.find((t) => t.to === p.id);
  if (incoming) {
    // Items are worth at least 6 Fish to a bot (free REQ items and VP-cost items still have value).
    const value = (side: { fish: number; items: string[] }) => side.fish + side.items.reduce((n, u) => n + Math.max(6, itemDefOf(u).cost), 0);
    const mate = sameTeam(s, p, s.players.find((q) => q.id === incoming.from)!);
    const ok = mate ? value(incoming.give) >= value(incoming.get) * 0.8 : value(incoming.give) >= value(incoming.get) * 1.3 + 2;
    return { type: 'respondTrade', id: incoming.id, accept: ok };
  }

  if (s.phase === 'selection' && p.drawn && !p.picked) {
    const def = defOf(p.drawn);
    if (def.kind === 'item') {
      const pay = paymentOptions(s, p.id, p.drawn);
      const score = itemScore(p, p.drawn);
      const cheap = pay.some((o) => o.kind === 'free' || o.kind === 'bravery' || (o.kind === 'fish' && o.amount <= p.fish * 0.6));
      if (pay.length && (score >= 3 || cheap) && rnd() < 0.85) return { type: 'pick', option: 'main' };
      return { type: 'pick', option: 'or' };
    }
    if (def.kind === 'battle') return { type: 'pick', option: rnd() < 0.75 ? 'main' : 'or' };
    return { type: 'pick', option: rnd() < 0.8 ? 'main' : 'or' };
  }

  if (s.phase === 'final') {
    // Use simple one-shot Tarot cards before scoring.
    for (const u of p.items) {
      const id = defOf(u).id;
      const simple = ['the_stars', 'the_emperor', 'the_hermit', 'strength', 'the_hierophant', 'temperance', 'the_high_priestess', 'the_world'];
      if (simple.includes(id) && canActivate(s, p.id, u)) return { type: 'activate', uid: u };
    }
    if (!p.ready) return { type: 'ready', value: true };
  }
  return null;
}
