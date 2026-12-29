import {
  BaseError,
  BulkCrudOperationKeys,
  InternalError,
  OperationKeys,
  PrimaryKeyType,
  ValidationError,
} from "@decaf-ts/db-decorators";
import { type Observer } from "../interfaces/Observer";
import {
  hashObj,
  Model,
  ModelConstructor,
} from "@decaf-ts/decorator-validation";
import { SequenceOptions } from "../interfaces/SequenceOptions";
import { RawPagedExecutor } from "../interfaces/RawExecutor";
import {
  DefaultAdapterFlags,
  PersistenceKeys,
  TransactionOperationKeys,
} from "./constants";
import type { Repository } from "../repository/Repository";
import type { Sequence } from "./Sequence";
import { ErrorParser } from "../interfaces";
import { Statement } from "../query/Statement";
import { final, Impersonatable, Logger, Logging } from "@decaf-ts/logging";
import { Lock } from "@decaf-ts/transactional-decorators";
import type { Dispatch } from "./Dispatch";
import {
  AdapterDispatch,
  type AdapterFlags,
  AllOperationKeys,
  type EventIds,
  FlagsOf,
  type ObserverFilter,
  PersistenceObservable,
  PersistenceObserver,
  PreparedModel,
  RawResult,
} from "./types";
import { ObserverHandler } from "./ObserverHandler";
import { Context } from "./Context";
import {
  type Constructor,
  Decoration,
  DefaultFlavour,
  Metadata,
} from "@decaf-ts/decoration";
import {
  AbsContextual,
  ContextualArgs,
  ContextualizedArgs,
  MaybeContextualArg,
  MethodOrOperation,
} from "../utils/ContextualLoggedClass";
import { Paginator } from "../query/Paginator";
import { PreparedStatement } from "../query/types";
import { promiseSequence } from "../utils/utils";
import { UUID } from "./generators";
import { ContextLock } from "./ContextLock";

const flavourResolver = Decoration["flavourResolver"].bind(Decoration);
Decoration["flavourResolver"] = (obj: object) => {
  const resolveAdapterFlavour = (value?: string): string | undefined => {
    if (!value) return undefined;
    const adapter = Adapter["_cache"]?.[value] as
      | { flavour?: string }
      | undefined;
    return adapter?.flavour || value;
  };
  try {
    const result = flavourResolver(obj);
    if (result && result !== DefaultFlavour)
      return resolveAdapterFlavour(result);
    const targetCtor =
      typeof obj === "function"
        ? (obj as Constructor)
        : ((obj as { constructor?: Constructor })?.constructor as
            | Constructor
            | undefined);
    const registeredFlavour =
      targetCtor && typeof Metadata["registeredFlavour"] === "function"
        ? Metadata.registeredFlavour(targetCtor)
        : undefined;
    if (registeredFlavour && registeredFlavour !== DefaultFlavour)
      return resolveAdapterFlavour(registeredFlavour);
    const currentFlavour = Adapter["_currentFlavour"];
    if (currentFlavour) {
      const cachedAdapter = Adapter["_cache"]?.[currentFlavour];
      if (cachedAdapter?.flavour) return cachedAdapter.flavour;
      return resolveAdapterFlavour(currentFlavour);
    }
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
  } catch (e: unknown) {
    return DefaultFlavour;
  }
};

const AdapterProxyCleanup = Symbol("AdapterProxyCleanup");

/**
 * @description Normalizes the result of bulk sequence generation into per-record values.
 * @summary Normalizes the result of bulk sequence generation into per-record values.
 * @param {any} result - The result input.
 * @param {any} continueOnError - The continueOnError input.
 * @param {any} log - The log input.
 * @param {any} operation - The operation input.
 * @returns {any} The resulting value.
 */
export function resolveBulkSequenceResult<T>(
  result: T[] | PromiseSettledResult<T>[],
  continueOnError: boolean,
  log: Logger,
  operation: string
): T[] {
  if (!continueOnError) {
    return result as T[];
  }

  const settled = result as PromiseSettledResult<T>[];
  const fulfilled: T[] = [];
  const errors: any[] = [];
  for (const entry of settled) {
    if (entry.status === "fulfilled") {
      fulfilled.push(entry.value);
    } else {
      errors.push(entry.reason);
    }
  }

  if (errors.length) {
    log.warn(
      `Bulk ${operation} encountered ${errors.length} failure(s) while continuing`
    );
    const aggregate = new AggregateError(
      errors,
      `Bulk ${operation} failed for ${errors.length} item(s)`
    );
    (aggregate as any).results = settled;
    throw aggregate;
  }
  return fulfilled;
}

/**
 * @description Represents a concrete adapter subclass constructor or instance type.
 * @summary Represents a concrete adapter subclass constructor or instance type.
 */
export type AdapterSubClass<A> =
  A extends Adapter<any, any, any, any> ? A : never;

