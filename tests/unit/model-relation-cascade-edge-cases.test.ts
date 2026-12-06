import { it } from "@decaf-ts/for-testing";
import { InternalError, NotFoundError, OperationKeys } from "@decaf-ts/db-decorators";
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
  cascadeDelete,
  getAndConstructJunctionTable,
  getPopulateKey,
  manyToMany,
  manyToManyOnDelete,
  manyToOne,
  oneToMany,
  oneToManyOnDelete,
  oneToOne,
  PersistenceKeys,
  pk,
} from "../../src/index";

jest.setTimeout(500000);

/* -------------------------------------------------------------------------- */
/*                                  models                                    */
/* -------------------------------------------------------------------------- */

@model()
class EdgeCaseChild extends BaseModel {
  @pk() id!: string;
  @required() name!: string;
  constructor(m?: ModelArg<EdgeCaseChild>) { super(m); }
}

@model()
class EdgeCaseO2ONoPop extends BaseModel {
  @pk() id!: string;
  @oneToOne(
    () => EdgeCaseChild,
    { update: Cascade.CASCADE, delete: Cascade.CASCADE },
    false
  )
  child!: EdgeCaseChild | string;
  constructor(m?: ModelArg<EdgeCaseO2ONoPop>) { super(m); }
}

@model()
class EdgeCaseO2MNoPop extends BaseModel {
  @pk() id!: string;
  @oneToMany(
    () => EdgeCaseChild,
    { update: Cascade.CASCADE, delete: Cascade.CASCADE },
    false
  )
  children!: (EdgeCaseChild | string)[];
  constructor(m?: ModelArg<EdgeCaseO2MNoPop>) { super(m); }
}

@model()
class EdgeCaseO2MNoDelete extends BaseModel {
  @pk() id!: string;
  @oneToMany(
    () => EdgeCaseChild,
    { update: Cascade.CASCADE, delete: Cascade.NONE },
    false
  )
  children!: (EdgeCaseChild | string)[];
  constructor(m?: ModelArg<EdgeCaseO2MNoDelete>) { super(m); }
}

@model()
class EdgeCaseO2ONone extends BaseModel {
  @pk() id!: string;
  @oneToOne(
    () => EdgeCaseChild,
    { update: Cascade.NONE, delete: Cascade.NONE },
    false
  )
  child!: EdgeCaseChild | string;
  constructor(m?: ModelArg<EdgeCaseO2ONone>) { super(m); }
}

@model()
class EdgeCaseO2MNoUpdate extends BaseModel {
  @pk() id!: string;
  @oneToMany(
    () => EdgeCaseChild,
    { update: Cascade.NONE, delete: Cascade.CASCADE },
    false
  )
  children!: (EdgeCaseChild | string)[];
  constructor(m?: ModelArg<EdgeCaseO2MNoUpdate>) { super(m); }
}

@model()
class EdgeCaseO2MNone extends BaseModel {
  @pk() id!: string;
  @oneToMany(
    () => EdgeCaseChild,
    { update: Cascade.NONE, delete: Cascade.NONE },
    false
  )
  children!: (EdgeCaseChild | string)[];
  constructor(m?: ModelArg<EdgeCaseO2MNone>) { super(m); }
}

@model()
class EdgeCaseM2ONoPop extends BaseModel {
  @pk() id!: string;
  @required() name!: string;
  @manyToOne(
    () => EdgeCaseChild,
    { update: Cascade.CASCADE, delete: Cascade.CASCADE },
    false
  )
  parent!: EdgeCaseChild | string;
  constructor(m?: ModelArg<EdgeCaseM2ONoPop>) { super(m); }
}

@model()
class EdgeCaseM2ONone extends BaseModel {
  @pk() id!: string;
  @required() name!: string;
  @manyToOne(
    () => EdgeCaseChild,
    { update: Cascade.NONE, delete: Cascade.NONE },
    false
  )
  parent!: EdgeCaseChild | string;
  constructor(m?: ModelArg<EdgeCaseM2ONone>) { super(m); }
}

@model()
class EdgeCaseM2MNoPop extends BaseModel {
  @pk() id!: string;
  @manyToMany(
    () => EdgeCaseChild,
    { update: Cascade.CASCADE, delete: Cascade.CASCADE },
    false
  )
  children!: (EdgeCaseChild | string)[];
  constructor(m?: ModelArg<EdgeCaseM2MNoPop>) { super(m); }
}

@model()
class EdgeCaseM2MNoDelete extends BaseModel {
  @pk() id!: string;
  @manyToMany(
    () => EdgeCaseChild,
    { update: Cascade.CASCADE, delete: Cascade.NONE },
    false
  )
  children!: (EdgeCaseChild | string)[];
  constructor(m?: ModelArg<EdgeCaseM2MNoDelete>) { super(m); }
}

