import {
  model,
  isEqual,
  Model,
  type ModelArg,
  ModelConstructor,
  required,
  ValidationKeys,
} from "@decaf-ts/decorator-validation";
import { Repo, Repository } from "../repository/Repository";
import { RelationsMetadata } from "./types";
import {
  InternalError,
  NotFoundError,
  OperationKeys,
  BulkCrudOperationKeys,
} from "@decaf-ts/db-decorators";
import { PersistenceKeys } from "../persistence/constants";
import { Cascade } from "../repository/constants";
import { Constructor, Metadata } from "@decaf-ts/decoration";
import { AdapterFlags, ContextOf } from "../persistence/types";
import { Context } from "../persistence/Context";
import { Sequence } from "../persistence/Sequence";
import { pk } from "../identity/decorators";

/**
 * @description Creates or updates a model instance
 * @summary Determines whether to create a new model or update an existing one based on the presence of a primary key
 * @template M - The model type extending Model
 * @template F - The repository flags type
 * @param {M} model - The model instance to create or update
 * @param {Context<F>} context - The context for the operation
 * @param {Repo<M, F, Context<F>>} [repository] - Optional repository to use for the operation
 * @return {Promise<M>} A promise that resolves to the created or updated model
 * @function createOrUpdate
 * @memberOf module:core
 * @mermaid
 * sequenceDiagram
 *   participant Caller
 *   participant createOrUpdate
 *   participant Repository
 *   participant Model
 *
 *   Caller->>createOrUpdate: model, context, repository?
 *   alt repository not provided
 *     createOrUpdate->>Model: get(model.constructor.name)
 *     Model-->>createOrUpdate: constructor
 *     createOrUpdate->>Repository: forModel(constructor)
 *     Repository-->>createOrUpdate: repository
 *   end
 *
 *   alt primary key undefined
 *     createOrUpdate->>Repository: create(model, context)
 *     Repository-->>createOrUpdate: created model
 *   else primary key defined
 *     createOrUpdate->>Repository: update(model, context)
 *     alt update successful
 *       Repository-->>createOrUpdate: updated model
 *     else NotFoundError
 *       createOrUpdate->>Repository: create(model, context)
 *       Repository-->>createOrUpdate: created model
 *     end
 *   end
 *
 *   createOrUpdate-->>Caller: model
 */
export async function createOrUpdate<M extends Model, F extends AdapterFlags>(
  model: M,
  context: Context<F>,
  alias: string,
  repository?: Repo<M>,
  overrides?: Record<string, any>
): Promise<M> {
  const log = context.logger.for(createOrUpdate);
  if (!repository) {
    const constructor = Model.get(model.constructor.name);
    if (!constructor)
      throw new InternalError(`Could not find model ${model.constructor.name}`);
    repository = Repository.forModel<M, Repo<M>>(
      constructor as unknown as ModelConstructor<M>,
      alias
    );
    log.info(`Retrieved ${repository.toString()}`);
  }

  repository = overrides ? repository.override(overrides) : repository;

  let result: M;

  if (typeof model[Model.pk(repository.class)] === "undefined") {
    log.info(`No pk found in ${Model.tableName(repository.class)} - creating`);
    result = await repository.create(model, context);
  } else {
    log.info(
      `pk found in ${Model.tableName(repository.class)} - attempting update`
    );
    try {
      result = await repository.update(model, context);
      log.info(`Updated ${Model.tableName(repository.class)}`);
    } catch (e: any) {
      if (!(e instanceof NotFoundError)) {
        throw e;
      }
      log.info(
        `update Failed - creating new ${Model.tableName(repository.class)}`
      );
      result = await repository.create(model, context);
    }

    log.info(`After create update: ${result}`);
  }
  return result;
}
//
// export async function createOrUpdateBulk<
//   M extends Model,
//   F extends AdapterFlags,
// >(
//   models: M[],
//   context: Context<F>,
//   alias: string,
//   repository?: Repo<M>
// ): Promise<M> {
//   const log = context.logger.for(createOrUpdateBulk);
//   if (!repository) {
//     const constructor = Model.get(models[0].constructor.name);
//     if (!constructor)
//       throw new InternalError(
//         `Could not find model ${models[0].constructor.name}`
//       );
//     repository = Repository.forModel<M, Repo<M>>(
//       constructor as unknown as ModelConstructor<M>,
//       alias
//     );
//     log.info(`Retrieved ${repository.toString()}`);
//   }
//   const pks = models.map((m) => m[Model.pk(m)]);
//
//   const existing = await Promise.allSettled(pks.map((pk) => repository.read(pk as string, context)));
//
//   existing.forEach((ex, i) => {
//     if (ex.status === "fulfilled") {
//
//     }
//   })
//
//   for (let ex of existing){
//     if (ex.)
//   }
//   let result: M;
//
//   if (typeof model[Model.pk(repository.class)] === "undefined") {
//     log.info(`No pk found in ${Model.tableName(repository.class)} - creating`);
//     result = await repository.create(model, context);
//   } else {
//     log.info(
//       `pk found in ${Model.tableName(repository.class)} - attempting update`
//     );
//     try {
//       result = await repository.update(model, context);
//       log.info(`Updated ${Model.tableName(repository.class)}`);
//     } catch (e: any) {
//       if (!(e instanceof NotFoundError)) {
//         throw e;
//       }
//       log.info(
//         `update Failed - creating new ${Model.tableName(repository.class)}`
//       );
//       result = await repository.create(model, context);
//     }
//
//     log.info(`After create update: ${result}`);
//   }
//   return result;
// }

/**
 * @description Handles one-to-one relationship creation
 * @summary Processes a one-to-one relationship when creating a model, either by referencing an existing model or creating a new one
 * @template M - The model type extending Model
 * @template R - The repository type extending Repo<M, F, C>
 * @template V - The relations metadata type extending RelationsMetadata
 * @template F - The repository flags type
 * @template C - The context type extending Context<F>
 * @param {R} this - The repository instance
 * @param {Context<F>} context - The context for the operation
 * @param {V} data - The relations metadata
 * @param {string} key - The property key of the relationship
 * @param {M} model - The model instance
 * @return {Promise<void>} A promise that resolves when the operation is complete
 * @function oneToOneOnCreate
 * @memberOf module:core
 * @mermaid
 * sequenceDiagram
 *   participant Caller
 *   participant oneToOneOnCreate
 *   participant repositoryFromTypeMetadata
 *   participant Model
 *   participant Repository
 *   participant cacheModelForPopulate
 *
 *   Caller->>oneToOneOnCreate: this, context, data, key, model
 *   oneToOneOnCreate->>oneToOneOnCreate: check if propertyValue exists
 *
 *   alt propertyValue is not an object
 *     oneToOneOnCreate->>repositoryFromTypeMetadata: model, key
 *     repositoryFromTypeMetadata-->>oneToOneOnCreate: innerRepo
 *     oneToOneOnCreate->>innerRepo: read(propertyValue)
 *     innerRepo-->>oneToOneOnCreate: read
 *     oneToOneOnCreate->>cacheModelForPopulate: context, model, key, propertyValue, read
 *     oneToOneOnCreate->>oneToOneOnCreate: set model[key] = propertyValue
 *   else propertyValue is an object
 *     oneToOneOnCreate->>Model: get(data.class)
 *     Model-->>oneToOneOnCreate: constructor
 *     oneToOneOnCreate->>Repository: forModel(constructor)
 *     Repository-->>oneToOneOnCreate: repo
 *     oneToOneOnCreate->>repo: create(propertyValue)
 *     repo-->>oneToOneOnCreate: created
 *     oneToOneOnCreate->>findPrimaryKey: created
 *     findPrimaryKey-->>oneToOneOnCreate: pk
 *     oneToOneOnCreate->>cacheModelForPopulate: context, model, key, created[pk], created
 *     oneToOneOnCreate->>oneToOneOnCreate: set model[key] = created[pk]
 *   end
 *
 *   oneToOneOnCreate-->>Caller: void
 */
export async function oneToOneOnCreate<M extends Model, R extends Repo<M>>(
  this: R,
  context: ContextOf<R>,
  data: RelationsMetadata,
  key: keyof M,
  model: M
): Promise<void> {
  const propertyValue: any = model[key];
  if (!propertyValue) return;
  if (!validBidirectionalRelation(model, data)) return;
  if (typeof propertyValue !== "object") {
    const innerRepo = repositoryFromTypeMetadata(
      model,
      key,
      this.adapter.alias
    );
    const read = await innerRepo
      .override(this._overrides)
      .read(propertyValue, context);
    await cacheModelForPopulate(context, model, key, propertyValue, read);
    (model as any)[key] = propertyValue;
    return;
  }
  const constructor: Constructor = (
    typeof data.class === "function" && !data.class.name
      ? (data.class as () => Constructor)()
      : data.class
  ) as Constructor;

  if (!constructor)
    throw new InternalError(`Could not find model ${data.class}`);
  const repo: Repo<any> = Repository.forModel(constructor, this.adapter.alias);
  const created = await repo
    .override(this._overrides)
    .create(propertyValue, context);
  const pk = Model.pk(created);
  await cacheModelForPopulate(context, model, key, created[pk], created);
  (model as any)[key] = created[pk];
}

/**
 * @description Handles one-to-one relationship updates
 * @summary Processes a one-to-one relationship when updating a model. The
 * relation value follows an explicit null-vs-undefined contract:
 *
 * - `null` removes the relation. The null is left in place so the adapter
 *   clears the foreign key on write. The previously linked row is deleted only
 *   when the relation has both `cascade.update` and `cascade.delete` set to
 *   `Cascade.CASCADE`; that unlink-and-delete step is performed by the
 *   separate `cascadeDelete` update handler. With any other cascade
 *   combination the old row and its populate-cache entry are retained.
 * - `undefined` means the relation was omitted, typically by a partial update.
 *   The stored value is read from `oldModel`, written back onto `model` so
 *   persistence does not drop it, and the normal cascade-update path still
 *   runs on the retained value when `cascade.update` is `Cascade.CASCADE`.
 *   When `oldModel` is absent, or its stored value is `null`/`undefined`, the
 *   handler is a no-op.
 * - Any other value keeps the existing behaviour: a primitive primary key is
 *   read from the related repository and cached, while a model instance is
 *   created or updated and then cached. Both normalise `model[key]` to the
 *   related primary key, and cascade update only runs when `cascade.update` is
 *   `Cascade.CASCADE`.
 * @template M - The model type extending Model
 * @template R - The repository type extending Repo<M, F, C>
 * @template V - The relations metadata type extending RelationsMetadata
 * @template F - The repository flags type
 * @template C - The context type extending Context<F>
 * @param {R} this - The repository instance
 * @param {Context<F>} context - The context for the operation
 * @param {V} data - The relations metadata
 * @param {string} key - The property key of the relationship
 * @param {M} model - The model instance
 * @param {M} [oldModel] - The persisted model used to recover an omitted (`undefined`) relation; when unavailable the stored value cannot be restored
 * @return {Promise<void>} A promise that resolves when the operation is complete
 * @function oneToOneOnUpdate
 * @memberOf module:core
 * @mermaid
 * sequenceDiagram
 *   autonumber
 *   participant Caller
 *   participant oneToOneOnUpdate
 *   participant oldModel
 *   participant repositoryFromTypeMetadata
 *   participant createOrUpdate
 *   participant cacheModelForPopulate
 *
 *   Caller->>oneToOneOnUpdate: this, context, data, key, model, oldModel?
 *   activate oneToOneOnUpdate
 *   alt model[key] is null
 *     oneToOneOnUpdate-->>Caller: void - FK left null, cascadeDelete may remove the old row
 *   else model[key] is undefined
 *     oneToOneOnUpdate->>oldModel: read oldModel[key]
 *     alt retained value is null or undefined
 *       oneToOneOnUpdate-->>Caller: void - nothing to retain
 *     else retained value exists
 *       oneToOneOnUpdate->>oneToOneOnUpdate: write retained value back to model[key]
 *     end
 *   end
 *   alt relation value is present and cascade.update is CASCADE
 *     alt value is a primitive primary key
 *       oneToOneOnUpdate->>repositoryFromTypeMetadata: resolve inner repository
 *       repositoryFromTypeMetadata-->>oneToOneOnUpdate: innerRepo
 *       oneToOneOnUpdate->>innerRepo: read(propertyValue, context)
 *       innerRepo-->>oneToOneOnUpdate: related record
 *       oneToOneOnUpdate->>cacheModelForPopulate: cache related record
 *       oneToOneOnUpdate->>oneToOneOnUpdate: set model[key] = propertyValue
 *     else value is a model instance
 *       oneToOneOnUpdate->>createOrUpdate: createOrUpdate(value, context)
 *       createOrUpdate-->>oneToOneOnUpdate: updated
 *       oneToOneOnUpdate->>cacheModelForPopulate: cache updated under its primary key
 *       oneToOneOnUpdate->>oneToOneOnUpdate: set model[key] = updated primary key
 *     end
 *   else cascade.update is not CASCADE
 *     oneToOneOnUpdate->>oneToOneOnUpdate: keep relation value without cascading
 *   end
 *   oneToOneOnUpdate-->>Caller: void
 *   deactivate oneToOneOnUpdate
 */
