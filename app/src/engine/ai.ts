/**
 * Regular and Challenge bots.
 *
 * How they think: for each choice they could make, they play it out on a copy
 * of the game (finishing any follow-up decisions with the quick rules from
 * botBasics.ts) and score the result with evaluate(). They pick the best.
 *
 * Fair play: the copies reshuffle both decks and re-seed the dice, and
 * opponents' Victory cards are never read (only how many they hold). So a bot
 * can't peek at the next card or the next roll.
 *
 * evaluate() = VP you already have + what your Victory cards are likely to be
 * worth by the end (given the stats and items you have and how much of the game
 * is left) + the future value of resources and item abilities.
 *
 * Teams mode: the bot maximises its team's geometric mean (the team score), so
 * it helps teammates, gives them items and Fish that fit their Victory cards,
 * and directs attacks at the other team.
 */
import { ALL_TAGS, buildMainDeck, defOf, itemDefOf, victoryDefOf, type ItemDef, type Resource, type VictoryRule } from '../cards';
import { ITEM_CARDS } from '../cards/definitions/items';
import { applyAction, canActivate, pendingDecision, sameTeam, slotCapacity } from './engine';
import { Rng } from './rng';
import { compare, itemEndGameVp, pairCount, tagCount, victoryValue } from './scoring';
import { beginnerAnswer, itemScore } from './botBasics';
import type { Action, BotLevel, Decision, GameState, PlayerState } from './types';

/* ═════════════════════ tuning ═════════════════════ */

const DECK = buildMainDeck().length;
/** Share of main-deck cards that are items with this tag. */
const TAG_SHARE: Record<string, number> = {};
let ITEM_SHARE = 0;
for (const d of ITEM_CARDS) {
  ITEM_SHARE += d.count / DECK;
  for (const t of d.tags) TAG_SHARE[t] = (TAG_SHARE[t] ?? 0) + d.count / DECK;
}
/**
 * Evaluation constants (tuned with scripts/botmatch.ts; KK_TUNE='{"fishV":0.5}' overrides them there).
 *  buyRate: of the items you draw, how many you end up buying when you want them.
 *  gain*: expected stat gains per remaining draw when you play for them.
 *  *V / *Slope: value of a resource unit in VP (slope × draws left, capped).
 */
export const TUNE = {
  buyRate: 0.45, gainFish: 0.7, gainBravery: 1.2, gainWisdom: 0.8, gainVp: 0.3, unknownVc: 18,
  itemBase: 2, itemTag: 0.6,
  fishV: 0.3, fishSlope: 0.008, braveryV: 0.25, braverySlope: 0.006, wisdomV: 0.35, wisdomSlope: 0.009,
};
const gainOf = (r: Resource) => ({ fish: TUNE.gainFish, bravery: TUNE.gainBravery, wisdom: TUNE.gainWisdom, vp: TUNE.gainVp })[r];

interface Level {
  samples: number; // dice samples per option
  noise: number; // random error added to each option's score
  rivalry: number; // weight of the best opponent's score (classic) / other team's score (teams)
  trades: boolean; // proposes gifts to teammates
  dice: boolean; // plays Mythical Staff / Takoyaki around rolls
  activateBar: number; // extra value required before using an item in the drawing phase
}
export const LEVELS: Record<Exclude<BotLevel, 'beginner'>, Level> = {
  regular: { samples: 1, noise: 2.5, rivalry: 0, trades: false, dice: false, activateBar: 8 },
  challenge: { samples: 3, noise: 0, rivalry: 0.35, trades: true, dice: true, activateBar: 3 },
};

/* ═════════════════════ evaluation ═════════════════════ */

/** Roughly how many more cards each player will draw this game. */
export function drawsLeft(s: GameState): number {
  const n = s.players.length;
  const pass2 = DECK * 0.75; // the discard pile minus what was bought
  switch (s.phase) {
    case 'setup': return (DECK + pass2) / n;
    case 'selection': return (s.deck.length + (s.pass === 1 ? pass2 : 0)) / n + (s.players.some((p) => p.drawn && !p.picked) ? 1 : 0);
    case 'midVictory': return pass2 / n;
    default: return 0;
  }
}

const sig = (x: number) => 1 / (1 + Math.exp(-x));
const clamp01 = (x: number) => Math.max(0, Math.min(1, x));

