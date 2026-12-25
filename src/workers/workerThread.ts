import "../overrides";
import { parentPort, workerData } from "worker_threads";
import {
  WorkThreadEnvironmentShape,
  DefaultWorkThreadEnvironment,
  WorkThreadModulesConfig,
} from "./WorkThreadEnvironment";
import {
  WorkerToMainMessage,
  MainToWorkerMessage,
  WorkerJobPayload,
  WorkerLogEntry,
} from "./messages";
import { normalizeImport } from "../utils";
import { Adapter } from "../persistence";
import {
  serializeError,
  TaskEngine,
  TaskHandlerRegistry,
  TaskLogger,
} from "../tasks";
import { Logging } from "@decaf-ts/logging";
import { TaskStateChangeError } from "../tasks/TaskStateChangeError";
import { TaskContext } from "../tasks/TaskContext";
import { runWithTaskLogContext } from "../tasks/ambient";

const initialPort = parentPort;
if (!initialPort) {
  throw new Error("workerThread.ts must be run inside a worker thread");
}
const port = initialPort;

const rawEnvironment = workerData.environment as WorkThreadEnvironmentShape;
const environment: WorkThreadEnvironmentShape = Object.assign(
  {},
  DefaultWorkThreadEnvironment,
  rawEnvironment,
  {
    persistence: Object.assign(
      {},
      DefaultWorkThreadEnvironment.persistence,
      rawEnvironment?.persistence ?? {}
    ),
    taskEngine: Object.assign(
      {},
      DefaultWorkThreadEnvironment.taskEngine,
      rawEnvironment?.taskEngine ?? {}
    ),
    modules: Object.assign(
      {},
      DefaultWorkThreadEnvironment.modules,
      rawEnvironment?.modules ?? {}
    ),
  }
);
const persistence = environment.persistence;
const moduleLoadPromise = loadModules(environment.modules);

async function loadModules(modules: WorkThreadModulesConfig) {
  const imports = modules?.imports;
  if (!Array.isArray(imports) || !imports.length) {
    throw new Error(
      "Worker modules configuration must include at least one import"
    );
  }
  const loaded: any[] = [];
  for (const specifier of imports) {
    if (typeof specifier !== "string") {
      throw new Error("Worker modules imports must contain only strings");
    }
    const normalized = await normalizeImport(import(specifier));
    loaded.push(normalized);
  }
  return loaded;
}

async function resolveAdapter(): Promise<Adapter<any, any, any, any>> {
  const loadedModules = await moduleLoadPromise;
  if (!loadedModules.length) {
    throw new Error("Unable to load adapter module for worker");
  }
  if (
    persistence.adapterModule &&
    environment.modules.imports[0] !== persistence.adapterModule
  ) {
    throw new Error(
      `Adapter module mismatch: expected ${persistence.adapterModule} as the first import`
    );
  }
  const adapterExports = loadedModules[0];
  const AdapterCtor = persistence.adapterClass
    ? (adapterExports as any)[persistence.adapterClass]
    : (adapterExports as any).default || adapterExports;
  if (!AdapterCtor) {
    throw new Error(
      `Unable to resolve adapter constructor ${persistence.adapterClass} from ${environment.modules.imports[0]}`
    );
  }
  const instance = new AdapterCtor(...(persistence.adapterArgs || []));
  if (persistence.alias) {
    Adapter.setCurrent(persistence.alias);
  } else if ((instance as any).flavour) {
    Adapter.setCurrent((instance as any).flavour);
  }
  if (typeof (instance as any).initialize === "function") {
    await (instance as any).initialize();
  }
  return instance;
}

let adapterPromise: Promise<Adapter<any, any, any, any>> | undefined;
const registryPromise = moduleLoadPromise.then(() => new TaskHandlerRegistry());

function getAdapter(): Promise<Adapter<any, any, any, any>> {
  if (!adapterPromise) adapterPromise = resolveAdapter();
  return adapterPromise;
}
const workerLogger = Logging.get().for(`TaskWorker:${environment.workerId}`);

function post(message: WorkerToMainMessage) {
  port.postMessage(message);
}

/**
 * @description Builds a worker-to-main log message for a job.
 * @summary Wraps the job id and log entries into the `log` message shape tagged with the current worker id.
 * @param {string} jobId - The id of the job that produced the entries.
 * @param {WorkerLogEntry[]} entries - The buffered log tuples to forward.
 * @returns {WorkerToMainMessage} The log message ready to post to the main thread.
 */
function toLogMessage(
  jobId: string,
  entries: WorkerLogEntry[]
): WorkerToMainMessage {
  return { type: "log", workerId: environment.workerId, jobId, entries };
}

