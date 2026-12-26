import { Constructor, Metadata } from "@decaf-ts/decoration";
import type { Model } from "@decaf-ts/decorator-validation";
import { DBKeys, InternalError, OperationKeys } from "@decaf-ts/db-decorators";
import { PersistenceKeys } from "./constants";
import { Adapter } from "./Adapter";
import { type Migration } from "../migrations/types";
import { TaskHandler } from "../tasks/TaskHandler";
import { TasksKey } from "../tasks/constants";
import type { Service } from "../services/services";
import type { Repository } from "../repository/Repository";
import { nestedRelations } from "../model/introspection";

/**
 * @description Lists registered task handlers
 * @summary Returns the task handler registry metadata keyed by task type, or `undefined` when no tasks are registered.
 * @returns {Object|undefined} The task handler registry, or `undefined`.
 * @function tasks
 * @memberOf module:core
 */
export function tasks():
  | Record<string, Constructor<TaskHandler<any, any>>>
  | undefined {
  return Metadata["innerGet"](Symbol.for(TasksKey));
}

/**
 * @description Resolves the task handler for a task type
 * @summary Looks up the task handler registered under the given type key.
 * @param {string} type - The task type key.
 * @returns {any} The task handler constructor, or `undefined` when not registered.
 * @function taskHandlerFor
 * @memberOf module:core
 */
export function taskHandlerFor(
  type: string
): Constructor<TaskHandler<any, any>> | undefined {
  const meta = tasks();
  return meta && Object.prototype.hasOwnProperty.call(meta, type)
    ? meta[type]
    : undefined;
}

/**
 * @description Lists properties excluded from validation for an operation
 * @summary Returns the model's declared no-validation properties for the operation plus nested relation paths for create and update operations, deduplicated.
 * @template M The model type.
 * @param {Constructor<M>} model - The model constructor to inspect.
 * @param {OperationKeys} op - The persistence operation.
 * @returns {string[]} The property names exempt from validation.
 * @function validationExceptions
 * @memberOf module:core
 */
export function validationExceptions<M extends Model>(
  model: Constructor<M>,
  op: OperationKeys
): string[] {
  const noValidation: string[] =
    Metadata.get(model, PersistenceKeys.NO_VALIDATE) || [];
  const novalidationEntries = Object.entries(noValidation)
    .filter(([, val]) => val.includes(op))
    .map(([key]) => key);
  let nestedRels: string[] = [];
  if (op === OperationKeys.CREATE || op === OperationKeys.UPDATE)
    nestedRels = nestedRelations(model) as string[];
  return [...new Set([...novalidationEntries, ...nestedRels])];
}

/**
 * @description Lists migrations for an adapter
 * @summary Resolves the adapter (defaulting to the current adapter) and returns its registered migration constructors. Throws when no adapter is available.
 * @template A The adapter type.
 * @param {A} [adapter] - Optional adapter; defaults to the current adapter.
 * @returns {Array<Constructor<Migration<any, A>>>} The migration constructors registered for the adapter.
 * @function migrationsFor
 * @memberOf module:core
 */
export function migrationsFor<A extends Adapter<any, any, any, any>>(
  adapter?: A
): Constructor<Migration<any, A>>[] {
  adapter = adapter ?? (Adapter.current as A);
  if (!adapter) throw new InternalError(`Could not get adapter for migrations`);
  const migrations = Metadata["innerGet"](
    Symbol.for(PersistenceKeys.MIGRATION),
    adapter.alias
  );
  return migrations.map(
    (m: { class: Constructor<Migration<any, A>> }) => m.class
  );
}

/**
 * @description Lists all registered migrations
 * @summary Returns every registered migration as a `[name, constructor]` tuple across adapters.
 * @returns {Array<Array<any>>} The registered migrations.
 * @function migrations
 * @memberOf module:core
 */
export function migrations(): [string, Constructor<Migration<any, any>>][] {
  const migrations: Record<
    string,
    Record<string, Constructor<Migration<any, any>>>
  > = Metadata["innerGet"](
    Symbol.for([PersistenceKeys.MIGRATION, PersistenceKeys.BY_KEY].join("-"))
  );
  return Object.values(migrations)
    .flat()
    .map((m) => [m.class.name, m.class]);
}

/**
 * @description Lists registered services
 * @summary Returns the services registry keyed by service name.
 * @returns {Record<string, Constructor<S>>} The registered service constructors.
 * @function services
 * @memberOf module:core
 */
export function services<S extends Service>(): Record<
  string,
  Constructor<S>
> {
  return Metadata["innerGet"](Symbol.for(PersistenceKeys.SERVICE)) as Record<
    string,
    Constructor<S>
  >;
}

/**
 * @description Lists registered repositories
 * @summary Returns the repositories registry keyed by repository name.
 * @returns {Record<string, Constructor<R>>} The registered repository constructors.
 * @function repositories
 * @memberOf module:core
 */
export function repositories<R extends Repository<any, any>>(): Record<
  string,
  Constructor<R>
> {
  return Metadata["innerGet"](Symbol.for(DBKeys.REPOSITORY)) as Record<
    string,
    Constructor<R>
  >;
}
