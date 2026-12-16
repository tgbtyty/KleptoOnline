/**
 * Simple bot players. They are not clever — just reasonable enough to make
 * solo testing and automated balance simulations possible. The bot looks at
 * the state and returns ONE action, or null if it has nothing to do.
 */
import { defOf, itemDefOf, victoryDefOf } from '../cards';
import { paymentOptions, pendingDecision, canActivate, slotCapacity } from './engine';
import { victoryValue } from './scoring';
import type { Action, Decision, GameState, PlayerState } from './types';

/** Tags the bot's Victory cards care about (very rough heuristic). */
function wantedTags(s: GameState, p: PlayerState): Set<string> {
  const tags = new Set<string>();
  for (const u of p.victory) {
    const r = victoryDefOf(u).rule;
    if ('tag' in r && typeof r.tag === 'string') tags.add(r.tag);
    if ('tags' in r) r.tags.forEach((t) => tags.add(t));
  }
  void s;
  return tags;
}

function itemScore(s: GameState, p: PlayerState, uid: string): number {
  const d = itemDefOf(uid);
  const want = wantedTags(s, p);
  let score = d.tags.filter((t) => want.has(t)).length * 3 + (d.endGameVp ?? 0) + d.tags.length * 0.3;
  if (d.onPurchase?.length || d.triggers?.length || d.mods || d.activated) score += 2;
  if (d.slot && ['Weapon', 'Armor'].includes(d.slot)) {
    const have = p.items.filter((u) => itemDefOf(u).slot === d.slot).length;
    if (have >= slotCapacity(p, d.slot)) score -= 2;
  }
  return score;
}

function answerDecision(s: GameState, p: PlayerState, d: Decision, rnd: () => number): unknown {
  switch (d.type) {
    case 'choose': {
      const idx = d.options.map((o, i) => [o, i] as const).filter(([o]) => !o.disabled);
      // prefer gains over losses: pick option with the "smallest damage" — options with negative n come last
      idx.sort(([a], [b]) => Number(b.params?.n ?? 0) - Number(a.params?.n ?? 0));
      return idx[0][1];
    }
    case 'roll':
      return null;
    case 'chooseOwnItem': {
      // discard the least valuable item
      return [...d.options].sort((a, b) => itemScore(s, p, a) - itemScore(s, p, b))[0];
    }
    case 'chooseOpponent': {
      // pick the opponent with the most VP (for spars / stealing) — simple
      return [...d.options].sort((a, b) => (s.players.find((q) => q.id === b)!.vp) - (s.players.find((q) => q.id === a)!.vp))[0];
    }
    case 'chooseOpponentItem':
      return d.options[Math.floor(rnd() * d.options.length)].uid;
    case 'chooseNumber':
      return d.max;
    case 'chooseVictory': {
      const scored = d.options.map((u) => ({ u, v: victoryValue(s, p, victoryDefOf(u), u) ?? 10 }));
      scored.sort((a, b) => b.v - a.v);
      return d.reason === 'keep' ? scored.slice(0, d.count).map((x) => x.u) : scored.slice(-d.count).map((x) => x.u);
    }
    case 'chooseDiscardPile':
      return [...d.options].sort((a, b) => itemScore(s, p, b) - itemScore(s, p, a))[0];
    case 'distributeFish': {
      const out: Record<string, number> = {};
      for (const pid of d.players) out[pid] = d.min;
      out[p.id] += d.total - d.min * d.players.length;
      return out;
    }
    case 'viewVictory':
      return null;
    case 'payment': {
      const order = ['free', 'bravery', 'fish', 'vp'];
      return d.options.map((o, i) => [o, i] as const).sort(([a], [b]) => order.indexOf(a.kind) - order.indexOf(b.kind))[0][1];
    }
    case 'chooseCopy':
      return d.options[0].uid; // already sorted by value
  }
}

export function botAction(s: GameState, pid: string, rnd: () => number = Math.random): Action | null {
  const p = s.players.find((q) => q.id === pid);
  if (!p) return null;

  // Answer pending decisions first.
  const d = pendingDecision(p);
  if (d) return { type: 'answer', value: answerDecision(s, p, d, rnd) };
  if (p.resolutions.length) return null;

  // Respond to trades: accept only clearly favourable ones.
  const incoming = s.trades.find((t) => t.to === p.id);
  if (incoming) {
    // Items are worth at least 6 Fish to a bot (free REQ items and VP-cost items still have value).
    const value = (side: { fish: number; items: string[] }) => side.fish + side.items.reduce((n, u) => n + Math.max(6, itemDefOf(u).cost), 0);
    return { type: 'respondTrade', id: incoming.id, accept: value(incoming.give) >= value(incoming.get) * 1.3 + 2 };
  }

  if (s.phase === 'selection' && p.drawn && !p.picked) {
    const def = defOf(p.drawn);
    if (def.kind === 'item') {
      const pay = paymentOptions(s, p.id, p.drawn);
      const score = itemScore(s, p, p.drawn);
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
