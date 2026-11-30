import { Constructor, Metadata } from "@decaf-ts/decoration";
import { Model, ValidationKeys } from "@decaf-ts/decorator-validation";
import { DBKeys, InternalError, OperationKeys } from "@decaf-ts/db-decorators";
import { Adapter } from "../persistence/Adapter";

import { INDEX_SELF, PersistenceKeys } from "../persistence/constants";
import { type ExtendedRelationsMetadata } from "../model";
import { SequenceOptions } from "../interfaces/SequenceOptions";
import { IndexMetadata } from "../repository/types";
import { Repository } from "../repository/Repository";
import { Injectables } from "@decaf-ts/injectable-decorators";
import { Service } from "../services/services";
import { TaskHandler } from "../tasks/TaskHandler";
import { TasksKey } from "../tasks/constants";
import { type Migration } from "../migrations/types";

(Metadata as any).tasks = function tasks():
  Record<string, Constructor<TaskHandler<any, any>>> | undefined {
  return Metadata["innerGet"](Symbol.for(TasksKey));
}.bind(Metadata);

(Metadata as any).taskFor = function taskFor(
  type: string
): Constructor<TaskHandler<any, any>> | undefined {
  const meta = Metadata.tasks();
  return meta ? meta[type] : undefined;
}.bind(Metadata);

(Metadata as any).validationExceptions = function validationExceptions<
  M extends Model,
>(this: Metadata, model: Constructor<M>, op: OperationKeys): string[] {
  const noValidation: string[] =
    Metadata.get(model, PersistenceKeys.NO_VALIDATE) || [];
  const novalidationEntries = Object.entries(noValidation)
    .filter(([, val]) => val.includes(op))
    .map(([key]) => key);
  let nestedRels: string[] = [];
  if (op === OperationKeys.CREATE || op === OperationKeys.UPDATE)
    nestedRels = Model.nestedRelations(model);
  return [...new Set([...novalidationEntries, ...nestedRels])];
}.bind(Metadata);

(Metadata as any).migrationsFor = function <
  A extends Adapter<any, any, any, any>,
>(adapter?: A): Constructor<Migration<any, A>>[] {
  adapter = adapter ?? (Adapter.current as A);
  if (!adapter) throw new InternalError(`Could not get adapter for migrations`);
  const migrations = Metadata["innerGet"](
    Symbol.for(PersistenceKeys.MIGRATION),
    adapter.alias
  );
  return migrations.map(
    (m: { class: Constructor<Migration<any, A>> }) => m.class
  );
}.bind(Metadata);

(Metadata as any).migrations = function migrations(): [
  string,
  Constructor<Migration<any, any>>,
][] {
  const migrations: Record<
    string,
    Record<string, Constructor<Migration<any, any>>>
  > = Metadata["innerGet"](
    Symbol.for([PersistenceKeys.MIGRATION, PersistenceKeys.BY_KEY].join("-"))
  );
  return Object.values(migrations)
    .flat()
    .map((m) => [m.class.name, m.class]);
}.bind(Metadata);

(Metadata as any).relations = function <M extends Model>(
  m: Constructor<M>,
  prop?: keyof M
): string[] | ExtendedRelationsMetadata | undefined {
  const meta = Metadata.get(m, PersistenceKeys.RELATIONS);
  if (!meta) return undefined;
  if (!prop) return Object.keys(meta);
  if (!meta[prop as string])
    throw new InternalError(
      `No relations metadata found for property ${prop as string}`
    );
  return meta[prop as string];
}.bind(Metadata);

(Model as any).relations = function <M extends Model>(
  m: Constructor<M> | M,
  prop?: keyof M
): string[] | ExtendedRelationsMetadata {
  return (
    Metadata.relations(
      m instanceof Model ? (m.constructor as Constructor<M>) : m,
      prop
    ) || []
  );
};

