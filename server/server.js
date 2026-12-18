// Klepto Kitties - room + relay server.
//
// What this does:
//   1. Serves the built web app (../app/dist) over plain HTTP.
//   2. Accepts WebSocket connections on /ws and runs a tiny "room" service:
//      players create/join rooms, and the server forwards messages between the
//      HOST player and the other players. It knows nothing about the game
//      itself - all game rules run in the host's browser.
//   3. GET /health returns a small JSON status for monitoring.
//
// The wire protocol is defined in app/src/net/protocol.ts. Keep the two in sync.
//
// Config (environment variables):
//   PORT                 HTTP port (default 8080)
//   STATIC_DIR           folder with the built app (default ../app/dist)
//   HOST_GRACE_SECONDS   how long a room waits for a disconnected host (default 120)

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';

/** Must equal PROTOCOL_VERSION in app/src/net/protocol.ts */
export const PROTOCOL_VERSION = 1;

const HERE = path.dirname(fileURLToPath(import.meta.url));

// ---- Tunables ---------------------------------------------------------------
const MAX_MESSAGE_BYTES = 256 * 1024; // bigger frames close the socket
const RATE_BURST = 60; // messages allowed in a burst...
const RATE_PER_SEC = 60; // ...refilled at this many per second
const HEARTBEAT_MS = 25_000; // ws ping interval; dead sockets are terminated
const LIST_SUBSCRIPTION_MS = 60_000; // 'list' subscribes you to updates for this long
const LIST_THROTTLE_MS = 500; // at most one room-list push per this interval
const PEER_FORGET_MS = 30 * 60_000; // forget offline peers not in any room after this
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; // no I / O (and no digits at all)
const MAX_NAME_LEN = 24;
const MAX_ROOM_NAME_LEN = 40;
const MAX_PASSWORD_LEN = 64;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
};

/** Tiny logger: one line per event, with a timestamp. */
function log(...args) {
  console.log(new Date().toISOString(), ...args);
}

/**
 * @typedef {object} Peer           One browser (identified by its token).
 * @property {string} peerId         Public id, stable for this token while the server lives.
 * @property {string} token          Secret per-browser id from localStorage. Never sent to others.
 * @property {import('ws').WebSocket|null} ws  Current socket (null when offline).
 * @property {string} name           Last display name used.
 * @property {string|null} roomCode  Room this connection is currently active in.
 * @property {number} listUntil      Push room-list updates until this time (ms).
 * @property {number} lastSeen       Last time the peer was online (ms).
 *
 * @typedef {object} Room
 * @property {string} code
 * @property {string} name
 * @property {string} hostToken
 * @property {string} hostName
 * @property {number} maxPlayers
 * @property {string|null} password
 * @property {boolean} started
 * @property {'classic'|'teams'} mode
 * @property {number} version
 * @property {Map<string,string>} members  token -> name of non-host players (kept while offline so they can rejoin)
 * @property {Set<string>} banned          tokens kicked by the host
 * @property {NodeJS.Timeout|null} closeTimer  pending close while host is away
 */

/**
 * Create and start the server. Used by the CLI entry below and by test.js.
 * @param {{port?: number, staticDir?: string, hostGraceSeconds?: number, quiet?: boolean}} [opts]
 * @returns {Promise<{port: number, close: () => Promise<void>, httpServer: http.Server}>}
 */