/** Value of one unit of a resource, in end-game VP, with L draws left. */
function unitValue(res: Resource, L: number): number {
  switch (res) {
    case 'fish': return Math.min(TUNE.fishV, TUNE.fishSlope * L);
    case 'bravery': return Math.min(TUNE.braveryV, TUNE.braverySlope * L);
    case 'wisdom': return Math.min(TUNE.wisdomV, TUNE.wisdomSlope * L);
    case 'vp': return 1;
  }
}

function hasItem(p: PlayerState, id: string) {
  return p.items.some((u) => defOf(u).id === id);
}

interface Pool { tag: Record<string, number>; size: Record<string, number>; items: number }
const POOLS = new WeakMap<string[], Pool>();

/**
 * Card counting: how many items (by tag / size) each player can still expect to
 * draw. Only public information: the deck holds every card not yet seen in
 * pass 1, and the old discard pile in pass 2.
 */
function poolOf(s: GameState): Pool {
  const hit = POOLS.get(s.deck);
  if (hit) return hit;
  const pool: Pool = { tag: {}, size: {}, items: 0 };
  const n = s.players.length;
  const add = (uid: string, w: number) => {
    const d = defOf(uid);
    if (d.kind !== 'item') return;
    pool.items += w;
    for (const t of d.tags) pool.tag[t] = (pool.tag[t] ?? 0) + w;
    if (d.size) pool.size[d.size] = (pool.size[d.size] ?? 0) + w;
  };
  const deck = s.phase === 'setup' ? buildMainDeck() : s.deck;
  const pass1 = s.phase === 'setup' || s.phase === 'midVictory' || (s.phase === 'selection' && s.pass === 1);
  // pass 1: what's left of the deck now, then (in pass 2) the discard pile plus the unbought rest
  for (const u of deck) add(u, (pass1 ? 1 + 0.55 : 1) / n);
  if (pass1) for (const u of s.discard) add(u, 1 / n);
  if (s.phase === 'final' || s.phase === 'scoring' || s.phase === 'gameOver') {
    pool.tag = {};
    pool.size = {};
    pool.items = 0;
  }
  POOLS.set(s.deck, pool);
  return pool;
}

/** How many more items with `tag` you'll probably get. */
function futureTag(s: GameState, p: PlayerState, tag: string): number {
  let f = TUNE.buyRate * (poolOf(s).tag[tag] ?? 0);
  if (tag === 'Weapon' || tag === 'Armor') f = Math.min(f, Math.max(0, slotCapacity(p, tag) - tagCount(p, tag)));
  return f;
}

