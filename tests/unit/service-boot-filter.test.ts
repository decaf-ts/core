import { it } from "@decaf-ts/for-testing";
import { Context, Service } from "../../src/index";
import { service } from "../../src/utils/decorators";
import { Metadata } from "@decaf-ts/decoration";
import { InternalError } from "@decaf-ts/db-decorators";
import { Injectables } from "@decaf-ts/injectable-decorators";

/**
 * @description Verifies the optional `Service.boot(filter)` / `Service.shutdown(filter)`
 * overloads (SAA-2432 C3, coverage §8.5 S1–S7).
 * @summary Core deliberately does not import `@decaf-ts/integrations`, so the
 * feature-flag service metadata used by S5 is written with the exact same key
 * and value shape the `@featureFlag` service decorator writes
 * (`feature-flags:service` -> `{ features: string[], match }`), and evaluated
 * with a local filter equivalent to `featureFlagBootFilter`.
 */

const constructs: Record<string, number> = {};

function bump(name: string): void {
  constructs[name] = (constructs[name] ?? 0) + 1;
}

type FeatureRule = { features: string[]; match?: "any" | "all" };
const FEATURE_FLAG_SERVICE_KEY = "feature-flags:service";

/**
 * Local equivalent of `@decaf-ts/integrations` `featureFlagBootFilter`:
 * a class with no service/model feature rule always boots; a gated class boots
 * only when its rule matches the supplied client.
 */
function featureFlagBootFilter(
  client: (key: string) => boolean
): (ctor: unknown) => boolean {
  return (ctor: unknown) => {
    const rule = Metadata.get(
      ctor as object,
      FEATURE_FLAG_SERVICE_KEY
    ) as FeatureRule | undefined;
    if (!rule || !rule.features?.length) return true;
    const values = rule.features.map((key) => client(key));
    return rule.match === "all"
      ? values.every(Boolean)
      : values.some(Boolean);
  };
}

function original(wrapper: unknown): object {
  return Metadata.constr(wrapper as any);
}

