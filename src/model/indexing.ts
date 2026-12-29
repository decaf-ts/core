import { IndexMetadata } from "../repository/types";
import { OrderDirection } from "../repository/constants";
import { INDEX_SELF, PersistenceKeys } from "../persistence/constants";
import { Decoration, propMetadata } from "@decaf-ts/decoration";
import { Metadata } from "@decaf-ts/decoration";

/**
 * @description Creates an index on a model property for improved query performance
 * @summary Decorator that marks a property to be indexed in the database, optionally with specific directions and compositions
 * @param {OrderDirection[]} [directions] - Optional array of sort directions for the index
 * @param {string[]} [compositions] - Optional array of property names to create a composite index
 * @return {Function} A decorator function that can be applied to a class property
 * @function index
 * @category Property Decorators
 */
export function index(): ReturnType<typeof propMetadata>;
/**
 * @description Declares an index on the model for the provided property configuration.
 * @summary Declares an index on the model for the provided property configuration.
 * @param {any} name - The name input.
 * @returns {any} The resulting value.
 */
export function index(name: string): ReturnType<typeof propMetadata>;
/**
 * @description Declares an index on the model with the provided properties and options.
 * @summary Declares an index on the model with the provided properties and options.
 * @param {any} directions - The directions input.
 * @returns {any} The resulting value.
 */
export function index(
  directions: OrderDirection[]
): ReturnType<typeof propMetadata>;
/**
 * @description Declares an index on the model using the provided index specification.
 * @summary Declares an index on the model using the provided index specification.
 * @param {any} directions - The directions input.
 * @param {any} name - The name input.
 * @returns {any} The resulting value.
 */
export function index(
  directions: OrderDirection[],
  name: string
): ReturnType<typeof propMetadata>;
/**
 * @description Declares an index on the model for the given properties and configuration.
 * @summary Declares an index on the model for the given properties and configuration.
 * @param {any} directions - The directions input.
 * @param {any} compositions - The compositions input.
 * @returns {any} The resulting value.
 */
export function index(
  directions: OrderDirection[],
  compositions: string[]
): ReturnType<typeof propMetadata>;
/**
 * @description Declares an index on the model with ordering and uniqueness options.
 * @summary Declares an index on the model with ordering and uniqueness options.
 * @param {any} directions - The directions input.
 * @param {any} compositions - The compositions input.
 * @returns {any} The resulting value.
 */
export function index(
  directions: readonly OrderDirection[],
  compositions: readonly string[]
): ReturnType<typeof propMetadata>;
/**
 * @description Declares an index on the model using the provided index metadata.
 * @summary Declares an index on the model using the provided index metadata.
 * @param {any} directions - The directions input.
 * @param {any} compositions - The compositions input.
 * @param {any} name - The name input.
 * @returns {any} The resulting value.
 */
export function index(
  directions: readonly OrderDirection[],
  compositions: readonly string[],
  name: string
): ReturnType<typeof propMetadata>;
/**
 * @description Declares an index on the model from the given property list.
 * @summary Declares an index on the model from the given property list.
 * @param {any} compositions - The compositions input.
 * @returns {any} The resulting value.
 */
export function index(compositions: string[]): ReturnType<typeof propMetadata>;
/**
 * @description Declares an index on the model using the provided specification object.
 * @summary Declares an index on the model using the provided specification object.
 * @param {any} compositions - The compositions input.
 * @param {any} name - The name input.
 * @returns {any} The resulting value.
 */
export function index(
  compositions: string[],
  name: string
): ReturnType<typeof propMetadata>;
/**
 * @description Declares an index on the model with the supplied configuration.
 * @summary Declares an index on the model with the supplied configuration.
 * @param {any} directions - The directions input.
 * @param {any} compositions - The compositions input.
 * @param {any} name - The name input.
 * @returns {any} The resulting value.
 */
export function index(
  directions?: readonly OrderDirection[] | readonly string[] | string,
  compositions?: readonly string[] | string,
  name?: string
) {
  function index(
    directions?: OrderDirection[] | string[] | string,
    compositions?: string[] | string,
    name?: string
  ) {
    return function index(obj: any, attr: any) {
      if (typeof directions === "string") {
        name = directions;
        directions = undefined;
        compositions = undefined;
      }
      if (typeof compositions === "string") {
        name = compositions;
        compositions = undefined;
      }
      if (!compositions && directions) {
        if (
          directions.find(
            (d) => ![OrderDirection.ASC, OrderDirection.DSC].includes(d as any)
          )
        ) {
          compositions = directions as string[];
          directions = undefined;
        }
      }

      const variant =
        compositions && compositions.length
          ? compositions.join("_")
          : INDEX_SELF;

      return propMetadata(
        Metadata.key(PersistenceKeys.INDEX, attr, variant),
        {
          directions: directions,
          compositions: compositions,
          name: name,
        } as IndexMetadata
      )(obj, attr);
    };
  }

  return Decoration.for(PersistenceKeys.INDEX)
    .define({
      decorator: index,
      args: [directions, compositions, name],
    })
    .apply();
}
