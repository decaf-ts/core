import { Context } from "../persistence/Context";
import { TaskFlags } from "./types";
import { TaskLogger } from "./logging";
import { DateTarget } from "@decaf-ts/decorator-validation";
import { TaskErrorModel } from "./models/TaskErrorModel";
import { TaskStatus } from "./constants";
import { serializeError } from "./utils";
import { TaskStateChangeError, TaskStateChangeRequest } from "./TaskStateChangeError";
import { TaskStepSpecModel } from "./models/TaskStepSpecModel";
import { InternalError } from "@decaf-ts/db-decorators";
import { Lock } from "@decaf-ts/transactional-decorators";

export class TaskContext extends Context<TaskFlags> {
  get taskId(): string {
    return this.get("taskId");
  }

  override get logger(): TaskLogger<any> {
    return super.logger;
  }

  get step(): number | undefined {
    return this.getOrUndefined("step" as any) as any;
  }

  setStep(step?: number): void {
    this.cache.put("step" as any, step as any);
  }

  get pipe(): TaskFlags["pipe"] {
    const fn = this.get("pipe") as any;
    return fn.bind(this);
  }

  /**
   * @description Invokes the cached task log flush closure using this context as `this`.
   * @summary When a `flush` flag is present and callable, invokes it with this {@link TaskContext} as `this` so the closure can read `this.logger` and `this.pipe`; when no callable flush flag is configured it returns `undefined` instead of throwing.
   * @returns {Promise<void> | undefined} The result of the configured flush callback, or `undefined` when none is configured.
   */
  flush() {
    const flush = this.get("flush") as any;
    return typeof flush === "function" ? flush.call(this) : undefined;
  }

  get attempt(): number {
    return this.get("attempt");
  }
  get progress(): (data: any) => Promise<void> {
    return this.get("progress");
  }

  get heartbeat(): () => Promise<void> {
    return this.get("heartbeat");
  }

  get stepWriteLock(): Lock {
    return this.get("stepWriteLock") as Lock;
  }

  cacheResult(taskId: string, payload: any) {
    const cache =
      (this.cache.has("resultCache") && this.cache.get("resultCache")) ||
      ({} as Record<string, any>);
    cache[taskId] = payload;
    this.cache.put("resultCache", cache);
  }

  protected changeState(status: TaskStatus, payload?: Partial<TaskStateChangeRequest>): never {
    throw new TaskStateChangeError({
      status,
      ...payload,
    });
  }

  cancel(
    reason?: string | Error | TaskErrorModel,
    details?: any
  ): never {
    this.changeState(TaskStatus.CANCELED, {
      error: this.toTaskError(reason, details),
    });
  }

  retry(reason?: string | Error | TaskErrorModel): never {
    this.changeState(TaskStatus.WAITING_RETRY, {
      error: this.toTaskError(reason),
    });
  }

  reschedule(
    when: DateTarget,
    reason?: string | Error | TaskErrorModel
  ): never {
    const scheduledTo: Date = when instanceof Date ? when : when.build();
    this.changeState(TaskStatus.SCHEDULED, {
      error: this.toTaskError(reason),
      scheduledTo,
    });
  }

  private toTaskError(
    value?: string | Error | TaskErrorModel,
    details?: any
  ): TaskErrorModel | undefined {
    if (!value && !details) return undefined;
    if (value instanceof TaskErrorModel) return value;
    if (value instanceof Error) return serializeError(value);
    return new TaskErrorModel({
      message: String(value ?? "Task requested state change"),
      details,
    });
  }

  get resultCache() {
    return this.get("resultCache");
  }

  scheduleSteps(...steps: (TaskStepSpecModel | Partial<TaskStepSpecModel>)[]) {
    const normalized = (steps ?? []).map((step) =>
      step instanceof TaskStepSpecModel ? step : new TaskStepSpecModel(step)
    );
    return {
      afterCurrent: async (ctx: TaskContext): Promise<void> => {
        const scheduler = this.getOrUndefined("scheduleCompositeSteps");
        if (!scheduler) {
          throw new InternalError(
            "scheduleSteps().afterCurrent() is only available while running a composite task step"
          );
        }
        await scheduler(normalized, ctx);
      },
      atEnd: async (ctx: TaskContext): Promise<void> => {
        const scheduler = this.getOrUndefined("scheduleCompositeStepsAtEnd");
        if (!scheduler) {
          throw new InternalError(
            "scheduleSteps().atEnd() is only available while running a composite task step"
          );
        }
        await scheduler(normalized, ctx);
      },
    };
  }

  constructor(ctx?: Context<any>) {
    super(ctx);
  }

  /**
   * Keys that hold per-step state. They are kept local to a step context so that
   * concurrently running composite steps do not overwrite each other's values.
   */
  static readonly STEP_LOCAL_KEYS: readonly string[] = [
    "step",
    "logger",
    "scheduleCompositeSteps",
    "scheduleCompositeStepsAtEnd",
  ];

  /**
   * @description Creates the context for a composite step.
   * @summary The step context shares the parent's cache: every flag, override and cached value
   * is read from and written to the shared task context (so whatever a step accumulates is seen
   * by the following steps). Only {@link TaskContext.STEP_LOCAL_KEYS} live in a per-step overlay.
   */
  static forStep(parent: Context<any>, step: number): TaskContext {
    const shared = (parent as any).cache;
    const local: Record<string | symbol, any> = {};
    const isLocal = (p: string | symbol) =>
      typeof p === "string" && TaskContext.STEP_LOCAL_KEYS.includes(p);
    const descriptor = (value: any): PropertyDescriptor => ({
      value,
      writable: true,
      enumerable: true,
      configurable: true,
    });
    const view = new Proxy(shared, {
      get: (target, p, receiver) =>
        isLocal(p) && p in local ? local[p] : Reflect.get(target, p, receiver),
      has: (target, p) => (isLocal(p) && p in local) || Reflect.has(target, p),
      set: (target, p, value) => {
        if (isLocal(p)) {
          local[p] = value;
          return true;
        }
        return Reflect.set(target, p, value);
      },
      defineProperty: (target, p, desc) => {
        if (!isLocal(p)) return Reflect.defineProperty(target, p, desc);
        local[p] = desc.get ? desc.get() : desc.value;
        return true;
      },
      deleteProperty: (target, p) => {
        if (!isLocal(p)) return Reflect.deleteProperty(target, p);
        delete local[p];
        return true;
      },
      ownKeys: (target) =>
        Array.from(new Set([...Reflect.ownKeys(target), ...Reflect.ownKeys(local)])),
      getOwnPropertyDescriptor: (target, p) =>
        isLocal(p) && p in local
          ? descriptor(local[p])
          : Reflect.getOwnPropertyDescriptor(target, p),
    });

    const ctx = new TaskContext();
    Object.defineProperty(ctx, "cache", {
      value: view,
      writable: false,
      enumerable: false,
      configurable: true,
    });
    const logger = parent.logger as TaskLogger<any> | undefined;
    return ctx.accumulate({
      step,
      // a view over the same task logger that tags buffered entries with this step
      ...(logger instanceof TaskLogger ? { logger: logger.forStep(step) } : {}),
    }) as TaskContext;
  }
}
