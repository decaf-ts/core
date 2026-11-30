import { it } from "@decaf-ts/for-testing";
import {
  model,
  Model,
  ModelArg,
  required,
} from "@decaf-ts/decorator-validation";
import {
  BaseModel,
  Cascade,
  manyToMany,
  manyToOne,
  oneToMany,
  oneToOne,
  pk,
  Repository,
} from "../../src";
import { RamAdapter } from "../../src/ram/RamAdapter";
import { Constructor } from "@decaf-ts/decoration";

/**
 * Null/undefined semantics on relation updates (RAM adapter).
 *
 * Clearing a property with an explicit `null` is a framework feature. When the
 * property is a relation it must behave as follows:
 *
 * - oneToOne / manyToOne: `null` removes the link; `undefined` keeps the
 *   current value; a pk or a model instance replaces it.
 * - oneToMany / manyToMany: `null` is equivalent to `[]` (no links);
 *   `undefined` keeps every current link; an array of pks or models replaces
 *   the links.
 *
 * Cascade flags still gate whether the related rows are written/updated.
 */

@model()
class NullRelChild extends BaseModel {
  @pk()
  id!: string;

  @required()
  name!: string;

  constructor(arg?: ModelArg<NullRelChild>) {
    super(arg);
  }
}

@model()
class NullRelParent extends BaseModel {
  @pk()
  id!: string;

  @required()
  name!: string;

  @oneToOne(
    () => NullRelChild,
    { update: Cascade.CASCADE, delete: Cascade.CASCADE },
    false
  )
  single?: string | NullRelChild;

  @manyToOne(
    () => NullRelChild,
    { update: Cascade.CASCADE, delete: Cascade.CASCADE },
    false
  )
  many?: string | NullRelChild;

  @oneToMany(
    () => NullRelChild,
    { update: Cascade.CASCADE, delete: Cascade.CASCADE },
    false
  )
  children?: (string | NullRelChild)[];

  constructor(arg?: ModelArg<NullRelParent>) {
    super(arg);
  }
}

@model()
class NullRelTag extends BaseModel {
  @pk()
  id!: string;

  @required()
  name!: string;

  constructor(arg?: ModelArg<NullRelTag>) {
    super(arg);
  }
}

@model()
class NullRelTagged extends BaseModel {
  @pk()
  id!: string;

  @required()
  name!: string;

  @manyToMany(
    () => NullRelTag,
    { update: Cascade.CASCADE, delete: Cascade.CASCADE },
    false
  )
  tags?: (string | NullRelTag)[];

  constructor(arg?: ModelArg<NullRelTagged>) {
    super(arg);
  }
}

@model()
class NoCascadeChild extends BaseModel {
  @pk()
  id!: string;

  @required()
  name!: string;

  constructor(arg?: ModelArg<NoCascadeChild>) {
    super(arg);
  }
}

@model()
class NoCascadeParent extends BaseModel {
  @pk()
  id!: string;

  @required()
  name!: string;

  @oneToOne(
    () => NoCascadeChild,
    { update: Cascade.NONE, delete: Cascade.NONE },
    false
  )
  single?: string | NoCascadeChild;

  @oneToMany(
    () => NoCascadeChild,
    { update: Cascade.NONE, delete: Cascade.NONE },
    false
  )
  children?: (string | NoCascadeChild)[];

  constructor(arg?: ModelArg<NoCascadeParent>) {
    super(arg);
  }
}

@model()
class PopulatedChild extends BaseModel {
  @pk()
  id!: string;

  @required()
  name!: string;

  constructor(arg?: ModelArg<PopulatedChild>) {
    super(arg);
  }
}

@model()
class PopulatedParent extends BaseModel {
  @pk()
  id!: string;

  @required()
  name!: string;

  @oneToMany(
    () => PopulatedChild,
    { update: Cascade.CASCADE, delete: Cascade.CASCADE },
    true
  )
  children?: (string | PopulatedChild)[];

  @oneToOne(
    () => PopulatedChild,
    { update: Cascade.CASCADE, delete: Cascade.CASCADE },
    true
  )
  single?: string | PopulatedChild;

  constructor(arg?: ModelArg<PopulatedParent>) {
    super(arg);
  }
}

const adapter = new RamAdapter({} as any, "null-relations");
let seq = 0;
const uid = (prefix: string) => `${prefix}-${++seq}`;

