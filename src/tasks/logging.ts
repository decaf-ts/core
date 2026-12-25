import {
  AnyFunction,
  Logger,
  LoggingConfig,
  LogLevel,
  LogMeta,
  StringLike,
  style,
  StyledString,
} from "@decaf-ts/logging";
import { EventPipe, LogPipe, LogPipeOptions } from "./types";
import { TaskEventModel } from "./models/TaskEventModel";
import { TaskEventType, TaskStatus } from "./constants";
import { TaskLogEntryModel } from "./models/index";

/**
 * @description Buffered task log entry represented as a five-element tuple.
 * @summary Carries the severity level, message, structured metadata, the composite step that produced the entry and the timestamp captured at log time. Position 4 always holds the step (explicitly `undefined` for task-level logs) and position 5 holds the `Date` recorded when the log call was made, so producers and consumers keep a stable index layout.
 * @typedef {Array} TaskLogTuple
 * @memberOf module:core
 */
export type TaskLogTuple = [LogLevel, string, any, number?, Date?];

type TaskLoggerState = {
  history: TaskLogTuple[];
  dropped: number;
  reportedDrops: number;
  flushQueue: Promise<void>;
};

/**
 * @description Construction options for {@link TaskLogger}.
 * @summary Lets child loggers share the mutable buffer, drop counters and flush queue through `state` while overriding task identity and step metadata. When `state` is omitted the logger creates a fresh buffer.
 * @typedef {Object} TaskLoggerOptions
 * @property {Object} [state] - Shared buffer, drop-counter and flush-queue state; omit to allocate fresh state.
 * @property {string} [taskId] - Task identifier associated with the logger and used to derive the correlation id.
 * @property {number} [attempt] - Task attempt counter used to derive the correlation id.
 * @property {number} [step] - Composite step index tagged on buffered entries.
 * @property {string} [correlationId] - Explicit correlation id that overrides the derived `taskId|attempt|step` value.
 * @memberOf module:core
 */
export type TaskLoggerOptions = {
  state?: TaskLoggerState;
  taskId?: string;
  attempt?: number;
  step?: number;
  correlationId?: string;
};

function normalizeMessage(msg: StringLike | Error): string {
  if (msg instanceof Error) return msg.message;
  return typeof msg === "string" ? msg : String(msg);
}

function serializeErrorForLog(error: unknown): Record<string, unknown> {
  if (error instanceof Error) {
    const payload: Record<string, unknown> = {
      name: error.name,
      message: error.message,
    };
    if (error.stack) payload.stack = error.stack;
    const code = (error as { code?: unknown }).code;
    if (code !== undefined) payload.code = code;
    return payload;
  }
  if (error && typeof error === "object") {
    return { ...(error as Record<string, unknown>) };
  }
  return { message: String(error) };
}

function mergeLogMeta(meta: unknown, extras: Record<string, unknown>): any {
  if (meta === undefined || meta === null) return extras;
  if (typeof meta === "object" && !Array.isArray(meta)) {
    return { ...(meta as Record<string, unknown>), ...extras };
  }
  return { value: meta, ...extras };
}

function normalizeErrorArgs(
  msg: StringLike | Error,
  e?: Error | LogMeta,
  meta?: LogMeta
): { message: string; meta?: any } {
  const error = e instanceof Error ? e : msg instanceof Error ? msg : undefined;
  const payloadMeta = e instanceof Error ? meta : e;
  const message = normalizeMessage(msg);
  if (!error) return { message, meta: payloadMeta };
  return {
    message,
    meta: mergeLogMeta(payloadMeta, { error: serializeErrorForLog(error) }),
  };
}

function normalizeVerbosityArgs(
  verbosityOrMeta?: number | LogMeta,
  meta?: LogMeta
): { verbosity?: number; meta?: any } {
  if (typeof verbosityOrMeta === "number") {
    return { verbosity: verbosityOrMeta, meta };
  }
  return { meta: verbosityOrMeta };
}

