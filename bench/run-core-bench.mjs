#!/usr/bin/env node
/* global process */
/**
 * Opt-in core primitive benchmark runner (SAA-5402 / P1-9a).
 *
 * Measures the shared primitives called out in the SAA-5356 findings report:
 * Context/logCtx, Service.flags, UUID generation, logger scoping, Metadata.get
 * and validation. Runs against the built CJS artifacts (`npm run build`).
 *
 * Commands (from the `core` package root):
 *   node --expose-gc bench/run-core-bench.mjs --update   # snapshot baseline
 *   node --expose-gc bench/run-core-bench.mjs --check    # ratio regression gate
 *   node --expose-gc bench/run-core-bench.mjs            # measure + print only
 */
import { createRequire } from "node:module";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { cpus } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
require("reflect-metadata");

const scriptDir = dirname(fileURLToPath(import.meta.url));
const packageRoot = resolve(scriptDir, "..");
const baselinePath = join(
  packageRoot,
  "tests",
  "fixtures",
  "bench",
  "core-baseline.json"
);
const args = new Set(process.argv.slice(2));
const updateBaseline = args.has("--update");
const checkBaseline = args.has("--check");

const core = require("@decaf-ts/core");
const logging = require("@decaf-ts/logging");
const decoration = require("@decaf-ts/decoration");
const validation = require("@decaf-ts/decorator-validation");
const packageJson = JSON.parse(
  readFileSync(join(packageRoot, "package.json"), "utf8")
);

const { Context, Service, UUID } = core;
const { Logging } = logging;
const { Metadata, prop } = decoration;
const { Model, model, required, minlength } = validation;

Model.setBuilder(Model.fromModel);

function decorateProperty(clazz, name, designType, ...decorators) {
  Reflect.metadata("design:type", designType)(clazz.prototype, name);
  prop()(clazz.prototype, name);
  for (const decorator of decorators) decorator(clazz.prototype, name);
}

function createValidationModel(propertyCount = 20) {
  let BenchModel = class BenchValidationModel extends Model {
    constructor(arg) {
      super(arg);
    }
  };
  BenchModel = model()(BenchModel);
  decorateProperty(BenchModel, "id", String);
  required()(BenchModel.prototype, "id");
  for (let index = 1; index < propertyCount; index += 1) {
    const name = `field${index}`;
    decorateProperty(BenchModel, name, String, required(), minlength(3));
  }
  return BenchModel;
}

const BenchModel = createValidationModel(20);
const validPayload = { id: "1" };
const invalidPayload = { id: "1" };
for (let index = 1; index < 20; index += 1) {
  validPayload[`field${index}`] = `value-${index}`;
  invalidPayload[`field${index}`] = index === 1 ? "a" : `value-${index}`;
}
const validModel = new BenchModel(validPayload);
const invalidModel = new BenchModel(invalidPayload);

class BenchService extends Service {
  constructor() {
    super();
  }
}

const service = new BenchService();
const logger = Logging.get();
const logTarget = { name: "core-bench" };
const baseFlags = {
  operation: "read",
  logger,
  ignoreHandlers: true,
  ignoreValidation: true,
  forcePrepareSimpleQueries: true,
};
const existingContext = new Context().accumulate(baseFlags);
const overrideContext = existingContext.override({ ignoreHandlers: false });
const overrideTarget = { ignoreHandlers: false, allowGenerationOverride: true };
const logCtxTarget = await service.logCtx([], "read", true, {});
const logCtxExisting = service.logCtx([existingContext], "read");

