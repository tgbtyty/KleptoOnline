import { useT } from '../i18n';
import { useSession } from '../net/session';
import { LangSwitch } from './common';
import { DEFAULT_OPTIONS } from '../engine/types';

export function LobbyRoom() {
  const { t } = useT();
  const { lobby, role, peerId, leave, host, room } = useSession();
  if (!lobby) return <div className="center pad">{t('ui.loading')}</div>;
  const isHost = role === 'host';
  const ctl = host();
  const myId = isHost ? ctl?.myId : peerId;
  const opts = { ...DEFAULT_OPTIONS, ...lobby.options };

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
        <h2>
          {t('lobby.players')} ({lobby.seats.length}/{lobby.maxPlayers})
        </h2>
        <ul className="seats">
          {lobby.seats.map((s) => (
            <li key={s.id} className="seat">
              <span>
                {s.isBot ? '🤖' : '🐱'} <b>{s.name}</b> {s.id === lobby.hostId && <span className="badge">{t('lobby.host')}</span>}
                {s.id === myId && <span className="badge me">{t('lobby.you')}</span>}
                {!s.connected && <span className="muted"> ({t('lobby.offline')})</span>}
              </span>
              {isHost && s.id !== lobby.hostId && (
                <button className="small-btn" onClick={() => ctl?.removeSeat(s.id)}>
                  {s.isBot ? t('lobby.remove') : t('lobby.kick')}
                </button>
              )}
            </li>
          ))}
        </ul>
        {isHost ? (
          <>
            <div className="row">
              <button disabled={lobby.seats.length >= lobby.maxPlayers} onClick={() => ctl?.addBot()}>
                + {t('lobby.addBot')}
              </button>
            </div>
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
            <button className="primary big" disabled={lobby.seats.length < 2} onClick={() => ctl?.start()}>
              {t('lobby.start')}
            </button>
            {lobby.seats.length < 2 && <p className="muted small">{t('err.needTwoPlayers')}</p>}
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
