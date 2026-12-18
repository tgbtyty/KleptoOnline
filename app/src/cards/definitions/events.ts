import type { EventDef, Op, Resource } from '../types';

/** EVENT cards (main deck). Mind Shuffle affects Bravery checks on these cards. */

const gain = (res: Resource, n: number): Op => ({ op: 'gain', res, n });
const event = (d: Omit<EventDef, 'kind' | 'count'> & { count?: number }): EventDef => ({ kind: 'event', count: d.prints?.length ?? 1, ...d });
const wisdomAtLeast = (value: number, then: Op[]): Op => ({ op: 'if', cond: { stat: 'wisdom', cmp: '>=', value }, then });

export const EVENT_CARDS: EventDef[] = [
  event({ id: 'extreme_circumstances', prints: ['p19_c9', 'p20_c1'],
    ops: [gain('bravery', 1), gain('wisdom', 1), {
      op: 'if',
      cond: { all: [{ stat: 'wisdom', cmp: '>=', value: 25 }, { stat: 'bravery', cmp: '>=', value: 50 }] },
      then: [gain('vp', 10)],
    }],
    orOps: [gain('fish', 4)] }),
  event({ id: 'read_the_stars', prints: ['p22_c6', 'p22_c7'],
    ops: [gain('wisdom', 1), wisdomAtLeast(25, [{ op: 'drawDiscardVictory' }])], orOps: [gain('fish', 2)] }),
  event({ id: 'scribe_for_the_future', prints: ['p22_c8'],
    ops: [{
      op: 'choose',
      options: [
        { label: 'opt.scribeWisdom', ops: [{ op: 'gain', res: 'fish', n: { of: 'wisdom', max: 20 } }] },
        { label: 'opt.scribeRoll', ops: [{ op: 'roll' }, { op: 'gain', res: 'fish', n: { of: 'lastRollTotal' } }] },
      ],
    }],
    orOps: [gain('fish', 3)] }),
  event({ id: 'supreme_barter', prints: ['p22_c9'],
    ops: [{ op: 'discardOwnItem' }, {
      op: 'choose',
      options: [
        { label: 'opt.gain', params: { n: 10, res: 'fish' }, ops: [gain('fish', 10)] },
        { label: 'opt.barterHalfWisdom', ops: [{ op: 'gain', res: 'fish', n: { of: 'wisdom', div: 2, max: 40 } }] },
      ],
    }],
    orOps: [gain('fish', 2)] }),
  event({ id: 'starcaller', prints: ['p23_c1', 'p23_c2'],
    ops: [gain('wisdom', 1), wisdomAtLeast(35, [{ op: 'drawVictory', n: 1 }])], orOps: [gain('fish', 3)] }),
  event({ id: 'darkstar', prints: ['p23_c3'],
    ops: [gain('wisdom', 1), wisdomAtLeast(45, [{ op: 'custom', fn: 'discardOpponentItem' }])], orOps: [gain('fish', 2)] }),
  event({ id: 'master_tactician', prints: ['p23_c4'],
    ops: [gain('wisdom', 1), { op: 'gain', res: 'bravery', n: { of: 'wisdom', max: 40 } }], orOps: [gain('fish', 3)] }),
  event({ id: 'kingmaker', prints: ['p23_c5'],
    ops: [gain('wisdom', 1), wisdomAtLeast(20, [
      gain('vp', 6),
      { op: 'pickOpponent', into: 'target', reason: 'pick.kingmaker' },
      { op: 'custom', fn: 'giveTarget', args: { res: 'vp', n: 3 } },
    ])],
    orOps: [gain('wisdom', 2)] }),
  event({ id: 'resource_conversion', prints: ['p23_c7'],
    ops: [gain('wisdom', 1), wisdomAtLeast(20, [
      { op: 'if', cond: { hasItems: true }, then: [{ op: 'discardOwnItem' }, gain('vp', 10)] },
    ])],
    orOps: [gain('fish', 2)] }),
  event({ id: 'epiphany', prints: ['p23_c9', 'p24_c1'],
    ops: [{
      op: 'if',
      cond: { stat: 'wisdom', cmp: '<', value: 10 },
      then: [{ op: 'roll', dice: 2 }, { op: 'gain', res: 'wisdom', n: { of: 'lastRollTotal' } }],
      else: [{ op: 'roll', dice: 1 }, { op: 'gain', res: 'wisdom', n: { of: 'lastRollTotal' } }],
    }],
    orOps: [gain('fish', 2)] }),
  event({ id: 'college_kid', prints: ['p24_c2'],
    ops: [gain('wisdom', 1), wisdomAtLeast(15, [gain('wisdom', 5)])], orOps: [gain('bravery', 2)] }),
  event({ id: 'gambit', prints: ['p24_c3'],
    ops: [gain('wisdom', 1), wisdomAtLeast(30, [gain('vp', 20), gain('wisdom', -10)])], orOps: [gain('fish', 2)] }),
  event({ id: 'fearless_fish', prints: ['p24_c4'],
    ops: [gain('wisdom', 1), wisdomAtLeast(15, [{ op: 'gain', res: 'bravery', n: { of: 'fish' } }])], orOps: [gain('fish', 2)] }),
  event({ id: 'mentorship', prints: ['p24_c5'],
    ops: [gain('wisdom', 1), { op: 'if', cond: { stat: 'wisdom', cmp: '<', value: 10 }, then: [gain('wisdom', 5)] }],
    orOps: [gain('fish', 2)] }),
  event({ id: 'psychic', prints: ['p24_c6'],
    ops: [gain('wisdom', 1), wisdomAtLeast(20, [
      { op: 'pickOpponent', into: 'target', reason: 'pick.viewVictory' },
      { op: 'custom', fn: 'viewVictory' },
    ])],
    orOps: [gain('fish', 2)] }),

  /* ───────── added after the DEC 2026 print (no printed card yet) ───────── */
  event({ id: 'curiosity', count: 2,
    ops: [{ op: 'custom', fn: 'redrawVictory' }],
    orOps: [gain('fish', 4)] }),
  event({ id: 'meows_mindblower',
    ops: [{
      op: 'if',
      cond: { any: [{ stat: 'wisdom', cmp: '>=', value: 10 }, { stat: 'bravery', cmp: '>=', value: 10, raw: true }] },
      then: [
        {
          op: 'choose',
          options: [
            { label: 'opt.lose', params: { n: 10, res: 'bravery' }, cond: { stat: 'bravery', cmp: '>=', value: 10, raw: true }, ops: [gain('bravery', -10)] },
            { label: 'opt.lose', params: { n: 10, res: 'wisdom' }, cond: { stat: 'wisdom', cmp: '>=', value: 10 }, ops: [gain('wisdom', -10)] },
          ],
        },
        gain('fish', 20),
      ],
    }],
    orOps: [gain('bravery', 1), gain('wisdom', 1)] }),
  event({ id: 'ultimate_sacrifice',
    ops: [{
      op: 'if',
      cond: { victoryCount: '>=', value: 1 },
      then: [{ op: 'drawDiscardVictory', n: 0, discard: 1 }, gain('fish', 30), gain('wisdom', 15), gain('bravery', 20)],
    }],
    orOps: [gain('fish', 3)] }),
  event({ id: 'calico_elephant_gift_exchange',
    ops: [{ op: 'custom', fn: 'giftExchange' }],
    orOps: [gain('fish', 5), gain('bravery', -1)] }),
];
