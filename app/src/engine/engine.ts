/**
 * GAME ENGINE — pure, deterministic, host-authoritative.
 *
 *   createGame(...)            -> GameState
 *   applyAction(state, pid, a) -> { state, error? }   (never mutates its input)
 *   applyHostAction(state, a)  -> { state, error? }
 *
 * The host browser owns the real GameState, applies actions from every
 * player, and broadcasts filtered views (see view.ts).
 */
import {
  buildMainDeck, buildVictoryDeck, defOf, itemDefOf, victoryDefOf, LIMITED_SLOTS,
  type Cond, type ItemDef, type Mods, type Num, type Op, type Resource, type Slot, type Trigger, type TriggerEvent,
} from '../cards';
import { Rng } from './rng';
import { compare, scoreAll, tagCount, teamScores, victoryValue } from './scoring';
import { CUSTOM, canActivateCustom, recentDiscards } from './custom';
import {
  DEFAULT_OPTIONS,
  type Action, type AnyOp, type BotLevel, type Ctx, type Decision, type Frame, type Fx, type GameOptions, type GameState,
  type HostAction, type PaymentOption, type PlayerState, type Resolution, type Trade,
} from './types';

export class GameError extends Error {}
type FxInput = Fx extends infer T ? (T extends Fx ? Omit<T, 'id'> : never) : never;
const fail = (key: string): never => {
  throw new GameError(key);
};

const PLAYER_COLORS = ['#e4572e', '#2e86ab', '#7bb661', '#f3a712', '#a05195', '#29bf9f', '#ef6f9a', '#6c757d'];
/** Teams mode: warm colours for Team A, cool ones for Team B. */
const TEAM_COLORS = [['#e4572e', '#f3a712', '#ef6f9a', '#c0392b'], ['#2e86ab', '#29bf9f', '#7bb661', '#6c5ce7']];
const LOG_LIMIT = 400;
const FX_LIMIT = 60;

/* ═══════════════════════════ creation ═══════════════════════════ */

export interface NewPlayer {
  id: string;
  name: string;
  isBot: boolean;
  /** Teams mode: 0 or 1. */
  team?: number;
  botLevel?: BotLevel;
}

/** Teams mode needs two non-empty teams of the same size. Returns an error key or null. */
export function teamsProblem(teams: (number | undefined)[]): string | null {
  const a = teams.filter((t) => t === 0).length, b = teams.filter((t) => t === 1).length;
  if (a + b !== teams.length) return 'err.teamsUnassigned';
  if (!a || a !== b) return 'err.teamsUneven';
  return null;
}

/** Same team (teams mode only). */
export function sameTeam(s: { options: { mode?: string } }, a: PlayerState, b: PlayerState): boolean {
  return s.options.mode === 'teams' && a.team !== undefined && a.team === b.team;
}

export function createGame(players: NewPlayer[], seed: number, opts: Partial<GameOptions> = {}): GameState {
  if (players.length < 2) fail('err.needTwoPlayers');
  const options = { ...DEFAULT_OPTIONS, ...opts };
  const teams = options.mode === 'teams';
  if (teams) {
    const problem = teamsProblem(players.map((p) => p.team));
    if (problem) fail(problem);
  }
  const teamIdx = [0, 0];
  const s: GameState = {
    version: 1,
    seed,
    options,
    phase: 'setup',
    pass: 1,
    round: 0,
    scoringStage: 0,
    players: players.map((np, i) => ({
      id: np.id,
      name: np.name,
      isBot: np.isBot,
      color: teams ? TEAM_COLORS[np.team!][teamIdx[np.team!]++ % 4] : PLAYER_COLORS[i % PLAYER_COLORS.length],
      ...(teams ? { team: np.team } : {}),
      ...(np.botLevel ? { botLevel: np.botLevel } : {}),
      connected: true,
      fish: options.startingFish,
      bravery: 0,
      wisdom: 0,
      vp: 0,
      items: [],
      victory: [],
      drawn: null,
      picked: false,
      hold: false,
      ready: false,
      staffValue: 6,
      nextRoll: null,
      nextItemFree: 0,
      resolutions: [],
    })),
    deck: [],
    discard: [],
    victoryDeck: [],
    victoryDiscard: [],
    trades: [],
    log: [],
    fx: [],
    gambler: {},
    copies: {},
    stats: {},
    final: null,
    nextId: 1,
  };
  const e = new Engine(s);
  s.deck = e.rng.shuffle(buildMainDeck());
  s.victoryDeck = e.rng.shuffle(buildVictoryDeck());
  e.log('log.gameStart', { n: players.length });
  for (const p of s.players) {
    e.drawVictory(p, options.victoryDrawSetup, true);
    e.enqueue(p, { kind: 'setup', vars: {} }, [{ op: '_victoryChoose', reason: 'keep', count: options.victoryKeep }]);
  }
  e.pumpAll();
  e.commit();
  return s;
}

/* ═══════════════════════════ public API ═══════════════════════════ */

export function applyAction(state: GameState, pid: string, action: Action): { state: GameState; error?: string } {
  return step(state, (e) => e.act(pid, action));
}

export function applyHostAction(state: GameState, action: HostAction): { state: GameState; error?: string } {
  return step(state, (e) => e.hostAct(action));
}

/**
 * Run one change on a copy of the state. Rule violations (GameError) are
 * returned as `error`. Anything else is an engine bug: it is logged and the
 * action is rejected with 'err.internal' so a bad message can't crash the host.
 */
function step(state: GameState, fn: (e: Engine) => void): { state: GameState; error?: string } {
  const s = structuredClone(state);
  const e = new Engine(s);
  try {
    fn(e);
    e.pumpAll();
    e.cleanup();
    e.commit();
    return { state: s };
  } catch (err) {
    if (err instanceof GameError) return { state, error: err.message };
    console.error('Klepto engine error', err);
    return { state, error: 'err.internal' };
  }
}

/** True when the current round is finished and the host may draw the next one. */
export function roundComplete(s: GameState): boolean {
  return (
    s.phase === 'selection' &&
    s.players.every((p) => p.picked && p.resolutions.length === 0 && !p.hold)
  );
}

/** Payment options for buying `uid` (empty = can't buy). Exposed for the UI. */
export function paymentOptions(s: GameState, pid: string, uid: string): PaymentOption[] {
  return new Engine(s).paymentOptions(s.players.find((p) => p.id === pid)!, uid);
}

export function canActivate(s: GameState, pid: string, uid: string): boolean {
  const e = new Engine(s);
  const p = s.players.find((q) => q.id === pid);
  return !!p && e.canActivate(p, uid);
}

export function slotCapacity(p: PlayerState, slot: Slot): number {
  return Engine.slotCap(p, slot);
}

/* ═══════════════════════════ engine ═══════════════════════════ */

export class Engine {
  rng: Rng;
  constructor(public s: GameState) {
    this.rng = new Rng(s.seed);
    s.stats ??= {}; // saves from older versions
  }
  commit() {
    this.s.seed = this.rng.seed;
  }

  /* ─────────── helpers ─────────── */