export async function oneToOneOnUpdate<M extends Model, R extends Repo<M>>(
  this: R,
  context: ContextOf<R>,
  data: RelationsMetadata,
  key: keyof M,
  model: M,
  oldModel?: M
): Promise<void> {
  const rawValue: any = model[key];
  // An explicit `null` removes the relation: leave the null in place so the
  // FK is cleared on write. The separate cascadeDelete update handler removes
  // the now-unlinked row only when the relation's delete cascade asks for it.
  if (rawValue === null) return;
  let propertyValue: any = rawValue;
  if (typeof rawValue === "undefined") {
    // An omitted relation means "keep what is stored". Fall back to the old
    // model (partial updates disable the merge that would normally restore it)
    // and write the retained value back so it is not dropped on persistence.
    propertyValue = oldModel ? oldModel[key] : undefined;
    if (typeof propertyValue === "undefined" || propertyValue === null) return;
    (model as any)[key] = propertyValue;
  }
  if (data.cascade.update !== Cascade.CASCADE) return;

  if (typeof propertyValue !== "object") {
    const innerRepo = repositoryFromTypeMetadata(
      model,
      key,
      this.adapter.alias
    );
    const read = await innerRepo
      .override(this._overrides)
      .read(propertyValue, context);
    await cacheModelForPopulate(context, model, key, propertyValue, read);
    (model as any)[key] = propertyValue;
    return;
  }

  const updated = await createOrUpdate(
    propertyValue as M,
    context,
    this.adapter.alias,
    undefined,
    this._overrides
  );
  const pk = Model.pk(updated);
  await cacheModelForPopulate(
    context,
    model,
    key,
    updated[pk as keyof M] as string,
    updated
  );
  model[key] = updated[pk as keyof M];
}

/**
 * @description Handles one-to-one relationship deletion
 * @summary Processes a one-to-one relationship when deleting a model, deleting the related model when cascade delete is enabled, then evicting its populate cache entry and stashing the deleted model for the rest of the delete operation.
 * @template M - The model type extending Model
 * @template R - The repository type extending Repo<M, F, C>
 * @template V - The relations metadata type extending RelationsMetadata
 * @template F - The repository flags type
 * @template C - The context type extending Context<F>
 * @param {R} this - The repository instance
 * @param {Context<F>} context - The context for the operation
 * @param {V} data - The relations metadata
 * @param {string} key - The property key of the relationship
 * @param {M} model - The model instance
 * @return {Promise<void>} A promise that resolves when the operation is complete
 * @function oneToOneOnDelete
 * @memberOf module:core
 * @mermaid
 * sequenceDiagram
 *   autonumber
 *   participant Caller
 *   participant oneToOneOnDelete
 *   participant innerRepo
 *   participant evictAndStashModelsForPopulate
 *
 *   Caller->>oneToOneOnDelete: this, context, data, key, model
 *   activate oneToOneOnDelete
 *   oneToOneOnDelete->>oneToOneOnDelete: resolve propertyValue, pkValue and innerRepo
 *   alt propertyValue is a Model instance
 *     oneToOneOnDelete->>innerRepo: delete(propertyValue[innerRepo.pk], context)
 *   else propertyValue is a primary key
 *     oneToOneOnDelete->>innerRepo: delete(propertyValue, context)
 *   end
 *   activate innerRepo
 *   innerRepo-->>oneToOneOnDelete: deleted
 *   deactivate innerRepo
 *   oneToOneOnDelete->>evictAndStashModelsForPopulate: context, model, key, [deletedPk], [deleted]
 *   activate evictAndStashModelsForPopulate
 *   evictAndStashModelsForPopulate-->>oneToOneOnDelete: void
 *   deactivate evictAndStashModelsForPopulate
 *   oneToOneOnDelete-->>Caller: void
 *   deactivate oneToOneOnDelete
 */
export async function oneToOneOnDelete<M extends Model, R extends Repo<M>>(
  this: R,
  context: ContextOf<R>,
  data: RelationsMetadata,
  key: keyof M,
  model: M
): Promise<void> {
  const propertyValue: any = model[key];
  if (typeof propertyValue === "undefined" || propertyValue === null) return;
  if (data.cascade.delete !== Cascade.CASCADE) return;
  const innerRepo: Repo<M> = repositoryFromTypeMetadata(
    model,
    key,
    this.adapter.alias
  );
  const pkValue = (propertyValue instanceof Model
    ? (propertyValue as M)[innerRepo.pk as keyof M]
    : propertyValue) as string | number;
  const deleted: M = !(propertyValue instanceof Model)
    ? await innerRepo.delete(propertyValue as string, context)
    : await innerRepo.delete(pkValue, context);
  const deletedPk = ((deleted as any)?.[innerRepo.pk] ?? pkValue) as
    | string
    | number;
  await evictAndStashModelsForPopulate(
    context,
    model,
    key as string,
    [deletedPk],
    [deleted]
  );
}

/**
 * @description Handles one-to-many relationship creation
 * @summary Processes a one-to-many relationship when creating a model, either by referencing existing models or creating new ones
 * @template M - The model type extending Model
 * @template R - The repository type extending Repo<M, F, C>
 * @template V - The relations metadata type extending RelationsMetadata
 * @template F - The repository flags type
 * @template C - The context type extending Context<F>
 * @param {R} this - The repository instance
 * @param {Context<F>} context - The context for the operation
 * @param {V} data - The relations metadata
 * @param {string} key - The property key of the relationship
 * @param {M} model - The model instance
 * @return {Promise<void>} A promise that resolves when the operation is complete
 * @function oneToManyOnCreate
 * @memberOf module:core
 * @mermaid
 * sequenceDiagram
 *   participant Caller
 *   participant oneToManyOnCreate
 *   participant repositoryFromTypeMetadata
 *   participant createOrUpdate
 *   participant findPrimaryKey
 *   participant cacheModelForPopulate
 *
 *   Caller->>oneToManyOnCreate: this, context, data, key, model
 *   oneToManyOnCreate->>oneToManyOnCreate: check if propertyValues exists and has length
 *   oneToManyOnCreate->>oneToManyOnCreate: check if all elements have same type
 *   oneToManyOnCreate->>oneToManyOnCreate: create uniqueValues set
 *
 *   alt arrayType is not "object"
 *     oneToManyOnCreate->>repositoryFromTypeMetadata: model, key
 *     repositoryFromTypeMetadata-->>oneToManyOnCreate: repo
 *     loop for each id in uniqueValues
 *       oneToManyOnCreate->>repo: read(id)
 *       repo-->>oneToManyOnCreate: read
 *       oneToManyOnCreate->>cacheModelForPopulate: context, model, key, id, read
 *     end
 *     oneToManyOnCreate->>oneToManyOnCreate: set model[key] = [...uniqueValues]
 *   else arrayType is "object"
 *     oneToManyOnCreate->>findPrimaryKey: propertyValues[0]
 *     findPrimaryKey-->>oneToManyOnCreate: pkName
 *     oneToManyOnCreate->>oneToManyOnCreate: create result set
 *     loop for each m in propertyValues
 *       oneToManyOnCreate->>createOrUpdate: m, context
 *       createOrUpdate-->>oneToManyOnCreate: record
 *       oneToManyOnCreate->>cacheModelForPopulate: context, model, key, record[pkName], record
 *       oneToManyOnCreate->>oneToManyOnCreate: add record[pkName] to result
 *     end
 *     oneToManyOnCreate->>oneToManyOnCreate: set model[key] = [...result]
 *   end
 *
 *   oneToManyOnCreate-->>Caller: void
 */
export async function oneToManyOnCreateUpdate<
  M extends Model,
  R extends Repo<M>,
>(
  this: R,
  context: ContextOf<R>,
  data: RelationsMetadata,
  key: keyof M,
  model: M,
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  oldModel?: M
): Promise<void> {
  const propertyValues: any = model[key];
  if (!propertyValues || !propertyValues.length) return;

  if (!validBidirectionalRelation(model, data)) return;

  const log = context.logger.for(oneToManyOnCreateUpdate);

  const repo = repositoryFromTypeMetadata(model, key, this.adapter.alias);
  const pkName = Model.pk(
    typeof data.class === "function" && !data.class.name
      ? (data.class as any)()
      : data.class
  );
  const result: Set<string> = new Set();

  for (const property of propertyValues) {
    let m: M;
    if (typeof property !== "object") {
      m = await repo.override(this._overrides).read(property, context);
      log.debug(`read: ${m[pkName as keyof typeof m]}`);
    } else {
      log.verbose(
        `Creating or updating one-to-many model: ${property[pkName as keyof typeof property]}`
      );
      m = await createOrUpdate(
        property,
        context,
        this.adapter.alias,
        undefined,
        this._overrides
      );
    }
    log.debug(
      `caching for populate: ${JSON.stringify(m)} under ${m[pkName as keyof typeof m]}`
    );
    await cacheModelForPopulate(
      context,
      model,
      key,
      m[pkName as keyof typeof m] as string | number,
      m
    );
    result.add(m[pkName as keyof typeof m] as string);
  }

  // const arrayType = typeof propertyValues[0];
  // if (!propertyValues.every((item: any) => typeof item === arrayType))
  //   throw new InternalError(
  //     `Invalid operation. All elements of property ${key as string} must match the same type.`
  //   );
  // const log = context.logger.for(oneToManyOnCreateUpdate);
  // const uniqueValues = new Set([...propertyValues]);
  // if (arrayType !== "object") {
  //   const repo = repositoryFromTypeMetadata(model, key, this.adapter.alias);
  //   const read = await repo
  //     .override(this._overrides)
  //     .readAll([...uniqueValues.values()], context);
  //   for (let i = 0; i < read.length; i++) {
  //     const model = read[i];
  //     log.info(`FOUND ONE TO MANY VALUE: ${JSON.stringify(model)}`);
  //     await cacheModelForPopulate(
  //       context,
  //       model,
  //       key,
  //       [...uniqueValues.values()][i],
  //       read
  //     );
  //   }
  //   // for (const model of read) {
  //   //   // const read = await repo.read(id, context);
  //   //
  //   // }
  //   (model as any)[key] = [...uniqueValues];
  //   log.info(`SET ONE TO MANY IDS: ${(model as any)[key]}`);
  //   return;
  // }
  //
  // const pkName = Model.pk(propertyValues[0].constructor);
  //
  // const result: Set<string> = new Set();
  //
  // for (const m of propertyValues) {
  //   log.info(`Creating or updating one-to-many model: ${JSON.stringify(m)}`);
  //   const record = await createOrUpdate(
  //     m,
  //     context,
  //     this.adapter.alias,
  //     undefined,
  //     this._overrides
  //   );
  //   log.info(`caching: ${JSON.stringify(record)} under ${record[pkName]}`);
  //
  //   if (!record[pkName]) {
  //     console.error(`Missing pk for relation ${String(key)}:`, {
  //       pkName,
  //       record,
  //       pkValue: record[pkName],
  //       pkComputed: Model.pk(record, true),
  //     });
  //   }
  //   await cacheModelForPopulate(context, model, key, record[pkName], record);
  // log.info(`Creating or updating one-to-many model: ${JSON.stringify(m)}`);
  // result.add(record[pkName]);
  // }

  (model as any)[key] = [...result];
}

/**
 * @description Handles one-to-many relationship updates
 * @summary Processes a one-to-many relationship when updating a model. An omitted (`undefined`) relation is restored from the persisted model and written back so persistence keeps it; when cascade update is enabled the relation values are then created/updated through oneToManyOnCreateUpdate.
 * @template M - The model type extending Model
 * @template R - The repository type extending Repo<M, F, C>
 * @template V - The relations metadata type extending RelationsMetadata
 * @template F - The repository flags type
 * @template C - The context type extending Context<F>
 * @param {R} this - The repository instance
 * @param {Context<F>} context - The context for the operation
 * @param {V} data - The relations metadata
 * @param {string} key - The property key of the relationship
 * @param {M} model - The model instance
 * @return {Promise<void>} A promise that resolves when the operation is complete
 * @function oneToManyOnUpdate
 * @memberOf module:core
 * @mermaid
 * sequenceDiagram
 *   participant Caller
 *   participant oneToManyOnUpdate
 *   participant oneToManyOnCreate
 *
 *   Caller->>oneToManyOnUpdate: this, context, data, key, model
 *   oneToManyOnUpdate->>oneToManyOnUpdate: check if cascade.update is CASCADE
 *
 *   alt cascade.update is CASCADE
 *     oneToManyOnUpdate->>oneToManyOnCreate: apply(this, [context, data, key, model])
 *     oneToManyOnCreate-->>oneToManyOnUpdate: void
 *   end
 *
 *   oneToManyOnUpdate-->>Caller: void
 */
export async function oneToManyOnUpdate<M extends Model, R extends Repo<M>>(
  this: R,
  context: ContextOf<R>,
  data: RelationsMetadata,
  key: keyof M,
  model: M,
  oldModel?: M
): Promise<void> {
  const rawValue: any = model[key];
  if (typeof rawValue === "undefined") {
    // An omitted relation means "keep what is stored". Fall back to the old
    // model (partial updates disable the merge that would normally restore it)
    // and write the retained value back so it is not dropped on persistence.
    const retained = oldModel ? oldModel[key] : undefined;
    if (typeof retained === "undefined" || retained === null) return;
    (model as any)[key] = retained;
  }
  const { cascade } = data;
  if (cascade.update !== Cascade.CASCADE) return;
  return oneToManyOnCreateUpdate.apply(this as any, [
    context,
    data,
    key as keyof Model,
    model,
    oldModel,
  ]);
}

