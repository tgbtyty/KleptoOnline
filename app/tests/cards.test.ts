/**
 * Card-by-card rules tests.
 *
 *  1. Data audit: every definition is compared with the printed transcription
 *     (scripts/transcription.json): cost, slot, tags, copies, OR rewards...
 *  2. Scenario tests: small games set up by hand and driven through the real
 *     engine (applyAction). Dice are controlled by mocking Rng.die.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import transcription from '../scripts/transcription.json';
import { ALL_CARDS, type CardDef, type Op } from '../src/cards';
import { VICTORY_CARDS } from '../src/cards/definitions/victory';

interface Printed {
  id: string;
  kind: string;
  slot: string | null;
  name: string;
  cost: number | null;
  text: string;
  tags: string[];
  or_text: string | null;
}
const PRINTED = transcription as unknown as Printed[];
const printed = (id: string) => PRINTED.find((c) => c.id === id)!;

const RES: Record<string, Op extends never ? never : 'fish' | 'bravery' | 'wisdom' | 'vp'> = {
  Fish: 'fish', Bravery: 'bravery', Wisdom: 'wisdom', 'Victory Point': 'vp', 'Victory Points': 'vp',
};
/** Parse lines like "+2 **Fish**" / "-1 **Wisdom**" into gain ops. */
function parseGains(text: string): Op[] {
  const out: Op[] = [];
  for (const m of text.matchAll(/([+-]\d+)\s*\*\*(Fish|Bravery|Wisdom|Victory Points?)\*\*/g))
    out.push({ op: 'gain', res: RES[m[2]], n: Number(m[1]) });
  return out;
}

/* ═════════════════════════ 1. data audit ═════════════════════════ */

/**
 * Designer changes made after the DEC 2026 print (2026-12-16 balance pass).
 * The audit expects these values instead of the printed ones. Cards added
 * after the print have no `prints` and are not audited against it.
 */
const SINCE_PRINT = {
  count: { grog_diplomacy: 1 } as Record<string, number>,
  cost: { the_magician: 15, the_moon: 5, the_sun: 13, mythical_fairy_wings: 25 } as Record<string, number>,
  orOps: { extreme_circumstances: [{ op: 'gain', res: 'fish', n: 4 }] } as Record<string, unknown>,
  addedTags: { stock_ticker: ['Stock'], takoyaki: ['Hot'] } as Record<string, string[]>,
  victoryVp: {
    collector: 3, brave_warrior: 2, fisher_king: 50, goose: 35, the_greatest_hero: 50, villain: 50, smooth_brain: 45, hoarder: 3,
    legendary: 15, the_journey: 7, burning_ambition: 7, absolute_zero: 7, lord_of_the_mysteries: 8, tunnel_vision: 4,
    victorious_victories: 5, overlord: 500,
  } as Record<string, number>,
};

describe('data audit vs printed cards', () => {
  it('every printed card is used exactly once, and counts match prints', () => {
    const used = ALL_CARDS.flatMap((c) => c.prints ?? []);
    expect(new Set(used).size).toBe(used.length);
    expect([...used].sort()).toEqual(PRINTED.map((c) => c.id).sort());
    for (const c of ALL_CARDS) if (c.prints) expect(SINCE_PRINT.count[c.id] ?? c.prints.length, c.id).toBe(c.count);
    expect(ALL_CARDS.length).toBe(167);
    expect(ALL_CARDS.filter((c) => !c.prints).map((c) => c.id).sort()).toEqual(
      ['calico_elephant_gift_exchange', 'curiosity', 'ice_cream', 'malatang', 'meows_mindblower', 'ultimate_sacrifice']);
  });

  const kindOf: Record<string, CardDef['kind']> = { 'Victory!': 'victory', 'Item!': 'item', 'Battle!': 'battle', 'Event!': 'event' };

  for (const def of ALL_CARDS.filter((c) => c.prints)) {
    it(`${def.id} matches print`, () => {
      for (const pid of def.prints!) {
        const pc = printed(pid);
        expect(kindOf[pc.kind], pid).toBe(def.kind);
        // all copies of a card are printed identically
        expect(pc.text, pid).toBe(printed(def.prints![0]).text);
        expect(pc.or_text, pid).toBe(printed(def.prints![0]).or_text);
        if (def.kind === 'item') {
          expect(def.cost, pid).toBe(SINCE_PRINT.cost[def.id] ?? pc.cost);
          expect(def.costUnit === 'vp', pid).toBe(def.id === 'the_devil');
          expect(def.slot ?? null, pid).toBe(pc.slot ?? (def.slot === 'Tarot' ? 'Tarot' : null));
          const tags = [...pc.tags.map((t) => (def.id === 'the_sun' && t === 'Hold' ? 'Hot' : t)), ...(SINCE_PRINT.addedTags[def.id] ?? [])]; // ruling 4.13
          expect([...def.tags].sort(), pid).toEqual([...tags].sort());
          const size = /\b(Small|Medium|Large)$/.exec(pc.name)?.[1];
          expect(def.size, pid).toBe(size);
          // "+N Victory Point(s) at the end of the game"
          const egv = /\+?(\d+) Victory Points?\**\s*at the end of the game/.exec(pc.text.replace(/\*\*/g, ''));
          if (def.mods?.endGameVpPerTag) expect(def.mods.endGameVpPerTag, pid).toEqual({ tag: 'Exotic', vp: Number(egv![1]) });
          else expect(def.endGameVp ?? 0, pid).toBe(egv ? Number(egv[1]) : 0);
          if (/REQ: 30/.test(pc.text)) expect(def.req, pid).toEqual({ res: 'wisdom', min: 30 });
          else expect(def.req, pid).toBeUndefined();
        }
        if (def.kind !== 'victory') {
          expect(def.orOps, pid).toEqual(SINCE_PRINT.orOps[def.id] ?? parseGains(pc.or_text ?? ''));
        }
        if (def.kind === 'battle' && !/spar/i.test(pc.text)) {
          // the up-front gains printed before "Roll a dice"
          const head = pc.text.split(/Roll a dice/)[0];
          const lead = def.ops.filter((o) => o.op === 'gain');
          expect(lead, pid).toEqual(parseGains(head));
        }
      }
    });
  }

  it('victory card numbers match print', () => {
    // The first bracketed number on each victory card is its VP value.
    for (const def of VICTORY_CARDS.filter((c) => c.prints)) {
      const pc = printed(def.prints![0]);
      const m = /\[(\d+)\]/.exec(pc.text);
      const r = def.rule as { vp?: number; vpPerTag?: number };
      const vp = r.vp ?? r.vpPerTag;
      if (m) expect(vp, def.id).toBe(SINCE_PRINT.victoryVp[def.id] ?? Number(m[1]));
      else expect(vp, def.id).toBeUndefined();
    }
  });
});

/* ═════════════════════════ 2. scenario helpers ═════════════════════════ */

import { beforeEach } from 'vitest';
import {
  createGame, applyAction, applyHostAction, pendingDecision, paymentOptions, canActivate, slotCapacity, roundComplete, teamsProblem,
} from '../src/engine/engine';
import { Rng } from '../src/engine/rng';
import { itemEndGameVp, teamScore, victoryValue } from '../src/engine/scoring';
import { viewFor, HIDDEN } from '../src/engine/view';
import { botAction } from '../src/engine/bots';
import { victoryDefOf } from '../src/cards';
import type { Action, Decision, GameOptions, GameState, PlayerState } from '../src/engine/types';