  player(pid: string): PlayerState {
    return this.s.players.find((p) => p.id === pid) ?? fail('err.noPlayer');
  }
  opponents(p: PlayerState): PlayerState[] {
    return this.s.players.filter((q) => q.id !== p.id);
  }
  id(): number {
    return this.s.nextId++;
  }
  log(key: string, params?: Record<string, string | number>, pid?: string) {
    this.s.log.push({ id: this.id(), round: this.s.round, key, params, pid });
    if (this.s.log.length > LOG_LIMIT) this.s.log.splice(0, this.s.log.length - LOG_LIMIT);
  }
  fx(f: FxInput) {
    this.s.fx.push({ ...f, id: this.id() } as Fx);
    if (this.s.fx.length > FX_LIMIT) this.s.fx.splice(0, this.s.fx.length - FX_LIMIT);
  }

  static mods(p: PlayerState): Mods[] {
    return p.items.map((u) => itemDefOf(u).mods).filter((m): m is Mods => !!m);
  }
  hasMod<K extends keyof Mods>(p: PlayerState, k: K): boolean {
    return Engine.mods(p).some((m) => !!m[k]);
  }
  static slotCap(p: PlayerState, slot: Slot): number {
    if (!LIMITED_SLOTS.includes(slot)) return Infinity;
    return 1 + Engine.mods(p).reduce((n, m) => n + (m.extraSlots?.[slot] ?? 0), 0);
  }

  /* ─────────── resources ─────────── */

  gain(p: PlayerState, res: Resource, n: number, src?: string) {
    n = Math.trunc(n);
    if (n === 0) return;
    let helmet: string | undefined;
    if (n < 0 && (res === 'bravery' || res === 'wisdom') && this.hasMod(p, 'lossToGain')) {
      n = -n;
      helmet = this.itemWith(p, 'lossToGain');
      this.trig(p, helmet);
    }
    if (res === 'vp' && n > 0) {
      const bonus = Engine.mods(p).reduce((k, m) => k + (m.vpGainBonus ?? 0), 0);
      if (bonus) {
        n += bonus;
        this.trig(p, this.itemWith(p, 'vpGainBonus'));
      }
    }
    const before = p[res];
    p[res] = Math.max(0, p[res] + n);
    const delta = p[res] - before;
    if (delta === 0) return;
    this.fx({ type: 'gain', pid: p.id, res, n: delta });
    this.log(delta > 0 ? 'log.gain' : 'log.lose', { p: `p:${p.id}`, n: Math.abs(delta), r: `r:${res}`, ...(src ? { c: `c:${src}` } : {}) }, p.id);
    if (src && p.items.includes(src)) this.stat(src, res, delta);
    if (helmet) this.stat(helmet, res, delta);
    if (res === 'vp' && delta > 0) {
      for (const u of p.items) {
        const w = itemDefOf(u).mods?.vpGainWisdom;
        if (!w || !p.items.includes(u)) continue;
        this.trig(p, u);
        this.gain(p, 'wisdom', w, u);
      }
    }
  }

  /** Add to an owned item's running totals (shown on the card). */
  stat(uid: string, key: string, n: number) {
    if (!n) return;
    const st = (this.s.stats[uid] ??= {});
    st[key] = (st[key] ?? 0) + n;
  }

  itemWith(p: PlayerState, k: keyof Mods): string | undefined {
    return p.items.find((u) => itemDefOf(u).mods?.[k]);
  }
  /** Show a "passive triggered" animation for an item. */
  trig(p: PlayerState, uid?: string) {
    if (!uid) return;
    this.fx({ type: 'trigger', pid: p.id, card: uid });
    if (p.items.includes(uid)) this.stat(uid, 'triggers', 1);
  }

  /* ─────────── numbers & conditions ─────────── */

  num(p: PlayerState, n: Num, ctx: Ctx): number {
    if (typeof n === 'number') return n;
    let v: number;
    switch (n.of) {
      case 'itemCount': v = p.items.length; break;
      case 'lastRollTotal': v = (ctx.lastRoll ?? []).reduce((a, b) => a + b, 0); break;
      case 'var': v = Number(ctx.vars[n.var ?? ''] ?? 0); break;
      default: v = p[n.of];
    }
    if (n.mul !== undefined) v *= n.mul;
    if (n.div !== undefined) v = Math.floor(v / n.div);
    if (n.add !== undefined) v += n.add;
    if (n.max !== undefined) v = Math.min(v, n.max);
    if (n.min !== undefined) v = Math.max(v, n.min);
    return v;
  }

  cond(p: PlayerState, c: Cond, ctx: Ctx): boolean {
    if ('all' in c) return c.all.every((x) => this.cond(p, x, ctx));
    if ('any' in c) return c.any.some((x) => this.cond(p, x, ctx));
    if ('not' in c) return !this.cond(p, c.not, ctx);
    if ('hasSlot' in c) return p.items.some((u) => itemDefOf(u).slot === c.hasSlot);
    if ('hasItems' in c) return p.items.length > 0;
    if ('itemCount' in c) return compare(p.items.length, c.itemCount, c.value);
    if ('tagCount' in c) return compare(tagCount(p, c.tagCount), c.cmp, c.value);
    if ('victoryCount' in c) return compare(p.victory.length, c.victoryCount, c.value);
    let v = p[c.stat];
    if (c.stat === 'bravery' && !c.raw && ctx.isEvent && this.hasMod(p, 'wisdomAsBraveryInEvents')) v = Math.max(v, p.wisdom);
    return compare(v, c.cmp, c.value);
  }

  /* ─────────── cards ─────────── */

  drawVictory(p: PlayerState, n: number, silent = false) {
    let drawn = 0;
    for (let i = 0; i < n; i++) {
      if (this.s.victoryDeck.length === 0) {
        if (this.s.victoryDiscard.length === 0) break;
        this.s.victoryDeck = this.rng.shuffle(this.s.victoryDiscard);
        this.s.victoryDiscard = [];
        this.log('log.victoryReshuffle');
      }
      p.victory.push(this.s.victoryDeck.pop()!);
      drawn++;
    }
    if (drawn && !silent) {
      this.fx({ type: 'victoryDraw', pid: p.id, n: drawn });
      this.log('log.drawVictory', { p: `p:${p.id}`, n: drawn }, p.id);
    }
  }

  discardVictory(p: PlayerState, uid: string) {
    const i = p.victory.indexOf(uid);
    if (i < 0) fail('err.notYourCard');
    p.victory.splice(i, 1);
    this.returnVictory([uid]);
  }

  /** Discarded Victory cards go back into the Victory deck, which is then shuffled. */
  returnVictory(uids: string[]) {
    if (!uids.length) return;
    this.s.victoryDeck = this.rng.shuffle([...this.s.victoryDeck, ...this.s.victoryDiscard, ...uids]);
    this.s.victoryDiscard = [];
  }

  /** Give an item to a player (purchase, trade, steal...). Slot overflow is fixed afterwards. */
  addItem(p: PlayerState, uid: string) {
    p.items.push(uid);
  }

