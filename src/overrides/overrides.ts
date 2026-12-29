/**
 * @description Static override module for core persistence metadata
 * @summary Restores the core `Model`, `Metadata`, and `Injectables` static
 * helpers by assigning them directly at import time. Importing `@decaf-ts/core`
 * loads this module before exporting the public barrels so every consumer sees
 * the complete static contract with no separate setup step. The former free
 * metadata-reader modules were folded into these static overrides and into
 * `overrides/ModelBuilderExtensions.ts`.
 * @memberOf module:core
 */
import { Constructor, Metadata } from "@decaf-ts/decoration";
import { Model } from "@decaf-ts/decorator-validation";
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

/**
 * @description Lists registered task handlers
 * @summary Reads the task-handler metadata bucket populated by `@task(...)`
 * and returns it keyed by task type.
 * @returns {Record<string, Constructor<TaskHandler<any, any>>> | undefined} The
 * registered task handlers, or `undefined` when none have been registered.
 * @function tasks
 * @memberOf module:core
 */
(Metadata as any).tasks = function tasks():
  Record<string, Constructor<TaskHandler<any, any>>> | undefined {
  return Metadata["innerGet"](Symbol.for(TasksKey));
}.bind(Metadata);

/**
 * @description Resolves a registered task handler constructor by task type.
 * @summary Looks up the handler registered for the given task type key in the
 * task-handler metadata registry populated by `@task(...)`. The lookup is an
 * own-property check (`Object.prototype.hasOwnProperty`), so inherited or
 * prototype keys (for example `toString` or `__proto__`) are not resolved and
 * yield `undefined`. This is the canonical lookup method; the former legacy
 * lookup alias was removed.
 * @param {string} type - The task type key provided to `@task(...)`.
 * @returns {Constructor<TaskHandler<any, any>> | undefined} The registered task handler constructor, or `undefined` when `type` is not an own property of the task-handler metadata registry.
 * @function taskHandlerFor
 * @memberOf module:core
 */
(Metadata as any).taskHandlerFor = function taskHandlerFor(
  type: string
): Constructor<TaskHandler<any, any>> | undefined {
  const meta = Metadata.tasks();
  return meta && Object.prototype.hasOwnProperty.call(meta, type)
    ? meta[type]
    : undefined;
}.bind(Metadata);

/**
 * @description Resolves a registered task handler constructor by task type.
 * @summary Retained master-compatible alias of `Metadata.taskHandlerFor`;
 * delegates to `Metadata.taskHandlerFor` and therefore applies the same
 * own-property lookup over the task-handler metadata registry populated by
 * `@task(...)`.
 * @param {string} type - The task type key provided to `@task(...)`.
 * @returns {Constructor<TaskHandler<any, any>> | undefined} The registered task handler constructor, or `undefined` when `type` is not an own property of the task-handler metadata registry.
 * @function taskFor
 * @memberOf module:core
 */
(Metadata as any).taskFor = function taskFor(
  type: string
): Constructor<TaskHandler<any, any>> | undefined {
  return (Metadata as any).taskHandlerFor(type);
}.bind(Metadata);

/**
 * @description Resolves the properties excluded from validation for an operation
 * @summary Collects the `@noValidateOn*()` property names whose metadata includes
 * `op`, and for create/update operations also includes nested relation paths
 * from `Model.nestedRelations`. The returned array is deduplicated.
 * @template M The model type extending `Model`.
 * @param {Constructor<M>} model - The model constructor to inspect.
 * @param {OperationKeys} op - The persistence operation being validated.
 * @returns {string[]} Property names excluded from validation for `op`.
 * @function validationExceptions
 * @memberOf module:core
 */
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

/**
 * @description Lists migration classes registered for an adapter
 * @summary Resolves the adapter from the argument or `Adapter.current`, reads
 * the adapter-scoped migration metadata, and returns the registered migration
 * constructors.
 * @template A The adapter type whose migrations are requested.
 * @param {A} [adapter] - Adapter instance; defaults to `Adapter.current`.
 * @returns {Array<Constructor<Migration<any, A>>>} The registered migration constructors.
 * @throws {InternalError} When no adapter is provided and no current adapter exists.
 * @function migrationsFor
 * @memberOf module:core
 */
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