function repoFor<M extends Model>(clazz: Constructor<M>) {
  return Repository.forModel(clazz, adapter.alias) as Repository<M, RamAdapter>;
}

const child = (id: string, name = `child-${id}`) =>
  new NullRelChild({ id, name });

const parent = (
  id: string,
  extra: Partial<Record<keyof NullRelParent, any>> = {}
) =>
  new NullRelParent({
    id,
    name: `parent-${id}`,
    ...extra,
  } as any);

const tag = (id: string, name = `tag-${id}`) => new NullRelTag({ id, name });

const tagged = (id: string, extra: Record<string, any> = {}) =>
  new NullRelTagged({
    id,
    name: `tagged-${id}`,
    ...extra,
  } as any);

describe("oneToOne relation null/undefined updates", () => {
  it("links a model instance on create (cascade respected)", async () => {
    const pid = uid("p");
    const cid = uid("c");
    const repo = repoFor(NullRelParent);
    const created = await repo.create(parent(pid, { single: child(cid) }));
    expect(created.single).toBe(cid);
    await expect(repoFor(NullRelChild).read(cid)).resolves.toBeDefined();
  });

  it("an explicit null removes the link", async () => {
    const pid = uid("p");
    const cid = uid("c");
    const repo = repoFor(NullRelParent);
    await repo.create(parent(pid, { single: child(cid) }));

    const updated = await repo.update(parent(pid, { single: null }));
    expect(updated.single).toBeUndefined();
    expect((await repo.read(pid)).single).toBeUndefined();
  });

  it("an undefined value keeps the current link", async () => {
    const pid = uid("p");
    const cid = uid("c");
    const repo = repoFor(NullRelParent);
    await repo.create(parent(pid, { single: child(cid) }));

    const updated = await repo.update(parent(pid, { single: undefined }));
    expect(updated.single).toBe(cid);
    expect((await repo.read(pid)).single).toBe(cid);
  });

  it("an omitted value keeps the current link", async () => {
    const pid = uid("p");
    const cid = uid("c");
    const repo = repoFor(NullRelParent);
    await repo.create(parent(pid, { single: child(cid) }));

    const updated = await repo.update(parent(pid));
    expect(updated.single).toBe(cid);
    expect((await repo.read(pid)).single).toBe(cid);
  });

  it("a pk replaces the link", async () => {
    const pid = uid("p");
    const cid = uid("c");
    const other = uid("c");
    const repo = repoFor(NullRelParent);
    await repo.create(parent(pid, { single: child(cid) }));
    await repoFor(NullRelChild).create(child(other));

    const updated = await repo.update(parent(pid, { single: other }));
    expect(updated.single).toBe(other);
    expect((await repo.read(pid)).single).toBe(other);
  });

  it("a model instance replaces and cascades the update", async () => {
    const pid = uid("p");
    const cid = uid("c");
    const repo = repoFor(NullRelParent);
    await repo.create(parent(pid, { single: child(cid) }));

    await repo.update(parent(pid, { single: child(cid, "renamed") }));
    const childRead = await repoFor(NullRelChild).read(cid);
    expect(childRead.name).toBe("renamed");
  });
});

describe("manyToOne relation null/undefined updates", () => {
  it("links a model instance on create (cascade respected)", async () => {
    const pid = uid("p");
    const cid = uid("c");
    const repo = repoFor(NullRelParent);
    const created = await repo.create(parent(pid, { many: child(cid) }));
    expect(created.many).toBe(cid);
    await expect(repoFor(NullRelChild).read(cid)).resolves.toBeDefined();
  });

  it("an explicit null removes the link", async () => {
    const pid = uid("p");
    const cid = uid("c");
    const repo = repoFor(NullRelParent);
    await repo.create(parent(pid, { many: child(cid) }));

    const updated = await repo.update(parent(pid, { many: null }));
    expect(updated.many).toBeUndefined();
    expect((await repo.read(pid)).many).toBeUndefined();
  });

  it("an undefined value keeps the current link", async () => {
    const pid = uid("p");
    const cid = uid("c");
    const repo = repoFor(NullRelParent);
    await repo.create(parent(pid, { many: child(cid) }));

    const updated = await repo.update(parent(pid, { many: undefined }));
    expect(updated.many).toBe(cid);
    expect((await repo.read(pid)).many).toBe(cid);
  });

  it("an omitted value keeps the current link", async () => {
    const pid = uid("p");
    const cid = uid("c");
    const repo = repoFor(NullRelParent);
    await repo.create(parent(pid, { many: child(cid) }));

    const updated = await repo.update(parent(pid));
    expect(updated.many).toBe(cid);
  });

  it("a pk replaces the link", async () => {
    const pid = uid("p");
    const cid = uid("c");
    const other = uid("c");
    const repo = repoFor(NullRelParent);
    await repo.create(parent(pid, { many: child(cid) }));
    await repoFor(NullRelChild).create(child(other));

    const updated = await repo.update(parent(pid, { many: other }));
    expect(updated.many).toBe(other);
  });

  it("a model instance replaces and cascades the update", async () => {
    const pid = uid("p");
    const cid = uid("c");
    const repo = repoFor(NullRelParent);
    await repo.create(parent(pid, { many: child(cid) }));

    await repo.update(parent(pid, { many: child(cid, "renamed") }));
    const childRead = await repoFor(NullRelChild).read(cid);
    expect(childRead.name).toBe("renamed");
  });
});

