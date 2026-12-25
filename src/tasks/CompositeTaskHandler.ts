import { TaskModel } from "./models/TaskModel";
import { TaskStepSpecModel } from "./models/TaskStepSpecModel";
import { TaskStepResultModel } from "./models/TaskStepResultModel";
import { TaskBackoffModel } from "./models/TaskBackoffModel";
import { TaskEventModel } from "./models/TaskEventModel";
import { TaskHandlerRegistry } from "./TaskHandlerRegistry";
import { TaskEventBus } from "./TaskEventBus";
import { TaskContext } from "./TaskContext";
import { TaskFlags } from "./types";
import { Condition } from "../query/Condition";
import { Context } from "../persistence/Context";
import { Repo } from "../repository/Repository";
import { TaskEventType, TaskStatus, TaskType } from "./constants";
import { computeBackoffMs, serializeError, sleep } from "./utils";
import { LogLevel } from "@decaf-ts/logging";
import { runWithTaskLogContext } from "./ambient";

/**
 * @description Parsed composite task dependency reference.
 * @summary Identifies the task a composite step depends on and, optionally, a specific step within that task (by index, name or classification).
 * @typedef {Object} ParsedTaskDependency
 * @property {string} taskId - The id of the dependency task.
 * @property {string} [stepRef] - Optional step reference within the dependency task.
 * @memberOf module:core
 */
export type ParsedTaskDependency = {
  taskId: string;
  stepRef?: string;
};

/**
 * @description Host services required by {@link CompositeTaskHandler} to execute composite tasks.
 * @summary Decouples composite orchestration from the concrete task engine by supplying configuration, repositories, handler registry, event bus and context/event helpers. {@link TaskEngine} implements this host with bound engine callbacks.
 * @interface CompositeTaskHost
 * @property {Object} config - Composite execution configuration (`pollMsIdle` wait when a step is deferred, and optional `maxConcurrentCompositeSteps` concurrency cap).
 * @property {Repo<TaskModel>} tasks - Repository used to read and update task records.
 * @property {TaskHandlerRegistry} registry - Registry resolving step handlers by classification.
 * @property {TaskEventBus} bus - Event bus used to emit persisted task events.
 * @memberOf module:core
 */
export interface CompositeTaskHost {
  readonly config: {
    pollMsIdle: number;
    maxConcurrentCompositeSteps?: number;
  };
  readonly tasks: Repo<TaskModel>;
  readonly registry: TaskHandlerRegistry;
  readonly bus: TaskEventBus;
  /**
   * @description Resolves a contextual logger/context for a composite step or task.
   * @param {...any[]} args - Contextual arguments for the log context resolution.
   * @param {any} operation - The operation or method used to bind the context.
   * @param {boolean} [allowCreate] - Whether context creation is permitted.
   * @returns {Promise<Object>} A promise resolving to an object whose `for(method)` returns `{ ctx }`.
   */
  logCtx(
    args: any[],
    operation: any,
    allowCreate?: boolean
  ): Promise<{ for(method: any): { ctx: any } }>;
  /**
   * @description Creates a task context from an optional base and flag overrides.
   * @param {Context<any>} [base] - Optional base context to extend.
   * @param {Partial<TaskFlags>} [overrides] - Optional task flag overrides.
   * @returns {TaskContext} The created task context.
   */
  createTaskContext(
    base?: Context<any>,
    overrides?: Partial<TaskFlags>
  ): TaskContext;
  /**
   * @description Persists and emits a task progress event.
   * @param {TaskContext | Context} ctx - The context used for persistence.
   * @param {string} taskId - The task the progress belongs to.
   * @param {any} data - The progress payload.
   * @returns {Promise<void>} Resolves when the progress event is emitted.
   */
  emitProgress(
    ctx: TaskContext | Context,
    taskId: string,
    data: any
  ): Promise<void>;
  /**
   * @description Persists a task event and emits it on the bus.
   * @param {TaskContext | Context} ctx - The context used for persistence.
   * @param {string} taskId - The task the event belongs to.
   * @param {TaskEventType} type - The event classification.
   * @param {any} payload - The event payload.
   * @returns {Promise<TaskEventModel>} The persisted event model.
   */
  persistEvent(
    ctx: TaskContext | Context,
    taskId: string,
    type: TaskEventType,
    payload: any
  ): Promise<TaskEventModel>;
  /**
   * @description Normalizes a raw backoff value into a {@link TaskBackoffModel}.
   * @param {TaskBackoffModel | string | object | any} backoff - The raw backoff configuration.
   * @returns {TaskBackoffModel} The normalized backoff model.
   */
  normalizeBackoff(
    backoff: TaskBackoffModel | string | object | any
  ): TaskBackoffModel;
}

