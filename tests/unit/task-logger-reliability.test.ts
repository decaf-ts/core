import { it } from "@decaf-ts/for-testing";
import {
  LogLevel,
  Logging,
  LoggingConfig,
  LogMeta,
  Logger,
} from "@decaf-ts/logging";
import { TaskLogger } from "../../src/tasks/logging";
import {
  currentTaskLogContext,
  runWithTaskLogContext,
} from "../../src/tasks/ambient";
import { TaskContext } from "../../src/tasks/TaskContext";
import { TaskHandler } from "../../src/tasks/TaskHandler";
import { Lock } from "@decaf-ts/transactional-decorators";

class FakeLogger implements Logger {
  root: string[] = ["fake"];
  benchmark = jest.fn();
  action = jest.fn();
  fatal = jest.fn();
  critical = jest.fn();
  silly = jest.fn();
  trace = jest.fn();
  verbose = jest.fn();
  info = jest.fn();
  error = jest.fn();
  debug = jest.fn();
  warn = jest.fn();
  setConfig = jest.fn();
  forCalls: any[][] = [];
  clearCalls = 0;

  for(...args: any[]): this {
    this.forCalls.push(args);
    const child = new FakeLogger();
    child.root = [...this.root];
    return child as unknown as this;
  }

  clear(): this {
    this.clearCalls += 1;
    const child = new FakeLogger();
    child.root = [...this.root];
    child.clearCalls = this.clearCalls;
    return child as unknown as this;
  }
}

