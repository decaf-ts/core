import { it } from "@decaf-ts/for-testing";
import "../../src/index";
import "../../src/overrides/index";
import { ConflictError } from "@decaf-ts/db-decorators";
import { formatDate } from "@decaf-ts/decorator-validation";
import { Logging } from "@decaf-ts/logging";
import { Adapter } from "../../src/persistence/Adapter";
import { Context } from "../../src/persistence/Context";
import {
  CONDITIONAL_UPDATE_GUARD,
  type ConditionalUpdateGuard,
} from "../../src/persistence/constants";
import { RamAdapter } from "../../src/ram";
import { FilesystemAdapter } from "../../src/fs";
import { Repo } from "../../src/repository";
import { TaskEngine } from "../../src/tasks/TaskEngine";
import { TaskEngineConfig } from "../../src/tasks/types";
import { TaskHandlerRegistry } from "../../src/tasks/TaskHandlerRegistry";
import { TaskHandler } from "../../src/tasks/TaskHandler";
import { TaskContext } from "../../src/tasks/TaskContext";
import { task } from "../../src/tasks/decorators";
import { TaskModel } from "../../src/tasks/models/TaskModel";
import { TaskBackoffModel } from "../../src/tasks/models/TaskBackoffModel";
import {
  BackoffStrategy,
  JitterStrategy,
  TaskStatus,
} from "../../src/tasks/constants";
import { createTempFs, TempFsHandle } from "../unit/fs/tempFs";

jest.setTimeout(30000);

class InspectableTaskEngine<
  A extends Adapter<any, any, any, any>,
> extends TaskEngine<A> {
  public claimBatchWith(ctx: Context<any>) {
    return this.claimBatch(ctx);
  }

  public tryClaimWith(task: TaskModel, ctx: Context<any>, atomic?: boolean) {
    return this.tryClaim(task, ctx, atomic);
  }

  public guardFor(task: TaskModel) {
    return this.buildClaimGuard(task);
  }

  public supportsAtomic() {
    return this.supportsAtomicClaims();
  }

  public isClaimableNow(task: TaskModel, now?: number) {
    return this.isClaimable(task, now);
  }

  public taskRepo() {
    return this.tasks;
  }
}