/**
 * @description Handles one-to-many relationship deletion
 * @summary Processes a one-to-many relationship when deleting a model, deleting all related models when cascade delete is enabled, then evicting each populate cache entry and stashing the deleted models for the rest of the delete operation. If the bulk delete fails after removing part of the batch, each requested id is probed with a repository read and only the ids now returning `NotFoundError` are evicted before the original error is rethrown, so still-existing rows keep resolving from the populate cache.
 * @template M - The model type extending Model
 * @template R - The repository type extending Repo<M, F, C>
 * @template V - The relations metadata type extending RelationsMetadata
 * @template F - The repository flags type
 * @template C - The context type extending Context<F>
 * @param {R} this - The repository instance
 * @param {Context<F>} context - The context for the operation
 * @param {V} data - The relations metadata
 * @param {string} key - The property key of the relationship
 * @param {M} model - The model instance
 * @return {Promise<void>} A promise that resolves when the operation is complete
 * @function oneToManyOnDelete
 * @memberOf module:core
 * @mermaid
 * sequenceDiagram
 *   autonumber
 *   participant Caller
 *   participant oneToManyOnDelete
 *   participant Repo
 *   participant evictAndStashModelsForPopulate
 *   participant evictModelsForPopulate
 *
 *   Caller->>oneToManyOnDelete: this, context, data, key, model
 *   activate oneToManyOnDelete
 *   oneToManyOnDelete->>oneToManyOnDelete: validate cascade, values and element types
 *   oneToManyOnDelete->>oneToManyOnDelete: resolve repo and unique ids
 *   oneToManyOnDelete->>Repo: deleteAll(ids, context)
 *   activate Repo
 *   alt deleteAll succeeds
 *     Repo-->>oneToManyOnDelete: deleted
 *     oneToManyOnDelete->>evictAndStashModelsForPopulate: context, model, key, ids, deleted
 *     activate evictAndStashModelsForPopulate
 *     evictAndStashModelsForPopulate-->>oneToManyOnDelete: void
 *     deactivate evictAndStashModelsForPopulate
 *   else deleteAll throws after removing part of the batch
 *     Repo--x oneToManyOnDelete: error
 *     loop for each requested id
 *       oneToManyOnDelete->>Repo: read(id, context)
 *       alt read throws NotFoundError
 *         oneToManyOnDelete->>oneToManyOnDelete: id confirmed deleted
 *       else read succeeds
 *         oneToManyOnDelete->>oneToManyOnDelete: id still exists; keep cached
 *       end
 *     end
 *     oneToManyOnDelete->>evictModelsForPopulate: context, model, key, confirmed deleted ids
 *     evictModelsForPopulate-->>oneToManyOnDelete: void (one cache copy)
 *     oneToManyOnDelete--x Caller: rethrow original delete error
 *   end
 *   deactivate Repo
 *   oneToManyOnDelete->>oneToManyOnDelete: set model[key] = ids
 *   oneToManyOnDelete-->>Caller: void
 *   deactivate oneToManyOnDelete
 */
export async function oneToManyOnDelete<M extends Model, R extends Repo<M>>(
  this: R,
  context: ContextOf<R>,
  data: RelationsMetadata,
  key: keyof M,
  model: M
): Promise<void> {
  if (data.cascade.delete !== Cascade.CASCADE) return;
  const values = model[key] as any;
  if (!values) return;
  const arrayType = typeof values[0];
  const areAllSameType = values.every((item: any) => typeof item === arrayType);
  if (!areAllSameType)
    throw new InternalError(
      `Invalid operation. All elements of property ${key as string} must match the same type.`
    );
  const clazz =
    typeof data.class === "function" && !data.class.name
      ? (data.class as any)()
      : data.class;

  const isInstantiated = arrayType === "object";
  const repo = isInstantiated
    ? Repository.forModel(clazz, this.adapter.alias)
    : repositoryFromTypeMetadata(model, key, this.adapter.alias);

  const uniqueValues = new Set([
    ...(isInstantiated
      ? values.map((v: Record<string, any>) => v[repo["pk"] as string])
      : values),
  ]);

  const ids = [...uniqueValues.values()];
  let deleted: Model[];
  try {
    deleted = await repo.override(this._overrides).deleteAll(ids, context);
  } catch (e: unknown) {
    context.logger.error(`Failed to delete all records`, e);
    // A bulk delete can fail after removing part of the batch. Evict only the
    // ids we can confirm are gone so still-existing rows keep resolving.
    const confirmedDeleted: Array<string | number> = [];
    for (const id of ids) {
      try {
        await repo.override(this._overrides).read(id, context);
      } catch (readError: unknown) {
        if (readError instanceof NotFoundError) confirmedDeleted.push(id);
      }
    }
    await evictModelsForPopulate(
      context,
      model,
      key as string,
      confirmedDeleted
    );
    throw e;
  }

  await evictAndStashModelsForPopulate(
    context,
    model,
    key as string,
    ids,
    deleted
  );
  (model as any)[key] = ids;
}

/**
 * @description Handles many-to-one relationship creation
 * @summary Processes a many-to-one relationship when creating a model. A
 * primitive value is read from the related repository and cached under the
 * owner relation; a model value is created or updated first, then cached. The
 * relation property is normalised to the related primary key.
 *
 * On create there is no stored relation to preserve or remove. An explicit
 * `null` and an omitted (`undefined`) relation both mean "no related model", so
 * the handler is a no-op and leaves the value as supplied - an explicit `null`
 * stays `null` for the adapter to persist. No create-time cascade runs for
 * either. Because the guard is a truthiness check, falsy primitive values
 * (`0`, `""`, `false`) are also treated as absent.
 * @template M - The owner model type extending Model
 * @template R - The repository type extending Repo<M>
 * @param {R} this - The repository instance
 * @param {ContextOf<R>} context - The context for the operation
 * @param {RelationsMetadata} data - The relations metadata
 * @param {string} key - The relation property key
 * @param {M} model - The owner model being created
 * @return {Promise<void>} A promise that resolves when the relation has been linked
 * @throws {InternalError} If the related model constructor cannot be resolved
 * @function manyToOneOnCreate
 * @memberOf module:core
 * @mermaid
 * sequenceDiagram
 *   autonumber
 *   participant Caller
 *   participant manyToOneOnCreate
 *   participant relatedRepo
 *   participant createOrUpdate
 *   participant cacheModelForPopulate
 *
 *   Caller->>manyToOneOnCreate: this, context, data, key, model
 *   activate manyToOneOnCreate
 *   alt relation value is null or undefined
 *     manyToOneOnCreate-->>Caller: void - no linked model, value left as supplied
 *   else relation value is a primitive primary key
 *     manyToOneOnCreate->>manyToOneOnCreate: validate bidirectional relation
 *     manyToOneOnCreate->>relatedRepo: read(propertyValue, context)
 *     relatedRepo-->>manyToOneOnCreate: related record
 *     manyToOneOnCreate->>cacheModelForPopulate: cache related record
 *     manyToOneOnCreate->>manyToOneOnCreate: set model[key] = primary key
 *   else relation value is a model instance
 *     manyToOneOnCreate->>manyToOneOnCreate: validate bidirectional relation
 *     manyToOneOnCreate->>createOrUpdate: createOrUpdate(value, context)
 *     createOrUpdate-->>manyToOneOnCreate: record
 *     manyToOneOnCreate->>cacheModelForPopulate: cache record under its primary key
 *     manyToOneOnCreate->>manyToOneOnCreate: set model[key] = record primary key
 *   end
 *   manyToOneOnCreate-->>Caller: void
 *   deactivate manyToOneOnCreate
 */
export async function manyToOneOnCreate<M extends Model, R extends Repo<M>>(
  this: R,
  context: ContextOf<R>,
  data: RelationsMetadata,
  key: keyof M,
  model: M
): Promise<void> {
  const propertyValue: any = model[key];
  if (!propertyValue) return;

  if (!validBidirectionalRelation(model, data)) return;
  const log = context.logger.for(manyToOneOnCreate);
  // If it's a primitive value (ID), read the existing record
  if (typeof propertyValue !== "object") {
    const innerRepo = repositoryFromTypeMetadata(
      model,
      key,
      this.adapter.alias
    );
    const read = await innerRepo
      .override(this._overrides)
      .read(propertyValue, context);
    await cacheModelForPopulate(context, model, key, propertyValue, read);
    (model as any)[key] = propertyValue;
    return;
  }

  const constructor =
    data.class instanceof Model ? data.class.constructor : (data.class as any);
  if (!constructor)
    throw new InternalError(`Could not find model ${data.class}`);
  log.info(
    `Creating or updating many-to-one model: ${JSON.stringify(propertyValue)}`
  );
  const record = await createOrUpdate(
    propertyValue,
    context,
    this.adapter.alias,
    undefined,
    this._overrides
  );
  const pk = Model.pk(record);

  log.info(`caching: ${JSON.stringify(record)} under ${record[pk]}`);
  await cacheModelForPopulate(
    context,
    model,
    key,
    record[pk] as string,
    record
  );
  (model as any)[key] = record[pk];
}

/**
 * @description Validates a bidirectional relation's populate flags
 * @summary Resolves the inverse relation metadata and throws when both sides of
 * a bidirectional relation request automatic population. Bidirectional populate
 * would make each side fetch the other recursively, so one side must set
 * `populate` to false. Returns true when the relation is valid.
 * @template M - The model type extending Model
 * @param {M} model - The model instance owning the relation
 * @param {RelationsMetadata} data - The relations metadata to validate
 * @return {boolean} True when the relation can proceed
 * @throws {InternalError} If both sides of a bidirectional relation enable populate
 * @function validBidirectionalRelation
 * @memberOf module:core
 */
export function validBidirectionalRelation<M extends Model>(
  model: M,
  data: RelationsMetadata
): boolean {
  let metaReverseRelation: any;
  const relationConstructor =
    typeof data.class === "function" && data.class.name
      ? data.class
      : (data.class as any)();

  // get the inverse relation metadata
  const metaReverseRelationMeta = Metadata.get(
    relationConstructor,
    PersistenceKeys.RELATIONS
  );

  if (metaReverseRelationMeta)
    metaReverseRelation = Object.values(metaReverseRelationMeta)?.find(
      (rel: any) => {
        const relationConstructor =
          typeof rel.class === "function" && rel.class.name
            ? rel.class
            : (rel.class as any)();
        return model instanceof relationConstructor;
      }
    );

  // If populate is set to true on both sides, we should throw an error.
  if (metaReverseRelation?.populate === true && data?.populate === true) {
    throw new InternalError(
      "Bidirectional populate is not allowed. Please set populate to false on one side of the relation."
    );
  }
  return true;
}

/**
 * @description Handles many-to-one relationship updates
 * @summary Processes a many-to-one relationship when updating a model. The
 * relation value follows an explicit null-vs-undefined contract:
 *
 * - `null` removes the relation. The null is left in place so the adapter
 *   clears the foreign key on write. `@manyToOne` has no update-time cascade
 *   delete, so the previously referenced row and its populate-cache entry are
 *   retained.
 * - `undefined` means the relation was omitted, typically by a partial update.
 *   The stored value is read from `oldModel`, written back onto `model` so
 *   persistence does not drop it, and cascade update still runs on the
 *   retained value when `cascade.update` is `Cascade.CASCADE`. When `oldModel`
 *   is absent, or its stored value is `null`/`undefined`, the handler is a
 *   no-op.
 * - Any other value keeps the existing behaviour: it is delegated to
 *   `manyToOneOnCreate` only when `cascade.update` is `Cascade.CASCADE`;
 *   otherwise the handler is a no-op.
 * @template M - The owner model type extending Model
 * @template R - The repository type extending Repo<M>
 * @param {R} this - The repository instance
 * @param {ContextOf<R>} context - The context for the operation
 * @param {RelationsMetadata} data - The relations metadata
 * @param {string} key - The relation property key
 * @param {M} model - The owner model being updated
 * @param {M} [oldModel] - The persisted model used to recover an omitted (`undefined`) relation; when unavailable the stored value cannot be restored
 * @return {Promise<void>} A promise that resolves when the relation has been updated
 * @function manyToOneOnUpdate
 * @memberOf module:core
 * @mermaid
 * sequenceDiagram
 *   autonumber
 *   participant Caller
 *   participant manyToOneOnUpdate
 *   participant oldModel
 *   participant manyToOneOnCreate
 *
 *   Caller->>manyToOneOnUpdate: this, context, data, key, model, oldModel?
 *   activate manyToOneOnUpdate
 *   alt model[key] is null
 *     manyToOneOnUpdate-->>Caller: void - FK left null, old parent retained
 *   else model[key] is undefined
 *     manyToOneOnUpdate->>oldModel: read oldModel[key]
 *     alt retained value is null or undefined
 *       manyToOneOnUpdate-->>Caller: void - nothing to retain
 *     else retained value exists
 *       manyToOneOnUpdate->>manyToOneOnUpdate: write retained value back to model[key]
 *     end
 *   end
 *   alt cascade.update is CASCADE
 *     manyToOneOnUpdate->>manyToOneOnCreate: delegate link and cache seeding
 *     manyToOneOnCreate-->>manyToOneOnUpdate: void
 *   else cascade.update is not CASCADE
 *     manyToOneOnUpdate->>manyToOneOnUpdate: no-op
 *   end
 *   manyToOneOnUpdate-->>Caller: void
 *   deactivate manyToOneOnUpdate
 */
export async function manyToOneOnUpdate<M extends Model, R extends Repo<M>>(
  this: R,
  context: ContextOf<R>,
  data: RelationsMetadata,
  key: keyof M,
  model: M,
  oldModel?: M
): Promise<void> {
  const rawValue: any = model[key];
  // An explicit `null` removes the relation: leave the null in place so the
  // FK is cleared on write. @manyToOne has no update-time cascadeDelete, so
  // the previously referenced row is retained.
  if (rawValue === null) return;
  if (typeof rawValue === "undefined") {
    // An omitted relation means "keep what is stored". Fall back to the old
    // model (partial updates disable the merge that would normally restore it)
    // and write the retained value back so it is not dropped on persistence.
    const retained = oldModel ? oldModel[key] : undefined;
    if (typeof retained === "undefined" || retained === null) return;
    (model as any)[key] = retained;
  }
  const { cascade } = data;
  if (cascade.update !== Cascade.CASCADE) return;
  return manyToOneOnCreate.apply(this as any, [
    context,
    data,
    key as keyof Model,
    model,
  ]);
}

