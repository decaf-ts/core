# How to Create a Persistence Layer

This tutorial shows the minimal `@decaf-ts/core` persistence stack: a model, an adapter, a repository, and a service. For deeper API coverage, see the repository `README`/`How to Use` guide.

## 1. Define a model

Models extend `Model` (or `BaseModel`) and describe persistence metadata with decorators.

```ts
import {
  BaseModel,
  column,
  pk,
} from "@decaf-ts/core";
import {
  model,
  required,
  type ModelArg,
} from "@decaf-ts/decorator-validation";
import { uses } from "@decaf-ts/decoration";

@uses("ram")
@model()
class User extends BaseModel {
  @pk({ type: Number })
  id!: number;

  @column("name")
  @required()
  name!: string;

  @column("email")
  @required()
  email!: string;

  constructor(arg?: ModelArg<User>) {
    super(arg);
  }
}
```

`@pk({ type: Number })` marks the primary key and lets the adapter generate it. Use `@column("...")` for persisted fields, and add `@defaultQueryAttr()` to fields used by the repository `find()`/`page()` searches.

## 2. Choose and initialize an adapter

`RamAdapter` is the in-memory implementation of the persistence contract; `FilesystemAdapter` persists to disk. Both live on subpath entrypoints.

```ts
import { RamAdapter } from "@decaf-ts/core/ram";

const adapter = new RamAdapter({ user: "demo-user" });
await adapter.initialize();
```

Importing `@decaf-ts/core/ram` registers the RAM flavour and sets `"ram"` as the current adapter alias. Import an adapter entrypoint before model modules when adapter-specific decorator overrides are needed.

## 3. Create a repository

Extend `Repository` to get typed CRUD, fluent `select()` queries, and the high-level helpers (`findBy`, `findOneBy`, `listBy`, `countOf`, and aggregations).

```ts
import { Repository } from "@decaf-ts/core";

class UserRepository extends Repository<User, RamAdapter> {
  constructor(adapter: RamAdapter) {
    super(adapter, User);
  }
}

const userRepo = new UserRepository(adapter);

const created = await userRepo.create(
  new User({ name: "Ada", email: "ada@example.com" })
);
const loaded = await userRepo.read(created.id);
const found = await userRepo.findBy("email", "ada@example.com");
```

`new UserRepository(adapter)` registers the repository for `User` on the adapter alias. Custom read queries can be added as `@prepared()` methods or with the `@query()` naming convention (`findByEmail`, `countBy...`, `existsBy...`). Prefer repository methods over ad-hoc storage in services.

## 4. Add a model service (optional)

`ModelService` wraps one model repository and handles context/logging for you.

```ts
import { ModelService } from "@decaf-ts/core";

class UserService extends ModelService<User, UserRepository> {
  constructor() {
    super(User);
  }

  async findByName(name: string): Promise<User[]> {
    return this.repo.findBy("name", name);
  }
}

const userService = new UserService();
const ada = await userService.findByName("Ada");
```

When a service owns a client or adapter, extend `ClientBasedService` instead and return `{ config, client }` from `initialize(...)`.

## 5. Query, paginate, and clean up

```ts
import { Condition, OrderDirection } from "@decaf-ts/core";

const users = await userRepo
  .select()
  .where(Condition.attr<User>("name").startsWith("A"))
  .orderBy("name", OrderDirection.ASC)
  .limit(10)
  .execute();

const page = await userRepo.paginateBy("email", OrderDirection.DSC, {
  limit: 10,
  offset: 1,
});

await adapter.shutdown();
```

## Common issues

- Import `RamAdapter` from `@decaf-ts/core/ram` and `FilesystemAdapter` from `@decaf-ts/core/fs`; they are not re-exported from `@decaf-ts/core`.
- Call `await adapter.initialize()` before resolving repositories or services.
- Use `OrderDirection.ASC` / `OrderDirection.DSC` (not `DESC`).
- `find()`/`page()` require at least one `@defaultQueryAttr()` field.
- `@query()` replaces the method body and derives the query from the method name; use `@prepared()` for a custom procedural method.
- `@transactional()` must be imported from `@decaf-ts/core`, not `@decaf-ts/transactional-decorators`.
