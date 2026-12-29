import "reflect-metadata";
import { it } from "@decaf-ts/for-testing";
import { DecoratorCategories, Metadata } from "@decaf-ts/decoration";
import {
  Model,
  ModelBuilder,
  AttributeBuilder,
} from "@decaf-ts/decorator-validation";
import { OperationKeys } from "@decaf-ts/db-decorators";
import { PersistenceKeys } from "../../src";

const MODEL_BUILDER_METHODS = [
  "table",
  "unique",
  "createdBy",
  "updatedBy",
  "createdAt",
  "updatedAt",
  "oneToOne",
  "oneToMany",
  "manyToOne",
  "manyToMany",
  "noValidateOn",
  "noValidateOnCreate",
  "noValidateOnUpdate",
  "noValidateOnCreateUpdate",
];

const ATTRIBUTE_BUILDER_METHODS = [
  "column",
  "unique",
  "createdBy",
  "updatedBy",
  "createdAt",
  "updatedAt",
  "noValidateOn",
  "noValidateOnCreate",
  "noValidateOnUpdate",
  "noValidateOnCreateUpdate",
];

const sorted = (values: string[]): string[] => [...values].sort();

function operationHandlerKeys(model: any, attr: string): string[] {
  const operations = Metadata.get(model, "operations") as any;
  const handlers = operations?.[attr]?.on?.create?.handlers;
  if (!handlers) return [];
  return Object.values(handlers as Record<string, any>).flatMap((byProp) =>
    Object.values(byProp as Record<string, any>).flatMap((byHandler) =>
      Object.keys(byHandler as Record<string, any>)
    )
  );
}

describe("core ModelBuilder runtime overrides", () => {
  it("registers every ModelBuilder helper in the Metadata MODEL_BUILDER category", () => {
    const registered = Metadata.decorators(
      DecoratorCategories.MODEL_BUILDER
    ) as Record<string, unknown>;
    const builder = ModelBuilder.builder() as any;
    for (const method of MODEL_BUILDER_METHODS) {
      expect(typeof registered[method]).toBe("function");
      expect(typeof builder[method]).toBe("function");
      expect((ModelBuilder.prototype as any)[method]).toBeUndefined();
    }
  });

  it("registers every AttributeBuilder helper in the Metadata ATTRIBUTE_BUILDER category", () => {
    const registered = Metadata.decorators(
      DecoratorCategories.ATTRIBUTE_BUILDER
    ) as Record<string, unknown>;
    const attribute = ModelBuilder.builder().string("probeAttr") as any;
    for (const method of ATTRIBUTE_BUILDER_METHODS) {
      expect(typeof registered[method]).toBe("function");
      expect(typeof attribute[method]).toBe("function");
      expect((AttributeBuilder.prototype as any)[method]).toBeUndefined();
    }
  });
});

