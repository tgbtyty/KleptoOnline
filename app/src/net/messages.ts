/**
 * Game-level messages carried inside the relay's opaque `data` payloads.
 * (protocol.ts = browser <-> relay; this file = player <-> host.)
 */
import type { Action } from '../engine/types';
import type { GameView } from '../engine/view';
import type { BotLevel, GameOptions } from '../engine/types';

export interface Seat {
  id: string; // player id (= relay peerId for humans, "bot-N" for bots)
  name: string;
  isBot: boolean;
  connected: boolean;
  /** Teams mode: 0 = Team A, 1 = Team B. */
  team?: number;
  /** Bots only. */
  botLevel?: BotLevel;
}

export interface Lobby {
  code: string;
  roomName: string;
  hostId: string;
  maxPlayers: number;
  seats: Seat[];
  started: boolean;
  options: Partial<GameOptions>;
}

/** Peer -> Host */
export type PeerMsg =
  | { t: 'hello'; name: string }
  | { t: 'action'; action: Action; seq: number }
  | { t: 'chat'; text: string; team?: boolean }
  | { t: 'setTeam'; team: number }; // lobby, teams mode: move yourself

/** Host -> Peer */
export type HostMsg =
  | { t: 'lobby'; lobby: Lobby }
  | { t: 'view'; view: GameView }
  | { t: 'error'; key: string; seq?: number }
  | { t: 'chat'; from: string; text: string; at: number; team?: boolean };
