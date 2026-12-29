/**
 * @description Core `ModelBuilder` and `AttributeBuilder` helper registrations
 * @summary Defines the persistence-aware builder convenience methods and
 * registers them into the shared `Metadata` decorator categories at import
 * time. Every `builderFunctions` helper is registered under
 * `DecoratorCategories.MODEL_BUILDER`; every `attributeFunctions` helper is
 * registered under `DecoratorCategories.ATTRIBUTE_BUILDER` so
 * `@decaf-ts/decorator-validation` discovers them automatically. Importing
 * `@decaf-ts/core` (or this module's side-effect entry in
 * `package.json#sideEffects`) runs these registrations.
 * @memberOf module:core
 */
import "@decaf-ts/decorator-validation";
import { DecoratorCategories, Metadata } from "@decaf-ts/decoration";
import {
  column,
  createdAt,
  createdBy,
  manyToMany,
  manyToOne,
  noValidateOn,
  noValidateOnCreate,
  noValidateOnCreateUpdate,
  noValidateOnUpdate,
  oneToMany,
  oneToOne,
  table,
  unique,
  updatedAt,
  updatedBy,
} from "../model/decorators";

/**
 * @description Resolves the attribute builder for a model property
 * @summary Returns the existing `AttributeBuilder` stored on the builder's
 * attributes map when present, otherwise creates one by delegating to
 * `builder.attribute(attr, Object)`. This keeps repeated decorator calls for
 * the same property attached to one attribute builder.
 * @param {any} builder - The `ModelBuilder` instance being extended.
 * @param {any} attr - The model property key to resolve.
 * @returns {any} The existing or newly created attribute builder for `attr`.
 * @function ensureAttributeBuilder
 * @memberOf module:core
 */
const ensureAttributeBuilder = (builder: any, attr: any) => {
  const attributes = builder.attributes as Map<any, any> | undefined;
  if (attributes?.has(attr)) return attributes.get(attr);
  return builder.attribute(attr, Object);
};

/**
 * @description Applies a property decorator to a model builder attribute
 * @summary Ensures the attribute builder for `attr` exists, applies
 * `decorator` to it, and returns the originating `ModelBuilder` so builder
 * calls remain chainable.
 * @param {any} builder - The `ModelBuilder` instance being extended.
 * @param {any} attr - The model property key receiving the decorator.
 * @param {PropertyDecorator} decorator - The property decorator to apply.
 * @returns {any} The original `ModelBuilder` instance for chaining.
 * @function applyAttributeDecorator
 * @memberOf module:core
 */
const applyAttributeDecorator = (
  builder: any,
  attr: any,
  decorator: PropertyDecorator
) => {
  ensureAttributeBuilder(builder, attr).decorate(decorator);
  return builder;
};

/**
 * @description Collection of core persistence decorators exposed as chainable `ModelBuilder` methods
 * @summary Keys of this map are registered into the `Metadata`
 * `DecoratorCategories.MODEL_BUILDER` category at import time so
 * `@decaf-ts/decorator-validation` exposes them on every `ModelBuilder`
 * instance.
 * @constant builderFunctions
 * @memberOf module:core
 */
const builderFunctions: Record<string, (this: any, ...args: any[]) => any> = {};

/**
 * @description Sets the database table name for the model being built
 * @summary Applies the `@table()` class decorator to the built model and
 * returns the builder for chaining.
 * @template M - The model type under construction.
 * @param {string} tableName - The database table name.
 * @returns {ModelBuilder<M>} The builder instance for chaining.
 * @function table
 * @memberOf module:core
 */
builderFunctions.table = function (tableName: string) {
  this.decorateClass(table(tableName));
  return this;
};

/**
 * @description Marks a model property as unique
 * @summary Ensures the attribute builder for `attr` exists, applies the
 * `@unique()` property decorator, and returns the builder for chaining.
 * @template M - The model type under construction.
 * @param {string} attr - The model property key to mark as unique.
 * @returns {ModelBuilder<M>} The builder instance for chaining.
 * @function unique
 * @memberOf module:core
 */
