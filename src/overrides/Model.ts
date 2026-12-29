import { Constructor } from "@decaf-ts/decoration";
import { OperationKeys } from "@decaf-ts/db-decorators";
import "@decaf-ts/decorator-validation";
import { ModelErrorDefinition } from "@decaf-ts/decorator-validation";
import { SequenceOptions } from "../interfaces/SequenceOptions";
import type { ExtendedRelationsMetadata } from "../model/types";
import { IndexMetadata } from "../repository/types";

declare module "@decaf-ts/decorator-validation" {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  export namespace Model {
    /**
     * @description Gets all relation properties defined on a model.
     * @summary Retrieves the names of all properties marked as relations in the model hierarchy.
     * @template M - The model type that extends Model.
     * @param {M | Constructor<M>} model - The model instance or constructor.
     * @param {string[]} existingRelations - Optional parameter, the existing relations to be included.
     * @return {string[]} An array of property names that are relations.
     */
    function nestedRelations<M extends Model>(
      model: Constructor<M> | M,
      existingRelations?: string[]
    ): string[];

    function fromTable<M extends Model>(tableName: string): Constructor<M>;

    /**
     * @description Gets all relation properties defined on a model.
     * @summary Retrieves the names of all properties marked as relations in the model hierarchy.
     * @template M - The model type that extends Model.
     * @param {M | Constructor<M>} model - The model instance or constructor.
     * @return {string[]} An array of property names that are relations.
     */
    function relations<M extends Model>(m: Constructor<M> | M): string[];

    /**
     * @description Gets all relation properties defined on a model.
     * @summary Retrieves the names of all properties marked as relations in the model hierarchy.
     * @template M - The model type that extends Model.
     * @param {M | Constructor<M>} model - The model instance or constructor.
     * @return {string[]} An array of property names that are relations.
     */
    function relations<M extends Model>(
      m: Constructor<M> | M,
      prop: keyof M
    ): ExtendedRelationsMetadata;

    /**
     * @description Gets all relation properties defined on a model.
     * @summary Retrieves the names of all properties marked as relations in the model hierarchy.
     * @template M - The model type that extends Model.
     * @param {M | Constructor<M>} model - The model instance or constructor.
     * @return {string[]} An array of property names that are relations.
     */
    function generated<M extends Model>(
      m: Constructor<M> | M,
      prop: keyof M
    ): boolean;

    /**
     * @description Gets the `createdBy` property key for a model.
     * @summary Reads the `@createdBy()` metadata for a model and returns the
     * property that stores the creating identity. This is a retained
     * `Model`-level alias of `Metadata.createdBy`.
     * @template M The model type that extends Model.
     * @param {Constructor<M> | M} m - The model instance or constructor.
     * @returns {string} The `createdBy` property key.
     * @throws {InternalError} If the model has no `@createdBy()` metadata.
     */
    function createdBy<M extends Model>(m: Constructor<M> | M): keyof M;

    /**
     * @description Gets the `updatedBy` property key for a model.
     * @summary Reads the `@updatedBy()` metadata for a model and returns the
     * property that stores the updating identity. This is a retained
     * `Model`-level alias of `Metadata.updatedBy`.
     * @template M The model type that extends Model.
     * @param {Constructor<M> | M} m - The model instance or constructor.
     * @returns {string} The `updatedBy` property key.
     * @throws {InternalError} If the model has no `@updatedBy()` metadata.
     */
    function updatedBy<M extends Model>(m: Constructor<M> | M): keyof M;

    function defaultQueryAttributes<M extends Model>(
      m: Constructor<M> | M,
      useDefault?: boolean
    ): string[];

    /**
     * @description Gets all relation properties defined on a model.
     * @summary Retrieves the names of all properties marked as relations in the model hierarchy.
     * @template M - The model type that extends Model.
     * @param {M | Constructor<M>} model - The model instance or constructor.
     * @return {string[]} An array of property names that are relations.
     */
    function relations<M extends Model>(
      m: Constructor<M> | M,
      prop?: keyof M
    ): string[] | ExtendedRelationsMetadata;

