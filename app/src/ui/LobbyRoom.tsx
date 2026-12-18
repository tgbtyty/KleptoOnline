import { useState } from 'react';
import { useT } from '../i18n';
import { useSession } from '../net/session';
import { LangSwitch, TeamBadge } from './common';
import { BOT_LEVELS, DEFAULT_OPTIONS, type BotLevel, type GameMode } from '../engine/types';
import { teamsProblem } from '../engine/engine';
import type { Seat } from '../net/messages';

export function LobbyRoom() {
  const { t } = useT();
  const { lobby, role, peerId, leave, host, room, setTeam } = useSession();
  const [level, setLevel] = useState<BotLevel>('regular');
  if (!lobby) return <div className="center pad">{t('ui.loading')}</div>;
  const isHost = role === 'host';
  const ctl = host();
  const myId = isHost ? ctl?.myId : peerId;
  const opts = { ...DEFAULT_OPTIONS, ...lobby.options };
  const teams = opts.mode === 'teams';
  const full = lobby.seats.length >= lobby.maxPlayers;
  const problem = lobby.seats.length < 2 ? 'err.needTwoPlayers' : teams ? teamsProblem(lobby.seats.map((s) => s.team)) : null;

  const seatRow = (s: Seat) => (
    <li key={s.id} className="seat">
      <span>
        {s.isBot ? '🤖' : '🐱'} <b>{s.name}</b> {s.id === lobby.hostId && <span className="badge">{t('lobby.host')}</span>}
        {s.id === myId && <span className="badge me">{t('lobby.you')}</span>}
        {!s.connected && <span className="muted"> ({t('lobby.offline')})</span>}
        {s.isBot &&
          (isHost ? (
            <select className="bot-level" value={s.botLevel ?? 'beginner'} onChange={(e) => ctl?.setBotLevel(s.id, e.target.value as BotLevel)} title={t('lobby.botLevel')}>
              {BOT_LEVELS.map((l) => (
                <option key={l} value={l}>
                  {t(`bot.${l}`)}
                </option>
              ))}
            </select>
          ) : (
            <span className="badge">{t(`bot.${s.botLevel ?? 'beginner'}`)}</span>
          ))}
      </span>
      <span className="row">
        {teams && isHost && (
          <button className="small-btn" title={t('lobby.switchTeam')} onClick={() => ctl?.setTeam(s.id, s.team === 0 ? 1 : 0)}>
            ⇄
          </button>
        )}
        {isHost && s.id !== lobby.hostId && (
          <button className="small-btn" onClick={() => ctl?.removeSeat(s.id)}>
            {s.isBot ? t('lobby.remove') : t('lobby.kick')}
          </button>
        )}
      </span>
    </li>
  );

  return (
    <div className="lobby">
      <header className="home-head">
        <h1 className="logo">🐾 {lobby.roomName}</h1>
        <LangSwitch />
      </header>
      <section className="panel">
        {room?.code !== 'SOLO' && (
          <p>
            {t('lobby.code')}: <b className="code">{lobby.code}</b> <span className="muted small">{t('lobby.shareCode')}</span>
          </p>
        )}
        <div className="mode-row">
          <span className="muted small">{t('mode.label')}</span>
          {isHost ? (
            (['classic', 'teams'] as GameMode[]).map((m) => (
              <button key={m} className={opts.mode === m ? 'primary' : ''} onClick={() => ctl?.setOptions({ mode: m })}>
                {t(`mode.${m}`)}
              </button>
            ))
          ) : (
            <b>{t(`mode.${opts.mode}`)}</b>
          )}
        </div>
        {teams && <p className="muted small">{t('mode.teamsHint')}</p>}
        <h2>
          {t('lobby.players')} ({lobby.seats.length}/{lobby.maxPlayers})
        </h2>
        {teams ? (
          <div className="team-cols">
            {[0, 1].map((team) => {
              const members = lobby.seats.filter((s) => s.team === team);
              const mine = lobby.seats.find((s) => s.id === myId)?.team === team;
              return (
                <div key={team} className={`team-col team-${team}`}>
                  <div className="team-col-head">
                    <TeamBadge team={team} /> <span className="muted small">({members.length})</span>
                    {!mine && (
                      <button className="small-btn" onClick={() => setTeam(team)}>
                        {t('lobby.joinTeam')}
                      </button>
                    )}
                  </div>
                  <ul className="seats">{members.map(seatRow)}</ul>
                  {isHost && (
                    <button className="small-btn" disabled={full} onClick={() => ctl?.addBot(level, team)}>
                      + {t('lobby.addBot')}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <ul className="seats">{lobby.seats.map(seatRow)}</ul>
        )}
        {isHost ? (
          <>
            <div className="row">
              {!teams && (
                <button disabled={full} onClick={() => ctl?.addBot(level)}>
                  + {t('lobby.addBot')}
                </button>
              )}
              <label className="small">
                {t('lobby.newBotLevel')}{' '}
                <select value={level} onChange={(e) => setLevel(e.target.value as BotLevel)}>
                  {BOT_LEVELS.map((l) => (
                    <option key={l} value={l}>
                      {t(`bot.${l}`)}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <p className="muted small">{t('lobby.botLevelsHint')}</p>
            <details className="options">
              <summary>{t('lobby.options')}</summary>
              <label className="field inline">
                <span>{t('lobby.startingFish')}</span>
                <input type="number" min={0} max={200} value={opts.startingFish} onChange={(e) => ctl?.setOptions({ startingFish: Number(e.target.value) })} />
              </label>
              <label className="field inline">
                <span>{t('lobby.roundDelay')}</span>
                <input type="number" min={0} max={10000} step={100} value={opts.roundDelayMs} onChange={(e) => ctl?.setOptions({ roundDelayMs: Number(e.target.value) })} />
              </label>
            </details>
            <button className="primary big" disabled={!!problem} onClick={() => ctl?.start()}>
              {t('lobby.start')}
            </button>
            {problem && <p className="muted small">{t(problem)}</p>}
          </>
        ) : (
          <p className="muted">{t('lobby.waitingForHost')}</p>
        )}
        <hr />
        <button onClick={leave}>{t('lobby.leave')}</button>
      </section>
    </div>
  );
}