/**
 * @description Abstract Facade class for persistence adapters
 * @summary Provides the foundation for all database adapters in the persistence layer. This class
 * implements several interfaces to provide a consistent API for database operations, observer
 * pattern support, and error handling. It manages adapter registration, CRUD operations, and
 * observer notifications.
 * @template CONFIG - The underlying persistence driver config
 * @template QUERY - The query object type used by the adapter
 * @template FLAGS - The repository flags type
 * @template CONTEXT - The context type
 * @param {CONFIG} _config - The underlying persistence driver config
 * @param {string} flavour - The identifier for this adapter type
 * @param {string} [_alias] - Optional alternative name for this adapter
 * @class Adapter
 * @example
 * ```typescript
 * // Implementing a concrete adapter
 * class PostgresAdapter extends Adapter<pg.PoolConfig, pg.Query, PostgresFlags, PostgresContext> {
 *   constructor(client: pg.PoolConfig) {
 *     super(client, 'postgres');
 *   }
 *
 *   async initialize() {
 *     // Set up the adapter
 *     await this.native.connect();
 *   }
 *
 *   async create(tableName, id, model) {
 *     // Implementation for creating records
 *     const columns = Object.keys(model).join(', ');
 *     const values = Object.values(model);
 *     const placeholders = values.map((_, i) => `$${i+1}`).join(', ');
 *
 *     const query = `INSERT INTO ${tableName} (${columns}) VALUES (${placeholders}) RETURNING *`;
 *     const result = await this.native.query(query, values);
 *     return result.rows[0];
 *   }
 *
 *   // Other required method implementations...
 * }
 *
 * // Using the adapter
 * const pgClient = new pg.Client(connectionString);
 * const adapter = new PostgresAdapter(pgClient);
 * await adapter.initialize();
 *
 * // Set as the default adapter
 * Adapter.setCurrent('postgres');
 *
 * // Perform operations
 * const user = await adapter.create('users', 1, { name: 'John', email: 'john@example.com' });
 * ```
 * @mermaid
 * classDiagram
 *   class Adapter {
 *     +Y native
 *     +string flavour
 *     +string alias
 *     +create(tableName, id, model)
 *     +read(tableName, id)
 *     +update(tableName, id, model)
 *     +delete(tableName, id)
 *     +observe(observer, filter)
 *     +unObserve(observer)
 *     +static current
 *     +static get(flavour)
 *     +static setCurrent(flavour)
 *   }
 *
 *   class RawExecutor {
 *     +raw(query)
 *   }
 *
 *   class Observable {
 *     +observe(observer, filter)
 *     +unObserve(observer)
 *     +updateObservers(table, event, id)
 *   }
 *
 *   class Observer {
 *     +refresh(table, event, id)
 *   }
 *
 *   class ErrorParser {
 *     +parseError(err)
 *   }
 *
 *   Adapter --|> RawExecutor
 *   Adapter --|> Observable
 *   Adapter --|> Observer
 *   Adapter --|> ErrorParser
 */
export abstract class Adapter<
  CONF,
  CONN,
  QUERY,
  CONTEXT extends Context<AdapterFlags> = Context<AdapterFlags>,