class SerialRamAdapter extends RamAdapter {
  override supportsConditionalUpdate(): boolean {
    return false;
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
      `claim-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    maxAttempts: 1,
    backoff: backoff(),
    ...overrides,
  } as any);

const makeConfig = <A extends Adapter<any, any, any, any>>(
  adapter: A,
  overrides: Partial<TaskEngineConfig<A>> = {}
): TaskEngineConfig<A> =>
  ({
    adapter,
    workerId: "claim-worker",
    concurrency: 1,
    leaseMs: 10000,
    pollMsIdle: 10,
    pollMsBusy: 2,
    logTailMax: 50,
    streamBufferSize: 5,
    maxLoggingBuffer: 50,
    loggingBufferTruncation: 5,
    gracefulShutdownMsTimeout: 500,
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

const guardedContext = (guard: ConditionalUpdateGuard) =>
  new Context<any>().accumulate({
    logger: Logging.get(),
    [CONDITIONAL_UPDATE_GUARD]: guard,
  } as any);

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

const waitFor = async (
  predicate: () => Promise<boolean>,
  timeout = 10000,
  interval = 10
) => {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await sleep(interval);
  }
  throw new Error(`condition not met within ${timeout}ms`);
};

const engineRuns: Record<string, number> = {};

@task("claim-once-task")
class ClaimOnceTask extends TaskHandler<any, string> {
  async run(_: any, ctx: TaskContext) {
    engineRuns[ctx.taskId] = (engineRuns[ctx.taskId] ?? 0) + 1;
    await sleep(30);
    return "done";
  }
}

let heartbeatResolve!: () => void;
let heartbeatStarted!: () => void;
let releaseHeartbeat!: () => void;
const heartbeatSeen = new Promise<void>((resolve) => {
  heartbeatResolve = resolve;
});
const heartbeatEntered = new Promise<void>((resolve) => {
  heartbeatStarted = resolve;
});
const heartbeatRelease: Promise<void> = new Promise<void>((resolve) => {
  releaseHeartbeat = resolve;
});

@task("claim-heartbeat-task")
class ClaimHeartbeatTask extends TaskHandler<any, string> {
  async run(_: any, ctx: TaskContext) {
    engineRuns[ctx.taskId] = (engineRuns[ctx.taskId] ?? 0) + 1;
    heartbeatStarted();
    await sleep(100);
    await ctx.heartbeat();
    heartbeatResolve();
    await heartbeatRelease;
    return "heartbeat-ok";
  }
}

expect([ClaimOnceTask, ClaimHeartbeatTask]).toBeDefined();

const guardedUpdateCheck = async (
  adapter: Adapter<any, any, any, any>,
  repo: Repo<TaskModel>
) => {
  const engine = makeEngine(adapter);
  const original = await repo.create(
    makeTask({ classification: "guarded-update-target" })
  );
  const source = await repo.read(original.id);
  const guard = engine.guardFor(source);

  const winnerA = new TaskModel({
    ...source,
    status: TaskStatus.RUNNING,
    leaseOwner: "winner-a",
    leaseExpiry: new Date(Date.now() + 5000),
  });
  const winnerB = new TaskModel({
    ...source,
    status: TaskStatus.RUNNING,
    leaseOwner: "winner-b",
    leaseExpiry: new Date(Date.now() + 5000),
  });

  const settled = await Promise.allSettled([
    repo.update(winnerA, guardedContext(guard) as any),
    repo.update(winnerB, guardedContext(guard) as any),
  ]);
  const fulfilled = settled.filter((r) => r.status === "fulfilled");
  const rejected = settled.filter(
    (r): r is PromiseRejectedResult => r.status === "rejected"
  );
  expect(fulfilled).toHaveLength(1);
  expect(rejected).toHaveLength(1);
  expect(rejected[0].reason).toBeInstanceOf(ConflictError);

  const stored = await repo.read(original.id);
  const expectedOwner =
    fulfilled[0].status === "fulfilled" ? fulfilled[0].value.leaseOwner : null;
  expect(expectedOwner).toMatch(/^winner-[ab]$/);
  expect(stored.status).toBe(TaskStatus.RUNNING);
  expect(stored.leaseOwner).toBe(expectedOwner);
};

describe("TaskEngine claim concurrency and leases", () => {
  it("claims a single runnable task exactly once across concurrent engines (RAM)", async () => {
    const adapter = new RamAdapter(undefined, "claim-ram-shared");
    const repo = new (adapter.repository())(adapter, TaskModel, true) as Repo<TaskModel>;
    const engineA = makeEngine(adapter, { workerId: "worker-a" });
    const engineB = makeEngine(adapter, { workerId: "worker-b" });
    const created = await repo.create(makeTask({ classification: "race-target" }));
    const source = await repo.read(created.id);

    const [claimedA, claimedB] = await Promise.all([
      engineA.claimBatchWith(makeContext()),
      engineB.claimBatchWith(makeContext()),
    ]);

    const all = [...claimedA, ...claimedB];
    expect(all).toHaveLength(1);
    expect([claimedA.length, claimedB.length].sort()).toEqual([0, 1]);
    const winner = claimedA.length ? engineA : engineB;
    const stored = await repo.read(created.id);
    expect(stored.status).toBe(TaskStatus.RUNNING);
    expect(stored.leaseOwner).toBe((winner as any).config.workerId);
    expect(stored.attempt).toBe(source.attempt);
    expect(engineA.isClaimableNow({ ...source, status: TaskStatus.PENDING }, Date.now())).toBe(true);

    // loser cannot overwrite the winner using the stale pre-claim snapshot
    const loserModel = new TaskModel({
      ...source,
      status: TaskStatus.RUNNING,
      leaseOwner: "stale-loser",
      leaseExpiry: new Date(Date.now() + 5000),
    });
    await expect(
      repo.update(
        loserModel,
        guardedContext(engineB.guardFor(source)) as any
      )
    ).rejects.toBeInstanceOf(ConflictError);
    const afterStale = await repo.read(created.id);
    expect(afterStale.leaseOwner).toBe(stored.leaseOwner);
  });

  it("executes a raced task only once when two engines run concurrently (RAM)", async () => {
    const adapter = new RamAdapter(undefined, "claim-ram-exec");
    const registry = new TaskHandlerRegistry();
    const engineA = makeEngine(
      adapter,
      { workerId: "exec-worker-a", concurrency: 2 },
      registry
    );
    const engineB = makeEngine(
      adapter,
      { workerId: "exec-worker-b", concurrency: 2 },
      registry
    );
    const repo = engineA.taskRepo();
    const created = await engineA.push(makeTask({ classification: "claim-once-task" }));
    engineRuns[created.id] = 0;

    try {
      await engineA.start();
      await engineB.start();
      await waitFor(async () => {
        const current = await repo.read(created.id);
        return [TaskStatus.SUCCEEDED, TaskStatus.FAILED].includes(current.status);
      });
      const stored = await repo.read(created.id);
      expect(stored.status).toBe(TaskStatus.SUCCEEDED);
      expect(engineRuns[created.id]).toBe(1);
    } finally {
      await engineA.stop();
      await engineB.stop();
    }
  });

  it("rejects a stale concurrent guarded update on RAM", async () => {
    const adapter = new RamAdapter(undefined, "claim-ram-guard");
    const repo = new (adapter.repository())(adapter, TaskModel, true) as Repo<TaskModel>;
    await guardedUpdateCheck(adapter, repo);
  });

  it("rejects a stale concurrent guarded update on Filesystem", async () => {
    const temp: TempFsHandle = await createTempFs("decaf-claim-fs-");
    const adapter = new FilesystemAdapter(
      { user: "tester", rootDir: temp.root, watch: false },
      "claim-fs-guard"
    );
    try {
      await adapter.initialize();
      const repo = new (adapter.repository())(adapter, TaskModel, true) as Repo<TaskModel>;
      await guardedUpdateCheck(adapter, repo);
    } finally {
      await adapter.shutdown();
      await temp.cleanup();
    }
  });

  it("accepts persisted Decaf date formats when evaluating claim guards", () => {
    const adapter = new RamAdapter(undefined, "claim-format-guard");
    const engine = makeEngine(adapter);
    const updatedAt = new Date("2026-12-24T18:36:05.713Z");
    const nextRunAt = new Date("2026-12-24T18:36:06.100Z");
    const leaseExpiry = new Date("2026-12-24T18:36:16.200Z");
    const scheduledTo = new Date("2026-12-24T18:36:07.300Z");
    const source = makeTask({
      status: TaskStatus.PENDING,
      updatedAt,
      nextRunAt,
      leaseExpiry,
      scheduledTo,
      attempt: 0,
      leaseOwner: undefined,
    });
    const guard = engine.guardFor(source);
    const slash = "dd/MM/yyyy HH:mm:ss:S";
    const dash = "dd-MM-yyyy HH:mm:ss:S";
    const persisted = {
      status: TaskStatus.PENDING,
      attempt: 0,
      leaseOwner: undefined,
      updatedAt: formatDate(updatedAt, slash),
      nextRunAt: formatDate(nextRunAt, dash),
      leaseExpiry: formatDate(leaseExpiry, dash),
      scheduledTo: formatDate(scheduledTo, dash),
    };

    expect(guard(persisted)).toBe(true);
    expect(
      guard({
        ...persisted,
        updatedAt: formatDate(new Date(updatedAt.getTime() + 1), slash),
      })
    ).toBe(false);
    expect(
      guard({
        ...persisted,
        leaseExpiry: formatDate(new Date(leaseExpiry.getTime() + 1), dash),
      })
    ).toBe(false);
  });

  it("recovers an expired RUNNING lease but never re-claims an active lease", async () => {
    const adapter = new RamAdapter(undefined, "claim-ram-lease");
    const repo = new (adapter.repository())(adapter, TaskModel, true) as Repo<TaskModel>;
    const engine = makeEngine(adapter, { workerId: "recovery-worker", concurrency: 2 });
    const now = Date.now();
    const expired = await repo.create(
      makeTask({
        classification: "lease-expired",
        status: TaskStatus.RUNNING,
        leaseOwner: "dead-worker",
        leaseExpiry: new Date(now - 5000),
      })
    );
    const active = await repo.create(
      makeTask({
        classification: "lease-active",
        status: TaskStatus.RUNNING,
        leaseOwner: "live-worker",
        leaseExpiry: new Date(now + 60000),
      })
    );

    const claimed = await engine.claimBatchWith(makeContext());
    expect(claimed.map((t) => t.id)).toEqual([expired.id]);
    const recovered = await repo.read(expired.id);
    expect(recovered.status).toBe(TaskStatus.RUNNING);
    expect(recovered.leaseOwner).toBe("recovery-worker");
    expect(recovered.leaseExpiry!.getTime()).toBeGreaterThan(now);

    const untouched = await repo.read(active.id);
    expect(untouched.status).toBe(TaskStatus.RUNNING);
    expect(untouched.leaseOwner).toBe("live-worker");

    // candidate snapshot captured before another worker extended/claimed the lease
    const staleCandidate = new TaskModel({
      ...recovered,
      status: TaskStatus.RUNNING,
      leaseOwner: "dead-worker",
      leaseExpiry: new Date(now - 5000),
    });
    const reReadClaim = await engine.tryClaimWith(
      staleCandidate,
      makeContext(),
      true
    );
    expect(reReadClaim).toBeNull();
    const stillActive = await repo.read(expired.id);
    expect(stillActive.leaseOwner).toBe("recovery-worker");
  });

  it("keeps an active lease alive via heartbeat so a second engine cannot steal it", async () => {
    const adapter = new RamAdapter(undefined, "claim-ram-heartbeat");
    const registry = new TaskHandlerRegistry();
    const leaseMs = 400;
    const engineA = makeEngine(
      adapter,
      { workerId: "heartbeat-worker", concurrency: 1, leaseMs, pollMsIdle: 10 },
      registry
    );
    const engineB = makeEngine(adapter, { workerId: "thief-worker", concurrency: 1 });
    const repo = engineA.taskRepo();
    const created = await engineA.push(
      makeTask({ classification: "claim-heartbeat-task" })
    );
    engineRuns[created.id] = 0;
    const start = Date.now();

    try {
      await engineA.start();
      await heartbeatEntered;
      await heartbeatSeen;
      const afterHeartbeat = await repo.read(created.id);
      expect(afterHeartbeat.leaseOwner).toBe("heartbeat-worker");
      const extendedExpiry = afterHeartbeat.leaseExpiry!.getTime();
      expect(extendedExpiry).toBeGreaterThan(start + leaseMs);

      const originalExpiry = start + leaseMs;
      const target = Math.min(originalExpiry + 20, extendedExpiry - 30);
      while (Date.now() < target) await sleep(5);

      const stolen = await engineB.claimBatchWith(makeContext());
      expect(stolen).toEqual([]);
      const stillOwned = await repo.read(created.id);
      expect(stillOwned.status).toBe(TaskStatus.RUNNING);
      expect(stillOwned.leaseOwner).toBe("heartbeat-worker");

      releaseHeartbeat();
      await waitFor(async () => {
        const current = await repo.read(created.id);
        return [TaskStatus.SUCCEEDED, TaskStatus.FAILED].includes(current.status);
      });
      const finished = await repo.read(created.id);
      expect(finished.status).toBe(TaskStatus.SUCCEEDED);
      expect(engineRuns[created.id]).toBe(1);
    } finally {
      releaseHeartbeat();
      await engineA.stop();
    }
  });

  it("uses the serial fallback path when the adapter cannot enforce conditional updates", async () => {
    const adapter = new SerialRamAdapter(undefined, "claim-serial-ram");
    expect(adapter.supportsConditionalUpdate()).toBe(false);
    const registry = new TaskHandlerRegistry();
    const engine = makeEngine(
      adapter,
      { workerId: "serial-worker", concurrency: 1, pollMsIdle: 10 },
      registry
    );
    expect(engine.supportsAtomic()).toBe(false);
    const repo = engine.taskRepo();
    const first = await engine.push(makeTask({ classification: "claim-once-task" }));
    const second = await engine.push(makeTask({ classification: "claim-once-task" }));
    engineRuns[first.id] = 0;
    engineRuns[second.id] = 0;

    try {
      await engine.start();
      await waitFor(async () => {
        const tasks = await Promise.all([repo.read(first.id), repo.read(second.id)]);
        return tasks.every((t) => t.status === TaskStatus.SUCCEEDED);
      });
      expect(engineRuns[first.id]).toBe(1);
      expect(engineRuns[second.id]).toBe(1);
    } finally {
      await engine.stop();
    }
  });
});
