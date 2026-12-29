import { Decoration, metadata, Metadata } from "@decaf-ts/decoration";
import { TasksKey } from "./constants";

/**
 * @description Metadata attached to a task handler declaration.
 * @summary Metadata attached to a task handler declaration.
 */
export type TaskMetadata = {
  type: string;
};

/**
 * @description Declares a method as the handler for a named task.
 * @summary Declares a method as the handler for a named task.
 * @param {any} key - The key input.
 * @returns {any} The resulting value.
 */
export function task(key: string) {
  function task(key: string) {
    return function innerTask(target: object) {
      const meta: TaskMetadata = {
        type: key,
      };
      Metadata.set(TasksKey, key, target);
      return metadata(TasksKey, meta)(target);
    };
  }

  return Decoration.for(TasksKey)
    .define({
      decorator: task,
      args: [key],
    })
    .apply();
}
