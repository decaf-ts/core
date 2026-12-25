import { it } from "@decaf-ts/for-testing";
import "../../src/index";
import "../../src/overrides/index";
import { RamAdapter } from "../../src/ram";
import { Adapter } from "../../src/persistence/Adapter";
import { TaskEngine as WorkerTaskEngine } from "../../src/workers/TaskEngine";
import { TaskEngineConfig as WorkerTaskEngineConfig } from "../../src/workers/types";
import { TaskEventBus } from "../../src/tasks/TaskEventBus";
import { TaskHandlerRegistry } from "../../src/tasks/TaskHandlerRegistry";
import { TaskHandler } from "../../src/tasks/TaskHandler";
import { TaskContext } from "../../src/tasks/TaskContext";
import { task } from "../../src/tasks/decorators";
import { CompositeTaskBuilder } from "../../src/tasks/builder";
import { TaskModel } from "../../src/tasks/models/TaskModel";
import { TaskBackoffModel } from "../../src/tasks/models/TaskBackoffModel";
import { TaskStepResultModel } from "../../src/tasks/models/TaskStepResultModel";
import {
  BackoffStrategy,
  JitterStrategy,
  TaskStatus,
} from "../../src/tasks/constants";
import { Repo, Repository } from "../../src/repository";
import { sleep } from "../../src/tasks/utils";

jest.setTimeout(30000);

const parse = <T>(input: unknown): T =>
  typeof input === "string" ? (JSON.parse(input) as T) : (input as T);

const backoff = () =>
  new TaskBackoffModel({
    baseMs: 10,
    maxMs: 20,
    strategy: BackoffStrategy.FIXED,
    jitter: JitterStrategy.NONE,
  });

const attemptCacheSeen: Record<string, unknown[]> = {};
const stepLockSeen: Record<string, boolean> = {};
const retryRuns: Record<string, number> = {};
const concurrentRuns: Record<
  string,
  { label: string; started: number; ended?: number }[]
> = {};

@task("worker-parity-attempt-step")
class AttemptStep extends TaskHandler<{ value: number }, number> {
  async run(input: { value: number }, ctx: TaskContext) {
    const { value } = parse<{ value: number }>(input);
    (attemptCacheSeen[ctx.taskId] = attemptCacheSeen[ctx.taskId] ?? []).push(
      ctx.resultCache?.["task.attempt"]
    );
    stepLockSeen[ctx.taskId] = Boolean(ctx.stepWriteLock);
    return value + 1;
  }
}

@task("worker-parity-echo-step")
class EchoStep extends TaskHandler<{ label: string }, string> {
  async run(input: { label: string }, ctx: TaskContext) {
    const { label } = parse<{ label: string }>(input);
    const cache = ctx.resultCache ?? {};
    return `${label}:${cache["worker-parity-attempt-step"]}:${cache["task.attempt"]}`;
  }
}

@task("worker-parity-value-step")
class ValueStep extends TaskHandler<{ value: number }, number> {
  async run(input: { value: number }, ctx: TaskContext) {
    void ctx;
    return parse<{ value: number }>(input).value + 1;
  }
}

@task("worker-parity-concurrent-step")
class ConcurrentStep extends TaskHandler<
  { label: string; delayMs?: number },
  string
> {
  async run(input: { label: string; delayMs?: number }, ctx: TaskContext) {
    const { label, delayMs = 120 } = parse<{
      label: string;
      delayMs?: number;
    }>(input);
    const entry: { label: string; started: number; ended?: number } = {
      label,
      started: Date.now(),
    };
    (concurrentRuns[ctx.taskId] = concurrentRuns[ctx.taskId] ?? []).push(entry);
    await sleep(delayMs);
    entry.ended = Date.now();
    return label;
  }
}

@task("worker-parity-retry-gate")
class RetryGateStep extends TaskHandler<{ value: number }, number> {
  async run(input: { value: number }, ctx: TaskContext) {
    const { value } = parse<{ value: number }>(input);
    const run = (retryRuns[ctx.taskId] ?? 0) + 1;
    retryRuns[ctx.taskId] = run;
    (attemptCacheSeen[ctx.taskId] = attemptCacheSeen[ctx.taskId] ?? []).push(
      ctx.resultCache?.["task.attempt"]
    );
    if (run === 1) {
      ctx.retry("worker parity retry");
    }
    return value + run;
  }
}