>
  extends AbsContextual<CONTEXT>
  implements
    RawPagedExecutor<QUERY>,
    PersistenceObservable<CONTEXT>,
    PersistenceObserver<CONTEXT>,
    Impersonatable<any, [Partial<CONF>, ...any[]]>,
    ErrorParser
{
  private static _currentFlavour?: string;
  private static _cache: Record<string, Adapter<any, any, any, any>> = {};
  private static _baseRepository: Constructor<Repository<any, any>>;
  private static _baseSequence: Constructor<Sequence>;
  private static _baseDispatch: Constructor<
    Dispatch<Adapter<any, any, any, any>>
  >;

  protected dispatch?: AdapterDispatch<Adapter<CONF, CONN, QUERY, CONTEXT>>;

  protected readonly observerHandler?: ObserverHandler;

  protected _client?: CONN;

  protected shutdownPromise?: Promise<void>;

  /**
   * @summary Internal lock for shutdown mechanisms
   * @private
   */
  protected internalLock: Lock = new Lock();

  /**
   * @description Gets the native persistence config
   * @summary Provides access to the underlying persistence driver config
   * @template CONF
   * @return {CONF} The native persistence driver config
   */
  get config(): CONF {
    return this._config;
  }

  /**
   * @description Gets the adapter's alias or flavor name
   * @summary Returns the alias if set, otherwise returns the flavor name
   * @return {string} The adapter's identifier
   */
  get alias(): string {
    return this._alias || this.flavour;
  }

  /**
   * @description Gets the repository constructor for this adapter
   * @summary Returns the constructor for creating repositories that work with this adapter
   * @template M - The model type
   * @return {Constructor<Repository<any, Adapter<CONF, CONN, QUERY, CONTEXT>>>} The repository constructor
   */
  repository<
    R extends Repository<any, Adapter<CONF, CONN, QUERY, CONTEXT>>,
  >(): Constructor<R> {
    if (!Adapter._baseRepository)
      throw new InternalError(
        `This should be overridden when necessary. Otherwise it will be replaced lazily`
      );
    return Adapter._baseRepository as Constructor<R>;
  }

  /**
   * @description Provides this adapter's transaction-lock implementation
   * @summary Returns a fresh `ContextLock` instance used by `@transactional` to manage transaction
   * boundaries. The base implementation is a no-op; adapters with native transaction support (e.g. a
   * SQL adapter) should override this to return a `ContextLock` subclass that wraps the underlying
   * driver's BEGIN/COMMIT/ROLLBACK. Nesting is handled by the `@transactional` proxy, not by this method
   * or the returned lock.
   */
  transactionLock(...args: any[]): ContextLock<this> {
    return new ContextLock(this, ...args);
  }

  protected async shutdownProxies(...args: ContextualArgs<any>): Promise<void>;
  protected async shutdownProxies(
    k: string,
    ...args: ContextualArgs<any>
  ): Promise<void>;
  protected async shutdownProxies(k?: string, ...args: ContextualArgs<any>) {
    if (k && typeof k !== "string") {
      args = [k, ...args];
      k = undefined;
    }
    const { log } = this.logCtx(args, this.shutdownProxies);
    if (!this.proxies) return;
    if (k && !(k in this.proxies))
      throw new InternalError(`No proxy found for ${k}`);
    const cleanupProxy = async (proxy?: typeof this): Promise<void> => {
      if (!proxy) return;
      const cleanup = (proxy as any)[AdapterProxyCleanup];
      if (typeof cleanup === "function") await cleanup();
    };
    if (!k) {
      for (const key in this.proxies) {
        try {
          await cleanupProxy(this.proxies[key]);
        } catch (e: unknown) {
          log.error(`Failed to cleanup proxied adapter ${key}`, e as Error);
          continue;
        }
        delete this.proxies[key];
      }
    } else {
      try {
        await cleanupProxy(this.proxies[k]);
        delete this.proxies[k];
      } catch (e: unknown) {
        log.error(`Failed to cleanup proxied adapter ${k}`, e as Error);
      }
    }
  }

  /**
   * @description Shuts down the adapter
   * @summary Performs any necessary cleanup tasks, such as closing connections.
   * The event dispatch is disposed first — a listening session still starting is
   * abandoned, and none starts until the adapter is initialized again — then
   * closed, waiting for any start in flight to settle.
   * When overriding this method, ensure to call the base method first
   * @return {Promise<void>} A promise that resolves when shutdown is complete
   */
  async shutdown(...args: MaybeContextualArg<CONTEXT>): Promise<void> {
    this.dispatch?.dispose?.();
    const { log, ctxArgs } = (
      await this.logCtx(args, PersistenceKeys.SHUTDOWN, true)
    ).for(this.shutdown);
    await this.internalLock.acquire(PersistenceKeys.SHUTDOWN);
    try {
      if (this.shutdownPromise) return this.shutdownPromise;
      this.shutdownPromise = (async () => {
        const {
          // eslint-disable-next-line @typescript-eslint/no-unused-vars
          log,
        } = // TODO pass context along. it should go everywhere
          (await this.logCtx(args, PersistenceKeys.SHUTDOWN, true)).for(
            this.shutdown
          );
        await this.shutdownProxies(...ctxArgs);
        if (this.dispatch) await this.dispatch.close(...ctxArgs);
      })();
    } catch (e: unknown) {
      throw new InternalError(`Failed to create shutdown wrapper: ${e}`);
    } finally {
      this.internalLock.release(PersistenceKeys.SHUTDOWN);
    }
    try {
      await this.shutdownPromise;
    } catch (e: unknown) {
      log.error(`Error during proxy shutdown`, e as Error);
    } finally {
      this.shutdownPromise = undefined;
    }
  }

  /**
   * @description Creates a new adapter instance
   * @summary Initializes the adapter with the native driver and registers it in the adapter cache
   */
  protected constructor(
    private readonly _config: CONF,
    readonly flavour: string,
    private readonly _alias?: string
  ) {
    super();
    if (this.alias in Adapter._cache)
      throw new InternalError(
        `${this.alias} persistence adapter ${this._alias ? `(${this.flavour}) ` : ""} already registered`
      );
    Adapter._cache[this.alias] = this;
    if (this.alias !== this.flavour) {
      if (!(this.flavour in Adapter._cache)) {
        Adapter._cache[this.flavour] = this;
      }
    }
    this.log.info(
      `Created ${this.alias} persistence adapter ${this._alias ? `(${this.flavour}) ` : ""} persistence adapter`
    );
    if (!Adapter._currentFlavour) {
      this.log.verbose(`Defined ${this.alias} persistence adapter as current`);
      Adapter._currentFlavour = this.alias;
    }
  }

  /**
   * @description Creates a new statement builder for a model
   * @summary Returns a statement builder that can be used to construct queries for a specific model
   * @template M - The model type
   * @return {Statement} A statement builder for the model
   */
  abstract Statement<M extends Model>(
    overrides?: Partial<AdapterFlags>
  ): Statement<M, Adapter<CONF, CONN, QUERY, CONTEXT>, any>;

  abstract Paginator<M extends Model>(
    query: QUERY | PreparedStatement<M>,
    size: number,
    clazz: Constructor<M>
  ): Paginator<M, any, QUERY>;

  /**
   * @description Creates a new dispatch instance
   * @summary Factory method that creates a dispatch instance for this adapter
   * @return {Dispatch} A new dispatch instance
   */
  protected Dispatch(): Dispatch<Adapter<CONF, CONN, QUERY, CONTEXT>> {
    if (!Adapter._baseDispatch)
      throw new InternalError(
        `No base Dispatch registered on Adapter. is it "sideEffects" , or override Dispatch() on ${this.flavour}.`
      );
    return new Adapter._baseDispatch() as Dispatch<
      Adapter<CONF, CONN, QUERY, CONTEXT>
    >;
  }

  /**
   * @description Creates a new observer handler
   * @summary Factory method that creates an observer handler for this adapter
   * @return {ObserverHandler} A new observer handler instance
   */
  protected ObserverHandler(): ObserverHandler {
    return new ObserverHandler();
  }

  /**
   * @description Checks if an attribute name is reserved
   * @summary Determines if a given attribute name is reserved and cannot be used as a column name
   * @param {string} attr - The attribute name to check
   * @return {boolean} True if the attribute is reserved, false otherwise
   */
  protected isReserved(attr: string): boolean {
    return !attr;
  }

  /**
   * @description Parses a database error into a standardized error
   * @summary Converts database-specific errors into standardized application errors
   * @param {Error} err - The original database error
   * @param args
   * @return {BaseError} A standardized error
   */
  abstract parseError<E extends BaseError>(err: Error, ...args: any[]): E;

  /**
   * @description Initializes the adapter
   * @summary Performs any necessary setup for the adapter, such as establishing
   * connections. After a {@link shutdown}, re-enables the event dispatch (which
   * starts listening again when observers are registered). When overriding this
   * method, call the base method.
   * @param {...any[]} args - Initialization arguments
   * @return {Promise<void>} A promise that resolves when initialization is complete
   */
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  async initialize(...args: any[]): Promise<void> {
    await this.dispatch?.revive?.();
  }

  /**
   * @description Registers a model constructor with the adapter
   * @summary Hook invoked by the repository constructor when a repository is created for a model with this adapter. The base implementation is a no-op; adapters that prepare model-specific state, such as index declarations, override it to queue that work. Because registration happens before {@link Adapter.initialize}, overrides must tolerate an uninitialized adapter and defer work until initialization.
   * @template M - The model type
   * @param {Constructor<M>} model - The model constructor being registered by the repository
   */
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  registerModel<M extends Model>(model: Constructor<M>): void {}

  /**
   * @description Creates a sequence generator
   * @summary Factory method that creates a sequence generator for generating sequential values
   * @param {SequenceOptions} options - Configuration options for the sequence
   * @return {Promise<Sequence>} A promise that resolves to a new sequence instance
   */
  async Sequence(
    options: SequenceOptions,
    overrides?: Partial<FlagsOf<CONTEXT>>
  ): Promise<Sequence> {
    if (!Adapter._baseSequence)
      throw new InternalError(
        `No base Sequence registered on Adapter. The registration in persistence/Sequence.ts ` +
          `runs as a module side effect, so it is lost when a bundler tree-shakes that module ` +
          `out of the graph. Ensure the import chain down to persistence/Sequence is listed in ` +
          `the "sideEffects" field of the consuming build, or override Sequence() on ${this.flavour}.`
      );
    return new Adapter._baseSequence(options, this, overrides);
  }

  /**
   * @description Creates repository flags for an operation
   * @summary Generates a set of flags that describe a database operation, combining default flags with overrides
   * @template F - The Repository Flags type
   * @template M - The model type
   * @param {OperationKeys} operation - The type of operation being performed
   * @param {Constructor<M>} model - The model constructor
   * @param {Partial<F>} flags - Custom flag overrides
   * @param {...any[]} args - Additional arguments
   * @return {Promise<F>} The complete set of flags
   */
  protected async flags<M extends Model>(
    operation: OperationKeys | string,
    model: Constructor<M> | Constructor<M>[] | undefined,
    flags: Partial<FlagsOf<CONTEXT>>,
    ...args: MaybeContextualArg<CONTEXT>
  ): Promise<FlagsOf<CONTEXT>> {
    if (typeof model === "string") {
      throw new InternalError(
        "Model must be a constructor or array of constructors or undefined. this should be impossible"
      );
    }
    const targetModel = Array.isArray(model)
      ? model.length
        ? model[0]
        : undefined
      : model;
    const correlationPrefix = targetModel
      ? `${Model.tableName(targetModel)}`
      : "";
    flags.correlationId =
      flags.correlationId ||
      `${correlationPrefix}|${operation}|${UUID.instance.generate()}`;
    const log = (flags.logger || Logging.for(this as any)) as Logger;
    const cacheForPopulate = Object.assign(
      {},
      DefaultAdapterFlags.cacheForPopulate,
      flags.cacheForPopulate
    );
    return Object.assign({}, DefaultAdapterFlags, flags, {
      affectedTables: model
        ? [
            ...new Set([
              ...(Array.isArray(model) ? model : [model]).filter(Boolean),
              ...(flags.affectedTables
                ? Array.isArray(flags.affectedTables)
                  ? flags.affectedTables
                  : [flags.affectedTables]
                : []),
            ]),
          ]
        : flags.affectedTables,
      cacheForPopulate,
      args: args,
      writeOperation: TransactionOperationKeys.includes(operation),
      timestamp: new Date(),
      operation: operation,
      ignoredValidationProperties: model
        ? Metadata.validationExceptions(
            Array.isArray(model) && model[0]
              ? (model[0] as Constructor)
              : (model as Constructor),
            operation as any
          )
        : [],
      logger: log,
    }) as unknown as FlagsOf<CONTEXT>;
  }

  /**
   * @description The context constructor for this adapter
   * @summary Reference to the context class constructor used by this adapter
   */
  protected override get Context(): Constructor<CONTEXT> {
    return Context<FlagsOf<CONTEXT>> as unknown as Constructor<CONTEXT>;
  }

  /**
   * @description Creates a context for a database operation
   * @summary Generates a context object that describes a database operation, used for tracking and auditing
   * @template F - The Repository flags type
   * @template M - The model type
   * @param {OperationKeys.CREATE|OperationKeys.READ|OperationKeys.UPDATE|OperationKeys.DELETE} operation - The type of operation
   * @param {Partial<F>} overrides - Custom flag overrides
   * @param {Constructor<M>} model - The model constructor
   * @param {...any[]} args - Additional arguments
   * @return {Promise<C>} A promise that resolves to the context object
   */
  @final()
  override async context<M extends Model>(
    operation: ((...args: any[]) => any) | AllOperationKeys,
    overrides: Partial<FlagsOf<CONTEXT>>,
    model: Constructor<M> | Constructor<M>[],
    ...args: MaybeContextualArg<Context<any>>
  ): Promise<CONTEXT> {
    const log = this.log.for(this.context);
    log.silly(
      `creating new context for ${operation} operation on ${model ? (Array.isArray(model) ? model.map((m) => Model.tableName(m)) : Model.tableName(model)) : "no"} table ${overrides && Object.keys(overrides) ? Object.keys(overrides).length : "no"} with flag overrides`
    );
    let ctx = args.pop();
    if (typeof ctx !== "undefined" && !(ctx instanceof Context)) {
      args.push(ctx);
      ctx = undefined;
    }

    // Repository/adapter overrides are authoritative (backwards compatible),
    // but allow `allowGenerationOverride=true` from an incoming context to survive.
    //
    // Reason: `allowGenerationOverride` is a user-driven flag that must not be
    // reset by repository defaults when the user explicitly asks to keep a
    // provided value on create/update while still maintaining a backing sequence.
    const ctxAllowGenerationOverride = (() => {
      if (!ctx) return false;
      try {
        return !!ctx.get("allowGenerationOverride" as any);
      } catch {
        return false;
      }
    })();

    overrides = ctx
      ? Object.assign({}, ctx.toOverrides(), overrides)
      : overrides;
    if (ctxAllowGenerationOverride) {
      (overrides as any).allowGenerationOverride = true;
    }
    const flags = await this.flags(
      typeof operation === "string" ? operation : operation.name,
      model,
      overrides as Partial<FlagsOf<CONTEXT>>,
      ...[...args, ctx].filter(Boolean)
    );

    if (ctx) {
      if (!(ctx instanceof this.Context)) {
        const newCtx = new this.Context().accumulate({
          ...ctx["cache"],
          ...flags,
          parentContext: ctx,
        }) as any;
        ctx.accumulate({
          childContexts: [
            ...(ctx.getOrUndefined("childContexts") || []),
            newCtx,
          ],
        });
        return newCtx;
      }
      const currentOp = ctx.getOrUndefined("operation");
      const currentModel = ctx.getOrUndefined("affectedTables");
      if (
        !currentOp ||
        currentOp !== operation ||
        (model && model !== currentModel)
      ) {
        const newCtx = new this.Context().accumulate({
          ...ctx["cache"],
          ...flags,
          parentContext: ctx,
        }) as any;

        ctx.accumulate({
          childContexts: [
            ...(ctx.getOrUndefined("childContexts") || []),
            newCtx,
          ],
        });
        return newCtx;
      }
      return ctx.accumulate(flags) as any;
    }

    return new this.Context().accumulate({
      ...flags,
    }) as any;
  }

  /**
   * @description Prepares a model for persistence
   * @summary Converts a model instance into a format suitable for database storage,
   * handling column mapping and separating transient properties
   * handling column mapping and separating transient properties
   * @template M - The model type
   * @param {M} model - The model instance to prepare
   * @param args - optional args for subclassing purposes
   * @return The prepared data
   */
  prepare<M extends Model>(
    model: M,
    ...args: ContextualArgs<CONTEXT>
  ): PreparedModel {
    const { log } = this.logCtx(args, this.prepare);
    const split = model.segregate();
    const result = Object.entries(split.model).reduce(
      (accum: Record<string, any>, [key, val]) => {
        if (typeof val === "undefined") return accum;
        const mappedProp: string = Model.columnName(
          model.constructor as Constructor<M>,
          key as keyof M
        );
        if (this.isReserved(mappedProp))
          throw new InternalError(`Property name ${mappedProp} is reserved`);
        accum[mappedProp] = val;
        return accum;
      },
      {}
    );
    if ((model as any)[PersistenceKeys.METADATA]) {
      // TODO movo to couchdb
      log.silly(
        `Passing along persistence metadata for ${(model as any)[PersistenceKeys.METADATA]}`
      );
      Object.defineProperty(result, PersistenceKeys.METADATA, {
        enumerable: false,
        writable: true,
        configurable: true,
        value: (model as any)[PersistenceKeys.METADATA],
      });
    }

    return {
      record: result,
      id: model[Model.pk(model.constructor as Constructor<M>)] as string,
      transient: split.transient,
    };
  }

  /**
   * @description Converts database data back into a model instance
   * @summary Reconstructs a model instance from database data, handling column mapping
   * and reattaching transient properties
   * @template M - The model type
   * @param obj - The database record
   * @param {Constructor<M>} clazz - The model class or name
   * @param pk - The primary key property name
   * @param {string|number|bigint} id - The primary key value
   * @param [transient] - Transient properties to reattach
   * @param [args] - options args for subclassing purposes
   * @return {M} The reconstructed model instance
   */
  revert<M extends Model>(
    obj: Record<string, any>,
    clazz: Constructor<M>,
    id: PrimaryKeyType,
    transient?: Record<string, any>,
    ...args: ContextualArgs<CONTEXT>
  ): M {
    const { log, ctx } = this.logCtx(args, this.revert);
    const pk = Model.pk(clazz);
    const m = new clazz() as M;
    m[pk] = id as any;
    log.silly(`Rebuilding model ${m.constructor.name} id ${id}`);
    const metadata = obj[PersistenceKeys.METADATA]; // TODO move to couchdb
    const result = Object.keys(m)
      .filter((k) => k !== pk)
      .reduce((accum: M, key) => {
        const value = obj[Model.columnName(clazz, key as keyof M)];
        // A cleared property is stored as NULL (writes clear with an explicit
        // `null`); models read back expose it as `undefined`, like a property
        // that was never set. Only top-level properties: nulls inside nested
        // or serialized values are data and stay.
        (accum as Record<string, any>)[key] = value === null ? undefined : value;
        return accum;
      }, m);

    if (ctx.get("rebuildWithTransient") && transient) {
      log.verbose(
        `re-adding transient properties: ${Object.keys(transient).join(", ")}`
      );
      Object.entries(transient).forEach(([key, val]) => {
        if (
          key in result &&
          typeof result[key as keyof typeof result] !== "undefined"
        )
          throw new InternalError(
            `Transient property ${key} already exists on model ${m.constructor.name}. should be impossible`
          );
        result[key as keyof M] = val;
      });
    }

    if (metadata) {
      // TODO move to couchdb
      log.silly(
        `Passing along ${this.flavour} persistence metadata for ${m.constructor.name} id ${id}: ${metadata}`
      );
      Object.defineProperty(result, PersistenceKeys.METADATA, {
        enumerable: false,
        configurable: true,
        writable: true,
        value: metadata,
      });
    }

    return result;
  }

  /**
   * @description Creates a new record in the database
   * @summary Inserts a new record with the given ID and data into the specified table
   * @param {string} clazz - The name of the table to insert into
   * @param {PrimaryKeyType} id - The identifier for the new record
   * @param model - The data to insert
   * @param {any[]} args - Additional arguments specific to the adapter implementation
   * @return A promise that resolves to the created record
   */
  abstract create<M extends Model>(
    clazz: Constructor<M>,
    id: PrimaryKeyType,
    model: Record<string, any>,
    ...args: ContextualArgs<CONTEXT>
  ): Promise<Record<string, any>>;

  /**
   * @description Creates multiple records in the database
   * @summary Inserts multiple records with the given IDs and data into the specified table
   * @param {string} tableName - The name of the table to insert into
   * @param id - The identifiers for the new records
   * @param model - The data to insert for each record
   * @param {...any[]} args - Additional arguments specific to the adapter implementation
   * @return A promise that resolves to an array of created records
   */
  async createAll<M extends Model>(
    clazz: Constructor<M>,
    id: PrimaryKeyType[],
    model: Record<string, any>[],
    ...args: ContextualArgs<CONTEXT>
  ): Promise<Record<string, any>[]> {
    const { log, ctx } = this.logCtx(args, this.createAll);
    if (!id || !model)
      throw new ValidationError("Ids and models cannot be null or undefined");
    if (id.length !== model.length)
      throw new ValidationError("Ids and models must have the same length");
    const tableLabel = Model.tableName(clazz);
    log.debug(`Creating ${id.length} entries ${tableLabel} table`);
    const breakOnSingleFailure = ctx.get("breakOnSingleFailureInBulk") ?? true;
    const continueOnError = !breakOnSingleFailure;
    const tasks = id.map(
      (i, count) => () =>
        this.create(
          clazz,
          i,
          model[count],
          ...args,
          ctx.override({ noEmitSingle: true }) as CONTEXT
        )
    );
    const rawResult = continueOnError
      ? await promiseSequence(tasks, true)
      : await promiseSequence(tasks);
    return resolveBulkSequenceResult(
      rawResult,
      continueOnError,
      log,
      BulkCrudOperationKeys.CREATE_ALL
    );
  }

  /**
   * @description Retrieves a record from the database
   * @summary Fetches a record with the given ID from the specified table
   * @param {string} tableName - The name of the table to read from
   * @param {string|number|bigint} id - The identifier of the record to retrieve
   * @param {...any[]} args - Additional arguments specific to the adapter implementation
   * @return A promise that resolves to the retrieved record
   */
  abstract read<M extends Model>(
    tableName: Constructor<M>,
    id: PrimaryKeyType,
    ...args: ContextualArgs<CONTEXT>
  ): Promise<Record<string, any>>;

  /**
   * @description Retrieves multiple records from the database
   * @summary Fetches multiple records with the given IDs from the specified table
   * @param {string} tableName - The name of the table to read from
   * @param id - The identifiers of the records to retrieve
   * @param {...any[]} args - Additional arguments specific to the adapter implementation
   * @return A promise that resolves to an array of retrieved records
   */
  async readAll<M extends Model>(
    clazz: Constructor<M>,
    id: PrimaryKeyType[],
    ...args: ContextualArgs<CONTEXT>
  ): Promise<Record<string, any>[]> {
    const { log, ctx } = this.logCtx(args, this.readAll);
    const tableName = Model.tableName(clazz);
    log.debug(`Reading ${id.length} entries ${tableName} table`);
    const breakOnSingleFailure = ctx.get("breakOnSingleFailureInBulk") ?? true;
    const continueOnError = !breakOnSingleFailure;
    const tasks = id.map(
      (i) => () =>
        this.read(
          clazz,
          i,
          ...args,
          ctx.override({ noEmitSingle: true }) as CONTEXT
        )
    );
    const rawResult = continueOnError
      ? await promiseSequence(tasks, true)
      : await promiseSequence(tasks);
    return resolveBulkSequenceResult(
      rawResult,
      continueOnError,
      log,
      BulkCrudOperationKeys.READ_ALL
    );
  }

  /**
   * @description Updates a record in the database
   * @summary Modifies an existing record with the given ID in the specified table
   * @template M - The model type
   * @param {Constructor<M>} tableName - The name of the table to update
   * @param {PrimaryKeyType} id - The identifier of the record to update
   * @param  model - The new data for the record
   * @param {...any[]} args - Additional arguments specific to the adapter implementation
   * @return A promise that resolves to the updated record
   */
  abstract update<M extends Model>(
    clazz: Constructor<M>,
    id: PrimaryKeyType,
    model: Record<string, any>,
    ...args: ContextualArgs<CONTEXT>
  ): Promise<Record<string, any>>;

  /**
   * @description Indicates whether the adapter can enforce conditional updates atomically
   * @summary Returns `false` by default. Adapters override this method to return `true` when their `update` path reads the authoritative stored record, evaluates the `CONDITIONAL_UPDATE_GUARD` context flag and persists the write atomically, for example under a per-table lock or via compare-and-swap, throwing a `ConflictError` when the guard rejects the write.
   * @returns {boolean} `true` when `update` honors the `CONDITIONAL_UPDATE_GUARD` context flag atomically; `false` otherwise
   * @memberOf module:core
   */
  supportsConditionalUpdate(): boolean {
    return false;
  }

  /**
   * @description Updates multiple records in the database
   * @summary Modifies multiple existing records with the given IDs in the specified table
   * @param {Constructor<M>} tableName - The name of the table to update
   * @param {string[]|number[]} id - The identifiers of the records to update
   * @param model - The new data for each record
   * @param {...any[]} args - Additional arguments specific to the adapter implementation
   * @return A promise that resolves to an array of updated records
   */
  async updateAll<M extends Model>(
    clazz: Constructor<M>,
    id: PrimaryKeyType[],
    model: Record<string, any>[],
    ...args: ContextualArgs<CONTEXT>
  ): Promise<Record<string, any>[]> {
    const { log, ctx } = this.logCtx(args, this.updateAll);
    if (id.length !== model.length)
      throw new InternalError("Ids and models must have the same length");
    const tableLabel = Model.tableName(clazz);
    log.debug(`Updating ${id.length} entries ${tableLabel} table`);
    const breakOnSingleFailure = ctx.get("breakOnSingleFailureInBulk") ?? true;
    const continueOnError = !breakOnSingleFailure;
    const tasks = id.map(
      (i, count) => () =>
        this.update(
          clazz,
          i,
          model[count],
          ...args,
          ctx.override({ noEmitSingle: true }) as CONTEXT
        )
    );
    const rawResult = continueOnError
      ? await promiseSequence(tasks, true)
      : await promiseSequence(tasks);
    return resolveBulkSequenceResult(
      rawResult,
      continueOnError,
      log,
      BulkCrudOperationKeys.UPDATE_ALL
    );
  }

  /**
   * @description Deletes a record from the database
   * @summary Removes a record with the given ID from the specified table
   * @param {string} tableName - The name of the table to delete from
   * @param {string|number|bigint} id - The identifier of the record to delete
   * @param {...any[]} args - Additional arguments specific to the adapter implementation
   * @return A promise that resolves to the deleted record
   */
  abstract delete<M extends Model>(
    tableName: Constructor<M>,
    id: PrimaryKeyType,
    ...args: ContextualArgs<CONTEXT>
  ): Promise<Record<string, any>>;

  /**
   * @description Deletes multiple records from the database
   * @summary Removes multiple records with the given IDs from the specified table
   * @param {string} tableName - The name of the table to delete from
   * @param id - The identifiers of the records to delete
   * @param {...any[]} args - Additional arguments specific to the adapter implementation
   * @return A promise that resolves to an array of deleted records
   */
  async deleteAll<M extends Model>(
    tableName: Constructor<M>,
    id: PrimaryKeyType[],
    ...args: ContextualArgs<CONTEXT>
  ): Promise<Record<string, any>[]> {
    const { log, ctx } = this.logCtx(args, this.deleteAll);
    log.debug(`Deleting ${id.length} entries from ${tableName} table`);
    const breakOnSingleFailure = ctx.get("breakOnSingleFailureInBulk") ?? true;
    const continueOnError = !breakOnSingleFailure;
    const tasks = id.map(
      (i) => () =>
        this.delete(
          tableName,
          i,
          ...args,
          ctx.override({ noEmitSingle: true }) as CONTEXT
        )
    );
    const rawResult = continueOnError
      ? await promiseSequence(tasks, true)
      : await promiseSequence(tasks);
    return resolveBulkSequenceResult(
      rawResult,
      continueOnError,
      log,
      BulkCrudOperationKeys.DELETE_ALL
    );
  }

  /**
   * @description Executes a raw query against the database
   * @summary Allows executing database-specific queries directly
   * @template Q - The raw query type
   * @template R - The return type of the query
   * @param {Q} rawInput - The query to execute
   * @param {...any[]} args - Additional arguments specific to the adapter implementation
   * @return {Promise<R>} A promise that resolves to the query result
   */
  abstract raw<R, D extends boolean>(
    rawInput: QUERY,
    docsOnly: D,
    ...args: ContextualArgs<CONTEXT>
  ): Promise<RawResult<R, D>>;

  /**
   * @description Registers an observer for database events
   * @summary Adds an observer to be notified about database changes. The observer can optionally
   * provide a filter function to receive only specific events.
   * @param {Observer} observer - The observer to register
   * @param {ObserverFilter} [filter] - Optional filter function to determine which events the observer receives
   * @return {void}
   */
  @final()
  observe(observer: Observer, filter?: ObserverFilter): () => void {
    if (!this.observerHandler)
      Object.defineProperty(this, "observerHandler", {
        value: this.ObserverHandler(),
        writable: false,
      });
    this.observerHandler!.observe(observer, filter);
    const log = this.log.for(this.observe);
    log.silly(`Registering new observer ${observer.toString()}`);
    if (!this.dispatch) {
      log.verbose(`Creating dispatch for ${this.alias}`);
      this.dispatch = this.Dispatch();
    }

    this.dispatch.observe(this);
    return () => this.unObserve(observer);
  }

  /**
   * @description Unregisters an observer
   * @summary Removes a previously registered observer so it no longer receives database event notifications
   * @param {Observer} observer - The observer to unregister
   * @return {void}
   */
  @final()
  unObserve(observer: Observer): void {
    if (!this.observerHandler)
      throw new InternalError(
        "ObserverHandler not initialized. Did you register any observables?"
      );
    this.observerHandler.unObserve(observer);
    if (this.observerHandler.count() <= 0) {
      this.log
        .for(this.unObserve)
        .debug(
          "No active observers for adpter. Closing dispatcher and unobserving."
        );

      // close first
      this.dispatch
        ?.close([] as any)
        .catch((e: unknown) =>
          this.log
            .for(this.unObserve)
            .error(`Failed to close the ${this.alias} event dispatch: ${e}`)
        );
      this.dispatch?.unObserve(this); // unobserve later
      // Once initialized, the Dispatch instance must be preserved,
      // because it enhances the adapter’s original methods and links itself to them
      // this.dispatch = undefined;
    }

    this.log
      .for(this.unObserve)
      .debug(`Observer ${observer.toString()} removed`);
  }

  /**
   * @description Notifies all observers about a database event
   * @summary Sends notifications to all registered observers about a change in the database,
   * filtering based on each observer's filter function
   * @param {string} table - The name of the table where the change occurred
   * @param {OperationKeys|BulkCrudOperationKeys|string} event - The type of operation that occurred
   * @param {EventIds} id - The identifier(s) of the affected record(s)
   * @param {...any[]} args - Additional arguments to pass to the observers
   * @return {Promise<void>} A promise that resolves when all observers have been notified
   */
  async updateObservers<M extends Model>(
    table: Constructor<M> | string,
    event: OperationKeys | BulkCrudOperationKeys | string,
    id: EventIds,
    ...args: ContextualArgs<CONTEXT>
  ): Promise<void> {
    if (!this.observerHandler)
      throw new InternalError(
        "ObserverHandler not initialized. Did you register any observables?"
      );
    const { ctx, ctxArgs } = this.logCtx(args, this.updateObservers);
    if (!ctx.get("noEmit")) {
      const isBulk = Array.isArray(id);
      const emitSingle = !ctx.get("noEmitSingle");
      const emitBulk = !ctx.get("noEmitBulk");
      if ((isBulk && emitBulk) || (!isBulk && emitSingle)) {
        await this.observerHandler.updateObservers(
          table,
          event,
          id,
          ...ctxArgs
        );
      }
    }
  }

  /**
   * @description Refreshes data based on a database event
   * @summary Implementation of the Observer interface method that delegates to updateObservers
   * @param {string} table - The name of the table where the change occurred
   * @param {OperationKeys|BulkCrudOperationKeys|string} event - The type of operation that occurred
   * @param {EventIds} id - The identifier(s) of the affected record(s)
   * @param {...any[]} args - Additional arguments related to the event
   * @return {Promise<void>} A promise that resolves when the refresh is complete
   */
  async refresh<M extends Model>(
    table: Constructor<M> | string,
    event: OperationKeys | BulkCrudOperationKeys | string,
    id: EventIds,
    ...args: ContextualArgs<CONTEXT>
  ) {
    return this.updateObservers(table, event, id, ...args);
  }

  /**
   * @description Gets a string representation of the adapter
   * @summary Returns a human-readable string identifying this adapter
   * @return {string} A string representation of the adapter
   */
  override toString(): string {
    return `${this.flavour} adapter`;
  }

  /**
   * @description Gets the adapter flavor associated with a model
   * @summary Retrieves the adapter flavor that should be used for a specific model class
   * @template M - The model type
   * @param {Constructor<M>} model - The model constructor
   * @return {string} The adapter flavor name
   */
  static flavourOf<M extends Model>(model: Constructor<M>): string {
    return Metadata.flavourOf(model);
  }

  static get currentFlavour() {
    if (!Adapter._currentFlavour)
      throw new InternalError(
        `No persistence flavour set. Please initialize your adapter`
      );
    return Adapter._currentFlavour;
  }

  /**
   * @description Gets the current default adapter
   * @summary Retrieves the adapter that is currently set as the default for operations
   * @return {Adapter<any, any, any, any>} The current adapter
   */
  static get current(): Adapter<any, any, any, any> | undefined {
    return Adapter.get(this.currentFlavour);
  }

  /**
   * @description Unregisters an adapter by alias
   * @summary Removes the adapter instance associated with the given alias from the cache
   * @param {string} alias - The alias that was used to register the adapter
   */
  static unregister(alias?: string) {
    if (!alias) return;
    const adapter = Adapter._cache[alias] as
      | Adapter<any, any, any, any>
      | undefined;
    if (!adapter) return;
    delete Adapter._cache[alias];
    if (Adapter._currentFlavour === alias) Adapter._currentFlavour = undefined;
    if (
      adapter.flavour &&
      Adapter._cache[adapter.flavour] &&
      Adapter._cache[adapter.flavour] === adapter
    ) {
      delete Adapter._cache[adapter.flavour];
    }
  }

  /**
   * @description Gets an adapter by flavor
   * @summary Retrieves a registered adapter by its flavor name
   * @template CONF - The database driver config
   * @template CONN - The database driver instance
   * @template QUERY - The query type
   * @template CONTEXT - The context type
   * @param {string} flavour - The flavor name of the adapter to retrieve
   * @return {Adapter<CONF, CONN, QUERY, CONTEXT> | undefined} The adapter instance or undefined if not found
   */
  static get<A extends Adapter<any, any, any, any>>(
    flavour?: any
  ): A | undefined {
    if (!flavour) return Adapter.get(this._currentFlavour);
    if (flavour in this._cache) return this._cache[flavour] as A;
    throw new InternalError(`No Adapter registered under ${flavour}.`);
  }

  /**
   * @description Sets the current default adapter
   * @summary Changes which adapter is used as the default for operations
   * @param {string} flavour - The flavor name of the adapter to set as current
   * @return {void}
   */
  static setCurrent(flavour: string): void {
    this._currentFlavour = flavour;
  }

  /**
   * @description Gets all models associated with an adapter flavor
   * @summary Retrieves all model constructors that are configured to use a specific adapter flavor
   * @template M - The model type
   * @param {string} flavour - The adapter flavor to find models for
   * @return An array of model constructors
   */
  static models<M extends Model>(flavour: string): ModelConstructor<M>[] {
    try {
      return Metadata.flavouredAs(flavour).filter(
        (Model as any).isModel
      ) as ModelConstructor<M>[];
    } catch (e: any) {
      throw new InternalError(e);
    }
  }

  static decoration(): void {}

  protected proxies?: Record<string, typeof this>;

  /**
   * @description Returns the client instance for the adapter
   * @summary This method should be overridden by subclasses to return the client instance for the adapter.
   * @template CON - The type of the client instance
   * @return {CON} The client instance for the adapter
   * @abstract
   * @function getClient
   * @memberOf module:core
   * @instance
   * @protected
   */
  protected abstract getClient(): CONN;

  @final()
  get client(): CONN {
    if (!this._client) {
      this._client = this.getClient();
    }
    return this._client;
  }

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  for(config: Partial<CONF>, ...args: any[]): this {
    if (!this.proxies) this.proxies = {};
    const key = `${this.alias} - ${hashObj(config)}`;
    if (key in this.proxies) return this.proxies[key] as typeof this;

    let client: any;
    const proxy = new Proxy(this, {
      get: (target: typeof this, p: string | symbol, receiver: any) => {
        if (p === "_config") {
          const originalConf: CONF = Reflect.get(target, p, receiver);
          return Object.assign({}, originalConf, config);
        }
        if (p === "_client") {
          return client;
        }
        return Reflect.get(target, p, receiver);
      },
      set: (target: any, p: string | symbol, value: any, receiver: any) => {
        if (p === "_client") {
          client = value;
          return true;
        }
        return Reflect.set(target, p, value, receiver);
      },
    });
    const cleanupProxyClient = async () => {
      if (!client) return;
      const methods = ["cancel", "close", "destroy", "disconnect"];
      for (const method of methods) {
        const fn = client[method];
        if (typeof fn !== "function") continue;
        try {
          const result = fn.call(client);
          if (result instanceof Promise) await result;
        } catch {
          // ignore cleanup errors
        }
      }
      client = undefined;
    };
    Reflect.defineProperty(proxy, AdapterProxyCleanup, {
      value: cleanupProxyClient,
      configurable: true,
      enumerable: false,
    });
    this.proxies[key] = proxy;
    return proxy as typeof this;
  }

  migrations() {
    return Metadata.migrationsFor(this);
  }

  protected async getQueryRunner(): Promise<CONN> {
    return this as unknown as CONN;
  }

  protected override logCtx<
    ARGS extends any[] = any[],
    METHOD extends MethodOrOperation = MethodOrOperation,
  >(
    args: MaybeContextualArg<CONTEXT, ARGS>,
    operation: METHOD
  ): ContextualizedArgs<CONTEXT, ARGS, METHOD extends string ? true : false>;
  protected override logCtx<
    ARGS extends any[] = any[],
    METHOD extends MethodOrOperation = MethodOrOperation,
  >(
    args: MaybeContextualArg<CONTEXT, ARGS>,
    operation: METHOD,
    allowCreate: false
  ): ContextualizedArgs<CONTEXT, ARGS, METHOD extends string ? true : false>;
  protected override logCtx<
    ARGS extends any[] = any[],
    METHOD extends MethodOrOperation = MethodOrOperation,
  >(
    args: MaybeContextualArg<CONTEXT, ARGS>,
    operation: METHOD,
    allowCreate: true,
    overrides?: Partial<FlagsOf<CONTEXT>>
  ): Promise<
    ContextualizedArgs<CONTEXT, ARGS, METHOD extends string ? true : false>
  >;
  protected override logCtx<
    ARGS extends any[] = any[],
    METHOD extends MethodOrOperation = MethodOrOperation,
  >(
    args: MaybeContextualArg<CONTEXT, ARGS>,
    operation: METHOD,
    allowCreate: boolean = false,
    overrides?: Partial<FlagsOf<CONTEXT>>
  ):
    | Promise<
        ContextualizedArgs<CONTEXT, ARGS, METHOD extends string ? true : false>
      >
    | ContextualizedArgs<CONTEXT, ARGS, METHOD extends string ? true : false> {
    return super.logCtx(args, operation, allowCreate as any, overrides);
  }
}