describe("Service.boot filter (SAA-2432 C3)", () => {
  beforeEach(() => {
    Object.keys(constructs).forEach((key) => delete constructs[key]);
  });

  afterEach(async () => {
    // Clears the private booted-services set between tests. When nothing is
    // booted this resolves the registered plain services once, which is inert.
    await Service.shutdown().catch(() => undefined);
  });

  it("S1: a filter returning false leaves Injectables.get uncalled and never constructs the service", async () => {
    @service("s1-skip")
    class SkipService extends Service {
      constructor() {
        super();
        bump("SkipService");
      }
    }

    const skipCtor = original(SkipService);
    const getSpy = jest.spyOn(Injectables, "get");

    await Service.boot((_ctor, key) => key !== "s1-skip");

    const resolvedSkip = getSpy.mock.calls.some(
      ([name]) => name === skipCtor
    );
    expect(resolvedSkip).toBe(false);
    expect(constructs.SkipService ?? 0).toBe(0);

    getSpy.mockRestore();
  });

  it("S2: a filter returning true boots services like the legacy call", async () => {
    @service("s2-always")
    class AlwaysService extends Service {
      constructor() {
        super();
        bump("AlwaysService");
      }
    }

    const ctor = original(AlwaysService);
    const getSpy = jest.spyOn(Injectables, "get");

    await Service.boot(() => true);

    expect(getSpy.mock.calls.some(([name]) => name === ctor)).toBe(true);
    expect(Service.get("s2-always")).toBeInstanceOf(AlwaysService);

    getSpy.mockRestore();
  });

  it("S3: legacy boot(), boot(ctx) and boot(config, ctx) still work", async () => {
    @service("s3-legacy")
    class LegacyService extends Service {
      constructor() {
        super();
        bump("LegacyService");
      }
    }

    await Service.boot();
    expect(Service.get("s3-legacy")).toBeInstanceOf(LegacyService);

    await Service.boot(new Context());
    expect(Service.get("s3-legacy")).toBeInstanceOf(LegacyService);

    await Service.boot({ some: "config" }, new Context());
    expect(Service.get("s3-legacy")).toBeInstanceOf(LegacyService);
  });

  it("S4: an async filter is awaited; a rejection aborts boot with an InternalError naming the ctor", async () => {
    @service("s4-async-reject")
    class AsyncRejectService extends Service {
      constructor() {
        super();
        bump("AsyncRejectService");
      }
    }

    const ctor = original(AsyncRejectService);
    const getSpy = jest.spyOn(Injectables, "get");

    const filter = async (_ctor: unknown, key: string) => {
      if (key === "s4-async-reject")
        throw new Error("async filter rejected");
      return true;
    };

    await expect(Service.boot(filter as any)).rejects.toBeInstanceOf(
      InternalError
    );
    await expect(Service.boot(filter as any)).rejects.toThrow(
      /AsyncRejectService/
    );

    expect(getSpy.mock.calls.some(([name]) => name === ctor)).toBe(false);
    expect(constructs.AsyncRejectService ?? 0).toBe(0);

    getSpy.mockRestore();
  });

  it("S4b: an async filter that resolves false skips the service", async () => {
    @service("s4b-async-skip")
    class AsyncSkipService extends Service {
      constructor() {
        super();
        bump("AsyncSkipService");
      }
    }

    const ctor = original(AsyncSkipService);
    const getSpy = jest.spyOn(Injectables, "get");

    const filter = async (_ctor: unknown, key: string) =>
      key !== "s4b-async-skip";

    await Service.boot(filter as any);

    expect(getSpy.mock.calls.some(([name]) => name === ctor)).toBe(false);
    expect(constructs.AsyncSkipService ?? 0).toBe(0);

    getSpy.mockRestore();
  });

  it("S5: a service gated by feature-flag service metadata is skipped when off and booted when on", async () => {
    @service("s5-flag-gated")
    class FlagGatedService extends Service {
      constructor() {
        super();
        bump("FlagGatedService");
      }
    }

    @service("s5-ungated")
    class FlagUngatedService extends Service {
      constructor() {
        super();
        bump("FlagUngatedService");
      }
    }

    const gatedCtor = original(FlagGatedService);
    // Same key/value the integrations `@featureFlag` service decorator writes.
    Metadata.set(gatedCtor, FEATURE_FLAG_SERVICE_KEY, {
      features: ["boot-flag"],
      match: "any",
    });

    const getSpy = jest.spyOn(Injectables, "get");

    // Flag off: gated service is skipped, undecorated service still boots.
    await Service.boot(featureFlagBootFilter(() => false) as any);
    expect(getSpy.mock.calls.some(([name]) => name === gatedCtor)).toBe(false);
    expect(constructs.FlagGatedService ?? 0).toBe(0);
    expect(Service.get("s5-ungated")).toBeInstanceOf(FlagUngatedService);

    // Flag on: gated service now boots.
    await Service.boot(featureFlagBootFilter((key) => key === "boot-flag") as any);
    expect(getSpy.mock.calls.some(([name]) => name === gatedCtor)).toBe(true);
    expect(Service.get("s5-flag-gated")).toBeInstanceOf(FlagGatedService);

    getSpy.mockRestore();
  });

  it("S6: an undecorated service always boots even when every flag is off", async () => {
    @service("s6-undecorated")
    class UndecoratedService extends Service {
      constructor() {
        super();
        bump("UndecoratedService");
      }
    }

    const ctor = original(UndecoratedService);
    const getSpy = jest.spyOn(Injectables, "get");

    await Service.boot(featureFlagBootFilter(() => false) as any);

    expect(getSpy.mock.calls.some(([name]) => name === ctor)).toBe(true);
    expect(Service.get("s6-undecorated")).toBeInstanceOf(UndecoratedService);

    getSpy.mockRestore();
  });

  it("S7: shutdown does not resolve a service skipped by the boot filter", async () => {
    @service("s7-skipped")
    class ShutdownSkippedService extends Service {
      constructor() {
        super();
        bump("ShutdownSkippedService");
      }
    }

    @service("s7-kept")
    class ShutdownKeptService extends Service {
      constructor() {
        super();
        bump("ShutdownKeptService");
      }
    }

    const skippedCtor = original(ShutdownSkippedService);
    const keptCtor = original(ShutdownKeptService);

    await Service.boot(
      (_ctor, key) => key !== "s7-skipped"
    );
    expect(constructs.ShutdownSkippedService ?? 0).toBe(0);
    expect(Service.get("s7-kept")).toBeInstanceOf(ShutdownKeptService);

    const getSpy = jest.spyOn(Injectables, "get");
    await expect(Service.shutdown()).resolves.toBeUndefined();

    expect(getSpy.mock.calls.some(([name]) => name === skippedCtor)).toBe(false);
    expect(getSpy.mock.calls.some(([name]) => name === keptCtor)).toBe(true);
    expect(constructs.ShutdownSkippedService ?? 0).toBe(0);

    getSpy.mockRestore();
  });
});
