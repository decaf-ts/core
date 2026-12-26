import "reflect-metadata";
import { it } from "@decaf-ts/for-testing";
import * as fs from "fs";
import * as path from "path";
import { Metadata } from "@decaf-ts/decoration";
import { Model } from "@decaf-ts/decorator-validation";
import { Injectables } from "@decaf-ts/injectable-decorators";
import "@decaf-ts/db-decorators";
import { installCore } from "../../src";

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

describe("override contract runtime conformance", () => {
  beforeAll(() => {
    installCore();
  });

  it("exposes Metadata.taskHandlerFor and not the removed Metadata.taskFor", () => {
    expect(typeof (Metadata as any).taskHandlerFor).toBe("function");
    expect((Metadata as any).taskFor).toBeUndefined();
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

  it("has no standalone taskFor token in any owned source tree", () => {
    const root = path.resolve(__dirname, "../../..");
    const scanDirs = [
      "core/src",
      "db-decorators/src",
      "for-fabric/src",
      "for-http/src",
      "for-nest/src",
      "for-express/src",
    ];
    const token = /\btaskFor\b/;
    const hits: string[] = [];

    const walk = (dir: string): string[] => {
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      return entries.flatMap((entry) => {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) return walk(full);
        if (entry.isFile()) return [full];
        return [];
      });
    };

    for (const relativeDir of scanDirs) {
      const absoluteDir = path.join(root, relativeDir);
      if (!fs.existsSync(absoluteDir)) continue;
      for (const file of walk(absoluteDir)) {
        const content = fs.readFileSync(file, "utf8");
        if (content.includes("\0")) continue;
        content.split(/\r?\n/).forEach((line, index) => {
          if (token.test(line)) {
            hits.push(
              `${path.relative(root, file)}:${index + 1}: ${line.trim()}`
            );
          }
        });
      }
    }

    expect(hits).toEqual([]);
  });
});
