import {
  afterAny,
  ConflictError,
  InternalError,
  onCreate,
  onCreateUpdate,
  onDelete,
  onUpdate,
  generated,
  version as dbVersion,
  OperationKeys,
  timestamp,
  ValidationError,
} from "@decaf-ts/db-decorators";
import {
  apply as newApply,
  Metadata,
  metadata as newMetadata,
  Decoration,
  propMetadata,
  Constructor,
  prop,
  metadata,
  apply,
} from "@decaf-ts/decoration";
import { PersistenceKeys } from "../persistence/constants";
import { CascadeMetadata } from "../repository/types";
import { DefaultCascade } from "../repository/constants";
import { async, list, Model, type } from "@decaf-ts/decorator-validation";
import type { Repo } from "../repository/Repository";
import { Condition } from "../query/Condition";
import {
  JoinColumnOptions,
  JoinTableMultipleColumnsOptions,
  JoinTableOptions,
  RelationsMetadata,
} from "./types";
import {
  manyToManyOnCreate,
  manyToManyOnDelete,
  manyToManyOnUpdate,
  manyToOneOnCreate,
  manyToOneOnDelete,
  manyToOneOnUpdate,
  cascadeDelete,
  oneToManyOnCreateUpdate,
  oneToManyOnDelete,
  oneToManyOnUpdate,
  oneToOneOnCreate,
  oneToOneOnDelete,
  oneToOneOnUpdate,
  populateAndEvictDeletedForPopulate,
} from "./construction";
import { AuthorizationError } from "../utils/errors";
import { ContextOf } from "../persistence/types";
import { SequenceOptions } from "../interfaces/SequenceOptions";

/**
 * @description Specifies the database table name for a model
 * @summary Decorator that sets the table name for a model class in the database
 * @param {string} opts - The name of the table in the database
 * @return {Function} A decorator function that can be applied to a class
 * @function table
 * @category Class Decorators
 */
export function table<OPTS = string>(opts?: OPTS) {
  return Decoration.for(PersistenceKeys.TABLE)
    .define({
      decorator: function table(opts: OPTS) {
        return function table(target: any) {
          Metadata.set(
            PersistenceKeys.TABLE,
            opts || target.name.toLowerCase(),
            target
          );
          return metadata(
            PersistenceKeys.TABLE,
            opts || target.name.toLowerCase()
          )(target);
        };
      },
      args: [opts],
    })
    .apply();
}

/**
 * @description Specifies the database column name for a model property
 * @summary Decorator that maps a model property to a specific column name in the database
 * @param {string} columnName - The name of the column in the database
 * @return {Function} A decorator function that can be applied to a class property
 * @function column
 * @category Property Decorators
 */
export function column<OPTS = string>(columnName?: OPTS) {
  return Decoration.for(PersistenceKeys.COLUMN)
    .define({
      decorator: function column(c) {
        return function column(obj: any, attr: any) {
          return propMetadata(
            Metadata.key(PersistenceKeys.COLUMN, attr),
            c || attr
          )(obj, attr);
        };
      },
      args: [columnName],
    })
    .apply();
}

/**
 * @description Enforces uniqueness constraint during model creation and update
 * @summary Internal function used by the unique decorator to check if a property value already exists in the database
 * @template M - The model type extending Model
 * @template R - The repository type extending Repo<M, F, C>
 * @template V - The metadata type
 * @template F - The repository flags type
 * @template C - The context type extending Context<F>
 * @param {R} this - The repository instance
 * @param {Context<F>} context - The context for the operation
 * @param {V} data - The metadata for the property
 * @param key - The property key to check for uniqueness
 * @param {M} model - The model instance being created or updated
 * @return {Promise<void>} A promise that resolves when the check is complete or rejects with a ConflictError
 * @function uniqueOnCreateUpdate
 * @memberOf module:core
 */