describe("TaskLogger reliability", () => {
  it("forwards exact argument shapes to the wrapped logger unchanged", () => {
    const base = new FakeLogger();
    const logger = new TaskLogger(base);

    const err = new Error("boom");
    const meta = { user: true } as LogMeta;
    logger.info("plain", meta);
    logger.error("failed", err, meta);
    logger.verbose("v", 3, meta);
    logger.silly("s", 2);

    expect(base.info).toHaveBeenCalledWith("plain", meta);
    expect(base.error).toHaveBeenCalledWith("failed", err, meta);
    expect(base.verbose).toHaveBeenCalledWith("v", 3, meta);
    expect(base.silly).toHaveBeenCalledWith("s", 2);
  });

  it("captures timestamps at log time, not at flush time", () => {
    jest.useFakeTimers();
    try {
      const base = new FakeLogger();
      const logger = new TaskLogger(base);

      jest.setSystemTime(new Date("2026-03-04T05:06:07.000Z"));
      logger.info("at-call-time");
      jest.setSystemTime(new Date("2026-03-04T06:00:00.000Z"));

      const flushed = logger.flush() as any[];
      expect(flushed).toHaveLength(1);
      expect(flushed[0][4]).toEqual(new Date("2026-03-04T05:06:07.000Z"));
    } finally {
      jest.useRealTimers();
    }
  });

  it("captures error/fatal/critical losslessly, preserving user meta and serialized error", () => {
    const base = new FakeLogger();
    const logger = new TaskLogger(base);
    const makeErr = () =>
      Object.assign(new TypeError("kaput"), { code: "E_KAPUT" });

    logger.error("failed", makeErr(), { attempt: 2 });
    logger.fatal(makeErr(), { fatalExtra: true });
    logger.critical("critical", makeErr(), { criticalExtra: "yes" });

    const flushed = logger.flush() as any[];
    expect(flushed).toHaveLength(3);
    expect(flushed[0][0]).toBe(LogLevel.error);
    expect(flushed[0][1]).toBe("failed");
    expect(flushed[0][2]).toEqual({
      attempt: 2,
      error: {
        name: "TypeError",
        message: "kaput",
        stack: expect.any(String),
        code: "E_KAPUT",
      },
    });
    expect(flushed[1][0]).toBe(LogLevel.fatal);
    expect(flushed[1][1]).toBe("kaput");
    expect(flushed[1][2]).toEqual({
      fatalExtra: true,
      error: {
        name: "TypeError",
        message: "kaput",
        stack: expect.any(String),
        code: "E_KAPUT",
      },
    });
    expect(flushed[2][0]).toBe(LogLevel.critical);
    expect(flushed[2][2]).toEqual({
      criticalExtra: "yes",
      error: {
        name: "TypeError",
        message: "kaput",
        stack: expect.any(String),
        code: "E_KAPUT",
      },
    });
  });

  it("captures verbose/silly explicit numeric verbosity alongside user meta", () => {
    const base = new FakeLogger();
    const logger = new TaskLogger(base);

    logger.verbose("verbose-number", 3, { extra: 1 });
    logger.verbose("verbose-meta", { extra: 2 });
    logger.silly("silly-number", 4, { extra: 3 });
    logger.silly("silly-meta", { extra: 4 });

    const flushed = logger.flush() as any[];
    expect(flushed[0]).toEqual([
      LogLevel.verbose,
      "verbose-number",
      { extra: 1, verbosity: 3 },
      undefined,
      expect.any(Date),
    ]);
    expect(flushed[1][2]).toEqual({ extra: 2 });
    expect(flushed[2][2]).toEqual({ extra: 3, verbosity: 4 });
    expect(flushed[3][2]).toEqual({ extra: 4 });
  });

  it("truncates to the retained keep count, tracks dropped, and warns once per flush cycle", () => {
    const base = new FakeLogger();
    const logger = new TaskLogger(base, 3, 5);

    for (let i = 0; i < 6; i += 1) {
      logger.info(`entry-${i}`);
    }

    expect(logger.dropped).toBe(3);
    const flushed = logger.flush() as any[];
    expect(flushed.map((e) => e[1])).toEqual(["entry-3", "entry-4", "entry-5"]);
    expect(base.warn).toHaveBeenCalledTimes(1);
    expect(base.warn).toHaveBeenCalledWith(
      expect.stringContaining("dropped 3 entries"),
      { dropped: 3, totalDropped: 3 }
    );

    logger.info("after-flush");
    logger.flush();
    expect(base.warn).toHaveBeenCalledTimes(1);

    for (let i = 0; i < 6; i += 1) {
      logger.push(LogLevel.info, `push-${i}`);
    }
    expect(logger.dropped).toBe(6);
    logger.flush();
    expect(base.warn).toHaveBeenCalledTimes(2);
    expect(base.warn).toHaveBeenLastCalledWith(
      expect.stringContaining("dropped 3 entries"),
      { dropped: 3, totalDropped: 6 }
    );
  });

  it("reports pipe failures through the wrapped logger and counts dropped entries", async () => {
    const base = new FakeLogger();
    const failure = new Error("pipe-down");
    const pipe = jest.fn(async () => {
      throw failure;
    });
    const logger = new TaskLogger(base, 10, 20, pipe);
    logger.info("one");
    logger.warn("two");

    const result = await logger.flush();

    expect(result).toBeUndefined();
    expect(logger.dropped).toBe(2);
    expect(base.error).toHaveBeenCalledWith(
      expect.stringContaining("Failed to pipe task logs (2 entries dropped)"),
      failure,
      { dropped: 2, totalDropped: 2 }
    );

    logger.info("three");
    logger.flush();
    expect(base.warn).not.toHaveBeenCalledWith(
      expect.stringContaining("Task log buffer truncated"),
      expect.anything()
    );
    expect(logger.dropped).toBe(2);
  });

  it("reportFailure increments dropped without re-buffering and reports through the wrapped logger", () => {
    const base = new FakeLogger();
    const logger = new TaskLogger(base, 10, 20);

    logger.reportFailure(new Error("persist-failed"), 4, { taskId: "t-1" });

    expect(logger.dropped).toBe(4);
    expect(base.error).toHaveBeenCalledWith(
      expect.stringContaining("Failed to persist task logs (4 entries dropped)"),
      expect.any(Error),
      { taskId: "t-1", dropped: 4, totalDropped: 4 }
    );
    expect(logger.flush()).toEqual([]);
  });

  it("serializes piped flushes through the shared queue", async () => {
    const base = new FakeLogger();
    const order: string[] = [];
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const firstPipe = jest.fn(async () => {
      order.push("first-start");
      await firstGate;
      order.push("first-end");
    });
    const secondPipe = jest.fn(async () => {
      order.push("second");
    });
    const logger = new TaskLogger(base, 100, 100, firstPipe);
    const view = logger.forStep(1);

    logger.info("a");
    view.info("b");
    const first = logger.flush(firstPipe);
    logger.info("c");
    const second = logger.flush(secondPipe);

    await Promise.resolve();
    expect(order).toEqual(["first-start"]);
    releaseFirst();
    await Promise.all([first, second]);
    expect(order).toEqual(["first-start", "first-end", "second"]);
  });

  it("creates non-mutating for/forStep/clear views sharing one buffer state", () => {
    const base = new FakeLogger();
    const logger = new TaskLogger(base, 50, 100, undefined, {
      taskId: "task-1",
      attempt: 2,
    });
    const stepView = logger.forStep(1);
    const nestedStep = stepView.for("nested").forStep(0);
    const boundView = stepView.for("bound");
    const cleared = logger.clear();

    expect(stepView).not.toBe(logger);
    expect(stepView.step).toBe(1);
    expect(logger.step).toBeUndefined();
    expect(stepView.taskId).toBe("task-1");
    expect(stepView.attempt).toBe(2);
    expect(stepView.correlationId).toBe("task-1|attempt:2|step:1");
    expect(logger.correlationId).toBe("task-1|attempt:2");

    logger.info("parent-log");
    stepView.info("step-log");
    nestedStep.warn("nested-log");
    boundView.debug("bound-log");

    const drained = logger.flush() as any[];
    expect(drained.map((e) => [e[1], e[3]])).toEqual([
      ["parent-log", undefined],
      ["step-log", 1],
      ["nested-log", 0],
      ["bound-log", 1],
    ]);
    expect(stepView.flush()).toEqual([]);
    expect(logger.step).toBeUndefined();

    expect(cleared).not.toBe(logger);
    expect(cleared).toBeInstanceOf(TaskLogger);
    expect(base.clearCalls).toBe(0);
    expect(base.forCalls.length).toBeGreaterThan(0);
    logger.info("parent-still-uses-base");
    expect(base.info).toHaveBeenCalledWith("parent-still-uses-base");
    expect(logger.step).toBeUndefined();
  });

  it("exposes TaskLogger identity fields and correlation id precedence", () => {
    const base = new FakeLogger();
    const logger = new TaskLogger(base, 10, 20, undefined, {
      taskId: "task-9",
      attempt: 0,
      step: 3,
    });
    expect(logger.taskId).toBe("task-9");
    expect(logger.attempt).toBe(0);
    expect(logger.step).toBe(3);
    expect(logger.correlationId).toBe("task-9|attempt:0|step:3");

    const explicit = new TaskLogger(base, 10, 20, undefined, {
      taskId: "task-9",
      attempt: 0,
      step: 3,
      correlationId: "custom-corr",
    });
    expect(explicit.correlationId).toBe("custom-corr");

    const unbound = new TaskLogger(base);
    expect(unbound.correlationId).toBeUndefined();
    expect(unbound.dropped).toBe(0);
  });

  it("exposes task logger fields through TaskContext and step views", () => {
    const base = new FakeLogger();
    const logger = new TaskLogger(base, 20, 40, undefined, {
      taskId: "ctx-task",
      attempt: 2,
    });
    const ctx = new TaskContext().accumulate({
      taskId: "ctx-task",
      attempt: 2,
      logger,
      stepWriteLock: new Lock(),
    } as any) as TaskContext;

    expect(ctx.taskId).toBe("ctx-task");
    expect(ctx.attempt).toBe(2);
    expect(ctx.step).toBeUndefined();
    expect(ctx.logger.taskId).toBe("ctx-task");
    expect(ctx.logger.attempt).toBe(2);
    expect(ctx.logger.correlationId).toBe("ctx-task|attempt:2");

    const stepCtx = TaskContext.forStep(ctx, 4);
    expect(stepCtx.step).toBe(4);
    expect(ctx.step).toBeUndefined();
    expect(stepCtx.logger.step).toBe(4);
    expect(stepCtx.logger.correlationId).toBe("ctx-task|attempt:2|step:4");
  });
});