/** Dice queue: every die the engine rolls is taken from here (the test fails on an unexpected roll). */
let dice: number[] = [];
const queueDice = (...v: number[]) => dice.push(...v);
beforeEach(() => {
  dice = [];
  vi.spyOn(Rng.prototype, 'die').mockImplementation(() => {
    if (!dice.length) throw new Error('unexpected die roll');
    return dice.shift()!;
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  expect(dice, 'all queued dice were used').toEqual([]);
});

const IDS = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
const P = (s: GameState, id: string): PlayerState => s.players.find((p) => p.id === id)!;
const dec = (s: GameState, id: string): Decision | null => pendingDecision(P(s, id));
const def = (uid: string) => uid.split('#')[0];

function act(s: GameState, id: string, a: Action): GameState {
  const r = applyAction(s, id, a);
  if (r.error) throw new Error(`${id} ${JSON.stringify(a)} -> ${r.error}`);
  return r.state;
}
function actErr(s: GameState, id: string, a: Action): string | undefined {
  const r = applyAction(s, id, a);
  if (r.error) expect(r.state).toBe(s); // rejected actions leave the state untouched
  return r.error;
}
const answer = (s: GameState, id: string, value: unknown) => act(s, id, { type: 'answer', value });
const pick = (s: GameState, id: string, option: 'main' | 'or' = 'main') => act(s, id, { type: 'pick', option });
const activate = (s: GameState, id: string, uid: string) => act(s, id, { type: 'activate', uid });
function roll(s: GameState, id: string): GameState {
  expect(dec(s, id)?.type).toBe('roll');
  return answer(s, id, null);
}

/** A game in the Drawing phase, round 1, every player with no Victory cards and no items. */
function newGame(n = 2, opts: Partial<GameOptions> = {}): GameState {
  // Scenario tests were written for 15 starting Fish (the default is now 25).
  let s = createGame(IDS.slice(0, n).map((id) => ({ id, name: id.toUpperCase(), isBot: false })), 1234, { startingFish: 15, ...opts });
  for (const id of IDS.slice(0, n)) {
    const d = dec(s, id) as Extract<Decision, { type: 'chooseVictory' }>;
    s = answer(s, id, d.options.slice(0, 2));
  }
  expect(s.phase).toBe('selection');
  for (const p of s.players) {
    s.victoryDeck.push(...p.victory);
    p.victory = [];
  }
  return s;
}

/** Remove a free copy of a card from wherever it is (decks, discards, someone's drawn card). */
function take(s: GameState, id: string): string {
  const mine = (u: string) => def(u) === id;
  for (const pile of [s.deck, s.discard, s.victoryDeck, s.victoryDiscard]) {
    const i = pile.findIndex(mine);
    if (i >= 0) return pile.splice(i, 1)[0];
  }
  for (const p of s.players) {
    if (p.drawn && mine(p.drawn)) {
      const u = p.drawn;
      p.drawn = s.deck.pop()!;
      return u;
    }
  }
  throw new Error(`no free copy of ${id}`);
}
function give(s: GameState, pid: string, ...ids: string[]): string[] {
  return ids.map((id) => {
    const u = take(s, id);
    P(s, pid).items.push(u);
    return u;
  });
}
const give1 = (s: GameState, pid: string, id: string) => give(s, pid, id)[0];
function giveVictory(s: GameState, pid: string, id: string): string {
  const u = take(s, id);
  P(s, pid).victory.push(u);
  return u;
}
/** Put a specific card in front of the player as this round's draw. */
function draw(s: GameState, pid: string, id: string): string {
  const p = P(s, pid);
  const u = take(s, id);
  if (p.drawn) s.deck.unshift(p.drawn);
  p.drawn = u;
  p.picked = false;
  return u;
}
function set(s: GameState, pid: string, v: Partial<Pick<PlayerState, 'fish' | 'bravery' | 'wisdom' | 'vp'>>) {
  Object.assign(P(s, pid), v);
}
const stats = (s: GameState, pid: string) => {
  const p = P(s, pid);
  return { fish: p.fish, bravery: p.bravery, wisdom: p.wisdom, vp: p.vp };
};
/** Put these Victory cards on top of the Victory deck (first = drawn first). */
function stackVictory(s: GameState, ...ids: string[]) {
  const us = ids.map((id) => take(s, id));
  s.victoryDeck.push(...us.reverse());
}
const idle = (s: GameState, pid: string) => P(s, pid).resolutions.length === 0;

/* ═════════════════════════ 3. items ═════════════════════════ */

describe('items: buying, slots and prices', () => {
  it('buying an item pays Fish, adds it, runs its on-purchase effect', () => {
    let s = newGame();
    const u = draw(s, 'a', 'towel');
    s = pick(s, 'a');
    expect(P(s, 'a').items).toEqual([u]);
    expect(stats(s, 'a')).toMatchObject({ fish: 5, vp: 5 });
    expect(P(s, 'a').drawn).toBeNull();
  });

  it('OR option of an item: reward, card discarded', () => {
    let s = newGame();
    const u = draw(s, 'a', 'catnip_ball');
    s = pick(s, 'a', 'or');
    expect(stats(s, 'a')).toMatchObject({ fish: 20, wisdom: 0 }); // -1 Wisdom stops at 0
    expect(s.discard.at(-1)).toBe(u);
  });

  it('cannot buy what you cannot afford', () => {
    let s = newGame();
    set(s, 'a', { fish: 9 });
    draw(s, 'a', 'hero_blade');
    expect(actErr(s, 'a', { type: 'pick', option: 'main' })).toBe('err.cantAfford');
    s = pick(s, 'a', 'or');
    expect(P(s, 'a').fish).toBe(12);
  });

  it('a new Weapon replaces the old one (discarded)', () => {
    let s = newGame();
    const old = give1(s, 'a', 'wise_pen');
    const u = draw(s, 'a', 'fishy_spear');
    s = pick(s, 'a');
    expect(P(s, 'a').items).toEqual([u]);
    expect(s.discard).toContain(old);
  });

  it('with an extra slot you choose which old Weapon goes', () => {
    let s = newGame();
    const [tower, w1, w2] = give(s, 'a', 'the_tower', 'wise_pen', 'fishy_spear');
    const u = draw(s, 'a', 'hero_blade');
    set(s, 'a', { fish: 30 });
    s = pick(s, 'a');
    const d = dec(s, 'a') as Extract<Decision, { type: 'chooseOwnItem' }>;
    expect(d.reason).toBe('overflow');
    expect(d.options.sort()).toEqual([w1, w2].sort()); // the new weapon is not offered
    s = answer(s, 'a', w1);
    expect(P(s, 'a').items.sort()).toEqual([tower, w2, u].sort());
    expect(s.discard).toContain(w1);
  });

  it('slot capacities: Tower, Hanged Man, Efficient Carrying; accessories and tarot unlimited', () => {
    const s = newGame();
    const a = P(s, 'a');
    expect(slotCapacity(a, 'Weapon')).toBe(1);
    give(s, 'a', 'the_tower', 'the_hanged_man', 'efficient_carrying');
    expect(slotCapacity(a, 'Weapon')).toBe(3);
    expect(slotCapacity(a, 'Armor')).toBe(3);
    expect(slotCapacity(a, 'Accessory')).toBe(Infinity);
    expect(slotCapacity(a, 'Tarot')).toBe(Infinity);
  });

  it('losing The Tower while over the limit forces a discard (your choice)', () => {
    let s = newGame();
    const [tower, w1, w2] = give(s, 'a', 'the_tower', 'wise_pen', 'fishy_spear');
    const death = give1(s, 'b', 'death');
    s = activate(s, 'b', death);
    s = answer(s, 'b', tower);
    const d = dec(s, 'a') as Extract<Decision, { type: 'chooseOwnItem' }>;
    expect(d.reason).toBe('overflow');
    expect(d.options.sort()).toEqual([w1, w2].sort());
    s = answer(s, 'a', w2);
    expect(P(s, 'a').items).toEqual([w1]);
  });

  it('Discount Ticket: half price rounded up', () => {
    const s = newGame();
    give(s, 'a', 'discount_ticket');
    expect(paymentOptions(s, 'a', take(s, 'calm_medium'))).toEqual([{ kind: 'fish', amount: 4 }]); // 7 -> 4
    expect(paymentOptions(s, 'a', take(s, 'the_magician'))).toEqual([{ kind: 'fish', amount: 8 }]); // 15 -> 8
    expect(paymentOptions(s, 'a', take(s, 'hero_blade'))).toEqual([{ kind: 'fish', amount: 10 }]);
    expect(paymentOptions(s, 'a', take(s, 'the_devil'))).toEqual([]); // VP price is not halved (and a has 0 VP)
  });

  it('Sailor Collar: Aquatic items are free (The Chariot is not used up)', () => {
    let s = newGame();
    give(s, 'a', 'sailor_collar');
    P(s, 'a').nextItemFree = 1;
    draw(s, 'a', 'aquatic_large');
    expect(paymentOptions(s, 'a', P(s, 'a').drawn!)).toEqual([{ kind: 'free' }]);
    s = pick(s, 'a');
    expect(P(s, 'a').fish).toBe(15);
    expect(P(s, 'a').nextItemFree).toBe(1);
  });

  it('Brave Collar: Daring items can be paid with 1 Bravery (player chooses; not a "loss")', () => {
    let s = newGame();
    give(s, 'a', 'brave_collar', 'the_hanged_man', 'viking_helmet');
    set(s, 'a', { bravery: 3 });
    const u = draw(s, 'a', 'cowboy_hat');
    s = pick(s, 'a');
    const d = dec(s, 'a') as Extract<Decision, { type: 'payment' }>;
    expect(d.options).toEqual([{ kind: 'fish', amount: 5 }, { kind: 'bravery', amount: 1 }]);
    s = answer(s, 'a', 1);
    expect(stats(s, 'a')).toMatchObject({ fish: 15, bravery: 2 }); // Viking Helmet does not apply (ruling 2.7)
    expect(P(s, 'a').items).toContain(u);
  });

  it('Brave Collar + Discount Ticket: both options offered; not for non-Daring items', () => {
    const s = newGame();
    give(s, 'a', 'brave_collar', 'discount_ticket');
    set(s, 'a', { bravery: 1 });
    expect(paymentOptions(s, 'a', take(s, 'daring_large'))).toEqual([{ kind: 'fish', amount: 6 }, { kind: 'bravery', amount: 1 }]);
    expect(paymentOptions(s, 'a', take(s, 'calm_large'))).toEqual([{ kind: 'fish', amount: 6 }]);
    set(s, 'a', { bravery: 0 });
    expect(paymentOptions(s, 'a', take(s, 'beanie'))).toEqual([{ kind: 'fish', amount: 2 }]);
  });

  it('The Chariot: next non-free item is free; charge only used when needed', () => {
    let s = newGame();
    const ch = give1(s, 'a', 'the_chariot');
    s = activate(s, 'a', ch);
    expect(P(s, 'a').items).toEqual([]);
    expect(P(s, 'a').nextItemFree).toBe(1);
    // a free REQ item does not use the charge
    set(s, 'a', { wisdom: 30 });
    draw(s, 'a', 'mind_shuffle');
    s = pick(s, 'a');
    expect(P(s, 'a').nextItemFree).toBe(1);
    // next round: an expensive item is free
    s.players.forEach((p) => { p.picked = false; });
    draw(s, 'a', 'hero_blade');
    s = pick(s, 'a');
    expect(P(s, 'a').fish).toBe(15);
    expect(P(s, 'a').nextItemFree).toBe(0);
  });

  it('The Devil costs 5 in-game VP and cannot be bought with less', () => {
    let s = newGame();
    set(s, 'a', { vp: 4 });
    draw(s, 'a', 'the_devil');
    expect(actErr(s, 'a', { type: 'pick', option: 'main' })).toBe('err.cantAfford');
    set(s, 'a', { vp: 6 });
    s = pick(s, 'a');
    expect(stats(s, 'a')).toMatchObject({ vp: 1, fish: 15 });
  });

  it('REQ items need 30 Wisdom, which is not spent', () => {
    let s = newGame();
    set(s, 'a', { wisdom: 29 });
    draw(s, 'a', 'efficient_carrying');
    expect(actErr(s, 'a', { type: 'pick', option: 'main' })).toBe('err.cantAfford');
    set(s, 'a', { wisdom: 30 });
    s = pick(s, 'a');
    expect(stats(s, 'a')).toMatchObject({ wisdom: 30, fish: 15 });
    expect(slotCapacity(P(s, 'a'), 'Weapon')).toBe(2);
  });

  it('on-purchase effects: Meowjito, Daring Medium/Large (double), Calm Medium/Large', () => {
    let s = newGame();
    set(s, 'a', { fish: 100, bravery: 5 });
    for (const [id, exp] of [['meowjito', { bravery: 11 }], ['daring_medium', { bravery: 15 }], ['daring_large', { bravery: 30 }],
      ['calm_medium', { wisdom: 3 }], ['calm_large', { wisdom: 10 }]] as const) {
      s.players.forEach((p) => { p.picked = false; });
      draw(s, 'a', id);
      s = pick(s, 'a');
      expect(stats(s, 'a'), id).toMatchObject(exp);
    }
  });

  it('Mythical Fairy Wings: draw 3 Victory cards, then discard any 2', () => {
    let s = newGame();
    set(s, 'a', { fish: 30 });
    const old = giveVictory(s, 'a', 'hoarder');
    stackVictory(s, 'sage', 'goose', 'villain');
    draw(s, 'a', 'mythical_fairy_wings');
    s = pick(s, 'a');
    expect(P(s, 'a').fish).toBe(5);
    const d = dec(s, 'a') as Extract<Decision, { type: 'chooseVictory' }>;
    expect(d).toMatchObject({ reason: 'discard', count: 2 });
    expect(d.options.map(def).sort()).toEqual(['goose', 'hoarder', 'sage', 'villain']);
    const sage = d.options.find((u) => def(u) === 'sage')!;
    s = answer(s, 'a', [old, sage]);
    expect(P(s, 'a').victory.map(def).sort()).toEqual(['goose', 'villain']);
    // discarded Victory cards go back into the Victory deck
    expect(s.victoryDeck).toContain(old);
    expect(s.victoryDeck).toContain(sage);
    expect(s.victoryDiscard).toEqual([]);
  });

  it('Saintly Crown: draw then discard a Victory card (may discard an old one)', () => {
    for (const id of ['saintly_crown']) {
      let s = newGame();
      set(s, 'a', { fish: 30 });
      const old = giveVictory(s, 'a', 'hoarder');
      stackVictory(s, 'sage');
      draw(s, 'a', id);
      s = pick(s, 'a');
      const d = dec(s, 'a') as Extract<Decision, { type: 'chooseVictory' }>;
      expect(d).toMatchObject({ reason: 'discard', count: 1 });
      expect(d.options.map(def).sort()).toEqual(['hoarder', 'sage']);
      s = answer(s, 'a', [old]);
      expect(P(s, 'a').victory.map(def)).toEqual(['sage']);
      expect(s.victoryDeck).toContain(old);
    }
  });
});

describe('items: "when you buy" collars', () => {
  const cases: [string, string, Partial<ReturnType<typeof stats>>][] = [
    ['explorer_collar', 'cowboy_hat', { vp: 2 }],
    ['peaceful_collar', 'calm_small', { wisdom: 5 }],
    ['molten_collar', 'peashooter', { vp: 4 }],
    ['frigid_collar', 'mittens', { vp: 4 }],
  ];
  for (const [collar, buy, exp] of cases) {
    it(`${collar} triggers on ${buy}, but not on unrelated items or on itself`, () => {
      let s = newGame();
      give(s, 'a', collar);
      draw(s, 'a', buy);
      s = pick(s, 'a');
      expect(stats(s, 'a')).toMatchObject(exp);
      // unrelated item: no trigger
      const before = stats(s, 'a');
      s.players.forEach((p) => { p.picked = false; });
      draw(s, 'a', 'aquatic_small');
      s = pick(s, 'a');
      expect({ ...stats(s, 'a'), fish: 0 }).toEqual({ ...before, fish: 0 });
      // buying the collar itself doesn't trigger it
      let t = newGame();
      draw(t, 'a', collar);
      t = pick(t, 'a');
      expect(stats(t, 'a')).toMatchObject({ bravery: 0, wisdom: 0, vp: 0 });
    });
  }

  it('a collar that is replaced by the purchase does not trigger (ruling 2.8 order)', () => {
    let s = newGame();
    give(s, 'a', 'peaceful_collar');
    draw(s, 'a', 'viking_helmet'); // Armor + Calm: replaces the Peaceful Collar
    s = pick(s, 'a');
    expect(P(s, 'a').wisdom).toBe(0);
    expect(P(s, 'a').items.map(def)).toEqual(['viking_helmet']);
  });

  it('Explorer Collar + Towel on purchase: both apply; Ascension Blade gives 3 Wisdom per VP gain', () => {
    let s = newGame();
    const [collar, blade] = give(s, 'a', 'explorer_collar', 'ascension_blade');
    draw(s, 'a', 'towel');
    s = pick(s, 'a');
    expect(stats(s, 'a')).toMatchObject({ bravery: 0, vp: 5 + 2, wisdom: 3 + 3, fish: 15 - 10 + 4 });
    // running totals shown on the cards
    expect(s.stats[collar]).toMatchObject({ vp: 2, fish: 4, triggers: 1 });
    expect(s.stats[blade]).toMatchObject({ wisdom: 6, triggers: 2 });
  });

  it('Molten Collar + Ascension Blade: 4 VP and 3 Wisdom', () => {
    let s = newGame();
    give(s, 'a', 'molten_collar', 'ascension_blade');
    draw(s, 'a', 'burning_ember');
    s = pick(s, 'a');
    expect(stats(s, 'a')).toMatchObject({ vp: 4, wisdom: 3 });
  });

  it('Exotic Collar: +2 VP per Exotic item at the end (itself included); books / aquatic flat VP', () => {
    const s = newGame();
    give(s, 'a', 'exotic_collar', 'aquatic_small', 'aquatic_medium', 'aquatic_large', 'the_great_catsby');
    // Exotic: collar, small, medium = 3 x 2 = 6 ; medium +1, large +2, book +1
    expect(itemEndGameVp(P(s, 'a'))).toBe(6 + 1 + 2 + 1);
  });
});

describe('items: dice', () => {
  it('Space Stock pays per die of 4+, per copy; Stock Ticker adds +2 to each payout', () => {
    let s = newGame();
    give(s, 'a', 'space_stock', 'space_stock', 'stock_ticker');
    draw(s, 'a', 'epiphany'); // wisdom < 10: roll 2 dice
    s = pick(s, 'a');
    queueDice(4, 3);
    s = roll(s, 'a');
    expect(stats(s, 'a')).toMatchObject({ wisdom: 7, fish: 15 + 2 * (2 + 2) });
  });

  it('Space Stock without Stock Ticker: +2', () => {
    let s = newGame();
    give(s, 'a', 'space_stock');
    draw(s, 'a', 'epiphany');
    set(s, 'a', { wisdom: 10 });
    s = pick(s, 'a');
    queueDice(6);
    s = roll(s, 'a');
    expect(stats(s, 'a')).toMatchObject({ wisdom: 16, fish: 17 });
  });

  it('Thinking Cap: roll 2, keep the higher', () => {
    let s = newGame();
    give(s, 'a', 'thinking_cap');
    draw(s, 'a', 'fight_the_grogs');
    s = pick(s, 'a');
    queueDice(1, 5);
    s = roll(s, 'a');
    expect(P(s, 'a').fish).toBe(20);
    expect(s.fx.filter((f) => f.type === 'dice').at(-1)).toMatchObject({ values: [5] });
  });

  it('Mythical Staff: every die shows the chosen number (overrides Thinking Cap); changeable any time', () => {
    let s = newGame();
    give(s, 'a', 'mythical_staff', 'thinking_cap');
    expect(actErr(s, 'a', { type: 'setStaff', value: 7 })).toBe('err.badAnswer');
    s = act(s, 'a', { type: 'setStaff', value: 2 });
    draw(s, 'a', 'fight_the_grogs');
    s = pick(s, 'a');
    s = act(s, 'a', { type: 'setStaff', value: 3 }); // changed while the Roll prompt waits
    s = roll(s, 'a'); // no die consumed
    expect(P(s, 'a').fish).toBe(20);
  });

  it('Takoyaki: usable at a Roll prompt; fixes the next single die (overrides the Staff for one die)', () => {
    let s = newGame();
    const [tako] = give(s, 'a', 'takoyaki', 'mythical_staff');
    s = act(s, 'a', { type: 'setStaff', value: 2 });
    draw(s, 'a', 'epiphany');
    s = pick(s, 'a');
    expect(canActivate(s, 'a', tako)).toBe(true);
    s = activate(s, 'a', tako);
    expect(dec(s, 'a')).toMatchObject({ type: 'chooseNumber', min: 1, max: 6 });
    expect(actErr(s, 'a', { type: 'answer', value: 7 })).toBe('err.badAnswer');
    expect(actErr(s, 'a', { type: 'answer', value: 2.5 })).toBe('err.badAnswer');
    s = answer(s, 'a', 6);
    expect(P(s, 'a').items.map(def)).toEqual(['mythical_staff']);
    s = roll(s, 'a'); // [6 (Takoyaki), 2 (Staff)]
    expect(P(s, 'a').wisdom).toBe(8);
    expect(P(s, 'a').nextRoll).toBeNull();
  });

  it('Takoyaki can be used before picking, and in the Final call', () => {
    const s = newGame();
    const tako = give1(s, 'a', 'takoyaki');
    expect(canActivate(s, 'a', tako)).toBe(true);
    s.phase = 'midVictory';
    expect(canActivate(s, 'a', tako)).toBe(false);
    s.phase = 'final';
    expect(canActivate(s, 'a', tako)).toBe(true);
  });
});

describe('items: battle triggers', () => {
  it('Hero Blade: +2 VP on a win; nothing on a loss', () => {
    let s = newGame();
    give(s, 'a', 'hero_blade');
    draw(s, 'a', 'fight_the_grogs');
    s = pick(s, 'a');
    queueDice(3);
    s = roll(s, 'a');
    expect(stats(s, 'a')).toMatchObject({ vp: 2, fish: 20, bravery: 1 });
    let t = newGame();
    give(t, 'a', 'hero_blade');
    draw(t, 'a', 'fight_the_grogs');
    t = pick(t, 'a');
    queueDice(2);
    t = roll(t, 'a');
    expect(stats(t, 'a')).toMatchObject({ vp: 0, fish: 15, bravery: 1 });
  });

  it('Hero Blade + Ascension Blade: +2 VP and +3 Wisdom per win', () => {
    let s = newGame();
    give(s, 'a', 'hero_blade', 'the_tower', 'ascension_blade');
    draw(s, 'a', 'fight_the_grogs');
    s = pick(s, 'a');
    queueDice(5);
    s = roll(s, 'a');
    expect(stats(s, 'a')).toMatchObject({ vp: 2, wisdom: 3 });
  });

  it('Ritual Dagger: +6 VP and discard an item (your choice) when you win', () => {
    let s = newGame();
    const [, beanie] = give(s, 'a', 'ritual_dagger', 'beanie');
    draw(s, 'a', 'fight_the_grogs');
    s = pick(s, 'a');
    queueDice(6);
    s = roll(s, 'a');
    expect(dec(s, 'a')).toMatchObject({ type: 'chooseOwnItem', reason: 'discard' });
    s = answer(s, 'a', beanie);
    expect(stats(s, 'a')).toMatchObject({ vp: 6, fish: 20 });
    expect(P(s, 'a').items.map(def)).toEqual(['ritual_dagger']);
  });

  it('The Art of War: +1 Wisdom when you battle, +2 more when you win', () => {
    let s = newGame();
    give(s, 'a', 'the_art_of_war');
    draw(s, 'a', 'fight_the_grogs');
    s = pick(s, 'a');
    queueDice(4);
    s = roll(s, 'a');
    expect(P(s, 'a').wisdom).toBe(3);
    let t = newGame();
    give(t, 'a', 'the_art_of_war');
    draw(t, 'a', 'fight_the_grogs');
    t = pick(t, 'a');
    queueDice(1);
    t = roll(t, 'a');
    expect(P(t, 'a').wisdom).toBe(1);
  });

  it('Brass Knuckles: +2 Bravery whenever you battle (also when challenged to a Spar)', () => {
    let s = newGame();
    give(s, 'a', 'brass_knuckles');
    draw(s, 'a', 'battlefield_a');
    s = pick(s, 'a');
    queueDice(1);
    s = roll(s, 'a');
    expect(stats(s, 'a')).toMatchObject({ bravery: 2, fish: 16 });
    // defender
    let t = newGame();
    give(t, 'b', 'brass_knuckles');
    draw(t, 'a', 'spar_fish');
    t = pick(t, 'a');
    t = answer(t, 'a', 'b');
    queueDice(6, 1);
    t = roll(t, 'a');
    expect(P(t, 'b').bravery).toBe(2);
  });

  it('Wise Pen: +3 Wisdom when you skip a battle (OR option)', () => {
    let s = newGame();
    give(s, 'a', 'wise_pen');
    draw(s, 'a', 'fight_the_grogs');
    s = pick(s, 'a', 'or');
    expect(stats(s, 'a')).toMatchObject({ wisdom: 3, fish: 17 });
    // OR on an event is not skipping a battle
    let t = newGame();
    give(t, 'a', 'wise_pen');
    draw(t, 'a', 'gambit');
    t = pick(t, 'a', 'or');
    expect(P(t, 'a').wisdom).toBe(0);
  });

  it('Consolation Cloak: +5 Fish on a failed Grog roll', () => {
    let s = newGame();
    give(s, 'a', 'consolation_cloak');
    draw(s, 'a', 'grog_battle');
    s = pick(s, 'a');
    queueDice(2);
    s = roll(s, 'a');
    expect(P(s, 'a').fish).toBe(20);
  });

  it('Consolation Cloak: penalty Battlefield on 2+ counts as failing; a 1 does not', () => {
    let s = newGame();
    give(s, 'a', 'consolation_cloak');
    set(s, 'a', { bravery: 10, wisdom: 10 });
    draw(s, 'a', 'battlefield_e');
    s = pick(s, 'a');
    queueDice(2);
    s = roll(s, 'a');
    expect(dec(s, 'a')?.type).toBe('choose');
    s = answer(s, 'a', 1); // -4 Bravery
    expect(stats(s, 'a')).toMatchObject({ fish: 15 + 7 + 5, bravery: 6, wisdom: 10 });
    let t = newGame();
    give(t, 'a', 'consolation_cloak');
    draw(t, 'a', 'battlefield_e');
    t = pick(t, 'a');
    queueDice(1);
    t = roll(t, 'a');
    expect(P(t, 'a').fish).toBe(22);
    expect(idle(t, 'a')).toBe(true);
  });

  it('Consolation Cloak: losing a Spar counts; rolls without a requirement never fail', () => {
    let s = newGame();
    give(s, 'a', 'consolation_cloak');
    draw(s, 'a', 'spar_bravery');
    s = pick(s, 'a');
    s = answer(s, 'a', 'b');
    queueDice(2, 5);
    s = roll(s, 'a');
    expect(P(s, 'a').fish).toBe(20);
    expect(P(s, 'b').bravery).toBe(4);
    let t = newGame();
    give(t, 'a', 'consolation_cloak');
    draw(t, 'a', 'epiphany');
    t = pick(t, 'a');
    queueDice(1, 1);
    t = roll(t, 'a');
    expect(P(t, 'a').fish).toBe(15);
  });

  it('Fishy Spear: Grog battles are won even on a 1; the dice are still rolled (dice items trigger)', () => {
    let s = newGame();
    give(s, 'a', 'fishy_spear', 'space_stock');
    set(s, 'a', { bravery: 9 });
    draw(s, 'a', 'beat_up_some_grogs');
    s = pick(s, 'a');
    expect(dec(s, 'a')).toMatchObject({ type: 'roll' });
    queueDice(1);
    s = roll(s, 'a');
    expect(idle(s, 'a')).toBe(true);
    expect(stats(s, 'a')).toMatchObject({ bravery: 12, vp: 1, fish: 15 });
    // a high roll pays Space Stock
    let t = newGame();
    give(t, 'a', 'fishy_spear', 'space_stock');
    draw(t, 'a', 'beat_up_some_grogs');
    t = pick(t, 'a');
    queueDice(5);
    t = roll(t, 'a');
    expect(stats(t, 'a')).toMatchObject({ bravery: 3, fish: 17 });
  });

  it('Fishy Spear does not help on Battlefields', () => {
    let s = newGame();
    give(s, 'a', 'fishy_spear');
    draw(s, 'a', 'battlefield_b');
    s = pick(s, 'a');
    queueDice(1);
    s = roll(s, 'a');
    expect(P(s, 'a').fish).toBe(17);
  });

  it('Fishing Grod: +3 Fish whenever you battle Grogs, even when you lose; not on other battles', () => {
    let s = newGame();
    give(s, 'a', 'fishing_grod');
    draw(s, 'a', 'grog_hearing');
    s = pick(s, 'a');
    queueDice(1);
    s = roll(s, 'a');
    expect(P(s, 'a').fish).toBe(18);
    let t = newGame();
    give(t, 'a', 'fishing_grod');
    draw(t, 'a', 'battlefield_a');
    t = pick(t, 'a');
    queueDice(1);
    t = roll(t, 'a');
    expect(P(t, 'a').fish).toBe(16);
    // skipping a Grog battle is not battling
    let u = newGame();
    give(u, 'a', 'fishing_grod');
    draw(u, 'a', 'grog_hearing');
    u = pick(u, 'a', 'or');
    expect(P(u, 'a').fish).toBe(17);
  });

  it('Catnip Ball: always wins Spars without dice (attacker or defender)', () => {
    let s = newGame();
    give(s, 'a', 'catnip_ball');
    draw(s, 'a', 'spar_fish');
    s = pick(s, 'a');
    s = answer(s, 'a', 'b');
    s = roll(s, 'a');
    expect(P(s, 'a').fish).toBe(19);
    let t = newGame();
    give(t, 'b', 'catnip_ball', 'hero_blade');
    give(t, 'a', 'consolation_cloak');
    draw(t, 'a', 'spar_fish');
    t = pick(t, 'a');
    t = answer(t, 'a', 'b');
    t = roll(t, 'a');
    // (give() bypasses slot limits.) b wins: +4 Fish, Hero Blade +2 VP; a loses: Cloak +5
    expect(stats(t, 'b')).toMatchObject({ fish: 19, vp: 2 });
    expect(P(t, 'a').fish).toBe(20);
  });

  it('Catnip Ball: when both players have it, they roll', () => {
    let s = newGame();
    give(s, 'a', 'catnip_ball');
    // only one Catnip Ball exists: fake a second copy on b by sharing the def via a second instance id
    P(s, 'b').items.push('catnip_ball#1');
    draw(s, 'a', 'verbal_spar');
    s = pick(s, 'a');
    s = answer(s, 'a', 'b');
    queueDice(2, 5);
    s = roll(s, 'a');
    expect(P(s, 'b').wisdom).toBe(3);
    expect(P(s, 'a').wisdom).toBe(0);
  });

  it('Viking Helmet: losses of Bravery/Wisdom become gains (Catnip OR, penalty Battlefield)', () => {
    let s = newGame();
    give(s, 'a', 'viking_helmet');
    draw(s, 'a', 'catnip_ball');
    s = pick(s, 'a', 'or');
    expect(stats(s, 'a')).toMatchObject({ wisdom: 1, fish: 20 });
    let t = newGame();
    give(t, 'a', 'viking_helmet');
    draw(t, 'a', 'battlefield_e');
    t = pick(t, 'a');
    queueDice(4);
    t = roll(t, 'a');
    t = answer(t, 'a', 1); // "-4 Bravery"
    expect(stats(t, 'a')).toMatchObject({ bravery: 4, fish: 22 });
  });
});

/* ═════════════════════════ 4. Tarot ═════════════════════════ */

describe('Tarot activations', () => {
  /** Activate a Tarot card that a owns; returns the new state. */
  function use(s: GameState, id: string): GameState {
    const u = P(s, 'a').items.find((x) => def(x) === id) ?? give1(s, 'a', id);
    expect(canActivate(s, 'a', u)).toBe(true);
    s = activate(s, 'a', u);
    expect(P(s, 'a').items).not.toContain(u);
    expect(s.discard).toContain(u);
    return s;
  }

  it('The Stars: +10 Bravery and +10 Wisdom', () => {
    const s = use(newGame(), 'the_stars');
    expect(stats(s, 'a')).toMatchObject({ bravery: 10, wisdom: 10 });
  });
  it('The Hierophant: double Wisdom', () => {
    const s0 = newGame();
    set(s0, 'a', { wisdom: 13 });
    expect(P(use(s0, 'the_hierophant'), 'a').wisdom).toBe(26);
  });
  it('Strength: double Bravery', () => {
    const s0 = newGame();
    set(s0, 'a', { bravery: 7 });
    expect(P(use(s0, 'strength'), 'a').bravery).toBe(14);
  });
  it('The Hermit: double Fish', () => {
    expect(P(use(newGame(), 'the_hermit'), 'a').fish).toBe(30);
  });
  it('The Emperor: +10 VP (+3 Wisdom with Ascension Blade)', () => {
    expect(P(use(newGame(), 'the_emperor'), 'a').vp).toBe(10);
    const s0 = newGame();
    give(s0, 'a', 'ascension_blade');
    expect(stats(use(s0, 'the_emperor'), 'a')).toMatchObject({ vp: 10, wisdom: 3 });
  });
  it('The Empress: draw 2 Victory cards, then discard any 2', () => {
    const s0 = newGame();
    const old = giveVictory(s0, 'a', 'coward');
    stackVictory(s0, 'goose', 'sage');
    let s = use(s0, 'the_empress');
    const d = dec(s, 'a') as Extract<Decision, { type: 'chooseVictory' }>;
    expect(d).toMatchObject({ type: 'chooseVictory', reason: 'discard', count: 2 });
    expect(d.options.map(def).sort()).toEqual(['coward', 'goose', 'sage']);
    expect(actErr(s, 'a', { type: 'answer', value: [old] })).toBe('err.badAnswer');
    s = answer(s, 'a', [old, d.options.find((u) => def(u) === 'sage')]);
    expect(P(s, 'a').victory.map(def)).toEqual(['goose']);
  });
  it('The Chariot: sets up a free item', () => {
    expect(P(use(newGame(), 'the_chariot'), 'a').nextItemFree).toBe(1);
  });
  it('Wheel of Fortune: rolls 10 dice; each triggers dice items; nothing else', () => {
    const s0 = newGame();
    give(s0, 'a', 'space_stock');
    let s = use(s0, 'wheel_of_fortune');
    queueDice(1, 2, 3, 4, 5, 6, 1, 1, 4, 1);
    s = roll(s, 'a');
    expect(stats(s, 'a')).toEqual({ fish: 15 + 4 * 2, bravery: 0, wisdom: 0, vp: 0 });
  });
  it('The Moon: view an opponent\'s Victory cards', () => {
    const s0 = newGame(3);
    giveVictory(s0, 'c', 'goose');
    let s = use(s0, 'the_moon');
    expect(dec(s, 'a')).toMatchObject({ type: 'chooseOpponent', options: ['b', 'c'] });
    s = answer(s, 'a', 'c');
    expect(dec(s, 'a')).toMatchObject({ type: 'viewVictory', target: 'c', cards: [P(s, 'c').victory[0]] });
    s = answer(s, 'a', null);
    expect(idle(s, 'a')).toBe(true);
  });
  it('Death: discard an opponent\'s item (your choice); needs a target', () => {
    const s0 = newGame(3);
    const d = give1(s0, 'a', 'death');
    expect(canActivate(s0, 'a', d)).toBe(false);
    const beanie = give1(s0, 'c', 'beanie');
    give(s0, 'b', 'mittens');
    let s = use(s0, 'death');
    expect((dec(s, 'a') as Extract<Decision, { type: 'chooseOpponentItem' }>).options).toHaveLength(2);
    s = answer(s, 'a', beanie);
    expect(P(s, 'c').items).toEqual([]);
    expect(P(s, 'b').items).toHaveLength(1);
  });
  it('The Magician: take an opponent\'s item, then give them one of your other items', () => {
    const s0 = newGame();
    const [, beanie] = give(s0, 'a', 'the_magician', 'beanie');
    const mitt = give1(s0, 'b', 'mittens');
    let s = use(s0, 'the_magician');
    s = answer(s, 'a', mitt);
    const d = dec(s, 'a') as Extract<Decision, { type: 'chooseOwnItem' }>;
    expect(d.options).toEqual([beanie]); // not the item just taken
    s = answer(s, 'a', beanie);
    expect(P(s, 'a').items).toEqual([mitt]);
    expect(P(s, 'b').items).toEqual([beanie]);
  });
  it('The Magician with nothing else to give just takes', () => {
    const s0 = newGame();
    const mitt = give1(s0, 'b', 'mittens');
    let s = use(s0, 'the_magician');
    s = answer(s, 'a', mitt);
    expect(P(s, 'a').items).toEqual([mitt]);
    expect(P(s, 'b').items).toEqual([]);
  });
  it('The Magician: a stolen Weapon over the limit makes the thief discard one', () => {
    const s0 = newGame();
    const [, pen] = give(s0, 'a', 'the_magician', 'wise_pen', 'beanie');
    const spear = give1(s0, 'b', 'fishy_spear');
    let s = use(s0, 'the_magician');
    s = answer(s, 'a', spear);
    s = answer(s, 'a', P(s, 'a').items.find((u) => def(u) === 'beanie'));
    // only the old weapon can go
    expect(P(s, 'a').items.sort()).toEqual([spear].sort());
    expect(s.discard).toContain(pen);
  });
  it('The Hanged Man, The Tower, The Fool and The Devil cannot be activated', () => {
    const s = newGame();
    for (const id of ['the_hanged_man', 'the_tower', 'the_fool', 'the_devil']) expect(canActivate(s, 'a', give1(s, 'a', id)), id).toBe(false);
  });
  it('Temperance: 3 Fish per item held after discarding it (max 50)', () => {
    const s0 = newGame();
    give(s0, 'a', 'beanie', 'mittens', 'lasso');
    expect(P(use(s0, 'temperance'), 'a').fish).toBe(24);
    const s1 = newGame();
    for (let i = 0; i < 30; i++) P(s1, 'a').items.push(`beanie#${i + 1}`);
    expect(P(use(s1, 'temperance'), 'a').fish).toBe(65);
  });
  it('The Sun: discard it and another item to draw a Victory card; needs another item', () => {
    const s0 = newGame();
    const sun = give1(s0, 'a', 'the_sun');
    expect(canActivate(s0, 'a', sun)).toBe(false);
    give(s0, 'a', 'beanie');
    stackVictory(s0, 'hoarder');
    const s = use(s0, 'the_sun');
    expect(P(s, 'a').items).toEqual([]);
    expect(P(s, 'a').victory.map(def)).toEqual(['hoarder']);
  });
  it('The High Priestess: take up to 10 Fish from each opponent', () => {
    const s0 = newGame(3);
    set(s0, 'b', { fish: 7 });
    const s = use(s0, 'the_high_priestess');
    expect([P(s, 'a').fish, P(s, 'b').fish, P(s, 'c').fish]).toEqual([32, 0, 5]);
  });
  it('The World: 1 Victory card per full 30 Wisdom, max 3', () => {
    for (const [w, n] of [[29, 0], [65, 2], [200, 3]]) {
      const s0 = newGame();
      set(s0, 'a', { wisdom: w });
      expect(P(use(s0, 'the_world'), 'a').victory, String(w)).toHaveLength(n);
    }
  });
  it('Justice: set your Bravery to an opponent\'s (up or down); with Viking Helmet a drop becomes a gain', () => {
    const s0 = newGame(3);
    set(s0, 'a', { bravery: 10 });
    set(s0, 'b', { bravery: 2 });
    set(s0, 'c', { bravery: 30 });
    let s = use(structuredClone(s0), 'justice');
    s = answer(s, 'a', 'b');
    expect(P(s, 'a').bravery).toBe(2);
    s = use(structuredClone(s0), 'justice');
    s = answer(s, 'a', 'c');
    expect(P(s, 'a').bravery).toBe(30);
    const s1 = structuredClone(s0);
    give(s1, 'a', 'viking_helmet');
    s = use(s1, 'justice');
    s = answer(s, 'a', 'b');
    expect(P(s, 'a').bravery).toBe(18);
  });
  it('Judgement: Event cards are not counted among the 5 most recent discards', () => {
    const s0 = newGame();
    const j = give1(s0, 'a', 'judgement');
    const large = take(s0, 'calm_large');
    s0.discard = [large, ...['verbal_spar', 'verbal_spar', 'spar_fish', 'spar_fish', 'kingmaker', 'epiphany'].map((id) => take(s0, id))];
    expect(canActivate(s0, 'a', j)).toBe(true); // 7th most recent card, but 5th not counting Events
    const s = use(s0, 'judgement');
    expect(dec(s, 'a')).toEqual({ type: 'chooseDiscardPile', options: [large] });
  });
  it('Judgement: take an item among the 5 most recent discards (not itself); not a purchase', () => {
    const s0 = newGame();
    give(s0, 'a', 'peaceful_collar');
    const j = give1(s0, 'a', 'judgement');
    s0.discard = [take(s0, 'calm_large'), ...['verbal_spar', 'verbal_spar', 'spar_fish', 'spar_fish', 'fight_the_grogs', 'kingmaker'].map((id) => take(s0, id))];
    expect(canActivate(s0, 'a', j)).toBe(false); // the item is 6th most recent (Kingmaker doesn't count)
    const mitt = take(s0, 'mittens');
    s0.discard.splice(2, 0, mitt); // now 5th most recent
    expect(canActivate(s0, 'a', j)).toBe(true);
    let s = use(s0, 'judgement');
    expect(dec(s, 'a')).toEqual({ type: 'chooseDiscardPile', options: [mitt] });
    s = answer(s, 'a', mitt);
    expect(P(s, 'a').items.map(def).sort()).toEqual(['mittens', 'peaceful_collar']);
    expect(P(s, 'a').wisdom).toBe(0); // Peaceful Collar: not a purchase
    expect(s.discard).not.toContain(mitt);
  });
  it('The Lovers: you and a chosen player both get the average of your Fish (odd Fish to you)', () => {
    const s0 = newGame(3);
    set(s0, 'a', { fish: 4 });
    set(s0, 'c', { fish: 31 });
    let s = use(s0, 'the_lovers');
    expect(dec(s, 'a')).toMatchObject({ type: 'chooseOpponent', options: ['b', 'c'] });
    s = answer(s, 'a', 'c');
    expect([P(s, 'a').fish, P(s, 'b').fish, P(s, 'c').fish]).toEqual([18, 15, 17]);
    // it can lower your Fish too
    set(s0, 'a', { fish: 40 });
    s = answer(use(s0, 'the_lovers'), 'a', 'b');
    expect([P(s, 'a').fish, P(s, 'b').fish]).toEqual([28, 27]);
  });
});

/* ═════════════════════════ 5. Events ═════════════════════════ */

describe('Events', () => {
  /** Draw an event for a with the given stats and pick the main option. */
  function ev(id: string, v: Partial<ReturnType<typeof stats>>, n = 2, setup?: (s: GameState) => void): GameState {
    const s = newGame(n);
    set(s, 'a', v);
    setup?.(s);
    draw(s, 'a', id);
    return pick(s, 'a');
  }

  it('Extreme Circumstances: +1/+1, then 10 VP at 25+ Wisdom AND 50+ Bravery', () => {
    expect(stats(ev('extreme_circumstances', { bravery: 49, wisdom: 24 }), 'a')).toMatchObject({ bravery: 50, wisdom: 25, vp: 10 });
    expect(stats(ev('extreme_circumstances', { bravery: 48, wisdom: 24 }), 'a')).toMatchObject({ vp: 0 });
    expect(stats(ev('extreme_circumstances', { bravery: 49, wisdom: 23 }), 'a')).toMatchObject({ vp: 0 });
  });
  it('Mind Shuffle: Bravery checks on Events use max(Bravery, Wisdom); nothing spent', () => {
    const s = ev('extreme_circumstances', { bravery: 0, wisdom: 60 }, 2, (t) => give(t, 'a', 'mind_shuffle'));
    expect(stats(s, 'a')).toMatchObject({ bravery: 1, wisdom: 61, vp: 10 });
  });
  it('Read the Stars: +1 Wisdom, then draw & discard a Victory card at 25+', () => {
    let s = ev('read_the_stars', { wisdom: 24 }, 2, (t) => stackVictory(t, 'sage'));
    expect(dec(s, 'a')).toMatchObject({ type: 'chooseVictory', reason: 'discard', count: 1 });
    s = answer(s, 'a', P(s, 'a').victory);
    expect(P(s, 'a').victory).toEqual([]);
    expect(idle(ev('read_the_stars', { wisdom: 23 }), 'a')).toBe(true);
  });
  it('Scribe for the Future: Fish = Wisdom (max 20), or roll a die', () => {
    let s = ev('scribe_for_the_future', { wisdom: 30 });
    s = answer(s, 'a', 0);
    expect(P(s, 'a').fish).toBe(35);
    s = ev('scribe_for_the_future', { wisdom: 30 });
    s = answer(s, 'a', 1);
    queueDice(4);
    s = roll(s, 'a');
    expect(P(s, 'a').fish).toBe(19);
  });
  it('Supreme Barter: must discard an item, then 10 Fish or half Wisdom (max 40)', () => {
    let s = ev('supreme_barter', { wisdom: 90 }, 2, (t) => give(t, 'a', 'beanie'));
    expect(P(s, 'a').items).toEqual([]);
    s = answer(s, 'a', 1);
    expect(P(s, 'a').fish).toBe(55);
    s = ev('supreme_barter', { wisdom: 33 });
    s = answer(s, 'a', 1);
    expect(P(s, 'a').fish).toBe(31);
    s = ev('supreme_barter', { wisdom: 33 });
    s = answer(s, 'a', 0);
    expect(P(s, 'a').fish).toBe(25);
  });
  it('Starcaller: +1 Wisdom, draw a Victory card at 35+', () => {
    expect(P(ev('starcaller', { wisdom: 34 }), 'a').victory).toHaveLength(1);
    expect(P(ev('starcaller', { wisdom: 33 }), 'a').victory).toHaveLength(0);
  });
  it('Darkstar: +1 Wisdom, discard an opponent\'s item at 45+', () => {
    let s = ev('darkstar', { wisdom: 44 }, 2, (t) => give(t, 'b', 'beanie'));
    s = answer(s, 'a', P(s, 'b').items[0]);
    expect(P(s, 'b').items).toEqual([]);
    expect(idle(ev('darkstar', { wisdom: 43 }, 2, (t) => give(t, 'b', 'beanie')), 'a')).toBe(true);
  });
  it('Master Tactician: +1 Wisdom, then Bravery += Wisdom (max 40)', () => {
    expect(stats(ev('master_tactician', { wisdom: 9 }), 'a')).toMatchObject({ wisdom: 10, bravery: 10 });
    expect(stats(ev('master_tactician', { wisdom: 50, bravery: 5 }), 'a')).toMatchObject({ bravery: 45 });
  });
  it('Kingmaker: +1 Wisdom; at 20+ you get 6 VP and a chosen player 3 VP', () => {
    let s = ev('kingmaker', { wisdom: 19 }, 3);
    expect(dec(s, 'a')).toMatchObject({ type: 'chooseOpponent', options: ['b', 'c'] });
    s = answer(s, 'a', 'c');
    expect([P(s, 'a').vp, P(s, 'b').vp, P(s, 'c').vp]).toEqual([6, 0, 3]);
    s = ev('kingmaker', { wisdom: 19 }, 2, (t) => give(t, 'b', 'ascension_blade'));
    expect([P(s, 'a').vp, P(s, 'b').vp, P(s, 'b').wisdom]).toEqual([6, 3, 3]);
    expect(P(ev('kingmaker', { wisdom: 18 }), 'a').vp).toBe(0);
  });
  it('Resource Conversion: at 20+ Wisdom discard an item for 10 VP; no item, no VP', () => {
    const s = ev('resource_conversion', { wisdom: 19 }, 2, (t) => give(t, 'a', 'beanie'));
    expect(stats(s, 'a')).toMatchObject({ vp: 10 });
    expect(P(s, 'a').items).toEqual([]);
    expect(P(ev('resource_conversion', { wisdom: 19 }), 'a').vp).toBe(0);
  });
  it('Epiphany: under 10 Wisdom roll 2 dice, otherwise 1; add to Wisdom', () => {
    let s = ev('epiphany', { wisdom: 9 });
    queueDice(3, 4);
    s = roll(s, 'a');
    expect(P(s, 'a').wisdom).toBe(16);
    s = ev('epiphany', { wisdom: 10 });
    queueDice(3);
    s = roll(s, 'a');
    expect(P(s, 'a').wisdom).toBe(13);
  });
  it('College Kid: +1, then +5 at 15+', () => {
    expect(P(ev('college_kid', { wisdom: 14 }), 'a').wisdom).toBe(20);
    expect(P(ev('college_kid', { wisdom: 13 }), 'a').wisdom).toBe(14);
  });
  it('Gambit: +1, at 30+: +20 VP and -10 Wisdom; Viking Helmet makes it +10', () => {
    expect(stats(ev('gambit', { wisdom: 29 }), 'a')).toMatchObject({ vp: 20, wisdom: 20 });
    expect(stats(ev('gambit', { wisdom: 29 }, 2, (t) => give(t, 'a', 'viking_helmet')), 'a')).toMatchObject({ vp: 20, wisdom: 40 });
    expect(stats(ev('gambit', { wisdom: 28 }), 'a')).toMatchObject({ vp: 0, wisdom: 29 });
  });
  it('Fearless Fish: +1, at 15+ add Fish to Bravery (Fish kept)', () => {
    expect(stats(ev('fearless_fish', { wisdom: 14, bravery: 3 }), 'a')).toMatchObject({ bravery: 18, fish: 15 });
    expect(stats(ev('fearless_fish', { wisdom: 13 }), 'a')).toMatchObject({ bravery: 0 });
  });
  it('Mentorship: +1, then +5 if under 10 Wisdom', () => {
    expect(P(ev('mentorship', { wisdom: 8 }), 'a').wisdom).toBe(14);
    expect(P(ev('mentorship', { wisdom: 9 }), 'a').wisdom).toBe(10);
  });
  it('Psychic: +1, at 20+ look at another player\'s Victory cards', () => {
    const s = ev('psychic', { wisdom: 19 }, 2, (t) => giveVictory(t, 'b', 'coward'));
    expect(dec(s, 'a')).toMatchObject({ type: 'viewVictory', target: 'b', cards: P(s, 'b').victory });
    expect(idle(ev('psychic', { wisdom: 18 }), 'a')).toBe(true);
  });
  it('OR options of events', () => {
    const cases: [string, Partial<ReturnType<typeof stats>>][] = [
      ['extreme_circumstances', { fish: 19 }], ['scribe_for_the_future', { fish: 18 }], ['kingmaker', { wisdom: 2 }],
      ['college_kid', { bravery: 2 }], ['starcaller', { fish: 18 }],
    ];
    for (const [id, exp] of cases) {
      const s = newGame();
      draw(s, 'a', id);
      expect(stats(pick(s, 'a', 'or'), 'a'), id).toMatchObject(exp);
    }
  });
});

/* ═════════════════════════ 6. Battles ═════════════════════════ */

describe('Battles', () => {
  function battle(id: string, v: Partial<ReturnType<typeof stats>>, roll1: number | null, setup?: (s: GameState) => void): GameState {
    let s = newGame();
    set(s, 'a', v);
    setup?.(s);
    draw(s, 'a', id);
    s = pick(s, 'a');
    if (roll1 !== null) {
      queueDice(roll1);
      s = roll(s, 'a');
    }
    return s;
  }

  it('Fight the Grogs: +1 Bravery; on 3+: +5 Fish and 1 VP per 10 Bravery (max 5), counted after the +1', () => {
    expect(stats(battle('fight_the_grogs', { bravery: 49 }, 3), 'a')).toEqual({ fish: 20, bravery: 50, wisdom: 0, vp: 5 });
    expect(stats(battle('fight_the_grogs', { bravery: 80 }, 6), 'a')).toMatchObject({ vp: 5 });
    expect(stats(battle('fight_the_grogs', { bravery: 49 }, 2), 'a')).toEqual({ fish: 15, bravery: 50, wisdom: 0, vp: 0 });
  });
  for (const id of ['grog_battle', 'beat_up_some_grogs']) {
    it(`${id}: +1 Bravery; on 3+: +2 Bravery then the VP line counts it`, () => {
      expect(stats(battle(id, { bravery: 7 }, 3), 'a')).toMatchObject({ bravery: 10, vp: 1 });
      expect(stats(battle(id, { bravery: 7 }, 1), 'a')).toMatchObject({ bravery: 8, vp: 0 });
    });
  }
  it('Grog "Diplomacy": +1 Wisdom; on 3+: +1 Wisdom, at 25+ (counting both +1) draw & discard', () => {
    let s = battle('grog_diplomacy', { wisdom: 23 }, 3);
    expect(P(s, 'a').wisdom).toBe(25);
    expect(dec(s, 'a')).toMatchObject({ type: 'chooseVictory', reason: 'discard' });
    s = battle('grog_diplomacy', { wisdom: 30 }, 2); // failed roll: no Wisdom check
    expect(P(s, 'a').wisdom).toBe(31);
    expect(idle(s, 'a')).toBe(true);
  });
  for (const id of ['grog_diplomacy_fish', 'grog_reasoning']) {
    it(`${id}: on 3+: +4 Fish; at 25+ draw & discard`, () => {
      const s = battle(id, { wisdom: 24 }, 3);
      expect(stats(s, 'a')).toMatchObject({ fish: 19, wisdom: 25 });
      expect(dec(s, 'a')?.type).toBe('chooseVictory');
      const t = battle(id, { wisdom: 23 }, 3);
      expect(idle(t, 'a')).toBe(true);
    });
  }
  it('Grog "Bartering": on 3+: +2 Fish; at 35+ draw a Victory card', () => {
    const s = battle('grog_bartering', { wisdom: 34 }, 4);
    expect(stats(s, 'a')).toMatchObject({ fish: 17, wisdom: 35 });
    expect(P(s, 'a').victory).toHaveLength(1);
    expect(P(battle('grog_bartering', { wisdom: 33 }, 4), 'a').victory).toHaveLength(0);
  });
  it('Grog "Conversation": on 3+: +1 Wisdom; at 10+ +8 Fish', () => {
    expect(stats(battle('grog_conversation', { wisdom: 8 }, 3), 'a')).toMatchObject({ wisdom: 10, fish: 23 });
    expect(stats(battle('grog_conversation', { wisdom: 7 }, 3), 'a')).toMatchObject({ wisdom: 9, fish: 15 });
  });
  it('Grog "Hearing": on 3+: +3 Fish; at 35+ draw a Victory card', () => {
    const s = battle('grog_hearing', { wisdom: 34 }, 5);
    expect(stats(s, 'a')).toMatchObject({ fish: 18 });
    expect(P(s, 'a').victory).toHaveLength(1);
  });
  it('Grog wisdom check counts The Art of War\'s Wisdom too', () => {
    const s = battle('grog_bartering', { wisdom: 31 }, 3, (t) => give(t, 'a', 'the_art_of_war'));
    expect(P(s, 'a').wisdom).toBe(35);
    expect(P(s, 'a').victory).toHaveLength(1);
  });

  const fields: [string, number, [string, number][]][] = [
    ['battlefield_a', 1, [['bravery', 2], ['wisdom', 1], ['fish', 4]]],
    ['battlefield_b', 2, [['bravery', 2], ['wisdom', 1]]],
    ['battlefield_c', 3, [['bravery', 1], ['wisdom', 1]]],
    ['battlefield_d', 1, [['bravery', 3], ['wisdom', 3], ['fish', 2]]],
  ];
  for (const [id, upFront, opts] of fields) {
    it(`${id}: +${upFront} Fish; on 2+ choose one of ${opts.map(([r, n]) => `+${n} ${r}`).join(' / ')}`, () => {
      opts.forEach(([res, n], i) => {
        let s = battle(id, {}, 2);
        const d = dec(s, 'a') as Extract<Decision, { type: 'choose' }>;
        expect(d.options).toHaveLength(opts.length);
        s = answer(s, 'a', i);
        const exp = { fish: 15 + upFront, bravery: 0, wisdom: 0, vp: 0 } as Record<string, number>;
        exp[res] += n;
        expect(stats(s, 'a')).toEqual(exp);
      });
      const lost = battle(id, {}, 1);
      expect(stats(lost, 'a')).toEqual({ fish: 15 + upFront, bravery: 0, wisdom: 0, vp: 0 });
      expect(idle(lost, 'a')).toBe(true);
    });
  }
  const penalties: [string, number, [string, number][]][] = [
    ['battlefield_e', 7, [['wisdom', -2], ['bravery', -4]]],
    ['battlefield_f', 5, [['wisdom', -1], ['bravery', -2]]],
  ];
  for (const [id, upFront, opts] of penalties) {
    it(`${id}: +${upFront} Fish; a 1 wins, 2+ = choose a penalty`, () => {
      opts.forEach(([res, n], i) => {
        let s = battle(id, { bravery: 10, wisdom: 10 }, 6);
        s = answer(s, 'a', i);
        const exp = { fish: 15 + upFront, bravery: 10, wisdom: 10, vp: 0 } as Record<string, number>;
        exp[res] += n;
        expect(stats(s, 'a')).toEqual(exp);
      });
      const won = battle(id, {}, 1, (t) => give(t, 'a', 'hero_blade'));
      expect(stats(won, 'a')).toMatchObject({ fish: 15 + upFront, vp: 2 });
    });
  }
  for (const [id, extra] of [['battlefield_g', { bravery: 6 }], ['battlefield_h', { wisdom: 4 }]] as const) {
    it(`${id}: +7 Fish and ${JSON.stringify(extra)} up front; 2+ = discard an item; no item = nothing`, () => {
      let s = battle(id, {}, 2, (t) => give(t, 'a', 'beanie', 'mittens'));
      expect(stats(s, 'a')).toMatchObject({ fish: 22, ...extra });
      expect(dec(s, 'a')).toMatchObject({ type: 'chooseOwnItem', reason: 'discard' });
      s = answer(s, 'a', P(s, 'a').items[1]);
      expect(P(s, 'a').items.map(def)).toEqual(['beanie']);
      expect(idle(battle(id, {}, 3), 'a')).toBe(true);
      const won = battle(id, {}, 1, (t) => give(t, 'a', 'beanie'));
      expect(P(won, 'a').items).toHaveLength(1);
    });
  }
  it('battlefield_weapon: +1 Fish; 2+ OR a Weapon: +3 Bravery (dice still rolled)', () => {
    expect(stats(battle('battlefield_weapon', {}, 2), 'a')).toMatchObject({ fish: 16, bravery: 3 });
    expect(stats(battle('battlefield_weapon', {}, 1), 'a')).toMatchObject({ fish: 16, bravery: 0 });
    const w = battle('battlefield_weapon', {}, 1, (t) => give(t, 'a', 'wise_pen', 'consolation_cloak'));
    expect(stats(w, 'a')).toMatchObject({ fish: 16, bravery: 3 }); // won with a Weapon: no Cloak payout
  });
  it('battle OR options', () => {
    const cases: [string, Partial<ReturnType<typeof stats>>][] = [
      ['fight_the_grogs', { fish: 17 }], ['battlefield_a', { fish: 18 }], ['battlefield_b', { wisdom: 2 }],
      ['battlefield_e', { fish: 16 }], ['battlefield_g', { wisdom: 1 }], ['spar_bravery', { wisdom: 1 }],
      ['spar_fish', { wisdom: 2 }], ['verbal_spar', { bravery: 2 }],
    ];
    for (const [id, exp] of cases) {
      const s = newGame();
      draw(s, 'a', id);
      expect(stats(pick(s, 'a', 'or'), 'a'), id).toMatchObject(exp);
    }
  });

  const spars: [string, string, number][] = [['spar_bravery', 'bravery', 4], ['spar_fish', 'fish', 4], ['verbal_spar', 'wisdom', 3]];
  for (const [id, res, n] of spars) {
    it(`${id}: choose an opponent, higher roll wins +${n} ${res}; ties re-rolled; defender can win`, () => {
      let s = newGame(3);
      draw(s, 'a', id);
      s = pick(s, 'a');
      expect(dec(s, 'a')).toMatchObject({ type: 'chooseOpponent', options: ['b', 'c'] });
      expect(actErr(s, 'a', { type: 'answer', value: 'a' })).toBe('err.badAnswer');
      s = answer(s, 'a', 'c');
      queueDice(3, 3, 5, 2); // tie, then a wins
      s = roll(s, 'a');
      expect((P(s, 'a') as unknown as Record<string, number>)[res]).toBe((res === 'fish' ? 15 : 0) + n);
      let t = newGame();
      draw(t, 'a', id);
      t = pick(t, 'a');
      t = answer(t, 'a', 'b');
      queueDice(1, 6);
      t = roll(t, 'a');
      expect((P(t, 'b') as unknown as Record<string, number>)[res]).toBe((res === 'fish' ? 15 : 0) + n);
      expect((P(t, 'a') as unknown as Record<string, number>)[res]).toBe(res === 'fish' ? 15 : 0);
    });
  }
  it('Spar: both players battle (Art of War, Brass Knuckles) and dice items apply to both', () => {
    let s = newGame();
    give(s, 'a', 'the_art_of_war');
    give(s, 'b', 'brass_knuckles', 'space_stock', 'thinking_cap');
    draw(s, 'a', 'spar_bravery');
    s = pick(s, 'a');
    s = answer(s, 'a', 'b');
    queueDice(4, /* b: thinking cap */ 1, 5);
    s = roll(s, 'a');
    expect(stats(s, 'a')).toMatchObject({ wisdom: 1, bravery: 0 });
    expect(stats(s, 'b')).toMatchObject({ bravery: 2 + 4, fish: 17 });
  });
  it('Spar: two Mythical Staffs on the same number = draw; on different numbers the higher wins', () => {
    let s = newGame();
    give(s, 'a', 'mythical_staff');
    P(s, 'b').items.push('mythical_staff#1');
    s = act(s, 'a', { type: 'setStaff', value: 4 });
    s = act(s, 'b', { type: 'setStaff', value: 4 });
    draw(s, 'a', 'spar_fish');
    s = pick(s, 'a');
    s = answer(s, 'a', 'b');
    s = roll(s, 'a');
    expect([P(s, 'a').fish, P(s, 'b').fish]).toEqual([15, 15]);
    expect(idle(s, 'a')).toBe(true);
    // Takoyaki makes the first roll a tie, but the staffs differ: re-roll, a wins
    let t = newGame();
    give(t, 'a', 'mythical_staff');
    P(t, 'b').items.push('mythical_staff#1');
    t = act(t, 'a', { type: 'setStaff', value: 5 });
    t = act(t, 'b', { type: 'setStaff', value: 4 });
    P(t, 'a').nextRoll = 4;
    draw(t, 'a', 'spar_fish');
    t = pick(t, 'a');
    t = answer(t, 'a', 'b');
    t = roll(t, 'a');
    expect([P(t, 'a').fish, P(t, 'b').fish]).toEqual([19, 15]);
  });
});

/* ═════════════════════════ 7. Victory card values ═════════════════════════ */

describe('Victory card values', () => {
  const covered = new Set<string>();
  /** Value of Victory card `id` for player a in state s. */
  function vv(s: GameState, id: string, pid = 'a'): number | null {
    covered.add(id);
    const u = P(s, pid).victory.find((x) => def(x) === id) ?? giveVictory(s, pid, id);
    return victoryValue(s, P(s, pid), victoryDefOf(u), u);
  }
  /** Fresh 2-player game where a owns these items and has these stats. */
  function g(items: string[] = [], v: Partial<ReturnType<typeof stats>> = {}, bv: Partial<ReturnType<typeof stats>> = {}): GameState {
    const s = newGame();
    give(s, 'a', ...items);
    set(s, 'a', { fish: 0, ...v });
    set(s, 'b', { fish: 0, ...bv });
    return s;
  }

  it('Brave Warrior: 2 VP per Daring item', () => {
    expect(vv(g(['beanie', 'lasso', 'bandana']), 'brave_warrior')).toBe(6);
    expect(vv(g(['beanie', 'mittens']), 'brave_warrior')).toBe(2);
  });
  it('Coward: 30 with no Daring item', () => {
    expect(vv(g(['mittens']), 'coward')).toBe(30);
    expect(vv(g(['beanie']), 'coward')).toBe(0);
  });
  it('Stock Maniac: 7 per Stock item (Wheel of Fortune is a Stock)', () => {
    expect(vv(g(['space_stock', 'space_stock', 'wheel_of_fortune']), 'stock_maniac')).toBe(21);
  });
  it('Rich Dad: 5 per Investment item', () => {
    expect(vv(g(['space_stock', 'discount_ticket', 'beanie']), 'rich_dad')).toBe(10);
  });
  it('Ultimate Gambler: unknown until rolled, then the rolled total', () => {
    const s = g();
    expect(vv(s, 'ultimate_gambler')).toBeNull();
    s.gambler[P(s, 'a').victory[0]] = 17;
    expect(vv(s, 'ultimate_gambler')).toBe(17);
  });
  it('Fisher King: 100+ Fish', () => {
    expect(vv(g([], { fish: 99 }), 'fisher_king')).toBe(0);
    expect(vv(g([], { fish: 100 }), 'fisher_king')).toBe(50);
  });
  it('Fishing Fishing: 1 per 4 Fish', () => expect(vv(g([], { fish: 15 }), 'fishing_fishing')).toBe(3));
  it('Goose: less than 5 Fish (strict)', () => {
    expect(vv(g([], { fish: 5 }), 'goose')).toBe(0);
    expect(vv(g([], { fish: 4 }), 'goose')).toBe(35);
  });
  it('The Greatest Hero: 200+ Bravery', () => {
    expect(vv(g([], { bravery: 199 }), 'the_greatest_hero')).toBe(0);
    expect(vv(g([], { bravery: 200 }), 'the_greatest_hero')).toBe(50);
  });
  it('Great Hero: 1 per 7 Bravery', () => expect(vv(g([], { bravery: 20 }), 'great_hero')).toBe(2));
  it('Villain: less than 8 Bravery', () => {
    expect(vv(g([], { bravery: 8 }), 'villain')).toBe(0);
    expect(vv(g([], { bravery: 7 }), 'villain')).toBe(50);
  });
  it('Gaze upon the World: more than 35 Wisdom', () => {
    expect(vv(g([], { wisdom: 35 }), 'gaze_upon_the_world')).toBe(0);
    expect(vv(g([], { wisdom: 36 }), 'gaze_upon_the_world')).toBe(30);
  });
  it('Sage: 1 per 3 Wisdom', () => expect(vv(g([], { wisdom: 11 }), 'sage')).toBe(3));
  it('Smooth Brain: less than 5 Wisdom', () => {
    expect(vv(g([], { wisdom: 5 }), 'smooth_brain')).toBe(0);
    expect(vv(g([], { wisdom: 4 }), 'smooth_brain')).toBe(45);
  });
  it('Specialist: highest in any one of Fish/Bravery/Wisdom (ties count)', () => {
    expect(vv(g([], { fish: 10, bravery: 3, wisdom: 0 }, { fish: 15, bravery: 0, wisdom: 9 }), 'specialist')).toBe(25);
    expect(vv(g([], { fish: 15 }, { fish: 15, bravery: 1, wisdom: 1 }), 'specialist')).toBe(25);
    expect(vv(g([], { fish: 1 }, { fish: 15, bravery: 1, wisdom: 1 }), 'specialist')).toBe(0);
  });
  it('Failist: lowest in any one (ties count)', () => {
    expect(vv(g([], { fish: 20, bravery: 5, wisdom: 5 }, { fish: 0, bravery: 5, wisdom: 9 }), 'failist')).toBe(25);
    expect(vv(g([], { fish: 20, bravery: 6, wisdom: 6 }, { fish: 0, bravery: 5, wisdom: 5 }), 'failist')).toBe(0);
  });
  it('Overlord: highest in all three (ties count)', () => {
    expect(vv(g([], { fish: 5, bravery: 5, wisdom: 5 }, { fish: 5, bravery: 4, wisdom: 4 }), 'overlord')).toBe(500);
    expect(vv(g([], { fish: 5, bravery: 5, wisdom: 5 }, { fish: 6, bravery: 4, wisdom: 4 }), 'overlord')).toBe(0);
  });
  it('True Minimalist: no items at all', () => {
    expect(vv(g(), 'true_minimalist')).toBe(50);
    expect(vv(g(['takoyaki']), 'true_minimalist')).toBe(0);
  });
  it('Minimalist: fewest items (ties count)', () => {
    const s = g(['beanie']);
    give(s, 'b', 'mittens');
    expect(vv(s, 'minimalist')).toBe(25);
    give(s, 'a', 'lasso');
    expect(vv(s, 'minimalist')).toBe(0);
  });
  it('Zen Garden: 3 per Calm item', () => expect(vv(g(['mittens', 'cuppa_tea', 'beanie']), 'zen_garden')).toBe(6));
  it('Collector: 3 per 5 unique tags across items, incl. Weapon', () => {
    // beanie: Cozy Daring; mittens: Cozy Calm Cold; wise pen: Weapon Calm Investment => 6 tags -> 1 full set of 5
    expect(vv(g(['beanie', 'mittens', 'wise_pen']), 'collector')).toBe(3);
    // + lasso: Western Adventure => 8 tags -> still 1 full set
    expect(vv(g(['beanie', 'mittens', 'wise_pen', 'lasso']), 'collector')).toBe(3);
    expect(vv(g(['beanie', 'mittens']), 'collector')).toBe(0); // 4 tags
  });
  it('Champion of the Wild West: 7 per Western item', () => expect(vv(g(['cowboy_hat', 'lasso', 'beanie']), 'champion_of_the_wild_west')).toBe(14));
  it('Sail the Stars: each Aquatic item gives 1 per tag on it (Aquatic included)', () => {
    expect(vv(g(['aquatic_small', 'moby_cat', 'beanie']), 'sail_the_stars')).toBe(2 + 4);
  });
  it('Hoarder: 3 per 2 items', () => {
    expect(vv(g(['beanie', 'mittens', 'lasso']), 'hoarder')).toBe(3);
    expect(vv(g(['beanie', 'mittens', 'lasso', 'bandana']), 'hoarder')).toBe(6);
  });
  it('Legendary: 15 per Mythical item', () => expect(vv(g(['mythical_staff', 'the_fool']), 'legendary')).toBe(30));
  it('Poetic Epic: 3 per Adventure item', () => expect(vv(g(['cowboy_hat', 'towel', 'beanie']), 'poetic_epic')).toBe(6));
  it('Fancy Fancy: 3 per Exotic item', () => expect(vv(g(['aquatic_small', 'beanie']), 'fancy_fancy')).toBe(3));
  it('Bundled up: 5 per Cozy item', () => expect(vv(g(['beanie', 'mittens', 'lasso']), 'bundled_up')).toBe(10));
  it('Michelin Star: 8 per Food item', () => expect(vv(g(['cuppa_tea', 'takoyaki']), 'michelin_star')).toBe(16));
  it('Scholarly Traveler: with 2+ Books, +7 per Cozy item', () => {
    expect(vv(g(['the_great_catsby', 'a_tale_of_two_kitties', 'beanie']), 'scholarly_traveler')).toBe(21);
    expect(vv(g(['the_great_catsby', 'beanie']), 'scholarly_traveler')).toBe(0);
  });
  it('The Journey: 7 per disjoint Daring+Adventure pair; a dual-tag item fills one side only', () => {
    expect(vv(g(['cowboy_hat']), 'the_journey')).toBe(0);
    expect(vv(g(['cowboy_hat', 'lasso']), 'the_journey')).toBe(7);
    expect(vv(g(['cowboy_hat', 'lasso', 'beanie']), 'the_journey')).toBe(7);
    expect(vv(g(['cowboy_hat', 'lasso', 'bandana', 'beanie']), 'the_journey')).toBe(14);
    expect(vv(g(['beanie', 'peashooter', 'towel']), 'the_journey')).toBe(7); // Daring x2 + Adventure x1
  });
  it('Burning Ambition: 7 per Hot+Daring pair', () => expect(vv(g(['peashooter', 'beanie', 'lasso']), 'burning_ambition')).toBe(7));
  it('Absolute Zero: 7 per Calm+Cold pair', () => {
    expect(vv(g(['mittens', 'cuppa_tea', 'a_tale_of_two_kitties']), 'absolute_zero')).toBe(7);
    expect(vv(g(['mittens', 'frozen_tear', 'cuppa_tea', 'a_tale_of_two_kitties']), 'absolute_zero')).toBe(14);
  });
  it('Malatang: with a Food item, +6 per Hot item', () => {
    expect(vv(g(['molten_collar', 'peashooter']), 'malatang')).toBe(12); // Molten Collar is Food + Hot
    expect(vv(g(['peashooter']), 'malatang')).toBe(0);
  });
  it('Ice Cream: with a Food item, +6 per Cold item', () => {
    expect(vv(g(['frigid_collar', 'mittens']), 'ice_cream')).toBe(12); // Frigid Collar is Food + Cold
    expect(vv(g(['mittens', 'frozen_tear']), 'ice_cream')).toBe(0);
  });
  it('Sage of Bahamut: with a Hot item, +6 per Cold item', () => {
    expect(vv(g(['peashooter', 'mittens', 'frozen_tear']), 'sage_of_bahamut')).toBe(12);
    expect(vv(g(['mittens', 'frozen_tear']), 'sage_of_bahamut')).toBe(0);
    expect(vv(g(['meowjito']), 'sage_of_bahamut')).toBe(6);
  });
  it('Sage of Bolas: with a Cold item, +6 per Hot item', () => {
    expect(vv(g(['peashooter', 'burning_ember', 'mittens']), 'sage_of_bolas')).toBe(12);
    expect(vv(g(['peashooter']), 'sage_of_bolas')).toBe(0);
  });
  it('Tarot Club: 3 per Tarot item', () => expect(vv(g(['the_fool', 'the_tower', 'beanie']), 'tarot_club')).toBe(6));
  it('Lord of the Mysteries: with The Fool, +8 per Tarot item', () => {
    expect(vv(g(['the_fool', 'the_tower']), 'lord_of_the_mysteries')).toBe(16);
    expect(vv(g(['the_tower', 'the_sun']), 'lord_of_the_mysteries')).toBe(0);
  });
  it('Small is Big: 4 per Small item', () => expect(vv(g(['aquatic_small', 'calm_small', 'aquatic_medium']), 'small_is_big')).toBe(8));
  it('Big is Big: 6 per Large item', () => expect(vv(g(['daring_large', 'aquatic_medium']), 'big_is_big')).toBe(6));
  it('Middle Child Syndrome: at least 3 Medium items', () => {
    expect(vv(g(['aquatic_medium', 'daring_medium']), 'middle_child_syndrome')).toBe(0);
    expect(vv(g(['aquatic_medium', 'daring_medium', 'calm_medium']), 'middle_child_syndrome')).toBe(20);
    expect(vv(g(['aquatic_medium', 'aquatic_medium', 'daring_medium', 'calm_medium']), 'middle_child_syndrome')).toBe(20);
  });
  it('Tunnel Vision: at 150+ Bravery, +4 per Daring item', () => {
    expect(vv(g(['beanie', 'lasso'], { bravery: 150 }), 'tunnel_vision')).toBe(8);
    expect(vv(g(['beanie', 'lasso'], { bravery: 149 }), 'tunnel_vision')).toBe(0);
  });
  it('Meditation: at 50+ Wisdom, +4 per Calm item', () => {
    expect(vv(g(['mittens', 'cuppa_tea'], { wisdom: 50 }), 'meditation')).toBe(8);
    expect(vv(g(['mittens', 'cuppa_tea'], { wisdom: 49 }), 'meditation')).toBe(0);
  });
  it('Successful Investing: at 120+ Fish, 4 per Investment item', () => {
    expect(vv(g(['space_stock', 'wise_pen'], { fish: 120 }), 'successful_investing')).toBe(8);
    expect(vv(g(['space_stock', 'wise_pen'], { fish: 119 }), 'successful_investing')).toBe(0);
  });
  it('Yin and Yang: same number of Hot and Cold, at least 1 each; dual-tag items count on both sides', () => {
    expect(vv(g([]), 'ying_and_yang')).toBe(0);
    expect(vv(g(['peashooter', 'mittens']), 'ying_and_yang')).toBe(35);
    expect(vv(g(['meowjito']), 'ying_and_yang')).toBe(35);
    expect(vv(g(['peashooter', 'burning_ember', 'mittens']), 'ying_and_yang')).toBe(0);
  });
  it('Victorious Victories: 5 per Victory card held, itself included', () => {
    const s = g();
    giveVictory(s, 'a', 'goose');
    giveVictory(s, 'a', 'sage');
    expect(vv(s, 'victorious_victories')).toBe(15);
  });
  it('Force Multiplier: worth your in-game VP', () => expect(vv(g([], { vp: 12 }), 'force_multiplier')).toBe(12));
  it('Unbreakable Shield: 15 per Armor', () => expect(vv(g(['thinking_cap', 'viking_helmet', 'the_hanged_man']), 'unbreakable_shield')).toBe(30));
  it('Unstoppable Spear: 15 per Weapon', () => expect(vv(g(['wise_pen', 'beanie']), 'unstoppable_spear')).toBe(15));
  it('Victory-Ception / Clone / Parasite have no value until resolved at scoring', () => {
    expect(vv(g(), 'victory_ception')).toBeNull();
    expect(vv(g(), 'clone')).toBeNull();
    expect(vv(g(), 'parasite')).toBeNull();
  });
  it('every Victory card has a value test above', () => {
    expect([...covered].sort()).toEqual(VICTORY_CARDS.map((c) => c.id).sort());
  });
});

/* ═════════════════════════ 8. scoring ═════════════════════════ */

/** Move straight to the Final call and have everyone press Ready. */
function finish(s: GameState): GameState {
  s.phase = 'final';
  s.deck = [];
  for (const p of s.players) {
    p.drawn = null;
    p.picked = false;
    p.ready = false;
  }
  for (const p of s.players) s = act(s, p.id, { type: 'ready', value: true });
  return s;
}

describe('end-game scoring', () => {
  it('score = in-game VP + item end-game VP + Victory cards; Force Multiplier doubles only in-game VP', () => {
    let s = newGame();
    set(s, 'a', { vp: 10 });
    give(s, 'a', 'aquatic_large', 'the_great_catsby');
    giveVictory(s, 'a', 'force_multiplier');
    giveVictory(s, 'a', 'hoarder');
    s = finish(s);
    expect(s.phase).toBe('gameOver');
    const fa = s.final!.find((f) => f.pid === 'a')!;
    expect(fa.total).toBe(10 + 3 + 10 + 3); // in-game VP, item VP, Force Multiplier, Hoarder (2 items)
    expect(s.final![0].pid).toBe('a');
  });

  it('Victory-Ception: discarded, draws 2 which are resolved (Gambler rolled, Clone chooses) before copies', () => {
    let s = newGame();
    giveVictory(s, 'a', 'victory_ception');
    stackVictory(s, 'ultimate_gambler', 'clone');
    s = finish(s);
    expect(s.phase).toBe('scoring');
    expect(P(s, 'a').victory.map(def).sort()).toEqual(['clone', 'ultimate_gambler']);
    queueDice(3);
    s = roll(s, 'a');
    expect(dec(s, 'a')).toMatchObject({ type: 'roll', dice: 3 });
    queueDice(2, 2, 2);
    s = roll(s, 'a');
    const gambler = P(s, 'a').victory.find((u) => def(u) === 'ultimate_gambler')!;
    expect(s.gambler[gambler]).toBe(6);
    const d = dec(s, 'a') as Extract<Decision, { type: 'chooseCopy' }>;
    expect(d.options).toEqual([{ uid: gambler, owner: 'a', value: 6 }]);
    s = answer(s, 'a', gambler);
    expect(s.phase).toBe('gameOver');
    expect(s.final!.find((f) => f.pid === 'a')!.total).toBe(12);
    expect(s.victoryDeck.map(def)).toContain('victory_ception');
  });

  it('Ultimate Gambler with a Mythical Staff: X = staff, every die = staff', () => {
    let s = newGame();
    give(s, 'a', 'mythical_staff');
    s = act(s, 'a', { type: 'setStaff', value: 6 });
    giveVictory(s, 'a', 'ultimate_gambler');
    s = finish(s);
    s = roll(s, 'a');
    s = roll(s, 'a');
    expect(s.final!.find((f) => f.pid === 'a')!.total).toBe(36);
  });

  it('Takoyaki can be used at the Gambler\'s Roll prompt during scoring', () => {
    let s = newGame();
    const tako = give1(s, 'a', 'takoyaki');
    giveVictory(s, 'a', 'ultimate_gambler');
    s = finish(s);
    expect(canActivate(s, 'a', tako)).toBe(true);
    s = activate(s, 'a', tako);
    s = answer(s, 'a', 2);
    s = roll(s, 'a'); // X = 2 (Takoyaki)
    queueDice(5, 6);
    s = roll(s, 'a');
    expect(s.final!.find((f) => f.pid === 'a')!.total).toBe(11);
  });

  it('Parasite: copies an opponent\'s card as if you owned it; highest value first; cannot copy Clone/Parasite/Force Multiplier', () => {
    let s = newGame();
    give(s, 'a', 'beanie', 'lasso', 'mittens');
    set(s, 'a', { wisdom: 30 });
    giveVictory(s, 'a', 'parasite');
    for (const id of ['force_multiplier', 'clone', 'hoarder', 'sage']) giveVictory(s, 'b', id);
    set(s, 'b', { vp: 50 });
    s = finish(s);
    const d = dec(s, 'a') as Extract<Decision, { type: 'chooseCopy' }>;
    expect(d.options.map((o) => [def(o.uid), o.value])).toEqual([['sage', 10], ['hoarder', 3]]);
    expect(actErr(s, 'a', { type: 'answer', value: P(s, 'b').victory[0] })).toBe('err.badAnswer');
    s = answer(s, 'a', d.options[1].uid);
    // b's own Clone may copy Hoarder or Sage (not Force Multiplier)
    const db = dec(s, 'b') as Extract<Decision, { type: 'chooseCopy' }>;
    expect(db.options.map((o) => def(o.uid)).sort()).toEqual(['hoarder', 'sage']);
    s = answer(s, 'b', db.options[0].uid);
    expect(s.phase).toBe('gameOver');
    expect(s.final!.find((f) => f.pid === 'a')!.total).toBe(3);
  });

  it('Clone with nothing copyable is worth 0 and asks nothing', () => {
    let s = newGame();
    giveVictory(s, 'a', 'clone');
    giveVictory(s, 'a', 'force_multiplier');
    set(s, 'a', { vp: 7 });
    s = finish(s);
    expect(s.phase).toBe('gameOver');
    expect(s.final!.find((f) => f.pid === 'a')!.total).toBe(14);
  });

  it('Parasite copying an opponent\'s Ultimate Gambler reuses that roll', () => {
    let s = newGame();
    giveVictory(s, 'a', 'parasite');
    giveVictory(s, 'b', 'ultimate_gambler');
    s = finish(s);
    queueDice(2, 4, 5);
    s = roll(s, 'b');
    s = roll(s, 'b');
    s = answer(s, 'a', P(s, 'b').victory[0]);
    expect(s.final!.find((f) => f.pid === 'a')!.total).toBe(9);
    expect(s.final!.find((f) => f.pid === 'b')!.total).toBe(9);
  });
});

/* ═════════════════════════ 9. phase flow ═════════════════════════ */

describe('phase flow', () => {
  it('setup: draw 3, keep exactly 2; returned card goes back into the Victory deck', () => {
    let s = createGame([{ id: 'a', name: 'A', isBot: false }, { id: 'b', name: 'B', isBot: false }], 99);
    expect(s.phase).toBe('setup');
    const d = dec(s, 'a') as Extract<Decision, { type: 'chooseVictory' }>;
    expect(d).toMatchObject({ reason: 'keep', count: 2 });
    expect(d.options).toHaveLength(3);
    for (const bad of [[d.options[0]], [d.options[0], d.options[0]], [d.options[0], 'x#0'], d.options, 'str', null])
      expect(actErr(s, 'a', { type: 'answer', value: bad }), JSON.stringify(bad)).toBe('err.badAnswer');
    expect(actErr(s, 'a', { type: 'pick', option: 'main' })).toBe('err.wrongPhase');
    s = answer(s, 'a', d.options.slice(1));
    expect(s.phase).toBe('setup');
    s = answer(s, 'b', (dec(s, 'b') as Extract<Decision, { type: 'chooseVictory' }>).options.slice(0, 2));
    expect(s.phase).toBe('selection');
    expect(s.round).toBe(1);
    expect(P(s, 'a').victory.sort()).toEqual(d.options.slice(1).sort());
    expect(s.victoryDeck).toContain(d.options[0]);
    expect(s.victoryDeck.length).toBe(53 - 4);
    expect(s.players.every((p) => p.drawn && !p.picked)).toBe(true);
    expect(s.deck.length).toBe(166 - 2);
  });

  it('rounds: next round only when everyone picked, finished and nobody holds', () => {
    let s = newGame();
    s = pick(s, 'a', 'or');
    expect(roundComplete(s)).toBe(false);
    expect(applyHostAction(s, { type: 'advanceRound' }).error).toBe('err.roundNotComplete');
    expect(actErr(s, 'a', { type: 'pick', option: 'or' })).toBe('err.alreadyPicked');
    s = act(s, 'b', { type: 'hold', value: true });
    s = pick(s, 'b', 'or');
    expect(roundComplete(s)).toBe(false);
    s = act(s, 'b', { type: 'hold', value: false });
    expect(roundComplete(s)).toBe(true);
    s = applyHostAction(s, { type: 'advanceRound' }).state;
    expect(s.round).toBe(2);
    expect(s.players.every((p) => p.drawn && !p.picked)).toBe(true);
  });

  it('end of pass 1: leftovers discarded, draw 3 Victory and discard 2, discard pile becomes pass 2 deck', () => {
    let s = newGame();
    giveVictory(s, 'a', 'coward');
    s.deck = s.deck.slice(-1); // fewer cards than players remain
    const discardBefore = s.discard.length;
    s = pick(s, 'a', 'or');
    s = pick(s, 'b', 'or');
    s = applyHostAction(s, { type: 'advanceRound' }).state;
    expect(s.phase).toBe('midVictory');
    expect(s.discard.length).toBe(discardBefore + 2 + 1);
    expect(P(s, 'a').victory).toHaveLength(4);
    const d = dec(s, 'a') as Extract<Decision, { type: 'chooseVictory' }>;
    expect(d).toMatchObject({ reason: 'discard', count: 2 });
    expect(actErr(s, 'a', { type: 'pick', option: 'or' })).toBe('err.wrongPhase');
    s = answer(s, 'a', d.options.slice(0, 2)); // may discard an old card
    expect(P(s, 'a').victory).toHaveLength(2);
    s = answer(s, 'b', (dec(s, 'b') as Extract<Decision, { type: 'chooseVictory' }>).options.slice(0, 2));
    expect(P(s, 'b').victory).toHaveLength(1);
    expect(s.phase).toBe('selection');
    expect(s.pass).toBe(2);
    expect(s.discard).toEqual([]);
    expect(s.deck.length + 2).toBe(discardBefore + 3);
  });

  it('end of pass 2: Final call; scoring once everyone is Ready', () => {
    let s = newGame();
    s.pass = 2;
    s.deck = [];
    s = pick(s, 'a', 'or');
    s = pick(s, 'b', 'or');
    s = applyHostAction(s, { type: 'advanceRound' }).state;
    expect(s.phase).toBe('final');
    s = act(s, 'a', { type: 'ready', value: true });
    expect(s.phase).toBe('final');
    s = act(s, 'a', { type: 'ready', value: false });
    s = act(s, 'b', { type: 'ready', value: true });
    expect(s.phase).toBe('final');
    s = act(s, 'a', { type: 'ready', value: true });
    expect(s.phase).toBe('gameOver');
    expect(s.final).toHaveLength(2);
  });
});

/* ═════════════════════════ 10. trades ═════════════════════════ */

describe('trades', () => {
  const offer = (s: GameState, from: string, to: string, give: { fish?: number; items?: string[] }, get: { fish?: number; items?: string[] } = {}) =>
    act(s, from, { type: 'proposeTrade', to, give: { fish: 0, items: [], ...give }, get: { fish: 0, items: [], ...get } });

  it('a valid trade moves items and Fish', () => {
    let s = newGame();
    const beanie = give1(s, 'a', 'beanie');
    const mitt = give1(s, 'b', 'mittens');
    s = offer(s, 'a', 'b', { items: [beanie], fish: 5 }, { items: [mitt] });
    const id = s.trades[0].id;
    expect(actErr(s, 'a', { type: 'respondTrade', id, accept: true })).toBe('err.noTrade'); // not the recipient
    s = act(s, 'b', { type: 'respondTrade', id, accept: true });
    expect(P(s, 'a').items).toEqual([mitt]);
    expect(P(s, 'b').items).toEqual([beanie]);
    expect([P(s, 'a').fish, P(s, 'b').fish]).toEqual([10, 20]);
    expect(s.trades).toEqual([]);
  });

  it('rejects impossible or malformed offers', () => {
    const s = newGame();
    const beanie = give1(s, 'a', 'beanie');
    const mitt = give1(s, 'b', 'mittens');
    const T = (to: unknown, give: unknown, get: unknown = { fish: 0, items: [] }) =>
      actErr(s, 'a', { type: 'proposeTrade', to, give, get } as unknown as Action);
    expect(T('b', { fish: 0, items: [mitt] })).toBe('err.badTrade'); // not yours
    expect(T('b', { fish: -3, items: [] }, { fish: 1, items: [] })).toBe('err.badTrade');
    expect(T('b', { fish: 1.5, items: [] })).toBe('err.badTrade');
    expect(T('b', { fish: 16, items: [] })).toBe('err.badTrade');
    expect(T('b', { fish: 0, items: [beanie, beanie] })).toBe('err.badTrade');
    expect(T('b', { fish: 0, items: 'beanie#0' })).toBe('err.badTrade');
    expect(T('b', { fish: '3', items: [] })).toBe('err.badTrade');
    expect(T('b', null, null)).toBe('err.emptyTrade');
    expect(T('b', { fish: 0, items: [] }, { fish: 0, items: [beanie] })).toBe('err.badTrade'); // b doesn't own it
    expect(T('a', { fish: 1, items: [] })).toBe('err.badTrade');
    expect(T('zz', { fish: 1, items: [] })).toBe('err.noPlayer');
  });

  it('receiving a Weapon over the limit: discard down (your choice)', () => {
    let s = newGame();
    const pen = give1(s, 'b', 'wise_pen');
    const spear = give1(s, 'a', 'fishy_spear');
    s = offer(s, 'a', 'b', { items: [spear] }, { fish: 1 });
    s = act(s, 'b', { type: 'respondTrade', id: s.trades[0].id, accept: true });
    const d = dec(s, 'b') as Extract<Decision, { type: 'chooseOwnItem' }>;
    expect(d.reason).toBe('overflow');
    expect(d.options.sort()).toEqual([pen, spear].sort());
    s = answer(s, 'b', pen);
    expect(P(s, 'b').items).toEqual([spear]);
  });

  it('offers that become impossible are removed (item traded elsewhere, or destroyed)', () => {
    let s = newGame(3);
    const beanie = give1(s, 'a', 'beanie');
    const mitt = give1(s, 'a', 'mittens');
    s = offer(s, 'a', 'b', { items: [beanie] });
    s = offer(s, 'a', 'c', { items: [beanie] });
    s = offer(s, 'a', 'c', { items: [mitt] });
    s = act(s, 'b', { type: 'respondTrade', id: s.trades[0].id, accept: true });
    expect(s.trades.map((t) => t.give.items)).toEqual([[mitt]]);
    const death = give1(s, 'b', 'death');
    s = activate(s, 'b', death);
    s = answer(s, 'b', mitt);
    expect(s.trades).toEqual([]);
  });

  it('trades only in the Drawing phase and the Final call', () => {
    let s = newGame();
    const beanie = give1(s, 'a', 'beanie');
    s = offer(s, 'a', 'b', { items: [beanie] });
    s.phase = 'midVictory';
    expect(actErr(s, 'b', { type: 'respondTrade', id: s.trades[0].id, accept: true })).toBe('err.wrongPhase');
    expect(actErr(s, 'a', { type: 'proposeTrade', to: 'b', give: { fish: 1, items: [] }, get: { fish: 0, items: [] } })).toBe('err.wrongPhase');
    s = act(s, 'b', { type: 'respondTrade', id: s.trades[0].id, accept: false }); // declining is always fine
    expect(s.trades).toEqual([]);
  });

  it('cancel: only your own offers', () => {
    let s = newGame();
    s = offer(s, 'a', 'b', { fish: 1 });
    expect(actErr(s, 'b', { type: 'cancelTrade', id: s.trades[0].id })).toBe('err.noTrade');
    s = act(s, 'a', { type: 'cancelTrade', id: s.trades[0].id });
    expect(s.trades).toEqual([]);
  });
});

/* ═════════════════════════ 11. robustness ═════════════════════════ */

describe('robustness', () => {
  it('applyAction never mutates its input and is deterministic', () => {
    const s = newGame();
    give(s, 'a', 'thinking_cap');
    draw(s, 'a', 'fight_the_grogs');
    const snap = JSON.stringify(s);
    vi.restoreAllMocks(); // real dice
    const r1 = applyAction(applyAction(s, 'a', { type: 'pick', option: 'main' }).state, 'a', { type: 'answer', value: null });
    const r2 = applyAction(applyAction(s, 'a', { type: 'pick', option: 'main' }).state, 'a', { type: 'answer', value: null });
    expect(JSON.stringify(s)).toBe(snap);
    expect(JSON.stringify(r1.state)).toBe(JSON.stringify(r2.state));
  });

  it('garbage actions are rejected without throwing', () => {
    const s = newGame();
    const tako = give1(s, 'b', 'takoyaki');
    const bad: unknown[] = [null, undefined, 42, 'pick', {}, { type: 'nope' }, { type: 'pick', option: 'both' }, { type: 'pick' },
      { type: 'answer', value: 1 }, { type: 'activate', uid: tako }, { type: 'activate', uid: 'zzz#9' }, { type: 'activate' },
      { type: 'setStaff', value: 'x' }, { type: 'ready', value: true }, { type: 'respondTrade', id: 999, accept: true },
      { type: 'cancelTrade', id: 'x' }, { type: 'proposeTrade' }];
    for (const a of bad) {
      const r = applyAction(s, 'a', a as Action);
      // unknown action types are ignored (no change); everything else is an error
      if (!r.error) expect(JSON.stringify(r.state.players), JSON.stringify(a)).toBe(JSON.stringify(s.players));
      else expect(r.error, JSON.stringify(a)).not.toBe('err.internal');
    }
    expect(applyAction(s, 'zz', { type: 'hold', value: true }).error).toBe('err.noPlayer');
  });

  it('decision answers are validated', () => {
    let s = newGame();
    give(s, 'a', 'beanie', 'mittens');
    draw(s, 'a', 'battlefield_g');
    s = pick(s, 'a');
    queueDice(3);
    s = roll(s, 'a');
    for (const v of [null, 'beanie#0x', P(s, 'b').drawn, 0, ['x']]) expect(actErr(s, 'a', { type: 'answer', value: v })).toBe('err.badAnswer');
    let t = newGame();
    draw(t, 'a', 'battlefield_a');
    t = pick(t, 'a');
    queueDice(6);
    t = roll(t, 'a');
    for (const v of [3, -1, 'x', 1.5, null]) expect(actErr(t, 'a', { type: 'answer', value: v }), String(v)).toBe('err.badAnswer');
    expect(actErr(t, 'b', { type: 'answer', value: 0 })).toBe('err.nothingToAnswer');
    expect(actErr(t, 'a', { type: 'pick', option: 'or' })).toBe('err.alreadyPicked');
  });

  it('you cannot activate other players\' cards or act while busy', () => {
    let s = newGame();
    const stars = give1(s, 'b', 'the_stars');
    expect(actErr(s, 'a', { type: 'activate', uid: stars })).toBe('err.cantActivate');
    const mine = give1(s, 'a', 'the_emperor');
    give(s, 'a', 'beanie', 'mittens');
    draw(s, 'a', 'supreme_barter');
    s = pick(s, 'a'); // waiting: which item to discard
    expect(dec(s, 'a')?.type).toBe('chooseOwnItem');
    expect(actErr(s, 'a', { type: 'activate', uid: mine })).toBe('err.cantActivate');
  });

  it('a waiting decision is refreshed when another player removes one of its options', () => {
    let s = newGame();
    const [, beanie, mitt] = give(s, 'a', 'ritual_dagger', 'beanie', 'mittens');
    draw(s, 'a', 'fight_the_grogs');
    s = pick(s, 'a');
    queueDice(5);
    s = roll(s, 'a');
    expect((dec(s, 'a') as Extract<Decision, { type: 'chooseOwnItem' }>).options).toHaveLength(3);
    const death = give1(s, 'b', 'death');
    s = activate(s, 'b', death);
    s = answer(s, 'b', beanie);
    const d = dec(s, 'a') as Extract<Decision, { type: 'chooseOwnItem' }>;
    expect(d.options).not.toContain(beanie);
    expect(actErr(s, 'a', { type: 'answer', value: beanie })).toBe('err.badAnswer');
    s = answer(s, 'a', mitt);
    expect(P(s, 'a').items.map(def)).toEqual(['ritual_dagger']);
  });

  it('a waiting payment is refreshed when you lose the Fish (no negative Fish)', () => {
    let s = newGame();
    give(s, 'a', 'brave_collar');
    set(s, 'a', { bravery: 1, fish: 10 });
    const hat = draw(s, 'a', 'cowboy_hat');
    s = pick(s, 'a');
    expect(dec(s, 'a')?.type).toBe('payment');
    const hp = give1(s, 'b', 'the_high_priestess');
    s = activate(s, 'b', hp);
    // only the Bravery option is left, so it is used automatically
    expect(P(s, 'a').items).toContain(hat);
    expect(stats(s, 'a')).toMatchObject({ fish: 0, bravery: 0 });
  });

  it('a waiting payment can\'t be dodged by trading the Fish away', () => {
    let s = newGame();
    set(s, 'a', { fish: 10 });
    give(s, 'a', 'brave_collar');
    set(s, 'a', { bravery: 1 });
    draw(s, 'a', 'cowboy_hat');
    s = pick(s, 'a');
    s = act(s, 'a', { type: 'proposeTrade', to: 'b', give: { fish: 8, items: [] }, get: { fish: 0, items: [] } });
    s = act(s, 'b', { type: 'respondTrade', id: s.trades[0].id, accept: true });
    expect(P(s, 'a').fish).toBe(2);
    expect(P(s, 'a').bravery).toBe(0);
  });

  it('resources never go below 0', () => {
    let s = newGame();
    draw(s, 'a', 'battlefield_e');
    s = pick(s, 'a');
    queueDice(6);
    s = roll(s, 'a');
    s = answer(s, 'a', 1);
    expect(P(s, 'a').bravery).toBe(0);
  });

  it('view: hides deck, seed, others\' Victory cards and the Victory discard; reveals at game over', () => {
    const s = newGame();
    giveVictory(s, 'b', 'goose');
    giveVictory(s, 'a', 'coward');
    s.victoryDiscard.push(take(s, 'sage'));
    const v = viewFor(s, 'a') as unknown as Record<string, unknown>;
    expect(v.deck).toBeUndefined();
    expect(v.victoryDeck).toBeUndefined();
    expect(v.seed).toBeUndefined();
    expect(v.deckCount).toBe(s.deck.length);
    const vp = v.players as PlayerState[];
    expect(vp.find((p) => p.id === 'a')!.victory.map(def)).toEqual(['coward']);
    expect(vp.find((p) => p.id === 'b')!.victory).toEqual([HIDDEN]);
    expect(v.victoryDiscard).toEqual([HIDDEN]);
    expect(JSON.stringify(v)).not.toContain('goose');
    expect(JSON.stringify(v)).not.toContain('sage#');
    s.phase = 'gameOver';
    expect(JSON.stringify(viewFor(s, 'a'))).toContain('goose');
  });

  it('view: others\' pending Victory decisions are redacted', () => {
    let s = newGame();
    giveVictory(s, 'b', 'goose');
    stackVictory(s, 'sage');
    set(s, 'b', { wisdom: 24 });
    draw(s, 'b', 'read_the_stars');
    s = pick(s, 'b');
    expect(dec(s, 'b')?.type).toBe('chooseVictory');
    const text = JSON.stringify(viewFor(s, 'a'));
    expect(text).not.toContain('goose');
    expect(text).not.toContain('sage#');
    expect(JSON.stringify(viewFor(s, 'b'))).toContain('sage#');
  });

  it('Psychic/Moon peek is only visible to the viewer', () => {
    let s = newGame(3);
    giveVictory(s, 'b', 'goose');
    const moon = give1(s, 'a', 'the_moon');
    s = activate(s, 'a', moon);
    s = answer(s, 'a', 'b');
    expect(JSON.stringify(viewFor(s, 'c'))).not.toContain('goose');
    expect(JSON.stringify(viewFor(s, 'a'))).toContain('goose');
  });
});

describe('Victory deck', () => {
  it('an empty Victory deck is refilled from the Victory discard pile', () => {
    let s = newGame();
    s.victoryDiscard.push(...s.victoryDeck.splice(0, s.victoryDeck.length).filter((u) => def(u) === 'goose'));
    s.victoryDeck = [];
    set(s, 'a', { wisdom: 34 });
    draw(s, 'a', 'starcaller');
    s = pick(s, 'a');
    expect(P(s, 'a').victory.map(def)).toEqual(['goose']);
    expect(s.victoryDiscard).toEqual([]);
  });

  it('Victory-Ception with an empty deck never draws itself back', () => {
    let s = newGame();
    giveVictory(s, 'a', 'victory_ception');
    const rest = s.victoryDeck.splice(0, s.victoryDeck.length);
    s.victoryDiscard = rest.filter((u) => ['hoarder', 'sage'].includes(def(u)));
    s = finish(s);
    expect(s.phase).toBe('gameOver');
    expect(P(s, 'a').victory.map(def).sort()).toEqual(['hoarder', 'sage']);
    expect(s.victoryDeck.map(def)).toEqual(['victory_ception']);
  });
});

describe('bot games: invariants for 2-8 players', () => {
  it('no stuck players, no internal errors, no hidden-info leaks, resources >= 0', () => {
    vi.restoreAllMocks(); // real dice
    for (const n of [2, 5, 7, 8]) {
      for (let seed = 1; seed <= 3; seed++) {
        let s = createGame(IDS.slice(0, n).map((id) => ({ id, name: id, isBot: true })), seed * 101 + n);
        const rng = new Rng(seed);
        for (let step = 0; s.phase !== 'gameOver'; step++) {
          if (step > 50000) throw new Error('game did not finish');
          let acted = false;
          for (const p of s.players) {
            const a = botAction(s, p.id, () => rng.next());
            if (!a) continue;
            const r = applyAction(s, p.id, a);
            if (r.error) throw new Error(`${n}p seed ${seed}: ${JSON.stringify(a)} -> ${r.error}`);
            s = r.state;
            acted = true;
          }
          if (roundComplete(s)) {
            s = applyHostAction(s, { type: 'advanceRound' }).state;
            acted = true;
          }
          if (!acted) throw new Error(`${n}p seed ${seed}: stuck in ${s.phase}`);
          if (s.phase !== 'scoring' && s.phase !== 'gameOver' && step % 7 === 0) {
            for (const viewer of s.players) {
              const text = JSON.stringify(viewFor(s, viewer.id));
              const peek = pendingDecision(viewer); // The Moon / Psychic legitimately show one target's cards
              const peeked = peek?.type === 'viewVictory' ? peek.target : null;
              for (const q of s.players) if (q.id !== viewer.id && q.id !== peeked) for (const u of q.victory) expect(text).not.toContain(`"${u}"`);
              expect(text).not.toContain('"seed"');
            }
          }
          for (const p of s.players) for (const r of ['fish', 'bravery', 'wisdom', 'vp'] as const) expect(p[r]).toBeGreaterThanOrEqual(0);
        }
        expect(s.final).toHaveLength(n);
      }
    }
  });
});

/* ═════════════════════════ 2026-12-16 balance pass & new cards ═════════════════════════ */

describe('2026-12-16 changes', () => {
  function evt(id: string, v: Partial<ReturnType<typeof stats>> = {}, n = 2, setup?: (s: GameState) => void): GameState {
    const s = newGame(n);
    set(s, 'a', v);
    setup?.(s);
    draw(s, 'a', id);
    return pick(s, 'a');
  }

  it('players start with 25 Fish by default', () => {
    const s = createGame([{ id: 'a', name: 'A', isBot: false }, { id: 'b', name: 'B', isBot: false }], 5);
    expect(s.players.map((p) => p.fish)).toEqual([25, 25]);
  });

  it('Stock Ticker is a Stock (Stock Maniac counts it); Takoyaki is Hot', () => {
    const s = newGame();
    give(s, 'a', 'stock_ticker', 'space_stock');
    giveVictory(s, 'a', 'stock_maniac');
    const u = P(s, 'a').victory[0];
    expect(victoryValue(s, P(s, 'a'), victoryDefOf(u), u)).toBe(14);
    expect(itemDefOfId('takoyaki').tags).toContain('Hot');
  });

  it('Curiosity: discard all Victory cards and draw that many +1; OR +4 Fish', () => {
    const s0 = newGame();
    const old = [giveVictory(s0, 'a', 'coward'), giveVictory(s0, 'a', 'goose')];
    stackVictory(s0, 'sage', 'hoarder', 'villain');
    draw(s0, 'a', 'curiosity');
    const s = pick(s0, 'a');
    expect(P(s, 'a').victory.map(def).sort()).toEqual(['hoarder', 'sage', 'villain']);
    for (const u of old) expect(s.victoryDeck).toContain(u);
    // no Victory cards: draw 1
    const z = newGame();
    stackVictory(z, 'goose');
    draw(z, 'a', 'curiosity');
    expect(P(pick(z, 'a'), 'a').victory.map(def)).toEqual(['goose']);
    const t = newGame();
    draw(t, 'a', 'curiosity');
    expect(P(pick(t, 'a', 'or'), 'a').fish).toBe(19);
  });

  it("Meow's Mindblower: with 10+ Wisdom or Bravery, lose 10 of one (your choice) for +20 Fish", () => {
    let s = evt('meows_mindblower', { bravery: 12, wisdom: 15 });
    const d = dec(s, 'a') as Extract<Decision, { type: 'choose' }>;
    expect(d.options.map((o) => o.disabled)).toEqual([false, false]);
    s = answer(s, 'a', 1);
    expect(stats(s, 'a')).toMatchObject({ bravery: 12, wisdom: 5, fish: 35 });
    // only one stat qualifies: no question
    expect(stats(evt('meows_mindblower', { bravery: 3, wisdom: 10 }), 'a')).toMatchObject({ bravery: 3, wisdom: 0, fish: 35 });
    // neither: nothing
    expect(stats(evt('meows_mindblower', { bravery: 9, wisdom: 9 }), 'a')).toMatchObject({ bravery: 9, wisdom: 9, fish: 15 });
    // Mind Shuffle doesn't let you pay Bravery you don't have
    s = evt('meows_mindblower', { bravery: 2, wisdom: 40 }, 2, (t) => give(t, 'a', 'mind_shuffle'));
    expect(stats(s, 'a')).toMatchObject({ bravery: 2, wisdom: 30, fish: 35 });
    // OR: +1 / +1
    const t = newGame();
    draw(t, 'a', 'meows_mindblower');
    expect(stats(pick(t, 'a', 'or'), 'a')).toMatchObject({ bravery: 1, wisdom: 1 });
  });

  it('Calico Elephant Gift Exchange: A picks B\'s item, B picks C\'s item, the two swap', () => {
    let s = newGame(3);
    const [bx] = give(s, 'b', 'beanie');
    const [cy] = give(s, 'c', 'mittens');
    const [ay] = give(s, 'a', 'lasso');
    draw(s, 'a', 'calico_elephant_gift_exchange');
    s = pick(s, 'a');
    expect(dec(s, 'a')).toMatchObject({ type: 'chooseOpponentItem' });
    s = answer(s, 'a', bx);
    expect(idle(s, 'a')).toBe(true);
    const d = dec(s, 'b') as Extract<Decision, { type: 'chooseOpponentItem' }>;
    expect(d.options.map((o) => o.uid).sort()).toEqual([ay, cy].sort()); // not B's own items
    s = answer(s, 'b', cy);
    expect(P(s, 'b').items).toEqual([cy]);
    expect(P(s, 'c').items).toEqual([bx]);
    expect(P(s, 'a').items).toEqual([ay]);
  });

  it('Gift Exchange: B may pick from the player who started it; slot overflow is fixed', () => {
    let s = newGame(2);
    const [bw] = give(s, 'b', 'wise_pen');
    const [aw] = give(s, 'a', 'fishy_spear');
    draw(s, 'a', 'calico_elephant_gift_exchange');
    s = pick(s, 'a');
    s = answer(s, 'a', bw);
    s = answer(s, 'b', aw);
    expect(P(s, 'a').items).toEqual([bw]);
    expect(P(s, 'b').items).toEqual([aw]);
  });

  it('Gift Exchange: nothing to pick, nothing happens; OR +5 Fish -1 Bravery', () => {
    const s = evt('calico_elephant_gift_exchange', {}, 3);
    expect(s.players.every((p) => p.resolutions.length === 0)).toBe(true);
    const t = newGame();
    set(t, 'a', { bravery: 3 });
    draw(t, 'a', 'calico_elephant_gift_exchange');
    expect(stats(pick(t, 'a', 'or'), 'a')).toMatchObject({ fish: 20, bravery: 2 });
  });

  it('running totals: Space Stock / Stock Ticker credited separately; Discount Ticket savings; reset on discard', () => {
    let s = newGame();
    const [stock, ticker, ticket] = give(s, 'a', 'space_stock', 'stock_ticker', 'discount_ticket', 'the_tower');
    draw(s, 'a', 'epiphany');
    s = pick(s, 'a');
    queueDice(5, 6);
    s = roll(s, 'a');
    expect(s.stats[stock]).toMatchObject({ fish: 4, triggers: 2 });
    expect(s.stats[ticker]).toMatchObject({ fish: 4, triggers: 2 });
    s.players.forEach((p) => { p.picked = false; });
    draw(s, 'a', 'towel');
    s = pick(s, 'a');
    expect(s.stats[ticket]).toMatchObject({ saved: 5 });
    // discarded items lose their totals
    const death = give1(s, 'b', 'death');
    s = act(s, 'b', { type: 'activate', uid: death });
    s = answer(s, 'b', stock);
    expect(s.stats[stock]).toBeUndefined();
  });
});

function itemDefOfId(id: string) {
  return ALL_CARDS.find((c) => c.id === id) as Extract<CardDef, { kind: 'item' }>;
}

describe('2026-12-17 changes', () => {
  it('Brave Collar records the Fish price it replaced', () => {
    let s = newGame();
    const [collar] = give(s, 'a', 'brave_collar');
    set(s, 'a', { bravery: 3 });
    draw(s, 'a', 'cowboy_hat'); // Daring, 5 Fish
    s = pick(s, 'a');
    s = answer(s, 'a', 1); // pay 1 Bravery
    expect(s.stats[collar]).toMatchObject({ saved: 5, triggers: 1 });
  });

  it('Ultimate Sacrifice: discard a Victory card for +30 Fish, +15 Wisdom, +20 Bravery; nothing without one; OR +3 Fish', () => {
    let s = newGame();
    const [a, b] = [giveVictory(s, 'a', 'goose'), giveVictory(s, 'a', 'sage')];
    draw(s, 'a', 'ultimate_sacrifice');
    s = pick(s, 'a');
    expect(dec(s, 'a')).toMatchObject({ type: 'chooseVictory', reason: 'discard', count: 1 });
    s = answer(s, 'a', [a]);
    expect(P(s, 'a').victory).toEqual([b]);
    expect(s.victoryDeck).toContain(a);
    expect(stats(s, 'a')).toMatchObject({ fish: 45, wisdom: 15, bravery: 20 });
    // with a single Victory card you still confirm the discard
    let t = newGame();
    giveVictory(t, 'a', 'goose');
    draw(t, 'a', 'ultimate_sacrifice');
    t = pick(t, 'a');
    expect(dec(t, 'a')).toMatchObject({ type: 'chooseVictory', count: 1 });
    // no Victory cards: nothing happens
    const z = newGame();
    draw(z, 'a', 'ultimate_sacrifice');
    expect(stats(pick(z, 'a'), 'a')).toMatchObject({ fish: 15, wisdom: 0, bravery: 0 });
    const o = newGame();
    draw(o, 'a', 'ultimate_sacrifice');
    expect(P(pick(o, 'a', 'or'), 'a').fish).toBe(18);
  });

  it('discarded Victory cards are shuffled back into the Victory deck', () => {
    let s = newGame();
    const old = giveVictory(s, 'a', 'goose');
    draw(s, 'a', 'curiosity');
    const before = s.victoryDeck.length;
    s = pick(s, 'a');
    expect(s.victoryDeck).toContain(old);
    expect(s.victoryDeck.length).toBe(before - 2 + 1);
    expect(s.victoryDiscard).toEqual([]);
  });
});

describe('teams mode', () => {
  const four = (teams: (number | undefined)[]) =>
    teams.map((team, i) => ({ id: 'abcd'[i], name: 'ABCD'[i], isBot: false, team }));

  it('needs two teams of the same size', () => {
    expect(() => createGame(four([0, 0, 0, 1]), 1, { mode: 'teams' })).toThrow('err.teamsUneven');
    expect(() => createGame(four([0, 1, 0, undefined]), 1, { mode: 'teams' })).toThrow('err.teamsUnassigned');
    expect(teamsProblem([0, 1])).toBeNull();
    const s = createGame(four([0, 1, 1, 0]), 1, { mode: 'teams' });
    expect(s.players.map((p) => p.team)).toEqual([0, 1, 1, 0]);
    // classic games ignore teams
    expect(createGame(four([0, 0, 0, 1]), 1).players.every((p) => p.team === undefined)).toBe(true);
  });

  it('team score is the geometric mean of the totals', () => {
    expect(teamScore([30, 60, 120])).toBeCloseTo(60);
    expect(teamScore([40, 90])).toBeCloseTo(60);
    expect(teamScore([0, 200])).toBe(0);
  });

  it('you can see your teammates\' Victory cards, not the other team\'s', () => {
    const s = createGame(four([0, 1, 0, 1]), 3, { mode: 'teams' });
    const v = viewFor(s, 'a');
    expect(v.players.find((p) => p.id === 'c')!.victory).toEqual(P(s, 'c').victory);
    expect(v.players.find((p) => p.id === 'b')!.victory.every((u) => u === HIDDEN)).toBe(true);
  });

  it('a Spar can only target the other team', () => {
    let s = createGame(four([0, 1, 0, 1]), 3, { mode: 'teams' });
    for (const p of s.players) s = answer(s, p.id, (dec(s, p.id) as Extract<Decision, { type: 'chooseVictory' }>).options.slice(0, 2));
    draw(s, 'a', 'spar_fish');
    s = pick(s, 'a');
    expect(dec(s, 'a')).toMatchObject({ type: 'chooseOpponent', options: ['b', 'd'] });
  });

  it('end of game: team results, best first', () => {
    let s = createGame(four([0, 1, 0, 1]), 3, { mode: 'teams' });
    for (const p of s.players) s = answer(s, p.id, (dec(s, p.id) as Extract<Decision, { type: 'chooseVictory' }>).options.slice(0, 2));
    for (const p of s.players) p.victory = [];
    set(s, 'a', { vp: 10 }); set(s, 'c', { vp: 40 }); set(s, 'b', { vp: 25 }); set(s, 'd', { vp: 25 });
    s = finish(s);
    expect(s.teamFinal).toEqual([
      { team: 1, members: ['b', 'd'], score: 25 },
      { team: 0, members: ['a', 'c'], score: 20 },
    ]);
  });

  it('a bot taking over a seat plays at Regular level', () => {
    const s = createGame(four([0, 1, 0, 1]), 3, { mode: 'teams' });
    const r = applyHostAction(s, { type: 'setBot', pid: 'a', isBot: true });
    expect(P(r.state, 'a').botLevel).toBe('regular');
  });
});
