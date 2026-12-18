/**
 * Bot strength test: plays games between bot levels and prints win rates.
 *
 *   npx tsx scripts/botmatch.ts 40 challenge,beginner,beginner,beginner
 *   npx tsx scripts/botmatch.ts 40 regular,beginner
 *   npx tsx scripts/botmatch.ts 20 teams:challenge,challenge/beginner,beginner
 *
 * Seats are rotated every game so no level profits from playing first.
 */
import { createGame, applyAction, applyHostAction, roundComplete, type NewPlayer } from '../src/engine/engine';
import { botAction } from '../src/engine/bots';
import { LEVELS, TUNE } from '../src/engine/ai';
if (process.env.KK_TUNE) Object.assign(TUNE, JSON.parse(process.env.KK_TUNE));
if (process.env.KK_CHALLENGE) Object.assign(LEVELS.challenge, JSON.parse(process.env.KK_CHALLENGE));
import { Rng } from '../src/engine/rng';
import type { BotLevel, GameState } from '../src/engine/types';

const games = Number(process.argv[2] ?? 20);
const spec = process.argv[3] ?? 'challenge,beginner,beginner,beginner';
const teams = spec.startsWith('teams:');
const groups = (teams ? spec.slice(6) : spec).split('/').map((g) => g.split(',') as BotLevel[]);
const lineup: { level: BotLevel; team?: number }[] = teams
  ? groups.flatMap((g, team) => g.map((level) => ({ level, team })))
  : groups[0].map((level) => ({ level }));

function play(seed: number, rot: number): GameState {
  const seats = lineup.map((_, i) => lineup[(i + rot) % lineup.length]);
  const players: NewPlayer[] = seats.map((x, i) => ({ id: `p${i}`, name: `${x.level}${x.team ?? ''}`, isBot: true, botLevel: x.level, team: x.team }));
  let s = createGame(players, seed, teams ? { mode: 'teams' } : {});
  const rng = new Rng(seed ^ 0x9e3779b9);
  for (let step = 0; step < 200000 && s.phase !== 'gameOver'; step++) {
    let acted = false;
    for (const p of s.players) {
      const a = botAction(s, p.id, () => rng.next());
      if (!a) continue;
      const r = applyAction(s, p.id, a);
      if (r.error) throw new Error(`seed ${seed}: ${r.error} for ${p.name} ${JSON.stringify(a)}`);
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

const wins: Record<string, number> = {};
const scores: Record<string, number[]> = {};
const t0 = Date.now();
for (let g = 0; g < games; g++) {
  const s = play(Number(process.env.KK_SEED ?? 5000) + g, g);
  if (teams) {
    const [a, b] = s.teamFinal!;
    const key = (t: number) => `team ${t} (${groups[t].join('+')})`;
    for (const t of s.teamFinal!) (scores[key(t.team)] ??= []).push(t.score);
    if (a.score > b.score) wins[key(a.team)] = (wins[key(a.team)] ?? 0) + 1;
    else for (const t of [a, b]) wins[key(t.team)] = (wins[key(t.team)] ?? 0) + 0.5;
  } else {
    const top = s.final![0].total;
    const winners = s.final!.filter((f) => f.total === top);
    for (const f of s.final!) {
      const name = s.players.find((p) => p.id === f.pid)!.name;
      (scores[name] ??= []).push(f.total);
      if (f.total === top) wins[name] = (wins[name] ?? 0) + 1 / winners.length;
    }
  }
  process.stdout.write(`  ${g + 1}/${games}\r`);
}
const per = (Date.now() - t0) / games / 1000;
console.log(`\n${games} games of ${spec} · ${per.toFixed(1)}s per game`);
const counts: Record<string, number> = {};
for (const x of lineup) {
  const k = teams ? `team ${x.team} (${groups[x.team!].join('+')})` : `${x.level}`;
  counts[k] = teams ? 1 : (counts[k] ?? 0) + 1;
}
for (const k of Object.keys(scores).sort()) {
  const n = teams ? 1 : counts[k.replace(/\d+$/, '')] ?? 1;
  const avg = scores[k].reduce((a, b) => a + b, 0) / scores[k].length;
  console.log(`  ${k.padEnd(28)} wins ${(((wins[k] ?? 0) / games / n) * 100).toFixed(0).padStart(3)}% (per seat) · avg score ${avg.toFixed(1)}`);
}
