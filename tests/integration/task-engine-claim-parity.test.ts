import { it } from "@decaf-ts/for-testing";
import "../../src/index";
import "../../src/overrides/index";
import { Logging } from "@decaf-ts/logging";
import { Adapter } from "../../src/persistence/Adapter";
import { Context } from "../../src/persistence/Context";
import { Condition, GroupOperator, Operator } from "../../src/query";
import { RamAdapter } from "../../src/ram";
import { TaskEngine } from "../../src/tasks/TaskEngine";
import { TaskEngineConfig } from "../../src/tasks/types";
import { TaskHandlerRegistry } from "../../src/tasks/TaskHandlerRegistry";
import { TaskHandler } from "../../src/tasks/TaskHandler";
import { TaskContext } from "../../src/tasks/TaskContext";
import { task } from "../../src/tasks/decorators";
import { CompositeTaskBuilder } from "../../src/tasks/builder";
import { TaskModel } from "../../src/tasks/models/TaskModel";
import { TaskBackoffModel } from "../../src/tasks/models/TaskBackoffModel";
import { TaskStepSpecModel } from "../../src/tasks/models/TaskStepSpecModel";
import { TaskStepResultModel } from "../../src/tasks/models/TaskStepResultModel";
import {
  BackoffStrategy,
  JitterStrategy,
  TaskStatus,
  TaskType,
} from "../../src/tasks/constants";

jest.setTimeout(30000);

class InspectableTaskEngine<
  A extends Adapter<any, any, any, any>,
> extends TaskEngine<A> {
  public claimBatchWith(ctx: Context<any>) {
    return this.claimBatch(ctx);
  }

  public fragments() {
    return this.getClaimConditionFragments();
  }

  public taskRepo() {
    return this.tasks;
  }
}

const backoff = () =>
  new TaskBackoffModel({
    baseMs: 10,
    maxMs: 20,
    strategy: BackoffStrategy.FIXED,
    jitter: JitterStrategy.NONE,
  });