export async function uniqueOnCreateUpdate<M extends Model, R extends Repo<M>>(
  this: R,
  context: ContextOf<R>,
  data: object,
  key: keyof M,
  model: M
): Promise<void> {
  if (!(model as any)[key]) return;
  const existing = await this.select()
    .where(Condition.attribute(key).eq(model[key]))
    .execute();
  const pkName = Model.pk(model) as keyof M;
  const pkValue = (model as any)[pkName];
  const conflict = existing.filter(
    (r: any) => r[pkName] !== pkValue
  );
  if (conflict.length)
    throw new ConflictError(
      `model already exists with property ${key as string} equal to ${JSON.stringify((model as any)[key], undefined, 2)}`
    );
}

/**
 * @description Tags a property as unique
 * @summary Decorator that ensures a property value is unique across all instances of a model in the database
 * @return {Function} A decorator function that can be applied to a class property
 * @function unique
 * @category Property Decorators
 * @example
 * ```typescript
 * class User extends BaseModel {
 *   @unique()
 *   @required()
 *   username!: string;
 * }
 * ```
 */
export function unique() {
  const key = PersistenceKeys.UNIQUE;
  return Decoration.for(key)
    .define(
      async(),
      onCreateUpdate(uniqueOnCreateUpdate),
      propMetadata(key, {})
    )
    .apply();
}

/**
 * @description Handles user identification for ownership tracking
 * @summary Internal function used by the createdBy and updatedBy decorators to set ownership information
 * @template M - The model type extending Model
 * @template R - The repository type extending Repo<M, F, C>
 * @template V - The relations metadata type extending RelationsMetadata
 * @template F - The repository flags type
 * @template C - The context type extending Context<F>
 * @param {R} this - The repository instance
 * @param {Context<F>} context - The context for the operation
 * @param {V} data - The metadata for the property
 * @param key - The property key to store the user identifier
 * @param {M} model - The model instance being created or updated
 * @return {Promise<void>} A promise that rejects with an AuthorizationError if user identification is not supported
 * @function createdByOnCreateUpdate
 * @memberOf module:core
 */
export async function createdByOnCreateUpdate<
  M extends Model,
  R extends Repo<M>,
>(
  this: R,
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  context: ContextOf<R>,
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  data: RelationsMetadata,
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  key: keyof M,
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  model: M
): Promise<void> {
  throw new AuthorizationError(
    "This adapter does not support user identification"
  );
}

/**
 * @description Tracks the creator of a model instance
 * @summary Decorator that marks a property to store the identifier of the user who created the model instance
 * @return {Function} A decorator function that can be applied to a class property
 * @function createdBy
 * @category Property Decorators
 * @example
 * ```typescript
 * class Document extends BaseModel {
 *   @createdBy()
 *   creator!: string;
 * }
 * ```
 */
export function createdBy() {
  function createdBy() {
    return function createdBy(target: object, prop?: any) {
      return apply(
        onCreate(createdByOnCreateUpdate),
        propMetadata(PersistenceKeys.CREATED_BY, prop),
        generated(PersistenceKeys.CREATED_BY)
      )(target, prop);
    };
  }

  return Decoration.for(PersistenceKeys.CREATED_BY)
    .define({
      decorator: createdBy,
      args: [],
    })
    .apply();
}

/**
 * @description Tracks the last updater of a model instance
 * @summary Decorator that marks a property to store the identifier of the user who last updated the model instance
 * @return {Function} A decorator function that can be applied to a class property
 * @function updatedBy
 * @category Property Decorators
 * @example
 * ```typescript
 * class Document extends BaseModel {
 *   @updatedBy()
 *   lastEditor!: string;
 * }
 * ```
 */
export function updatedBy() {
  function updatedBy() {
    return function updatedBy(target: object, prop?: any) {
      return apply(
        onUpdate(createdByOnCreateUpdate),
        propMetadata(PersistenceKeys.UPDATED_BY, prop),
        generated(PersistenceKeys.UPDATED_BY)
      )(target, prop);
    };
  }
  return Decoration.for(PersistenceKeys.UPDATED_BY)
    .define({
      decorator: updatedBy,
      args: [],
    })
    .apply();
}

