import { getCore } from './core';

/**
 * Lookahead clock ("A Tale of Two Clocks"): a Web Worker ticks every 20 ms (workers are not
 * throttled like main-thread timers), and each engine schedules audio events that fall inside
 * the next LOOKAHEAD seconds of AudioContext time.
 */

export const LOOKAHEAD = 0.15;

type TickFn = (now: number) => void;

const subscribers = new Set<TickFn>();
let worker: Worker | null = null;
let fallback: number | null = null;

const WORKER_SRC = `let id=null;onmessage=(e)=>{if(e.data==='start'){if(id)clearInterval(id);id=setInterval(()=>postMessage(0),20);}else{clearInterval(id);id=null;}};`;

function tick(): void {
  const core = getCore();
  if (!core) return;
  const now = core.ctx.currentTime;
  for (const fn of subscribers) {
    try {
      fn(now);
    } catch (err) {
      console.error('[clock] subscriber failed', err);
    }
  }
}

export function startClock(): void {
  if (worker || fallback !== null) return;
  try {
    const url = URL.createObjectURL(new Blob([WORKER_SRC], { type: 'text/javascript' }));
    worker = new Worker(url);
    worker.onmessage = tick;
    worker.postMessage('start');
  } catch {
    fallback = window.setInterval(tick, 20);
  }
}

export function onTick(fn: TickFn): () => void {
  subscribers.add(fn);
  return () => subscribers.delete(fn);
}
