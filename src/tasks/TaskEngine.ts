import { TaskModel } from "./models/TaskModel";
import { Repo } from "../repository/Repository";
import { TaskEventModel } from "./models/TaskEventModel";
import { TaskHandlerRegistry } from "./TaskHandlerRegistry";
import { TaskEventBus } from "./TaskEventBus";
import { Condition } from "../query/Condition";
import { TaskStepResultModel } from "./models/TaskStepResultModel";
import { TaskLogEntryModel } from "./models/TaskLogEntryModel";
import { TaskBackoffModel } from "./models/TaskBackoffModel";
import { TaskStepSpecModel } from "./models/TaskStepSpecModel";
import {
  CompositeTaskHandler,
  type CompositeTaskHost,
  type ParsedTaskDependency,
} from "./CompositeTaskHandler";
import {
  DefaultTaskEngineConfig,
  TaskEventType,
  TaskStatus,
  TaskType,
} from "./constants";
import { Adapter } from "../persistence/Adapter";
import { Context } from "../persistence/Context";
import {
  CONDITIONAL_UPDATE_GUARD,
  type ConditionalUpdateGuard,
} from "../persistence/constants";
import { ContextOf, FlagsOf } from "../persistence/types";
import { LogLevel } from "@decaf-ts/logging";
import {
  AbsContextual,
  ContextualArgs,
  MaybeContextualArg,
} from "../utils/ContextualLoggedClass";
import {
  BadRequestError,
  ConflictError,
  InternalError,
  OperationKeys,
} from "@decaf-ts/db-decorators";
import { CLEARED, computeBackoffMs, serializeError, sleep } from "./utils";
import { TaskContext } from "./TaskContext";
import {
  TaskStateChangeError,
  TaskStateChangeRequest,
} from "./TaskStateChangeError";
import {
  dateFromFormat,
  DateTarget,
} from "@decaf-ts/decorator-validation";
import { Constructor } from "@decaf-ts/decoration";
import { TaskLogger, TaskLogTuple } from "./logging";
import { runWithTaskLogContext } from "./ambient";
import {
  TaskEngineConfig,
  TaskEngineAutoShutdownConfig,
  TaskFlags,
  TaskProgressPayload,
  TaskRetryOptions,
} from "./types";
import { TaskErrorModel } from "./models/TaskErrorModel";
import { TaskTracker } from "./TaskTracker";
import { Lock } from "@decaf-ts/transactional-decorators";
import { PersistenceKeys } from "../persistence/index";

/**
 * @description Normalizes a task timestamp value to epoch milliseconds
 * @summary Accepts a `Date`, a finite number, or any value parseable by `Date` and returns its epoch milliseconds. String values are first parsed with `Date`; when that fails, the persisted Decaf formats `dd/MM/yyyy HH:mm:ss:S` (timestamp fields such as `updatedAt` written by FilesystemAdapter) and `dd-MM-yyyy HH:mm:ss:S` (`@date` fields) are tried via `dateFromFormat`. Missing, non-finite or invalid values normalize to `null` so claim guards and eligibility checks treat them as absent timestamps.
 * @param {unknown} value - The raw timestamp value to normalize
 * @returns {number | null} Epoch milliseconds, or `null` when the value is absent or invalid
 * @function claimTime
 * @memberOf module:core
 */
const claimTime = (value: unknown): number | null => {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) {
    const time = value.getTime();
    return Number.isNaN(time) ? null : time;
  }
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string") {
    const direct = new Date(value).getTime();
    if (!Number.isNaN(direct)) return direct;
    for (const format of [
      "dd/MM/yyyy HH:mm:ss:S",
      "dd-MM-yyyy HH:mm:ss:S",
    ]) {
      const parsed = dateFromFormat(value, format).getTime();
      if (!Number.isNaN(parsed)) return parsed;
    }
    return null;
  }
  const parsed = new Date(value as any).getTime();
  return Number.isNaN(parsed) ? null : parsed;
};

/**
 * @description Normalizes a task lease owner value to a string
 * @summary Converts a present lease owner value to its string representation and maps `null` or `undefined` to `null`, giving claim guards a stable comparison value.
 * @param {unknown} value - The raw lease owner value
 * @returns {string | null} The normalized lease owner, or `null` when unset
 * @function claimOwner
 * @memberOf module:core
 */
const claimOwner = (value: unknown): string | null =>
  value === null || value === undefined ? null : String(value);

/**
 * @description Normalizes a task attempt counter to a finite number
 * @summary Converts a present attempt value with `Number` and returns it only when finite; missing or non-finite values normalize to `null` so claim guards compare attempt counters consistently.
 * @param {unknown} value - The raw attempt counter value
 * @returns {number | null} The normalized attempt counter, or `null` when absent or non-finite
 * @function claimAttempt
 * @memberOf module:core
 */
const claimAttempt = (value: unknown): number | null => {
  if (value === null || value === undefined) return null;
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : null;
};

export class TaskEngine<
  A extends Adapter<any, any, any, any>,
  C extends TaskEngineConfig<A> = TaskEngineConfig<A>,
