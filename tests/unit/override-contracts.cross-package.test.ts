import "reflect-metadata";
import { it } from "@decaf-ts/for-testing";
import * as fs from "fs";
import * as path from "path";
import { execFileSync } from "child_process";
import * as ts from "typescript";

interface DeclaredOverrideKey {
  readonly package: string;
  readonly source: string;
  readonly target: string;
  readonly kind: "static" | "prototype";
  readonly key: string;
}

const WORKSPACE_ROOT = path.resolve(__dirname, "../../..");
const HARNESS_PATH = path.join(
  WORKSPACE_ROOT,
  "contract-tests/runtime-static-overrides.mjs"
);

const PACKAGES = [
  "core",
  "db-decorators",
  "for-fabric",
  "for-http",
  "for-nest",
  "for-express",
  "ui-decorators",
] as const;

const PACKAGE_ENTRIES: Record<string, string[]> = {
  core: ["core/lib/esm/index.js"],
  "db-decorators": ["db-decorators/lib/esm/index.js"],
  "for-fabric": ["for-fabric/lib/esm/index.js"],
  "for-http": [
    "for-http/lib/esm/index.js",
    "for-http/lib/esm/server/index.js",
    "for-http/lib/esm/server/hooks/index.js",
  ],
  "for-nest": ["for-nest/lib/esm/index.js"],
  "for-express": ["for-express/lib/esm/index.js"],
  "ui-decorators": ["ui-decorators/lib/esm/index.js"],
};

const TARGETS = new Set([
  "Model",
  "ModelBuilder",
  "Metadata",
  "Injectables",
  "Adapter",
  "Context",
]);

const INTERFACE_TARGETS = new Set(["Model", "ModelBuilder", "Context"]);

const ORDERS: string[][] = [
  [
    "core",
    "db-decorators",
    "for-fabric",
    "for-http",
    "for-nest",
    "for-express",
    "ui-decorators",
  ],
  [
    "ui-decorators",
    "for-express",
    "for-nest",
    "for-http",
    "for-fabric",
    "db-decorators",
    "core",
  ],
  [
    "for-express",
    "for-nest",
    "for-http",
    "db-decorators",
    "for-fabric",
    "core",
    "ui-decorators",
  ],
  [
    "db-decorators",
    "ui-decorators",
    "for-fabric",
    "for-http",
    "for-nest",
    "for-express",
    "core",
  ],
];

function walkTypeScriptFiles(directory: string): string[] {
  if (!fs.existsSync(directory)) return [];
  const files: string[] = [];
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    if (entry.name === "node_modules") continue;
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...walkTypeScriptFiles(fullPath));
    } else if (
      entry.isFile() &&
      entry.name.endsWith(".ts") &&
      !entry.name.endsWith(".d.ts")
    ) {
      files.push(fullPath);
    }
  }
  return files;
}

function moduleBlockBody(node: ts.ModuleDeclaration): ts.ModuleBlock | undefined {
  return node.body && ts.isModuleBlock(node.body) ? node.body : undefined;
}

function deriveDeclarations(): DeclaredOverrideKey[] {
  const derived: DeclaredOverrideKey[] = [];
  const seen = new Set<string>();

  const add = (
    packageName: string,
    file: string,
    target: string,
    kind: "static" | "prototype",
    key: string
  ) => {
    const source = path.relative(WORKSPACE_ROOT, file).split(path.sep).join("/");
    const id = `${packageName}|${target}|${kind}|${key}`;
    if (seen.has(id)) return;
    seen.add(id);
    derived.push({ package: packageName, source, target, kind, key });
  };

  for (const packageName of PACKAGES) {
    for (const file of walkTypeScriptFiles(
      path.join(WORKSPACE_ROOT, packageName, "src")
    )) {
      const text = fs.readFileSync(file, "utf8");
      if (!text.includes("declare module")) continue;
      const sourceFile = ts.createSourceFile(
        file,
        text,
        ts.ScriptTarget.Latest,
        true
      );
      for (const statement of sourceFile.statements) {
        if (
          !ts.isModuleDeclaration(statement) ||
          !ts.isStringLiteral(statement.name)
        )
          continue;
        const moduleBody = moduleBlockBody(statement);
        if (!moduleBody) continue;
        for (const member of moduleBody.statements) {
          if (
            ts.isModuleDeclaration(member) &&
            ts.isIdentifier(member.name) &&
            TARGETS.has(member.name.text)
          ) {
            const targetBody = moduleBlockBody(member);
            if (!targetBody) continue;
            for (const targetMember of targetBody.statements) {
              if (ts.isFunctionDeclaration(targetMember) && targetMember.name) {
                add(
                  packageName,
                  file,
                  member.name.text,
                  "static",
                  targetMember.name.text
                );
              }
            }
          } else if (
            ts.isInterfaceDeclaration(member) &&
            INTERFACE_TARGETS.has(member.name.text)
          ) {
            for (const interfaceMember of member.members) {
              if (
                ts.isMethodSignature(interfaceMember) &&
                interfaceMember.name &&
                ts.isIdentifier(interfaceMember.name)
              ) {
                add(
                  packageName,
                  file,
                  member.name.text,
                  "prototype",
                  interfaceMember.name.text
                );
              } else if (
                ts.isPropertySignature(interfaceMember) &&
                interfaceMember.name &&
                ts.isIdentifier(interfaceMember.name) &&
                interfaceMember.type &&
                ts.isFunctionTypeNode(interfaceMember.type)
              ) {
                add(
                  packageName,
                  file,
                  member.name.text,
                  "prototype",
                  interfaceMember.name.text
                );
              }
            }
          }
        }
      }
    }
  }

  return derived.sort((a, b) =>
    `${a.package}|${a.kind}|${a.target}.${a.key}`.localeCompare(
      `${b.package}|${b.kind}|${b.target}.${b.key}`
    )
  );
}

