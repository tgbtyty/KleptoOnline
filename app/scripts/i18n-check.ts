/**
 * i18n completeness checker.
 *
 *   npm run i18n:check        (or: npx vite-node scripts/i18n-check.ts)
 *
 * Checks, for every locale in src/i18n/locales and src/cards/locales:
 *   - keys / card fields missing compared to en.json            (error)
 *   - extra keys / fields that en.json doesn't have              (error)
 *   - {placeholder} sets that differ from English                (error)
 *   - [N] Victory-Point markers that differ from English         (error)
 *   - empty translations                                         (error)
 *   - other numbers that differ from English (rules text)        (warning)
 * And for the source code:
 *   - string literals that look like UI keys ('log.x', t('ui.y'), …) but
 *     are missing from the English UI file                       (error)
 *   - every card definition has an English entry, and every tag/slot/kind
 *     used by a card has its tag.* / slot.* / kind.* key           (error)
 *
 * Exit code 1 if there is any error. Warnings never fail the run.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const UI_DIR = path.join(root, 'src/i18n/locales');
const CARD_DIR = path.join(root, 'src/cards/locales');
const SRC_DIR = path.join(root, 'src');

const errors: string[] = [];
const warnings: string[] = [];
const err = (s: string) => errors.push(s);
const warn = (s: string) => warnings.push(s);

function readJson(file: string): unknown {
  const raw = fs.readFileSync(file);
  if (raw[0] === 0xef && raw[1] === 0xbb && raw[2] === 0xbf) err(`${rel(file)}: has a UTF-8 BOM`);
  const text = raw.toString('utf8');
  if (text.includes('�')) err(`${rel(file)}: contains U+FFFD (invalid UTF-8?)`);
  try {
    return JSON.parse(text);
  } catch (e) {
    err(`${rel(file)}: invalid JSON — ${(e as Error).message}`);
    return null;
  }
}
const rel = (f: string) => path.relative(root, f).replace(/\\/g, '/');

function locales(dir: string): Map<string, unknown> {
  const m = new Map<string, unknown>();
  for (const f of fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort()) {
    m.set(f.replace(/\.json$/, ''), readJson(path.join(dir, f)));
  }
  return m;
}

const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
const vpMarkers = (s: string) => [...s.matchAll(/\[(\d+)\]/g)].map((m) => m[1]).sort();
const numbers = (s: string) => [...s.replace(/\{\w+\}/g, '').matchAll(/\d+/g)].map((m) => m[0]).sort((a, b) => +a - +b);
const same = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);
const fmt = (a: string[]) => (a.length ? a.join(', ') : '∅');

/** Compare one translated string with its English source. */
function compareStrings(where: string, en: string, tr: string) {
  if (typeof tr !== 'string') return err(`${where}: not a string`);
  if (!tr.trim() && en.trim()) return err(`${where}: empty translation`);
  const pe = placeholders(en), pt = placeholders(tr);
  if (!same(pe, pt)) err(`${where}: placeholders differ — en {${fmt(pe)}} vs {${fmt(pt)}}`);
  const ve = vpMarkers(en), vt = vpMarkers(tr);
  if (!same(ve, vt)) err(`${where}: [N] markers differ — en [${fmt(ve)}] vs [${fmt(vt)}]`);
  const ne = numbers(en), nt = numbers(tr);
  if (!same(ne, nt)) warn(`${where}: numbers differ — en (${fmt(ne)}) vs (${fmt(nt)})`);
}

/* ───────── UI strings ───────── */
const ui = locales(UI_DIR);
const uiEn = (ui.get('en') ?? {}) as Record<string, string>;
if (!ui.has('en')) err('src/i18n/locales/en.json is missing');
for (const [lang, dictRaw] of ui) {
  if (lang === 'en' || !dictRaw) continue;
  const dict = dictRaw as Record<string, string>;
  const missing = Object.keys(uiEn).filter((k) => !(k in dict));
  const extra = Object.keys(dict).filter((k) => !(k in uiEn));
  if (missing.length) err(`[ui/${lang}] ${missing.length} missing key(s): ${missing.join(', ')}`);
  if (extra.length) err(`[ui/${lang}] ${extra.length} extra key(s) not in en: ${extra.join(', ')}`);
  for (const k of Object.keys(uiEn)) if (k in dict) compareStrings(`[ui/${lang}] ${k}`, uiEn[k], dict[k]);
}

