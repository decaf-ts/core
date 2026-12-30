import "reflect-metadata";
import { it } from "@decaf-ts/for-testing";
import * as fs from "fs";
import * as path from "path";
import { Metadata } from "@decaf-ts/decoration";
import { Model } from "@decaf-ts/decorator-validation";
import { Injectables } from "@decaf-ts/injectable-decorators";
import "@decaf-ts/db-decorators";
import { task, TaskContext, TaskHandler } from "../../src";

type TargetName = "Metadata" | "Model" | "Injectables";

function targetsByName(): Record<TargetName, Record<string, unknown>> {
  return {
    Metadata: Metadata as unknown as Record<string, unknown>,
    Model: Model as unknown as Record<string, unknown>,
    Injectables: Injectables as unknown as Record<string, unknown>,
  };
}

const REQUIRED_STATIC_OVERRIDES: Array<[TargetName, string]> = [
  ["Metadata", "tasks"],
  ["Metadata", "taskHandlerFor"],
  ["Metadata", "taskFor"],
  ["Metadata", "validationExceptions"],
  ["Metadata", "migrationsFor"],
  ["Metadata", "migrations"],
  ["Metadata", "relations"],
  ["Metadata", "createdBy"],
  ["Metadata", "updatedBy"],
  ["Metadata", "pk"],
  ["Metadata", "isTransient"],
  ["Metadata", "saveOperation"],
  ["Metadata", "readOperation"],
  ["Model", "relations"],
  ["Model", "pk"],
  ["Model", "pkProps"],
  ["Model", "isTransient"],
  ["Model", "composed"],
  ["Model", "versionProp"],
  ["Model", "versionOf"],
  ["Model", "propSerializedBy"],
  ["Model", "isPropSerialized"],
  ["Model", "merge"],
  ["Model", "segregate"],
  ["Model", "generated"],
  ["Model", "shouldGenerate"],
  ["Model", "nestedRelations"],
  ["Model", "fromTable"],
  ["Model", "tableName"],
  ["Model", "columnName"],
  ["Model", "defaultQueryAttributes"],
  ["Model", "sequenceName"],
  ["Model", "sequenceFor"],
  ["Model", "indexes"],
  ["Model", "generatedBySequence"],
  ["Injectables", "services"],
  ["Injectables", "repositories"],
];

@task("override-contracts-task-handler")
class OverrideContractsTaskHandler extends TaskHandler<void, string> {
  async run(_input: void, ctx: TaskContext): Promise<string> {
    void _input;
    void ctx;
    return "ok";
  }
}

describe("override contract runtime conformance", () => {
  it("exposes Metadata.taskHandlerFor and the restored Metadata.taskFor alias", () => {
    expect(typeof (Metadata as any).taskHandlerFor).toBe("function");
    expect(typeof (Metadata as any).taskFor).toBe("function");
    expect((Metadata as any).taskFor("override-contracts-task-handler")).toBe(
      OverrideContractsTaskHandler
    );
    expect((Metadata as any).taskFor("override-contracts-task-handler")).toBe(
      (Metadata as any).taskHandlerFor("override-contracts-task-handler")
    );
    expect(
      (Metadata as any).taskFor("unregistered-override-contracts-task")
    ).toBeUndefined();
    expect((Metadata as any).taskFor("toString")).toBeUndefined();
  });

  it.each(REQUIRED_STATIC_OVERRIDES)(
    "%s.%s is a runtime function",
    (targetName, key) => {
      expect(typeof targetsByName()[targetName][key]).toBe("function");
    }
  );

  it("declares only static overrides that exist at runtime on their declared namespace", () => {
    const root = path.resolve(__dirname, "../../..");
    const declarations: Array<{
      file: string;
      targetName: TargetName;
    }> = [
      {
        file: path.join(root, "core/src/overrides/Metadata.ts"),
        targetName: "Metadata",
      },
      {
        file: path.join(root, "core/src/overrides/Model.ts"),
        targetName: "Model",
      },
      {
        file: path.join(root, "core/src/overrides/injectables.ts"),
        targetName: "Injectables",
      },
      {
        file: path.join(root, "db-decorators/src/overrides/Metadata.ts"),
        targetName: "Metadata",
      },
      {
        file: path.join(root, "db-decorators/src/overrides/Model.ts"),
        targetName: "Model",
      },
    ];
    const targets = targetsByName();
    const drift: string[] = [];

    for (const { file, targetName } of declarations) {
      if (!fs.existsSync(file)) continue;
      const source = fs.readFileSync(file, "utf8");
      const declared = [
        ...new Set(
          [...source.matchAll(/\bfunction\s+([A-Za-z0-9_]+)\s*[<(]/g)].map(
            (match) => match[1]
          )
        ),
      ];
      for (const name of declared) {
        if (typeof targets[targetName][name] !== "function") {
          drift.push(
            `${targetName}.${name} (declared in ${path.relative(root, file)})`
          );
        }
      }
    }

    expect(drift).toEqual([]);
  });
});