builderFunctions.unique = function (attr: any) {
  return applyAttributeDecorator(this, attr, unique());
};

/**
 * @description Marks a model property as the `createdBy` ownership property
 * @summary Ensures the attribute builder for `attr` exists, applies the
 * `@createdBy()` property decorator, and returns the builder for chaining.
 * @template M - The model type under construction.
 * @param {string} attr - The model property key storing the creating identity.
 * @returns {ModelBuilder<M>} The builder instance for chaining.
 * @function createdBy
 * @memberOf module:core
 */
builderFunctions.createdBy = function (attr: any) {
  return applyAttributeDecorator(this, attr, createdBy());
};

/**
 * @description Marks a model property as the `updatedBy` ownership property
 * @summary Ensures the attribute builder for `attr` exists, applies the
 * `@updatedBy()` property decorator, and returns the builder for chaining.
 * @template M - The model type under construction.
 * @param {string} attr - The model property key storing the updating identity.
 * @returns {ModelBuilder<M>} The builder instance for chaining.
 * @function updatedBy
 * @memberOf module:core
 */
builderFunctions.updatedBy = function (attr: any) {
  return applyAttributeDecorator(this, attr, updatedBy());
};

/**
 * @description Marks a model property as the creation timestamp
 * @summary Ensures the attribute builder for `attr` exists, applies the
 * `@createdAt()` property decorator, and returns the builder for chaining.
 * @template M - The model type under construction.
 * @param {string} attr - The model property key storing the creation timestamp.
 * @returns {ModelBuilder<M>} The builder instance for chaining.
 * @function createdAt
 * @memberOf module:core
 */
builderFunctions.createdAt = function (attr: any) {
  return applyAttributeDecorator(this, attr, createdAt());
};

/**
 * @description Marks a model property as the update timestamp
 * @summary Ensures the attribute builder for `attr` exists, applies the
 * `@updatedAt()` property decorator, and returns the builder for chaining.
 * @template M - The model type under construction.
 * @param {string} attr - The model property key storing the update timestamp.
 * @returns {ModelBuilder<M>} The builder instance for chaining.
 * @function updatedAt
 * @memberOf module:core
 */
builderFunctions.updatedAt = function (attr: any) {
  return applyAttributeDecorator(this, attr, updatedAt());
};

/**
 * @description Declares a one-to-one relation on a model property
 * @summary Ensures the attribute builder for `attr` exists, applies the
 * `@oneToOne()` property decorator with the supplied relation options, and
 * returns the builder for chaining.
 * @template M - The model type under construction.
 * @param {string} attr - The model property key holding the relation.
 * @param {any} clazz - The related model constructor or a factory returning it.
 * @param {any} [cascade] - Optional cascade configuration; uses the decorator default when omitted.
 * @param {boolean} [populate] - Optional population flag; uses the decorator default when omitted.
 * @param {any} [joinColumnOpts] - Optional join column options forwarded to `@oneToOne()`.
 * @param {string} [fk] - Optional foreign key name forwarded to `@oneToOne()`.
 * @returns {ModelBuilder<M>} The builder instance for chaining.
 * @function oneToOne
 * @memberOf module:core
 */
builderFunctions.oneToOne = function (
  attr: any,
  clazz: any,
  cascade?: any,
  populate?: boolean,
  joinColumnOpts?: any,
  fk?: string
) {
  return applyAttributeDecorator(
    this,
    attr,
    oneToOne(clazz, cascade, populate, joinColumnOpts, fk)
  );
};

/**
 * @description Declares a one-to-many relation on a model property
 * @summary Ensures the attribute builder for `attr` exists, applies the
 * `@oneToMany()` property decorator with the supplied relation options, and
 * returns the builder for chaining.
 * @template M - The model type under construction.
 * @param {string} attr - The model property key holding the relation.
 * @param {any} clazz - The related model constructor or a factory returning it.
 * @param {any} [cascade] - Optional cascade configuration; uses the decorator default when omitted.
 * @param {boolean} [populate] - Optional population flag; uses the decorator default when omitted.
 * @param {any} [joinTableOpts] - Optional join table options forwarded to `@oneToMany()`.
 * @param {string} [fk] - Optional foreign key name forwarded to `@oneToMany()`.
 * @returns {ModelBuilder<M>} The builder instance for chaining.
 * @function oneToMany
 * @memberOf module:core
 */