getAdapter()
  .then(() => {
    post({
      type: "ready",
      workerId: environment.workerId,
    });
  })
  .catch((err) => {
    post({
      type: "error",
      workerId: environment.workerId,
      error: err instanceof Error ? err.message : String(err),
      stack: err instanceof Error ? err.stack : undefined,
    });
  });

/**
 * @description Runs one task job inside the worker thread and reports its outcome to the main thread.
 * @summary Resolves the adapter and registered handler for the job classification, then creates a task-scoped {@link TaskLogger} from the worker logger bound with `correlationId: `${job.taskId}|attempt:${job.attempt ?? 0}`` and the job's `loggingBufferTruncation`/`maxLoggingBuffer` sizes. Builds a worker {@link TaskContext} whose `pipe` posts normalized log tuples (skipping empty batches), whose `flush` drains the logger and posts the drained tuples, and whose progress/heartbeat callbacks post the matching worker messages. The handler `run` executes inside {@link runWithTaskLogContext} with the task logger and flush callback so handler `this.log` calls reach the worker log pipe; buffered logs are flushed before posting success, state-change or error results.
 * @param {WorkerJobPayload} job - The job payload dispatched from the main thread.
 * @returns {Promise<void>} Resolves after the result (or error) is posted to the main thread.
 */
async function runJob(job: WorkerJobPayload) {
  await getAdapter();
  const registry = await registryPromise;
  const handler = registry.get(job.classification);
  if (!handler) {
    throw new Error(
      `No task handler registered for type: ${job.classification}`
    );
  }
  const taskLogBase = (workerLogger.for as any)({
    correlationId: `${job.taskId}|attempt:${job.attempt ?? 0}`,
  });
  const taskLogger = new TaskLogger(
    taskLogBase,
    job.loggingBufferTruncation,
    job.maxLoggingBuffer,
    undefined,
    { taskId: job.taskId, attempt: job.attempt }
  );

  const postLogs = async (entries: WorkerLogEntry[]) => {
    if (!entries.length) return;
    post(toLogMessage(job.jobId, entries));
  };

  const normalizePipeArgs = (args: any[]): WorkerLogEntry[] => {
    if (!args.length) return [];
    if (args.length === 1) {
      const value = args[0];
      if (!Array.isArray(value) || value.length === 0) return [];
      if (Array.isArray(value[0])) {
        return (value as any[]).filter(Array.isArray) as WorkerLogEntry[];
      }
      return [value as WorkerLogEntry];
    }
    const [level, msg, meta] = args;
    if (typeof level !== "string" || typeof msg !== "string") return [];
    return [[level, msg, meta] as WorkerLogEntry];
  };

  const ctx = TaskEngine.createTaskContext(undefined, {
    logger: taskLogger,
    taskId: job.taskId,
    attempt: job.attempt,
    pipe: async (...args: any[]) => {
      const normalized = normalizePipeArgs(args);
      await postLogs(normalized);
    },
    flush: async () => {
      const logs = await taskLogger.flush();
      await postLogs(logs as WorkerLogEntry[]);
    },
    progress: async (payload: any) => {
      post({
        type: "progress",
        workerId: environment.workerId,
        jobId: job.jobId,
        payload,
      });
    },
    heartbeat: async () => {
      post({
        type: "heartbeat",
        workerId: environment.workerId,
        jobId: job.jobId,
      });
    },
    resultCache: job.resultCache ?? {},
  }) as TaskContext;

  try {
    const output = await runWithTaskLogContext(
      { logger: ctx.logger, flush: () => ctx.flush() },
      () => handler.run(job.input, ctx)
    );
    await ctx.flush();
    post({
      type: "result",
      workerId: environment.workerId,
      jobId: job.jobId,
      status: "success",
      output,
      cache: ctx.resultCache ?? {},
    });
  } catch (error: any) {
    await ctx.flush();
    if (error instanceof TaskStateChangeError) {
      post({
        type: "result",
        workerId: environment.workerId,
        jobId: job.jobId,
        status: "state-change",
        request: error.request,
        cache: ctx.resultCache ?? {},
      });
      return;
    }
    const serialized = serializeError(error);
    post({
      type: "result",
      workerId: environment.workerId,
      jobId: job.jobId,
      status: "error",
      error: {
        name:
          error instanceof Error
            ? error.name
            : (serialized as any)?.code || "Error",
        message: serialized?.message ?? String(error),
        stack: serialized?.stack,
      },
      cache: ctx.resultCache ?? {},
    });
  }
}

port.on("message", (message: MainToWorkerMessage) => {
  if (message.type === "control") {
    if (message.command === "stop" || message.command === "shutdown") {
      process.exit(0);
    }
    return;
  }
  if (message.type === "execute") {
    void runJob(message.job).catch((err) => {
      post({
        type: "error",
        workerId: environment.workerId,
        error: err instanceof Error ? err.message : String(err),
        stack: err instanceof Error ? err.stack : undefined,
      });
    });
  }
});
