import { useEffect, useState } from 'react';
import { useT } from '../i18n';
import { useSession } from '../net/session';
import { LangSwitch, Modal } from './common';
import { BOT_LEVELS, type BotLevel, type GameMode } from '../engine/types';
import { CardBrowser } from './CardBrowser';

export function Home() {
  const { t } = useT();
  const s = useSession();
  const [code, setCode] = useState('');
  const [creating, setCreating] = useState(false);
  const [roomName, setRoomName] = useState('');
  const [maxPlayers, setMaxPlayers] = useState(6);
  const [password, setPassword] = useState('');
  const [joinPw, setJoinPw] = useState<{ code: string; pw: string } | null>(null);
  const [soloBots, setSoloBots] = useState(3);
  const [soloLevel, setSoloLevel] = useState<BotLevel>('regular');
  const [soloMode, setSoloMode] = useState<GameMode>('classic');
  const [mode, setMode] = useState<GameMode>('classic');
  const [browsing, setBrowsing] = useState(false);

  useEffect(() => {
    if (s.conn === 'open') s.refreshRooms();
    const id = setInterval(() => s.conn === 'open' && s.refreshRooms(), 8000);
    return () => clearInterval(id);
  }, [s.conn]); // eslint-disable-line react-hooks/exhaustive-deps

  const needName = !s.name.trim();
  const join = (c: string, hasPw: boolean) => (hasPw ? setJoinPw({ code: c, pw: '' }) : s.joinRoom(c));

  return (
    <div className="home">
      <header className="home-head">
        <h1 className="logo">
          <span className="logo-paw">🐾</span> {t('app.title')}
        </h1>
        <div className="row">
          <button onClick={() => setBrowsing(true)}>📚 {t('home.cardList')}</button>
          <LangSwitch />
        </div>
      </header>

      <section className="panel">
        <label className="field">
          <span>{t('home.yourName')}</span>
          <input value={s.name} maxLength={24} onChange={(e) => s.setName(e.target.value)} placeholder={t('home.namePlaceholder')} />
        </label>
        <div className={`conn conn-${s.conn}`}>{t(`conn.${s.conn}`)}</div>
      </section>

      <div className="home-grid">
        <section className="panel">
          <h2>{t('home.rooms')}</h2>
          <div className="room-list">
            {s.rooms.length === 0 && <p className="muted">{t('home.noRooms')}</p>}
            {s.rooms.map((r) => (
              <div key={r.code} className="room-row">
                <div>
                  <b>{r.name}</b> <span className="muted">({r.hostName})</span>
                  <div className="small muted">
                    {r.code} · {r.players}/{r.maxPlayers} {r.hasPassword && '🔒'} {r.mode === 'teams' && `· ${t('mode.teams')}`} {r.started && `· ${t('home.inProgress')}`}
                  </div>
                </div>
                <button disabled={needName || r.started || r.players >= r.maxPlayers} onClick={() => join(r.code, r.hasPassword)}>
                  {t('home.join')}
                </button>
              </div>
            ))}
          </div>
          <div className="row">
            <input value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder={t('home.codePlaceholder')} maxLength={5} />
            <button disabled={needName || code.length < 5} onClick={() => join(code, s.rooms.find((r) => r.code === code)?.hasPassword ?? false)}>
              {t('home.joinCode')}
            </button>
          </div>
        </section>

        <section className="panel">
          <h2>{t('home.host')}</h2>
          <button className="primary" disabled={needName || s.conn !== 'open'} onClick={() => setCreating(true)}>
            {t('home.createRoom')}
          </button>
          <hr />
          <h2>{t('home.solo')}</h2>
          <p className="muted small">{t('home.soloHint')}</p>
          <div className="row">
            <label>
              {t('home.bots')}{' '}
              <select value={soloBots} onChange={(e) => setSoloBots(Number(e.target.value))}>
                {[1, 2, 3, 4, 5, 6, 7].map((n) => (
                  <option key={n}>{n}</option>
                ))}
              </select>
            </label>
            <label>
              {t('lobby.botLevel')}{' '}
              <select value={soloLevel} onChange={(e) => setSoloLevel(e.target.value as BotLevel)}>
                {BOT_LEVELS.map((l) => (
                  <option key={l} value={l}>
                    {t(`bot.${l}`)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {t('mode.label')}{' '}
              <select value={soloMode} onChange={(e) => setSoloMode(e.target.value as GameMode)}>
                <option value="classic">{t('mode.classic')}</option>
                <option value="teams">{t('mode.teams')}</option>
              </select>
            </label>
            <button disabled={needName} onClick={() => s.startOffline(soloBots, soloLevel, soloMode)}>
              {t('home.playSolo')}
            </button>
          </div>
        </section>
      </div>

      <footer className="muted small center">{t('home.rulesHint')}</footer>

      {creating && (
        <Modal title={t('home.createRoom')} onClose={() => setCreating(false)}>
          <label className="field">
            <span>{t('home.roomName')}</span>
            <input value={roomName} maxLength={30} onChange={(e) => setRoomName(e.target.value)} placeholder={t('home.roomNamePlaceholder', { name: s.name })} />
          </label>
          <label className="field">
            <span>{t('mode.label')}</span>
            <select value={mode} onChange={(e) => setMode(e.target.value as GameMode)}>
              <option value="classic">{t('mode.classic')}</option>
              <option value="teams">{t('mode.teams')}</option>
            </select>
            <span className="muted small">{t(mode === 'teams' ? 'mode.teamsHint' : 'mode.classicHint')}</span>
          </label>
          <label className="field">
            <span>{t('home.maxPlayers')}</span>
            <select value={maxPlayers} onChange={(e) => setMaxPlayers(Number(e.target.value))}>
              {[2, 3, 4, 5, 6, 7, 8].map((n) => (
                <option key={n}>{n}</option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>{t('home.password')}</span>
            <input value={password} type="password" onChange={(e) => setPassword(e.target.value)} placeholder={t('home.optional')} />
          </label>
          <button
            className="primary"
            onClick={() => {
              s.createRoom(roomName.trim() || t('home.roomNamePlaceholder', { name: s.name }), maxPlayers, password, mode);
              setCreating(false);
            }}
          >
            {t('home.create')}
          </button>
        </Modal>
      )}

      {browsing && <CardBrowser onClose={() => setBrowsing(false)} />}

      {joinPw && (
        <Modal title={t('home.password')} onClose={() => setJoinPw(null)}>
          <input type="password" autoFocus value={joinPw.pw} onChange={(e) => setJoinPw({ ...joinPw, pw: e.target.value })} />
          <button
            className="primary"
            onClick={() => {
              s.joinRoom(joinPw.code, joinPw.pw);
              setJoinPw(null);
            }}
          >
            {t('home.join')}
          </button>
        </Modal>
      )}
    </div>
  );
}
