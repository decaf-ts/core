import { Model } from "@decaf-ts/decorator-validation";
import { sequenceName as getSequenceName } from "../model/introspection";
import {
  SequenceOptions,
  SequenceOptionsType,
} from "../interfaces/SequenceOptions";
import { UnsupportedError } from "./errors";
import { Constructor } from "@decaf-ts/decoration";
import {
  ConflictError,
  InternalError,
  NotFoundError,
  OperationKeys,
} from "@decaf-ts/db-decorators";
import {
  ContextualizedArgs,
  ContextualLoggedClass,
  MaybeContextualArg,
  MethodOrOperation,
} from "../utils/ContextualLoggedClass";
import { Adapter } from "./Adapter";
import { Repo, Repository } from "../repository/Repository";
import { SequenceModel } from "../model/SequenceModel";
import { Serial, UUID } from "./generators";
import { Context } from "./Context";
import { MultiLock } from "@decaf-ts/transactional-decorators";
import type { ContextOf, FlagsOf } from "./types";

/**
 * @description Abstract base class for sequence generation
 * @summary Provides a framework for generating sequential values (like primary keys) in the persistence layer.
 * Implementations of this class handle the specifics of how sequences are stored and incremented in different
 * database systems.
 * @param {SequenceOptions} options - Configuration options for the sequence generator
 * @class Sequence
 * @example
 * ```typescript
 * // Example implementation for a specific database
 * class PostgresSequence extends Sequence {
 *   constructor(options: SequenceOptions) {
 *     super(options);
 *   }
 *
 *   async next(): Promise<number> {
 *     // Implementation to get next value from PostgreSQL sequence
 *     const result = await this.options.executor.raw(`SELECT nextval('${this.options.name}')`);
 *     return parseInt(result.rows[0].nextval);
 *   }
 *
 *   async current(): Promise<number> {
 *     // Implementation to get current value from PostgreSQL sequence
 *     const result = await this.options.executor.raw(`SELECT currval('${this.options.name}')`);
 *     return parseInt(result.rows[0].currval);
 *   }
 *
 *   async range(count: number): Promise<number[]> {
 *     // Implementation to get a range of values
 *     const values: number[] = [];
 *     for (let i = 0; i < count; i++) {
 *       values.push(await this.next());
 *     }
 *     return values;
 *   }
 * }
 *
 * // Usage
 * const sequence = new PostgresSequence({
 *   name: 'user_id_seq',
 *   executor: dbExecutor
 * });
 *
 * const nextId = await sequence.next();
 * ```
 */
export class Sequence<
  A extends Adapter<any, any, any, any> = Adapter<any, any, any, any>,