@model()
class EdgeCaseM2MNoUpdate extends BaseModel {
  @pk() id!: string;
  @manyToMany(
    () => EdgeCaseChild,
    { update: Cascade.NONE, delete: Cascade.CASCADE },
    false
  )
  children!: (EdgeCaseChild | string)[];
  constructor(m?: ModelArg<EdgeCaseM2MNoUpdate>) { super(m); }
}

@model()
class EdgeCaseM2MNone extends BaseModel {
  @pk() id!: string;
  @manyToMany(
    () => EdgeCaseChild,
    { update: Cascade.NONE, delete: Cascade.NONE },
    false
  )
  children!: (EdgeCaseChild | string)[];
  constructor(m?: ModelArg<EdgeCaseM2MNone>) { super(m); }
}

/* -------------------------------------------------------------------------- */
/*                                  helpers                                   */
/* -------------------------------------------------------------------------- */

let adapterSequence = 0;
const nextAlias = () => `cascade-edge-${++adapterSequence}`;

const child = (id: string, name = id) =>
  new EdgeCaseChild({ id, name });

const exists = async (repo: Repository<any>, id: string) => {
  try {
    await repo.read(id);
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

// Relation handlers write into the operation child context the adapter derives
// from the caller's context, not necessarily into the caller context itself.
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
    return Array.isArray(tables)
      ? tables.includes(modelCtor)
      : tables === modelCtor;
  });
  const matches = modelMatches.length ? modelMatches : operationMatches;
  if (!matches.length)
    throw new Error(`No ${operation} context was created`);
  return matches[0];
}

function cacheOf(ctx: any): Record<string, any> {
  return ctx?.getOrUndefined?.("cacheForPopulate") || {};
}

async function junctionRows(
  adapter: RamAdapter,
  owner: any,
  related: any,
  meta: any,
  ownerId: string
): Promise<{ rows: any[]; fkA: string; fkB: string }> {
  const { JunctionModel, fkA, fkB } = getAndConstructJunctionTable(
    owner,
    related,
    meta
  );
  const repo = Repository.forModel(JunctionModel as any, adapter.alias);
  const rows: any[] = await repo.select().execute();
  return {
    fkA,
    fkB,
    rows: rows.filter((row) => `${row[fkA]}` === `${ownerId}`),
  };
}

/* -------------------------------------------------------------------------- */
/*                 cascade delete through FK values (populate:false)          */
/* -------------------------------------------------------------------------- */

describe("cascade delete with populate:false uses FK values", () => {
  it("oneToOne deletes the related child", async () => {
    const adapter = new RamAdapter(undefined, nextAlias());
    const parentRepo = new Repository(adapter, EdgeCaseO2ONoPop);
    const childRepo = new Repository(adapter, EdgeCaseChild);

    await childRepo.create(child("c1"));
    await parentRepo.create(new EdgeCaseO2ONoPop({ id: "p", child: "c1" }));
    await parentRepo.delete("p");

    expect(await exists(parentRepo, "p")).toBe(false);
    expect(await exists(childRepo, "c1")).toBe(false);
  });

  it("oneToMany deletes every related child", async () => {
    const adapter = new RamAdapter(undefined, nextAlias());
    const parentRepo = new Repository(adapter, EdgeCaseO2MNoPop);
    const childRepo = new Repository(adapter, EdgeCaseChild);

    await childRepo.create(child("a"));
    await childRepo.create(child("b"));
    await parentRepo.create(
      new EdgeCaseO2MNoPop({ id: "p", children: ["a", "b"] })
    );
    await parentRepo.delete("p");

    expect(await exists(parentRepo, "p")).toBe(false);
    expect(await exists(childRepo, "a")).toBe(false);
    expect(await exists(childRepo, "b")).toBe(false);
  });

  it("manyToOne deletes the referenced parent", async () => {
    const adapter = new RamAdapter(undefined, nextAlias());
    const childRepo = new Repository(adapter, EdgeCaseM2ONoPop);
    const parentRepo = new Repository(adapter, EdgeCaseChild);

    await parentRepo.create(child("p1"));
    await childRepo.create(
      new EdgeCaseM2ONoPop({ id: "c", name: "c", parent: "p1" })
    );
    await childRepo.delete("c");

    expect(await exists(childRepo, "c")).toBe(false);
    expect(await exists(parentRepo, "p1")).toBe(false);
  });

  it("manyToMany deletes related children and their junction rows", async () => {
    const adapter = new RamAdapter(undefined, nextAlias());
    const parentRepo = new Repository(adapter, EdgeCaseM2MNoPop);
    const childRepo = new Repository(adapter, EdgeCaseChild);

    await childRepo.create(child("a"));
    await parentRepo.create(
      new EdgeCaseM2MNoPop({ id: "p", children: ["a"] })
    );
    await parentRepo.delete("p");

    expect(await exists(parentRepo, "p")).toBe(false);
    expect(await exists(childRepo, "a")).toBe(false);
    const { rows } = await junctionRows(
      adapter,
      new EdgeCaseM2MNoPop({ id: "p" }),
      new EdgeCaseChild(),
      relationMeta(EdgeCaseM2MNoPop, "children"),
      "p"
    );
    expect(rows).toHaveLength(0);
  });
});