builderFunctions.oneToMany = function (
  attr: any,
  clazz: any,
  cascade?: any,
  populate?: boolean,
  joinTableOpts?: any,
  fk?: string
) {
  return applyAttributeDecorator(
    this,
    attr,
    oneToMany(clazz, cascade, populate, joinTableOpts, fk)
  );
};

/**
 * @description Declares a many-to-one relation on a model property
 * @summary Ensures the attribute builder for `attr` exists, applies the
 * `@manyToOne()` property decorator with the supplied relation options, and
 * returns the builder for chaining.
 * @template M - The model type under construction.
 * @param {string} attr - The model property key holding the relation.
 * @param {any} clazz - The related model constructor or a factory returning it.
 * @param {any} [cascade] - Optional cascade configuration; uses the decorator default when omitted.
 * @param {boolean} [populate] - Optional population flag; uses the decorator default when omitted.
 * @param {any} [joinTableOpts] - Optional join table options forwarded to `@manyToOne()`.
 * @param {string} [fk] - Optional foreign key name forwarded to `@manyToOne()`.
 * @returns {ModelBuilder<M>} The builder instance for chaining.
 * @function manyToOne
 * @memberOf module:core
 */
builderFunctions.manyToOne = function (
  attr: any,
  clazz: any,
  cascade?: any,
  populate?: boolean,
  joinTableOpts?: any,
  fk?: string
) {
  return applyAttributeDecorator(
    this,
    attr,
    manyToOne(clazz, cascade, populate, joinTableOpts, fk)
  );
};

/**
 * @description Declares a many-to-many relation on a model property
 * @summary Ensures the attribute builder for `attr` exists, applies the
 * `@manyToMany()` property decorator with the supplied relation options, and
 * returns the builder for chaining.
 * @template M - The model type under construction.
 * @param {string} attr - The model property key holding the relation.
 * @param {any} clazz - The related model constructor or a factory returning it.
 * @param {any} [cascade] - Optional cascade configuration; uses the decorator default when omitted.
 * @param {boolean} [populate] - Optional population flag; uses the decorator default when omitted.
 * @param {any} [joinTableOpts] - Optional join table options forwarded to `@manyToMany()`.
 * @param {string} [fk] - Optional foreign key name forwarded to `@manyToMany()`.
 * @returns {ModelBuilder<M>} The builder instance for chaining.
 * @function manyToMany
 * @memberOf module:core
 */
builderFunctions.manyToMany = function (
  attr: any,
  clazz: any,
  cascade?: any,
  populate?: boolean,
  joinTableOpts?: any,
  fk?: string
) {
  return applyAttributeDecorator(
    this,
    attr,
    manyToMany(clazz, cascade, populate, joinTableOpts, fk)
  );
};

/**
 * @description Skips validation for selected operations on a model property
 * @summary Ensures the attribute builder for `attr` exists, applies the
 * `@noValidateOn()` property decorator for the supplied operations, and
 * returns the builder for chaining.
 * @template M - The model type under construction.
 * @param {string} attr - The model property key to exclude from validation.
 * @param {...any} ops - The operation keys for which validation is skipped.
 * @returns {ModelBuilder<M>} The builder instance for chaining.
 * @function noValidateOn
 * @memberOf module:core
 */
builderFunctions.noValidateOn = function (attr: any, ...ops: any[]) {
  return applyAttributeDecorator(this, attr, noValidateOn(...ops));
};

/**
 * @description Skips create-time validation on a model property
 * @summary Ensures the attribute builder for `attr` exists, applies the
 * `@noValidateOnCreate()` property decorator, and returns the builder for
 * chaining.
 * @template M - The model type under construction.
 * @param {string} attr - The model property key to exclude from create validation.
 * @returns {ModelBuilder<M>} The builder instance for chaining.
 * @function noValidateOnCreate
 * @memberOf module:core
 */
