import { it } from "@decaf-ts/for-testing";
import {
  enforceDBDecorators,
  NotFoundError,
  OperationKeys,
} from "@decaf-ts/db-decorators";
import {
  model,
  Model,
  ModelArg,
  required,
} from "@decaf-ts/decorator-validation";
import { RamAdapter } from "../../src/ram/RamAdapter";
import { Repository } from "../../src/repository/index";
import {
  BaseModel,
  Cascade,
  cascadeDelete,
  cacheModelForPopulate,
  evictModelForPopulate,
  getPopulateKey,
  manyToMany,
  manyToManyOnDelete,
  manyToOne,
  manyToOneOnDelete,
  oneToMany,
  oneToManyOnDelete,
  oneToOne,
  oneToOneOnDelete,
  pk,
  populate,
} from "../../src/index";

jest.setTimeout(500000);

@model()
export class CacheEvictChild extends BaseModel {
  @pk()
  id!: number;

  @required()
  name!: string;

  constructor(m?: ModelArg<CacheEvictChild>) {
    super(m);
  }
}

@model()
export class CacheEvictParent extends BaseModel {
  @pk()
  id!: number;

  @oneToMany(
    () => CacheEvictChild,
    { update: Cascade.CASCADE, delete: Cascade.CASCADE },
    true
  )
  children!: CacheEvictChild[];

  constructor(m?: ModelArg<CacheEvictParent>) {
    super(m);
  }
}

@model()
export class CacheEvictOneChild extends BaseModel {
  @pk()
  id!: number;

  @required()
  name!: string;

  constructor(m?: ModelArg<CacheEvictOneChild>) {
    super(m);
  }
}

@model()
export class CacheEvictOneParent extends BaseModel {
  @pk()
  id!: number;

  @oneToOne(
    () => CacheEvictOneChild,
    { update: Cascade.CASCADE, delete: Cascade.CASCADE },
    true
  )
  child!: CacheEvictOneChild;

  constructor(m?: ModelArg<CacheEvictOneParent>) {
    super(m);
  }
}

@model()
export class CacheEvictManyParent extends BaseModel {
  @pk()
  id!: number;

  @required()
  name!: string;

  constructor(m?: ModelArg<CacheEvictManyParent>) {
    super(m);
  }
}

@model()
export class CacheEvictManyChild extends BaseModel {
  @pk()
  id!: number;

  @required()
  name!: string;

  @manyToOne(
    () => CacheEvictManyParent,
    { update: Cascade.CASCADE, delete: Cascade.CASCADE },
    false
  )
  parent!: CacheEvictManyParent;

  constructor(m?: ModelArg<CacheEvictManyChild>) {
    super(m);
  }
}

@model()
export class CacheEvictManyToManyParent extends BaseModel {
  @pk()
  id!: number;

  @manyToMany(
    () => CacheEvictChild,
    { update: Cascade.CASCADE, delete: Cascade.CASCADE },
    true
  )
  children!: CacheEvictChild[];

  constructor(m?: ModelArg<CacheEvictManyToManyParent>) {
    super(m);
  }
}

let adapterSequence = 0;