describe("oneToMany relation null/undefined updates", () => {
  it("links model instances on create", async () => {
    const pid = uid("p");
    const c1 = uid("c");
    const c2 = uid("c");
    const repo = repoFor(NullRelParent);
    const created = await repo.create(
      parent(pid, { children: [child(c1), child(c2)] })
    );
    expect(created.children).toEqual([c1, c2]);
  });

  it("an undefined value keeps every current link", async () => {
    const pid = uid("p");
    const c1 = uid("c");
    const c2 = uid("c");
    const repo = repoFor(NullRelParent);
    await repo.create(parent(pid, { children: [child(c1), child(c2)] }));

    const updated = await repo.update(parent(pid, { children: undefined }));
    expect(updated.children).toEqual([c1, c2]);
    expect((await repo.read(pid)).children).toEqual([c1, c2]);
  });

  it("an omitted value keeps every current link", async () => {
    const pid = uid("p");
    const c1 = uid("c");
    const c2 = uid("c");
    const repo = repoFor(NullRelParent);
    await repo.create(parent(pid, { children: [child(c1), child(c2)] }));

    const updated = await repo.update(parent(pid));
    expect(updated.children).toEqual([c1, c2]);
  });

  it("an explicit null has the same effect as [] (no links)", async () => {
    const pid = uid("p");
    const c1 = uid("c");
    const c2 = uid("c");
    const repo = repoFor(NullRelParent);
    await repo.create(parent(pid, { children: [child(c1), child(c2)] }));

    const updated = await repo.update(parent(pid, { children: null }));
    expect(updated.children ?? []).toHaveLength(0);
    expect((await repo.read(pid)).children ?? []).toHaveLength(0);
  });

  it("an empty array removes the links", async () => {
    const pid = uid("p");
    const c1 = uid("c");
    const c2 = uid("c");
    const repo = repoFor(NullRelParent);
    await repo.create(parent(pid, { children: [child(c1), child(c2)] }));

    const updated = await repo.update(parent(pid, { children: [] }));
    expect(updated.children ?? []).toHaveLength(0);
    expect((await repo.read(pid)).children ?? []).toHaveLength(0);
  });

  it("an array of pks replaces the links", async () => {
    const pid = uid("p");
    const c1 = uid("c");
    const c2 = uid("c");
    const c3 = uid("c");
    const repo = repoFor(NullRelParent);
    await repo.create(parent(pid, { children: [child(c1), child(c2)] }));
    await repoFor(NullRelChild).create(child(c3));

    const updated = await repo.update(parent(pid, { children: [c3] }));
    expect(updated.children).toEqual([c3]);
    expect((await repo.read(pid)).children).toEqual([c3]);
  });

  it("an array of model instances replaces and cascades the links", async () => {
    const pid = uid("p");
    const c1 = uid("c");
    const c2 = uid("c");
    const repo = repoFor(NullRelParent);
    await repo.create(parent(pid, { children: [child(c1), child(c2)] }));

    const updated = await repo.update(
      parent(pid, { children: [child(c1, "renamed")] })
    );
    expect(updated.children).toEqual([c1]);
    const childRead = await repoFor(NullRelChild).read(c1);
    expect(childRead.name).toBe("renamed");
  });
});