expect([
  AttemptStep,
  EchoStep,
  ValueStep,
  ConcurrentStep,
  RetryGateStep,
]).toBeDefined();

describe("worker TaskEngine composite parity", () => {
  let alias: string;
  let adapter: RamAdapter;
  let engine: WorkerTaskEngine<RamAdapter>;
  let registry: TaskHandlerRegistry;
  let taskRepo: Repo<TaskModel>;

  const waitForStatus = async (
    id: string,
    status: TaskStatus,
    timeout = 10000
  ) => {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
      const current = await taskRepo.read(id);
      if (current.status === status) return current;
      await sleep(5);
    }
    throw new Error(
      `Timed out waiting for task ${id} to reach status ${status}`
    );
  };

  const finishTask = async (id: string) => {
    const current = await taskRepo.read(id);
    if (current.status === TaskStatus.SUCCEEDED) return current;
    current.status = TaskStatus.SUCCEEDED;
    return taskRepo.update(current);
  };

  const createRunningBlocker = async (
    classification: string,
    lock?: string
  ) =>
    taskRepo.create(
      new TaskModel({
        classification,
        maxAttempts: 1,
        backoff: backoff(),
        status: TaskStatus.RUNNING,
        lock,
        leaseOwner: "worker-parity-blocker",
        leaseExpiry: new Date(Date.now() + 60000),
      } as any)
    );

  beforeAll(async () => {
    alias = `worker-parity-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    adapter = new RamAdapter(undefined, alias);
    registry = new TaskHandlerRegistry();
    taskRepo = Repository.forModel(TaskModel, alias);
    const config: WorkerTaskEngineConfig<RamAdapter> = {
      adapter,
      bus: new TaskEventBus(),
      registry,
      workerId: "worker-parity-engine",
      concurrency: 2,
      maxConcurrentCompositeSteps: 2,
      leaseMs: 5000,
      pollMsIdle: 50,
      pollMsBusy: 5,
      logTailMax: 100,
      streamBufferSize: 10,
      maxLoggingBuffer: 200,
      loggingBufferTruncation: 20,
      gracefulShutdownMsTimeout: 1500,
    };
    engine = new WorkerTaskEngine(config);
    await engine.start();
  });

  afterAll(async () => {
    await engine?.stop();
    Adapter.unregister(alias);
  });

  it("exposes stepWriteLock and task.attempt resultCache to worker composite steps", async () => {
    attemptCacheSeen[`worker-parity-cache`] = [];
    const composite = new CompositeTaskBuilder({
      classification: "worker-parity-cache-composite",
      attempt: 0,
      maxAttempts: 1,
      backoff: backoff(),
    })
      .addStep("worker-parity-attempt-step", { value: 4 })
      .addStep("worker-parity-echo-step", { label: "cache" })
      .build();

    const { task, tracker } = await engine.push(composite, true);
    const result = await tracker.wait();

    expect(result.stepResults).toHaveLength(2);
    expect(result.stepResults[0].output).toBe(5);
    expect(result.stepResults[1].output).toBe("cache:5:0");
    expect(attemptCacheSeen[task.id]).toEqual([0]);
    expect(stepLockSeen[task.id]).toBe(true);
  });

  it("waits for a composite step dependency and resumes via reschedule", async () => {
    const blocker = await createRunningBlocker(
      "worker-parity-dependency-blocker"
    );
    try {
      const composite = new CompositeTaskBuilder({
        classification: "worker-parity-dependency-composite",
        attempt: 0,
        maxAttempts: 1,
        backoff: backoff(),
      })
        .addStep("worker-parity-value-step")
        .setInput({ value: 7 })
        .setDependsOn([`${blocker.id}:0`])
        .build()
        .build();

      const { task, tracker } = await engine.push(composite, true);
      await waitForStatus(task.id, TaskStatus.SCHEDULED);

      const ready = await taskRepo.read(blocker.id);
      ready.stepResults = [
        new TaskStepResultModel({
          status: TaskStatus.SUCCEEDED,
          output: null,
        }),
      ];
      ready.status = TaskStatus.SUCCEEDED;
      await taskRepo.update(ready);

      const result = await tracker.wait();
      expect(result.stepResults[0].output).toBe(8);
      const persisted = await taskRepo.read(task.id);
      expect(persisted.status).toBe(TaskStatus.SUCCEEDED);
    } finally {
      await finishTask(blocker.id);
    }
  });

  it("enforces composite step lock exclusion and resumes via reschedule", async () => {
    const lockKey = `worker-parity-lock-${Date.now()}`;
    const blocker = await createRunningBlocker(
      "worker-parity-lock-blocker",
      lockKey
    );
    try {
      const composite = new CompositeTaskBuilder({
        classification: "worker-parity-lock-composite",
        attempt: 0,
        maxAttempts: 1,
        backoff: backoff(),
      })
        .addStep("worker-parity-attempt-step")
        .setInput({ value: 11 })
        .build()
        .addStep("worker-parity-echo-step")
        .setInput({ label: "resumed" })
        .setLock(lockKey)
        .build()
        .build();

      const { task, tracker } = await engine.push(composite, true);
      await waitForStatus(task.id, TaskStatus.SCHEDULED);

      await finishTask(blocker.id);

      const result = await tracker.wait();
      expect(result.stepResults[0].output).toBe(12);
      expect(result.stepResults[1].output).toBe("resumed:12:0");
      expect(attemptCacheSeen[task.id]).toEqual([0]);
      const persisted = await taskRepo.read(task.id);
      expect(persisted.status).toBe(TaskStatus.SUCCEEDED);
    } finally {
      await finishTask(blocker.id);
    }
  });

  it("runs allowConcurrent locked steps in parallel on the worker engine", async () => {
    const lockKey = `worker-parity-concurrent-${Date.now()}`;
    const composite = new CompositeTaskBuilder({
      classification: "worker-parity-concurrent-composite",
      attempt: 0,
      maxAttempts: 1,
      backoff: backoff(),
    })
      .addStep("worker-parity-concurrent-step")
      .setInput({ label: "alpha", delayMs: 120 })
      .setLock(lockKey)
      .setAllowConcurrent(true)
      .build()
      .addStep("worker-parity-concurrent-step")
      .setInput({ label: "beta", delayMs: 120 })
      .setLock(lockKey)
      .setAllowConcurrent(true)
      .build()
      .build();

    const { task, tracker } = await engine.push(composite, true);
    const result = await tracker.wait();

    expect(result.stepResults.map((step: any) => step.output)).toEqual([
      "alpha",
      "beta",
    ]);
    const runs = concurrentRuns[task.id] ?? [];
    expect(runs).toHaveLength(2);
    const alpha = runs.find((run) => run.label === "alpha");
    const beta = runs.find((run) => run.label === "beta");
    expect(alpha?.ended).toBeDefined();
    expect(beta?.started).toBeLessThan(alpha?.ended as number);
    expect(Math.abs((beta?.started ?? 0) - (alpha?.started ?? 0))).toBeLessThan(
      100
    );
  });

  it("retries a composite step through worker retry and rehydrates resultCache", async () => {
    const composite = new CompositeTaskBuilder({
      classification: "worker-parity-retry-composite",
      attempt: 0,
      maxAttempts: 2,
      backoff: backoff(),
    })
      .addStep("worker-parity-retry-gate", { value: 10 })
      .build();

    const { task, tracker } = await engine.push(composite, true);
    const result = await tracker.wait();

    expect(result.stepResults[0].output).toBe(12);
    expect(retryRuns[task.id]).toBe(2);
    expect(attemptCacheSeen[task.id]).toEqual([0, 1]);
    const persisted = await taskRepo.read(task.id);
    expect(persisted.status).toBe(TaskStatus.SUCCEEDED);
    expect(persisted.attempt).toBe(1);
  });
});