/**
 * @description Lists all registered migrations
 * @summary Reads the by-key migration metadata bucket and returns `[name, class]`
 * entries for every registered migration.
 * @returns {Array<Array<*>>} Pairs of migration names and constructors.
 * @function migrations
 * @memberOf module:core
 */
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

/**
 * @description Reads relation metadata for a model
 * @summary Returns all relation property names when `prop` is omitted, the
 * relation metadata for `prop` when given, or `undefined` when the model has no
 * relations metadata.
 * @template M The model type.
 * @param {Constructor<M>} m - The model constructor to inspect.
 * @param {string} [prop] - Optional relation property to resolve.
 * @returns {string[] | ExtendedRelationsMetadata | undefined} Relation keys, the property relation metadata, or `undefined`.
 * @throws {InternalError} When `prop` is given but has no relation metadata.
 * @function relations
 * @memberOf module:core
 */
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

/**
 * @description Lists or resolves relation metadata for a model
 * @summary Delegates to `Metadata.relations`, accepting a model instance or
 * constructor and returning an empty list when no relations metadata exists.
 * @template M The model type.
 * @param {Constructor<M> | M} m - The model constructor or instance.
 * @param {string} [prop] - Optional relation property to resolve.
 * @returns {string[] | ExtendedRelationsMetadata} Relation keys or property relation metadata.
 * @function relations
 * @memberOf module:core
 */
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

/**
 * @description Recursively collects nested relation property paths
 * @summary Walks the relation metadata of `model` and its related model
 * constructors, merging dotted nested relation paths with `existingRelations`
 * and returning a deduplicated list.
 * @template M The model type.
 * @param {Constructor<M> | M} model - The model constructor or instance.
 * @param {string[]} [existingRelations=[]] - Paths accumulated by the caller.
 * @returns {string[] | ExtendedRelationsMetadata} Deduplicated nested relation paths.
 * @function nestedRelations
 * @memberOf module:core
 */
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

/**
 * @description Reports whether a model's sequence generates values
 * @summary Resolves the model's sequence options through `Model.sequenceFor`
 * and returns whether they are marked as generated.
 * @template M The model type.
 * @param {M | Constructor<M>} model - The model instance or constructor.
 * @param {string} [prop] - Optional property; sequence options are resolved for the primary key.
 * @returns {boolean} `true` when the resolved sequence is generated.
 * @function generatedBySequence
 * @memberOf module:core
 */
(Model as any).generatedBySequence = function generatedBySequence<
  M extends Model,
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
>(model: M | Constructor<M>, prop?: keyof M): boolean {
  const constr =
    typeof model !== "function" ? (model.constructor as any) : model;
  const seq = Model.sequenceFor(constr);
  return !!seq.generated;
}.bind(Model);

/**
 * @description Resolves a model constructor from its table name
 * @summary Looks up the table metadata for `tableName` and returns the
 * registered model constructor.
 * @template M The model type.
 * @param {string} tableName - The table name to resolve.
 * @returns {Constructor<M>} The model constructor registered for the table.
 * @throws {InternalError} When no table metadata exists for the name.
 * @function fromTable
 * @memberOf module:core
 */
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

/**
 * @description Resolves the `createdBy` property of a model.
 * @summary Reads the `@createdBy()` metadata for a model and returns the
 * property that stores the creating identity. This runtime function lives on
 * `Metadata`; `Model.createdBy` is a retained alias.
 * @template M The model type extending Model.
 * @param {M | Constructor<M>} model - The model instance or constructor.
 * @returns {string} The `createdBy` property key.
 * @throws {InternalError} If the model has no `@createdBy()` metadata.
 * @function createdBy
 * @memberOf module:core
 */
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

