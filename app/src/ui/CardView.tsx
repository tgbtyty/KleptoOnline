import { useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { artOf, defOf, defIdOf, itemDefOf, printOf } from '../cards';
import { useT } from '../i18n';
import manifest from '../cards/artManifest.json';
import { HIDDEN } from '../engine/view';
import { Modal, RES_ICON, RichText } from './common';
import { useSession } from '../net/session';
import type { Resource } from '../cards/types';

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
  const statLine = def.kind === 'item' ? <CardStats uid={uid} compact={size === 'xs'} /> : null;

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

      {statLine}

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

const STAT_RES: Resource[] = ['fish', 'bravery', 'wisdom', 'vp'];

/** End-of-game VP an owned item is currently worth (Exotic Collar), or null. */
function useWorth(uid: string): number | null {
  const owner = useSession((s) => s.view?.players.find((p) => p.items.includes(uid)));
  const def = defOf(uid);
  const m = def.kind === 'item' ? def.mods?.endGameVpPerTag : undefined;
  if (!m || !owner) return null;
  return owner.items.filter((u) => itemDefOf(u).tags.includes(m.tag)).length * m.vp + (def.kind === 'item' ? def.endGameVp ?? 0 : 0);
}

/** Wrap anything: hovering shows the full card next to the pointer. */
export function HoverCard({ uid, children }: { uid: string; children: ReactNode }) {
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  if (uid === HIDDEN) return <>{children}</>;
  return (
    <span
      className="hover-card-wrap"
      onMouseEnter={(e) => setPos({ x: e.clientX, y: e.clientY })}
      onMouseMove={(e) => setPos({ x: e.clientX, y: e.clientY })}
      onMouseLeave={() => setPos(null)}
      onMouseDown={() => setPos(null)}
    >
      {children}
      {pos && <HoverPopup uid={uid} pos={pos} size="md" />}
    </span>
  );
}

function HoverPopup({ uid, pos, size }: { uid: string; pos: { x: number; y: number }; size: 'sm' | 'md' }) {
  const [W, H] = size === 'md' ? [200, 330] : [160, 250];
  const style = {
    left: pos.x > W + 30 ? pos.x - W - 18 : pos.x + 18,
    top: Math.max(8, Math.min(pos.y - H / 2, window.innerHeight - H - 16)),
  };
  return createPortal(
    <div className="card-hover" style={style}>
      <CardView uid={uid} size={size} noPrint />
    </div>,
    document.body,
  );
}

/** Running totals of what an owned item has done so far (e.g. Fish made by Space Stock). */
export function CardStats({ uid, compact }: { uid: string; compact?: boolean }) {
  const { t } = useT();
  const st = useSession((s) => s.view?.stats?.[uid]);
  const worth = useWorth(uid);
  if (worth !== null) {
    return (
      <div className="card-stats" title={t('stats.worthHint')}>
        {!compact && <span className="card-stats-label">{t('stats.worth')}: </span>}+{worth} ⭐
      </div>
    );
  }
  if (!st) return null;
  const res = STAT_RES.filter((r) => st[r]).map((r) => `${st[r] > 0 ? '+' : ''}${st[r]} ${RES_ICON[r]}`);
  const extra = [
    ...(st.saved ? [t('stats.saved', { n: st.saved })] : []),
    ...(st.triggers ? [t('stats.triggers', { n: st.triggers })] : []),
  ];
  const all = [...res, ...extra];
  if (!all.length) return null;
  const shown = compact ? (res.length ? res : extra.slice(0, 1)) : all;
  return (
    <div className="card-stats" title={`${t('stats.title')}: ${all.join(' · ')}`}>
      {!compact && <span className="card-stats-label">{t('stats.title')}: </span>}
      {shown.join(' · ')}
    </div>
  );
}

/**
 * A card name in running text (the log): hovering shows the card next to the
 * pointer, clicking opens it (also works on touch screens).
 */
export function CardHoverName({ uid, children }: { uid: string; children: ReactNode }) {
  const { tc } = useT();
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const [zoom, setZoom] = useState(false);
  let def;
  try {
    def = defOf(uid);
  } catch {
    return <b className="log-card">{children}</b>;
  }
  return (
    <>
      <b
        className={`log-card hover-card-name kind-${def.kind}`}
        onMouseEnter={(e) => setPos({ x: e.clientX, y: e.clientY })}
        onMouseMove={(e) => setPos({ x: e.clientX, y: e.clientY })}
        onMouseLeave={() => setPos(null)}
        onClick={() => {
          setPos(null);
          setZoom(true);
        }}
      >
        {children}
      </b>
      {pos && <HoverPopup uid={uid} pos={pos} size="sm" />}
      {zoom && (
        <Modal title={tc(defIdOf(uid), 'name')} onClose={() => setZoom(false)}>
          <div className="center row">
            <CardView uid={uid} size="lg" />
          </div>
        </Modal>
      )}
    </>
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
