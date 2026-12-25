import { it } from "@decaf-ts/for-testing";
import "../../src/index";
import "../../src/overrides/index";
import { RamAdapter } from "../../src/ram";
import { TaskEngine } from "../../src/tasks/TaskEngine";
import { TaskEventBus } from "../../src/tasks/TaskEventBus";
import { TaskHandlerRegistry } from "../../src/tasks/TaskHandlerRegistry";
import { TaskEngineConfig } from "../../src/tasks/types";
import {
  CompositeTaskBuilder,
  TaskBuilder,
} from "../../src/tasks/builder";
import { TaskBackoffModel } from "../../src/tasks/models/TaskBackoffModel";
import { TaskEventModel } from "../../src/tasks/models/TaskEventModel";
import { TaskLogEntryModel } from "../../src/tasks/models/TaskLogEntryModel";
import {
  BackoffStrategy,
  JitterStrategy,
  TaskEventType,
  TaskStatus,
  TaskType,
} from "../../src/tasks/constants";
import { task } from "../../src/tasks/decorators";
import { TaskHandler } from "../../src/tasks/TaskHandler";
import { TaskContext } from "../../src/tasks/TaskContext";
import { TaskLogger } from "../../src/tasks/logging";
import { Condition } from "../../src/query/Condition";
import { Adapter } from "../../src/persistence/Adapter";
import { Lock } from "@decaf-ts/transactional-decorators";
import { LogLevel } from "@decaf-ts/logging";
import { dateFromFormat } from "@decaf-ts/decorator-validation";

jest.setTimeout(60000);

const loggedAt: Record<string, Date> = {};

@task("reliability-atomic")
export class ReliabilityAtomicHandler extends TaskHandler<void, number> {
  async run(_input: void, ctx: TaskContext): Promise<number> {
    loggedAt[ctx.taskId] = new Date();
    this.log.info("handler-this-log", { from: "this" });
    ctx.logger.warn("handler-ctx-log", { from: "ctx" });
    ctx.logger.error("handler-error-log", new Error("handler-boom"), {
      extra: 7,
    });
    return 11;
  }
}

@task("reliability-retry")
export class ReliabilityRetryHandler extends TaskHandler<void, number> {
  async run(_input: void, ctx: TaskContext): Promise<number> {
    if (ctx.attempt === 0) throw new Error("retry-boom");
    this.log.info("retry-success-this");
    return 22;
  }

  override async catch(
    _input: void,
    error: unknown,
    ctx: TaskContext
  ): Promise<void> {
    this.log.warn("catch-hook-log", { message: (error as Error).message });
    ctx.logger.info("catch-ctx-log");
  }
}

@task("reliability-final-failure")
export class ReliabilityFinalFailureHandler extends TaskHandler<void, number> {
  async run(_input: void, ctx: TaskContext): Promise<number> {
    this.log.info("before-final-failure");
    throw new Error("final-boom");
  }
}

@task("reliability-lost")
export class ReliabilityLostHandler extends TaskHandler<void, number> {
  async run(_input: void, ctx: TaskContext): Promise<number> {
    ctx.logger.info("lost-on-persist");
    return 33;
  }
}

@task("reliability-seq-step-1")
export class ReliabilitySeqStep1 extends TaskHandler<void, number> {
  async run(_input: void, ctx: TaskContext): Promise<number> {
    this.log.info("seq-step1-this");
    await ctx.flush();
    ctx.logger.info("seq-step1-ctx");
    return 1;
  }
}

@task("reliability-seq-step-2")
export class ReliabilitySeqStep2 extends TaskHandler<void, number> {
  async run(_input: void, ctx: TaskContext): Promise<number> {
    this.log.warn("seq-step2-this");
    ctx.logger.info("seq-step2-ctx");
    return 2;
  }
}

@task("reliability-conc-a")
export class ReliabilityConcurrentA extends TaskHandler<void, string> {
  async run(_input: void, ctx: TaskContext): Promise<string> {
    await new Promise((resolve) => setTimeout(resolve, 25));
    this.log.info("conc-a-this");
    ctx.logger.info("conc-a-ctx");
    await new Promise((resolve) => setTimeout(resolve, 25));
    return "a";
  }
}