/**
 * @description Orchestrates composite-task step execution, dependency/lock checks, retries and step result persistence.
 * @summary Holds the step-execution algorithm factored out of {@link TaskEngine}. It parses and resolves dependencies, detects lock conflicts, creates step-local contexts (sharing the parent buffer while keeping step/logger local), runs steps sequentially or in bounded concurrent batches, retries failed steps with backoff, runs handlers inside an ambient step log context so `this.log` and `flush` target the step logger, and persists step results and progress through the supplied {@link CompositeTaskHost}.
 * @param {CompositeTaskHost} host - The host callbacks and services used to persist and emit task state.
 * @class CompositeTaskHandler
 * @example
 * ```typescript
 * import {
 *   CompositeTaskHandler,
 *   type CompositeTaskHost,
 * } from "@decaf-ts/core/tasks";
 *
 * declare const host: CompositeTaskHost;
 * const composite = new CompositeTaskHandler(host);
 * const dependency = composite.parseTaskDependency("task-1:step-a");
 * const nextStep = composite.recalculateCompositeCurrentStep([], []);
 * ```
 */
export class CompositeTaskHandler {
  constructor(protected readonly host: CompositeTaskHost) {}

  /**
   * @description Reports whether a task status is terminal.
   * @summary Returns `true` for `SUCCEEDED`, `FAILED` and `CANCELED`, which are the statuses treated as finished when checking dependencies.
   * @param {TaskStatus} [status] - The status to inspect.
   * @returns {boolean} `true` when the status is terminal.
   */
  protected isTaskFinished(status?: TaskStatus): boolean {
    return [
      TaskStatus.SUCCEEDED,
      TaskStatus.FAILED,
      TaskStatus.CANCELED,
    ].includes(status as TaskStatus);
  }

  /**
   * @description Parses a dependency string into a task id and optional step reference.
   * @summary Trims the value and splits on the last `:` when both sides are non-empty, producing `{ taskId, stepRef }`; values without a valid separator resolve to `{ taskId }`. Empty or whitespace-only input returns `undefined`.
   * @param {string} value - The raw dependency reference, optionally `taskId:stepRef`.
   * @returns {ParsedTaskDependency | undefined} The parsed dependency, or `undefined` for empty input.
   */
  parseTaskDependency(value: string): ParsedTaskDependency | undefined {
    const raw = value?.trim();
    if (!raw) return undefined;
    const sep = raw.lastIndexOf(":");
    if (sep <= 0 || sep >= raw.length - 1) return { taskId: raw };
    const taskId = raw.slice(0, sep).trim();
    const stepRef = raw.slice(sep + 1).trim();
    if (!taskId || !stepRef) return { taskId: raw };
    return { taskId, stepRef };
  }

  /**
   * @description Normalizes dependency descriptors into parsed task dependencies.
   * @summary Accepts an array, a `Set`, a JSON array string or a single raw string, discards non-string entries and parses each string with {@link CompositeTaskHandler.parseTaskDependency}. Invalid or empty input yields an empty array.
   * @param {string[] | string | undefined} deps - The raw dependency descriptors.
   * @returns {ParsedTaskDependency[]} The parsed dependency list.
   */
  normalizeDependencies(
    deps: string[] | string | undefined
  ): ParsedTaskDependency[] {
    if (!deps) return [];
    let payload: any = deps;
    if (typeof payload === "string") {
      try {
        payload = JSON.parse(payload);
      } catch {
        payload = [payload];
      }
    }
    if (payload instanceof Set) payload = Array.from(payload);
    if (!Array.isArray(payload)) return [];
    return payload
      .filter((value) => typeof value === "string")
      .map((value) => this.parseTaskDependency(value))
      .filter(Boolean) as ParsedTaskDependency[];
  }