  /** Remove an item from a player. By default it goes to the discard pile. */
  removeItem(p: PlayerState, uid: string, toDiscard = true, reasonKey = 'log.discardItem') {
    const i = p.items.indexOf(uid);
    if (i < 0) return;
    p.items.splice(i, 1);
    if (toDiscard) {
      delete this.s.stats[uid];
      this.s.discard.push(uid);
      this.fx({ type: 'discard', pid: p.id, card: uid });
      this.log(reasonKey, { p: `p:${p.id}`, c: `c:${uid}` }, p.id);
    }
    // Losing a Tower / Hanged Man may push you over a slot limit.
    if (this.overflowing(p)) this.enqueue(p, { kind: 'slots', vars: {} }, [{ op: '_fixSlots' }]);
  }

  overflowing(p: PlayerState): boolean {
    return LIMITED_SLOTS.some((sl) => p.items.filter((u) => itemDefOf(u).slot === sl).length > Engine.slotCap(p, sl));
  }

  /* ─────────── buying ─────────── */

  paymentOptions(p: PlayerState, uid: string): PaymentOption[] {
    const d = itemDefOf(uid);
    if (d.req && p[d.req.res] < d.req.min) return [];
    const mods = Engine.mods(p);
    const free = d.cost === 0 || mods.some((m) => m.freeTags?.some((t) => d.tags.includes(t)));
    if (free) return [{ kind: 'free' }];
    if (p.nextItemFree > 0) return [{ kind: 'free', chariot: true }];
    if (d.costUnit === 'vp') return p.vp >= d.cost ? [{ kind: 'vp', amount: d.cost }] : [];
    const opts: PaymentOption[] = [];
    const fishCost = mods.some((m) => m.halfOff) ? Math.ceil(d.cost / 2) : d.cost;
    if (p.fish >= fishCost) opts.push({ kind: 'fish', amount: fishCost });
    for (const m of mods) {
      const bp = m.braveryPrice;
      if (bp && bp.tags.some((t) => d.tags.includes(t)) && p.bravery >= bp.amount && !opts.some((o) => o.kind === 'bravery'))
        opts.push({ kind: 'bravery', amount: bp.amount });
    }
    return opts;
  }

  pay(p: PlayerState, o: PaymentOption) {
    switch (o.kind) {
      case 'fish': p.fish -= o.amount; break;
      case 'bravery': p.bravery -= o.amount; break; // spending is not "losing" (no Viking Helmet)
      case 'vp': p.vp -= o.amount; break;
      case 'free': if (o.chariot) p.nextItemFree--; break;
    }
  }

  /* ─────────── dice ─────────── */

  /** Roll n dice for p applying Takoyaki / Mythical Staff / Thinking Cap. */
  rollDice(p: PlayerState, n: number): number[] {
    const out: number[] = [];
    const dice = Engine.mods(p).map((m) => m.dice);
    for (let i = 0; i < n; i++) {
      let v: number;
      if (p.nextRoll !== null) {
        v = p.nextRoll;
        p.nextRoll = null;
        this.log('log.takoyakiUsed', { p: `p:${p.id}`, n: v }, p.id);
      } else if (dice.includes('choose')) {
        v = Math.min(6, Math.max(1, p.staffValue));
        this.trig(p, this.itemWithDice(p, 'choose'));
      } else if (dice.includes('advantage')) {
        v = Math.max(this.rng.die(), this.rng.die());
        this.trig(p, this.itemWithDice(p, 'advantage'));
      } else v = this.rng.die();
      out.push(v);
    }
    return out;
  }
  private itemWithDice(p: PlayerState, kind: Mods['dice']) {
    return p.items.find((u) => itemDefOf(u).mods?.dice === kind);
  }

  /* ─────────── triggers ─────────── */

  /**
   * Fire item triggers for `event`. If `r` is given (the player's active
   * resolution), trigger effects run next inside it; otherwise they are queued.
   */
  fire(p: PlayerState, event: TriggerEvent, info: { tags?: string[]; roll?: number; grog?: boolean; exclude?: string } = {}, r?: Resolution) {
    const frames: Frame[] = [];
    for (const uid of p.items) {
      if (uid === info.exclude) continue;
      const d = itemDefOf(uid);
      for (const t of d.triggers ?? []) {
        if (t.on !== event || !this.matches(t, info)) continue;
        this.trig(p, uid);
        this.log('log.trigger', { p: `p:${p.id}`, c: `c:${uid}` }, p.id);
        frames.push({ ops: t.ops, i: 0, src: uid });
        if (t.stockPayout) {
          // Stock Ticker: extra Fish on each Stock payout (credited to the Ticker).
          const bonus = Engine.mods(p).reduce((n, m) => n + (m.stockBonusFish ?? 0), 0);
          const ticker = this.itemWith(p, 'stockBonusFish');
          if (bonus) {
            this.trig(p, ticker);
            frames.push({ ops: [{ op: 'gain', res: 'fish', n: bonus }], i: 0, src: ticker });
          }
        }
      }
    }
    if (!frames.length) return;
    // frames run last-pushed first: reverse so the first item's effect runs first
    if (r) {
      for (const f of frames.reverse()) r.frames.push(f);
    } else {
      p.resolutions.unshift({ id: this.id(), ctx: { kind: 'trigger', vars: {} }, frames: frames.reverse(), pending: null });
    }
  }

  private matches(t: Trigger, info: { tags?: string[]; roll?: number; grog?: boolean }): boolean {
    const f = t.filter;
    if (!f) return true;
    if (f.tags && !f.tags.some((x) => info.tags?.includes(x))) return false;
    if (f.minRoll !== undefined && (info.roll ?? 0) < f.minRoll) return false;
    if (f.grog && !info.grog) return false;
    return true;
  }

  /* ─────────── resolutions ─────────── */

  /** Start a resolution on top (it becomes active immediately). */
  push(p: PlayerState, ctx: Ctx, ops: AnyOp[], src?: string): Resolution {
    const r: Resolution = { id: this.id(), ctx, frames: [{ ops, i: 0, src }], pending: null };
    p.resolutions.push(r);
    return r;
  }
  /** Queue a resolution to run after the current ones. */
  enqueue(p: PlayerState, ctx: Ctx, ops: AnyOp[], src?: string): Resolution {
    const r: Resolution = { id: this.id(), ctx, frames: [{ ops, i: 0, src }], pending: null };
    p.resolutions.unshift(r);
    return r;
  }

  active(p: PlayerState): Resolution | undefined {
    return p.resolutions[p.resolutions.length - 1];
  }

  /** Run p's effects until a decision is needed or nothing is left. */
  run(p: PlayerState) {
    for (let guard = 0; guard < 10000; guard++) {
      const r = this.active(p);
      if (!r || r.pending) return;
      const f = r.frames[r.frames.length - 1];
      if (!f) {
        p.resolutions.pop();
        continue;
      }
      if (f.i >= f.ops.length) {
        r.frames.pop();
        continue;
      }
      const op = f.ops[f.i++];
      const d = this.exec(p, r, f, op);
      if (d) {
        r.pending = d;
        r.pendingOp = op;
        return;
      }
    }
    throw new Error('Effect loop guard tripped');
  }

