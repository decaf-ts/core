import { it } from "@decaf-ts/for-testing";
import "../../src/index";
import { TaskTracker } from "../../src/tasks/TaskTracker";
import { TaskEventBus } from "../../src/tasks/TaskEventBus";
import { TaskBuilder } from "../../src/tasks/builder";
import { TaskEventModel } from "../../src/tasks/models/TaskEventModel";
import { TaskEventType, TaskStatus } from "../../src/tasks/constants";
import { TaskErrorModel } from "../../src/tasks/models/TaskErrorModel";
import { Context } from "../../src/persistence/Context";
import { LogLevel } from "@decaf-ts/logging";

const createTask = () =>
  new TaskBuilder({
    classification: "service-task",
    input: { value: 1 },
    maxAttempts: 1,
    attempt: 0,
    createdAt: new Date(),
    updatedAt: new Date(),
  }).build();

const buildStatusEvent = (
  taskId: string,
  status: TaskStatus,
  payload: any
) =>
  new TaskEventModel({
    taskId,
    classification: TaskEventType.STATUS,
    payload: {
      status,
      ...payload,
    },
  });

describe("TaskTracker hooks", () => {
  it("invokes onSucceed when the status event arrives or task is already terminal", async () => {
    const bus = new TaskEventBus();
    const task = createTask();
    const tracker = new TaskTracker(bus, task);
    const spy = jest.fn();

    tracker.onSucceed(spy);
    const evt = buildStatusEvent(task.id, TaskStatus.SUCCEEDED, { output: 42 });
    const resultPromise = tracker.wait();
    resultPromise.catch(() => undefined);
    await tracker.refresh(evt, new Context());

    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledWith(
      expect.objectContaining(evt),
      expect.any(Context)
    );
    await expect(resultPromise).resolves.toBe(42);

    const terminalTask = Object.assign(createTask(), {
      status: TaskStatus.SUCCEEDED,
      output: 99,
    });
    const terminalTracker = new TaskTracker(bus, terminalTask);
    const terminalPromise = terminalTracker.wait();
    terminalPromise.catch(() => undefined);
    const terminalSpy = jest.fn();
    terminalTracker.onSucceed((evt) => terminalSpy(evt.payload));

    await expect(terminalPromise).resolves.toBe(99);
    expect(terminalSpy).toHaveBeenCalledTimes(1);
  });

  it("invokes onFail and onCancel handlers for events and terminal tasks", async () => {
    const bus = new TaskEventBus();
    const error = new TaskErrorModel({ message: "boom" });
    const failingTask = createTask();
    const failureTracker = new TaskTracker(bus, failingTask);
    const failureSpy = jest.fn();

    failureTracker.onFailure((evt) => failureSpy(evt));
    const failEvt = buildStatusEvent(failingTask.id, TaskStatus.FAILED, {
      error,
    });
    const failurePromise = failureTracker.wait();
    failurePromise.catch(() => undefined);
    await failureTracker.refresh(failEvt, new Context());

    expect(failureSpy).toHaveBeenCalledTimes(1);
    expect(failureSpy).toHaveBeenCalledWith(
      expect.objectContaining(failEvt)
    );
    await expect(failurePromise).rejects.toMatchObject({
      message: expect.stringContaining("boom"),
    });

    const terminalFailureError = new TaskErrorModel({
      message: "already failed",
    });
    const terminalFailureTask = Object.assign(createTask(), {
      status: TaskStatus.FAILED,
      error: terminalFailureError,
    });
    const terminalFailureTracker = new TaskTracker(bus, terminalFailureTask);
    const terminalFailurePromise = terminalFailureTracker.wait();
    terminalFailurePromise.catch(() => undefined);
    const terminalFailureSpy = jest.fn();
    terminalFailureTracker.onFailure((evt) => terminalFailureSpy(evt.payload));
    await expect(terminalFailurePromise).rejects.toMatchObject({
      message: expect.stringContaining("already failed"),
    });
    expect(terminalFailureSpy).toHaveBeenCalledTimes(1);
    expect(terminalFailureSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        error: expect.objectContaining({ message: "already failed" }),
        status: TaskStatus.FAILED,
      })
    );

    const canceledTask = Object.assign(createTask(), {
      status: TaskStatus.CANCELED,
      error: new TaskErrorModel({ message: "canceled" }),
    });
    const cancelTracker = new TaskTracker(bus, canceledTask);
    const cancelPromise = cancelTracker.resolve();
    cancelPromise.catch(() => undefined);
    const cancelSpy = jest.fn();
    cancelTracker.onCancel((evt) => cancelSpy(evt.payload));

    await expect(cancelPromise).rejects.toMatchObject({
      message: expect.stringContaining("canceled"),
    });
    expect(cancelSpy).toHaveBeenCalledTimes(1);
  });

  it("resolve waits for success, failure, or retry before settling", async () => {
    const bus = new TaskEventBus();
    const successTask = createTask();
    const successTracker = new TaskTracker(bus, successTask);
    const successPromise = successTracker.resolve();
    await successTracker.refresh(
      buildStatusEvent(successTask.id, TaskStatus.SUCCEEDED, { output: 123 }),
      new Context()
    );
    await expect(successPromise).resolves.toBe(123);

    const failTask = createTask();
    const failTracker = new TaskTracker(bus, failTask);
    const failPromise = failTracker.resolve();
    const failureError = new TaskErrorModel({ message: "boom" });
    await failTracker.refresh(
      buildStatusEvent(failTask.id, TaskStatus.FAILED, { error: failureError }),
      new Context()
    );
    await expect(failPromise).rejects.toMatchObject({
      message: expect.stringContaining("boom"),
    });

    const scheduledTask = createTask();
    const scheduledTracker = new TaskTracker(bus, scheduledTask);
    const scheduledPromise = scheduledTracker.resolve();
    const scheduledTo = new Date();
    await scheduledTracker.refresh(
      buildStatusEvent(scheduledTask.id, TaskStatus.SCHEDULED, {
        scheduledTo,
      }),
      new Context()
    );
    await expect(scheduledPromise).rejects.toMatchObject({
      message: expect.stringContaining("rescheduled"),
    });
  });

  it("wait continues past retries until a final terminal status", async () => {
    const bus = new TaskEventBus();
    const task = createTask();
    const tracker = new TaskTracker(bus, task);
    const waitPromise = tracker.wait();
    const retryError = new TaskErrorModel({ message: "retry soon" });
    await tracker.refresh(
      buildStatusEvent(task.id, TaskStatus.WAITING_RETRY, {
        error: retryError,
      }),
      new Context()
    );
    const finalError = new TaskErrorModel({ message: "finally failed" });
    await tracker.refresh(
      buildStatusEvent(task.id, TaskStatus.FAILED, {
        error: finalError,
      }),
      new Context()
    );
    await expect(waitPromise).rejects.toMatchObject({
      message: expect.stringContaining("finally failed"),
    });
  });

  it("normalizes persisted log payloads before handing them to log pipes", async () => {
    const bus = new TaskEventBus();
    const task = createTask();
    const tracker = new TaskTracker(bus, task);
    const objectEntry = {
      level: LogLevel.warn,
      ts: new Date("2026-01-01T00:00:00.000Z"),
      msg: "persisted object log",
      meta: { kind: "object" },
    };
    const tupleEntry: [LogLevel, string, any] = [
      LogLevel.info,
      "already a tuple",
      { kind: "tuple" },
    ];
    const logConsumer = jest.fn();
    tracker.logs(async (logs) => logConsumer(logs));
    const logEvt = new TaskEventModel({
      taskId: task.id,
      classification: TaskEventType.LOG,
      payload: [objectEntry, tupleEntry],
    });
    await tracker.refresh(logEvt, new Context());
    expect(logConsumer).toHaveBeenCalledTimes(1);
    const normalizedLogs = logConsumer.mock.calls[0][0] as [
      LogLevel,
      string,
      any
    ][];
    expect(normalizedLogs[0][0]).toBe(LogLevel.warn);
    expect(normalizedLogs[0][1]).toBe("persisted object log");
    expect(normalizedLogs[0][1]).not.toContain(" - ");
    expect(normalizedLogs[0][2]).toEqual(objectEntry.meta);
    expect(normalizedLogs[0][3]).toBeUndefined();
    expect(normalizedLogs[0][4]).toEqual(objectEntry.ts);
    expect(normalizedLogs[1]).toBe(tupleEntry);
  });

  it("emits raw five-element tuples preserving step and timestamp without prefixing the message", async () => {
    const bus = new TaskEventBus();
    const task = createTask();
    const tracker = new TaskTracker(bus, task);
    const ts = new Date("2026-02-03T04:05:06.000Z");
    const logConsumer = jest.fn();
    tracker.logs(async (logs) => logConsumer(logs));
    const logEvt = new TaskEventModel({
      taskId: task.id,
      classification: TaskEventType.LOG,
      payload: [
        [LogLevel.info, "step log", { channel: "stdout" }, 2, ts],
        {
          level: LogLevel.error,
          ts,
          msg: "model log",
          meta: { error: { name: "Error", message: "boom" } },
          step: 1,
        },
      ],
    });
    await tracker.refresh(logEvt, new Context());

    const normalizedLogs = logConsumer.mock.calls[0][0] as any[];
    expect(normalizedLogs[0]).toEqual([
      LogLevel.info,
      "step log",
      { channel: "stdout" },
      2,
      ts,
    ]);
    expect(normalizedLogs[1]).toEqual([
      LogLevel.error,
      "model log",
      { error: { name: "Error", message: "boom" } },
      1,
      ts,
    ]);
    expect(String(normalizedLogs[1][1])).not.toContain("2026");
  });
});