    /**
     * @description Gets all indexes defined on a model.
     * @summary Retrieves all index metadata from a model's property decorators.
     * @template M - The model type that extends Model.
     * @param {M | Constructor<M>} model - The model instance or constructor.
     * @return {Record<string, Record<string, IndexMetadata>>} A nested record of property names to index metadata.
     */
    function indexes<M extends Model>(
      model: M | Constructor<M>
    ): Record<string, Record<string, IndexMetadata>>;

    /**
     * @description Gets sequence options for a model's primary key.
     * @summary Retrieves the sequence configuration for a model's primary key from metadata.
     * @template M - The model type that extends Model.
     * @param {M} model - The model instance.
     * @return {SequenceOptions} The sequence options for the model's primary key.
     * @throws {InternalError} If no sequence options are defined for the model.
     */
    function sequenceFor<M extends Model<boolean>>(
      model: Constructor<M> | M,
      property?: keyof M
    ): SequenceOptions;

    /**
     * @description Generates a sequence name for a model
     * @summary Creates a standardized sequence name by combining the table name with additional arguments
     * @template M - Type that extends Model
     * @param {M | Constructor<M>} model - The model instance or constructor to generate the sequence name for
     * @param {...string} args - Additional string arguments to append to the sequence name
     * @return {string} The generated sequence name
     */
    function sequenceName<M extends Model>(
      model: M | Constructor<M>,
      ...args: string[]
    ): string;
    /**
     * @description Gets the table name for a model
     * @summary Retrieves the table name associated with a model by checking metadata or falling back to the constructor name
     * @template M - Type that extends Model
     * @param {M | Constructor<M>} model - The model instance or constructor to get the table name for
     * @return {string} The table name for the model
     */
    function tableName<M extends Model<boolean>>(
      model: Constructor<M> | M
    ): string;
    function columnName<M extends Model<boolean>>(
      model: Constructor<M> | M,
      prop: keyof M
    ): string;
    /**
     * @description Gets the properties excluded from validation for an operation.
     * @summary Resolves the model constructor from an instance or constructor and
     * delegates to `Metadata.validationExceptions`, collecting the
     * `@noValidateOn*()` property names for `op` and, for create/update
     * operations, nested relation paths. The returned array is deduplicated.
     * @template M The model type that extends Model.
     * @param {Constructor<M> | M} m - The model instance or constructor.
     * @param {OperationKeys.CREATE | OperationKeys.UPDATE | string} op - The persistence operation being validated.
     * @returns {string[]} Property names excluded from validation for `op`.
     */
    function nonValidatableFor<M extends Model<boolean>>(
      m: Constructor<M> | M,
      op: OperationKeys.CREATE | OperationKeys.UPDATE | string
    ): string[];

    /**
     * @description Validates a model instance for a persistence operation.
     * @summary Runs the model's validation (`Model.hasErrors`) while ignoring
     * the properties excluded by `Model.nonValidatableFor` for `op`. Async models
     * (when `isAsync()` returns `true`) return a `Promise`; a constructor input
     * returns `undefined` without validating.
     * @template M The model type that extends Model.
     * @param {Constructor<M> | M} m - The model instance or constructor.
     * @param {OperationKeys.CREATE | OperationKeys} op - The persistence operation being validated.
     * @returns {ModelErrorDefinition | undefined | Promise<ModelErrorDefinition | undefined>} The validation errors, a promise resolving to them for async models, or `undefined` for a constructor input.
     */
    function validateOn<M extends Model<boolean>>(
      m: Constructor<M> | M,
      op: OperationKeys.CREATE | OperationKeys
    ): M extends Model<true>
      ? Promise<ModelErrorDefinition | undefined>
      : ModelErrorDefinition | undefined;
    function generatedBySequence<M extends Model>(
      model: M | Constructor<M>,
      prop?: keyof M
    ): boolean;
  }
}
