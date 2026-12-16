/**
 * Balance simulator: plays many bot-vs-bot games and prints statistics.
 *
 *   npm run simulate                 # 300 games, 4 players
 *   npm run simulate -- 1000 3       # 1000 games, 3 players
 *
 * Bots are simple, so treat the numbers as hints, not truth: a Victory card
 * that averages 0 points may just be one the bots don't know how to chase.
 */
import { createGame, applyAction, applyHostAction, roundComplete } from '../src/engine/engine';
import { botAction } from '../src/engine/bots';
import { Rng } from '../src/engine/rng';
import { defIdOf, victoryDefOf } from '../src/cards';
import { victoryValue } from '../src/engine/scoring';
import type { GameState } from '../src/engine/types';

const games = Number(process.argv[2] ?? 300);
const players = Number(process.argv[3] ?? 4);

function play(seed: number): GameState {
  let s = createGame(Array.from({ length: players }, (_, i) => ({ id: `b${i}`, name: `Bot ${i}`, isBot: true })), seed);
  const rng = new Rng(seed ^ 0x9e3779b9);
  for (let step = 0; step < 100000 && s.phase !== 'gameOver'; step++) {
    let acted = false;
    for (const p of s.players) {
      const a = botAction(s, p.id, () => rng.next());
      if (!a) continue;
      const r = applyAction(s, p.id, a);
      if (r.error) throw new Error(`seed ${seed}: ${r.error} for ${JSON.stringify(a)}`);
      s = r.state;
      acted = true;
    }
    if (roundComplete(s)) {
      s = applyHostAction(s, { type: 'advanceRound' }).state;
      acted = true;
    }
    if (!acted) throw new Error(`seed ${seed}: stuck in ${s.phase}`);
  }
  return s;
}

const victory: Record<string, { n: number; total: number; zero: number; winner: number }> = {};
const owned: Record<string, { n: number; winner: number }> = {};
const totals: number[] = [];
const winners: number[] = [];
const res = { fish: 0, bravery: 0, wisdom: 0, vp: 0 };
let rounds = 0;
const t0 = Date.now();

for (let g = 0; g < games; g++) {
  const s = play(1000 + g);
  rounds += s.round;
  const final = s.final!;
  const winner = final[0].pid;
  winners.push(final[0].total);
  for (const p of s.players) {
    const won = p.id === winner;
    totals.push(final.find((f) => f.pid === p.id)!.total);
    for (const k of Object.keys(res) as (keyof typeof res)[]) res[k] += p[k];
    for (const u of p.victory) {
      const id = defIdOf(u);
      const v = victoryValue(s, p, victoryDefOf(u), u) ?? 0;
      victory[id] ??= { n: 0, total: 0, zero: 0, winner: 0 };
      victory[id].n++;
      victory[id].total += v;
      if (v === 0) victory[id].zero++;
      if (won) victory[id].winner++;
    }
    for (const u of p.items) {
      const id = defIdOf(u);
      owned[id] ??= { n: 0, winner: 0 };
      owned[id].n++;
      if (won) owned[id].winner++;
    }
  }
  if ((g + 1) % 50 === 0) process.stdout.write(`  ${g + 1}/${games} games\r`);
}

const avg = (a: number[]) => (a.reduce((x, y) => x + y, 0) / a.length).toFixed(1);
const n = games * players;
console.log(`\n${games} games × ${players} players in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
console.log(`avg rounds/game ${(rounds / games).toFixed(1)} · avg score ${avg(totals)} · avg winning score ${avg(winners)}`);
console.log(`avg end resources: fish ${(res.fish / n).toFixed(1)}, bravery ${(res.bravery / n).toFixed(1)}, wisdom ${(res.wisdom / n).toFixed(1)}, in-game VP ${(res.vp / n).toFixed(1)}`);

console.log('\nVICTORY CARDS (held at game end)  avg pts | % scoring 0 | % held by winner');
Object.entries(victory)
  .sort((a, b) => b[1].total / b[1].n - a[1].total / a[1].n)
  .forEach(([id, v]) =>
    console.log(`  ${id.padEnd(28)} ${(v.total / v.n).toFixed(1).padStart(6)} | ${((100 * v.zero) / v.n).toFixed(0).padStart(3)}% | ${((100 * v.winner) / v.n).toFixed(0).padStart(3)}%  (n=${v.n})`),
  );

console.log('\nITEMS (owned at game end)  copies per game | % owned by winner');
Object.entries(owned)
  .sort((a, b) => b[1].n - a[1].n)
  .forEach(([id, v]) => console.log(`  ${id.padEnd(28)} ${(v.n / games).toFixed(2).padStart(5)} | ${((100 * v.winner) / v.n).toFixed(0).padStart(3)}%`));
