import { AsyncLocalStorage } from 'node:async_hooks';

// Each tool invocation owns its signal. Multiple provider calls may share a process.
const executions = new AsyncLocalStorage();

export function withSignal(signal, fn) {
  signal.throwIfAborted();
  return executions.run(signal, async () => {
    const value = await fn();
    // Fan-out providers return partial results on individual failures, never on cancellation.
    signal.throwIfAborted();
    return value;
  });
}

export function controllerFor(milliseconds = 9000) {
  const outer = executions.getStore();
  outer?.throwIfAborted();
  const timeout = AbortSignal.timeout(milliseconds);
  return outer ? AbortSignal.any([outer, timeout]) : timeout;
}
