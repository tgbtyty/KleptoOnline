/**
 * ─────────────────────────────────────────────────────────────────────────
 *  CARD DEFINITION LANGUAGE
 * ─────────────────────────────────────────────────────────────────────────
 * Every card in the game is plain data described by the types below.
 * To change a card: edit its entry in ./definitions/*.ts (numbers, tags,
 * effects) and its text in ./locales/<lang>.json. The engine interprets the
 * data; you only need engine changes for genuinely new mechanics, which go
 * in engine/custom.ts as a `custom` op.
 *
 * See docs/DESIGNER_GUIDE.md for a walkthrough with examples.
 */

export type Resource = 'fish' | 'bravery' | 'wisdom' | 'vp';
export type Slot = 'Weapon' | 'Armor' | 'Accessory' | 'Tarot';
/** Slots that have a limited number of items per player. */
export const LIMITED_SLOTS: Slot[] = ['Weapon', 'Armor'];
export type Size = 'Small' | 'Medium' | 'Large';
export type CardKind = 'victory' | 'item' | 'battle' | 'event';
export type Cmp = '>' | '>=' | '<' | '<=' | '==';

/* ───────────── numbers ───────────── */

/** A number that can depend on game state. Division always rounds DOWN. */
export type Num =
  | number
  | {
      of: NumRef;
      mul?: number;
      div?: number;
      add?: number;
      max?: number;
      min?: number;
      /** when of === 'var': name of the variable */
      var?: string;
    };

export type NumRef =
  | Resource
  | 'itemCount' // number of items you own
  | 'lastRollTotal' // sum of the most recent roll in this resolution
  | 'var'; // see `varName`

/* ───────────── conditions ───────────── */

export type Cond =
  /** `raw`: compare the real value even where Mind Shuffle would apply (e.g. when the stat is paid). */
  | { stat: Resource; cmp: Cmp; value: number; raw?: boolean }
  | { all: Cond[] }
  | { any: Cond[] }
  | { not: Cond }
  | { hasSlot: Slot } // you own at least one item in this slot
  | { hasItems: true } // you own at least one item
  | { itemCount: Cmp; value: number }
  | { tagCount: string; cmp: Cmp; value: number }
  | { victoryCount: Cmp; value: number }; // Victory cards you hold

/* ───────────── effect ops ─────────────
 * An effect is a list of ops executed in order. Ops that need a player
 * decision pause execution until the player answers. */

export type Op =
  /** Gain (or lose, with a negative number) a resource. */
  | { op: 'gain'; res: Resource; n: Num }
  /** Double a resource. */
  | { op: 'double'; res: Resource }
  /** Conditional. */
  | { op: 'if'; cond: Cond; then: Op[]; else?: Op[] }
  /** Player picks one of several options. `label` is a UI i18n key or a card text field "card:<field>". */
  | { op: 'choose'; options: { label: string; params?: Record<string, string | number>; ops: Op[]; cond?: Cond }[] }
  /**
   * Roll dice (the player clicks "Roll", giving them a chance to use
   * Takoyaki / adjust the Mythical Staff first).
   *  - success: roll succeeds if the (single) die >= atLeast, OR `orCond` holds.
   *  - decidesBattle: this roll decides whether the current battle is won.
   *    winOn: 'success' (default) or 'fail' (for cards where a high roll is bad).
   *  - grogAutoWin / sparAutoWin are handled by the engine.
   */
  | {
      op: 'roll';
      dice?: Num;
      atLeast?: number;
      orCond?: Cond;
      decidesBattle?: boolean;
      winOn?: 'success' | 'fail';
      onSuccess?: Op[];
      onFail?: Op[];
    }
  /** Spar: pick an opponent, both roll (ties re-rolled), winner runs `reward`. */
  | { op: 'spar'; reward: Op[] }
  /** Draw N Victory cards into your hand. */
  | { op: 'drawVictory'; n: Num }
  /** Draw N (default 1) Victory cards, then discard any `discard` (default N) Victory cards you hold. */
  | { op: 'drawDiscardVictory'; n?: number; discard?: number }
  /** Discard one of your own items (player chooses). Skipped if you have none. */
  | { op: 'discardOwnItem'; excludeSelf?: boolean }
  /** Discard the card that is the source of this effect (activated Tarot etc.). */
  | { op: 'discardSelf' }
  /** Choose an opponent and store their id in vars[into]. */
  | { op: 'pickOpponent'; into: string; reason: string }
  /** Choose an opponent's item; stores {pid, uid} in vars[into]. */
  | { op: 'pickOpponentItem'; into: string; reason: string }
  /** Choose one of your items; stores uid in vars[into]. `exclude` names a var holding a uid to exclude. */
  | { op: 'pickOwnItem'; into: string; reason: string; exclude?: string }
  /** Choose a number (e.g. Takoyaki); stores it in vars[into]. */
  | { op: 'pickNumber'; into: string; min: number; max: number; reason: string }
  /** Unique mechanics implemented in engine/custom.ts. */
  | { op: 'custom'; fn: string; args?: Record<string, unknown> }
  /** Write a line to the log (key is a UI i18n key). */
  | { op: 'log'; key: string; params?: Record<string, string | number> };

/* ───────────── item passives ───────────── */

