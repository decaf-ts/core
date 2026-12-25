import { ITaskHandler } from "./types";
import { TasksKey } from "./constants";
import { Metadata } from "@decaf-ts/decoration";
import { InternalError, wrapMethodWithContext } from "@decaf-ts/db-decorators";
import { AbsContextual, ContextualArgs } from "../utils/ContextualLoggedClass";
import { TaskContext } from "./TaskContext";
import { Logger } from "@decaf-ts/logging";
import { currentTaskLogContext } from "./ambient";

/**
 * @description Abstract base class for task handlers bound to a `@task` classification.
 * @summary Handlers declare their task classification with `@task(key)` and implement `run(input, ctx)` to execute the task. The constructor wraps `run` with contextual logging pre/post hooks (`runPrefix`/`runSuffix`). While the engine executes a handler it installs an ambient task log context via {@link runWithTaskLogContext}; the overridden {@link TaskHandler.log} getter resolves to that ambient task/step logger so `this.log` records into the task buffer. Accessing `this.log` outside an ambient execution (for example in a constructor or property initializer) falls back to the inherited {@link LoggedClass} logger, and explicit `Logging.for(...)` calls are unaffected by the ambient context and will not route into the task logger.
 * @template I - The task input payload type.
 * @template O - The task output payload type.
 * @class TaskHandler
 * @extends {AbsContextual<TaskContext>}
 * @implements {ITaskHandler<I, O>}
 * @example
 * ```typescript
 * import { TaskContext, TaskHandler, task } from "@decaf-ts/core/tasks";
 *
 * @task("greeting")
 * class GreetingTask extends TaskHandler<{ name: string }, string> {
 *   async run(input: { name: string }, ctx: TaskContext): Promise<string> {
 *     this.log.info(`greeting ${input.name}`);
 *     return `Hello ${input.name}`;
 *   }
 * }
 * ```
 */
export abstract class TaskHandler<I, O>
  extends AbsContextual<TaskContext>
  implements ITaskHandler<I, O>
{
  private _type?: string;

  /**
   * @description Resolves the logger for handler logging, preferring the ambient task/step logger.
   * @summary When an ambient task log context is installed by the engine, returns a child of the ambient logger bound to this handler instance (`ambient.logger.for(this)`), so `this.log` inside `run`/`catch` writes into the active task or step buffer. Otherwise falls back to the inherited `LoggedClass` logger. Because the getter is evaluated on every access, capturing `this.log` into a variable outside the ambient execution (constructor, field initializer, or before `run`) captures the fallback logger; explicitly constructing loggers with `Logging.for(...)` likewise bypasses the ambient context.
   * @returns {Logger} The ambient task/step logger bound to this handler, or the inherited logger when no ambient context is active.
   */
  protected override get log(): Logger {
    const ambient = currentTaskLogContext();
    if (ambient) return ambient.logger.for(this as any);
    return super.log;
  }

  /**
   * @description Returns the task classification read from the `@task` metadata.
   * @summary Lazily reads the handler's task type from the `TasksKey` metadata (supporting both a string value and a `{ type }` object) and caches it. Throws when the class has no `@task` annotation.
   * @returns {string} The task classification key.
   * @throws {InternalError} When no task type annotation is present on the handler class.
   */
  get type() {
    if (!this._type) {
      const meta = Metadata.get(this.constructor as any, TasksKey);
      if (typeof meta === "string") {
        this._type = meta;
      } else if (meta && typeof meta.type === "string") {
        this._type = meta.type;
      }
    }
    if (!this._type)
      throw new InternalError(
        `No type annotation for this handler found. did you use @task()?`
      );
    return this._type;
  }

  protected constructor() {
    super();
    wrapMethodWithContext(
      this,
      this.runPrefix.bind(this),
      this.run.bind(this),
      this.runSuffix.bind(this),
      this.run.name
    );
  }

  /**
   * @description Runs the contextual pre-hook before {@link TaskHandler.run}.
   * @summary Resolves the contextual logger and task context from the passed args and logs that the task is starting on the current attempt. Returns the input followed by the resolved contextual args so the wrapped `run` receives the same context.
   * @param {I} input - The task input payload.
   * @param {...ContextualArgs<TaskContext>} args - Contextual arguments supplied by the task engine.
   * @returns {Promise<Array>} The original input prefixed to the resolved contextual args.
   */
  protected async runPrefix(input: I, ...args: ContextualArgs<TaskContext>) {
    const { log, ctx, ctxArgs } = this.logCtx(args, this.runPrefix);
    log.info(`Running task ${ctx.taskId} attempt ${ctx.attempt}`);
    return [input, ...ctxArgs];
  }

  /**
   * @description Runs the contextual post-hook after {@link TaskHandler.run} resolves.
   * @summary Logs that the task concluded on the current attempt and returns the handler output unchanged.
   * @param {O} output - The output produced by the handler run.
   * @param {TaskContext} ctx - The task context for the completed execution.
   * @returns {O} The unmodified handler output.
   */
  protected runSuffix(output: O, ctx: TaskContext) {
    const { log } = this.logCtx([ctx], this.runPrefix);
    log.info(`Concluded task ${ctx.taskId} attempt ${ctx.attempt}`);
    return output;
  }

  /**
   * @description Default no-op error hook invoked when {@link TaskHandler.run} throws.
   * @summary Subclasses can override this hook to add custom error handling or cleanup; the default implementation ignores its arguments and returns without throwing.
   * @param {I} input - The input the failing run received.
   * @param {unknown} error - The error raised by the handler.
   * @param {TaskContext} ctx - The task context of the failing execution.
   * @returns {Promise<void>} Resolves when the hook completes.
   */
  async catch(input: I, error: unknown, ctx: TaskContext): Promise<void> {
    void input;
    void error;
    void ctx;
    // Default no-op hook for custom error handling in handlers.
  }

  /**
   * @description Executes the task for the given input and task context.
   * @summary Implemented by concrete task handlers. The method is wrapped by the constructor so `runPrefix` runs before it and `runSuffix` runs after it, and is executed under an ambient task log context by the engine. Throwing a task state change error (for example via {@link TaskContext.cancel}, `retry` or `reschedule`) requests a state transition instead of a plain failure.
   * @param {I} input - The task input payload.
   * @param {TaskContext} ctx - The task context carrying identity, logger and helpers.
   * @returns {Promise<O>} A promise resolving with the handler output.
   */
  abstract run(input: I, ctx: TaskContext): Promise<O>;
}