(Model as any).nestedRelations = function <M extends Model>(
  model: Constructor<M> | M,
  existingRelations: string[] = []
): string[] | ExtendedRelationsMetadata {
  let inner: string[] = [];
  const rels = Metadata.get(model as Constructor<M>, PersistenceKeys.RELATIONS);
  if (!rels || !Object.keys(rels).length)
    return [...new Set([...existingRelations])];
  for (const prop in rels) {
    const relationMeta = rels[prop] as any;
    if (relationMeta?.class && Model.relations(relationMeta.class)) {
      const innerModelRels = Model.relations(relationMeta.class) as string[];
      const innerModelDotRels = innerModelRels.map((r) => `${prop}.${r}`);
      existingRelations = [...existingRelations, ...innerModelDotRels];
      inner = Model.nestedRelations(relationMeta.class, existingRelations);
    }
  }
  return [...new Set([...existingRelations, ...inner])];
}.bind(Model);

(Model as any).generatedBySequence = function generatedBySequence<
  M extends Model,
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
>(model: M | Constructor<M>, prop?: keyof M): boolean {
  const constr =
    typeof model !== "function" ? (model.constructor as any) : model;
  const seq = Model.sequenceFor(constr);
  return !!seq.generated;
}.bind(Model);

(Model as any).fromTable = function fromTable<M extends Model>(
  tableName: string
): Constructor<M> {
  const meta = Metadata["innerGet"](Symbol.for(PersistenceKeys.TABLE));
  if (!meta || !meta[tableName] || !Model.get(meta[tableName].name))
    throw new InternalError(
      `No table metadata found for model. did you use @table()?`
    );
  return Model.get(meta[tableName].name) as Constructor<M>;
}.bind(Model);

(Metadata as any).createdBy = function createdBy<M extends Model>(
  model: M | Constructor<M>
): keyof M {
  const meta = Metadata.get(
    typeof model !== "function" ? (model.constructor as any) : model,
    PersistenceKeys.CREATED_BY
  );
  if (!meta)
    throw new InternalError(
      `No createdBy metadata found for model. did you use @createdBy()?`
    );
  return meta;
}.bind(Metadata);

(Metadata as any).updatedBy = function updatedBy<M extends Model>(
  model: M | Constructor<M>
): keyof M {
  const meta = Metadata.get(
    typeof model !== "function" ? (model.constructor as any) : model,
    PersistenceKeys.UPDATED_BY
  );
  if (!meta)
    throw new InternalError(
      `No updatedBy metadata found for model. did you use @updatedBy()?`
    );
  return meta;
}.bind(Metadata);

(Model as any).tableName = function <M extends Model>(
  model: Constructor<M> | M
): string {
  const obj =
    model instanceof Model ? Model.get(model.constructor.name) : model;

  if (!obj) throw new InternalError(`Unable to find model ${model}`);

  const meta = Metadata.get(
    model instanceof Model ? model.constructor : (model as any),
    PersistenceKeys.TABLE
  );

  if (meta) {
    return meta;
  }
  if (model instanceof Model) {
    return model.constructor.name;
  }
  return model.name;
};

(Model as any).columnName = function <M extends Model>(
  model: Constructor<M> | M,
  attribute: keyof M
): string {
  const metadata = Metadata.get(
    model instanceof Model ? model.constructor : (model as any),
    Metadata.key(PersistenceKeys.COLUMN, attribute as string)
  );
  return metadata ? metadata : (attribute as string);
};

(Model as any).defaultQueryAttributes = function defaultQueryAttributes<
  M extends Model,
>(m: Constructor<M> | M, useDefault = false): string[] {
  const constr = typeof m === "function" ? m : m.constructor;
  const meta = Metadata.get(
    constr as any,
    Metadata.key(PersistenceKeys.DEFAULT_QUERY_ATTR)
  );
  return meta ? meta : useDefault ? [Model.pk(m) as string] : [];
};

(Model as any).sequenceName = function <M extends Model>(
  model: M | Constructor<M>,
  ...args: string[]
): string {
  return [Model.tableName(model), ...args].join("_");
};

(Model as any).versionOf = function versionOf<M extends Model>(
  model: M
): number {
  const meta = Metadata.get(model.constructor as any) as any;

  // Prefer persistent version if present (for `@version(true)` / `@persistentVersion()`).
  const persistentMeta = meta?.[PersistenceKeys.PERSISTENT_VERSION];
  const persistentProp =
    persistentMeta && typeof persistentMeta === "object"
      ? (Object.keys(persistentMeta)[0] as keyof M | undefined)
      : undefined;

  const versionMeta = meta?.[DBKeys.VERSION];
  const versionProp =
    versionMeta && typeof versionMeta === "object"
      ? (Object.keys(versionMeta)[0] as keyof M | undefined)
      : undefined;

  const prop = (persistentProp ?? versionProp) as keyof M | undefined;
  if (!prop)
    throw new InternalError(`No version found for ${model.constructor.name}`);

  const version = (model as any)[prop];
  if (typeof version !== "number" || version < 1)
    throw new InternalError(`Invalid version number: ${version}`);
  return version;
}.bind(Model);

