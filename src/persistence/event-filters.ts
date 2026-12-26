import { Constructor, Metadata } from "@decaf-ts/decoration";
import {
  BulkCrudOperationKeys,
  InternalError,
  OperationKeys,
} from "@decaf-ts/db-decorators";
import { AllOperationKeys, EventIds, ObserverFilter } from "./types";
import { Model, ModelConstructor } from "@decaf-ts/decorator-validation";
import { tableName as getTableName } from "../model/introspection";
import {
  ContextualArgs,
  ContextualLoggedClass,
} from "../utils/ContextualLoggedClass";
import { TransactionOperationKeys } from "./constants";
import type { Repo } from "../repository/Repository";

/**
 * @description Checks whether an observer event targets a given model class
 * @summary Resolves the event target to a persistence table and compares it
 * with the model's table. Event targets can be a model constructor (local
 * adapter dispatch), a table name, or a registered model name (the string
 * format used when events cross a process boundary, such as SSE dispatch).
 * Matching by table also lets model subclasses sharing a `@table` observe each
 * other's events.
 * @param {Constructor | string} target - The event target (constructor, table name, or model name)
 * @param {Constructor} model - The model class being observed
 * @return {boolean} True when the event belongs to the model's table
 * @function eventTargetMatchesModel
 * @memberOf module:core.persistence
 */
export function eventTargetMatchesModel(
  target: Constructor | string,
  model: Constructor
): boolean {
  const tableName = getTableName(model);
  if (typeof target === "string") {
    if (target === tableName) return true;
    const registered = Model.get(target) as Constructor | undefined;
    return !!registered && getTableName(registered) === tableName;
  }
  if (getTableName(target) === tableName) return true;
  return Metadata.constr(target) === Metadata.constr(model);
}

export function onlyOnCreate(clazz: ModelConstructor<any>) {
  return onlyOnFilter(clazz, [
    OperationKeys.CREATE,
    BulkCrudOperationKeys.CREATE_ALL,
  ]);
}

export function onlyOnUpdate(clazz: ModelConstructor<any>) {
  return onlyOnFilter(clazz, [
    OperationKeys.UPDATE,
    BulkCrudOperationKeys.UPDATE_ALL,
  ]);
}

export function onlyOnDelete(clazz: ModelConstructor<any>) {
  return onlyOnFilter(clazz, [
    OperationKeys.DELETE,
    BulkCrudOperationKeys.DELETE_ALL,
  ]);
}

export function onlyOnTransactional(clazz: ModelConstructor<any>) {
  return onlyOnFilter(clazz, TransactionOperationKeys);
}

export function onlyOnSingle(clazz: ModelConstructor<any>) {
  return onlyOnFilter(clazz, Object.values(OperationKeys));
}

export function onlyOnBulk(clazz: ModelConstructor<any>) {
  return onlyOnFilter(clazz, Object.values(BulkCrudOperationKeys));
}

export function onlyOnFilter(
  clazz: ModelConstructor<any>,
  ops: AllOperationKeys[]
): ObserverFilter {
  return (
    table: Constructor | string,
    event: AllOperationKeys,
    id: EventIds,
    ...args: ContextualArgs<any>
  ) => {
    if (typeof clazz === "string")
      throw new InternalError(
        `clazz cannot be string. This should be impossible`
      );
    const { log } = ContextualLoggedClass.prototype["logCtx"](
      args,
      onlyOnFilter
    );
    const target =
      typeof table === "string"
        ? table
        : getTableName(table) || `${table}`;
    log.silly(
      `filtering ${event} event for${table ? ` ${target}` : ``} ${id}`
    );
    return (
      eventTargetMatchesModel(table, clazz as unknown as Constructor) &&
      ops.includes(event)
    );
  };
}

export type AvailableFilters = typeof DefaultRepositoryFilters;

export const DefaultRepositoryFilters = {
  onlyOnCreate,
  onlyOnUpdate,
  onlyOnDelete,
  onlyOnTransactional,
  onlyOnSingle,
  onlyOnBulk,
};

export function getFilters<M extends Model>(
  repo: Repo<M>
): Record<keyof typeof DefaultRepositoryFilters, ObserverFilter> {
  const filters = Object.assign({}, DefaultRepositoryFilters);
  Object.entries(filters).forEach(([key, value]) => {
    (filters as any)[key] = value(repo.class) as ObserverFilter;
  });
  return filters as any;
}