/**
 * @description Marks a property to be populated with the record creation timestamp.
 * @summary Marks a property to be populated with the record creation timestamp.
 * @returns {any} The resulting value.
 */
export function createdAt() {
  return timestamp([OperationKeys.CREATE]);
}

/**
 * @description Marks a property to be populated with the record last-update timestamp.
 * @summary Marks a property to be populated with the record last-update timestamp.
 * @returns {any} The resulting value.
 */
export function updatedAt() {
  return timestamp();
}

async function persistentVersionOnCreate<M extends Model, R extends Repo<M>>(
  this: R,
  context: ContextOf<R>,

  data: object,
  key: keyof M,
  model: M
): Promise<void> {
  // Sequences are meta-records that can be updated during other lifecycle hooks
  // (for example while computing persistent versions). Persisting a persistent
  // version for the sequence records themselves causes name recursion like:
  // `owner_<id>_version -> ??sequence_owner_<id>_version_version -> ...`.
  // Sequence versions do not need to be persistent.
  if (Model.tableName(model) === "??sequence") return;

  const id = Model.pk(model, true) as any;
  if (typeof id === "undefined" || id === null) {
    throw new InternalError(
      `Cannot generate persistent version without an id for ${model.constructor.name}`
    );
  }

  const options: SequenceOptions = {
    name: Model.sequenceName(model, String(id), String(key)),
    type: Number,
    generated: true,
    startWith: 0,
    incrementBy: 1,
    cycle: false,
  };

  const sequence = await (this as any).adapter.Sequence(
    options,
    (this as any)._overrides
  );

  const hasValue =
    typeof (model as any)[key] !== "undefined" && (model as any)[key] !== null;
  const allowGenerationOverride =
    !!context.get("allowGenerationOverride") && hasValue;

  // Always ensure the sequence exists; if a value exists and no sequence exists,
  // seed it from the current model value.
  if (hasValue) {
    await (sequence as any).ensureAtLeast((model as any)[key], context);
    if (allowGenerationOverride) return;
  }

  const next = await sequence.next(context);
  (model as any)[key] = next as any;
}

async function persistentVersionOnUpdate<M extends Model, R extends Repo<M>>(
  this: R,
  context: ContextOf<R>,

  data: object,
  key: keyof M,
  model: M,
  oldModel: M
): Promise<void> {
  // See persistentVersionOnCreate comment above.
  if (Model.tableName(model) === "??sequence") return;

  if (
    context.get("applyUpdateValidation") &&
    oldModel &&
    model[key] !== oldModel[key]
  ) {
    throw new ValidationError(
      `Version mismatch: ${model[key]} !== ${oldModel[key]}`
    );
  }

  const id = Model.pk(model, true) as any;
  if (typeof id === "undefined" || id === null) {
    throw new InternalError(
      `Cannot generate persistent version without an id for ${model.constructor.name}`
    );
  }

  const options: SequenceOptions = {
    name: Model.sequenceName(model, String(id), String(key)),
    type: Number,
    generated: true,
    startWith: 0,
    incrementBy: 1,
    cycle: false,
  };

  const sequence = await (this as any).adapter.Sequence(
    options,
    (this as any)._overrides
  );

  const hasValue =
    typeof (model as any)[key] !== "undefined" && (model as any)[key] !== null;
  const allowGenerationOverride =
    !!context.get("allowGenerationOverride") && hasValue;

  if (hasValue) {
    await (sequence as any).ensureAtLeast((model as any)[key], context);
    if (allowGenerationOverride) return;
  }

  const next = await sequence.next(context);
  (model as any)[key] = next as any;
}

/**
 * @description Marks a property that tracks the persistent version of a record.
 * @summary Marks a property that tracks the persistent version of a record.
 * @returns {any} The resulting value.
 */
