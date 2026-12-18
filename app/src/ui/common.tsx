import { createPortal } from 'react-dom';
import { useEffect, useState, type ReactNode } from 'react';
import { LANGUAGES, useLang, useT } from '../i18n';
import { defIdOf } from '../cards';
import { useSession } from '../net/session';
import type { Resource } from '../cards/types';

export const RES_ICON: Record<Resource, string> = { fish: '🐟', bravery: '🦁', wisdom: '🦉', vp: '⭐' };

/** Renders card text with **bold**, *italic*, [N] highlights and line breaks. */
export function RichText({ text, className }: { text: string; className?: string }) {
  const lines = text.split('\n');
  return (
    <span className={className}>
      {lines.map((line, li) => (
        <span key={li}>
          {li > 0 && <br />}
          {parseInline(line)}
        </span>
      ))}
    </span>
  );
}

function parseInline(s: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /(\*\*[^*]+\*\*|\*[^*]+\*|\[\d+\])/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let k = 0;
  while ((m = re.exec(s))) {
    if (m.index > last) out.push(s.slice(last, m.index));
    const tok = m[0];
    if (tok.startsWith('**')) out.push(<b key={k++}>{tok.slice(2, -2)}</b>);
    else if (tok.startsWith('[')) out.push(<span key={k++} className="vpnum">{tok.slice(1, -1)}</span>);
    else out.push(<i key={k++}>{tok.slice(1, -1)}</i>);
    last = m.index + tok.length;
  }
  if (last < s.length) out.push(s.slice(last));
  return out;
}

/**
 * Formats log / decision params: "p:<id>" -> player name, "c:<uid>" -> card
 * name, "r:<res>" -> resource name, `res` -> resource name, `o` -> option label.
 */
export function useFmt() {
  const { t, tc } = useT();
  const view = useSession((s) => s.view);
  const lobby = useSession((s) => s.lobby);
  const name = (pid: string) =>
    view?.players.find((p) => p.id === pid)?.name ?? lobby?.seats.find((s) => s.id === pid)?.name ?? pid;
  const val = (k: string, v: string | number, params: Record<string, string | number>): string => {
    if (k === 'team') return t(`team.${v}`);
    if (typeof v === 'number') return String(v);
    if (v.startsWith('p:')) return name(v.slice(2));
    if (v.startsWith('c:')) return tc(defIdOf(v.slice(2)), 'name') || v.slice(2);
    if (v.startsWith('r:')) return `${RES_ICON[v.slice(2) as Resource] ?? ''} ${t('res.' + v.slice(2))}`;
    if (k === 'res') return `${RES_ICON[v as Resource] ?? ''} ${t('res.' + v)}`;
    if (k === 'o') {
      const { o: _o, ...rest } = params;
      void _o;
      return fmt(v, rest);
    }
    if (k === 'pay') {
      const [n, kind] = v.split(' ');
      return kind ? `${n} ${RES_ICON[kind as Resource] ?? ''}` : t('pay.free');
    }
    return v;
  };
  const fmt = (key: string, params?: Record<string, string | number>): string => {
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(params ?? {})) out[k] = val(k, v, params ?? {});
    return tidy(t(key, out));
  };
  /**
   * Like fmt, but returns nodes: card names bold, player names in their colour.
   * `card` can render card names specially (e.g. with a hover preview).
   */
  const rich = (key: string, params?: Record<string, string | number>, card?: (uid: string, text: string, key: number) => ReactNode): ReactNode => {
    const ps = params ?? {};
    const marks: Record<string, string> = {};
    for (const k of Object.keys(ps)) marks[k] = `@@${k}@@`;
    const parts = t(key, marks).split(/@@([A-Za-z0-9_]+)@@/);
    let prevEndsPunct = false;
    return parts.map((part, i) => {
      if (i % 2 === 0) {
        const txt = prevEndsPunct ? part.replace(/^[.!。！]/, '') : part;
        prevEndsPunct = false;
        return txt;
      }
      const v = ps[part];
      const text = val(part, v, ps);
      prevEndsPunct = /[!?.！？。]$/.test(text);
      if (typeof v === 'string' && v.startsWith('c:')) return card ? card(v.slice(2), text, i) : <b key={i} className="log-card">{text}</b>;
      if (typeof v === 'string' && v.startsWith('p:')) {
        const color = view?.players.find((p) => p.id === v.slice(2))?.color;
        return <b key={i} style={{ color }}>{text}</b>;
      }
      return <span key={i}>{text}</span>;
    });
  };
  return { fmt, rich, name, t, tc };
}

