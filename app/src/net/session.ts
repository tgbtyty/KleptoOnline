/**
 * Session store: everything the UI needs about the connection, the room and
 * the current game view. Works the same whether you are host or guest:
 * `sendAction` goes straight to the local HostController for the host, or
 * through the relay to the host for everyone else.
 */
import { create } from 'zustand';
import { connection, type ConnStatus, type Connection } from './connection';
import { HostController, loadSavedHost, clearSavedHost } from './host';
import type { HostMsg, Lobby, PeerMsg } from './messages';
import type { RoomInfo, ServerMsg } from './protocol';
import type { Action, BotLevel, GameMode } from '../engine/types';
import type { GameView } from '../engine/view';

const SESSION_KEY = 'kk.session';
interface SavedSession {
  code: string;
  role: 'host' | 'peer';
}

export interface ChatLine {
  from: string;
  text: string;
  at: number;
  team?: boolean;
}

interface SessionState {
  conn: ConnStatus;
  peerId: string | null;
  name: string;
  rooms: RoomInfo[];
  role: 'host' | 'peer' | null;
  room: RoomInfo | null;
  lobby: Lobby | null;
  view: GameView | null;
  hostAway: boolean;
  toast: { key: string; at: number } | null;
  chat: ChatLine[];
  /** Room code we are trying to get back into after a reload (null when not rejoining). */
  rejoining: string | null;

  setName(n: string): void;
  refreshRooms(): void;
  createRoom(roomName: string, maxPlayers: number, password?: string, mode?: GameMode): void;
  joinRoom(code: string, password?: string): void;
  leave(): void;
  sendAction(a: Action): void;
  sendChat(text: string, team?: boolean): void;
  /** Lobby, teams mode: move yourself to a team. */
  setTeam(team: number): void;
  showError(key: string): void;
  host(): HostController | null;
  /** Play alone against bots in this browser — no server needed. */
  startOffline(bots: number, level?: BotLevel, mode?: GameMode): void;
  /** Give up on rejoining a room after a reload. */
  cancelRejoin(): void;
}

function savedSession(): SavedSession | null {
  try {
    return JSON.parse(sessionStorage.getItem(SESSION_KEY) ?? 'null') as SavedSession | null;
  } catch {
    return null;
  }
}

let hostCtl: HostController | null = null;
let seq = 0;
/** Mode picked in "Create room", used when the relay confirms the room. */
let pendingMode: GameMode = 'classic';

export const useSession = create<SessionState>((set, get) => ({
  conn: 'connecting',
  peerId: null,
  name: localStorage.getItem('kk.name') ?? '',
  rooms: [],
  role: null,
  room: null,
  lobby: null,
  view: null,
  hostAway: false,
  toast: null,
  chat: [],
  rejoining: (() => {
    const s = savedSession();
    return s && s.code !== 'SOLO' ? s.code : null;
  })(),

  setName(n) {
    localStorage.setItem('kk.name', n);
    set({ name: n });
  },
  refreshRooms() {
    connection.send({ t: 'list' });
  },
  createRoom(roomName, maxPlayers, password, mode = 'classic') {
    pendingMode = mode;
    connection.send({ t: 'create', name: get().name || 'Host', roomName, maxPlayers, password: password || undefined, mode });
  },
  joinRoom(code, password) {
    connection.send({ t: 'join', code: code.trim().toUpperCase(), name: get().name || 'Kitty', password: password || undefined });
  },
  leave() {
    if (get().room?.code !== 'SOLO') connection.send({ t: 'leave' });
    if (get().role === 'host') clearSavedHost();
    resetToHome();
  },
  sendAction(a) {
    const { role } = get();
    if (role === 'host' && hostCtl) {
      const err = hostCtl.act(hostCtl.myId, a);
      if (err) get().showError(err);
    } else if (role === 'peer') {
      connection.send({ t: 'toHost', data: { t: 'action', action: a, seq: ++seq } satisfies PeerMsg });
    }
  },
  sendChat(text, team) {
    const { role } = get();
    if (role === 'host' && hostCtl) hostCtl.chat(hostCtl.myId, text, team);
    else connection.send({ t: 'toHost', data: { t: 'chat', text, team } satisfies PeerMsg });
  },
  setTeam(team) {
    const { role } = get();
    if (role === 'host' && hostCtl) hostCtl.setTeam(hostCtl.myId, team);
    else connection.send({ t: 'toHost', data: { t: 'setTeam', team } satisfies PeerMsg });
  },
  showError(key) {
    set({ toast: { key, at: Date.now() } });
  },
  host: () => hostCtl,
  startOffline(bots, level = 'regular', mode = 'classic') {
    hostCtl?.dispose();
    const fake = new OfflineConnection();
    const room = soloRoom(get().name);
    clearSavedHost();
    sessionStorage.setItem(SESSION_KEY, JSON.stringify({ code: 'SOLO', role: 'host' } satisfies SavedSession));
    set({ role: 'host', room, hostAway: false });
    hostCtl = new HostController(fake as unknown as Connection, hostCallbacks(), room, get().name || 'You', null, mode);
    for (let i = 0; i < bots; i++) hostCtl.addBot(level);
  },
  cancelRejoin() {
    sessionStorage.removeItem(SESSION_KEY);
    set({ rejoining: null });
    if (get().role === 'peer' || get().room) resetToHome();
  },
}));