/**
 * @description Handles many-to-one relationship deletion
 * @summary Deletes the referenced model when cascade delete is enabled, evicts its populate cache entry using the same context, and stashes the deleted model so the delete operation's population can still observe it.
 * @template M - The model type extending Model
 * @template R - The repository type extending Repo<M>
 * @param {R} this - The repository instance
 * @param {ContextOf<R>} context - The context for the operation
 * @param {RelationsMetadata} data - The relations metadata
 * @param {string} key - The property key of the relationship
 * @param {M} model - The model instance whose relation is being deleted
 * @return {Promise<void>} A promise that resolves when the operation is complete
 * @function manyToOneOnDelete
 * @memberOf module:core
 * @mermaid
 * sequenceDiagram
 *   autonumber
 *   participant Caller
 *   participant manyToOneOnDelete
 *   participant repo
 *   participant evictAndStashModelsForPopulate
 *
 *   Caller->>manyToOneOnDelete: this, context, data, key, model
 *   activate manyToOneOnDelete
 *   manyToOneOnDelete->>manyToOneOnDelete: resolve value, repo and repoId
 *   manyToOneOnDelete->>repo: delete(repoId, context)
 *   activate repo
 *   repo-->>manyToOneOnDelete: deleted
 *   deactivate repo
 *   manyToOneOnDelete->>evictAndStashModelsForPopulate: context, model, key, [repoId], [deleted]
 *   activate evictAndStashModelsForPopulate
 *   evictAndStashModelsForPopulate-->>manyToOneOnDelete: void
 *   deactivate evictAndStashModelsForPopulate
 *   manyToOneOnDelete->>manyToOneOnDelete: set model[key] = repoId
 *   manyToOneOnDelete-->>Caller: void
 *   deactivate manyToOneOnDelete
 */
export async function manyToOneOnDelete<M extends Model, R extends Repo<M>>(
  this: R,
  context: ContextOf<R>,
  data: RelationsMetadata,
  key: keyof M,
  model: M
): Promise<void> {
  if (data.cascade.delete !== Cascade.CASCADE) return;
  const value = model[key] as any;
  if (!value) return;
  const isInstantiated = typeof value === "object";
  const repo = isInstantiated
    ? Repository.forModel(value, this.adapter.alias)
    : repositoryFromTypeMetadata(model, key, this.adapter.alias);

  const repoId = isInstantiated ? value[repo["pk"] as string] : value;

  const deleted = await repo.override(this._overrides).delete(repoId, context);
  await evictAndStashModelsForPopulate(
    context,
    model,
    key as string,
    [repoId],
    [deleted]
  );

  (model as any)[key] = repoId;
}

/**
 * @description Ensures a many-to-many owner has a primary key before junction
 * rows are written
 * @summary Reads the owner's primary-key property and, when it is still
 * undefined, allocates the next value from the repository sequence and assigns
 * it to the model. Junction rows need the owner key, so this must run before
 * `getOrCreateJunctionModel` persists any links.
 * @template M - The owner model type extending Model
 * @template R - The repository type extending Repo<M>
 * @param {R} repo - The repository that owns the initiated operation
 * @param {M} modelA - The owner model whose primary key is required
 * @param {ContextOf<R>} context - The context used to obtain the next sequence value
 * @return {Promise<void>} A promise that resolves once the owner has a primary key
 * @function ensureManyToManyOwnerPk
 * @memberOf module:core
 */
async function ensureManyToManyOwnerPk<M extends Model, R extends Repo<M>>(
  repo: R,
  modelA: M,
  context: ContextOf<R>
): Promise<void> {
  const modelPkName = Model.pk(modelA.constructor as ModelConstructor<M>);
  if (typeof (modelA as any)[modelPkName] === "undefined") {
    (modelA as any)[modelPkName] = await getNextId(repo, modelA, context);
  }
}

/**
 * @description Persists the supplied relation values and links them to the owner
 * @summary Shared implementation behind `manyToManyOnCreate` and
 * `manyToManyOnUpdate`. Primitive values are treated as existing related
 * primary keys: they are read in bulk, cached under the owner relation, and
 * linked in the junction table. Model values are created or updated first, then
 * cached and linked. In both paths the owner primary key is ensured before the
 * junction rows are inserted. The method returns the resolved related primary
 * keys so callers can normalise `model[key]` to ids without re-deriving them.
 * @template M - The owner model type extending Model
 * @template R - The repository type extending Repo<M>
 * @param {R} repo - The repository that owns the initiated operation
 * @param {ContextOf<R>} context - The context for the operation
 * @param {RelationsMetadata} data - The relations metadata
 * @param {string} key - The relation property key
 * @param {M} modelA - The owner model receiving the relation
 * @param {any[]} values - The relation values, either primary keys or model instances
 * @return {Promise<Array<string|number|bigint>>} The resolved related primary keys
 * @throws {InternalError} If the values do not all share the same runtime type
 * @function linkManyToManyValues
 * @memberOf module:core
 * @mermaid
 * sequenceDiagram
 *   autonumber
 *   participant Caller
 *   participant linkManyToManyValues
 *   participant relatedRepo
 *   participant cacheModelForPopulate
 *   participant ensureManyToManyOwnerPk
 *   participant getOrCreateJunctionModel
 *
 *   Caller->>linkManyToManyValues: repo, context, data, key, modelA, values
 *   activate linkManyToManyValues
 *   linkManyToManyValues->>linkManyToManyValues: validate values share one type
 *   linkManyToManyValues->>linkManyToManyValues: deduplicate values
 *   alt primitive primary keys
 *     linkManyToManyValues->>relatedRepo: readAll(unique ids, context)
 *     relatedRepo-->>linkManyToManyValues: records
 *     loop for each record
 *       linkManyToManyValues->>cacheModelForPopulate: context, modelA, key, id, record
 *     end
 *     linkManyToManyValues->>ensureManyToManyOwnerPk: repo, modelA, context
 *     ensureManyToManyOwnerPk-->>linkManyToManyValues: void
 *     linkManyToManyValues->>getOrCreateJunctionModel: modelA, unique ids, context, data
 *     getOrCreateJunctionModel-->>linkManyToManyValues: junction model
 *     linkManyToManyValues-->>Caller: unique ids
 *   else model instances
 *     loop for each model value
 *       linkManyToManyValues->>linkManyToManyValues: createOrUpdate(value)
 *       linkManyToManyValues->>cacheModelForPopulate: context, modelA, key, record pk, record
 *       linkManyToManyValues->>linkManyToManyValues: collect resolved pk
 *     end
 *     linkManyToManyValues->>ensureManyToManyOwnerPk: repo, modelA, context
 *     ensureManyToManyOwnerPk-->>linkManyToManyValues: void
 *     linkManyToManyValues->>getOrCreateJunctionModel: modelA, values, context, data
 *     getOrCreateJunctionModel-->>linkManyToManyValues: junction model
 *     linkManyToManyValues-->>Caller: resolved pks
 *   end
 *   deactivate linkManyToManyValues
 */
async function linkManyToManyValues<M extends Model, R extends Repo<M>>(
  repo: R,
  context: ContextOf<R>,
  data: RelationsMetadata,
  key: keyof M,
  modelA: M,
  values: any[]
): Promise<Array<string | number | bigint>> {
  if (!values || !values.length) return [];
  const alias = (repo as any).adapter.alias;
  const overrides = (repo as any)._overrides;
  const log = context.logger.for(linkManyToManyValues);

  const arrayType = typeof values[0];
  if (!values.every((item: any) => typeof item === arrayType))
    throw new InternalError(
      `Invalid operation. All elements of property ${key as string} must match the same type.`
    );
  const uniqueValues = [...new Set(values)];

  // Primitive values are existing related primary keys.
  if (arrayType !== "object") {
    const relatedRepo = repositoryFromTypeMetadata(modelA, key, alias);
    const records = await relatedRepo
      .override(overrides)
      .readAll([...uniqueValues.values()], context);
    for (let i = 0; i < records.length; i++) {
      log.info(`FOUND MANY TO MANY VALUE: ${JSON.stringify(records[i])}`);
      await cacheModelForPopulate(
        context,
        modelA,
        key,
        uniqueValues[i] as string | number,
        records[i]
      );
    }
    await ensureManyToManyOwnerPk(repo, modelA, context);
    await getOrCreateJunctionModel.apply(repo as Repo<Model>, [
      modelA,
      [...uniqueValues] as any[],
      log,
      context,
      data,
    ]);
    return [...uniqueValues] as Array<string | number | bigint>;
  }

  const pkName = Model.pk(values[0].constructor);
  const result: Set<string | number | bigint> = new Set();
  for (const propertyValue of values) {
    log.info(
      `Creating or updating many-to-many model: ${JSON.stringify(propertyValue)}`
    );
    const record = await createOrUpdate(
      propertyValue,
      context,
      alias,
      undefined,
      overrides
    );
    log.info(`caching: ${JSON.stringify(record)} under ${record[pkName]}`);
    await cacheModelForPopulate(context, modelA, key, record[pkName], record);
    propertyValue.id = record.id;
    result.add(record[pkName]);
  }

  await ensureManyToManyOwnerPk(repo, modelA, context);
  const JunctionModel = await getOrCreateJunctionModel.apply(
    repo as Repo<Model>,
    [modelA, values as Model[], log, context, data]
  );
  log.info(`Junction model created: ${JunctionModel.name}`);

  return [...result];
}

/**
 * @description Handles many-to-many relationship creation
 * @summary Processes a many-to-many relationship when creating a model. It
 * validates the bidirectional wiring, delegates persistence, cache seeding and
 * junction insertion to `linkManyToManyValues`, then normalises `model[key]` to
 * the resolved related primary keys. An empty relation is a no-op.
 * @template M - The owner model type extending Model
 * @template R - The repository type extending Repo<M>
 * @param {R} this - The repository instance
 * @param {ContextOf<R>} context - The context for the operation
 * @param {RelationsMetadata} data - The relations metadata
 * @param {string} key - The relation property key
 * @param {M} modelA - The owner model being created
 * @return {Promise<void>} A promise that resolves when the relation has been linked
 * @function manyToManyOnCreate
 * @memberOf module:core
 * @mermaid
 * sequenceDiagram
 *   autonumber
 *   participant Caller
 *   participant manyToManyOnCreate
 *   participant linkManyToManyValues
 *
 *   Caller->>manyToManyOnCreate: this, context, data, key, modelA
 *   activate manyToManyOnCreate
 *   alt relation is empty
 *     manyToManyOnCreate-->>Caller: void
 *   else relation has values
 *     manyToManyOnCreate->>manyToManyOnCreate: validate bidirectional relation
 *     manyToManyOnCreate->>linkManyToManyValues: repo, context, data, key, modelA, values
 *     activate linkManyToManyValues
 *     linkManyToManyValues-->>manyToManyOnCreate: resolved ids
 *     deactivate linkManyToManyValues
 *     manyToManyOnCreate->>manyToManyOnCreate: set modelA[key] = ids
 *     manyToManyOnCreate-->>Caller: void
 *   end
 *   deactivate manyToManyOnCreate
 */
export async function manyToManyOnCreate<M extends Model, R extends Repo<M>>(
  this: R,
  context: ContextOf<R>,
  data: RelationsMetadata,
  key: keyof M,
  modelA: M
): Promise<void> {
  const propertyValues: any = modelA[key];
  if (!propertyValues || !propertyValues.length) return;
  if (!validBidirectionalRelation(modelA, data)) return;

  const ids = await linkManyToManyValues(
    this,
    context,
    data,
    key,
    modelA,
    [...propertyValues]
  );
  (modelA as any)[key] = ids;
  context.logger
    .for(manyToManyOnCreate)
    .info(`SET MANY TO MANY IDS: ${JSON.stringify(ids)}`);
}

/**
 * @description Resolves the primary key to use for a many-to-many owner
 * @summary Returns the model's existing primary key when it is already set;
 * otherwise allocates the next value from the model's sequence through the
 * adapter so the owner can be referenced from junction rows before it is
 * persisted.
 * @template M - The owner model type extending Model
 * @template R - The repository type extending Repo<M>
 * @param {R} repo - The repository that owns the initiated operation
 * @param {M} modelA - The owner model that needs an identifier
 * @param {ContextOf<R>} context - The context used to obtain the next sequence value
 * @return {Promise<string|number|bigint>} The existing or newly allocated primary key
 * @throws {InternalError} If the sequence cannot be instantiated
 * @function getNextId
 * @memberOf module:core
 */
async function getNextId<M extends Model, R extends Repo<M>>(
  repo: R,
  modelA: M,
  context: ContextOf<R>
): Promise<string | number | bigint> {
  // Get the next id for the model before it is persisted so we can put it in the junction table
  const modelPkName = Model.pk(modelA.constructor as ModelConstructor<M>);

  const modelAId: any = modelA[modelPkName];
  if (modelAId !== undefined) {
    return modelAId;
  }

  const pkProps = Model.sequenceFor(modelA.constructor as ModelConstructor<M>);
  if (!pkProps?.name) {
    pkProps.name = Model.sequenceName(modelA, "pk");
  }
  let sequence: Sequence;
  try {
    // Access adapter through the public property 'db' or use type assertion
    sequence = await (repo as any).adapter.Sequence(
      pkProps,
      repo["_overrides"]
    );
    return await sequence.next(context);
  } catch (e: any) {
    throw new InternalError(
      `Failed to instantiate Sequence ${pkProps.name}: ${e}`
    );
  }
}

