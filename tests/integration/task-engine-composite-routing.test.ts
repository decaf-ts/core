import { it } from "@decaf-ts/for-testing";
import "../../src/index";
import "../../src/overrides/index";
import { RamAdapter } from "../../src/ram";
import { TaskEngine } from "../../src/tasks/TaskEngine";
import { TaskEventBus } from "../../src/tasks/TaskEventBus";
import { TaskHandlerRegistry } from "../../src/tasks/TaskHandlerRegistry";
import { TaskHandler } from "../../src/tasks/TaskHandler";
import { TaskContext } from "../../src/tasks/TaskContext";
import { task } from "../../src/tasks/decorators";
import {
  CompositeTaskBuilder,
  TaskBuilder,
} from "../../src/tasks/builder";
import { TaskModel } from "../../src/tasks/models/TaskModel";
import { TaskStatus, TaskType } from "../../src/tasks/constants";
import { TaskEngineConfig } from "../../src/tasks/types";
import { CompositeTaskHandler } from "../../src/tasks";
import { TaskEngine as WorkerTaskEngine } from "../../src/workers/TaskEngine";
import { TaskEngineConfig as WorkerTaskEngineConfig } from "../../src/workers/types";
import { Repo, Repository } from "../../src/repository";
import { Adapter } from "../../src/persistence/Adapter";

jest.setTimeout(30000);

const parseInput = <T>(input: unknown): T =>
  typeof input === "string" ? (JSON.parse(input) as T) : (input as T);

@task("routing-atomic-handler")
class RoutingAtomicHandler extends TaskHandler<{ value: number }, number> {
  static runs = 0;
  async run(input: { value: number }, ctx: TaskContext) {
    void ctx;
    RoutingAtomicHandler.runs += 1;
    return parseInput<{ value: number }>(input).value * 3;
  }
}

@task("routing-step-increment")
class RoutingIncrementStep extends TaskHandler<{ value: number }, number> {
  static runs = 0;
  async run(input: { value: number }, ctx: TaskContext) {
    void ctx;
    RoutingIncrementStep.runs += 1;
    return parseInput<{ value: number }>(input).value + 1;
  }
}

@task("routing-step-finalize")
class RoutingFinalizeStep extends TaskHandler<{ label: string }, string> {
  async run(input: { label: string }, ctx: TaskContext) {
    const cached = ctx.resultCache?.["routing-step-increment"];
    return `${parseInput<{ label: string }>(input).label}:${cached}`;
  }
}

expect([
  RoutingAtomicHandler,
  RoutingIncrementStep,
  RoutingFinalizeStep,
]).toBeDefined();

