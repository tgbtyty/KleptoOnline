/**
 * WebSocket connection to the relay server, with automatic reconnect.
 * One connection per browser tab.
 */
import { PROTOCOL_VERSION, type ClientMsg, type ServerMsg } from './protocol';

type Listener = (m: ServerMsg) => void;

function getToken(): string {
  // per-tab identity so two tabs on one machine are two players (handy for testing)
  let t = sessionStorage.getItem('kk.token');
  if (!t) {
    t = crypto.randomUUID?.() ?? Math.random().toString(36).slice(2) + Date.now().toString(36);
    sessionStorage.setItem('kk.token', t);
  }
  return t;
}

export type ConnStatus = 'connecting' | 'open' | 'closed';

export class Connection {
  ws: WebSocket | null = null;
  peerId: string | null = null;
  status: ConnStatus = 'closed';
  private listeners = new Set<Listener>();
  private statusListeners = new Set<(s: ConnStatus) => void>();
  private queue: ClientMsg[] = [];
  private retry = 0;
  private pingTimer: number | undefined;
  readonly token = getToken();

  constructor(private url = defaultUrl()) {}

  connect() {
    if (this.ws && this.status !== 'closed') return;
    this.setStatus('connecting');
    const ws = new WebSocket(this.url);
    this.ws = ws;
    ws.onopen = () => {
      this.retry = 0;
      ws.send(JSON.stringify({ t: 'hello', version: PROTOCOL_VERSION, token: this.token } satisfies ClientMsg));
    };
    ws.onmessage = (ev) => {
      let m: ServerMsg;
      try {
        m = JSON.parse(String(ev.data));
      } catch {
        return;
      }
      if (m.t === 'welcome') {
        this.peerId = m.peerId;
        this.setStatus('open');
        const q = this.queue;
        this.queue = [];
        q.forEach((x) => this.send(x));
        clearInterval(this.pingTimer);
        this.pingTimer = window.setInterval(() => this.send({ t: 'ping' }), 20000);
      }
      this.listeners.forEach((l) => l(m));
    };
    ws.onclose = () => {
      clearInterval(this.pingTimer);
      this.ws = null;
      this.setStatus('closed');
      const delay = Math.min(10000, 500 * 2 ** this.retry++);
      setTimeout(() => this.connect(), delay);
    };
  }

  send(m: ClientMsg) {
    if (this.status === 'open' && this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(m));
    else if (m.t !== 'ping') this.queue.push(m);
  }

  on(l: Listener): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }
  onStatus(l: (s: ConnStatus) => void): () => void {
    this.statusListeners.add(l);
    return () => this.statusListeners.delete(l);
  }
  private setStatus(s: ConnStatus) {
    this.status = s;
    this.statusListeners.forEach((l) => l(s));
  }
}

function defaultUrl(): string {
  const env = import.meta.env.VITE_RELAY_URL as string | undefined;
  if (env) return env;
  return `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;
}

export const connection = new Connection();