  /**
   * @description Resolves a dependency step reference to a step index on the dependency task.
   * @summary Numeric non-negative integer references resolve directly. Otherwise the normalized steps are searched by matching `step.name` or `step.classification`; unmatched or blank references return `undefined`.
   * @param {TaskModel} task - The dependency task whose steps are searched.
   * @param {string} stepRef - The numeric index, step name or step classification.
   * @returns {number | undefined} The zero-based step index, or `undefined` when unresolved.
   */
  resolveDependencyStepIndex(
    task: TaskModel,
    stepRef: string
  ): number | undefined {
    const trimmed = stepRef.trim();
    if (!trimmed) return undefined;
    const numeric = Number(trimmed);
    if (Number.isInteger(numeric) && numeric >= 0) return numeric;
    const steps = this.normalizeSteps(task.steps);
    const index = steps.findIndex(
      (step) => step.name === trimmed || step.classification === trimmed
    );
    return index >= 0 ? index : undefined;
  }

  /**
   * @description Checks whether every dependency task (or dependency step) has finished.
   * @summary Loads all referenced dependency tasks in one `readAll` call. For dependencies without `stepRef` the dependency task must be in a terminal status; for step-scoped dependencies the resolved step result must also be terminal. A missing task, unresolved step, missing result or read failure evaluates to `false`.
   * @param {ParsedTaskDependency[]} dependencies - The dependencies to verify.
   * @param {Context} ctx - The context used to read dependency tasks.
   * @returns {Promise<boolean>} `true` when every dependency is satisfied.
   */
  async areDependenciesSatisfied(
    dependencies: ParsedTaskDependency[],
    ctx: Context
  ): Promise<boolean> {
    if (!dependencies.length) return true;
    const taskIds = Array.from(new Set(dependencies.map((dep) => dep.taskId)));
    const dependencyTasks = new Map<string, TaskModel>();
    try {
      const loaded = await this.host.tasks.readAll(taskIds, ctx);
      for (const task of loaded) {
        if (task?.id) dependencyTasks.set(task.id, task);
      }
    } catch {
      return false;
    }

    for (const dep of dependencies) {
      try {
        const depTask = dependencyTasks.get(dep.taskId);
        if (!depTask) return false;
        if (!dep.stepRef) {
          if (!this.isTaskFinished(depTask.status)) return false;
          continue;
        }
        const depStep = this.resolveDependencyStepIndex(depTask, dep.stepRef);
        if (depStep == null) return false;
        const stepResults = this.normalizeStepResults(depTask.stepResults);
        const stepResult = stepResults[depStep];
        if (!stepResult || !this.isTaskFinished(stepResult.status))
          return false;
      } catch {
        return false;
      }
    }
    return true;
  }

  /**
   * @description Returns the lock key of a composite task's active step.
   * @summary Non-composite tasks return `undefined`. For composite tasks the normalized step at `stepIndex` (defaulting to `0`) supplies the lock key, or `undefined` when there are no steps or that step has no lock.
   * @param {TaskModel} task - The task whose step lock is resolved.
   * @param {number | undefined} stepIndex - The step index to inspect; defaults to `0` when omitted.
   * @returns {string | undefined} The step lock key, if any.
   */
  getStepLock(
    task: TaskModel,
    stepIndex: number | undefined
  ): string | undefined {
    if (task.atomicity !== TaskType.COMPOSITE) return undefined;
    const steps = this.normalizeSteps(task.steps);
    if (!steps.length) return undefined;
    const index = stepIndex == null ? 0 : stepIndex;
    const step = steps[index];
    return step?.lock;
  }