/* -------------------------------------------------------------------------- */
/*                    collection clear: null vs [] vs omitted                 */
/* -------------------------------------------------------------------------- */

describe("oneToMany collection clearing with cascade flags", () => {
  let adapter: RamAdapter;
  let parentRepo: Repository<EdgeCaseO2MNoPop>;
  let noDeleteRepo: Repository<EdgeCaseO2MNoDelete>;
  let childRepo: Repository<EdgeCaseChild>;

  beforeEach(() => {
    adapter = new RamAdapter(undefined, nextAlias());
    parentRepo = new Repository(adapter, EdgeCaseO2MNoPop);
    noDeleteRepo = new Repository(adapter, EdgeCaseO2MNoDelete);
    childRepo = new Repository(adapter, EdgeCaseChild);
  });

  async function seedChildren(): Promise<void> {
    await childRepo.create(child("a", "db-a"));
    await childRepo.create(child("b", "db-b"));
  }

  it("explicit null with delete:CASCADE deletes all children", async () => {
    await seedChildren();
    await parentRepo.create(
      new EdgeCaseO2MNoPop({ id: "p", children: ["a", "b"] })
    );
    await parentRepo.update(
      new EdgeCaseO2MNoPop({ id: "p", children: null as any })
    );

    expect(await exists(childRepo, "a")).toBe(false);
    expect(await exists(childRepo, "b")).toBe(false);
  });

  it("explicit [] with delete:CASCADE deletes all children", async () => {
    await seedChildren();
    await parentRepo.create(
      new EdgeCaseO2MNoPop({ id: "p", children: ["a", "b"] })
    );
    await parentRepo.update(
      new EdgeCaseO2MNoPop({ id: "p", children: [] })
    );

    expect(await exists(childRepo, "a")).toBe(false);
    expect(await exists(childRepo, "b")).toBe(false);
  });

  it("omitted relation on a partial update retains every child", async () => {
    await seedChildren();
    await parentRepo.create(
      new EdgeCaseO2MNoPop({ id: "p", children: ["a", "b"] })
    );
    const persisted = await parentRepo.read("p");
    const partial = new EdgeCaseO2MNoPop({
      id: "p",
      createdAt: (persisted as any).createdAt,
      updatedAt: (persisted as any).updatedAt,
    } as any);
    expect((partial as any).children).toBeUndefined();

    await parentRepo
      .override({ mergeForUpdate: false, applyUpdateValidation: true })
      .update(partial);

    expect(await exists(childRepo, "a")).toBe(true);
    expect(await exists(childRepo, "b")).toBe(true);
    expect((await parentRepo.read("p")).children).toEqual(["a", "b"]);
  });

  it("explicit null with delete:NONE retains all children and cache", async () => {
    await seedChildren();
    await noDeleteRepo.create(
      new EdgeCaseO2MNoDelete({ id: "p", children: ["a", "b"] })
    );
    const ctx = await newContext(
      adapter,
      OperationKeys.UPDATE,
      EdgeCaseO2MNoDelete
    );
    const parent = new EdgeCaseO2MNoDelete({ id: "p" });
    await cacheModelForPopulate(ctx, parent, "children", "a", child("a"));
    await cacheModelForPopulate(ctx, parent, "children", "b", child("b"));

    await noDeleteRepo.update(
      new EdgeCaseO2MNoDelete({ id: "p", children: null as any }),
      ctx
    );

    expect(await exists(childRepo, "a")).toBe(true);
    expect(await exists(childRepo, "b")).toBe(true);
    const opCtx = operationContext(
      ctx,
      OperationKeys.UPDATE,
      EdgeCaseO2MNoDelete
    );
    expect(cacheOf(opCtx)).toHaveProperty([
      getPopulateKey(EdgeCaseO2MNoDelete.name, "children", "a"),
    ]);
    expect(cacheOf(opCtx)).toHaveProperty([
      getPopulateKey(EdgeCaseO2MNoDelete.name, "children", "b"),
    ]);
  });

  it("explicit [] with delete:NONE retains all children and cache", async () => {
    await seedChildren();
    await noDeleteRepo.create(
      new EdgeCaseO2MNoDelete({ id: "p", children: ["a", "b"] })
    );
    const ctx = await newContext(
      adapter,
      OperationKeys.UPDATE,
      EdgeCaseO2MNoDelete
    );
    const parent = new EdgeCaseO2MNoDelete({ id: "p" });
    await cacheModelForPopulate(ctx, parent, "children", "a", child("a"));
    await cacheModelForPopulate(ctx, parent, "children", "b", child("b"));

    await noDeleteRepo.update(
      new EdgeCaseO2MNoDelete({ id: "p", children: [] }),
      ctx
    );

    expect(await exists(childRepo, "a")).toBe(true);
    expect(await exists(childRepo, "b")).toBe(true);
    const opCtx = operationContext(
      ctx,
      OperationKeys.UPDATE,
      EdgeCaseO2MNoDelete
    );
    expect(cacheOf(opCtx)).toHaveProperty([
      getPopulateKey(EdgeCaseO2MNoDelete.name, "children", "a"),
    ]);
    expect(cacheOf(opCtx)).toHaveProperty([
      getPopulateKey(EdgeCaseO2MNoDelete.name, "children", "b"),
    ]);
  });

  it("update:NONE with delete:CASCADE replaces links without deleting children", async () => {
    const noUpdateRepo = new Repository(adapter, EdgeCaseO2MNoUpdate);
    await seedChildren();
    await noUpdateRepo.create(
      new EdgeCaseO2MNoUpdate({ id: "p", children: ["a", "b"] })
    );
    await noUpdateRepo.update(
      new EdgeCaseO2MNoUpdate({ id: "p", children: ["a"] })
    );

    expect(await exists(childRepo, "a")).toBe(true);
    expect(await exists(childRepo, "b")).toBe(true);
    expect((await noUpdateRepo.read("p")).children).toEqual(["a"]);
  });

  it("update:NONE with delete:NONE replaces links without deleting children", async () => {
    const noneRepo = new Repository(adapter, EdgeCaseO2MNone);
    await seedChildren();
    await noneRepo.create(
      new EdgeCaseO2MNone({ id: "p", children: ["a", "b"] })
    );
    await noneRepo.update(
      new EdgeCaseO2MNone({ id: "p", children: ["a"] })
    );
    await noneRepo.delete("p");

    expect(await exists(childRepo, "a")).toBe(true);
    expect(await exists(childRepo, "b")).toBe(true);
  });
});