/**
 * @description Resolves the `updatedBy` property of a model.
 * @summary Reads the `@updatedBy()` metadata for a model and returns the
 * property that stores the updating identity. This runtime function lives on
 * `Metadata`; `Model.updatedBy` is a retained alias.
 * @template M The model type extending Model.
 * @param {M | Constructor<M>} model - The model instance or constructor.
 * @returns {string} The `updatedBy` property key.
 * @throws {InternalError} If the model has no `@updatedBy()` metadata.
 * @function updatedBy
 * @memberOf module:core
 */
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

/**
 * @description Resolves the `createdBy` property of a model.
 * @summary Retained `Model`-level alias that delegates to
 * `Metadata.createdBy`, reading the `@createdBy()` metadata for a model and
 * returning the property that stores the creating identity.
 * @template M The model type extending Model.
 * @param {M | Constructor<M>} model - The model instance or constructor.
 * @returns {string} The `createdBy` property key.
 * @throws {InternalError} If the model has no `@createdBy()` metadata.
 * @function createdBy
 * @memberOf module:core
 */
(Model as any).createdBy = function createdBy<M extends Model>(
  model: M | Constructor<M>
): keyof M {
  return (Metadata as any).createdBy(model);
}.bind(Model);

/**
 * @description Resolves the `updatedBy` property of a model.
 * @summary Retained `Model`-level alias that delegates to
 * `Metadata.updatedBy`, reading the `@updatedBy()` metadata for a model and
 * returning the property that stores the updating identity.
 * @template M The model type extending Model.
 * @param {M | Constructor<M>} model - The model instance or constructor.
 * @returns {string} The `updatedBy` property key.
 * @throws {InternalError} If the model has no `@updatedBy()` metadata.
 * @function updatedBy
 * @memberOf module:core
 */
(Model as any).updatedBy = function updatedBy<M extends Model>(
  model: M | Constructor<M>
): keyof M {
  return (Metadata as any).updatedBy(model);
}.bind(Model);

/**
 * @description Resolves the properties excluded from validation for an operation.
 * @summary Resolves the model constructor from an instance or constructor and
 * delegates to `Metadata.validationExceptions`, collecting the
 * `@noValidateOn*()` property names for `op` and, for create/update operations,
 * nested relation paths. The returned array is deduplicated.
 * @template M The model type extending Model.
 * @param {Constructor<M> | M} model - The model instance or constructor.
 * @param {OperationKeys | string} op - The persistence operation being validated.
 * @returns {string[]} Property names excluded from validation for `op`.
 * @function nonValidatableFor
 * @memberOf module:core
 */
(Model as any).nonValidatableFor = function nonValidatableFor<
  M extends Model<boolean>,
>(model: Constructor<M> | M, op: OperationKeys | string): string[] {
  const ctor = (
    typeof model === "function" ? model : (model as any).constructor
  ) as Constructor<M>;
  return (Metadata as any).validationExceptions(ctor, op);
}.bind(Model);

/**
 * @description Validates a model instance for a persistence operation.
 * @summary Resolves whether the model is async (`isAsync()`), collects the
 * properties excluded by `Model.nonValidatableFor(model, op)`, and runs
 * `Model.hasErrors` on the instance with those properties ignored. A
 * constructor input returns `undefined` without validating.
 * @template M The model type extending Model.
 * @param {Constructor<M> | M} model - The model instance or constructor.
 * @param {OperationKeys | OperationKeys.CREATE | string} op - The persistence operation being validated.
 * @returns {ModelErrorDefinition | undefined | Promise<ModelErrorDefinition | undefined>} The validation errors, a promise resolving to them for async models, or `undefined` for a constructor input.
 * @function validateOn
 * @memberOf module:core
 */
(Model as any).validateOn = function validateOn<M extends Model<boolean>>(
  model: Constructor<M> | M,
  op: OperationKeys | OperationKeys.CREATE | string
) {
  if (typeof model === "function") return undefined;
  const async =
    typeof (model as any).isAsync === "function"
      ? (model as any).isAsync()
      : false;
  const propsToIgnore = (Model as any).nonValidatableFor(model, op);
  return (Model as any).hasErrors(model, async, ...propsToIgnore);
}.bind(Model);

