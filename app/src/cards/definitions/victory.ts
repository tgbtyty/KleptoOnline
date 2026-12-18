import type { VictoryDef } from '../types';

/**
 * VICTORY DECK.
 * `rule` decides how many points the card is worth at the end of the game.
 * Text shown to players comes from locales/<lang>.json under the same id.
 */
const v = (id: string, print: string | null, rule: VictoryDef['rule'], extra: Partial<VictoryDef> = {}): VictoryDef => ({
  id,
  kind: 'victory',
  count: 1,
  ...(print ? { prints: [print] } : {}),
  rule,
  ...extra,
});

export const VICTORY_CARDS: VictoryDef[] = [
  v('brave_warrior', 'p01_c1', { type: 'perTag', tag: 'Daring', vp: 2 }),
  v('coward', 'p01_c2', { type: 'noTag', tag: 'Daring', vp: 30 }),
  v('stock_maniac', 'p01_c3', { type: 'perTag', tag: 'Stock', vp: 7 }),
  v('rich_dad', 'p01_c4', { type: 'perTag', tag: 'Investment', vp: 5 }),
  v('ultimate_gambler', 'p01_c5', { type: 'gambler' }),
  v('fisher_king', 'p01_c6', { type: 'statThreshold', stat: 'fish', cmp: '>=', value: 100, vp: 50 }),
  v('fishing_fishing', 'p01_c7', { type: 'perStat', stat: 'fish', per: 4, vp: 1 }),
  v('goose', 'p01_c8', { type: 'statThreshold', stat: 'fish', cmp: '<', value: 5, vp: 35 }),
  v('the_greatest_hero', 'p01_c9', { type: 'statThreshold', stat: 'bravery', cmp: '>=', value: 200, vp: 50 }),
  v('great_hero', 'p02_c1', { type: 'perStat', stat: 'bravery', per: 7, vp: 1 }),
  v('villain', 'p02_c2', { type: 'statThreshold', stat: 'bravery', cmp: '<', value: 8, vp: 50 }),
  v('gaze_upon_the_world', 'p02_c3', { type: 'statThreshold', stat: 'wisdom', cmp: '>', value: 35, vp: 30 }),
  v('sage', 'p02_c4', { type: 'perStat', stat: 'wisdom', per: 3, vp: 1 }),
  v('smooth_brain', 'p02_c5', { type: 'statThreshold', stat: 'wisdom', cmp: '<', value: 5, vp: 45 }),
  v('specialist', 'p02_c6', { type: 'rank', stats: ['fish', 'bravery', 'wisdom'], mode: 'highest', require: 'any', vp: 25 }),
  v('failist', 'p02_c7', { type: 'rank', stats: ['fish', 'bravery', 'wisdom'], mode: 'lowest', require: 'any', vp: 25 }),
  v('true_minimalist', 'p02_c8', { type: 'noItems', vp: 50 }),
  v('zen_garden', 'p02_c9', { type: 'perTag', tag: 'Calm', vp: 3 }),
  v('collector', 'p03_c1', { type: 'uniqueTags', per: 3, vp: 2 }),
  v('clone', 'p03_c2', { type: 'clone' }, { uncopyable: true }),
  v('parasite', 'p03_c3', { type: 'parasite' }, { uncopyable: true }),
  v('champion_of_the_wild_west', 'p03_c4', { type: 'perTag', tag: 'Western', vp: 7 }),
  v('sail_the_stars', 'p03_c5', { type: 'tagsOnTagged', tag: 'Aquatic', vpPerTag: 1 }),
  v('hoarder', 'p03_c6', { type: 'perItem', per: 2, vp: 3 }),
  v('legendary', 'p03_c7', { type: 'perTag', tag: 'Mythical', vp: 15 }),
  v('poetic_epic', 'p03_c8', { type: 'perTag', tag: 'Adventure', vp: 3 }),
  v('fancy_fancy', 'p03_c9', { type: 'perTag', tag: 'Exotic', vp: 3 }),
  v('bundled_up', 'p04_c1', { type: 'perTag', tag: 'Cozy', vp: 5 }),
  v('michelin_star', 'p04_c2', { type: 'perTag', tag: 'Food', vp: 8 }),
  v('scholarly_traveler', 'p04_c3', { type: 'tagBonusIf', cond: { tagCount: 'Book', cmp: '>=', value: 2 }, tag: 'Cozy', vp: 7 }),
  v('the_journey', 'p04_c4', { type: 'pairs', tags: ['Daring', 'Adventure'], vp: 7 }),
  v('victory_ception', 'p04_c5', { type: 'ception', draw: 2 }),
  v('sage_of_bahamut', 'p04_c6', { type: 'tagBonusIf', cond: { tagCount: 'Hot', cmp: '>=', value: 1 }, tag: 'Cold', vp: 6 }),
  v('sage_of_bolas', 'p04_c7', { type: 'tagBonusIf', cond: { tagCount: 'Cold', cmp: '>=', value: 1 }, tag: 'Hot', vp: 6 }),
  v('burning_ambition', 'p04_c8', { type: 'pairs', tags: ['Hot', 'Daring'], vp: 7 }),
  v('absolute_zero', 'p04_c9', { type: 'pairs', tags: ['Calm', 'Cold'], vp: 7 }),
  v('tarot_club', 'p05_c1', { type: 'perTag', tag: 'Tarot', vp: 3 }),
  v('lord_of_the_mysteries', 'p05_c2', { type: 'tagBonusIf', cond: { hasCard: 'the_fool' }, tag: 'Tarot', vp: 8 }),
  v('small_is_big', 'p05_c3', { type: 'perSize', size: 'Small', vp: 4 }),
  v('big_is_big', 'p05_c4', { type: 'perSize', size: 'Large', vp: 6 }),
  v('middle_child_syndrome', 'p05_c5', { type: 'sizeAtLeast', size: 'Medium', n: 3, vp: 20 }),
  v('tunnel_vision', 'p05_c6', { type: 'tagBonusIf', cond: { stat: 'bravery', cmp: '>=', value: 150 }, tag: 'Daring', vp: 4 }),
  v('meditation', 'p05_c7', { type: 'tagBonusIf', cond: { stat: 'wisdom', cmp: '>=', value: 50 }, tag: 'Calm', vp: 4 }),
  v('successful_investing', 'p05_c8', { type: 'tagBonusIf', cond: { stat: 'fish', cmp: '>=', value: 120 }, tag: 'Investment', vp: 4 }),
  v('ying_and_yang', 'p05_c9', { type: 'balance', tags: ['Hot', 'Cold'], vp: 35 }),
  v('victorious_victories', 'p06_c1', { type: 'perVictoryCard', vp: 5 }),
  v('overlord', 'p06_c2', { type: 'rank', stats: ['fish', 'bravery', 'wisdom'], mode: 'highest', require: 'all', vp: 500 }),
  v('force_multiplier', 'p06_c3', { type: 'forceMultiplier' }, { uncopyable: true }),
  v('unbreakable_shield', 'p06_c4', { type: 'perTag', tag: 'Armor', vp: 15 }),
  v('unstoppable_spear', 'p06_c5', { type: 'perTag', tag: 'Weapon', vp: 15 }),
  v('minimalist', 'p06_c6', { type: 'fewestItems', vp: 25 }),

  /* ───────── added after the DEC 2026 print (no printed card yet) ───────── */
  v('malatang', null, { type: 'tagBonusIf', cond: { tagCount: 'Food', cmp: '>=', value: 1 }, tag: 'Hot', vp: 6 }),
  v('ice_cream', null, { type: 'tagBonusIf', cond: { tagCount: 'Food', cmp: '>=', value: 1 }, tag: 'Cold', vp: 6 }),
];
