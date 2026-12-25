import { it } from "@decaf-ts/for-testing";
import { FilesystemAdapter } from "../../src/fs";
import "../../src/index";
import "../../src/overrides/index";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import * as ts from "typescript";
import { MultiLock } from "@decaf-ts/transactional-decorators";
import { Model } from "@decaf-ts/decorator-validation";
import { TaskBuilder } from "../../src/tasks/builder";
import { TaskService } from "../../src/tasks/TaskService";
import { TaskEngine } from "../../src/workers/TaskEngine";
import { TaskServiceConfig } from "../../src/workers/types";
import { encodeId } from "../../src/fs/helpers";
import { TaskModel } from "../../src/tasks/models/TaskModel";
import { uses } from "@decaf-ts/decoration";
uses("fs")(TaskModel);
import { TaskStatus, TaskEventType } from "../../src/tasks/constants";
import { TaskEventModel } from "../../src/tasks/models/TaskEventModel";
import { dateFromFormat } from "@decaf-ts/decorator-validation";
import { createTempFs, TempFsHandle } from "../unit/fs/tempFs";

import "./fixtures/WorkerThreadTask";
import { Adapter } from "../../src/index";

const workerEntry = path.join(__dirname, "../../lib/cjs/workers/workerThread.cjs");

jest.setTimeout(300000);

const fixtureSource = path.join(__dirname, "fixtures", "WorkerThreadTask.ts");

const parseTs = (value: any): number => {
  if (value instanceof Date) return value.getTime();
  if (typeof value === "number") return value;
  if (typeof value === "string") {
    for (const format of [
      "dd-MM-yyyy HH:mm:ss:S",
      "dd/MM/yyyy HH:mm:ss:S",
    ]) {
      const parsed = dateFromFormat(value, format).getTime();
      if (!Number.isNaN(parsed)) return parsed;
    }
    return new Date(value).getTime();
  }
  return new Date(value).getTime();
};

const collectTaskLogs = async (taskEngine: any, taskId: string) => {
  const events = await taskEngine.events.select().execute();
  return events
    .filter(
      (e) =>
        e.taskId === taskId && e.classification === TaskEventType.LOG
    )
    .flatMap((e) => (e.payload ?? []) as any[]);
};

// worker threads load plain CJS against the built package; generate it from the TS fixture
// (the .cjs is gitignored, so it must not be assumed to exist)
async function buildWorkerFixture() {
  const source = await fs.readFile(fixtureSource, "utf8");
  const { outputText } = ts.transpileModule(
    source.replace("../../../src/tasks", "@decaf-ts/core/tasks"),
    {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        experimentalDecorators: true,
        esModuleInterop: true,
      },
    }
  );
  await fs.writeFile(fixtureSource.replace(/\.ts$/, ".cjs"), outputText);
}

