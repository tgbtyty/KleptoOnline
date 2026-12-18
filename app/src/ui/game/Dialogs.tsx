import { useEffect, useState } from 'react';
import { canActivate } from '../../engine/engine';
import { scorePlayer, teamScore, victoryValue } from '../../engine/scoring';
import { defIdOf, defOf, itemDefOf, victoryDefOf } from '../../cards';
import { useSession } from '../../net/session';
import { CardView, HoverCard } from '../CardView';
import { Modal, RES_ICON, TeamBadge, useFmt } from '../common';
import { asState, useMe, useView } from './hooks';
import { Die } from './Fx';
import { useFx } from './Fx';

/** Mythical Staff: six dice faces; the chosen one is what you will roll. */
export function StaffPicker({ compact }: { compact?: boolean }) {
  const me = useMe();
  const send = useSession((s) => s.sendAction);
  const { t } = useFmt();
  return (
    <div className={`staff-picker ${compact ? 'compact' : ''}`} title={`${t('ui.staff')} ${t('ui.staffHint')}`}>
      <span className="small">🪄 {compact ? t('ui.staffShort') : t('ui.staff')}</span>
      {[1, 2, 3, 4, 5, 6].map((n) => (
        <button key={n} className={`die-btn ${me.staffValue === n ? 'active' : ''}`} onClick={() => send({ type: 'setStaff', value: n })}>
          <Die value={n} size={compact ? 18 : 24} />
        </button>
      ))}
    </div>
  );
}

/** Items with "Use" abilities (Tarot, Takoyaki…). */
export function ActivatableList({ compact }: { compact?: boolean }) {
  const view = useView();
  const me = useMe();
  const send = useSession((s) => s.sendAction);
  const { t, tc } = useFmt();
  const glow = useFx((s) => s.glow);
  const items = me.items.filter((u) => itemDefOf(u).activated);
  if (!items.length) return compact ? null : <p className="muted">{t('ui.noActivatable')}</p>;
  if (compact) {
    const usable = items.filter((u) => canActivate(asState(view), me.id, u));
    if (!usable.length) return null;
    return (
      <div className="activatable compact">
        <span className="small muted">{t('ui.beforeRoll')}</span>
        {usable.map((u) => (
          <button key={u} className="small-btn" onClick={() => send({ type: 'activate', uid: u })}>
            ✨ {t('ui.useCard', { name: tc(defIdOf(u), 'name') })}
          </button>
        ))}
      </div>
    );
  }
  return (
    <div className="card-grid">
      {items.map((u) => {
        const ok = canActivate(asState(view), me.id, u);
        return (
          <div key={u} className="activatable-item">
            <CardView uid={u} size="sm" glow={!!glow[u]} />
            <button className={ok ? 'primary' : ''} disabled={!ok} onClick={() => send({ type: 'activate', uid: u })}>
              {t('ui.use')}
            </button>
          </div>
        );
      })}
    </div>
  );
}

export function ActivatableDialog({ onClose }: { onClose: () => void }) {
  const { t } = useFmt();
  const me = useMe();
  // close automatically when using a card opened a decision (so it isn't hidden behind this dialog)
  const busy = me.resolutions.some((r) => r.pending && r.pending.type !== 'roll');
  useEffect(() => {
    if (busy) onClose();
  }, [busy, onClose]);
  if (busy) return null;
  return (
    <Modal title={t('ui.activatable')} onClose={onClose} wide>
      <p className="muted small">{t('ui.activatableHint')}</p>
      <ActivatableList />
    </Modal>
  );
}