/**
 * @description Logger decorator that forwards task logs to a wrapped decaf logger while buffering entries for task persistence.
 * @summary Every level method forwards the exact received arguments to the wrapped logger and records a lossless tuple in a bounded buffer. When the buffer overflows `maxBufferSize` it is trimmed to `bufferSize` retained entries and the dropped count is tracked. `error`, `fatal` and `critical` serialize `Error` instances into `meta.error`; `verbose` and `silly` keep the verbosity number in `meta.verbosity`. `flush()` drains the buffer, warns once about truncated entries and serializes writes through the configured {@link LogPipe}. `for()`, `forStep()` and `clear()` return child views that share the same buffer state without mutating the parent.
 * @template LOG - The concrete decaf {@link Logger} type being wrapped.
 * @param {LOG} logger - The underlying decaf logger that receives forwarded log calls.
 * @param {number} [bufferSize=150] - Number of entries retained after a buffer overflow truncation.
 * @param {number} [maxBufferSize=300] - Maximum number of entries retained before a truncation occurs.
 * @param {LogPipe} [pipe] - Default pipe invoked by {@link TaskLogger.flush} with the drained tuples.
 * @param {TaskLoggerOptions} [options={}] - Shared state and task identity/step metadata.
 * @class TaskLogger
 * @implements {Logger}
 * @example
 * ```typescript
 * import { Logging } from "@decaf-ts/logging";
 * import { TaskLogger } from "@decaf-ts/core/tasks";
 *
 * const taskLogger = new TaskLogger(
 *   Logging.get(),
 *   150,
 *   300,
 *   async (entries) => {
 *     console.log(`persisting ${entries.length} entries`);
 *   },
 *   { taskId: "task-1", attempt: 0 }
 * );
 *
 * const stepLogger = taskLogger.forStep(1);
 * stepLogger.info("processing item", { itemId: 42 });
 * await taskLogger.flush();
 * ```
 * @mermaid
 * sequenceDiagram
 *   autonumber
 *   participant Handler
 *   participant TL as TaskLogger
 *   participant Base as WrappedLogger
 *   participant Pipe as LogPipe
 *   Handler->>TL: info(msg, meta)
 *   activate TL
 *   TL->>Base: info(msg, meta)
 *   Base-->>TL: forwarded
 *   TL->>TL: record(level, msg, meta, step, ts)
 *   deactivate TL
 *   Handler->>TL: flush()
 *   activate TL
 *   TL->>TL: drain history and check dropped count
 *   alt pipe configured and entries drained
 *     TL->>Pipe: pipe(entries)
 *     activate Pipe
 *     Pipe-->>TL: resolved or rejected
 *     deactivate Pipe
 *   end
 *   deactivate TL
 */
export class TaskLogger<LOG extends Logger> implements Logger {
  /**
   * @description Shared buffer, drop counters and serialized flush queue.
   * @summary Child loggers created by {@link TaskLogger.spawn} reuse the same state object so a single `flush` drains entries recorded by every view.
   */
  protected state: TaskLoggerState;
  private readonly bufferSize: number;
  private readonly maxBufferSize: number;
  private readonly stepValue?: number;
  private readonly taskIdValue?: string;
  private readonly attemptValue?: number;
  private readonly correlationOverride?: string;

  constructor(
    protected logger: LOG,
    bufferSize: number = 150,
    maxBufferSize: number = 300,
    protected pipe?: LogPipe,
    options: TaskLoggerOptions = {}
  ) {
    this.bufferSize = bufferSize;
    this.maxBufferSize = maxBufferSize;
    this.state = options.state ?? {
      history: [],
      dropped: 0,
      reportedDrops: 0,
      flushQueue: Promise.resolve(),
    };
    this.stepValue = options.step;
    this.taskIdValue = options.taskId;
    this.attemptValue = options.attempt;
    this.correlationOverride = options.correlationId;
  }

  /**
   * @description Returns the task identifier bound to this logger view.
   * @summary The value comes from `options.taskId` at construction (or the parent view for spawned children).
   * @returns {string | undefined} The task id, or `undefined` for an unbound logger.
   */
  get taskId(): string | undefined {
    return this.taskIdValue;
  }

  /**
   * @description Returns the task attempt bound to this logger view.
   * @summary The value comes from `options.attempt` and is used when deriving the correlation id.
   * @returns {number | undefined} The attempt counter, or `undefined` when unset.
   */
  get attempt(): number | undefined {
    return this.attemptValue;
  }

  /**
   * @description Returns the composite step bound to this logger view.
   * @summary Entries recorded through this view are tagged with this step index; child views created by {@link TaskLogger.forStep} override it without mutating the parent.
   * @returns {number | undefined} The step index, or `undefined` for task-level logging.
   */
  get step(): number | undefined {
    return this.stepValue;
  }