/**
 * @description Creates or updates the junction rows for a many-to-many link
 * @summary Builds the dynamic junction model for the owner/related pair, maps
 * each related value to its foreign-key content, and persists one junction
 * record per related model through `createOrUpdate`. Model values contribute
 * their primary keys; primitive values are used directly. The constructed
 * junction model class is returned for callers that need its metadata.
 * @template M - The owner model type extending Model
 * @template R - The repository type extending Repo<M>
 * @param {R} this - The repository instance that owns the relation
 * @param {Model} modelA - The owner model
 * @param {Array<Model|any>} modelsB - The related models or their primary keys
 * @param {any} log - The operation logger used for progress messages
 * @param {ContextOf<R>} context - The context for the operation
 * @param {RelationsMetadata} [metadata] - The relations metadata, including join-table options
 * @return {Promise<Constructor<Model<false>>>} The constructed junction model constructor
 * @function getOrCreateJunctionModel
 * @memberOf module:core
 */
async function getOrCreateJunctionModel<M extends Model, R extends Repo<M>>(
  this: R,
  modelA: Model,
  modelsB: Model[] | any[],
  log: any,
  context: ContextOf<R>,
  metadata?: RelationsMetadata
): Promise<Constructor<Model<false>>> {
  const { JunctionModel, fkA, fkB } = getAndConstructJunctionTable(
    modelA,
    modelsB[0],
    metadata
  );

  for (const modelB of modelsB) {
    log.info(
      `Creating or updating many-to-many junction model: ${JSON.stringify(modelB)}`
    );
    // If it is a model, find and store fk content, else it is fk value directly
    const junctionRegister = {
      [fkA]:
        modelA instanceof Model
          ? modelA[
              Model.pk(modelA.constructor as Constructor) as keyof typeof modelA
            ]
          : modelA,
      [fkB]:
        modelB instanceof Model
          ? modelB[
              Model.pk(modelB.constructor as Constructor) as keyof typeof modelB
            ]
          : modelB,
    };
    await createOrUpdate(
      new JunctionModel(junctionRegister),
      context,
      this.adapter.alias,
      undefined,
      this._overrides
    );
  }

  return JunctionModel;
}

/**
 * @description Builds the dynamic junction model for a many-to-many relation
 * @summary Resolves both table names, derives the foreign-key property names,
 * and constructs an anonymous `Model` subclass decorated with a generated
 * primary key, the two required foreign keys, and `@model()`. The join-table
 * name comes from the relation metadata when supplied, otherwise from the two
 * table names. Every call builds a fresh class so differing relation pairs do
 * not share metadata.
 * @param {Model} modelA - The owner model instance
 * @param {Model|any} modelB - The related model instance or its constructor
 * @param {RelationsMetadata} [metadata] - The relations metadata, including join-table options
 * @return {{fkA: string, fkB: string, JunctionModel: Constructor<Model<false>>}} The foreign-key names and junction model constructor
 * @throws {InternalError} If either table name cannot be resolved
 * @function getAndConstructJunctionTable
 * @memberOf module:core
 */
export function getAndConstructJunctionTable(
  modelA: Model,
  modelB: Model | any,
  metadata?: RelationsMetadata
): { fkA: string; fkB: string; JunctionModel: Constructor<Model<false>> } {
  // Get the name of the table and fks
  const modelAName = Model.tableName(modelA);
  let modelBName;
  if (modelB instanceof Model) modelBName = Model.tableName(modelB);
  else if (
    Model.isModel(modelB as Record<string, any>) &&
    typeof modelB === "function"
  ) {
    modelBName = modelB.name ? modelB.name : (modelB as any)()?.name;
  } else if (metadata?.class) {
    const clazz =
      typeof metadata.class === "function" && !metadata.class.name
        ? (metadata.class as any)()
        : metadata.class;
    modelBName = Model.tableName(clazz);
  }
  if (!modelAName || !modelBName)
    throw new InternalError("Missing tablenames to create junction table");

  const junctionTableName = metadata?.joinTable?.name
    ? metadata?.joinTable?.name
    : `${modelAName}_${modelBName}`;
  const fkA = `${modelAName?.toLowerCase()}_fk`;
  const fkB = `${modelBName?.toLowerCase()}_fk`;

  // Anonymous class to be able to change name
  const DynamicJunctionModel = class extends Model {
    id!: number;
    [fkA]!: number;
    [fkB]!: number;
    constructor(arg?: ModelArg<any>) {
      super(arg);
    }
  };

  Object.defineProperty(DynamicJunctionModel, "name", {
    value: junctionTableName,
    writable: false,
  });

  // Apply the decorators
  pk({ type: Number })(DynamicJunctionModel.prototype, "id");
  required()(DynamicJunctionModel.prototype, fkA as any);
  required()(DynamicJunctionModel.prototype, fkB as any);

  // Apply @model() decorator to the class
  const DecoratedModel = model()(DynamicJunctionModel);

  Metadata.set(DynamicJunctionModel, PersistenceKeys.TABLE, junctionTableName);
  return {
    fkA,
    fkB,
    JunctionModel: DecoratedModel as Constructor<Model<false>>,
  };
}

/**
 * @description Resolves the related model constructor from relation metadata
 * @summary Relation metadata stores either a concrete constructor or a thunk
 * that returns one, which keeps cross-references lazy. This normalises both
 * forms to a constructor so callers can inspect or instantiate the related
 * model.
 * @param {RelationsMetadata} data - The relations metadata to resolve
 * @return {Constructor<any>} The related model constructor
 * @function resolveRelationConstructor
 * @memberOf module:core
 */
function resolveRelationConstructor(data: RelationsMetadata): Constructor<any> {
  return typeof data.class === "function" && !data.class.name
    ? (data.class as any)()
    : (data.class as Constructor<any>);
}

/**
 * @description Reduces a many-to-many relation entry to its primary-key value
 * @summary Returns `undefined` for `null`/`undefined`, the entry's primary key
 * when it is an object, and the entry itself when it is already a primitive.
 * The update sync uses this to compare old and new relation membership without
 * assuming either side is instantiated.
 * @param {any} value - The relation entry, either a model or a primary key
 * @return {string|number|bigint|undefined} The resolved primary key, or undefined when absent
 * @function toManyToManyPkValue
 * @memberOf module:core
 */
function toManyToManyPkValue(
  value: any
): string | number | bigint | undefined {
  if (value === null || typeof value === "undefined") return undefined;
  return value !== null && typeof value === "object"
    ? (value[Model.pk(value) as any] as string | number | bigint)
    : (value as string | number | bigint);
}

/**
 * @description Removes the junction rows linking an owner to related models
 * @summary Deletes the `many-to-many` join-table rows for the given owner,
 * optionally restricted to a set of related primary keys. It is used by both the
 * update sync (removed entries) and the delete handler (parent teardown) so the
 * join table never keeps dangling links. Passing an empty `relatedPks` array is
 * a no-op; omitting it removes every row owned by the parent.
 * @template M - The owner model type extending Model
 * @template R - The repository type extending Repo<M>
 * @param {R} repo - The repository that owns the relation
 * @param {ContextOf<R>} context - The context for the operation
 * @param {M} modelA - The owner model whose junction rows are removed
 * @param {any[]} [relatedValues] - The relation values used to resolve the junction model
 * @param {RelationsMetadata} data - The relations metadata
 * @param {string|number|bigint} parentPk - The owner primary key the rows must reference
 * @param {ReadonlyArray<string|number|bigint>} [relatedPks] - The related primary keys to unlink; omit to remove every row for the owner
 * @return {Promise<void>} A promise that resolves once the matching junction rows are deleted
 * @function unlinkManyToManyJunctions
 * @memberOf module:core
 * @mermaid
 * sequenceDiagram
 *   autonumber
 *   participant Caller
 *   participant unlinkManyToManyJunctions
 *   participant junctionRepo
 *
 *   Caller->>unlinkManyToManyJunctions: repo, context, modelA, relatedValues, data, parentPk, relatedPks
 *   activate unlinkManyToManyJunctions
 *   alt empty relatedPks array
 *     unlinkManyToManyJunctions-->>Caller: void (no-op)
 *   else unlink requested
 *     unlinkManyToManyJunctions->>unlinkManyToManyJunctions: build junction model and fk names
 *     unlinkManyToManyJunctions->>junctionRepo: select where fkA = parentPk and fkB in relatedPks
 *     junctionRepo-->>unlinkManyToManyJunctions: junction rows
 *     alt no matching rows
 *       unlinkManyToManyJunctions-->>Caller: void
 *     else matching rows
 *       unlinkManyToManyJunctions->>junctionRepo: deleteAll(junction primary keys, context)
 *       junctionRepo-->>unlinkManyToManyJunctions: deleted
 *       unlinkManyToManyJunctions-->>Caller: void
 *     end
 *   end
 *   deactivate unlinkManyToManyJunctions
 */
async function unlinkManyToManyJunctions<M extends Model, R extends Repo<M>>(
  repo: R,
  context: ContextOf<R>,
  modelA: M,
  relatedValues: any[] | undefined,
  data: RelationsMetadata,
  parentPk: string | number | bigint,
  relatedPks?: ReadonlyArray<string | number | bigint>
): Promise<void> {
  if (relatedPks && relatedPks.length === 0) return;
  const { JunctionModel, fkA, fkB } = getAndConstructJunctionTable(
    modelA,
    relatedValues?.[0],
    data
  );
  const junctionRepo: any = Repository.forModel(
    JunctionModel as unknown as ModelConstructor<Model>,
    (repo as any).adapter.alias
  );
  let condition = junctionRepo.attr(fkA).eq(parentPk);
  if (relatedPks)
    condition = condition.and(junctionRepo.attr(fkB).in([...relatedPks]));
  const rows: any[] = await junctionRepo
    .select()
    .where(condition)
    .execute(context);
  if (!rows.length) return;
  const junctionPk = Model.pk(JunctionModel as unknown as Constructor);
  const ids = rows
    .map((row) => row[junctionPk as any])
    .filter((id) => id !== null && typeof id !== "undefined");
  if (!ids.length) return;
  await junctionRepo.override((repo as any)._overrides).deleteAll(ids, context);
}

/**
 * @description Handles many-to-many relationship updates
 * @summary Synchronises a many-to-many relation when a model is updated. It
 * compares the old and new relation entries by primary key, links additions
 * through `linkManyToManyValues`, unlinks removed entries from the junction
 * table, and deletes removed related models when cascade delete is enabled.
 * Removed ids are evicted from the populate cache in one batched pass; retained
 * ids are left cached. If the bulk delete fails, only the ids confirmed deleted
 * by a repository read are evicted before the original error is rethrown.
 * Without cascade update the method is a no-op. When `model[key]` is
 * `undefined` the relation was omitted by a partial update: the stored value is
 * restored from the persisted model and written back so it is not dropped on
 * persistence; if no stored value exists the method returns early. This avoids
 * treating the omission as an empty relation. An explicit `[]` clears on both
 * the merged and unmerged paths; an explicit `null` clears only on the unmerged
 * (`mergeForUpdate=false`) path, because the default merged path drops `null`
 * in `Model.merge` and keeps the prior relation (fail-safe).
 * @template M - The owner model type extending Model
 * @template R - The repository type extending Repo<M>
 * @param {R} this - The repository instance
 * @param {ContextOf<R>} context - The context for the operation
 * @param {RelationsMetadata} data - The relations metadata
 * @param {string} key - The relation property key
 * @param {M} model - The new model instance carrying the updated relation
 * @param {M} [oldModel] - The persisted model used to detect removed entries
 * @return {Promise<void>} A promise that resolves when the relation and cache are synchronised
 * @function manyToManyOnUpdate
 * @memberOf module:core
 * @mermaid
 * sequenceDiagram
 *   autonumber
 *   participant Caller
 *   participant manyToManyOnUpdate
 *   participant linkManyToManyValues
 *   participant unlinkManyToManyJunctions
 *   participant relatedRepo
 *   participant evictModelsForPopulate
 *
 *   Caller->>manyToManyOnUpdate: this, context, data, key, model, oldModel
 *   activate manyToManyOnUpdate
 *   alt cascade update not enabled
 *     manyToManyOnUpdate-->>Caller: void (no-op)
 *   else cascade update enabled
 *     manyToManyOnUpdate->>manyToManyOnUpdate: validate bidirectional relation
 *     alt model[key] is undefined (relation omitted)
 *       manyToManyOnUpdate-->>Caller: void (no-op; no unlink, no cascade delete)
 *     else relation supplied (explicit values, [] or null)
 *       manyToManyOnUpdate->>manyToManyOnUpdate: reduce old and new values to primary keys
 *       manyToManyOnUpdate->>manyToManyOnUpdate: compute additions, retained and removals
 *       manyToManyOnUpdate->>linkManyToManyValues: additions
 *       linkManyToManyValues-->>manyToManyOnUpdate: addition ids
 *       alt removals exist
 *         manyToManyOnUpdate->>unlinkManyToManyJunctions: oldValues, parentPk, removal ids
 *         unlinkManyToManyJunctions-->>manyToManyOnUpdate: void
 *         alt cascade delete enabled
 *           manyToManyOnUpdate->>relatedRepo: deleteAll(removal ids, context)
 *           alt deleteAll succeeds
 *             relatedRepo-->>manyToManyOnUpdate: deleted
 *           else deleteAll throws after removing part of the batch
 *             relatedRepo--x manyToManyOnUpdate: error
 *             manyToManyOnUpdate->>relatedRepo: read each removal id
 *             relatedRepo-->>manyToManyOnUpdate: NotFoundError confirms deletion
 *             manyToManyOnUpdate->>evictModelsForPopulate: confirmed deleted ids
 *             manyToManyOnUpdate--x Caller: rethrow original error
 *           end
 *         end
 *         manyToManyOnUpdate->>evictModelsForPopulate: removal ids
 *         evictModelsForPopulate-->>manyToManyOnUpdate: void (one cache copy)
 *       end
 *       manyToManyOnUpdate->>manyToManyOnUpdate: set model[key] = retained ids + addition ids
 *       manyToManyOnUpdate-->>Caller: void
 *     end
 *   end
 *   deactivate manyToManyOnUpdate
 */
