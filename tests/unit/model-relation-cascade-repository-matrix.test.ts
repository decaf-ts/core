import { it } from "@decaf-ts/for-testing";
import {
  NotFoundError,
  OperationKeys,
  Operations,
} from "@decaf-ts/db-decorators";
import {
  model,
  ModelArg,
  required,
} from "@decaf-ts/decorator-validation";
import { Metadata } from "@decaf-ts/decoration";
import { RamAdapter } from "../../src/ram/RamAdapter";
import { Repository } from "../../src/repository/index";
import {
  BaseModel,
  Cascade,
  cacheModelForPopulate,
  evictModelForPopulate,
  getAndConstructJunctionTable,
  getPopulateKey,
  manyToMany,
  manyToOne,
  oneToMany,
  oneToOne,
  PersistenceKeys,
  pk,
  populate,
} from "../../src/index";

jest.setTimeout(500000);

/* -------------------------------------------------------------------------- */
/*                                  models                                    */
/* -------------------------------------------------------------------------- */

@model()
class RepoO2OChild extends BaseModel {
  @pk() id!: string;
  @required() name!: string;
  constructor(m?: ModelArg<RepoO2OChild>) { super(m); }
}

@model()
class RepoO2OParent extends BaseModel {
  @pk() id!: string;
  @oneToOne(
    () => RepoO2OChild,
    { update: Cascade.CASCADE, delete: Cascade.CASCADE },
    true
  )
  child!: RepoO2OChild | string;
  constructor(m?: ModelArg<RepoO2OParent>) { super(m); }
}

@model()
class RepoO2MChild extends BaseModel {
  @pk() id!: string;
  @required() name!: string;
  constructor(m?: ModelArg<RepoO2MChild>) { super(m); }
}

@model()
class RepoO2MParent extends BaseModel {
  @pk() id!: string;
  @oneToMany(
    () => RepoO2MChild,
    { update: Cascade.CASCADE, delete: Cascade.CASCADE },
    true
  )
  children!: (RepoO2MChild | string)[];
  constructor(m?: ModelArg<RepoO2MParent>) { super(m); }
}

@model()
class RepoM2OParent extends BaseModel {
  @pk() id!: string;
  @required() name!: string;
  constructor(m?: ModelArg<RepoM2OParent>) { super(m); }
}

@model()
class RepoM2OChild extends BaseModel {
  @pk() id!: string;
  @required() name!: string;
  @manyToOne(
    () => RepoM2OParent,
    { update: Cascade.CASCADE, delete: Cascade.CASCADE },
    true
  )
  parent!: RepoM2OParent | string;
  constructor(m?: ModelArg<RepoM2OChild>) { super(m); }
}

@model()
class RepoM2MChild extends BaseModel {
  @pk() id!: string;
  @required() name!: string;
  constructor(m?: ModelArg<RepoM2MChild>) { super(m); }
}

@model()
class RepoM2MParent extends BaseModel {
  @pk() id!: string;
  @manyToMany(
    () => RepoM2MChild,
    { update: Cascade.CASCADE, delete: Cascade.CASCADE },
    true
  )
  children!: (RepoM2MChild | string)[];
  constructor(m?: ModelArg<RepoM2MParent>) { super(m); }
}

@model()
class RepoM2MNoDeleteParent extends BaseModel {
  @pk() id!: string;
  @manyToMany(
    () => RepoM2MChild,
    { update: Cascade.CASCADE, delete: Cascade.NONE },
    true
  )
  children!: (RepoM2MChild | string)[];
  constructor(m?: ModelArg<RepoM2MNoDeleteParent>) { super(m); }
}

@model()
class RepoBidiO2MChild extends BaseModel {
  @pk() id!: string;
  @required() name!: string;
  @manyToOne(
    () => RepoBidiO2MParent,
    { update: Cascade.CASCADE, delete: Cascade.CASCADE },
    false
  )
  parent!: RepoBidiO2MParent | string;
  constructor(m?: ModelArg<RepoBidiO2MChild>) { super(m); }
}

@model()
class RepoBidiO2MParent extends BaseModel {
  @pk() id!: string;
  @oneToMany(
    () => RepoBidiO2MChild,
    { update: Cascade.CASCADE, delete: Cascade.CASCADE },
    true
  )
  children!: (RepoBidiO2MChild | string)[];
  constructor(m?: ModelArg<RepoBidiO2MParent>) { super(m); }
}

@model()
class RepoBidiM2MRole extends BaseModel {
  @pk() id!: string;
  @required() name!: string;
  @manyToMany(
    () => RepoBidiM2MUser,
    { update: Cascade.CASCADE, delete: Cascade.CASCADE },
    false
  )
  users!: (RepoBidiM2MUser | string)[];
  constructor(m?: ModelArg<RepoBidiM2MRole>) { super(m); }
}

@model()
class RepoBidiM2MUser extends BaseModel {
  @pk() id!: string;
  @required() name!: string;
  @manyToMany(
    () => RepoBidiM2MRole,
    { update: Cascade.CASCADE, delete: Cascade.CASCADE },
    true
  )
  roles!: (RepoBidiM2MRole | string)[];
  constructor(m?: ModelArg<RepoBidiM2MUser>) { super(m); }
}

/* -------------------------------------------------------------------------- */
/*                         cascade-option matrix models                       */
/* -------------------------------------------------------------------------- */

@model()
class RepoO2ONoDeleteParent extends BaseModel {
  @pk() id!: string;
  @oneToOne(
    () => RepoO2OChild,
    { update: Cascade.CASCADE, delete: Cascade.NONE },
    true
  )
  child!: RepoO2OChild | string;
  constructor(m?: ModelArg<RepoO2ONoDeleteParent>) { super(m); }
}

@model()
class RepoO2ONoUpdateParent extends BaseModel {
  @pk() id!: string;
  @oneToOne(
    () => RepoO2OChild,
    { update: Cascade.NONE, delete: Cascade.CASCADE },
    false
  )
  child!: RepoO2OChild | string;
  constructor(m?: ModelArg<RepoO2ONoUpdateParent>) { super(m); }
}

@model()
class RepoO2MNoDeleteParent extends BaseModel {
  @pk() id!: string;
  @oneToMany(
    () => RepoO2MChild,
    { update: Cascade.CASCADE, delete: Cascade.NONE },
    true
  )
  children!: (RepoO2MChild | string)[];
  constructor(m?: ModelArg<RepoO2MNoDeleteParent>) { super(m); }
}

@model()
class RepoO2MNoUpdateParent extends BaseModel {
  @pk() id!: string;
  @oneToMany(
    () => RepoO2MChild,
    { update: Cascade.NONE, delete: Cascade.CASCADE },
    false
  )
  children!: (RepoO2MChild | string)[];
  constructor(m?: ModelArg<RepoO2MNoUpdateParent>) { super(m); }
}

@model()
class RepoM2ONoDeleteChild extends BaseModel {
  @pk() id!: string;
  @required() name!: string;
  @manyToOne(
    () => RepoM2OParent,
    { update: Cascade.CASCADE, delete: Cascade.NONE },
    true
  )
  parent!: RepoM2OParent | string;
  constructor(m?: ModelArg<RepoM2ONoDeleteChild>) { super(m); }
}

@model()
class RepoM2ONoUpdateChild extends BaseModel {
  @pk() id!: string;
  @required() name!: string;
  @manyToOne(
    () => RepoM2OParent,
    { update: Cascade.NONE, delete: Cascade.CASCADE },
    false
  )
  parent!: RepoM2OParent | string;
  constructor(m?: ModelArg<RepoM2ONoUpdateChild>) { super(m); }
}

/* -------------------------------------------------------------------------- */
/*                                  helpers                                   */
/* -------------------------------------------------------------------------- */

let adapterSequence = 0;
const nextAlias = () => `repo-cascade-matrix-${++adapterSequence}`;

const exists = async (repo: Repository<any>, id: string) => {
  try {
    await repo.read(id);
    return true;
  } catch (e) {
    if (e instanceof NotFoundError) return false;
    throw e;
  }
};

const child = (Ctor: any, id: string, name = id) =>
  new Ctor({ id, name }) as any;

const readRow = async (adapter: RamAdapter, ctor: any, id: string) => {
  const ctx = await adapter.context(OperationKeys.READ, {}, ctor);
  return adapter.read(ctor, id, ctx) as any;
};

const rowExists = async (adapter: RamAdapter, ctor: any, id: string) => {
  const ctx = await adapter.context(OperationKeys.READ, {}, ctor);
  try {
    await adapter.read(ctor, id, ctx);
    return true;
  } catch (e) {
    if (e instanceof NotFoundError) return false;
    throw e;
  }
};

function relationMeta(ctor: any, key: string): any {
  return Metadata.get(ctor, Metadata.key(PersistenceKeys.RELATIONS, key));
}

async function newContext(
  adapter: RamAdapter,
  operation: OperationKeys,
  modelCtor: any
): Promise<any> {
  return adapter.context(operation, { cacheForPopulate: {} }, modelCtor);
}

function descendants(ctx: any, acc: any[] = [], seen = new Set<any>()): any[] {
  if (!ctx || seen.has(ctx)) return acc;
  seen.add(ctx);
  acc.push(ctx);
  const kids: any[] = ctx.getOrUndefined?.("childContexts") || [];
  for (const kid of kids) descendants(kid, acc, seen);
  return acc;
}

// The adapter always derives an operation child context from the caller's
// context; that child is where the relation handlers write the populate cache.
function operationContext(
  root: any,
  operation: OperationKeys,
  modelCtor: any
): any {
  const nonRoot = descendants(root).filter((c) => c !== root);
  const operationMatches = nonRoot.filter(
    (c) => c.getOrUndefined?.("operation") === operation
  );
  const modelMatches = operationMatches.filter((c) => {
    const tables = c.getOrUndefined?.("affectedTables");
    return Array.isArray(tables) ? tables.includes(modelCtor) : tables === modelCtor;
  });
  const matches = modelMatches.length ? modelMatches : operationMatches;
  if (!matches.length)
    throw new Error(`No ${operation} context was created`);
  return matches[0];
}

function cacheOf(ctx: any): Record<string, any> {
  return ctx?.getOrUndefined?.("cacheForPopulate") || {};
}

function stashOf(ctx: any): Record<string, any> {
  return ctx?.getOrUndefined?.("populateDeletedCache") || {};
}

async function seed(
  ctx: any,
  parent: any,
  key: string,
  entries: Array<[string, any]>
): Promise<void> {
  for (const [id, value] of entries)
    await cacheModelForPopulate(ctx, parent, key, id, value);
}

async function populateAsArray(
  repo: Repository<any>,
  ctx: any,
  meta: any,
  key: string,
  ids: string[],
  parentCtor: any
): Promise<any[]> {
  const target: any = new parentCtor();
  target[key] = ids;
  await (populate as any).call(repo, ctx, meta, key, target);
  return target[key];
}

async function populateAsOne(
  repo: Repository<any>,
  ctx: any,
  meta: any,
  key: string,
  id: string,
  parentCtor: any
): Promise<any> {
  const target: any = new parentCtor();
  target[key] = id;
  await (populate as any).call(repo, ctx, meta, key, target);
  return target[key];
}

function junction(
  adapter: RamAdapter,
  owner: any,
  related: any,
  meta: any
): { repo: Repository<any>; fkA: string; fkB: string } {
  const { JunctionModel, fkA, fkB } = getAndConstructJunctionTable(
    owner,
    related,
    meta
  );
  return {
    repo: Repository.forModel(JunctionModel as any, adapter.alias),
    fkA,
    fkB,
  };
}

