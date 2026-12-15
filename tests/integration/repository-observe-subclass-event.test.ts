import { OperationKeys } from "@decaf-ts/db-decorators";
import { uses } from "@decaf-ts/decoration";
import {
  model,
  Model,
  ModelArg,
  required,
} from "@decaf-ts/decorator-validation";
import { pk, Repository, table } from "../../src";
import { RamAdapter, RamFlavour } from "../../src/ram";

RamAdapter.decoration();

/**
 * Regression reproduction for the PTP frontend bug.
 *
 * `Token` is the shared model and `TokenModel` is the UI-only subclass used by
 * the list. Both live on the same table. Only the subclass repository observes
 * events; a create through the base repository must still reach it.
 */
@uses(RamFlavour)
@table("tst_observer_subclass_token")
@model()
class Token extends Model {
  @pk()
  id!: number;

  @required()
  name!: string;

  constructor(arg?: ModelArg<Token>) {
    super(arg);
  }
}

@table("tst_observer_subclass_token")
@model()
class TokenModel extends Token {
  constructor(arg?: ModelArg<TokenModel>) {
    super(arg);
  }
}

describe("Repository.observe subclass events (RamAdapter)", () => {
  it("notifies the subclass observer when the base model is created", async () => {
    const adapter = new RamAdapter();
    const baseRepo = new Repository<Token, RamAdapter>(adapter, Token, true);
    const uiRepo = new Repository<TokenModel, RamAdapter>(
      adapter,
      TokenModel,
      true
    );

    const baseMock = jest.fn();
    const uiMock = jest.fn();
    baseRepo.observe({ refresh: baseMock });
    uiRepo.observe({ refresh: uiMock });

    const created = await baseRepo.create(
      new Token({ id: 1, name: "ptp-repro" })
    );
    expect(created).toBeDefined();
    await new Promise((resolve) => setTimeout(resolve, 100));

    expect(baseMock).toHaveBeenCalled();
    expect(baseMock.mock.calls[0][1]).toBe(OperationKeys.CREATE);
    expect(uiMock).toHaveBeenCalled();
    expect(uiMock.mock.calls[0][1]).toBe(OperationKeys.CREATE);
  });

  it("notifies the observer when a remote event identifies the model by name", async () => {
    const adapter = new RamAdapter(undefined, "observer-subclass-remote");
    const uiRepo = new Repository<TokenModel, RamAdapter>(
      adapter,
      TokenModel,
      true
    );

    const uiMock = jest.fn();
    uiRepo.observe({ refresh: uiMock });

    const ctx = await adapter.context(OperationKeys.CREATE, {}, Token);
    await adapter.updateObservers(
      Token.name,
      OperationKeys.CREATE,
      1,
      ctx
    );
    await new Promise((resolve) => setTimeout(resolve, 100));

    expect(uiMock).toHaveBeenCalled();
    expect(uiMock.mock.calls[0][1]).toBe(OperationKeys.CREATE);
  });

  it("matches event filters by table name and by model name", async () => {
    const adapter = new RamAdapter(undefined, "observer-subclass-filters");
    const uiRepo = new Repository<TokenModel, RamAdapter>(
      adapter,
      TokenModel,
      true
    );
    const ctx = await adapter.context(OperationKeys.CREATE, {}, Token);
    const filter = uiRepo.filters.onlyOnCreate;

    expect(
      filter("tst_observer_subclass_token", OperationKeys.CREATE, 1, ctx)
    ).toBe(true);
    expect(filter(Token.name, OperationKeys.CREATE, 1, ctx)).toBe(true);
    expect(filter(Token, OperationKeys.CREATE, 1, ctx)).toBe(true);
    expect(filter("unrelated", OperationKeys.CREATE, 1, ctx)).toBe(false);
    expect(filter(Token.name, OperationKeys.UPDATE, 1, ctx)).toBe(false);
  });
});
