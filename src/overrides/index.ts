/**
 * @description Barrel for the core static override modules.
 * @summary Re-exports the import-time static overrides and `Metadata`
 * registrations for `Metadata`, injectables, `Model`, and `ModelBuilder`, and
 * applies them when imported. No separate setup step is required.
 */
import "./overrides";

export * from "./Metadata";
export * from "./injectables";
export * from "./Model";
export * from "./overrides";
export * from "./ModelBuilder";