async function junctionRows(
  adapter: RamAdapter,
  owner: any,
  related: any,
  meta: any,
  ownerId: string
): Promise<{ rows: any[]; fkA: string; fkB: string }> {
  const { repo, fkA, fkB } = junction(adapter, owner, related, meta);
  const rows: any[] = await repo.select().execute();
  return {
    fkA,
    fkB,
    rows: rows.filter((row) => `${row[fkA]}` === `${ownerId}`),
  };
}

/* -------------------------------------------------------------------------- */
/*                                 oneToOne                                   */
/* -------------------------------------------------------------------------- */

describe("@oneToOne cascade through Repository", () => {
  let adapter: RamAdapter;
  let parentRepository: Repository<RepoO2OParent>;
  let childRepository: Repository<RepoO2OChild>;
  const key = "child";
  const meta = (): any => relationMeta(RepoO2OParent, key);

  beforeEach(() => {
    adapter = new RamAdapter(undefined, nextAlias());
    parentRepository = new Repository(adapter, RepoO2OParent);
    childRepository = new Repository(adapter, RepoO2OChild);
  });

  it("cascade create persists the child and seeds the populate cache", async () => {
    const ctx = await newContext(adapter, OperationKeys.CREATE, RepoO2OParent);
    await parentRepository.create(
      new RepoO2OParent({ id: "p", child: child(RepoO2OChild, "c1") }),
      ctx
    );

    await expect(childRepository.read("c1")).resolves.toBeTruthy();
    const read = await parentRepository.read("p");
    expect(read.child).toBeTruthy();

    const opCtx = operationContext(ctx, OperationKeys.CREATE, RepoO2OParent);
    expect(cacheOf(opCtx)).toHaveProperty(
      [getPopulateKey(RepoO2OParent.name, key, "c1")]
    );
  });

  it("cascade create from an existing id seeds the populate cache without recreating the child", async () => {
    await childRepository.create(child(RepoO2OChild, "c0", "db-c0"));

    const ctx = await newContext(adapter, OperationKeys.CREATE, RepoO2OParent);
    await parentRepository.create(
      new RepoO2OParent({ id: "p", child: "c0" }),
      ctx
    );

    expect(await exists(childRepository, "c0")).toBe(true);
    expect((await childRepository.read("c0")).name).toBe("db-c0");
    expect((await readRow(adapter, RepoO2OParent, "p")).child).toBe("c0");

    const opCtx = operationContext(ctx, OperationKeys.CREATE, RepoO2OParent);
    const c0Key = getPopulateKey(RepoO2OParent.name, key, "c0");
    expect(cacheOf(opCtx)).toHaveProperty([c0Key]);

    const sentinel = child(RepoO2OChild, "c0", "from-cache");
    opCtx.accumulate({
      cacheForPopulate: { ...cacheOf(opCtx), [c0Key]: sentinel },
    });
    const served = await populateAsOne(
      parentRepository,
      opCtx,
      meta(),
      key,
      "c0",
      RepoO2OParent
    );
    expect(served.name).toBe("from-cache");
  });

  it("update replaces the child, orphan-deletes the old one and keeps the new cache", async () => {
    await childRepository.create(child(RepoO2OChild, "c1"));
    await childRepository.create(child(RepoO2OChild, "c2"));
    await parentRepository.create(
      new RepoO2OParent({ id: "p", child: "c1" })
    );

    const ctx = await newContext(adapter, OperationKeys.UPDATE, RepoO2OParent);
    await seed(ctx, new RepoO2OParent({ id: "p" }), key, [
      ["c1", child(RepoO2OChild, "c1")],
      ["c2", child(RepoO2OChild, "c2")],
    ]);
    await parentRepository.update(
      new RepoO2OParent({ id: "p", child: "c2" }),
      ctx
    );

    expect(await exists(childRepository, "c1")).toBe(false);
    expect(await exists(childRepository, "c2")).toBe(true);

    const opCtx = operationContext(ctx, OperationKeys.UPDATE, RepoO2OParent);
    const c1Key = getPopulateKey(RepoO2OParent.name, key, "c1");
    const c2Key = getPopulateKey(RepoO2OParent.name, key, "c2");
    expect(cacheOf(opCtx)).not.toHaveProperty([c1Key]);
    expect(cacheOf(opCtx)).toHaveProperty([c2Key]);

    // retained/new entry is served from the same-context cache
    const sentinel = child(RepoO2OChild, "c2", "from-cache");
    opCtx.accumulate({
      cacheForPopulate: { ...cacheOf(opCtx), [c2Key]: sentinel },
    });
    const served = await populateAsOne(
      parentRepository,
      opCtx,
      meta(),
      key,
      "c2",
      RepoO2OParent
    );
    expect(served.name).toBe("from-cache");
  });

  it("update with update:CASCADE, delete:NONE renames the new child but retains the old row", async () => {
    const noDeleteRepository = new Repository(adapter, RepoO2ONoDeleteParent);
    await childRepository.create(child(RepoO2OChild, "c1", "orig-c1"));
    await childRepository.create(child(RepoO2OChild, "c2", "orig-c2"));
    await noDeleteRepository.create(
      new RepoO2ONoDeleteParent({ id: "p", child: "c1" })
    );

    const ctx = await newContext(
      adapter,
      OperationKeys.UPDATE,
      RepoO2ONoDeleteParent
    );
    const noDeleteMeta = relationMeta(RepoO2ONoDeleteParent, key);
    await seed(ctx, new RepoO2ONoDeleteParent({ id: "p" }), key, [
      ["c1", child(RepoO2OChild, "c1", "cache-c1")],
    ]);
    await noDeleteRepository.update(
      new RepoO2ONoDeleteParent({
        id: "p",
        child: child(RepoO2OChild, "c2", "renamed-c2"),
      }),
      ctx
    );

    // cascade update persisted the new child but delete:NONE retained c1
    expect(await exists(childRepository, "c1")).toBe(true);
    expect((await childRepository.read("c2")).name).toBe("renamed-c2");
    expect((await readRow(adapter, RepoO2ONoDeleteParent, "p")).child).toBe(
      "c2"
    );

    const opCtx = operationContext(
      ctx,
      OperationKeys.UPDATE,
      RepoO2ONoDeleteParent
    );
    const c1Key = getPopulateKey(RepoO2ONoDeleteParent.name, key, "c1");
    const c2Key = getPopulateKey(RepoO2ONoDeleteParent.name, key, "c2");
    expect(cacheOf(opCtx)).toHaveProperty([c1Key]);
    expect(cacheOf(opCtx)).toHaveProperty([c2Key]);

    const served = await populateAsOne(
      noDeleteRepository,
      opCtx,
      noDeleteMeta,
      key,
      "c1",
      RepoO2ONoDeleteParent
    );
    expect(served.name).toBe("cache-c1");
  });

  it("update with update:NONE, delete:CASCADE retargets the FK without cascade-updating or deleting", async () => {
    const noUpdateRepository = new Repository(adapter, RepoO2ONoUpdateParent);
    await childRepository.create(child(RepoO2OChild, "c1", "orig-c1"));
    await childRepository.create(child(RepoO2OChild, "c2", "orig-c2"));
    await noUpdateRepository.create(
      new RepoO2ONoUpdateParent({ id: "p", child: "c1" })
    );

    const ctx = await newContext(
      adapter,
      OperationKeys.UPDATE,
      RepoO2ONoUpdateParent
    );
    const noUpdateMeta = relationMeta(RepoO2ONoUpdateParent, key);
    await seed(ctx, new RepoO2ONoUpdateParent({ id: "p" }), key, [
      ["c1", child(RepoO2OChild, "c1", "cache-c1")],
    ]);
    await noUpdateRepository.update(
      new RepoO2ONoUpdateParent({ id: "p", child: "c2" }),
      ctx
    );

    // update:NONE leaves the referenced row untouched and delete:CASCADE cannot fire
    expect((await childRepository.read("c2")).name).toBe("orig-c2");
    expect(await exists(childRepository, "c1")).toBe(true);
    expect((await readRow(adapter, RepoO2ONoUpdateParent, "p")).child).toBe(
      "c2"
    );

    const opCtx = operationContext(
      ctx,
      OperationKeys.UPDATE,
      RepoO2ONoUpdateParent
    );
    const c1Key = getPopulateKey(RepoO2ONoUpdateParent.name, key, "c1");
    const c2Key = getPopulateKey(RepoO2ONoUpdateParent.name, key, "c2");
    expect(cacheOf(opCtx)).toHaveProperty([c1Key]);
    expect(cacheOf(opCtx)).not.toHaveProperty([c2Key]);

    // the relation decorator is populate:false, so opt into populate for this
    // cache-serving assertion only.
    const served = await populateAsOne(
      noUpdateRepository,
      opCtx,
      { ...noUpdateMeta, populate: true },
      key,
      "c1",
      RepoO2ONoUpdateParent
    );
    expect(served.name).toBe("cache-c1");
  });

  it("parent delete with delete:NONE deletes the parent, retains the child and its cache", async () => {
    const noDeleteRepository = new Repository(adapter, RepoO2ONoDeleteParent);
    await childRepository.create(child(RepoO2OChild, "c5", "db-c5"));
    await noDeleteRepository.create(
      new RepoO2ONoDeleteParent({ id: "p", child: "c5" })
    );

    const ctx = await newContext(
      adapter,
      OperationKeys.DELETE,
      RepoO2ONoDeleteParent
    );
    const noDeleteMeta = relationMeta(RepoO2ONoDeleteParent, key);
    await seed(ctx, new RepoO2ONoDeleteParent({ id: "p" }), key, [
      ["c5", child(RepoO2OChild, "c5", "cache-c5")],
    ]);
    await noDeleteRepository.delete("p", ctx);

    expect(await exists(noDeleteRepository, "p")).toBe(false);
    expect(await exists(childRepository, "c5")).toBe(true);
    expect((await childRepository.read("c5")).name).toBe("db-c5");

    const opCtx = operationContext(
      ctx,
      OperationKeys.DELETE,
      RepoO2ONoDeleteParent
    );
    const c5Key = getPopulateKey(RepoO2ONoDeleteParent.name, key, "c5");
    expect(cacheOf(opCtx)).toHaveProperty([c5Key]);

    const served = await populateAsOne(
      noDeleteRepository,
      opCtx,
      noDeleteMeta,
      key,
      "c5",
      RepoO2ONoDeleteParent
    );
    expect(served.name).toBe("cache-c5");
  });

  it("parent delete cascade-deletes the child and clears its populate entry", async () => {
    await childRepository.create(child(RepoO2OChild, "c3"));
    await parentRepository.create(
      new RepoO2OParent({ id: "p", child: "c3" })
    );

    const ctx = await newContext(adapter, OperationKeys.DELETE, RepoO2OParent);
    await seed(ctx, new RepoO2OParent({ id: "p" }), key, [
      ["c3", child(RepoO2OChild, "c3")],
    ]);
    await parentRepository.delete("p", ctx);

    expect(await exists(parentRepository, "p")).toBe(false);
    expect(await exists(childRepository, "c3")).toBe(false);

    const opCtx = operationContext(ctx, OperationKeys.DELETE, RepoO2OParent);
    const cacheKey = getPopulateKey(RepoO2OParent.name, key, "c3");
    expect(cacheOf(opCtx)).not.toHaveProperty([cacheKey]);
    expect(stashOf(opCtx)).not.toHaveProperty([cacheKey]);
  });

  it("failed child delete keeps the parent, child and populate cache intact", async () => {
    await childRepository.create(child(RepoO2OChild, "c4"));
    await parentRepository.create(
      new RepoO2OParent({ id: "p", child: "c4" })
    );

    const ctx = await newContext(adapter, OperationKeys.DELETE, RepoO2OParent);
    await seed(ctx, new RepoO2OParent({ id: "p" }), key, [
      ["c4", child(RepoO2OChild, "c4")],
    ]);

    const original = adapter.delete.bind(adapter);
    const error = new Error("o2o child delete failure");
    const spy = jest
      .spyOn(adapter, "delete")
      .mockImplementation(async (clazz: any, id: any, ...rest: any[]) => {
        if (clazz === RepoO2OChild) throw error;
        return original(clazz, id, ...rest);
      });

    try {
      await expect(parentRepository.delete("p", ctx)).rejects.toThrow(
        error.message
      );
    } finally {
      spy.mockRestore();
    }

    expect(await exists(parentRepository, "p")).toBe(true);
    expect(await exists(childRepository, "c4")).toBe(true);
    const opCtx = operationContext(ctx, OperationKeys.DELETE, RepoO2OParent);
    expect(cacheOf(opCtx)).toHaveProperty(
      [getPopulateKey(RepoO2OParent.name, key, "c4")]
    );
  });
});

