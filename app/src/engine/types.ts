import type { Op, Resource, TriggerEvent } from '../cards/types';

export type Phase =
  | 'setup' // everyone draws 3 Victory cards and keeps 2
  | 'selection' // rounds of drawing from the main deck
  | 'midVictory' // after the 1st pass: draw 3 Victory cards, discard 2
  | 'final' // after the 2nd pass: last trades / activations, then Ready
  | 'scoring' // end-game Victory card resolution (Victory-Ception, Gambler, Clone...)
  | 'gameOver';

/* ─────────── decisions a player may be asked to make ─────────── */

export interface ChoiceOption {
  label: string; // UI i18n key
  params?: Record<string, string | number>;
  disabled?: boolean;
}

export type PaymentOption =
  | { kind: 'fish'; amount: number }
  | { kind: 'bravery'; amount: number }
  | { kind: 'vp'; amount: number }
  | { kind: 'free'; chariot?: boolean };

export type Decision =
  | { type: 'choose'; card?: string; options: ChoiceOption[] } // answer: option index
  | { type: 'roll'; dice: number; card?: string; spar?: string /* opponent pid */ } // answer: null
  | { type: 'chooseOwnItem'; reason: string; options: string[] } // answer: uid
  | { type: 'chooseOpponent'; reason: string; options: string[] } // answer: pid
  | { type: 'chooseOpponentItem'; reason: string; options: { pid: string; uid: string }[] } // answer: uid
  | { type: 'chooseNumber'; reason: string; min: number; max: number } // answer: number
  | { type: 'chooseVictory'; reason: 'keep' | 'discard'; count: number; options: string[] } // answer: uid[] (the chosen ones)
  | { type: 'chooseDiscardPile'; options: string[] } // answer: uid
  | { type: 'distributeFish'; total: number; min: number; players: string[] } // answer: Record<pid, number>
  | { type: 'viewVictory'; target: string; cards: string[] } // answer: null (acknowledge)
  | { type: 'payment'; card: string; options: PaymentOption[] } // answer: option index
  | { type: 'chooseCopy'; source: string; options: { uid: string; owner: string; value: number }[] }; // answer: uid

/* ─────────── effect execution (serialisable "call stack") ─────────── */

/** Ops only the engine creates (never written in card definitions). */
export type InternalOp =
  | { op: '_buy'; uid: string; payment?: number }
  | { op: '_fixSlots'; newest?: string }
  | { op: '_sparRoll'; opp: string; reward: Op[] }
  | { op: '_victoryChoose'; reason: 'keep' | 'discard'; count: number }
  | { op: '_ception' }
  | { op: '_gambler' }
  | { op: '_copy'; uid: string }
  | { op: '_view' }
  | { op: '_pickDiscard'; recent: number }
  | { op: '_distribute'; total: number; min: number }
  | { op: '_fire'; event: TriggerEvent; tags?: string[]; exclude?: string };

export type AnyOp = Op | InternalOp;

export interface Frame {
  ops: AnyOp[];
  i: number;
  /** Card (uid) whose text produced these ops — for logs & animations. */
  src?: string;
}

export interface Ctx {
  kind: 'pick' | 'activate' | 'trigger' | 'setup' | 'mid' | 'scoring' | 'slots' | 'trade';
  /** The card being resolved (drawn card / activated item). */
  card?: string;
  isEvent?: boolean;
  isBattle?: boolean;
  grog?: boolean;
  battleWon?: boolean;
  lastRoll?: number[];
  vars: Record<string, unknown>;
}

export interface Resolution {
  id: number;
  ctx: Ctx;
  frames: Frame[];
  pending: Decision | null;
  /** The op that asked the pending decision (answers are applied to it). */
  pendingOp?: AnyOp;
}

/* ─────────── players & game ─────────── */

export interface PlayerState {
  id: string;
  name: string;
  isBot: boolean;
  color: string;
  connected: boolean;

  fish: number;
  bravery: number;
  wisdom: number;
  /** Victory Points earned during the game. */
  vp: number;

  items: string[]; // card uids
  victory: string[]; // card uids (hidden from others; visible to teammates)

  /** Teams mode: 0 = Team A, 1 = Team B. Undefined in classic games. */
  team?: number;
  /** How a bot plays (also used when a bot takes over a seat). */
  botLevel?: BotLevel;

  drawn: string | null; // card drawn this round
  picked: boolean; // has chosen an option for `drawn`
  hold: boolean; // asks the table to wait before the next round
  ready: boolean; // final phase: done