  /**
   * Run everyone until stable, then advance phases. One player's effect can
   * queue work for another (a Spar, Death on a Tower...), so loop until no
   * player has anything runnable left.
   */
  pumpAll() {
    for (let guard = 0; guard < 1000; guard++) {
      let ran = false;
      for (const p of this.s.players) {
        this.refreshStale(p);
        const r = this.active(p);
        if (r && !r.pending) {
          this.run(p);
          ran = true;
        }
      }
      if (!ran && !this.advancePhase()) return;
    }
    throw new GameError('err.internal');
  }

  /**
   * Another player's action (a trade, Death, The Magician, The High Priestess...)
   * can make a waiting decision out of date. Such a decision is asked again
   * with fresh options (re-running the op that asked it).
   */
  refreshStale(p: PlayerState): void {
    const r = this.active(p);
    const d = r?.pending;
    if (!r || !d || !r.pendingOp) return;
    const stale =
      (d.type === 'chooseOwnItem' && d.options.some((u) => !p.items.includes(u))) ||
      (d.type === 'chooseOpponentItem' && d.options.some((o) => !this.player(o.pid).items.includes(o.uid))) ||
      (d.type === 'chooseDiscardPile' && d.options.some((u) => !this.s.discard.includes(u))) ||
      (d.type === 'payment' && JSON.stringify(this.paymentOptions(p, d.card)) !== JSON.stringify(d.options));
    if (!stale) return;
    const f = r.frames[r.frames.length - 1];
    if (r.pendingOp.op !== '_fixSlots') f.i--; // _fixSlots already points at itself
    r.pending = null;
    r.pendingOp = undefined;
  }

  /* ─────────── op execution ─────────── */

  /** Execute one op. Returns a Decision to pause, or undefined to continue. */
  exec(p: PlayerState, r: Resolution, f: Frame, op: AnyOp): Decision | undefined {
    const ctx = r.ctx;
    const sub = (ops: AnyOp[] | undefined, src = f.src) => {
      if (ops?.length) r.frames.push({ ops, i: 0, src });
    };

    switch (op.op) {
      case 'gain':
        this.gain(p, op.res, this.num(p, op.n, ctx), f.src);
        return;
      case 'double':
        this.gain(p, op.res, p[op.res], f.src);
        return;
      case 'if':
        sub(this.cond(p, op.cond, ctx) ? op.then : op.else);
        return;
      case 'log':
        this.log(op.key, { p: `p:${p.id}`, ...op.params }, p.id);
        return;
      case 'choose': {
        const options = op.options.map((o) => ({ label: o.label, params: o.params, disabled: o.cond ? !this.cond(p, o.cond, ctx) : false }));
        const enabled = options.filter((o) => !o.disabled);
        if (enabled.length === 0) return;
        if (enabled.length === 1) {
          sub(op.options[options.indexOf(enabled[0])].ops);
          return;
        }
        return { type: 'choose', card: f.src ?? ctx.card, options };
      }
      case 'roll': {
        // Fishy Spear wins against Grogs, but the dice are still rolled (dice triggers fire).
        return { type: 'roll', dice: Math.max(0, this.num(p, op.dice ?? 1, ctx)), card: f.src ?? ctx.card };
      }
      case 'spar': {
        // Teams mode: you can only Spar the other team.
        const opps = this.opponents(p).filter((q) => !sameTeam(this.s, p, q));
        if (!opps.length) return;
        return { type: 'chooseOpponent', reason: 'pick.spar', options: opps.map((q) => q.id) };
      }
      case '_sparRoll':
        return { type: 'roll', dice: 1, card: f.src ?? ctx.card, spar: op.opp };
      case 'drawVictory':
        this.drawVictory(p, this.num(p, op.n, ctx));
        return;
      case 'drawDiscardVictory': {
        const n = op.n ?? 1;
        const k = op.discard ?? n;
        this.drawVictory(p, n);
        if (!p.victory.length || k <= 0) return;
        return { type: 'chooseVictory', reason: 'discard', count: Math.min(k, p.victory.length), options: [...p.victory] };
      }
      case 'discardOwnItem': {
        const options = p.items.filter((u) => !(op.excludeSelf && u === ctx.card));
        if (!options.length) {
          this.log('log.nothingToDiscard', { p: `p:${p.id}` }, p.id);
          return;
        }
        if (options.length === 1) {
          this.removeItem(p, options[0]);
          return;
        }
        return { type: 'chooseOwnItem', reason: 'discard', options };
      }
      case 'discardSelf':
        if (ctx.card) this.removeItem(p, ctx.card, true, 'log.usedCard');
        return;
      case 'pickOpponent': {
        const opps = this.opponents(p);
        if (opps.length === 1) {
          ctx.vars[op.into] = opps[0].id;
          return;
        }
        return { type: 'chooseOpponent', reason: op.reason, options: opps.map((q) => q.id) };
      }
      case 'pickOpponentItem': {
        const options = this.opponents(p).flatMap((q) => q.items.map((uid) => ({ pid: q.id, uid })));
        if (!options.length) {
          ctx.vars[op.into] = null;
          this.log('log.noTargets', { p: `p:${p.id}` }, p.id);
          return;
        }
        return { type: 'chooseOpponentItem', reason: op.reason, options };
      }
      case 'pickOwnItem': {
        const ex = op.exclude ? ctx.vars[op.exclude] : undefined;
        const options = p.items.filter((u) => u !== ex);
        if (!options.length) {
          ctx.vars[op.into] = null;
          return;
        }
        return { type: 'chooseOwnItem', reason: op.reason, options };
      }
      case 'pickNumber':
        return { type: 'chooseNumber', reason: op.reason, min: op.min, max: op.max };
      case 'custom': {
        const fn = CUSTOM[op.fn];
        if (!fn) throw new Error(`Unknown custom op ${op.fn}`);
        sub(fn(this, p, ctx, op.args ?? {}) ?? undefined);
        return;
      }

      /* ---- internal ---- */
      case '_buy': {
        const opts = this.paymentOptions(p, op.uid);
        if (!opts.length) {
          // can no longer afford (e.g. lost fish in a trade) -> card is discarded
          this.log('log.cantAfford', { p: `p:${p.id}`, c: `c:${op.uid}` }, p.id);
          this.s.discard.push(op.uid);
          if (p.drawn === op.uid) p.drawn = null;
          return;
        }
        if (op.payment !== undefined && opts[op.payment]) {
          this.completeBuy(p, r, op.uid, opts[op.payment]);
          return;
        }
        if (opts.length === 1) {
          this.completeBuy(p, r, op.uid, opts[0]);
          return;
        }
        return { type: 'payment', card: op.uid, options: opts };
      }
      case '_fixSlots': {
        for (const sl of LIMITED_SLOTS) {
          const inSlot = p.items.filter((u) => itemDefOf(u).slot === sl);
          const cap = Engine.slotCap(p, sl);
          if (inSlot.length <= cap) continue;
          const candidates = op.newest && cap > 0 ? inSlot.filter((u) => u !== op.newest) : inSlot;
          const excess = inSlot.length - cap;
          if (candidates.length <= excess) {
            for (const u of candidates.slice(0, excess)) this.removeItem(p, u, true, 'log.replaced');
            f.i--; // re-check (capacity may have changed)
            return;
          }
          f.i--; // come back to this op after the answer
          return { type: 'chooseOwnItem', reason: 'overflow', options: candidates };
        }
        return;
      }
      case '_victoryChoose':
        if (p.victory.length <= (op.reason === 'keep' ? op.count : 0)) return;
        return { type: 'chooseVictory', reason: op.reason, count: Math.min(op.count, p.victory.length), options: [...p.victory] };
      case '_ception': {
        for (let guard = 0; guard < 20; guard++) {
          const c = p.victory.find((u) => victoryDefOf(u).rule.type === 'ception');
          if (!c) break;
          const rule = victoryDefOf(c).rule as { draw: number };
          this.log('log.ception', { p: `p:${p.id}`, c: `c:${c}` }, p.id);
          // Draw first, then discard: if the deck must be reshuffled, this card can't draw itself back.
          p.victory.splice(p.victory.indexOf(c), 1);
          this.drawVictory(p, rule.draw);
          this.returnVictory([c]);
        }
        return;
      }
      case '_gambler': {
        const ops: AnyOp[] = [];
        for (const u of p.victory.filter((x) => victoryDefOf(x).rule.type === 'gambler')) {
          ops.push(
            { op: 'roll', dice: 1 },
            { op: 'custom', fn: 'gamblerSetX', args: { uid: u } },
            { op: 'roll', dice: { of: 'var', var: `gx_${u}` } },
            { op: 'custom', fn: 'gamblerSetTotal', args: { uid: u } },
          );
        }
        if (ops.length) r.frames.push({ ops, i: 0, src: p.victory.find((x) => victoryDefOf(x).rule.type === 'gambler') });
        return;
      }
      case '_copy': {
        const def = victoryDefOf(op.uid);
        const pool =
          def.rule.type === 'clone'
            ? p.victory.filter((u) => u !== op.uid).map((u) => ({ uid: u, owner: p.id }))
            : this.opponents(p).flatMap((q) => q.victory.map((u) => ({ uid: u, owner: q.id })));
        const options = pool
          .filter((o) => !victoryDefOf(o.uid).uncopyable)
          .map((o) => ({ ...o, value: victoryValue(this.s, p, victoryDefOf(o.uid), o.uid) ?? 0 }))
          .sort((a, b) => b.value - a.value);
        if (!options.length) return;
        return { type: 'chooseCopy', source: op.uid, options };
      }
      case '_view': {
        const target = this.player(String(ctx.vars.target));
        this.log('log.viewedVictory', { p: `p:${p.id}`, t: `p:${target.id}` }, p.id);
        return { type: 'viewVictory', target: target.id, cards: [...target.victory] };
      }
      case '_pickDiscard': {
        const options = recentDiscards(this.s, op.recent, ctx.card).filter((u) => defOf(u).kind === 'item');
        if (!options.length) {
          this.log('log.noTargets', { p: `p:${p.id}` }, p.id);
          return;
        }
        return { type: 'chooseDiscardPile', options };
      }
      case '_fire':
        this.fire(p, op.event, { tags: op.tags, exclude: op.exclude }, r);
        return;
      case '_distribute': {
        // With many players "at least 5 each" may exceed the total: lower the minimum so it stays possible.
        const min = Math.min(op.min, Math.floor(op.total / this.s.players.length));
        return { type: 'distributeFish', total: op.total, min, players: this.s.players.map((q) => q.id) };
      }
    }
  }