/* -------------------------------------------------------------------------- */
/*                                 oneToMany                                  */
/* -------------------------------------------------------------------------- */

describe("@oneToMany cascade through Repository", () => {
  let adapter: RamAdapter;
  let parentRepository: Repository<RepoO2MParent>;
  let childRepository: Repository<RepoO2MChild>;
  const key = "children";
  const meta = (): any => relationMeta(RepoO2MParent, key);

  beforeEach(() => {
    adapter = new RamAdapter(undefined, nextAlias());
    parentRepository = new Repository(adapter, RepoO2MParent);
    childRepository = new Repository(adapter, RepoO2MChild);
  });

  it("cascade create persists each child and seeds each populate entry", async () => {
    const ctx = await newContext(adapter, OperationKeys.CREATE, RepoO2MParent);
    await parentRepository.create(
      new RepoO2MParent({
        id: "p",
        children: [child(RepoO2MChild, "a"), child(RepoO2MChild, "b")],
      }),
      ctx
    );

    expect(await exists(childRepository, "a")).toBe(true);
    expect(await exists(childRepository, "b")).toBe(true);
    const opCtx = operationContext(ctx, OperationKeys.CREATE, RepoO2MParent);
    expect(cacheOf(opCtx)).toHaveProperty(
      [getPopulateKey(RepoO2MParent.name, key, "a")]
    );
    expect(cacheOf(opCtx)).toHaveProperty(
      [getPopulateKey(RepoO2MParent.name, key, "b")]
    );
  });

  it("cascade create from ids reads existing children and seeds each populate entry", async () => {
    await childRepository.create(child(RepoO2MChild, "a", "db-a"));
    await childRepository.create(child(RepoO2MChild, "b", "db-b"));

    const ctx = await newContext(adapter, OperationKeys.CREATE, RepoO2MParent);
    await parentRepository.create(
      new RepoO2MParent({ id: "p", children: ["a", "b"] }),
      ctx
    );

    expect(await exists(childRepository, "a")).toBe(true);
    expect(await exists(childRepository, "b")).toBe(true);
    expect((await readRow(adapter, RepoO2MParent, "p")).children).toEqual([
      "a",
      "b",
    ]);

    const opCtx = operationContext(ctx, OperationKeys.CREATE, RepoO2MParent);
    const aKey = getPopulateKey(RepoO2MParent.name, key, "a");
    const bKey = getPopulateKey(RepoO2MParent.name, key, "b");
    expect(cacheOf(opCtx)).toHaveProperty([aKey]);
    expect(cacheOf(opCtx)).toHaveProperty([bKey]);

    opCtx.accumulate({
      cacheForPopulate: {
        ...cacheOf(opCtx),
        [aKey]: child(RepoO2MChild, "a", "from-cache"),
      },
    });
    const served = await populateAsArray(
      parentRepository,
      opCtx,
      meta(),
      key,
      ["a"],
      RepoO2MParent
    );
    expect(served[0].name).toBe("from-cache");
  });

  it("update adds and removes children, orphan-deletes the removed one and keeps retained cache", async () => {
    await childRepository.create(child(RepoO2MChild, "a"));
    await childRepository.create(child(RepoO2MChild, "b"));
    await childRepository.create(child(RepoO2MChild, "c"));
    await parentRepository.create(
      new RepoO2MParent({ id: "p", children: ["a", "b"] })
    );

    const ctx = await newContext(adapter, OperationKeys.UPDATE, RepoO2MParent);
    await seed(ctx, new RepoO2MParent({ id: "p" }), key, [
      ["a", child(RepoO2MChild, "a")],
      ["b", child(RepoO2MChild, "b")],
    ]);
    await parentRepository.update(
      new RepoO2MParent({ id: "p", children: ["a", "c"] }),
      ctx
    );

    expect(await exists(childRepository, "a")).toBe(true);
    expect(await exists(childRepository, "b")).toBe(false);
    expect(await exists(childRepository, "c")).toBe(true);

    const opCtx = operationContext(ctx, OperationKeys.UPDATE, RepoO2MParent);
    const aKey = getPopulateKey(RepoO2MParent.name, key, "a");
    const bKey = getPopulateKey(RepoO2MParent.name, key, "b");
    expect(cacheOf(opCtx)).toHaveProperty([aKey]);
    expect(cacheOf(opCtx)).not.toHaveProperty([bKey]);

    const sentinel = child(RepoO2MChild, "a", "from-cache");
    opCtx.accumulate({
      cacheForPopulate: { ...cacheOf(opCtx), [aKey]: sentinel },
    });
    const served = await populateAsArray(
      parentRepository,
      opCtx,
      meta(),
      key,
      ["a"],
      RepoO2MParent
    );
    expect(served[0].name).toBe("from-cache");

    await expect(
      populateAsArray(
        parentRepository,
        opCtx,
        meta(),
        key,
        ["b"],
        RepoO2MParent
      )
    ).rejects.toThrow(NotFoundError);
  });

  it("update with update:CASCADE, delete:NONE replaces the list and retains removed children and cache", async () => {
    const noDeleteRepository = new Repository(adapter, RepoO2MNoDeleteParent);
    await childRepository.create(child(RepoO2MChild, "a", "db-a"));
    await childRepository.create(child(RepoO2MChild, "b", "db-b"));
    await noDeleteRepository.create(
      new RepoO2MNoDeleteParent({ id: "p", children: ["a", "b"] })
    );

    const ctx = await newContext(
      adapter,
      OperationKeys.UPDATE,
      RepoO2MNoDeleteParent
    );
    const noDeleteMeta = relationMeta(RepoO2MNoDeleteParent, key);
    await seed(ctx, new RepoO2MNoDeleteParent({ id: "p" }), key, [
      ["a", child(RepoO2MChild, "a", "cache-a")],
      ["b", child(RepoO2MChild, "b", "cache-b")],
    ]);
    await noDeleteRepository.update(
      new RepoO2MNoDeleteParent({ id: "p", children: ["a"] }),
      ctx
    );

    // the list is replaced but delete:NONE retains the removed child
    expect(await exists(childRepository, "a")).toBe(true);
    expect(await exists(childRepository, "b")).toBe(true);
    expect((await readRow(adapter, RepoO2MNoDeleteParent, "p")).children).toEqual(
      ["a"]
    );

    const opCtx = operationContext(
      ctx,
      OperationKeys.UPDATE,
      RepoO2MNoDeleteParent
    );
    const aKey = getPopulateKey(RepoO2MNoDeleteParent.name, key, "a");
    const bKey = getPopulateKey(RepoO2MNoDeleteParent.name, key, "b");
    expect(cacheOf(opCtx)).toHaveProperty([aKey]);
    expect(cacheOf(opCtx)).toHaveProperty([bKey]);

    const served = await populateAsArray(
      noDeleteRepository,
      opCtx,
      noDeleteMeta,
      key,
      ["b"],
      RepoO2MNoDeleteParent
    );
    expect(served[0].name).toBe("cache-b");
  });

  it("update with update:NONE, delete:CASCADE replaces the list without cascade-updating or deleting", async () => {
    const noUpdateRepository = new Repository(adapter, RepoO2MNoUpdateParent);
    await childRepository.create(child(RepoO2MChild, "a", "orig-a"));
    await childRepository.create(child(RepoO2MChild, "b", "orig-b"));
    await noUpdateRepository.create(
      new RepoO2MNoUpdateParent({ id: "p", children: ["a", "b"] })
    );

    const ctx = await newContext(
      adapter,
      OperationKeys.UPDATE,
      RepoO2MNoUpdateParent
    );
    const noUpdateMeta = relationMeta(RepoO2MNoUpdateParent, key);
    await seed(ctx, new RepoO2MNoUpdateParent({ id: "p" }), key, [
      ["a", child(RepoO2MChild, "a", "cache-a")],
      ["b", child(RepoO2MChild, "b", "cache-b")],
    ]);
    await noUpdateRepository.update(
      new RepoO2MNoUpdateParent({ id: "p", children: ["a"] }),
      ctx
    );

    // update:NONE leaves the related rows untouched and delete:CASCADE cannot fire
    expect((await childRepository.read("a")).name).toBe("orig-a");
    expect(await exists(childRepository, "b")).toBe(true);
    expect((await readRow(adapter, RepoO2MNoUpdateParent, "p")).children).toEqual(
      ["a"]
    );

    const opCtx = operationContext(
      ctx,
      OperationKeys.UPDATE,
      RepoO2MNoUpdateParent
    );
    const aKey = getPopulateKey(RepoO2MNoUpdateParent.name, key, "a");
    const bKey = getPopulateKey(RepoO2MNoUpdateParent.name, key, "b");
    expect(cacheOf(opCtx)).toHaveProperty([aKey]);
    expect(cacheOf(opCtx)).toHaveProperty([bKey]);

    const served = await populateAsArray(
      noUpdateRepository,
      opCtx,
      { ...noUpdateMeta, populate: true },
      key,
      ["a"],
      RepoO2MNoUpdateParent
    );
    expect(served[0].name).toBe("cache-a");
  });

  it("parent delete cascade-deletes children and evicts their cache", async () => {
    await childRepository.create(child(RepoO2MChild, "a"));
    await parentRepository.create(
      new RepoO2MParent({ id: "p", children: ["a"] })
    );

    const ctx = await newContext(adapter, OperationKeys.DELETE, RepoO2MParent);
    await seed(ctx, new RepoO2MParent({ id: "p" }), key, [
      ["a", child(RepoO2MChild, "a")],
    ]);
    await parentRepository.delete("p", ctx);

    expect(await exists(parentRepository, "p")).toBe(false);
    expect(await exists(childRepository, "a")).toBe(false);
    const opCtx = operationContext(ctx, OperationKeys.DELETE, RepoO2MParent);
    expect(cacheOf(opCtx)).not.toHaveProperty(
      [getPopulateKey(RepoO2MParent.name, key, "a")]
    );
  });

  it("parent delete with delete:NONE retains the children and their cache", async () => {
    const noDeleteRepository = new Repository(adapter, RepoO2MNoDeleteParent);
    await childRepository.create(child(RepoO2MChild, "a", "db-a"));
    await noDeleteRepository.create(
      new RepoO2MNoDeleteParent({ id: "p", children: ["a"] })
    );

    const ctx = await newContext(
      adapter,
      OperationKeys.DELETE,
      RepoO2MNoDeleteParent
    );
    const noDeleteMeta = relationMeta(RepoO2MNoDeleteParent, key);
    await seed(ctx, new RepoO2MNoDeleteParent({ id: "p" }), key, [
      ["a", child(RepoO2MChild, "a", "cache-a")],
    ]);
    await noDeleteRepository.delete("p", ctx);

    expect(await exists(noDeleteRepository, "p")).toBe(false);
    expect(await exists(childRepository, "a")).toBe(true);
    expect((await childRepository.read("a")).name).toBe("db-a");

    const opCtx = operationContext(
      ctx,
      OperationKeys.DELETE,
      RepoO2MNoDeleteParent
    );
    const aKey = getPopulateKey(RepoO2MNoDeleteParent.name, key, "a");
    expect(cacheOf(opCtx)).toHaveProperty([aKey]);

    const served = await populateAsArray(
      noDeleteRepository,
      opCtx,
      noDeleteMeta,
      key,
      ["a"],
      RepoO2MNoDeleteParent
    );
    expect(served[0].name).toBe("cache-a");
  });

  it("partial failed delete evicts only confirmed-deleted children", async () => {
    await childRepository.create(child(RepoO2MChild, "a"));
    await childRepository.create(child(RepoO2MChild, "b"));
    await parentRepository.create(
      new RepoO2MParent({ id: "p", children: ["a", "b"] })
    );

    const ctx = await newContext(adapter, OperationKeys.DELETE, RepoO2MParent);
    await seed(ctx, new RepoO2MParent({ id: "p" }), key, [
      ["a", child(RepoO2MChild, "a")],
      ["b", child(RepoO2MChild, "b")],
    ]);

    const original = adapter.deleteAll.bind(adapter);
    const error = new Error("partial o2m deleteAll failure");
    const spy = jest
      .spyOn(adapter, "deleteAll")
      .mockImplementation(async (clazz: any, ids: any[], ...rest: any[]) => {
        if (clazz === RepoO2MChild && ids.length > 1) {
          await original(clazz, [ids[0]], ...rest);
          throw error;
        }
        return original(clazz, ids, ...rest);
      });

    try {
      await expect(parentRepository.delete("p", ctx)).rejects.toThrow(
        error.message
      );
    } finally {
      spy.mockRestore();
    }

    // The parent row itself survives; a repository read of it fails only because
    // the partially cascaded child is gone, so check the raw adapter row.
    expect(await rowExists(adapter, RepoO2MParent, "p")).toBe(true);
    await expect(parentRepository.read("p")).rejects.toThrow(NotFoundError);
    expect(await exists(childRepository, "a")).toBe(false);
    expect(await exists(childRepository, "b")).toBe(true);

    const opCtx = operationContext(ctx, OperationKeys.DELETE, RepoO2MParent);
    const aKey = getPopulateKey(RepoO2MParent.name, key, "a");
    const bKey = getPopulateKey(RepoO2MParent.name, key, "b");
    expect(cacheOf(opCtx)).not.toHaveProperty([aKey]);
    expect(cacheOf(opCtx)).toHaveProperty([bKey]);
  });

  it("bidirectional oneToMany create/update/delete behaves like the owning side", async () => {
    const bidiParent = new Repository(adapter, RepoBidiO2MParent);
    const bidiChild = new Repository(adapter, RepoBidiO2MChild);
    const bidiKey = "children";
    const bidiMeta = relationMeta(RepoBidiO2MParent, bidiKey);

    await bidiParent.create(
      new RepoBidiO2MParent({
        id: "p",
        children: [
          child(RepoBidiO2MChild, "a"),
          child(RepoBidiO2MChild, "b"),
        ],
      })
    );
    expect(await exists(bidiChild, "a")).toBe(true);
    expect(await exists(bidiChild, "b")).toBe(true);

    const updateCtx = await newContext(
      adapter,
      OperationKeys.UPDATE,
      RepoBidiO2MParent
    );
    await bidiParent.update(
      new RepoBidiO2MParent({ id: "p", children: ["a"] }),
      updateCtx
    );
    expect(await exists(bidiChild, "b")).toBe(false);
    expect(await exists(bidiChild, "a")).toBe(true);

    const deleteCtx = await newContext(
      adapter,
      OperationKeys.DELETE,
      RepoBidiO2MParent
    );
    await seed(deleteCtx, new RepoBidiO2MParent({ id: "p" }), bidiKey, [
      ["a", child(RepoBidiO2MChild, "a")],
    ]);
    await bidiParent.delete("p", deleteCtx);
    expect(await exists(bidiChild, "a")).toBe(false);
    expect(cacheOf(operationContext(deleteCtx, OperationKeys.DELETE, RepoBidiO2MParent)))
      .not.toHaveProperty([getPopulateKey(RepoBidiO2MParent.name, bidiKey, "a")]);
    // the inverse @manyToOne is declared populate:false, so it owns no populate cache
    expect(bidiMeta.populate).toBe(true);
    expect(relationMeta(RepoBidiO2MChild, "parent").populate).toBe(false);
  });
});