/** Expected end-of-game value of one of p's Victory cards. */
function vcPotential(s: GameState, p: PlayerState, uid: string, L: number, depth = 0): number {
  const r: VictoryRule = victoryDefOf(uid).rule;
  const now = victoryValue(s, p, victoryDefOf(uid), uid);
  const proj = (st: Resource) => p[st] + gainOf(st) * L;
  const others = s.players.filter((q) => q.id !== p.id);
  switch (r.type) {
    case 'perTag': return ((tagCount(p, r.tag) + futureTag(s, p, r.tag)) / (r.per ?? 1)) * r.vp;
    case 'noTag': return tagCount(p, r.tag) === 0 ? r.vp * (0.75 + 0.25 * (1 - L / 80)) : 0;
    case 'perStat': return (proj(r.stat) / r.per) * r.vp;
    case 'statThreshold': {
      const v = p[r.stat];
      if (r.cmp === '>=' || r.cmp === '>') {
        if (compare(v, r.cmp, r.value)) return r.vp;
        return r.vp * sig((proj(r.stat) - r.value) / (0.12 * r.value + 3)) * clamp01(v / r.value + 0.3);
      }
      // "less than": the further below the line, the safer
      if (!compare(v, r.cmp, r.value)) return r.stat === 'fish' ? r.vp * 0.35 * clamp01(1 - (v - r.value) / 40) : 0;
      return r.vp * Math.sqrt(clamp01((r.value - v) / r.value)) * (0.5 + 0.5 * clamp01(1 - L / 80));
    }
    case 'rank': {
      if (!others.length) return r.vp;
      const ok = r.stats.map((st) => {
        const vals = others.map((q) => q[st]);
        return r.mode === 'highest' ? sig((p[st] - Math.max(...vals) + 0.5) / (3 + L * 0.3)) : sig((Math.min(...vals) - p[st] + 0.5) / (3 + L * 0.3));
      });
      return r.vp * (r.require === 'all' ? ok.reduce((a, b) => a * b, 1) : Math.max(...ok));
    }
    case 'noItems': return p.items.length === 0 ? r.vp * 0.85 : 0;
    case 'fewestItems': {
      const fewest = Math.min(...others.map((q) => q.items.length));
      return r.vp * sig((fewest - p.items.length + 0.5) / 1.5);
    }
    case 'uniqueTags': {
      const have = new Set(p.items.flatMap((u) => itemDefOf(u).tags)).size;
      const future = Math.min(ALL_TAGS.length - have, TUNE.buyRate * poolOf(s).items * 0.8);
      return ((have + future) / (r.per ?? 1)) * r.vp;
    }
    case 'perItem': return ((p.items.length + TUNE.buyRate * poolOf(s).items) / (r.per ?? 1)) * r.vp;
    case 'perVictoryCard': return p.victory.length * r.vp;
    case 'pairs': {
      const a = futureTag(s, p, r.tags[0]), b = futureTag(s, p, r.tags[1]);
      return (pairCount(p, r.tags[0], r.tags[1]) + Math.min(a, b) * 0.8) * r.vp;
    }
    case 'tagBonusIf': {
      const c = r.cond;
      let prob: number;
      if ('stat' in c) prob = compare(p[c.stat], c.cmp, c.value) ? 1 : sig((proj(c.stat) - c.value) / (0.12 * c.value + 3)) * clamp01(p[c.stat] / c.value + 0.3);
      else if ('tagCount' in c) prob = compare(tagCount(p, c.tagCount), c.cmp, c.value) ? 1 : clamp01((tagCount(p, c.tagCount) + futureTag(s, p, c.tagCount)) / Math.max(1, c.value)) * 0.8;
      else prob = hasItem(p, c.hasCard) ? 1 : 0.1 * clamp01(L / 40);
      return prob * (tagCount(p, r.tag) + futureTag(s, p, r.tag)) * r.vp;
    }
    case 'perSize': {
      const n = p.items.filter((u) => itemDefOf(u).size === r.size).length;
      return (n + TUNE.buyRate * (poolOf(s).size[r.size] ?? 0)) * r.vp;
    }
    case 'sizeAtLeast': {
      const n = p.items.filter((u) => itemDefOf(u).size === r.size).length + TUNE.buyRate * (poolOf(s).size[r.size] ?? 0);
      return r.vp * sig((n - r.n + 0.3) * 2);
    }
    case 'balance': {
      const a = tagCount(p, r.tags[0]), b = tagCount(p, r.tags[1]);
      if (a === b && a > 0) return r.vp * (0.55 + 0.45 * clamp01(1 - L / 60));
      return r.vp * Math.max(0, 0.45 - 0.12 * Math.abs(a - b)) * clamp01(L / 20 + 0.2);
    }
    case 'tagsOnTagged': return (now ?? 0) + futureTag(s, p, r.tag) * 3 * r.vpPerTag;
    case 'gambler': return now ?? (hasItem(p, 'mythical_staff') ? 36 : 12.25);
    case 'forceMultiplier': return p.vp + TUNE.gainVp * L;
    case 'ception': return 2 * 13;
    case 'clone': {
      if (now !== null) return now;
      if (depth > 0) return 0;
      const rest = p.victory.filter((u) => u !== uid && !victoryDefOf(u).uncopyable);
      return Math.max(0, ...rest.map((u) => vcPotential(s, p, u, L, depth + 1)));
    }
    case 'parasite': return now ?? 22;
  }
  return now ?? 10;
}

