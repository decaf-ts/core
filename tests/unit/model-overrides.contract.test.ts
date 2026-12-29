import "reflect-metadata";
import { it } from "@decaf-ts/for-testing";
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
import {
  version as dbVersion,
  transient,
} from "@decaf-ts/db-decorators";

@model()
class NormalVersionModel extends Model {
  @dbVersion()
  version!: number;

  constructor(arg?: ModelArg<NormalVersionModel>) {
    super(arg);
  }
}

@model()
class PersistentVersionModel extends Model {
  @version(true)
  version!: number;

  constructor(arg?: ModelArg<PersistentVersionModel>) {
    super(arg);
  }
}

@model()
class PersistentAliasModel extends Model {
  @persistentVersion()
  version!: number;

  constructor(arg?: ModelArg<PersistentAliasModel>) {
    super(arg);
  }
}

@model()
class BothVersionModel extends Model {
  @dbVersion()
  normalVersion!: number;

  @persistentVersion()
  persistentVersion!: number;

  constructor(arg?: ModelArg<BothVersionModel>) {
    super(arg);
  }
}

@model()
class MissingVersionModel extends Model {
  @required()
  name!: string;

  constructor(arg?: ModelArg<MissingVersionModel>) {
    super(arg);
  }
}

@model()
class MergeModel extends Model {
  @required()
  name!: string;

  @prop()
  count?: number;

  @list(String)
  tags?: string[];

  constructor(arg?: ModelArg<MergeModel>) {
    super(arg);
  }
}

@model()
class MergeTargetModel extends Model {
  @required()
  name!: string;

  @prop()
  count?: number;

  @list(String)
  tags?: string[];

  constructor(arg?: ModelArg<MergeTargetModel>) {
    super(arg);
  }

  targetMarker(): string {
    return "target";
  }
}

@model()
class BaseTransientModel extends Model {
  @required()
  name!: string;

  @transient()
  cache?: string;

  constructor(arg?: ModelArg<BaseTransientModel>) {
    super(arg);
  }
}

@model()
class BasePlainModel extends Model {
  @required()
  name!: string;

  constructor(arg?: ModelArg<BasePlainModel>) {
    super(arg);
  }
}

@task("override-contract-matrix-task-handler")
class OverrideContractMatrixTaskHandler extends TaskHandler<void, string> {
  async run(_input: void, ctx: TaskContext): Promise<string> {
    void _input;
    void ctx;
    return "ok";
  }
}

describe("override contract matrix (core then db-decorators)", () => {
  it("exposes Metadata.taskHandlerFor and the restored Metadata.taskFor alias", () => {
    expect(typeof (Metadata as any).taskHandlerFor).toBe("function");
    expect(typeof (Metadata as any).taskFor).toBe("function");
    expect(
      (Metadata as any).taskFor("override-contract-matrix-task-handler")
    ).toBe(OverrideContractMatrixTaskHandler);
    expect(
      (Metadata as any).taskFor("override-contract-matrix-task-handler")
    ).toBe(
      (Metadata as any).taskHandlerFor(
        "override-contract-matrix-task-handler"
      )
    );
    expect(
      (Metadata as any).taskFor("unregistered-override-contract-task")
    ).toBeUndefined();
    expect((Metadata as any).taskFor("toString")).toBeUndefined();
  });

  it("resolves db-decorators @version(), core @version(true) and @persistentVersion()", () => {
    const normal = new NormalVersionModel({ version: 3 });
    expect(Model.versionProp(normal)).toBe("version");
    expect(Model.versionOf(normal)).toBe(3);

    const persistent = new PersistentVersionModel({ version: 4 });
    expect(Model.versionProp(persistent)).toBe("version");
    expect(Model.versionOf(persistent)).toBe(4);

    const alias = new PersistentAliasModel({ version: 5 });
    expect(Model.versionProp(alias)).toBe("version");
    expect(Model.versionOf(alias)).toBe(5);
  });

  it("resolves persistent-version before version when both are present", () => {
    const both = new BothVersionModel({
      normalVersion: 2,
      persistentVersion: 7,
    });
    expect(Model.versionProp(both)).toBe("persistentVersion");
    expect(Model.versionOf(both)).toBe(7);
  });

  it("throws InternalError for missing version metadata and invalid version values", () => {
    const missing = new MissingVersionModel({ name: "no-version" });
    expect(() => Model.versionProp(missing)).toThrow(InternalError);
    expect(() => Model.versionProp(missing)).toThrow(/MissingVersionModel/);
    expect(() => Model.versionOf(missing)).toThrow(InternalError);

    for (const invalid of [0, -2, "3", undefined] as any[]) {
      const modelInstance = new NormalVersionModel({ version: invalid });
      expect(() => Model.versionOf(modelInstance)).toThrow(InternalError);
      expect(() => Model.versionOf(modelInstance)).toThrow(
        /Invalid version number/
      );
    }
  });

  it("keeps single-owner Model.merge null/list/constructor semantics", () => {
    const oldModel = new MergeModel({
      name: "old",
      count: 7,
      tags: ["a"],
    });
    const newModel = new MergeModel({ name: "new" });
    (newModel as any).count = null;
    (newModel as any).tags = null;

    const merged = Model.merge(oldModel, newModel, MergeModel);
    expect(merged).toBeInstanceOf(MergeModel);
    expect(merged.name).toBe("new");
    expect(merged.count).toBeNull();
    expect(merged.tags).toEqual([]);

    const undefModel = new MergeModel({ name: "new" });
    (undefModel as any).count = undefined;
    const kept = Model.merge(oldModel, undefModel, MergeModel);
    expect(kept.count).toBe(7);
    expect(kept.tags).toEqual(["a"]);

    const targeted = Model.merge(oldModel, newModel, MergeTargetModel);
    expect(targeted).toBeInstanceOf(MergeTargetModel);
    expect((targeted as any).targetMarker()).toBe("target");
    expect(targeted.tags).toEqual([]);
  });

  it("keeps the base-only segregate shape with core imported", () => {
    const transientModel = new BaseTransientModel({
      name: "n",
      cache: "c",
    });
    const result = Model.segregate(transientModel) as any;
    expect(Object.keys(result).sort()).toEqual(["model", "transient"]);
    expect(result).not.toHaveProperty("public");
    expect(result).not.toHaveProperty("privates");
    expect(result).not.toHaveProperty("shared");
    expect(result.transient).toEqual({ cache: "c" });

    const plain = new BasePlainModel({ name: "p" });
    const plainResult = Model.segregate(plain) as any;
    expect(Object.keys(plainResult)).toEqual(["model"]);
    expect(plainResult.model).toBe(plain);
  });
});