  completeBuy(p: PlayerState, r: Resolution, uid: string, pay: PaymentOption) {
    this.pay(p, pay);
    this.creditSavings(p, uid, pay);
    if (p.drawn === uid) p.drawn = null;
    if (pay.kind === 'free' && pay.chariot) this.log('log.chariotUsed', { p: `p:${p.id}` }, p.id);
    this.addItem(p, uid);
    this.fx({ type: 'buy', pid: p.id, card: uid });
    this.log('log.buy', { p: `p:${p.id}`, c: `c:${uid}`, pay: pay.kind === 'free' ? 'free' : `${pay.amount} ${pay.kind}` }, p.id);
    const d = itemDefOf(uid);
    // Executed in this order: slot replacement, on-purchase effect, "when you buy" triggers
    // (frames run last-pushed first). Triggers are collected only when they run, so a
    // collar that was just replaced doesn't fire.
    r.frames.push({ ops: [{ op: '_fire', event: 'buyItem', tags: d.tags, exclude: uid }], i: 0, src: uid });
    if (d.onPurchase?.length) r.frames.push({ ops: d.onPurchase, i: 0, src: uid });
    r.frames.push({ ops: [{ op: '_fixSlots', newest: uid }], i: 0, src: uid });
  }

  /** Discount Ticket / Sailor Collar / Brave Collar: remember how many Fish they saved. */
  private creditSavings(p: PlayerState, uid: string, pay: PaymentOption) {
    const d = itemDefOf(uid);
    if (d.costUnit === 'vp' || d.cost <= 0) return;
    if (pay.kind === 'free' && !pay.chariot) {
      const giver = p.items.find((u) => itemDefOf(u).mods?.freeTags?.some((t) => d.tags.includes(t)));
      if (giver) {
        this.trig(p, giver);
        this.stat(giver, 'saved', d.cost);
      }
    } else if (pay.kind === 'bravery') {
      // Brave Collar: credit the Fish price it replaced.
      const giver = p.items.find((u) => itemDefOf(u).mods?.braveryPrice?.tags.some((t) => d.tags.includes(t)));
      if (giver) {
        this.trig(p, giver);
        this.stat(giver, 'saved', Engine.mods(p).some((m) => m.halfOff) ? Math.ceil(d.cost / 2) : d.cost);
      }
    } else if (pay.kind === 'fish' && pay.amount < d.cost) {
      const giver = this.itemWith(p, 'halfOff');
      if (giver) {
        this.trig(p, giver);
        this.stat(giver, 'saved', d.cost - pay.amount);
      }
    }
  }

  /** Apply the result of a roll (or an automatic win). */
  finishRoll(p: PlayerState, r: Resolution, f: Frame, op: Extract<Op, { op: 'roll' }>, values: number[], autoWin = false) {
    const ctx = r.ctx;
    ctx.lastRoll = values;
    const hasCheck = op.atLeast !== undefined || op.orCond !== undefined;
    const success = autoWin || !hasCheck ||
      (op.atLeast !== undefined && values.length > 0 && values[0] >= op.atLeast) ||
      (op.orCond !== undefined && this.cond(p, op.orCond, ctx));

    if (values.length) this.fx({ type: 'dice', pid: p.id, values, card: f.src ?? ctx.card, success: hasCheck ? success : undefined });
    if (values.length) this.log('log.roll', { p: `p:${p.id}`, v: values.join(', ') }, p.id);

    // Execution order: dieRolled triggers, battle/roll-fail triggers, then the card's branch.
    const branch = success ? op.onSuccess : op.onFail;
    if (branch?.length) r.frames.push({ ops: branch, i: 0, src: f.src });

    let good = success;
    if (op.decidesBattle && ctx.isBattle) {
      const won = op.winOn === 'fail' ? !success : success;
      good = won;
      ctx.battleWon = won;
      this.fx({ type: 'battle', pid: p.id, won, card: ctx.card });
      this.log(won ? 'log.battleWon' : 'log.battleLost', { p: `p:${p.id}` }, p.id);
      if (won) this.fire(p, 'battleWin', { grog: ctx.grog }, r);
    }
    if (hasCheck && !good && !autoWin) this.fire(p, 'rollFail', {}, r);
    for (const v of [...values].reverse()) this.fire(p, 'dieRolled', { roll: v }, r);
  }