export function persistentVersion() {
  const key = PersistenceKeys.PERSISTENT_VERSION;
  return function version(target: any, propertyKey?: any) {
    return Decoration.for(key)
      .define(
        // Ensure class-level decorators (for example Fabric shared/private data) can "see" this attribute.
        prop(),
        propMetadata(Metadata.key(key, propertyKey), true),
        generated(key),
        type(Number),
        onCreate(persistentVersionOnCreate as any, {}, { priority: 70 }),
        onUpdate(persistentVersionOnUpdate as any, {}, { priority: 70 })
      )
      .apply()(target, propertyKey);
  };
}

/**
 * @description Configures optimistic version tracking for a model property.
 * @summary Configures optimistic version tracking for a model property.
 * @param {any} persistent - The persistent input.
 * @returns {any} The resulting value.
 */
export function version(persistent: boolean = false) {
  if (!persistent) return dbVersion();
  return persistentVersion();
}

/**
 * @description Returns the primary key types associated with a model constructor.
 * @summary Returns the primary key types associated with a model constructor.
 * @param {any} model - The model input.
 * @returns {any} The resulting value.
 */
export function getPkTypes(model: Constructor | (() => Constructor)) {
  return [
    // this needs to return a function to keep cross references possible even if currently we only have access to first defined type
    () => {
      const resolvedClazz =
        typeof model === "function" && model.name
          ? (model as Constructor)
          : (model as () => Constructor)();
      const pk = Model.pk(resolvedClazz as Constructor);
      return (Metadata.allowedTypes(
        resolvedClazz as Constructor,
        pk as string
      ) || [])[0];
    },
  ];
}

/**
 * @description Defines a one-to-one relationship between models
 * @summary Decorator that establishes a one-to-one relationship between the current model and another model. It also wires a combined AFTER delete handler that briefly restores deleted entries for the delete operation's own population and always evicts them from the populate cache, even when that population throws.
 * @template M - The related model type extending Model
 * @param {Constructor<M>} clazz - The constructor of the related model class
 * @param {CascadeMetadata} [cascadeOptions=DefaultCascade] - Options for cascading operations (create, update, delete)
 * @param {boolean} [populate=true] - If true, automatically populates the relationship when the model is retrieved
 * @return {Function} A decorator function that can be applied to a class property
 * @function oneToOne
 * @category Property Decorators
 * @example
 * ```typescript
 * class User extends BaseModel {
 *   @oneToOne(Profile)
 *   profile!: string | Profile;
 * }
 *
 * class Profile extends BaseModel {
 *   @required()
 *   bio!: string;
 * }
 * ```
 * @see oneToMany
 * @see manyToOne
 */
export function oneToOne<M extends Model>(
  clazz: Constructor<M> | (() => Constructor<M>),
  cascadeOptions: CascadeMetadata = DefaultCascade,
  populate: boolean = true,
  joinColumnOpts?: JoinColumnOptions,
  fk?: string
) {
  const key = PersistenceKeys.ONE_TO_ONE;
  function oneToOneDec(
    clazz: Constructor<M> | (() => Constructor<M>),
    cascade: CascadeMetadata,
    populate: boolean,
    joinColumnOpts?: JoinColumnOptions,
    fk?: string
  ) {
    const meta: RelationsMetadata = {
      class: clazz,
      cascade: cascade,
      populate: populate,
    };
    if (joinColumnOpts) meta.joinTable = joinColumnOpts;
    if (fk) meta.name = fk;
    const pkTypes = getPkTypes(clazz);
    const decs = [
      prop(),
      relation(key, meta),
      type([clazz, ...pkTypes]),
      onCreate(oneToOneOnCreate, meta, { priority: 70 }),
      onUpdate(oneToOneOnUpdate, meta, { priority: 70 }),
      onDelete(oneToOneOnDelete, meta, { priority: 70 }),
      onUpdate(cascadeDelete, meta, { priority: 80 }),
      afterAny(populateAndEvictDeletedForPopulate, meta, { priority: 70 }),
    ];
    return apply(...decs);
  }

  return Decoration.for(key)
    .define({
      decorator: oneToOneDec,
      args: [clazz, cascadeOptions, populate, joinColumnOpts, fk],
    })
    .apply();
}

