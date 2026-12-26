import "reflect-metadata";
import { it } from "@decaf-ts/for-testing";
import { Metadata } from "@decaf-ts/decoration";
import { Model } from "@decaf-ts/decorator-validation";
import { Injectables } from "@decaf-ts/injectable-decorators";
import * as core from "../../src";

const METADATA_STATICS = [
  "tasks",
  "taskHandlerFor",
  "validationExceptions",
  "migrationsFor",
  "migrations",
  "relations",
  "createdBy",
  "updatedBy",
] as const;

const MODEL_STATICS = [
  "relations",
  "nestedRelations",
  "generatedBySequence",
  "fromTable",
  "tableName",
  "columnName",
  "defaultQueryAttributes",
  "sequenceName",
  "sequenceFor",
  "indexes",
] as const;

const INJECTABLES_STATICS = ["services", "repositories"] as const;

const PUBLIC_FREE_FUNCTIONS = [
  "tasks",
  "taskHandlerFor",
  "validationExceptions",
  "migrationsFor",
  "migrations",
  "relations",
  "metadataRelations",
  "nestedRelations",
  "generatedBySequence",
  "fromTable",
  "createdByProperty",
  "updatedByProperty",
  "tableName",
  "columnName",
  "defaultQueryAttributes",
  "sequenceName",
  "sequenceFor",
  "indexes",
  "services",
  "repositories",
] as const;

describe("core import contract", () => {
  it("does not install core Metadata, Model or Injectables statics on import", () => {
    for (const name of METADATA_STATICS) {
      expect((Metadata as any)[name]).toBeUndefined();
    }
    for (const name of MODEL_STATICS) {
      expect((Model as any)[name]).toBeUndefined();
    }
    for (const name of INJECTABLES_STATICS) {
      expect((Injectables as any)[name]).toBeUndefined();
    }
  });

  it("does not install the core InjectablesRegistry override on import", () => {
    const active = (Injectables as any).actingInjectablesRegistry;
    expect(active instanceof core.InjectablesRegistry).toBe(false);
  });

  it("exposes the extension controls and introspection free functions on the public entry", () => {
    expect(core.CORE_EXTENSION).toBe("@decaf-ts/core");
    expect(typeof core.installCore).toBe("function");
    expect(typeof core.autoInstallCore).toBe("function");
    expect(typeof core.uninstallCore).toBe("function");
    for (const name of PUBLIC_FREE_FUNCTIONS) {
      expect(typeof (core as any)[name]).toBe("function");
    }
    expect(typeof core.table).toBe("function");
    expect(typeof core.pk).toBe("function");
    expect(typeof core.sequence).toBe("function");
    expect(typeof core.repository).toBe("function");
    expect(typeof core.service).toBe("function");
    expect(typeof core.task).toBe("function");
    expect(typeof core.migration).toBe("function");
    expect(typeof core.index).toBe("function");
  });
});