function soloRoom(hostName: string): RoomInfo {
  return { code: 'SOLO', name: 'Solo', hostName, players: 1, maxPlayers: 8, started: false, hasPassword: false, version: 1 };
}

/** After a reload during a solo game: pick it up from localStorage. */
function resumeOffline(): boolean {
  const saved = loadSavedHost('SOLO');
  if (!saved) return false;
  const room = soloRoom(useSession.getState().name);
  useSession.setState({ role: 'host', room, hostAway: false });
  hostCtl = new HostController(new OfflineConnection() as unknown as Connection, hostCallbacks(), room, useSession.getState().name || 'You', saved);
  return true;
}

/** Stand-in for the relay when playing offline. */
class OfflineConnection {
  peerId = 'me';
  send() {}
  on() {
    return () => {};
  }
}

function hostCallbacks() {
  return {
    onLobby: (lobby: Lobby) => useSession.setState({ lobby: { ...lobby, seats: lobby.seats.map((s) => ({ ...s })) } }),
    onView: (view: GameView | null) => useSession.setState({ view }),
    onError: (key: string) => useSession.getState().showError(key),
    onChat: (from: string, text: string, at: number, team?: boolean) => useSession.setState((s) => ({ chat: [...s.chat.slice(-99), { from, text, at, team }] })),
  };
}

function resetToHome() {
  hostCtl?.dispose();
  hostCtl = null;
  sessionStorage.removeItem(SESSION_KEY);
  useSession.setState({ role: null, room: null, lobby: null, view: null, hostAway: false, chat: [], rejoining: null });
  connection.send({ t: 'list' });
}

function becomeHost(room: RoomInfo) {
  hostCtl?.dispose();
  const saved = loadSavedHost(room.code);
  sessionStorage.setItem(SESSION_KEY, JSON.stringify({ code: room.code, role: 'host' } satisfies SavedSession));
  useSession.setState({ role: 'host', room, hostAway: false });
  hostCtl = new HostController(
    connection,
    hostCallbacks(),
    room,
    useSession.getState().name || 'Host',
    saved,
    pendingMode,
  );
}

function onServer(m: ServerMsg) {
  const st = useSession.getState();
  switch (m.t) {
    case 'welcome': {
      useSession.setState({ peerId: m.peerId });
      // Resume a session after a reload.
      const saved = savedSession();
      if (st.role && st.room && st.room.code !== 'SOLO') {
        // the socket dropped and came back: the relay forgot our room membership, so claim it again
        connection.send({ t: 'join', code: st.room.code, name: st.name || 'Kitty' });
      } else if (saved && saved.code !== 'SOLO' && !st.role) connection.send({ t: 'join', code: saved.code, name: st.name || 'Kitty' });
      else connection.send({ t: 'list' });
      return;
    }
    case 'rooms':
      useSession.setState({ rooms: m.rooms });
      return;
    case 'created':
      if (st.role !== 'host') becomeHost(m.room);
      else useSession.setState({ room: m.room });
      useSession.setState({ rejoining: null });
      return;
    case 'joined':
      sessionStorage.setItem(SESSION_KEY, JSON.stringify({ code: m.room.code, role: 'peer' } satisfies SavedSession));
      useSession.setState({ role: 'peer', room: m.room, hostAway: false, rejoining: null });
      connection.send({ t: 'toHost', data: { t: 'hello', name: st.name || 'Kitty' } satisfies PeerMsg });
      return;
    case 'hostLeft':
      useSession.setState({ hostAway: true });
      return;
    case 'hostBack':
      useSession.setState({ hostAway: false });
      connection.send({ t: 'toHost', data: { t: 'hello', name: st.name || 'Kitty' } satisfies PeerMsg });
      return;
    case 'roomClosed':
      st.showError('err.roomClosed');
      resetToHome();
      return;
    case 'kicked':
      st.showError('err.kicked');
      resetToHome();
      return;
    case 'error':
      // A stale saved session (room gone) — just go home quietly.
      if (!st.role && st.rejoining) {
        sessionStorage.removeItem(SESSION_KEY);
        useSession.setState({ rejoining: null });
        connection.send({ t: 'list' });
      }
      st.showError(`relay.${m.code}`);
      return;
    case 'fromHost': {
      const d = m.data as HostMsg;
      if (d.t === 'lobby') useSession.setState({ lobby: d.lobby });
      else if (d.t === 'view') useSession.setState({ view: d.view });
      else if (d.t === 'error') st.showError(d.key);
      else if (d.t === 'chat') useSession.setState((s) => ({ chat: [...s.chat.slice(-99), { from: d.from, text: d.text, at: d.at, team: d.team }] }));
      return;
    }
  }
}

let started = false;
export function startNetworking() {
  if (started) return;
  started = true;
  const saved = savedSession();
  if (saved?.code === 'SOLO' && !resumeOffline()) sessionStorage.removeItem(SESSION_KEY);
  connection.on(onServer);
  connection.onStatus((conn) => useSession.setState({ conn }));
  connection.connect();
}

// Handy for debugging in the browser console (dev builds only): __kk.host().state
if (import.meta.env.DEV) (window as unknown as { __kk: unknown }).__kk = { session: useSession, host: () => hostCtl };