describe("Task workers with FilesystemAdapter", () => {
  let tempHandle: TempFsHandle;
  let adapter: FilesystemAdapter;
  let service: TaskService<FilesystemAdapter>;
  let engine: TaskEngine<FilesystemAdapter>;
  let config: TaskServiceConfig<any>;

  beforeAll(async () => {
    await buildWorkerFixture();
    tempHandle = await createTempFs();
    adapter = new FilesystemAdapter({
      rootDir: path.join(tempHandle.root, "main"),
      user: "test-user",
      watch: false,
    });
    await adapter.initialize();
    service = new TaskService();
    const workerRoot = path.join(tempHandle.root, "worker");
    config = {
      engine: TaskEngine,
      adapter,
      workerId: "task-worker",
      concurrency: 1,
      leaseMs: 1_000,
      pollMsIdle: 200,
      pollMsBusy: 200,
      logTailMax: 512,
      streamBufferSize: 128,
      maxLoggingBuffer: 512,
      loggingBufferTruncation: 16,
      gracefulShutdownMsTimeout: 2_000,
      workerConcurrency: 1,
      workerAdapter: {
        adapterModule: "@decaf-ts/core/fs",
        adapterClass: "FilesystemAdapter",
        adapterArgs: [
          {
            rootDir: workerRoot,
            lock: new MultiLock(),
            watch: false,
          },
        ],
        alias: "fs",
        modules: {
          imports: [
            `${path.join(__dirname, "fixtures", "WorkerThreadTask.cjs")}`,
          ],
        },
      },
      workerPool: {
        entry: workerEntry,
        size: 1,
      },
    };
  });

  afterAll(async () => {
    if (engine) await engine.stop();
    if (adapter) await adapter.shutdown();
    await tempHandle.cleanup();
  });

  it("verifies the adapter is up", async () => {
    const ad = Adapter.get("fs");
    expect(ad).toBeDefined();
  });

  it("boots the services", async () => {
    await service.boot(config);
    engine = service.client as unknown as TaskEngine<FilesystemAdapter>;
  });

  it("executes worker tasks while persisting through filesystem", async () => {
    const taskBuilder = new TaskBuilder()
      .setClassification("worker-thread-task")
      .setInput({ value: 7, delayMs: 10 })
      .setMaxAttempts(1);
    const { task, tracker } = await service.push(taskBuilder.build(), true);
    const result = await tracker.wait();
    expect(result).toBe(499500 + 7);

    const tableName = Model.tableName(TaskModel);
    const recordPath = path.join(
      tempHandle.root,
      "main",
      "fs",
      tableName,
      `${encodeId(task.id)}.json`
    );
    const persisted = JSON.parse(await fs.readFile(recordPath, "utf8"));
    expect(persisted.record.status).toBe(TaskStatus.SUCCEEDED);
  });

  it("retries a failed worker task once its cause is fixed", async () => {
    const gate = path.join(tempHandle.root, "worker-gate");
    await fs.writeFile(gate, "closed");
    const taskBuilder = new TaskBuilder()
      .setClassification("worker-thread-gated-task")
      .setInput({ gate })
      .setMaxAttempts(1);
    const { task, tracker } = await service.push(taskBuilder.build(), true);
    await expect(tracker.wait()).rejects.toBeDefined();
    const failed = await service.read(task.id);
    expect(failed.status).toBe(TaskStatus.FAILED);
    expect(failed.error?.message).toContain("gate closed");

    await fs.rm(gate);
    const requeued = await service.retry(task.id);
    expect(requeued.status).toBe(TaskStatus.PENDING);
    expect(requeued.error).toBeUndefined();
    const { tracker: retried } = await service.track(task.id);
    expect(await retried.wait()).toBe("gate-open");
    expect((await service.read(task.id)).status).toBe(TaskStatus.SUCCEEDED);
  });

  it("persists worker handler this.log/ctx.logger and engine logs with step undefined and original timestamps", async () => {
    const before = new Date();
    const taskBuilder = new TaskBuilder()
      .setClassification("worker-thread-log-task")
      .setInput({ value: 7 })
      .setMaxAttempts(1);
    const { task, tracker } = await service.push(taskBuilder.build(), true);
    await expect(tracker.wait()).resolves.toBe(7);
    const after = new Date();

    const finished = await service.read(task.id);
    expect(finished.status).toBe(TaskStatus.SUCCEEDED);
    const tail = finished.logTail ?? [];
    const thisEntry = tail.find((e: any) => e.msg === "worker-this-log");
    const ctxEntry = tail.find((e: any) => e.msg === "worker-ctx-log");
    const errEntry = tail.find((e: any) => e.msg === "worker-error-log");
    expect(thisEntry).toBeDefined();
    expect(thisEntry.meta).toEqual({ from: "this" });
    expect(thisEntry.step).toBeUndefined();
    expect(ctxEntry).toBeDefined();
    expect(ctxEntry.meta).toEqual({ from: "ctx" });
    expect(ctxEntry.step).toBeUndefined();
    expect(errEntry).toBeDefined();
    expect(errEntry.meta).toEqual({
      extra: 9,
      error: {
        name: "Error",
        message: "worker-boom",
        stack: expect.any(String),
      },
    });
    expect(errEntry.step).toBeUndefined();

    const ts = parseTs(thisEntry.ts);
    expect(ts).toBeGreaterThanOrEqual(before.getTime() - 1000);
    expect(ts).toBeLessThanOrEqual(after.getTime() + 1000);

    const engineMessages = tail
      .filter((e: any) => e.step === undefined)
      .map((e: any) => e.msg);
    expect(
      engineMessages.some(
        (m: string) => m.includes("dispatching handler for") && m.includes(task.id)
      )
    ).toBe(true);
    expect(
      engineMessages.filter((m: string) =>
        m.includes(`task ${task.id} success state ${TaskStatus.SUCCEEDED}`)
      )
    ).toHaveLength(1);
    expect(
      engineMessages.some((m: string) => m.includes("handler finished for"))
    ).toBe(true);

    const persistedLogs = await collectTaskLogs(engine, task.id);
    for (const marker of ["worker-this-log", "worker-ctx-log", "worker-error-log"]) {
      const matches = persistedLogs.filter((e: any) => e.msg === marker);
      expect(matches.length).toBeGreaterThan(0);
      expect(matches.every((e: any) => e.step === undefined)).toBe(true);
      expect(
        matches.every(
          (e: any) =>
            typeof e.msg === "string" &&
            !/INFO|WARN|ERROR|\d{4}-\d{2}-\d{2}T/.test(e.msg)
        )
      ).toBe(true);
    }
    const persistedErr = persistedLogs.find(
      (e: any) => e.msg === "worker-error-log"
    );
    expect(persistedErr?.meta?.error?.message).toBe("worker-boom");
    expect(engine.droppedLogs).toBe(0);
  });

  it("honors worker loggingBufferTruncation instead of streamBufferSize", async () => {
    const taskBuilder = new TaskBuilder()
      .setClassification("worker-thread-truncate-task")
      .setInput({})
      .setMaxAttempts(1);
    const { task, tracker } = await service.push(taskBuilder.build(), true);
    await expect(tracker.wait()).resolves.toBe(600);

    const persistedLogs = await collectTaskLogs(engine, task.id);
    const truncLogs = persistedLogs
      .filter(
        (e: any) =>
          typeof e.msg === "string" && e.msg.startsWith("worker-trunc-")
      )
      .map((e: any) => e.msg as string);
    // keep=16 yields ~105 entries (16 retained at overflow + remainder),
    // whereas the legacy streamBufferSize=128 would retain ~217.
    expect(truncLogs.length).toBeGreaterThanOrEqual(16);
    expect(truncLogs.length).toBeLessThan(128);
    expect(truncLogs).not.toContain("worker-trunc-0");
    expect(truncLogs).not.toContain("worker-trunc-400");
    expect(truncLogs).toContain("worker-trunc-590");
    expect(truncLogs).toContain("worker-trunc-599");
    expect(engine.droppedLogs).toBe(0);
  });
});