describe("TaskEngine atomic vs composite routing", () => {
  let alias: string;
  let adapter: RamAdapter;
  let engine: TaskEngine<RamAdapter>;
  let registry: TaskHandlerRegistry;
  let taskRepo: Repo<TaskModel>;

  beforeAll(async () => {
    alias = `task-routing-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    adapter = new RamAdapter(undefined, alias);
    registry = new TaskHandlerRegistry();
    taskRepo = Repository.forModel(TaskModel, alias);
    const config: TaskEngineConfig<RamAdapter> = {
      adapter,
      bus: new TaskEventBus(),
      registry,
      workerId: "routing-test-worker",
      concurrency: 1,
      leaseMs: 500,
      pollMsIdle: 10,
      pollMsBusy: 5,
      logTailMax: 100,
      streamBufferSize: 5,
      maxLoggingBuffer: 200,
      loggingBufferTruncation: 20,
      gracefulShutdownMsTimeout: 1000,
    };
    engine = new TaskEngine(config);
    await engine.start();
  });

  afterAll(async () => {
    await engine?.stop();
    Adapter.unregister(alias);
  });

  beforeEach(() => {
    RoutingAtomicHandler.runs = 0;
    RoutingIncrementStep.runs = 0;
  });

  it("dispatches atomic tasks to their registered TaskHandler", async () => {
    const runCompositeSpy = jest.spyOn(
      CompositeTaskHandler.prototype,
      "runComposite"
    );
    try {
      const pending = new TaskBuilder({
        classification: "routing-atomic-handler",
        input: { value: 7 },
        maxAttempts: 1,
        attempt: 0,
        createdAt: new Date(),
        updatedAt: new Date(),
      }).build();
      expect(pending.atomicity).toBe(TaskType.ATOMIC);

      const { task, tracker } = await engine.push(pending, true);
      const output = await tracker.wait();
      expect(output).toBe(21);
      expect(RoutingAtomicHandler.runs).toBe(1);
      expect(runCompositeSpy).not.toHaveBeenCalled();

      const persisted = await taskRepo.read(task.id);
      expect(persisted.status).toBe(TaskStatus.SUCCEEDED);
      expect(persisted.atomicity).toBe(TaskType.ATOMIC);
      expect(persisted.output).toBe(21);
    } finally {
      runCompositeSpy.mockRestore();
    }
  });

  it("routes composite tasks through CompositeTaskHandler on the worker TaskEngine", async () => {
    const workerAlias = `task-routing-worker-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const workerAdapter = new RamAdapter(undefined, workerAlias);
    const workerRegistry = new TaskHandlerRegistry();
    const workerConfig: WorkerTaskEngineConfig<RamAdapter> = {
      adapter: workerAdapter,
      bus: new TaskEventBus(),
      registry: workerRegistry,
      workerId: "routing-worker-test",
      concurrency: 1,
      leaseMs: 500,
      pollMsIdle: 10,
      pollMsBusy: 5,
      logTailMax: 100,
      streamBufferSize: 5,
      maxLoggingBuffer: 200,
      loggingBufferTruncation: 20,
      gracefulShutdownMsTimeout: 1000,
    };
    const workerEngine = new WorkerTaskEngine(workerConfig);
    const workerTaskRepo: Repo<TaskModel> = Repository.forModel(
      TaskModel,
      workerAlias
    );
    const runCompositeSpy = jest.spyOn(
      CompositeTaskHandler.prototype,
      "runComposite"
    );
    try {
      await workerEngine.start();
      const pending = new CompositeTaskBuilder({
        classification: "routing-worker-composite-no-handler",
        maxAttempts: 1,
        attempt: 0,
        createdAt: new Date(),
        updatedAt: new Date(),
      })
        .addStep("routing-step-increment", { value: 9 })
        .addStep("routing-step-finalize", { label: "worker" })
        .build();
      expect(workerRegistry.get(pending.classification)).toBeUndefined();

      const { task, tracker } = await workerEngine.push(pending, true);
      await tracker.wait();

      expect(runCompositeSpy).toHaveBeenCalledTimes(1);
      const persisted = await workerTaskRepo.read(task.id);
      expect(persisted.status).toBe(TaskStatus.SUCCEEDED);
      expect(persisted.atomicity).toBe(TaskType.COMPOSITE);
      expect(persisted.stepResults?.[0]?.output).toBe(10);
      expect(persisted.stepResults?.[1]?.output).toBe("worker:10");
    } finally {
      runCompositeSpy.mockRestore();
      await workerEngine.stop();
      Adapter.unregister(workerAlias);
    }
  });

  it("routes composite tasks through CompositeTaskHandler without a task-level handler", async () => {
    const compositeClassification = "routing-composite-no-handler";
    expect(registry.get(compositeClassification)).toBeUndefined();

    const runCompositeSpy = jest.spyOn(
      CompositeTaskHandler.prototype,
      "runComposite"
    );
    try {
      const pending = new CompositeTaskBuilder({
        classification: compositeClassification,
        maxAttempts: 1,
        attempt: 0,
        createdAt: new Date(),
        updatedAt: new Date(),
      })
        .addStep("routing-step-increment", { value: 4 })
        .addStep("routing-step-finalize", { label: "done" })
        .build();
      expect(pending.atomicity).toBe(TaskType.COMPOSITE);

      const { task, tracker } = await engine.push(pending, true);
      await tracker.wait();

      expect(runCompositeSpy).toHaveBeenCalledTimes(1);
      expect(RoutingIncrementStep.runs).toBe(1);

      const persisted = await taskRepo.read(task.id);
      expect(persisted.status).toBe(TaskStatus.SUCCEEDED);
      expect(persisted.atomicity).toBe(TaskType.COMPOSITE);
      expect(persisted.stepResults).toHaveLength(2);
      expect(persisted.stepResults?.[0]?.status).toBe(TaskStatus.SUCCEEDED);
      expect(persisted.stepResults?.[0]?.output).toBe(5);
      expect(persisted.stepResults?.[1]?.status).toBe(TaskStatus.SUCCEEDED);
      expect(persisted.stepResults?.[1]?.output).toBe("done:5");
    } finally {
      runCompositeSpy.mockRestore();
    }
  });
});