/** Your Victory cards — and in teams mode your teammates' too (they're visible to you). */
export function VictoryDialog({ onClose, focus }: { onClose: () => void; focus?: string }) {
  const view = useView();
  const me = useMe();
  const { t, name } = useFmt();
  const s = asState(view);
  const mates = view.options.mode === 'teams' ? view.players.filter((p) => p.id !== me.id && p.team === me.team) : [];
  const people = [me, ...mates].sort((a, b) => (a.id === focus ? -1 : b.id === focus ? 1 : 0));
  const now = people.map((p) => scorePlayer(s, p).total);
  return (
    <Modal title={mates.length ? t('ui.teamVictoryCards') : t('ui.victoryCards')} onClose={onClose} wide>
      <p className="muted small">{t(mates.length ? 'ui.teamVictoryHint' : 'ui.victoryHint')}</p>
      {mates.length > 0 && (
        <p className="team-now">
          <TeamBadge team={me.team!} /> {t('ui.teamNow')}: <b>{teamScore(now).toFixed(1)} ⭐</b>{' '}
          <span className="muted small">= ({now.join(' × ')})^(1/{now.length})</span>
        </p>
      )}
      {people.map((p, k) => {
        const total = p.victory.reduce((n, u) => n + (victoryValue(s, p, victoryDefOf(u), u) ?? 0), 0);
        return (
          <div key={p.id} className="vc-section">
            {mates.length > 0 && <h4 style={{ color: p.color }}>{p.id === me.id ? `${name(p.id)} (${t('lobby.you')})` : name(p.id)}</h4>}
            <div className="card-grid">
              {p.victory.map((u) => (
                <CardView key={u} uid={u} size="md" value={victoryValue(s, p, victoryDefOf(u), u)} />
              ))}
            </div>
            <p>
              {t('ui.victoryTotal')}: <b>{total} ⭐</b> + {t('res.vp')}: <b>{p.vp} ⭐</b>
              {mates.length > 0 && <> · {t('ui.totalNow')}: <b>{now[k]} ⭐</b></>}
            </p>
          </div>
        );
      })}
    </Modal>
  );
}

/** Public discard pile, most recent first. */
export function DiscardDialog({ onClose }: { onClose: () => void }) {
  const view = useView();
  const { t } = useFmt();
  const [tab, setTab] = useState<'all' | 'items' | 'events'>('all');
  const all = [...view.discard].reverse();
  const isItem = (u: string) => defOf(u).kind === 'item';
  const tabs = { all, items: all.filter(isItem), events: all.filter((u) => !isItem(u)) };
  const cards = tabs[tab];
  return (
    <Modal title={`🗑 ${t('ui.discardPile')} (${all.length})`} onClose={onClose} wide>
      <p className="muted small">{t('ui.discardHint')}</p>
      <div className="cb-tabs">
        {(['all', 'items', 'events'] as const).map((k) => (
          <button key={k} className={tab === k ? 'primary' : ''} onClick={() => setTab(k)}>
            {t(`discardTab.${k}`)} ({tabs[k].length})
          </button>
        ))}
      </div>
      {cards.length === 0 && <p className="muted">{t('ui.none')}</p>}
      <div className="card-grid">
        {cards.map((u) => (
          <CardView key={u} uid={u} size="xs" zoomable />
        ))}
      </div>
    </Modal>
  );
}

export function ItemsDialog({ pid, onClose }: { pid: string; onClose: () => void }) {
  const view = useView();
  const { t, name } = useFmt();
  const glow = useFx((s) => s.glow);
  const p = view.players.find((q) => q.id === pid)!;
  return (
    <Modal title={t('ui.itemsOf', { name: name(pid) })} onClose={onClose} wide>
      {p.items.length === 0 && <p className="muted">{t('ui.noItems')}</p>}
      <div className="card-grid">
        {p.items.map((u) => (
          <CardView key={u} uid={u} size="md" glow={!!glow[u]} />
        ))}
      </div>
    </Modal>
  );
}

/* ───────────────────────── trading ───────────────────────── */

