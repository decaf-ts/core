import "reflect-metadata";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { it } from "@decaf-ts/for-testing";
import { DecoratorCategories, Metadata } from "@decaf-ts/decoration";
import {
  Model,
  ModelBuilder,
  model,
  ModelArg,
} from "@decaf-ts/decorator-validation";
import { Injectables } from "@decaf-ts/injectable-decorators";
import { OperationKeys, id } from "@decaf-ts/db-decorators";
import * as entry from "../../src";
import {
  Adapter,
  createdBy,
  column,
  currentTaskLogContext,
  defaultQueryAttr,
  Dispatch,
  index,
  noValidateOn,
  oneToOne,
  Repository,
  runWithTaskLogContext,
  Sequence,
  sequence,
  table,
  task,
  TaskHandler,
  updatedBy,
} from "../../src";

const PACKAGE_ROOT = resolve(__dirname, "../..");
const REQUESTED_PACKAGE_NAME = "@decaf-ts/core";
const PACKAGE_VERSION = JSON.parse(
  readFileSync(resolve(__dirname, "../../package.json"), "utf8")
).version as string;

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

const INJECTABLE_STATICS = ["services", "repositories"] as const;

const REMOVED_EXPORTS = [
  "installCore",
  "uninstallCore",
  "CORE_EXTENSION",
  "autoInstallCore",
  "registerCoreInstaller",
  "suppressCoreAutoInstall",
  "resumeCoreAutoInstall",
  "isCoreAutoInstallSuppressed",
  "metadataRelations",
  "relations",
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
  "tasks",
  "taskHandlerFor",
  "validationExceptions",
  "migrationsFor",
  "migrations",
  "services",
  "repositories",
  "resolveStorage",
] as const;

const CORE_BUILDER_HELPERS = [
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
] as const;

const CORE_ATTRIBUTE_HELPERS = [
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
] as const;

const EXPECTED_SIDE_EFFECTS = [
  "./lib/esm/index.js",
  "./lib/cjs/index.cjs",
  "./lib/esm/overrides/index.js",
  "./lib/esm/overrides/overrides.js",
  "./lib/esm/overrides/ModelBuilderExtensions.js",
  "./lib/esm/persistence/index.js",
  "./lib/esm/persistence/Sequence.js",
  "./lib/esm/persistence/Dispatch.js",
  "./lib/esm/repository/index.js",
  "./lib/esm/repository/Repository.js",
  "./lib/esm/ram/index.js",
  "./lib/esm/fs/index.js",
];

type ModuleKind = "esm" | "cjs";

function probeScript(moduleKind: ModuleKind, body: string): string {
  const header =
    moduleKind === "esm"
      ? [
          'import { DecoratorCategories, Metadata } from "@decaf-ts/decoration";',
          'import { Model, ModelBuilder, model } from "@decaf-ts/decorator-validation";',
          'import { Injectables } from "@decaf-ts/injectable-decorators";',
          'import { OperationKeys, id } from "@decaf-ts/db-decorators";',
          `import * as mod from ${JSON.stringify(
            pathToFileURL(resolve(PACKAGE_ROOT, "lib/esm/index.js")).href
          )};`,
        ]
      : [
          'const { DecoratorCategories, Metadata } = require("@decaf-ts/decoration");',
          'const { Model, ModelBuilder, model } = require("@decaf-ts/decorator-validation");',
          'const { Injectables } = require("@decaf-ts/injectable-decorators");',
          'const { OperationKeys, id } = require("@decaf-ts/db-decorators");',
          `const mod = require(${JSON.stringify(
            resolve(PACKAGE_ROOT, "lib/cjs/index.cjs")
          )});`,
        ];
  return [...header, body].join("\n");
}

function runFreshProcess(moduleKind: ModuleKind, body: string): any {
  const args =
    moduleKind === "esm"
      ? ["--input-type=module", "-e", probeScript(moduleKind, body)]
      : ["-e", probeScript(moduleKind, body)];
  const output = execFileSync(process.execPath, args, {
    cwd: PACKAGE_ROOT,
    encoding: "utf8",
  });
  return JSON.parse(output.trim());
}