@task("reliability-conc-b")
export class ReliabilityConcurrentB extends TaskHandler<void, string> {
  async run(_input: void, ctx: TaskContext): Promise<string> {
    await new Promise((resolve) => setTimeout(resolve, 10));
    this.log.info("conc-b-this");
    ctx.logger.info("conc-b-ctx");
    await new Promise((resolve) => setTimeout(resolve, 25));
    this.log.info("conc-b-this-late");
    return "b";
  }
}

@task("reliability-canfail")
export class ReliabilityCanFail extends TaskHandler<void, string> {
  async run(_input: void, ctx: TaskContext): Promise<string> {
    this.log.info("canfail-run-log");
    throw new Error("canfail-boom");
  }

  override async catch(
    _input: void,
    _error: unknown,
    ctx: TaskContext
  ): Promise<void> {
    this.log.warn("canfail-catch-this", { caught: true });
    ctx.logger.info("canfail-catch-ctx");
    throw new Error("catch-hook-boom");
  }
}

expect([
  ReliabilityAtomicHandler,
  ReliabilityRetryHandler,
  ReliabilityFinalFailureHandler,
  ReliabilityLostHandler,
  ReliabilitySeqStep1,
  ReliabilitySeqStep2,
  ReliabilityConcurrentA,
  ReliabilityConcurrentB,
  ReliabilityCanFail,
]).toBeDefined();

const createConfig = (
  adapter: RamAdapter,
  bus: TaskEventBus,
  registry: TaskHandlerRegistry,
  overrides: Partial<TaskEngineConfig<RamAdapter>> = {}
): TaskEngineConfig<RamAdapter> => ({
  adapter,
  bus,
  registry,
  workerId: "reliability-worker",
  concurrency: 1,
  leaseMs: 1000,
  pollMsIdle: 5,
  pollMsBusy: 2,
  logTailMax: 2000,
  streamBufferSize: 50,
  maxLoggingBuffer: 1000,
  loggingBufferTruncation: 400,
  gracefulShutdownMsTimeout: 1000,
  ...overrides,
});

const backoff = () =>
  new TaskBackoffModel({
    strategy: BackoffStrategy.FIXED,
    baseMs: 1,
    maxMs: 1,
    jitter: JitterStrategy.NONE,
  });

const buildAtomicTask = (
  classification: string,
  overrides: Record<string, any> = {}
) => {
  const now = new Date();
  return new TaskBuilder({
    classification,
    input: {},
    maxAttempts: 1,
    attempt: 0,
    backoff: backoff(),
    createdAt: now,
    updatedAt: now,
    ...overrides,
  }).build();
};

const buildComposite = (
  steps: any[],
  overrides: Record<string, any> = {}
) => {
  const now = new Date();
  return new CompositeTaskBuilder({
    classification: "reliability-composite",
    atomicity: TaskType.COMPOSITE,
    maxAttempts: 1,
    attempt: 0,
    backoff: backoff(),
    createdAt: now,
    updatedAt: now,
    ...overrides,
  })
    .setSteps(steps)
    .build();
};

const collectLogEvents = async (adapter: RamAdapter, taskId: string) => {
  const eventsRepo = new (adapter.repository())(
    adapter,
    TaskEventModel,
    true
  ).override({
    afterQueryHandlers: true,
  });
  const logEvents = await eventsRepo
    .select()
    .where(
      Condition.attribute<TaskEventModel>("taskId")
        .eq(taskId)
        .and(
          Condition.attribute<TaskEventModel>("classification").eq(
            TaskEventType.LOG
          )
        )
    )
    .execute();
  return logEvents.flatMap((e) => (e.payload ?? []) as any[]);
};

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

