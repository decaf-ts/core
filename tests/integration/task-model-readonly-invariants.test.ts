import { it } from "@decaf-ts/for-testing";
import { installCore, uninstallCore } from "../../src/index";
import "../../src/overrides/index";
import { RamAdapter } from "../../src/ram";
import { Repo, Repository } from "../../src/repository";
import {
  CompositeTaskBuilder,
  TaskBuilder,
} from "../../src/tasks/builder";
import { TaskModel } from "../../src/tasks/models/TaskModel";
import { TaskStatus, TaskType } from "../../src/tasks/constants";
import { ValidationError } from "@decaf-ts/db-decorators";
import { Adapter } from "../../src/persistence/Adapter";

const expectReadonlyValidationError = async (
  operation: Promise<unknown>,
  message: RegExp
) => {
  let caught: unknown;
  try {
    await operation;
  } catch (err) {
    caught = err;
  }
  expect(caught).toBeInstanceOf(ValidationError);
  expect((caught as Error).message).toMatch(message);
};

const uniqueAlias = (prefix: string) =>
  `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2)}`;

describe("TaskModel readonly classification and atomicity invariants", () => {
  beforeAll(() => {
    installCore();
  });

  afterAll(() => {
    uninstallCore();
  });

  it("rejects updating persisted classification or atomicity and allows other fields", async () => {
    const alias = uniqueAlias("task-readonly-atomic");
    const adapter = new RamAdapter(undefined, alias);
    const taskRepo: Repo<TaskModel> = Repository.forModel(TaskModel, adapter.alias);
    try {
      const now = new Date();
      const created = await taskRepo.create(
        new TaskBuilder({
          classification: "readonly-atomic-task",
          input: { value: 1 },
          maxAttempts: 1,
          attempt: 0,
          createdAt: now,
          updatedAt: now,
        }).build()
      );
      expect(created.classification).toBe("readonly-atomic-task");
      expect(created.atomicity).toBe(TaskType.ATOMIC);

      const forClassification = await taskRepo.read(created.id);
      forClassification.classification = "changed-classification";
      await expectReadonlyValidationError(
        taskRepo.update(forClassification),
        /Task classification cannot be changed after creation/
      );

      const persistedAfterClassification = await taskRepo.read(created.id);
      expect(persistedAfterClassification.classification).toBe(
        "readonly-atomic-task"
      );

      const forAtomicity = await taskRepo.read(created.id);
      forAtomicity.atomicity = TaskType.COMPOSITE;
      await expectReadonlyValidationError(
        taskRepo.update(forAtomicity),
        /Task atomicity cannot be changed after creation/
      );

      const persistedAfterAtomicity = await taskRepo.read(created.id);
      expect(persistedAfterAtomicity.atomicity).toBe(TaskType.ATOMIC);

      const updatable = await taskRepo.read(created.id);
      updatable.name = "renamed-atomic-task";
      updatable.status = TaskStatus.PENDING;
      updatable.input = { value: 2 };
      const updated = await taskRepo.update(updatable);
      expect(updated.name).toBe("renamed-atomic-task");
      expect(updated.status).toBe(TaskStatus.PENDING);
      expect(updated.classification).toBe("readonly-atomic-task");
      expect(updated.atomicity).toBe(TaskType.ATOMIC);

      const reread = await taskRepo.read(created.id);
      expect(reread.name).toBe("renamed-atomic-task");
      expect(reread.input).toEqual({ value: 2 });
      expect(reread.classification).toBe("readonly-atomic-task");
      expect(reread.atomicity).toBe(TaskType.ATOMIC);
    } finally {
      Adapter.unregister(alias);
    }
  });

  it("rejects updating persisted composite classification or atomicity", async () => {
    const alias = uniqueAlias("task-readonly-composite");
    const adapter = new RamAdapter(undefined, alias);
    const taskRepo: Repo<TaskModel> = Repository.forModel(TaskModel, adapter.alias);
    try {
      const now = new Date();
      const created = await taskRepo.create(
        new CompositeTaskBuilder({
          classification: "readonly-composite-task",
          maxAttempts: 1,
          attempt: 0,
          createdAt: now,
          updatedAt: now,
        })
          .addStep("readonly-composite-step", { ok: true })
          .build()
      );
      expect(created.atomicity).toBe(TaskType.COMPOSITE);

      const forClassification = await taskRepo.read(created.id);
      forClassification.classification = "changed-composite-classification";
      await expectReadonlyValidationError(
        taskRepo.update(forClassification),
        /Task classification cannot be changed after creation/
      );

      const forAtomicity = await taskRepo.read(created.id);
      forAtomicity.atomicity = TaskType.ATOMIC;
      await expectReadonlyValidationError(
        taskRepo.update(forAtomicity),
        /Task atomicity cannot be changed after creation/
      );

      const updatable = await taskRepo.read(created.id);
      updatable.name = "renamed-composite-task";
      const updated = await taskRepo.update(updatable);
      expect(updated.name).toBe("renamed-composite-task");
      expect(updated.classification).toBe("readonly-composite-task");
      expect(updated.atomicity).toBe(TaskType.COMPOSITE);
    } finally {
      Adapter.unregister(alias);
    }
  });
});