  /* ─────────── answering decisions ─────────── */

  answer(p: PlayerState, value: unknown) {
    const r = this.active(p);
    if (!r?.pending) fail('err.nothingToAnswer');
    const d = r!.pending!;
    const f = r!.frames[r!.frames.length - 1];
    const op = r!.pendingOp!;
    r!.pendingOp = undefined;
    const ctx = r!.ctx;
    const oneOf = <T,>(arr: T[], v: unknown): T => (arr.includes(v as T) ? (v as T) : fail('err.badAnswer'));
    const index = (v: unknown): number => (typeof v === 'number' && Number.isInteger(v) ? v : fail('err.badAnswer'));

    switch (d.type) {
      case 'choose': {
        const idx = index(value);
        if (!d.options[idx] || d.options[idx].disabled) fail('err.badAnswer');
        r!.pending = null;
        const o = (op as Extract<Op, { op: 'choose' }>).options[idx];
        this.log('log.chose', { p: `p:${p.id}`, o: o.label, ...(o.params ?? {}) }, p.id);
        if (o.ops.length) r!.frames.push({ ops: o.ops, i: 0, src: f.src });
        return;
      }
      case 'roll': {
        r!.pending = null;
        if (op.op === '_sparRoll') return this.resolveSpar(p, r!, f, op.opp, op.reward);
        const rop = op as Extract<Op, { op: 'roll' }>;
        const values = this.rollDice(p, d.dice);
        const auto = !!rop.decidesBattle && !!r!.ctx.grog && this.hasMod(p, 'autoWinGrog');
        if (auto) {
          this.trig(p, this.itemWith(p, 'autoWinGrog'));
          this.log('log.autoWin', { p: `p:${p.id}`, c: `c:${this.itemWith(p, 'autoWinGrog')}` }, p.id);
        }
        return this.finishRoll(p, r!, f, rop, values, auto);
      }
      case 'chooseOpponent': {
        const pid = oneOf(d.options, value);
        r!.pending = null;
        if (op.op === 'spar') {
          this.log('log.sparChallenge', { p: `p:${p.id}`, t: `p:${pid}` }, p.id);
          r!.frames.push({ ops: [{ op: '_sparRoll', opp: pid, reward: op.reward }], i: 0, src: f.src });
        } else if (op.op === 'pickOpponent') ctx.vars[op.into] = pid;
        return;
      }
      case 'chooseOwnItem': {
        const uid = oneOf(d.options, value);
        r!.pending = null;
        if (op.op === 'pickOwnItem') ctx.vars[op.into] = uid;
        else if (op.op === '_fixSlots') this.removeItem(p, uid, true, 'log.replaced');
        else this.removeItem(p, uid);
        return;
      }
      case 'chooseOpponentItem': {
        const opt = d.options.find((o) => o.uid === value) ?? fail('err.badAnswer');
        r!.pending = null;
        if (op.op === 'pickOpponentItem') ctx.vars[op.into] = opt;
        return;
      }
      case 'chooseNumber': {
        const n = index(value);
        if (n < d.min || n > d.max) fail('err.badAnswer');
        r!.pending = null;
        if (op.op === 'pickNumber') ctx.vars[op.into] = n;
        return;
      }
      case 'chooseVictory': {
        const arr = Array.isArray(value) ? (value as string[]) : fail('err.badAnswer');
        if (arr.length !== d.count || new Set(arr).size !== d.count || arr.some((u) => !d.options.includes(u))) fail('err.badAnswer');
        r!.pending = null;
        if (d.reason === 'keep') {
          for (const u of d.options) if (!arr.includes(u)) {
            p.victory.splice(p.victory.indexOf(u), 1);
            this.s.victoryDeck.push(u); // returned; deck is shuffled once everyone has chosen
          }
          this.log('log.keptVictory', { p: `p:${p.id}`, n: arr.length }, p.id);
        } else {
          for (const u of arr) p.victory.splice(p.victory.indexOf(u), 1);
          this.returnVictory(arr);
          this.log('log.discardedVictory', { p: `p:${p.id}`, n: arr.length }, p.id);
        }
        return;
      }
      case 'chooseDiscardPile': {
        const uid = oneOf(d.options, value);
        r!.pending = null;
        this.s.discard.splice(this.s.discard.lastIndexOf(uid), 1);
        this.addItem(p, uid);
        this.log('log.tookFromDiscard', { p: `p:${p.id}`, c: `c:${uid}` }, p.id);
        r!.frames.push({ ops: [{ op: '_fixSlots', newest: uid }], i: 0 });
        return;
      }
      case 'distributeFish': {
        const m = (value ?? {}) as Record<string, number>;
        const vals = d.players.map((pid) => Math.trunc(Number(m[pid] ?? 0)));
        if (vals.some((v) => !(v >= d.min)) || vals.reduce((a, b) => a + b, 0) !== d.total) fail('err.badDistribution');
        r!.pending = null;
        d.players.forEach((pid, i) => this.gain(this.player(pid), 'fish', vals[i], ctx.card));
        return;
      }
      case 'viewVictory':
        r!.pending = null;
        return;
      case 'payment': {
        const idx = index(value);
        if (!d.options[idx]) fail('err.badAnswer');
        r!.pending = null;
        this.completeBuy(p, r!, d.card, d.options[idx]);
        return;
      }
      case 'chooseCopy': {
        const opt = d.options.find((o) => o.uid === value) ?? fail('err.badAnswer');
        r!.pending = null;
        this.s.copies[d.source] = opt.uid;
        this.log('log.copied', { p: `p:${p.id}`, c: `c:${d.source}`, t: `c:${opt.uid}` }, p.id);
        return;
      }
    }
  }

  /* ─────────── spar ─────────── */

