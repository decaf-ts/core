![Banner](./workdocs/assets/decaf-logo.svg)

# Decaf TS — Core Package

Decaf Core provides the foundational building blocks for the Decaf TypeScript ecosystem: strongly-typed models, repository pattern, pluggable persistence adapters, a composable query DSL, and pagination/observer utilities. With decorators and an injectable registry, it wires models to repositories and adapters so you can build data access that is framework-agnostic yet fully typed.

> Release docs refreshed on 2025-11-26. See [workdocs/reports/RELEASE_NOTES.md](./workdocs/reports/RELEASE_NOTES.md) for ticket summaries.

### Core Concepts

*   **`Repository`**: A class that implements the repository pattern, providing a consistent API for CRUD operations and querying.
*   **`Adapter`**: An abstract class that defines the interface for connecting to different database backends.
*   **`Statement`**: A query builder for creating complex database queries in a fluent, type-safe manner.
*   **`TaskEngine`**: A system for managing background jobs and asynchronous operations, including composite-step concurrency controls.
*   **`ModelService` and `PersistenceService`**: Base classes for creating services that encapsulate business logic and data access.
*   **Migrations**: A system for managing database schema changes over time.
*   **RAM Adapter**: An in-memory adapter for testing and development.

![Licence](https://img.shields.io/github/license/decaf-ts/core.svg?style=plastic)
![GitHub language count](https://img.shields.io/github/languages/count/decaf-ts/core?style=plastic)
![GitHub top language](https://img.shields.io/github/languages/top/decaf-ts/core?style=plastic)

[![Build & Test](https://github.com/decaf-ts/core/actions/workflows/jest-coverage.yaml/badge.svg?event=pull_request)](https://github.com/decaf-ts/core/actions/workflows/jest-coverage.yaml)
[![CodeQL](https://github.com/decaf-ts/core/actions/workflows/codeql-analysis.yml/badge.svg)](https://github.com/decaf-ts/core/actions/workflows/codeql-analysis.yml)[![Snyk Analysis](https://github.com/decaf-ts/core/actions/workflows/snyk-analysis.yaml/badge.svg)](https://github.com/decaf-ts/core/actions/workflows/snyk-analysis.yaml)
[![Release](https://github.com/decaf-ts/core/actions/workflows/release-on-merge-pr.yml/badge.svg?event=pull_request)](https://github.com/decaf-ts/core/actions/workflows/release-on-merge-pr.yml)

![Open Issues](https://img.shields.io/github/issues/decaf-ts/core.svg)
![Closed Issues](https://img.shields.io/github/issues-closed/decaf-ts/core.svg)
![Pull Requests](https://img.shields.io/github/issues-pr-closed/decaf-ts/core.svg)
![Maintained](https://img.shields.io/badge/Maintained%3F-yes-green.svg)

![Forks](https://img.shields.io/github/forks/decaf-ts/core.svg)
![Stars](https://img.shields.io/github/stars/decaf-ts/core.svg)
![Watchers](https://img.shields.io/github/watchers/decaf-ts/core.svg)

![Node Version](https://img.shields.io/badge/dynamic/json.svg?url=https%3A%2F%2Fraw.githubusercontent.com%2Fdecaf-ts%2Fcore%2Fmaster%2Fpackage.json&label=Node&query=$.engines.node&colorB=blue)
![NPM Version](https://img.shields.io/badge/dynamic/json.svg?url=https%3A%2F%2Fraw.githubusercontent.com%2Fdecaf-ts%2Fcore%2Fmaster%2Fpackage.json&label=NPM&query=$.engines.npm&colorB=purple)

Documentation [here](https://decaf-ts.github.io/core/), Test results [here](https://decaf-ts.github.io/core/workdocs/reports/html/test-report.html) and Coverage [here](https://decaf-ts.github.io/core/workdocs/reports/coverage/lcov-report/index.html)

Minimal size: 52.4 KB kb gzipped


# Core Package — Detailed Description

The Decaf Core package provides a cohesive set of primitives for building strongly-typed data-access layers and managing background tasks in TypeScript. It centers around:

- Models (from @decaf-ts/decorator-validation) enhanced with identity and persistence metadata.
- A Repository abstraction that encapsulates CRUD, querying, and observation.
- A powerful Task Engine for defining, scheduling, and executing background jobs with support for worker threads and composite-step concurrency controls.
- Adapters that bridge repositories to underlying storage (in-memory, HTTP, TypeORM, etc.).
- A fluent Query DSL (Statement/Condition) with pagination.
- Lightweight dependency injection utilities to auto-resolve repositories.

Below is an overview of the main modules and their public APIs exposed by core.

## 1. Repository Module
- **`Repository<M>`**
  - Constructor: `new Repository(adapter: Adapter, clazz: Constructor<M>, ...)`
  - CRUD: `create`, `read`, `update`, `delete`
  - Bulk ops: `createAll`, `readAll`, `updateAll`, `deleteAll`
  - Querying:
    - `select(...selectors?)`: Start a fluent query chain.
    - `query(condition?, orderBy?, order?, limit?, skip?)`: Execute a simple query.
    - **New High-Level Queries:** A set of methods, often used with the `@prepared` decorator, for common query patterns:
      - `find(value, order?)`: Searches default attributes of a model for partial matches (starts-with).
      - `findBy(key, value)`: Finds records by a specific attribute-value pair.
      - `findOneBy(key, value)`: Finds a single record or throws a `NotFoundError`.
      - `listBy(key, order)`: Lists all records ordered by a specific key.
      - `countOf(key?)`: Counts records, optionally for a specific attribute.
      - `maxOf(key)`, `minOf(key)`, `avgOf(key)`, `sumOf(key)`: Perform aggregate calculations.
      - `distinctOf(key)`: Retrieves distinct values for an attribute.
      - `groupOf(key)`: Groups records by a given attribute.
      - `existsOf(key)`: Resolves to `true` when at least one record defines the attribute, without materializing records.
      - `page(value, direction?, ref?)`: Paginates through records matching a default partial-match query.
      - `paginateBy(key, order, ref?)`: Paginates records ordered by a specific key.
  - Observation: `observe(observer, filter?)`, `unObserve(observer)`, `updateObservers(...)`, `refresh(...)`
  - **Statement Execution**:
    - `statement(name, ...args)`: Executes a custom method on the repository decorated with `@prepared`.
  - Repository registry helpers:
    - `static for(config, ...args)`: Proxy factory for building repositories with specific adapter config.
    - `static forModel(model, alias?, ...args)`: Returns a Repository instance for a model.
    - `static register(model, repoCtor, alias?)`: Registers a repository for a model.

- **Decorators (`repository/decorators`)**
  - `@repository(modelCtor, flavour?)`: Injects a repository instance or registers a repository class.
  - `@prepared()`: Marks a repository method as an executable "prepared statement", allowing it to be called via `repository.statement()`.

## 2. Task Engine Module
A robust system for managing background jobs.
- **`TaskEngine<A>`**: The core engine that polls for and executes tasks. Manages the task lifecycle, global runnable-task concurrency, composite-step concurrency, and worker threads.
- **`TaskService<A>`**: A high-level service providing a clean API for interacting with the `TaskEngine`. It's the recommended entry point for managing tasks.
  - `push(task, track?)`: Submits a new task for execution.
  - `schedule(task, track?).for(date)`: Schedules a task to run at a specific time.
  - `track(id)`: Returns a `TaskTracker` to monitor an existing task.
- **Models**:
  - `TaskModel`: Represents a task, its status (`PENDING`, `RUNNING`, `SUCCEEDED`, `FAILED`), input, and configuration (e.g., `maxAttempts`, `backoff`). Can be `ATOMIC` or `COMPOSITE`.
  - `TaskEventModel`: Logs status changes and progress for a task.
  - `TaskStepSpecModel`: Describes composite steps, including `classification`, `name`, `lock`, `dependsOn`, and `allowConcurrent` for opt-in parallel execution of compatible steps.
- **Builders**:
  - `TaskBuilder`: A fluent API for constructing atomic `TaskModel` instances.
  - `CompositeTaskBuilder`: A builder for creating multi-step (`COMPOSITE`) tasks.
  - `TaskStepSpecBuilder`: A fluent API for constructing composite step specs, including `setAllowConcurrent(false)` by default.
- **Handlers & Tracking**:
  - `ITaskHandler`: The interface to implement for defining the logic of a task. Handlers are registered with the `TaskHandlerRegistry`.
  - `TaskTracker`: An object returned when tracking a task, allowing you to await its completion and receive progress updates.
- **Worker Threads**: The engine can be configured to run tasks in Node.js `worker_threads`, providing true parallelism and non-blocking execution for CPU-intensive jobs. Configuration is done via the `workerPool` and `workerAdapter` properties in the `TaskEngineConfig`.

Composite-step concurrency is opt-in at the step level. `allowConcurrent` exists on `TaskStepSpecBuilder`, defaults to `false`, and only affects composite steps that share the same `lock`. The per-task `maxConcurrentCompositeSteps` limit defaults to `-1` and is separate from the engine-wide `concurrency` limit for runnable tasks. The engine also uses a shared task-context write lock so logs and results remain serialized while compatible steps run in parallel.

## 3. Persistence Module
- **`Adapter<N, Q, R, Ctx>`**: The bridge between a repository and the back-end storage.
  - Handles CRUD operations, raw queries, and model/record transformation (`prepare`/`revert`).
  - Manages different storage "flavours" (e.g., 'ram', 'fs', 'typeorm').
- **`Sequence`**: Provides identity/sequence generation.
- **`ObserverHandler`**: Manages observer notifications.

## 4. Query Module
- **`Statement<M>`**: A fluent DSL for building and executing queries.
  - Methods: `select`, `from`, `where`, `orderBy`, `groupBy`, `limit`, `offset`, `execute`, `paginate`.
  - Now includes enhanced logic to "squash" simple queries into efficient prepared statements.
- **`Condition<M>`**: A composable condition tree for building `where` clauses.
- **`Paginator<M>`**: An abstract pagination helper.
  - Now includes `serialize()` and `deserialize()` methods to easily pass pagination state.

## 5. Model & Identity Modules
- **`BaseModel`**: The base class all models extend from.
- Decorators like `@table`, `@pk`, `@column`, `@index`, and relation decorators (`@oneToOne`, `@oneToMany`, `@manyToOne`) are used to define persistence metadata.
- Includes updated logic for handling complex relations, including `oneToManyOnCreateUpdate` and initial support for `manyToMany`.

## 6. RAM & Filesystem Runtimes
- **`RamAdapter`**: An in-memory adapter, perfect for tests and quick prototyping.
- **`FilesystemAdapter`**: A `RamAdapter`-compatible adapter that persists data to the local filesystem, enabling data to survive process restarts. Ideal for local development and testing.


# How to Use

This guide provides detailed, real-life examples of how to use the main features of the `@decaf-ts/core` library.

## Repository and Adapter Interaction

The `Repository` and `Adapter` are the core of the persistence layer. The `Repository` provides a high-level API for your application to interact with, while the `Adapter` handles the specific implementation details of your chosen database.

### The `prepare` -> `action` -> `revert` Loop

This loop is the foundation of the persistence process. It ensures data is correctly transformed, validated, and persisted.

```mermaid
sequenceDiagram
    participant C as Client Code
    participant R as Repository
    participant V as Validators/Decorators
    participant A as Adapter
    participant DB as Database

    C->>+R: create(model)
    R->>R: 1. createPrefix(model)
    R->>+V: 2. Enforce DB Decorators (ON)
    V-->>-R:
    R->>+A: 3. prepare(model)
    A-->>-R: { record, id, transient }
    R->>+A: 4. create(table, id, record)
    A->>+DB: 5. Database Insert
    DB-->>-A: Result
    A-->>-R: record
    R->>+A: 6. revert(record)
    A-->>-R: model instance
    R->>R: 7. createSuffix(model)
    R->>+V: 8. Enforce DB Decorators (AFTER)
    V-->>-R:
    R-->>-C: created model
```

1.  **`createPrefix`**: The `Repository`'s `createPrefix` method is called. This is where you can add logic to be executed before the main `create` operation.
2.  **Decorators (ON)**: Any decorators configured to run `ON` the `CREATE` operation are executed. This is a good place for validation or data transformation.
3.  **`prepare`**: The `Adapter`'s `prepare` method is called to convert the model into a format suitable for the database. This includes separating transient properties.
4.  **`create`**: The `Adapter`'s `create` method is called to persist the data to the database.
5.  **Database Insert**: The `Adapter` communicates with the database to perform the insert operation.
6.  **`revert`**: The `Adapter`'s `revert` method is called to convert the database record back into a model instance.
7.  **`createSuffix`**: The `Repository`'s `createSuffix` method is called. This is where you can add logic to be executed after the main `create` operation.
8.  **Decorators (AFTER)**: Any decorators configured to run `AFTER` the `CREATE` operation are executed.

### FilesystemAdapter Setup

`FilesystemAdapter` (found under `core/src/fs`) extends `RamAdapter` but writes every dataset to disk so repositories survive restarts. You can swap it anywhere you would use `RamAdapter`.

**Configuration highlights**

- `rootDir`: Base directory where databases live. Each adapter alias becomes its own sub-folder.
- `jsonSpacing`: Optional pretty-print spacing for the JSON payloads (handy while debugging).
- `fs`: Custom `fs/promises` implementation — forward your own for tests or sandboxes.
- `onHydrated(info)`: Callback executed after a table is read from disk; great for metrics or warm-up logs.

**Directory layout**

- Records -> `{rootDir}/{alias}/{table}/{encodedPk}.json` storing `{ id, record }`.
- Indexes -> `{rootDir}/{alias}/{table}/indexes/{indexName}.json`, mirroring `@index` metadata so range/aggregate queries stay fast.

```typescript
import path from "node:path";
import { FilesystemAdapter, Repository } from "@decaf-ts/core";
import { User } from "./models/User";

const adapter = new FilesystemAdapter(
  {
    rootDir: path.join(process.cwd(), ".decaf-data"),
    jsonSpacing: 2,
    onHydrated: ({ table, records }) => {
      console.info(`Hydrated ${records} ${table} records from disk`);
    },
  },
  "local-fs"
);

const repo = new Repository(adapter, User);
await repo.create(new User({ id: "user-1", name: "Persistent" }));
const reloaded = await repo.read("user-1"); // survives process restarts

await adapter.shutdown(); // closes open file handles when the app exits
```

For tests, point `rootDir` at a temporary folder (see `tests/fs/__helpers__/tempFs.ts`) and clean it up after each suite.

## Core Decorators

The library provides a set of powerful decorators for defining models and their behavior.

*   `@table(name)`: Specifies the database table name for a model.
*   `@pk()`: Marks a property as the primary key.
*   `@column(name)`: Maps a property to a database column with a different name.
*   `@createdAt()`: Automatically sets the property to the current timestamp when a model is created.
*   `@updatedAt()`: Automatically sets the property to the current timestamp when a model is created or updated.
*   `@index()`: Creates a database index on a property.

```typescript
import { table, pk, column, createdAt, updatedAt, index } from '@decaf-ts/core';
import { model, Model } from '@decaf-ts/decorator-validation';

@table('users')
@model()
export class User extends Model {
  @pk()
  id: string;

  @column('user_name')
  @index()
  name: string;

  @createdAt()
  createdAt: Date;

  @updatedAt()
  updatedAt: Date;
}
```

## Complex Relations

You can model complex relationships between your classes using `@oneToOne`, `@oneToMany`, `@manyToOne`, and `@manyToMany`.

```typescript
import { table, pk, oneToOne, oneToMany, manyToOne } from '@decaf-ts/core';
import { model, Model } from '@decaf-ts/decorator-validation';
import { User } from './User';

@table('profiles')
@model()
export class Profile extends Model {
  @pk()
  id: string;

  bio: string;
}

@table('posts')
@model()
export class Post extends Model {
  @pk()
  id: string;

  title: string;

  @manyToOne(() => User)
  author: User;
}

@table('users')
@model()
export class User extends Model {
  @pk()
  id: string;

  @oneToOne(() => Profile)
  profile: Profile;

  @oneToMany(() => Post)
  posts: Post[];
}
```

### Null vs undefined on single-relation update

For `@oneToOne` and `@manyToOne`, an update distinguishes an explicit `null` from an omitted (`undefined`) relation:

*   `null` removes the relation. Core leaves `null` on the model so the adapter clears the foreign key, and does not cascade a delete of the old related row unless the relation is `@oneToOne` with both `cascade.update` and `cascade.delete` set to `Cascade.CASCADE`. `@manyToOne` never deletes the old related row on update.
*   `undefined` (the relation was omitted by a partial update) keeps the stored relation: core restores the value from the persisted model, writes it back so persistence does not drop it, and still runs the cascade update on the retained value when `cascade.update` is `Cascade.CASCADE`.
*   An explicit primary key or model instance behaves as before: cascade update runs only when `cascade.update` is `Cascade.CASCADE`.

Restoring an omitted relation needs the persisted model, which the repository loads when update validation/merge is enabled (the default). With both disabled, core cannot recover the stored value. An explicit `null` is persisted as-is, so an adapter or database that rejects `NULL` on a non-nullable foreign key surfaces its own error.

### Many-to-Many Relations

`@manyToMany` links two models through a junction table. It accepts the related model, `CascadeMetadata`, a `populate` flag, join-table options, and an optional foreign-key name, and defaults to `{ update: Cascade.CASCADE, delete: Cascade.NONE }`:

```typescript
import { table, pk, manyToMany, Cascade } from '@decaf-ts/core';
import { model, Model } from '@decaf-ts/decorator-validation';
import { Role } from './Role';

@table('users')
@model()
export class User extends Model {
  @pk()
  id: string;

  @manyToMany(() => Role, {
    update: Cascade.CASCADE,
    delete: Cascade.NONE,
  })
  roles: Role[];
}
```

*   **Create** persists any model-valued entries, inserts the junction rows, and seeds the populate cache for each linked entry. Primitive entries are treated as existing primary keys.
*   **Update** with `cascade.update = Cascade.CASCADE` (the default) syncs the junction table: additions are linked (model instances are persisted first), retained entries are left untouched, and entries removed from the relation have their junction rows deleted. Removed entries are also deleted from their own table only when `cascade.delete = Cascade.CASCADE`; with the default `Cascade.NONE` they are kept as standalone rows.
*   **Delete** with `cascade.delete = Cascade.NONE` (the default) removes the owner's junction rows but keeps the related models and their populate-cache entries. With `cascade.delete = Cascade.CASCADE` it also deletes the related models, removes their junction rows, and evicts them from the populate cache.

A bidirectional `@manyToMany` owns a separate junction table per side, and each side syncs only its own table.

### Null vs undefined on collection-relation update

For `@oneToMany` and `@manyToMany`, an explicit `null` and an empty array (`[]`) both mean "no links":

*   `null` and `[]` remove every link. With `cascade.delete = Cascade.CASCADE` the removed related rows are deleted; with `Cascade.NONE` they are retained.
*   `undefined` means the relation was omitted by a partial update. Core restores the stored value from the persisted model and writes it back, so persistence does not drop the relation. With both `mergeForUpdate` and `applyUpdateValidation` disabled the stored value cannot be recovered.
*   A `@manyToMany` update always removes the junction rows of entries removed from the relation, regardless of `cascade.delete`. Removed entries are also evicted from the populate cache; retained entries stay cached.

### Populate Cache and Relation Deletes

Resolving a relation with `populate` stores the related model in the operation's `cacheForPopulate` context cache, keyed by parent model name, relation property, and related primary key (see the exported `getPopulateKey`). Create and update operations seed this cache for the related models they carry, so later `populate` calls in the same context can resolve without another read. `populate` on a `read` deliberately bypasses this cache and reads through the repository.

Core keeps the cache coherent for parent-driven deletes, including the confirmed-deleted part of a failed bulk delete:

*   The `@oneToOne`, `@oneToMany`, and `@manyToOne` delete handlers evict the deleted child instead of re-caching it. Eviction is batched, so deleting many children copies the populate cache once rather than once per removed child.
*   The one-to-many delete handler removes all children with a single `deleteAll`. If that bulk delete fails part-way, it probes each requested id with a repository `read`: ids whose read throws `NotFoundError` are confirmed deleted and evicted in one batched pass, ids that still exist keep their cache entry, and the original delete error is rethrown. The one-to-one and many-to-one delete handlers remove a single id and evict that id directly, so they have no partial-batch case.
*   A cascade delete triggered by an update (`cascade.update` and `cascade.delete` both `Cascade.CASCADE`) evicts every removed child primary key after `deleteAll` completes. If `deleteAll` fails part-way, only the ids confirmed deleted (a repository read now throws `NotFoundError`) are evicted; ids that still exist keep their cache entry, and the delete error is still rethrown.
*   The `@manyToMany` update handler keeps retained entries in the populate cache, so a later same-context `populate` still resolves them from cache, and evicts every entry removed from the relation — whether or not `cascade.delete` also deletes the row.
*   A `@manyToMany` parent delete with `cascade.delete = Cascade.CASCADE` removes the related models with a single `deleteAll`, unlinks their junction rows, and evicts and stashes the deleted ids for the delete operation's own AFTER `populate`. Without cascade delete the related models and their cache entries are kept and only the junction rows are removed. If `deleteAll` fails part-way, each requested id is re-read; ids whose read now throws `NotFoundError` are confirmed deleted and have their junction rows and cache entries removed in one batched pass, ids that still exist keep their cache entry, and the original delete error is rethrown.
*   Children that are not deleted stay cached, and create/update seeding is unchanged.
*   The deleted model is restored into the cache only long enough for the delete operation's own AFTER `populate` to resolve, then evicted again and cleared from the stash in a `finally`, so eviction still runs when that AFTER `populate` throws (for example under `breakOnHandlerError=true`). A deleted child therefore never remains a valid populate hit after the operation completes.

Consumers that delete children directly, outside a parent update, can evict the corresponding entry with the exported helper:

```typescript
import { evictModelForPopulate } from '@decaf-ts/core';

// context: the current operation Context
// user: the parent model instance (or the parent model name, e.g. "User")
// "posts": the relation property
// postId: the primary key of the deleted child
await evictModelForPopulate(context, user, 'posts', postId);
```

`evictModelForPopulate(context, parentModelOrName, propertyKey, pkValue)` removes the canonical populate-cache key (and the legacy `${key}:cache` alias) and re-accumulates `cacheForPopulate` on the supplied context.

A direct child `delete`/`deleteAll` outside a parent update still cannot be invalidated generically, because `Repository.delete` only knows the child table and primary key, not the arbitrary reverse parent relation. In that case, call `evictModelForPopulate` with the known parent/relation, or read in a fresh context. Reads in a different context (for example, a new HTTP request) are unaffected because `populate` on `read` does not use `cacheForPopulate`.

Deleting a `@manyToMany` member through the child's own repository has the same limitation: the child delete cannot discover its owning parent's junction table or cache key. Use `evictModelForPopulate` with the known parent/relation as above, or read in a fresh context.

## Extending the Adapter

You can create your own persistence layer by extending the `Adapter` class.

```typescript
import { Adapter, Model, Constructor, PrimaryKeyType } from '@decaf-ts/core';

class MyCustomAdapter extends Adapter<any, any, any, any> {
  constructor() {
    super({}, 'my-custom-adapter');
  }

  async create<M extends Model>(
    clazz: Constructor<M>,
    id: PrimaryKeyType,
    model: Record<string, any>
  ): Promise<Record<string, any>> {
    console.log(`Creating in ${Model.tableName(clazz)} with id ${id}`);
    // Your database insert logic here
    return model;
  }

  // Implement other abstract methods: read, update, delete, raw
}
```

## Transactions (`@transactional`)

`@transactional()` wraps a `Repository` or `Service`/`ModelService` method so every persistence call it makes - including calls to other `@transactional()` methods - runs inside a single transaction boundary. Always import it from `@decaf-ts/core`, **not** from `@decaf-ts/transactional-decorators`: the base package's own `transactional()` factory re-registers its (no-op-for-this-purpose) decorator every time it is used, so importing it anywhere in your process will silently override `@decaf-ts/core`'s implementation.

```typescript
import { Repository, transactional } from '@decaf-ts/core';
import { User } from './models';

class UserRepository extends Repository<User, any> {
  @transactional()
  async createPair(first: User, second: User, ...args: any[]): Promise<[User, User]> {
    // both creates run inside the same transaction
    const created1 = await this.create(first, ...args);
    const created2 = await this.create(second, ...args);
    return [created1, created2];
  }

  @transactional()
  async createTriplet(a: User, b: User, c: User, ...args: any[]): Promise<User[]> {
    const pair = await this.createPair(a, b, ...args); // reuses the SAME transaction
    const third = await this.create(c, ...args);
    return [...pair, third];
  }
}
```

Key points:

*   **Always forward the trailing `...args`** between `@transactional()` methods (and into the `create`/`read`/`update`/`delete` calls you make from inside them). That trailing argument carries the `Context` that holds the active lock; drop it and a nested call will start its own, unrelated transaction.
*   **Nesting is free and automatic.** The first `@transactional()` call to run acquires the lock (`lock.begin()`); calls nested inside it detect the lock already on the `Context` and reuse it, only incrementing a depth counter. The transaction only commits (`lock.commit()`) when the outermost call returns successfully, no matter how many levels deep the nesting goes or how many operations each level performs.
*   **One error ends the whole transaction.** If any nested call throws, the transaction rolls back (`lock.rollback(err)`) exactly once and the error propagates - enclosing frames detect the lock is already done and don't roll back a second time.
*   **`Service`/`ModelService` methods follow the exact same contract** - you can mix `@transactional()` Repository and Service methods in the same call tree and they will share one lock.
*   **No configurable isolation level** is provided by the decorator itself; that's left to whatever the underlying adapter's native transaction mechanism supports. The default lock does support capping how many transactions can run concurrently - see below.

### Limiting concurrent transactions (`maxConcurrentTransactions`)

The default `ContextLock` (used by any adapter that doesn't override `transactionLock()`, e.g. `RamAdapter`) is gated by the `maxConcurrentTransactions` flag on `AdapterFlags`:

*   **`-1` (the default)** - no limit; `begin`/`commit`/`rollback` behave as a no-op, exactly like before this flag existed.
*   **`0`** - transactions are disabled outright; every `@transactional()` call immediately throws an `UnsupportedError`.
*   **any positive number `N`** - at most `N` transactions run concurrently on that adapter. A `@transactional()` call beyond the limit queues (via an internal counting semaphore) until one of the `N` in-flight transactions commits or rolls back, then proceeds in FIFO order.

Set it like any other flag, typically via `Repository.override(...)`:

```typescript
const repo = userRepository.override({ maxConcurrentTransactions: 1 });
// at most one @transactional() call through `repo` runs at a time;
// a second concurrent call waits until the first commits or rolls back
await Promise.all([
  repo.someTransactionalMethod(),
  repo.someTransactionalMethod(),
]);
```

The limit is shared by every `ContextLock` created for the same adapter instance (not per-call), so it caps total concurrent transactions against that adapter regardless of which repository or service triggered them.

### How adapters provide native transactions

An adapter with real transactional storage (e.g. a SQL database) overrides `transactionLock()` to return a `ContextLock` subclass that wraps its native `BEGIN`/`COMMIT`/`ROLLBACK` equivalent instead of relying on the default semaphore-gated implementation:

```typescript
import { Adapter, ContextLock } from '@decaf-ts/core';

class MyNativeLock extends ContextLock<MyAdapter> {
  override async begin(): Promise<void> {
    // open a dedicated connection/transaction handle on this.adapter
  }
  override async commit(): Promise<void> {
    // commit and release the handle
  }
  override async rollback(): Promise<void> {
    // roll back and release the handle
  }
}

class MyAdapter extends Adapter<any, any, any, any> {
  override transactionLock(...args: any[]): MyNativeLock {
    return new MyNativeLock(this, ...args);
  }
}
```

All the bookkeeping (reusing the lock across nested calls, tracking depth, deciding when to actually call `begin`/`commit`/`rollback`) is owned by the `@transactional()` proxy itself - your `ContextLock` subclass only needs to know how to start, end, and undo a transaction once. `@decaf-ts/for-typeorm`'s `TypeORMContextLock` is a complete real-world example of this pattern, backed by Postgres; see its "How to Use" guide for a worked example with real CRUD operations and concurrent transactions.

Note that overriding `begin`/`commit`/`rollback` without calling `super.*()` (as `TypeORMContextLock` does) opts out of the `maxConcurrentTransactions` semaphore entirely - native adapters typically have their own, more appropriate way to manage concurrency (connection pooling, native locks, isolation levels), so `for-typeorm`'s documentation explicitly calls out that the flag has no effect there.

## Services

The `ModelService` provides a convenient way to interact with your repositories.

```typescript
import { ModelService, Repository } from '@decaf-ts/core';
import { User } from './models';

class UserService extends ModelService<User, Repository<User, any>> {
  constructor() {
    super(User);
  }

  async findActiveUsers(): Promise<User[]> {
    return this.repository.select().where({ status: 'active' }).execute();
  }
}

const userService = new UserService();
const activeUsers = await userService.findActiveUsers();
```

## Task Engine

The `TaskEngine` is a powerful tool for managing background jobs, including composite-step concurrency controls.

### Creating a Task Handler

A `TaskHandler` defines the logic for a specific task.

```typescript
import { TaskHandler, TaskContext } from '@decaf-ts/core';

class MyTaskHandler implements TaskHandler<any, any> {
  async run(input: any, context: TaskContext): Promise<any> {
    console.log('Running my task with input:', input);
    await context.progress({ message: 'Step 1 complete' });
    // ... task logic
    return { result: 'success' };
  }
}
```

### Using the Task Engine

```typescript
import { TaskEngine, TaskModel, TaskHandlerRegistry } from '@decaf-ts/core';
import { MyTaskHandler } from './MyTaskHandler';

// 1. Register the handler
const registry = new TaskHandlerRegistry();
registry.register('my-task', new MyTaskHandler());

// 2. Create the task engine
const taskEngine = new TaskEngine({ adapter, registry });

// 3. Push a task
const task = new TaskModel({
  classification: 'my-task',
  input: { some: 'data' },
});
const { tracker } = await taskEngine.push(task, true);

// 4. Track the task's progress and result
tracker.on('progress', (payload) => {
  console.log('Task progress:', payload);
});

const result = await tracker.resolve();
console.log('Task result:', result);

// 5. Schedule a task
taskEngine.schedule(task).for(new Date(Date.now() + 5000)); // 5 seconds from now
```

### Worker Threads

The Task Engine can be configured to execute tasks in separate worker threads, enabling true parallelism.

```typescript
import { TaskEngine, TaskHandlerRegistry } from '@decaf-ts/core';
import path from 'path';

const taskEngine = new TaskEngine({
  adapter,
  registry,
  workerPool: {
    entry: path.resolve(__dirname, './worker-entry.ts'), // Path to your worker entry file
    size: 4, // Number of worker threads
  },
  workerAdapter: {
    adapterModule: '@decaf-ts/core/fs', // Module to load the adapter from
    adapterClass: 'FilesystemAdapter', // Adapter class name
    adapterArgs: [{ rootDir: './data' }, 'fs-worker'], // Arguments for the adapter constructor
  }
});

await taskEngine.start();
```

### Task Engine configuration reference

`TaskEngineConfig` exposes every knob used by the engine to claim, lease, and log tasks. The full set of options is:

| Option | Description |
| --- | --- |
| `adapter` | The persistence adapter where `TaskModel` rows live. When migrations run via the CLI this is a dedicated `RamAdapter`; never reuse an alias that is also a migration target. |
| `overrides` | Passed to `adapter.for(...)` when a task needs custom flags (for example to seed identity metadata). |
| `registry` | `TaskHandlerRegistry` wiring classification strings to handler instances. Only registered handlers can run. |
| `bus` | Optional `TaskEventBus` that receives progress/log/status events. |
| `workerId` | Uniquely identifies the worker claiming leases. Each engine (including CLI migrations) must use a different `workerId` so leases do not clash. |
| `concurrency` | Number of work units to execute in parallel (set to `1` when migration steps must stay sequential). |
| `maxConcurrentCompositeSteps` | Maximum number of composite steps that may run at once for a single composite task. Defaults to `-1`, which means no limit. |
| `leaseMs` | How long a running task can go without a heartbeat before it is re-queued. |
| `pollMsIdle` | Poll interval when the queue is empty. |
| `pollMsBusy` | Poll interval while tasks are running (shorter than `pollMsIdle`). |
| `logTailMax` | Maximum log entries kept in memory before flushing to the bus. |
| `streamBufferSize` | Byte size of the stream buffer used for large log payloads. |
| `maxLoggingBuffer` | Upper limit (in bytes) for buffered logs before older entries are pruned. |
| `loggingBufferTruncation` | Percentage of the buffer kept when `maxLoggingBuffer` is reached; the rest gets truncated. |
| `gracefulShutdownMsTimeout` | Time (ms) `TaskEngine.shutdown()` waits for in-flight workers before forcing a stop. |
| `autoShutdown` | Optional backoff configuration (`enabled`, `backoffStepMs`, `maxIdleDelayMs`) that gradually raises `pollMsIdle` until the engine stops once the queue drains. |

`TaskContext` enriches every handler callback with helpers such as:

- `progress(payload)`: emit structured progress updates (`TaskEventType.PROGRESS`).
- `pipe(...log)` and `flush()`: buffer logs that eventually feed into `TaskEventType.LOG`.
- `heartbeat()`: extend the lease before it expires (used in long-running handlers).
- `scheduleCompositeSteps(...)`: dynamically insert extra steps when building migration tasks.
- `stepWriteLock`: a shared lock used by composite steps to serialize writes to the task context, so logs and results stay consistent even when compatible steps run concurrently.

Composite-step concurrency is opt-in and step-scoped. `allowConcurrent` lives on `TaskStepSpecBuilder`, defaults to `false`, and only affects composite steps that share the same `lock`. The per-task `maxConcurrentCompositeSteps` limit defaults to `-1` and is independent from the engine-wide `concurrency` limit for runnable tasks.

### Task Engine migration guardrails

When migrations run through a TaskService-backed engine the adapter alias must be dedicated to the migration queue (e.g., `decaf-cli-task-engine`). `MigrationService.migrateAdapters` enforces this by comparing every adapter alias/flavour and rejecting any run that would reuse the task engine alias as a migration target. Keeping the task queue isolated prevents lease metadata from colliding with schema updates.

Tune the knobs above with migrations in mind:
- Keep `concurrency` at `1` so versions apply sequentially.
- Increase `leaseMs` slightly above your longest expected step so long-running migrations do not get re-claimed prematurely.
- Use `pollMsIdle`/`pollMsBusy` to control how aggressively the engine polls when the queue is empty or busy; CLI runners typically lower `pollMsBusy`.
- `logTailMax`, `streamBufferSize`, `maxLoggingBuffer`, and `loggingBufferTruncation` keep migration logs bounded; the CLI attaches a `TaskEventBus` so progress/state logs flush before shutdown.
- `autoShutdown` gradually raises `pollMsIdle` so CLI runners stop after every tracked task completes.

### Task Engine task-mode and TaskService

Migration orchestration often runs inside `TaskService`. Typical setup:

1. Create a dedicated `Adapter`, e.g. `new RamAdapter({}, "decaf-cli-task-engine")`, and boot it before starting the `TaskService`.
2. `await new TaskService().boot({ adapter: taskEngineAdapter })` to power the `TaskHandlerRegistry` and `TaskTracker`.
3. Pass the `TaskService` instance into `MigrationService.migrateAdapters(..., { taskMode: true, taskService })`.

`TaskService.boot` mirrors `TaskEngineConfig`: you can also supply `registry`, `bus`, or custom `overrides`, and the service builds the engine, event bus, and tracker registry. The CLI attaches a migration-only `TaskHandlerRegistry` so the worker never executes unrelated handlers.

The CLI already follows this pattern and explicitly prevents the task engine adapter alias from appearing inside the migrating aliases, which keeps persistence targets isolated. When `taskMode` is true, every migration version produces a `CompositeTask`; use `migration.track()` or `taskService.track(id)` to attach listeners so progress/status events flow through the command logger.

`TaskService.track(id)` wires the CLI logger to the matching `TaskTracker` so status/progress logs stream through your console before `TaskTracker.wait()` resolves. If a migration task fails, call `MigrationService.retry(taskId)`—it uses repository overrides to reset `status` to `PENDING`, clear `error`/lease metadata, and re-queue the work—then `taskService.track(id)` again so the TaskEngine reclaims it.

Composite tasks are ordered by the sequence you pass to `CompositeTaskBuilder` or by using the `dependsOn`/`dependencies` array. Each step has a `classification` (matching a handler), an optional `name`, and `lock`/`dependsOn` metadata (`TaskStepSpecModel`). Use `TaskStepSpecBuilder.setAllowConcurrent(true)` to let compatible steps that share the same lock value run together; the default remains `false`. The engine still serializes context writes through the shared task-context lock so logs and results are persisted safely. Dependencies support either `<taskId>` or `<taskId>:<stepRef>` shorthand so you can mix tasks and steps as prerequisites.

Task attempts are bounded by `maxAttempts` and `backoff` (configured via builders). The engine records each attempt and automatically escalates to `WAITING_RETRY`/`RUNNING` states; if a task exhausts retries, the service surfaces the final error via `TaskTracker.wait()` so your migration command can decide between retrying or aborting.

## Migration System

`MigrationService` is the canonical upgrade runner. Use `MigrationService.migrateAdapters(adapters, config)` or `DecafCoreModule.migrate(config)` once your persistence layer is booted, but remember that live verification expects each migration to add a required column/property and backfill existing records before moving to the next version.

### Migration configuration reference

`MigrationService` speaks the `MigrationConfig` / `PersistenceMigrationConfig` language:

- `persistMigrationSteps`: keep track of every migration run (defaults to `true`).
- `persistenceFlavour`: restricts the execution plan to a single adapter flavour alias.
- `targetVersion`: semver/string goal for this run (CLI defaults to `package.json.version`).
- `taskMode`: when `true`, migrations are executed through the TaskService as `CompositeTask`s built per version. When `false`, `executeMigration` runs each migration inline.
- `includeGenericInTaskMode`: set this to `true` to include generic migrations in multi-adapter task runs; it defaults to `false` for those runs and to `true` otherwise. An explicit value is forwarded to every selected adapter execution.
- `retrieveLastVersion` / `setCurrentVersion`: asynchronous handlers so each migration scope can persist its own migration head. `retrieveLastVersion` is called prior to building the execution plan; `setCurrentVersion` runs after every successfully completed version (per task in task mode, once at the end in normal mode). When no `persistenceFlavour` is configured, handlers still run and receive `undefined` for the adapter argument.
- `taskService`: required when `taskMode` is enabled; the CLI boots a `TaskService` backed by a dedicated `RamAdapter` (`decaf-cli-task-engine`).
- `versioning`: override the default npm-semver comparator (`MigrationVersioning`) if you deploy a non-semver scheme.
- `handlers`: per-flavour overrides (typically wired via the CLI defaults) for `retrieveLastVersion`/`setCurrentVersion` if you need special persistence beyond the default adapter cache.
- `dryRun`: compatibility flag that is parsed but does not alter runtime behaviour anymore; the migrations still execute against your database.

Example handlers:

```ts
handlers: {
  nano: {
    async retrieveLastVersion(adapter) {
      return (await new VersionRepo(adapter).read("nano"))?.version;
    },
    async setCurrentVersion(version, adapter) {
      await new VersionRepo(adapter).upsert("nano", { version });
    },
  },
}
```

### Version gating and lifecycle progression

`MigrationService` consults `retrieveLastVersion` before building the execution plan so it always knows the persisted `currentVersion`. Only migrations whose normalized versions fall strictly greater than that value and less than or equal to the `targetVersion` (CLI `--to`) are scheduled, ensuring each run advances the system lifecycle. After every version completes successfully, `setCurrentVersion` records the new head so subsequent boots skip already applied hops; when the stored version already matches the target, the filtering logic yields an empty plan and the migration run is a no-op.

Use `MigrationService.migrateAdapters([nanoAdapter, typeormAdapter], config)` with `taskMode: true` and the appropriate handlers to queue each version with the TaskService, then call `migration.track()` to wait on each version.

### `@migration` metadata and precedence control

Each migration class must be decorated with `@migration(...)`. The decorator accepts multiple overloads, but all forms populate the metadata that `MigrationService.sort()` uses to build a deterministic plan:

```ts
@migration("1.1.0-add-isActive", {
  precedence: "1.1.0",
  flavour: "nano",
  rules: [
    async (_, adapter) => Boolean(await adapter.exists("user")),
  ],
})
export class AddIsActiveMigration implements Migration<any, NanoAdapter> { ... }
```

- `reference`: required string used for logging, dependency hints, and version normalization (typically the semver value).
- `precedence`: optional hint that can be a `Migration` constructor, string token, or object referencing another migration. `MigrationService.extractPrecedenceTokens` reads it to break ties when migrations share the same version and flavour; use it to force ordering between otherwise identical migrations.
- `flavour`: optional adapter flavour alias (e.g., `"nano"`, `"type-orm"`). Migrations are only considered when `targetFlavour` matches or (when `includeGeneric` is `true`) when a generic migration declares `DefaultFlavour`.
- `rules`: optional array of async predicates `(qr, adapter, ctx)` that gate whether the migration should run. If any rule returns `false`, the migration is skipped.

`MigrationService.sort()` first compares normalized versions (`normalize()` via `MigrationVersioning`), then uses `compareByPrecedence`, and finally falls back to flavour/reference lexicographic ordering. If two migrations share version/flavour and have conflicting precedence, an explicit `InternalError` is thrown so you can clarify the ordering.

### Version tracking, task mode, and resume semantics

`MigrationService` starts by calling `retrieveLastVersion` (when provided) to determine the persisted `currentVersion`. It builds an execution plan by filtering all decorated migrations whose normalized versions fall strictly greater than `currentVersion` and less than or equal to `targetVersion`. If no `persistenceFlavour` is configured, the handler still runs, but it receives `undefined` for the adapter argument so adapterless migration flows can manage their own version tracking.

In **normal mode**, `migrateNormally` executes each migration with `executeMigration`. After the last migration succeeds, `setCurrentVersion` is invoked once with the last version so the next boot knows where to resume.

In **task mode**, `migrateViaTasks` uses `MigrationTaskBuilder` (a `CompositeTaskBuilder` wrapper) to queue one `TaskModel` per version. Each queued task depends on the previous one (the CLI attaches the dependency chain automatically), and `MigrationService.track()` waits for the `TaskTracker` of each version to finish. Immediately after each task resolves, `track()` calls `setCurrentVersion` for that version (using `this.queuedTaskChain` to map task IDs to versions). This per-version update ensures that, after a crash, re-running the CLI will call `retrieveLastVersion` and resume at the correct position.

By design `setCurrentVersion` executes only after a version completely finishes: inline (`taskMode: false`) runs update at the end of the migration batch, and task mode updates after every `CompositeTask`. That means the recorded `currentVersion` always equals the last fully successful hop, so `retrieveLastVersion` can skip already applied versions and start at the next semantic bump. If a version fails mid-task, the version does not advance, and rerunning `MigrationService.retry()` or re-launching the CLI will re-queue the failed version before moving on.

If a task fails or is canceled, call `MigrationService.retry(taskId)`:

1. `retry` checks for explicit IDs, pending context IDs (`Context.pending(PersistenceKeys.MIGRATION)`), or the queued chain.
2. It queries the TaskRepository (with `ignoreHandlers: true`) and rewrites the `TaskModel` to `status = PENDING`, clears `error`, `leaseOwner`, and timestamps so the TaskEngine can reclaim it.

If you want to rerun an entire migration from scratch, omit `taskIds` and let `retry()` call `migrateViaTasks` again.

`MigrationService` rejects any configuration where the task engine adapter alias is also part of the migrating adapters; keeping the TaskService on a separate `RamAdapter` ensures migrations can persist their schema changes without racing the tasks that perform them.

## Advanced Repository Features

The `Repository` class now includes several high-level methods for common query patterns, simplifying data access.

### Finding Records

```typescript
// Find records by a specific attribute
const users = await userRepo.findBy('email', 'test@example.com');

// Find a single record (throws NotFoundError if not found)
const user = await userRepo.findOneBy('username', 'jdoe');

// List records ordered by a key
const sortedUsers = await userRepo.listBy('createdAt', OrderDirection.DESC);
```

### Partial Match Search

The `find` and `page` methods support partial matching (starts-with) on default query attributes.

```typescript
// Assuming 'name' and 'email' are default query attributes for User
// This will find users where name OR email starts with "john"
const users = await userRepo.find('john');

// You can also specify the sort order
const sortedUsers = await userRepo.find('john', OrderDirection.DESC);
```

### Aggregations

Perform calculations directly on your data:

```typescript
const totalUsers = await userRepo.countOf();
const activeUsersCount = await userRepo.countOf('isActive'); // Counts where isActive is truthy

const maxAge = await userRepo.maxOf('age');
const minAge = await userRepo.minOf('age');
const avgAge = await userRepo.avgOf('age');
const totalAge = await userRepo.sumOf('age');

const distinctCities = await userRepo.distinctOf('city');
```

### Existence Checks

Sometimes you only need to know whether at least one record matches, without fetching it. `existsOf(key)` resolves to `true` when at least one record defines the given attribute. This is the idiomatic presence test on document stores such as the CouchDB-based adapters, where `undefined` properties are omitted from the stored document; SQL-based adapters translate the same condition into a native `IS NOT NULL` check:

```typescript
const hasNickname = await userRepo.existsOf('nickname');
```

The same check is available on the fluent statement chain by executing the condition-level `exists()` with `.execute()` (or `.paginate()`), and `Condition.attribute(...).exists()` builds the unary condition so it can be combined with `and()`/`or()` like any other condition:

```typescript
import { Condition } from '@decaf-ts/core';

const anyNamedUser = await userRepo
  .select()
  .where(Condition.attribute<User>('name').exists())
  .execute();

const withFullProfile = await userRepo
  .select()
  .where(
    Condition.attribute<User>('name')
      .exists()
      .and(Condition.attribute<User>('age').exists())
  )
  .execute();
```

Repository methods decorated with `@query()` also support the `existsBy<Field>` naming convention (e.g. `existsByName`, `existsByNameAndAge`, `existsByNameOrAge`). The method name encodes the query exactly like the `findBy`-style prefixes, but each condition simply asserts that the attribute is defined - existence conditions consume no comparison values:

```typescript
@query()
existsByNickname(): Promise<boolean> {
  throw new UnsupportedError(`Method overridden by @query decorator.`);
}

const usersWithNickname = await userRepo.existsByNickname();
```

### Pagination

Easily paginate through your data, including partial match searches:

```typescript
// Paginate based on a default query (e.g., all users)
// This searches for users matching "search term" (partial match) and paginates the results
const page1 = await userRepo.page('search term', OrderDirection.ASC, { limit: 10, offset: 1 });

// Paginate ordered by a specific key without filtering
const page2 = await userRepo.paginateBy('createdAt', OrderDirection.DESC, { limit: 20, offset: 2 });

console.log(`Page ${page1.current} of ${page1.total}`);
```


### Related

[![decaf-ts](https://github-readme-stats.vercel.app/api/pin/?username=decaf-ts&repo=decaf-ts)](https://github.com/decaf-ts/decaf-ts)
[![decorator-validation](https://github-readme-stats.vercel.app/api/pin/?username=decaf-ts&repo=decorator-validation)](https://github.com/decaf-ts/decorator-validation)
[![db-decorators](https://github-readme-stats.vercel.app/api/pin/?username=decaf-ts&repo=db-decorators)](https://github.com/decaf-ts/db-decorators)


### Social

[![LinkedIn](https://img.shields.io/badge/LinkedIn-0077B5?style=for-the-badge&logo=linkedin&logoColor=white)](https://www.linkedin.com/in/decaf-ts/)




#### Languages

![TypeScript](https://img.shields.io/badge/TypeScript-007ACC?style=for-the-badge&logo=typescript&logoColor=white)
![JavaScript](https://img.shields.io/badge/JavaScript-F7DF1E?style=for-the-badge&logo=javascript&logoColor=black)
![NodeJS](https://img.shields.io/badge/Node.js-43853D?style=for-the-badge&logo=node.js&logoColor=white)
![ShellScript](https://img.shields.io/badge/Shell_Script-121011?style=for-the-badge&logo=gnu-bash&logoColor=white)

## Getting help

If you have bug reports, questions or suggestions please [create a new issue](https://github.com/decaf-ts/ts-workspace/issues/new/choose).

## Contributing

I am grateful for any contributions made to this project. Please read [this](./workdocs/98-Contributing.md) to get started.

## Supporting

The first and easiest way you can support it is by [Contributing](./workdocs/98-Contributing.md). Even just finding a typo in the documentation is important.

Financial support is always welcome and helps keep both me and the project alive and healthy.

So if you can, if this project in any way. either by learning something or simply by helping you save precious time, please consider donating.

## License

This project is released under the [Mozilla Public License 2.0](./LICENSE.md).

By developers, for developers...
