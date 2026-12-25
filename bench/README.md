# Core benchmarks (`core`)

Opt-in benchmark harness for the shared core primitives named in the SAA-5356
findings report (F-07, F-08, F-09, F-10, F-29): Context/logCtx,
`Service.flags`, UUID generation, logger scoping, `Metadata.get`, and model
validation. Issue SAA-5402 / plan P1-9a. Scripts, fixtures, and documentation
only — no runtime or default test-run changes.

## Commands

Run from this package root after building (`npm run build`):

```sh
npm run bench:core          # measure, self-check and print (no writes)
npm run bench:core:check    # measure + ratio-based regression check against the fixture
npm run bench:core:update   # measure and overwrite the baseline fixture
```

The runner is `bench/run-core-bench.mjs` (Node ESM, `--expose-gc`). It loads the
built CJS artifacts (`lib/cjs`) via `@decaf-ts/*` package resolution, so rebuild
the upstream packages before refreshing a baseline. It is optional and is not
part of `test`, `test:all`, or CI.

## Files

- `bench/run-core-bench.mjs` — benchmark harness: model fixtures, self-checks,
  batched timing, baseline snapshot/check logic.
- `tests/fixtures/bench/core-baseline.json` — committed baseline snapshot
  (`core-bench@1`, issue SAA-5402).

## What is measured

| Workload | Meaning |
| --- | --- |
| `context.new` | `new Context()` allocation |
| `context.accumulate.5flags` | `new Context().accumulate(5 flags)` |
| `context.get.present` / `context.get.missing` | present flag read vs exception-based miss |
| `context.getOrUndefined.missing` | `try/catch` miss helper |
| `context.override.flag` / `context.override.get` | Proxy-based flag override creation/read |
| `context.toOverrides` | flattening the context cache |
| `context.from` | static `Context.from(...)` factory (async) |
| `uuid.generate` | `UUID.instance.generate()` |
| `service.flags` | `Service.flags(...)` flag assembly + correlation id (async) |
| `service.logCtx.existingContext` / `service.logCtx.createContext` | `logCtx` fast path vs context creation |
| `logger.for` / `logger.clearFor` | logger `for()` scoping and `clear().for()` |
| `metadata.get.scalar` / `.object` / `.whole` | `Metadata.get` key lookup, object subtree clone, whole model clone |
| `validation.valid.20props` / `validation.invalid.20props` | `Model.hasErrors()` on a 20-property model |

Each workload validates its result via a checksum and the harness exposes 19
`selfChecks` in the snapshot (context semantics, flag assembly, UUID shape,
metadata shapes, valid/invalid validation). Any failed check aborts the run.

## Thresholds and budgets

- `latencyRegressionRatio: 2.5` — per-workload median per-operation time
  (`p50Ms`) may not exceed 2.5x the snapshot baseline in `--check` mode. The
  bound is deliberately looser than the rendering budgets because primitive
  timings at tens to hundreds of nanoseconds are sensitive to host CPU noise;
  `--check` is opt-in and same-machine.
- Values are batched (`samples` × `batch`) and measured with
  `process.hrtime.bigint()` after warmup to keep V8 timer noise out of the
  ratio; a single GC pass runs after warmup when `--expose-gc` is supplied.
- Baselines are machine-dependent: `--check` is intended for the same
  machine/runner as the snapshot, and is opt-in (never a default CI gate).

## P1-2 / P1-3 / P1-6 / P2-6 consumption

- P1-2 (`SAA-5407`) uses `metadata.get.*` before/after.
- P1-3 (`SAA-5408`) uses `validation.*`.
- P2-6 (`SAA-5406`) uses `logger.*`.
- SAA-5394 (Context/logCtx deep-dive) uses `context.*`, `service.flags`, and
  `service.logCtx.*` as the shared baseline reference; align changes with that
  task and refresh the snapshot through the normal commit gate when its
  redesign lands.