(Model as any).sequenceFor = function sequenceFor<M extends Model<boolean>>(
  model: Constructor<M> | M,
  property?: keyof M
): SequenceOptions {
  const target =
    typeof model !== "function" ? (model.constructor as any) : model;

  let key: string = PersistenceKeys.SEQUENCE;

  const pk = Model.pk(target);

  if (!property || String(property) === String(pk)) {
    property = pk as any;
    key = DBKeys.ID;
  }
  key = Metadata.key(key, property as string);

  const metadata = Metadata.get(target, key);
  if (!metadata)
    throw new InternalError(
      `No sequence options defined for property ${String(property)}. did you use @sequence() or @pk()?`
    );
  return metadata as SequenceOptions;
};

(Model as any).indexes = function indexes<M extends Model>(
  model: M | Constructor<M>
): Record<string, Record<string, IndexMetadata>> {
  const indexDecorators = Metadata.get(
    model instanceof Model ? model.constructor : (model as any),
    PersistenceKeys.INDEX
  );

  return Object.keys(indexDecorators || {}).reduce(
    (acum: Record<string, Record<string, IndexMetadata>>, attr: any) => {
      const variants = indexDecorators[attr] || {};
      acum[attr] = Object.keys(variants).reduce(
        (vacum: Record<string, IndexMetadata>, variant: string) => {
          const key =
            variant === INDEX_SELF
              ? PersistenceKeys.INDEX
              : `${PersistenceKeys.INDEX}_${variant}`;
          vacum[key] = variants[variant];
          return vacum;
        },
        {}
      );
      return acum;
    },
    {}
  );
};

(Injectables as any).services = function <S extends Service>(): Record<
  string,
  Constructor<S>
> {
  return Metadata["innerGet"](Symbol.for(PersistenceKeys.SERVICE)) as Record<
    string,
    Constructor<S>
  >;
};

(Injectables as any).repositories = function <
  R extends Repository<any, any>,
>(): Record<string, Constructor<R>> {
  return Metadata["innerGet"](Symbol.for(DBKeys.REPOSITORY)) as Record<
    string,
    Constructor<R>
  >;
};

/**
 * @description Merges two model instances into a new instance.
 * @summary Creates a new model instance by combining properties from an old model and a new model.
 * Properties from the new model override properties from the old model if they are defined.
 * @template {M} - Type extending Model
 * @param {M} oldModel - The original model instance
 * @param {M} model - The new model instance with updated properties
 * @return {M} A new model instance with merged properties
 */
(Model as any).merge = function merge<M extends Model>(
  oldModel: M,
  newModel: M,
  constructor?: Constructor<M>
): M {
  constructor = constructor || (oldModel.constructor as Constructor<M>);

  const isListRelation = (clazz: Constructor<M>, key: string): boolean => {
    try {
      return !!Metadata.get(
        clazz,
        Metadata.key(ValidationKeys.REFLECT, key, ValidationKeys.LIST)
      );
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
    } catch (e: unknown) {
      return false;
    }
  };

  const extract = (model: M) =>
    Object.entries(model).reduce((accum: Record<string, any>, [key, val]) => {
      // `undefined` means "not provided": the current value is kept. Explicit
      // `null` is handled below and clears the property.
      if (typeof val !== "undefined") accum[key] = val;
      return accum;
    }, {});

  const merged = new constructor(
    Object.assign({}, extract(oldModel), extract(newModel))
  );
  // An explicit `null` in the new model clears the property (e.g. the task
  // engine's `CLEARED`). For a list relation, `null` is equivalent to `[]`:
  // adapter backends cannot always persist `null` for a collection.
  for (const [key, val] of Object.entries(newModel)) {
    if (val !== null) continue;
    (merged as Record<string, any>)[key] = isListRelation(constructor, key)
      ? []
      : null;
  }
  return merged;
}.bind(Model);
