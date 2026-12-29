import type {
  AllOperationKeys,
  ContextFlags,
  EventIds,
  FlagsOf,
  ObserverFilter,
  PersistenceObservable,
  PersistenceObserver,
} from "../persistence/types";
import { Context } from "../persistence/Context";
import { final, type Logger, Logging } from "@decaf-ts/logging";
import {
  ContextualArgs,
  ContextualizedArgs,
  ContextualLoggedClass,
  MaybeContextualArg,
  MethodOrOperation,
} from "../utils/ContextualLoggedClass";
import { InternalError } from "@decaf-ts/db-decorators";
import { Constructor } from "@decaf-ts/decoration";
import { DefaultContextFlags, PersistenceKeys } from "../persistence/constants";
import { injectableServiceKey } from "../utils/utils";
import { Injectables } from "@decaf-ts/injectable-decorators";
import { UUID } from "../persistence/generators";
import type { Model } from "@decaf-ts/decorator-validation";
import type { Observer } from "../interfaces/Observer";
import { ObserverHandler } from "../persistence/ObserverHandler";
import { Repository } from "../repository/index";
import type { ModelService } from "./ModelService";

/**
 * @description Optional predicate evaluated for each registered service before it is constructed during {@link Service.boot}.
 * @summary The filter runs before `Injectables.get`, so a rejected service is never
 * instantiated. It may return a promise; a rejected/thrown filter aborts boot with
 * an {@link InternalError} that names the offending constructor (fail closed).
 * @template S The service type being filtered.
 */
export type ServiceBootFilter<S extends Service = Service> = (
  ctor: Constructor<S>,
  key: string
) => boolean | Promise<boolean>;

/**
 * @description Base service providing context-aware lifecycle management and shared application behavior.
 * @summary Base service providing context-aware lifecycle management and shared application behavior.
 */
export abstract class Service<
  C extends Context<ContextFlags<any>> = Context<ContextFlags<any>>,