const selfChecks = {
  "context.accumulate": new Context().accumulate(baseFlags).get("operation") === "read",
  "context.get.present": existingContext.get("operation") === "read",
  "context.get.missing.throws": (() => {
    try {
      existingContext.get("missingFlag");
      return false;
    } catch {
      return true;
    }
  })(),
  "context.getOrUndefined.missing": existingContext.getOrUndefined("missingFlag") === undefined,
  "context.override.flag": overrideContext.get("ignoreHandlers") === false,
  "context.override.keepsParent": existingContext.get("ignoreHandlers") === true,
  "context.toOverrides": existingContext.toOverrides().operation === "read",
  "service.flags": false,
  "service.logCtx.existingContext":
    logCtxExisting.ctx === existingContext &&
    typeof logCtxExisting.log === "object",
  "service.logCtx.createContext": logCtxTarget.ctx.get("operation") === "read",
  "uuid.generate": /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(
    UUID.instance.generate()
  ),
  "logger.for": !!logger.for(logTarget),
  "logger.clearFor": !!logger.clear().for(logTarget),
  "metadata.get.scalar": Metadata.get(BenchModel, "flavour") === "decaf",
  "metadata.get.object": !!Metadata.get(BenchModel, "validation"),
  "metadata.get.whole": !!Metadata.get(BenchModel),
  "validation.valid": validModel.hasErrors() === undefined,
  "validation.invalid": !!invalidModel.hasErrors(),
};

const contextFromResult = await Context.from("read", {}, BenchModel);
selfChecks["context.from"] =
  contextFromResult.get("operation") === "read" &&
  contextFromResult.get("affectedTables") === BenchModel;
const flagsResult = await service.flags("read", {});
selfChecks["service.flags"] =
  flagsResult.operation === "read" &&
  typeof flagsResult.correlationId === "string" &&
  flagsResult.correlationId.startsWith("read-") &&
  flagsResult.timestamp instanceof Date;

const failedChecks = Object.entries(selfChecks)
  .filter(([, ok]) => !ok)
  .map(([key]) => key);
if (failedChecks.length) {
  console.error(
    `core benchmark self-check failed: ${failedChecks.join(", ")}`
  );
  process.exit(1);
}

function percentile(sorted, pct) {
  if (!sorted.length) return 0;
  const rank = Math.round((pct / 100) * (sorted.length - 1));
  return sorted[rank];
}

