/**
 * HostController — runs in the browser of the player who created the room.
 * It owns the authoritative GameState, applies everyone's actions, drives
 * bots and round timing, broadcasts per-player views, and saves the game to
 * localStorage so a page reload can resume it.
 */
import { applyAction, applyHostAction, createGame, roundComplete, teamsProblem } from '../engine/engine';
import { botAction } from '../engine/bots';
import { randomSeed } from '../engine/rng';
import { viewFor, type GameView } from '../engine/view';
import type { Action, BotLevel, GameMode, GameState } from '../engine/types';
import type { Connection } from './connection';
import type { HostMsg, Lobby, PeerMsg } from './messages';
import type { RoomInfo, ServerMsg } from './protocol';

const SAVE_KEY = 'kk.host';
const VIEW_LOG_LIMIT = 200;

export interface HostCallbacks {
  onLobby(l: Lobby): void;
  onView(v: GameView | null): void;
  onError(key: string): void;
  onChat(from: string, text: string, at: number, team?: boolean): void;
}

interface Saved {
  lobby: Lobby;
  state: GameState | null;
  savedAt: number;
}

export function loadSavedHost(code: string): Saved | null {
  try {
    const s = JSON.parse(localStorage.getItem(SAVE_KEY) ?? 'null') as Saved | null;
    return s && s.lobby.code === code ? s : null;
  } catch {
    return null;
  }
}
export function clearSavedHost() {
  localStorage.removeItem(SAVE_KEY);
}

export class HostController {
  lobby: Lobby;
  state: GameState | null = null;
  private botTimer: number | undefined;
  private roundTimer: number | undefined;
  private broadcastTimer: number | undefined;
  private botCounter = 1;
  private off: () => void;

  constructor(private conn: Connection, private cb: HostCallbacks, room: RoomInfo, myName: string, saved?: Saved | null, mode: GameMode = 'classic') {
    if (saved) {
      this.lobby = { ...saved.lobby, code: room.code };
      this.state = saved.state;
      // everyone but the host starts as disconnected until they rejoin
      this.lobby.seats = this.lobby.seats.map((s) => ({ ...s, connected: s.isBot || s.id === this.myId }));
      if (this.state) for (const s of this.lobby.seats) this.setConnected(s.id, s.connected);
      this.botCounter = 1 + this.lobby.seats.filter((s) => s.isBot).length;
    } else {
      this.lobby = {
        code: room.code,
        roomName: room.name,
        hostId: this.myId,
        maxPlayers: room.maxPlayers,
        seats: [{ id: this.myId, name: myName, isBot: false, connected: true }],
        started: false,
        options: { mode: room.mode ?? mode },
      };
      if (this.teams) this.lobby.seats[0].team = 0;
    }
    this.off = conn.on((m) => this.onServer(m));
    this.changed();
  }

  get myId(): string {
    return this.conn.peerId!;
  }

  dispose() {
    this.off();
    clearTimeout(this.botTimer);
    clearTimeout(this.roundTimer);
    clearTimeout(this.broadcastTimer);
  }

  /* ───────── lobby management (host UI) ───────── */

  get teams(): boolean {
    return this.lobby.options.mode === 'teams';
  }

  /** The team with fewer players (Team A on a tie). */
  private smallerTeam(): number {
    const a = this.lobby.seats.filter((s) => s.team === 0).length;
    const b = this.lobby.seats.filter((s) => s.team === 1).length;
    return b < a ? 1 : 0;
  }

  addBot(level: BotLevel = 'regular', team?: number) {
    if (this.lobby.started || this.lobby.seats.length >= this.lobby.maxPlayers) return;
    const n = this.botCounter++;
    this.lobby.seats.push({
      id: `bot-${n}`, name: `Bot ${n}`, isBot: true, connected: true, botLevel: level,
      ...(this.teams ? { team: team ?? this.smallerTeam() } : {}),
    });
    this.changed();
  }

  setBotLevel(id: string, level: BotLevel) {
    const seat = this.lobby.seats.find((s) => s.id === id);
    if (this.lobby.started || !seat?.isBot) return;
    seat.botLevel = level;
    this.changed();
  }

