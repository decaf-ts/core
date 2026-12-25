import {
  BulkCrudOperationKeys,
  DefaultRepositoryFlags,
  OperationKeys,
} from "@decaf-ts/db-decorators";
import { AdapterFlags, ContextFlags } from "./types";
import { PreparedStatementKeys } from "../query/constants";

/**
 * @description Persistence-related constant keys
 * @summary Enum containing string constants used throughout the persistence layer for metadata, relations, and other persistence-related operations
 * @enum {string}
 * @readonly
 * @memberOf module:core
 */
/**
 * @description Metadata key segment used for non-composite (single property) indexes
 * @summary Reserved variant key under which a property's plain `@index()` metadata is stored, allowing it to coexist with composite `@index(directions, compositions)` declarations on the same property
 * @const INDEX_SELF
 * @memberOf module:core
 */
export const INDEX_SELF = "__self__";

/**
 * @description Context flag key for the conditional update guard
 * @summary Key under which an update operation's context carries a {@link ConditionalUpdateGuard}. Adapters whose {@link Adapter.supportsConditionalUpdate} returns `true` read this flag and evaluate the guard against the authoritative stored record before persisting the update. When the guard returns `false`, the update is aborted with a `ConflictError` and no changes are written.
 * @const CONDITIONAL_UPDATE_GUARD
 * @memberOf module:core
 */
export const CONDITIONAL_UPDATE_GUARD = "conditionalUpdateGuard";

/**
 * @description Predicate evaluated against the stored record before a conditional update
 * @summary Callback passed through the update context under {@link CONDITIONAL_UPDATE_GUARD}. It receives the persisted record as it exists at the moment of the update, inside the adapter's atomic or locked section, and must return `true` to allow the write or `false` to reject it with a `ConflictError`.
 * @typedef {function(Record<string, any>): boolean} ConditionalUpdateGuard
 * @memberOf module:core
 */
export type ConditionalUpdateGuard = (
  stored: Record<string, any>
) => boolean;

export enum PersistenceKeys {
  PERSISTENCE = "persistence",
  /** @description Key for index metadata */
  INDEX = "index",

  /** @description Key for sequence metadata */
  SEQUENCE = "sequence",

  /** @description Key for unique constraint metadata */
  UNIQUE = "unique",

  /** @description Key for adapter metadata */
  ADAPTER = "adapter",

  /** @description Template for injectable adapter names */
  INJECTABLE = "decaf_{0}_adapter_for_{1}",

  SERVICE = "service",
  /** @description Key for table name metadata */
  TABLE = "table",

  /** @description Key for column name metadata */
  COLUMN = "column",

  /** @description Key for general metadata storage */
  METADATA = "__metadata",

  // Ownership
  /** @description Key for created-by ownership metadata */
  OWNERSHIP = "ownership",

  /** @description Key for created-by ownership metadata */
  CREATED_BY = `${OWNERSHIP}.created-by`,

  /** @description Key for updated-by ownership metadata */
  UPDATED_BY = `${OWNERSHIP}.updated-by`,

  // Relations

  /** @description Key for relations metadata storage */
  RELATIONS = "__relations",

  /** @description Key for relations metadata storage */
  RELATION = "relation",

  /** @description Key for one-to-one relation metadata */
  ONE_TO_ONE = `${RELATION}.one-to-one`,

  /** @description Key for one-to-many relation metadata */
  ONE_TO_MANY = `${RELATION}.one-to-many`,

  /** @description Key for many-to-one relation metadata */
  MANY_TO_ONE = `${RELATION}.many-to-one`,
  /** @description Key for many-to-one relation metadata */
  MANY_TO_MANY = `${RELATION}.many-to-many`,

  /** @description Key for populate metadata */
  POPULATE = "populate",
  /** @description Key for populate metadata */
  NO_VALIDATE = "no-validate",
  /** @description Key for migration classes */
  MIGRATION = "migration",

  STATEMENT = "statement",

  QUERY = "query",

  /** @description Action log grouping for value-based scans over a model's records (findOneBy/findBy/findByPaginate) */
  TABLE_SCAN = "table-scan",

  /** @description Action log grouping for dynamic dispatch to `@prepared()`/`@query()`-decorated repository methods */
  PREPARED_STATEMENT = "prepared-statement",

  UUID = "uuid",

  TAG_FOR_DELETION = "tag_for_deletion",

  INITIALIZATION = "initialization",
  SHUTDOWN = "shutdown",

  BY_KEY = "by-key",

  AUTH = "auth",

  /** @description Action log key for authorization/authentication failures - the inverse of {@link PersistenceKeys.AUTH} */
  FORBIDDEN = "forbidden",

  AUTH_ROLE = "auth-role",

  DECAF_ROUTE = "DecafRoute",

  THROTTLE = "throttle",

  PERSISTENT_VERSION = "persistent-version",

  DEFAULT_QUERY_ATTR = "default-query-attr",
}

export const DefaultContextFlags: ContextFlags<any> = Object.assign(
  {},
  {
    ignoreDevSafeGuards: false,
  }
) as ContextFlags<any>;

export const DefaultAdapterFlags: AdapterFlags = Object.assign(
  {},
  DefaultRepositoryFlags,
  {
    enforceUpdateValidation: true,
    allowRawStatements: true,
    forcePrepareSimpleQueries: false,
    forcePrepareComplexQueries: false,
    cacheForPopulate: {},
    preferFromCache: false,
    noEmit: false,
    noEmitSingle: false,
    noEmitBulk: false,
    breakOnSingleFailureInBulk: true,
    observeFullResult: true,
    paginateByBookmark: false,
    dryRun: false,
    afterQueryHandlers: false,
    maxConcurrentTransactions: -1,
  }
) as AdapterFlags;

export const TransactionOperationKeys: (
  | string
  | OperationKeys
  | BulkCrudOperationKeys
  | PersistenceKeys
  | PreparedStatementKeys
)[] = [
  OperationKeys.CREATE,
  OperationKeys.UPDATE,
  OperationKeys.DELETE,
  BulkCrudOperationKeys.CREATE_ALL,
  BulkCrudOperationKeys.UPDATE_ALL,
  BulkCrudOperationKeys.DELETE_ALL,
];

export const NonTransactionOperationKeys: (
  | string
  | OperationKeys
  | BulkCrudOperationKeys
  | PersistenceKeys
  | PreparedStatementKeys
)[] = [OperationKeys.READ, BulkCrudOperationKeys.READ_ALL];

export const SelectOperationKeys: (
  | string
  | OperationKeys
  | BulkCrudOperationKeys
  | PersistenceKeys
  | PreparedStatementKeys
)[] = [PersistenceKeys.STATEMENT, PreparedStatementKeys.FIND_ONE_BY];

export const MultipleSelectOperationKeys: (
  | string
  | OperationKeys
  | BulkCrudOperationKeys
  | PersistenceKeys
  | PreparedStatementKeys
)[] = [
  PersistenceKeys.QUERY,
  PreparedStatementKeys.PAGE_BY,
  PreparedStatementKeys.FIND_BY_PAGINATE,
  PreparedStatementKeys.LIST_BY,
  PreparedStatementKeys.FIND_BY,
  PreparedStatementKeys.FIND,
  PreparedStatementKeys.PAGE,
];

export const PaginationOperationKeys: (
  | string
  | OperationKeys
  | BulkCrudOperationKeys
  | PersistenceKeys
  | PreparedStatementKeys
)[] = [
  PreparedStatementKeys.PAGE_BY,
  PreparedStatementKeys.FIND_BY_PAGINATE,
  PreparedStatementKeys.PAGE,
];