/** Future value of an item's abilities over the rest of the game. */
function itemFuture(d: ItemDef, L: number): number {
  if (L <= 0) return 0;
  let v = 0;
  const gainValue = (ops: unknown[]) =>
    ops.reduce<number>((n, o) => {
      const op = o as { op: string; res?: Resource; n?: unknown };
      return op.op === 'gain' && op.res && typeof op.n === 'number' ? n + op.n * (op.res === 'vp' ? 1 : unitValue(op.res, L) + 0.15) : n + 0.3;
    }, 0);
  for (const t of d.triggers ?? []) {
    const rate =
      t.on === 'buyItem' ? TUNE.buyRate * (t.filter?.tags ? Math.max(...t.filter.tags.map((g) => TAG_SHARE[g] ?? 0)) : ITEM_SHARE)
      : t.on === 'dieRolled' ? 0.6 * (7 - (t.filter?.minRoll ?? 1)) / 6
      : t.on === 'battle' ? (t.filter?.grog ? 0.08 : 0.3)
      : t.on === 'battleWin' ? 0.2
      : 0.1;
    v += rate * L * gainValue(t.ops);
  }
  const m = d.mods;
  if (m) {
    if (m.freeTags) v += L * TUNE.buyRate * Math.max(...m.freeTags.map((g) => TAG_SHARE[g] ?? 0)) * 8 * unitValue('fish', L);
    if (m.halfOff) v += L * TUNE.buyRate * ITEM_SHARE * 4 * unitValue('fish', L);
    if (m.braveryPrice) v += L * TUNE.buyRate * Math.max(...m.braveryPrice.tags.map((g) => TAG_SHARE[g] ?? 0)) * 6 * unitValue('fish', L);
    if (m.autoWinGrog) v += L * 0.08 * 2;
    if (m.autoWinSpar) v += L * 0.04 * 3;
    if (m.dice) v += L * 0.1;
    if (m.vpGainWisdom) v += L * 0.15 * m.vpGainWisdom * unitValue('wisdom', L);
  }
  if (d.activated) v += 3; // an unused Tarot/ability still has some value
  return v;
}

/** How good p's position is, in VP. `knows` = we may look at p's Victory cards. */
export function evaluate(s: GameState, p: PlayerState, knows: boolean, L = drawsLeft(s)): number {
  let v = p.vp + itemEndGameVp(p);
  v += knows ? p.victory.reduce((n, u) => n + vcPotential(s, p, u, L), 0) : p.victory.length * TUNE.unknownVc;
  v += p.fish * unitValue('fish', L) + p.bravery * unitValue('bravery', L) + p.wisdom * unitValue('wisdom', L);
  // Items keep options open: Victory cards drawn later (mid-game, Empress…) may reward their tags.
  const open = s.pass === 1 || s.phase === 'setup' ? 1 : 0.4;
  v += p.items.reduce((n, u) => n + itemFuture(itemDefOf(u), L) + open * (TUNE.itemBase + TUNE.itemTag * itemDefOf(u).tags.length), 0);
  v += p.nextItemFree * 8 * unitValue('fish', L);
  return v;
}

const geo = (xs: number[]) => Math.exp(xs.reduce((n, x) => n + Math.log(Math.max(1, x)), 0) / xs.length);

/** What the bot `me` tries to maximise. */
export function objective(s: GameState, me: PlayerState, lv: Level): number {
  const L = drawsLeft(s);
  if (s.options.mode === 'teams' && me.team !== undefined) {
    const mine = s.players.filter((q) => q.team === me.team).map((q) => evaluate(s, q, true, L));
    const theirs = s.players.filter((q) => q.team !== me.team).map((q) => evaluate(s, q, false, L));
    return geo(mine) - Math.max(0.2, lv.rivalry) * geo(theirs);
  }
  const mine = evaluate(s, me, true, L);
  if (!lv.rivalry) return mine;
  const best = Math.max(...s.players.filter((q) => q.id !== me.id).map((q) => evaluate(s, q, false, L)));
  return mine - lv.rivalry * best;
}

/* ═════════════════════ look-ahead ═════════════════════ */

type Step = [pid: string, action: Action];

/** A copy of the game the bot may experiment on: hidden cards reshuffled, dice re-seeded. */
function fork(s: GameState, seed: number): GameState {
  const r = new Rng(seed);
  return { ...s, log: [], fx: [], seed: (seed * 2654435761) >>> 1, deck: r.shuffle(s.deck), victoryDeck: r.shuffle(s.victoryDeck) };
}

/** Apply steps, then finish the follow-up decisions with the quick rules. Null if a step is illegal. */
function playOut(s: GameState, steps: Step[], seed: number): GameState | null {
  let st = fork(s, seed);
  for (const [pid, a] of steps) {
    const r = applyAction(st, pid, a);
    if (r.error) return null;
    st = r.state;
  }
  const actors = new Set(steps.map(([pid]) => pid));
  const rnd = new Rng(seed ^ 0x5bd1e995);
  for (let guard = 0; guard < 40; guard++) {
    // the actors' own decisions first; others only when an actor is waiting on them
    const busy = st.players.filter((q) => actors.has(q.id) && q.resolutions.length);
    if (!busy.length) break;
    const q = busy.find((x) => pendingDecision(x)) ?? st.players.find((x) => pendingDecision(x));
    if (!q) break;
    const d = pendingDecision(q)!;
    const value = d.type === 'chooseVictory' ? chooseVictory(st, q, d) : beginnerAnswer(st, q, d, () => rnd.next());
    const r = applyAction(st, q.id, { type: 'answer', value });
    if (r.error) break;
    st = r.state;
  }
  return st;
}

