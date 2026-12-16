# Designer guide: changing Klepto Kitties

This guide covers the everyday design changes you can make yourself. It needs no programming beyond editing text files carefully.

After any change, run these in `app/`:

```bash
npm test             # rules tests + 60 simulated games: must stay green
npm run i18n:check   # tells you which translations are missing
npm run dev          # play it (Solo vs bots is the fastest way to try a change)
```

---

## 1. Where things live

| What | File |
|---|---|
| Victory cards | `app/src/cards/definitions/victory.ts` |
| Items (Weapons, Armor, Accessories, Tarot, plain items) | `app/src/cards/definitions/items.ts` |
| Battle cards | `app/src/cards/definitions/battles.ts` |
| Event cards | `app/src/cards/definitions/events.ts` |
| Card text (names, rules text, OR options) | `app/src/cards/locales/en.json`, `zh.json` |
| Interface text (buttons, log messages) | `app/src/i18n/locales/en.json`, `zh.json` |
| Starting Fish and other options | `app/src/engine/types.ts` → `DEFAULT_OPTIONS`; most can also be set in the lobby |
| Card art | `app/public/cards/art/<id>.webp`; printed scans are in `app/public/cards/original/` |
| Unusual card mechanics | `app/src/engine/custom.ts` |

**Card text and card rules are separate.** Editing the English text does **not** change what a card does, and changing the numbers in a definition does **not** update the text. Change both.

---

## 2. Common changes

### Change a number (cost, reward, threshold)

Find the card by its id in the definitions. For example, to make Towel cost 8 and give 4 VP:

```ts
item({ id: 'towel', prints: ['p06_c7'], cost: 8, slot: 'Accessory', tags: ['Accessory', 'Calm', 'Adventure', 'Cozy'],
  onPurchase: [gain('vp', 4)], orOps: fish(2) }),
```

Then update the text in `cards/locales/en.json` and `zh.json`:

```json
"towel": { "name": "Towel", "text": "+4 **Victory Points** on purchase", ... }
```

### Change how many copies are in the deck

- Most cards: the number of entries in `prints` sets the count.
- To set the count directly, add `count: 4` (and remove `prints`, or list one print per copy).
- To take a card out without deleting it, add `enabled: false`.

### Change tags

Edit the `tags: [...]` list.

- A brand-new tag works automatically for scoring.
- Add its translations as `"tag.NewTag": "..."` to both `i18n/locales/*.json` files.

### Add a new card

1. Copy a similar card's entry and give it a new, unique, snake_case `id`.
2. Leave out `prints` (there is no scan yet) and set `count`.
3. Add its text to `cards/locales/en.json` (and `zh.json`) under the same id.
4. Optional art: put a transparent `.webp` in `app/public/cards/art/`, set `art: 'my_art_file'` on the card, and add `"my_art_file": { "art": true }` to `app/src/cards/artManifest.json`.

---

## 3. The effect language (cheat sheet)

Effects are lists of **ops** that run in order:

| Op | Example | Meaning |
|---|---|---|
| `gain` | `{ op: 'gain', res: 'fish', n: 3 }` | +3 Fish. Use a negative `n` for a loss. `res`: `fish`, `bravery`, `wisdom`, `vp` |
| `double` | `{ op: 'double', res: 'bravery' }` | Double a resource |
| `if` | `{ op: 'if', cond: { stat: 'wisdom', cmp: '>=', value: 25 }, then: [...], else: [...] }` | Conditional |
| `choose` | `{ op: 'choose', options: [{ label: 'opt.gain', params: { n: 2, res: 'bravery' }, ops: [...] }, ...] }` | The player picks one option |
| `roll` | `{ op: 'roll', atLeast: 3, decidesBattle: true, onSuccess: [...], onFail: [...] }` | Roll a die. `dice: 2` rolls two. `winOn: 'fail'` means a low roll wins |
| `spar` | `{ op: 'spar', reward: [...] }` | Challenge an opponent; the higher roll wins `reward` |
| `drawVictory` | `{ op: 'drawVictory', n: 1 }` | Draw Victory cards |
| `drawDiscardVictory` | `{ op: 'drawDiscardVictory' }` | Draw 1, then discard any 1 |
| `discardOwnItem` | `{ op: 'discardOwnItem' }` | You choose one of your items to discard |
| `discardSelf` | `{ op: 'discardSelf' }` | Discard the card being used (Tarot) |
| `pickOpponent` | `{ op: 'pickOpponent', into: 'target', reason: 'pick.kingmaker' }` | Choose a player, for a `custom` op to use |
| `custom` | `{ op: 'custom', fn: 'takeFishFromEach', args: { n: 10 } }` | A special mechanic from `engine/custom.ts` |