describe("core ModelBuilder runtime behavior", () => {
  class FlatOne extends Model {}
  class FlatTwo extends Model {}
  class FlatThree extends Model {}
  class FlatFour extends Model {}

  it("chains every ModelBuilder override and records the expected metadata", () => {
    const builder = ModelBuilder.builder();
    builder.setName("RuntimeModelBuilderProbe");
    builder.string("id");
    builder.string("email");
    builder.string("creator");
    builder.string("updater");
    builder.string("createdAt");
    builder.string("updatedAt");
    builder.string("nvAll");
    builder.string("nvCreate");
    builder.string("nvUpdate");
    builder.string("nvBoth");

    const chained = builder
      .table("runtime_probe_table")
      .unique("email")
      .createdBy("creator")
      .updatedBy("updater")
      .createdAt("createdAt")
      .updatedAt("updatedAt")
      .oneToOne("o2o", FlatOne, undefined, false)
      .oneToMany("o2m", FlatTwo, undefined, false)
      .manyToOne("m2o", FlatThree, undefined, false)
      .manyToMany("m2m", FlatFour, undefined, false)
      .noValidateOn("nvAll", OperationKeys.CREATE, OperationKeys.UPDATE)
      .noValidateOnCreate("nvCreate")
      .noValidateOnUpdate("nvUpdate")
      .noValidateOnCreateUpdate("nvBoth");

    expect(chained).toBe(builder);

    const Built = builder.build();

    expect(Model.tableName(Built)).toBe("runtime_probe_table");
    expect(Model.fromTable("runtime_probe_table")).toBe(Built);

    expect(Metadata.get(Built, PersistenceKeys.UNIQUE)).toEqual({});
    expect(operationHandlerKeys(Built, "email")).toEqual([
      "uniqueOnCreateUpdate",
    ]);

    expect(Metadata.createdBy(Built)).toBe("creator");
    expect(Metadata.updatedBy(Built)).toBe("updater");
    expect(Metadata.get(Built, PersistenceKeys.CREATED_BY)).toBe("creator");
    expect(Metadata.get(Built, PersistenceKeys.UPDATED_BY)).toBe("updater");
    expect(Model.generated(Built, "creator")).toBe(true);
    expect(Model.generated(Built, "updater")).toBe(true);

    expect(Model.generated(Built, "createdAt")).toBe(true);
    expect(Model.generated(Built, "updatedAt")).toBe(true);
    const validation = Metadata.get(Built, "validation") as any;
    expect(validation.createdAt.required).toBeDefined();
    expect(validation.createdAt.date).toBeDefined();
    expect(validation.createdAt.readonly).toBeDefined();
    expect(validation.updatedAt.required).toBeDefined();
    expect(validation.updatedAt.date).toBeDefined();
    expect(validation.updatedAt.readonly).toBeUndefined();
    expect(
      (Metadata.get(Built, "db") as any).update.validation.timestamp.message
    ).toBeDefined();

    expect(sorted(Model.relations(Built) as string[])).toEqual([
      "m2m",
      "m2o",
      "o2m",
      "o2o",
    ]);
    const relationExpectations: Array<[string, any, string]> = [
      ["o2o", FlatOne, PersistenceKeys.ONE_TO_ONE],
      ["o2m", FlatTwo, PersistenceKeys.ONE_TO_MANY],
      ["m2o", FlatThree, PersistenceKeys.MANY_TO_ONE],
      ["m2m", FlatFour, PersistenceKeys.MANY_TO_MANY],
    ];
    for (const [prop, target, key] of relationExpectations) {
      const relation = Model.relations(Built, prop as any) as any;
      expect(relation.class).toBe(target);
      expect(relation.key).toBe(key);
      expect(relation.populate).toBe(false);
    }
    expect(Model.nestedRelations(Built)).toEqual([]);

    const noValidate = Metadata.get(Built, PersistenceKeys.NO_VALIDATE) as any;
    expect(sorted(noValidate.nvAll)).toEqual(["create", "update"]);
    expect(sorted(noValidate.nvCreate)).toEqual(["create"]);
    expect(sorted(noValidate.nvUpdate)).toEqual(["update"]);
    expect(sorted(noValidate.nvBoth)).toEqual(["create", "update"]);

    expect(
      sorted(Metadata.validationExceptions(Built, OperationKeys.CREATE))
    ).toEqual(["nvAll", "nvBoth", "nvCreate"]);
    expect(
      sorted(Metadata.validationExceptions(Built, OperationKeys.UPDATE))
    ).toEqual(["nvAll", "nvBoth", "nvUpdate"]);
  });

  it("resolves nested relations for models built through the builder", () => {
    const grandBuilder = ModelBuilder.builder();
    grandBuilder.setName("RuntimeNestedGrand");
    grandBuilder.string("id");
    const Grand = grandBuilder.build();

    const childBuilder = ModelBuilder.builder();
    childBuilder.setName("RuntimeNestedChild");
    childBuilder.string("id");
    childBuilder.oneToOne("grand", Grand);
    const Child = childBuilder.build();

    const parentBuilder = ModelBuilder.builder();
    parentBuilder.setName("RuntimeNestedParent");
    parentBuilder.string("id");
    parentBuilder.oneToMany("children", Child);
    const Parent = parentBuilder.build();

    expect(Model.relations(Child) as string[]).toEqual(["grand"]);
    expect(Model.relations(Parent) as string[]).toEqual(["children"]);
    expect(Model.nestedRelations(Parent)).toEqual(["children.grand"]);
  });
});