  /** Move a seat to a team (teams mode, before the game starts). */
  setTeam(id: string, team: number) {
    const seat = this.lobby.seats.find((s) => s.id === id);
    if (this.lobby.started || !this.teams || !seat || (team !== 0 && team !== 1)) return;
    seat.team = team;
    this.changed();
  }

  removeSeat(id: string) {
    if (this.lobby.started || id === this.myId) return;
    const seat = this.lobby.seats.find((s) => s.id === id);
    if (!seat) return;
    if (!seat.isBot) this.conn.send({ t: 'kick', peerId: id });
    this.lobby.seats = this.lobby.seats.filter((s) => s.id !== id);
    this.changed();
  }

  setOptions(o: Lobby['options']) {
    if (this.lobby.started) return;
    const modeChanged = o.mode !== undefined && o.mode !== this.lobby.options.mode;
    this.lobby.options = { ...this.lobby.options, ...o };
    if (modeChanged) {
      // switching to teams: deal everyone onto the two teams alternately
      this.lobby.seats.forEach((s, i) => (this.teams ? (s.team = i % 2) : delete s.team));
      this.conn.send({ t: 'updateRoom', info: { mode: this.lobby.options.mode } });
    }
    this.changed();
  }

  start() {
    if (this.lobby.started) return;
    if (this.lobby.seats.length < 2) return this.cb.onError('err.needTwoPlayers');
    if (this.teams) {
      const problem = teamsProblem(this.lobby.seats.map((s) => s.team));
      if (problem) return this.cb.onError(problem);
    }
    this.state = createGame(
      this.lobby.seats.map((s) => ({ id: s.id, name: s.name, isBot: s.isBot, team: s.team, botLevel: s.isBot ? s.botLevel ?? 'beginner' : undefined })),
      randomSeed(),
      this.lobby.options,
    );
    this.lobby.started = true;
    this.conn.send({ t: 'updateRoom', info: { started: true } });
    this.changed();
  }

  /** Let a bot play for a disconnected player (or give the seat back). */
  setBotTakeover(pid: string, on: boolean) {
    if (!this.state) return;
    this.apply(() => applyHostAction(this.state!, { type: 'setBot', pid, isBot: on }));
  }

  /* ───────── actions ───────── */

  /** Apply an action from player `pid`. Returns an error key or undefined. */
  act(pid: string, action: Action): string | undefined {
    if (!this.state) return 'err.noGame';
    const r = applyAction(this.state, pid, action);
    if (r.error) return r.error;
    this.state = r.state;
    this.changed();
    return undefined;
  }

  private apply(fn: () => { state: GameState; error?: string }) {
    const r = fn();
    if (!r.error) {
      this.state = r.state;
      this.changed();
    }
  }

  private setConnected(pid: string, connected: boolean) {
    if (this.state?.players.some((p) => p.id === pid)) {
      const r = applyHostAction(this.state, { type: 'setConnected', pid, connected });
      if (!r.error) this.state = r.state;
    }
  }

  /* ───────── relay messages ───────── */

  private onServer(m: ServerMsg) {
    switch (m.t) {
      case 'peerJoined': {
        const seat = this.lobby.seats.find((s) => s.id === m.peerId);
        if (seat) {
          seat.connected = true;
          this.setConnected(seat.id, true);
        } else if (!this.lobby.started && this.lobby.seats.length < this.lobby.maxPlayers) {
          this.lobby.seats.push({ id: m.peerId, name: m.name || 'Kitty', isBot: false, connected: true, ...(this.teams ? { team: this.smallerTeam() } : {}) });
        } else {
          this.conn.send({ t: 'kick', peerId: m.peerId });
          return;
        }
        this.changed(true);
        return;
      }
      case 'peerLeft': {
        const seat = this.lobby.seats.find((s) => s.id === m.peerId);
        if (!seat) return;
        if (!this.lobby.started) this.lobby.seats = this.lobby.seats.filter((s) => s.id !== m.peerId);
        else {
          seat.connected = false;
          this.setConnected(seat.id, false);
        }
        this.changed();
        return;
      }
      case 'fromPeer':
        this.onPeer(m.peerId, m.data as PeerMsg);
        return;
    }
  }