  /**
   * @description Checks whether the task or its active step shares a lock with another running task.
   * @summary Collects the candidate task's own lock and its step lock, queries running tasks, and compares each running task's task/step locks. The task itself is excluded; no candidate locks or no running conflicts returns `false`.
   * @param {TaskModel} task - The task being checked.
   * @param {number | undefined} stepIndex - The step index to include in the candidate locks.
   * @param {Context} ctx - The context used to query running tasks.
   * @returns {Promise<boolean>} `true` when a running task holds a conflicting lock.
   */
  async hasLockConflict(
    task: TaskModel,
    stepIndex: number | undefined,
    ctx: Context
  ): Promise<boolean> {
    const candidateLocks = [
      task.lock,
      this.getStepLock(task, stepIndex),
    ].filter((value): value is string => !!value && typeof value === "string");
    if (!candidateLocks.length) return false;

    const runningTasks = await this.host.tasks
      .select()
      .where(Condition.attribute<TaskModel>("status").eq(TaskStatus.RUNNING))
      .execute(ctx);
    for (const running of runningTasks) {
      if (running.id === task.id) continue;
      const runningLocks = [
        running.lock,
        this.getStepLock(running, running.currentStep),
      ].filter(
        (value): value is string => !!value && typeof value === "string"
      );
      if (runningLocks.some((lock) => candidateLocks.includes(lock))) {
        return true;
      }
    }
    return false;
  }

  /**
   * @description Normalizes the configured composite-step concurrency limit.
   * @summary Reads `host.config.maxConcurrentCompositeSteps`: unset/negative means unlimited (`Infinity`), `0` is normalized to `1`, and positive values are floored to at least `1`.
   * @returns {number} The effective maximum number of concurrent composite steps.
   */
  getCompositeStepConcurrencyLimit(): number {
    const limit = this.host.config.maxConcurrentCompositeSteps ?? -1;
    if (limit === 0) return 1;
    if (limit < 0) return Number.POSITIVE_INFINITY;
    return Math.max(1, limit);
  }

  /**
   * @description Reports whether a composite step is eligible for concurrent execution.
   * @summary A step participates in concurrent batches only when it explicitly allows concurrency (`allowConcurrent`) and holds a `lock` key.
   * @param {TaskStepSpecModel} step - The composite step specification.
   * @returns {boolean} `true` when the step can run concurrently.
   */
  isConcurrentCompositeStep(step: TaskStepSpecModel): boolean {
    return Boolean(step.allowConcurrent && step.lock);
  }

  /**
   * @description Creates the task context for a composite step.
   * @summary Always returns {@link TaskContext.forStep} for the given parent context and step index, for both sequential and concurrent execution. The returned context shares the parent's cache/anchor flags but keeps step-local keys (`step`, `logger`, scheduling callbacks) isolated so concurrent steps do not overwrite each other, and binds a `logger.forStep(step)` view over the parent {@link TaskLogger}.
   * @param {TaskContext} context - The parent composite task context.
   * @param {number} stepIndex - The index of the step being prepared.
   * @param {boolean} [_concurrent=false] - Reserved flag kept for call-site compatibility; the step context is identical for sequential and concurrent execution.
   * @returns {TaskContext} A step-local view sharing the parent context state.
   */
  createCompositeStepContext(
    context: TaskContext,
    stepIndex: number,
    _concurrent = false
  ): TaskContext {
    void _concurrent;
    return TaskContext.forStep(context, stepIndex);
  }

  /**
   * @description Runs an asynchronous task-log/state write under the step write lock.
   * @summary Acquires `ctx.stepWriteLock`, waits for `fn` to finish and always releases the lock in a `finally` block so concurrent composite steps serialize their log-tail and step-result writes.
   * @template T - The resolved value type of the guarded write.
   * @param {TaskContext} ctx - The step context supplying the write lock.
   * @param {function(): Promise<T>} fn - The asynchronous write to guard.
   * @returns {Promise<T>} A promise resolving with the result of `fn`.
   */
  async withStepWriteLock<T>(
    ctx: TaskContext,
    fn: () => Promise<T>
  ): Promise<T> {
    const lock = ctx.stepWriteLock;
    await lock.acquire();
    try {
      return await fn();
    } finally {
      lock.release();
    }
  }