  /**
   * @description Returns the correlation id used to group task logs.
   * @summary An explicit `options.correlationId` wins. Otherwise, when a task id is present, the id is built as `taskId|attempt:<attempt>|step:<step>` (the step segment is omitted when unset and the attempt defaults to `0`). Returns `undefined` when no task id and no override exist.
   * @returns {string | undefined} The correlation id, or `undefined` when neither task id nor override is configured.
   */
  get correlationId(): string | undefined {
    if (this.correlationOverride) return this.correlationOverride;
    if (this.taskIdValue === undefined) return undefined;
    const parts = [this.taskIdValue, `attempt:${this.attemptValue ?? 0}`];
    if (this.stepValue !== undefined) parts.push(`step:${this.stepValue}`);
    return parts.join("|");
  }

  /**
   * @description Returns the total number of log entries dropped by this logger state.
   * @summary Counts entries removed by buffer truncation, failed pipe writes and `reportFailure` calls across every view sharing this state.
   * @returns {number} The cumulative dropped-entry count.
   */
  get dropped(): number {
    return this.state.dropped;
  }

  /**
   * @description Creates a child logger view that shares this logger's buffer state.
   * @summary The child wraps `logger` with the same buffer limits and pipe and inherits the parent's task identity, attempt, step and correlation override unless overridden in `options`. Because `state` is shared, flushing either view drains the common buffer.
   * @param {LOG} logger - The wrapped logger for the child view.
   * @param {TaskLoggerOptions} [options={}] - Overrides for task id, attempt, step and correlation id.
   * @returns {TaskLogger<LOG>} A child view sharing the parent state.
   */
  protected spawn(logger: LOG, options: TaskLoggerOptions = {}): TaskLogger<LOG> {
    return new TaskLogger<LOG>(
      logger,
      this.bufferSize,
      this.maxBufferSize,
      this.pipe,
      {
        state: this.state,
        taskId: options.taskId ?? this.taskIdValue,
        attempt: options.attempt ?? this.attemptValue,
        step: "step" in options ? options.step : this.stepValue,
        correlationId: options.correlationId ?? this.correlationOverride,
      }
    );
  }

  /**
   * @description Records a log tuple into the shared buffer for this view's step.
   * @summary Trims the buffer to the configured retained size when appending would exceed `maxBufferSize`, incrementing the dropped counter for removed entries, then appends `[level, msg, meta, step, ts]` using this view's step.
   * @param {LogLevel} level - The severity level of the entry.
   * @param {string} msg - The normalized log message.
   * @param {any} [meta] - Optional structured metadata.
   * @param {Date} [ts=new Date()] - Timestamp captured for the entry.
   * @returns {void}
   */
  protected record(
    level: LogLevel,
    msg: string,
    meta?: any,
    ts: Date = new Date()
  ): void {
    const max = Math.max(1, this.maxBufferSize);
    const keep = Math.max(1, Math.min(this.bufferSize, max));
    if (this.state.history.length + 1 > max) {
      const overflow = this.state.history.length + 1 - keep;
      if (overflow > 0) {
        this.state.history.splice(0, overflow);
        this.state.dropped += overflow;
      }
    }
    this.state.history.push([level, msg, meta, this.stepValue, ts]);
  }

  /**
   * @description Reports a log persistence failure and accounts for the lost entries.
   * @summary Adds `dropped` to the shared dropped counter and logs an error through the wrapped logger with `dropped` and `totalDropped` metadata. When `error` is an `Error` it is forwarded as the error argument; otherwise it is serialized into `meta.error`.
   * @param {unknown} error - The failure that prevented persistence; an `Error` is forwarded as-is, other values are serialized.
   * @param {number} dropped - Number of entries lost by the failed persistence attempt.
   * @param {LogMeta} [meta] - Additional metadata merged into the reported error payload.
   * @returns {void}
   */
  reportFailure(error: unknown, dropped: number, meta?: LogMeta): void {
    this.state.dropped += dropped;
    const payload = mergeLogMeta(meta, {
      dropped,
      totalDropped: this.state.dropped,
      ...(error instanceof Error
        ? {}
        : { error: serializeErrorForLog(error) }),
    });
    if (error instanceof Error) {
      this.logger.error(
        `Failed to persist task logs (${dropped} entries dropped)`,
        error,
        payload
      );
    } else {
      this.logger.error(
        `Failed to persist task logs (${dropped} entries dropped)`,
        payload
      );
    }
  }