const captureConsole = () => {
  const calls: { method: string; text: string }[] = [];
  const mk = (method: string) =>
    jest.spyOn(console, method as any).mockImplementation((...args: any[]) => {
      calls.push({ method, text: args.map((a) => String(a)).join(" ") });
    });
  const spies = [
    mk("log"),
    mk("warn"),
    mk("error"),
    mk("debug"),
    mk("trace"),
  ];
  return {
    calls,
    count: (needle: string) =>
      calls.filter((c) => c.text.includes(needle)).length,
    callsFor: (needle: string) =>
      calls.filter((c) => c.text.includes(needle)),
    restore: () => spies.forEach((s) => s.mockRestore()),
  };
};

describe("task logging reliability (engine integration)", () => {
  it("persists handler and engine logs with raw messages, original timestamps, and step undefined", async () => {
    const alias = `ram-rel-${Date.now()}-${Math.random()}`;
    const adapter = new RamAdapter(undefined, alias);
    const bus = new TaskEventBus();
    const registry = new TaskHandlerRegistry();
    const engine = new TaskEngine(createConfig(adapter, bus, registry));
    await engine.start();
    const consoleCapture = captureConsole();
    const before = new Date();

    try {
      const { task, tracker } = await engine.push(
        buildAtomicTask("reliability-atomic"),
        true
      );
      await expect(tracker.wait()).resolves.toBe(11);
      const finished = (await engine.track(task.id)).task;
      const after = new Date();

      expect(finished.status).toBe(TaskStatus.SUCCEEDED);
      const tail = finished.logTail ?? [];
      const thisEntry = tail.find((e) => e.msg === "handler-this-log");
      const ctxEntry = tail.find((e) => e.msg === "handler-ctx-log");
      const errEntry = tail.find((e) => e.msg === "handler-error-log");
      expect(thisEntry).toBeDefined();
      expect(thisEntry?.level).toBe(LogLevel.info);
      expect(thisEntry?.meta).toEqual({ from: "this" });
      expect(thisEntry?.step).toBeUndefined();
      expect(ctxEntry?.level).toBe(LogLevel.warn);
      expect(ctxEntry?.meta).toEqual({ from: "ctx" });
      expect(ctxEntry?.step).toBeUndefined();
      expect(errEntry?.meta).toEqual({
        extra: 7,
        error: {
          name: "Error",
          message: "handler-boom",
          stack: expect.any(String),
        },
      });

      const callTs = parseTs(thisEntry?.ts);
      expect(callTs).toBeGreaterThanOrEqual(before.getTime() - 5);
      expect(callTs).toBeLessThanOrEqual(loggedAt[task.id].getTime() + 50);
      expect(callTs).toBeLessThanOrEqual(after.getTime());

      const engineMessages = tail
        .filter((e) => e.step === undefined)
        .map((e) => e.msg);
      expect(
        engineMessages.some((m) => m.includes("handler type for") && m.includes(task.id))
      ).toBe(true);
      expect(
        engineMessages.filter((m) =>
          m.includes(`task ${task.id} success state ${TaskStatus.SUCCEEDED}`)
        )
      ).toHaveLength(1);
      expect(
        engineMessages.some((m) => m.includes("handler finished for"))
      ).toBe(true);

      const persisted = await collectLogEvents(adapter, task.id);
      const persistedThis = persisted.find((e) => e.msg === "handler-this-log");
      expect(persistedThis).toBeDefined();
      expect(persistedThis).toMatchObject({
        level: LogLevel.info,
        msg: "handler-this-log",
        meta: { from: "this" },
      });
      expect(persistedThis.step).toBeUndefined();
      expect(parseTs(persistedThis.ts)).toBe(callTs);
      expect(
        persisted.some(
          (e) =>
            e.msg === "handler-error-log" &&
            e.meta?.error?.message === "handler-boom"
        )
      ).toBe(true);
      expect(
        persisted.some(
          (e) =>
            typeof e.msg === "string" &&
            /INFO|WARN|ERROR|\d{4}-\d{2}-\d{2}T/.test(e.msg)
        )
      ).toBe(false);
      expect(persisted.filter((e) => e.msg === "handler-this-log")).toHaveLength(
        1
      );

      expect(consoleCapture.count("handler-this-log")).toBe(1);
      expect(consoleCapture.count("handler-ctx-log")).toBe(1);
      expect(consoleCapture.count("handler-error-log")).toBe(1);
      for (const marker of ["handler-this-log", "handler-ctx-log"]) {
        const call = consoleCapture.callsFor(marker)[0];
        expect(call.text.split(marker).length - 1).toBe(1);
        expect(call.text).toMatch(/INFO |WARN /);
      }
      const errorCall = consoleCapture.callsFor("handler-error-log")[0];
      expect(errorCall.text.split("ERROR ").length - 1).toBe(1);
      expect(errorCall.text).toContain("handler-error-log");
      expect(engine.droppedLogs).toBe(0);
    } finally {
      consoleCapture.restore();
      await engine.stop();
      Adapter.unregister(alias);
      Adapter.unregister("ram");
    }
  });

  it("persists retry, catch-hook, and engine failure logs in order with step undefined", async () => {
    const alias = `ram-rel-${Date.now()}-${Math.random()}`;
    const adapter = new RamAdapter(undefined, alias);
    const bus = new TaskEventBus();
    const registry = new TaskHandlerRegistry();
    const engine = new TaskEngine(createConfig(adapter, bus, registry));
    await engine.start();

    try {
      const { task, tracker } = await engine.push(
        buildAtomicTask("reliability-retry", { maxAttempts: 2 }),
        true
      );
      await expect(tracker.wait()).resolves.toBe(22);
      const finished = (await engine.track(task.id)).task;
      expect(finished.status).toBe(TaskStatus.SUCCEEDED);
      const tail = finished.logTail ?? [];

      const find = (needle: string) =>
        tail.find((e) => typeof e.msg === "string" && e.msg.includes(needle));

      expect(find("before-final-failure")).toBeUndefined();
      expect(find("retry-success-this")?.step).toBeUndefined();
      expect(find("catch-hook-log")?.meta).toEqual({
        message: "retry-boom",
      });
      expect(find("catch-hook-log")?.step).toBeUndefined();
      expect(find("catch-ctx-log")?.step).toBeUndefined();
      const executionError = find("task execution error");
      expect(executionError).toBeDefined();
      expect(executionError?.step).toBeUndefined();
      expect(executionError?.meta?.error?.message).toBe("retry-boom");
      expect(find("waiting retry state")?.step).toBeUndefined();
      expect(find("Retry scheduled")?.step).toBeUndefined();
      expect(find("success state")).toBeDefined();
      expect(tail.every((e) => e.step === undefined)).toBe(true);
      expect(
        tail.filter((e) =>
          typeof e.msg === "string" && e.msg.includes("success state")
        )
      ).toHaveLength(1);

      const persisted = await collectLogEvents(adapter, task.id);
      expect(
        persisted.some(
          (e) =>
            e.msg === "catch-hook-log" &&
            e.step === undefined &&
            e.meta?.message === "retry-boom"
        )
      ).toBe(true);
      expect(
        persisted.some(
          (e) =>
            e.msg === "task execution error" &&
            e.meta?.error?.message === "retry-boom"
        )
      ).toBe(true);
      expect(
        persisted.some((e) => e.msg === "Retry scheduled")
      ).toBe(true);
      expect(engine.droppedLogs).toBe(0);
    } finally {
      await engine.stop();
      Adapter.unregister(alias);
      Adapter.unregister("ram");
    }
  });

  it("persists final failure engine logs and the max-attempts message", async () => {
    const alias = `ram-rel-${Date.now()}-${Math.random()}`;
    const adapter = new RamAdapter(undefined, alias);
    const bus = new TaskEventBus();
    const registry = new TaskHandlerRegistry();
    const engine = new TaskEngine(createConfig(adapter, bus, registry));
    await engine.start();

    try {
      const { task, tracker } = await engine.push(
        buildAtomicTask("reliability-final-failure", { maxAttempts: 1 }),
        true
      );
      await expect(tracker.wait()).rejects.toBeDefined();
      const finished = (await engine.track(task.id)).task;
      expect(finished.status).toBe(TaskStatus.FAILED);
      const tail = finished.logTail ?? [];
      const messages = tail.map((e) => e.msg);
      expect(messages).toEqual(
        expect.arrayContaining([
          "before-final-failure",
          "task execution error",
          `task ${task.id} failed state ${TaskStatus.FAILED} attempt 1`,
          "Task failed (max attempts reached)",
        ])
      );
      expect(tail.every((e) => e.step === undefined)).toBe(true);
      const executionError = tail.find(
        (e) => e.msg === "task execution error"
      );
      expect(executionError?.meta?.error?.message).toBe("final-boom");

      const persisted = await collectLogEvents(adapter, task.id);
      expect(
        persisted.some((e) => e.msg === "Task failed (max attempts reached)")
      ).toBe(true);
      expect(
        persisted.some(
          (e) =>
            e.msg === "task execution error" &&
            e.meta?.error?.message === "final-boom"
        )
      ).toBe(true);
      expect(engine.droppedLogs).toBe(0);
    } finally {
      await engine.stop();
      Adapter.unregister(alias);
      Adapter.unregister("ram");
    }
  });

  it("appendLog rejects safe: restores logTail, counts dropped logs, and reports through the task logger", async () => {
    const alias = `ram-rel-${Date.now()}-${Math.random()}`;
    const adapter = new RamAdapter(undefined, alias);
    const bus = new TaskEventBus();
    const registry = new TaskHandlerRegistry();
    const engine = new TaskEngine(createConfig(adapter, bus, registry));
    const base: any = {
      root: ["spy"],
      error: jest.fn(),
      warn: jest.fn(),
      info: jest.fn(),
      debug: jest.fn(),
      trace: jest.fn(),
      verbose: jest.fn(),
      silly: jest.fn(),
      benchmark: jest.fn(),
      fatal: jest.fn(),
      critical: jest.fn(),
      action: jest.fn(),
      setConfig: jest.fn(),
      clear() {
        return this;
      },
      for() {
        return this;
      },
    };
    const taskLogger = new TaskLogger(base as any, 20, 40, undefined, {
      taskId: "log-failure-task",
      attempt: 0,
    });
    const ctx = new TaskContext().accumulate({
      taskId: "log-failure-task",
      attempt: 0,
      stepWriteLock: new Lock(),
      logger: taskLogger,
      resultCache: {},
      pipe: async () => undefined,
      flush: async () => undefined,
      progress: async () => undefined,
      heartbeat: async () => undefined,
    } as any) as TaskContext;

    try {
      const prev = new TaskLogEntryModel({
        ts: new Date("2026-04-05T06:07:08.000Z"),
        level: LogLevel.info,
        msg: "previous-entry",
      });
      const task = buildAtomicTask("reliability-lost");
      task.logTail = [prev];
      const saved = await (engine as any).tasks.create(task);
      const repo = (engine as any).tasks;
      const updateSpy = jest
        .spyOn(repo, "update")
        .mockRejectedValueOnce(new Error("update-down"));
      const ts = new Date("2026-04-05T06:07:09.000Z");

      const [returned, entries] = await (engine as any).appendLog(ctx, saved, [
        [LogLevel.info, "lost-on-persist", { k: 1 }, undefined, ts],
      ]);

      expect(entries).toEqual([]);
      expect(returned.logTail?.map((e: any) => e.msg)).toEqual([
        "previous-entry",
      ]);
      expect(engine.droppedLogs).toBe(1);
      expect(taskLogger.dropped).toBe(1);
      expect(base.error).toHaveBeenCalledWith(
        expect.stringContaining("Failed to persist task logs (1 entries dropped)"),
        expect.any(Error),
        { taskId: saved.id, dropped: 1, totalDropped: 1 }
      );

      updateSpy.mockRestore();
      const secondTs = new Date("2026-04-05T06:07:10.000Z");
      const [updated, persisted] = await (engine as any).appendLog(ctx, saved, [
        [LogLevel.info, "kept-step", undefined, 2, secondTs],
        [LogLevel.warn, "kept-task-level", { m: 1 }, undefined, secondTs],
      ]);
      expect(persisted).toHaveLength(2);
      expect(updated.logTail?.map((e: any) => e.msg)).toEqual([
        "previous-entry",
        "kept-step",
        "kept-task-level",
      ]);
      const keptStep = updated.logTail?.find((e: any) => e.msg === "kept-step");
      expect(keptStep?.step).toBe(2);
      expect(parseTs(keptStep?.ts)).toBe(secondTs.getTime());
      const keptTaskLevel = updated.logTail?.find(
        (e: any) => e.msg === "kept-task-level"
      );
      expect(keptTaskLevel?.step).toBeUndefined();
      expect(parseTs(keptTaskLevel?.ts)).toBe(secondTs.getTime());
    } finally {
      await engine.stop();
      Adapter.unregister(alias);
      Adapter.unregister("ram");
    }
  });

  it("tags sequential composite step logs while task-level engine logs remain step undefined", async () => {
    const alias = `ram-rel-${Date.now()}-${Math.random()}`;
    const adapter = new RamAdapter(undefined, alias);
    const bus = new TaskEventBus();
    const registry = new TaskHandlerRegistry();
    const engine = new TaskEngine(createConfig(adapter, bus, registry));
    await engine.start();

    try {
      const composite = buildComposite([
        { classification: "reliability-seq-step-1", name: "Step 1" },
        { classification: "reliability-seq-step-2", name: "Step 2" },
      ]);
      const { task, tracker } = await engine.push(composite, true);
      await expect(tracker.wait()).resolves.toBeDefined();
      const finished = (await engine.track(task.id)).task;
      expect(finished.status).toBe(TaskStatus.SUCCEEDED);
      const tail = finished.logTail ?? [];

      const byMsg = (msg: string) => tail.find((e) => e.msg === msg);
      expect(byMsg("seq-step1-this")?.step).toBe(0);
      expect(byMsg("seq-step1-ctx")?.step).toBe(0);
      expect(byMsg("seq-step2-this")?.step).toBe(1);
      expect(byMsg("seq-step2-ctx")?.step).toBe(1);
      expect(byMsg("seq-step2-this")?.level).toBe(LogLevel.warn);
      expect(
        byMsg("Composite step 1/2: reliability-seq-step-1")?.step
      ).toBe(0);
      expect(
        byMsg("Composite step 2/2: reliability-seq-step-2")?.step
      ).toBe(1);
      const success = tail.find(
        (e) =>
          typeof e.msg === "string" &&
          e.msg.includes(`task ${task.id} success state`)
      );
      expect(success).toBeDefined();
      expect(success?.step).toBeUndefined();

      const persisted = await collectLogEvents(adapter, task.id);
      expect(
        persisted.find((e) => e.msg === "seq-step1-this")?.step
      ).toBe(0);
      expect(
        persisted.find((e) => e.msg === "seq-step2-this")?.step
      ).toBe(1);
      expect(
        persisted.find(
          (e) =>
            typeof e.msg === "string" &&
            e.msg.includes(`task ${task.id} success state`)
        )?.step
      ).toBeUndefined();
      expect(engine.droppedLogs).toBe(0);
    } finally {
      await engine.stop();
      Adapter.unregister(alias);
      Adapter.unregister("ram");
    }
  });

  it("tags concurrent composite step logs without cross-tagging or dropped entries", async () => {
    const alias = `ram-rel-${Date.now()}-${Math.random()}`;
    const adapter = new RamAdapter(undefined, alias);
    const bus = new TaskEventBus();
    const registry = new TaskHandlerRegistry();
    const engine = new TaskEngine(
      createConfig(adapter, bus, registry, { maxConcurrentCompositeSteps: 2 })
    );
    await engine.start();

    try {
      const lock = `rel-conc-lock-${Date.now()}-${Math.random()}`;
      const composite = buildComposite([
        {
          classification: "reliability-conc-a",
          name: "A",
          allowConcurrent: true,
          lock,
        },
        {
          classification: "reliability-conc-b",
          name: "B",
          allowConcurrent: true,
          lock,
        },
      ]);
      const { task, tracker } = await engine.push(composite, true);
      await expect(tracker.wait()).resolves.toBeDefined();
      const finished = (await engine.track(task.id)).task;
      expect(finished.status).toBe(TaskStatus.SUCCEEDED);
      const tail = finished.logTail ?? [];

      const stepOf = (msg: string) => {
        const matching = tail.filter((e) => e.msg === msg);
        expect(matching.length).toBeGreaterThan(0);
        expect(new Set(matching.map((e) => e.step))).toEqual(new Set([0]));
      };
      stepOf("conc-a-this");
      stepOf("conc-a-ctx");
      const stepOfB = (msg: string) => {
        const matching = tail.filter((e) => e.msg === msg);
        expect(matching.length).toBeGreaterThan(0);
        expect(new Set(matching.map((e) => e.step))).toEqual(new Set([1]));
      };
      stepOfB("conc-b-this");
      stepOfB("conc-b-ctx");
      stepOfB("conc-b-this-late");

      const persisted = await collectLogEvents(adapter, task.id);
      expect(
        persisted
          .filter((e) => e.msg === "conc-a-this")
          .every((e) => e.step === 0)
      ).toBe(true);
      expect(
        persisted
          .filter((e) => e.msg === "conc-b-this-late")
          .every((e) => e.step === 1)
      ).toBe(true);
      expect(engine.droppedLogs).toBe(0);
    } finally {
      await engine.stop();
      Adapter.unregister(alias);
      Adapter.unregister("ram");
    }
  });

  it("persists canFail step retry and catch-hook warnings tagged to the step", async () => {
    const alias = `ram-rel-${Date.now()}-${Math.random()}`;
    const adapter = new RamAdapter(undefined, alias);
    const bus = new TaskEventBus();
    const registry = new TaskHandlerRegistry();
    const engine = new TaskEngine(createConfig(adapter, bus, registry));
    await engine.start();

    try {
      const composite = buildComposite([
        {
          classification: "reliability-canfail",
          name: "CanFail",
          maxAttempts: 2,
          canFail: true,
        },
      ]);
      const { task, tracker } = await engine.push(composite, true);
      await expect(tracker.wait()).resolves.toBeDefined();
      const finished = (await engine.track(task.id)).task;
      expect(finished.status).toBe(TaskStatus.SUCCEEDED);
      expect(finished.stepResults?.[0]?.status).toBe(TaskStatus.FAILED);
      const tail = finished.logTail ?? [];

      const catchWarn = tail.find(
        (e) => e.msg === "composite step catch() hook failed"
      );
      expect(catchWarn).toBeDefined();
      expect(catchWarn?.step).toBe(0);
      expect(catchWarn?.meta?.error).toBeDefined();
      const catchThis = tail.find((e) => e.msg === "canfail-catch-this");
      expect(catchThis).toBeDefined();
      expect(catchThis?.step).toBe(0);
      const catchCtx = tail.find((e) => e.msg === "canfail-catch-ctx");
      expect(catchCtx).toBeDefined();
      expect(catchCtx?.step).toBe(0);
      const retryWarn = tail.find(
        (e) =>
          typeof e.msg === "string" &&
          e.msg.includes("attempt 1/2 failed, retrying")
      );
      expect(retryWarn).toBeDefined();
      expect(retryWarn?.step).toBe(0);
      expect(tail.find((e) => e.msg === "canfail-run-log")?.step).toBe(0);

      const persisted = await collectLogEvents(adapter, task.id);
      const persistedCatch = persisted.find(
        (e) => e.msg === "composite step catch() hook failed"
      );
      expect(persistedCatch).toBeDefined();
      expect(persistedCatch?.step).toBe(0);
      expect(engine.droppedLogs).toBe(0);
    } finally {
      await engine.stop();
      Adapter.unregister(alias);
      Adapter.unregister("ram");
    }
  });
});