> extends ContextualLoggedClass<any> {
  protected repo: Repo<SequenceModel>;
  protected static readonly lock = new MultiLock();

  /**
   * @description Creates a new sequence instance
   * @summary Protected constructor that initializes the sequence with the provided options
   */
  constructor(
    protected readonly options: SequenceOptions,
    protected readonly adapter: A,
    overrides: Partial<FlagsOf<A>> = {}
  ) {
    super();
    this.repo = Repository.forModel(SequenceModel, adapter.alias).override(
      overrides
    );
  }

  /**
   * @description Retrieves the current value of the sequence
   * @summary Gets the current value of the sequence from storage. If the sequence
   * doesn't exist yet, it returns the configured starting value.
   * @return A promise that resolves to the current sequence value
   */
  async current(
    ...args: MaybeContextualArg<any>
  ): Promise<string | number | bigint> {
    const { log, ctx } = await this.logCtx(args, OperationKeys.READ, true);
    const { name, startWith } = this.options;
    try {
      const sequence: SequenceModel = await this.repo.read(name as string, ctx);
      return this.parse(sequence.current as string | number);
    } catch (e: any) {
      if (e instanceof NotFoundError) {
        log.debug(
          `Sequence.current missing ${name}, returning startWith=${startWith}`
        );
        if (typeof startWith === "undefined")
          throw new InternalError(
            "Starting value is not defined for a non existing sequence"
          );
        try {
          return this.parse(startWith);
        } catch (e: any) {
          throw new InternalError(
            `Failed to parse initial value for sequence ${startWith}: ${e}`
          );
        }
      }
      throw new InternalError(
        `Failed to retrieve current value for sequence ${name}: ${e}`
      );
    }
  }

  /**
   * @description Increments the sequence value
   * @summary Increases the current sequence value by the specified amount and persists
   * the new value to storage. This method handles both numeric and BigInt sequence types.
   * @param {string | number | bigint} current - The current value of the sequence
   * @param {number} [count] - Optional amount to increment by, defaults to the sequence's incrementBy value
   * @return A promise that resolves to the new sequence value after incrementing
   */
  protected async increment(
    count: number | undefined,
    context: Context<any>
  ): Promise<string | number | bigint> {
    const { log, ctx } = this.adapter["logCtx"]([context], this.increment);
    const { type, incrementBy, name } = this.options;
    if (!name) throw new InternalError("Sequence name is required");

    return Sequence.lock.execute(async () => {
      const toIncrementBy = count || incrementBy;
      if (toIncrementBy % incrementBy !== 0)
        throw new InternalError(
          `Value to increment does not consider the incrementBy setting: ${incrementBy}`
        );
      const typeName =
        typeof type === "function" && (type as any)?.name
          ? (type as any).name
          : type;
      const currentValue = await this.current(ctx);

      const performUpsert = async (
        next: string | number | bigint
      ): Promise<SequenceModel> => {
        try {
          return await this.repo.update(
            new SequenceModel({ id: name, current: next }),
            ctx
          );
        } catch (e: any) {
          if (e instanceof NotFoundError) {
            log.debug(
              `Sequence create ${name} current=${currentValue as any} next=${next as any}`
            );
            return this.repo.create(
              new SequenceModel({ id: name, current: next }),
              ctx
            );
          }
          throw e;
        }
      };

      const incrementSerial = async (
        base: string | number | bigint
      ): Promise<string | number | bigint> => {
        switch (typeName) {
          case Number.name:
            return (this.parse(base) as number) + toIncrementBy;
          case BigInt.name:
            return (this.parse(base) as bigint) + BigInt(toIncrementBy);
          case String.name:
            return this.parse(base);
          case "serial":
            return await Promise.resolve(
              Serial.instance.generate(base as string)
            );
          default:
            throw new InternalError("Should never happen");
        }
      };

      if (typeName === "uuid") {
        while (true) {
          const next = await Promise.resolve(
            UUID.instance.generate(currentValue as string)
          );
          try {
            const result = await performUpsert(next);
            log.debug(
              `Sequence uuid increment ${name} current=${currentValue as any} next=${next as any}`
            );
            return result.current as string | number | bigint;
          } catch (e: unknown) {
            if (e instanceof ConflictError) continue;
            throw e;
          }
        }
      }

      const next = await incrementSerial(currentValue);
      const seq = await performUpsert(next);
      log.debug(
        `Sequence.increment ${name} current=${currentValue as any} next=${next as any}`
      );
      return seq.current as string | number | bigint;
    }, name);
  }

  /**
   * @description Gets the next value in the sequence
   * @summary Retrieves the current value of the sequence and increments it by the
   * configured increment amount. This is the main method used to get a new sequential value.
   * @return A promise that resolves to the next value in the sequence
   */
  async next(
    ...argz: MaybeContextualArg<any>
  ): Promise<number | string | bigint> {
    const { ctx } = (await this.logCtx(argz, OperationKeys.UPDATE, true)).for(
      this.next
    );
    return this.increment(undefined, ctx);
  }

  /**
   * @description Generates a range of sequential values
   * @summary Retrieves a specified number of sequential values from the sequence.
   * This is useful when you need to allocate multiple IDs at once.
   * The method increments the sequence by the total amount needed and returns all values in the range.
   * @param {number} count - The number of sequential values to generate
   * @return A promise that resolves to an array of sequential values
   */
  async range(
    count: number,
    ...argz: MaybeContextualArg<any>
  ): Promise<(number | string | bigint)[]> {
    const { ctx, log } = (
      await this.logCtx(argz, OperationKeys.UPDATE, true)
    ).for(this.range);

    if (this.options.type === "uuid" || this.options.type === "serial")
      throw new UnsupportedError( // TODO just generate valid uuids/serials
        `type ${this.options.type} is currently not suppported for this adapter`
      );

    const typeName =
      typeof this.options.type === "function" &&
      (this.options.type as any)?.name
        ? (this.options.type as any).name
        : this.options.type;

    const incrementBy = this.parse(
      this.options.incrementBy as number
    ) as number;
    const next: string | number | bigint = await this.increment(
      (this.parse(count) as number) * incrementBy,
      ctx
    );
    let range: (number | string | bigint)[] = [];
    for (let i: number = 0; i <= count - 1; i++) {
      range.push((next as number) - incrementBy * (this.parse(i) as number));
    }

    range = range.reverse();

    if (range[range.length - 1] !== next && typeName !== "String")
      throw new InternalError("Miscalculation of range");

    log.debug(`Calculated range: ${range.join(", ")}`);

    return range;
  }

  /**
   * @description Ensures the sequence exists and is at least a given value
   * @summary Upserts the sequence record to the provided value when missing, and optionally only when the
   * provided value is greater than the persisted one. This is used by decorators that want to "seed" a
   * sequence based on an existing model value (for example when overriding/bootstrapping sequences).
   */
  async ensureAtLeast(
    value: string | number | bigint,
    ...argz: MaybeContextualArg<any>
  ): Promise<string | number | bigint> {
    const { ctx } = (await this.logCtx(argz, OperationKeys.UPDATE, true)).for(
      this.ensureAtLeast
    );
    const { name } = this.options;
    if (!name) throw new InternalError("Sequence name is required");

    const desired = this.parse(value);

    const greaterThan = (
      a: string | number | bigint,
      b: string | number | bigint
    ): boolean => {
      if (typeof a === "bigint" || typeof b === "bigint") {
        return BigInt(a as any) > BigInt(b as any);
      }
      if (typeof a === "number" || typeof b === "number") {
        return Number(a) > Number(b);
      }
      return String(a) > String(b);
    };

    return Sequence.lock.execute(async () => {
      const readExisting = async (): Promise<SequenceModel | undefined> => {
        try {
          return await this.repo.read(name, ctx);
        } catch (e: any) {
          if (e instanceof NotFoundError) return undefined;
          throw e;
        }
      };

      while (true) {
        try {
          const existing = await readExisting();
          if (!existing) {
            // Always create the sequence when missing, even if desired <= startWith.
            await this.repo.create(
              new SequenceModel({ id: name, current: desired }),
              ctx
            );
            return desired;
          }

          const current = this.parse(existing.current as any);
          if (!greaterThan(desired, current)) return current;

          await this.repo.update(
            new SequenceModel({ id: name, current: desired }),
            ctx
          );
          return desired;
        } catch (e: unknown) {
          if (e instanceof ConflictError) continue;
          throw e;
        }
      }
    }, name);
  }

  protected parse(value: string | number | bigint): string | number | bigint {
    return Sequence.parseValue(this.options.type, value);
  }

  protected override logCtx<
    ARGS extends any[] = any[],
    METHOD extends MethodOrOperation = MethodOrOperation,
  >(
    args: MaybeContextualArg<ContextOf<typeof this.adapter>, ARGS>,
    operation: METHOD
  ): ContextualizedArgs<
    ContextOf<typeof this.adapter>,
    ARGS,
    METHOD extends string ? true : false
  >;
  protected override logCtx<
    ARGS extends any[] = any[],
    METHOD extends MethodOrOperation = MethodOrOperation,
  >(
    args: MaybeContextualArg<ContextOf<typeof this.adapter>, ARGS>,
    operation: METHOD,
    allowCreate: false
  ): ContextualizedArgs<
    ContextOf<typeof this.adapter>,
    ARGS,
    METHOD extends string ? true : false
  >;
  protected override logCtx<
    ARGS extends any[] = any[],
    METHOD extends MethodOrOperation = MethodOrOperation,
  >(
    args: MaybeContextualArg<ContextOf<typeof this.adapter>, ARGS>,
    operation: METHOD,
    allowCreate: true
  ): Promise<
    ContextualizedArgs<
      ContextOf<typeof this.adapter>,
      ARGS,
      METHOD extends string ? true : false
    >
  >;
  protected override logCtx<
    ARGS extends any[] = any[],
    METHOD extends MethodOrOperation = MethodOrOperation,
  >(
    args: MaybeContextualArg<ContextOf<typeof this.adapter>, ARGS>,
    operation: METHOD,
    allowCreate: boolean = false
  ):
    | Promise<
        ContextualizedArgs<
          ContextOf<typeof this.adapter>,
          ARGS,
          METHOD extends string ? true : false
        >
      >
    | ContextualizedArgs<
        ContextOf<typeof this.adapter>,
        ARGS,
        METHOD extends string ? true : false
      > {
    const ctx = this.adapter["logCtx"](
      [SequenceModel, ...args] as any,
      operation,
      allowCreate as any
    ) as
      | ContextualizedArgs<
          ContextOf<A>,
          ARGS,
          METHOD extends string ? true : false
        >
      | Promise<
          ContextualizedArgs<
            ContextOf<A>,
            ARGS,
            METHOD extends string ? true : false
          >
        >;
    function squashArgs(ctx: ContextualizedArgs<ContextOf<A>>) {
      ctx.ctxArgs.shift(); // removes added model to args
      return ctx as any;
    }

    if (!(ctx instanceof Promise)) return squashArgs(ctx);
    return ctx.then(squashArgs);
  }

  /**
   * @description Gets the primary key sequence name for a model
   * @summary Utility method that returns the standardized sequence name for a model's primary key
   * @template M - The model type
   * @param {M|Constructor<M>} model - The model instance or constructor
   * @return {string} The sequence name for the model's primary key
   */
  static pk<M extends Model>(model: M | Constructor<M>) {
    return getSequenceName(model, "pk");
  }

  /**
   * @description Parses a sequence value to the appropriate type
   * @summary Converts a sequence value to the specified type (Number or BigInt)
   * @param {"Number"|"BigInt"|undefined} type - The target type to convert to
   * @param {string|number|bigint} value - The value to convert
   * @return {string|number|bigint} The converted value
   */
  static parseValue(
    type: SequenceOptionsType,
    value: string | number | bigint
  ): string | number | bigint {
    const typeName =
      typeof type === "function" && (type as any)?.name
        ? (type as any).name
        : type;
    switch (typeName) {
      case Number.name || Number.name.toLowerCase():
        return typeof value === "string"
          ? parseInt(value)
          : typeof value === "number"
            ? value
            : BigInt(value);
      case BigInt.name || BigInt.name.toLowerCase():
        return BigInt(value);
      case String.name || String.name.toLowerCase():
        return value.toString();
      case undefined:
      case "uuid":
      case "serial":
        return value;
      default:
        throw new UnsupportedError(
          `Unsupported sequence type: ${type} for adapter ${this}`
        );
    }
  }
}

