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
- **`Repository<M, A>`**
  - Constructor: `new Repository(adapter?: A, clazz?: Constructor<M>, force?: boolean, ...args: any[])`
  - CRUD: `create`, `read`, `update`, `delete`
  - Bulk ops: `createAll`, `readAll`, `updateAll`, `deleteAll`
  - Querying:
    - `select(...selectors?)`: Start a fluent query chain.
    - `query(condition, orderBy, order?, limit?, skip?)`: Execute a simple query (condition and orderBy are required).
    - **New High-Level Queries:** A set of methods, often used with the `@prepared` decorator, for common query patterns:
      - `find(value, order?)`: Searches default attributes of a model for partial matches (starts-with).
      - `findBy(key, value)`: Finds records by a specific attribute-value pair.
      - `findOneBy(key, value)`: Finds a single record or throws a `NotFoundError`.
      - `listBy(key, order)`: Lists all records ordered by a specific key.
      - `countOf(key?)`: Counts all records, or records where the given field is defined/non-null (`COUNT(field)`).
      - `maxOf(key)`, `minOf(key)`, `avgOf(key)`, `sumOf(key)`: Perform aggregate calculations.
      - `distinctOf(key)`: Retrieves distinct values for an attribute.
      - `groupOf(key)`: Groups records by a given attribute.
      - `existsOf(key)`, `existsNotOf(key)`: Resolve to `true` when at least one record defines (or does not define) the attribute, without materializing records.
      - `listByExists(key)`, `listByNotExists(key)`: List records whose field is present/absent.
      - `findByPaginate(key, value, ref)`: Paginates records matching an attribute value.
      - `page(value, direction?, ref?)`: Paginates through records matching a default partial-match query.
      - `paginateBy(key, order, ref?)`: Paginates records ordered by a specific key.
  - Observation: `observe(observer, filter?)`, `unObserve(observer)`, `updateObservers(...)`, `refresh(...)`
  - **Statement Execution**:
    - `statement(name, ...args)`: Executes a custom method on the repository decorated with `@prepared`.
    - `attr(prop)`: Shorthand for `Condition.attr<M>(prop)`.
  - Repository registry and proxy helpers:
    - `for(conf, ...args)`: Instance proxy that changes the adapter configuration for the call chain.
    - `override(flags)`: Instance proxy that changes runtime flags for the call chain.
    - `static forModel(model, alias?, ...args)`: Returns a Repository instance for a model.
    - `static register(model, repoCtor, alias?, force?)`: Registers a repository for a model.
    - `static statements(repo, method?)` / `static queries(repo, method?)`: Read prepared/query metadata.

- **Decorators (`repository/decorators`, `query/decorators`)**
  - `@repository(modelCtor, flavour?)`: Injects a repository instance or registers a repository class.
  - `@prepared()`: Marks a repository method as an executable "prepared statement", allowing it to be called via `repository.statement()`.
  - `@query(options?)`: Turns a repository method named with a supported prefix (`findBy`, `pageBy`, `countBy`, `existsBy`, etc.) into a generated query; the method body is replaced by the decorator proxy.
  - `@defaultQueryAttr()`: Marks fields used by `find()` / `page()` starts-with searches.

## 2. Task Engine Module
A robust system for managing background jobs.
- **`TaskEngine<A>`**: The core engine that polls for and executes tasks. Manages the task lifecycle, global runnable-task concurrency, composite-step concurrency, and (in the `@decaf-ts/core/workers` entrypoint) worker threads.
  - `push(task, track?)`: Submits a new task for execution.
  - `schedule(task, track?).for(date)`: Schedules a task to run at a specific time.
  - `track(id)`: Returns `{ task, tracker }` to monitor an existing task.
- **`TaskService<A>`**: A `ClientBasedService` wrapping a `TaskEngine`, providing a clean API for task CRUD and submission. It's the recommended entry point for managing tasks.
  - `push(task, track?)`: Submits a new task for execution and starts the engine if needed.
  - `track(id)`: Returns `{ task, tracker }` to monitor an existing task.
  - `retry(id, options?)`: Re-queues a failed or canceled task and starts the engine if needed.
- **Models**:
  - `TaskModel`: Represents a task, its status (`PENDING`, `SCHEDULED`, `RUNNING`, `WAITING_RETRY`, `SUCCEEDED`, `FAILED`, `CANCELED`), input, and configuration (e.g., `maxAttempts`, `backoff`). Can be `ATOMIC` or `COMPOSITE`.
  - `TaskEventModel`: Logs status changes and progress for a task.
  - `TaskStepSpecModel`: Describes composite steps, including `classification`, `name`, `lock`, `dependsOn`, and `allowConcurrent` for opt-in parallel execution of compatible steps.