describe("core AttributeBuilder runtime behavior", () => {
  it("chains every AttributeBuilder override and builds the expected metadata", () => {
    const builder = ModelBuilder.builder();
    builder.setName("RuntimeAttributeBuilderProbe");

    const columnAttr = builder.string("columnAttr");
    const uniqueAttr = builder.string("uniqueAttr");
    const creatorAttr = builder.string("creatorAttr");
    const updaterAttr = builder.string("updaterAttr");
    const createdAtAttr = builder.string("createdAtAttr");
    const updatedAtAttr = builder.string("updatedAtAttr");
    const nvAllAttr = builder.string("nvAllAttr");
    const nvCreateAttr = builder.string("nvCreateAttr");
    const nvUpdateAttr = builder.string("nvUpdateAttr");
    const nvBothAttr = builder.string("nvBothAttr");
    const chainedAttr = builder.string("chainedAttr");

    expect(columnAttr.column("probe_col")).toBe(columnAttr);
    expect(uniqueAttr.unique()).toBe(uniqueAttr);
    expect(creatorAttr.createdBy()).toBe(creatorAttr);
    expect(updaterAttr.updatedBy()).toBe(updaterAttr);
    expect(createdAtAttr.createdAt()).toBe(createdAtAttr);
    expect(updatedAtAttr.updatedAt()).toBe(updatedAtAttr);
    expect(
      nvAllAttr.noValidateOn(OperationKeys.CREATE, OperationKeys.UPDATE)
    ).toBe(nvAllAttr);
    expect(nvCreateAttr.noValidateOnCreate()).toBe(nvCreateAttr);
    expect(nvUpdateAttr.noValidateOnUpdate()).toBe(nvUpdateAttr);
    expect(nvBothAttr.noValidateOnCreateUpdate()).toBe(nvBothAttr);
    expect(chainedAttr.column("probe_chained").noValidateOnCreate()).toBe(
      chainedAttr
    );

    const Built = builder.build();

    expect(Model.columnName(Built, "columnAttr")).toBe("probe_col");
    expect(
      Metadata.get(Built, Metadata.key(PersistenceKeys.COLUMN, "columnAttr"))
    ).toBe("probe_col");
    expect(Model.columnName(Built, "chainedAttr")).toBe("probe_chained");

    expect(operationHandlerKeys(Built, "uniqueAttr")).toEqual([
      "uniqueOnCreateUpdate",
    ]);
    expect(Metadata.createdBy(Built)).toBe("creatorAttr");
    expect(Metadata.updatedBy(Built)).toBe("updaterAttr");
    expect(Model.generated(Built, "creatorAttr")).toBe(true);
    expect(Model.generated(Built, "updaterAttr")).toBe(true);

    expect(Model.generated(Built, "createdAtAttr")).toBe(true);
    expect(Model.generated(Built, "updatedAtAttr")).toBe(true);
    const validation = Metadata.get(Built, "validation") as any;
    expect(validation.createdAtAttr.required).toBeDefined();
    expect(validation.createdAtAttr.date).toBeDefined();
    expect(validation.createdAtAttr.readonly).toBeDefined();
    expect(validation.updatedAtAttr.required).toBeDefined();
    expect(validation.updatedAtAttr.date).toBeDefined();
    expect(validation.updatedAtAttr.readonly).toBeUndefined();
    expect(
      (Metadata.get(Built, "db") as any).update.validation.timestamp.message
    ).toBeDefined();

    const noValidate = Metadata.get(Built, PersistenceKeys.NO_VALIDATE) as any;
    expect(sorted(noValidate.nvAllAttr)).toEqual(["create", "update"]);
    expect(sorted(noValidate.nvCreateAttr)).toEqual(["create"]);
    expect(sorted(noValidate.nvUpdateAttr)).toEqual(["update"]);
    expect(sorted(noValidate.nvBothAttr)).toEqual(["create", "update"]);
    expect(sorted(noValidate.chainedAttr)).toEqual(["create"]);

    expect(
      sorted(Metadata.validationExceptions(Built, OperationKeys.CREATE))
    ).toEqual(["chainedAttr", "nvAllAttr", "nvBothAttr", "nvCreateAttr"]);
    expect(
      sorted(Metadata.validationExceptions(Built, OperationKeys.UPDATE))
    ).toEqual(["nvAllAttr", "nvBothAttr", "nvUpdateAttr"]);
  });
});