  /**
   * @description Appends an explicit log tuple to the shared buffer.
   * @summary Uses the supplied `step` or this view's step (keeping the position-4 step slot explicit even when `undefined`) and the supplied timestamp or `new Date()` for position 5. Truncates the buffer to `bufferSize` retained entries when the append would exceed `maxBufferSize` and accounts for the removed entries in the dropped counter.
   * @param {LogLevel} level - The severity level of the entry.
   * @param {string} string - The log message.
   * @param {any} [meta] - Optional structured metadata.
   * @param {number} [step] - Explicit composite step overriding this view's step.
   * @param {Date} [ts] - Explicit entry timestamp; defaults to the current time.
   * @returns {void}
   */
  push(level: LogLevel, string: string, meta?: any, step?: number, ts?: Date) {
    const entries: TaskLogTuple = [
      level,
      string,
      meta,
      step === undefined ? this.stepValue : step,
      ts ?? new Date(),
    ];
    if (step !== undefined || this.stepValue !== undefined) {
      entries[3] = step ?? this.stepValue;
    }
    const max = Math.max(1, this.maxBufferSize);
    const keep = Math.max(1, Math.min(this.bufferSize, max));
    if (this.state.history.length + 1 > max) {
      const overflow = this.state.history.length + 1 - keep;
      if (overflow > 0) {
        this.state.history.splice(0, overflow);
        this.state.dropped += overflow;
      }
    }
    this.state.history.push(entries);
  }

  /**
   * @description Returns a non-mutating child view whose buffered entries are tagged with `step`.
   * @summary The view shares this logger's buffer and state, so a single flush still persists every step's entries, each attributed to the step that logged it (concurrent composite steps share one task logger).
   * @param {number} step - The composite step index to tag on entries logged through the returned view.
   * @returns {TaskLogger<LOG>} A child view bound to `step` and sharing the parent buffer.
   */
  forStep(step: number): TaskLogger<LOG> {
    return this.spawn(this.logger, { step });
  }

  /**
   * @description Drains the buffered log tuples and optionally pipes them to persistence.
   * @summary Swaps out the shared history and, when entries were dropped since the last report, logs a warning with the incremental and total dropped counts. When a pipe is supplied (or the logger was constructed with one) and entries were drained, the pipe invocation is queued behind earlier flushes so writes stay serialized; if the pipe rejects, the drained entries are added to the dropped counter and an error is logged instead of rethrowing. Without a pipe the drained tuples are returned synchronously as an array.
   * @template PIPE - The {@link LogPipe} type supplied for the drain.
   * @param {PIPE} [pipe] - Optional pipe to invoke with the drained tuples; defaults to the constructor pipe.
   * @returns {Promise<TaskLogTuple[]> | TaskLogTuple[]} A promise resolving after piping when a pipe is configured, otherwise the drained tuples.
   * @mermaid
   * sequenceDiagram
   *   autonumber
   *   participant Caller
   *   participant TL as TaskLogger
   *   participant Pipe as LogPipe
   *   Caller->>TL: flush(pipe?)
   *   activate TL
   *   TL->>TL: swap history and report truncation warning
   *   alt pipe present and entries drained
   *     TL->>TL: chain onto shared flushQueue
   *     TL->>Pipe: pipe(entries)
   *     activate Pipe
   *     alt pipe resolves
   *       Pipe-->>TL: resolved
   *     else pipe rejects
   *       Pipe-->>TL: error
   *       TL->>TL: add dropped count and log error
   *     end
   *     deactivate Pipe
   *     TL-->>Caller: Promise<TaskLogTuple[]>
   *   else no pipe or empty history
   *     TL-->>Caller: TaskLogTuple[]
   *   end
   *   deactivate TL
   */
  flush<PIPE extends LogPipe>(
    pipe?: PIPE
  ): PIPE extends LogPipe ? Promise<TaskLogTuple[]> : TaskLogTuple[] {
    const result = this.state.history;
    this.state.history = [];
    if (this.state.dropped > this.state.reportedDrops) {
      const dropped = this.state.dropped - this.state.reportedDrops;
      this.state.reportedDrops = this.state.dropped;
      this.logger.warn(
        `Task log buffer truncated: dropped ${dropped} entries`,
        { dropped, totalDropped: this.state.dropped }
      );
    }
    const target = pipe ?? this.pipe;
    if (target && result.length) {
      const queued = this.state.flushQueue.then(() => target(result));
      this.state.flushQueue = queued.then(
        () => undefined,
        () => undefined
      );
      return queued.catch((e: unknown) => {
        this.state.dropped += result.length;
        this.state.reportedDrops = this.state.dropped;
        const failureMeta = {
          dropped: result.length,
          totalDropped: this.state.dropped,
        };
        if (e instanceof Error) {
          this.logger.error(
            `Failed to pipe task logs (${result.length} entries dropped)`,
            e,
            failureMeta
          );
        } else {
          this.logger.error(
            `Failed to pipe task logs (${result.length} entries dropped)`,
            failureMeta
          );
        }
      }) as any;
    }
    return result as any;
  }