/** Card names ending in "!" or "." followed by sentence punctuation read badly ("Grogs!."). */
function tidy(s: string): string {
  return s.replace(/([!?])[.!]/g, '$1');
}

export function Modal({
  title,
  onClose,
  onMinimize,
  children,
  wide,
  className,
}: {
  title: ReactNode;
  onClose?: () => void;
  /** Shows a "peek at the board" button (for decisions that can't be closed). */
  onMinimize?: () => void;
  children: ReactNode;
  wide?: boolean;
  className?: string;
}) {
  const { t } = useT();
  useEffect(() => {
    if (!onClose) return;
    const h = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [onClose]);
  return createPortal(
    <div className="modal-backdrop" onClick={onClose}>
      <div className={`modal ${wide ? 'wide' : ''} ${className ?? ''}`} onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h3>{title}</h3>
          {onMinimize && (
            <button className="small-btn" onClick={onMinimize} title={t('ui.peekHint')}>
              👀 {t('ui.peek')}
            </button>
          )}
          {onClose && (
            <button className="icon-btn" onClick={onClose} aria-label="close">
              ✕
            </button>
          )}
        </div>
        <div className="modal-body">{children}</div>
      </div>
    </div>,
    document.body,
  );
}

export function LangSwitch() {
  const { lang, setLang } = useLang();
  return (
    <select className="lang" value={lang} onChange={(e) => setLang(e.target.value as typeof lang)} aria-label="language">
      {LANGUAGES.map((l) => (
        <option key={l.code} value={l.code}>
          {l.label}
        </option>
      ))}
    </select>
  );
}

export function Toast() {
  const toast = useSession((s) => s.toast);
  const { t } = useT();
  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => useSession.setState({ toast: null }), 3500);
    return () => clearTimeout(id);
  }, [toast]);
  if (!toast) return null;
  return <div className="toast">{t(toast.key)}</div>;
}

const RES_HELP: Resource[] = ['fish', 'bravery', 'wisdom'];

export function Res({ res, n, big }: { res: Resource; n: number; big?: boolean }) {
  const { t } = useT();
  const [tip, setTip] = useState<DOMRect | null>(null);
  const help = RES_HELP.includes(res);
  return (
    <span
      className={`res res-${res} ${big ? 'big' : ''}`}
      title={help ? undefined : t('res.' + res)}
      onMouseEnter={help ? (e) => setTip(e.currentTarget.getBoundingClientRect()) : undefined}
      onMouseLeave={help ? () => setTip(null) : undefined}
    >
      <span className="res-icon">{RES_ICON[res]}</span>
      <span className="res-n">{n}</span>
      {tip &&
        createPortal(
          <div className="res-tip" style={{ left: Math.min(tip.left, window.innerWidth - 270), top: tip.bottom + 6 }}>
            <b>{RES_ICON[res]} {t('res.' + res)}</b>
            <div>{t('resHelp.' + res)}</div>
          </div>,
          document.body,
        )}
    </span>
  );
}

/** "Team A" / "Team B" with its colour. */
export function TeamBadge({ team, small }: { team: number; small?: boolean }) {
  const { t } = useT();
  return <span className={`team-badge team-${team} ${small ? 'small' : ''}`}>{t(`team.${team}`)}</span>;
}
