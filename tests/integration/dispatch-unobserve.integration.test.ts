import { it } from "@decaf-ts/for-testing";

import { Adapter } from "../../src/persistence/Adapter";
import { Repository } from "../../src/repository/Repository";
import { RamAdapter } from "../../src/ram/RamAdapter";
import { RamFlavour } from "../../src/ram";
import { TestModel } from "../unit/TestModel";

/**
 * Regression coverage for the dispatch lifecycle bug reproduced downstream in
 * `@decaf-ts/for-typeorm` (DECAF-895), exercised here against the RAM adapter.
 *
 * `Adapter.unObserve()` starts the asynchronous `dispatch.close()` without
 * awaiting it and clears `dispatch.adapter` synchronously. If the dispatch is
 * still starting (the base `Dispatch.initialize()` awaits
 * `adapter.logCtx(...)` before wiring the CRUD proxies), the start resumes with
 * no adapter: it used to throw *after* setting `initialized = true`, leaving a
 * dispatch that believes it is initialized while the adapter methods were
 * never proxied. Every later observer is then silently never notified.
 */

RamAdapter.decoration();
Adapter.setCurrent(RamFlavour);

const flush = (ms = 20) => new Promise((resolve) => setTimeout(resolve, ms));

let aliasSeq = 0;

function observerSpy(): { refresh: jest.Mock } {
  return { refresh: jest.fn().mockResolvedValue(undefined) };
}

describe("Dispatch un-observe lifecycle (ram adapter)", () => {
  it("does not mark the dispatch initialized when its start was superseded", async () => {
    const adapter = new RamAdapter(
      {} as any,
      `ram-dispatch-supersede-${++aliasSeq}`
    );

    const stop = adapter.observe(observerSpy() as any);
    stop();
    await flush();

    const eventDispatch = (adapter as any).dispatch;
    expect(eventDispatch).toBeDefined();
    expect(eventDispatch.adapter).toBeUndefined();
    // The start must abort instead of setting `initialized` after the adapter
    // was cleared, otherwise no later session will ever wire the proxies.
    expect(eventDispatch.initialized).toBe(false);

    await adapter.shutdown();
  });

  it("keeps dispatching after an observe/unobserve race during startup", async () => {
    const adapter = new RamAdapter(
      {} as any,
      `ram-dispatch-race-${++aliasSeq}`
    );
    const repo = new Repository(adapter, TestModel);

    // Register the first observer and, in the same tick, remove it again: the
    // dispatch start is still awaiting its context creation.
    const first = observerSpy();
    const stop = repo.observe(first as any);
    stop();
    await flush();

    expect(first.refresh).not.toHaveBeenCalled();

    // A new observer registers afterwards and a write must reach it.
    const second = observerSpy();
    repo.observe(second as any);
    await flush();

    const created = await repo.create(
      new TestModel({ id: "ram-race-1", name: "name", nif: "123456789" })
    );
    expect(created).toBeDefined();
    await flush();

    expect(second.refresh).toHaveBeenCalled();

    repo.unObserve(second as any);
    await adapter.shutdown();
  });
});
