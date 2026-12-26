import "reflect-metadata";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { it } from "@decaf-ts/for-testing";
import { Metadata } from "@decaf-ts/decoration";
import {
  AttributeBuilder,
  ModelBuilder,
  model,
  Model,
  required,
  type ModelArg,
} from "@decaf-ts/decorator-validation";
import {
  InjectableRegistryImp,
  Injectables,
} from "@decaf-ts/injectable-decorators";
import { OperationKeys } from "@decaf-ts/db-decorators";
import * as core from "../../src";
import { RamFlavour } from "../../src/ram/constants";
import {
  resumeCoreAutoInstall,
  suppressCoreAutoInstall,
  isCoreAutoInstallSuppressed,
} from "../../src/internal/auto-install";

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

const BUILDER_HELPERS = [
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

const ATTRIBUTE_HELPERS = [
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

const BASE_HOOKS = [
  { key: "_baseRepository", expected: "Repository" },
  { key: "_baseSequence", expected: "Sequence" },
  { key: "_baseDispatch", expected: "Dispatch" },
] as const;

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

const ALL_STATICS = [
  ...METADATA_STATICS.map((name) => `Metadata.${name}`),
  ...MODEL_STATICS.map((name) => `Model.${name}`),
  ...INJECTABLES_STATICS.map((name) => `Injectables.${name}`),
];

const ALL_STATIC_KEYS = ALL_STATICS.map((name) => `static:${name}`).sort();

const STATICS_SOURCE = JSON.stringify({
  Metadata: [...METADATA_STATICS],
  Model: [...MODEL_STATICS],
  Injectables: [...INJECTABLES_STATICS],
});

const PACKAGE_ROOT = resolve(__dirname, "../..");

type ModuleKind = "esm" | "cjs";

function expectCoreStatics(kind: "undefined" | "function"): void {
  for (const name of METADATA_STATICS) {
    expect(typeof (Metadata as any)[name]).toBe(kind);
  }
  for (const name of MODEL_STATICS) {
    expect(typeof (Model as any)[name]).toBe(kind);
  }
  for (const name of INJECTABLES_STATICS) {
    expect(typeof (Injectables as any)[name]).toBe(kind);
  }
}

function expectedStatics(kind: "undefined" | "function"): Record<string, string> {
  return Object.fromEntries(ALL_STATICS.map((name) => [name, kind]));
}

function expectedFreeFunctions(): Record<string, string> {
  return Object.fromEntries(
    PUBLIC_FREE_FUNCTIONS.map((name) => [name, "function"])
  );
}

function expectedHelpers(
  names: readonly string[],
  kind: "undefined" | "function"
): Record<string, string> {
  return Object.fromEntries(names.map((name) => [name, kind]));
}

function expectedBaseHooks(
  installed: boolean
): Record<string, string | null> {
  return Object.fromEntries(
    BASE_HOOKS.map(({ key, expected }) => [key, installed ? expected : null])
  );
}

function expectBuilderHelpers(kind: "undefined" | "function"): void {
  for (const name of BUILDER_HELPERS) {
    expect(typeof (ModelBuilder.prototype as any)[name]).toBe(kind);
  }
}

function expectAttributeHelpers(kind: "undefined" | "function"): void {
  for (const name of ATTRIBUTE_HELPERS) {
    expect(typeof (AttributeBuilder.prototype as any)[name]).toBe(kind);
  }
}

function staticTypesExpression(property: string): string {
  return `const ${property} = Object.fromEntries(Object.entries(${STATICS_SOURCE}).flatMap(([target, names]) => names.map((name) => [target + "." + name, typeof { Metadata, Model, Injectables }[target][name]])));`;
}

function builderTypesExpression(property: string): string {
  return `const ${property} = Object.fromEntries(${JSON.stringify([
    ...BUILDER_HELPERS,
  ])}.map((name) => [name, typeof ModelBuilder.prototype[name]]));`;
}

function attributeTypesExpression(property: string): string {
  return `const ${property} = Object.fromEntries(${JSON.stringify([
    ...ATTRIBUTE_HELPERS,
  ])}.map((name) => [name, typeof AttributeBuilder.prototype[name]]));`;
}

function baseHooksExpression(property: string): string {
  return `const ${property} = Object.fromEntries(${JSON.stringify(
    BASE_HOOKS.map(({ key }) => key)
  )}.map((key) => [key, mod.Adapter[key] && mod.Adapter[key].name ? mod.Adapter[key].name : null]));`;
}

function moduleScript(moduleKind: ModuleKind): string {
  if (moduleKind === "esm") {
    const entry = pathToFileURL(
      resolve(PACKAGE_ROOT, "lib/esm/index.js")
    ).href;
    return [
      'import { Metadata } from "@decaf-ts/decoration";',
      'import { Model, ModelBuilder, AttributeBuilder } from "@decaf-ts/decorator-validation";',
      'import { Injectables } from "@decaf-ts/injectable-decorators";',
      `import * as mod from ${JSON.stringify(entry)};`,
    ].join("\n");
  }
  const entry = resolve(PACKAGE_ROOT, "lib/cjs/index.cjs");
  return [
    'const { Metadata } = require("@decaf-ts/decoration");',
    'const { Model, ModelBuilder, AttributeBuilder } = require("@decaf-ts/decorator-validation");',
    'const { Injectables } = require("@decaf-ts/injectable-decorators");',
    `const mod = require(${JSON.stringify(entry)});`,
  ].join("\n");
}

function runFreshProcess(moduleKind: ModuleKind, body: string): any {
  const script = [moduleScript(moduleKind), body].join("\n");
  const args =
    moduleKind === "esm"
      ? ["--input-type=module", "-e", script]
      : ["-e", script];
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
${staticTypesExpression("statics")}
${builderTypesExpression("builder")}
${attributeTypesExpression("attribute")}
${baseHooksExpression("baseHooks")}
const active = Injectables.actingInjectablesRegistry;
const registry = {
  hasRegistry: !!active,
  core: !!active && active instanceof mod.InjectablesRegistry,
};
const exports = {
  extension: mod.CORE_EXTENSION,
  installCore: typeof mod.installCore,
  autoInstallCore: typeof mod.autoInstallCore,
  uninstallCore: typeof mod.uninstallCore,
  freeFunctions: Object.fromEntries(${JSON.stringify(PUBLIC_FREE_FUNCTIONS)}.map((name) => [name, typeof mod[name]])),
};
console.log(JSON.stringify({
  statics,
  builder,
  attribute,
  baseHooks,
  versionRegistered: Metadata.libraries()[mod.PACKAGE_NAME] ?? null,
  registry,
  exports,
}));
`
  );
}

function freshLifecycleProbe(moduleKind: ModuleKind) {
  return runFreshProcess(
    moduleKind,
    `
${staticTypesExpression("before")}
${builderTypesExpression("builderBefore")}
${attributeTypesExpression("attributeBefore")}
${baseHooksExpression("baseHooksBefore")}
const originalHooks = {
  _baseRepository: mod.Adapter._baseRepository,
  _baseSequence: mod.Adapter._baseSequence,
  _baseDispatch: mod.Adapter._baseDispatch,
};
const versionOf = () => Metadata.libraries()[mod.PACKAGE_NAME] ?? null;
const versionBefore = versionOf();
const first = mod.installCore();
const second = mod.installCore();
const active = Injectables.actingInjectablesRegistry;
${staticTypesExpression("during")}
${builderTypesExpression("builderDuring")}
${attributeTypesExpression("attributeDuring")}
${baseHooksExpression("baseHooksDuring")}
const versionDuring = versionOf();
const registry = {
  core: !!active && active instanceof mod.InjectablesRegistry,
  ctor: active && active.constructor ? active.constructor.name : null,
};
const handle = {
  sameHandle: first === second,
  name: first.name,
  keys: first.keys.map((entry) => entry.kind + ":" + entry.target + "." + entry.key).sort(),
};
mod.installCore();
const registryStable = Injectables.actingInjectablesRegistry === active;
mod.uninstallCore();
const afterActive = Injectables.actingInjectablesRegistry;
${staticTypesExpression("after")}
${builderTypesExpression("builderAfter")}
${attributeTypesExpression("attributeAfter")}
${baseHooksExpression("baseHooksAfter")}
const hooksRestored = {
  _baseRepository: mod.Adapter._baseRepository === originalHooks._baseRepository,
  _baseSequence: mod.Adapter._baseSequence === originalHooks._baseSequence,
  _baseDispatch: mod.Adapter._baseDispatch === originalHooks._baseDispatch,
};
const versionAfter = versionOf();
const afterRegistry = {
  core: !!afterActive && afterActive instanceof mod.InjectablesRegistry,
  ctor: afterActive && afterActive.constructor ? afterActive.constructor.name : null,
};
mod.uninstallCore();
const reinstalled = mod.installCore();
${staticTypesExpression("afterReinstall")}
${builderTypesExpression("builderAfterReinstall")}
${attributeTypesExpression("attributeAfterReinstall")}
${baseHooksExpression("baseHooksAfterReinstall")}
const versionReinstall = versionOf();
const reinstallHandle = {
  sameAsFirst: reinstalled === first,
  name: reinstalled.name,
};
mod.uninstallCore();
const finalActive = Injectables.actingInjectablesRegistry;
${staticTypesExpression("final")}
${builderTypesExpression("builderFinal")}
${attributeTypesExpression("attributeFinal")}
${baseHooksExpression("baseHooksFinal")}
const finalRegistry = {
  core: !!finalActive && finalActive instanceof mod.InjectablesRegistry,
};
console.log(JSON.stringify({
  before,
  builderBefore,
  attributeBefore,
  baseHooksBefore,
  versionBefore,
  during,
  builderDuring,
  attributeDuring,
  baseHooksDuring,
  versionDuring,
  registry,
  handle,
  registryStable,
  after,
  builderAfter,
  attributeAfter,
  baseHooksAfter,
  hooksRestored,
  versionAfter,
  afterRegistry,
  afterReinstall,
  builderAfterReinstall,
  attributeAfterReinstall,
  baseHooksAfterReinstall,
  versionReinstall,
  reinstallHandle,
  final,
  builderFinal,
  attributeFinal,
  baseHooksFinal,
  finalRegistry,
  versionFinal: versionOf(),
  version: mod.VERSION,
}));
`
  );
}

function freshDecoratorTriggerProbe(moduleKind: ModuleKind) {
  return runFreshProcess(
    moduleKind,
    `
${staticTypesExpression("before")}
class Plain {}
mod.table("saa5911_fresh_probe")(Plain);
${staticTypesExpression("afterTable")}
const tableRegistry = (() => {
  const active = Injectables.actingInjectablesRegistry;
  return !!active && active instanceof mod.InjectablesRegistry;
})();
const tableNameAfterInstall = Model.tableName(Plain);
mod.uninstallCore();
${staticTypesExpression("between")}
const afterUninstallName = mod.tableName(Plain);
class WithIndex {}
mod.index("saa5911_fresh_idx")(WithIndex.prototype, "value");
${staticTypesExpression("afterIndex")}
const indexRegistry = (() => {
  const active = Injectables.actingInjectablesRegistry;
  return !!active && active instanceof mod.InjectablesRegistry;
})();
mod.uninstallCore();
${staticTypesExpression("final")}
const finalRegistry = (() => {
  const active = Injectables.actingInjectablesRegistry;
  return !!active && active instanceof mod.InjectablesRegistry;
})();
console.log(JSON.stringify({ before, afterTable, tableRegistry, tableNameAfterInstall, between, afterUninstallName, afterIndex, indexRegistry, final, finalRegistry }));
`
  );
}

const DECORATOR_TRIGGERS: Array<[string, () => void]> = [
  [
    "table",
    () => {
      @core.table("saa5911_trigger_table")
      class TriggerTable extends Model {}
      void TriggerTable;
    },
  ],
  [
    "pk",
    () => {
      class PkTrigger extends Model {
        @core.pk() id!: string;
      }
      void PkTrigger;
    },
  ],
  [
    "sequence",
    () => {
      class SequenceTrigger extends Model {
        @core.sequence() code!: string;
      }
      void SequenceTrigger;
    },
  ],
  [
    "repository",
    () => {
      class RepoTriggerModel extends Model {}
      @core.repository(RepoTriggerModel, "ram")
      class RepoTrigger extends core.Repository<RepoTriggerModel, any> {
        constructor() {
          super(undefined as any, RepoTriggerModel);
        }
      }
      void RepoTrigger;
    },
  ],
  [
    "service",
    () => {
      @core.service("Saa5911TriggerService")
      class ServiceTrigger {}
      void ServiceTrigger;
    },
  ],
  [
    "task",
    () => {
      @core.task("saa5911-trigger-task")
      class TaskTrigger {}
      void TaskTrigger;
    },
  ],
  [
    "migration",
    () => {
      @core.migration("saa5911-trigger-migration", RamFlavour, [
        async () => true,
      ])
      class MigrationTrigger {}
      void MigrationTrigger;
    },
  ],
  [
    "index",
    () => {
      class IndexTrigger {
        @core.index("saa5911_trigger_idx") value!: string;
      }
      void IndexTrigger;
    },
  ],
];

const RELATION_DECORATORS = [
  "oneToOne",
  "oneToMany",
  "manyToOne",
  "manyToMany",
] as const;

describe("core explicit-install contract", () => {
  beforeEach(() => {
    core.uninstallCore();
  });

  afterAll(() => {
    core.uninstallCore();
  });

  it("importing the source entry leaves core statics, builder helpers, base hooks and version unregistered", () => {
    expectCoreStatics("undefined");
    expectBuilderHelpers("undefined");
    expectAttributeHelpers("undefined");
    for (const { key } of BASE_HOOKS) {
      expect((core.Adapter as any)[key]).toBeUndefined();
    }
    expect(Metadata.libraries()[core.PACKAGE_NAME]).toBeUndefined();
    expect(core.PACKAGE_NAME).toBe("##PACKAGE##");
    expect(core.VERSION).toBe("##VERSION##");
  });

  for (const moduleKind of ["esm", "cjs"] as const) {
    it(`built ${moduleKind} entry import-only does not install statics and exposes the public surface`, () => {
      const result = freshImportProbe(moduleKind);
      expect(result.statics).toEqual(expectedStatics("undefined"));
      expect(result.builder).toEqual(
        expectedHelpers(BUILDER_HELPERS, "undefined")
      );
      expect(result.attribute).toEqual(
        expectedHelpers(ATTRIBUTE_HELPERS, "undefined")
      );
      expect(result.baseHooks).toEqual(expectedBaseHooks(false));
      expect(result.versionRegistered).toBeNull();
      expect(result.registry).toEqual({ hasRegistry: false, core: false });
      expect(result.exports).toEqual({
        extension: "@decaf-ts/core",
        installCore: "function",
        autoInstallCore: "function",
        uninstallCore: "function",
        freeFunctions: expectedFreeFunctions(),
      });
    });

    it(`built ${moduleKind} entry install/uninstall lifecycle is idempotent and restores the registry`, () => {
      const result = freshLifecycleProbe(moduleKind);
      expect(result.before).toEqual(expectedStatics("undefined"));
      expect(result.builderBefore).toEqual(
        expectedHelpers(BUILDER_HELPERS, "undefined")
      );
      expect(result.attributeBefore).toEqual(
        expectedHelpers(ATTRIBUTE_HELPERS, "undefined")
      );
      expect(result.baseHooksBefore).toEqual(expectedBaseHooks(false));
      expect(result.versionBefore).toBeNull();
      expect(result.during).toEqual(expectedStatics("function"));
      expect(result.builderDuring).toEqual(
        expectedHelpers(BUILDER_HELPERS, "function")
      );
      expect(result.attributeDuring).toEqual(
        expectedHelpers(ATTRIBUTE_HELPERS, "function")
      );
      expect(result.baseHooksDuring).toEqual(expectedBaseHooks(true));
      expect(result.versionDuring).toBe(result.version);
      expect(result.registry).toEqual({
        core: true,
        ctor: "InjectablesRegistry",
      });
      expect(result.handle).toEqual({
        sameHandle: true,
        name: "@decaf-ts/core",
        keys: ALL_STATIC_KEYS,
      });
      expect(result.registryStable).toBe(true);
      expect(result.after).toEqual(expectedStatics("undefined"));
      expect(result.builderAfter).toEqual(
        expectedHelpers(BUILDER_HELPERS, "undefined")
      );
      expect(result.attributeAfter).toEqual(
        expectedHelpers(ATTRIBUTE_HELPERS, "undefined")
      );
      expect(result.baseHooksAfter).toEqual(expectedBaseHooks(false));
      expect(result.hooksRestored).toEqual({
        _baseRepository: true,
        _baseSequence: true,
        _baseDispatch: true,
      });
      expect(result.versionAfter).toBe(result.version);
      expect(result.afterRegistry).toEqual({
        core: false,
        ctor: "InjectableRegistryImp",
      });
      expect(result.afterReinstall).toEqual(expectedStatics("function"));
      expect(result.builderAfterReinstall).toEqual(
        expectedHelpers(BUILDER_HELPERS, "function")
      );
      expect(result.attributeAfterReinstall).toEqual(
        expectedHelpers(ATTRIBUTE_HELPERS, "function")
      );
      expect(result.baseHooksAfterReinstall).toEqual(expectedBaseHooks(true));
      expect(result.versionReinstall).toBe(result.version);
      expect(result.reinstallHandle).toEqual({
        sameAsFirst: false,
        name: "@decaf-ts/core",
      });
      expect(result.final).toEqual(expectedStatics("undefined"));
      expect(result.builderFinal).toEqual(
        expectedHelpers(BUILDER_HELPERS, "undefined")
      );
      expect(result.attributeFinal).toEqual(
        expectedHelpers(ATTRIBUTE_HELPERS, "undefined")
      );
      expect(result.baseHooksFinal).toEqual(expectedBaseHooks(false));
      expect(result.finalRegistry).toEqual({ core: false });
      expect(result.versionFinal).toBe(result.version);
    });

    it(`built ${moduleKind} entry installs statics from decorator triggers while free functions work uninstalled`, () => {
      const result = freshDecoratorTriggerProbe(moduleKind);
      expect(result.before).toEqual(expectedStatics("undefined"));
      expect(result.afterTable).toEqual(expectedStatics("function"));
      expect(result.tableRegistry).toBe(true);
      expect(result.tableNameAfterInstall).toBe("saa5911_fresh_probe");
      expect(result.between).toEqual(expectedStatics("undefined"));
      expect(result.afterUninstallName).toBe("saa5911_fresh_probe");
      expect(result.afterIndex).toEqual(expectedStatics("function"));
      expect(result.indexRegistry).toBe(true);
      expect(result.final).toEqual(expectedStatics("undefined"));
      expect(result.finalRegistry).toBe(false);
    });
  }

  it("installCore installs every static idempotently with one installation handle", () => {
    expectCoreStatics("undefined");

    const first = core.installCore();
    const second = core.installCore();

    expect(second).toBe(first);
    expect(first.name).toBe(core.CORE_EXTENSION);
    expect(first.keys).toHaveLength(ALL_STATICS.length);
    expect(
      first.keys
        .map((entry) => `${entry.kind}:${entry.target}.${entry.key}`)
        .sort()
    ).toEqual(ALL_STATIC_KEYS);
    expectCoreStatics("function");
    expect(Metadata.libraries()[core.PACKAGE_NAME]).toBe(core.VERSION);

    expect((Metadata as any).tasks).toBe(core.tasks);
    expect((Metadata as any).taskHandlerFor).toBe(core.taskHandlerFor);
    expect((Metadata as any).validationExceptions).toBe(
      core.validationExceptions
    );
    expect((Metadata as any).migrationsFor).toBe(core.migrationsFor);
    expect((Metadata as any).migrations).toBe(core.migrations);
    expect((Metadata as any).relations).toBe(core.metadataRelations);
    expect((Metadata as any).createdBy).toBe(core.createdByProperty);
    expect((Metadata as any).updatedBy).toBe(core.updatedByProperty);

    expect((Model as any).relations).toBe(core.relations);
    expect((Model as any).nestedRelations).toBe(core.nestedRelations);
    expect((Model as any).generatedBySequence).toBe(
      core.generatedBySequence
    );
    expect((Model as any).fromTable).toBe(core.fromTable);
    expect((Model as any).tableName).toBe(core.tableName);
    expect((Model as any).columnName).toBe(core.columnName);
    expect((Model as any).defaultQueryAttributes).toBe(
      core.defaultQueryAttributes
    );
    expect((Model as any).sequenceName).toBe(core.sequenceName);
    expect((Model as any).sequenceFor).toBe(core.sequenceFor);
    expect((Model as any).indexes).toBe(core.indexes);

    expect((Injectables as any).services).toBe(core.services);
    expect((Injectables as any).repositories).toBe(core.repositories);
  });

  it("uninstallCore removes every static and supports repeated uninstall and reinstall", () => {
    const first = core.installCore();
    expectCoreStatics("function");
    expect(Metadata.libraries()[core.PACKAGE_NAME]).toBe(core.VERSION);

    core.uninstallCore();
    expectCoreStatics("undefined");
    expect(Metadata.libraries()[core.PACKAGE_NAME]).toBe(core.VERSION);

    expect(() => core.uninstallCore()).not.toThrow();

    const reinstalled = core.installCore();
    expect(reinstalled).not.toBe(first);
    expect(reinstalled.name).toBe(core.CORE_EXTENSION);
    expectCoreStatics("function");
    expect(Metadata.libraries()[core.PACKAGE_NAME]).toBe(core.VERSION);

    core.uninstallCore();
    expectCoreStatics("undefined");
    expect(Metadata.libraries()[core.PACKAGE_NAME]).toBe(core.VERSION);
  });

  it("installs and restores ModelBuilder and AttributeBuilder helpers and Adapter base hooks", () => {
    const adapter = core.Adapter as any;
    const originals = {
      _baseRepository: adapter._baseRepository,
      _baseSequence: adapter._baseSequence,
      _baseDispatch: adapter._baseDispatch,
    };
    const sentinelRepository = class SentinelRepository {};
    const sentinelSequence = class SentinelSequence {};
    const sentinelDispatch = class SentinelDispatch {};
    try {
      expectBuilderHelpers("undefined");
      expectAttributeHelpers("undefined");

      adapter._baseRepository = sentinelRepository;
      adapter._baseSequence = sentinelSequence;
      adapter._baseDispatch = sentinelDispatch;

      const first = core.installCore();
      expect(core.installCore()).toBe(first);
      expectBuilderHelpers("function");
      expectAttributeHelpers("function");
      expect(adapter._baseRepository).toBe(core.Repository);
      expect(adapter._baseSequence).toBe(core.Sequence);
      expect(adapter._baseDispatch).toBe(core.Dispatch);
      expect(Metadata.libraries()[core.PACKAGE_NAME]).toBe(core.VERSION);

      core.uninstallCore();
      expectBuilderHelpers("undefined");
      expectAttributeHelpers("undefined");
      expect(adapter._baseRepository).toBe(sentinelRepository);
      expect(adapter._baseSequence).toBe(sentinelSequence);
      expect(adapter._baseDispatch).toBe(sentinelDispatch);

      adapter._baseRepository = originals._baseRepository;
      adapter._baseSequence = originals._baseSequence;
      adapter._baseDispatch = originals._baseDispatch;

      core.installCore();
      expectBuilderHelpers("function");
      expectAttributeHelpers("function");
      expect(adapter._baseRepository).toBe(core.Repository);
      core.uninstallCore();
      expectBuilderHelpers("undefined");
      expectAttributeHelpers("undefined");
      expect(adapter._baseRepository).toBe(originals._baseRepository);
      expect(adapter._baseSequence).toBe(originals._baseSequence);
      expect(adapter._baseDispatch).toBe(originals._baseDispatch);
      expect(Metadata.libraries()[core.PACKAGE_NAME]).toBe(core.VERSION);
    } finally {
      adapter._baseRepository = originals._baseRepository;
      adapter._baseSequence = originals._baseSequence;
      adapter._baseDispatch = originals._baseDispatch;
      core.uninstallCore();
    }
  });

  it("installs the core InjectablesRegistry override once and restores the default registry on uninstall", () => {
    const sentinel = new InjectableRegistryImp();
    Injectables.setRegistry(sentinel);

    core.installCore();
    const active = (Injectables as any).actingInjectablesRegistry;
    expect(active).toBeInstanceOf(core.InjectablesRegistry);
    expect(active).not.toBe(sentinel);

    core.installCore();
    expect((Injectables as any).actingInjectablesRegistry).toBe(active);

    const token = Symbol.for("SAA5911RegistryProbe");
    class RegistryProbeService {}
    Injectables.register(RegistryProbeService, token, { singleton: true });
    expect(Injectables.get(token)).toBeInstanceOf(RegistryProbeService);

    core.uninstallCore();

    const restored = (Injectables as any).actingInjectablesRegistry;
    expect(restored).toBeInstanceOf(InjectableRegistryImp);
    expect(restored).not.toBeInstanceOf(core.InjectablesRegistry);
    expect(Injectables.get(token)).toBeUndefined();
  });

  it("suppresses auto-install inside the core internal scope", () => {
    expectCoreStatics("undefined");

    suppressCoreAutoInstall();
    expect(isCoreAutoInstallSuppressed()).toBe(true);
    expect(core.autoInstallCore()).toBeUndefined();
    core.table("saa5911_suppressed_probe");
    expectCoreStatics("undefined");

    resumeCoreAutoInstall();
    expect(isCoreAutoInstallSuppressed()).toBe(false);
    expect(core.autoInstallCore()).toBeDefined();
    expectCoreStatics("function");
  });

  for (const [decoratorName, applyDecorator] of DECORATOR_TRIGGERS) {
    it(`${decoratorName} decorator triggers idempotent installation`, () => {
      expectCoreStatics("undefined");

      applyDecorator();

      expectCoreStatics("function");
      expect(core.installCore()).toBe(core.installCore());
    });
  }

  for (const relationDecorator of RELATION_DECORATORS) {
    it(`${relationDecorator} relation decorator triggers idempotent installation`, () => {
      class RelationTarget extends Model {}
      class RelationProbe extends Model {
        rel?: RelationTarget;
      }

      expectCoreStatics("undefined");

      const decorator = (core as any)[relationDecorator](RelationTarget);
      expectCoreStatics("function");
      decorator(RelationProbe.prototype, "rel");

      expect(core.installCore()).toBe(core.installCore());
    });
  }

  it("keeps model metadata, relations, sequences, indexes and table lookups identical through free functions and installed statics", () => {
    @core.table("saa5911_parity_child")
    @model()
    class ParityChild extends Model {
      @core.pk({ type: "uuid" })
      id!: string;

      constructor(arg?: ModelArg<ParityChild>) {
        super(arg);
      }
    }

    @core.table("saa5911_parity_parent")
    @model()
    class ParityParent extends Model {
      @core.pk({ type: "uuid" })
      id!: string;

      @core.column("saa5911_name_col")
      @core.index("saa5911_name_idx")
      @required()
      name!: string;

      @core.noValidateOnCreate()
      secret?: string;

      @core.createdBy()
      creator!: string;

      @core.updatedBy()
      updater!: string;

      @core.oneToOne(ParityChild)
      child?: ParityChild;

      constructor(arg?: ModelArg<ParityParent>) {
        super(arg);
      }
    }

    @core.task("saa5911-parity-task")
    class ParityTaskHandler {}

    @core.service("Saa5911ParityService")
    class ParityService {}
    void ParityService;

    @core.migration("saa5911-parity-migration", RamFlavour, [
      async () => true,
    ])
    class ParityMigration {}

    expectCoreStatics("function");

    const snapshot = {
      tableName: core.tableName(ParityParent),
      childTable: core.tableName(ParityChild),
      columnName: core.columnName(ParityParent, "name"),
      relations: core.relations(ParityParent),
      relation: core.relations(ParityParent, "child") as any,
      metadataRelations: core.metadataRelations(ParityParent),
      nestedRelations: core.nestedRelations(ParityParent),
      fromTable: core.fromTable("saa5911_parity_parent"),
      sequenceFor: core.sequenceFor(ParityParent),
      sequenceName: core.sequenceName(ParityParent, "x"),
      generatedBySequence: core.generatedBySequence(ParityParent),
      defaultQueryAttributes: core.defaultQueryAttributes(ParityParent, true),
      indexes: core.indexes(ParityParent),
      createdBy: core.createdByProperty(ParityParent),
      updatedBy: core.updatedByProperty(ParityParent),
      validationExceptions: core.validationExceptions(
        ParityParent,
        OperationKeys.CREATE
      ),
      tasks: core.tasks(),
      taskHandlerFor: core.taskHandlerFor("saa5911-parity-task"),
      migrations: core.migrations(),
      services: core.services(),
      repositories: core.repositories(),
    };

    expect(snapshot.tableName).toBe("saa5911_parity_parent");
    expect(snapshot.childTable).toBe("saa5911_parity_child");
    expect(snapshot.columnName).toBe("saa5911_name_col");
    expect(snapshot.relations).toEqual(["child"]);
    expect(snapshot.relation.class).toBe(ParityChild);
    expect(snapshot.metadataRelations).toEqual(["child"]);
    expect(snapshot.nestedRelations).toEqual([]);
    expect(snapshot.fromTable).toBe(ParityParent);
    expect(snapshot.sequenceFor).toBeDefined();
    expect(snapshot.sequenceName).toBe("saa5911_parity_parent_x");
    expect(typeof snapshot.generatedBySequence).toBe("boolean");
    expect(snapshot.defaultQueryAttributes).toEqual(["id"]);
    expect((snapshot.indexes as any).name.index.name).toBe(
      "saa5911_name_idx"
    );
    expect(snapshot.createdBy).toBe("creator");
    expect(snapshot.updatedBy).toBe("updater");
    expect(snapshot.validationExceptions).toContain("secret");
    expect((snapshot.tasks as any)["saa5911-parity-task"]).toBe(
      ParityTaskHandler
    );
    expect(snapshot.taskHandlerFor).toBe(ParityTaskHandler);
    expect(
      snapshot.migrations.some(([, cls]) => cls === ParityMigration)
    ).toBe(true);
    expect((snapshot.services as any)["Saa5911ParityService"]).toBeDefined();

    expect((Model as any).tableName(ParityParent)).toBe(snapshot.tableName);
    expect((Model as any).tableName(ParityChild)).toBe(snapshot.childTable);
    expect((Model as any).columnName(ParityParent, "name")).toBe(
      snapshot.columnName
    );
    expect((Model as any).relations(ParityParent)).toEqual(
      snapshot.relations
    );
    expect((Model as any).relations(ParityParent, "child")).toEqual(
      snapshot.relation
    );
    expect((Metadata as any).relations(ParityParent)).toEqual(
      snapshot.metadataRelations
    );
    expect((Model as any).nestedRelations(ParityParent)).toEqual(
      snapshot.nestedRelations
    );
    expect((Model as any).fromTable("saa5911_parity_parent")).toBe(
      snapshot.fromTable
    );
    expect((Model as any).sequenceFor(ParityParent)).toEqual(
      snapshot.sequenceFor
    );
    expect((Model as any).sequenceName(ParityParent, "x")).toBe(
      snapshot.sequenceName
    );
    expect((Model as any).generatedBySequence(ParityParent)).toBe(
      snapshot.generatedBySequence
    );
    expect((Model as any).defaultQueryAttributes(ParityParent, true)).toEqual(
      snapshot.defaultQueryAttributes
    );
    expect((Model as any).indexes(ParityParent)).toEqual(snapshot.indexes);
    expect((Metadata as any).createdBy(ParityParent)).toBe(snapshot.createdBy);
    expect((Metadata as any).updatedBy(ParityParent)).toBe(snapshot.updatedBy);
    expect(
      (Metadata as any).validationExceptions(
        ParityParent,
        OperationKeys.CREATE
      )
    ).toEqual(snapshot.validationExceptions);
    expect((Metadata as any).tasks()).toEqual(snapshot.tasks);
    expect((Metadata as any).taskHandlerFor("saa5911-parity-task")).toBe(
      snapshot.taskHandlerFor
    );
    expect(
      (Metadata as any)
        .migrations()
        .some(([, cls]: any) => cls === ParityMigration)
    ).toBe(true);
    expect(
      (Metadata as any).migrations().map(([name]: any) => name)
    ).toEqual(snapshot.migrations.map(([name]: any) => name));
    expect((Injectables as any).services()).toEqual(snapshot.services);
    expect((Injectables as any).repositories()).toEqual(
      snapshot.repositories
    );

    core.uninstallCore();
    expectCoreStatics("undefined");

    expect(core.tableName(ParityParent)).toBe(snapshot.tableName);
    expect(core.tableName(ParityChild)).toBe(snapshot.childTable);
    expect(core.columnName(ParityParent, "name")).toBe(snapshot.columnName);
    expect(core.relations(ParityParent)).toEqual(snapshot.relations);
    expect(core.relations(ParityParent, "child")).toEqual(snapshot.relation);
    expect(core.metadataRelations(ParityParent)).toEqual(
      snapshot.metadataRelations
    );
    expect(core.nestedRelations(ParityParent)).toEqual(
      snapshot.nestedRelations
    );
    expect(core.fromTable("saa5911_parity_parent")).toBe(snapshot.fromTable);
    expect(core.sequenceFor(ParityParent)).toEqual(snapshot.sequenceFor);
    expect(core.sequenceName(ParityParent, "x")).toBe(snapshot.sequenceName);
    expect(core.generatedBySequence(ParityParent)).toBe(
      snapshot.generatedBySequence
    );
    expect(core.defaultQueryAttributes(ParityParent, true)).toEqual(
      snapshot.defaultQueryAttributes
    );
    expect(core.indexes(ParityParent)).toEqual(snapshot.indexes);
    expect(core.createdByProperty(ParityParent)).toBe(snapshot.createdBy);
    expect(core.updatedByProperty(ParityParent)).toBe(snapshot.updatedBy);
    expect(
      core.validationExceptions(ParityParent, OperationKeys.CREATE)
    ).toEqual(snapshot.validationExceptions);
    expect(core.tasks()).toEqual(snapshot.tasks);
    expect(core.taskHandlerFor("saa5911-parity-task")).toBe(
      snapshot.taskHandlerFor
    );
    expect(core.migrations()).toEqual(snapshot.migrations);
    expect(core.services()).toEqual(snapshot.services);
    expect(core.repositories()).toEqual(snapshot.repositories);
  });

  it("keeps repository injection and service discovery behavior with installed statics", async () => {
    const { RamAdapter } = await import("../../src/ram");
    const adapter = new RamAdapter();
    core.Adapter.setCurrent(adapter.alias);
    (core.Repository as unknown as { _cache: Record<string, unknown> })._cache =
      {};

    @model()
    class InjectionProbeModel extends Model {
      @core.pk({ type: "uuid" })
      id!: string;

      constructor(arg?: ModelArg<InjectionProbeModel>) {
        super(arg);
      }
    }

    @core.service("Saa5911InjectionService")
    class InjectionProbeService {}

    class InjectionConsumer {
      @core.repository(InjectionProbeModel)
      repo!: core.Repo<InjectionProbeModel>;
    }

    const consumer = new InjectionConsumer();
    expect(consumer.repo).toBeInstanceOf(core.Repository);
    expect(consumer.repo).toBe(core.Repository.forModel(InjectionProbeModel));
    expect((core.services() as any)["Saa5911InjectionService"]).toBeDefined();
    expect(core.repositories()).toEqual(
      (Injectables as any).repositories()
    );
    expect(Injectables.get("Saa5911InjectionService")).toBeInstanceOf(
      InjectionProbeService as any
    );

    core.uninstallCore();
    expectCoreStatics("undefined");
    expect((core.services() as any)["Saa5911InjectionService"]).toBeDefined();
  });
});