  /**
   * @description Returns the wrapped logger's root context names.
   * @summary Proxies the `root` property of the underlying decaf logger.
   * @returns {string[]} The root context names of the wrapped logger.
   */
  get root(): string[] {
    return this.logger.root;
  }

  /**
   * @description Records a benchmark entry and forwards it to the wrapped logger.
   * @summary Forwards `msg` and optional `meta` to the wrapped logger's `benchmark`, then buffers a `LogLevel.benchmark` entry.
   * @param {StringLike} msg - The benchmark message.
   * @param {LogMeta} [meta] - Optional structured metadata.
   * @returns {void}
   */
  benchmark(msg: StringLike, meta?: LogMeta): void {
    if (arguments.length > 1) this.logger.benchmark(msg, meta);
    else this.logger.benchmark(msg);
    this.record(LogLevel.benchmark, normalizeMessage(msg), meta);
  }

  /**
   * @description Logs a named action event (delegated to the wrapped logger).
   * @summary {@link TaskLogger} does not track `action()` events in its in-memory history — the call is forwarded verbatim to the underlying {@link Logger.action} implementation, which owns action-level handling. Because only the wrapped call is proxied, the entire received argument set including the optional status code is passed through.
   * @param {string} action - The name of the action being recorded.
   * @param {number} [code] - Optional integer code annotating the action outcome.
   * @param {LogMeta} [meta] - Optional structured metadata for the action.
   * @returns {void}
   */
  action(action: string, meta?: LogMeta): void;
  action(action: string, code: number, meta?: LogMeta): void;
  action(
    action: string,
    codeOrMeta?: number | LogMeta,
    meta?: LogMeta
  ): void {
    return (this.logger.action as any)(action, codeOrMeta, meta);
  }

  /**
   * @description Returns a non-mutating child view backed by a cleared clone of the wrapped logger.
   * @summary When the wrapped logger supports `for`, a clone is created with `for({})` and cleared with `clear()` if available; the original wrapped logger is left untouched. If cloning or clearing throws, the child falls back to the untouched wrapped logger. The parent buffer state is still shared.
   * @returns {this} A new view of the same logger type backed by the cleared clone.
   */
  clear(): this {
    let cleared: Logger = this.logger;
    const base = this.logger as unknown as Logger;
    if (typeof (base as any).for === "function") {
      try {
        const clone = (base.for as any).call(base, {});
        cleared =
          clone && typeof clone.clear === "function" ? clone.clear() : clone;
      } catch {
        cleared = base;
      }
    }
    return this.spawn(cleared as LOG) as this;
  }

  /**
   * @description Logs a debug message and buffers it as a task log entry.
   * @summary Forwards the exact received arguments to the wrapped logger's `debug` and records the normalized message with its metadata.
   * @param {StringLike} msg - The message, stringifiable or styled, to log.
   * @param {LogMeta} [meta] - Optional structured metadata.
   * @returns {void}
   */
  debug(msg: StringLike, meta?: LogMeta): void {
    if (arguments.length > 1) this.logger.debug(msg, meta);
    else this.logger.debug(msg);
    this.record(LogLevel.debug, normalizeMessage(msg), meta);
  }

