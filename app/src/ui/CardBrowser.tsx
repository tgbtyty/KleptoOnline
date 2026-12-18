/**
 * Card list: browse every card in the game (main deck and Victory deck),
 * with filters by kind, tag and text search. Opened from the home screen.
 */
import { useMemo, useState } from 'react';
import { ALL_CARDS, ALL_TAGS } from '../cards';
import type { CardDef } from '../cards/types';
import { useT } from '../i18n';
import { CardView } from './CardView';
import { Modal } from './common';

type Kind = 'all' | CardDef['kind'];
type Sort = 'deck' | 'name' | 'cost';
const KINDS: Kind[] = ['all', 'item', 'battle', 'event', 'victory'];
/** Main deck first, then the Victory deck. */
const ORDERED = (['item', 'battle', 'event', 'victory'] as const).flatMap((k) => ALL_CARDS.filter((c) => c.kind === k));

export function CardBrowser({ onClose }: { onClose: () => void }) {
  const { t, tc, lang } = useT();
  const [kind, setKind] = useState<Kind>('all');
  const [tag, setTag] = useState('');
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<Sort>('deck');

  const tagName = (tg: string) => (t(`tag.${tg}`) === `tag.${tg}` ? tg : t(`tag.${tg}`));
  const name = (c: CardDef) => tc(c.id, 'name');

  const cards = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const text = (c: CardDef) =>
      [c.id, ...['name', 'text', 'flavor', 'orTitle', 'orText'].map((f) => tc(c.id, f))].join(' ').replace(/\*\*|\[|\]/g, '').toLowerCase();
    const list = ORDERED.filter(
      (c) =>
        (kind === 'all' || c.kind === kind) &&
        (!tag || (c.kind === 'item' && c.tags.includes(tag))) &&
        (!needle || text(c).includes(needle)),
    );
    if (sort === 'name') list.sort((a, b) => name(a).localeCompare(name(b), lang));
    if (sort === 'cost') list.sort((a, b) => (a.kind === 'item' ? a.cost : 1e9) - (b.kind === 'item' ? b.cost : 1e9));
    return list;
  }, [kind, tag, q, sort, lang]); // eslint-disable-line react-hooks/exhaustive-deps

  const copies = cards.reduce((n, c) => n + c.count, 0);

  return (
    <Modal title={t('cards.title')} onClose={onClose} wide className="card-browser">
      <div className="cb-filters">
        <div className="cb-tabs">
          {KINDS.map((k) => (
            <button key={k} className={kind === k ? 'primary' : ''} onClick={() => setKind(k)}>
              {t(`cards.kind.${k}`)}
            </button>
          ))}
        </div>
        <div className="row">
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('cards.search')} autoFocus />
          <select value={tag} onChange={(e) => setTag(e.target.value)} title={t('cards.tag')}>
            <option value="">{t('cards.anyTag')}</option>
            {ALL_TAGS.map((tg) => (
              <option key={tg} value={tg}>
                {tagName(tg)}
              </option>
            ))}
          </select>
          <select value={sort} onChange={(e) => setSort(e.target.value as Sort)} title={t('cards.sort')}>
            {(['deck', 'name', 'cost'] as Sort[]).map((s) => (
              <option key={s} value={s}>
                {t(`cards.sort.${s}`)}
              </option>
            ))}
          </select>
        </div>
        <div className="small muted">{t('cards.count', { n: cards.length, m: copies })}</div>
      </div>
      {cards.length === 0 ? (
        <p className="muted center">{t('cards.none')}</p>
      ) : (
        <div className="cb-grid">
          {cards.map((c) => (
            <div key={c.id} className="cb-cell">
              <CardView uid={`${c.id}#0`} size="md" zoomable />
              <span className={`cb-copies ${c.count === 0 ? 'none' : ''}`}>{t('cards.copies', { n: c.count })}</span>
            </div>
          ))}
        </div>
      )}
    </Modal>
  );
}