function freshImportProbe(moduleKind: ModuleKind) {
  return runFreshProcess(
    moduleKind,
    `
const typeMap = (target, names) =>
  Object.fromEntries(names.map((name) => [name, typeof target[name]]));

class ProbeChild extends Model { constructor(arg) { super(arg); } }
class ProbeModel extends Model { constructor(arg) { super(arg); } }
id()(ProbeModel.prototype, "id");
mod.table("core_probe_table")(ProbeModel);
mod.column("name_col")(ProbeModel.prototype, "name");
mod.createdBy()(ProbeModel.prototype, "creator");
mod.updatedBy()(ProbeModel.prototype, "updater");
mod.noValidateOn(OperationKeys.CREATE)(ProbeModel.prototype, "skip");
mod.oneToOne(ProbeChild)(ProbeModel.prototype, "child");
mod.sequence({ type: "serial" })(ProbeModel.prototype, "seq");
mod.index()(ProbeModel.prototype, "name");
mod.defaultQueryAttr()(ProbeModel.prototype, "name");
const Probe = model()(ProbeModel);

class ProbeTaskHandler extends mod.TaskHandler { async run() { return "ok"; } }
mod.task("probe-core-task")(ProbeTaskHandler);

const builder = ModelBuilder.builder();
builder.setName("ImportTimeCoreBuilder");
builder.string("name").column("builder_name_col");
builder.table("core_builder_table");
const Built = builder.build();

const probeBuilder = ModelBuilder.builder();
const probeAttribute = probeBuilder.string("probeAttribute");

const AdapterClass = mod.Adapter;
const builderCategory = Object.keys(Metadata.decorators(DecoratorCategories.MODEL_BUILDER));
const attributeCategory = Object.keys(Metadata.decorators(DecoratorCategories.ATTRIBUTE_BUILDER));

const coreBuilderKeys = ${JSON.stringify(CORE_BUILDER_HELPERS)};
const coreAttributeKeys = ${JSON.stringify(CORE_ATTRIBUTE_HELPERS)};

console.log(JSON.stringify({
  packageName: mod.PACKAGE_NAME,
  version: mod.VERSION,
  library: Metadata.libraries()[mod.PACKAGE_NAME] ?? null,
  metadataStatics: typeMap(Metadata, ${JSON.stringify(METADATA_STATICS)}),
  modelStatics: typeMap(Model, ${JSON.stringify(MODEL_STATICS)}),
  injectableStatics: typeMap(Injectables, ${JSON.stringify(INJECTABLE_STATICS)}),
  exports: Object.fromEntries(${JSON.stringify(REMOVED_EXPORTS)}.map((name) => [name, typeof mod[name]])),
  resolveStorage: typeof mod.resolveStorage,
  adapterHooks: {
    repository: AdapterClass._baseRepository === mod.Repository,
    sequence: AdapterClass._baseSequence === mod.Sequence,
    dispatch: AdapterClass._baseDispatch === mod.Dispatch,
  },
  builderCategory: coreBuilderKeys.filter((key) => builderCategory.includes(key)).sort(),
  attributeCategory: coreAttributeKeys.filter((key) => attributeCategory.includes(key)).sort(),
  builderInstance: coreBuilderKeys.map((key) => [key, typeof probeBuilder[key]]),
  attributeInstance: coreAttributeKeys.map((key) => [key, typeof probeAttribute[key]]),
  built: {
    tableName: Model.tableName(Built),
    columnName: Model.columnName(Built, "name"),
  },
  behavior: {
    tableName: Model.tableName(Probe),
    columnName: Model.columnName(Probe, "name"),
    fromTable: Model.fromTable("core_probe_table") === Probe,
    relations: Model.relations(Probe),
    metadataRelations: Metadata.relations(Probe),
    nestedRelations: Model.nestedRelations(Probe),
    createdBy: Metadata.createdBy(Probe),
    updatedBy: Metadata.updatedBy(Probe),
    validationExceptions: Metadata.validationExceptions(Probe, OperationKeys.CREATE),
    sequenceName: Model.sequenceName(Probe, "a"),
    sequenceForSeq: Model.sequenceFor(Probe, "seq").type,
    sequenceForPk: typeof Model.sequenceFor(Probe),
    generatedBySequence: typeof Model.generatedBySequence(Probe),
    defaultQueryAttributes: Model.defaultQueryAttributes(Probe),
    defaultQueryAttributesFallback: Model.defaultQueryAttributes(Probe, true),
    indexes: Object.keys(Model.indexes(Probe)),
    tasks: Metadata.tasks()["probe-core-task"] === ProbeTaskHandler,
    taskHandlerFor: Metadata.taskHandlerFor("probe-core-task") === ProbeTaskHandler,
    taskHandlerInherited: Metadata.taskHandlerFor("toString") ?? null,
    migrations: typeof Metadata.migrations,
    migrationsFor: typeof Metadata.migrationsFor,
    services: typeof Injectables.services,
    repositories: typeof Injectables.repositories,
  },
  preserved: {
    TaskEngine: typeof mod.TaskEngine,
    CompositeTaskHandler: typeof mod.CompositeTaskHandler,
    CompositeTaskBuilder: typeof mod.CompositeTaskBuilder,
    currentTaskLogContext: typeof mod.currentTaskLogContext,
    runWithTaskLogContext: typeof mod.runWithTaskLogContext,
  },
}));
`
  );
}