describe("manyToMany relation null/undefined updates", () => {
  it("links model instances on create", async () => {
    const tid = uid("t");
    const g1 = uid("g");
    const g2 = uid("g");
    const repo = repoFor(NullRelTagged);
    const created = await repo.create(
      tagged(tid, { tags: [tag(g1), tag(g2)] })
    );
    expect(created.tags).toEqual([g1, g2]);
  });

  it("an undefined value keeps every current link", async () => {
    const tid = uid("t");
    const g1 = uid("g");
    const g2 = uid("g");
    const repo = repoFor(NullRelTagged);
    await repo.create(tagged(tid, { tags: [tag(g1), tag(g2)] }));

    const updated = await repo.update(tagged(tid, { tags: undefined }));
    expect(updated.tags).toEqual([g1, g2]);
    expect((await repo.read(tid)).tags).toEqual([g1, g2]);
  });

  it("an explicit null has the same effect as [] (no links)", async () => {
    const tid = uid("t");
    const g1 = uid("g");
    const g2 = uid("g");
    const repo = repoFor(NullRelTagged);
    await repo.create(tagged(tid, { tags: [tag(g1), tag(g2)] }));

    const updated = await repo.update(tagged(tid, { tags: null }));
    expect(updated.tags ?? []).toHaveLength(0);
    expect((await repo.read(tid)).tags ?? []).toHaveLength(0);
  });

  it("an array of pks replaces the links", async () => {
    const tid = uid("t");
    const g1 = uid("g");
    const g2 = uid("g");
    const g3 = uid("g");
    const repo = repoFor(NullRelTagged);
    await repo.create(tagged(tid, { tags: [tag(g1), tag(g2)] }));
    await repoFor(NullRelTag).create(tag(g3));

    const updated = await repo.update(tagged(tid, { tags: [g3] }));
    expect(updated.tags).toEqual([g3]);
    expect((await repo.read(tid)).tags).toEqual([g3]);
  });
});

describe("relation updates respect the cascade definition", () => {  it("a oneToOne link to an existing pk still updates, but the related row is not touched", async () => {
    const pid = uid("p");
    const cid = uid("c");
    const repo = repoFor(NoCascadeParent);
    const childRepo = repoFor(NoCascadeChild);

    await childRepo.create(new NoCascadeChild({ id: cid, name: "original" }));
    await repo.create(
      new NoCascadeParent({ id: pid, name: "p", single: cid })
    );

    const updated = await repo.update(
      new NoCascadeParent({ id: pid, name: "p", single: cid })
    );
    expect(updated.single).toBe(cid);
    expect((await childRepo.read(cid)).name).toBe("original");
  });

  it("a oneToMany array of pks still replaces the links, without touching the related rows", async () => {
    const pid = uid("p");
    const c1 = uid("c");
    const c2 = uid("c");
    const repo = repoFor(NoCascadeParent);
    const childRepo = repoFor(NoCascadeChild);

    await childRepo.create(new NoCascadeChild({ id: c1, name: "original" }));
    await childRepo.create(new NoCascadeChild({ id: c2, name: "original" }));

    await repo.create(
      new NoCascadeParent({ id: pid, name: "p", children: [c1, c2] })
    );

    const updated = await repo.update(
      new NoCascadeParent({ id: pid, name: "p", children: [c1] })
    );
    expect(updated.children).toEqual([c1]);
    expect((await childRepo.read(c2)).name).toBe("original");
  });
});

describe("populate=true after clearing a relation", () => {
  it("a populated oneToOne and a oneToMany read back as model instances", async () => {
    const pid = uid("p");
    const c1 = uid("c");
    const c2 = uid("c");
    const repo = repoFor(PopulatedParent);
    await repo.create(
      new PopulatedParent({
        id: pid,
        name: "p",
        single: { id: c1, name: "c" } as any,
        children: [{ id: c2, name: "c" }] as any,
      })
    );
    const read = await repo.read(pid);
    expect(read.single).toBeInstanceOf(PopulatedChild);
    expect((read.children ?? []).length).toBeGreaterThan(0);
    expect((read.children ?? [])[0]).toBeInstanceOf(PopulatedChild);
  });

  it("a populated oneToMany reads back with no error after the parent is cleared", async () => {
    const pid = uid("p");
    const c1 = uid("c");
    const repo = repoFor(PopulatedParent);
    await repo.create(
      new PopulatedParent({ id: pid, name: "p", children: [{ id: c1, name: "c" }] } as any)
    );
    await repo.update(new PopulatedParent({ id: pid, name: "p", children: null }));
    const read = await repo.read(pid);
    expect(read.children ?? []).toHaveLength(0);
  });
});
