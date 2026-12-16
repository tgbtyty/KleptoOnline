import { useState } from 'react';
import { pendingDecision } from '../../engine/engine';
import { victoryValue } from '../../engine/scoring';
import { defIdOf, itemDefOf, victoryDefOf } from '../../cards';
import type { Decision } from '../../engine/types';
import { useSession } from '../../net/session';
import { CardView } from '../CardView';
import { Modal, RES_ICON, useFmt } from '../common';
import { asState, useMe, useView } from './hooks';
import { Die } from './Fx';
import { StaffPicker, ActivatableList } from './Dialogs';

/**
 * Shows the current decision the local player must make as a modal.
 * Dice rolls are not shown here: they are docked in the draw area (RollPanel)
 * so the drawn card and the board stay visible.
 */
export function DecisionPanel() {
  const me = useMe();
  const d = pendingDecision(me);
  if (!d || d.type === 'roll') return null;
  return <DecisionBody d={d} key={JSON.stringify(d)} />;
}

/** The card whose effect is asking (for context in the dialog). */
function SourceLine() {
  const me = useMe();
  const { tc, t } = useFmt();
  const r = me.resolutions[me.resolutions.length - 1];
  const src = r?.frames[r.frames.length - 1]?.src ?? r?.ctx.card;
  if (!src) return null;
  return (
    <div className="small muted">
      {t('dec.from')} <b>{tc(defIdOf(src), 'name')}</b>
    </div>
  );
}