export async function manyToManyOnUpdate<M extends Model, R extends Repo<M>>(
  this: R,
  context: ContextOf<R>,
  data: RelationsMetadata,
  key: keyof M,
  model: M,
  oldModel?: M
): Promise<void> {
  // A partial update that omits the relation must not be treated as an empty
  // relation; otherwise every old id is unlinked (and cascade-deleted). This
  // mirrors `cascadeDelete` and the single-relation handlers: restore the
  // stored value from the old model and write it back so persistence does not
  // drop the relation. An explicit `[]` still clears on both the merged and
  // unmerged paths. An explicit `null` clears only on the unmerged
  // (`mergeForUpdate=false`) path: with the default merged path `Model.merge`
  // drops `null`, so the merged model keeps the prior relation (fail-safe).
  if (typeof model[key] === "undefined") {
    const retained = oldModel ? oldModel[key] : undefined;
    if (typeof retained === "undefined" || retained === null) return;
    (model as any)[key] = retained;
  }
  const { cascade } = data;
  if (cascade.update !== Cascade.CASCADE) return;
  if (!validBidirectionalRelation(model, data)) return;

  const pkName = Model.pk(model.constructor as ModelConstructor<M>);
  const newValues: any[] = (model[key] as any) || [];
  const oldValues: any[] = (oldModel?.[key] as any) || [];

  const newIds = newValues
    .map(toManyToManyPkValue)
    .filter((id): id is string | number | bigint => typeof id !== "undefined");
  const oldIds = oldValues
    .map(toManyToManyPkValue)
    .filter((id): id is string | number | bigint => typeof id !== "undefined");

  const newKeySet = new Set(newIds.map((id) => `${id}`));
  const oldKeySet = new Set(oldIds.map((id) => `${id}`));

  // Entries with no resolved primary key are new and must be persisted before
  // they can be linked; entries present in both sides are retained untouched.
  const additions = newValues.filter((value) => {
    const id = toManyToManyPkValue(value);
    return typeof id === "undefined" || !oldKeySet.has(`${id}`);
  });
  const retainedIds = newIds.filter((id) => oldKeySet.has(`${id}`));
  const removalIds = oldIds.filter((id) => !newKeySet.has(`${id}`));

  const additionIds = await linkManyToManyValues(
    this,
    context,
    data,
    key,
    model,
    additions
  );

  if (removalIds.length) {
    const parentPk = (model as any)[pkName] as
      | string
      | number
      | bigint
      | undefined;
    if (typeof parentPk !== "undefined" && parentPk !== null) {
      // Junction rows are always cleaned up, even without cascade delete, so
      // the join table never keeps a link for an entry removed from the
      // relation.
      await unlinkManyToManyJunctions(
        this,
        context,
        model,
        oldValues,
        data,
        parentPk,
        removalIds
      );
    }

    if (cascade.delete === Cascade.CASCADE) {
      const relatedRepo = repositoryFromTypeMetadata(
        model,
        key,
        this.adapter.alias
      );
      let deleteError: unknown;
      try {
        await relatedRepo
          .override(this._overrides)
          .deleteAll(removalIds as any, context);
      } catch (e: unknown) {
        deleteError = e;
      }
      if (deleteError) {
        // A bulk delete can fail after removing part of the batch. Evict only
        // the ids confirmed gone so still-existing rows keep resolving.
        const confirmedDeleted: Array<string | number | bigint> = [];
        for (const id of removalIds) {
          try {
            await relatedRepo
              .override(this._overrides)
              .read(id as any, context);
          } catch (readError: unknown) {
            if (readError instanceof NotFoundError) confirmedDeleted.push(id);
          }
        }
        await evictModelsForPopulate(
          context,
          model,
          key as string,
          confirmedDeleted
        );
        throw deleteError;
      }
    }

    // Removed entries must never be served from the same-context populate cache;
    // retained entries are left untouched so they stay cache-served.
    await evictModelsForPopulate(context, model, key as string, removalIds);
  }

  (model as any)[key] = [...new Set([...retainedIds, ...additionIds])];
}

/**
 * @description Handles many-to-many relationship deletion
 * @summary Handles the many-to-many delete contract. With cascade delete it removes every related model, unlinks and deletes their join-table rows, then evicts and stashes the deleted ids for the delete operation's own population. Without cascade delete it only removes the owner's join-table rows so no dangling links remain while the related models are retained. If the bulk delete fails after removing part of the batch, each requested id is probed with a repository read and only the ids now returning `NotFoundError` are unlinked and evicted before the original error is rethrown, so still-existing rows keep resolving from the populate cache.
 * @template M - The model type extending Model
 * @template R - The repository type extending Repo<M>
 * @param {R} this - The repository instance
 * @param {ContextOf<R>} context - The context for the operation
 * @param {RelationsMetadata} data - The relations metadata
 * @param {string} key - The property key of the relationship
 * @param {M} model - The model instance whose relation is being deleted
 * @return {Promise<void>} A promise that resolves when the operation is complete
 * @function manyToManyOnDelete
 * @memberOf module:core
 * @mermaid
 * sequenceDiagram
 *   autonumber
 *   participant Caller
 *   participant manyToManyOnDelete
 *   participant repo
 *   participant evictModelsForPopulate
 *
 *   Caller->>manyToManyOnDelete: this, context, data, key, model
 *   activate manyToManyOnDelete
 *   manyToManyOnDelete->>manyToManyOnDelete: validate cascade, values and element types
 *   manyToManyOnDelete->>manyToManyOnDelete: resolve repo and unique ids
 *   manyToManyOnDelete->>repo: deleteAll(ids, context)
 *   activate repo
 *   alt deleteAll succeeds
 *     repo-->>manyToManyOnDelete: deleted
 *     manyToManyOnDelete->>evictModelsForPopulate: context, model, key, ids
 *     activate evictModelsForPopulate
 *     evictModelsForPopulate-->>manyToManyOnDelete: void (one cache copy)
 *     deactivate evictModelsForPopulate
 *   else deleteAll throws after removing part of the batch
 *     repo--x manyToManyOnDelete: error
 *     loop for each requested id
 *       manyToManyOnDelete->>repo: read(id, context)
 *       alt read throws NotFoundError
 *         manyToManyOnDelete->>manyToManyOnDelete: id confirmed deleted
 *       else read succeeds
 *         manyToManyOnDelete->>manyToManyOnDelete: id still exists; keep cached
 *       end
 *     end
 *     manyToManyOnDelete->>evictModelsForPopulate: context, model, key, confirmed deleted ids
 *     evictModelsForPopulate-->>manyToManyOnDelete: void (one cache copy)
 *     manyToManyOnDelete--x Caller: rethrow original delete error
 *   end
 *   deactivate repo
 *   manyToManyOnDelete->>manyToManyOnDelete: set model[key] = ids
 *   manyToManyOnDelete-->>Caller: void
 *   deactivate manyToManyOnDelete
 */
export async function manyToManyOnDelete<M extends Model, R extends Repo<M>>(
  this: R,
  context: ContextOf<R>,
  data: RelationsMetadata,
  key: keyof M,
  model: M
): Promise<void> {
  const { cascade } = data;
  const pkName = Model.pk(model.constructor as ModelConstructor<M>);
  const parentPk = (model as any)[pkName] as
    | string
    | number
    | bigint
    | undefined;
  const values = model[key] as any;

  // Without cascade delete the related models are retained, but the owner's
  // join-table rows must still be removed so the relation is not left dangling.
  if (cascade.delete !== Cascade.CASCADE) {
    if (typeof parentPk !== "undefined" && parentPk !== null) {
      await unlinkManyToManyJunctions(
        this,
        context,
        model,
        values,
        data,
        parentPk
      );
    }
    return;
  }

  // No related values: still tear down any join rows owned by the parent.
  if (!values || !values.length) {
    if (typeof parentPk !== "undefined" && parentPk !== null) {
      await unlinkManyToManyJunctions(
        this,
        context,
        model,
        [],
        data,
        parentPk
      );
    }
    return;
  }

  const arrayType = typeof values[0];
  const areAllSameType = values.every((item: any) => typeof item === arrayType);
  if (!areAllSameType)
    throw new InternalError(
      `Invalid operation. All elements of property ${key as string} must match the same type.`
    );

  const clazz = resolveRelationConstructor(data);
  const isInstantiated = arrayType === "object";
  const repo = isInstantiated
    ? Repository.forModel(clazz, this.adapter.alias)
    : repositoryFromTypeMetadata(model, key, this.adapter.alias);

  const ids = [
    ...new Set(
      (isInstantiated
        ? values.map((v: Record<string, any>) => v[Model.pk(v as any) as any])
        : values) as Array<string | number | bigint>
    ),
  ];

  let deleted: M[] = [];
  let deleteError: unknown;
  try {
    deleted = await repo.override(this._overrides).deleteAll(ids as any, context);
  } catch (e: unknown) {
    deleteError = e;
  }

  if (deleteError) {
    context.logger.error(`Failed to delete all records`, deleteError);
    // A bulk delete can fail after removing part of the batch. Unlink and evict
    // only the ids we can confirm are gone so still-existing rows keep
    // resolving from the populate cache.
    const confirmedDeleted: Array<string | number | bigint> = [];
    for (const id of ids) {
      try {
        await repo.override(this._overrides).read(id as any, context);
      } catch (readError: unknown) {
        if (readError instanceof NotFoundError) confirmedDeleted.push(id);
      }
    }
    if (
      confirmedDeleted.length &&
      typeof parentPk !== "undefined" &&
      parentPk !== null
    ) {
      await unlinkManyToManyJunctions(
        this,
        context,
        model,
        values,
        data,
        parentPk,
        confirmedDeleted
      );
    }
    await evictModelsForPopulate(
      context,
      model,
      key as string,
      confirmedDeleted
    );
    throw deleteError;
  }

  // Cascade succeeded: remove every join row owned by the parent and stash the
  // deleted models so the delete operation's own population can still see them.
  if (typeof parentPk !== "undefined" && parentPk !== null) {
    await unlinkManyToManyJunctions(this, context, model, values, data, parentPk);
  }
  await evictAndStashModelsForPopulate(
    context,
    model,
    key as string,
    ids as Array<string | number>,
    deleted
  );
  (model as any)[key] = ids;
}

/**
 * @description Generates a key for caching populated model relationships
 * @summary Creates a unique key for storing and retrieving populated model relationships in the cache
 * @param {string} tableName - The name of the table or model
 * @param {string} fieldName - The name of the field or property
 * @param {string|number} id - The identifier of the related model
 * @return {string} A dot-separated string that uniquely identifies the relationship
 * @function getPopulateKey
 * @memberOf module:core
 */
export function getPopulateKey(
  tableName: string,
  fieldName: string | undefined,
  id: string | number
) {
  if (fieldName)
    return [PersistenceKeys.POPULATE, tableName, fieldName, id].join(".");
  return [PersistenceKeys.POPULATE, tableName, id].join(".");
}

/**
 * @description Evicts a cached related model from the populate cache
 * @summary Removes the canonical populate cache entry (and the legacy `:cache` alias) for a parent relation so a later `populate` in the same context falls back to the repository instead of returning a stale value.
 * @template F - The context flags type
 * @param {Context<F>} context - The context holding the populate cache
 * @param {Model | string} parentModelOrName - The parent model instance or its constructor name
 * @param {string} propertyKey - The relation property key
 * @param {string | number | bigint} pkValue - The primary key of the related model to evict
 * @return {Promise<void>} A promise that resolves once the cache has been updated
 * @function evictModelForPopulate
 * @memberOf module:core
 */
export async function evictModelForPopulate<F extends AdapterFlags>(
  context: Context<F>,
  parentModelOrName: Model | string,
  propertyKey: keyof Model | string,
  pkValue: string | number | bigint
): Promise<void> {
  return evictModelsForPopulate(context, parentModelOrName, propertyKey, [
    pkValue,
  ]);
}

/**
 * @description Evicts several cached related models from the populate cache in a single pass
 * @summary Removes the canonical populate cache entry (and the legacy `:cache` alias) for many related ids using one cache copy and one `context.accumulate` call. Batched eviction keeps a large cascade delete O(N) instead of copying the whole populate cache once per removed id. Only the supplied ids are touched; unrelated and retained entries stay cached.
 * @template F - The context flags type
 * @param {Context<F>} context - The context holding the populate cache
 * @param {Model | string} parentModelOrName - The parent model instance or its constructor name
 * @param {string} propertyKey - The relation property key
 * @param {ReadonlyArray<string | number | bigint>} pkValues - The primary keys of the related models to evict
 * @return {Promise<void>} A promise that resolves once the cache has been updated
 * @function evictModelsForPopulate
 * @memberOf module:core
 */
async function evictModelsForPopulate<F extends AdapterFlags>(
  context: Context<F>,
  parentModelOrName: Model | string,
  propertyKey: keyof Model | string,
  pkValues: ReadonlyArray<string | number | bigint>
): Promise<void> {
  if (!pkValues.length) return;
  const parentName =
    typeof parentModelOrName === "string"
      ? parentModelOrName
      : parentModelOrName.constructor.name;
  const log = context.logger.for(evictModelsForPopulate);
  const cache = {
    ...((context.getOrUndefined("cacheForPopulate" as any) || {}) as Record<
      string,
      any
    >),
  };
  for (const pkValue of pkValues) {
    const cacheKey = getPopulateKey(
      parentName,
      propertyKey as string,
      pkValue as string | number
    );
    delete cache[cacheKey];
    delete cache[`${cacheKey}:cache`];
    log.debug(`evicted populate cache key ${cacheKey}`);
  }
  await context.accumulate({ cacheForPopulate: cache } as any);
}

