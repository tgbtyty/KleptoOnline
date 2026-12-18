/**
 * Victory card scoring. Pure functions: also used by the UI to show the
 * *current* value of each Victory card during the game.
 */
import { defOf, itemDefOf, victoryDefOf, type Cmp, type VCond, type VictoryDef, type ItemDef } from '../cards';
import type { FinalScore, GameState, PlayerState, ScoreLine, TeamScore } from './types';

export function compare(a: number, cmp: Cmp, b: number): boolean {
  switch (cmp) {
    case '>': return a > b;
    case '>=': return a >= b;
    case '<': return a < b;
    case '<=': return a <= b;
    case '==': return a === b;
  }
}

const items = (p: PlayerState): ItemDef[] => p.items.map(itemDefOf);
export const tagCount = (p: PlayerState, tag: string): number => items(p).filter((d) => d.tags.includes(tag)).length;

function vcond(p: PlayerState, c: VCond): boolean {
  if ('stat' in c) return compare(p[c.stat], c.cmp, c.value);
  if ('tagCount' in c) return compare(tagCount(p, c.tagCount), c.cmp, c.value);
  return p.items.some((u) => defOf(u).id === c.hasCard);
}

/** Max number of disjoint pairs where each item fills at most one side. */
export function pairCount(p: PlayerState, a: string, b: string): number {
  let onlyA = 0, onlyB = 0, both = 0;
  for (const d of items(p)) {
    const ha = d.tags.includes(a), hb = d.tags.includes(b);
    if (ha && hb) both++;
    else if (ha) onlyA++;
    else if (hb) onlyB++;
  }
  return Math.min(onlyA + both, onlyB + both, Math.floor((onlyA + onlyB + both) / 2));
}

/**
 * Value of a Victory card for player p.
 * `uid` is the card instance (needed for Gambler results and copies).
 * Returns null when the value is not known yet (Gambler before rolling, copy before choosing).
 */
export function victoryValue(s: GameState, p: PlayerState, def: VictoryDef, uid: string, depth = 0): number | null {
  const r = def.rule;
  switch (r.type) {
    case 'perTag': return Math.floor(tagCount(p, r.tag) / (r.per ?? 1)) * r.vp;
    case 'noTag': return tagCount(p, r.tag) === 0 ? r.vp : 0;
    case 'perStat': return Math.floor(p[r.stat] / r.per) * r.vp;
    case 'statThreshold': return compare(p[r.stat], r.cmp, r.value) ? r.vp : 0;
    case 'rank': {
      const ok = r.stats.map((st) => {
        const vals = s.players.map((q) => q[st]);
        return r.mode === 'highest' ? p[st] >= Math.max(...vals) : p[st] <= Math.min(...vals);
      });
      return (r.require === 'all' ? ok.every(Boolean) : ok.some(Boolean)) ? r.vp : 0;
    }
    case 'noItems': return p.items.length === 0 ? r.vp : 0;
    case 'fewestItems': return p.items.length <= Math.min(...s.players.map((q) => q.items.length)) ? r.vp : 0;
    case 'uniqueTags': return Math.floor(new Set(items(p).flatMap((d) => d.tags)).size / (r.per ?? 1)) * r.vp;
    case 'perItem': return Math.floor(p.items.length / (r.per ?? 1)) * r.vp;
    case 'perVictoryCard': return p.victory.length * r.vp;
    case 'pairs': return pairCount(p, r.tags[0], r.tags[1]) * r.vp;
    case 'tagBonusIf': return vcond(p, r.cond) ? tagCount(p, r.tag) * r.vp : 0;
    case 'perSize': return items(p).filter((d) => d.size === r.size).length * r.vp;
    case 'sizeAtLeast': return items(p).filter((d) => d.size === r.size).length >= r.n ? r.vp : 0;
    case 'balance': {
      const a = tagCount(p, r.tags[0]), b = tagCount(p, r.tags[1]);
      return a >= 1 && a === b ? r.vp : 0;
    }
    case 'tagsOnTagged':
      return items(p).filter((d) => d.tags.includes(r.tag)).reduce((n, d) => n + d.tags.length * r.vpPerTag, 0);
    case 'gambler': return uid in s.gambler ? s.gambler[uid] : null;
    case 'forceMultiplier': return p.vp;
    case 'ception': return null;
    case 'clone':
    case 'parasite': {
      const target = s.copies[uid];
      if (!target || depth > 0) return target ? 0 : null;
      return victoryValue(s, p, victoryDefOf(target), target, depth + 1);
    }
  }
}

/** End-of-game VP from items themselves (Aquatic Medium, Exotic Collar...). */
export function itemEndGameVp(p: PlayerState): number {
  const defs = items(p);
  let vp = defs.reduce((n, d) => n + (d.endGameVp ?? 0), 0);
  for (const d of defs) {
    const m = d.mods?.endGameVpPerTag;
    if (m) vp += defs.filter((x) => x.tags.includes(m.tag)).length * m.vp;
  }
  return vp;
}

export function scorePlayer(s: GameState, p: PlayerState): FinalScore {
  const lines: ScoreLine[] = [
    { source: 'vp', label: 'score.vp', points: p.vp },
    { source: 'items', label: 'score.items', points: itemEndGameVp(p) },
  ];
  for (const uid of p.victory) {
    const def = victoryDefOf(uid);
    const v = victoryValue(s, p, def, uid) ?? 0;
    const target = s.copies[uid];
    lines.push({ source: uid, label: 'score.card', params: { card: `c:${uid}`, ...(target ? { copy: `c:${target}` } : {}) }, points: v });
  }
  return { pid: p.id, total: lines.reduce((n, l) => n + l.points, 0), lines };
}

export function scoreAll(s: GameState): FinalScore[] {
  return s.players.map((p) => scorePlayer(s, p)).sort((a, b) => b.total - a.total);
}

/** Geometric mean of the members' totals: (A × B × …)^(1/n). Negative totals count as 0. */
export function teamScore(totals: number[]): number {
  if (!totals.length) return 0;
  if (totals.some((t) => t <= 0)) return 0;
  // via logs, so big products can't overflow
  return Math.exp(totals.reduce((n, t) => n + Math.log(t), 0) / totals.length);
}

/** Teams mode results, best team first. Needs s.final. */
export function teamScores(s: GameState): TeamScore[] {
  const final = s.final ?? scoreAll(s);
  const out: TeamScore[] = [0, 1].map((team) => {
    const members = s.players.filter((p) => p.team === team).map((p) => p.id);
    const totals = members.map((pid) => final.find((f) => f.pid === pid)?.total ?? 0);
    return { team, members, score: Math.round(teamScore(totals) * 100) / 100 };
  });
  return out.sort((a, b) => b.score - a.score);
}