export function startServer(opts = {}) {
  const port = opts.port ?? 8080;
  const staticDir = path.resolve(opts.staticDir ?? path.join(HERE, '..', 'app', 'dist'));
  const hostGraceSeconds = opts.hostGraceSeconds ?? 120;
  const say = opts.quiet ? () => {} : log;

  /** @type {Map<string, Peer>} token -> peer */
  const peersByToken = new Map();
  /** @type {Map<string, Peer>} peerId -> peer */
  const peersById = new Map();
  /** @type {Map<string, Room>} */
  const rooms = new Map();

  // ---------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------

  /** Send a ServerMsg to a socket if it is open. */
  function send(ws, msg) {
    if (ws && ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
  }
  function sendTo(peer, msg) {
    if (peer) send(peer.ws, msg);
  }
  function sendError(ws, code, message) {
    send(ws, { t: 'error', code, message });
  }

  function cleanString(v, max, fallback) {
    if (typeof v !== 'string') return fallback;
    const s = v.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, max);
    return s || fallback;
  }

  function clampPlayers(n) {
    const x = Math.floor(Number(n));
    if (!Number.isFinite(x)) return 4;
    return Math.min(8, Math.max(2, x));
  }

  /** Compare passwords without leaking timing info about where they differ. */
  function passwordMatches(expected, given) {
    const a = crypto.createHash('sha256').update(String(expected)).digest();
    const b = crypto.createHash('sha256').update(String(given ?? '')).digest();
    return crypto.timingSafeEqual(a, b);
  }

  function newRoomCode() {
    for (;;) {
      let code = '';
      for (let i = 0; i < 5; i++) code += CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)];
      if (!rooms.has(code)) return code;
    }
  }

  function newPeerId() {
    for (;;) {
      const id = 'p_' + crypto.randomBytes(6).toString('base64url');
      if (!peersById.has(id)) return id;
    }
  }

  /** Is this peer online and currently active in this room? */
  function isActiveIn(peer, room) {
    return !!peer && !!peer.ws && peer.roomCode === room.code;
  }

  function hostOf(room) {
    return peersByToken.get(room.hostToken);
  }

  function hostOnline(room) {
    return isActiveIn(hostOf(room), room);
  }

  /** Non-host members that are online and in the room right now. */
  function activeMembers(room) {
    const out = [];
    for (const token of room.members.keys()) {
      const p = peersByToken.get(token);
      if (isActiveIn(p, room)) out.push(p);
    }
    return out;
  }

  /** Game mode shown in the room list ('classic' or 'teams'). */
  function cleanMode(m) {
    return m === 'teams' ? 'teams' : 'classic';
  }

  /** Public view of a room. Never includes the password. */
  function roomInfo(room) {
    return {
      code: room.code,
      name: room.name,
      hostName: room.hostName,
      players: (hostOnline(room) ? 1 : 0) + activeMembers(room).length,
      maxPlayers: room.maxPlayers,
      started: room.started,
      hasPassword: !!room.password,
      version: room.version,
      mode: room.mode,
    };
  }

  /** Rooms shown in the lobby list: only those whose host is currently online. */
  function publicRooms() {
    const list = [];
    for (const room of rooms.values()) if (hostOnline(room)) list.push(roomInfo(room));
    return list;
  }

  // ---- Throttled room-list push to subscribed lobby clients ----------------
  let listTimer = null;
  let lastListPush = 0;
  function roomsChanged() {
    if (listTimer) return;
    const wait = Math.max(0, LIST_THROTTLE_MS - (Date.now() - lastListPush));
    listTimer = setTimeout(pushRoomList, wait);
  }
  function pushRoomList() {
    listTimer = null;
    lastListPush = Date.now();
    const now = Date.now();
    let msg = null;
    for (const p of peersByToken.values()) {
      if (p.ws && p.listUntil > now) {
        msg ??= { t: 'rooms', rooms: publicRooms() };
        sendTo(p, msg);
      }
    }
  }

  function deleteRoom(room, reason) {
    if (room.closeTimer) clearTimeout(room.closeTimer);
    room.closeTimer = null;
    rooms.delete(room.code);
    for (const token of [room.hostToken, ...room.members.keys()]) {
      const p = peersByToken.get(token);
      if (p && p.roomCode === room.code) {
        p.roomCode = null;
        if (token !== room.hostToken) sendTo(p, { t: 'roomClosed', reason });
      }
    }
    say(`room ${room.code} closed (${reason})`);
    roomsChanged();
  }

  /** Start the host-absence countdown; the room closes if the host doesn't come back. */
  function startHostGrace(room) {
    if (room.closeTimer) clearTimeout(room.closeTimer);
    room.closeTimer = setTimeout(() => {
      room.closeTimer = null;
      if (rooms.get(room.code) === room && !hostOnline(room)) deleteRoom(room, 'host did not return');
    }, hostGraceSeconds * 1000);
    room.closeTimer.unref?.();
  }

  /**
   * The peer's current connection leaves whatever room it is in.
   * @param {Peer} peer
   * @param {'disconnect'|'leave'} why  'leave' = explicit, membership is dropped.
   */
  function detachFromRoom(peer, why) {
    const room = peer.roomCode ? rooms.get(peer.roomCode) : null;
    peer.roomCode = null;
    if (!room) return;

    if (room.hostToken === peer.token) {
      if (why === 'leave') {
        deleteRoom(room, 'host closed the room');
      } else {
        for (const p of activeMembers(room)) sendTo(p, { t: 'hostLeft', graceSeconds: hostGraceSeconds });
        startHostGrace(room);
        say(`room ${room.code}: host ${peer.peerId} dropped, waiting ${hostGraceSeconds}s`);
      }
    } else {
      // Non-host. On a dropped connection we keep the membership so they can rejoin.
      if (why === 'leave') room.members.delete(peer.token);
      sendTo(hostOf(room), { t: 'peerLeft', peerId: peer.peerId });
      say(`room ${room.code}: ${peer.peerId} ${why === 'leave' ? 'left' : 'dropped'}`);
    }
    roomsChanged();
  }

  // ---------------------------------------------------------------------------
  // Message handlers. `peer` is null until 'hello'.
  // ---------------------------------------------------------------------------

  /** @param {import('ws').WebSocket & {peer?: Peer|null}} ws */
  function handleHello(ws, msg) {
    if (msg.version !== PROTOCOL_VERSION) {
      sendError(ws, 'version', `Server speaks protocol v${PROTOCOL_VERSION}, client sent v${msg.version}. Please reload the page.`);
      return;
    }
    const token = typeof msg.token === 'string' ? msg.token.slice(0, 128) : '';
    if (token.length < 8) {
      sendError(ws, 'bad_token', 'hello needs a token of at least 8 characters');
      return;
    }
    if (ws.peer) {
      if (ws.peer.token === token) send(ws, { t: 'welcome', peerId: ws.peer.peerId });
      else sendError(ws, 'bad_hello', 'This connection already said hello with another token');
      return;
    }

    let peer = peersByToken.get(token);
    if (!peer) {
      peer = { peerId: newPeerId(), token, ws: null, name: 'Player', roomCode: null, listUntil: 0, lastSeen: Date.now() };
      peersByToken.set(token, peer);
      peersById.set(peer.peerId, peer);
    } else if (peer.ws && peer.ws !== ws) {
      // Same browser opened a new connection (e.g. reload). Retire the old socket now.
      const old = peer.ws;
      detachFromRoom(peer, 'disconnect');
      peer.ws = null;
      old.peer = null; // its close event will be ignored
      old.terminate();
      say(`peer ${peer.peerId} replaced an older connection`);
    }
    peer.ws = ws;
    peer.lastSeen = Date.now();
    ws.peer = peer;
    send(ws, { t: 'welcome', peerId: peer.peerId });
  }

  /** @param {Peer} peer */
  function handleCreate(peer, msg) {
    if (peer.roomCode) detachFromRoom(peer, 'leave');
    peer.name = cleanString(msg.name, MAX_NAME_LEN, 'Host');
    const pw = typeof msg.password === 'string' ? msg.password.slice(0, MAX_PASSWORD_LEN) : '';
    /** @type {Room} */
    const room = {
      code: newRoomCode(),
      name: cleanString(msg.roomName, MAX_ROOM_NAME_LEN, `${peer.name}'s room`),
      hostToken: peer.token,
      hostName: peer.name,
      maxPlayers: clampPlayers(msg.maxPlayers),
      password: pw ? pw : null,
      started: false,
      mode: cleanMode(msg.mode),
      version: PROTOCOL_VERSION,
      members: new Map(),
      banned: new Set(),
      closeTimer: null,
    };
    rooms.set(room.code, room);
    peer.roomCode = room.code;
    sendTo(peer, { t: 'created', room: roomInfo(room) });
    say(`room ${room.code} created by ${peer.peerId} (max ${room.maxPlayers}${room.password ? ', password' : ''})`);
    roomsChanged();
  }

  /** @param {Peer} peer */
  function handleJoin(peer, msg) {
    const code = typeof msg.code === 'string' ? msg.code.trim().toUpperCase() : '';
    const room = rooms.get(code);
    if (!room) return sendError(peer.ws, 'not_found', 'No room with that code');

    // --- Host reclaiming its own room (e.g. after a reload) ---
    if (room.hostToken === peer.token) {
      if (peer.roomCode && peer.roomCode !== code) detachFromRoom(peer, 'leave');
      if (room.closeTimer) clearTimeout(room.closeTimer);
      room.closeTimer = null;
      const wasAway = peer.roomCode !== code;
      peer.roomCode = code;
      sendTo(peer, { t: 'created', room: roomInfo(room) });
      for (const p of activeMembers(room)) {
        if (wasAway) sendTo(p, { t: 'hostBack' });
        sendTo(peer, { t: 'peerJoined', peerId: p.peerId, name: room.members.get(p.token) ?? p.name, rejoin: true });
      }
      say(`room ${code}: host ${peer.peerId} reclaimed the room`);
      roomsChanged();
      return;
    }

    if (room.banned.has(peer.token)) return sendError(peer.ws, 'kicked', 'You were removed from this room');

    const isMember = room.members.has(peer.token);
    if (!isMember) {
      if (room.password && !passwordMatches(room.password, msg.password)) {
        return sendError(peer.ws, 'bad_password', 'Wrong password');
      }
      if (room.started) return sendError(peer.ws, 'started', 'That game has already started');
    }
    const alreadyActive = isActiveIn(peer, room);
    if (!alreadyActive) {
      const used = 1 + activeMembers(room).length; // the host's seat is always reserved
      if (used >= room.maxPlayers) return sendError(peer.ws, 'full', 'That room is full');
    }

    if (peer.roomCode && peer.roomCode !== code) detachFromRoom(peer, 'leave');
    peer.name = cleanString(msg.name, MAX_NAME_LEN, isMember ? room.members.get(peer.token) : 'Player');
    room.members.set(peer.token, peer.name);
    peer.roomCode = code;

    sendTo(peer, { t: 'joined', room: roomInfo(room), hostPeerId: hostOf(room)?.peerId ?? '' });
    if (!hostOnline(room)) {
      // Host is away; tell the newcomer so their UI can show "waiting for host".
      sendTo(peer, { t: 'hostLeft', graceSeconds: hostGraceSeconds });
    } else {
      sendTo(hostOf(room), { t: 'peerJoined', peerId: peer.peerId, name: peer.name, rejoin: isMember });
    }
    say(`room ${code}: ${peer.peerId} ${isMember ? 'rejoined' : 'joined'}`);
    roomsChanged();
  }

  /** Returns the room if `peer` is its active host, otherwise replies with an error. */
  function requireHost(peer) {
    const room = peer.roomCode ? rooms.get(peer.roomCode) : null;
    if (!room || room.hostToken !== peer.token) {
      sendError(peer.ws, 'not_host', 'Only the host can do that');
      return null;
    }
    return room;
  }

  /** @param {Peer} peer */
  function handleUpdateRoom(peer, msg) {
    const room = requireHost(peer);
    if (!room) return;
    const info = msg.info && typeof msg.info === 'object' ? msg.info : {};
    if (info.name !== undefined) room.name = cleanString(info.name, MAX_ROOM_NAME_LEN, room.name);
    if (info.maxPlayers !== undefined) room.maxPlayers = clampPlayers(info.maxPlayers);
    if (info.started !== undefined) room.started = !!info.started;
    if (info.mode !== undefined) room.mode = cleanMode(info.mode);
    roomsChanged();
  }

  /** @param {Peer} peer */
  function handleKick(peer, msg) {
    const room = requireHost(peer);
    if (!room) return;
    const target = peersById.get(msg.peerId);
    if (!target || !room.members.has(target.token)) return sendError(peer.ws, 'no_peer', 'No such player in this room');
    room.members.delete(target.token);
    room.banned.add(target.token);
    if (target.roomCode === room.code) {
      target.roomCode = null;
      sendTo(target, { t: 'kicked' });
    }
    sendTo(peer, { t: 'peerLeft', peerId: target.peerId });
    say(`room ${room.code}: ${target.peerId} kicked`);
    roomsChanged();
  }

  /** @param {Peer} peer */
  function handleToHost(peer, msg) {
    const room = peer.roomCode ? rooms.get(peer.roomCode) : null;
    if (!room) return sendError(peer.ws, 'no_room', 'You are not in a room');
    if (room.hostToken === peer.token) return sendError(peer.ws, 'is_host', 'You are the host');
    const host = hostOf(room);
    if (!isActiveIn(host, room)) return sendError(peer.ws, 'host_away', 'The host is not connected right now');
    sendTo(host, { t: 'fromPeer', peerId: peer.peerId, data: msg.data });
  }

  /** @param {Peer} peer */
  function handleToPeer(peer, msg) {
    const room = requireHost(peer);
    if (!room) return;
    const target = peersById.get(msg.peerId);
    if (!target || !room.members.has(target.token) || !isActiveIn(target, room)) {
      return sendError(peer.ws, 'no_peer', 'That player is not connected');
    }
    sendTo(target, { t: 'fromHost', data: msg.data });
  }

  /** @param {Peer} peer */
  function handleBroadcast(peer, msg) {
    const room = requireHost(peer);
    if (!room) return;
    const out = JSON.stringify({ t: 'fromHost', data: msg.data }); // serialize once
    for (const p of activeMembers(room)) if (p.ws.readyState === p.ws.OPEN) p.ws.send(out);
  }

  /** Route one parsed message. */
  function handleMessage(ws, msg) {
    if (msg.t === 'ping') return send(ws, { t: 'pong' });
    if (msg.t === 'hello') return handleHello(ws, msg);

    const peer = ws.peer;
    if (!peer) return sendError(ws, 'no_hello', "Send 'hello' first");
    peer.lastSeen = Date.now();

    switch (msg.t) {
      case 'list':
        peer.listUntil = Date.now() + LIST_SUBSCRIPTION_MS;
        return sendTo(peer, { t: 'rooms', rooms: publicRooms() });
      case 'create':
        return handleCreate(peer, msg);
      case 'join':
        return handleJoin(peer, msg);
      case 'leave':
        return detachFromRoom(peer, 'leave');
      case 'updateRoom':
        return handleUpdateRoom(peer, msg);
      case 'kick':
        return handleKick(peer, msg);
      case 'toHost':
        return handleToHost(peer, msg);
      case 'toPeer':
        return handleToPeer(peer, msg);
      case 'broadcast':
        return handleBroadcast(peer, msg);
      default:
        return sendError(ws, 'unknown', `Unknown message type '${String(msg.t)}'`);
    }
  }

  // ---------------------------------------------------------------------------
  // HTTP: health + static files
  // ---------------------------------------------------------------------------

  async function serveStatic(req, res) {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { Allow: 'GET, HEAD' }).end();
      return;
    }
    let urlPath;
    try {
      urlPath = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    } catch {
      res.writeHead(400).end('Bad request');
      return;
    }
    // Resolve inside staticDir only (blocks ../ path traversal and NUL tricks).
    const filePath = path.resolve(staticDir, '.' + path.posix.normalize('/' + urlPath));
    if (urlPath.includes('\0') || (filePath !== staticDir && !filePath.startsWith(staticDir + path.sep))) {
      res.writeHead(403).end('Forbidden');
      return;
    }

    let target = filePath;
    let stat = await fs.promises.stat(target).catch(() => null);
    if (stat?.isDirectory()) {
      target = path.join(target, 'index.html');
      stat = await fs.promises.stat(target).catch(() => null);
    }
    if (!stat?.isFile()) {
      // Missing asset files are real 404s; everything else falls back to the SPA.
      if (path.extname(urlPath) && !urlPath.endsWith('.html')) {
        res.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found');
        return;
      }
      target = path.join(staticDir, 'index.html');
      stat = await fs.promises.stat(target).catch(() => null);
      if (!stat?.isFile()) {
        res.writeHead(404, { 'Content-Type': 'text/plain' }).end('App not built yet. Run "npm run build" in app/.');
        return;
      }
    }

    const ext = path.extname(target).toLowerCase();
    const headers = {
      'Content-Type': MIME[ext] ?? 'application/octet-stream',
      'Content-Length': stat.size,
      'X-Content-Type-Options': 'nosniff',
    };
    if (ext === '.html') headers['Cache-Control'] = 'no-cache';
    else if (urlPath.startsWith('/assets/')) headers['Cache-Control'] = 'public, max-age=31536000, immutable';
    else headers['Cache-Control'] = 'public, max-age=3600';

    res.writeHead(200, headers);
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(target)
      .on('error', () => res.destroy())
      .pipe(res);
  }

  const httpServer = http.createServer((req, res) => {
    if (req.url === '/health' || req.url?.startsWith('/health?')) {
      let online = 0;
      for (const p of peersByToken.values()) if (p.ws) online++;
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ ok: true, rooms: rooms.size, peers: online }));
      return;
    }
    serveStatic(req, res).catch((err) => {
      say('static error', err?.message);
      if (!res.headersSent) res.writeHead(500).end('Server error');
    });
  });

  // ---------------------------------------------------------------------------
  // WebSocket
  // ---------------------------------------------------------------------------

  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_MESSAGE_BYTES });

  httpServer.on('upgrade', (req, socket, head) => {
    const pathname = new URL(req.url ?? '/', 'http://x').pathname;
    if (pathname !== '/ws') {
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
  });

  wss.on('connection', (/** @type {any} */ ws, req) => {
    ws.isAlive = true;
    ws.peer = null;
    ws.tokens = RATE_BURST;
    ws.lastRefill = Date.now();
    ws.rateWarned = 0;
    ws.on('pong', () => (ws.isAlive = true));

    ws.on('message', (raw, isBinary) => {
      // Simple token-bucket rate limit per connection.
      const now = Date.now();
      ws.tokens = Math.min(RATE_BURST, ws.tokens + ((now - ws.lastRefill) / 1000) * RATE_PER_SEC);
      ws.lastRefill = now;
      if (ws.tokens < 1) {
        if (now - ws.rateWarned > 1000) {
          ws.rateWarned = now;
          sendError(ws, 'rate_limited', 'Too many messages, slow down');
        }
        return;
      }
      ws.tokens -= 1;

      if (isBinary) return sendError(ws, 'bad_message', 'Only JSON text frames are accepted');
      let msg;
      try {
        msg = JSON.parse(raw.toString('utf8'));
      } catch {
        return sendError(ws, 'bad_message', 'Invalid JSON');
      }
      if (!msg || typeof msg !== 'object' || typeof msg.t !== 'string') {
        return sendError(ws, 'bad_message', "Message needs a string 't' field");
      }
      try {
        handleMessage(ws, msg);
      } catch (err) {
        say('handler error', err?.stack ?? err);
        sendError(ws, 'server_error', 'Something went wrong on the server');
      }
    });

    ws.on('close', () => {
      const peer = ws.peer;
      if (!peer || peer.ws !== ws) return; // never said hello, or was replaced
      detachFromRoom(peer, 'disconnect');
      peer.ws = null;
      peer.lastSeen = Date.now();
    });

    ws.on('error', () => {}); // 'close' follows; avoid crashing on socket errors
  });

  // Heartbeat: ping every socket; terminate ones that didn't answer the last ping.
  const heartbeat = setInterval(() => {
    for (const ws of /** @type {Set<any>} */ (wss.clients)) {
      if (!ws.isAlive) {
        ws.terminate();
        continue;
      }
      ws.isAlive = false;
      ws.ping();
    }
  }, HEARTBEAT_MS);

  // Housekeeping: forget long-offline peers that are not part of any room.
  const sweeper = setInterval(() => {
    const inRooms = new Set();
    for (const r of rooms.values()) {
      inRooms.add(r.hostToken);
      for (const t of r.members.keys()) inRooms.add(t);
    }
    const cutoff = Date.now() - PEER_FORGET_MS;
    for (const [token, p] of peersByToken) {
      if (!p.ws && p.lastSeen < cutoff && !inRooms.has(token)) {
        peersByToken.delete(token);
        peersById.delete(p.peerId);
      }
    }
  }, 60_000);
  sweeper.unref();

  return new Promise((resolve, reject) => {
    httpServer.once('error', reject);
    httpServer.listen(port, () => {
      const actualPort = /** @type {import('node:net').AddressInfo} */ (httpServer.address()).port;
      say(`Klepto server listening on http://localhost:${actualPort}  (static: ${staticDir}, ws: /ws)`);
      resolve({
        port: actualPort,
        httpServer,
        close: () =>
          new Promise((done) => {
            clearInterval(heartbeat);
            clearInterval(sweeper);
            if (listTimer) clearTimeout(listTimer);
            for (const r of rooms.values()) if (r.closeTimer) clearTimeout(r.closeTimer);
            for (const ws of wss.clients) ws.terminate();
            wss.close();
            httpServer.close(() => done());
            httpServer.closeAllConnections(); // drop idle keep-alive HTTP sockets too
          }),
      });
    });
  });
}

// ---- Run directly: `node server.js` -----------------------------------------
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const srv = await startServer({
    port: Number(process.env.PORT) || 8080,
    staticDir: process.env.STATIC_DIR || undefined,
    hostGraceSeconds: Number(process.env.HOST_GRACE_SECONDS) || 120,
  });
  const shutdown = (sig) => {
    log(`${sig} received, shutting down`);
    srv.close().then(() => process.exit(0));
    setTimeout(() => process.exit(0), 3000).unref();
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}