/** Score each option (a list of steps) and return the index of the best, with all scores. */
function best(s: GameState, me: PlayerState, options: Step[][], lv: Level, rnd: () => number): { i: number; scores: number[] } {
  const seeds = Array.from({ length: lv.samples }, () => Math.floor(rnd() * 2 ** 31));
  const scores = options.map((steps) => {
    let total = 0;
    for (const seed of seeds) {
      const st = playOut(s, steps, seed);
      if (!st) return -Infinity;
      total += objective(st, st.players.find((q) => q.id === me.id)!, lv);
    }
    return total / seeds.length + (lv.noise ? (rnd() + rnd() + rnd() - 1.5) * lv.noise : 0);
  });
  let i = 0;
  scores.forEach((v, k) => v > scores[i] && (i = k));
  return { i, scores };
}

/* ═════════════════════ decisions ═════════════════════ */

/** Keep / discard Victory cards: try every combination, by expected value. */
function chooseVictory(s: GameState, p: PlayerState, d: Extract<Decision, { type: 'chooseVictory' }>): string[] {
  const L = drawsLeft(s);
  const combos: string[][] = [];
  const pick = (start: number, acc: string[]) => {
    if (acc.length === d.count) return void combos.push(acc);
    for (let i = start; i < d.options.length; i++) pick(i + 1, [...acc, d.options[i]]);
  };
  pick(0, []);
  let bestCombo = combos[0], bestV = -Infinity;
  for (const c of combos) {
    const kept = d.reason === 'keep' ? c : d.options.filter((u) => !c.includes(u));
    const rest = p.victory.filter((u) => !d.options.includes(u));
    const trial: PlayerState = { ...p, victory: [...rest, ...kept] };
    const v = kept.reduce((n, u) => n + vcPotential(s, trial, u, L), 0);
    if (v > bestV) [bestV, bestCombo] = [v, c];
  }
  return bestCombo;
}

/** Decision options as candidate answers (pruned when there are many). */
function answers(p: PlayerState, d: Decision): unknown[] {
  switch (d.type) {
    case 'choose': return d.options.map((o, i) => (o.disabled ? null : i)).filter((x) => x !== null);
    case 'payment': return d.options.map((_, i) => i);
    case 'chooseOwnItem':
    case 'chooseOpponent': return d.options;
    case 'chooseDiscardPile': return d.options;
    case 'chooseOpponentItem': {
      const opts = d.options.map((o) => o.uid);
      return opts.length > 10 ? [...opts].sort((a, b) => itemScore(p, b) - itemScore(p, a)).slice(0, 10) : opts;
    }
    case 'chooseNumber': return Array.from({ length: d.max - d.min + 1 }, (_, i) => d.min + i);
    default: return [];
  }
}

function distribute(s: GameState, p: PlayerState, d: Extract<Decision, { type: 'distributeFish' }>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const pid of d.players) out[pid] = d.min;
  const spare = d.total - d.min * d.players.length;
  // teams: split the spare Fish with the teammate who needs it most (by evaluation)
  const mates = s.players.filter((q) => q.id !== p.id && d.players.includes(q.id) && sameTeam(s, p, q));
  if (mates.length) {
    const weakest = [p, ...mates].sort((a, b) => evaluate(s, a, true) - evaluate(s, b, true))[0];
    out[weakest.id] += spare;
  } else out[p.id] += spare;
  return out;
}

/* ═════════════════════ the bot ═════════════════════ */

