/**
 * One-off generator: builds src/cards/locales/en.json from the transcription
 * of the printed cards (scripts/transcription.json). After the first run,
 * edit en.json directly — re-running OVERWRITES it (use --force).
 */
import fs from 'node:fs';
import { ALL_CARDS } from '../src/cards';

const out = 'src/cards/locales/en.json';
if (fs.existsSync(out) && Object.keys(JSON.parse(fs.readFileSync(out, 'utf8'))).length && !process.argv.includes('--force')) {
  console.log('en.json already has content; pass --force to regenerate');
  process.exit(0);
}
const tr: any[] = JSON.parse(fs.readFileSync('scripts/transcription.json', 'utf8'));
const byId = new Map(tr.map((c) => [c.id, c]));

const FIXES: [RegExp, string][] = [
  [/another to player/g, 'another player'],
  [/equal to your half your/g, 'equal to half your'],
  [/peace at least/g, 'peace at last'],
  [/draw \*\*Victory Card\*\* for every/g, 'draw a **Victory Card** for every'],
  [/an opponents' card/g, "an opponent's item"],
  [/an opponents'\./g, "an opponent's."],
  [/Ying and Yang/g, 'Yin and Yang'],
];
const fix = (s: string | null | undefined) => {
  if (!s) return s ?? '';
  for (const [re, to] of FIXES) s = s.replace(re, to);
  return s.trim();
};

const result: Record<string, Record<string, string>> = {};
for (const d of ALL_CARDS) {
  const t = byId.get(d.prints?.[0] ?? '');
  if (!t) { console.warn('no transcription for', d.id); continue; }
  let text: string = t.text ?? '';
  let flavor = '';
  // split italic flavour lines from rules text for items
  const parts = text.split(/\n\s*\n/);
  if (d.kind === 'item' && parts.length > 1 && /^\*[^*].*\*$/s.test(parts[parts.length - 1].trim())) {
    flavor = parts.pop()!.trim().replace(/^\*|\*$/g, '');
    text = parts.join('\n\n');
  } else if (d.kind === 'item' && /^\*[^*].*\*$/s.test(text.trim()) && !/\*\*/.test(text)) {
    flavor = text.trim().replace(/^\*|\*$/g, '');
    text = '';
  }
  // strip REQ/Cost lines (rendered from data)
  text = text.replace(/^REQ:.*\n?/m, '').replace(/^Cost:.*\n?/m, '').trim();
  const entry: Record<string, string> = { name: fix(t.name).replace(/^Ying and Yang$/, 'Yin and Yang') };
  if (text) entry.text = fix(text);
  if (flavor) entry.flavor = fix(flavor);
  if (t.or_title) entry.orTitle = fix(t.or_title);
  if (t.or_text) entry.orText = fix(t.or_text);
  result[d.id] = entry;
}
// Duplicate-named Battlefield variants share a name; that's fine.
fs.writeFileSync(out, JSON.stringify(result, null, 2) + '\n');
console.log('wrote', Object.keys(result).length, 'cards');
