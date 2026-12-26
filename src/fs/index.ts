import { Adapter } from "../persistence/Adapter";
import { FilesystemAdapter } from "./FilesystemAdapter";

// Adapter entrypoint side effects: register the filesystem flavour decoration and make it the current default.
FilesystemAdapter.decoration();
Adapter.setCurrent("fs");

export * from "./FilesystemAdapter";
export * from "./types";
export * from "./helpers";
export * from "./indexStore";