/**
 * @description Context key holding populate entries removed during a cascade delete.
 * @summary Deleted related models are stashed here after eviction so the delete
 * operation's AFTER populate can still resolve them, and are removed once the
 * delete suffix finishes.
 * @const POPULATE_DELETED_CACHE
 * @memberOf module:core
 */
const POPULATE_DELETED_CACHE = "populateDeletedCache";

/**
 * @description Reads the deleted-populate stash from a context
 * @summary Returns a shallow copy of the context entry populated by `evictAndStashModelsForPopulate`, so callers can mutate the stash without altering the accumulated value in place.
 * @template F - The context flags type
 * @param {Context<F>} context - The context holding the stash
 * @return {Record<string, any>} A copy of the stashed populate entries
 * @function getDeletedPopulateCache
 * @memberOf module:core
 */
function getDeletedPopulateCache<F extends AdapterFlags>(
  context: Context<F>
): Record<string, any> {
  return {
    ...((context.getOrUndefined(POPULATE_DELETED_CACHE as any) || {}) as Record<
      string,
      any
    >),
  };
}

/**
 * @description Finds stashed populate keys for a relation
 * @summary Filters the deleted-populate stash to the entries whose cache key belongs to the given parent model class and relation property.
 * @param {Model} parentModel - The parent model whose relation is being processed
 * @param {string} propertyKey - The relation property key
 * @param {Record<string, any>} stash - The deleted-populate stash to filter
 * @return {string[]} The cache keys that belong to the relation
 * @function populateKeysForRelation
 * @memberOf module:core
 */
function populateKeysForRelation(
  parentModel: Model,
  propertyKey: string,
  stash: Record<string, any>
): string[] {
  const prefix = getPopulateKey(
    parentModel.constructor.name,
    propertyKey,
    ""
  );
  return Object.keys(stash).filter((cacheKey) => cacheKey.startsWith(prefix));
}

/**
 * @description Evicts and stashes deleted related models in one cache pass
 * @summary Batches the populate-cache eviction of every removed id together with the deleted-populate stash update into a single cache copy and a single `context.accumulate` call. Used by the cascade delete handlers so deleting many children does not copy the populate cache once per child. Ids without a resolved deleted model are still evicted but are not stashed.
 * @template M - The parent model type extending Model
 * @template F - The context flags type
 * @param {Context<F>} context - The context performing the delete
 * @param {M} parentModel - The parent model that owns the relation
 * @param {string} propertyKey - The relation property key
 * @param {ReadonlyArray<string | number>} ids - The primary keys of the deleted related models
 * @param {ReadonlyArray<any>} [deletedModels] - The deleted model instances, aligned with `ids`
 * @return {Promise<void>} A promise that resolves once the cache and stash have been updated
 * @function evictAndStashModelsForPopulate
 * @memberOf module:core
 */
async function evictAndStashModelsForPopulate<
  M extends Model,
  F extends AdapterFlags,
>(
  context: Context<F>,
  parentModel: M,
  propertyKey: string,
  ids: ReadonlyArray<string | number>,
  deletedModels?: ReadonlyArray<any>
): Promise<void> {
  if (!ids.length) return;
  const parentName = parentModel.constructor.name;
  const log = context.logger.for(evictAndStashModelsForPopulate);
  const cache = {
    ...((context.getOrUndefined("cacheForPopulate" as any) || {}) as Record<
      string,
      any
    >),
  };
  const stash = getDeletedPopulateCache(context);
  for (let i = 0; i < ids.length; i++) {
    const id = ids[i];
    const cacheKey = getPopulateKey(parentName, propertyKey, id);
    delete cache[cacheKey];
    delete cache[`${cacheKey}:cache`];
    log.debug(`evicted populate cache key ${cacheKey}`);
    const deleted = deletedModels?.[i];
    if (deleted !== undefined && deleted !== null) stash[cacheKey] = deleted;
  }
  await context.accumulate({
    cacheForPopulate: cache,
    [POPULATE_DELETED_CACHE]: stash,
  } as any);
}

/**
 * @description Restores deleted related models to the populate cache for the rest of a delete
 * @summary Restores the stashed deleted models to the populate cache immediately before the delete operation's populate hook runs, so the operation can still observe the rows it just removed. It is invoked by `populateAndEvictDeletedForPopulate`, which always evicts the restored entries again in a `finally`. It is a no-op unless cascade delete is enabled and entries were stashed for the relation.
 * @template M - The parent model type extending Model
 * @template R - The repository type extending Repo<M>
 * @param {R} this - The repository instance
 * @param {ContextOf<R>} context - The context performing the delete
 * @param {RelationsMetadata} data - The relations metadata
 * @param {string} key - The relation property key
 * @param {M} model - The parent model being deleted
 * @return {Promise<void>} A promise that resolves when the cache has been updated
 * @function restoreDeletedForPopulate
 * @memberOf module:core
 */
export async function restoreDeletedForPopulate<
  M extends Model,
  R extends Repo<M>,
>(
  this: R,
  context: ContextOf<R>,
  data: RelationsMetadata,
  key: keyof M,
  model: M
): Promise<void> {
  if (data.cascade?.delete !== Cascade.CASCADE) return;
  const stash = getDeletedPopulateCache(context);
  const cacheKeys = populateKeysForRelation(
    model,
    key as string,
    stash
  );
  if (!cacheKeys.length) return;
  const cache = {
    ...((context.getOrUndefined("cacheForPopulate" as any) || {}) as Record<
      string,
      any
    >),
  };
  for (const cacheKey of cacheKeys) cache[cacheKey] = stash[cacheKey];
  await context.accumulate({ cacheForPopulate: cache } as any);
}

/**
 * @description Evicts deleted related models once a delete operation has populated them
 * @summary Removes the stash entries restored by `restoreDeletedForPopulate` and clears both their canonical cache keys and legacy `:cache` aliases, so later populates in the same context fall back to the repository. It is called from the `finally` block of `populateAndEvictDeletedForPopulate`, so it runs even when populate throws. It is a no-op unless cascade delete is enabled and entries were stashed for the relation.
 * @template M - The parent model type extending Model
 * @template R - The repository type extending Repo<M>
 * @param {R} this - The repository instance
 * @param {ContextOf<R>} context - The context performing the delete
 * @param {RelationsMetadata} data - The relations metadata
 * @param {string} key - The relation property key
 * @param {M} model - The parent model being deleted
 * @return {Promise<void>} A promise that resolves when the cache and stash have been updated
 * @function evictDeletedForPopulate
 * @memberOf module:core
 */
export async function evictDeletedForPopulate<
  M extends Model,
  R extends Repo<M>,
>(
  this: R,
  context: ContextOf<R>,
  data: RelationsMetadata,
  key: keyof M,
  model: M
): Promise<void> {
  if (data.cascade?.delete !== Cascade.CASCADE) return;
  const stash = getDeletedPopulateCache(context);
  const cacheKeys = populateKeysForRelation(
    model,
    key as string,
    stash
  );
  if (!cacheKeys.length) return;
  const cache = {
    ...((context.getOrUndefined("cacheForPopulate" as any) || {}) as Record<
      string,
      any
    >),
  };
  for (const cacheKey of cacheKeys) {
    delete cache[cacheKey];
    delete cache[`${cacheKey}:cache`];
    delete stash[cacheKey];
  }
  await context.accumulate({
    cacheForPopulate: cache,
    [POPULATE_DELETED_CACHE]: stash,
  } as any);
}

/**
 * @description Populates a relation after a cascade delete and always evicts the deleted entries
 * @summary Error-safe AFTER handler for cascade delete relations. It restores the stashed deleted models into the populate cache only for the duration of the populate call, then evicts them and clears the stash in a `finally`. Because eviction runs in `finally`, a populate failure under `breakOnHandlerError=true` cannot skip it, so no deleted child survives in `cacheForPopulate` or the stash and a later same-context populate falls back to the repository. Relations without stashed entries just delegate to the regular `populate`.
 * @template M - The parent model type extending Model
 * @template R - The repository type extending Repo<M>
 * @param {R} this - The repository instance
 * @param {ContextOf<R>} context - The context performing the delete
 * @param {RelationsMetadata} data - The relations metadata
 * @param {string} key - The relation property key
 * @param {M} model - The parent model being deleted
 * @return {Promise<void>} A promise that resolves when the relation has been populated and the deleted entries evicted
 * @function populateAndEvictDeletedForPopulate
 * @memberOf module:core
 * @mermaid
 * sequenceDiagram
 *   autonumber
 *   participant Caller
 *   participant populateAndEvictDeletedForPopulate
 *   participant restoreDeletedForPopulate
 *   participant populate
 *   participant evictDeletedForPopulate
 *
 *   Caller->>populateAndEvictDeletedForPopulate: this, context, data, key, model
 *   activate populateAndEvictDeletedForPopulate
 *   alt no stashed entries for the relation
 *     populateAndEvictDeletedForPopulate->>populate: context, data, key, model
 *   else stashed entries exist
 *     populateAndEvictDeletedForPopulate->>restoreDeletedForPopulate: context, data, key, model
 *     restoreDeletedForPopulate-->>populateAndEvictDeletedForPopulate: void
 *     populateAndEvictDeletedForPopulate->>populate: context, data, key, model
 *     alt populate throws
 *       populate--x populateAndEvictDeletedForPopulate: error
 *     else populate succeeds
 *       populate-->>populateAndEvictDeletedForPopulate: void
 *     end
 *     populateAndEvictDeletedForPopulate->>evictDeletedForPopulate: context, data, key, model (finally)
 *     evictDeletedForPopulate-->>populateAndEvictDeletedForPopulate: void
 *   end
 *   populateAndEvictDeletedForPopulate-->>Caller: void
 *   deactivate populateAndEvictDeletedForPopulate
 */
export async function populateAndEvictDeletedForPopulate<
  M extends Model,
  R extends Repo<M>,
>(
  this: R,
  context: ContextOf<R>,
  data: RelationsMetadata,
  key: keyof M,
  model: M
): Promise<void> {
  if (data.cascade?.delete !== Cascade.CASCADE) {
    return (populate as any).call(this, context, data, key, model);
  }
  const stash = getDeletedPopulateCache(context);
  const hasStash =
    populateKeysForRelation(model, key as string, stash).length > 0;
  if (!hasStash) {
    return (populate as any).call(this, context, data, key, model);
  }
  await (restoreDeletedForPopulate as any).call(this, context, data, key, model);
  try {
    await (populate as any).call(this, context, data, key, model);
  } finally {
    await (evictDeletedForPopulate as any).call(
      this,
      context,
      data,
      key,
      model
    );
  }
}

/**
 * @description Resolves the metadata tag used to identify delete operations for a property key.
 * @summary Resolves the metadata tag used to identify delete operations for a property key.
 * @param {any} tableName - The tableName input.
 * @param {any} fieldName - The fieldName input.
 * @param {any} id - The id input.
 * @returns {any} The resulting value.
 */
export function getTagForDeleteKey(
  tableName: string,
  fieldName: string,
  id: string | number
) {
  return [PersistenceKeys.TAG_FOR_DELETION, tableName, id].join(".");
}

/**
 * @description Caches a model for later population
 * @summary Stores a model in the context cache for efficient retrieval during relationship population
 * @template M - The model type extending Model
 * @template F - The repository flags type
 * @param {Context<F>} context - The context for the operation
 * @param {M} parentModel - The parent model that contains the relationship
 * @param {string} propertyKey - The property key of the relationship
 * @param {string | number} pkValue - The primary key value of the related model
 * @param {any} cacheValue - The model instance to cache
 * @return {Promise<any>} A promise that resolves with the result of the cache operation
 * @function cacheModelForPopulate
 * @memberOf module:core
 */
export async function cacheModelForPopulate<
  M extends Model,
  F extends AdapterFlags,
>(
  context: Context<F>,
  parentModel: M,
  propertyKey: keyof M | string,
  pkValue: string | number,
  cacheValue: any
) {
  const cacheKey = getPopulateKey(
    parentModel.constructor.name,
    propertyKey as string,
    pkValue
  );
  const log = context.logger.for(cacheModelForPopulate);
  const cache = context.get("cacheForPopulate") || {};
  let cached: any = cache[cacheKey];
  let preferFromCache = context.getOrUndefined("preferFromCache");
  if (!preferFromCache) {
    try {
      log.silly(`retrieving from children`);
      preferFromCache = context.getFromChildren("preferFromCache") || false;
      if (preferFromCache) {
        cached = ((context.getFromChildren("cacheForPopulate") || {}) as any)[
          cacheKey
        ];
      }
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
    } catch (e: unknown) {
      preferFromCache = false;
    }
  }

  if (preferFromCache) {
    log.debug(`preferring previous cache: ${!!cache[cacheKey]}`);
  }
  (cache[cacheKey] as Record<string, any>) =
    preferFromCache && cached ? cached : cacheValue;
  return context.accumulate({ cacheForPopulate: cache } as any);
}

