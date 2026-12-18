/**
 * Wire protocol between browsers and the relay server (server/).
 *
 * The relay is deliberately dumb: it knows about rooms and forwards opaque
 * `data` payloads. All game logic runs in the HOST's browser, which is the
 * single source of truth; other players send intents to the host and receive
 * filtered state views back.
 *
 * Keep this file dependency-free: the server copies/imports these shapes.
 */

export const PROTOCOL_VERSION = 1;

export interface RoomInfo {
  code: string; // 5-letter room code, e.g. "KQXZT"
  name: string; // room display name chosen by host
  hostName: string;
  players: number; // currently connected peers incl. host
  maxPlayers: number;
  started: boolean;
  hasPassword: boolean;
  version: number; // PROTOCOL_VERSION of host
  mode?: 'classic' | 'teams'; // older relays leave it out
}

/** Client -> Server */
export type ClientMsg =
  | { t: 'hello'; version: number; token: string } // token: persistent per-browser id (localStorage)
  | { t: 'list' } // request public room list
  | { t: 'create'; name: string; roomName: string; maxPlayers: number; password?: string; mode?: 'classic' | 'teams' }
  | { t: 'join'; code: string; name: string; password?: string }
  | { t: 'leave' }
  | { t: 'updateRoom'; info: Partial<Pick<RoomInfo, 'name' | 'maxPlayers' | 'started' | 'mode'>> } // host only
  | { t: 'kick'; peerId: string } // host only
  | { t: 'toHost'; data: unknown } // non-host -> host
  | { t: 'toPeer'; peerId: string; data: unknown } // host -> one peer
  | { t: 'broadcast'; data: unknown } // host -> all non-host peers
  | { t: 'ping' };

/** Server -> Client */
export type ServerMsg =
  | { t: 'welcome'; peerId: string } // peerId is stable for a given token while the server lives
  | { t: 'rooms'; rooms: RoomInfo[] }
  | { t: 'created'; room: RoomInfo }
  | { t: 'joined'; room: RoomInfo; hostPeerId: string }
  | { t: 'peerJoined'; peerId: string; name: string; rejoin: boolean } // sent to host
  | { t: 'peerLeft'; peerId: string } // sent to host (connection dropped or left)
  | { t: 'hostLeft'; graceSeconds: number } // sent to peers when host disconnects; room kept for grace period
  | { t: 'hostBack' } // host reconnected within grace period
  | { t: 'roomClosed'; reason: string }
  | { t: 'kicked' }
  | { t: 'fromPeer'; peerId: string; data: unknown } // to host
  | { t: 'fromHost'; data: unknown } // to peer
  | { t: 'error'; code: string; message: string }
  | { t: 'pong' };
