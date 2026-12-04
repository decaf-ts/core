import { it } from "@decaf-ts/for-testing";
import { NotFoundError, OperationKeys } from "@decaf-ts/db-decorators";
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
  cacheModelForPopulate,
  getPopulateKey,
  manyToMany,
  manyToManyOnDelete,
  oneToMany,
  oneToManyOnDelete,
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

describe("populate cache eviction on delete-path partial deleteAll failures", () => {
  let adapter: RamAdapter;
  let parentRepository: Repository<CacheEvictParent>;
  let childRepository: Repository<CacheEvictChild>;

  const oneToManyMeta = {
    class: CacheEvictChild,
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

  function stubPartialDeleteAll(): {
    spy: jest.SpyInstance;
    error: Error;
  } {
    const original = adapter.deleteAll.bind(adapter);
    const error = new Error("partial deleteAll failure");
    const spy = jest
      .spyOn(adapter, "deleteAll")
      .mockImplementation(async (clazz: any, ids: any[], ...rest: any[]) => {
        if (clazz === CacheEvictChild && ids.length > 1) {
          await original(clazz, [ids[0]], ...rest);
          throw error;
        }
        return original(clazz, ids, ...rest);
      });
    return { spy, error };
  }

  async function seedCache(
    context: any,
    parent: any,
    a: CacheEvictChild,
    b: CacheEvictChild
  ): Promise<{ canonicalA: string; canonicalB: string; aliasA: string }> {
    const canonicalA = getPopulateKey(
      parent.constructor.name,
      "children",
      a.id
    );
    const canonicalB = getPopulateKey(
      parent.constructor.name,
      "children",
      b.id
    );
    const aliasA = `${canonicalA}:cache`;
    await cacheModelForPopulate(context, parent, "children", a.id, a);
    await cacheModelForPopulate(context, parent, "children", b.id, b);
    // Seed the legacy alias too so its eviction is exercised rather than
    // passing vacuously on an absent key.
    await context.accumulate({
      cacheForPopulate: { ...cacheOf(context), [aliasA]: a },
    });
    expect(cacheOf(context)).toHaveProperty([canonicalA], a);
    expect(cacheOf(context)).toHaveProperty([aliasA], a);
    expect(cacheOf(context)).toHaveProperty([canonicalB], b);
    return { canonicalA, canonicalB, aliasA };
  }

  beforeEach(() => {
    adapter = new RamAdapter(
      undefined,
      `populate-cache-delete-path-${adapterSequence++}`
    );
    parentRepository = new Repository(adapter, CacheEvictParent);
    childRepository = new Repository(adapter, CacheEvictChild);
  });

  it("1. oneToManyOnDelete partial deleteAll evicts only the confirmed-deleted id", async () => {
    const a = await childRepository.create(new CacheEvictChild({ name: "a" }));
    const b = await childRepository.create(new CacheEvictChild({ name: "b" }));
    const parent = new CacheEvictParent({ children: [a.id, b.id] });
    const context = await deleteContext(CacheEvictParent);
    const { canonicalA, canonicalB, aliasA } = await seedCache(
      context,
      parent,
      a,
      b
    );

    const { spy, error } = stubPartialDeleteAll();
    try {
      await expect(
        oneToManyOnDelete.call(
          parentRepository,
          context,
          oneToManyMeta,
          "children" as any,
          parent
        )
      ).rejects.toThrow(error.message);
    } finally {
      spy.mockRestore();
    }

    await expect(childRepository.read(a.id)).rejects.toThrow(NotFoundError);
    await expect(childRepository.read(b.id)).resolves.toBeTruthy();

    expect(cacheOf(context)).not.toHaveProperty([canonicalA]);
    expect(cacheOf(context)).not.toHaveProperty([aliasA]);
    expect(cacheOf(context)).toHaveProperty([canonicalB], b);

    await expect(
      populateAsArray(
        context,
        parentRepository,
        oneToManyMeta,
        "children",
        [a.id],
        CacheEvictParent
      )
    ).rejects.toThrow(NotFoundError);

    const served = await populateAsArray(
      context,
      parentRepository,
      oneToManyMeta,
      "children",
      [b.id],
      CacheEvictParent
    );
    expect(served).toHaveLength(1);
    expect(served[0]).toBe(b);
  });

  it("2. wired manyToManyOnDelete partial deleteAll evicts only the confirmed-deleted id", async () => {
    const m2mParentRepository = new Repository(
      adapter,
      CacheEvictManyToManyParent
    );
    const a = await childRepository.create(new CacheEvictChild({ name: "a" }));
    const b = await childRepository.create(new CacheEvictChild({ name: "b" }));
    const parent = new CacheEvictManyToManyParent({ children: [a.id, b.id] });
    const context = await deleteContext(CacheEvictManyToManyParent);
    const { canonicalA, canonicalB, aliasA } = await seedCache(
      context,
      parent,
      a,
      b
    );

    const { spy, error } = stubPartialDeleteAll();
    try {
      await expect(
        manyToManyOnDelete.call(
          m2mParentRepository,
          context,
          manyToManyMeta,
          "children" as any,
          parent
        )
      ).rejects.toThrow(error.message);
    } finally {
      spy.mockRestore();
    }

    await expect(childRepository.read(a.id)).rejects.toThrow(NotFoundError);
    await expect(childRepository.read(b.id)).resolves.toBeTruthy();

    expect(cacheOf(context)).not.toHaveProperty([canonicalA]);
    expect(cacheOf(context)).not.toHaveProperty([aliasA]);
    expect(cacheOf(context)).toHaveProperty([canonicalB], b);

    await expect(
      populateAsArray(
        context,
        m2mParentRepository,
        manyToManyMeta,
        "children",
        [a.id],
        CacheEvictManyToManyParent
      )
    ).rejects.toThrow(NotFoundError);

    const served = await populateAsArray(
      context,
      m2mParentRepository,
      manyToManyMeta,
      "children",
      [b.id],
      CacheEvictManyToManyParent
    );
    expect(served).toHaveLength(1);
    expect(served[0]).toBe(b);
  });

  it("keeps the relation metadata the decorator paths resolve repositories from", () => {
    expect(Model.relations(CacheEvictParent)).toContain("children");
    expect(Model.relations(CacheEvictManyToManyParent)).toContain("children");
  });
});