class LocalProbeChild extends Model {
  constructor(arg?: ModelArg<LocalProbeChild>) {
    super(arg);
  }
}

@table("local_core_probe_table")
@model()
class LocalProbeModel extends Model {
  @id()
  id?: string;

  @column("local_name_col")
  name?: string;

  @createdBy()
  creator?: string;

  @updatedBy()
  updater?: string;

  @sequence({ type: "serial" })
  seq?: string;

  @index()
  indexed?: string;

  @defaultQueryAttr()
  queryAttr?: string;

  @noValidateOn(OperationKeys.CREATE)
  skipped?: string;

  @oneToOne(() => LocalProbeChild)
  child?: LocalProbeChild;

  constructor(arg?: ModelArg<LocalProbeModel>) {
    super(arg);
  }
}

@task("probe-core-local-task")
class LocalProbeTask extends TaskHandler<void, string> {
  async run(): Promise<string> {
    return "ok";
  }
}

void LocalProbeTask;

describe("core import-time statics contract", () => {
  it("registers the package library and restores every static on source import", () => {
    expect(Metadata.libraries()[entry.PACKAGE_NAME]).toBe(entry.VERSION);

    for (const name of METADATA_STATICS) {
      expect(typeof (Metadata as any)[name]).toBe("function");
    }
    for (const name of MODEL_STATICS) {
      expect(typeof (Model as any)[name]).toBe("function");
    }
    for (const name of INJECTABLE_STATICS) {
      expect(typeof (Injectables as any)[name]).toBe("function");
    }
  });

  it("wires Adapter base hooks at import time", () => {
    expect((Adapter as any)._baseRepository).toBe(Repository);
    expect((Adapter as any)._baseSequence).toBe(Sequence);
    expect((Adapter as any)._baseDispatch).toBe(Dispatch);
  });

  it("removes install, auto-install, free introspection and resolveStorage exports", () => {
    for (const name of REMOVED_EXPORTS) {
      expect((entry as any)[name]).toBeUndefined();
    }
    expect(Object.keys(entry)).not.toContain("resolveStorage");
    expect(Object.keys(entry)).not.toContain("installCore");
    expect(Object.keys(entry)).not.toContain("suppressCoreAutoInstall");
  });

  it("deletes the removed extension/auto-install/introspection source files", () => {
    for (const relative of [
      "src/extensions.ts",
      "src/internal/auto-install.ts",
      "src/model/introspection.ts",
      "src/persistence/introspection.ts",
    ]) {
      expect(existsSync(resolve(PACKAGE_ROOT, relative))).toBe(false);
    }
  });

  it("keeps resolveStorage internal in tasks/ambient while exporting ambient helpers", () => {
    const source = readFileSync(
      resolve(PACKAGE_ROOT, "src/tasks/ambient.ts"),
      "utf8"
    );
    expect(source).toContain("function resolveStorage");
    expect(source).not.toMatch(/export\s+(async\s+)?(function|const|let|var)\s+resolveStorage/);
    expect(typeof currentTaskLogContext).toBe("function");
    expect(typeof runWithTaskLogContext).toBe("function");
  });

  it("registers core ModelBuilder and AttributeBuilder helpers in Metadata categories", () => {
    const modelBuilder = Metadata.decorators(
      DecoratorCategories.MODEL_BUILDER
    ) as Record<string, any>;
    const attributeBuilder = Metadata.decorators(
      DecoratorCategories.ATTRIBUTE_BUILDER
    ) as Record<string, any>;

    for (const key of CORE_BUILDER_HELPERS) {
      expect(typeof modelBuilder[key]).toBe("function");
    }
    expect(Object.keys(attributeBuilder).sort()).toEqual(
      [...CORE_ATTRIBUTE_HELPERS].sort()
    );

    const builder = ModelBuilder.builder();
    for (const key of CORE_BUILDER_HELPERS) {
      expect(typeof (builder as any)[key]).toBe("function");
    }
    const attribute = builder.string("probeAttr");
    for (const key of CORE_ATTRIBUTE_HELPERS) {
      expect(typeof (attribute as any)[key]).toBe("function");
    }
  });

  it("restores core static behavior on a model defined with decorators", () => {
    expect(Model.tableName(LocalProbeModel)).toBe("local_core_probe_table");
    expect(Model.columnName(LocalProbeModel, "name")).toBe("local_name_col");
    expect(Model.fromTable("local_core_probe_table")).toBe(LocalProbeModel);
    expect(Metadata.createdBy(LocalProbeModel)).toBe("creator");
    expect(Metadata.updatedBy(LocalProbeModel)).toBe("updater");
    expect(Model.relations(LocalProbeModel)).toEqual(["child"]);
    expect(Metadata.relations(LocalProbeModel)).toEqual(["child"]);
    expect(Model.nestedRelations(LocalProbeModel)).toEqual([]);
    expect(
      Metadata.validationExceptions(LocalProbeModel, OperationKeys.CREATE)
    ).toEqual(["skipped"]);
    expect(Model.sequenceName(LocalProbeModel, "suffix")).toBe(
      "local_core_probe_table_suffix"
    );
    expect(Model.sequenceFor(LocalProbeModel, "seq").type).toBe("serial");
    expect(typeof Model.generatedBySequence(LocalProbeModel)).toBe("boolean");
    expect(Model.defaultQueryAttributes(LocalProbeModel)).toEqual([
      "queryAttr",
    ]);
    expect(Model.defaultQueryAttributes(LocalProbeModel, true)).toEqual([
      "queryAttr",
    ]);
    expect(Object.keys(Model.indexes(LocalProbeModel))).toEqual(["indexed"]);
    expect(Metadata.tasks()["probe-core-local-task"]).toBe(LocalProbeTask);
    expect(Metadata.taskHandlerFor("probe-core-local-task")).toBe(
      LocalProbeTask
    );
    expect(Metadata.taskHandlerFor("toString")).toBeUndefined();
    expect(typeof Metadata.migrations).toBe("function");
    expect(typeof Metadata.migrationsFor).toBe("function");
  });

  it("preserves P1-8/P2-2a/P2-2b task engine surfaces and their tests", () => {
    expect(typeof entry.TaskEngine).toBe("function");
    expect(typeof entry.CompositeTaskHandler).toBe("function");
    expect(typeof entry.CompositeTaskBuilder).toBe("function");
    expect(typeof entry.currentTaskLogContext).toBe("function");
    expect(typeof entry.runWithTaskLogContext).toBe("function");

    for (const relative of [
      "tests/unit/override-contracts.cross-package.test.ts",
      "tests/integration/task-engine-claim-concurrency.test.ts",
      "tests/integration/composite-tasks.test.ts",
      "tests/unit/composite-task-builder-invariants.test.ts",
      "tests/integration/task-logging-reliability.test.ts",
      "tests/unit/task-handler-for-own-properties.test.ts",
    ]) {
      expect(existsSync(resolve(PACKAGE_ROOT, relative))).toBe(true);
    }
  });

  it("declares truthful sideEffects entries backed by source and built outputs", () => {
    const pkg = JSON.parse(
      readFileSync(resolve(PACKAGE_ROOT, "package.json"), "utf8")
    );
    expect(Array.isArray(pkg.sideEffects)).toBe(true);
    const sideEffects: string[] = pkg.sideEffects;
    for (const expected of EXPECTED_SIDE_EFFECTS) {
      expect(sideEffects).toContain(expected);
    }
    const builtAvailable = existsSync(resolve(PACKAGE_ROOT, "lib/esm"));
    for (const entryPath of sideEffects) {
      expect(entryPath.startsWith("./lib/")).toBe(true);
      const builtPath = resolve(PACKAGE_ROOT, entryPath);
      const rel = entryPath.replace(/^\.\/lib\/(esm|cjs)\//, "");
      const sourceBase = rel.replace(/\.(js|cjs)$/, "");
      const candidates = [
        `src/${sourceBase}.ts`,
        `src/${sourceBase}/index.ts`,
      ].map((p) => resolve(PACKAGE_ROOT, p));
      expect(candidates.some((p) => existsSync(p))).toBe(true);
      if (builtAvailable) {
        expect(existsSync(builtPath)).toBe(true);
      }
    }
  });

  for (const moduleKind of ["esm", "cjs"] as const) {
    it(`restores statics, hooks, helpers and library on a fresh ${moduleKind} import`, () => {
      const result = freshImportProbe(moduleKind);

      expect(result.packageName).toBe(REQUESTED_PACKAGE_NAME);
      expect(result.version).toBe(PACKAGE_VERSION);
      expect(result.library).toBe(result.version);
      expect(result.metadataStatics).toEqual(
        Object.fromEntries(METADATA_STATICS.map((name) => [name, "function"]))
      );
      expect(result.modelStatics).toEqual(
        Object.fromEntries(MODEL_STATICS.map((name) => [name, "function"]))
      );
      expect(result.injectableStatics).toEqual(
        Object.fromEntries(INJECTABLE_STATICS.map((name) => [name, "function"]))
      );
      for (const name of REMOVED_EXPORTS) {
        expect(result.exports[name]).toBe("undefined");
      }
      expect(result.resolveStorage).toBe("undefined");
      expect(result.adapterHooks).toEqual({
        repository: true,
        sequence: true,
        dispatch: true,
      });
      expect(result.builderCategory).toEqual(
        [...CORE_BUILDER_HELPERS].sort()
      );
      expect(result.attributeCategory).toEqual(
        [...CORE_ATTRIBUTE_HELPERS].sort()
      );
      expect(result.builderInstance).toEqual(
        CORE_BUILDER_HELPERS.map((name) => [name, "function"])
      );
      expect(result.attributeInstance).toEqual(
        CORE_ATTRIBUTE_HELPERS.map((name) => [name, "function"])
      );
      expect(result.built).toEqual({
        tableName: "core_builder_table",
        columnName: "builder_name_col",
      });
      expect(result.behavior).toEqual({
        tableName: "core_probe_table",
        columnName: "name_col",
        fromTable: true,
        relations: ["child"],
        metadataRelations: ["child"],
        nestedRelations: [],
        createdBy: "creator",
        updatedBy: "updater",
        validationExceptions: ["skip"],
        sequenceName: "core_probe_table_a",
        sequenceForSeq: "serial",
        sequenceForPk: "object",
        generatedBySequence: "boolean",
        defaultQueryAttributes: ["name"],
        defaultQueryAttributesFallback: ["name"],
        indexes: ["name"],
        tasks: true,
        taskHandlerFor: true,
        taskHandlerInherited: null,
        migrations: "function",
        migrationsFor: "function",
        services: "function",
        repositories: "function",
      });
      expect(result.preserved).toEqual({
        TaskEngine: "function",
        CompositeTaskHandler: "function",
        CompositeTaskBuilder: "function",
        currentTaskLogContext: "function",
        runWithTaskLogContext: "function",
      });
    });
  }
});
