import { it } from "@decaf-ts/for-testing";
import { InternalError } from "@decaf-ts/db-decorators";
import {
  CompositeTaskBuilder,
  CompositeTaskHandler,
  TaskBuilder,
  TaskModel,
  TaskType,
} from "../../src/tasks";

describe("composite task builder and classification invariants", () => {
  it("exports CompositeTaskHandler from the tasks entrypoint", () => {
    expect(typeof CompositeTaskHandler).toBe("function");
  });

  it("CompositeTaskBuilder always produces composite atomicity", () => {
    const implicit = new CompositeTaskBuilder({
      classification: "composite-implicit",
    });
    expect(implicit.atomicity).toBe(TaskType.COMPOSITE);
    const builtImplicit = implicit.build();
    expect(builtImplicit).toBeInstanceOf(TaskModel);
    expect(builtImplicit.atomicity).toBe(TaskType.COMPOSITE);

    const explicit = new CompositeTaskBuilder({
      classification: "composite-explicit",
      atomicity: TaskType.COMPOSITE,
    });
    expect(explicit.atomicity).toBe(TaskType.COMPOSITE);
    const builtExplicit = explicit.build();
    expect(builtExplicit.atomicity).toBe(TaskType.COMPOSITE);
  });

  it("CompositeTaskBuilder rejects setAtomicity to non-composite and accepts composite", () => {
    const builder = new CompositeTaskBuilder({
      classification: "composite-set-atomicity",
    });
    expect(() => builder.setAtomicity(TaskType.ATOMIC)).toThrow(InternalError);
    expect(() => builder.setAtomicity(TaskType.ATOMIC)).toThrow(
      /Atomicity locked to composite/
    );
    expect(builder.setAtomicity(TaskType.COMPOSITE)).toBe(builder);
    expect(builder.atomicity).toBe(TaskType.COMPOSITE);
  });

  it("CompositeTaskBuilder rejects non-composite atomicity in the constructor", () => {
    expect(
      () =>
        new CompositeTaskBuilder({
          classification: "composite-bad-constructor",
          atomicity: TaskType.ATOMIC,
        })
    ).toThrow(InternalError);
    expect(
      () =>
        new CompositeTaskBuilder({
          classification: "composite-bad-constructor",
          atomicity: TaskType.ATOMIC,
        })
    ).toThrow(/Composite task atomicity is locked to 'composite'/);
  });

  it("locks classification once set", () => {
    const builder = new TaskBuilder({ classification: "locked-task" });
    expect(builder.setClassification("locked-task")).toBe(builder);
    expect(() => builder.setClassification("unlocked-task")).toThrow(
      InternalError
    );
    expect(() => builder.setClassification("unlocked-task")).toThrow(
      /Task classification is locked to 'locked-task'/
    );

    const late = new TaskBuilder();
    expect(late.setClassification("first-classification")).toBe(late);
    expect(() => late.setClassification("second-classification")).toThrow(
      InternalError
    );

    const composite = new CompositeTaskBuilder({
      classification: "locked-composite",
    });
    expect(composite.setClassification("locked-composite")).toBe(composite);
    expect(() => composite.setClassification("other-composite")).toThrow(
      InternalError
    );
  });

  it("TaskBuilder rejects composite atomicity and atomicity switching", () => {
    expect(
      () =>
        new TaskBuilder({
          classification: "atomic-bad-constructor",
          atomicity: TaskType.COMPOSITE,
        })
    ).toThrow(InternalError);
    expect(
      () =>
        new TaskBuilder({
          classification: "atomic-bad-constructor",
          atomicity: TaskType.COMPOSITE,
        })
    ).toThrow(/Task atomicity is locked to 'atomic'/);

    const builder = new TaskBuilder({ classification: "atomic-locked" });
    expect(builder.atomicity).toBe(TaskType.ATOMIC);
    expect(builder.setAtomicity(TaskType.ATOMIC)).toBe(builder);
    expect(() => builder.setAtomicity(TaskType.COMPOSITE)).toThrow(
      InternalError
    );
    expect(() => builder.setAtomicity(TaskType.COMPOSITE)).toThrow(
      /Task atomicity is locked to 'atomic'/
    );

    const built = builder.build();
    expect(built).toBeInstanceOf(TaskModel);
    expect(built.atomicity).toBe(TaskType.ATOMIC);
  });
});