builderFunctions.noValidateOnCreate = function (attr: any) {
  return applyAttributeDecorator(this, attr, noValidateOnCreate());
};

/**
 * @description Skips update-time validation on a model property
 * @summary Ensures the attribute builder for `attr` exists, applies the
 * `@noValidateOnUpdate()` property decorator, and returns the builder for
 * chaining.
 * @template M - The model type under construction.
 * @param {string} attr - The model property key to exclude from update validation.
 * @returns {ModelBuilder<M>} The builder instance for chaining.
 * @function noValidateOnUpdate
 * @memberOf module:core
 */
builderFunctions.noValidateOnUpdate = function (attr: any) {
  return applyAttributeDecorator(this, attr, noValidateOnUpdate());
};

/**
 * @description Skips create-time and update-time validation on a model property
 * @summary Ensures the attribute builder for `attr` exists, applies the
 * `@noValidateOnCreateUpdate()` property decorator, and returns the builder for
 * chaining.
 * @template M - The model type under construction.
 * @param {string} attr - The model property key to exclude from create and update validation.
 * @returns {ModelBuilder<M>} The builder instance for chaining.
 * @function noValidateOnCreateUpdate
 * @memberOf module:core
 */
builderFunctions.noValidateOnCreateUpdate = function (attr: any) {
  return applyAttributeDecorator(this, attr, noValidateOnCreateUpdate());
};

/**
 * @description Collection of core persistence decorators exposed as chainable `AttributeBuilder` methods
 * @summary Keys of this map are registered into the `Metadata`
 * `DecoratorCategories.ATTRIBUTE_BUILDER` category at import time so
 * `@decaf-ts/decorator-validation` exposes them on every `AttributeBuilder`
 * instance.
 * @constant attributeFunctions
 * @memberOf module:core
 */
const attributeFunctions: Record<string, (this: any, ...args: any[]) => any> = {};

/**
 * @description Assigns a database column name to the current model attribute
 * @summary Applies the `@column()` property decorator to the attribute under
 * construction and returns the attribute builder for chaining.
 * @template M - The model type whose attribute is being configured.
 * @param {string} [columnName] - Optional column name; uses the decorator default when omitted.
 * @returns {AttributeBuilder<M, any, any>} The attribute builder instance for chaining.
 * @function column
 * @memberOf module:core
 */
attributeFunctions.column = function (columnName?: string) {
  this.decorate(column(columnName));
  return this;
};

/**
 * @description Marks the current model attribute as unique
 * @summary Applies the `@unique()` property decorator to the attribute under
 * construction and returns the attribute builder for chaining.
 * @template M - The model type whose attribute is being configured.
 * @returns {AttributeBuilder<M, any, any>} The attribute builder instance for chaining.
 * @function unique
 * @memberOf module:core
 */
attributeFunctions.unique = function () {
  this.decorate(unique());
  return this;
};

/**
 * @description Marks the current attribute as the `createdBy` ownership property
 * @summary Applies the `@createdBy()` property decorator to the attribute under
 * construction and returns the attribute builder for chaining.
 * @template M - The model type whose attribute is being configured.
 * @returns {AttributeBuilder<M, any, any>} The attribute builder instance for chaining.
 * @function createdBy
 * @memberOf module:core
 */
attributeFunctions.createdBy = function () {
  this.decorate(createdBy());
  return this;
};

/**
 * @description Marks the current attribute as the `updatedBy` ownership property
 * @summary Applies the `@updatedBy()` property decorator to the attribute under
 * construction and returns the attribute builder for chaining.
 * @template M - The model type whose attribute is being configured.
 * @returns {AttributeBuilder<M, any, any>} The attribute builder instance for chaining.
 * @function updatedBy
 * @memberOf module:core
 */
attributeFunctions.updatedBy = function () {
  this.decorate(updatedBy());
  return this;
};