/**
 * @description Resolves the table name configured for a model
 * @summary Reads `@table()` metadata for the model constructor or instance and
 * falls back to the constructor name when no explicit table metadata exists.
 * @template M The model type.
 * @param {Constructor<M> | M} model - The model constructor or instance.
 * @returns {string} The configured table name or constructor name.
 * @throws {InternalError} When the model cannot be resolved.
 * @function tableName
 * @memberOf module:core
 */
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

/**
 * @description Resolves the database column name for a model property
 * @summary Reads the `@column()` metadata for `attribute` and returns it, or
 * falls back to the property key when no explicit column name is configured.
 * @template M The model type.
 * @param {Constructor<M> | M} model - The model constructor or instance.
 * @param {string} attribute - The model property key.
 * @returns {string} The configured column name or the property key.
 * @function columnName
 * @memberOf module:core
 */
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

/**
 * @description Resolves the default query attributes for a model
 * @summary Reads the configured `defaultQueryAttributes` metadata, returning
 * the primary key when `useDefault` is true and no explicit attributes exist,
 * or an empty list otherwise.
 * @template M The model type.
 * @param {Constructor<M> | M} m - The model constructor or instance.
 * @param {boolean} [useDefault=false] - Whether to fall back to the primary key.
 * @returns {string[]} The resolved default query attributes.
 * @function defaultQueryAttributes
 * @memberOf module:core
 */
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

/**
 * @description Builds a sequence name for a model
 * @summary Joins the model table name with optional suffixes using `_`.
 * @template M The model type.
 * @param {M | Constructor<M>} model - The model instance or constructor.
 * @param {...string} args - Suffixes appended to the table name.
 * @returns {string} The underscore-joined sequence name.
 * @function sequenceName
 * @memberOf module:core
 */
(Model as any).sequenceName = function <M extends Model>(
  model: M | Constructor<M>,
  ...args: string[]
): string {
  return [Model.tableName(model), ...args].join("_");
};

/**
 * @description Resolves the sequence options for a model property
 * @summary Reads the sequence metadata for `property`, defaulting to the primary
 * key when no property is given, and throws when no sequence options exist.
 * @template M The model type.
 * @param {Constructor<M> | M} model - The model constructor or instance.
 * @param {string} [property] - Optional property whose sequence options are resolved.
 * @returns {SequenceOptions} The sequence options configured for the property.
 * @throws {InternalError} When no sequence options exist for the resolved property.
 * @function sequenceFor
 * @memberOf module:core
 */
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

/**
 * @description Resolves index metadata for a model
 * @summary Reads the model's `@index()` metadata and groups each indexed
 * property's variants by their persistence index keys.
 * @template M The model type.
 * @param {M | Constructor<M>} model - The model instance or constructor.
 * @returns {Record<string, Record<string, IndexMetadata>>} Index metadata keyed by property and index variant.
 * @function indexes
 * @memberOf module:core
 */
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

/**
 * @description Lists services registered in metadata
 * @summary Reads the service metadata bucket populated by `@service()` and
 * returns the registered service constructors keyed by name.
 * @template S The service type.
 * @returns {Record<string, Constructor<S>>} Registered service constructors.
 * @function services
 * @memberOf module:core
 */
(Injectables as any).services = function <S extends Service>(): Record<
  string,
  Constructor<S>
> {
  return Metadata["innerGet"](Symbol.for(PersistenceKeys.SERVICE)) as Record<
    string,
    Constructor<S>
  >;
};

/**
 * @description Lists repositories registered in metadata
 * @summary Reads the repository metadata bucket populated by `@repository()` and
 * returns the registered repository constructors keyed by name.
 * @template R The repository type.
 * @returns {Record<string, Constructor<R>>} Registered repository constructors.
 * @function repositories
 * @memberOf module:core
 */
(Injectables as any).repositories = function <
  R extends Repository<any, any>,
>(): Record<string, Constructor<R>> {
  return Metadata["innerGet"](Symbol.for(DBKeys.REPOSITORY)) as Record<
    string,
    Constructor<R>
  >;
};