  staffValue: number; // Mythical Staff setting (1-6)
  nextRoll: number | null; // Takoyaki
  nextItemFree: number; // The Chariot charges

  /** Effects being resolved; the LAST one is active. Queued ones wait at the front. */
  resolutions: Resolution[];
}

export interface Trade {
  id: number;
  from: string;
  to: string;
  give: { fish: number; items: string[] }; // from -> to
  get: { fish: number; items: string[] }; // to -> from
}

export interface LogEntry {
  id: number;
  round: number;
  key: string; // UI i18n key "log.*"
  /** Param conventions: values "p:<pid>" = player, "c:<uid or defId>" = card, "r:<resource>" = resource. */
  params?: Record<string, string | number>;
  pid?: string;
}

export type Fx =
  | { id: number; type: 'dice'; pid: string; values: number[]; card?: string; success?: boolean }
  | { id: number; type: 'trigger'; pid: string; card: string }
  | { id: number; type: 'gain'; pid: string; res: Resource; n: number }
  | { id: number; type: 'buy'; pid: string; card: string }
  | { id: number; type: 'discard'; pid: string; card: string }
  | { id: number; type: 'battle'; pid: string; won: boolean; card?: string }
  | { id: number; type: 'victoryDraw'; pid: string; n: number }
  /** a Spar starts: pid challenged target (the target's die is rolled for them) */
  | { id: number; type: 'spar'; pid: string; target: string };

export interface ScoreLine {
  source: string; // card uid, or 'vp' / 'items'
  label: string; // i18n key
  params?: Record<string, string | number>;
  points: number;
}

export interface FinalScore {
  pid: string;
  total: number;
  lines: ScoreLine[];
}

export type GameMode = 'classic' | 'teams';
export type BotLevel = 'beginner' | 'regular' | 'challenge';
export const BOT_LEVELS: BotLevel[] = ['beginner', 'regular', 'challenge'];

/** Teams mode result: the team score is the geometric mean of its members' totals. */
export interface TeamScore {
  team: number;
  score: number;
  members: string[];
}

export interface GameOptions {
  /** 'teams': two equal teams; a team scores (A × B × …)^(1/n). */
  mode: GameMode;
  startingFish: number;
  victoryKeep: number; // keep 2 of 3 at setup
  victoryDrawSetup: number;
  victoryDrawMid: number;
  victoryDiscardMid: number;
  /** Delay (ms) the host waits after a round is complete before drawing the next. */
  roundDelayMs: number;
}

export const DEFAULT_OPTIONS: GameOptions = {
  mode: 'classic',
  startingFish: 25,
  victoryKeep: 2,
  victoryDrawSetup: 3,
  victoryDrawMid: 3,
  victoryDiscardMid: 2,
  roundDelayMs: 1200,
};

export interface GameState {
  version: 1;
  seed: number;
  options: GameOptions;
  phase: Phase;
  pass: 1 | 2;
  round: number;
  /** Number of the end-game scoring stage (1 = Ception/Gambler, 2 = copy choices). */
  scoringStage: number;

  players: PlayerState[];
  deck: string[]; // main deck, top = last
  discard: string[]; // most recent = last
  victoryDeck: string[];
  victoryDiscard: string[];

  trades: Trade[];
  log: LogEntry[];
  fx: Fx[];
  /** Gambler results etc. computed during scoring. */
  gambler: Record<string, number>;
  copies: Record<string, string>;
  /**
   * Running totals per item instance (uid) while it is owned: resources it
   * produced (fish/bravery/wisdom/vp), Fish it 'saved' on purchases and how
   * many times it 'triggered'. Reset when the item is discarded.
   */
  stats: Record<string, Record<string, number>>;
  final: FinalScore[] | null;
  /** Teams mode: team results, best first. */
  teamFinal?: TeamScore[] | null;

  nextId: number;
}

export type Action =
  | { type: 'pick'; option: 'main' | 'or' }
  | { type: 'answer'; value: unknown }
  | { type: 'activate'; uid: string }
  | { type: 'setStaff'; value: number }
  | { type: 'hold'; value: boolean }
  | { type: 'ready'; value: boolean }
  | { type: 'proposeTrade'; to: string; give: Trade['give']; get: Trade['get'] }
  | { type: 'respondTrade'; id: number; accept: boolean }
  | { type: 'cancelTrade'; id: number };

/** Host-only administrative actions. */
export type HostAction =
  | { type: 'setConnected'; pid: string; connected: boolean }
  | { type: 'setBot'; pid: string; isBot: boolean }
  | { type: 'advanceRound' };