/* -------------------------------------------------------------------------- */
/*                                 manyToOne                                  */
/* -------------------------------------------------------------------------- */

describe("@manyToOne cascade through Repository", () => {
  let adapter: RamAdapter;
  let childRepository: Repository<RepoM2OChild>;
  let parentRepository: Repository<RepoM2OParent>;
  const key = "parent";

  beforeEach(() => {
    adapter = new RamAdapter(undefined, nextAlias());
    childRepository = new Repository(adapter, RepoM2OChild);
    parentRepository = new Repository(adapter, RepoM2OParent);
  });

  it("cascade create persists the referenced parent and seeds the cache", async () => {
    const ctx = await newContext(adapter, OperationKeys.CREATE, RepoM2OChild);
    await childRepository.create(
      new RepoM2OChild({
        id: "c",
        name: "c",
        parent: child(RepoM2OParent, "p1"),
      }),
      ctx
    );

    expect(await exists(parentRepository, "p1")).toBe(true);
    const opCtx = operationContext(ctx, OperationKeys.CREATE, RepoM2OChild);
    expect(cacheOf(opCtx)).toHaveProperty(
      [getPopulateKey(RepoM2OChild.name, key, "p1")]
    );
  });

  it("cascade create from an existing id reads the referenced parent and seeds the cache", async () => {
    await parentRepository.create(child(RepoM2OParent, "p0", "db-p0"));

    const ctx = await newContext(adapter, OperationKeys.CREATE, RepoM2OChild);
    await childRepository.create(
      new RepoM2OChild({ id: "c", name: "c", parent: "p0" }),
      ctx
    );

    expect(await exists(parentRepository, "p0")).toBe(true);
    expect((await parentRepository.read("p0")).name).toBe("db-p0");
    expect((await readRow(adapter, RepoM2OChild, "c")).parent).toBe("p0");

    const opCtx = operationContext(ctx, OperationKeys.CREATE, RepoM2OChild);
    const p0Key = getPopulateKey(RepoM2OChild.name, key, "p0");
    expect(cacheOf(opCtx)).toHaveProperty([p0Key]);

    const sentinel = child(RepoM2OParent, "p0", "from-cache");
    opCtx.accumulate({
      cacheForPopulate: { ...cacheOf(opCtx), [p0Key]: sentinel },
    });
    const served = await populateAsOne(
      childRepository,
      opCtx,
      relationMeta(RepoM2OChild, key),
      key,
      "p0",
      RepoM2OChild
    );
    expect(served.name).toBe("from-cache");
  });

  it("update retargets to a new parent; the old parent is retained (documented deviation)", async () => {
    await parentRepository.create(child(RepoM2OParent, "p1"));
    await parentRepository.create(child(RepoM2OParent, "p2"));
    await childRepository.create(
      new RepoM2OChild({ id: "c", name: "c", parent: "p1" })
    );

    const ctx = await newContext(adapter, OperationKeys.UPDATE, RepoM2OChild);
    await seed(ctx, new RepoM2OChild({ id: "c" }), key, [
      ["p1", child(RepoM2OParent, "p1")],
    ]);
    await childRepository.update(
      new RepoM2OChild({
        id: "c",
        name: "c",
        parent: child(RepoM2OParent, "p2"),
      }),
      ctx
    );

    expect(await exists(parentRepository, "p2")).toBe(true);
    // No cascadeDelete is wired for @manyToOne, so retargeting does not
    // orphan-delete or evict the previously referenced parent.
    expect(await exists(parentRepository, "p1")).toBe(true);
    const opCtx = operationContext(ctx, OperationKeys.UPDATE, RepoM2OChild);
    expect(cacheOf(opCtx)).toHaveProperty(
      [getPopulateKey(RepoM2OChild.name, key, "p2")]
    );
    expect(cacheOf(opCtx)).toHaveProperty(
      [getPopulateKey(RepoM2OChild.name, key, "p1")]
    );
  });

  it("update with update:NONE retargets the FK without cascade-updating and retains the old parent", async () => {
    const noUpdateRepository = new Repository(adapter, RepoM2ONoUpdateChild);
    await parentRepository.create(child(RepoM2OParent, "p1", "orig-p1"));
    await parentRepository.create(child(RepoM2OParent, "p2", "orig-p2"));
    await noUpdateRepository.create(
      new RepoM2ONoUpdateChild({ id: "c", name: "c", parent: "p1" })
    );

    const ctx = await newContext(
      adapter,
      OperationKeys.UPDATE,
      RepoM2ONoUpdateChild
    );
    const noUpdateMeta = relationMeta(RepoM2ONoUpdateChild, key);
    await seed(ctx, new RepoM2ONoUpdateChild({ id: "c", name: "c" }), key, [
      ["p1", child(RepoM2OParent, "p1", "cache-p1")],
    ]);
    await noUpdateRepository.update(
      new RepoM2ONoUpdateChild({ id: "c", name: "c", parent: "p2" }),
      ctx
    );

    // update:NONE does not cascade an update; both parents are retained
    expect((await parentRepository.read("p2")).name).toBe("orig-p2");
    expect(await exists(parentRepository, "p1")).toBe(true);
    expect((await readRow(adapter, RepoM2ONoUpdateChild, "c")).parent).toBe(
      "p2"
    );

    const opCtx = operationContext(
      ctx,
      OperationKeys.UPDATE,
      RepoM2ONoUpdateChild
    );
    const p1Key = getPopulateKey(RepoM2ONoUpdateChild.name, key, "p1");
    const p2Key = getPopulateKey(RepoM2ONoUpdateChild.name, key, "p2");
    expect(cacheOf(opCtx)).toHaveProperty([p1Key]);
    expect(cacheOf(opCtx)).not.toHaveProperty([p2Key]);

    const served = await populateAsOne(
      noUpdateRepository,
      opCtx,
      { ...noUpdateMeta, populate: true },
      key,
      "p1",
      RepoM2ONoUpdateChild
    );
    expect(served.name).toBe("cache-p1");
  });

  it("child delete cascade-deletes the referenced parent and evicts its cache", async () => {
    await parentRepository.create(child(RepoM2OParent, "p"));
    await childRepository.create(
      new RepoM2OChild({ id: "c", name: "c", parent: "p" })
    );

    const ctx = await newContext(adapter, OperationKeys.DELETE, RepoM2OChild);
    await seed(ctx, new RepoM2OChild({ id: "c" }), key, [
      ["p", child(RepoM2OParent, "p")],
    ]);
    await childRepository.delete("c", ctx);

    expect(await exists(childRepository, "c")).toBe(false);
    expect(await exists(parentRepository, "p")).toBe(false);
    const opCtx = operationContext(ctx, OperationKeys.DELETE, RepoM2OChild);
    expect(cacheOf(opCtx)).not.toHaveProperty(
      [getPopulateKey(RepoM2OChild.name, key, "p")]
    );
  });

  it("child delete with delete:NONE retains the parent and its cache", async () => {
    const noDeleteRepository = new Repository(adapter, RepoM2ONoDeleteChild);
    await parentRepository.create(child(RepoM2OParent, "p", "db-p"));
    await noDeleteRepository.create(
      new RepoM2ONoDeleteChild({ id: "c", name: "c", parent: "p" })
    );

    const ctx = await newContext(
      adapter,
      OperationKeys.DELETE,
      RepoM2ONoDeleteChild
    );
    const noDeleteMeta = relationMeta(RepoM2ONoDeleteChild, key);
    await seed(ctx, new RepoM2ONoDeleteChild({ id: "c", name: "c" }), key, [
      ["p", child(RepoM2OParent, "p", "cache-p")],
    ]);
    await noDeleteRepository.delete("c", ctx);

    expect(await exists(noDeleteRepository, "c")).toBe(false);
    expect(await exists(parentRepository, "p")).toBe(true);
    expect((await parentRepository.read("p")).name).toBe("db-p");

    const opCtx = operationContext(
      ctx,
      OperationKeys.DELETE,
      RepoM2ONoDeleteChild
    );
    const pKey = getPopulateKey(RepoM2ONoDeleteChild.name, key, "p");
    expect(cacheOf(opCtx)).toHaveProperty([pKey]);

    const served = await populateAsOne(
      noDeleteRepository,
      opCtx,
      noDeleteMeta,
      key,
      "p",
      RepoM2ONoDeleteChild
    );
    expect(served.name).toBe("cache-p");
  });

  it("failed parent delete keeps child, parent and cache", async () => {
    await parentRepository.create(child(RepoM2OParent, "p"));
    await childRepository.create(
      new RepoM2OChild({ id: "c", name: "c", parent: "p" })
    );

    const ctx = await newContext(adapter, OperationKeys.DELETE, RepoM2OChild);
    await seed(ctx, new RepoM2OChild({ id: "c" }), key, [
      ["p", child(RepoM2OParent, "p")],
    ]);

    const original = adapter.delete.bind(adapter);
    const error = new Error("m2o parent delete failure");
    const spy = jest
      .spyOn(adapter, "delete")
      .mockImplementation(async (clazz: any, id: any, ...rest: any[]) => {
        if (clazz === RepoM2OParent) throw error;
        return original(clazz, id, ...rest);
      });

    try {
      await expect(childRepository.delete("c", ctx)).rejects.toThrow(
        error.message
      );
    } finally {
      spy.mockRestore();
    }

    expect(await exists(childRepository, "c")).toBe(true);
    expect(await exists(parentRepository, "p")).toBe(true);
    const opCtx = operationContext(ctx, OperationKeys.DELETE, RepoM2OChild);
    expect(cacheOf(opCtx)).toHaveProperty(
      [getPopulateKey(RepoM2OChild.name, key, "p")]
    );
  });
});