**Numbers can depend on the game state.** `n: { of: 'wisdom', div: 2, max: 40 }` means half your Wisdom (rounded down), at most 40.

- `of` can be `fish`, `bravery`, `wisdom`, `vp`, `itemCount` or `lastRollTotal`.
- `mul`, `div`, `add`, `min` and `max` adjust the value.

**Conditions:**

- `{ stat, cmp, value }`
- `{ all: [...] }`, `{ any: [...] }`, `{ not: ... }`
- `{ hasSlot: 'Weapon' }`
- `{ hasItems: true }`
- `{ itemCount: '>=', value: 2 }`
- `{ tagCount: 'Hot', cmp: '>=', value: 1 }`

### Item passives

**Triggers** react to events:

```ts
triggers: [{ on: 'buyItem', filter: { tags: ['Calm'] }, ops: [gain('wisdom', 3)] }]
```

Trigger events:

- `buyItem`
- `battle`
- `battleWin`
- `skipBattle`
- `rollFail`
- `dieRolled` (use `filter: { minRoll: 4 }`)

**Mods** are always-on effects:

- `freeTags`
- `halfOff`
- `braveryPrice`
- `extraSlots`
- `autoWinGrog`
- `autoWinSpar`
- `dice: 'advantage' | 'choose'`
- `wisdomAsBraveryInEvents`
- `stockBonusFish`
- `lossToGain`
- `vpGainBonus`
- `endGameVpPerTag`

**Other item fields:**

- `onPurchase: [...]` runs when the item is bought.
- `activated: { ops: [...] }` adds a **Use** button.
- `endGameVp: 2` gives flat points at the end.

### Victory card rules

Each Victory card has one `rule`. The available types are listed in `cards/types.ts` under `VictoryRule`. Examples:

```ts
{ type: 'perTag', tag: 'Daring', per: 2, vp: 3 }            // 3 VP per 2 Daring items
{ type: 'statThreshold', stat: 'fish', cmp: '>', value: 80, vp: 35 }
{ type: 'pairs', tags: ['Hot', 'Daring'], vp: 5 }
{ type: 'tagBonusIf', cond: { stat: 'wisdom', cmp: '>=', value: 20 }, tag: 'Calm', vp: 4 }
```

If a new idea doesn't fit any type, ask a developer to add one in `engine/scoring.ts`. It's usually a few lines.

---

## 4. Testing balance

```bash
npm run simulate -- 500 4
```

This plays 500 four-player games between bots and prints:

- the average score of every Victory card, and how often it scores 0,
- how often each Victory card and item ends up with the winner.

Bots are simple, so use it to spot outliers, not as gospel.

---

## 5. Languages

- Every piece of text has an English and a Chinese entry.
- Missing Chinese text falls back to English, so the game never breaks.
- `npm run i18n:check` lists what's missing.

**To add a third language:**

1. Copy `en.json` to `xx.json` in both locale folders and translate.
2. Register it in `app/src/i18n/index.ts` in the `LANGUAGES` list.

---

## 6. Rules decisions

Every ruling made where the cards were ambiguous is in [RULINGS.md](RULINGS.md). If you change your mind on one:

1. Change the behaviour (usually in the card definitions, sometimes in `engine/`).
2. Update RULINGS.md.
3. Run `npm test`. A failing test shows you exactly which rule changed.