  /**
   * @description Computes the next step index from the persisted step results.
   * @summary Advances past consecutive results that are finished; a `FAILED` result stops the scan unless the corresponding step tolerates failure (`canFail`). Unstarted steps and non-failing results advance the index, and reaching the end returns `steps.length`.
   * @param {TaskStepSpecModel[]} steps - The ordered step specifications.
   * @param {TaskStepResultModel[]} results - The persisted step results aligned with `steps`.
   * @returns {number} The next step index to run (or `steps.length` when all steps are resolved).
   */
  recalculateCompositeCurrentStep(
    steps: TaskStepSpecModel[],
    results: TaskStepResultModel[]
  ): number {
    let next = 0;
    while (next < steps.length) {
      const result = results[next];
      if (!result) break;
      if (result.status === TaskStatus.FAILED && !steps[next]?.canFail) break;
      next += 1;
    }
    return next;
  }

  /**
   * @description Normalizes step specifications from persisted or in-memory values.
   * @summary Accepts an array, a `Set`, a JSON array string or an undefined value; each entry that is not already a {@link TaskStepSpecModel} is parsed from JSON when it is a string and constructed as a new model. Invalid JSON or non-array input yields an empty array.
   * @param {TaskStepSpecModel[] | string | undefined} steps - The raw step specifications.
   * @returns {TaskStepSpecModel[]} The normalized step specification list.
   */
  normalizeSteps(
    steps: TaskStepSpecModel[] | string | undefined
  ): TaskStepSpecModel[] {
    if (!steps) return [];
    let payload: any = steps;
    if (typeof payload === "string") {
      try {
        payload = JSON.parse(payload);
      } catch {
        return [];
      }
    }
    if (payload instanceof Set) payload = Array.from(payload);
    if (!Array.isArray(payload)) return [];
    return payload.map((step) => {
      if (step instanceof TaskStepSpecModel) return step;
      let value: any = step;
      if (typeof value === "string") {
        try {
          value = JSON.parse(value);
        } catch {
          value = {};
        }
      }
      return new TaskStepSpecModel(value);
    });
  }

  /**
   * @description Normalizes step results from persisted or in-memory values.
   * @summary Accepts an array, a `Set`, a JSON array string or an undefined value; each entry that is not already a {@link TaskStepResultModel} is parsed from JSON when it is a string and constructed as a new model. Invalid JSON or non-array input yields an empty array.
   * @param {TaskStepResultModel[] | string | undefined} results - The raw step results.
   * @returns {TaskStepResultModel[]} The normalized step result list.
   */
  normalizeStepResults(
    results: TaskStepResultModel[] | string | undefined
  ): TaskStepResultModel[] {
    if (!results) return [];
    let payload: any = results;
    if (typeof payload === "string") {
      try {
        payload = JSON.parse(payload);
      } catch {
        return [];
      }
    }
    if (payload instanceof Set) payload = Array.from(payload);
    if (!Array.isArray(payload)) return [];
    return payload.map((result) => {
      if (result instanceof TaskStepResultModel) return result;
      let value: any = result;
      if (typeof value === "string") {
        try {
          value = JSON.parse(value);
        } catch {
          value = {};
        }
      }
      return new TaskStepResultModel(value);
    });
  }