/* -------------------------------------------------------------------------- */
/*                                 manyToMany                                 */
/* -------------------------------------------------------------------------- */

describe("@manyToMany cascade through Repository", () => {
  let adapter: RamAdapter;
  let parentRepository: Repository<RepoM2MParent>;
  let noDeleteRepository: Repository<RepoM2MNoDeleteParent>;
  let childRepository: Repository<RepoM2MChild>;
  const key = "children";
  const meta = (): any => relationMeta(RepoM2MParent, key);
  const noDeleteMeta = (): any => relationMeta(RepoM2MNoDeleteParent, key);

  beforeEach(() => {
    adapter = new RamAdapter(undefined, nextAlias());
    parentRepository = new Repository(adapter, RepoM2MParent);
    noDeleteRepository = new Repository(adapter, RepoM2MNoDeleteParent);
    childRepository = new Repository(adapter, RepoM2MChild);
  });

  it("cascade create from an id array inserts junction rows and caches each child", async () => {
    await childRepository.create(child(RepoM2MChild, "a"));
    await childRepository.create(child(RepoM2MChild, "b"));

    const ctx = await newContext(adapter, OperationKeys.CREATE, RepoM2MParent);
    await parentRepository.create(
      new RepoM2MParent({ id: "p", children: ["a", "b"] }),
      ctx
    );

    const { rows, fkB } = await junctionRows(
      adapter,
      RepoM2MParent,
      RepoM2MChild,
      meta(),
      "p"
    );
    expect(rows.map((r) => `${r[fkB]}`).sort()).toEqual(["a", "b"]);

    const opCtx = operationContext(ctx, OperationKeys.CREATE, RepoM2MParent);
    expect(cacheOf(opCtx)).toHaveProperty(
      [getPopulateKey(RepoM2MParent.name, key, "a")]
    );
    expect(cacheOf(opCtx)).toHaveProperty(
      [getPopulateKey(RepoM2MParent.name, key, "b")]
    );
  });

  it("cascade create from a model array persists the children and links them", async () => {
    const ctx = await newContext(adapter, OperationKeys.CREATE, RepoM2MParent);
    await parentRepository.create(
      new RepoM2MParent({
        id: "p",
        children: [
          child(RepoM2MChild, "m1"),
          child(RepoM2MChild, "m2"),
        ],
      }),
      ctx
    );

    expect(await exists(childRepository, "m1")).toBe(true);
    expect(await exists(childRepository, "m2")).toBe(true);
    const { rows, fkB } = await junctionRows(
      adapter,
      RepoM2MParent,
      RepoM2MChild,
      meta(),
      "p"
    );
    expect(rows.map((r) => `${r[fkB]}`).sort()).toEqual(["m1", "m2"]);

    const opCtx = operationContext(ctx, OperationKeys.CREATE, RepoM2MParent);
    const m1Key = getPopulateKey(RepoM2MParent.name, key, "m1");
    const m2Key = getPopulateKey(RepoM2MParent.name, key, "m2");
    expect(cacheOf(opCtx)).toHaveProperty([m1Key]);
    expect(cacheOf(opCtx)).toHaveProperty([m2Key]);

    const served = await populateAsArray(
      parentRepository,
      opCtx,
      meta(),
      key,
      ["m1", "m2"],
      RepoM2MParent
    );
    expect(served.map((m) => m.id).sort()).toEqual(["m1", "m2"]);
  });

  it("update retains, removes and adds junction rows; orphan-deletes removed children", async () => {
    await childRepository.create(child(RepoM2MChild, "a"));
    await childRepository.create(child(RepoM2MChild, "b"));
    await childRepository.create(child(RepoM2MChild, "c"));
    await parentRepository.create(
      new RepoM2MParent({ id: "p", children: ["a", "b"] })
    );

    const ctx = await newContext(adapter, OperationKeys.UPDATE, RepoM2MParent);
    await seed(ctx, new RepoM2MParent({ id: "p" }), key, [
      ["a", child(RepoM2MChild, "a")],
      ["b", child(RepoM2MChild, "b")],
    ]);
    await parentRepository.update(
      new RepoM2MParent({ id: "p", children: ["a", "c"] }),
      ctx
    );

    const { rows, fkB } = await junctionRows(
      adapter,
      RepoM2MParent,
      RepoM2MChild,
      meta(),
      "p"
    );
    expect(rows.map((r) => `${r[fkB]}`).sort()).toEqual(["a", "c"]);

    expect(await exists(childRepository, "a")).toBe(true);
    expect(await exists(childRepository, "b")).toBe(false);
    expect(await exists(childRepository, "c")).toBe(true);

    const opCtx = operationContext(ctx, OperationKeys.UPDATE, RepoM2MParent);
    const aKey = getPopulateKey(RepoM2MParent.name, key, "a");
    const bKey = getPopulateKey(RepoM2MParent.name, key, "b");
    expect(cacheOf(opCtx)).toHaveProperty([aKey]);
    expect(cacheOf(opCtx)).not.toHaveProperty([bKey]);

    const sentinel = child(RepoM2MChild, "a", "from-cache");
    opCtx.accumulate({
      cacheForPopulate: { ...cacheOf(opCtx), [aKey]: sentinel },
    });
    const served = await populateAsArray(
      parentRepository,
      opCtx,
      meta(),
      key,
      ["a"],
      RepoM2MParent
    );
    expect(served[0].name).toBe("from-cache");
  });

  it("update without cascade delete unlinks removed rows but keeps the models", async () => {
    await childRepository.create(child(RepoM2MChild, "a", "db-a"));
    await childRepository.create(child(RepoM2MChild, "b", "db-b"));
    await noDeleteRepository.create(
      new RepoM2MNoDeleteParent({ id: "p", children: ["a", "b"] })
    );

    const ctx = await newContext(
      adapter,
      OperationKeys.UPDATE,
      RepoM2MNoDeleteParent
    );
    await seed(ctx, new RepoM2MNoDeleteParent({ id: "p" }), key, [
      ["a", child(RepoM2MChild, "a", "cache-a")],
      ["b", child(RepoM2MChild, "b", "cache-b")],
    ]);
    await noDeleteRepository.update(
      new RepoM2MNoDeleteParent({ id: "p", children: ["a"] }),
      ctx
    );

    // delete:NONE retains the removed model, but the junction row and its
    // same-context populate entry are still cleaned up.
    expect(await exists(childRepository, "b")).toBe(true);
    expect((await childRepository.read("b")).name).toBe("db-b");
    const { rows, fkB } = await junctionRows(
      adapter,
      RepoM2MNoDeleteParent,
      RepoM2MChild,
      noDeleteMeta(),
      "p"
    );
    expect(rows.map((r) => `${r[fkB]}`)).toEqual(["a"]);

    const opCtx = operationContext(
      ctx,
      OperationKeys.UPDATE,
      RepoM2MNoDeleteParent
    );
    const aKey = getPopulateKey(RepoM2MNoDeleteParent.name, key, "a");
    const bKey = getPopulateKey(RepoM2MNoDeleteParent.name, key, "b");
    expect(cacheOf(opCtx)).toHaveProperty([aKey]);
    expect(cacheOf(opCtx)).not.toHaveProperty([bKey]);

    const served = await populateAsArray(
      noDeleteRepository,
      opCtx,
      noDeleteMeta(),
      key,
      ["a"],
      RepoM2MNoDeleteParent
    );
    expect(served[0].name).toBe("cache-a");
  });

  it("partial update omitting the relation preserves junction rows, children and populate cache", async () => {
    // SAA-2410 F2 regression: a partial update that omits the relation must
    // not be read as an explicit empty relation. Pre-fix, manyToManyOnUpdate
    // treated the missing value as `[]`, unlinked every junction row and
    // cascade-deleted (and cache-evicted) every related child.
    await childRepository.create(child(RepoM2MChild, "a", "db-a"));
    await childRepository.create(child(RepoM2MChild, "b", "db-b"));
    await parentRepository.create(
      new RepoM2MParent({ id: "p", children: ["a", "b"] })
    );

    const ctx = await newContext(adapter, OperationKeys.UPDATE, RepoM2MParent);
    // Warm the same-context populate cache with distinguishable sentinels so a
    // served value proves the cache entry survived instead of a repo fallback.
    await seed(ctx, new RepoM2MParent({ id: "p" }), key, [
      ["a", child(RepoM2MChild, "a", "cache-a")],
      ["b", child(RepoM2MChild, "b", "cache-b")],
    ]);
    const warm = await populateAsArray(
      parentRepository,
      ctx,
      meta(),
      key,
      ["a", "b"],
      RepoM2MParent
    );
    expect(warm).toHaveLength(2);
    expect(warm.map((m) => m.name).sort()).toEqual(["cache-a", "cache-b"]);

    // Partial update: mergeForUpdate=false + applyUpdateValidation=true, and
    // the payload omits `children` entirely so `model.children` is undefined.
    // The mandatory BaseModel timestamps are carried so the non-merged payload
    // still validates; only the relation is absent.
    const persisted = await parentRepository.read("p");
    const partialPayload = {
      id: "p",
      createdAt: (persisted as any).createdAt,
      updatedAt: (persisted as any).updatedAt,
    };
    const partial = new RepoM2MParent(partialPayload as any);
    expect((partial as any)[key]).toBeUndefined();
    // Capture any pre-fix throw so the state assertions below still run and the
    // regression fails on the unlinked junction rows, not on the exception.
    let partialError: unknown;
    try {
      await parentRepository
        .override({ mergeForUpdate: false, applyUpdateValidation: true })
        .update(partial, ctx);
    } catch (e: unknown) {
      partialError = e;
    }

    // 1. both junction rows still exist
    const { rows, fkB } = await junctionRows(
      adapter,
      RepoM2MParent,
      RepoM2MChild,
      meta(),
      "p"
    );
    expect(rows.map((r) => `${r[fkB]}`).sort()).toEqual(["a", "b"]);

    // 2. both related child models still exist (cascade.delete is CASCADE, so a
    // spurious removal would have deleted them)
    expect(await exists(childRepository, "a")).toBe(true);
    expect(await exists(childRepository, "b")).toBe(true);

    // 3. the owner's populate cache is still intact and both children still
    // resolve from it (sentinel names prove cache-served, not repo-served)
    const opCtx = operationContext(ctx, OperationKeys.UPDATE, RepoM2MParent);
    const aKey = getPopulateKey(RepoM2MParent.name, key, "a");
    const bKey = getPopulateKey(RepoM2MParent.name, key, "b");
    expect(cacheOf(opCtx)).toHaveProperty([aKey]);
    expect(cacheOf(opCtx)).toHaveProperty([bKey]);
    const cached = await populateAsArray(
      parentRepository,
      opCtx,
      meta(),
      key,
      ["a", "b"],
      RepoM2MParent
    );
    expect(cached).toHaveLength(2);
    expect(cached.map((m) => m.name).sort()).toEqual(["cache-a", "cache-b"]);
    expect(partialError).toBeUndefined();

    // 4. Guard is not over-broad: an explicit clear on the same owner still
    // unlinks the junction rows and cascade-deletes the children.
    //
    // RamAdapter persists the whole owner row, so the unmerged partial update
    // above dropped the denormalized relation ids from the row even though the
    // guard kept the junction links. Restore those ids from the surviving
    // junction rows with handlers off (a junction-backed read) so the explicit
    // clear below has the old ids to diff against. This is test setup for the
    // RamAdapter's row-replacement semantics, not part of the guard behaviour.
    const current = await parentRepository.read("p");
    await parentRepository
      .override({
        mergeForUpdate: false,
        applyUpdateValidation: true,
        ignoreHandlers: true,
      })
      .update(
        new RepoM2MParent({
          id: "p",
          createdAt: (current as any).createdAt,
          updatedAt: (current as any).updatedAt,
          children: rows.map((r) => `${r[fkB]}`),
        } as any),
        ctx
      );

    await parentRepository
      .override({ mergeForUpdate: false, applyUpdateValidation: true })
      .update(
        new RepoM2MParent({
          ...partialPayload,
          children: [],
        } as any),
        ctx
      );

    const { rows: clearedRows } = await junctionRows(
      adapter,
      RepoM2MParent,
      RepoM2MChild,
      meta(),
      "p"
    );
    expect(clearedRows).toHaveLength(0);
    expect(await exists(childRepository, "a")).toBe(false);
    expect(await exists(childRepository, "b")).toBe(false);
  });

  it("cascade parent delete removes children, junction rows and populate cache", async () => {
    await childRepository.create(child(RepoM2MChild, "a"));
    await childRepository.create(child(RepoM2MChild, "b"));
    await parentRepository.create(
      new RepoM2MParent({ id: "p", children: ["a", "b"] })
    );

    const ctx = await newContext(adapter, OperationKeys.DELETE, RepoM2MParent);
    await seed(ctx, new RepoM2MParent({ id: "p" }), key, [
      ["a", child(RepoM2MChild, "a")],
      ["b", child(RepoM2MChild, "b")],
    ]);
    await parentRepository.delete("p", ctx);

    expect(await exists(parentRepository, "p")).toBe(false);
    expect(await exists(childRepository, "a")).toBe(false);
    expect(await exists(childRepository, "b")).toBe(false);
    const { rows: cascadeRows } = await junctionRows(
      adapter,
      RepoM2MParent,
      RepoM2MChild,
      meta(),
      "p"
    );
    expect(cascadeRows).toHaveLength(0);

    const opCtx = operationContext(ctx, OperationKeys.DELETE, RepoM2MParent);
    expect(cacheOf(opCtx)).not.toHaveProperty(
      [getPopulateKey(RepoM2MParent.name, key, "a")]
    );
    expect(cacheOf(opCtx)).not.toHaveProperty(
      [getPopulateKey(RepoM2MParent.name, key, "b")]
    );
    expect(stashOf(opCtx)).not.toHaveProperty(
      [getPopulateKey(RepoM2MParent.name, key, "a")]
    );
  });

  it("non-cascade parent delete keeps related models and their cache but clears junction rows", async () => {
    await childRepository.create(child(RepoM2MChild, "a"));
    await childRepository.create(child(RepoM2MChild, "b"));
    await noDeleteRepository.create(
      new RepoM2MNoDeleteParent({ id: "p", children: ["a", "b"] })
    );

    const ctx = await newContext(
      adapter,
      OperationKeys.DELETE,
      RepoM2MNoDeleteParent
    );
    await seed(ctx, new RepoM2MNoDeleteParent({ id: "p" }), key, [
      ["a", child(RepoM2MChild, "a")],
      ["b", child(RepoM2MChild, "b")],
    ]);
    await noDeleteRepository.delete("p", ctx);

    expect(await exists(noDeleteRepository, "p")).toBe(false);
    expect(await exists(childRepository, "a")).toBe(true);
    expect(await exists(childRepository, "b")).toBe(true);
    const { rows: nonCascadeRows } = await junctionRows(
      adapter,
      RepoM2MNoDeleteParent,
      RepoM2MChild,
      noDeleteMeta(),
      "p"
    );
    expect(nonCascadeRows).toHaveLength(0);

    const opCtx = operationContext(
      ctx,
      OperationKeys.DELETE,
      RepoM2MNoDeleteParent
    );
    expect(cacheOf(opCtx)).toHaveProperty(
      [getPopulateKey(RepoM2MNoDeleteParent.name, key, "a")]
    );
  });

  it("partial failed delete unlinks and evicts only confirmed-deleted children", async () => {
    await childRepository.create(child(RepoM2MChild, "a"));
    await childRepository.create(child(RepoM2MChild, "b"));
    await parentRepository.create(
      new RepoM2MParent({ id: "p", children: ["a", "b"] })
    );

    const ctx = await newContext(adapter, OperationKeys.DELETE, RepoM2MParent);
    await seed(ctx, new RepoM2MParent({ id: "p" }), key, [
      ["a", child(RepoM2MChild, "a")],
      ["b", child(RepoM2MChild, "b")],
    ]);

    const original = adapter.deleteAll.bind(adapter);
    const error = new Error("partial m2m deleteAll failure");
    const spy = jest
      .spyOn(adapter, "deleteAll")
      .mockImplementation(async (clazz: any, ids: any[], ...rest: any[]) => {
        if (clazz === RepoM2MChild && ids.length > 1) {
          await original(clazz, [ids[0]], ...rest);
          throw error;
        }
        return original(clazz, ids, ...rest);
      });

    try {
      await expect(parentRepository.delete("p", ctx)).rejects.toThrow(
        error.message
      );
    } finally {
      spy.mockRestore();
    }

    // The parent row itself survives; a repository read of it fails only because
    // the partially cascaded child is gone, so check the raw adapter row.
    expect(await rowExists(adapter, RepoM2MParent, "p")).toBe(true);
    await expect(parentRepository.read("p")).rejects.toThrow(NotFoundError);
    expect(await exists(childRepository, "a")).toBe(false);
    expect(await exists(childRepository, "b")).toBe(true);

    const { rows, fkB } = await junctionRows(
      adapter,
      RepoM2MParent,
      RepoM2MChild,
      meta(),
      "p"
    );
    expect(rows.map((r) => `${r[fkB]}`)).toEqual(["b"]);

    const opCtx = operationContext(ctx, OperationKeys.DELETE, RepoM2MParent);
    const aKey = getPopulateKey(RepoM2MParent.name, key, "a");
    const bKey = getPopulateKey(RepoM2MParent.name, key, "b");
    expect(cacheOf(opCtx)).not.toHaveProperty([aKey]);
    expect(cacheOf(opCtx)).toHaveProperty([bKey]);
  });

  it("direct child delete does not evict the parent cache; evictModelForPopulate is required", async () => {
    await childRepository.create(child(RepoM2MChild, "a"));
    const parent = new RepoM2MParent({ id: "p", children: ["a"] });
    await parentRepository.create(parent);

    const ctx = await newContext(adapter, OperationKeys.DELETE, RepoM2MChild);
    const cacheKey = getPopulateKey(RepoM2MParent.name, key, "a");
    await cacheModelForPopulate(ctx, parent, key, "a", child(RepoM2MChild, "a"));

    await childRepository.delete("a", ctx);
    expect(await exists(childRepository, "a")).toBe(false);
    // documented limitation: a direct child delete cannot know its owners
    expect(cacheOf(ctx)).toHaveProperty([cacheKey]);

    await evictModelForPopulate(ctx, parent, key, "a");
    expect(cacheOf(ctx)).not.toHaveProperty([cacheKey]);
    await expect(
      populateAsArray(
        parentRepository,
        ctx,
        meta(),
        key,
        ["a"],
        RepoM2MParent
      )
    ).rejects.toThrow(NotFoundError);
  });

  it("bidirectional manyToMany uses a distinct junction table per owning side", async () => {
    const userRepository = new Repository(adapter, RepoBidiM2MUser);
    const roleRepository = new Repository(adapter, RepoBidiM2MRole);

    await userRepository.create(
      new RepoBidiM2MUser({
        id: "u",
        name: "u",
        roles: [
          child(RepoBidiM2MRole, "r1", "r1"),
          child(RepoBidiM2MRole, "r2", "r2"),
        ],
      })
    );

    const userJunction = await junctionRows(
      adapter,
      RepoBidiM2MUser,
      RepoBidiM2MRole,
      relationMeta(RepoBidiM2MUser, "roles"),
      "u"
    );
    expect(
      userJunction.rows.map((r) => `${r[userJunction.fkB]}`).sort()
    ).toEqual(["r1", "r2"]);

    // the inverse side owns its own junction table and is still empty here
    const inverseJunction = await junctionRows(
      adapter,
      RepoBidiM2MRole,
      RepoBidiM2MUser,
      relationMeta(RepoBidiM2MRole, "users"),
      "r1"
    );
    expect(inverseJunction.rows).toHaveLength(0);

    await roleRepository.update(
      new RepoBidiM2MRole({ id: "r1", name: "r1", users: ["u"] })
    );
    const inverseAfter = await junctionRows(
      adapter,
      RepoBidiM2MRole,
      RepoBidiM2MUser,
      relationMeta(RepoBidiM2MRole, "users"),
      "r1"
    );
    expect(inverseAfter.rows.map((r) => `${r[inverseAfter.fkB]}`)).toEqual([
      "u",
    ]);

    expect(relationMeta(RepoBidiM2MUser, "roles").populate).toBe(true);
    expect(relationMeta(RepoBidiM2MRole, "users").populate).toBe(false);
  });
});