describe("manyToMany collection clearing with cascade flags", () => {
  let adapter: RamAdapter;
  let parentRepo: Repository<EdgeCaseM2MNoPop>;
  let noDeleteRepo: Repository<EdgeCaseM2MNoDelete>;
  let childRepo: Repository<EdgeCaseChild>;

  beforeEach(() => {
    adapter = new RamAdapter(undefined, nextAlias());
    parentRepo = new Repository(adapter, EdgeCaseM2MNoPop);
    noDeleteRepo = new Repository(adapter, EdgeCaseM2MNoDelete);
    childRepo = new Repository(adapter, EdgeCaseChild);
  });

  async function relatedJunction(ownerCtor: any, ownerId: string) {
    return junctionRows(
      adapter,
      new ownerCtor({ id: ownerId }),
      new EdgeCaseChild(),
      relationMeta(ownerCtor, "children"),
      ownerId
    );
  }

  it("explicit null with delete:CASCADE deletes children and junction rows", async () => {
    await childRepo.create(child("a"));
    await childRepo.create(child("b"));
    await parentRepo.create(
      new EdgeCaseM2MNoPop({ id: "p", children: ["a", "b"] })
    );
    await parentRepo.update(
      new EdgeCaseM2MNoPop({ id: "p", children: null as any })
    );

    expect(await exists(childRepo, "a")).toBe(false);
    expect(await exists(childRepo, "b")).toBe(false);
    expect((await relatedJunction(EdgeCaseM2MNoPop, "p")).rows).toHaveLength(0);
  });

  it("explicit [] with delete:CASCADE deletes children and junction rows", async () => {
    await childRepo.create(child("a"));
    await childRepo.create(child("b"));
    await parentRepo.create(
      new EdgeCaseM2MNoPop({ id: "p", children: ["a", "b"] })
    );
    await parentRepo.update(new EdgeCaseM2MNoPop({ id: "p", children: [] }));

    expect(await exists(childRepo, "a")).toBe(false);
    expect(await exists(childRepo, "b")).toBe(false);
    expect((await relatedJunction(EdgeCaseM2MNoPop, "p")).rows).toHaveLength(0);
  });

  it("omitted relation on a partial update retains children and junction rows", async () => {
    await childRepo.create(child("a"));
    await childRepo.create(child("b"));
    await parentRepo.create(
      new EdgeCaseM2MNoPop({ id: "p", children: ["a", "b"] })
    );
    const persisted = await parentRepo.read("p");
    const partial = new EdgeCaseM2MNoPop({
      id: "p",
      createdAt: (persisted as any).createdAt,
      updatedAt: (persisted as any).updatedAt,
    } as any);

    await parentRepo
      .override({ mergeForUpdate: false, applyUpdateValidation: true })
      .update(partial);

    expect(await exists(childRepo, "a")).toBe(true);
    expect(await exists(childRepo, "b")).toBe(true);
    const { rows, fkB } = await relatedJunction(EdgeCaseM2MNoPop, "p");
    expect(rows.map((r) => `${r[fkB]}`).sort()).toEqual(["a", "b"]);
  });

  it("explicit null with delete:NONE unlinks, retains children and evicts removed cache entries", async () => {
    await childRepo.create(child("a", "db-a"));
    await childRepo.create(child("b", "db-b"));
    await noDeleteRepo.create(
      new EdgeCaseM2MNoDelete({ id: "p", children: ["a", "b"] })
    );
    const ctx = await newContext(
      adapter,
      OperationKeys.UPDATE,
      EdgeCaseM2MNoDelete
    );
    const parent = new EdgeCaseM2MNoDelete({ id: "p" });
    await cacheModelForPopulate(ctx, parent, "children", "a", child("a"));
    await cacheModelForPopulate(ctx, parent, "children", "b", child("b"));

    await noDeleteRepo.update(
      new EdgeCaseM2MNoDelete({ id: "p", children: null as any }),
      ctx
    );

    expect(await exists(childRepo, "a")).toBe(true);
    expect(await exists(childRepo, "b")).toBe(true);
    expect((await relatedJunction(EdgeCaseM2MNoDelete, "p")).rows).toHaveLength(
      0
    );
    const opCtx = operationContext(
      ctx,
      OperationKeys.UPDATE,
      EdgeCaseM2MNoDelete
    );
    expect(cacheOf(opCtx)).not.toHaveProperty([
      getPopulateKey(EdgeCaseM2MNoDelete.name, "children", "a"),
    ]);
    expect(cacheOf(opCtx)).not.toHaveProperty([
      getPopulateKey(EdgeCaseM2MNoDelete.name, "children", "b"),
    ]);
  });

  it("explicit [] with delete:NONE unlinks but retains children", async () => {
    await childRepo.create(child("a", "db-a"));
    await childRepo.create(child("b", "db-b"));
    await noDeleteRepo.create(
      new EdgeCaseM2MNoDelete({ id: "p", children: ["a", "b"] })
    );
    await noDeleteRepo.update(
      new EdgeCaseM2MNoDelete({ id: "p", children: [] })
    );

    expect(await exists(childRepo, "a")).toBe(true);
    expect(await exists(childRepo, "b")).toBe(true);
    expect((await relatedJunction(EdgeCaseM2MNoDelete, "p")).rows).toHaveLength(
      0
    );
  });

  it("update:NONE leaves junction rows and children untouched", async () => {
    const noUpdateRepo = new Repository(adapter, EdgeCaseM2MNoUpdate);
    await childRepo.create(child("a"));
    await childRepo.create(child("b"));
    await noUpdateRepo.create(
      new EdgeCaseM2MNoUpdate({ id: "p", children: ["a", "b"] })
    );
    await noUpdateRepo.update(
      new EdgeCaseM2MNoUpdate({ id: "p", children: ["a"] })
    );

    expect(await exists(childRepo, "a")).toBe(true);
    expect(await exists(childRepo, "b")).toBe(true);
    const { rows, fkB } = await relatedJunction(EdgeCaseM2MNoUpdate, "p");
    expect(rows.map((r) => `${r[fkB]}`).sort()).toEqual(["a", "b"]);
  });

  it("update:NONE with delete:CASCADE deletes every linked child on parent delete", async () => {
    const noUpdateRepo = new Repository(adapter, EdgeCaseM2MNoUpdate);
    await childRepo.create(child("a"));
    await childRepo.create(child("b"));
    await noUpdateRepo.create(
      new EdgeCaseM2MNoUpdate({ id: "p", children: ["a", "b"] })
    );
    await noUpdateRepo.delete("p");

    expect(await exists(childRepo, "a")).toBe(false);
    expect(await exists(childRepo, "b")).toBe(false);
    expect(
      (await relatedJunction(EdgeCaseM2MNoUpdate, "p")).rows
    ).toHaveLength(0);
  });

  it("update:NONE with delete:NONE keeps children and only unlinks on parent delete", async () => {
    const noneRepo = new Repository(adapter, EdgeCaseM2MNone);
    await childRepo.create(child("a", "db-a"));
    await childRepo.create(child("b", "db-b"));
    await noneRepo.create(
      new EdgeCaseM2MNone({ id: "p", children: ["a", "b"] })
    );
    await noneRepo.update(new EdgeCaseM2MNone({ id: "p", children: ["a"] }));
    expect((await relatedJunction(EdgeCaseM2MNone, "p")).rows).toHaveLength(2);

    await noneRepo.delete("p");
    expect(await exists(childRepo, "a")).toBe(true);
    expect(await exists(childRepo, "b")).toBe(true);
    expect((await relatedJunction(EdgeCaseM2MNone, "p")).rows).toHaveLength(0);
  });
});