/**
 * @description Marks the current attribute as the creation timestamp
 * @summary Applies the `@createdAt()` property decorator to the attribute under
 * construction and returns the attribute builder for chaining.
 * @template M - The model type whose attribute is being configured.
 * @returns {AttributeBuilder<M, any, any>} The attribute builder instance for chaining.
 * @function createdAt
 * @memberOf module:core
 */
attributeFunctions.createdAt = function () {
  this.decorate(createdAt());
  return this;
};

/**
 * @description Marks the current attribute as the update timestamp
 * @summary Applies the `@updatedAt()` property decorator to the attribute under
 * construction and returns the attribute builder for chaining.
 * @template M - The model type whose attribute is being configured.
 * @returns {AttributeBuilder<M, any, any>} The attribute builder instance for chaining.
 * @function updatedAt
 * @memberOf module:core
 */
attributeFunctions.updatedAt = function () {
  this.decorate(updatedAt());
  return this;
};

/**
 * @description Skips validation for selected operations on the current attribute
 * @summary Applies the `@noValidateOn()` property decorator for the supplied
 * operations to the attribute under construction and returns the attribute
 * builder for chaining.
 * @template M - The model type whose attribute is being configured.
 * @param {...any} ops - The operation keys for which validation is skipped.
 * @returns {AttributeBuilder<M, any, any>} The attribute builder instance for chaining.
 * @function noValidateOn
 * @memberOf module:core
 */
attributeFunctions.noValidateOn = function (...ops: any[]) {
  this.decorate(noValidateOn(...ops));
  return this;
};

/**
 * @description Skips create-time validation on the current attribute
 * @summary Applies the `@noValidateOnCreate()` property decorator to the
 * attribute under construction and returns the attribute builder for chaining.
 * @template M - The model type whose attribute is being configured.
 * @returns {AttributeBuilder<M, any, any>} The attribute builder instance for chaining.
 * @function noValidateOnCreate
 * @memberOf module:core
 */
attributeFunctions.noValidateOnCreate = function () {
  this.decorate(noValidateOnCreate());
  return this;
};

/**
 * @description Skips update-time validation on the current attribute
 * @summary Applies the `@noValidateOnUpdate()` property decorator to the
 * attribute under construction and returns the attribute builder for chaining.
 * @template M - The model type whose attribute is being configured.
 * @returns {AttributeBuilder<M, any, any>} The attribute builder instance for chaining.
 * @function noValidateOnUpdate
 * @memberOf module:core
 */
attributeFunctions.noValidateOnUpdate = function () {
  this.decorate(noValidateOnUpdate());
  return this;
};

/**
 * @description Skips create-time and update-time validation on the current attribute
 * @summary Applies the `@noValidateOnCreateUpdate()` property decorator to the
 * attribute under construction and returns the attribute builder for chaining.
 * @template M - The model type whose attribute is being configured.
 * @returns {AttributeBuilder<M, any, any>} The attribute builder instance for chaining.
 * @function noValidateOnCreateUpdate
 * @memberOf module:core
 */
attributeFunctions.noValidateOnCreateUpdate = function () {
  this.decorate(noValidateOnCreateUpdate());
  return this;
};

/**
 * @description Registers the core ModelBuilder helpers for discovery at import time
 * @summary Registers each `builderFunctions` entry under
 * `DecoratorCategories.MODEL_BUILDER` in the shared `Metadata` registry. This
 * import-time registration is the complete initialization path for these
 * helpers; no separate setup step exists.
 * @memberOf module:core
 */
for (const [key, fn] of Object.entries(builderFunctions)) {
  Metadata.registerDecorator(DecoratorCategories.MODEL_BUILDER, key, fn);
}

/**
 * @description Registers the core AttributeBuilder helpers for discovery at import time
 * @summary Registers each `attributeFunctions` entry under
 * `DecoratorCategories.ATTRIBUTE_BUILDER` in the shared `Metadata` registry.
 * This import-time registration is the complete initialization path for these
 * helpers; no separate setup step exists.
 * @memberOf module:core
 */
for (const [key, fn] of Object.entries(attributeFunctions)) {
  Metadata.registerDecorator(DecoratorCategories.ATTRIBUTE_BUILDER, key, fn);
}
