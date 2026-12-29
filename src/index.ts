/**
 * @module core
 * @description Core module for the Decaf TypeScript framework
 * @summary This module provides the foundational components of the Decaf framework, including identity management,
 * model definitions, repository patterns, persistence layer, query building, and utility functions.
 * It exports functionality from various submodules and sets up the static runtime state eagerly on import:
 * importing `@decaf-ts/core` loads the persistence `Model`/`Metadata`/`Injectables` overrides, registers the
 * core `ModelBuilder` and `AttributeBuilder` helpers in the shared `Metadata` decorator categories, installs
 * the repository-aware `InjectablesRegistry`, and registers the package version with `Metadata`.
 * The static contract is restored at import time with no separate initialization step, and is reflected
 * by the root entry and override entries in `package.json#sideEffects`.
 */
import "./overrides";
import "./overrides/ModelBuilderExtensions";
import { InjectablesRegistry } from "./repository/injectables";
import { Injectables } from "@decaf-ts/injectable-decorators";
import { Metadata } from "@decaf-ts/decoration";
import { PACKAGE_NAME, VERSION } from "./version";

// overrides the previous Injectables registry to enable the @repository decorator
Injectables.setRegistry(new InjectablesRegistry());

// exported first on purpose
export * from "./overrides";
export * from "./repository";

export * from "./auth";
export * from "./identity";
export * from "./interfaces";
export * from "./model";
export * from "./query";
export * from "./services";
export * from "./tasks";
export * from "./utils";

// commented out
// export * from "./ram";
export * from "./migrations";

//left to last on purpose
export * from "./persistence";
export * from "./version";

Metadata.registerLibrary(PACKAGE_NAME, VERSION);