/* -------------------------------------------------------------------------- */
/*                       update with model-valued entries                    */
/* -------------------------------------------------------------------------- */

describe("relation updates with model-valued entries", () => {
  it("oneToMany cascades updates to retained model instances and persists additions", async () => {
    const adapter = new RamAdapter(undefined, nextAlias());
    const parentRepo = new Repository(adapter, EdgeCaseO2MNoPop);
    const childRepo = new Repository(adapter, EdgeCaseChild);

    await childRepo.create(child("a", "orig-a"));
    await parentRepo.create(
      new EdgeCaseO2MNoPop({ id: "p", children: ["a"] })
    );
    await parentRepo.update(
      new EdgeCaseO2MNoPop({
        id: "p",
        children: [child("a", "renamed-a"), child("c", "new-c")],
      } as any)
    );

    expect((await childRepo.read("a")).name).toBe("renamed-a");
    expect(await exists(childRepo, "c")).toBe(true);
    expect((await parentRepo.read("p")).children).toEqual(["a", "c"]);
  });

  it("manyToMany leaves retained model instances untouched and persists additions", async () => {
    const adapter = new RamAdapter(undefined, nextAlias());
    const parentRepo = new Repository(adapter, EdgeCaseM2MNoPop);
    const childRepo = new Repository(adapter, EdgeCaseChild);

    await childRepo.create(child("a", "orig-a"));
    await parentRepo.create(
      new EdgeCaseM2MNoPop({ id: "p", children: ["a"] })
    );
    await parentRepo.update(
      new EdgeCaseM2MNoPop({
        id: "p",
        children: [child("a", "renamed-a"), child("c", "new-c")],
      } as any)
    );

    // Documented many-to-many sync contract: only additions are persisted for
    // model values; entries already linked are retained untouched.
    expect((await childRepo.read("a")).name).toBe("orig-a");
    expect(await exists(childRepo, "c")).toBe(true);
    const { rows, fkB } = await junctionRows(
      adapter,
      new EdgeCaseM2MNoPop({ id: "p" }),
      new EdgeCaseChild(),
      relationMeta(EdgeCaseM2MNoPop, "children"),
      "p"
    );
    expect(rows.map((r) => `${r[fkB]}`).sort()).toEqual(["a", "c"]);
  });

  it("oneToOne cascades an update to an existing child model instance", async () => {
    const adapter = new RamAdapter(undefined, nextAlias());
    const parentRepo = new Repository(adapter, EdgeCaseO2ONoPop);
    const childRepo = new Repository(adapter, EdgeCaseChild);

    await childRepo.create(child("c1", "orig-c1"));
    await parentRepo.create(new EdgeCaseO2ONoPop({ id: "p", child: "c1" }));
    await parentRepo.update(
      new EdgeCaseO2ONoPop({
        id: "p",
        child: child("c1", "renamed-c1"),
      } as any)
    );

    expect((await childRepo.read("c1")).name).toBe("renamed-c1");
    expect(await exists(childRepo, "c1")).toBe(true);
    expect((await parentRepo.read("p")).child).toBe("c1");
  });

  it("manyToOne cascades an update to an existing parent model instance", async () => {
    const adapter = new RamAdapter(undefined, nextAlias());
    const childRepo = new Repository(adapter, EdgeCaseM2ONoPop);
    const parentRepo = new Repository(adapter, EdgeCaseChild);

    await parentRepo.create(child("p1", "orig-p1"));
    await childRepo.create(
      new EdgeCaseM2ONoPop({ id: "c", name: "c", parent: "p1" })
    );
    await childRepo.update(
      new EdgeCaseM2ONoPop({
        id: "c",
        name: "c",
        parent: child("p2", "renamed-p2"),
      } as any)
    );

    expect((await parentRepo.read("p2")).name).toBe("renamed-p2");
    expect(await exists(parentRepo, "p1")).toBe(true);
    expect((await childRepo.read("c")).parent).toBe("p2");
  });
});