  /**
   * @description Logs an error and buffers a lossless metadata copy.
   * @summary Forwards the exact received arguments to the wrapped logger's `error`, then records a normalized message and metadata. When an `Error` is supplied (as `msg` or `e`), its serialized `{ name, message, stack?, code? }` payload is stored in `meta.error` while any other metadata is preserved.
   * @param {StringLike | Error} msg - The message or an `Error` instance.
   * @param {Error | LogMeta} [e] - Optional `Error` or structured metadata.
   * @param {LogMeta} [meta] - Optional structured metadata when `e` is an `Error`.
   * @returns {void}
   */
  error(msg: StringLike | Error, e?: Error | LogMeta, meta?: LogMeta): void {
    if (arguments.length >= 3) this.logger.error(msg, e, meta);
    else if (arguments.length === 2) this.logger.error(msg, e);
    else this.logger.error(msg);
    const normalized = normalizeErrorArgs(msg, e, meta);
    this.record(LogLevel.error, normalized.message, normalized.meta);
  }

  /**
   * @description Logs a fatal error and buffers a lossless metadata copy.
   * @summary Forwards the exact received arguments to the wrapped logger's `fatal`, then records the normalized message and metadata with any `Error` serialized into `meta.error`.
   * @param {StringLike | Error} msg - The message or an `Error` instance.
   * @param {Error | LogMeta} [error] - Optional `Error` or structured metadata.
   * @param {LogMeta} [meta] - Optional structured metadata when `error` is an `Error`.
   * @returns {void}
   */
  fatal(
    msg: StringLike | Error,
    error?: Error | LogMeta,
    meta?: LogMeta
  ): void {
    if (arguments.length >= 3) this.logger.fatal(msg, error, meta);
    else if (arguments.length === 2) this.logger.fatal(msg, error);
    else this.logger.fatal(msg);
    const normalized = normalizeErrorArgs(msg, error, meta);
    this.record(LogLevel.fatal, normalized.message, normalized.meta);
  }

  /**
   * @description Logs a critical error and buffers a lossless metadata copy.
   * @summary Forwards the exact received arguments to the wrapped logger's `critical`, then records the normalized message and metadata with any `Error` serialized into `meta.error`.
   * @param {StringLike | Error} msg - The message or an `Error` instance.
   * @param {Error | LogMeta} [error] - Optional `Error` or structured metadata.
   * @param {LogMeta} [meta] - Optional structured metadata when `error` is an `Error`.
   * @returns {void}
   */
  critical(
    msg: StringLike | Error,
    error?: Error | LogMeta,
    meta?: LogMeta
  ): void {
    if (arguments.length >= 3) this.logger.critical(msg, error, meta);
    else if (arguments.length === 2) this.logger.critical(msg, error);
    else this.logger.critical(msg);
    const normalized = normalizeErrorArgs(msg, error, meta);
    this.record(LogLevel.critical, normalized.message, normalized.meta);
  }

  /**
   * @description Binds the wrapped logger to a context or config and returns a child task logger view.
   * @summary Delegates the same arguments to the wrapped logger's `for(...)` method and wraps the resulting logger in a spawned child that shares this logger's buffer state and task identity/step metadata. When binding fails, the original error is logged with the received logger descriptor and rethrown.
   * @param {Partial<LoggingConfig> | string | Function | object} [method] - The logger config, context name, constructor, method or context object accepted by the wrapped logger's `for`.
   * @param {Partial<LoggingConfig>} [config] - Additional binding config forwarded to the wrapped logger's `for`.
   * @param {...any[]} args - Further arguments forwarded to the wrapped logger's `for`.
   * @returns {this} A child view sharing this logger's buffer state.
   * @throws {Error} Rethrows any error raised by the wrapped logger's `for` after logging the failure.
   */
  for(config: Partial<LoggingConfig>): this;
  for(
    context: string | { new (...args: any[]): any } | AnyFunction | object
  ): this;
  for(
    method:
      | string
      | {
          new (...args: any[]): any;
        }
      | AnyFunction
      | object
      | Partial<LoggingConfig>,
    config?: Partial<LoggingConfig>,
    ...args: any[]
  ): this;
  for(...callArgs: any[]): TaskLogger<LOG> {
    let child: Logger;
    try {
      child = (this.logger.for as any)(...callArgs);
    } catch (e: unknown) {
      const source = this.logger as any;
      this.logger.error(
        `Failed to bind task logger. received: ${source && source.constructor ? source.constructor.name : source?.name ? source.name : "unknown"}`,
        e as any
      );
      try {
        this.logger.trace(JSON.stringify(this.logger, undefined, 2));
      } catch {
        this.logger.trace(
          `unserializable output: ${source?.name || "unknown"}`
        );
      }
      throw e;
    }
    return this.spawn(child as LOG);
  }