  resolveSpar(p: PlayerState, r: Resolution, f: Frame, oppId: string, reward: Op[]) {
    const q = this.player(oppId);
    this.fx({ type: 'spar', pid: p.id, target: q.id });
    // Both players battle.
    this.fire(q, 'battle', {});
    const autoP = this.hasMod(p, 'autoWinSpar');
    const autoQ = this.hasMod(q, 'autoWinSpar');
    let winner: PlayerState, loser: PlayerState;
    if (autoP !== autoQ) {
      winner = autoP ? p : q;
      loser = autoP ? q : p;
      this.trig(winner, this.itemWith(winner, 'autoWinSpar'));
      this.log('log.autoWin', { p: `p:${winner.id}`, c: `c:${this.itemWith(winner, 'autoWinSpar')}` }, winner.id);
    } else {
      let a = 0, b = 0;
      for (let guard = 0; guard < 50; guard++) {
        [a] = this.rollDice(p, 1);
        [b] = this.rollDice(q, 1);
        this.fx({ type: 'dice', pid: p.id, values: [a], card: f.src });
        this.fx({ type: 'dice', pid: q.id, values: [b], card: f.src });
        this.log('log.sparRoll', { p: `p:${p.id}`, a, t: `p:${q.id}`, b }, p.id);
        this.fire(q, 'dieRolled', { roll: b });
        // the challenger's die triggers run inside the current resolution
        this.fire(p, 'dieRolled', { roll: a }, r);
        if (a !== b) break;
        this.log('log.sparTie');
        if (p.nextRoll === null && q.nextRoll === null && p.staffValue === q.staffValue &&
            Engine.mods(p).some((m) => m.dice === 'choose') && Engine.mods(q).some((m) => m.dice === 'choose')) {
          // Both fixed by Mythical Staffs at the same value: nobody can win.
          a = b = 0;
          break;
        }
      }
      if (a === b) {
        this.log('log.sparDraw');
        return;
      }
      winner = a > b ? p : q;
      loser = a > b ? q : p;
    }
    this.log('log.sparWin', { p: `p:${winner.id}`, t: `p:${loser.id}` }, winner.id);
    this.fx({ type: 'battle', pid: p.id, won: winner === p, card: r.ctx.card });
    this.fx({ type: 'battle', pid: q.id, won: winner === q, card: r.ctx.card });
    r.ctx.battleWon = winner === p;
    if (winner === p) {
      r.frames.push({ ops: reward, i: 0, src: f.src });
      this.fire(p, 'battleWin', {}, r);
      this.fire(q, 'rollFail', {});
    } else {
      this.enqueue(q, { kind: 'trigger', card: r.ctx.card, isBattle: true, vars: {} }, reward, r.ctx.card);
      this.fire(q, 'battleWin', {});
      this.fire(p, 'rollFail', {}, r);
    }
  }

  /* ─────────── activation ─────────── */

  canActivate(p: PlayerState, uid: string): boolean {
    if (!p.items.includes(uid)) return false;
    const d = itemDefOf(uid);
    if (!d.activated) return false;
    // Ruling 4.1: during the Drawing phase and the Final call, and in response to any "Roll!"
    // prompt (that includes Ultimate Gambler's rolls during scoring).
    const top = this.active(p);
    const atRoll = top?.pending?.type === 'roll';
    if (!(this.s.phase === 'selection' || this.s.phase === 'final' || (this.s.phase === 'scoring' && atRoll))) return false;
    // Only allowed with nothing in progress, or in response to a roll prompt (e.g. Takoyaki).
    if (top && !atRoll) return false;
    const ctx: Ctx = { kind: 'activate', card: uid, vars: {} };
    if (d.activated.cond && !this.cond(p, d.activated.cond, ctx)) return false;
    return canActivateCustom(this, p, d);
  }

  /* ─────────── actions ─────────── */

  act(pid: string, a: Action) {
    const p = this.player(pid);
    const s = this.s;
    if (!a || typeof a !== 'object') fail('err.badAnswer');
    switch (a.type) {
      case 'pick': {
        if (a.option !== 'main' && a.option !== 'or') fail('err.badAnswer');
        if (s.phase !== 'selection') fail('err.wrongPhase');
        if (!p.drawn || p.picked) fail('err.alreadyPicked');
        if (p.resolutions.length) fail('err.busy');
        const uid = p.drawn!;
        const d = defOf(uid);
        if (a.option === 'main' && d.kind === 'item' && !this.paymentOptions(p, uid).length) fail('err.cantAfford');
        p.picked = true;
        const ctx: Ctx = { kind: 'pick', card: uid, vars: {} };
        if (d.kind === 'item') {
          if (a.option === 'main') {
            this.push(p, ctx, [{ op: '_buy', uid }], uid);
          } else {
            s.discard.push(uid);
            this.log('log.pickOr', { p: `p:${p.id}`, c: `c:${uid}` }, p.id);
            this.push(p, ctx, d.orOps, uid);
          }
        } else if (d.kind === 'battle') {
          s.discard.push(uid);
          if (a.option === 'main') {
            ctx.isBattle = true;
            ctx.grog = !!d.grog;
            this.log('log.pickBattle', { p: `p:${p.id}`, c: `c:${uid}` }, p.id);
            const r = this.push(p, ctx, d.ops, uid);
            this.fire(p, 'battle', { grog: d.grog }, r);
          } else {
            this.log('log.pickOr', { p: `p:${p.id}`, c: `c:${uid}` }, p.id);
            const r = this.push(p, ctx, d.orOps, uid);
            this.fire(p, 'skipBattle', {}, r);
          }
        } else if (d.kind === 'event') {
          s.discard.push(uid);
          ctx.isEvent = a.option === 'main';
          this.log(a.option === 'main' ? 'log.pickEvent' : 'log.pickOr', { p: `p:${p.id}`, c: `c:${uid}` }, p.id);
          this.push(p, ctx, a.option === 'main' ? d.ops : d.orOps, uid);
        }
        p.drawn = d.kind === 'item' && a.option === 'main' ? uid : null;
        return;
      }
      case 'answer':
        this.answer(p, a.value);
        return;
      case 'activate': {
        if (!this.canActivate(p, a.uid)) fail('err.cantActivate');
        const d = itemDefOf(a.uid);
        this.fx({ type: 'trigger', pid: p.id, card: a.uid });
        this.log('log.activate', { p: `p:${p.id}`, c: `c:${a.uid}` }, p.id);
        this.push(p, { kind: 'activate', card: a.uid, vars: {} }, d.activated!.ops, a.uid);
        return;
      }
      case 'setStaff':
        if (!Number.isInteger(a.value) || a.value < 1 || a.value > 6) fail('err.badAnswer');
        p.staffValue = a.value;
        return;
      case 'hold':
        p.hold = !!a.value;
        return;
      case 'ready':
        if (s.phase !== 'final') fail('err.wrongPhase');
        p.ready = !!a.value;
        return;
      case 'proposeTrade': {
        if (!(s.phase === 'selection' || s.phase === 'final')) fail('err.wrongPhase');
        const q = this.player(String(a.to));
        if (q.id === p.id) fail('err.badTrade');
        const give = cleanSide(a.give), get = cleanSide(a.get);
        this.validateTradeSide(p, give);
        this.validateTradeSide(q, get);
        if (!give.fish && !give.items.length && !get.fish && !get.items.length) fail('err.emptyTrade');
        if (s.trades.filter((t) => t.from === p.id).length >= 5) fail('err.tooManyTrades');
        const t: Trade = { id: this.id(), from: p.id, to: q.id, give, get };
        s.trades.push(t);
        this.log('log.tradeProposed', { p: `p:${p.id}`, t: `p:${q.id}` }, p.id);
        return;
      }
      case 'respondTrade': {
        const t = s.trades.find((x) => x.id === a.id) ?? fail('err.noTrade');
        if (t.to !== p.id) fail('err.noTrade');
        if (a.accept && !(s.phase === 'selection' || s.phase === 'final')) fail('err.wrongPhase');
        s.trades = s.trades.filter((x) => x.id !== t.id);
        if (!a.accept) {
          this.log('log.tradeDeclined', { p: `p:${p.id}`, t: `p:${t.from}` }, p.id);
          return;
        }
        const from = this.player(t.from);
        this.validateTradeSide(from, t.give);
        this.validateTradeSide(p, t.get);
        this.transfer(from, p, t.give);
        this.transfer(p, from, t.get);
        this.log('log.tradeDone', { p: `p:${from.id}`, t: `p:${p.id}` }, p.id);
        for (const x of [from, p]) if (this.overflowing(x)) this.enqueue(x, { kind: 'slots', vars: {} }, [{ op: '_fixSlots' }]);
        return; // offers that became impossible are removed by cleanup()
      }
      case 'cancelTrade': {
        const t = s.trades.find((x) => x.id === a.id) ?? fail('err.noTrade');
        if (t.from !== p.id) fail('err.noTrade');
        s.trades = s.trades.filter((x) => x.id !== t.id);
        return;
      }
    }
  }