/* -------------------------------------------------------------------------- */
/*                       cascade flag matrix: NONE/NONE                       */
/* -------------------------------------------------------------------------- */

describe("cascade flag matrix: update:NONE/delete:NONE", () => {
  it("oneToOne retargets without cascade update or delete and retains both children", async () => {
    const adapter = new RamAdapter(undefined, nextAlias());
    const parentRepo = new Repository(adapter, EdgeCaseO2ONone);
    const childRepo = new Repository(adapter, EdgeCaseChild);

    await childRepo.create(child("c1", "orig-c1"));
    await childRepo.create(child("c2", "orig-c2"));
    await parentRepo.create(new EdgeCaseO2ONone({ id: "p", child: "c1" }));
    await parentRepo.update(new EdgeCaseO2ONone({ id: "p", child: "c2" }));

    expect((await childRepo.read("c1")).name).toBe("orig-c1");
    expect((await childRepo.read("c2")).name).toBe("orig-c2");
    expect((await parentRepo.read("p")).child).toBe("c2");

    await parentRepo.delete("p");
    expect(await exists(childRepo, "c1")).toBe(true);
    expect(await exists(childRepo, "c2")).toBe(true);
  });

  it("manyToOne retargets without cascade update or delete and retains both parents", async () => {
    const adapter = new RamAdapter(undefined, nextAlias());
    const childRepo = new Repository(adapter, EdgeCaseM2ONone);
    const parentRepo = new Repository(adapter, EdgeCaseChild);

    await parentRepo.create(child("p1", "orig-p1"));
    await parentRepo.create(child("p2", "orig-p2"));
    await childRepo.create(
      new EdgeCaseM2ONone({ id: "c", name: "c", parent: "p1" })
    );
    await childRepo.update(
      new EdgeCaseM2ONone({ id: "c", name: "c", parent: "p2" })
    );

    expect((await parentRepo.read("p1")).name).toBe("orig-p1");
    expect((await parentRepo.read("p2")).name).toBe("orig-p2");
    expect((await childRepo.read("c")).parent).toBe("p2");

    await childRepo.delete("c");
    expect(await exists(parentRepo, "p1")).toBe(true);
    expect(await exists(parentRepo, "p2")).toBe(true);
  });
});