/**
 * @description Defines a one-to-many relationship between models
 * @summary Decorator that establishes a one-to-many relationship between the current model and multiple instances of another model. It also wires a combined AFTER delete handler that briefly restores deleted entries for the delete operation's own population and always evicts them from the populate cache, even when that population throws.
 * @template M - The related model type extending Model
 * @param {Constructor<M>} clazz - The constructor of the related model class
 * @param {CascadeMetadata} [cascadeOptions=DefaultCascade] - Options for cascading operations (create, update, delete)
 * @param {boolean} [populate=true] - If true, automatically populates the relationship when the model is retrieved
 * @return {Function} A decorator function that can be applied to a class property
 * @function oneToMany
 * @category Property Decorators
 * @example
 * ```typescript
 * class Author extends BaseModel {
 *   @required()
 *   name!: string;
 *
 *   @oneToMany(Book)
 *   books!: string[] | Book[];
 * }
 *
 * class Book extends BaseModel {
 *   @required()
 *   title!: string;
 * }
 * ```
 * @see oneToOne
 * @see manyToOne
 */
export function oneToMany<M extends Model>(
  clazz: Constructor<M> | (() => Constructor<M>),
  cascadeOptions: CascadeMetadata = DefaultCascade,
  populate: boolean = true,
  joinTableOpts?: JoinTableOptions | JoinTableMultipleColumnsOptions,
  fk?: string
) {
  const key = PersistenceKeys.ONE_TO_MANY;

  function oneToManyDec(
    clazz: Constructor<M> | (() => Constructor<M>),
    cascade: CascadeMetadata,
    populate: boolean,
    joinTableOpts?: JoinTableOptions | JoinTableMultipleColumnsOptions,
    fk?: string
  ) {
    const metadata: RelationsMetadata = {
      class: clazz,
      cascade: cascade,
      populate: populate,
    };
    if (joinTableOpts) metadata.joinTable = joinTableOpts;
    if (fk) metadata.name = fk;
    const pkTypes = getPkTypes(clazz);
    const decs = [
      prop(),
      relation(key, metadata),
      list([clazz, ...pkTypes]),
      onCreate(oneToManyOnCreateUpdate, metadata, { priority: 70 }),
      onUpdate(oneToManyOnUpdate, metadata, { priority: 70 }),
      onDelete(oneToManyOnDelete, metadata, { priority: 70 }),
      onUpdate(cascadeDelete, metadata, { priority: 80 }),
      afterAny(populateAndEvictDeletedForPopulate, metadata, {
        priority: 70,
      }),
    ];
    return apply(...decs);
  }

  return Decoration.for(key)
    .define({
      decorator: oneToManyDec,
      args: [clazz, cascadeOptions, populate, joinTableOpts, fk],
    })
    .apply();
}

/**
 * @description Defines a many-to-one relationship between models
 * @summary Decorator that establishes a many-to-one relationship between multiple instances of the current model and another model. It also wires a combined AFTER delete handler that briefly restores deleted entries for the delete operation's own population and always evicts them from the populate cache, even when that population throws.
 * @template M - The related model type extending Model
 * @param {Constructor<M>} clazz - The constructor of the related model class
 * @param {CascadeMetadata} [cascadeOptions=DefaultCascade] - Options for cascading operations (create, update, delete)
 * @param {boolean} [populate=true] - If true, automatically populates the relationship when the model is retrieved
 * @return {Function} A decorator function that can be applied to a class property
 * @function manyToOne
 * @category Property Decorators
 * @example
 * ```typescript
 * class Book extends BaseModel {
 *   @required()
 *   title!: string;
 *
 *   @manyToOne(Author)
 *   author!: string | Author;
 * }
 *
 * class Author extends BaseModel {
 *   @required()
 *   name!: string;
 * }
 * ```
 * @see oneToMany
 * @see oneToOne
 */
