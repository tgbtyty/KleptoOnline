import type { BattleDef, Op, Resource } from '../types';

/**
 * BATTLE cards (main deck).
 * Choosing the top option = you "battle". Choosing OR = you "skip a battle".
 * A `roll` with `decidesBattle` determines whether you WIN the battle.
 */

const gain = (res: Resource, n: number): Op => ({ op: 'gain', res, n });
const battle = (d: Omit<BattleDef, 'kind' | 'count'> & { count?: number }): BattleDef => ({ kind: 'battle', count: d.prints?.length ?? 1, ...d });

/** "Gain 1 Victory Point for each 10 Bravery you have (maximum 5)." */
const vpPer10Bravery: Op = { op: 'gain', res: 'vp', n: { of: 'bravery', div: 10, max: 5 } };
const run: Op[] = [gain('fish', 2)];

const grogFight = (id: string, prints: string[], reward: Op[]): BattleDef =>
  battle({
    id, prints, grog: true,
    ops: [gain('bravery', 1), { op: 'roll', atLeast: 3, decidesBattle: true, onSuccess: [...reward, vpPer10Bravery] }],
    orOps: run,
  });

const grogTalk = (id: string, prints: string[], reward: Op[], wisdomAtLeast: number, bonus: Op[], count?: number): BattleDef =>
  battle({
    id, prints, grog: true, ...(count ? { count } : {}),
    ops: [
      gain('wisdom', 1),
      {
        op: 'roll', atLeast: 3, decidesBattle: true,
        onSuccess: [...reward, { op: 'if', cond: { stat: 'wisdom', cmp: '>=', value: wisdomAtLeast }, then: bonus }],
      },
    ],
    orOps: run,
  });

const choice = (...opts: [Resource, number][]): Op => ({
  op: 'choose',
  options: opts.map(([res, n]) => ({ label: 'opt.gain', params: { n, res }, ops: [gain(res, n)] })),
});

const spar = (id: string, prints: string[], reward: Op[], orOps: Op[]): BattleDef =>
  battle({ id, prints, ops: [{ op: 'spar', reward }], orOps });

export const BATTLE_CARDS: BattleDef[] = [
  grogFight('fight_the_grogs', ['p15_c1', 'p15_c2', 'p15_c3', 'p15_c4'], [gain('fish', 5)]),
  grogFight('grog_battle', ['p15_c5', 'p15_c6'], [gain('bravery', 2)]),
  grogFight('beat_up_some_grogs', ['p15_c7', 'p15_c8', 'p15_c9', 'p16_c1'], [gain('bravery', 2)]),

  // Printed twice; one copy removed in the 2026-12-16 pass to make room for a second Curiosity.
  grogTalk('grog_diplomacy', ['p16_c2', 'p16_c3'], [gain('wisdom', 1)], 25, [{ op: 'drawDiscardVictory' }], 1),
  // Printed with the same title as grog_diplomacy but the same effect as grog_reasoning.
  grogTalk('grog_diplomacy_fish', ['p16_c4'], [gain('fish', 4)], 25, [{ op: 'drawDiscardVictory' }]),
  grogTalk('grog_reasoning', ['p16_c5'], [gain('fish', 4)], 25, [{ op: 'drawDiscardVictory' }]),
  grogTalk('grog_bartering', ['p16_c6'], [gain('fish', 2)], 35, [{ op: 'drawVictory', n: 1 }]),
  grogTalk('grog_conversation', ['p16_c7'], [gain('wisdom', 1)], 10, [gain('fish', 8)]),
  grogTalk('grog_hearing', ['p16_c8'], [gain('fish', 3)], 35, [{ op: 'drawVictory', n: 1 }]),

  /* Battlefield: roll 2+ to win and choose a reward. */
  battle({ id: 'battlefield_a', prints: ['p16_c9', 'p17_c1'],
    ops: [gain('fish', 1), { op: 'roll', atLeast: 2, decidesBattle: true, onSuccess: [choice(['bravery', 2], ['wisdom', 1], ['fish', 4])] }],
    orOps: [gain('fish', 3)] }),
  battle({ id: 'battlefield_b', prints: ['p17_c2', 'p17_c3'],
    ops: [gain('fish', 2), { op: 'roll', atLeast: 2, decidesBattle: true, onSuccess: [choice(['bravery', 2], ['wisdom', 1])] }],
    orOps: [gain('wisdom', 2)] }),
  battle({ id: 'battlefield_c', prints: ['p17_c4'],
    ops: [gain('fish', 3), { op: 'roll', atLeast: 2, decidesBattle: true, onSuccess: [choice(['bravery', 1], ['wisdom', 1])] }],
    orOps: [gain('wisdom', 2)] }),
  battle({ id: 'battlefield_d', prints: ['p17_c5'],
    ops: [gain('fish', 1), { op: 'roll', atLeast: 2, decidesBattle: true, onSuccess: [choice(['bravery', 3], ['wisdom', 3], ['fish', 2])] }],
    orOps: [gain('wisdom', 1)] }),

  /* Battlefield (risky): big reward up front, a roll of 2+ is a PENALTY. Rolling a 1 = winning. */
  battle({ id: 'battlefield_e', prints: ['p17_c6', 'p17_c7'],
    ops: [gain('fish', 7), { op: 'roll', atLeast: 2, decidesBattle: true, winOn: 'fail', onSuccess: [choice(['wisdom', -2], ['bravery', -4])] }],
    orOps: [gain('fish', 1)] }),
  battle({ id: 'battlefield_f', prints: ['p17_c8', 'p17_c9'],
    ops: [gain('fish', 5), { op: 'roll', atLeast: 2, decidesBattle: true, winOn: 'fail', onSuccess: [choice(['wisdom', -1], ['bravery', -2])] }],
    orOps: [gain('wisdom', 1)] }),
  battle({ id: 'battlefield_g', prints: ['p18_c1', 'p18_c4', 'p18_c5'],
    ops: [gain('fish', 7), gain('bravery', 6), { op: 'roll', atLeast: 2, decidesBattle: true, winOn: 'fail', onSuccess: [{ op: 'discardOwnItem' }] }],
    orOps: [gain('wisdom', 1)] }),
  battle({ id: 'battlefield_h', prints: ['p18_c2', 'p18_c3'],
    ops: [gain('fish', 7), gain('wisdom', 4), { op: 'roll', atLeast: 2, decidesBattle: true, winOn: 'fail', onSuccess: [{ op: 'discardOwnItem' }] }],
    orOps: [gain('wisdom', 1)] }),

  /* Battlefield: 2+ OR having a Weapon wins. */
  battle({ id: 'battlefield_weapon', prints: ['p18_c6', 'p18_c7'],
    ops: [gain('fish', 1), { op: 'roll', atLeast: 2, orCond: { hasSlot: 'Weapon' }, decidesBattle: true, onSuccess: [gain('bravery', 3)] }],
    orOps: [gain('wisdom', 1)] }),

  /* Spars */
  spar('spar_bravery', ['p18_c8', 'p18_c9'], [gain('bravery', 4)], [gain('wisdom', 1)]),
  spar('spar_fish', ['p19_c1', 'p19_c2', 'p19_c3'], [gain('fish', 4)], [gain('wisdom', 2)]),
  spar('verbal_spar', ['p19_c4', 'p19_c5', 'p19_c6', 'p19_c7', 'p19_c8'], [gain('wisdom', 3)], [gain('bravery', 2)]),
];
