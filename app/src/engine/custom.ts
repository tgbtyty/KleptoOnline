/**
 * CUSTOM MECHANICS — escape hatch for card effects that the data language
 * can't express. A custom fn may change state directly and/or return more ops
 * to run next (which may include player decisions).
 *
 * To add one: add a function here and reference it from a card with
 *   { op: 'custom', fn: 'myFn', args: {...} }
 * If the card can only be activated when targets exist, add a check to
 * ACTIVATION_CHECKS keyed by the same fn name.
 */
import { defOf, type ItemDef, type Op, type Resource } from '../cards';
import type { Engine } from './engine';
import type { AnyOp, Ctx, GameState, PlayerState } from './types';

type CustomFn = (e: Engine, p: PlayerState, ctx: Ctx, args: Record<string, unknown>) => AnyOp[] | void;

const target = (e: Engine, ctx: Ctx, key = 'target') => (ctx.vars[key] ? e.player(String(ctx.vars[key])) : null);

export const CUSTOM: Record<string, CustomFn> = {
  /** Takoyaki: choose what number your next die shows. */
  fixNextRoll: () => [
    { op: 'pickNumber', into: 'tako', min: 1, max: 6, reason: 'pick.takoyaki' },
    { op: 'custom', fn: '_setNextRoll' },
  ],
  _setNextRoll: (e, p, ctx) => {
    p.nextRoll = Number(ctx.vars.tako);
    e.log('log.takoyakiSet', { p: `p:${p.id}`, n: p.nextRoll }, p.id);
  },

  /** The Chariot: next item you purchase is free. */
  nextItemFree: (e, p) => {
    p.nextItemFree++;
    e.log('log.chariotReady', { p: `p:${p.id}` }, p.id);
  },

  /** The Magician: take an opponent's item, then give them one of yours. */
  magician: () => [
    { op: 'pickOpponentItem', into: 'mag', reason: 'pick.magicianTake' },
    { op: 'custom', fn: '_magicianTake' },
  ],
  _magicianTake: (e, p, ctx) => {
    const pick = ctx.vars.mag as { pid: string; uid: string } | null;
    if (!pick) return;
    const q = e.player(pick.pid);
    q.items.splice(q.items.indexOf(pick.uid), 1);
    e.addItem(p, pick.uid);
    ctx.vars.magUid = pick.uid;
    ctx.vars.magFrom = q.id;
    e.log('log.stole', { p: `p:${p.id}`, t: `p:${q.id}`, c: `c:${pick.uid}` }, p.id);
    e.fx({ type: 'trigger', pid: q.id, card: pick.uid });
    return [
      { op: 'pickOwnItem', into: 'magGive', reason: 'pick.magicianGive', exclude: 'magUid' },
      { op: 'custom', fn: '_magicianGive' },
      { op: '_fixSlots', newest: pick.uid },
    ];
  },
  _magicianGive: (e, p, ctx) => {
    const uid = ctx.vars.magGive as string | null;
    const q = e.player(String(ctx.vars.magFrom));
    if (uid) {
      p.items.splice(p.items.indexOf(uid), 1);
      e.addItem(q, uid);
      e.log('log.gave', { p: `p:${p.id}`, t: `p:${q.id}`, c: `c:${uid}` }, p.id);
    }
    if (e.overflowing(q)) e.enqueue(q, { kind: 'slots', vars: {} }, [{ op: '_fixSlots', newest: uid ?? undefined }]);
  },

  /** Death / Darkstar: discard an opponent's item of your choice. */
  discardOpponentItem: () => [
    { op: 'pickOpponentItem', into: 'kill', reason: 'pick.discardOpponentItem' },
    { op: 'custom', fn: '_discardPicked' },
  ],
  _discardPicked: (e, _p, ctx) => {
    const pick = ctx.vars.kill as { pid: string; uid: string } | null;
    if (pick) e.removeItem(e.player(pick.pid), pick.uid);
  },

  /** The Moon / Psychic: look at another player's Victory cards. */
  viewVictory: () => [{ op: '_view' }],

  /** The High Priestess: take N Fish from each opponent (or all they have). */
  takeFishFromEach: (e, p, _ctx, args) => {
    const n = Number(args.n ?? 10);
    for (const q of e.opponents(p)) {
      const amt = Math.min(n, q.fish);
      if (!amt) continue;
      q.fish -= amt;
      e.fx({ type: 'gain', pid: q.id, res: 'fish', n: -amt });
      e.log('log.tookFish', { p: `p:${p.id}`, t: `p:${q.id}`, n: amt }, p.id);
      e.gain(p, 'fish', amt);
    }
  },

  /** Justice: set your Bravery equal to an opponent's. */
  copyBravery: (e, p, ctx) => {
    const q = target(e, ctx);
    if (q) e.gain(p, 'bravery', q.bravery - p.bravery, ctx.card);
  },

  /** Judgement: take an item from the N most recently discarded cards. */
  takeFromDiscard: (_e, _p, _ctx, args) => [{ op: '_pickDiscard', recent: Number(args.recent ?? 5) }],

  /** The Lovers: distribute Fish (from the bank) among all players. */
  distributeFish: (_e, _p, _ctx, args) => [{ op: '_distribute', total: Number(args.total ?? 30), min: Number(args.min ?? 5) }],

  /** The Lovers: you and the chosen player both end with the average of your Fish (you get the odd one). */
  averageFish: (e, p, ctx) => {
    const q = target(e, ctx);
    if (!q) return;
    const total = p.fish + q.fish;
    const mine = Math.ceil(total / 2);
    const theirs = total - mine;
    e.log('log.loversAverage', { p: `p:${p.id}`, t: `p:${q.id}`, a: mine, b: theirs }, p.id);
    e.gain(p, 'fish', mine - p.fish, ctx.card);
    e.gain(q, 'fish', theirs - q.fish, ctx.card);
  },

  /** Curiosity: discard all your Victory cards and draw that many new ones. */
  redrawVictory: (e, p) => {
    // Discard all your Victory cards, then draw one more than you discarded.
    // Draw first, then discard, so a reshuffle can't hand the same cards back.
    const old = [...p.victory];
    p.victory = [];
    e.drawVictory(p, old.length + 1, true);
    e.s.victoryDiscard.push(...old);
    e.fx({ type: 'victoryDraw', pid: p.id, n: p.victory.length });
    e.log('log.redrewVictory', { p: `p:${p.id}`, n: old.length, m: p.victory.length }, p.id);
  },

  /**
   * Calico Elephant Gift Exchange: you pick an item X from player B; B then picks
   * an item Y from any other player C; X and Y swap owners (B gets Y, C gets X).
   */
  giftExchange: () => [
    { op: 'pickOpponentItem', into: 'gift1', reason: 'pick.giftFirst' },
    { op: 'custom', fn: '_giftPass' },
  ],
  _giftPass: (e, p, ctx) => {
    const first = ctx.vars.gift1 as { pid: string; uid: string } | null;
    if (!first) return;
    const b = e.player(first.pid);
    e.log('log.giftFirst', { p: `p:${p.id}`, t: `p:${b.id}`, c: `c:${first.uid}` }, p.id);
    e.fx({ type: 'trigger', pid: b.id, card: first.uid });
    // B answers on their own screen; queued after whatever B is doing now.
    e.enqueue(b, { kind: 'trigger', card: ctx.card, vars: { gift1: first } }, [
      { op: 'pickOpponentItem', into: 'gift2', reason: 'pick.giftSecond' },
      { op: 'custom', fn: '_giftSwap' },
    ], ctx.card);
  },
  _giftSwap: (e, b, ctx) => {
    const first = ctx.vars.gift1 as { pid: string; uid: string };
    const second = ctx.vars.gift2 as { pid: string; uid: string } | null;
    if (!second) return;
    const c = e.player(second.pid);
    // Either item may have changed hands (a trade) while B was choosing.
    if (!b.items.includes(first.uid) || !c.items.includes(second.uid)) {
      e.log('log.giftFailed', { p: `p:${b.id}` }, b.id);
      return;
    }
    b.items.splice(b.items.indexOf(first.uid), 1);
    c.items.splice(c.items.indexOf(second.uid), 1);
    e.addItem(b, second.uid);
    e.addItem(c, first.uid);
    e.log('log.giftSwap', { p: `p:${b.id}`, c: `c:${second.uid}`, t: `p:${c.id}`, d: `c:${first.uid}` }, b.id);
    e.fx({ type: 'trigger', pid: b.id, card: second.uid });
    e.fx({ type: 'trigger', pid: c.id, card: first.uid });
    for (const x of [b, c]) if (e.overflowing(x)) e.enqueue(x, { kind: 'slots', vars: {} }, [{ op: '_fixSlots' }]);
  },

  /** Kingmaker: give the chosen player some of a resource. */
  giveTarget: (e, _p, ctx, args) => {
    const q = target(e, ctx);
    if (q) e.gain(q, args.res as Resource, Number(args.n), ctx.card);
  },

  /** Ultimate Gambler: roll a die = X, then roll X dice and gain that many VP. */
  gamblerSetX: (e, p, ctx, args) => {
    const x = (ctx.lastRoll ?? [0])[0] ?? 0;
    ctx.vars[`gx_${args.uid}`] = x;
    e.log('log.gamblerX', { p: `p:${p.id}`, n: x }, p.id);
  },
  gamblerSetTotal: (e, p, ctx, args) => {
    const total = (ctx.lastRoll ?? []).reduce((a, b) => a + b, 0);
    e.s.gambler[String(args.uid)] = total;
    e.log('log.gamblerTotal', { p: `p:${p.id}`, n: total }, p.id);
  },
};

