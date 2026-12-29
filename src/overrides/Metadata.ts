import "@decaf-ts/decoration";
import type { Model } from "@decaf-ts/decorator-validation";
import { OperationKeys } from "@decaf-ts/db-decorators";
import type { Adapter } from "../persistence";
import type { Constructor } from "@decaf-ts/decoration";
import type { ExtendedRelationsMetadata } from "../model";
import { Context } from "../persistence/Context";
import type { AdapterFlags } from "../persistence/types";
import { TaskHandler } from "../tasks/TaskHandler";
import { Migration } from "../migrations/types";

declare module "@decaf-ts/decoration" {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  export namespace Metadata {
    function tasks():
      | Record<string, Constructor<TaskHandler<any, any>>>
      | undefined;

    /**
     * @description Resolves a registered task handler constructor by task type.
     * @summary Looks up the handler registered for the given task type key in
     * the task-handler metadata registry populated by `@task(...)`. This is the
     * canonical lookup method; the former legacy lookup alias was removed.
     * @param {string} type - The task type key provided to `@task(...)`.
     * @returns {Constructor<TaskHandler<any, any>> | undefined} The registered task handler constructor, or `undefined` when no handler is registered for `type`.
     * @function taskHandlerFor
     * @memberOf module:core
     */
    function taskHandlerFor(
      type: string
    ): Constructor<TaskHandler<any, any>> | undefined;

    /**
     * @description Resolves a registered task handler constructor by task type.
     * @summary Retained master-compatible alias of `Metadata.taskHandlerFor`.
     * Looks up the handler registered for the given task type key in the
     * task-handler metadata registry populated by `@task(...)` using the same
     * own-property lookup as `Metadata.taskHandlerFor`.
     * @param {string} type - The task type key provided to `@task(...)`.
     * @returns {Constructor<TaskHandler<any, any>> | undefined} The registered task handler constructor, or `undefined` when `type` is not an own property of the task-handler metadata registry.
     * @function taskFor
     * @memberOf module:core
     */
    function taskFor(
      type: string
    ): Constructor<TaskHandler<any, any>> | undefined;

    function validationExceptions<M extends Model>(
      model: Constructor<M>,
      op: OperationKeys
    ): string[];

    /**
     * @description Resolves the `createdBy` property of a model.
     * @summary Reads the `@createdBy()` metadata for a model and returns the
     * property that stores the creating identity. The `Metadata` augmentation is
     * canonical; `Model.createdBy` is a retained alias.
     * @template M The model type extending Model.
     * @param {Constructor<M> | M} m - The model instance or constructor.
     * @returns {string} The `createdBy` property key.
     * @throws {InternalError} If the model has no `@createdBy()` metadata.
     * @function createdBy
     * @memberOf module:core
     */
    function createdBy<M extends Model>(m: Constructor<M> | M): keyof M;

    /**
     * @description Resolves the `updatedBy` property of a model.
     * @summary Reads the `@updatedBy()` metadata for a model and returns the
     * property that stores the updating identity. The `Metadata` augmentation is
     * canonical; `Model.updatedBy` is a retained alias.
     * @template M The model type extending Model.
     * @param {Constructor<M> | M} m - The model instance or constructor.
     * @returns {string} The `updatedBy` property key.
     * @throws {InternalError} If the model has no `@updatedBy()` metadata.
     * @function updatedBy
     * @memberOf module:core
     */
    function updatedBy<M extends Model>(m: Constructor<M> | M): keyof M;

    function migrationsFor<
      A extends Adapter<CONF, CONN, QUERY, CONTEXT>,
      CONF,
      CONN,
      QUERY,
      FLAGS extends AdapterFlags = AdapterFlags,
      CONTEXT extends Context<FLAGS> = Context<FLAGS>,
    >(adapter?: A): Constructor<Migration<any, A>>[];

    function migrations(): [string, Constructor<Migration<any, any>>][];

    function relations<M extends Model>(
      m: Constructor<M>
    ): string[] | undefined;
    function relations<M extends Model>(
      m: Constructor<M>,
      prop: keyof M
    ): ExtendedRelationsMetadata;
    function relations<M extends Model>(
      m: Constructor<M>,
      prop?: keyof M
    ): string[] | ExtendedRelationsMetadata | undefined;
  }
}
