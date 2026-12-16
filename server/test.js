// Automated smoke test for the relay server. Run with: npm test
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { WebSocket } from 'ws';
import { startServer, PROTOCOL_VERSION } from './server.js';

// Start once, on a random free port, with a 1-second host grace period.
const srv = await startServer({ port: 0, staticDir: './__no_such_dir__', hostGraceSeconds: 1, quiet: true });
const url = `ws://127.0.0.1:${srv.port}/ws`;

after(async () => {
  await srv.close();
});

/** Minimal test client: queues incoming messages and lets you await one by predicate. */
async function client(token) {
  const ws = new WebSocket(url);
  const inbox = [];
  const waiters = [];
  ws.on('message', (raw) => {
    const msg = JSON.parse(raw.toString());
    const i = waiters.findIndex((w) => w.pred(msg));
    if (i >= 0) waiters.splice(i, 1)[0].resolve(msg);
    else inbox.push(msg);
  });
  await new Promise((res, rej) => {
    ws.once('open', res);
    ws.once('error', rej);
  });
  const c = {
    ws,
    send: (m) => ws.send(JSON.stringify(m)),
    /** Wait for the next message matching `t` (and optional extra predicate). */
    next(t, pred = () => true, ms = 2000) {
      const match = (m) => m.t === t && pred(m);
      const i = inbox.findIndex(match);
      if (i >= 0) return Promise.resolve(inbox.splice(i, 1)[0]);
      return new Promise((resolve, reject) => {
        const w = { pred: match, resolve };
        waiters.push(w);
        setTimeout(() => {
          const k = waiters.indexOf(w);
          if (k >= 0) {
            waiters.splice(k, 1);
            reject(new Error(`timeout waiting for '${t}', inbox: ${JSON.stringify(inbox)}`));
          }
        }, ms);
      });
    },
    close: () => ws.close(),
  };
  if (token) {
    c.send({ t: 'hello', version: PROTOCOL_VERSION, token });
    c.peerId = (await c.next('welcome')).peerId;
  }
  return c;
}

test('health endpoint', async () => {
  const res = await fetch(`http://127.0.0.1:${srv.port}/health`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.ok, true);
});

test('static path traversal is blocked', async () => {
  const res = await fetch(`http://127.0.0.1:${srv.port}/%2e%2e/%2e%2e/package.json`);
  assert.notEqual(res.status, 200);
});

test('version mismatch is rejected', async () => {
  const c = await client();
  c.send({ t: 'hello', version: 999, token: 'tok-version-xx' });
  const err = await c.next('error');
  assert.equal(err.code, 'version');
  c.close();
});

test('ping -> pong, and stable peerId per token', async () => {
  const a = await client('tok-stable-1');
  a.send({ t: 'ping' });
  await a.next('pong');
  a.close();
  const b = await client('tok-stable-1');
  assert.equal(b.peerId, a.peerId);
  b.close();
});