  private onPeer(pid: string, msg: PeerMsg) {
    if (!msg || typeof msg !== 'object') return;
    switch (msg.t) {
      case 'hello': {
        const seat = this.lobby.seats.find((s) => s.id === pid);
        if (seat && !this.lobby.started && typeof msg.name === 'string') seat.name = msg.name.slice(0, 24) || seat.name;
        this.changed(true);
        return;
      }
      case 'action': {
        const err = this.act(pid, msg.action);
        if (err) this.sendTo(pid, { t: 'error', key: err, seq: msg.seq });
        return;
      }
      case 'chat': {
        const text = String(msg.text ?? '').slice(0, 300);
        if (!text.trim()) return;
        this.chat(pid, text, !!msg.team);
        return;
      }
      case 'setTeam':
        this.setTeam(pid, Number(msg.team));
        return;
    }
  }

  /** Team of a player in the running game (or the lobby). */
  teamOf(pid: string): number | undefined {
    return this.state?.players.find((p) => p.id === pid)?.team ?? this.lobby.seats.find((s) => s.id === pid)?.team;
  }

  chat(from: string, text: string, team = false) {
    const at = Date.now();
    const t = this.teamOf(from);
    if (team && this.teams && t !== undefined) {
      // team chat: only teammates see it
      const msg: HostMsg = { t: 'chat', from, text, at, team: true };
      if (this.teamOf(this.myId) === t) this.cb.onChat(from, text, at, true);
      for (const s of this.lobby.seats) if (!s.isBot && s.id !== this.myId && s.team === t) this.sendTo(s.id, msg);
      return;
    }
    this.cb.onChat(from, text, at);
    this.conn.send({ t: 'broadcast', data: { t: 'chat', from, text, at } satisfies HostMsg });
  }

  private sendTo(pid: string, msg: HostMsg) {
    this.conn.send({ t: 'toPeer', peerId: pid, data: msg });
  }

  /* ───────── after every change ───────── */

  private changed(immediate = false) {
    this.save();
    clearTimeout(this.broadcastTimer);
    if (immediate) this.broadcast();
    else this.broadcastTimer = window.setTimeout(() => this.broadcast(), 15);
    this.scheduleBots();
    this.scheduleRound();
  }

  private viewOf(pid: string): GameView {
    const v = viewFor(this.state!, pid);
    if (v.log.length > VIEW_LOG_LIMIT) v.log = v.log.slice(-VIEW_LOG_LIMIT);
    return v;
  }

  private broadcast() {
    this.cb.onLobby(this.lobby);
    this.cb.onView(this.state ? this.viewOf(this.myId) : null);
    for (const s of this.lobby.seats) {
      if (s.isBot || s.id === this.myId || !s.connected) continue;
      this.sendTo(s.id, { t: 'lobby', lobby: this.lobby });
      if (this.state) this.sendTo(s.id, { t: 'view', view: this.viewOf(s.id) });
    }
  }

  private save() {
    try {
      localStorage.setItem(SAVE_KEY, JSON.stringify({ lobby: this.lobby, state: this.state, savedAt: Date.now() } satisfies Saved));
    } catch {
      /* storage full — ignore */
    }
  }

  private scheduleBots() {
    // Keep an already pending tick: re-arming on every change would starve the
    // bots while humans are busy (trading, Hold, Mythical Staff clicks…).
    if (this.botTimer !== undefined) return;
    if (!this.state || this.state.phase === 'gameOver') return;
    this.botTimer = window.setTimeout(() => {
      this.botTimer = undefined;
      this.botTick();
    }, 450 + Math.random() * 400);
  }

  private botTick() {
    if (!this.state) return;
    for (const p of this.state.players) {
      if (!p.isBot) continue;
      const a = botAction(this.state, p.id);
      if (!a) continue;
      const r = applyAction(this.state, p.id, a);
      if (r.error) {
        console.warn('bot action failed', p.id, a, r.error);
        continue;
      }
      this.state = r.state;
      this.changed();
      return; // one bot action per tick, so humans can follow along
    }
  }

  private scheduleRound() {
    clearTimeout(this.roundTimer);
    if (!this.state || !roundComplete(this.state)) return;
    this.roundTimer = window.setTimeout(() => {
      if (this.state && roundComplete(this.state)) this.apply(() => applyHostAction(this.state!, { type: 'advanceRound' }));
    }, this.state.options.roundDelayMs);
  }
}
