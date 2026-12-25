import type { Logger } from "@decaf-ts/logging";

/**
 * @description Ambient task logging context propagated across asynchronous execution.
 * @summary Carries the task- or step-scoped {@link Logger} that handlers should log through, plus an optional `flush` callback that drains buffered task logs to task persistence. The context is stored in a Node `AsyncLocalStorage` obtained through `process.getBuiltinModule("node:async_hooks")` and cached on `globalThis` under the global symbol `@decaf-ts/core.task-log-context`; runtimes without `AsyncLocalStorage` fall back to invoking callbacks without propagation.
 * @interface TaskLogContext
 * @property {Logger} logger - The task- or step-scoped logger for the active execution.
 * @property {function(): Promise<void> | void} [flush] - Optional callback that flushes buffered task logs.
 * @memberOf module:core
 */
export interface TaskLogContext {
  logger: Logger;
  flush?: () => Promise<void> | void;
}

interface TaskLogContextStore {
  logger: Logger;
  flush?: () => Promise<void> | void;
}

interface AsyncLocalStorageLike<T> {
  getStore(): T | undefined;
  run<R>(store: T, callback: () => R): R;
}

type AsyncLocalStorageConstructor = new <T>() => AsyncLocalStorageLike<T>;

const CONTEXT_STORAGE_KEY = Symbol.for("@decaf-ts/core.task-log-context");

type GlobalWithProcess = typeof globalThis & {
  process?: {
    getBuiltinModule?: (id: string) => unknown;
  };
};

function resolveStorage(): AsyncLocalStorageLike<TaskLogContextStore> | undefined {
  const holder = globalThis as unknown as Record<PropertyKey, unknown>;
  const existing = holder[CONTEXT_STORAGE_KEY];
  if (existing !== undefined) {
    return (existing as AsyncLocalStorageLike<TaskLogContextStore> | null) ??
      undefined;
  }
  let storage: AsyncLocalStorageLike<TaskLogContextStore> | undefined;
  try {
    const proc = (globalThis as GlobalWithProcess).process;
    const mod = proc?.getBuiltinModule?.("node:async_hooks") as
      | { AsyncLocalStorage?: AsyncLocalStorageConstructor }
      | undefined;
    if (mod?.AsyncLocalStorage) {
      storage = new mod.AsyncLocalStorage<TaskLogContextStore>();
    }
  } catch {
    storage = undefined;
  }
  holder[CONTEXT_STORAGE_KEY] = storage ?? null;
  return storage;
}

/**
 * @description Reads the ambient task log context for the current asynchronous execution.
 * @summary Returns the `{ logger, flush }` context installed by {@link runWithTaskLogContext} on the current asynchronous call chain, or `undefined` when no context is active or the runtime lacks `AsyncLocalStorage`. The returned object is a shallow copy, so mutating it does not alter the stored context.
 * @returns {TaskLogContext | undefined} The active task log context, or `undefined` when none is available.
 * @function currentTaskLogContext
 * @memberOf module:core
 */
export function currentTaskLogContext(): TaskLogContext | undefined {
  const store = resolveStorage()?.getStore();
  if (!store) return undefined;
  const context: TaskLogContext = { logger: store.logger };
  if (store.flush) context.flush = store.flush;
  return context;
}

/**
 * @description Runs a callback with an ambient task log context bound to its asynchronous call chain.
 * @summary When `AsyncLocalStorage` is available (loaded lazily from `node:async_hooks` via `process.getBuiltinModule`), executes `callback` inside `storage.run` with `{ logger, flush }` bound so nested asynchronous work and {@link TaskHandler} loggers resolve to this task/step logger. In environments without `AsyncLocalStorage` the callback still runs once, but the context is not propagated. The store is cached under the global symbol `@decaf-ts/core.task-log-context` so separate copies of the package share it.
 * @template T - The callback's return type.
 * @param {TaskLogContext} context - The logger and optional flush callback to expose during the callback.
 * @param {function(): T} callback - The work to execute under the ambient context.
 * @returns {T} The callback's return value.
 * @function runWithTaskLogContext
 * @memberOf module:core
 */
export function runWithTaskLogContext<T>(
  context: TaskLogContext,
  callback: () => T
): T {
  const storage = resolveStorage();
  if (!storage) return callback();
  return storage.run(
    { logger: context.logger, flush: context.flush },
    callback
  );
}
