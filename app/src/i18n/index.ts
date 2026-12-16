/**
 * Minimal i18n layer.
 *
 * - UI strings live in ./locales/<lang>.json (flat keys, "{name}" placeholders).
 * - Card strings live in ../cards/locales/<lang>.json keyed by card id.
 * - Missing keys fall back to English, then to the key itself, so a half-
 *   translated language never breaks the game.
 *
 * To add a language: add the JSON files, then register it in LANGUAGES below.
 * Run `npm run i18n:check` to list missing keys.
 */
import { create } from 'zustand';
import uiEn from './locales/en.json';
import uiZh from './locales/zh.json';
import cardsEn from '../cards/locales/en.json';
import cardsZh from '../cards/locales/zh.json';

export type Lang = 'en' | 'zh';

type Dict = Record<string, string>;
type CardDict = Record<string, Record<string, string>>;

export const LANGUAGES: { code: Lang; label: string; ui: Dict; cards: CardDict }[] = [
  { code: 'en', label: 'English', ui: uiEn as Dict, cards: cardsEn as CardDict },
  { code: 'zh', label: '中文', ui: uiZh as Dict, cards: cardsZh as CardDict },
];

const byCode = Object.fromEntries(LANGUAGES.map((l) => [l.code, l]));

function initialLang(): Lang {
  const saved = typeof localStorage !== 'undefined' ? localStorage.getItem('kk.lang') : null;
  if (saved && saved in byCode) return saved as Lang;
  if (typeof navigator !== 'undefined' && navigator.language?.startsWith('zh')) return 'zh';
  return 'en';
}

export const useLang = create<{ lang: Lang; setLang: (l: Lang) => void }>((set) => ({
  lang: initialLang(),
  setLang: (lang) => {
    localStorage.setItem('kk.lang', lang);
    set({ lang });
  },
}));

export type Params = Record<string, string | number>;

function interpolate(s: string, params?: Params): string {
  if (!params) return s;
  return s.replace(/\{(\w+)\}/g, (m, k) => (k in params ? String(params[k]) : m));
}

/** Translate a UI key in a specific language (pure; usable outside React). */
export function translate(lang: Lang, key: string, params?: Params): string {
  const s = byCode[lang]?.ui[key] ?? byCode.en.ui[key] ?? key;
  return interpolate(s, params);
}

/** Translate a card field (name, text, orTitle, orText, flavor...). */
export function translateCard(lang: Lang, cardId: string, field: string, params?: Params): string {
  const s = byCode[lang]?.cards[cardId]?.[field] ?? byCode.en.cards[cardId]?.[field] ?? '';
  return interpolate(s, params);
}

/** React hook: returns t() and tc() bound to the current language. */
export function useT() {
  const lang = useLang((s) => s.lang);
  return {
    lang,
    t: (key: string, params?: Params) => translate(lang, key, params),
    tc: (cardId: string, field: string, params?: Params) => translateCard(lang, cardId, field, params),
  };
}