  /**
   * @description Runs all pending steps of a composite task and returns the step results.
   * @summary Resolves a composite context via `host.logCtx`, normalizes the task steps and results, rehydrates cached outputs from previously succeeded steps, and installs `scheduleCompositeSteps`/`scheduleCompositeStepsAtEnd` callbacks on each step context so handlers can enqueue dynamic steps. Steps run sequentially unless consecutive `allowConcurrent` steps share a lock with no dependencies and the concurrency limit allows batching. Each step checks dependencies and lock conflicts (rescheduling itself when waiting), persists the active step under the step write lock, emits progress and a step banner, then invokes the handler inside {@link runWithTaskLogContext} with the step logger and flush callback. Successful runs flush buffered logs, cache the output, persist the step result and recalculated current step, and emit progress. Failed runs retry up to `step.maxAttempts` with computed backoff, a warning log and a heartbeat; after exhaustion the failure is recorded, the optional `handler.catch` hook runs under the ambient step context when `step.canFail` is set, state is persisted, and the step error is rethrown when not tolerated. Concurrent batches reject with the first rejected step.
   * @param {TaskModel} task - The composite task being executed.
   * @param {TaskContext} context - The task context used for execution and log piping.
   * @returns {Promise<Object>} A promise resolving to `{ stepResults }` with the final normalized step results.
   * @mermaid
   * sequenceDiagram
   *   autonumber
   *   participant Engine
   *   participant Composite as CompositeTaskHandler
   *   participant Handler
   *   participant Host as CompositeTaskHost
   *   Engine->>Composite: runComposite(task, context)
   *   activate Composite
   *   Composite->>Host: logCtx([context], classification, true)
   *   Composite->>Composite: normalize steps/results and rehydrate cache
   *   loop until all steps resolved
   *     Composite->>Composite: createCompositeStepContext and schedule callbacks
   *     Composite->>Host: check dependencies and lock conflicts
   *     Composite->>Host: persist current step and emit progress
   *     Composite->>Handler: runWithTaskLogContext(handler.run)
   *     activate Handler
   *     alt step succeeds
   *       Handler-->>Composite: output
   *       Composite->>Composite: flush logs, cache output
   *       Composite->>Host: persist step result and emit progress
   *     else step fails
   *       Handler-->>Composite: error
   *       Composite->>Composite: retry with backoff until maxAttempts
   *       Composite->>Handler: catch hook when canFail under ambient context
   *       Composite->>Host: persist FAILED result and error state
   *     end
   *     deactivate Handler
   *   end
   *   Composite-->>Engine: { stepResults }
   *   deactivate Composite
   */
  async runComposite(task: TaskModel, context: TaskContext): Promise<any> {
    const { ctx } = (
      await this.host.logCtx([context], task.classification, true)
    ).for(this.runComposite);
    let steps = this.normalizeSteps(task.steps);
    let idx = task.currentStep ?? 0;
    const results = this.normalizeStepResults(task.stepResults);
    const maxConcurrentSteps = this.getCompositeStepConcurrencyLimit();
    const canBatchConcurrentSteps = maxConcurrentSteps > 1;

    const cacheResult = (key: string, value: any) => {
      context.cacheResult(key, value);
      if (ctx instanceof TaskContext && ctx !== context) {
        ctx.cacheResult(key, value);
      }
    };

    const refreshFromTask = () => {
      steps = this.normalizeSteps(task.steps);
      for (let i = 0; i < results.length; i += 1) {
        const existing = results[i];
        if (existing?.status === TaskStatus.SUCCEEDED) {
          const prevStep = steps[i];
          if (!prevStep) continue;
          const cacheKey = `${task.id}:step:${i}`;
          cacheResult(prevStep.classification, existing.output);
          cacheResult(cacheKey, existing.output);
        }
      }
    };

    const scheduleCompositeSteps = (
      stepIndex: number,
      taskStepContext: TaskContext
    ) => {
      taskStepContext.cache.put(
        "scheduleCompositeSteps",
        async (newSteps: TaskStepSpecModel[], ctx: TaskContext) => {
          const log = ctx.logger.for("scheduleSteps.afterCurrent");
          const normalizedNewSteps = this.normalizeSteps(newSteps);
          if (!normalizedNewSteps.length) return;
          const currentSteps = this.normalizeSteps(task.steps);
          const insertionIndex = Math.min(stepIndex + 1, currentSteps.length);
          currentSteps.splice(insertionIndex, 0, ...normalizedNewSteps);
          task.steps = currentSteps;
          const persisted = await this.host.tasks.update(task, context);
          Object.assign(task, persisted);
          refreshFromTask();
          log.verbose(
            `Inserted ${normalizedNewSteps.length} steps at index ${insertionIndex}`
          );
          const updateEvent = await this.host.persistEvent(
            context,
            task.id,
            TaskEventType.UPDATE,
            {
              status: "update",
              currentStep: stepIndex,
              totalSteps: steps.length,
              output: {
                added: normalizedNewSteps.length,
                insertionIndex,
              },
            }
          );
          this.host.bus.emit(updateEvent, context);
        }
      );

      taskStepContext.cache.put(
        "scheduleCompositeStepsAtEnd",
        async (newSteps: TaskStepSpecModel[], ctx: TaskContext) => {
          const log = ctx.logger.for("scheduleSteps.atEnd");
          const normalizedNewSteps = this.normalizeSteps(newSteps);
          if (!normalizedNewSteps.length) return;
          const currentSteps = this.normalizeSteps(task.steps);
          const insertionIndex = currentSteps.length;
          currentSteps.push(...normalizedNewSteps);
          task.steps = currentSteps;
          const persisted = await this.host.tasks.update(task, context);
          Object.assign(task, persisted);
          refreshFromTask();
          log.verbose(
            `Appended ${normalizedNewSteps.length} steps at tail (index ${insertionIndex})`
          );
          const updateEvent = await this.host.persistEvent(
            context,
            task.id,
            TaskEventType.UPDATE,
            {
              status: "update",
              currentStep: stepIndex,
              totalSteps: steps.length,
              output: {
                added: normalizedNewSteps.length,
                insertionIndex,
              },
            }
          );
          this.host.bus.emit(updateEvent, context);
        }
      );
    };

    const runSingleStep = async (
      stepIndex: number,
      concurrent = false
    ): Promise<void> => {
      const step = steps[stepIndex];
      const handler = this.host.registry.get(step.classification);
      if (!handler) {
        throw new Error(
          `No task handler registered for composite step: ${step.classification}`
        );
      }

      const taskStepContext = this.createCompositeStepContext(
        context,
        stepIndex,
        concurrent
      );
      scheduleCompositeSteps(stepIndex, taskStepContext);

      const dependencies = this.normalizeDependencies(step.dependsOn);
      const dependenciesSatisfied = await this.areDependenciesSatisfied(
        dependencies,
        taskStepContext
      );
      if (!dependenciesSatisfied) {
        taskStepContext.reschedule(
          new Date(Date.now() + this.host.config.pollMsIdle),
          `Waiting dependencies for step ${stepIndex} (${step.classification})`
        );
      }

      const lockConflict = await this.hasLockConflict(
        task,
        stepIndex,
        taskStepContext
      );
      if (lockConflict) {
        taskStepContext.reschedule(
          new Date(Date.now() + this.host.config.pollMsIdle),
          `Waiting lock for step ${stepIndex} (${step.classification})`
        );
      }

      await this.withStepWriteLock(taskStepContext, async () => {
        task.currentStep = stepIndex;
        const persistedCurrent = await this.host.tasks.update(task, context);
        Object.assign(task, persistedCurrent);
      });
      await taskStepContext.progress({
        currentStep: stepIndex,
        totalSteps: steps.length,
      });

      await taskStepContext.pipe([
        LogLevel.info,
        `Composite step ${stepIndex + 1}/${steps.length}: ${step.classification}`,
      ]);

      const stepMaxAttempts = step.maxAttempts ?? 1;
      let stepAttempt = 0;
      let lastStepErr: any;

      while (stepAttempt < stepMaxAttempts) {
        try {
          const out = await runWithTaskLogContext(
            {
              logger: taskStepContext.logger,
              flush: () => taskStepContext.flush(),
            },
            () => handler.run(step.input, taskStepContext)
          );
          await taskStepContext.flush();

          const now = new Date();
          results[stepIndex] = new TaskStepResultModel({
            status: TaskStatus.SUCCEEDED,
            output: out,
            attempt: stepAttempt + 1,
            createdAt: now,
            updatedAt: now,
          });
          const cacheKey = `${task.id}:step:${stepIndex}`;
          cacheResult(step.classification, out);
          cacheResult(cacheKey, out);

          await this.withStepWriteLock(taskStepContext, async () => {
            task.stepResults = results;
            task.currentStep = this.recalculateCompositeCurrentStep(
              steps,
              results
            );
            const persisted = await this.host.tasks.update(task, context);
            Object.assign(task, persisted);
          });

          await this.host.emitProgress(taskStepContext, task.id, {
            currentStep: task.currentStep ?? stepIndex + 1,
            totalSteps: steps.length,
            output: out,
          });
          lastStepErr = undefined;
          break;
        } catch (err: any) {
          stepAttempt += 1;
          lastStepErr = err;
          if (stepAttempt < stepMaxAttempts) {
            const stepBackoff = this.host.normalizeBackoff(
              step.backoff ?? task.backoff
            );
            const delay = computeBackoffMs(stepAttempt, stepBackoff);
            await taskStepContext.pipe(
              LogLevel.warn,
              `Composite step ${stepIndex} attempt ${stepAttempt}/${stepMaxAttempts} failed, retrying in ${delay}ms`,
              { classification: step.classification, attempt: stepAttempt, delay }
            );
            await sleep(delay);
            await taskStepContext.heartbeat();
          }
        }
      }

      if (lastStepErr) {
        const now = new Date();
        const canFail = step.canFail === true;
        const serializedErr = serializeError(lastStepErr);
        results[stepIndex] = new TaskStepResultModel({
          status: TaskStatus.FAILED,
          error: serializedErr,
          attempt: stepAttempt,
          createdAt: now,
          updatedAt: now,
        });
        if (canFail) {
          try {
            await runWithTaskLogContext(
              {
                logger: taskStepContext.logger,
                flush: () => taskStepContext.flush(),
              },
              () => handler.catch?.(step.input, lastStepErr, taskStepContext)
            );
          } catch (catchErr) {
            taskStepContext.logger.warn(
              "composite step catch() hook failed",
              { error: catchErr }
            );
          }
        }

        await this.withStepWriteLock(taskStepContext, async () => {
          task.stepResults = results;
          task.error = canFail ? undefined : serializedErr;
          task.currentStep = this.recalculateCompositeCurrentStep(
            steps,
            results
          );
          const persisted = await this.host.tasks.update(task, context);
          Object.assign(task, persisted);
        });

        if (!canFail) {
          throw lastStepErr;
        }
      }
    };

    const runConcurrentBatch = async (indices: number[]): Promise<void> => {
      const batch = indices.map((stepIndex) => runSingleStep(stepIndex, true));
      const settled = await Promise.allSettled(batch);
      const hardFailure = settled.find((result) => result.status === "rejected");
      if (hardFailure && hardFailure.status === "rejected") {
        throw hardFailure.reason;
      }
    };

    refreshFromTask();

    while (idx < steps.length) {
      const step = steps[idx];
      if (this.isConcurrentCompositeStep(step) && canBatchConcurrentSteps) {
        const batchLock = step.lock;
        const batchIndices = [idx];
        for (
          let cursor = idx + 1;
          cursor < steps.length && batchIndices.length < maxConcurrentSteps;
          cursor += 1
        ) {
          const candidate = steps[cursor];
          if (!this.isConcurrentCompositeStep(candidate)) break;
          if (candidate.lock !== batchLock) break;
          if (candidate.dependsOn?.length) break;
          batchIndices.push(cursor);
        }

        if (batchIndices.length > 1) {
          await runConcurrentBatch(batchIndices);
          steps = this.normalizeSteps(task.steps);
          idx = this.recalculateCompositeCurrentStep(steps, results);
          continue;
        }
      }

      await runSingleStep(idx);
      steps = this.normalizeSteps(task.steps);
      idx = this.recalculateCompositeCurrentStep(steps, results);
    }

    return { stepResults: results };
  }
}