export function TradeDialog({ onClose, initialTo }: { onClose: () => void; initialTo?: string }) {
  const view = useView();
  const me = useMe();
  const send = useSession((s) => s.sendAction);
  const { t } = useFmt();
  const others = view.players.filter((p) => p.id !== me.id);
  const [to, setTo] = useState(initialTo ?? others[0]?.id);
  const [giveFish, setGiveFish] = useState(0);
  const [getFish, setGetFish] = useState(0);
  const [giveItems, setGiveItems] = useState<string[]>([]);
  const [getItems, setGetItems] = useState<string[]>([]);
  const them = view.players.find((p) => p.id === to);
  const toggle = (arr: string[], set: (a: string[]) => void, u: string) => set(arr.includes(u) ? arr.filter((x) => x !== u) : [...arr, u]);

  return (
    <Modal title={t('trade.title')} onClose={onClose} wide>
      <p className="muted small">{t('trade.hint')}</p>
      <label className="field inline">
        <span>{t('trade.with')}</span>
        <select
          value={to}
          onChange={(e) => {
            setTo(e.target.value);
            setGetItems([]);
            setGetFish(0);
          }}
        >
          {others.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </label>
      <div className="trade-cols">
        <div>
          <h4>
            {t('trade.youGive')} <span className="small muted">({t('trade.have', { n: me.fish })})</span>
          </h4>
          <label className="field inline">
            <span>{RES_ICON.fish}</span>
            <input type="number" min={0} max={me.fish} value={giveFish} onChange={(e) => setGiveFish(Math.max(0, Math.min(me.fish, Number(e.target.value))))} />
          </label>
          <div className="card-grid">
            {me.items.length === 0 && <span className="muted small">{t('ui.noItems')}</span>}
            {me.items.map((u) => (
              <HoverCard key={u} uid={u}>
                <CardView uid={u} size="xs" selected={giveItems.includes(u)} onClick={() => toggle(giveItems, setGiveItems, u)} />
              </HoverCard>
            ))}
          </div>
        </div>
        <div>
          <h4>
            {t('trade.youGet')} <span className="small muted">({t('trade.theyHave', { n: them?.fish ?? 0 })})</span>
          </h4>
          <label className="field inline">
            <span>{RES_ICON.fish}</span>
            <input type="number" min={0} max={them?.fish ?? 0} value={getFish} onChange={(e) => setGetFish(Math.max(0, Math.min(them?.fish ?? 0, Number(e.target.value))))} />
          </label>
          <div className="card-grid">
            {them && them.items.length === 0 && <span className="muted small">{t('ui.noItems')}</span>}
            {them?.items.map((u) => (
              <HoverCard key={u} uid={u}>
                <CardView uid={u} size="xs" selected={getItems.includes(u)} onClick={() => toggle(getItems, setGetItems, u)} />
              </HoverCard>
            ))}
          </div>
        </div>
      </div>
      <p className="small muted">{t('trade.clickToSelect')}</p>
      <button
        className="primary"
        disabled={!to || (!giveFish && !getFish && !giveItems.length && !getItems.length)}
        onClick={() => {
          send({ type: 'proposeTrade', to: to!, give: { fish: giveFish, items: giveItems }, get: { fish: getFish, items: getItems } });
          onClose();
        }}
      >
        {t('trade.propose')}
      </button>
    </Modal>
  );
}

/** Incoming and outgoing trade offers, docked at the side. */
export function TradeOffers() {
  const view = useView();
  const me = useMe();
  const send = useSession((s) => s.sendAction);
  const { t, name } = useFmt();
  const mine = view.trades.filter((tr) => tr.to === me.id || tr.from === me.id);
  if (!mine.length) return null;
  const side = (s: { fish: number; items: string[] }) => (
    <div className="trade-side">
      {s.fish > 0 && <span className="res">{RES_ICON.fish} {s.fish}</span>}
      {s.items.map((u) => (
        <HoverCard key={u} uid={u}>
          <CardView uid={u} size="xs" zoomable />
        </HoverCard>
      ))}
      {!s.fish && !s.items.length && <span className="muted">—</span>}
    </div>
  );
  return (
    <div className="trade-offers">
      {mine.map((tr) => {
        const incoming = tr.to === me.id;
        return (
          <div key={tr.id} className={`trade-offer ${incoming ? 'in' : 'out'}`}>
            <div className="small">
              <b>{incoming ? t('trade.incoming', { name: name(tr.from) }) : t('trade.outgoing', { name: name(tr.to) })}</b>
            </div>
            <div className="trade-cols small">
              <div>
                <div className="muted">{incoming ? t('trade.youGet') : t('trade.youGive')}</div>
                {side(tr.give)}
              </div>
              <div>
                <div className="muted">{incoming ? t('trade.youGive') : t('trade.youGet')}</div>
                {side(tr.get)}
              </div>
            </div>
            {incoming ? (
              <div className="row">
                <button className="primary" onClick={() => send({ type: 'respondTrade', id: tr.id, accept: true })}>
                  {t('trade.accept')}
                </button>
                <button onClick={() => send({ type: 'respondTrade', id: tr.id, accept: false })}>{t('trade.decline')}</button>
              </div>
            ) : (
              <button onClick={() => send({ type: 'cancelTrade', id: tr.id })}>{t('trade.cancel')}</button>
            )}
          </div>
        );
      })}
    </div>
  );
}