describe("populate cache eviction on relation deletes", () => {
  let adapter: RamAdapter;
  let parentRepository: Repository<CacheEvictParent>;
  let childRepository: Repository<CacheEvictChild>;

  const oneToManyMeta = {
    class: CacheEvictChild,
    cascade: { update: Cascade.CASCADE, delete: Cascade.CASCADE },
    populate: true,
  } as any;

  const oneToOneMeta = {
    class: CacheEvictOneChild,
    cascade: { update: Cascade.CASCADE, delete: Cascade.CASCADE },
    populate: true,
  } as any;

  const manyToOneMeta = {
    class: CacheEvictManyParent,
    cascade: { update: Cascade.CASCADE, delete: Cascade.CASCADE },
    populate: true,
  } as any;

  const manyToManyMeta = {
    class: CacheEvictChild,
    cascade: { update: Cascade.CASCADE, delete: Cascade.CASCADE },
    populate: true,
  } as any;

  function cacheOf(context: any): Record<string, any> {
    return context.get("cacheForPopulate");
  }

  async function updateContext(modelCtor: any): Promise<any> {
    return adapter.context(
      OperationKeys.UPDATE,
      { cacheForPopulate: {} },
      modelCtor
    );
  }

  async function deleteContext(modelCtor: any): Promise<any> {
    return adapter.context(
      OperationKeys.DELETE,
      { cacheForPopulate: {} },
      modelCtor
    );
  }

  async function populateAsArray(
    context: any,
    repo: Repository<any>,
    meta: any,
    key: string,
    ids: Array<string | number>,
    modelCtor: any
  ): Promise<any[]> {
    const target: any = new modelCtor();
    target[key] = ids;
    await populate.call(repo, context, meta, key, target);
    return target[key];
  }

  beforeEach(() => {
    adapter = new RamAdapter(
      undefined,
      `populate-cache-evict-${adapterSequence++}`
    );
    parentRepository = new Repository(adapter, CacheEvictParent);
    childRepository = new Repository(adapter, CacheEvictChild);
  });

  it("1. cascade update evicts removed child and same-context populate only serves the retained child", async () => {
    const a = await childRepository.create(new CacheEvictChild({ name: "a" }));
    const b = await childRepository.create(new CacheEvictChild({ name: "b" }));

    const parent = new CacheEvictParent({ children: [a.id, b.id] });
    const context = await updateContext(CacheEvictParent);

    await cacheModelForPopulate(context, parent, "children", a.id, a);
    await cacheModelForPopulate(context, parent, "children", b.id, b);
    expect(cacheOf(context)).toHaveProperty([
      getPopulateKey(CacheEvictParent.name, "children", a.id),
    ]);
    expect(cacheOf(context)).toHaveProperty([
      getPopulateKey(CacheEvictParent.name, "children", b.id),
    ]);

    const updated = new CacheEvictParent({ children: [a.id] });
    const old = new CacheEvictParent({ children: [a.id, b.id] });
    await cascadeDelete.call(
      parentRepository,
      context,
      oneToManyMeta,
      "children" as any,
      updated,
      old
    );

    const served = await populateAsArray(
      context,
      parentRepository,
      oneToManyMeta,
      "children",
      [a.id],
      CacheEvictParent
    );
    expect(served).toHaveLength(1);
    expect(served[0]).toBe(a);

    await expect(
      populateAsArray(context, parentRepository, oneToManyMeta, "children", [
        b.id,
      ], CacheEvictParent)
    ).rejects.toThrow(NotFoundError);
  });

  it("2. retains the canonical cache key of the retained child after a cascade update", async () => {
    const a = await childRepository.create(new CacheEvictChild({ name: "a" }));
    const b = await childRepository.create(new CacheEvictChild({ name: "b" }));

    const parent = new CacheEvictParent({ children: [a.id, b.id] });
    const context = await updateContext(CacheEvictParent);

    await cacheModelForPopulate(context, parent, "children", a.id, a);
    await cacheModelForPopulate(context, parent, "children", b.id, b);

    const updated = new CacheEvictParent({ children: [a.id] });
    const old = new CacheEvictParent({ children: [a.id, b.id] });
    await cascadeDelete.call(
      parentRepository,
      context,
      oneToManyMeta,
      "children" as any,
      updated,
      old
    );

    expect(cacheOf(context)).toHaveProperty(
      [getPopulateKey(CacheEvictParent.name, "children", a.id)],
      a
    );
    expect(cacheOf(context)).not.toHaveProperty([
      getPopulateKey(CacheEvictParent.name, "children", b.id),
    ]);

    const hit = await populateAsArray(
      context,
      parentRepository,
      oneToManyMeta,
      "children",
      [a.id],
      CacheEvictParent
    );
    expect(hit[0]).toBe(a);
  });

  it("3. parent delete evicts children so same-context populate cannot surface them", async () => {
    const a = await childRepository.create(new CacheEvictChild({ name: "a" }));
    const b = await childRepository.create(new CacheEvictChild({ name: "b" }));

    const parent = new CacheEvictParent({ children: [a, b] });
    const context = await deleteContext(CacheEvictParent);

    await cacheModelForPopulate(context, parent, "children", a.id, a);
    await cacheModelForPopulate(context, parent, "children", b.id, b);

    await oneToManyOnDelete.call(
      parentRepository,
      context,
      oneToManyMeta,
      "children" as any,
      parent
    );

    expect(cacheOf(context)).not.toHaveProperty([
      getPopulateKey(CacheEvictParent.name, "children", a.id),
    ]);
    expect(cacheOf(context)).not.toHaveProperty([
      getPopulateKey(CacheEvictParent.name, "children", b.id),
    ]);

    await expect(
      populateAsArray(context, parentRepository, oneToManyMeta, "children", [
        a.id,
      ], CacheEvictParent)
    ).rejects.toThrow(NotFoundError);
    await expect(
      populateAsArray(context, parentRepository, oneToManyMeta, "children", [
        b.id,
      ], CacheEvictParent)
    ).rejects.toThrow(NotFoundError);
  });

  it("4. bulk child delete plus the exported helper evicts a known parent key (direct deletes are not generic)", async () => {
    const a = await childRepository.create(new CacheEvictChild({ name: "a" }));

    const parent = new CacheEvictParent({ children: [a.id] });
    const context = await deleteContext(CacheEvictParent);
    const canonical = getPopulateKey(CacheEvictParent.name, "children", a.id);

    await cacheModelForPopulate(context, parent, "children", a.id, a);
    expect(cacheOf(context)).toHaveProperty([canonical]);

    await childRepository.deleteAll([a.id], context);

    expect(cacheOf(context)).toHaveProperty([canonical]);

    await evictModelForPopulate(context, parent, "children", a.id);
    expect(cacheOf(context)).not.toHaveProperty([canonical]);
    expect(cacheOf(context)).not.toHaveProperty([`${canonical}:cache`]);

    await expect(
      populateAsArray(context, parentRepository, oneToManyMeta, "children", [
        a.id,
      ], CacheEvictParent)
    ).rejects.toThrow(NotFoundError);
  });

  it("5. single child delete plus the exported helper evicts a known parent key", async () => {
    const a = await childRepository.create(new CacheEvictChild({ name: "a" }));

    const parent = new CacheEvictParent({ children: [a.id] });
    const context = await deleteContext(CacheEvictParent);
    const canonical = getPopulateKey(CacheEvictParent.name, "children", a.id);

    await cacheModelForPopulate(context, parent, "children", a.id, a);
    expect(cacheOf(context)).toHaveProperty([canonical]);

    await childRepository.delete(a.id, context);
    expect(cacheOf(context)).toHaveProperty([canonical]);

    await evictModelForPopulate(context, parent, "children", a.id);
    expect(cacheOf(context)).not.toHaveProperty([canonical]);
    expect(cacheOf(context)).not.toHaveProperty([`${canonical}:cache`]);

    await expect(
      populateAsArray(context, parentRepository, oneToManyMeta, "children", [
        a.id,
      ], CacheEvictParent)
    ).rejects.toThrow(NotFoundError);
  });

  it("6. evicts both the canonical key and the legacy alias while leaving unrelated keys intact", async () => {
    const context = await deleteContext(CacheEvictParent);
    const parent = new CacheEvictParent({ id: 1 });
    const canonical = getPopulateKey(CacheEvictParent.name, "children", 7);
    const alias = `${canonical}:cache`;
    const unrelated = getPopulateKey("UnrelatedParent", "children", 7);

    context.accumulate({
      cacheForPopulate: {
        ...cacheOf(context),
        [canonical]: { id: 7 },
        [alias]: { id: 7 },
        [unrelated]: { id: 7 },
      },
    } as any);

    await evictModelForPopulate(context, parent, "children", 7);

    expect(cacheOf(context)).not.toHaveProperty([canonical]);
    expect(cacheOf(context)).not.toHaveProperty([alias]);
    expect(cacheOf(context)).toHaveProperty([unrelated], { id: 7 });
  });

  it("7. evicting under one parent does not remove the same child entry for another parent", async () => {
    const context = await deleteContext(CacheEvictParent);
    const p1 = getPopulateKey("ParentOne", "children", 42);
    const p2 = getPopulateKey("ParentTwo", "children", 42);

    context.accumulate({
      cacheForPopulate: {
        ...cacheOf(context),
        [p1]: { id: 42, owner: "one" },
        [p2]: { id: 42, owner: "two" },
      },
    } as any);

    await evictModelForPopulate(
      context,
      new CacheEvictParent(),
      "children",
      42
    );

    expect(cacheOf(context)).toHaveProperty([p1], { id: 42, owner: "one" });
    expect(cacheOf(context)).toHaveProperty([p2], { id: 42, owner: "two" });

    await evictModelForPopulate(context, "ParentOne", "children", 42);

    expect(cacheOf(context)).not.toHaveProperty([p1]);
    expect(cacheOf(context)).toHaveProperty([p2], { id: 42, owner: "two" });
  });

  it("8. oneToOneOnDelete deletes the child and evicts its populate entry", async () => {
    const oneChildRepository = new Repository(adapter, CacheEvictOneChild);
    const oneParentRepository = new Repository(adapter, CacheEvictOneParent);

    const child = await oneChildRepository.create(
      new CacheEvictOneChild({ name: "only" })
    );
    const parent = new CacheEvictOneParent({ child: child.id });

    const context = await deleteContext(CacheEvictOneParent);
    const canonical = getPopulateKey(
      CacheEvictOneParent.name,
      "child",
      child.id
    );
    await cacheModelForPopulate(context, parent, "child", child.id, child);
    expect(cacheOf(context)).toHaveProperty([canonical]);

    await oneToOneOnDelete.call(
      oneParentRepository,
      context,
      oneToOneMeta,
      "child" as any,
      parent
    );

    expect(cacheOf(context)).not.toHaveProperty([canonical]);
    await expect(oneChildRepository.read(child.id)).rejects.toThrow(
      NotFoundError
    );

    const target: any = new CacheEvictOneParent({ child: child.id });
    await expect(
      populate.call(
        oneParentRepository,
        context,
        oneToOneMeta,
        "child",
        target
      )
    ).rejects.toThrow(NotFoundError);
  });

  it("9. manyToOneOnDelete deletes the referenced parent with the same context and evicts its entry", async () => {
    const manyParentRepository = new Repository(adapter, CacheEvictManyParent);
    const manyChildRepository = new Repository(adapter, CacheEvictManyChild);

    const referenced = await manyParentRepository.create(
      new CacheEvictManyParent({ name: "referenced" })
    );
    const child = await manyChildRepository.create(
      new CacheEvictManyChild({ name: "child", parent: referenced.id })
    );

    const model = new CacheEvictManyChild({
      id: child.id,
      name: child.name,
      parent: referenced.id,
    });

    const context = await deleteContext(CacheEvictManyChild);
    const canonical = getPopulateKey(
      CacheEvictManyChild.name,
      "parent",
      referenced.id
    );
    await cacheModelForPopulate(
      context,
      model,
      "parent",
      referenced.id,
      referenced
    );
    expect(cacheOf(context)).toHaveProperty([canonical]);

    const deleteSpy = jest.spyOn(manyParentRepository, "delete");

    await manyToOneOnDelete.call(
      manyChildRepository,
      context,
      manyToOneMeta,
      "parent" as any,
      model
    );

    expect(deleteSpy).toHaveBeenCalledWith(referenced.id, context);
    expect(cacheOf(context)).not.toHaveProperty([canonical]);
    await expect(
      manyParentRepository.read(referenced.id)
    ).rejects.toThrow(NotFoundError);

    const target: any = new CacheEvictManyChild({
      parent: referenced.id,
    });
    await expect(
      populate.call(
        manyChildRepository,
        context,
        manyToOneMeta,
        "parent",
        target
      )
    ).rejects.toThrow(NotFoundError);
  });

  it("10. wired manyToManyOnDelete evicts deleted ids when invoked directly", async () => {
    const m2mParentRepository = new Repository(
      adapter,
      CacheEvictManyToManyParent
    );
    const child = await childRepository.create(
      new CacheEvictChild({ name: "junction" })
    );
    const parent = new CacheEvictManyToManyParent({ children: [child.id] });

    const context = await deleteContext(CacheEvictManyToManyParent);
    const canonical = getPopulateKey(
      CacheEvictManyToManyParent.name,
      "children",
      child.id
    );
    await cacheModelForPopulate(context, parent, "children", child.id, child);
    expect(cacheOf(context)).toHaveProperty([canonical]);

    await manyToManyOnDelete.call(
      m2mParentRepository,
      context,
      manyToManyMeta,
      "children" as any,
      parent
    );

    expect(cacheOf(context)).not.toHaveProperty([canonical]);
    await expect(childRepository.read(child.id)).rejects.toThrow(NotFoundError);
  });

  it("F2a. wholly failed cascade deleteAll of a still-existing row keeps its cache", async () => {
    const a = await childRepository.create(new CacheEvictChild({ name: "a" }));
    const parent = new CacheEvictParent({ children: [a.id] });
    const context = await updateContext(CacheEvictParent);
    const canonical = getPopulateKey(CacheEvictParent.name, "children", a.id);
    await cacheModelForPopulate(context, parent, "children", a.id, a);
    expect(cacheOf(context)).toHaveProperty([canonical]);

    const original = adapter.deleteAll.bind(adapter);
    const spy = jest
      .spyOn(adapter, "deleteAll")
      .mockImplementation(async (clazz: any, ids: any[], ...rest: any[]) => {
        if (clazz === CacheEvictChild) {
          throw new Error("wholly failed cascade deleteAll");
        }
        return original(clazz, ids, ...rest);
      });

    const updated = new CacheEvictParent({ children: [] });
    const old = new CacheEvictParent({ children: [a.id] });
    try {
      await expect(
        cascadeDelete.call(
          parentRepository,
          context,
          oneToManyMeta,
          "children" as any,
          updated,
          old
        )
      ).rejects.toThrow();
    } finally {
      spy.mockRestore();
    }

    expect(cacheOf(context)).toHaveProperty([canonical], a);
    await expect(childRepository.read(a.id)).resolves.toBeTruthy();
  });

  it("F2b. partial-success cascade deleteAll evicts confirmed-deleted ids and keeps still-existing rows resolvable", async () => {
    const a = await childRepository.create(new CacheEvictChild({ name: "a" }));
    const b = await childRepository.create(new CacheEvictChild({ name: "b" }));
    const parent = new CacheEvictParent({ children: [a.id, b.id] });
    const context = await updateContext(CacheEvictParent);
    const canonicalA = getPopulateKey(CacheEvictParent.name, "children", a.id);
    const canonicalB = getPopulateKey(CacheEvictParent.name, "children", b.id);
    await cacheModelForPopulate(context, parent, "children", a.id, a);
    await cacheModelForPopulate(context, parent, "children", b.id, b);

    const original = adapter.deleteAll.bind(adapter);
    const spy = jest
      .spyOn(adapter, "deleteAll")
      .mockImplementation(async (clazz: any, ids: any[], ...rest: any[]) => {
        if (clazz === CacheEvictChild && ids.length > 1) {
          await original(clazz, [ids[0]], ...rest);
          throw new Error("partial cascade deleteAll failure");
        }
        return original(clazz, ids, ...rest);
      });

    const updated = new CacheEvictParent({ children: [] });
    const old = new CacheEvictParent({ children: [a.id, b.id] });
    try {
      await expect(
        cascadeDelete.call(
          parentRepository,
          context,
          oneToManyMeta,
          "children" as any,
          updated,
          old
        )
      ).rejects.toThrow();
    } finally {
      spy.mockRestore();
    }

    expect(cacheOf(context)).not.toHaveProperty([canonicalA]);
    expect(cacheOf(context)).toHaveProperty([canonicalB], b);
    await expect(
      populateAsArray(context, parentRepository, oneToManyMeta, "children", [
        a.id,
      ], CacheEvictParent)
    ).rejects.toThrow(NotFoundError);
    const served = await populateAsArray(
      context,
      parentRepository,
      oneToManyMeta,
      "children",
      [b.id],
      CacheEvictParent
    );
    expect(served[0]).toBe(b);
  });

  it("F1. a throwing AFTER populate leaves no deleted child in cache or stash", async () => {
    const a = await childRepository.create(new CacheEvictChild({ name: "a" }));
    const parent = new CacheEvictParent({ children: [a.id] });
    const context = await deleteContext(CacheEvictParent);
    context.accumulate({ breakOnHandlerError: true } as any);
    const canonical = getPopulateKey(CacheEvictParent.name, "children", a.id);
    await cacheModelForPopulate(context, parent, "children", a.id, a);

    await oneToManyOnDelete.call(
      parentRepository,
      context,
      oneToManyMeta,
      "children" as any,
      parent
    );
    const stash = () =>
      (context.getOrUndefined("populateDeletedCache" as any) ||
        {}) as Record<string, any>;
    expect(stash()).toHaveProperty([canonical]);

    parent.children = [a.id, 987654];
    await expect(
      enforceDBDecorators(
        parentRepository,
        context,
        parent,
        OperationKeys.DELETE,
        OperationKeys.AFTER
      )
    ).rejects.toThrow();

    expect(cacheOf(context)).not.toHaveProperty([canonical]);
    expect(stash()).not.toHaveProperty([canonical]);

    await expect(
      populateAsArray(context, parentRepository, oneToManyMeta, "children", [
        a.id,
      ], CacheEvictParent)
    ).rejects.toThrow(NotFoundError);
  });

  it("F3. a large cascade evicts with bounded cache work instead of one copy per id", async () => {
    const children = await Promise.all(
      Array.from({ length: 100 }, (_, i) =>
        childRepository.create(new CacheEvictChild({ name: `child-${i}` }))
      )
    );
    const ids = children.map((child) => child.id);
    const parent = new CacheEvictParent({ children: ids });
    const context = await updateContext(CacheEvictParent);
    for (const child of children) {
      await cacheModelForPopulate(
        context,
        parent,
        "children",
        child.id,
        child
      );
    }
    expect(Object.keys(cacheOf(context))).toHaveLength(100);

    const accumulateSpy = jest.spyOn(context, "accumulate");
    const updated = new CacheEvictParent({ children: [] });
    const old = new CacheEvictParent({ children: ids });
    let accumulateCalls: any[][];
    try {
      await cascadeDelete.call(
        parentRepository,
        context,
        oneToManyMeta,
        "children" as any,
        updated,
        old
      );
    } finally {
      // Snapshot the calls before mockRestore(), which clears mock.calls.
      accumulateCalls = accumulateSpy.mock.calls.slice() as any[][];
      accumulateSpy.mockRestore();
    }

    const evictionAccumulates = accumulateCalls.filter(
      ([value]) =>
        !!value &&
        Object.prototype.hasOwnProperty.call(value, "cacheForPopulate")
    );
    // The batched eviction must cover the whole cascade with a single cache
    // copy. A per-id eviction loop would emit one accumulate per removed id
    // (100 here) and fail this length assertion.
    expect(evictionAccumulates).toHaveLength(1);
    expect(evictionAccumulates[0][0].cacheForPopulate).toEqual({});
    expect(cacheOf(context)).toEqual({});
  });

  it("keeps the relation metadata the decorator paths resolve repositories from", () => {
    expect(Model.relations(CacheEvictParent)).toContain("children");
    expect(Model.relations(CacheEvictOneParent)).toContain("child");
    expect(Model.relations(CacheEvictManyChild)).toContain("parent");
    expect(Model.relations(CacheEvictManyToManyParent)).toContain("children");
  });
});