export function smartAction(s: GameState, p: PlayerState, level: Exclude<BotLevel, 'beginner'>, rnd: () => number): Action | null {
  const lv = LEVELS[level];
  const answer = (value: unknown): Action => ({ type: 'answer', value });
  const d = pendingDecision(p);
  if (d) {
    switch (d.type) {
      case 'chooseVictory': return answer(chooseVictory(s, p, d));
      case 'distributeFish': return answer(distribute(s, p, d));
      case 'viewVictory': return answer(null);
      case 'chooseCopy': return answer(d.options[0].uid);
      case 'roll': {
        if (!lv.dice) return answer(null);
        const opts: Step[][] = [[[p.id, answer(null)]]];
        if (p.items.some((u) => itemDefOf(u).mods?.dice === 'choose'))
          for (let v = 1; v <= 6; v++) if (v !== p.staffValue) opts.push([[p.id, { type: 'setStaff', value: v }], [p.id, answer(null)]]);
        for (const u of p.items) if (canActivate(s, p.id, u) && defOf(u).id === 'takoyaki') opts.push([[p.id, { type: 'activate', uid: u }]]);
        if (opts.length === 1) return answer(null);
        const { i } = best(s, p, opts, lv, rnd);
        return opts[i][0][1];
      }
      default: {
        const vals = answers(p, d);
        if (vals.length === 0) return answer(beginnerAnswer(s, p, d, rnd));
        if (vals.length === 1) return answer(vals[0]);
        const { i } = best(s, p, vals.map((v) => [[p.id, answer(v)]]), lv, rnd);
        return answer(vals[i]);
      }
    }
  }
  if (p.resolutions.length) return null;

  // Trade offers: accept if it helps (teammates: unless it clearly hurts).
  const incoming = s.trades.find((t) => t.to === p.id);
  if (incoming) {
    const from = s.players.find((q) => q.id === incoming.from)!;
    const { scores } = best(s, p, [[], [[p.id, { type: 'respondTrade', id: incoming.id, accept: true }]]], { ...lv, samples: 1, noise: 0 }, rnd);
    const bar = sameTeam(s, p, from) ? -0.5 : 1.5;
    return { type: 'respondTrade', id: incoming.id, accept: scores[1] - scores[0] > bar };
  }

  if (s.phase === 'selection' && p.drawn && !p.picked) {
    const { i } = best(s, p, [[[p.id, { type: 'pick', option: 'main' }]], [[p.id, { type: 'pick', option: 'or' }]]], lv, rnd);
    return { type: 'pick', option: i === 0 ? 'main' : 'or' };
  }

  if (s.phase === 'selection' || s.phase === 'final') {
    const final = s.phase === 'final';
    // Use an item ability if it's clearly worth it now (always try in the Final call).
    const usable = p.items.filter((u) => canActivate(s, p.id, u) && defOf(u).id !== 'takoyaki');
    if (usable.length) {
      const opts: Step[][] = [[], ...usable.map((u): Step[] => [[p.id, { type: 'activate', uid: u }]])];
      const { i, scores } = best(s, p, opts, { ...lv, noise: 0 }, rnd);
      if (i > 0 && scores[i] - scores[0] > (final ? 0.3 : lv.activateBar)) return opts[i][0][1];
    }
    if (lv.trades && s.options.mode === 'teams') {
      const gift = teamGift(s, p, lv, rnd, final);
      if (gift) return gift;
    }
    if (final && !p.ready) return { type: 'ready', value: true };
  }
  return null;
}

/** Teams: offer a teammate an item (or, in the Final call, Fish) when it helps the team. */
function teamGift(s: GameState, p: PlayerState, lv: Level, rnd: () => number, final: boolean): Action | null {
  if (s.trades.some((t) => t.from === p.id)) return null; // one offer at a time
  const mates = s.players.filter((q) => q.id !== p.id && sameTeam(s, p, q));
  const recent = s.log.slice(-60);
  const opts: Step[][] = [];
  const offers: Action[] = [];
  for (const q of mates) {
    // Don't pester a human who just turned us down.
    if (!q.isBot && recent.some((e) => e.key === 'log.tradeDeclined' && e.params?.p === `p:${q.id}` && e.params?.t === `p:${p.id}`)) continue;
    const sides: { fish: number; items: string[] }[] = p.items.map((u) => ({ fish: 0, items: [u] }));
    if (final) for (const n of [5, 10, 20, p.fish]) if (n > 0 && n <= p.fish) sides.push({ fish: n, items: [] });
    for (const give of sides) {
      const offer: Action = { type: 'proposeTrade', to: q.id, give, get: { fish: 0, items: [] } };
      // judge the gift as if it were accepted (the teammate runs the same numbers)
      opts.push([[p.id, offer], [q.id, { type: 'respondTrade', id: s.nextId, accept: true }]]);
      offers.push(offer);
    }
  }
  if (!opts.length) return null;
  const { i, scores } = best(s, p, [[], ...opts], { ...lv, samples: 1, noise: 0 }, rnd);
  if (i === 0) return null;
  const to = s.players.find((q) => q.id === (offers[i - 1] as Extract<Action, { type: 'proposeTrade' }>).to)!;
  return scores[i] - scores[0] > (to.isBot ? 1 : 3) ? offers[i - 1] : null;
}