/**
 * @description Populates a model's relationship
 * @summary Retrieves and attaches related models to a model's relationship property
 * @template M - The model type extending Model
 * @template R - The repository type extending Repo<M, F, C>
 * @template V - The relations metadata type extending RelationsMetadata
 * @template F - The repository flags type
 * @template C - The context type extending Context<F>
 * @param {R} this - The repository instance
 * @param {Context<F>} context - The context for the operation
 * @param {V} data - The relations metadata
 * @param {string} key - The property key of the relationship
 * @param {M} model - The model instance
 * @return {Promise<void>} A promise that resolves when the operation is complete
 * @function populate
 * @memberOf module:core
 * @mermaid
 * sequenceDiagram
 *   participant Caller
 *   participant populate
 *   participant fetchPopulateValues
 *   participant getPopulateKey
 *   participant Context
 *   participant repositoryFromTypeMetadata
 *
 *   Caller->>populate: this, context, data, key, model
 *   populate->>populate: check if data.populate is true
 *   populate->>populate: get nested value and check if it exists
 *
 *   populate->>fetchPopulateValues: context, model, key, isArr ? nested : [nested]
 *
 *   fetchPopulateValues->>fetchPopulateValues: initialize variables
 *
 *   loop for each proKeyValue in propKeyValues
 *     fetchPopulateValues->>getPopulateKey: model.constructor.name, propName, proKeyValue
 *     getPopulateKey-->>fetchPopulateValues: cacheKey
 *
 *     alt try to get from cache
 *       fetchPopulateValues->>Context: get(cacheKey)
 *       Context-->>fetchPopulateValues: val
 *     else catch error
 *       fetchPopulateValues->>repositoryFromTypeMetadata: model, propName
 *       repositoryFromTypeMetadata-->>fetchPopulateValues: repo
 *       fetchPopulateValues->>repo: read(proKeyValue)
 *       repo-->>fetchPopulateValues: val
 *     end
 *
 *     fetchPopulateValues->>fetchPopulateValues: add val to results
 *   end
 *
 *   fetchPopulateValues-->>populate: results
 *   populate->>populate: set model[key] = isArr ? res : res[0]
 *   populate-->>Caller: void
 */
export async function populate<M extends Model, R extends Repo<M>>(
  this: R,
  context: ContextOf<R>,
  data: RelationsMetadata,
  key: keyof M,
  model: M
): Promise<void> {
  if (!data.populate) return;
  const nested: any = model[key];
  const isArr = Array.isArray(nested);
  if (
    nested === null ||
    typeof nested === "undefined" ||
    (isArr && nested.length === 0)
  )
    return;

  // eslint-disable-next-line @typescript-eslint/no-this-alias
  const self = this;

  async function fetchPopulateValues(
    c: ContextOf<R>,
    model: M,
    propName: string,
    propKeyValues: any[]
  ) {
    let cacheKey: string;
    let val: any;
    const results: M[] = [];
    let operation: string | undefined;
    try {
      operation = c.get("operation" as any);
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
    } catch (e: any) {
      operation = undefined;
    }
    const isRead =
      operation === OperationKeys.READ ||
      operation === BulkCrudOperationKeys.READ_ALL;
    const cache = isRead ? {} : c.get("cacheForPopulate") || {};
    for (const proKeyValue of propKeyValues) {
      // Relation values are not always primary keys at this point: adapters
      // that persist through an ORM (e.g. TypeORM `save`) return fully
      // materialised related entities. Normalise to the related pk before
      // consulting the cache or reading.
      const value =
        proKeyValue !== null && typeof proKeyValue === "object"
          ? proKeyValue[Model.pk(proKeyValue)]
          : proKeyValue;
      cacheKey = getPopulateKey(model.constructor.name, propName, value);
      try {
        val = cache[cacheKey];
        if (!val) throw new Error("Not found in cache");
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
      } catch (e: any) {
        const repo = repositoryFromTypeMetadata(
          model,
          propName as keyof M,
          (self as any).adapter.alias
        );
        if (!repo) throw new InternalError("Could not find repo");
        val = await repo
          .override((self as any)._overrides)
          .read(value, context);
      }
      results.push(val);
    }
    return results;
  }
  const res = await fetchPopulateValues(
    context,
    model,
    key as string,
    isArr ? nested : [nested]
  );
  (model as any)[key] = isArr ? res : res[0];
}

/**
 * @description Deletes related models removed by a cascade update
 * @summary Compares the old and new primary-key values of a cascade relation and deletes the entries present in the old model but absent from the new one. Every removed key is evicted from the populate cache in a single batched pass so a large delete does not copy the cache once per id. If the bulk delete fails, only the ids confirmed deleted (a repository read now returns `NotFoundError`) are evicted, so still-existing rows keep resolving while genuinely removed rows cannot be served from the same context. A cleared collection (`null`) is treated as empty. For a single-valued relation, an explicit `null` therefore removes the old linked row when both `cascade.update` and `cascade.delete` are `Cascade.CASCADE`, while an omitted (`undefined`) relation returns early and deletes nothing.
 * @template M - The model type extending Model
 * @template R - The repository type extending Repo<M>
 * @param {R} this - The repository instance
 * @param {ContextOf<R>} context - The context for the operation
 * @param {RelationsMetadata} data - The relations metadata
 * @param {string} key - The relation property key
 * @param {M} model - The new model instance
 * @param {M} oldModel - The persisted model instance used to detect removed relations
 * @return {Promise<void>} A promise that resolves when the removed relations have been deleted and evicted
 * @throws {InternalError} If no old model is available, if the old and new values have incompatible shapes, if the related repository cannot be resolved, or if the bulk delete fails
 * @function cascadeDelete
 * @memberOf module:core
 * @mermaid
 * sequenceDiagram
 *   autonumber
 *   participant Caller
 *   participant cascadeDelete
 *   participant repo
 *   participant evictModelsForPopulate
 *
 *   Caller->>cascadeDelete: this, context, data, key, model, oldModel
 *   activate cascadeDelete
 *   cascadeDelete->>cascadeDelete: reduce old and new relation values to primary keys
 *   cascadeDelete->>cascadeDelete: compute toDelete = old - new
 *   cascadeDelete->>cascadeDelete: resolve repo for the relation
 *   cascadeDelete->>repo: deleteAll(toDelete, context)
 *   activate repo
 *   alt deleteAll succeeds
 *     repo-->>cascadeDelete: deleted
 *     cascadeDelete->>evictModelsForPopulate: context, model, key, every removed id
 *     evictModelsForPopulate-->>cascadeDelete: void (one cache copy)
 *   else deleteAll throws after removing part of the batch
 *     repo--x cascadeDelete: error
 *     loop for each requested id
 *       cascadeDelete->>repo: read(id, context)
 *       alt read throws NotFoundError
 *         cascadeDelete->>cascadeDelete: id confirmed deleted
 *       else read succeeds
 *         cascadeDelete->>cascadeDelete: id still exists; keep cached
 *       end
 *     end
 *     cascadeDelete->>evictModelsForPopulate: context, model, key, confirmed deleted ids
 *     evictModelsForPopulate-->>cascadeDelete: void (one cache copy)
 *     cascadeDelete--x Caller: InternalError wrapping the delete failure
 *   end
 *   deactivate repo
 *   cascadeDelete-->>Caller: void
 *   deactivate cascadeDelete
 */
export async function cascadeDelete<M extends Model, R extends Repo<M>>(
  this: R,
  context: ContextOf<R>,
  data: RelationsMetadata,
  key: keyof M,
  model: M,
  oldModel: M
): Promise<void> {
  if (data.cascade.update !== Cascade.CASCADE) return;
  if (data.cascade.delete !== Cascade.CASCADE) return;
  if (!oldModel)
    throw new InternalError(
      "No way to compare old model. do you have updateValidation and mergeModels enabled?"
    );

  function reduceToPk(obj: any): any {
    if (obj === null || typeof obj === "undefined") return obj;
    if (Array.isArray(obj)) return obj.map(reduceToPk);
    return typeof obj !== "object" ? obj : obj[Model.pk(obj)];
  }

  let newVal = reduceToPk(model[key]);
  const oldVal = reduceToPk(oldModel[key]);
  if (typeof newVal === "undefined") return;
  // A cleared collection (`null`) is equivalent to an empty one.
  if (newVal === null && Array.isArray(oldVal)) newVal = [];
  if (typeof oldVal === "undefined" || isEqual(newVal, oldVal)) {
    return;
  }
  if (Array.isArray(newVal) !== Array.isArray(oldVal))
    throw new InternalError(`Cannot cascade update for different array types`);
  const newToCompare = (Array.isArray(newVal) ? newVal : [newVal]).filter(
    Boolean
  ) as any[];
  const oldToCompare = (Array.isArray(oldVal) ? oldVal : [oldVal]).filter(
    Boolean
  ) as any[];
  const toDelete = (oldToCompare as any[]).filter(
    (v) => !(newToCompare as any[]).includes(v)
  );
  const repo = repositoryFromTypeMetadata(
    model[key] === null || typeof model[key] === "undefined" ? oldModel : model,
    key as keyof M,
    this.adapter.alias
  );
  if (!repo) throw new InternalError("Could not find repo");

  const removedIds = toDelete.map((removed) => reduceToPk(removed)) as Array<
    string | number
  >;
  let deleted: M[] = [];
  let deleteError: unknown;
  try {
    deleted = await repo.override(this._overrides).deleteAll(toDelete, context);
  } catch (e: unknown) {
    deleteError = e;
  }

  if (deleteError) {
    // A bulk delete can fail after removing part of the batch. Evict only the
    // ids we can confirm are gone so still-existing rows keep resolving.
    const confirmedDeleted: Array<string | number> = [];
    for (const id of removedIds) {
      try {
        await repo.override(this._overrides).read(id, context);
      } catch (e: unknown) {
        if (e instanceof NotFoundError) confirmedDeleted.push(id);
      }
    }
    await evictModelsForPopulate(
      context,
      model,
      key as string,
      confirmedDeleted
    );
    throw new InternalError(`Error deleting cascade entries: ${deleteError}`);
  }

  context.logger.debug(
    `Deleted ${deleted.length} entries from table ${Model.tableName(repo.class)} due to cascade rules with `
  );
  await evictModelsForPopulate(context, model, key as string, removedIds);
}

/**
 * @description List of common JavaScript types
 * @summary An array of strings representing common JavaScript types that are not custom model types
 * @const commomTypes
 * @memberOf module:core
 */
const commomTypes = [
  "array",
  "string",
  "number",
  "boolean",
  "symbol",
  "function",
  "object",
  "undefined",
  "null",
  "bigint",
];

/**
 * @description Retrieves a repository for a model property based on its type metadata
 * @summary Examines a model property's type metadata to determine the appropriate repository for related models
 * @template M - The model type extending Model
 * @param {any} model - The model instance containing the property
 * @param {string} propertyKey - The property key to examine
 * @return {Repo<M>} A repository for the model type associated with the property
 * @function repositoryFromTypeMetadata
 * @memberOf module:core
 * @mermaid
 * sequenceDiagram
 *   participant Caller
 *   participant repositoryFromTypeMetadata
 *   participant Reflect
 *   participant Validation
 *   participant Model
 *   participant Repository
 *
 *   Caller->>repositoryFromTypeMetadata: model, propertyKey
 *
 *   repositoryFromTypeMetadata->>repositoryFromTypeMetadata: Get allowedTypes array
 *   repositoryFromTypeMetadata->>repositoryFromTypeMetadata: find constructorName not in commomTypes
 *   repositoryFromTypeMetadata->>repositoryFromTypeMetadata: check if constructorName exists
 *
 *   repositoryFromTypeMetadata->>Model: get(constructorName)
 *   Model-->>repositoryFromTypeMetadata: constructor
 *   repositoryFromTypeMetadata->>repositoryFromTypeMetadata: check if constructor exists
 *
 *   repositoryFromTypeMetadata->>Repository: forModel(constructor)
 *   Repository-->>repositoryFromTypeMetadata: repo
 *
 *   repositoryFromTypeMetadata-->>Caller: repo
 */
export function repositoryFromTypeMetadata<M extends Model>(
  model: M,
  propertyKey: keyof M,
  alias?: string
): Repo<M> {
  if (!model) throw new Error("No model was provided to get repository");
  let allowedTypes;

  let constr = model instanceof Model ? model.constructor : (model as any);

  if (Array.isArray(model[propertyKey]) || model[propertyKey] instanceof Set) {
    const customTypes = Metadata.get(
      constr,
      Metadata.key(
        ValidationKeys.REFLECT,
        propertyKey as string,
        ValidationKeys.LIST
      )
    )?.clazz;

    if (!customTypes)
      throw new InternalError(
        `Failed to find types decorators for property ${propertyKey as string}`
      );

    allowedTypes = (
      Array.isArray(customTypes) ? [...customTypes] : [customTypes]
    ).map((t) => (typeof t === "function" && !(t as any).name ? t() : t));
  } else if (Model.relations(constr).includes(propertyKey as string)) {
    // oneToOne
    allowedTypes = Metadata.allowedTypes(constr, propertyKey as string);
  } else {
    allowedTypes = Metadata.getPropDesignTypes(
      model instanceof Model ? model.constructor : (model as any),
      propertyKey as string
    )?.designTypes;
  }

  constr = allowedTypes?.find(
    (t) => !commomTypes.includes(`${t.name}`.toLowerCase())
  );

  if (!constr)
    throw new InternalError(
      `Unable to resolve the model constructor for property ${propertyKey as string}`
    );

  // Relation metadata can hold the *undecorated* class. Always go through the
  // model registry so repositories are built with the `@model()`-wrapped
  // constructor; otherwise `new this.class(model)` bypasses the model builder
  // (e.g. `Model.fromModel`) and produces empty instances.
  const registered =
    typeof constr === "function"
      ? (Model.get((constr as any).name) as Constructor<any> | undefined)
      : undefined;

  const repo = Repository.forModel(registered ?? constr, alias) as any;

  if (constr !== repo.class)
    throw new InternalError(
      `Invalid repository class for ${propertyKey as string}`
    );

  return repo;
}
