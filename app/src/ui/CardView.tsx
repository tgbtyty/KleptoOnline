import { useState } from 'react';
import { artOf, defOf, defIdOf, printOf } from '../cards';
import { useT } from '../i18n';
import manifest from '../cards/artManifest.json';
import { HIDDEN } from '../engine/view';
import { Modal, RES_ICON, RichText } from './common';

const BASE = import.meta.env.BASE_URL;
const hasArt = (id?: string) => !!id && !!(manifest as Record<string, { art: boolean }>)[id]?.art;

export type CardSize = 'xs' | 'sm' | 'md' | 'lg';

interface Props {
  uid: string;
  size?: CardSize;
  onClick?: () => void;
  selected?: boolean;
  glow?: boolean;
  /** Current VP value shown on Victory cards. */
  value?: number | null;
  /** Hide the "view printed card" button. */
  noPrint?: boolean;
  className?: string;
  /** Click opens a large view of the card (when no onClick is given). */
  zoomable?: boolean;
  title?: string;
}

export function CardView({ uid, size = 'md', onClick, selected, glow, value, noPrint, className, zoomable, title }: Props) {
  const { t, tc } = useT();
  const [showPrint, setShowPrint] = useState(false);
  const [zoom, setZoom] = useState(false);
  if (!onClick && zoomable && uid !== HIDDEN) onClick = () => setZoom(true);

  if (uid === HIDDEN) {
    return (
      <div className={`card card-${size} card-back ${className ?? ''}`} onClick={onClick}>
        <div className="card-back-inner">🐾</div>
      </div>
    );
  }

  const def = defOf(uid);
  const id = defIdOf(uid);
  const name = tc(id, 'name');
  const text = tc(id, 'text');
  const flavor = tc(id, 'flavor');
  const orTitle = tc(id, 'orTitle');
  const orText = tc(id, 'orText');
  const art = artOf(uid);
  const print = printOf(uid);

  return (
    <div
      className={`card card-${size} kind-${def.kind} ${selected ? 'selected' : ''} ${glow ? 'glow' : ''} ${onClick ? 'clickable' : ''} ${zoomable && !selected ? 'zoomable' : ''} ${className ?? ''}`}
      onClick={onClick}
      title={title}
    >
      <div className="card-head">
        <span className="card-kind">{t(`kind.${def.kind}`)}</span>
        {def.kind === 'item' && def.slot && <span className="card-slot">{t(`slot.${def.slot}`)}</span>}
        {value !== undefined && def.kind === 'victory' && (
          <span className="card-value" title={t('ui.currentValue')}>
            {value === null ? '?' : value} ⭐
          </span>
        )}
      </div>

      {def.kind === 'item' && (
        <div className="card-top">
          {hasArt(art) ? <img className="card-art" src={`${BASE}cards/art/${art}.webp`} alt="" draggable={false} /> : <div className="card-art placeholder" />}
          <div className="card-cost">
            {def.req && (
              <div className="req">
                {t('ui.req')}: {def.req.min} {RES_ICON[def.req.res]}
              </div>
            )}
            <div className="cost-label">{t('ui.cost')}</div>
            <div className="cost-n">{def.cost === 0 ? t('pay.free') : <>{def.cost} {RES_ICON[def.costUnit ?? 'fish']}</>}</div>
          </div>
        </div>
      )}

      <div className="card-name">{name}</div>
      <div className="card-text">
        {text && <RichText text={text} />}
        {flavor && (
          <div className="flavor">
            <RichText text={flavor} />
          </div>
        )}
      </div>

      {def.kind === 'item' && size !== 'xs' && (
        <div className="card-tags">
          {def.tags.map((tag) => (
            <span key={tag} className={`tag ${['Weapon', 'Armor', 'Accessory'].includes(tag) ? 'tag-bold' : ''}`}>
              {t(`tag.${tag}`) === `tag.${tag}` ? tag : t(`tag.${tag}`)}
            </span>
          ))}
        </div>
      )}

      {orTitle && def.kind !== 'victory' && size !== 'xs' && (
        <div className="card-or">
          <div className="or-word">{t('ui.or')}</div>
          <div className="or-title">{orTitle}</div>
          <div className="or-text">
            <RichText text={orText} />
          </div>
        </div>
      )}

      {!noPrint && print && size !== 'xs' && (
        <button
          className="print-btn"
          title={t('ui.viewPrinted')}
          onClick={(e) => {
            e.stopPropagation();
            setShowPrint(true);
          }}
        >
          🖼
        </button>
      )}
      {zoom && (
        <span onClick={(e) => e.stopPropagation()}>
        <Modal title={name} onClose={() => setZoom(false)}>
          <div className="center row">
            <CardView uid={uid} size="lg" value={value} />
          </div>
        </Modal>
        </span>
      )}
      {showPrint && print && (
        <span onClick={(e) => e.stopPropagation()}>
        <Modal title={name} onClose={() => setShowPrint(false)}>
          <img className="printed" src={`${BASE}cards/original/${print}.webp`} alt={name} />
          <p className="muted small">{t('ui.printedNote')}</p>
        </Modal>
        </span>
      )}
    </div>
  );
}

/** A one-line card reference (name in a pill); click to see the full card. */
export function CardChip({ uid, prefix, glow }: { uid: string; prefix?: string; glow?: boolean }) {
  const { tc } = useT();
  const [zoom, setZoom] = useState(false);
  if (uid === HIDDEN) return <span className="card-chip kind-victory">🐾</span>;
  const def = defOf(uid);
  const name = tc(defIdOf(uid), 'name');
  return (
    <>
      <button className={`card-chip kind-${def.kind} ${glow ? 'glow' : ''}`} onClick={() => setZoom(true)} title={name}>
        {prefix && <span className="chip-prefix">{prefix}</span>}
        {name}
      </button>
      {zoom && (
        <Modal title={name} onClose={() => setZoom(false)}>
          <div className="center row">
            <CardView uid={uid} size="lg" />
          </div>
        </Modal>
      )}
    </>
  );
}