test('create, list, join, relay, password, host-only, host reclaim', async () => {
  const host = await client('tok-host-aaaa');
  const p1 = await client('tok-peer-1111');

  // Create a password-protected room
  host.send({ t: 'create', name: 'Hosty', roomName: 'Cat Burglars', maxPlayers: 99, password: 'meow' });
  const { room } = await host.next('created');
  assert.match(room.code, /^[A-HJ-NP-Z]{5}$/);
  assert.equal(room.maxPlayers, 8); // clamped
  assert.equal(room.hasPassword, true);
  assert.equal(room.players, 1);
  assert.equal('password' in room, false);

  // List
  p1.send({ t: 'list' });
  const { rooms } = await p1.next('rooms');
  const listed = rooms.find((r) => r.code === room.code);
  assert.ok(listed);
  assert.equal(listed.hasPassword, true);
  assert.equal(JSON.stringify(rooms).includes('meow'), false);

  // Wrong password
  p1.send({ t: 'join', code: room.code, name: 'Paws', password: 'woof' });
  assert.equal((await p1.next('error')).code, 'bad_password');

  // Unknown room
  p1.send({ t: 'join', code: 'ZZZZZ', name: 'Paws' });
  assert.equal((await p1.next('error')).code, 'not_found');

  // Correct password
  p1.send({ t: 'join', code: room.code.toLowerCase(), name: 'Paws', password: 'meow' });
  const joined = await p1.next('joined');
  assert.equal(joined.hostPeerId, host.peerId);
  assert.equal(joined.room.players, 2);
  const pj = await host.next('peerJoined');
  assert.deepEqual(pj, { t: 'peerJoined', peerId: p1.peerId, name: 'Paws', rejoin: false });

  // Subscribed lister gets a pushed update
  const pushed = await p1.next('rooms', (m) => m.rooms.some((r) => r.code === room.code && r.players === 2));
  assert.ok(pushed);

  // Relay: peer -> host
  p1.send({ t: 'toHost', data: { intent: 'steal', card: 3 } });
  const fp = await host.next('fromPeer');
  assert.deepEqual(fp, { t: 'fromPeer', peerId: p1.peerId, data: { intent: 'steal', card: 3 } });

  // Relay: host -> one peer, host -> broadcast
  host.send({ t: 'toPeer', peerId: p1.peerId, data: { view: 1 } });
  assert.deepEqual((await p1.next('fromHost')).data, { view: 1 });
  host.send({ t: 'broadcast', data: { view: 2 } });
  assert.deepEqual((await p1.next('fromHost')).data, { view: 2 });

  // Host-only enforcement
  p1.send({ t: 'broadcast', data: 'evil' });
  assert.equal((await p1.next('error')).code, 'not_host');
  p1.send({ t: 'toPeer', peerId: host.peerId, data: 'evil' });
  assert.equal((await p1.next('error')).code, 'not_host');
  p1.send({ t: 'updateRoom', info: { started: true } });
  assert.equal((await p1.next('error')).code, 'not_host');
  p1.send({ t: 'kick', peerId: host.peerId });
  assert.equal((await p1.next('error')).code, 'not_host');

  // Start the game; a stranger can no longer join
  host.send({ t: 'updateRoom', info: { started: true } });
  const stranger = await client('tok-stranger-9');
  stranger.send({ t: 'join', code: room.code, name: 'Stray', password: 'meow' });
  assert.equal((await stranger.next('error')).code, 'started');

  // Peer drops and rejoins during the started game
  p1.close();
  assert.equal((await host.next('peerLeft')).peerId, p1.peerId);
  const p1b = await client('tok-peer-1111');
  assert.equal(p1b.peerId, p1.peerId);
  p1b.send({ t: 'join', code: room.code, name: 'Paws' }); // no password needed for a member
  await p1b.next('joined');
  assert.deepEqual(await host.next('peerJoined'), { t: 'peerJoined', peerId: p1.peerId, name: 'Paws', rejoin: true });

  // Host drops -> peers get hostLeft; host reclaims with join
  host.close();
  const hl = await p1b.next('hostLeft');
  assert.equal(hl.graceSeconds, 1);
  p1b.send({ t: 'toHost', data: 'anyone?' });
  assert.equal((await p1b.next('error')).code, 'host_away');

  const host2 = await client('tok-host-aaaa');
  assert.equal(host2.peerId, host.peerId);
  host2.send({ t: 'join', code: room.code, name: 'Hosty' });
  const re = await host2.next('created');
  assert.equal(re.room.code, room.code);
  assert.equal(re.room.started, true);
  await p1b.next('hostBack');
  assert.deepEqual(await host2.next('peerJoined'), { t: 'peerJoined', peerId: p1.peerId, name: 'Paws', rejoin: true });

  // Relay still works after reclaim
  p1b.send({ t: 'toHost', data: 'back!' });
  assert.equal((await host2.next('fromPeer')).data, 'back!');

  // Kick
  host2.send({ t: 'kick', peerId: p1.peerId });
  await p1b.next('kicked');
  assert.equal((await host2.next('peerLeft')).peerId, p1.peerId);
  p1b.send({ t: 'join', code: room.code, name: 'Paws' });
  assert.equal((await p1b.next('error')).code, 'kicked');

  host2.close();
  p1b.close();
  stranger.close();
});

test('room closes when host grace expires', async () => {
  const host = await client('tok-host-bbbb');
  const p = await client('tok-peer-2222');
  host.send({ t: 'create', name: 'H', roomName: 'Short', maxPlayers: 2 });
  const { room } = await host.next('created');
  p.send({ t: 'join', code: room.code, name: 'P' });
  await p.next('joined');

  // Full room
  const third = await client('tok-peer-3333');
  third.send({ t: 'join', code: room.code, name: 'T' });
  assert.equal((await third.next('error')).code, 'full');

  host.close();
  await p.next('hostLeft');
  const closed = await p.next('roomClosed', () => true, 3000);
  assert.ok(closed.reason);
  p.send({ t: 'join', code: room.code, name: 'P' });
  assert.equal((await p.next('error')).code, 'not_found');
  p.close();
  third.close();
});

test('messages before hello and oversize messages are refused', async () => {
  const c = await client();
  c.send({ t: 'list' });
  assert.equal((await c.next('error')).code, 'no_hello');
  const closed = new Promise((res) => c.ws.once('close', (code) => res(code)));
  c.ws.send('x'.repeat(300 * 1024));
  assert.equal(await closed, 1009);
});

test('rate limit kicks in', async () => {
  const c = await client('tok-rate-xxxx');
  for (let i = 0; i < 200; i++) c.send({ t: 'ping' });
  assert.equal((await c.next('error')).code, 'rate_limited');
  c.close();
});
