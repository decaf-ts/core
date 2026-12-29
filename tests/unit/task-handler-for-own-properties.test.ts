import "reflect-metadata";
import { it } from "@decaf-ts/for-testing";
import { Metadata } from "@decaf-ts/decoration";
import "../../src/index";
import { task } from "../../src/tasks/decorators";
import { TaskHandler } from "../../src/tasks/TaskHandler";
import { TaskContext } from "../../src/tasks/TaskContext";

@task("own-property-task-handler")
class OwnPropertyTaskHandler extends TaskHandler<void, string> {
  async run(_input: void, ctx: TaskContext): Promise<string> {
    void _input;
    void ctx;
    return "ok";
  }
}

describe("Metadata.taskHandlerFor own-property lookup", () => {
  it("resolves a normally registered @task handler", () => {
    expect(
      (Metadata as any).taskHandlerFor("own-property-task-handler")
    ).toBe(OwnPropertyTaskHandler);
  });

  it.each(["__proto__", "constructor", "toString", "hasOwnProperty"])(
    "returns undefined for inherited key %s",
    (key) => {
      expect((Metadata as any).taskHandlerFor(key)).toBeUndefined();
    }
  );

  it("returns undefined for an unregistered task type", () => {
    expect(
      (Metadata as any).taskHandlerFor("unregistered-task-handler")
    ).toBeUndefined();
  });
});
