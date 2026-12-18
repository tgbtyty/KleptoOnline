import { useEffect, useRef, useState } from 'react';
import { defOf, itemDefOf, LIMITED_SLOTS, type Slot } from '../../cards';
import { paymentOptions, pendingDecision, slotCapacity } from '../../engine/engine';
import type { PlayerState } from '../../engine/types';
import type { GameView } from '../../engine/view';
import { useSession } from '../../net/session';
import { CardChip, CardHoverName, CardView } from '../CardView';
import { LangSwitch, Modal, Res, RichText, TeamBadge, useFmt } from '../common';
import { scorePlayer, teamScore } from '../../engine/scoring';
import { DecisionPanel, RollPanel } from './DecisionPanel';
import { CardBrowser } from '../CardBrowser';
import { ActivatableDialog, DiscardDialog, ItemsDialog, StaffPicker, TradeDialog, TradeOffers, VictoryDialog } from './Dialogs';
import { FxDriver, useFx } from './Fx';
import { asState, useMe, useView } from './hooks';

/** Window size, for layout decisions CSS alone can't make (card sizes, dense opponent panels). */
function useWindowSize(): { w: number; h: number } {
  const [size, setSize] = useState(() => ({ w: window.innerWidth, h: window.innerHeight }));
  useEffect(() => {
    const h = () => setSize({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener('resize', h);
    return () => window.removeEventListener('resize', h);
  }, []);
  return size;
}

type RoundChoice = 'buy' | 'or' | 'battle' | 'event' | 'lost' | null;

/** What a player drew this round and what they chose (public info, read from the log). */
function roundInfo(view: GameView, pid: string): { card: string | null; choice: RoundChoice } {
  if (view.phase !== 'selection') return { card: null, choice: null };
  let card: string | null = null;
  let choice: RoundChoice = null;
  for (let i = view.log.length - 1; i >= 0; i--) {
    const l = view.log[i];
    if (l.round !== view.round) break;
    if (l.pid !== pid) continue;
    if (!choice) {
      if (l.key === 'log.buy') choice = 'buy';
      else if (l.key === 'log.pickOr') choice = 'or';
      else if (l.key === 'log.pickBattle') choice = 'battle';
      else if (l.key === 'log.pickEvent') choice = 'event';
      else if (l.key === 'log.cantAfford') choice = 'lost';
    }
    if (l.key === 'log.drew') {
      card = String(l.params?.c ?? '').replace(/^c:/, '') || null;
      break;
    }
  }
  const p = view.players.find((q) => q.id === pid);
  if (!card && p?.drawn) card = p.drawn;
  return { card, choice };
}

export function GameScreen() {
  const view = useView();
  const me = useMe();
  const win = useWindowSize();
  // short screens (e.g. 1280x720 laptops) get smaller cards so everything fits
  const compact = win.h < 860 || win.w < 1000;
  const nOpp = view.players.length - 1;
  const sideW = win.w <= 800 ? 0 : win.w <= 1100 ? 250 : 320;
  const dense = nOpp > Math.max(1, Math.floor((win.w - sideW - 20) / 280)) || (win.h < 650 && nOpp > 1);
  return (
    <div className={`game ${compact ? 'compact' : ''}`}>
      <TopBar />
      <HostAwayBanner />
      <div className="game-main">
        <div className="table">
          <div className="opponents">
            {view.players
              .filter((p) => p.id !== me.id)
              .map((p) => (
                <OpponentPanel key={p.id} p={p} dense={dense} />
              ))}
          </div>
          <DrawArea compact={compact} />
          <MyBoard compact={compact} />
        </div>
        <SidePanel />
      </div>
      <DecisionPanel />
      <FxDriver />
      {view.phase === 'gameOver' && <GameOver />}
    </div>
  );
}

/* ───────────────────────── top bar ───────────────────────── */

function TopBar() {
  const view = useView();
  const { t } = useFmt();
  const { leave, role, conn, room } = useSession();
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [rules, setRules] = useState(false);
  const [discard, setDiscard] = useState(false);
  const [cardList, setCardList] = useState(false);
  const online = room?.code !== 'SOLO';
  return (
    <div className="topbar">
      <span className="logo small">🐾 {t('app.title')}</span>
      <span className="phase">
        {t(`phase.${view.phase}`)}
        {view.phase === 'selection' && ` · ${t('ui.pass', { n: view.pass })} · ${t('ui.round', { n: view.round })}`}
      </span>
      <span className="counts">
        <span className="chip" title={t('ui.mainDeck')}>
          🂠 <span className="chip-label">{t('ui.mainDeck')}</span> {view.deckCount}
        </span>
        <button className="chip" title={t('ui.discardPile')} onClick={() => setDiscard(true)}>
          🗑 <span className="chip-label">{t('ui.discardPile')}</span> {view.discard.length}
        </button>
        <span className="chip" title={t('ui.victoryDeck')}>
          🏆 <span className="chip-label">{t('ui.victoryDeck')}</span> {view.victoryDeckCount}
        </span>
      </span>
      <span className="spacer" />
      {online && (
        <span className={`conn-dot conn-${conn}`} title={t(`conn.${conn}`)}>
          ● <span className="chip-label">{role === 'host' ? t('ui.youHost') : t(`conn.${conn}`)}</span>
        </span>
      )}
      <button className="small-btn" onClick={() => setRules(true)}>
        📖 <span className="chip-label">{t('ui.rules')}</span>
      </button>
      <button className="small-btn" onClick={() => setCardList(true)} title={t('home.cardList')}>
        📚 <span className="chip-label">{t('home.cardList')}</span>
      </button>
      <LangSwitch />
      <button className="small-btn" onClick={() => setConfirmLeave(true)}>
        {t('lobby.leave')}
      </button>
      {confirmLeave && (
        <Modal title={t('lobby.leave')} onClose={() => setConfirmLeave(false)}>
          <p>{role === 'host' ? t('ui.leaveHostWarn') : t('ui.leaveWarn')}</p>
          <button className="primary" onClick={leave}>
            {t('lobby.leave')}
          </button>
        </Modal>
      )}
      {rules && (
        <Modal title={t('ui.rules')} onClose={() => setRules(false)} wide>
          <RichText text={t('rules.summary')} className="rules" />
        </Modal>
      )}
      {discard && <DiscardDialog onClose={() => setDiscard(false)} />}
      {cardList && <CardBrowser onClose={() => setCardList(false)} />}
    </div>
  );
}

function HostAwayBanner() {
  const { hostAway, conn, role, room } = useSession();
  const { t } = useFmt();
  if (room?.code === 'SOLO') return null;
  if (conn !== 'open') return <div className="banner-bar bad">⚠ {t('ui.connLost')}</div>;
  if (hostAway && role === 'peer') return <div className="banner-bar">⏳ {t('ui.hostAway')}</div>;
  return null;
}

/* ───────────────────────── players ───────────────────────── */

function statusOf(p: PlayerState, phase: string): string {
  if (!p.connected && !p.isBot) return 'offline';
  if (pendingDecision(p)) return 'deciding';
  if (p.hold) return 'holding';
  if (phase === 'selection') return p.picked ? 'done' : 'thinking';
  if (phase === 'final') return p.ready ? 'done' : 'thinking';
  return p.resolutions.length ? 'deciding' : 'done';
}

function Slots({ p, size }: { p: PlayerState; size: 'xs' | 'sm' }) {
  const { t } = useFmt();
  const glow = useFx((s) => s.glow);
  return (
    <div className="slots">
      {LIMITED_SLOTS.map((slot: Slot) => {
        const cap = slotCapacity(p, slot);
        const inSlot = p.items.filter((u) => itemDefOf(u).slot === slot);
        return Array.from({ length: Math.max(cap, inSlot.length) }, (_, i) => (
          <div key={`${slot}${i}`} className={`slot slot-${slot}`}>
            {inSlot[i] ? (
              <CardView uid={inSlot[i]} size={size} glow={!!glow[inSlot[i]]} zoomable />
            ) : (
              <div className={`slot-empty slot-empty-${size}`}>{t(`slot.${slot}`)}</div>
            )}
          </div>
        ));
      })}
    </div>
  );
}

function ChoiceBadge({ choice, picked }: { choice: RoundChoice; picked: boolean }) {
  const { t } = useFmt();
  const c = choice ?? (picked ? 'resolving' : 'pending');
  return <span className={`choice-badge cb-${c}`}>{t(`choice.${c}`)}</span>;
}

function OpponentPanel({ p, dense }: { p: PlayerState; dense?: boolean }) {
  const view = useView();
  const { t } = useFmt();
  const { role, host } = useSession();
  const [items, setItems] = useState(false);
  const [trade, setTrade] = useState(false);
  const st = statusOf(p, view.phase);
  const others = p.items.filter((u) => !LIMITED_SLOTS.includes(itemDefOf(u).slot as Slot));
  const info = roundInfo(view, p.id);
  const glow = useFx((s) => s.glow);
  const othersGlow = others.some((u) => glow[u]);
  const slotted = LIMITED_SLOTS.flatMap((slot: Slot) => p.items.filter((u) => itemDefOf(u).slot === slot));
  const me = view.players.find((q) => q.id === view.me);
  const teams = view.options.mode === 'teams';
  const mate = teams && me?.team === p.team;
  const [vcs, setVcs] = useState(false);
  const foot = (
    <div className="opp-foot">
      <button className={`small-btn ${othersGlow ? 'glow-btn' : ''}`} onClick={() => setItems(true)} title={t('ui.itemsOf', { name: p.name })}>
        🎒 {t('ui.items')} ({p.items.length})
      </button>
      {(view.phase === 'selection' || view.phase === 'final') && (
        <button className="small-btn" onClick={() => setTrade(true)} title={t('ui.tradeWith', { name: p.name })}>
          🤝 {t('ui.trade')}
        </button>
      )}
      {role === 'host' && !p.id.startsWith('bot-') && (!p.connected || p.isBot) && (
        <button className="small-btn" onClick={() => host()?.setBotTakeover(p.id, !p.isBot)}>
          {p.isBot ? t('ui.giveBack') : t('ui.botTakeover')}
        </button>
      )}
    </div>
  );
  return (
    <div className={`opp ${dense ? 'dense' : ''} ${mate ? 'mate' : ''}`} id={`player-${p.id}`} style={{ borderColor: p.color }}>
      <div className="opp-head">
        {teams && p.team !== undefined && <TeamBadge team={p.team} small />}
        <b className="opp-name" style={{ color: p.color }} title={p.name}>
          {p.isBot ? '🤖' : '🐱'} {p.name}
        </b>
        <span className={`status st-${st}`}>{t(`status.${st}`)}</span>
      </div>
      <div className="stats">
        <Res res="fish" n={p.fish} />
        <Res res="bravery" n={p.bravery} />
        <Res res="wisdom" n={p.wisdom} />
        <Res res="vp" n={p.vp} />
        {mate ? (
          <button className="small opp-vc link-btn" title={t('ui.seeTeammateCards')} onClick={() => setVcs(true)}>
            🏆{p.victory.length}
          </button>
        ) : (
          <span className="small opp-vc" title={t('ui.victoryCards')}>
            🏆{p.victory.length}
          </span>
        )}
      </div>
      {dense ? (
        <div className="opp-dense">
          {slotted.length > 0 && (
            <div className="chip-row">
              {slotted.map((u) => (
                <CardChip key={u} uid={u} prefix={itemDefOf(u).slot === 'Weapon' ? '⚔' : '🛡'} glow={!!glow[u]} />
              ))}
            </div>
          )}
          {info.card && (
            <div className="chip-row" title={t('ui.theirDraw')}>
              <CardChip uid={info.card} prefix="🃏" />
              <ChoiceBadge choice={info.choice} picked={p.picked} />
            </div>
          )}
          {foot}
        </div>
      ) : (
        <div className="opp-body">
          <div className="opp-left">
            <Slots p={p} size="xs" />
            {foot}
          </div>
          {info.card && (
            <div className="opp-drawn" title={t('ui.theirDraw')}>
              <div className="opp-drawn-label">{t('ui.thisRound')}</div>
              <CardView uid={info.card} size="xs" noPrint zoomable />
              <ChoiceBadge choice={info.choice} picked={p.picked} />
            </div>
          )}
        </div>
      )}
      {items && <ItemsDialog pid={p.id} onClose={() => setItems(false)} />}
      {vcs && <VictoryDialog focus={p.id} onClose={() => setVcs(false)} />}
      {trade && <TradeDialog initialTo={p.id} onClose={() => setTrade(false)} />}
    </div>
  );
}

/* ───────────────────────── center ───────────────────────── */

function DrawArea({ compact }: { compact: boolean }) {
  const view = useView();
  const me = useMe();
  const send = useSession((s) => s.sendAction);
  const { t, tc } = useFmt();
  const [confirmReplace, setConfirmReplace] = useState<string[] | null>(null);

  const d = pendingDecision(me);
  if (d?.type === 'roll') {
    return (
      <div className="draw-area">
        <RollPanel d={d} />
      </div>
    );
  }

  if (view.phase === 'setup' || view.phase === 'midVictory' || view.phase === 'scoring') {
    const waiting = view.players.filter((p) => p.resolutions.length).map((p) => p.name);
    return (
      <div className="draw-area info">
        <h2>{t(`phase.${view.phase}`)}</h2>
        <p>{t(`phaseHint.${view.phase}`)}</p>
        {waiting.length > 0 && <p className="muted">{t('ui.waitingFor', { names: waiting.join(', ') })}</p>}
      </div>
    );
  }
  if (view.phase === 'final') {
    const notReady = view.players.filter((p) => !p.ready).map((p) => p.name);
    return (
      <div className="draw-area info">
        <h2>{t('phase.final')}</h2>
        <p>{t('phaseHint.final')}</p>
        <button className={me.ready ? '' : 'primary big'} onClick={() => send({ type: 'ready', value: !me.ready })}>
          {me.ready ? t('ui.notReady') : `✔ ${t('ui.ready')}`}
        </button>
        <p className="muted">{t('ui.readyCount', { n: view.players.filter((p) => p.ready).length, total: view.players.length })}</p>
        {notReady.length > 0 && <p className="muted small">{t('ui.waitingFor', { names: notReady.join(', ') })}</p>}
      </div>
    );
  }
  if (view.phase !== 'selection') return <div className="draw-area" />;

  if (!me.drawn || me.picked) return <RoundTable />;

  const uid = me.drawn;
  const def = defOf(uid);
  const pay = def.kind === 'item' ? paymentOptions(asState(view), me.id, uid) : [];
  const mainLabel = def.kind === 'item' ? t('ui.buy') : def.kind === 'battle' ? t('ui.battle') : t('ui.doEvent');
  const pickMain = () => {
    if (def.kind === 'item' && def.slot && LIMITED_SLOTS.includes(def.slot)) {
      const inSlot = me.items.filter((u) => itemDefOf(u).slot === def.slot);
      if (inSlot.length >= slotCapacity(me, def.slot)) return setConfirmReplace(inSlot);
    }
    send({ type: 'pick', option: 'main' });
  };

  return (
    <div className="draw-area">
      <CardView uid={uid} size={compact ? 'md' : 'lg'} className="drawn-card" key={uid} />
      <div className="draw-options">
        <div className="small muted center">{t('ui.chooseOne')}</div>
        <button className="primary big" disabled={def.kind === 'item' && !pay.length} onClick={pickMain}>
          {mainLabel}
          {def.kind === 'item' && pay.length > 0 && (
            <span className="pay-hint">
              {pay.map((o) => (o.kind === 'free' ? t(o.chariot ? 'pay.chariot' : 'pay.free') : `${o.amount} ${{ fish: '🐟', bravery: '🦁', vp: '⭐' }[o.kind]}`)).join(' / ')}
            </span>
          )}
          {def.kind === 'item' && def.slot && LIMITED_SLOTS.includes(def.slot) && (
            <span className="pay-hint">
              {t('ui.slotNote', { slot: t(`slot.${def.slot}`), n: me.items.filter((u) => itemDefOf(u).slot === def.slot).length, cap: slotCapacity(me, def.slot) })}
            </span>
          )}
        </button>
        {def.kind === 'item' && !pay.length && (
          <div className="bad small center">{def.req && me[def.req.res] < def.req.min ? t('err.requirement') : t('err.cantAfford')}</div>
        )}
        <div className="or-sep">{t('ui.or')}</div>
        <button className="big" onClick={() => send({ type: 'pick', option: 'or' })}>
          {tc(def.id, 'orTitle') || t('ui.or')}
          <span className="pay-hint">
            <RichText text={tc(def.id, 'orText')} />
          </span>
        </button>
      </div>
      {confirmReplace && (
        <Modal title={t('ui.replaceTitle')} onClose={() => setConfirmReplace(null)}>
          <p>{t('ui.replaceWarn')}</p>
          <div className="card-grid">
            {confirmReplace.map((u) => (
              <CardView key={u} uid={u} size="sm" />
            ))}
          </div>
          {confirmReplace.length > 1 && <p className="muted small">{t('ui.replaceChooseLater')}</p>}
          <div className="row">
            <button
              className="primary"
              onClick={() => {
                setConfirmReplace(null);
                send({ type: 'pick', option: 'main' });
              }}
            >
              {t('ui.replaceConfirm')}
            </button>
            <button onClick={() => setConfirmReplace(null)}>{t('ui.cancel')}</button>
          </div>
        </Modal>
      )}
    </div>
  );
}

/** While waiting: what everyone drew this round and what they chose (all public). */
function RoundTable() {
  const view = useView();
  const me = useMe();
  const { t } = useFmt();
  const holding = view.players.filter((p) => p.hold).map((p) => p.name);
  const all = [me, ...view.players.filter((p) => p.id !== me.id)];
  return (
    <div className="draw-area info">
      <p className="big-text">{me.picked ? t('ui.waitingOthers') : t('ui.waitingDraw')}</p>
      {holding.length > 0 && <p className="note">⏸ {t('ui.holdingBy', { names: holding.join(', ') })}</p>}
      <div className="round-table">
        {all.map((p) => {
          const info = roundInfo(view, p.id);
          if (!info.card) return null;
          return (
            <div key={p.id} className="round-seat">
              <b style={{ color: p.color }} className="round-name">
                {p.id === me.id ? t('lobby.you') : p.name}
              </b>
              <CardView uid={info.card} size="xs" noPrint zoomable />
              <ChoiceBadge choice={info.choice} picked={p.picked} />
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* ───────────────────────── my board ───────────────────────── */

function MyBoard({ compact }: { compact: boolean }) {
  const view = useView();
  const me = useMe();
  const send = useSession((s) => s.sendAction);
  const { t } = useFmt();
  const glow = useFx((s) => s.glow);
  const [dialog, setDialog] = useState<'act' | 'trade' | 'victory' | null>(null);
  const others = me.items.filter((u) => !LIMITED_SLOTS.includes(itemDefOf(u).slot as Slot));
  const nAct = me.items.filter((u) => itemDefOf(u).activated).length;
  const hasStaff = me.items.some((u) => itemDefOf(u).mods?.dice === 'choose');
  const canTrade = view.phase === 'selection' || view.phase === 'final';
  const incoming = view.trades.filter((tr) => tr.to === me.id).length;
  // Extra Weapon/Armor slots (Tower, Hanged Man, Efficient Carrying): shrink the slot cards so the board still fits.
  const slotCount = LIMITED_SLOTS.reduce((n, sl) => n + Math.max(slotCapacity(me, sl), me.items.filter((u) => itemDefOf(u).slot === sl).length), 0);

  return (
    <div className="my-board" id={`player-${me.id}`} style={{ borderColor: me.color }}>
      <div className="my-head">
        {view.options.mode === 'teams' && me.team !== undefined && <TeamNow />}
        <b style={{ color: me.color }}>🐱 {me.name}</b>
        <div className="stats big">
          <Res res="fish" n={me.fish} big />
          <Res res="bravery" n={me.bravery} big />
          <Res res="wisdom" n={me.wisdom} big />
          <Res res="vp" n={me.vp} big />
        </div>
        {(hasStaff || me.nextItemFree > 0 || me.nextRoll !== null) && (
          <div className="my-notes">
            {hasStaff && <StaffPicker compact />}
            {me.nextItemFree > 0 && <span className="note">🛞 {t('ui.chariotActive')}</span>}
            {me.nextRoll !== null && <span className="note">🐙 {t('dec.nextRollFixed', { n: me.nextRoll })}</span>}
          </div>
        )}
        <div className="my-buttons">
          <button onClick={() => setDialog('act')} className={nAct ? 'has' : ''} title={t('ui.activatableHint')}>
            ✨ {t('ui.activatable')} ({nAct})
          </button>
          <button onClick={() => setDialog('trade')} disabled={!canTrade} title={t('trade.hint')}>
            🤝 {t('ui.trade')}
            {incoming > 0 && <span className="badge" title={t('ui.incomingOffers')}>{incoming}</span>}
          </button>
          <button onClick={() => setDialog('victory')} title={t('ui.victoryHint')}>
            🏆 {t('ui.victoryCards')} ({me.victory.length})
          </button>
          {view.phase === 'selection' && (
            <button className={me.hold ? 'active' : ''} title={t('ui.holdHint')} onClick={() => send({ type: 'hold', value: !me.hold })}>
              {me.hold ? `▶ ${t('ui.release')}` : `⏸ ${t('ui.hold')}`}
            </button>
          )}
        </div>
      </div>
      <div className="my-body">
        <Slots p={me} size={compact || slotCount > 4 ? 'xs' : 'sm'} />
        <div className="other-items">
          <div className="small muted">
            {t('ui.otherItems')} ({others.length})
          </div>
          <div className="mini-grid">
            {others.length === 0 && <span className="muted small">—</span>}
            {others.map((u) => (
              <CardView key={u} uid={u} size="xs" glow={!!glow[u]} zoomable />
            ))}
          </div>
        </div>
      </div>
      {dialog === 'act' && <ActivatableDialog onClose={() => setDialog(null)} />}
      {dialog === 'trade' && <TradeDialog onClose={() => setDialog(null)} />}
      {dialog === 'victory' && <VictoryDialog onClose={() => setDialog(null)} />}
    </div>
  );
}

/** Teams mode: your team and its score if the game ended now (you can see your teammates' cards). */
function TeamNow() {
  const view = useView();
  const me = useMe();
  const { t } = useFmt();
  const s = asState(view);
  const totals = view.players.filter((p) => p.team === me.team).map((p) => scorePlayer(s, p).total);
  return (
    <span className="team-now" title={t('ui.teamNowHint')}>
      <TeamBadge team={me.team!} /> <span className="small">{t('ui.teamNow')}: <b>{teamScore(totals).toFixed(1)} ⭐</b></span>
    </span>
  );
}

/* ───────────────────────── log & chat ───────────────────────── */

const PHASE_KEYS = new Set(['log.gameStart', 'log.phaseSelection', 'log.phaseMid', 'log.phaseFinal', 'log.phaseScoring', 'log.gameOver', 'log.teamGameOver', 'log.teamTie']);

function SidePanel() {
  const view = useView();
  const { rich, t, name } = useFmt();
  const { chat, sendChat } = useSession();
  const [tab, setTab] = useState<'log' | 'chat'>('log');
  const [text, setText] = useState('');
  const [teamChat, setTeamChat] = useState(false);
  const teams = view.options.mode === 'teams';
  const [mineOnly, setMineOnly] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const lastLogId = view.log[view.log.length - 1]?.id;
  const [seenChat, setSeenChat] = useState(0);
  const unread = tab === 'chat' ? 0 : chat.length - seenChat;
  useEffect(() => {
    if (tab === 'chat') setSeenChat(chat.length);
  }, [tab, chat.length]);
  // follow new entries, unless the player scrolled up to read older ones
  const stick = useRef(true);
  useEffect(() => {
    if (stick.current) ref.current?.scrollTo({ top: ref.current.scrollHeight });
  }, [lastLogId, chat.length, tab, mineOnly]);
  const log = mineOnly ? view.log.filter((l) => l.pid === view.me || PHASE_KEYS.has(l.key)) : view.log;
  const color = (pid?: string) => view.players.find((p) => p.id === pid)?.color;
  return (
    <aside className="side">
      <TradeOffers />
      <div className="tabs">
        <button
          className={tab === 'log' ? 'active' : ''}
          onClick={() => {
            stick.current = true;
            setTab('log');
          }}
        >
          📜 {t('ui.log')}
        </button>
        <button
          className={tab === 'chat' ? 'active' : ''}
          onClick={() => {
            stick.current = true;
            setTab('chat');
          }}
        >
          💬 {t('ui.chat')} {unread > 0 && <span className="badge">{unread}</span>}
        </button>
      </div>
      {tab === 'log' && (
        <label className="small muted mine-only">
          <input type="checkbox" checked={mineOnly} onChange={(e) => setMineOnly(e.target.checked)} /> {t('ui.onlyMine')}
        </label>
      )}
      <div
        className="side-scroll"
        ref={ref}
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
        }}
      >
        {tab === 'log'
          ? log.map((l, i) => {
              const newRound = l.round > 0 && l.key !== 'log.round' && i > 0 && log[i - 1].round !== l.round;
              if (l.key === 'log.round')
                return (
                  <div key={l.id} className="log-round">
                    — {t('ui.round', { n: l.round })} · {t('ui.cardsLeft', { n: l.params?.left ?? '?' })} —
                  </div>
                );
              return (
                <div key={l.id}>
                  {newRound && <div className="log-round">— {t('ui.round', { n: l.round })} —</div>}
                  <div className={`log-line ${PHASE_KEYS.has(l.key) ? 'log-phase' : ''}`} style={{ borderLeftColor: color(l.pid) ?? 'transparent' }}>
                    {rich(l.key, l.params, (uid, text, k) => (
                      <CardHoverName key={k} uid={uid}>
                        {text}
                      </CardHoverName>
                    ))}
                  </div>
                </div>
              );
            })
          : chat.map((c, i) => (
              <div key={i} className={`chat-line ${c.team ? 'team-line' : ''}`}>
                {c.team && <span className="badge">{t('chat.team')}</span>} <b style={{ color: color(c.from) }}>{name(c.from)}:</b> {c.text}
              </div>
            ))}
        {tab === 'chat' && chat.length === 0 && <p className="muted small">{t('ui.chatEmpty')}</p>}
      </div>
      {tab === 'chat' && (
        <form
          className="chat-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (text.trim()) sendChat(text.trim(), teams && teamChat);
            setText('');
          }}
        >
          {teams && (
            <button type="button" className={`small-btn ${teamChat ? 'primary' : ''}`} title={t('chat.teamHint')} onClick={() => setTeamChat(!teamChat)}>
              {teamChat ? t('chat.team') : t('chat.all')}
            </button>
          )}
          <input value={text} onChange={(e) => setText(e.target.value)} maxLength={300} placeholder={t(teams && teamChat ? 'chat.teamPlaceholder' : 'ui.chatPlaceholder')} />
        </form>
      )}
    </aside>
  );
}

/* ───────────────────────── game over ───────────────────────── */

function GameOver() {
  const view = useView();
  const { t, name } = useFmt();
  const leave = useSession((s) => s.leave);
  const [hidden, setHidden] = useState(false);
  if (!view.final) return null;
  if (hidden)
    return (
      <button className="decision-pill primary" onClick={() => setHidden(false)}>
        🏆 {t('over.showScores')}
      </button>
    );
  if (view.teamFinal) return <TeamGameOver onHide={() => setHidden(true)} />;
  const top = view.final[0].total;
  const winners = view.final.filter((f) => f.total === top);
  return (
    <Modal title={`🏆 ${t('over.title')}`} wide className="gameover" onMinimize={() => setHidden(true)}>
      <h2 className="center">
        {winners.length > 1
          ? t('over.tie', { names: winners.map((w) => name(w.pid)).join(' & '), n: top })
          : t('over.winner', { name: name(view.final[0].pid), n: top })}
      </h2>
      <div className="score-summary">
        {view.final.map((f) => {
          const place = view.final!.filter((x) => x.total > f.total).length;
          return (
            <span key={f.pid} className="chip">
              {['🥇', '🥈', '🥉'][place] ?? place + 1} {name(f.pid)} · {f.total} ⭐
            </span>
          );
        })}
      </div>
      <div className="scores">
        {view.final.map((f) => (
          <ScoreRow key={f.pid} f={f} place={view.final!.filter((x) => x.total > f.total).length} />
        ))}
      </div>
      <button className="primary" onClick={leave}>
        {t('over.backHome')}
      </button>
    </Modal>
  );
}

/** One player's final score with the line-by-line breakdown. */
function ScoreRow({ f, place, collapsed }: { f: NonNullable<GameView['final']>[number]; place?: number; collapsed?: boolean }) {
  const view = useView();
  const { fmt, t, name } = useFmt();
  const [open, setOpen] = useState(!collapsed);
  const p = view.players.find((q) => q.id === f.pid);
  return (
    <div className={`score-row ${f.pid === view.me ? 'me' : ''}`}>
      <div className="score-head" onClick={collapsed ? () => setOpen(!open) : undefined} style={collapsed ? { cursor: 'pointer' } : undefined}>
        {place !== undefined && <span className="place">{['🥇', '🥈', '🥉'][place] ?? place + 1}</span>}
        <b style={{ color: p?.color }}>{name(f.pid)}</b>
        <span className="total">{f.total} ⭐</span>
        {collapsed && <span className="muted small">{open ? '▲' : '▼'}</span>}
      </div>
      {open && (
        <ul className="breakdown">
          {f.lines.map((l, k) => {
            const isCard = l.source !== 'vp' && l.source !== 'items';
            if (!isCard && l.points === 0 && l.source === 'items') return null;
            return (
              <li key={k} className={isCard ? 'bd-card' : ''}>
                <span className="bd-label">
                  {isCard && <CardView uid={l.source} size="xs" noPrint zoomable />}
                  <span>
                    {fmt(l.label, l.params)}
                    {l.params?.copy && <span className="muted small"> → {t('over.copies', { card: fmt('score.card', { card: l.params.copy }) })}</span>}
                  </span>
                </span>
                <b>{l.points}</b>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/** Teams mode results: the winning team, each team's score formula, then every player's breakdown. */
function TeamGameOver({ onHide }: { onHide: () => void }) {
  const view = useView();
  const { t, name } = useFmt();
  const leave = useSession((s) => s.leave);
  const teams = view.teamFinal!;
  const me = view.players.find((p) => p.id === view.me);
  const tie = teams[0].score === teams[1].score;
  const totalOf = (pid: string) => view.final!.find((f) => f.pid === pid)!.total;
  return (
    <Modal title={`🏆 ${t('over.title')}`} wide className="gameover" onMinimize={onHide}>
      <h2 className="center">
        {tie ? t('over.teamTie', { n: teams[0].score.toFixed(1) }) : t('over.teamWinner', { team: t(`team.${teams[0].team}`), n: teams[0].score.toFixed(1), m: teams[1].score.toFixed(1) })}
      </h2>
      {me?.team !== undefined && !tie && (
        <p className="center">{me.team === teams[0].team ? `🎉 ${t('over.yourTeamWon')}` : t('over.yourTeamLost')}</p>
      )}
      <div className="team-results">
        {teams.map((tm, i) => {
          const totals = tm.members.map(totalOf);
          const weakest = Math.min(...totals);
          return (
            <div key={tm.team} className={`team-result team-${tm.team} ${i === 0 && !tie ? 'winner' : ''} ${me?.team === tm.team ? 'mine' : ''}`}>
              <div className="team-result-head">
                <span>{i === 0 && !tie ? '🥇' : tie ? '🤝' : '🥈'}</span> <TeamBadge team={tm.team} />
                <span className="team-score">{tm.score.toFixed(1)} ⭐</span>
              </div>
              <div className="team-formula muted small">
                ({totals.join(' × ')})<sup>1/{totals.length}</sup> = {tm.score.toFixed(1)}
              </div>
              <ul className="team-members">
                {tm.members.map((pid, k) => (
                  <li key={pid}>
                    <span style={{ color: view.players.find((p) => p.id === pid)?.color }}>{name(pid)}</span>
                    <b>{totals[k]} ⭐</b>
                    {totals[k] === weakest && totals.length > 1 && totals.some((x) => x !== weakest) && (
                      <span className="muted small" title={t('over.weakestHint')}> {t('over.weakest')}</span>
                    )}
                  </li>
                ))}
              </ul>
              <div className="scores">
                {tm.members.map((pid) => (
                  <ScoreRow key={pid} f={view.final!.find((f) => f.pid === pid)!} collapsed />
                ))}
              </div>
            </div>
          );
        })}
      </div>
      <p className="muted small center">{t('over.teamFormulaHint')}</p>
      <button className="primary" onClick={leave}>
        {t('over.backHome')}
      </button>
    </Modal>
  );
}