/* -------------------------------------------------------------------------- */
/*                     create with an empty collection value                  */
/* -------------------------------------------------------------------------- */

describe("create with an empty collection relation", () => {
  it("oneToMany treats null and [] as no links", async () => {
    const adapter = new RamAdapter(undefined, nextAlias());
    const parentRepo = new Repository(adapter, EdgeCaseO2MNoPop);

    await parentRepo.create(
      new EdgeCaseO2MNoPop({ id: "p-null", children: null as any })
    );
    await parentRepo.create(new EdgeCaseO2MNoPop({ id: "p-empty", children: [] }));

    expect((await parentRepo.read("p-null")).children ?? []).toHaveLength(0);
    expect((await parentRepo.read("p-empty")).children ?? []).toHaveLength(0);
  });

  it("manyToMany treats null and [] as no links", async () => {
    const adapter = new RamAdapter(undefined, nextAlias());
    const parentRepo = new Repository(adapter, EdgeCaseM2MNoPop);
    const childRepo = new Repository(adapter, EdgeCaseChild);

    await parentRepo.create(
      new EdgeCaseM2MNoPop({ id: "p-null", children: null as any })
    );
    await parentRepo.create(
      new EdgeCaseM2MNoPop({ id: "p-empty", children: [] })
    );

    expect((await parentRepo.read("p-null")).children ?? []).toHaveLength(0);
    expect((await parentRepo.read("p-empty")).children ?? []).toHaveLength(0);
    expect(
      (
        await junctionRows(
          adapter,
          new EdgeCaseM2MNoPop({ id: "p-null" }),
          new EdgeCaseChild(),
          relationMeta(EdgeCaseM2MNoPop, "children"),
          "p-null"
        )
      ).rows
    ).toHaveLength(0);
    expect(
      (
        await junctionRows(
          adapter,
          new EdgeCaseM2MNoPop({ id: "p-empty" }),
          new EdgeCaseChild(),
          relationMeta(EdgeCaseM2MNoPop, "children"),
          "p-empty"
        )
      ).rows
    ).toHaveLength(0);
    await expect(childRepo.select().execute()).resolves.toHaveLength(0);
  });
});

/* -------------------------------------------------------------------------- */
/*                  many-to-many update removal bulk failure                  */
/* -------------------------------------------------------------------------- */

describe("manyToMany update cascade-delete bulk failure", () => {
  it("unlinks all removals, evicts confirmed deletions and keeps survivors cached", async () => {
    const adapter = new RamAdapter(undefined, nextAlias());
    const parentRepo = new Repository(adapter, EdgeCaseM2MNoPop);
    const childRepo = new Repository(adapter, EdgeCaseChild);

    await childRepo.create(child("a"));
    await childRepo.create(child("b"));
    await childRepo.create(child("c"));
    await parentRepo.create(
      new EdgeCaseM2MNoPop({ id: "p", children: ["a", "b", "c"] })
    );

    const ctx = await newContext(
      adapter,
      OperationKeys.UPDATE,
      EdgeCaseM2MNoPop
    );
    const parent = new EdgeCaseM2MNoPop({ id: "p" });
    await cacheModelForPopulate(ctx, parent, "children", "b", child("b"));
    await cacheModelForPopulate(ctx, parent, "children", "c", child("c"));

    const original = adapter.deleteAll.bind(adapter);
    const error = new Error("partial many-to-many update deleteAll failure");
    const spy = jest
      .spyOn(adapter, "deleteAll")
      .mockImplementation(async (clazz: any, ids: any[], ...rest: any[]) => {
        if (clazz === EdgeCaseChild && ids.length > 1) {
          await original(clazz, [ids[0]], ...rest);
          throw error;
        }
        return original(clazz, ids, ...rest);
      });

    try {
      await expect(
        parentRepo.update(
          new EdgeCaseM2MNoPop({ id: "p", children: ["a"] }),
          ctx
        )
      ).rejects.toThrow(error.message);
    } finally {
      spy.mockRestore();
    }

    expect(await exists(childRepo, "a")).toBe(true);
    expect(await exists(childRepo, "b")).toBe(false);
    expect(await exists(childRepo, "c")).toBe(true);
    const { rows, fkB } = await junctionRows(
      adapter,
      parent,
      new EdgeCaseChild(),
      relationMeta(EdgeCaseM2MNoPop, "children"),
      "p"
    );
    expect(rows.map((r) => `${r[fkB]}`)).toEqual(["a"]);

    const opCtx = operationContext(
      ctx,
      OperationKeys.UPDATE,
      EdgeCaseM2MNoPop
    );
    const bKey = getPopulateKey(EdgeCaseM2MNoPop.name, "children", "b");
    const cKey = getPopulateKey(EdgeCaseM2MNoPop.name, "children", "c");
    expect(cacheOf(opCtx)).not.toHaveProperty([bKey]);
    expect(cacheOf(opCtx)).toHaveProperty([cKey]);
  });
});

