/**
 * Animations driven by the engine's fx event list:
 *  - dice: a rolling-dice popup (big for you, small for others)
 *  - gain: floating "+3 🐟" over the player's panel
 *  - trigger: the item glows (CardView reads useFx().glow)
 *  - battle: WIN / LOSE banner
 *  - spar: "X challenges you!" banner for the defender; both panels shake
 *  - buy / discard / victoryDraw: small floating notes
 */
import { useEffect, useRef } from 'react';
import { create } from 'zustand';
import { useSession } from '../../net/session';
import { RES_ICON } from '../common';
import { useT } from '../../i18n';
import type { Fx } from '../../engine/types';

interface Float { id: number; pid: string; text: string; cls: string }
interface DiceAnim { id: number; pid: string; values: number[]; success?: boolean; mine: boolean }
interface Banner { id: number; text: string; cls: string }

interface FxStore {
  glow: Record<string, number>;
  floats: Float[];
  dice: DiceAnim[];
  banners: Banner[];
}
export const useFx = create<FxStore>(() => ({ glow: {}, floats: [], dice: [], banners: [] }));

const later = (ms: number, fn: () => void) => window.setTimeout(fn, ms);
const SPAR_LEAD = 1100;

/** Briefly add a CSS class to a player's panel. */
function flashPanel(pid: string, cls: string, ms: number) {
  const el = document.getElementById(`player-${pid}`);
  if (!el) return;
  el.classList.remove(cls);
  void el.offsetWidth; // restart the animation
  el.classList.add(cls);
  later(ms, () => el.classList.remove(cls));
}

export function FxDriver() {
  const view = useSession((s) => s.view);
  const lastId = useRef<number>(-1);
  const { t } = useT();

  useEffect(() => {
    if (!view) return;
    const fresh = view.fx.filter((f) => f.id > lastId.current);
    if (lastId.current === -1) {
      // first view after (re)connecting: don't replay history
      lastId.current = view.fx.length ? view.fx[view.fx.length - 1].id : 0;
      return;
    }
    if (!fresh.length) return;
    lastId.current = fresh[fresh.length - 1].id;
    // A Spar against you plays its challenge banner first, then the dice.
    let extra = 0;
    fresh.forEach((f, i) => {
      later(i * 120 + extra, () => play(f, view.me, t));
      if (f.type === 'spar' && f.target === view.me) extra += SPAR_LEAD;
    });
  }, [view, t]);

  return <FxLayer />;
}

function play(f: Fx, me: string, t: (k: string, params?: Record<string, string | number>) => string) {
  const st = useFx.getState;
  switch (f.type) {
    case 'dice': {
      const d: DiceAnim = { id: f.id, pid: f.pid, values: f.values, success: f.success, mine: f.pid === me };
      useFx.setState({ dice: [...st().dice, d] });
      later(d.mine ? 2600 : 2000, () => useFx.setState({ dice: st().dice.filter((x) => x.id !== f.id) }));
      return;
    }
    case 'gain': {
      const text = `${f.n > 0 ? '+' : ''}${f.n} ${RES_ICON[f.res]}`;
      // wait for the dice to land before showing results
      later(250, () => {
        useFx.setState({ floats: [...st().floats, { id: f.id, pid: f.pid, text, cls: f.n > 0 ? 'up' : 'down' }] });
        later(1800, () => useFx.setState({ floats: st().floats.filter((x) => x.id !== f.id) }));
      });
      return;
    }
    case 'trigger': {
      useFx.setState({ glow: { ...st().glow, [f.card]: f.id } });
      later(1600, () => {
        const g = { ...st().glow };
        if (g[f.card] === f.id) delete g[f.card];
        useFx.setState({ glow: g });
      });
      return;
    }
    case 'battle': {
      if (f.pid !== me) return;
      const b: Banner = { id: f.id, text: t(f.won ? 'fx.win' : 'fx.lose'), cls: f.won ? 'win' : 'lose' };
      later(1400, () => {
        useFx.setState({ banners: [...st().banners, b] });
        later(1500, () => useFx.setState({ banners: st().banners.filter((x) => x.id !== b.id) }));
      });
      return;
    }
    case 'spar': {
      flashPanel(f.pid, 'clash', 700);
      flashPanel(f.target, 'clash', 700);
      if (f.target !== me) return;
      const name = useSession.getState().view?.players.find((p) => p.id === f.pid)?.name ?? '';
      const b: Banner = { id: f.id, text: t('fx.sparChallenge', { p: name }), cls: 'spar' };
      useFx.setState({ banners: [...st().banners, b] });
      later(SPAR_LEAD + 200, () => useFx.setState({ banners: st().banners.filter((x) => x.id !== b.id) }));
      return;
    }
    case 'buy':
    case 'discard':
    case 'victoryDraw': {
      const text = f.type === 'buy' ? `🛒 ${t('fx.bought')}` : f.type === 'discard' ? `🗑 ${t('fx.discarded')}` : `🏆 +${f.n}`;
      useFx.setState({ floats: [...st().floats, { id: f.id, pid: f.pid, text, cls: 'note' }] });
      later(1800, () => useFx.setState({ floats: st().floats.filter((x) => x.id !== f.id) }));
      return;
    }
  }
}