const makeTask = (overrides: Partial<TaskModel> = {}) =>
  new TaskModel({
    classification:
      overrides.classification ??
      `parity-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    maxAttempts: 1,
    backoff: backoff(),
    ...overrides,
  } as any);

const compositeTask = (
  classification: string,
  steps: TaskStepSpecModel[],
  overrides: Partial<TaskModel> = {}
) =>
  new CompositeTaskBuilder({
    classification,
    atomicity: TaskType.COMPOSITE,
    maxAttempts: overrides.maxAttempts ?? 1,
    backoff: backoff(),
  })
    .setSteps(steps)
    .build();

const makeConfig = <A extends Adapter<any, any, any, any>>(
  adapter: A,
  overrides: Partial<TaskEngineConfig<A>> = {}
): TaskEngineConfig<A> =>
  ({
    adapter,
    workerId: "parity-worker",
    concurrency: 1,
    leaseMs: 10000,
    pollMsIdle: 10,
    pollMsBusy: 2,
    logTailMax: 50,
    streamBufferSize: 5,
    maxLoggingBuffer: 50,
    loggingBufferTruncation: 5,
    gracefulShutdownMsTimeout: 1000,
    ...overrides,
  }) as TaskEngineConfig<A>;

const makeEngine = <A extends Adapter<any, any, any, any>>(
  adapter: A,
  overrides: Partial<TaskEngineConfig<A>> = {},
  registry: TaskHandlerRegistry = new TaskHandlerRegistry()
) =>
  new InspectableTaskEngine<A>(
    makeConfig(adapter, { ...overrides, registry })
  );

const makeContext = () =>
  TaskEngine.createTaskContext().accumulate({
    logger: Logging.get(),
  }) as TaskContext;

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

const waitFor = async (
  predicate: () => Promise<boolean>,
  timeout = 15000,
  interval = 15
) => {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await sleep(interval);
  }
  throw new Error(`condition not met within ${timeout}ms`);
};

type CollectedCondition = {
  operators: string[];
  entries: { attr: string; operator: string; value?: any }[];
};

const collectCondition = (
  condition: any,
  out: CollectedCondition = { operators: [], entries: [] }
): CollectedCondition => {
  if (!condition) return out;
  const operator = String((condition as any).operator);
  const attr = (condition as any).attr1;
  const comparison = (condition as any).comparison;
  out.operators.push(operator);
  if (typeof attr === "string") {
    out.entries.push({
      attr,
      operator,
      value: comparison instanceof Condition ? "<condition>" : comparison,
    });
  } else if (attr instanceof Condition) {
    collectCondition(attr, out);
  }
  if (comparison instanceof Condition) collectCondition(comparison, out);
  return out;
};

const statusOf = (collected: CollectedCondition) =>
  collected.entries.find(
    (entry) =>
      entry.attr === "status" &&
      entry.operator === (Operator.EQUAL as string)
  )?.value;

const rangeOf = (collected: CollectedCondition) =>
  collected.entries.find(
    (entry) =>
      entry.attr !== "status" &&
      entry.operator === (Operator.SMALLER_EQ as string)
  );

const stepRuns: Record<string, number> = {};
let stepARuns = 0;
let stepBRuns = 0;

@task("parity-step-a")
class ParityStepA extends TaskHandler<any, string> {
  async run(_: any, ctx: TaskContext) {
    stepARuns += 1;
    stepRuns[`${ctx.taskId}:a`] = (stepRuns[`${ctx.taskId}:a`] ?? 0) + 1;
    return "a";
  }
}

@task("parity-step-b")
class ParityStepB extends TaskHandler<any, string> {
  async run(_: any, ctx: TaskContext) {
    stepBRuns += 1;
    stepRuns[`${ctx.taskId}:b`] = (stepRuns[`${ctx.taskId}:b`] ?? 0) + 1;
    return "b";
  }
}

expect([ParityStepA, ParityStepB]).toBeDefined();

describe("TaskEngine per-branch claim queries and ordering parity", () => {
  it("issues four per-branch selectors without OR/NOT, bounded and reusing cached fragments", async () => {
    const adapter = new RamAdapter(undefined, "parity-ram-queries");
    const engine = makeEngine(adapter, { concurrency: 2 });
    const repo = engine.taskRepo();
    await engine.push(makeTask({ classification: "query-pending-1" }));

    const originalSelect = repo.select.bind(repo);
    const whereCalls: any[] = [];
    const limits: number[] = [];
    const selectSpy = jest
      .spyOn(repo, "select")
      .mockImplementation((...args: any[]) => {
        const stmt = (originalSelect as any)(...args);
        let capturedWhere: any;
        const originalWhere = stmt.where.bind(stmt);
        const originalLimit = stmt.limit.bind(stmt);
        const originalExecute = stmt.execute.bind(stmt);
        jest.spyOn(stmt, "where").mockImplementation((condition: any) => {
          capturedWhere = condition;
          return originalWhere(condition);
        });
        jest.spyOn(stmt, "limit").mockImplementation((limit: number) => {
          limits.push(limit);
          return originalLimit(limit);
        });
        jest.spyOn(stmt, "execute").mockImplementation((...execArgs: any[]) => {
          whereCalls.push(capturedWhere);
          return originalExecute(...execArgs);
        });
        return stmt;
      });

    try {
      const fragmentsFirst = engine.fragments();
      const claimedFirst = await engine.claimBatchWith(makeContext());
      expect(claimedFirst).toHaveLength(1);
      expect(whereCalls).toHaveLength(4);
      expect(limits).toEqual([20, 20, 20, 20]);
      const firstTick = whereCalls.slice(0, 4);

      await engine.push(makeTask({ classification: "query-pending-2" }));
      const fragmentsSecond = engine.fragments();
      expect(fragmentsSecond).toBe(fragmentsFirst);
      const claimedSecond = await engine.claimBatchWith(makeContext());
      expect(claimedSecond).toHaveLength(1);
      expect(whereCalls).toHaveLength(8);
      const secondTick = whereCalls.slice(4, 8);

      expect(firstTick[0]).toBe(fragmentsFirst.pending);
      expect(secondTick[0]).toBe(fragmentsFirst.pending);
      expect((firstTick[1] as any).attr1).toBe(fragmentsFirst.waitingRetry);
      expect((secondTick[1] as any).attr1).toBe(fragmentsFirst.waitingRetry);
      expect((firstTick[2] as any).attr1).toBe(fragmentsFirst.leaseExpired);
      expect((secondTick[2] as any).attr1).toBe(fragmentsFirst.leaseExpired);
      expect((firstTick[3] as any).attr1).toBe(fragmentsFirst.scheduled);
      expect(secondTick[3].attr1).toBe(fragmentsFirst.scheduled);

      const expectedStatuses = [
        TaskStatus.PENDING,
        TaskStatus.WAITING_RETRY,
        TaskStatus.RUNNING,
        TaskStatus.SCHEDULED,
      ];
      const expectedRanges = [undefined, "nextRunAt", "leaseExpiry", "scheduledTo"];
      const forbidden = new Set<string>([
        GroupOperator.OR,
        Operator.NOT,
        "$or",
        "$nor",
      ]);
      for (const [index, condition] of firstTick.entries()) {
        const collected = collectCondition(condition);
        expect(collected.operators.some((op) => forbidden.has(op))).toBe(false);
        expect(statusOf(collected)).toBe(expectedStatuses[index]);
        const range = rangeOf(collected);
        if (expectedRanges[index]) {
          expect(range?.attr).toBe(expectedRanges[index]);
          expect(range?.value).toBeInstanceOf(Date);
        } else {
          expect(range).toBeUndefined();
        }
      }

      const retryRangeFirst = rangeOf(collectCondition(firstTick[1]))?.value;
      const retryRangeSecond = rangeOf(collectCondition(secondTick[1]))?.value;
      expect(retryRangeSecond.getTime()).toBeGreaterThanOrEqual(
        retryRangeFirst.getTime()
      );
    } finally {
      selectSpy.mockRestore();
    }
  });

  it("merges branches deterministically in PENDING, WAITING_RETRY, RUNNING, SCHEDULED order", async () => {
    const adapter = new RamAdapter(undefined, "parity-ram-branch-order");
    const engine = makeEngine(adapter, { concurrency: 4 });
    const repo = engine.taskRepo();
    const now = Date.now();
    const scheduled = await repo.create(
      makeTask({
        classification: "branch-scheduled",
        status: TaskStatus.SCHEDULED,
        scheduledTo: new Date(now - 1000),
      })
    );
    const running = await repo.create(
      makeTask({
        classification: "branch-running",
        status: TaskStatus.RUNNING,
        leaseOwner: "dead",
        leaseExpiry: new Date(now - 1000),
      })
    );
    const waiting = await repo.create(
      makeTask({
        classification: "branch-waiting",
        status: TaskStatus.WAITING_RETRY,
        nextRunAt: new Date(now - 1000),
      })
    );
    const pending = await repo.create(
      makeTask({ classification: "branch-pending", status: TaskStatus.PENDING })
    );

    const claimed = await engine.claimBatchWith(makeContext());
    expect(claimed.map((t) => t.id)).toEqual([
      pending.id,
      waiting.id,
      running.id,
      scheduled.id,
    ]);
    expect(claimed.every((t) => t.status === TaskStatus.RUNNING)).toBe(true);
  });

  it("never claims more than configured concurrency", async () => {
    const adapter = new RamAdapter(undefined, "parity-ram-cap");
    const engine = makeEngine(adapter, { concurrency: 2 });
    const repo = engine.taskRepo();
    const created = [];
    for (let i = 0; i < 5; i += 1) {
      created.push(
        await repo.create(makeTask({ classification: `cap-task-${i}` }))
      );
    }
    const claimed = await engine.claimBatchWith(makeContext());
    expect(claimed).toHaveLength(2);
    const remaining = await repo.select().execute();
    const pending = remaining.filter((t) => t.status === TaskStatus.PENDING);
    expect(pending).toHaveLength(3);
  });

  it("enforces shared task locks, task-vs-composite-step locks and serial locked claim order", async () => {
    const adapter = new RamAdapter(undefined, "parity-ram-locks");
    const engine = makeEngine(adapter, { concurrency: 4 });
    const repo = engine.taskRepo();
    const now = Date.now();

    const sharedA = await repo.create(
      makeTask({ classification: "shared-lock-a", lock: "shared-lock" })
    );
    const sharedB = await repo.create(
      makeTask({ classification: "shared-lock-b", lock: "shared-lock" })
    );
    const claimedShared = await engine.claimBatchWith(makeContext());
    expect(claimedShared.map((t) => t.id)).toEqual([sharedA.id]);
    expect((await repo.read(sharedB.id)).status).toBe(TaskStatus.PENDING);

    const adapter2 = new RamAdapter(undefined, "parity-ram-locks-order");
    const engine2 = makeEngine(adapter2, { concurrency: 4 });
    const repo2 = engine2.taskRepo();
    const updateOrder: string[] = [];
    const originalUpdate = adapter2.update.bind(adapter2);
    const updateSpy = jest
      .spyOn(adapter2, "update")
      .mockImplementation((clazz: any, id: any, model: any, ...args: any[]) => {
        if (clazz === TaskModel) updateOrder.push(String(id));
        return originalUpdate(clazz, id, model, ...args);
      });
    try {
      const taskX = await repo2.create(
        makeTask({ classification: "task-lock-x", lock: "resource-x" })
      );
      const compositeX = await repo2.create(
        compositeTask("composite-lock-x", [
          new TaskStepSpecModel({
            classification: "parity-step-a",
            input: {},
            lock: "resource-x",
          }),
        ])
      );
      const compositeY = await repo2.create(
        compositeTask("composite-lock-y", [
          new TaskStepSpecModel({
            classification: "parity-step-a",
            input: {},
            lock: "resource-y",
          }),
        ])
      );
      const taskY = await repo2.create(
        makeTask({ classification: "task-lock-y", lock: "resource-y" })
      );

      const claimed = await engine2.claimBatchWith(makeContext());
      expect(claimed.map((t) => t.id)).toEqual([taskX.id, compositeY.id]);
      expect((await repo2.read(compositeX.id)).status).toBe(TaskStatus.PENDING);
      expect((await repo2.read(taskY.id)).status).toBe(TaskStatus.PENDING);
      expect(updateOrder).toEqual([taskX.id, compositeY.id]);

      const lockedA = await repo2.create(
        makeTask({ classification: "serial-lock-a", lock: "serial-a" })
      );
      const lockedB = await repo2.create(
        makeTask({ classification: "serial-lock-b", lock: "serial-b" })
      );
      updateOrder.length = 0;
      const claimedSerial = await engine2.claimBatchWith(makeContext());
      expect(claimedSerial.map((t) => t.id)).toEqual([lockedA.id, lockedB.id]);
      expect(updateOrder).toEqual([lockedA.id, lockedB.id]);
    } finally {
      updateSpy.mockRestore();
    }
    void now;
  });

  it("honors task-id and <taskId>:<stepRef> dependencies", async () => {
    const adapter = new RamAdapter(undefined, "parity-ram-deps");
    const engine = makeEngine(adapter, { concurrency: 4 });
    const repo = engine.taskRepo();

    const gate = await repo.create(makeTask({ classification: "dep-gate-task" }));
    const dependent = await repo.create(
      makeTask({
        classification: "dep-dependent-task",
        dependencies: [gate.id],
      })
    );
    const firstClaim = await engine.claimBatchWith(makeContext());
    expect(firstClaim.map((t) => t.id)).toEqual([gate.id]);
    expect((await repo.read(dependent.id)).status).toBe(TaskStatus.PENDING);

    const claimedGate = await repo.read(gate.id);
    claimedGate.status = TaskStatus.SUCCEEDED;
    await repo.update(claimedGate);
    const secondClaim = await engine.claimBatchWith(makeContext());
    expect(secondClaim.map((t) => t.id)).toEqual([dependent.id]);

    const depStep = await repo.create(
      makeTask({
        classification: "dep-step-source",
        atomicity: TaskType.COMPOSITE,
        status: TaskStatus.FAILED,
        steps: [
          new TaskStepSpecModel({
            classification: "parity-step-a",
            name: "seed",
            input: {},
          }),
        ],
        stepResults: [
          new TaskStepResultModel({
            status: TaskStatus.SUCCEEDED,
            output: "seeded",
          }),
        ],
      })
    );
    const byName = await repo.create(
      makeTask({
        classification: "dep-step-name",
        dependencies: [`${depStep.id}:seed`],
      })
    );
    const byIndex = await repo.create(
      makeTask({
        classification: "dep-step-index",
        dependencies: [`${depStep.id}:0`],
      })
    );
    const missingStep = await repo.create(
      makeTask({
        classification: "dep-step-missing",
        dependencies: [`${depStep.id}:missing`],
      })
    );
    const missingResult = await repo.create(
      makeTask({
        classification: "dep-step-result-missing",
        dependencies: [`${depStep.id}:1`],
      })
    );

    const stepClaim = await engine.claimBatchWith(makeContext());
    expect(stepClaim.map((t) => t.id).sort()).toEqual(
      [byName.id, byIndex.id].sort()
    );
    expect((await repo.read(missingStep.id)).status).toBe(TaskStatus.PENDING);
    expect((await repo.read(missingResult.id)).status).toBe(TaskStatus.PENDING);
  });

  it("reschedules a composite step whose dependency is pending and resumes once satisfied", async () => {
    const adapter = new RamAdapter(undefined, "parity-ram-step-deps");
    const registry = new TaskHandlerRegistry();
    const engine = makeEngine(
      adapter,
      { concurrency: 1, pollMsIdle: 15, pollMsBusy: 5, leaseMs: 2000 },
      registry
    );
    const repo = engine.taskRepo();
    const gate = await repo.create(
      makeTask({
        classification: "composite-dep-gate",
        status: TaskStatus.WAITING_RETRY,
        nextRunAt: new Date(Date.now() + 600000),
      })
    );
    stepARuns = 0;
    stepBRuns = 0;

    const composite = compositeTask("composite-step-dependency", [
      new TaskStepSpecModel({
        classification: "parity-step-a",
        input: {},
      }),
      new TaskStepSpecModel({
        classification: "parity-step-b",
        input: {},
        dependsOn: [gate.id],
      }),
    ]);
    const created = await repo.create(composite);

    try {
      await engine.start();
      await waitFor(async () => {
        const current = await repo.read(created.id);
        return current.status === TaskStatus.SCHEDULED;
      });
      const waiting = await repo.read(created.id);
      expect(waiting.status).toBe(TaskStatus.SCHEDULED);
      expect(waiting.scheduledTo).toBeInstanceOf(Date);
      expect(stepARuns).toBe(1);
      expect(stepBRuns).toBe(0);

      const gateModel = await repo.read(gate.id);
      gateModel.status = TaskStatus.SUCCEEDED;
      gateModel.nextRunAt = undefined as any;
      await repo.update(gateModel);

      await waitFor(async () => {
        const current = await repo.read(created.id);
        return [TaskStatus.SUCCEEDED, TaskStatus.FAILED].includes(current.status);
      });
      const finished = await repo.read(created.id);
      expect(finished.status).toBe(TaskStatus.SUCCEEDED);
      expect(finished.stepResults?.map((r) => r.output)).toEqual(["a", "b"]);
      expect(stepARuns).toBe(1);
      expect(stepBRuns).toBe(1);
    } finally {
      await engine.stop();
    }
  });
});