/* -------------------------------------------------------------------------- */
/*    SAA-2424: single-relation null removal vs undefined retain-and-cascade   */
/* -------------------------------------------------------------------------- */

describe("SAA-2424 null vs undefined single-relation semantics", () => {
  let adapter: RamAdapter;
  const key = "child";

  beforeEach(() => {
    adapter = new RamAdapter(undefined, nextAlias());
  });

  it("oneToOne explicit null with delete:CASCADE clears the relation, deletes the old child and evicts its cache", async () => {
    const parentRepository = new Repository(adapter, RepoO2OParent);
    const childRepository = new Repository(adapter, RepoO2OChild);
    const meta = relationMeta(RepoO2OParent, key);
    await childRepository.create(child(RepoO2OChild, "c1", "db-c1"));
    await parentRepository.create(
      new RepoO2OParent({ id: "p", child: "c1" })
    );

    const ctx = await newContext(adapter, OperationKeys.UPDATE, RepoO2OParent);
    const cacheKey = getPopulateKey(RepoO2OParent.name, key, "c1");
    await seed(ctx, new RepoO2OParent({ id: "p" }), key, [
      ["c1", child(RepoO2OChild, "c1", "cache-c1")],
    ]);
    await parentRepository.update(
      new RepoO2OParent({ id: "p", child: null as any }),
      ctx
    );

    expect((await readRow(adapter, RepoO2OParent, "p")).child).toBeNull();
    expect(await exists(childRepository, "c1")).toBe(false);

    const opCtx = operationContext(ctx, OperationKeys.UPDATE, RepoO2OParent);
    expect(cacheOf(opCtx)).not.toHaveProperty([cacheKey]);
    await expect(
      populateAsOne(
        parentRepository,
        opCtx,
        meta,
        key,
        "c1",
        RepoO2OParent
      )
    ).rejects.toThrow(NotFoundError);
  });

  it("oneToOne explicit null with delete:NONE clears the relation but retains the old child and its cache", async () => {
    const parentRepository = new Repository(adapter, RepoO2ONoDeleteParent);
    const childRepository = new Repository(adapter, RepoO2OChild);
    const meta = relationMeta(RepoO2ONoDeleteParent, key);
    await childRepository.create(child(RepoO2OChild, "c1", "db-c1"));
    await parentRepository.create(
      new RepoO2ONoDeleteParent({ id: "p", child: "c1" })
    );

    const ctx = await newContext(
      adapter,
      OperationKeys.UPDATE,
      RepoO2ONoDeleteParent
    );
    const cacheKey = getPopulateKey(RepoO2ONoDeleteParent.name, key, "c1");
    await seed(ctx, new RepoO2ONoDeleteParent({ id: "p" }), key, [
      ["c1", child(RepoO2OChild, "c1", "cache-c1")],
    ]);
    await parentRepository.update(
      new RepoO2ONoDeleteParent({ id: "p", child: null as any }),
      ctx
    );

    expect((await readRow(adapter, RepoO2ONoDeleteParent, "p")).child).toBeNull();
    expect(await exists(childRepository, "c1")).toBe(true);

    const opCtx = operationContext(
      ctx,
      OperationKeys.UPDATE,
      RepoO2ONoDeleteParent
    );
    expect(cacheOf(opCtx)).toHaveProperty([cacheKey]);
    const served = await populateAsOne(
      parentRepository,
      opCtx,
      meta,
      key,
      "c1",
      RepoO2ONoDeleteParent
    );
    expect(served.name).toBe("cache-c1");
  });

  it("oneToOne undefined via partial update with update:CASCADE retains the relation and cascades on it", async () => {
    const parentRepository = new Repository(adapter, RepoO2OParent);
    const childRepository = new Repository(adapter, RepoO2OChild);
    const meta = relationMeta(RepoO2OParent, key);
    await childRepository.create(child(RepoO2OChild, "c1", "db-c1"));
    await parentRepository.create(
      new RepoO2OParent({ id: "p", child: "c1" })
    );

    const persisted = await parentRepository.read("p");
    const partial = new RepoO2OParent({
      id: "p",
      createdAt: (persisted as any).createdAt,
      updatedAt: (persisted as any).updatedAt,
    } as any);
    expect((partial as any)[key]).toBeUndefined();

    const ctx = await newContext(adapter, OperationKeys.UPDATE, RepoO2OParent);
    await parentRepository
      .override({ mergeForUpdate: false, applyUpdateValidation: true })
      .update(partial, ctx);

    // pre-fix the omitted relation is dropped instead of restored
    expect((await readRow(adapter, RepoO2OParent, "p")).child).toBe("c1");
    expect(await exists(childRepository, "c1")).toBe(true);

    const opCtx = operationContext(ctx, OperationKeys.UPDATE, RepoO2OParent);
    const cacheKey = getPopulateKey(RepoO2OParent.name, key, "c1");
    expect(cacheOf(opCtx)).toHaveProperty([cacheKey]);
    const served = await populateAsOne(
      parentRepository,
      opCtx,
      meta,
      key,
      "c1",
      RepoO2OParent
    );
    expect(served.id).toBe("c1");
    expect(served.name).toBe("db-c1");
  });

  it("oneToOne undefined via partial update with update:NONE retains the relation without cascading", async () => {
    const parentRepository = new Repository(adapter, RepoO2ONoUpdateParent);
    const childRepository = new Repository(adapter, RepoO2OChild);
    const meta = relationMeta(RepoO2ONoUpdateParent, key);
    await childRepository.create(child(RepoO2OChild, "c1", "db-c1"));
    await parentRepository.create(
      new RepoO2ONoUpdateParent({ id: "p", child: "c1" })
    );

    const persisted = await parentRepository.read("p");
    const partial = new RepoO2ONoUpdateParent({
      id: "p",
      createdAt: (persisted as any).createdAt,
      updatedAt: (persisted as any).updatedAt,
    } as any);

    const ctx = await newContext(
      adapter,
      OperationKeys.UPDATE,
      RepoO2ONoUpdateParent
    );
    const cacheKey = getPopulateKey(RepoO2ONoUpdateParent.name, key, "c1");
    await seed(ctx, new RepoO2ONoUpdateParent({ id: "p" }), key, [
      ["c1", child(RepoO2OChild, "c1", "cache-c1")],
    ]);
    await parentRepository
      .override({ mergeForUpdate: false, applyUpdateValidation: true })
      .update(partial, ctx);

    expect((await readRow(adapter, RepoO2ONoUpdateParent, "p")).child).toBe(
      "c1"
    );
    expect((await parentRepository.read("p")).child).toBe("c1");
    expect(await exists(childRepository, "c1")).toBe(true);

    const opCtx = operationContext(
      ctx,
      OperationKeys.UPDATE,
      RepoO2ONoUpdateParent
    );
    expect(cacheOf(opCtx)).toHaveProperty([cacheKey]);
    const served = await populateAsOne(
      parentRepository,
      opCtx,
      { ...meta, populate: true },
      key,
      "c1",
      RepoO2ONoUpdateParent
    );
    expect(served.name).toBe("cache-c1");
  });

  it("manyToOne explicit null clears the FK but retains the old parent and its cache", async () => {
    const childRepository = new Repository(adapter, RepoM2OChild);
    const parentRepository = new Repository(adapter, RepoM2OParent);
    const manyKey = "parent";
    const meta = relationMeta(RepoM2OChild, manyKey);
    await parentRepository.create(child(RepoM2OParent, "p1", "db-p1"));
    await childRepository.create(
      new RepoM2OChild({ id: "c", name: "c", parent: "p1" })
    );

    const ctx = await newContext(adapter, OperationKeys.UPDATE, RepoM2OChild);
    const cacheKey = getPopulateKey(RepoM2OChild.name, manyKey, "p1");
    await seed(ctx, new RepoM2OChild({ id: "c", name: "c" }), manyKey, [
      ["p1", child(RepoM2OParent, "p1", "cache-p1")],
    ]);
    await childRepository.update(
      new RepoM2OChild({ id: "c", name: "c", parent: null as any }),
      ctx
    );

    expect((await readRow(adapter, RepoM2OChild, "c")).parent).toBeNull();
    expect(await exists(parentRepository, "p1")).toBe(true);

    const opCtx = operationContext(ctx, OperationKeys.UPDATE, RepoM2OChild);
    expect(cacheOf(opCtx)).toHaveProperty([cacheKey]);
    const served = await populateAsOne(
      childRepository,
      opCtx,
      meta,
      manyKey,
      "p1",
      RepoM2OChild
    );
    expect(served.name).toBe("cache-p1");
  });

  it("manyToOne undefined via partial update with update:CASCADE retains the relation and cascades on it", async () => {
    const childRepository = new Repository(adapter, RepoM2OChild);
    const parentRepository = new Repository(adapter, RepoM2OParent);
    const manyKey = "parent";
    const meta = relationMeta(RepoM2OChild, manyKey);
    await parentRepository.create(child(RepoM2OParent, "p1", "db-p1"));
    await childRepository.create(
      new RepoM2OChild({ id: "c", name: "c", parent: "p1" })
    );

    const persisted = await childRepository.read("c");
    const partial = new RepoM2OChild({
      id: "c",
      name: (persisted as any).name,
      createdAt: (persisted as any).createdAt,
      updatedAt: (persisted as any).updatedAt,
    } as any);
    expect((partial as any)[manyKey]).toBeUndefined();

    const ctx = await newContext(adapter, OperationKeys.UPDATE, RepoM2OChild);
    await childRepository
      .override({ mergeForUpdate: false, applyUpdateValidation: true })
      .update(partial, ctx);

    // pre-fix the omitted relation is dropped instead of restored
    expect((await readRow(adapter, RepoM2OChild, "c")).parent).toBe("p1");
    expect(await exists(parentRepository, "p1")).toBe(true);

    const opCtx = operationContext(ctx, OperationKeys.UPDATE, RepoM2OChild);
    const cacheKey = getPopulateKey(RepoM2OChild.name, manyKey, "p1");
    expect(cacheOf(opCtx)).toHaveProperty([cacheKey]);
    const served = await populateAsOne(
      childRepository,
      opCtx,
      meta,
      manyKey,
      "p1",
      RepoM2OChild
    );
    expect(served.id).toBe("p1");
    expect(served.name).toBe("db-p1");
  });

  it("manyToOne undefined via partial update with update:NONE retains the relation without cascading", async () => {
    const childRepository = new Repository(adapter, RepoM2ONoUpdateChild);
    const parentRepository = new Repository(adapter, RepoM2OParent);
    const manyKey = "parent";
    const meta = relationMeta(RepoM2ONoUpdateChild, manyKey);
    await parentRepository.create(child(RepoM2OParent, "p1", "db-p1"));
    await childRepository.create(
      new RepoM2ONoUpdateChild({ id: "c", name: "c", parent: "p1" })
    );

    const persisted = await childRepository.read("c");
    const partial = new RepoM2ONoUpdateChild({
      id: "c",
      name: (persisted as any).name,
      createdAt: (persisted as any).createdAt,
      updatedAt: (persisted as any).updatedAt,
    } as any);

    const ctx = await newContext(
      adapter,
      OperationKeys.UPDATE,
      RepoM2ONoUpdateChild
    );
    const cacheKey = getPopulateKey(RepoM2ONoUpdateChild.name, manyKey, "p1");
    await seed(ctx, new RepoM2ONoUpdateChild({ id: "c", name: "c" }), manyKey, [
      ["p1", child(RepoM2OParent, "p1", "cache-p1")],
    ]);
    await childRepository
      .override({ mergeForUpdate: false, applyUpdateValidation: true })
      .update(partial, ctx);

    expect((await readRow(adapter, RepoM2ONoUpdateChild, "c")).parent).toBe(
      "p1"
    );
    expect((await childRepository.read("c")).parent).toBe("p1");
    expect(await exists(parentRepository, "p1")).toBe(true);

    const opCtx = operationContext(
      ctx,
      OperationKeys.UPDATE,
      RepoM2ONoUpdateChild
    );
    expect(cacheOf(opCtx)).toHaveProperty([cacheKey]);
    const served = await populateAsOne(
      childRepository,
      opCtx,
      { ...meta, populate: true },
      manyKey,
      "p1",
      RepoM2ONoUpdateChild
    );
    expect(served.name).toBe("cache-p1");
  });
});