describe("ambient task log context", () => {
  it("propagates across async boundaries and isolates nested contexts", async () => {
    const outer = new TaskLogger(new FakeLogger(), 10, 20, undefined, {
      taskId: "outer",
    });
    const inner = new TaskLogger(new FakeLogger(), 10, 20, undefined, {
      taskId: "inner",
    });

    expect(currentTaskLogContext()).toBeUndefined();
    await runWithTaskLogContext({ logger: outer }, async () => {
      expect(currentTaskLogContext()?.logger).toBe(outer);
      await Promise.resolve();
      expect(currentTaskLogContext()?.logger).toBe(outer);

      await runWithTaskLogContext({ logger: inner }, async () => {
        await new Promise((resolve) => setTimeout(resolve, 1));
        expect(currentTaskLogContext()?.logger).toBe(inner);
      });
      expect(currentTaskLogContext()?.logger).toBe(outer);
    });
    expect(currentTaskLogContext()).toBeUndefined();
  });

  it("TaskHandler.log resolves to the ambient logger when active and falls back otherwise", () => {
    class AmbientHandler extends TaskHandler<void, void> {
      readLog(): Logger {
        return this.log;
      }
      async run(): Promise<void> {
        return undefined;
      }
    }
    const handler = new AmbientHandler();
    const ambientLogger = new TaskLogger(new FakeLogger(), 10, 20, undefined, {
      taskId: "ambient-task",
    });
    const inAmbient = runWithTaskLogContext({ logger: ambientLogger }, () =>
      handler.readLog()
    );
    expect(inAmbient.taskId).toBe("ambient-task");

    const fallback = handler.readLog();
    expect(fallback).not.toBe(inAmbient);
    expect(fallback.root).toBeDefined();
  });
});
