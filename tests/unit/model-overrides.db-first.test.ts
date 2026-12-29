import "reflect-metadata";
import { it } from "@decaf-ts/for-testing";
import {
  version as dbVersion,
  transient,
} from "@decaf-ts/db-decorators";
import {
  list,
  Model,
  model,
  type ModelArg,
  required,
} from "@decaf-ts/decorator-validation";
import { Metadata, prop } from "@decaf-ts/decoration";
import {
  InternalError,
  persistentVersion,
  task,
  TaskContext,
  TaskHandler,
  version,
} from "../../src";

@model()
class DbFirstNormalVersionModel extends Model {
  @dbVersion()
  version!: number;

  constructor(arg?: ModelArg<DbFirstNormalVersionModel>) {
    super(arg);
  }
}

@model()
class DbFirstPersistentVersionModel extends Model {
  @version(true)
  version!: number;

  constructor(arg?: ModelArg<DbFirstPersistentVersionModel>) {
    super(arg);
  }
}

@model()
class DbFirstPersistentAliasModel extends Model {
  @persistentVersion()
  version!: number;

  constructor(arg?: ModelArg<DbFirstPersistentAliasModel>) {
    super(arg);
  }
}

@model()
class DbFirstBothVersionModel extends Model {
  @dbVersion()
  normalVersion!: number;

  @persistentVersion()
  persistentVersion!: number;

  constructor(arg?: ModelArg<DbFirstBothVersionModel>) {
    super(arg);
  }
}

@model()
class DbFirstMissingVersionModel extends Model {
  @required()
  name!: string;

  constructor(arg?: ModelArg<DbFirstMissingVersionModel>) {
    super(arg);
  }
}

@model()
class DbFirstMergeModel extends Model {
  @required()
  name!: string;

  @prop()
  count?: number;

  @list(String)
  tags?: string[];

  constructor(arg?: ModelArg<DbFirstMergeModel>) {
    super(arg);
  }
}

@model()
class DbFirstMergeTargetModel extends Model {
  @required()
  name!: string;

  @prop()
  count?: number;

  @list(String)
  tags?: string[];

  constructor(arg?: ModelArg<DbFirstMergeTargetModel>) {
    super(arg);
  }

  targetMarker(): string {
    return "target";
  }
}

@model()
class DbFirstTransientModel extends Model {
  @required()
  name!: string;

  @transient()
  cache?: string;

  constructor(arg?: ModelArg<DbFirstTransientModel>) {
    super(arg);
  }
}

@model()
class DbFirstPlainModel extends Model {
  @required()
  name!: string;

  constructor(arg?: ModelArg<DbFirstPlainModel>) {
    super(arg);
  }
}

@task("db-first-override-contract-task-handler")
class DbFirstOverrideContractTaskHandler extends TaskHandler<void, string> {
  async run(_input: void, ctx: TaskContext): Promise<string> {
    void _input;
    void ctx;
    return "ok";
  }
}

describe("override contract matrix (db-decorators then core)", () => {
  it("exposes Metadata.taskHandlerFor and the restored Metadata.taskFor alias", () => {
    expect(typeof (Metadata as any).taskHandlerFor).toBe("function");
    expect(typeof (Metadata as any).taskFor).toBe("function");
    expect(
      (Metadata as any).taskFor("db-first-override-contract-task-handler")
    ).toBe(DbFirstOverrideContractTaskHandler);
    expect(
      (Metadata as any).taskFor("db-first-override-contract-task-handler")
    ).toBe(
      (Metadata as any).taskHandlerFor(
        "db-first-override-contract-task-handler"
      )
    );
    expect(
      (Metadata as any).taskFor("unregistered-db-first-override-task")
    ).toBeUndefined();
    expect((Metadata as any).taskFor("toString")).toBeUndefined();
  });

  it("resolves normal and persistent version decorators after core loads", () => {
    const normal = new DbFirstNormalVersionModel({ version: 2 });
    expect(Model.versionProp(normal)).toBe("version");
    expect(Model.versionOf(normal)).toBe(2);

    const persistent = new DbFirstPersistentVersionModel({ version: 6 });
    expect(Model.versionProp(persistent)).toBe("version");
    expect(Model.versionOf(persistent)).toBe(6);

    const alias = new DbFirstPersistentAliasModel({ version: 8 });
    expect(Model.versionProp(alias)).toBe("version");
    expect(Model.versionOf(alias)).toBe(8);

    const both = new DbFirstBothVersionModel({
      normalVersion: 1,
      persistentVersion: 9,
    });
    expect(Model.versionProp(both)).toBe("persistentVersion");
    expect(Model.versionOf(both)).toBe(9);
  });

  it("reports missing/invalid version metadata with InternalError", () => {
    const missing = new DbFirstMissingVersionModel({ name: "missing" });
    expect(() => Model.versionProp(missing)).toThrow(InternalError);
    expect(() => Model.versionProp(missing)).toThrow(
      /DbFirstMissingVersionModel/
    );

    const invalid = new DbFirstNormalVersionModel({ version: -1 });
    expect(() => Model.versionOf(invalid)).toThrow(InternalError);
    expect(() => Model.versionOf(invalid)).toThrow(/Invalid version number/);
  });

  it("keeps single-owner Model.merge null/list/constructor semantics", () => {
    const oldModel = new DbFirstMergeModel({
      name: "old",
      count: 3,
      tags: ["a"],
    });
    const newModel = new DbFirstMergeModel({ name: "new" });
    (newModel as any).count = null;
    (newModel as any).tags = null;

    const merged = Model.merge(oldModel, newModel, DbFirstMergeModel);
    expect(merged).toBeInstanceOf(DbFirstMergeModel);
    expect(merged.name).toBe("new");
    expect(merged.count).toBeNull();
    expect(merged.tags).toEqual([]);

    const undefinedNew = new DbFirstMergeModel({ name: "new" });
    (undefinedNew as any).count = undefined;
    const kept = Model.merge(oldModel, undefinedNew, DbFirstMergeModel);
    expect(kept.count).toBe(3);
    expect(kept.tags).toEqual(["a"]);

    const targeted = Model.merge(
      oldModel,
      newModel,
      DbFirstMergeTargetModel
    );
    expect(targeted).toBeInstanceOf(DbFirstMergeTargetModel);
    expect((targeted as any).targetMarker()).toBe("target");
    expect(targeted.tags).toEqual([]);
  });

  it("keeps the base-only segregate shape after both packages load", () => {
    const transientModel = new DbFirstTransientModel({
      name: "n",
      cache: "c",
    });
    const result = Model.segregate(transientModel) as any;
    expect(Object.keys(result).sort()).toEqual(["model", "transient"]);
    expect(result).not.toHaveProperty("public");
    expect(result).not.toHaveProperty("privates");
    expect(result).not.toHaveProperty("shared");
    expect(result.transient).toEqual({ cache: "c" });

    const plain = new DbFirstPlainModel({ name: "p" });
    const plainResult = Model.segregate(plain) as any;
    expect(Object.keys(plainResult)).toEqual(["model"]);
    expect(plainResult.model).toBe(plain);
  });
});