export function manyToOne<M extends Model>(
  clazz: Constructor<M> | (() => Constructor<M>),
  cascadeOptions: CascadeMetadata = DefaultCascade,
  populate = true,
  joinTableOpts?: JoinTableOptions | JoinTableMultipleColumnsOptions,
  fk?: string
) {
  // Model.register(clazz as Constructor<M>);
  const key = PersistenceKeys.MANY_TO_ONE;

  function manyToOneDec(
    clazz: Constructor<M> | (() => Constructor<M>),
    cascade: CascadeMetadata,
    populate: boolean,
    joinTableOpts?: JoinTableOptions | JoinTableMultipleColumnsOptions,
    fk?: string
  ) {
    const metadata: RelationsMetadata = {
      class: clazz,
      cascade: cascade,
      populate: populate,
    };
    if (joinTableOpts) metadata.joinTable = joinTableOpts;
    if (fk) metadata.name = fk;
    const pkTypes = getPkTypes(clazz);
    const decs = [
      prop(),
      relation(key, metadata),
      type([clazz, ...pkTypes]),
      onCreate(manyToOneOnCreate, metadata),
      onUpdate(manyToOneOnUpdate, metadata),
      onDelete(manyToOneOnDelete, metadata),
      afterAny(populateAndEvictDeletedForPopulate, metadata),
    ];
    return apply(...decs);
  }

  return Decoration.for(key)
    .define({
      decorator: manyToOneDec,
      args: [clazz, cascadeOptions, populate, joinTableOpts, fk],
    })
    .apply();
}

/**
 * @description Defines a many-to-many relationship between models
 * @summary Decorator that establishes a many-to-many relationship between the
 * current model and multiple instances of another model through a generated
 * junction table. It wires create, update and delete handlers that persist and
 * synchronise the junction rows, cascade-delete removed entries when enabled,
 * and seed, restore and evict the populate cache under the owner relation. A
 * combined AFTER delete handler briefly restores deleted entries for the delete
 * operation's own population and always evicts them from the populate cache,
 * even when that population throws.
 * @template M - The related model type extending Model
 * @param {Constructor<M>} clazz - The constructor of the related model class
 * @param {CascadeMetadata} [cascadeOptions=DefaultCascade] - Options for cascading operations (create, update, delete)
 * @param {boolean} [populate=true] - If true, automatically populates the relationship when the model is retrieved
 * @param {JoinTableOptions|JoinTableMultipleColumnsOptions} [joinTableOpts] - Optional junction table name and column options
 * @param {string} [fk] - Optional explicit foreign-key property name for the relation
 * @return {Function} A decorator function that can be applied to a class property
 * @function manyToMany
 * @category Property Decorators
 * @example
 * ```typescript
 * class Book extends BaseModel {
 *   @required()
 *   title!: string;
 *
 *   @manyToMany(Author)
 *   authors!: string[] | Author[];
 * }
 *
 * class Author extends BaseModel {
 *   @required()
 *   name!: string;
 * }
 * ```
 * @see oneToMany
 * @see manyToOne
 * @mermaid
 * sequenceDiagram
 *   autonumber
 *   participant Caller
 *   participant manyToMany
 *   participant ModelMetadata
 *   participant Handlers
 *
 *   Caller->>manyToMany: clazz, cascadeOptions, populate, joinTableOpts, fk
 *   activate manyToMany
 *   manyToMany->>manyToMany: build relation metadata
 *   manyToMany->>ModelMetadata: relation, list, prop, type
 *   manyToMany->>Handlers: onCreate manyToManyOnCreate
 *   manyToMany->>Handlers: onUpdate manyToManyOnUpdate
 *   manyToMany->>Handlers: onDelete manyToManyOnDelete
 *   manyToMany->>Handlers: afterAny populateAndEvictDeletedForPopulate
 *   manyToMany-->>Caller: property decorator
 *   deactivate manyToMany
 */
