// Runs the letter finder off the main thread, so the page stays responsive on a phone.
import { liftLetters, type LiftResult } from '../core/lift';

interface Job {
  width: number;
  height: number;
  data: Uint8ClampedArray;
  lines: string[];
}

const scope = self as unknown as {
  onmessage: ((e: MessageEvent<Job>) => void) | null;
  postMessage(message: { ok: true; result: LiftResult } | { ok: false; message: string }): void;
};

scope.onmessage = (e) => {
  try {
    const { width, height, data, lines } = e.data;
    scope.postMessage({ ok: true, result: liftLetters({ width, height, data }, lines) });
  } catch (err) {
    scope.postMessage({ ok: false, message: (err as Error).message });
  }
};