/* -------------------------------------------------------------------------- */
/*   SAA-2427: explicit-null fail-first sensitivity                           */
/* -------------------------------------------------------------------------- */

/*
 * SAA-2422 proved the null-vs-undefined contract above, but the three
 * explicit-`null` cases still passed on the pre-fix tree because null removal
 * predated the fix. These tests neutralise the null branch at runtime --
 * restoring the stored relation from `oldModel` exactly as the old
 * `undefined`-only code did -- and prove the same repository-level assertions
 * then fail, while the guarded tree still passes them.
 */

type RelationUpdateHandler = (
  this: any,
  context: any,
  data: any,
  key: any,
  model: any,
  oldModel?: any
) => Promise<void>;

type NullSensitivityScene = {
  modelCtor: any;
  key: string;
  handlerName: "oneToOneOnUpdate" | "manyToOneOnUpdate";
  prepare: (adapter: RamAdapter) => Promise<{
    run: () => Promise<void>;
    verify: () => Promise<void>;
    regression: () => Promise<void>;
  }>;
};

function replaceRegisteredUpdateHandler(
  modelCtor: any,
  prop: string,
  handlerName: string,
  replacement: RelationUpdateHandler
): RelationUpdateHandler {
  const operation = `${OperationKeys.ON}${OperationKeys.UPDATE}`;
  const registry = (Operations as any).registry;
  const byFlavour = registry?.cache?.[modelCtor.name]?.[prop]?.[operation];
  if (!byFlavour)
    throw new Error(
      `No registered ${operation} handlers for ${modelCtor.name}.${prop}`
    );
  for (const flavour of Object.keys(byFlavour)) {
    const bucket = byFlavour[flavour];
    if (bucket && typeof bucket[handlerName] === "function") {
      const original = bucket[handlerName] as RelationUpdateHandler;
      bucket[handlerName] = replacement;
      return original;
    }
  }
  throw new Error(
    `No registered ${handlerName} handler for ${modelCtor.name}.${prop}`
  );
}