export function manyToMany<M extends Model>(
  clazz: Constructor<M> | (() => Constructor<M>),
  cascadeOptions: CascadeMetadata = DefaultCascade,
  populate = true,
  joinTableOpts?: JoinTableOptions | JoinTableMultipleColumnsOptions,
  fk?: string
) {
  // Model.register(clazz as Constructor<M>);
  const key = PersistenceKeys.MANY_TO_MANY;

  function manyToManyDec(
    clazz: Constructor<M> | (() => Constructor<M>),
    cascade: CascadeMetadata,
    populate: boolean,
    joinTableOpts?: JoinTableOptions | JoinTableMultipleColumnsOptions,
    fk?: string
  ) {
    const metadata: RelationsMetadata = {
      class: clazz,
      cascade: cascade,
      populate: populate,
    };
    if (joinTableOpts) metadata.joinTable = joinTableOpts;
    if (fk) metadata.name = fk;
    const pkTypes = getPkTypes(clazz);
    const decs = [
      prop(),
      relation(key, metadata),
      list([clazz, ...pkTypes]),
      onCreate(manyToManyOnCreate, metadata),
      onUpdate(manyToManyOnUpdate, metadata),
      onDelete(manyToManyOnDelete, metadata),
      afterAny(populateAndEvictDeletedForPopulate, metadata),
    ];
    return apply(...decs);
  }
  return Decoration.for(key)
    .define({
      decorator: manyToManyDec,
      args: [clazz, cascadeOptions, populate, joinTableOpts, fk],
    })
    .apply();
}

/**
 * @description Disables validation for a property on the specified operations.
 * @summary Disables validation for a property on the specified operations.
 * @param {any} ops - The ops input.
 * @returns {any} The resulting value.
 */
export function noValidateOn(...ops: OperationKeys[]) {
  return function noValidateOn(target: any, propertyKey?: any) {
    const currentMeta =
      Metadata.get(
        target,
        Metadata.key(PersistenceKeys.NO_VALIDATE, propertyKey)
      ) || [];
    const newMeta = [...new Set([...currentMeta, ...ops])];
    return newApply(
      newMetadata(
        Metadata.key(PersistenceKeys.NO_VALIDATE, propertyKey),
        newMeta
      )
    )(target, propertyKey);
  };
}

/**
 * @description Disables validation for a property during create operations.
 * @summary Disables validation for a property during create operations.
 * @returns {any} The resulting value.
 */
export function noValidateOnCreate() {
  return noValidateOn(OperationKeys.CREATE);
}

/**
 * @description Disables validation for a property during update operations.
 * @summary Disables validation for a property during update operations.
 * @returns {any} The resulting value.
 */
export function noValidateOnUpdate() {
  return noValidateOn(OperationKeys.UPDATE);
}

/**
 * @description Disables validation for a property during create and update operations.
 * @summary Disables validation for a property during create and update operations.
 * @returns {any} The resulting value.
 */
export function noValidateOnCreateUpdate() {
  return noValidateOn(OperationKeys.UPDATE, OperationKeys.CREATE);
}

/**
 * @description Specifies the model property as a relation
 * @summary Decorator that specifies the model property as a relation in the database
 * @return {Function} A decorator function that can be applied to a class property
 * @function relation
 * @category Property Decorators
 */
export function relation(relationKey: string, meta: RelationsMetadata) {
  function relation(relationKey: string, meta: RelationsMetadata) {
    return function relation(obj: any, attr: any) {
      propMetadata(relationKey, meta)(obj, attr);
      return propMetadata(
        Metadata.key(PersistenceKeys.RELATIONS, attr),
        Object.assign({}, meta, {
          key: relationKey,
        })
      )(obj, attr);
    };
  }

  return Decoration.for(PersistenceKeys.RELATIONS)
    .define({
      decorator: relation,
      args: [relationKey, meta],
    })
    .apply();
}