  /** After every action: drop trade offers that can no longer be carried out. */
  cleanup() {
    this.s.trades = this.s.trades.filter((t) => this.tradeStillValid(t));
  }

  validateTradeSide(p: PlayerState, side: Trade['give']) {
    if (!Number.isInteger(side.fish) || side.fish < 0 || side.fish > p.fish) fail('err.badTrade');
    if (new Set(side.items).size !== side.items.length || side.items.some((u) => !p.items.includes(u))) fail('err.badTrade');
  }
  tradeStillValid(t: Trade): boolean {
    try {
      this.validateTradeSide(this.player(t.from), t.give);
      this.validateTradeSide(this.player(t.to), t.get);
      return true;
    } catch {
      return false;
    }
  }
  transfer(a: PlayerState, b: PlayerState, side: Trade['give']) {
    a.fish -= side.fish;
    b.fish += side.fish;
    for (const u of side.items) {
      a.items.splice(a.items.indexOf(u), 1);
      b.items.push(u);
    }
  }

  hostAct(a: HostAction) {
    switch (a.type) {
      case 'setConnected':
        this.player(a.pid).connected = a.connected;
        return;
      case 'setBot': {
        const p = this.player(a.pid);
        p.isBot = a.isBot;
        if (a.isBot) p.botLevel ??= 'regular'; // a stand-in for a human plays reasonably well
        return;
      }
      case 'advanceRound':
        if (!roundComplete(this.s)) fail('err.roundNotComplete');
        this.startRound();
        return;
    }
  }

  /* ─────────── phases ─────────── */

  private allIdle(): boolean {
    return this.s.players.every((p) => p.resolutions.length === 0);
  }

  /** Returns true if the phase changed (so pumpAll runs again). */
  advancePhase(): boolean {
    const s = this.s;
    switch (s.phase) {
      case 'setup':
        if (!this.allIdle()) return false;
        s.victoryDeck = this.rng.shuffle(s.victoryDeck);
        s.phase = 'selection';
        this.log('log.phaseSelection', { n: 1 });
        this.startRound();
        return true;
      case 'midVictory':
        if (!this.allIdle()) return false;
        s.deck = this.rng.shuffle(s.discard);
        s.discard = [];
        s.pass = 2;
        s.phase = 'selection';
        this.log('log.phaseSelection', { n: 2 });
        this.startRound();
        return true;
      case 'final':
        if (!this.allIdle() || !s.players.every((p) => p.ready)) return false;
        s.phase = 'scoring';
        s.scoringStage = 1;
        s.trades = [];
        this.log('log.phaseScoring');
        for (const p of s.players) this.enqueue(p, { kind: 'scoring', vars: {} }, [{ op: '_ception' }, { op: '_gambler' }]);
        return true;
      case 'scoring':
        if (!this.allIdle()) return false;
        if (s.scoringStage === 1) {
          s.scoringStage = 2;
          for (const p of s.players) {
            const ops: AnyOp[] = p.victory
              .filter((u) => ['clone', 'parasite'].includes(victoryDefOf(u).rule.type))
              .map((u) => ({ op: '_copy', uid: u }));
            if (ops.length) this.enqueue(p, { kind: 'scoring', vars: {} }, ops);
          }
          return true;
        }
        s.final = scoreAll(s);
        s.phase = 'gameOver';
        if (s.options.mode === 'teams') {
          s.teamFinal = teamScores(s);
          const [a, b] = s.teamFinal;
          if (a.score === b.score) this.log('log.teamTie', { n: a.score });
          else this.log('log.teamGameOver', { team: a.team, n: a.score, m: b.score });
        } else this.log('log.gameOver', { p: `p:${s.final[0].pid}`, n: s.final[0].total });
        return true;
      default:
        return false;
    }
  }

  startRound() {
    const s = this.s;
    s.round++;
    for (const p of s.players) {
      p.drawn = null;
      p.picked = false;
    }
    if (s.deck.length < s.players.length) {
      if (s.deck.length) {
        this.log('log.deckLeftover', { n: s.deck.length });
        s.discard.push(...s.deck);
        s.deck = [];
      }
      if (s.pass === 1) {
        s.phase = 'midVictory';
        this.log('log.phaseMid');
        for (const p of s.players) {
          this.drawVictory(p, s.options.victoryDrawMid);
          this.enqueue(p, { kind: 'mid', vars: {} }, [{ op: '_victoryChoose', reason: 'discard', count: s.options.victoryDiscardMid }]);
        }
      } else {
        s.phase = 'final';
        for (const p of s.players) p.ready = false;
        this.log('log.phaseFinal');
      }
      return;
    }
    this.log('log.round', { n: s.round, left: s.deck.length - s.players.length });
    for (const p of s.players) {
      p.drawn = s.deck.pop()!;
      this.log('log.drew', { p: `p:${p.id}`, c: `c:${p.drawn}` }, p.id);
    }
  }
}

/** Normalise one side of a trade sent by a client (rejecting malformed data). */
function cleanSide(x: unknown): Trade['give'] {
  const o = (x ?? {}) as { fish?: unknown; items?: unknown };
  const fish = o.fish === undefined ? 0 : o.fish;
  const items = o.items === undefined ? [] : o.items;
  if (typeof fish !== 'number' || !Array.isArray(items) || items.some((u) => typeof u !== 'string')) fail('err.badTrade');
  return { fish: fish as number, items: [...(items as string[])] };
}

/** Convenience for UI: the active decision for a player, if any. */
export function pendingDecision(p: PlayerState): Decision | null {
  return p.resolutions[p.resolutions.length - 1]?.pending ?? null;
}

export type { ItemDef };
