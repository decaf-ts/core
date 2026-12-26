/**
 * @module core
 * @description Core module for the Decaf TypeScript framework
 * @summary This module provides the foundational components of the Decaf framework, including identity management,
 * model definitions, repository patterns, persistence layer, query building, and utility functions.
 * It exports functionality from various submodules and sets up the injectable registry for repository decorators.
 */
// exported first on purpose
export * from "./overrides";
export * from "./extensions";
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
