import type { CardDef, ItemDef, VictoryDef, Slot } from './types';
import { VICTORY_CARDS } from './definitions/victory';
import { ITEM_CARDS } from './definitions/items';
import { BATTLE_CARDS } from './definitions/battles';
import { EVENT_CARDS } from './definitions/events';

export * from './types';

export const ALL_CARDS: CardDef[] = [...VICTORY_CARDS, ...ITEM_CARDS, ...BATTLE_CARDS, ...EVENT_CARDS];

const byId = new Map<string, CardDef>();
for (const c of ALL_CARDS) {
  if (byId.has(c.id)) throw new Error(`Duplicate card id: ${c.id}`);
  byId.set(c.id, c);
}

export function getDef(defId: string): CardDef {
  const d = byId.get(defId);
  if (!d) throw new Error(`Unknown card: ${defId}`);
  return d;
}

/** Card instances are identified by "<defId>#<copyIndex>". */
export function defIdOf(uid: string): string {
  return uid.split('#')[0];
}
export function defOf(uid: string): CardDef {
  return getDef(defIdOf(uid));
}
export function itemDefOf(uid: string): ItemDef {
  const d = defOf(uid);
  if (d.kind !== 'item') throw new Error(`${uid} is not an item`);
  return d;
}
export function victoryDefOf(uid: string): VictoryDef {
  const d = defOf(uid);
  if (d.kind !== 'victory') throw new Error(`${uid} is not a victory card`);
  return d;
}

/** The printed card image id for an instance (if any). */
export function printOf(uid: string): string | undefined {
  const d = defOf(uid);
  const idx = Number(uid.split('#')[1] ?? 0);
  return d.prints?.[idx] ?? d.prints?.[0];
}

export function artOf(uid: string): string | undefined {
  const d = defOf(uid);
  if (d.kind !== 'item') return undefined;
  return d.art ?? printOf(uid);
}

function instances(defs: CardDef[]): string[] {
  const out: string[] = [];
  for (const d of defs) {
    if (d.enabled === false) continue;
    for (let i = 0; i < d.count; i++) out.push(`${d.id}#${i}`);
  }
  return out;
}

export const buildVictoryDeck = (): string[] => instances(VICTORY_CARDS);
export const buildMainDeck = (): string[] => instances([...ITEM_CARDS, ...BATTLE_CARDS, ...EVENT_CARDS]);

export function slotOf(uid: string): Slot | undefined {
  const d = defOf(uid);
  return d.kind === 'item' ? d.slot : undefined;
}

/** Every distinct tag used by any item (for UI filters / validation). */
export const ALL_TAGS: string[] = [...new Set(ITEM_CARDS.flatMap((c) => c.tags))].sort();

/** Basic sanity checks, run in tests and at startup in dev. */
export function validateCards(): string[] {
  const problems: string[] = [];
  for (const c of ALL_CARDS) {
    if (!/^[a-z0-9_]+$/.test(c.id)) problems.push(`${c.id}: id must be snake_case`);
    if (c.count < 0) problems.push(`${c.id}: negative count`);
    // Copies may be removed after the print (Grog "Diplomacy"), never added beyond it.
    if (c.prints && c.count > c.prints.length) problems.push(`${c.id}: count (${c.count}) > prints (${c.prints.length})`);
    if (c.kind === 'item') {
      if (c.slot && c.slot !== 'Tarot' && !c.tags.includes(c.slot)) problems.push(`${c.id}: slot ${c.slot} not in tags`);
    }
  }
  return problems;
}