const PIPS: Record<number, number[]> = { 1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] };

export function Die({ value, rolling, size = 48 }: { value: number; rolling?: boolean; size?: number }) {
  return (
    <div className={`die ${rolling ? 'rolling' : ''}`} style={{ width: size, height: size }}>
      {Array.from({ length: 9 }, (_, i) => (
        <span key={i} className={`pip ${PIPS[value]?.includes(i) ? 'on' : ''}`} />
      ))}
    </div>
  );
}

function DicePopup({ d }: { d: DiceAnim }) {
  const view = useSession((s) => s.view);
  const name = view?.players.find((p) => p.id === d.pid)?.name ?? '';
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.classList.add('rolling-phase');
    const id = later(900, () => el.classList.remove('rolling-phase'));
    return () => clearTimeout(id);
  }, []);
  const shown = d.values.slice(0, 12);
  return (
    <div ref={ref} className={`dice-popup ${d.mine ? 'mine' : 'theirs'} ${d.success === true ? 'ok' : d.success === false ? 'bad' : ''}`}>
      {!d.mine && <div className="dice-who">{name}</div>}
      <div className="dice-row">
        {shown.map((v, i) => (
          <RollingDie key={i} value={v} size={d.mine ? 64 : 32} delay={i * 60} />
        ))}
      </div>
      {d.values.length > 1 && <div className="dice-total">Σ {d.values.reduce((a, b) => a + b, 0)}</div>}
    </div>
  );
}

function RollingDie({ value, size, delay }: { value: number; size: number; delay: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const face = useRef(value);
  // show random faces while rolling, then land on the real value
  useEffect(() => {
    let n = 0;
    const el = ref.current;
    const id = window.setInterval(() => {
      n++;
      face.current = n > 7 ? value : 1 + Math.floor(Math.random() * 6);
      el?.querySelectorAll('.pip').forEach((p, i) => p.classList.toggle('on', PIPS[face.current].includes(i)));
      if (n > 7) {
        clearInterval(id);
        el?.querySelector('.die')?.classList.remove('rolling');
      }
    }, 90 + delay / 8);
    return () => clearInterval(id);
  }, [value, delay]);
  return (
    <div ref={ref}>
      <Die value={value} rolling size={size} />
    </div>
  );
}

function FxLayer() {
  const { floats, dice, banners } = useFx();
  return (
    <>
      <div className="dice-layer">
        {dice.filter((d) => d.mine).map((d) => <DicePopup key={d.id} d={d} />)}
      </div>
      <div className="dice-feed">
        {dice.filter((d) => !d.mine).slice(-4).map((d) => <DicePopup key={d.id} d={d} />)}
      </div>
      {floats.map((f) => (
        <FloatText key={f.id} f={f} idx={floats.filter((x) => x.pid === f.pid).indexOf(f)} />
      ))}
      {banners.map((b) => (
        <div key={b.id} className={`banner ${b.cls}`}>{b.text}</div>
      ))}
    </>
  );
}

function FloatText({ f, idx }: { f: Float; idx: number }) {
  const el = document.getElementById(`player-${f.pid}`);
  const r = el?.getBoundingClientRect();
  if (!r) return null;
  return (
    <div className={`float ${f.cls}`} style={{ left: r.left + r.width / 2, top: r.top + 20 + idx * 22 }}>
      {f.text}
    </div>
  );
}
