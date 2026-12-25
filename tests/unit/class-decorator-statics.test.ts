import { it } from "@decaf-ts/for-testing";
import "reflect-metadata";
import { Injectables } from "@decaf-ts/injectable-decorators";
import { model, Model, ModelArg } from "@decaf-ts/decorator-validation";
import { DBKeys } from "@decaf-ts/db-decorators";
import { Repository, table } from "../../src";
import { RamAdapter } from "../../src/ram";
import { service } from "../../src/utils/decorators";
import { repository } from "../../src/repository/decorators";

describe("core class decorator static preservation (@service/@repository)", () => {
  beforeEach(() => {
    Injectables.reset();
    (Repository as unknown as { _cache: Record<string, unknown> })._cache = {};
  });

  it("preserves statics on @service(key)", () => {
    const symbolKey = Symbol("service-static");
    class ServiceBase {
      static inherited = "base";
      static inheritedMethod() {
        return `base:${this.inherited}`;
      }
    }
    class ServiceSource extends ServiceBase {
      static count = 4;
      static label = "service";
      static enabled = true;
      static [symbolKey] = "service-symbol";
      static method() {
        return `${this.label}:${this.count}`;
      }
      static bump() {
        this.count += 1;
        return this.count;
      }
      static get doubled() {
        return this.count * 2;
      }
      static set doubled(value: number) {
        (this as any).assigned = value;
      }
    }
    Object.defineProperty(ServiceSource, "hidden", {
      value: 31,
      writable: false,
      enumerable: false,
      configurable: true,
    });
    const originalService = ServiceSource;
    const DecoratedService = service("SAA5555StaticService")(
      ServiceSource
    ) as unknown as typeof ServiceSource;

    expect(Object.getPrototypeOf(DecoratedService)).toBe(Function.prototype);
    expect(Object.getOwnPropertyDescriptor(DecoratedService, "count")).toEqual(
      {
        value: 4,
        writable: true,
        enumerable: true,
        configurable: true,
      }
    );
    expect(
      Object.getOwnPropertyDescriptor(DecoratedService, "label")?.value
    ).toBe("service");
    expect(
      Object.getOwnPropertyDescriptor(DecoratedService, "enabled")?.value
    ).toBe(true);
    expect(
      Object.getOwnPropertyDescriptor(DecoratedService, symbolKey)?.value
    ).toBe("service-symbol");
    expect(
      Object.getOwnPropertyDescriptor(DecoratedService, "hidden")
    ).toEqual({
      value: 31,
      writable: false,
      enumerable: false,
      configurable: true,
    });

    const methodDescriptor = Object.getOwnPropertyDescriptor(
      DecoratedService,
      "method"
    );
    expect(methodDescriptor?.value).toBe(ServiceSource.method);
    expect(methodDescriptor?.enumerable).toBe(false);
    expect(methodDescriptor?.writable).toBe(true);
    expect(methodDescriptor?.configurable).toBe(true);

    const accessorDescriptor = Object.getOwnPropertyDescriptor(
      DecoratedService,
      "doubled"
    );
    expect(accessorDescriptor?.get).toBe(
      Object.getOwnPropertyDescriptor(ServiceSource, "doubled")?.get
    );
    expect(accessorDescriptor?.set).toBe(
      Object.getOwnPropertyDescriptor(ServiceSource, "doubled")?.set
    );
    expect(accessorDescriptor?.enumerable).toBe(false);
    expect(accessorDescriptor?.configurable).toBe(true);

    expect(DecoratedService.method()).toBe("service:4");
    expect(DecoratedService.doubled).toBe(8);
    DecoratedService.doubled = 12;
    expect((DecoratedService as any).assigned).toBe(12);
    expect((originalService as any).assigned).toBeUndefined();

    expect(DecoratedService.bump()).toBe(5);
    expect(DecoratedService.count).toBe(5);
    expect(originalService.count).toBe(4);
    expect(Object.getOwnPropertyDescriptor(DecoratedService, "count")?.value).toBe(
      5
    );

    expect(DecoratedService.inherited).toBe("base");
    expect(
      Object.prototype.hasOwnProperty.call(DecoratedService, "inherited")
    ).toBe(true);
    expect(
      Object.getOwnPropertyDescriptor(DecoratedService, "inherited")?.value
    ).toBe("base");
    expect(DecoratedService.inheritedMethod()).toBe("base:base");
    expect(
      Object.prototype.hasOwnProperty.call(DecoratedService, "inheritedMethod")
    ).toBe(true);

    expect(Object.getOwnPropertyDescriptor(DecoratedService, "name")).toEqual({
      value: "ServiceSource",
      writable: false,
      enumerable: true,
      configurable: true,
    });

    const first = new DecoratedService();
    const second = new DecoratedService();
    expect(first).toBeInstanceOf(DecoratedService);
    expect(first).toBeInstanceOf(originalService);
    expect(first).toBe(second);
    expect(Injectables.get("SAA5555StaticService")).toBe(first);
  });

  it("preserves statics on default @service()", () => {
    @service()
    class DefaultServiceSource {
      static label = "default-service";
      static method() {
        return this.label;
      }
    }

    expect(DefaultServiceSource.label).toBe("default-service");
    expect(DefaultServiceSource.method()).toBe("default-service");
    expect(
      Object.getOwnPropertyDescriptor(DefaultServiceSource, "label")?.value
    ).toBe("default-service");
    expect(
      Object.getOwnPropertyDescriptor(DefaultServiceSource, "name")
    ).toEqual({
      value: "DefaultServiceSource",
      writable: false,
      enumerable: true,
      configurable: true,
    });
    expect(new DefaultServiceSource()).toBeInstanceOf(DefaultServiceSource);
  });

  it("does not expose Reflect metadata owned by the original @service constructor", () => {
    class ServiceMetadataSource {
      static tag = "service-metadata";
      static describe() {
        return `tag:${this.tag}`;
      }
    }
    const sourceProperties = [{ key: "agents", type: "harness-agents" }];
    Reflect.defineMetadata(
      "self:properties_metadata",
      sourceProperties,
      ServiceMetadataSource
    );
    Reflect.defineMetadata(
      "design:paramtypes",
      [String],
      ServiceMetadataSource
    );
    const Decorated = service("SAA5656ServiceMetadata")(
      ServiceMetadataSource
    ) as unknown as typeof ServiceMetadataSource;

    expect(Object.getPrototypeOf(Decorated)).toBe(Function.prototype);
    expect(
      Reflect.hasOwnMetadata("self:properties_metadata", Decorated)
    ).toBe(false);
    expect(Reflect.hasMetadata("self:properties_metadata", Decorated)).toBe(
      false
    );
    expect(
      Reflect.getMetadata("self:properties_metadata", Decorated)
    ).toBeUndefined();
    expect(Reflect.hasOwnMetadata("design:paramtypes", Decorated)).toBe(false);
    expect(Reflect.hasMetadata("design:paramtypes", Decorated)).toBe(false);
    expect(Reflect.getMetadata("design:paramtypes", Decorated)).toBeUndefined();
    expect(Decorated.tag).toBe("service-metadata");
    expect(Decorated.describe()).toBe("tag:service-metadata");
    expect(Object.prototype.hasOwnProperty.call(Decorated, "tag")).toBe(true);
    expect(
      Reflect.getMetadata("self:properties_metadata", ServiceMetadataSource)
    ).toEqual(sourceProperties);
  });

  it("does not expose Reflect metadata owned by the original @repository constructor", () => {
    @table("saa5656_metadata_repo")
    @model()
    class RepoMetadataModel extends Model {
      constructor(arg?: ModelArg<RepoMetadataModel>) {
        super(arg);
      }
    }

    class RepoMetadataSource extends Repository<RepoMetadataModel, RamAdapter> {
      static tag = "repo-metadata";
      static describe() {
        return `tag:${this.tag}`;
      }
    }
    const sourceProperties = [{ key: "agents", type: "harness-agents" }];
    Reflect.defineMetadata(
      "self:properties_metadata",
      sourceProperties,
      RepoMetadataSource
    );
    Reflect.defineMetadata(
      "design:paramtypes",
      [RamAdapter, RepoMetadataModel],
      RepoMetadataSource
    );
    const Decorated = repository(RepoMetadataModel, "ram")(
      RepoMetadataSource
    ) as unknown as typeof RepoMetadataSource;

    expect(Object.getPrototypeOf(Decorated)).toBe(Function.prototype);
    expect(
      Reflect.hasOwnMetadata("self:properties_metadata", Decorated)
    ).toBe(false);
    expect(Reflect.hasMetadata("self:properties_metadata", Decorated)).toBe(
      false
    );
    expect(
      Reflect.getMetadata("self:properties_metadata", Decorated)
    ).toBeUndefined();
    expect(Reflect.hasOwnMetadata("design:paramtypes", Decorated)).toBe(false);
    expect(Reflect.hasMetadata("design:paramtypes", Decorated)).toBe(false);
    expect(Decorated.tag).toBe("repo-metadata");
    expect(Decorated.describe()).toBe("tag:repo-metadata");
    expect(Object.prototype.hasOwnProperty.call(Decorated, "tag")).toBe(true);
    expect(
      Reflect.getMetadata("self:properties_metadata", RepoMetadataSource)
    ).toEqual(sourceProperties);
  });

  it("preserves statics on @repository(model) through the injectable wrapper", () => {
    @table("saa5555_static_repo")
    @model()
    class RepoStaticModel extends Model {
      constructor(arg?: ModelArg<RepoStaticModel>) {
        super(arg);
      }
    }

    const symbolKey = Symbol("repository-static");
    class RepoSource extends Repository<RepoStaticModel, RamAdapter> {
      static count = 6;
      static label = "repo";
      static [symbolKey] = "repo-symbol";
      static method() {
        return `${this.label}:${this.count}`;
      }
      static bump() {
        this.count += 1;
        return this.count;
      }
      static get doubled() {
        return this.count * 2;
      }
      static set doubled(value: number) {
        (this as any).assigned = value;
      }
    }
    Object.defineProperty(RepoSource, "hidden", {
      value: 41,
      writable: false,
      enumerable: false,
      configurable: true,
    });
    const originalRepo = RepoSource;
    const DecoratedRepo = repository(RepoStaticModel, "ram")(
      RepoSource
    ) as unknown as typeof RepoSource;

    expect(Object.getPrototypeOf(DecoratedRepo)).toBe(Function.prototype);
    expect(Object.getOwnPropertyDescriptor(DecoratedRepo, "count")).toEqual({
      value: 6,
      writable: true,
      enumerable: true,
      configurable: true,
    });
    expect(
      Object.getOwnPropertyDescriptor(DecoratedRepo, "label")?.value
    ).toBe("repo");
    expect(
      Object.getOwnPropertyDescriptor(DecoratedRepo, symbolKey)?.value
    ).toBe("repo-symbol");
    expect(Object.getOwnPropertyDescriptor(DecoratedRepo, "hidden")).toEqual({
      value: 41,
      writable: false,
      enumerable: false,
      configurable: true,
    });

    const methodDescriptor = Object.getOwnPropertyDescriptor(
      DecoratedRepo,
      "method"
    );
    expect(methodDescriptor?.value).toBe(RepoSource.method);
    expect(methodDescriptor?.enumerable).toBe(false);

    const accessorDescriptor = Object.getOwnPropertyDescriptor(
      DecoratedRepo,
      "doubled"
    );
    expect(accessorDescriptor?.get).toBe(
      Object.getOwnPropertyDescriptor(RepoSource, "doubled")?.get
    );
    expect(accessorDescriptor?.set).toBe(
      Object.getOwnPropertyDescriptor(RepoSource, "doubled")?.set
    );

    expect(DecoratedRepo.method()).toBe("repo:6");
    expect(DecoratedRepo.doubled).toBe(12);
    DecoratedRepo.doubled = 20;
    expect((DecoratedRepo as any).assigned).toBe(20);
    expect((originalRepo as any).assigned).toBeUndefined();

    expect(DecoratedRepo.bump()).toBe(7);
    expect(DecoratedRepo.count).toBe(7);
    expect(originalRepo.count).toBe(6);

    expect(Object.getOwnPropertyDescriptor(DecoratedRepo, "name")).toEqual({
      value: "RepoSource",
      writable: false,
      enumerable: true,
      configurable: true,
    });

    const adapter = new RamAdapter();
    const repo = new DecoratedRepo(adapter as any, RepoStaticModel);
    expect(repo).toBeInstanceOf(DecoratedRepo);
    expect(repo).toBeInstanceOf(originalRepo);
    expect(
      Object.getOwnPropertyDescriptor(repo, DBKeys.CLASS)?.value
    ).toBe(RepoStaticModel);
  });
});
