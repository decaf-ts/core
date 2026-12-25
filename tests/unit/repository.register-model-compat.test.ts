import { it } from "@decaf-ts/for-testing";
import "reflect-metadata";
import { Adapter, Repository } from "../../src";
import { DefaultFlavour, uses, type Constructor } from "@decaf-ts/decoration";
import {
  Model,
  model,
  type ModelArg,
} from "@decaf-ts/decorator-validation";

@model()
class DirectWithoutRegisterModelModel extends Model {
  constructor(arg?: ModelArg<DirectWithoutRegisterModelModel>) {
    super(arg);
  }
}

@model()
class ForModelWithoutRegisterModelModel extends Model {
  constructor(arg?: ModelArg<ForModelWithoutRegisterModelModel>) {
    super(arg);
  }
}

@model()
class DirectWithRegisterModelModel extends Model {
  constructor(arg?: ModelArg<DirectWithRegisterModelModel>) {
    super(arg);
  }
}

@model()
class ForModelWithRegisterModelModel extends Model {
  constructor(arg?: ModelArg<ForModelWithRegisterModelModel>) {
    super(arg);
  }
}

type Cache = Record<string, unknown>;

const modelClasses: Constructor<Model>[] = [
  DirectWithoutRegisterModelModel,
  ForModelWithoutRegisterModelModel,
  DirectWithRegisterModelModel,
  ForModelWithRegisterModelModel,
];

const repositoryCache = () =>
  (Repository as unknown as { _cache: Cache })._cache;

const adapterCache = () => (Adapter as unknown as { _cache: Cache })._cache;

const replaceCache = (target: Cache, snapshot: Cache) => {
  Object.keys(target).forEach((key) => delete target[key]);
  Object.assign(target, snapshot);
};

describe("Repository adapter.registerModel compatibility", () => {
  let repositorySnapshot: Cache;
  let adapterSnapshot: Cache;
  let previousCurrentFlavour: string | undefined;

  beforeEach(() => {
    repositorySnapshot = { ...repositoryCache() };
    adapterSnapshot = { ...adapterCache() };
    previousCurrentFlavour = (Adapter as unknown as {
      _currentFlavour?: string;
    })._currentFlavour;
  });

  afterEach(() => {
    replaceCache(repositoryCache(), repositorySnapshot);
    replaceCache(adapterCache(), adapterSnapshot);
    (Adapter as unknown as { _currentFlavour?: string })._currentFlavour =
      previousCurrentFlavour;
    modelClasses.forEach((clazz) => uses(DefaultFlavour)(clazz));
  });

  it("constructs a Repository when the adapter-like double lacks registerModel", () => {
    const alias = "register-model-compat-direct-none";
    const adapter = { alias, flavour: alias };

    expect("registerModel" in adapter).toBe(false);

    let repo: Repository<DirectWithoutRegisterModelModel, any> | undefined;
    expect(() => {
      repo = new Repository(adapter as any, DirectWithoutRegisterModelModel);
    }).not.toThrow();

    expect(repo).toBeInstanceOf(Repository);
  });

  it("resolves Repository.forModel when the registered adapter-like double lacks registerModel", () => {
    const flavour = "register-model-compat-for-model-none";
    const adapter = {
      alias: flavour,
      flavour,
      repository: () => Repository,
    };
    adapterCache()[flavour] = adapter;

    expect("registerModel" in adapter).toBe(false);

    let repo: Repository<ForModelWithoutRegisterModelModel, any> | undefined;
    expect(() => {
      repo = Repository.forModel(
        ForModelWithoutRegisterModelModel,
        flavour
      ) as Repository<ForModelWithoutRegisterModelModel, any>;
    }).not.toThrow();

    expect(repo).toBeInstanceOf(Repository);
  });

  it("invokes adapter.registerModel with the model constructor when implemented", () => {
    const alias = "register-model-compat-direct-hook";
    const registerModel = jest.fn();
    const adapter = { alias, flavour: alias, registerModel };

    const repo = new Repository(
      adapter as any,
      DirectWithRegisterModelModel
    );

    expect(repo).toBeInstanceOf(Repository);
    expect(registerModel).toHaveBeenCalledTimes(1);
    expect(registerModel).toHaveBeenCalledWith(DirectWithRegisterModelModel);
  });

  it("forwards the model constructor to registerModel through Repository.forModel", () => {
    const flavour = "register-model-compat-for-model-hook";
    const registerModel = jest.fn();
    const adapter = {
      alias: flavour,
      flavour,
      repository: () => Repository,
      registerModel,
    };
    adapterCache()[flavour] = adapter;

    const repo = Repository.forModel(
      ForModelWithRegisterModelModel,
      flavour
    );

    expect(repo).toBeInstanceOf(Repository);
    expect(registerModel).toHaveBeenCalledTimes(1);
    expect(registerModel).toHaveBeenCalledWith(ForModelWithRegisterModelModel);
  });
});