> extends AbsContextual<TaskContext> {
  private _tasks?: Repo<TaskModel>;
  private _events?: Repo<TaskEventModel>;
  private _adapter?: A;
  private _compositeHandler?: CompositeTaskHandler;
  /**
   * @description Cached reusable condition fragments for each claimable task status
   * @summary Populated lazily by {@link TaskEngine.getClaimConditionFragments} so the per-branch indexed claim queries reuse stable `Condition` objects.
   */
  private claimConditions?: {
    pending: Condition<TaskModel>;
    waitingRetry: Condition<TaskModel>;
    leaseExpired: Condition<TaskModel>;
    scheduled: Condition<TaskModel>;
  };
  /**
   * @description Tail of the serialized claim-lock queue
   * @summary Resolved promise chain used by {@link TaskEngine.withClaimLock} to serialize claims of lock-bearing tasks; each guarded claim advances the chain when it completes or fails.
   */
  private claimLockQueue: Promise<void> = Promise.resolve();

  protected lock = new Lock();
  /**
   * @description Cumulative count of task log entries dropped by this engine.
   * @summary Incremented by {@link TaskEngine.appendLog} when persisting the task log tail fails and by {@link TaskLogger.reportFailure} paths for entries lost during piping. Exposed to callers through {@link TaskEngine.droppedLogs}.
   */
  protected droppedTaskLogs = 0;

  /**
   * @description Returns the number of task log entries dropped by this engine.
   * @summary Reports the cumulative count of buffered task log entries that could not be persisted or piped, allowing callers and tests to verify drop accounting.
   * @returns {number} The cumulative dropped task log count.
   */
  get droppedLogs(): number {
    return this.droppedTaskLogs;
  }

  protected override get Context(): Constructor<ContextOf<A>> {
    return TaskContext as unknown as Constructor<ContextOf<A>>;
  }

  protected get adapter(): A {
    if (!this._adapter) {
      this._adapter = this.config.adapter;
      if (this.config.overrides)
        this._adapter = this.adapter.for(this.config.overrides);
    }
    return this._adapter;
  }

  protected get registry(): TaskHandlerRegistry {
    return this.config.registry!;
  }

  protected get bus(): TaskEventBus {
    return this.config.bus!;
  }

  protected get tasks(): Repo<TaskModel> {
    if (this._tasks) return this._tasks;
    this._tasks = new (this.adapter.repository())(
      this.adapter,
      TaskModel,
      true
    ).override({
      afterQueryHandlers: true,
    });
    return this._tasks;
  }

  protected get events(): Repo<TaskEventModel> {
    if (this._events) return this._events;
    this._events = new (this.adapter.repository())(
      this.adapter,
      TaskEventModel,
      true
    ).override({
      afterQueryHandlers: true,
    });
    return this._events;
  }

  protected get compositeHandler(): CompositeTaskHandler {
    if (this._compositeHandler) return this._compositeHandler;
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const engine = this;
    const host: CompositeTaskHost = {
      get config() {
        return engine.config;
      },
      get tasks() {
        return engine.tasks;
      },
      get registry() {
        return engine.registry;
      },
      get bus() {
        return engine.bus;
      },
      logCtx: (args, operation, allowCreate) =>
        (engine.logCtx as any)(args, operation, allowCreate),
      createTaskContext: (base, overrides) =>
        TaskEngine.createTaskContext(base, overrides),
      emitProgress: (ctx, taskId, data) =>
        engine.emitProgress(ctx, taskId, data),
      persistEvent: (ctx, taskId, type, payload) =>
        engine.persistEvent(ctx, taskId, type, payload),
      normalizeBackoff: (backoff) => engine.normalizeBackoff(backoff),
    };
    this._compositeHandler = new CompositeTaskHandler(host);
    return this._compositeHandler;
  }

  protected running = false;
  /** The running {@link loop} (see {@link start}/{@link stop}). */
  private loopRun?: Promise<void>;
  private idleDelayMs: number;

  static createTaskContext(
    base?: Context<any>,
    overrides?: Partial<TaskFlags>
  ): TaskContext {
    const ctx = new TaskContext(base);
    if (overrides && Object.keys(overrides).length) {
      return ctx.accumulate(overrides) as TaskContext;
    }
    return ctx;
  }

  constructor(protected config: C) {
    super();
    const autoShutdown = Object.assign(
      {},
      DefaultTaskEngineConfig.autoShutdown,
      config.autoShutdown
    );
    this.config = Object.assign({}, DefaultTaskEngineConfig, config, {
      autoShutdown,
      bus: config.bus || new TaskEventBus(),
      registry: config.registry || new TaskHandlerRegistry(),
    });
    this.idleDelayMs = this.config.pollMsIdle;
  }

  async push<I, O>(
    task: TaskModel<I, O>,
    ...args: MaybeContextualArg<any>
  ): Promise<TaskModel<I, O>>;
  async push<I, O>(
    task: TaskModel<I, O>,
    track: false,
    ...args: MaybeContextualArg<any>
  ): Promise<TaskModel<I, O>>;
  async push<I, O>(
    task: TaskModel<I, O>,
    track: true,
    ...args: MaybeContextualArg<any>
  ): Promise<{
    task: TaskModel<I, O>;
    tracker: TaskTracker<(typeof task)["output"]>;
  }>;
  async push<I, O, TRACK extends boolean>(
    task: TaskModel<I, O>,
    track: TRACK = false as TRACK,
    ...args: MaybeContextualArg<any>
  ): Promise<
    TRACK extends true
      ? { task: TaskModel<I, O>; tracker: TaskTracker<O> }
      : TaskModel
  > {
    const { ctx, log } = (
      await this.logCtx(args, OperationKeys.CREATE, true)
    ).for(this.push);
    log.verbose(`pushing task ${task.classification}`);
    const t = await this.tasks.create(task, ctx);
    log.info(`${task.classification} task registered under ${t.id}`);
    if (!track) return t as any;
    const tracker = new TaskTracker<O>(this.bus, t);
    return { task: t, tracker } as any;
  }

  schedule<I, O>(
    task: TaskModel<I, O>,
    ...args: MaybeContextualArg<any>
  ): {
    for: (when: DateTarget) => Promise<TaskModel<I, O>>;
  };
  schedule<I, O>(
    task: TaskModel<I, O>,
    track: false,
    ...args: MaybeContextualArg<any>
  ): {
    for: (when: DateTarget) => Promise<TaskModel<I, O>>;
  };
  schedule<I, O>(
    task: TaskModel<I, O>,
    track: true,
    ...args: MaybeContextualArg<any>
  ): {
    for: (
      when: DateTarget
    ) => Promise<{ task: TaskModel<I, O>; tracker: TaskTracker<O> }>;
  };
  schedule<I, O, TRACK extends boolean>(
    task: TaskModel<I, O>,
    track: TRACK = false as TRACK,
    ...args: MaybeContextualArg<any>
  ): {
    for: (
      when: DateTarget
    ) => Promise<
      TRACK extends true
        ? { task: TaskModel<I, O>; tracker: TaskTracker<O> }
        : TaskModel<I, O>
    >;
  } {
    return {
      for: async (
        when: DateTarget
      ): Promise<
        TRACK extends true
          ? { task: TaskModel<I, O>; tracker: TaskTracker<O> }
          : TaskModel<I, O>
      > => {
        const scheduledTo: Date = when instanceof Date ? when : when.build();
        task.status = TaskStatus.SCHEDULED;
        task.scheduledTo = scheduledTo;
        task.nextRunAt = undefined;
        task.leaseOwner = undefined;
        task.leaseExpiry = undefined;
        return (await this.push(task, track, ...args)) as any;
      },
    };
  }

  async track(id: string, ...args: MaybeContextualArg<any>) {
    const { ctx, log } = (
      await this.logCtx(args, OperationKeys.READ, true)
    ).for(this.track);
    log.verbose(`tracking task ${id}`);
    let task = await this.tasks.read(id, ctx);
    task = await this.ensureTaskError(task, ctx);
    log.info(`${task.classification} task found with id ${id}`);
    const tracker = new TaskTracker<(typeof task)["output"]>(this.bus, task);
    return { task, tracker };
  }

  protected async ensureTaskError(
    task: TaskModel,
    ctx: Context
  ): Promise<TaskModel> {
    if (
      ![TaskStatus.FAILED, TaskStatus.CANCELED].includes(task.status) ||
      task.error
    ) {
      return task;
    }
    let current = task;
    for (let attempt = 0; attempt < 6; attempt += 1) {
      await sleep(20);
      try {
        const latest = await this.tasks.read(current.id, ctx);
        if (latest.error) return latest;
        current = latest;
      } catch {
        break;
      }
    }
    return current;
  }

  async cancel(
    id: string,
    ...args: MaybeContextualArg<any>
  ): Promise<TaskModel> {
    const { ctx } = (await this.logCtx(args, "cancel", true)).for(this.cancel);
    const t = await this.tasks.read(id, ctx);
    if (t.status === TaskStatus.SUCCEEDED || t.status === TaskStatus.FAILED)
      return t;
    t.status = TaskStatus.CANCELED;
    const cancelError = new TaskErrorModel({
      message: `Task ${t.id} canceled`,
      code: 400,
    });
    t.error = cancelError;
    t.leaseOwner = CLEARED;
    t.leaseExpiry = CLEARED;
    t.nextRunAt = CLEARED;
    t.scheduledTo = CLEARED;
    const saved = await this.tasks.update(t, ctx);
    await this.emitStatus(ctx, saved, TaskStatus.CANCELED, cancelError);
    return saved;
  }

  /**
   * Re-queues a FAILED or CANCELED task.
   * For composite tasks, execution resumes from `options.fromStep` (index or step
   * name/classification), defaulting to the failed step. Results from that step onward
   * are discarded; earlier step results are kept.
   * Re-executed steps run their handlers again, so steps that enqueue dynamic steps
   * must do so idempotently (same contract as automatic retries).
   * Existing trackers are already settled; use {@link track} to follow the new run.
   */
  async retry(
    id: string,
    options?: TaskRetryOptions,
    ...args: MaybeContextualArg<any>
  ): Promise<TaskModel> {
    const { ctx, log } = (await this.logCtx(args, "retry", true)).for(
      this.retry
    );
    const { fromStep, resetAttempts = true, scheduledTo } = options ?? {};
    const t = await this.tasks.read(id, ctx);
    if (![TaskStatus.FAILED, TaskStatus.CANCELED].includes(t.status))
      throw new ConflictError(
        `Task ${id} can only be retried when ${TaskStatus.FAILED} or ${TaskStatus.CANCELED} (current: ${t.status})`
      );

    if (t.atomicity === TaskType.COMPOSITE) {
      const steps = this.normalizeSteps(t.steps);
      const results = this.normalizeStepResults(t.stepResults);
      // first step that has no result or that failed without being tolerated
      // (steps.length when every step already concluded: nothing is re-run)
      const resumable = this.recalculateCompositeCurrentStep(steps, results);
      let target = resumable;
      if (fromStep != null) {
        const resolved = this.resolveDependencyStepIndex(t, `${fromStep}`);
        if (resolved == null || resolved >= steps.length)
          throw new BadRequestError(
            `Step ${fromStep} not found in task ${id} (${steps.length} steps)`
          );
        if (resolved > resumable)
          throw new BadRequestError(
            `Cannot retry task ${id} from step ${resolved}: step ${resumable} has not completed successfully`
          );
        target = resolved;
      }
      t.stepResults = results.slice(0, target);
      t.currentStep = target;
      log.verbose(`retrying composite task ${id} from step ${target}`);
    } else if (fromStep != null) {
      throw new BadRequestError(
        `fromStep is only supported for ${TaskType.COMPOSITE} tasks`
      );
    }

    if (resetAttempts) t.attempt = 0;
    t.status = scheduledTo ? TaskStatus.SCHEDULED : TaskStatus.PENDING;
    t.scheduledTo = scheduledTo;
    t.error = CLEARED;
    t.output = CLEARED;
    t.leaseOwner = CLEARED;
    t.leaseExpiry = CLEARED;
    t.nextRunAt = CLEARED;
    const saved = await this.tasks.update(t, ctx);
    log.info(`${saved.classification} task ${id} re-queued as ${saved.status}`);
    await this.emitStatus(ctx, saved, saved.status);
    return saved;
  }

  async isRunning(): Promise<boolean> {
    await this.lock.acquire();
    const running = this.running;
    this.lock.release();
    return running;
  }

  async start(...args: MaybeContextualArg<any>): Promise<void> {
    const { ctx } = (await this.logCtx(args, "run", true)).for(this.start);
    await this.lock.acquire();
    if (this.running) {
      this.lock.release();
      return;
    }
    this.running = true;
    this.lock.release();
    this.idleDelayMs = this.config.pollMsIdle;
    // Kept so stop() can wait for the loop to exit (a stopped engine must not
    // still be querying when its adapter shuts down); never rejects.
    this.loopRun = this.loop(ctx).catch((e: unknown) => {
      ctx.logger.error(`task engine loop failed: ${e}`);
    });
  }

  async stop(...args: MaybeContextualArg<any>): Promise<void> {
    const { ctx, log } = (
      await this.logCtx(args, PersistenceKeys.SHUTDOWN, true)
    ).for(this.stop);
    await this.lock.acquire();
    if (!this.running)
      log.warn(`stop method called when task engine was not running`);
    this.running = false;
    this.lock.release();

    const runningTasks = await this.tasks
      .select(["id"])
      .where(Condition.attr<TaskModel>("status").eq(TaskStatus.RUNNING))
      .execute(ctx);

    const timeout =
      ctx.getOrUndefined?.("gracefulShutdownMsTimeout") ??
      this.config.gracefulShutdownMsTimeout;

    const loopExited = this.loopRun ?? Promise.resolve();
    return new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        log.error(`Graceful shutdown interrupted after ${timeout} ms...`);
        resolve();
      }, timeout);

      Promise.allSettled([
        // The loop finishes its current iteration (claims, executions) and
        // exits once `running` is false.
        loopExited,
        ...runningTasks.map(
          ({ id }) =>
            new Promise((resolve, reject) => {
              this.track(id, ctx)
                .then(({ tracker }) => {
                  tracker.resolve().then(resolve);
                })
                .catch(reject);
            })
        ),
      ])
        .then((result) => {
          clearTimeout(timer);
          log.info(
            `Graceful shutdown completed before expiry. concluded ${result.length - 1} tasks`
          );
          resolve();
        })
        .catch((err) => {
          clearTimeout(timer);
          reject(err);
        });
    });
  }

  // -------------------------
  // Worker loop
  // -------------------------

  protected async loop(...args: ContextualArgs<any>): Promise<void> {
    const { ctx } = this.logCtx(args, this.loop);
    const autoShutdownConfig: TaskEngineAutoShutdownConfig = this.config
      .autoShutdown ?? {
      enabled: false,
      backoffStepMs: 0,
      maxIdleDelayMs: this.config.pollMsIdle,
    };
    const maxIdleDelay = Math.max(
      autoShutdownConfig.maxIdleDelayMs ?? this.config.pollMsIdle,
      this.config.pollMsIdle
    );
    const backoffStepMs = autoShutdownConfig.backoffStepMs ?? 0;

    while (await this.isRunning()) {
      let claimed: TaskModel[];
      try {
        claimed = await this.claimBatch(ctx);
        await Promise.allSettled(claimed.map((t) => this.executeClaimed(t)));
      } catch (e: unknown) {
        // A stopped engine exits quietly (its adapter may already be closing);
        // a running one logs the failure and retries after the idle delay.
        if (!(await this.isRunning())) break;
        ctx.logger.error(`task engine iteration failed: ${e}`);
        await sleep(Math.max(this.config.pollMsIdle, 0));
        continue;
      }

      const idle = claimed.length === 0;
      if (idle) {
        if (autoShutdownConfig.enabled) {
          this.idleDelayMs = Math.min(
            this.idleDelayMs + backoffStepMs,
            maxIdleDelay
          );
          if (this.idleDelayMs >= maxIdleDelay) {
            ctx.logger.info(
              `auto-shutdown triggered after ${this.idleDelayMs}ms idle polling`
            );
            await this.stop(ctx);
            return;
          }
        } else {
          this.idleDelayMs = this.config.pollMsIdle;
        }
      } else {
        this.idleDelayMs = this.config.pollMsIdle;
      }

      const waitMs = idle ? this.idleDelayMs : this.config.pollMsBusy;
      await sleep(Math.max(waitMs, 0));
    }
  }

  /**
   * @description Returns the cached per-status query fragments used by claim queries
   * @summary Lazily builds and caches the reusable `Condition` fragments (`pending`, `waitingRetry`, `leaseExpired`, `scheduled`) that select tasks by status. Reusing these fragments keeps the indexed per-branch queries in {@link TaskEngine.claimBatch} consistent and avoids rebuilding the same status conditions on every poll.
   * @returns {Record<string, Condition<TaskModel>>} The cached status condition fragments for each claimable task state
   */
  protected getClaimConditionFragments() {
    if (!this.claimConditions) {
      this.claimConditions = {
        pending: Condition.attribute<TaskModel>("status").eq(
          TaskStatus.PENDING
        ),
        waitingRetry: Condition.attribute<TaskModel>("status").eq(
          TaskStatus.WAITING_RETRY
        ),
        leaseExpired: Condition.attribute<TaskModel>("status").eq(
          TaskStatus.RUNNING
        ),
        scheduled: Condition.attribute<TaskModel>("status").eq(
          TaskStatus.SCHEDULED
        ),
      };
    }
    return this.claimConditions;
  }

  /**
   * @description Reports whether the configured adapter can enforce atomic task claims
   * @summary Checks whether the adapter exposes `supportsConditionalUpdate()` and returns `true` from it. When atomic claims are supported, {@link TaskEngine.claimBatch} claims candidates concurrently and {@link TaskEngine.runTryClaim} attaches a {@link ConditionalUpdateGuard} to each update so only one worker can win; otherwise claims run serially without a guard.
   * @returns {boolean} `true` when the adapter atomically enforces conditional updates; `false` otherwise
   */
  protected supportsAtomicClaims(): boolean {
    const adapter = this.adapter as unknown as {
      supportsConditionalUpdate?: () => boolean;
    };
    return (
      typeof adapter.supportsConditionalUpdate === "function" &&
      adapter.supportsConditionalUpdate()
    );
  }

  /**
   * @description Runs a promise-returning worker over items with bounded concurrency
   * @summary Processes `items` with at most `limit` in-flight workers while preserving input order in the returned results array. The concurrency limit is normalized to an integer of at least `1`. Returns an empty array immediately when there are no items.
   * @template T - The type of the input items
   * @template R - The type of each worker result
   * @param {T[]} items - The items to process
   * @param {number} limit - Maximum number of concurrent workers
   * @param {function(T, number): Promise<R>} worker - Worker invoked with each item and its index
   * @returns {Promise<R[]>} A promise resolving to the worker results in input order
   */
  protected async runBounded<T, R>(
    items: T[],
    limit: number,
    worker: (item: T, index: number) => Promise<R>
  ): Promise<R[]> {
    if (!items.length) return [];
    const concurrency = Math.max(1, Math.floor(limit) || 1);
    const results = new Array<R>(items.length);
    let cursor = 0;
    const runners = Array.from(
      { length: Math.min(concurrency, items.length) },
      async () => {
        let index = cursor++;
        while (index < items.length) {
          results[index] = await worker(items[index], index);
          index = cursor++;
        }
      }
    );
    await Promise.all(runners);
    return results;
  }

  /**
   * @description Claims up to the configured concurrency of runnable tasks
   * @summary Queries each claimable task state with its own indexed branch — `PENDING` on `status`, `WAITING_RETRY` on `status` plus `nextRunAt`, `RUNNING` on `status` plus `leaseExpiry` for expired leases, and `SCHEDULED` on `status` plus `scheduledTo` — each bounded by the same per-branch limit, then merges and deduplicates candidates by `id`. Claiming is serial when the adapter cannot enforce conditional updates. When the adapter supports atomic claims, candidates are claimed in chunks capped to the remaining concurrency with `Promise.all`, and each update carries a {@link ConditionalUpdateGuard}; candidates holding a claim lock are serialized through {@link TaskEngine.withClaimLock}. The returned array never exceeds `config.concurrency` tasks.
   * @param {Context<any>} ctx - The task context used for logging and query execution
   * @returns {Promise<TaskModel[]>} The newly claimed tasks, now in `RUNNING` status with the worker's lease
   * @mermaid
   * sequenceDiagram
   *   autonumber
   *   participant Loop
   *   participant Engine as TaskEngine
   *   participant Repo as TaskRepository
   *
   *   Loop->>Engine: claimBatch(ctx)
   *   Engine->>Engine: getClaimConditionFragments()
   *   par indexed status branches
   *     Engine->>Repo: select PENDING (status)
   *   and
   *     Engine->>Repo: select WAITING_RETRY (status + nextRunAt)
   *   and
   *     Engine->>Repo: select RUNNING (status + leaseExpiry)
   *   and
   *     Engine->>Repo: select SCHEDULED (status + scheduledTo)
   *   end
   *   Repo-->>Engine: branch results
   *   Engine->>Engine: merge and dedupe candidates by id
   *   alt adapter supports atomic claims
   *     loop bounded chunks capped to remaining concurrency
   *       Engine->>Engine: tryClaim(candidate, ctx, true) in parallel
   *     end
   *   else serial fallback
   *     loop candidates up to concurrency
   *       Engine->>Engine: tryClaim(candidate, ctx, false)
   *     end
   *   end
   *   Engine-->>Loop: claimed tasks
   */
  protected async claimBatch(ctx: Context<any>): Promise<TaskModel[]> {
    const log = ctx.logger.for(this.claimBatch);
    const now = new Date();
    const limit = Math.max(this.config.concurrency * 4, 20);
    const conditions = this.getClaimConditionFragments();
    const queries: Array<() => Promise<TaskModel[]>> = [
      () =>
        this.tasks
          .select()
          .where(conditions.pending)
          .limit(limit)
          .execute(ctx),
      () =>
        this.tasks
          .select()
          .where(
            conditions.waitingRetry.and(
              Condition.attribute<TaskModel>("nextRunAt").lte(now)
            )
          )
          .limit(limit)
          .execute(ctx),
      () =>
        this.tasks
          .select()
          .where(
            conditions.leaseExpired.and(
              Condition.attribute<TaskModel>("leaseExpiry").lte(now)
            )
          )
          .limit(limit)
          .execute(ctx),
      () =>
        this.tasks
          .select()
          .where(
            conditions.scheduled.and(
              Condition.attribute<TaskModel>("scheduledTo").lte(now)
            )
          )
          .limit(limit)
          .execute(ctx),
    ];

    const branchResults = await this.runBounded(
      queries,
      queries.length,
      (query) => query()
    );
    const seen = new Set<string>();
    const candidates: TaskModel[] = [];
    for (const branch of branchResults) {
      for (const candidate of branch) {
        if (seen.has(candidate.id)) continue;
        seen.add(candidate.id);
        candidates.push(candidate);
      }
    }

    log.verbose(`claimBatch candidates:${candidates.length}`);

    const out: TaskModel[] = [];
    const atomic = this.supportsAtomicClaims();
    if (!atomic) {
      for (const c of candidates) {
        const claimed = await this.tryClaim(c, ctx, false);
        if (claimed) out.push(claimed);
        if (out.length >= this.config.concurrency) break;
      }
    } else {
      let cursor = 0;
      while (
        cursor < candidates.length &&
        out.length < this.config.concurrency
      ) {
        const remaining = this.config.concurrency - out.length;
        const chunk = candidates.slice(cursor, cursor + remaining);
        cursor += chunk.length;
        const claimed = await Promise.all(
          chunk.map((c) => this.tryClaim(c, ctx, true))
        );
        for (const c of claimed) if (c) out.push(c);
      }
    }
    log.verbose(`claimBatch claimed:${out.length}`);
    return out;
  }

  /**
   * @description Checks whether a task's state and due timestamps make it claimable
   * @summary Evaluates the persisted task state against `now`: `PENDING` tasks are always claimable; `WAITING_RETRY` is due when `nextRunAt <= now`; `RUNNING` is claimable only when an expired lease allows recovery (`leaseExpiry <= now`); and `SCHEDULED` is claimable when `scheduledTo <= now`. Due timestamps are normalized with {@link claimTime}, so `Date` instances, numeric timestamps and persisted Decaf date strings compare consistently. Missing or unparseable timestamps are treated as not due, and any other status is not claimable.
   * @param {TaskModel} task - The task record to evaluate
   * @param {number} [now] - The reference time in milliseconds since the epoch; defaults to `Date.now()`
   * @returns {boolean} `true` when the task can be claimed at `now`
   */
  protected isClaimable(task: TaskModel, now = Date.now()): boolean {
    const due = (value: unknown): boolean => {
      const time = claimTime(value);
      return time !== null && time <= now;
    };
    switch (task.status) {
      case TaskStatus.PENDING:
        return true;
      case TaskStatus.WAITING_RETRY:
        return due(task.nextRunAt);
      case TaskStatus.RUNNING:
        return due(task.leaseExpiry);
      case TaskStatus.SCHEDULED:
        return due(task.scheduledTo);
      default:
        return false;
    }
  }

  /**
   * @description Builds a conditional update guard encoding a candidate task snapshot
   * @summary Captures the claim-relevant fields of the candidate task — `status`, `attempt`, `nextRunAt`, `leaseOwner`, `leaseExpiry`, `scheduledTo` and `updatedAt` — normalized through `claimTime`, `claimOwner` and `claimAttempt`. `claimTime` normalizes persisted Decaf date strings (`dd/MM/yyyy HH:mm:ss:S` for timestamp fields and `dd-MM-yyyy HH:mm:ss:S` for `@date` fields) together with `Date` and numeric values, so snapshots compare consistently across adapters such as FilesystemAdapter. The returned {@link ConditionalUpdateGuard} evaluates `true` only when the stored record still matches every captured field, preventing another worker from claiming the same task or a stale snapshot from overwriting a newer update.
   * @param {TaskModel} source - The candidate task snapshot to guard
   * @returns {ConditionalUpdateGuard} A guard predicate for the conditional update
   */
  protected buildClaimGuard(source: TaskModel): ConditionalUpdateGuard {
    const expectedStatus = source.status;
    const expectedAttempt = claimAttempt(source.attempt);
    const expectedNextRunAt = claimTime(source.nextRunAt);
    const expectedLeaseOwner = claimOwner(source.leaseOwner);
    const expectedLeaseExpiry = claimTime(source.leaseExpiry);
    const expectedScheduledTo = claimTime(source.scheduledTo);
    const expectedUpdatedAt = claimTime(source.updatedAt);
    return (stored) => {
      if (!stored) return false;
      if (stored.status !== expectedStatus) return false;
      if (claimAttempt(stored.attempt) !== expectedAttempt) return false;
      if (claimTime(stored.nextRunAt) !== expectedNextRunAt) return false;
      if (claimOwner(stored.leaseOwner) !== expectedLeaseOwner) return false;
      if (claimTime(stored.leaseExpiry) !== expectedLeaseExpiry) return false;
      if (claimTime(stored.scheduledTo) !== expectedScheduledTo) return false;
      if (claimTime(stored.updatedAt) !== expectedUpdatedAt) return false;
      return true;
    };
  }

  /**
   * @description Serializes an operation behind the claim lock queue
   * @summary Chains `fn` onto `claimLockQueue` so only one lock-bearing claim executes at a time. The returned promise resolves or rejects with `fn`'s outcome, and the queue advances in a `finally` block even when `fn` throws so later waiters are not stranded.
   * @template T - The resolved value type of the guarded operation
   * @param {function(): Promise<T>} fn - The asynchronous operation to run under the claim lock
   * @returns {Promise<T>} A promise resolving with the result of `fn`
   */
  protected async withClaimLock<T>(fn: () => Promise<T>): Promise<T> {
    const previous = this.claimLockQueue;
    let release!: () => void;
    this.claimLockQueue = new Promise<void>((resolve) => {
      release = resolve;
    });
    await previous;
    try {
      return await fn();
    } finally {
      release();
    }
  }

  /**
   * @description Determines whether a task candidate requires the claim lock
   * @summary Checks the task's own `lock` field and, for composite tasks, the lock of the current step (`currentStep`, defaulting to `0`). A truthy lock means the claim must be serialized through {@link TaskEngine.withClaimLock}.
   * @param {TaskModel} task - The task candidate to inspect
   * @returns {boolean} `true` when the task or its active composite step is locked
   */
  protected hasClaimLock(task: TaskModel): boolean {
    const stepIndex =
      task.atomicity === TaskType.COMPOSITE
        ? (task.currentStep ?? 0)
        : undefined;
    return Boolean(task.lock || this.getStepLock(task, stepIndex));
  }

  /**
   * @description Attempts to claim a single task candidate
   * @summary Coordinates the claim attempt with claim locking. If the candidate already holds a lock, the attempt runs under {@link TaskEngine.withClaimLock}; otherwise it runs immediately. The actual read, eligibility check and guarded update are delegated to {@link TaskEngine.runTryClaim}.
   * @param {TaskModel} task - The candidate task from the claim query
   * @param {Context} ctx - The context used for reading and updating the task
   * @param {boolean} [atomic] - Whether to attach a conditional update guard to the claim write; defaults to the result of {@link TaskEngine.supportsAtomicClaims}
   * @returns {Promise<TaskModel | null>} The claimed task in `RUNNING` state, or `null` when it could not be claimed
   */
  protected async tryClaim(
    task: TaskModel,
    ctx: Context,
    atomic = this.supportsAtomicClaims()
  ): Promise<TaskModel | null> {
    const candidateLocked = this.hasClaimLock(task);
    const run = () => this.runTryClaim(task, ctx, atomic, candidateLocked);
    return candidateLocked ? this.withClaimLock(run) : run();
  }

  /**
   * @description Performs the read, eligibility check and guarded update for a single claim
   * @summary Re-reads the task to obtain the freshest persisted snapshot, falling back to the candidate payload if the read fails, verifies it is still claimable at the current time with {@link TaskEngine.isClaimable}, confirms runnability, and writes the task as `RUNNING` with the worker's lease. When `atomic` is `true`, the update context carries a {@link ConditionalUpdateGuard} built from the snapshot by {@link TaskEngine.buildClaimGuard} so adapters can reject stale or competing claims with a conflict; any update failure resolves to `null`. If the freshly read task holds a lock that the candidate did not already hold, the update is serialized with {@link TaskEngine.withClaimLock}.
   * @param {TaskModel} task - The candidate task from the claim query
   * @param {Context} ctx - The context used for reading and updating the task
   * @param {boolean} atomic - Whether to guard the claim update with the snapshot predicate
   * @param {boolean} candidateLocked - Whether the candidate was already known to require the claim lock
   * @returns {Promise<TaskModel | null>} The claimed task in `RUNNING` state, or `null` when it is no longer claimable or the update conflicts
   */
  protected async runTryClaim(
    task: TaskModel,
    ctx: Context,
    atomic: boolean,
    candidateLocked: boolean
  ): Promise<TaskModel | null> {
    const log = ctx.logger.for(this.claimBatch);
    const now = new Date().getTime();

    let source: TaskModel = task;
    try {
      source = await this.tasks.read(task.id, ctx);
    } catch {
      // fallback to candidate payload
    }

    if (!this.isClaimable(source, now)) return null;

    const claim = async (): Promise<TaskModel | null> => {
      const runnable = await this.isRunnable(source, ctx);
      if (!runnable) return null;

      const claimed = new TaskModel({
        ...source,
        status: TaskStatus.RUNNING,
        leaseOwner: this.config.workerId.toString(),
        leaseExpiry: new Date(
          now + (parseInt(this.config.leaseMs.toString()) || 60_000)
        ),
        scheduledTo: CLEARED,
        nextRunAt: CLEARED,
      });

      log.info(
        `running handler for ${task.id} (${task.classification}) atomicity ${task.atomicity}`
      );
      try {
        if (atomic) {
          const guard = this.buildClaimGuard(source);
          const claimCtx = new Context<any>().accumulate({
            ...ctx.toOverrides(),
            [CONDITIONAL_UPDATE_GUARD]: guard,
          } as any);
          return await this.tasks.update(claimed, claimCtx);
        }
        return await this.tasks.update(claimed, ctx);
      } catch {
        return null;
      }
    };

    return !candidateLocked && this.hasClaimLock(source)
      ? this.withClaimLock(claim)
      : claim();
  }

  protected isTaskFinished(status?: TaskStatus): boolean {
    return [
      TaskStatus.SUCCEEDED,
      TaskStatus.FAILED,
      TaskStatus.CANCELED,
    ].includes(status as TaskStatus);
  }

  protected parseTaskDependency(
    value: string
  ): ParsedTaskDependency | undefined {
    return this.compositeHandler.parseTaskDependency(value);
  }

  protected normalizeDependencies(
    deps: string[] | string | undefined
  ): ParsedTaskDependency[] {
    return this.compositeHandler.normalizeDependencies(deps);
  }

  protected resolveDependencyStepIndex(
    task: TaskModel,
    stepRef: string
  ): number | undefined {
    return this.compositeHandler.resolveDependencyStepIndex(task, stepRef);
  }

  protected async areDependenciesSatisfied(
    dependencies: ParsedTaskDependency[],
    ctx: Context
  ): Promise<boolean> {
    return this.compositeHandler.areDependenciesSatisfied(dependencies, ctx);
  }

  protected getStepLock(
    task: TaskModel,
    stepIndex: number | undefined
  ): string | undefined {
    return this.compositeHandler.getStepLock(task, stepIndex);
  }

  protected async hasLockConflict(
    task: TaskModel,
    stepIndex: number | undefined,
    ctx: Context
  ): Promise<boolean> {
    return this.compositeHandler.hasLockConflict(task, stepIndex, ctx);
  }

  protected async isRunnable(task: TaskModel, ctx: Context): Promise<boolean> {
    const dependencies = this.normalizeDependencies(task.dependencies);
    const dependenciesSatisfied = await this.areDependenciesSatisfied(
      dependencies,
      ctx
    );
    if (!dependenciesSatisfied) return false;

    const stepIndex =
      task.atomicity === TaskType.COMPOSITE
        ? (task.currentStep ?? 0)
        : undefined;
    return !(await this.hasLockConflict(task, stepIndex, ctx));
  }

  protected getCompositeStepConcurrencyLimit(): number {
    return this.compositeHandler.getCompositeStepConcurrencyLimit();
  }

  protected isConcurrentCompositeStep(step: TaskStepSpecModel): boolean {
    return this.compositeHandler.isConcurrentCompositeStep(step);
  }

  protected createCompositeStepContext(
    context: TaskContext,
    stepIndex: number,
    concurrent = false
  ): TaskContext {
    return this.compositeHandler.createCompositeStepContext(
      context,
      stepIndex,
      concurrent
    );
  }

  protected async withStepWriteLock<T>(
    ctx: TaskContext,
    fn: () => Promise<T>
  ): Promise<T> {
    return this.compositeHandler.withStepWriteLock(ctx, fn);
  }

  protected recalculateCompositeCurrentStep(
    steps: TaskStepSpecModel[],
    results: TaskStepResultModel[]
  ): number {
    return this.compositeHandler.recalculateCompositeCurrentStep(steps, results);
  }

  // -------------------------
  // Execution
  // -------------------------

  /**
   * @description Executes a claimed task through its handler or composite runner and persists its outcome.
   * @summary Creates engine and task-scoped loggers correlated by `${task.id}|attempt:${task.attempt ?? 0}`, wrapping the engine logger in a {@link TaskLogger} sized by `config.loggingBufferTruncation` and `config.maxLoggingBuffer`. Builds a {@link TaskContext} whose `pipe` serializes appends through a per-task queue (calling {@link TaskEngine.appendLog} then `emitLog`) so buffered logs keep order, whose `flush` binds `this.logger.flush(this.pipe)` to the context, and whose progress/heartbeat callbacks route to the engine. Emits `RUNNING`; composite tasks delegate to the composite handler, while regular handlers run inside {@link runWithTaskLogContext} with the task logger and flush callback so handler `this.log` calls reach the task buffer. Buffered logs are flushed before persisting the final state and before emitting engine-generated retry/failure logs or status events, preserving chronological ordering. Errors flush best-effort, handle task state changes, run the handler `catch` hook under the same ambient context, and either schedule a retry (`WAITING_RETRY`) or mark the task `FAILED` after flushing buffered logs first.
   * @param {TaskModel} task - The task claimed for execution in `RUNNING` state.
   * @returns {Promise<void>} Resolves when the task outcome has been persisted and emitted.
   * @mermaid
   * sequenceDiagram
   *   autonumber
   *   participant Loop
   *   participant Engine as TaskEngine
   *   participant Handler
   *   participant Repo as TaskRepository
   *   Loop->>Engine: executeClaimed(task)
   *   activate Engine
   *   Engine->>Engine: build correlated TaskLogger and TaskContext
   *   Engine->>Repo: emit RUNNING status event
   *   alt composite task
   *     Engine->>Engine: compositeHandler.runComposite(task, taskCtx)
   *   else regular handler
   *     Engine->>Handler: runWithTaskLogContext(handler.run)
   *     activate Handler
   *     Handler-->>Engine: output or error
   *     deactivate Handler
   *     Engine->>Engine: taskCtx.flush()
   *   end
   *   alt success
   *     Engine->>Repo: update SUCCEEDED and emit status
   *   else error
   *     Engine->>Engine: flush, handle state change or retry/fail
   *     Engine->>Repo: update WAITING_RETRY or FAILED and emit status
   *   end
   *   deactivate Engine
   */
  protected async executeClaimed(task: TaskModel): Promise<void> {
    const { ctx, log: engineLog } = (
      await this.logCtx([], task.classification, true)
    ).for(this.executeClaimed);
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const engine = this;
    let logPipeQueue: Promise<void> = Promise.resolve();
    const correlationId = `${task.id}|attempt:${task.attempt ?? 0}`;
    const taskLogBase = (engineLog.for as any)({ correlationId });
    const taskLogger = new TaskLogger(
      taskLogBase,
      this.config.loggingBufferTruncation,
      this.config.maxLoggingBuffer,
      undefined,
      { taskId: task.id, attempt: task.attempt }
    );
    const taskCtx: TaskContext = new TaskContext(ctx).accumulate({
      taskId: task.id,
      stepWriteLock: new Lock(),
      logger: taskLogger,
      attempt: task.attempt,
      resultCache: { "task.attempt": task.attempt },
      pipe: async function (this: TaskContext, ...args: any[]): Promise<void> {
        const normalized = engine.normalizePipeArgs(args);
        if (!normalized.length) return;
        logPipeQueue = logPipeQueue.then(async () => {
          const [updated, logs] = await engine.appendLog(
            this,
            task,
            normalized
          );
          // Keep the original task object reference updated so composite execution doesn't
          // overwrite logTail with stale state.
          Object.assign(task, updated);
          if (logs.length) await engine.emitLog(this, task.id, logs);
        });
        await logPipeQueue;
      },
      flush: async function (this: TaskContext) {
        return this.logger.flush(this.pipe);
      },
      progress: async (data: any) => {
        await this.emitProgress(taskCtx, task.id, data);
      },
      heartbeat: async () => {
        // extend lease
        if (task.leaseOwner !== this.config.workerId) return;
        task.leaseExpiry = new Date(Date.now() + this.config.leaseMs);
        try {
          task = await this.tasks.update(task);
        } catch {
          // if we lose the claim, execution should still proceed; next update will fail and be retried by recovery
        }
      },
    }) as TaskContext;
    const log = taskCtx.logger;

    await this.emitStatus(taskCtx, task, TaskStatus.RUNNING);
    let activeHandler:
      | {
          catch?: (
            input: any,
            error: unknown,
            ctx: TaskContext
          ) => Promise<void>;
        }
      | undefined;
    let activeInput: any;

    try {
      let output: any;
      if (task.atomicity === TaskType.COMPOSITE) {
        output = await this.compositeHandler.runComposite(task, taskCtx);
        try {
          const latest = await this.tasks.read(task.id, taskCtx);
          Object.assign(task, latest);
        } catch {
          // keep best-effort task state
        }
        if (output?.stepResults) {
          task.stepResults = output.stepResults;
          task.currentStep = output.stepResults.length;
        }
      } else {
        const handler = this.registry.get(task.classification);
        activeHandler = handler;
        activeInput = task.input;
        log.debug(
          `handler type for ${task.id} is ${handler?.constructor?.name ?? "none"}`
        );
        if (!handler)
          throw new InternalError(
            `No task handler registered for type: ${task.classification}`
          );
        output = await runWithTaskLogContext(
          { logger: taskCtx.logger, flush: () => taskCtx.flush() },
          () => handler.run(task.input, taskCtx)
        );
        // TaskHandlers shouldn't need to explicitly call ctx.flush().
        // Flush buffered logs before we persist final task state.
        await taskCtx.flush();
        log.verbose(`handler finished for ${task.id}`);
      }

      task.status = TaskStatus.SUCCEEDED;
      task.output = output;
      task.error = CLEARED;
      task.leaseOwner = CLEARED;
      task.leaseExpiry = CLEARED;

      const persisted = await this.tasks.update(task, taskCtx);
      Object.assign(task, persisted);
      log.info(
        `task ${task.id} success state ${task.status} attempt ${task.attempt}`
      );
      await this.emitStatus(taskCtx, task, TaskStatus.SUCCEEDED, output);
    } catch (err: any) {
      // Ensure buffered handler logs are persisted before we emit any engine-generated logs/events.
      // This preserves chronological ordering when TaskHandlers don't call ctx.flush().
      try {
        await taskCtx.flush();
      } catch {
        // best-effort
      }
      try {
        const latest = await this.tasks.read(task.id, taskCtx);
        Object.assign(task, latest);
      } catch {
        // keep best-effort task state for retries/failures
      }
      if (err instanceof TaskStateChangeError) {
        await this.handleTaskStateChange(err.request, task, taskCtx);
        return;
      }
      try {
        await runWithTaskLogContext(
          { logger: taskCtx.logger, flush: () => taskCtx.flush() },
          () => activeHandler?.catch?.(activeInput, err, taskCtx)
        );
      } catch (catchErr: unknown) {
        log.error("task handler catch() hook failed", catchErr as Error);
      }
      log.error("task execution error", err);
      if (task.atomicity === TaskType.COMPOSITE) {
        const normalizedResults = this.normalizeStepResults(task.stepResults);
        task.stepResults = normalizedResults;
        if (task.currentStep == null) {
          const failedIdx = normalizedResults.findIndex(
            (step) => step.status === TaskStatus.FAILED
          );
          if (failedIdx >= 0) task.currentStep = failedIdx;
        }
      }
      const nextAttempt = (task.attempt ?? 0) + 1;

      const serialized = serializeError(err);

      if (nextAttempt < task.maxAttempts) {
        const delay = computeBackoffMs(
          nextAttempt,
          this.normalizeBackoff(task.backoff)
        );
        const nextRunAt = new Date(Date.now() + delay);

        task.attempt = nextAttempt;
        task.status = TaskStatus.WAITING_RETRY;
        task.nextRunAt = nextRunAt;
        task.error = serialized;
        task.leaseOwner = CLEARED;
        task.leaseExpiry = CLEARED;
        const persisted = await this.tasks.update(task, taskCtx);
        Object.assign(task, persisted);
        log.warn(
          `task ${task.id} waiting retry state ${task.status} attempt ${task.attempt}`
        );
        await taskCtx.flush();
        await taskCtx.pipe(LogLevel.warn, `Retry scheduled`, {
          nextRunAt,
          delayMs: delay,
          attempt: nextAttempt,
        });
        await this.emitStatus(
          taskCtx,
          task,
          TaskStatus.WAITING_RETRY,
          serialized,
          err
        );
      } else {
        task.attempt = nextAttempt;
        task.status = TaskStatus.FAILED;
        task.error = serialized;
        task.leaseOwner = CLEARED;
        task.leaseExpiry = CLEARED;

        const persisted = await this.tasks.update(task, taskCtx);
        Object.assign(task, persisted);
        log.error(
          `task ${task.id} failed state ${task.status} attempt ${task.attempt}`
        );
        await taskCtx.flush();
        await taskCtx.pipe(
          LogLevel.error,
          `Task failed (max attempts reached)`,
          {
            maxAttempts: task.maxAttempts,
          }
        );
        await this.emitStatus(
          taskCtx,
          task,
          TaskStatus.FAILED,
          serialized,
          err
        );
      }
    }
  }

  protected async handleTaskStateChange(
    request: TaskStateChangeRequest,
    task: TaskModel,
    ctx: TaskContext
  ): Promise<void> {
    task.leaseOwner = CLEARED;
    task.leaseExpiry = CLEARED;
    switch (request.status) {
      case TaskStatus.CANCELED: {
        const cancelError =
          request.error ??
          new TaskErrorModel({
            message: `Task ${task.id} canceled`,
          });
        task.status = TaskStatus.CANCELED;
        task.error = cancelError;
        task.nextRunAt = CLEARED;
        task.scheduledTo = CLEARED;
        task = await this.tasks.update(task, ctx);
        await this.emitStatus(ctx, task, TaskStatus.CANCELED, cancelError);
        await ctx.pipe(LogLevel.warn, `Task canceled via context`);
        return;
      }
      case TaskStatus.WAITING_RETRY: {
        const nextAttempt = (task.attempt ?? 0) + 1;
        const backoff = this.normalizeBackoff(task.backoff);
        const delay = computeBackoffMs(nextAttempt, backoff);
        const nextRunAt =
          request.scheduledTo instanceof Date
            ? request.scheduledTo
            : new Date(Date.now() + delay);
        const retryError =
          request.error ??
          new TaskErrorModel({
            message: `Task ${task.id} requested retry`,
          });
        task.status = TaskStatus.WAITING_RETRY;
        task.attempt = nextAttempt;
        task.error = retryError;
        task.nextRunAt = nextRunAt;
        task.scheduledTo = CLEARED;
        task = await this.tasks.update(task, ctx);
        await this.emitStatus(ctx, task, TaskStatus.WAITING_RETRY, retryError);
        await ctx.pipe(LogLevel.warn, `Retry requested`, {
          nextRunAt,
          delayMs: delay,
          attempt: nextAttempt,
        });
        return;
      }
      case TaskStatus.SCHEDULED: {
        if (!request.scheduledTo)
          throw new InternalError("Scheduled state requires a target date");
        const rescheduleError =
          request.error ??
          new TaskErrorModel({
            message: `Task ${task.id} rescheduled`,
          });
        task.status = TaskStatus.SCHEDULED;
        task.scheduledTo = request.scheduledTo;
        task.error = rescheduleError;
        task.nextRunAt = CLEARED;
        task = await this.tasks.update(task, ctx);
        await this.emitStatus(ctx, task, TaskStatus.SCHEDULED, rescheduleError);
        await ctx.pipe(LogLevel.info, `Task rescheduled`, {
          scheduledTo: request.scheduledTo.toISOString(),
        });
        return;
      }
      default:
        throw new InternalError(
          `Unsupported task state change requested: ${request.status}`
        );
    }
  }

  protected async runComposite(
    task: TaskModel,
    context: TaskContext
  ): Promise<any> {
    return this.compositeHandler.runComposite(task, context);
  }

  protected normalizeBackoff(
    backoff: TaskBackoffModel | string | object | any
  ) {
    if (backoff instanceof TaskBackoffModel) return backoff;
    let payload: any = backoff ?? {};
    if (typeof payload === "string") {
      try {
        payload = JSON.parse(payload);
      } catch {
        payload = {};
      }
    }
    return new TaskBackoffModel(payload);
  }

  protected normalizeSteps(
    steps: TaskStepSpecModel[] | string | undefined
  ): TaskStepSpecModel[] {
    return this.compositeHandler.normalizeSteps(steps);
  }

  protected normalizeStepResults(
    results: TaskStepResultModel[] | string | undefined
  ): TaskStepResultModel[] {
    return this.compositeHandler.normalizeStepResults(results);
  }

  // -------------------------
  // Events + log tail persistence
  // -------------------------

  /**
   * @description Serializes a task log write behind the appropriate context lock.
   * @summary When `ctx` is a {@link TaskContext} carrying a `stepWriteLock`, delegates to {@link TaskEngine.withStepWriteLock} so concurrent composite steps using the same context serialize their log-tail updates. Otherwise acquires the engine-level `lock`, runs `fn`, and releases the lock in a `finally` block.
   * @template T - The resolved value type of the guarded write.
   * @param {TaskContext | Context} ctx - The context carrying the optional step write lock.
   * @param {function(): Promise<T>} fn - The asynchronous log write to execute under the lock.
   * @returns {Promise<T>} A promise resolving with the result of `fn`.
   */
  protected async withLogWriteLock<T>(
    ctx: TaskContext | Context,
    fn: () => Promise<T>
  ): Promise<T> {
    if (ctx instanceof TaskContext && ctx.getOrUndefined("stepWriteLock" as any)) {
      return this.withStepWriteLock(ctx, fn);
    }
    await this.lock.acquire();
    try {
      return await fn();
    } finally {
      this.lock.release();
    }
  }

  /**
   * @description Appends task log entries to the task's persisted log tail under a write lock.
   * @summary Normalizes single tuples, multi-tuple arrays or {@link TaskLogTuple} entries into {@link TaskLogEntryModel} records. An explicit step (present when the tuple has at least four elements) wins; otherwise the context step (`ctx.step` for a {@link TaskContext}) is used, and any missing timestamp defaults to `new Date()`. The append runs through {@link TaskEngine.withLogWriteLock}, keeps only the last `config.logTailMax` entries, and persists the task. On persistence failure it rolls the in-memory `task.logTail` back to its previous value, increments `droppedTaskLogs` by the number of entries, reports the failure via the task logger's `reportFailure` when available (otherwise logs an engine error with `taskId` and `dropped` metadata), and returns `[task, []]` so execution can continue.
   * @param {TaskContext | Context} ctx - The context supplying optional step and logger/error reporting.
   * @param {TaskModel} task - The task whose `logTail` is updated.
   * @param {Array} logEntries - One log tuple (`[level, msg, meta?, step?, ts?]`) or a list of tuples to append.
   * @returns {Promise<Array>} A two-element `[task, entries]` tuple with the persisted task and newly appended entries, or `[task, []]` when nothing was appended or persistence failed.
   */
  protected async appendLog(
    ctx: TaskContext | Context,
    task: TaskModel,
    logEntries:
      | [LogLevel, string]
      | [LogLevel, string, any]
      | ([LogLevel, string] | [LogLevel, string, any] | TaskLogTuple)[]
  ): Promise<[TaskModel, TaskLogEntryModel[]]> {
    if (Array.isArray(logEntries) && logEntries.length === 0)
      return [task, []];
    const isMulti = Array.isArray(logEntries) && Array.isArray(logEntries[0]);
    const entries = ((isMulti ? logEntries : [logEntries]) as TaskLogTuple[]).map(
      (tuple) => {
        const [level, msg, meta] = tuple;
        const hasExplicitStep = tuple.length >= 4;
        const step = hasExplicitStep
          ? tuple[3]
          : ctx instanceof TaskContext
            ? ctx.step
            : undefined;
        const ts = tuple[4] ?? new Date();
        return new TaskLogEntryModel({ ts, level, msg, meta, step });
      }
    );
    let previousTail: TaskLogEntryModel[] | undefined;
    try {
      return await this.withLogWriteLock(ctx, async () => {
        previousTail = task.logTail ?? [];
        const nextTail = [...previousTail, ...entries].slice(
          -this.config.logTailMax
        );
        task.logTail = nextTail;
        return [await this.tasks.update(task, ctx), entries];
      });
    } catch (err: unknown) {
      if (previousTail !== undefined) task.logTail = previousTail;
      this.droppedTaskLogs += entries.length;
      const logger: any =
        ctx instanceof TaskContext ? (ctx.logger as any) : undefined;
      if (logger && typeof logger.reportFailure === "function") {
        logger.reportFailure(err, entries.length, { taskId: task.id });
      } else {
        const failureMeta = { taskId: task.id, dropped: entries.length };
        if (err instanceof Error) {
          this.log.error(
            `Failed to persist task logs (${entries.length} entries dropped)`,
            err,
            failureMeta
          );
        } else {
          this.log.error(
            `Failed to persist task logs (${entries.length} entries dropped)`,
            failureMeta
          );
        }
      }
      return [task, []];
    }
  }

  protected async emitStatus(
    ctx: TaskContext | Context,
    task: TaskModel,
    status: TaskStatus,
    outputOrError?: any | Error,
    originalError?: Error
  ): Promise<void> {
    if (ctx instanceof TaskContext) {
      await ctx.flush();
    }

    const payload: TaskProgressPayload = { status };
    if (outputOrError && outputOrError instanceof TaskErrorModel)
      payload.error = outputOrError;
    else if (outputOrError) payload.output = outputOrError;
    if (task.nextRunAt) payload.nextRunAt = task.nextRunAt;
    if (task.scheduledTo) payload.scheduledTo = task.scheduledTo;

    ctx.logger.action(status, {
      taskId: task.id,
      classification: task.classification,
      name: task.name,
    });

    const persisted = await this.persistEvent(
      ctx,
      task.id,
      TaskEventType.STATUS,
      payload
    );
    const emittedPayload =
      originalError !== undefined
        ? Object.assign({}, payload, { originalError })
        : payload;
    const emitted = new TaskEventModel({
      ...persisted,
      payload: emittedPayload,
    });
    this.bus.emit(emitted, ctx);
  }

  protected async emitLog(
    ctx: TaskContext | Context,
    taskId: string,
    entries: TaskLogEntryModel[]
  ): Promise<void> {
    const evt = await this.persistEvent(
      ctx,
      taskId,
      TaskEventType.LOG,
      entries.map((e) => ({
        ts: e.ts,
        level: e.level,
        msg: e.msg,
        meta: e.meta,
        step: e.step,
      }))
    );
    this.bus.emit(evt, ctx);
  }

  protected normalizePipeArgs(
    args: any[]
  ): ([LogLevel, string] | [LogLevel, string, any])[] {
    if (!args.length) return [];

    if (args.length === 1) {
      const value = args[0];
      if (!Array.isArray(value)) return [];
      if (value.length === 0) return [];
      // Either [level,msg,meta?] or [[level,msg,meta?], ...]
      if (Array.isArray(value[0])) {
        return (value as any[]).filter(Array.isArray) as any;
      }
      return [value as any];
    }

    const [level, msg, meta] = args;
    if (typeof level !== "string" || typeof msg !== "string") return [];
    return [[level as LogLevel, msg, meta] as any];
  }

  protected async emitProgress(
    ctx: TaskContext | Context,
    taskId: string,
    data: any
  ): Promise<void> {
    const evt = await this.persistEvent(
      ctx,
      taskId,
      TaskEventType.PROGRESS,
      data
    );
    this.bus.emit(evt, ctx);
  }

  protected async persistEvent(
    ctx: TaskContext | Context,
    taskId: string,
    type: TaskEventType,
    payload: any
  ): Promise<TaskEventModel> {
    const evt = new TaskEventModel({ taskId, classification: type, payload });
    const created = await this.events.create(evt, ctx);
    return created;
  }

  override toString(): string {
    return `TaskEngine<${this.config.adapter.alias}>`;
  }

  override async context(
    operation:
      | ((...args: any[]) => any)
      | OperationKeys.CREATE
      | OperationKeys.READ
      | OperationKeys.UPDATE
      | OperationKeys.DELETE
      | string,
    overrides: Partial<FlagsOf<ContextOf<A>>>,
    ...args: any[]
  ): Promise<ContextOf<A>> {
    return this.adapter.context(operation, overrides, TaskModel, ...args);
  }
}
