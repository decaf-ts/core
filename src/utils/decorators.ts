import {
  apply,
  Constructor,
  Decoration,
  metadata,
  Metadata,
  methodMetadata,
  prop as property,
} from "@decaf-ts/decoration";
import { inject, injectable } from "@decaf-ts/injectable-decorators";
import type { InjectOptions } from "@decaf-ts/injectable-decorators";
import { PersistenceKeys } from "../persistence//constants";
import type { ModelConstructor } from "@decaf-ts/decorator-validation";
import type { CrudOperations } from "@decaf-ts/db-decorators";
import { injectableServiceKey, isOperationBlocked } from "./utils";
import { OperationKeys } from "@decaf-ts/db-decorators";
import { ModelService } from "../services/ModelService";
import { DecafRouteDecOptions, HttpVerbs } from "./types";

function OperationGuard(op: CrudOperations) {
  return function (target: any, _propertyKey?: any, descriptor?: any) {
    const original = descriptor.value;
    descriptor.value = function (...args: any[]) {
      const ModelConstr = (this as ModelService<any, any>).class;
      if (ModelConstr && isOperationBlocked(ModelConstr, op)) {
        const name = ModelConstr?.name ?? "Model";
        throw new Error(
          `Operation "${op}" is blocked by @BlockOperations for ${name}.`
        );
      }
      return original.apply(this, args);
    };
    return descriptor;
  };
}

/**
 * @description HTTP route decorator that exposes a create operation.
 * @summary HTTP route decorator that exposes a create operation.
 */
export const create = () => OperationGuard(OperationKeys.CREATE);
/**
 * @description HTTP route decorator that exposes a read operation.
 * @summary HTTP route decorator that exposes a read operation.
 */
export const read = () => OperationGuard(OperationKeys.READ);
/**
 * @description HTTP route decorator that exposes an update operation.
 * @summary HTTP route decorator that exposes an update operation.
 */
export const update = () => OperationGuard(OperationKeys.UPDATE);
/**
 * @description HTTP route decorator that exposes a delete operation.
 * @summary HTTP route decorator that exposes a delete operation.
 */
export const del = () => OperationGuard(OperationKeys.DELETE);

/**
 * @description Registers or injects a model service, depending on where it is applied.
 * @summary On a class, marks the class as a boot-safe singleton service injectable and records its persistence service key. On a property, resolves and injects the service, forwarding `options` to {@link inject} so the injection resolution policy (for example `Inject.fresh()` or `Inject.scoped(...)`) can be selected. A method/descriptor form is also handled by delegating to {@link inject}.
 * @param {string | ModelConstructor<any>} [key] Service key. Defaults to the class for the class form and to the property type for the property form.
 * @param {Partial<InjectOptions>} [options] Injection options forwarded to {@link inject} for the property form (for example `Inject.fresh()`); ignored by the class form, which always registers a singleton.
 * @return {function(any, any, any): any} A decorator that either registers the service class or injects the service property.
 * @memberOf module:core
 * @example
 * ```typescript
 * // class form: boot-safe singleton registration
 * @service(UploadService)
 * class UploadServiceImpl {}
 *
 * // property form: forward the resolution policy to @inject
 * class Uploader {
 *   @service("UploadSession", Inject.fresh())
 *   private session!: UploadSession;
 * }
 * ```
 */
export function service(
  key?: string | ModelConstructor<any>,
  options?: Partial<InjectOptions>
) {
  return function service(target: any, prop?: any, descriptor?: any) {
    if (!descriptor && !prop) {
      // class
      key = key || target;
    } else {
      property()(target, prop);
      // property
      key = key || Metadata.type(target.constructor, prop);
    }

    key = injectableServiceKey(key as any);

    const decs = [];
    if (descriptor && typeof descriptor.value === "number") {
      decs.push(options ? inject(key, options) : inject(key));
    } else if (!descriptor && !prop) {
      Metadata.set(PersistenceKeys.SERVICE, key, target);
      decs.push(
        injectable(key, {
          singleton: true,
          callback: (inst: any) =>
            Object.defineProperty(inst, "name", {
              enumerable: true,
              configurable: false,
              writable: false,
              value: key,
            }),
        })
      );
    } else if (!descriptor) {
      decs.push(options ? inject(key, options) : inject(key));
    } else throw new Error("Invalid decorator usage. Should be impossible");

    // decs.push(metadata(PersistenceKeys.SERVICE, key));
    return apply(...decs)(target, prop, descriptor);
  };
}

/**
 * @description Decorator that protects a route with authentication and optional authorization checks.
 * @summary Decorator that protects a route with authentication and optional authorization checks.
 * @param {any} model - The model input.
 * @returns {any} The resulting value.
 */
export function auth(model: string | Constructor) {
  const decorationKey = PersistenceKeys.AUTH;

  function auth(model: string | Constructor) {
    return metadata(decorationKey, model);
  }

  return Decoration.for(decorationKey)
    .define({
      decorator: auth,
      args: [model],
    })
    .apply();
}

/**
 * A decorator function that sets the roles required for authentication and authorization to the model in NestJS.
 *
 * @param roles - An array of role names required for access.
 *
 * @returns - A function that applies the role decorators to the target.
 *
 * @example
 * ```typescript
 * @model('users')
 * @Roles(['admin'])
 * export class UserModel {
 *  //...
 * }
 *
 */
export const roles = (roles: string[]) => {
  return metadata(PersistenceKeys.AUTH_ROLE, roles);
};

/**
 * @description Decorator that registers a controller method as an HTTP route.
 * @summary Decorator that registers a controller method as an HTTP route.
 * @param {any} httpMethod - The httpMethod input.
 * @param {any} path - The path input.
 * @returns {any} The resulting value.
 */
export function route(httpMethod: HttpVerbs, path: string) {
  const key = PersistenceKeys.DECAF_ROUTE;
  function route() {
    return function route(obj: object, prop?: any, descriptor?: any) {
      const options: DecafRouteDecOptions = {
        path: path,
        httpMethod: httpMethod,
        handler: descriptor,
      };

      return apply(methodMetadata(Metadata.key(key, prop), options))(
        obj,
        prop,
        descriptor
      );
    };
  }

  return Decoration.for(key)
    .define({
      decorator: route,
      args: [],
    })
    .apply();
}