- **Builders**:
  - `TaskBuilder`: A fluent API for constructing atomic `TaskModel` instances.
  - `CompositeTaskBuilder`: A builder for creating multi-step (`COMPOSITE`) tasks.
  - `TaskStepSpecBuilder`: A fluent API for constructing composite step specs, including `setAllowConcurrent(value = false)`; step specs default `allowConcurrent` to `false`.
- **Handlers & Tracking**:
  - `ITaskHandler`: The interface for defining the logic of a task. `TaskHandler<I, O>` is the abstract base class implementing it; handlers are registered with the `TaskHandlerRegistry` through `@task("classification")` metadata.
  - `TaskTracker`: An object returned when tracking a task, allowing you to await its completion (`wait()`/`resolve()`), attach log piping, and receive progress/status updates.
- **Worker Threads**: The `@decaf-ts/core/workers` entrypoint exports a worker-aware `TaskEngine` that runs tasks in Node.js `worker_threads`, providing true parallelism and non-blocking execution for CPU-intensive jobs. Configuration is done via the `workerPool`, `workerAdapter`, and `workerConcurrency` properties in that entrypoint's `TaskEngineConfig`.

Composite-step concurrency is opt-in at the step level. `allowConcurrent` exists on `TaskStepSpecBuilder`, defaults to `false`, and only affects composite steps that share the same `lock`. The per-task `maxConcurrentCompositeSteps` limit defaults to `-1` and is separate from the engine-wide `concurrency` limit for runnable tasks. The engine also uses a shared task-context write lock so logs and results remain serialized while compatible steps run in parallel.

## 3. Persistence Module
- **`Adapter<CONF, CONN, QUERY, CONTEXT>`**: The bridge between a repository and the back-end storage.
  - Handles CRUD operations, raw queries, and model/record transformation (`prepare`/`revert`).
  - Manages different storage "flavours" (e.g., 'ram', 'fs', 'typeorm') and aliases.
  - Adapter-specific abstract members: `getClient()`, `Statement()`, `Paginator()`, `parseError()`, `create()`, `read()`, `update()`, `delete()`, `raw()`.
- **`Context` / `ContextLock`**: Operation context and default transaction boundary; `@transactional()` coordinates nested calls.
- **`Sequence`**: Provides identity/sequence generation.
- **`ObserverHandler`**: Manages observer notifications.

## 4. Query Module
- **`Statement<M, A, R, Q>`**: A fluent DSL for building and executing queries.
  - Methods: `select`, `distinct`, `count`, `sum`, `avg`, `min`, `max`, `from`, `where`, `orderBy`, `thenBy`, `groupBy`, `limit`, `offset`, `execute`, `paginate`, `prepare`.
  - Includes logic to "squash" simple queries into efficient prepared statements.
- **`Condition<M>`**: A composable condition tree for building `where` clauses (`Condition.attr(...)` / `Condition.attribute(...)` plus `eq`, `dif`, `gt`, `lt`, `gte`, `lte`, `in`, `between`, `exists`, `regexp`, `startsWith`, `endsWith`, `and`, `or`, `not`).
- **`Paginator<M, R, Q>`**: An abstract pagination helper.
  - Provides `page()`, `next()`, `previous()`, `serialize()`, `apply()`, and static `Paginator.deserialize()` to pass/restore pagination state.

## 5. Model & Identity Modules
- **`BaseModel`**: Optional abstract base class for models that adds managed `createdAt`/`updatedAt` timestamps; models can also extend `Model` directly.
- Decorators like `@table`, `@pk`, `@sequence`, `@uuid`, `@column`, `@index`, `@unique`, `@version`, ownership decorators (`@createdBy`, `@updatedBy`), and relation decorators (`@oneToOne`, `@oneToMany`, `@manyToOne`, `@manyToMany`) are used to define persistence metadata.
- Includes logic for complex relations, cascade and populate-cache handling, including `oneToManyOnCreateUpdate` and `manyToMany`.

## 6. RAM & Filesystem Runtimes
- **`RamAdapter`** (`@decaf-ts/core/ram`): An in-memory adapter, perfect for tests and quick prototyping.
- **`FilesystemAdapter`** (`@decaf-ts/core/fs`): A `RamAdapter`-compatible adapter that persists data and indexes to the local filesystem, enabling data to survive process restarts. Ideal for local development and testing.