const DECLARATIONS = deriveDeclarations();

function hasDeclaration(
  packageName: string,
  target: string,
  kind: "static" | "prototype",
  key: string
): boolean {
  return DECLARATIONS.some(
    (declaration) =>
      declaration.package === packageName &&
      declaration.target === target &&
      declaration.kind === kind &&
      declaration.key === key
  );
}

interface HarnessResult {
  readonly order: string[];
  readonly errors: string[];
  readonly checked: number;
  readonly missing: Array<{
    package: string;
    source: string;
    target: string;
    kind: string;
    key: string;
    actualType: string;
  }>;
  readonly signatures: Record<string, [string, string | null]>;
}

function runOrder(order: string[]): HarnessResult {
  const payload = JSON.stringify({
    order,
    entriesByPackage: PACKAGE_ENTRIES,
    declarations: DECLARATIONS,
  });
  const output = execFileSync(process.execPath, [HARNESS_PATH], {
    cwd: WORKSPACE_ROOT,
    input: payload,
    encoding: "utf8",
    maxBuffer: 10 * 1024 * 1024,
  });
  return JSON.parse(output) as HarnessResult;
}

const HAS_LINKED_WORKSPACE =
  fs.existsSync(HARNESS_PATH) &&
  fs.existsSync(
    path.join(
      WORKSPACE_ROOT,
      "core/node_modules/@decaf-ts/decorator-validation"
    )
  ) &&
  fs.lstatSync(
    path.join(
      WORKSPACE_ROOT,
      "core/node_modules/@decaf-ts/decorator-validation"
    )
  ).isSymbolicLink();

(HAS_LINKED_WORKSPACE ? describe : describe.skip)(
  "P0-2 static override contracts and import-order stability",
  () => {
  it("derives declared override keys from every target package source augmentation", () => {
    expect(DECLARATIONS.length).toBeGreaterThan(60);
    for (const packageName of PACKAGES) {
      expect(
        DECLARATIONS.filter(
          (declaration) => declaration.package === packageName
        ).length
      ).toBeGreaterThan(0);
    }

    expect(hasDeclaration("core", "Metadata", "static", "taskHandlerFor")).toBe(
      true
    );
    expect(hasDeclaration("core", "Model", "static", "segregate")).toBe(false);
    expect(hasDeclaration("db-decorators", "Model", "static", "merge")).toBe(
      true
    );
    expect(
      hasDeclaration("db-decorators", "Model", "prototype", "hasErrors")
    ).toBe(true);
    expect(
      hasDeclaration("db-decorators", "ModelBuilder", "prototype", "composed")
    ).toBe(true);
    expect(hasDeclaration("for-fabric", "Model", "static", "isPrivate")).toBe(
      true
    );
    expect(
      hasDeclaration("for-fabric", "Model", "prototype", "isShared")
    ).toBe(true);
    expect(hasDeclaration("for-http", "Model", "static", "hooks")).toBe(true);
    expect(
      hasDeclaration("for-http", "Adapter", "static", "transformerFor")
    ).toBe(true);
    expect(
      hasDeclaration("for-http", "Context", "prototype", "toResponse")
    ).toBe(true);
    expect(
      hasDeclaration("for-nest", "ModelBuilder", "prototype", "Auth")
    ).toBe(true);
    expect(
      hasDeclaration("for-express", "ModelBuilder", "prototype", "Auth")
    ).toBe(true);
    expect(
      hasDeclaration("ui-decorators", "Model", "static", "renderedBy")
    ).toBe(true);
    expect(
      hasDeclaration("ui-decorators", "ModelBuilder", "prototype", "uimodel")
    ).toBe(true);
  });

  ORDERS.forEach((order, index) => {
    it(`resolves every declared override key at runtime in import order ${index + 1}: ${order.join(" -> ")}`, () => {
      const result = runOrder(order);
      expect(result.errors).toEqual([]);
      expect(result.checked).toBe(DECLARATIONS.length);
      expect(result.missing).toEqual([]);
    });
  });

  it("produces the same runtime signature map in every import order", () => {
    const results = ORDERS.map((order) => runOrder(order));
    const [baseline, ...rest] = results;
    for (const result of rest) {
      expect(result.signatures).toEqual(baseline.signatures);
    }
  });
  }
);