  /**
   * @description Logs an informational message and buffers it as a task log entry.
   * @summary Forwards the exact received arguments to the wrapped logger's `info` and records the normalized message with its metadata.
   * @param {StringLike} msg - The message, stringifiable or styled, to log.
   * @param {LogMeta} [meta] - Optional structured metadata.
   * @returns {void}
   */
  info(msg: StringLike, meta?: LogMeta): void {
    if (arguments.length > 1) this.logger.info(msg, meta);
    else this.logger.info(msg);
    this.record(LogLevel.info, normalizeMessage(msg), meta);
  }

  /**
   * @description Updates the configuration of the wrapped logger.
   * @summary Delegates directly to the wrapped logger's `setConfig`; the task buffer and metadata are unaffected.
   * @param {Partial<LoggingConfig>} config - The configuration overrides to apply.
   * @returns {void}
   */
  setConfig(config: Partial<LoggingConfig>): void {
    this.logger.setConfig(config);
  }

  /**
   * @description Logs a silly-level message and buffers it with any verbosity preserved.
   * @summary Forwards the exact received arguments to the wrapped logger's `silly`. When a numeric verbosity is supplied (either as the second argument or alongside `meta`), it is stored in `meta.verbosity` so the buffered entry stays lossless.
   * @param {StringLike} msg - The message to log.
   * @param {number | LogMeta} [verbosityOrMeta] - Optional verbosity number or structured metadata.
   * @param {LogMeta} [meta] - Optional structured metadata when a verbosity number is supplied.
   * @returns {void}
   */
  silly(
    msg: StringLike,
    verbosityOrMeta?: number | LogMeta,
    meta?: LogMeta
  ): void {
    if (arguments.length >= 3)
      this.logger.silly(msg, verbosityOrMeta, meta);
    else if (arguments.length === 2)
      this.logger.silly(msg, verbosityOrMeta);
    else this.logger.silly(msg);
    const normalized = normalizeVerbosityArgs(verbosityOrMeta, meta);
    const payload =
      normalized.verbosity !== undefined
        ? mergeLogMeta(normalized.meta, { verbosity: normalized.verbosity })
        : normalized.meta;
    this.record(LogLevel.silly, normalizeMessage(msg), payload);
  }

  /**
   * @description Logs a trace message and buffers it as a task log entry.
   * @summary Forwards the exact received arguments to the wrapped logger's `trace` and records the normalized message with its metadata.
   * @param {StringLike} msg - The message, stringifiable or styled, to log.
   * @param {LogMeta} [meta] - Optional structured metadata.
   * @returns {void}
   */
  trace(msg: StringLike, meta?: LogMeta): void {
    if (arguments.length > 1) this.logger.trace(msg, meta);
    else this.logger.trace(msg);
    this.record(LogLevel.trace, normalizeMessage(msg), meta);
  }

  /**
   * @description Logs a verbose message and buffers it with any verbosity preserved.
   * @summary Forwards the exact received arguments to the wrapped logger's `verbose`. When a numeric verbosity is supplied (either as the second argument or alongside `meta`), it is stored in `meta.verbosity` so the buffered entry stays lossless.
   * @param {StringLike} msg - The message to log.
   * @param {number | LogMeta} [verbosityOrMeta] - Optional verbosity number or structured metadata.
   * @param {LogMeta} [meta] - Optional structured metadata when a verbosity number is supplied.
   * @returns {void}
   */
  verbose(
    msg: StringLike,
    verbosityOrMeta?: number | LogMeta,
    meta?: LogMeta
  ): void {
    if (arguments.length >= 3)
      this.logger.verbose(msg, verbosityOrMeta, meta);
    else if (arguments.length === 2)
      this.logger.verbose(msg, verbosityOrMeta);
    else this.logger.verbose(msg);
    const normalized = normalizeVerbosityArgs(verbosityOrMeta, meta);
    const payload =
      normalized.verbosity !== undefined
        ? mergeLogMeta(normalized.meta, { verbosity: normalized.verbosity })
        : normalized.meta;
    this.record(LogLevel.verbose, normalizeMessage(msg), payload);
  }