/**
 * The `n` most recently discarded cards for Judgement: Event cards are not
 * counted, and neither is `exclude` (Judgement doesn't count itself).
 */
export function recentDiscards(s: GameState, n: number, exclude?: string): string[] {
  return s.discard.filter((u) => u !== exclude && defOf(u).kind !== 'event').slice(-n);
}

type Check = (e: Engine, p: PlayerState) => boolean;
const opponentHasItems: Check = (e, p) => e.opponents(p).some((q) => q.items.length > 0);

/** Extra "can this be activated right now?" checks, keyed by custom fn name. */
const ACTIVATION_CHECKS: Record<string, Check> = {
  magician: opponentHasItems,
  discardOpponentItem: opponentHasItems,
  // Judgement: the 5 most recent discards, not counting Judgement itself.
  takeFromDiscard: (e) => recentDiscards(e.s, 5).some((u) => defOf(u).kind === 'item'),
};

export function canActivateCustom(e: Engine, p: PlayerState, d: ItemDef): boolean {
  for (const op of d.activated?.ops ?? []) {
    if ((op as Op).op === 'custom') {
      const check = ACTIVATION_CHECKS[(op as Extract<Op, { op: 'custom' }>).fn];
      if (check && !check(e, p)) return false;
    }
  }
  return true;
}