function round(value, digits = 4) {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function summarize(samples, samplesCount, warmup, batch) {
  const sorted = [...samples].sort((a, b) => a - b);
  const totalMs =
    samples.reduce((sum, value) => sum + value, 0) * batch;
  const p50Ms = percentile(sorted, 50);
  const operations = samplesCount * batch;
  return {
    iterations: samplesCount,
    batch,
    operations,
    warmup,
    totalMs: round(totalMs, 3),
    nsPerOp: round(p50Ms * 1e6, 2),
    opsPerSec: p50Ms > 0 ? round(1000 / p50Ms, 1) : 0,
    p50Ms: round(p50Ms, 7),
    p95Ms: round(percentile(sorted, 95), 7),
    p99Ms: round(percentile(sorted, 99), 7),
    meanMs: round(totalMs / operations, 7),
    minMs: round(sorted[0] ?? 0, 7),
    maxMs: round(sorted[sorted.length - 1] ?? 0, 7),
  };
}

function measureSync(samplesCount, warmup, batch, fn) {
  for (let index = 0; index < warmup; index += 1) {
    for (let inner = 0; inner < batch; inner += 1) fn(index * batch + inner);
  }
  if (typeof globalThis.gc === "function") globalThis.gc();
  let checksum = 0;
  const samples = [];
  for (let index = 0; index < samplesCount; index += 1) {
    const base = index * batch;
    const start = process.hrtime.bigint();
    let sampleChecksum = 0;
    for (let inner = 0; inner < batch; inner += 1) {
      sampleChecksum += fn(base + inner) || 0;
    }
    const elapsedMs = Number(process.hrtime.bigint() - start) / 1e6;
    samples.push(elapsedMs / batch);
    checksum += sampleChecksum;
  }
  return {
    summary: summarize(samples, samplesCount, warmup, batch),
    checksum,
    expected: samplesCount * batch,
  };
}

async function measureAsync(samplesCount, warmup, batch, fn) {
  for (let index = 0; index < warmup; index += 1) {
    for (let inner = 0; inner < batch; inner += 1)
      await fn(index * batch + inner);
  }
  if (typeof globalThis.gc === "function") globalThis.gc();
  let checksum = 0;
  const samples = [];
  for (let index = 0; index < samplesCount; index += 1) {
    const base = index * batch;
    const start = process.hrtime.bigint();
    let sampleChecksum = 0;
    for (let inner = 0; inner < batch; inner += 1) {
      sampleChecksum += (await fn(base + inner)) || 0;
    }
    const elapsedMs = Number(process.hrtime.bigint() - start) / 1e6;
    samples.push(elapsedMs / batch);
    checksum += sampleChecksum;
  }
  return {
    summary: summarize(samples, samplesCount, warmup, batch),
    checksum,
    expected: samplesCount * batch,
  };
}

const syncWorkloads = [
  {
    id: "context.new",
    samples: 1000,
    warmup: 100,
    batch: 1000,
    fn: () => {
      new Context();
      return 1;
    },
  },
  {
    id: "context.accumulate.5flags",
    samples: 500,
    warmup: 50,
    batch: 100,
    fn: () => new Context().accumulate(baseFlags) && 1,
  },
  {
    id: "context.get.present",
    samples: 1000,
    warmup: 100,
    batch: 1000,
    fn: () => (existingContext.get("operation") === "read" ? 1 : 0),
  },
  {
    id: "context.get.missing",
    samples: 500,
    warmup: 50,
    batch: 100,
    fn: () => {
      try {
        existingContext.get("missingFlag");
        return 0;
      } catch {
        return 1;
      }
    },
  },
  {
    id: "context.getOrUndefined.missing",
    samples: 500,
    warmup: 50,
    batch: 100,
    fn: () => (existingContext.getOrUndefined("missingFlag") === undefined ? 1 : 0),
  },
  {
    id: "context.override.flag",
    samples: 1000,
    warmup: 100,
    batch: 500,
    fn: () => existingContext.override(overrideTarget) && 1,
  },
  {
    id: "context.override.get",
    samples: 1000,
    warmup: 100,
    batch: 500,
    fn: () => (overrideContext.get("ignoreHandlers") === false ? 1 : 0),
  },
  {
    id: "context.toOverrides",
    samples: 500,
    warmup: 50,
    batch: 200,
    fn: () => (existingContext.toOverrides().operation === "read" ? 1 : 0),
  },
  {
    id: "uuid.generate",
    samples: 500,
    warmup: 50,
    batch: 100,
    fn: () => (UUID.instance.generate().length === 36 ? 1 : 0),
  },
  {
    id: "service.logCtx.existingContext",
    samples: 500,
    warmup: 50,
    batch: 200,
    fn: () => (service.logCtx([existingContext], "read").ctx ? 1 : 0),
  },
  {
    id: "logger.for",
    samples: 500,
    warmup: 50,
    batch: 1000,
    fn: () => (logger.for(logTarget) ? 1 : 0),
  },
  {
    id: "logger.clearFor",
    samples: 500,
    warmup: 50,
    batch: 1000,
    fn: () => (logger.clear().for(logTarget) ? 1 : 0),
  },
  {
    id: "metadata.get.scalar",
    samples: 500,
    warmup: 50,
    batch: 5000,
    fn: () => (Metadata.get(BenchModel, "flavour") === "decaf" ? 1 : 0),
  },
  {
    id: "metadata.get.object",
    samples: 500,
    warmup: 50,
    batch: 50,
    fn: () => (Metadata.get(BenchModel, "validation") ? 1 : 0),
  },
  {
    id: "metadata.get.whole",
    samples: 500,
    warmup: 50,
    batch: 50,
    fn: () => (Metadata.get(BenchModel) ? 1 : 0),
  },
  {
    id: "validation.valid.20props",
    samples: 200,
    warmup: 20,
    batch: 10,
    fn: () => (validModel.hasErrors() === undefined ? 1 : 0),
  },
  {
    id: "validation.invalid.20props",
    samples: 200,
    warmup: 20,
    batch: 10,
    fn: () => (invalidModel.hasErrors() ? 1 : 0),
  },
];

const asyncWorkloads = [
  {
    id: "context.from",
    samples: 250,
    warmup: 25,
    batch: 50,
    fn: async () => {
      const ctx = await Context.from("read", {}, BenchModel);
      return ctx.get("operation") === "read" ? 1 : 0;
    },
  },
  {
    id: "service.flags",
    samples: 250,
    warmup: 25,
    batch: 50,
    fn: async () => {
      const flags = await service.flags("read", {});
      return flags.correlationId ? 1 : 0;
    },
  },
  {
    id: "service.logCtx.createContext",
    samples: 200,
    warmup: 20,
    batch: 20,
    fn: async () => {
      const result = await service.logCtx([], "read", true, {});
      return result.ctx.get("operation") === "read" ? 1 : 0;
    },
  },
];

const workloads = {};
for (const workload of syncWorkloads) {
  const { summary, checksum, expected } = measureSync(
    workload.samples,
    workload.warmup,
    workload.batch,
    workload.fn
  );
  if (checksum !== expected) {
    console.error(`core benchmark checksum mismatch in ${workload.id}`);
    process.exit(1);
  }
  workloads[workload.id] = summary;
}
for (const workload of asyncWorkloads) {
  const { summary, checksum, expected } = await measureAsync(
    workload.samples,
    workload.warmup,
    workload.batch,
    workload.fn
  );
  if (checksum !== expected) {
    console.error(`core benchmark checksum mismatch in ${workload.id}`);
    process.exit(1);
  }
  workloads[workload.id] = summary;
}

const payload = {
  schemaVersion: "core-bench@1",
  issue: "SAA-5402",
  module: packageJson.name,
  version: packageJson.version,
  environment: {
    node: process.version,
    platform: process.platform,
    arch: process.arch,
    cpu: cpus()[0]?.model ?? "unknown",
    generatedAt: new Date().toISOString(),
  },
  reproduction:
    "npm run build && node --expose-gc bench/run-core-bench.mjs --update",
  methodology:
    "Built CJS artifacts (`lib/cjs`). Batched samples on an already-warmed runtime measured with process.hrtime.bigint(); GC runs once after warmup when --expose-gc is passed. Each reported per-op value is the sample median of elapsed/batch; checksums validate every operation. Ratio-based, opt-in only; no CI gate by default.",
  budgets: {
    latencyRegressionRatio: 2.5,
  },
  selfChecks,
  workloads,
};

const roundValue = (value) => round(value, 4);

if (updateBaseline) {
  mkdirSync(dirname(baselinePath), { recursive: true });
  writeFileSync(baselinePath, `${JSON.stringify(payload, null, 2)}\n`);
  console.log(`updated baseline ${baselinePath}`);
}

if (checkBaseline) {
  const baseline = JSON.parse(readFileSync(baselinePath, "utf8"));
  const failures = [];
  for (const [id, current] of Object.entries(payload.workloads)) {
    const reference = baseline.workloads?.[id];
    if (!reference) {
      failures.push(`${id}: missing from baseline (run bench:core:update)`);
      continue;
    }
    if (current.p50Ms <= 0 || reference.p50Ms <= 0) continue;
    const ratio = current.p50Ms / reference.p50Ms;
    const limit = baseline.budgets?.latencyRegressionRatio ?? 2.5;
    if (ratio > limit) {
      failures.push(
        `${id}: p50 ${current.p50Ms}ms is ${ratio.toFixed(2)}x baseline ${reference.p50Ms}ms (limit ${limit}x)`
      );
    }
  }
  for (const id of Object.keys(baseline.workloads || {})) {
    if (!payload.workloads[id]) {
      failures.push(`${id}: present in baseline but missing from current run`);
    }
  }
  for (const [check, ok] of Object.entries(payload.selfChecks)) {
    if (!ok) failures.push(`self-check failed: ${check}`);
  }
  if (failures.length) {
    console.error("core benchmark regression check failed:");
    for (const failure of failures) console.error(` - ${failure}`);
    process.exit(1);
  }
  console.log(
    `core benchmark check passed (${Object.keys(payload.workloads).length} workloads)`
  );
}

console.log(
  JSON.stringify(
    {
      schemaVersion: payload.schemaVersion,
      module: payload.module,
      selfChecks: payload.selfChecks,
      workloads: Object.fromEntries(
        Object.entries(payload.workloads).map(([id, value]) => [
          id,
          {
            nsPerOp: roundValue(value.nsPerOp),
            opsPerSec: value.opsPerSec,
            p50Ms: value.p50Ms,
            p95Ms: value.p95Ms,
          },
        ])
      ),
    },
    null,
    2
  )
);
