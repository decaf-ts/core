/**
 * @description Exports for the ram module.
 * @summary This file exports all the necessary components for the ram functionality, including the RamAdapter, constants, handlers, and more.
 * @module core/ram
 */

import { Adapter } from "../persistence/Adapter";
import { RamFlavour } from "./constants";
import { RamAdapter } from "./RamAdapter";

// Adapter entrypoint side effects: register the RAM flavour decoration and make it the current default.
Adapter.setCurrent(RamFlavour);
RamAdapter.decoration();

export * from "./constants";
export * from "./handlers";
export * from "./RamPaginator";
export * from "./RamStatement";
export * from "./types";
// left to last on purpose
export * from "./RamAdapter";
