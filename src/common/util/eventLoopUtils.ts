/**
 * The event loop: running code in a later task.
 *
 * A task runs to its end together with the microtasks it queued: promise continuations, and React's synchronous render
 * of a store update. Code that must run past all of that (to time a render, to let the page paint in between) needs a
 * later task.
 *
 * Platform: a message on a private channel. A timer would not do: nested timers are clamped to 4 ms, and a hidden tab
 * throttles them, down to one per second. A platform with a way of its own (scheduler.postTask, where browsers have it)
 * goes in this file, behind the same function.
 */

const _queue: (() => void)[] = [];
let _channel: MessageChannel | null = null; // both ports stay referenced: the receiving one must not depend on a collector's reading of the spec

/**
 * Runs `callback` in a later task of the event loop: after the current task and all of its microtasks.
 *
 * - one task per callback, in the order of the calls
 * - callable from anywhere, a callback included: that one runs after those already waiting
 * - a callback that throws is reported as an uncaught error, and the others still run
 * - not cancellable: guard in the callback
 */
export function runAfterThisTask(callback: () => void): void {
  if (!_channel) {
    _channel = new MessageChannel();
    _channel.port1.onmessage = () => _queue.shift()?.(); // one message, one callback: taken off the queue before it runs
    (_channel.port1 as { unref?: () => void }).unref?.(); // Node.js runs this in tests only: a listening port must not keep the process alive
  }
  _queue.push(callback);
  _channel.port2.postMessage(null);
}
