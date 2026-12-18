/**
 * Quick decision rules shared by all bots. The Beginner bot plays with these
 * alone; the Regular and Challenge bots (ai.ts) use them inside their
 * look-ahead simulations, where speed matters more than finesse.
 */
import { itemDefOf, victoryDefOf } from '../cards';
import { sameTeam, slotCapacity } from './engine';
import { victoryValue } from './scoring';
import type { Decision, GameState, PlayerState } from './types';

/** Tags the bot's Victory cards care about (very rough heuristic). */
export function wantedTags(p: PlayerState): Set<string> {
  const tags = new Set<string>();
  for (const u of p.victory) {
    const r = victoryDefOf(u).rule;
    if ('tag' in r && typeof r.tag === 'string') tags.add(r.tag);
    if ('tags' in r) r.tags.forEach((t) => tags.add(t));
  }
  return tags;
}

export function itemScore(p: PlayerState, uid: string): number {
  const d = itemDefOf(uid);
  const want = wantedTags(p);
  let score = d.tags.filter((t) => want.has(t)).length * 3 + (d.endGameVp ?? 0) + d.tags.length * 0.3;
  if (d.onPurchase?.length || d.triggers?.length || d.mods || d.activated) score += 2;
  if (d.slot && ['Weapon', 'Armor'].includes(d.slot)) {
    const have = p.items.filter((u) => itemDefOf(u).slot === d.slot).length;
    if (have >= slotCapacity(p, d.slot)) score -= 2;
  }
  return score;
}

/** Choices that help the chosen player rather than hurt them. */
const FRIENDLY_PICKS = new Set(['pick.kingmaker']);

export function beginnerAnswer(s: GameState, p: PlayerState, d: Decision, rnd: () => number): unknown {
  const byId = (pid: string) => s.players.find((q) => q.id === pid)!;
  switch (d.type) {
    case 'choose': {
      const idx = d.options.map((o, i) => [o, i] as const).filter(([o]) => !o.disabled);
      // prefer gains over losses: options with negative n come last
      idx.sort(([a], [b]) => Number(b.params?.n ?? 0) - Number(a.params?.n ?? 0));
      return idx[0][1];
    }
    case 'roll':
      return null;
    case 'chooseOwnItem':
      // discard the least valuable item
      return [...d.options].sort((a, b) => itemScore(p, a) - itemScore(p, b))[0];
    case 'chooseOpponent': {
      // Teams: help a teammate, hurt the other team. Otherwise target the player with the most VP.
      const friendly = FRIENDLY_PICKS.has(d.reason);
      const pool = d.options.filter((pid) => sameTeam(s, p, byId(pid)) === friendly);
      return [...(pool.length ? pool : d.options)].sort((a, b) => byId(b).vp - byId(a).vp)[0];
    }
    case 'chooseOpponentItem': {
      const pool = d.options.filter((o) => !sameTeam(s, p, byId(o.pid)));
      const from = pool.length ? pool : d.options;
      return from[Math.floor(rnd() * from.length)].uid;
    }
    case 'chooseNumber':
      return d.max;
    case 'chooseVictory': {
      const scored = d.options.map((u) => ({ u, v: victoryValue(s, p, victoryDefOf(u), u) ?? 10 }));
      scored.sort((a, b) => b.v - a.v);
      return d.reason === 'keep' ? scored.slice(0, d.count).map((x) => x.u) : scored.slice(-d.count).map((x) => x.u);
    }
    case 'chooseDiscardPile':
      return [...d.options].sort((a, b) => itemScore(p, b) - itemScore(p, a))[0];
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