  /**
   * @description Logs a warning and buffers it as a task log entry.
   * @summary Forwards the exact received arguments to the wrapped logger's `warn` and records the normalized message with its metadata.
   * @param {StringLike} msg - The message, stringifiable or styled, to log.
   * @param {LogMeta} [meta] - Optional structured metadata.
   * @returns {void}
   */
  warn(msg: StringLike, meta?: LogMeta): void {
    if (arguments.length > 1) this.logger.warn(msg, meta);
    else this.logger.warn(msg);
    this.record(LogLevel.warn, normalizeMessage(msg), meta);
  }
}

/**
 * @description Builds an {@link EventPipe} that replays task event logs, progress, status and updates onto a decaf logger.
 * @summary Returns an async `EventPipe` intended for `TaskTracker.pipe`/`attach`. On each `LOG` event it rebinds the wrapped logger to `evt.taskId` (with styling disabled), normalizes each raw tuple or {@link TaskLogEntryModel} to `[level, msg, meta]`, sends verbose entries with verbosity `1`, and replays the remaining meta into the matching level method without adding a timestamp prefix (the logger owns timestamps). When `opts.style` is falsy, ANSI styling is stripped from each message. `PROGRESS`, `STATUS` and `UPDATE` events emit formatted `###` lines when their respective options are enabled, and unknown classifications warn. Per-entry replay failures are caught and logged as `Failed to pipe task logs`.
 * @template LOG - The decaf logger type being piped to.
 * @param {LOG} log - The logger that replays task events.
 * @param {LogPipeOptions} [opts] - Rendering options; defaults to `{ logProgress: true, logStatus: true, style: true }`.
 * @returns {EventPipe} An async event pipe that replays task events onto `log`.
 * @function getLogPipe
 * @memberOf module:core
 */
export function getLogPipe<LOG extends Logger>(
  log: LOG,
  opts: LogPipeOptions = { logProgress: true, logStatus: true, style: true }
): EventPipe {
  return async function logPipe(evt: TaskEventModel) {
    log = log.for(evt.taskId, {
      style: false,
    });

    switch (evt.classification) {
      case TaskEventType.LOG: {
        const logs: ([LogLevel, string, any] | TaskLogEntryModel)[] =
          evt.payload;
        const normalized = logs.map((l: any) =>
          Array.isArray(l) ? l : [l.level, l.msg, l.meta]
        ) as [LogLevel, string, any][];
        // eslint-disable-next-line prefer-const
        for (let [level, msg, payload] of normalized) {
          if (!opts.style) {
            msg = style(msg) as any;
            msg = (msg as unknown as StyledString).clear().toString();
          }

          const args: [string, any?] = [msg];
          switch (level) {
            case LogLevel.verbose:
              args.push(1);
            // eslint-disable-next-line no-fallthrough
            default:
              args.push(payload);
          }
          try {
            log[level](...args);
          } catch (e: unknown) {
            log.error(`Failed to pipe task logs`, e as Error);
          }
        }
        break;
      }
      case TaskEventType.PROGRESS: {
        if (opts.logProgress) {
          const { currentStep, totalSteps } = evt.payload;
          log.info(`### STEP ${currentStep}/${totalSteps}`);
        }
        break;
      }
      case TaskEventType.STATUS: {
        if (opts.logStatus) {
          const statusValue = evt.payload?.status ?? evt.payload;
          let status = style(statusValue);
          switch (statusValue) {
            case TaskStatus.SUCCEEDED:
              status = status.green.bold;
              break;
            case TaskStatus.RUNNING:
              status = status.blue.bold;
              break;
            case TaskStatus.PENDING:
              status = status.yellow;
              break;
            case TaskStatus.WAITING_RETRY:
              status = status.yellow.bold;
              break;
            case TaskStatus.FAILED:
              status = status.red.bold;
              break;
            case TaskStatus.CANCELED:
              status = status.magenta.bold;
              break;
            case TaskStatus.SCHEDULED:
              status = status.cyan;
              break;
            default:
              log.warn(`Received unknown task status: ${evt.payload}`);
          }
          log.info(`### STATUS ${status}`);
        }
        break;
      }
      case TaskEventType.UPDATE: {
        if (opts.logProgress) {
          const { currentStep, totalSteps, output } = evt.payload ?? {};
          const added = output?.added;
          const insertionIndex = output?.insertionIndex;
          const detail =
            added != null ? ` (+${added} at index ${insertionIndex})` : "";
          log.info(`### UPDATE step ${currentStep}/${totalSteps}${detail}`);
        }
        break;
      }
      default:
        log.warn(`Unhandled task event classification: ${evt.classification}`);
    }
  };
}