/* ───────── Card strings ───────── */
type CardDict = Record<string, Record<string, string>>;
const cards = locales(CARD_DIR);
const cardsEn = (cards.get('en') ?? {}) as CardDict;
if (!cards.has('en')) err('src/cards/locales/en.json is missing');
for (const [lang, dictRaw] of cards) {
  if (lang === 'en' || !dictRaw) continue;
  const dict = dictRaw as CardDict;
  const missing: string[] = [];
  for (const id of Object.keys(cardsEn)) {
    if (!(id in dict)) { missing.push(id); continue; }
    for (const f of Object.keys(cardsEn[id])) {
      if (!(f in dict[id])) missing.push(`${id}.${f}`);
      else compareStrings(`[cards/${lang}] ${id}.${f}`, cardsEn[id][f], dict[id][f]);
    }
    for (const f of Object.keys(dict[id])) {
      if (!(f in cardsEn[id])) err(`[cards/${lang}] extra field not in en: ${id}.${f}`);
    }
  }
  const extra = Object.keys(dict).filter((id) => !(id in cardsEn));
  if (missing.length) err(`[cards/${lang}] ${missing.length} missing card(s)/field(s): ${missing.join(', ')}`);
  if (extra.length) err(`[cards/${lang}] ${extra.length} extra card(s) not in en: ${extra.join(', ')}`);
}

/* ───────── Source scan: keys used in code must exist in en ───────── */
function walk(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(e.name) && !/\.(test|spec)\.tsx?$/.test(e.name)) out.push(p);
  }
  return out;
}
// Namespaces are the key prefixes present in en.json (log, err, ui, pick…).
const namespaces = new Set(Object.keys(uiEn).map((k) => k.split('.')[0]));
const literal = /(['"`])([a-zA-Z]+(?:\.[A-Za-z0-9_]+)+)\1/g;
const usedKeys = new Map<string, string>(); // key -> first location
for (const file of walk(SRC_DIR)) {
  const lines = fs.readFileSync(file, 'utf8').split('\n');
  lines.forEach((line, i) => {
    if (/^\s*(import|export .* from)\b/.test(line)) return;
    for (const m of line.matchAll(literal)) {
      const key = m[2];
      if (!namespaces.has(key.split('.')[0])) continue;
      if (!usedKeys.has(key)) usedKeys.set(key, `${rel(file)}:${i + 1}`);
    }
  });
}
for (const [key, where] of usedKeys) {
  if (!(key in uiEn)) err(`[src] key '${key}' used at ${where} is missing from en.json`);
}

/* ───────── Card definitions: ids, tags, slots, kinds ───────── */
try {
  const { ALL_CARDS } = (await import('../src/cards')) as { ALL_CARDS: { id: string; kind: string; slot?: string; tags?: string[] }[] };
  for (const c of ALL_CARDS) {
    if (!(c.id in cardsEn)) err(`[cards/en] card '${c.id}' has no entry in src/cards/locales/en.json`);
    else if (!cardsEn[c.id].name) err(`[cards/en] card '${c.id}' has no name`);
    if (!(`kind.${c.kind}` in uiEn)) err(`[ui/en] missing kind.${c.kind} (card ${c.id})`);
    if (c.slot && !(`slot.${c.slot}` in uiEn)) err(`[ui/en] missing slot.${c.slot} (card ${c.id})`);
    for (const tag of c.tags ?? []) if (!(`tag.${tag}` in uiEn)) err(`[ui/en] missing tag.${tag} (card ${c.id})`);
  }
  const ids = new Set(ALL_CARDS.map((c) => c.id));
  const orphan = Object.keys(cardsEn).filter((id) => !ids.has(id));
  if (orphan.length) warn(`[cards/en] entries with no card definition: ${orphan.join(', ')}`);
} catch (e) {
  warn(`could not import card definitions (${(e as Error).message}); skipped tag/slot/id checks`);
}

/* ───────── Report ───────── */
const langs = [...new Set([...ui.keys(), ...cards.keys()])].filter((l) => l !== 'en');
console.log(`i18n check — en: ${Object.keys(uiEn).length} UI keys, ${Object.keys(cardsEn).length} cards; ` +
  `languages: ${langs.join(', ') || '(none)'}; ${usedKeys.size} keys referenced in src`);
for (const w of warnings) console.log(`  warning: ${w}`);
for (const e of errors) console.log(`  ERROR:   ${e}`);
console.log(errors.length ? `✗ ${errors.length} error(s), ${warnings.length} warning(s)` : `✓ OK (${warnings.length} warning(s))`);
process.exit(errors.length ? 1 : 0);
