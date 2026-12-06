import { it } from "@decaf-ts/for-testing";
import "reflect-metadata";
import { service } from "../../src/utils/decorators";
import { Inject, Injectables } from "@decaf-ts/injectable-decorators";
import { InjectablesRegistry } from "../../src/repository/injectables";

describe("service decorator inject-options forwarding (SAA-2923)", () => {
  beforeEach(() => {
    Injectables.setRegistry(new InjectablesRegistry());
  });

  afterAll(() => {
    Injectables.setRegistry(new InjectablesRegistry());
  });

  it("forwards Inject.fresh() so every property read builds a new instance", () => {
    @service("saa2923-service-fresh")
    class FreshService {
      readonly marker = {};
    }

    class Consumer {
      @service("saa2923-service-fresh", Inject.fresh())
      service!: FreshService;
    }

    const consumer = new Consumer();
    const first = consumer.service;
    const second = consumer.service;

    expect(first).toBeInstanceOf(FreshService);
    expect(second).toBeInstanceOf(FreshService);
    expect(first).not.toBe(second);
  });

  it("forwards a transformer option", () => {
    @service("saa2923-service-transform")
    class TransformService {}

    class Consumer {
      @service("saa2923-service-transform", {
        transformer: (value: any) => ({ wrapped: value }),
      })
      service!: any;
    }

    const consumer = new Consumer();
    const resolved = consumer.service;

    expect(resolved.wrapped).toBeInstanceOf(TransformService);
  });

  it("keeps the default shared-singleton behavior when no options are supplied", () => {
    @service("saa2923-service-default")
    class DefaultService {}

    class Consumer {
      @service("saa2923-service-default")
      service!: DefaultService;
    }

    const first = new Consumer();
    const second = new Consumer();

    expect(first.service).toBeInstanceOf(DefaultService);
    expect(first.service).toBe(second.service);
  });
});