function DecisionBody({ d }: { d: Exclude<Decision, { type: 'roll' }> }) {
  const { fmt, t, name } = useFmt();
  const send = useSession((s) => s.sendAction);
  const view = useView();
  const me = useMe();
  const answer = (value: unknown) => send({ type: 'answer', value });
  const [multi, setMulti] = useState<string[]>([]);
  const [dist, setDist] = useState<Record<string, number>>({});
  const [copyPick, setCopyPick] = useState<string | null>(() =>
    d.type === 'chooseCopy' && d.options.length ? [...d.options].sort((a, b) => b.value - a.value)[0].uid : null,
  );
  const [hidden, setHidden] = useState(false);

  if (hidden) {
    return (
      <button className="decision-pill primary" onClick={() => setHidden(false)}>
        ⚠ {t('ui.decisionPending')}
      </button>
    );
  }
  const hide = () => setHidden(true);

  switch (d.type) {
    case 'choose':
      return (
        <Modal title={t('dec.choose')} onMinimize={hide}>
          <div className="decision-with-card">
            {d.card && <CardView uid={d.card} size="sm" noPrint />}
            <div className="choice-list">
              {d.options.map((o, i) => (
                <button key={i} className="choice" disabled={o.disabled} onClick={() => answer(i)}>
                  {fmt(o.label, o.params)}
                </button>
              ))}
            </div>
          </div>
        </Modal>
      );
    case 'chooseOwnItem':
      return (
        <Modal title={t(d.reason.startsWith('pick.') ? d.reason : `dec.ownItem.${d.reason}`)} wide onMinimize={hide}>
          <SourceLine />
          <p className="muted small">{t('dec.clickCard')}</p>
          <div className="card-grid">
            {d.options.map((u) => (
              <CardView key={u} uid={u} size="sm" onClick={() => answer(u)} />
            ))}
          </div>
        </Modal>
      );
    case 'chooseOpponent':
      return (
        <Modal title={t(d.reason)} onMinimize={hide}>
          <SourceLine />
          <div className="choice-list">
            {d.options.map((pid) => {
              const p = view.players.find((q) => q.id === pid)!;
              return (
                <button key={pid} className="choice" onClick={() => answer(pid)}>
                  <b style={{ color: p.color }}>{p.name}</b> · {RES_ICON.fish}
                  {p.fish} {RES_ICON.bravery}
                  {p.bravery} {RES_ICON.wisdom}
                  {p.wisdom} {RES_ICON.vp}
                  {p.vp} · {p.items.length} 🎒 · {p.victory.length} 🏆
                </button>
              );
            })}
          </div>
        </Modal>
      );
    case 'chooseOpponentItem': {
      const byPlayer = new Map<string, string[]>();
      d.options.forEach((o) => byPlayer.set(o.pid, [...(byPlayer.get(o.pid) ?? []), o.uid]));
      return (
        <Modal title={t(d.reason)} wide onMinimize={hide}>
          <SourceLine />
          <p className="muted small">{t('dec.clickCard')}</p>
          {[...byPlayer].map(([pid, uids]) => (
            <div key={pid}>
              <h4>{name(pid)}</h4>
              <div className="card-grid">
                {uids.map((u) => (
                  <CardView key={u} uid={u} size="sm" onClick={() => answer(u)} />
                ))}
              </div>
            </div>
          ))}
        </Modal>
      );
    }
    case 'chooseNumber':
      return (
        <Modal title={t(d.reason)} onMinimize={hide}>
          <SourceLine />
          <div className="row center">
            {Array.from({ length: d.max - d.min + 1 }, (_, i) => d.min + i).map((n) =>
              d.max <= 6 && d.min >= 1 ? (
                <button key={n} className="die-btn" onClick={() => answer(n)} aria-label={String(n)}>
                  <Die value={n} size={40} />
                </button>
              ) : (
                <button key={n} className="choice" onClick={() => answer(n)}>
                  {n}
                </button>
              ),
            )}
          </div>
        </Modal>
      );
    case 'chooseVictory': {
      const toggle = (u: string) =>
        setMulti((m) => (m.includes(u) ? m.filter((x) => x !== u) : m.length < d.count ? [...m, u] : m));
      return (
        <Modal title={t(`dec.victory.${d.reason}`, { n: d.count })} wide onMinimize={hide}>
          <p className="muted">{t(`dec.victory.${d.reason}Hint`, { n: d.count })}</p>
          <div className="card-grid">
            {d.options.map((u) => (
              <CardView
                key={u}
                uid={u}
                size={d.options.length > 4 ? 'sm' : 'md'}
                selected={multi.includes(u)}
                onClick={() => toggle(u)}
                value={u === '?' ? undefined : victoryValue(asState(view), me, victoryDefOf(u), u)}
              />
            ))}
          </div>
          <button className="primary sticky-foot" disabled={multi.length !== d.count} onClick={() => answer(multi)}>
            {t('dec.confirm')} ({multi.length}/{d.count})
          </button>
        </Modal>
      );
    }
    case 'chooseDiscardPile':
      return (
        <Modal title={t('dec.discardPile')} wide onMinimize={hide}>
          <SourceLine />
          <p className="muted small">{t('dec.clickCard')}</p>
          <div className="card-grid">
            {d.options.map((u) => (
              <CardView key={u} uid={u} size="sm" onClick={() => answer(u)} />
            ))}
          </div>
        </Modal>
      );
    case 'distributeFish': {
      const vals = Object.fromEntries(d.players.map((pid) => [pid, dist[pid] ?? d.min]));
      const total = Object.values(vals).reduce((a, b) => a + b, 0);
      const setVal = (pid: string, v: number) => setDist({ ...vals, [pid]: Math.max(d.min, Number.isFinite(v) ? Math.floor(v) : d.min) });
      return (
        <Modal title={t('dec.distribute', { n: d.total, min: d.min })} onMinimize={hide}>
          <SourceLine />
          <div className="distribute">
            {d.players.map((pid) => (
              <div key={pid} className="dist-row">
                <span className="dist-name">
                  {name(pid)}
                  {pid === me.id && ` (${t('lobby.you')})`}
                </span>
                <button className="small-btn" disabled={vals[pid] <= d.min} onClick={() => setVal(pid, vals[pid] - 1)}>
                  −
                </button>
                <input type="number" min={d.min} value={vals[pid]} onChange={(e) => setVal(pid, Number(e.target.value))} />
                <button className="small-btn" disabled={total >= d.total} onClick={() => setVal(pid, vals[pid] + 1)}>
                  +
                </button>
                <button className="small-btn" disabled={total >= d.total} onClick={() => setVal(pid, vals[pid] + d.total - total)} title={t('dec.restHere')}>
                  ⤒
                </button>
              </div>
            ))}
          </div>
          <p className={total === d.total ? 'ok' : 'bad'}>
            {total} / {d.total} {RES_ICON.fish}
          </p>
          <button className="primary" disabled={total !== d.total} onClick={() => answer(vals)}>
            {t('dec.confirm')}
          </button>
        </Modal>
      );
    }
    case 'viewVictory':
      return (
        <Modal title={t('dec.viewVictory', { name: name(d.target) })} wide onMinimize={hide}>
          <p className="muted small">{t('dec.viewVictoryHint')}</p>
          <div className="card-grid">
            {d.cards.length === 0 && <p className="muted">{t('ui.none')}</p>}
            {d.cards.map((u) => {
              const owner = view.players.find((p) => p.id === d.target);
              return <CardView key={u} uid={u} size="md" value={owner ? victoryValue(asState(view), owner, victoryDefOf(u), u) : undefined} />;
            })}
          </div>
          <button className="primary" onClick={() => answer(null)}>
            {t('dec.done')}
          </button>
        </Modal>
      );
    case 'payment':
      return (
        <Modal title={t('dec.payment')} onMinimize={hide}>
          <div className="decision-with-card">
            <CardView uid={d.card} size="sm" noPrint />
            <div className="choice-list">
              {d.options.map((o, i) => (
                <button key={i} className="choice" onClick={() => answer(i)}>
                  {o.kind === 'free' ? (o.chariot ? t('pay.chariot') : t('pay.free')) : `${o.amount} ${RES_ICON[o.kind]} ${t('res.' + o.kind)}`}
                  <span className="small muted">
                    {' '}
                    ({t('dec.youHave', { n: o.kind === 'fish' ? me.fish : o.kind === 'bravery' ? me.bravery : o.kind === 'vp' ? me.vp : '—' })})
                  </span>
                </button>
              ))}
            </div>
          </div>
        </Modal>
      );
    case 'chooseCopy':
      return (
        <Modal title={t('dec.copy')} wide onMinimize={hide}>
          <div className="decision-with-card">
            <CardView uid={d.source} size="sm" />
            <p className="muted small">{t('dec.copyHint')}</p>
          </div>
          <div className="card-grid">
            {d.options.length === 0 && <p className="muted">{t('ui.none')}</p>}
            {d.options.map((o) => (
              <div key={o.uid} className="copy-opt">
                <CardView uid={o.uid} size="sm" onClick={() => setCopyPick(o.uid)} selected={copyPick === o.uid} value={o.value} />
                <div className="small muted center">{o.owner === view.me ? t('lobby.you') : name(o.owner)}</div>
              </div>
            ))}
          </div>
          <button className="primary sticky-foot" disabled={!copyPick && d.options.length > 0} onClick={() => answer(copyPick)}>
            {t('dec.confirm')}
          </button>
        </Modal>
      );
  }
}

/** Dice prompt, docked inside the draw area so the card that asks stays readable. */
export function RollPanel({ d }: { d: Extract<Decision, { type: 'roll' }> }) {
  const { t, name } = useFmt();
  const send = useSession((s) => s.sendAction);
  const me = useMe();
  const hasStaff = me.items.some((u) => itemDefOf(u).mods?.dice === 'choose');
  const card = d.card ?? me.resolutions[me.resolutions.length - 1]?.ctx.card;
  return (
    <div className="roll-panel">
      {card && <CardView uid={card} size="md" noPrint className="drawn-card" />}
      <div className="roll-main">
        <div className="decision-title">{d.spar ? t('dec.sparRoll', { name: name(d.spar) }) : t('dec.roll', { n: d.dice })}</div>
        {hasStaff && <StaffPicker />}
        {me.nextRoll !== null && <div className="note">🐙 {t('dec.nextRollFixed', { n: me.nextRoll })}</div>}
        <button className="primary big roll-btn" onClick={() => send({ type: 'answer', value: null })}>
          <Die value={5} size={28} /> {t('dec.rollBtn')}
        </button>
        <ActivatableList compact />
      </div>
    </div>
  );
}
