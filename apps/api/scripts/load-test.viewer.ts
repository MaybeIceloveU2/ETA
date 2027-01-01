/**
 * One worker thread of pretend passengers for scripts/load-test.ts. Each opens its own Socket.IO
 * connection to /live, like a phone with the map open, and counts how late the test vehicles'
 * updates arrive. Running viewers in workers keeps the load generator from becoming the bottleneck.
 */
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { parentPort, workerData } from 'node:worker_threads';
import { io, type Socket } from 'socket.io-client';
import { newDelayCounts, recordDelay } from './load-test.logic.js';

export interface ViewerSetup {
  apiUrl: string;
  viewers: number;
  rampMs: number;
  vehicleIds: string[];
}

export type ToViewer = { type: 'window'; start: number; end: number } | { type: 'stop' };

export type FromViewer =
  | { type: 'ready'; connected: number; connectErrors: number }
  | {
      type: 'result';
      serverDelays: Uint32Array;
      sendDelays: Uint32Array;
      received: number;
      dropped: number;
      lagP99Ms: number;
    };

interface Update {
  vehicleId: string;
  recordedAt: string;
  receivedAt: string;
}

const CONNECT_TIMEOUT_MS = 10_000;

const setup = workerData as ViewerSetup;
const port = parentPort!;
const ids = new Set(setup.vehicleIds);
const serverDelays = newDelayCounts();
const sendDelays = newDelayCounts();
const lag = monitorEventLoopDelay({ resolution: 10 });
lag.enable();

let windowStart = Infinity;
let windowEnd = -Infinity;
let received = 0;
let dropped = 0;
let stopping = false;
const sockets: Socket[] = [];

function onUpdate(v: Update) {
  if (!ids.has(v.vehicleId)) return;
  const now = Date.now();
  // The sender puts its send time in recordedAt, so only readings sent inside the window count
  const sentAt = Date.parse(v.recordedAt);
  if (sentAt < windowStart || sentAt >= windowEnd) return;
  received++;
  recordDelay(serverDelays, now - Date.parse(v.receivedAt));
  recordDelay(sendDelays, now - sentAt);
}

function connectOne(): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = io(`${setup.apiUrl}/live`, {
      transports: ['websocket'],
      forceNew: true, // one connection per viewer; without it all sockets share one
      reconnection: false, // a dropped viewer must show up as missing messages, not be hidden
      timeout: CONNECT_TIMEOUT_MS,
    });
    sockets.push(socket);
    socket.on('vehicle:update', onUpdate);
    socket.once('connect', () => resolve(true));
    socket.once('connect_error', () => resolve(false));
    socket.on('disconnect', () => {
      if (!stopping) dropped++;
    });
  });
}

async function start() {
  const attempts: Promise<boolean>[] = [];
  const gapMs = setup.viewers > 0 ? setup.rampMs / setup.viewers : 0;
  for (let i = 0; i < setup.viewers; i++) {
    attempts.push(connectOne());
    await new Promise((r) => setTimeout(r, gapMs));
  }
  const results = await Promise.all(attempts);
  const connected = results.filter(Boolean).length;
  port.postMessage({
    type: 'ready',
    connected,
    connectErrors: results.length - connected,
  } satisfies FromViewer);
}

port.on('message', (msg: ToViewer) => {
  if (msg.type === 'window') {
    windowStart = msg.start;
    windowEnd = msg.end;
    return;
  }
  stopping = true;
  for (const s of sockets) s.close();
  lag.disable();
  const result: FromViewer = {
    type: 'result',
    serverDelays,
    sendDelays,
    received,
    dropped,
    lagP99Ms: lag.percentile(99) / 1e6,
  };
  port.postMessage(result, [serverDelays.buffer as ArrayBuffer, sendDelays.buffer as ArrayBuffer]);
  port.close();
});

void start();