>
  extends ContextualLoggedClass<C>
  implements PersistenceObservable<C>, PersistenceObserver<C>
{
  protected observers: Observer[] = [];

  /**
   * @description Constructors of services that were actually booted.
   * @summary Used to keep shutdown symmetric: a service skipped by the boot filter
   * is not resolved again merely to be shut down. Empty before the first filtered
   * boot so legacy shutdown keeps its original "shut down every service" behavior.
   */
  private static bootedServices = new Set<Constructor<Service>>();

  protected observerHandler?: ObserverHandler;

  protected constructor() {
    super();
  }

  for(conf: any, ...args: any[]): this {
    return new Proxy(this, {
      get(original, prop, receiver) {
        const orig = Reflect.get(original, prop, receiver);
        if (typeof orig !== "object") return orig;
        if (orig instanceof Service) return orig.for(conf, ...args);
        if (orig instanceof Repository) return orig.override(conf);
        return orig;
      },
    });
  }

  override(conf: any, ...args: any[]): this {
    return new Proxy(this, {
      get(original, prop, receiver) {
        const orig = Reflect.get(original, prop, receiver);
        if (typeof orig !== "object") return orig;
        if (orig instanceof Service) return orig.override(conf, ...args);
        if (orig instanceof Repository) return orig.override(conf);
        return orig;
      },
    });
  }

  /**
   * @description Registers an observer for this repository.
   * @summary Adds an observer that will be notified of changes to models in this repository.
   * @param {Observer} observer - The observer to register.
   * @param {ObserverFilter} [filter] - Optional filter to limit which events the observer receives.
   * @return {void}
   * @see {Observable#observe}
   */
  @final()
  observe(observer: Observer, filter?: ObserverFilter): () => void {
    if (!this.observerHandler)
      Object.defineProperty(this, "observerHandler", {
        value: new ObserverHandler(),
        writable: false,
      });
    const log = this.log.for(this.observe);
    this.observerHandler!.observe(observer, filter);
    log.verbose(
      `Registered new observer ${observer.constructor.name || observer.toString()}`
    );
    return () => this.unObserve(observer);
  }

  /**
   * @description Unregisters an observer from this repository.
   * @summary Removes an observer so it will no longer receive notifications of changes.
   * @param {Observer} observer - The observer to unregister.
   * @return {void}
   * @throws {InternalError} If the observer handler is not initialized.
   * @see {Observable#unObserve}
   */
  @final()
  unObserve(observer: Observer): void {
    if (!this.observerHandler)
      throw new InternalError(
        "ObserverHandler not initialized. Did you register any observables? or are you unregistering whe you shouldn't"
      );
    this.observerHandler.unObserve(observer);
    const log = this.log.for(this.unObserve);
    log.verbose(`Observer ${observer.toString()} removed`);
    if (!this.observerHandler.count()) {
      delete this.observerHandler;
      log.verbose(`No longer being observed`);
    }
  }

  /**
   * @description Notifies all observers of an event.
   * @summary Updates all registered observers with information about a database event.
   * @param {string} table - The table name where the event occurred.
   * @param {OperationKeys|BulkCrudOperationKeys|string} event - The type of event that occurred.
   * @param {EventIds} id - The ID or IDs of the affected records.
   * @param {...any[]} args - Additional arguments.
   * @return {Promise<void>} A promise that resolves when all observers have been notified.
   * @throws {InternalError} If the observer handler is not initialized.
   */
  async updateObservers(
    table: Constructor<any> | string,
    event: AllOperationKeys,
    id: EventIds,
    ...args: ContextualArgs<C>
  ): Promise<void> {
    if (!this.observerHandler)
      throw new InternalError(
        "ObserverHandler not initialized. Did you register any observables?"
      );
    const { log, ctxArgs } = this.logCtx(args, this.updateObservers);
    log.verbose(
      `Updating ${this.observerHandler.count()} observers for ${this}`
    );
    await this.observerHandler.updateObservers(table, event, id, ...ctxArgs);
  }

  /**
   * @description Creates repository flags for an operation
   * @summary Generates a set of flags that describe a database operation, combining default flags with overrides
   * @template F - The Repository Flags type
   * @template M - The model type
   * @param {OperationKeys} operation - The type of operation being performed
   * @param {Partial<F>} flags - Custom flag overrides
   * @param {...any[]} args - Additional arguments
   * @return {Promise<F>} The complete set of flags
   */
  protected async flags(
    operation: string,
    flags: Partial<FlagsOf<C>>,
    ...args: any[]
  ): Promise<FlagsOf<C>> {
    flags.correlationId =
      flags.correlationId || `${operation}-${UUID.instance.generate()}`;
    const log = (flags.logger || Logging.for(this as any)) as Logger;
    log.setConfig({ correlationId: flags.correlationId });
    return Object.assign({}, DefaultContextFlags, flags, {
      args: args,
      timestamp: new Date(),
      operation: operation,
      logger: log,
    }) as unknown as FlagsOf<C>;
  }

  /**
   * @description Alias for updateObservers.
   * @summary Notifies all observers of an event (alias for updateObservers).
   * @param {string} table - The table name where the event occurred.
   * @param {OperationKeys|BulkCrudOperationKeys|string} event - The type of event that occurred.
   * @param {EventIds} id - The ID or IDs of the affected records.
   * @param {...any[]} args - Additional arguments.
   * @return {Promise<void>} A promise that resolves when all observers have been notified.
   */
  async refresh(
    table: Constructor<any> | string,
    event: AllOperationKeys,
    id: EventIds,
    ...args: ContextualArgs<C>
  ): Promise<void> {
    return this.updateObservers(table, event, id, ...args);
  }

  /**
   * @description The context constructor for this adapter
   * @summary Reference to the context class constructor used by this adapter
   */
  protected readonly Context: Constructor<C> = Context<
    FlagsOf<C>
  > as unknown as Constructor<C>;

  async context(
    operation: ((...args: any[]) => any) | string,
    overrides: Partial<FlagsOf<C>>,
    ...args: MaybeContextualArg<Context<any>>
  ): Promise<C> {
    const log = this.log.for(this.context);
    log.silly(
      `creating new context for ${operation} operation with flag overrides: ${JSON.stringify(overrides)}`
    );
    let ctx = args.pop();
    if (typeof ctx !== "undefined" && !(ctx instanceof Context)) {
      args.push(ctx);
      ctx = undefined;
    }
    overrides = ctx
      ? Object.assign({}, ctx.toOverrides(), overrides)
      : overrides;
    const flags = await this.flags(
      typeof operation === "string" ? operation : operation.name,
      overrides as Partial<FlagsOf<C>>,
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
      const currentOp = ctx.get("operation");
      if (currentOp !== operation) {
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

  protected override logCtx<
    ARGS extends any[] = any[],
    METHOD extends MethodOrOperation = MethodOrOperation,
  >(
    args: MaybeContextualArg<C, ARGS>,
    operation: METHOD
  ): ContextualizedArgs<C, ARGS, METHOD extends string ? true : false>;
  protected override logCtx<
    CONTEXT extends Context<any> = C,
    ARGS extends any[] = any[],
    METHOD extends MethodOrOperation = MethodOrOperation,
  >(
    args: MaybeContextualArg<CONTEXT, ARGS>,
    operation: METHOD,
    allowCreate: false,
    overrides?: Partial<FlagsOf<CONTEXT>>
  ): ContextualizedArgs<C, ARGS, METHOD extends string ? true : false>;
  protected override logCtx<
    CONTEXT extends Context<any> = C,
    ARGS extends any[] = any[],
    METHOD extends MethodOrOperation = MethodOrOperation,
  >(
    args: MaybeContextualArg<CONTEXT, ARGS>,
    operation: METHOD,
    allowCreate: true,
    overrides?: Partial<FlagsOf<CONTEXT>>
  ): Promise<ContextualizedArgs<C, ARGS, METHOD extends string ? true : false>>;
  protected override logCtx<
    CONTEXT extends Context<any> = C,
    CREATE extends boolean = false,
    ARGS extends any[] = any[],
    METHOD extends MethodOrOperation = MethodOrOperation,
  >(
    args: MaybeContextualArg<CONTEXT, ARGS>,
    operation: METHOD,
    allowCreate: CREATE = false as CREATE,
    overrides?: Partial<FlagsOf<CONTEXT>>
  ):
    | Promise<
        ContextualizedArgs<CONTEXT, ARGS, METHOD extends string ? true : false>
      >
    | ContextualizedArgs<CONTEXT, ARGS, METHOD extends string ? true : false> {
    return ContextualLoggedClass.logCtx.call(
      this,
      operation,
      overrides || {},
      allowCreate,
      ...args.filter((e) => typeof e !== "undefined")
    ) as
      | Promise<
          ContextualizedArgs<
            CONTEXT,
            ARGS,
            METHOD extends string ? true : false
          >
        >
      | ContextualizedArgs<CONTEXT, ARGS, METHOD extends string ? true : false>;
  }

  /**
   * @description Retrieves a Service instance by name/class
   * @summary Looks up and returns a cached API instance by its name or constructor
   * @template A Type extending Api
   * @param {string | Constructor<A>} name - Name of the API or its constructor
   * @return {A} The requested API instance
   */
  static get<A extends Service>(name: string | symbol): A;
  static get<A extends Service>(name: Constructor<A>): A;
  static get<M extends Model<boolean>>(name: Constructor<M>): ModelService<M>;
  static get<S extends Service, M extends Model<boolean> = any>(
    name: Constructor<M>
  ): S;
  static get<A extends Service>(name: string | symbol | Constructor<any>): A {
    if (!name) throw new InternalError(`No name provided`);
    const key = injectableServiceKey(name);
    const injectable = Injectables.get(key);
    if (injectable) return injectable as A;

    throw new InternalError(
      `No Service found for ${typeof name === "string" ? name : typeof name === "symbol" ? name.toString() : name.name}`
    );
  }

  static async boot<C extends Context<any> = any>(
    ...args: MaybeContextualArg<C, [ServiceBootFilter] | []>
  ): Promise<void> {
    const filter =
      typeof args[0] === "function"
        ? (args.shift() as ServiceBootFilter)
        : undefined;

    let ctx = args.pop();
    if (typeof ctx !== "undefined" && !(ctx instanceof Context)) {
      args.push(ctx);
      ctx = undefined;
    }

    const flags = await Service.prototype.flags(
      PersistenceKeys.INITIALIZATION,
      {},
      ...args
    );
    ctx = ctx
      ? (new Context(ctx).accumulate({
          ...flags,
          parentContext: ctx,
        }) as any)
      : (new Context().accumulate(flags) as any);

    args = [...args, ctx];

    const { log, ctxArgs } = Service.prototype.logCtx(args, this.boot);
    const services = Injectables.services();
    if (!services || !Object.keys(services).length)
      throw new InternalError(`No services registered for shutdown`);
    for (const [key, service] of Object.entries(services)) {
      const ctor = service as Constructor<Service>;
      // The filter must run before `Injectables.get` so a filtered-out service is
      // never constructed. A filter failure aborts boot instead of silently
      // skipping (fail closed) and a skipped dependency is not swallowed: a
      // dependent service that still needs it fails loudly in its own boot.
      if (filter) {
        let allowed: boolean;
        try {
          allowed = await filter(ctor, key);
        } catch (e: unknown) {
          throw new InternalError(
            `Failed to evaluate boot filter for ${ctor.name} (key: ${key}): ${
              e instanceof Error ? e.message : String(e)
            }`
          );
        }
        if (!allowed) {
          log.verbose(
            `Skipping ${ctor.name} service (boot filter rejected; key: ${key})`
          );
          continue;
        }
      }
      try {
        log.verbose(`Booting ${service.name} service...`);
        const s = Injectables.get<Service>(ctor);
        if (!s)
          throw new InternalError(`Failed to resolve injectable for ${key}`);
        if (s instanceof ClientBasedService) {
          log.verbose(`Initializing ${service.name} service...`);
          await s.boot(...ctxArgs);
        }
        Service.bootedServices.add(ctor);
      } catch (e: unknown) {
        throw new InternalError(`Failed to boot ${service.name} service:${e}`);
      }
    }
  }

  static async shutdown<C extends Context<any> = any>(
    ...args: MaybeContextualArg<C, [ServiceBootFilter] | []>
  ): Promise<void> {
    const filter =
      typeof args[0] === "function"
        ? (args.shift() as ServiceBootFilter)
        : undefined;

    let ctx = args.pop();
    if (typeof ctx !== "undefined" && !(ctx instanceof Context)) {
      args.push(ctx);
      ctx = undefined;
    }

    const flags = await Service.prototype.flags(
      PersistenceKeys.SHUTDOWN,
      {},
      ...args
    );
    ctx = ctx
      ? (new Context(ctx).accumulate({
          ...flags,
          parentContext: ctx,
        }) as any)
      : (new Context().accumulate(flags) as any);

    args = [...args, ctx];

    const { log, ctxArgs } = Service.prototype.logCtx(args, this.shutdown);
    const services = Injectables.services();
    if (!services || !Object.keys(services).length)
      throw new InternalError(`No services registered for shutdown`);
    for (const [key, service] of Object.entries(services).reverse()) {
      const ctor = service as Constructor<Service>;
      // Shutdown symmetry: only visit services that were booted when a filtered
      // boot already narrowed the set, and honor an explicit shutdown filter.
      if (
        Service.bootedServices.size > 0 &&
        !Service.bootedServices.has(ctor)
      ) {
        log.verbose(`Skipping ${ctor.name} shutdown (service was not booted)`);
        continue;
      }
      if (filter) {
        let allowed: boolean;
        try {
          allowed = await filter(ctor, key);
        } catch (e: unknown) {
          throw new InternalError(
            `Failed to evaluate shutdown filter for ${ctor.name} (key: ${key}): ${
              e instanceof Error ? e.message : String(e)
            }`
          );
        }
        if (!allowed) {
          log.verbose(
            `Skipping ${ctor.name} shutdown (shutdown filter rejected; key: ${key})`
          );
          continue;
        }
      }
      try {
        log.verbose(`Shutting down ${service.name} service...`);
        const s = Injectables.get<Service>(ctor);
        if (!s)
          throw new InternalError(`Failed to resolve injectable for ${key}`);
        if (s instanceof ClientBasedService) {
          log.verbose(`Gracefully shutting down ${service.name} service...`);
          try {
            await s.shutdown(...ctxArgs);
          } catch (e: unknown) {
            log.error(
              `Failed to gracefully shutdown ${service.name} service`,
              e as Error
            );
          }
        }
      } catch (e: unknown) {
        throw new InternalError(`Failed to Shutdown services ${key}: ${e}`);
      }
    }
    Service.bootedServices.clear();
  }
}

/**
 * @description Base service whose lifecycle is tied to a managed client connection.
 * @summary Base service whose lifecycle is tied to a managed client connection.
 */
export abstract class ClientBasedService<
  CLIENT,
  CONF,
  C extends Context<any> = any,
> extends Service<C> {
  protected _client?: CLIENT;

  protected _config?: CONF;

  protected constructor() {
    super();
  }

  @final()
  async boot(...args: MaybeContextualArg<C>) {
    const { config, client } = await this.initialize(
      ...(args as [...any[], C])
    );
    this._config = config;
    this._client = client;
    const { log } = (
      await this.logCtx(args, PersistenceKeys.INITIALIZATION, true)
    ).for(this.boot);
    log.verbose(`${this.toString()} initialized...`);
  }

  abstract initialize(...args: ContextualArgs<C>): Promise<{
    config: CONF;
    client: CLIENT;
  }>;

  @final()
  protected get config(): CONF {
    if (!this._config) throw new InternalError(`Config not initialized`);
    return this._config;
  }

  @final()
  get client(): CLIENT {
    if (!this._client) throw new InternalError(`Client not initialized`);
    return this._client;
  }

  async shutdown(...args: MaybeContextualArg<C>): Promise<void> {
    const { log } = await this.logCtx(args, this.shutdown, true);
    log.info(`Shutting down...`);
  }
}