/* -------------------------------------------------------------------------- */
/*                          collection value guards                           */
/* -------------------------------------------------------------------------- */

describe("collection value guards", () => {
  it("oneToManyOnDelete rejects mixed value types", async () => {
    const adapter = new RamAdapter(undefined, nextAlias());
    const repo = new Repository(adapter, EdgeCaseO2MNoPop);
    const ctx = await newContext(
      adapter,
      OperationKeys.DELETE,
      EdgeCaseO2MNoPop
    );
    const model: any = new EdgeCaseO2MNoPop({
      id: "p",
      children: [{ id: "a", name: "a" }, "b"],
    });

    await expect(
      oneToManyOnDelete.call(
        repo,
        ctx,
        relationMeta(EdgeCaseO2MNoPop, "children"),
        "children",
        model
      )
    ).rejects.toThrow(InternalError);
  });

  it("manyToManyOnDelete rejects mixed value types", async () => {
    const adapter = new RamAdapter(undefined, nextAlias());
    const repo = new Repository(adapter, EdgeCaseM2MNoPop);
    const ctx = await newContext(
      adapter,
      OperationKeys.DELETE,
      EdgeCaseM2MNoPop
    );
    const model: any = new EdgeCaseM2MNoPop({
      id: "p",
      children: [{ id: "a", name: "a" }, "b"],
    });

    await expect(
      manyToManyOnDelete.call(
        repo,
        ctx,
        relationMeta(EdgeCaseM2MNoPop, "children"),
        "children",
        model
      )
    ).rejects.toThrow(InternalError);
  });

  it("manyToMany create rejects mixed value types", async () => {
    const adapter = new RamAdapter(undefined, nextAlias());
    const repo = new Repository(adapter, EdgeCaseM2MNoPop);

    await expect(
      repo.create(
        new EdgeCaseM2MNoPop({
          id: "p",
          children: [child("a"), "b"],
        } as any)
      )
    ).rejects.toThrow(InternalError);
  });
});

/* -------------------------------------------------------------------------- */
/*                           cascadeDelete guard paths                        */
/* -------------------------------------------------------------------------- */

describe("cascadeDelete guard paths", () => {
  let adapter: RamAdapter;
  let repo: Repository<EdgeCaseO2MNoPop>;
  let meta: any;
  let ctx: any;

  beforeEach(async () => {
    adapter = new RamAdapter(undefined, nextAlias());
    repo = new Repository(adapter, EdgeCaseO2MNoPop);
    meta = relationMeta(EdgeCaseO2MNoPop, "children");
    ctx = await newContext(adapter, OperationKeys.UPDATE, EdgeCaseO2MNoPop);
  });

  it("throws when no old model is available", async () => {
    const model: any = new EdgeCaseO2MNoPop({ id: "p", children: [] });
    await expect(
      cascadeDelete.call(
        repo,
        ctx,
        meta,
        "children",
        model,
        undefined as any
      )
    ).rejects.toThrow(/No way to compare old model/);
  });

  it("throws when old and new relation shapes differ", async () => {
    const oldModel: any = new EdgeCaseO2MNoPop({
      id: "p",
      children: ["a", "b"],
    });
    const model: any = new EdgeCaseO2MNoPop({
      id: "p",
      children: "a",
    });

    await expect(
      cascadeDelete.call(repo, ctx, meta, "children", model, oldModel)
    ).rejects.toThrow(/different array types/);
  });

  it("is a no-op when the new relation is undefined", async () => {
    const childRepo = new Repository(adapter, EdgeCaseChild);
    await childRepo.create(child("a"));
    const oldModel: any = new EdgeCaseO2MNoPop({
      id: "p",
      children: ["a"],
    });
    const model: any = new EdgeCaseO2MNoPop({ id: "p" });

    await cascadeDelete.call(repo, ctx, meta, "children", model, oldModel);
    expect(await exists(childRepo, "a")).toBe(true);
  });
});