export type TriggerEvent =
  | 'buyItem' // you buy an item (filter by tags of the bought item; never triggers on itself)
  | 'battle' // you battle (choose a Battle card's main option, or are challenged to a Spar)
  | 'battleWin' // you win a battle
  | 'skipBattle' // you choose a Battle card's OR option
  | 'rollFail' // a roll with a success requirement fails (incl. losing a Spar)
  | 'dieRolled'; // each individual die you roll (filter.minRoll)

export interface Trigger {
  on: TriggerEvent;
  filter?: { tags?: string[]; minRoll?: number; grog?: boolean };
  ops: Op[];
  /** This payout counts as a "Stock" payout (boosted by Stock Ticker). */
  stockPayout?: boolean;
}

/** Static modifiers an owned item gives. They stack across items. */
export interface Mods {
  /** Items with any of these tags cost nothing. */
  freeTags?: string[];
  /** All items cost half their Fish price (rounded up). */
  halfOff?: boolean;
  /** Items with any of these tags may be paid with this many Bravery instead. */
  braveryPrice?: { tags: string[]; amount: number };
  /** Extra capacity in limited slots. */
  extraSlots?: Partial<Record<Slot, number>>;
  autoWinGrog?: boolean;
  autoWinSpar?: boolean;
  /** 'advantage': roll 2 take higher. 'choose': Mythical Staff (fixed chosen value). */
  dice?: 'advantage' | 'choose';
  /** Bravery checks during Event cards use max(Bravery, Wisdom). */
  wisdomAsBraveryInEvents?: boolean;
  /** Each Stock payout gives this much extra Fish. */
  stockBonusFish?: number;
  /** Losses of Bravery/Wisdom become gains of the same amount. */
  lossToGain?: boolean;
  /** Each time you gain VP during the game, gain this much extra. */
  vpGainBonus?: number;
  /** Each time you gain VP during the game, also gain this much Wisdom. */
  vpGainWisdom?: number;
  /** End of game: each of your items with this tag gives extra VP. */
  endGameVpPerTag?: { tag: string; vp: number };
}

/* ───────────── card defs ───────────── */

interface BaseDef {
  /** Stable id, used as the i18n key and in saves. snake_case. */
  id: string;
  kind: CardKind;
  /** Number of copies in the deck. */
  count: number;
  /** Ids of the printed card images (public/cards/original/<id>.webp), one per copy if available. */
  prints?: string[];
  /** Set false to remove a card from the deck without deleting it. */
  enabled?: boolean;
}

export interface ItemDef extends BaseDef {
  kind: 'item';
  cost: number;
  costUnit?: 'fish' | 'vp';
  /** Requirement to buy (not spent). */
  req?: { res: Resource; min: number };
  slot?: Slot;
  tags: string[];
  size?: Size;
  /** Runs when you buy this item. */
  onPurchase?: Op[];
  /** The OR option on the card. */
  orOps: Op[];
  triggers?: Trigger[];
  mods?: Mods;
  /** Activated ability (the player clicks "Use"). `cond` must hold to use it. */
  activated?: { ops: Op[]; cond?: Cond };
  /** Flat VP at end of game. */
  endGameVp?: number;
  /** Art image id (public/cards/art/<id>.webp). Defaults to prints[0]. */
  art?: string;
}

export interface BattleDef extends BaseDef {
  kind: 'battle';
  grog?: boolean;
  ops: Op[];
  orOps: Op[];
}

export interface EventDef extends BaseDef {
  kind: 'event';
  ops: Op[];
  orOps: Op[];
}

export type VCond =
  | { stat: Resource; cmp: Cmp; value: number }
  | { tagCount: string; cmp: Cmp; value: number }
  | { hasCard: string }; // own an item with this def id

export type VictoryRule =
  | { type: 'perTag'; tag: string; vp: number; per?: number }
  | { type: 'noTag'; tag: string; vp: number }
  | { type: 'perStat'; stat: Resource; per: number; vp: number }
  | { type: 'statThreshold'; stat: Resource; cmp: Cmp; value: number; vp: number }
  | { type: 'rank'; stats: Resource[]; mode: 'highest' | 'lowest'; require: 'any' | 'all'; vp: number }
  | { type: 'noItems'; vp: number }
  | { type: 'fewestItems'; vp: number }
  | { type: 'uniqueTags'; vp: number; per?: number }
  | { type: 'perItem'; vp: number; per?: number }
  | { type: 'perVictoryCard'; vp: number }
  | { type: 'pairs'; tags: [string, string]; vp: number }
  | { type: 'tagBonusIf'; cond: VCond; tag: string; vp: number }
  | { type: 'perSize'; size: Size; vp: number }
  | { type: 'sizeAtLeast'; size: Size; n: number; vp: number }
  | { type: 'balance'; tags: [string, string]; vp: number }
  | { type: 'tagsOnTagged'; tag: string; vpPerTag: number }
  | { type: 'gambler' }
  | { type: 'clone' }
  | { type: 'parasite' }
  | { type: 'ception'; draw: number }
  | { type: 'forceMultiplier' };

export interface VictoryDef extends BaseDef {
  kind: 'victory';
  rule: VictoryRule;
  /** Clone/Parasite cannot copy this card. */
  uncopyable?: boolean;
}

export type CardDef = ItemDef | BattleDef | EventDef | VictoryDef;