async function runWithNeutralizedNullHandler(
  scene: NullSensitivityScene,
  run: () => Promise<void>
): Promise<number> {
  let calls = 0;
  const neutralized: RelationUpdateHandler = async function (
    this: any,
    context: any,
    data: any,
    key: any,
    model: any,
    oldModel?: any
  ): Promise<void> {
    calls += 1;
    const stored = oldModel ? oldModel[key] : undefined;
    if (model[key] === null && stored !== undefined && stored !== null) {
      // Pre-fix shape: an explicit null went down the same "omitted" branch
      // as undefined and had the previously stored relation restored.
      model[key] = stored;
    }
    return original.call(this, context, data, key, model, oldModel);
  };
  Object.defineProperty(neutralized, "name", { value: scene.handlerName });
  const original = replaceRegisteredUpdateHandler(
    scene.modelCtor,
    scene.key,
    scene.handlerName,
    neutralized
  );
  try {
    await run();
  } finally {
    replaceRegisteredUpdateHandler(
      scene.modelCtor,
      scene.key,
      scene.handlerName,
      original
    );
  }
  return calls;
}

async function runNullSensitivityScene(
  scene: NullSensitivityScene,
  neutralize: boolean
): Promise<{
  verify: () => Promise<void>;
  regression: () => Promise<void>;
  calls: number;
}> {
  const adapter = new RamAdapter(undefined, nextAlias());
  const { run, verify, regression } = await scene.prepare(adapter);
  if (!neutralize) {
    await run();
    return { verify, regression, calls: 0 };
  }
  const calls = await runWithNeutralizedNullHandler(scene, run);
  return { verify, regression, calls };
}

describe("SAA-2427 explicit-null fail-first sensitivity", () => {
  it("neutralized oneToOneOnUpdate null handling breaks the explicit-null delete:CASCADE contract", async () => {
    const scene: NullSensitivityScene = {
      modelCtor: RepoO2OParent,
      key: "child",
      handlerName: "oneToOneOnUpdate",
      prepare: async (adapter) => {
        const parentRepository = new Repository(adapter, RepoO2OParent);
        const childRepository = new Repository(adapter, RepoO2OChild);
        const meta = relationMeta(RepoO2OParent, "child");
        await childRepository.create(child(RepoO2OChild, "c1", "db-c1"));
        await parentRepository.create(
          new RepoO2OParent({ id: "p", child: "c1" })
        );
        const ctx = await newContext(
          adapter,
          OperationKeys.UPDATE,
          RepoO2OParent
        );
        const cacheKey = getPopulateKey(RepoO2OParent.name, "child", "c1");
        await seed(ctx, new RepoO2OParent({ id: "p" }), "child", [
          ["c1", child(RepoO2OChild, "c1", "cache-c1")],
        ]);
        return {
          run: async () => {
            await parentRepository.update(
              new RepoO2OParent({ id: "p", child: null as any }),
              ctx
            );
          },
          verify: async () => {
            expect(
              (await readRow(adapter, RepoO2OParent, "p")).child
            ).toBeNull();
            expect(await exists(childRepository, "c1")).toBe(false);
            const opCtx = operationContext(
              ctx,
              OperationKeys.UPDATE,
              RepoO2OParent
            );
            expect(cacheOf(opCtx)).not.toHaveProperty([cacheKey]);
            await expect(
              populateAsOne(
                parentRepository,
                opCtx,
                meta,
                "child",
                "c1",
                RepoO2OParent
              )
            ).rejects.toThrow(NotFoundError);
          },
          regression: async () => {
            expect(
              (await readRow(adapter, RepoO2OParent, "p")).child
            ).toBe("c1");
            expect(await exists(childRepository, "c1")).toBe(true);
            const opCtx = operationContext(
              ctx,
              OperationKeys.UPDATE,
              RepoO2OParent
            );
            expect(cacheOf(opCtx)).toHaveProperty([cacheKey]);
          },
        };
      },
    };

    const guarded = await runNullSensitivityScene(scene, false);
    await expect(guarded.verify()).resolves.toBeUndefined();

    const neutralized = await runNullSensitivityScene(scene, true);
    expect(neutralized.calls).toBeGreaterThan(0);
    await expect(neutralized.verify()).rejects.toThrow();
    await expect(neutralized.regression()).resolves.toBeUndefined();
  });

  it("neutralized oneToOneOnUpdate null handling breaks the explicit-null delete:NONE contract", async () => {
    const scene: NullSensitivityScene = {
      modelCtor: RepoO2ONoDeleteParent,
      key: "child",
      handlerName: "oneToOneOnUpdate",
      prepare: async (adapter) => {
        const parentRepository = new Repository(adapter, RepoO2ONoDeleteParent);
        const childRepository = new Repository(adapter, RepoO2OChild);
        const meta = relationMeta(RepoO2ONoDeleteParent, "child");
        await childRepository.create(child(RepoO2OChild, "c1", "db-c1"));
        await parentRepository.create(
          new RepoO2ONoDeleteParent({ id: "p", child: "c1" })
        );
        const ctx = await newContext(
          adapter,
          OperationKeys.UPDATE,
          RepoO2ONoDeleteParent
        );
        const cacheKey = getPopulateKey(
          RepoO2ONoDeleteParent.name,
          "child",
          "c1"
        );
        await seed(ctx, new RepoO2ONoDeleteParent({ id: "p" }), "child", [
          ["c1", child(RepoO2OChild, "c1", "cache-c1")],
        ]);
        return {
          run: async () => {
            await parentRepository.update(
              new RepoO2ONoDeleteParent({ id: "p", child: null as any }),
              ctx
            );
          },
          verify: async () => {
            expect(
              (await readRow(adapter, RepoO2ONoDeleteParent, "p")).child
            ).toBeNull();
            expect(await exists(childRepository, "c1")).toBe(true);
            const opCtx = operationContext(
              ctx,
              OperationKeys.UPDATE,
              RepoO2ONoDeleteParent
            );
            expect(cacheOf(opCtx)).toHaveProperty([cacheKey]);
            const served = await populateAsOne(
              parentRepository,
              opCtx,
              meta,
              "child",
              "c1",
              RepoO2ONoDeleteParent
            );
            expect(served.name).toBe("cache-c1");
          },
          regression: async () => {
            expect(
              (await readRow(adapter, RepoO2ONoDeleteParent, "p")).child
            ).toBe("c1");
            expect(await exists(childRepository, "c1")).toBe(true);
            const opCtx = operationContext(
              ctx,
              OperationKeys.UPDATE,
              RepoO2ONoDeleteParent
            );
            expect(cacheOf(opCtx)).toHaveProperty([cacheKey]);
          },
        };
      },
    };

    const guarded = await runNullSensitivityScene(scene, false);
    await expect(guarded.verify()).resolves.toBeUndefined();

    const neutralized = await runNullSensitivityScene(scene, true);
    expect(neutralized.calls).toBeGreaterThan(0);
    await expect(neutralized.verify()).rejects.toThrow();
    await expect(neutralized.regression()).resolves.toBeUndefined();
  });

  it("neutralized manyToOneOnUpdate null handling breaks the explicit-null contract", async () => {
    const scene: NullSensitivityScene = {
      modelCtor: RepoM2OChild,
      key: "parent",
      handlerName: "manyToOneOnUpdate",
      prepare: async (adapter) => {
        const childRepository = new Repository(adapter, RepoM2OChild);
        const parentRepository = new Repository(adapter, RepoM2OParent);
        const meta = relationMeta(RepoM2OChild, "parent");
        await parentRepository.create(child(RepoM2OParent, "p1", "db-p1"));
        await childRepository.create(
          new RepoM2OChild({ id: "c", name: "c", parent: "p1" })
        );
        const ctx = await newContext(
          adapter,
          OperationKeys.UPDATE,
          RepoM2OChild
        );
        const cacheKey = getPopulateKey(RepoM2OChild.name, "parent", "p1");
        await seed(ctx, new RepoM2OChild({ id: "c", name: "c" }), "parent", [
          ["p1", child(RepoM2OParent, "p1", "cache-p1")],
        ]);
        return {
          run: async () => {
            await childRepository.update(
              new RepoM2OChild({ id: "c", name: "c", parent: null as any }),
              ctx
            );
          },
          verify: async () => {
            expect(
              (await readRow(adapter, RepoM2OChild, "c")).parent
            ).toBeNull();
            expect(await exists(parentRepository, "p1")).toBe(true);
            const opCtx = operationContext(
              ctx,
              OperationKeys.UPDATE,
              RepoM2OChild
            );
            expect(cacheOf(opCtx)).toHaveProperty([cacheKey]);
            const served = await populateAsOne(
              childRepository,
              opCtx,
              meta,
              "parent",
              "p1",
              RepoM2OChild
            );
            expect(served.name).toBe("cache-p1");
          },
          regression: async () => {
            expect(
              (await readRow(adapter, RepoM2OChild, "c")).parent
            ).toBe("p1");
            expect(await exists(parentRepository, "p1")).toBe(true);
            const opCtx = operationContext(
              ctx,
              OperationKeys.UPDATE,
              RepoM2OChild
            );
            expect(cacheOf(opCtx)).toHaveProperty([cacheKey]);
          },
        };
      },
    };

    const guarded = await runNullSensitivityScene(scene, false);
    await expect(guarded.verify()).resolves.toBeUndefined();

    const neutralized = await runNullSensitivityScene(scene, true);
    expect(neutralized.calls).toBeGreaterThan(0);
    await expect(neutralized.verify()).rejects.toThrow();
    await expect(neutralized.regression()).resolves.toBeUndefined();
  });
});
