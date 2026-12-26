import {
  ExtensionInstallation,
  Metadata,
  registerExtensionPack,
} from "@decaf-ts/decoration";
import { Model } from "@decaf-ts/decorator-validation";
import { Injectables } from "@decaf-ts/injectable-decorators";
import { InjectablesRegistry } from "./repository/injectables";
import {
  columnName,
  createdBy,
  defaultQueryAttributes,
  fromTable,
  generatedBySequence,
  indexes,
  metadataRelations,
  nestedRelations,
  relations,
  sequenceFor,
  sequenceName,
  tableName,
  updatedBy,
} from "./model/introspection";
import {
  migrations,
  migrationsFor,
  repositories,
  services,
  taskHandlerFor,
  tasks,
  validationExceptions,
} from "./persistence/introspection";
import { registerCoreInstaller } from "./internal/auto-install";
import { installCoreModelBuilderExtensions } from "./overrides/ModelBuilderExtensions";
import { Adapter } from "./persistence/Adapter";
import { Sequence } from "./persistence/Sequence";
import { Dispatch } from "./persistence/Dispatch";
import { Repository } from "./repository/Repository";
import { PACKAGE_NAME, VERSION } from "./version";

/**
 * @description Extension pack identifier for `@decaf-ts/core`
 * @summary Name used when registering the core extension pack with the decoration registry
 * @const CORE_EXTENSION
 * @memberOf module:core
 */
export const CORE_EXTENSION = "@decaf-ts/core";

let registration: ReturnType<typeof registerExtensionPack> | undefined;
let installation: ExtensionInstallation | undefined;
let registryInstalled = false;
let libraryRegistered = false;
let baseHooksInstalled = false;
let previousBaseHooks:
  | {
      repository: unknown;
      sequence: unknown;
      dispatch: unknown;
    }
  | undefined;

/**
 * @description Registers the package version in decoration metadata
 * @summary Temporarily allows metadata re-registration, registers the package name and version, and restores the previous policy in a `finally` block so the global flag cannot leak when registration throws. Runs once per module instance.
 * @function registerLibraryVersion
 * @memberOf module:core
 */
function registerLibraryVersion(): void {
  if (libraryRegistered) return;
  Metadata.allowReregistration(true);
  try {
    Metadata.registerLibrary(PACKAGE_NAME, VERSION);
  } finally {
    Metadata.allowReregistration(false);
  }
  libraryRegistered = true;
}

/**
 * @description Installs the core extension pack
 * @summary Registers the package version, installs the persistence metadata and Model introspection statics, initializes the injectables registry, wires the base repository/sequence/dispatch hooks and installs the core ModelBuilder extensions. Idempotent: repeated calls return the existing installation.
 * @returns {ExtensionInstallation} The active extension installation handle.
 * @function installCore
 * @memberOf module:core
 */
export function installCore(): ExtensionInstallation {
  if (installation) return installation;
  registerLibraryVersion();
  if (!registration) {
    registration = registerExtensionPack({
      name: CORE_EXTENSION,
      statics: {
        Metadata: {
          tasks,
          taskHandlerFor,
          validationExceptions,
          migrationsFor,
          migrations,
          relations: metadataRelations,
          createdBy,
          updatedBy,
        },
        Model: {
          relations,
          nestedRelations,
          generatedBySequence,
          fromTable,
          tableName,
          columnName,
          defaultQueryAttributes,
          sequenceName,
          sequenceFor,
          indexes,
        },
        Injectables: {
          services,
          repositories,
        },
      },
    });
  }
  if (!registryInstalled) {
    Injectables.setRegistry(new InjectablesRegistry());
    registryInstalled = true;
  }
  const disposers: Array<() => void> = [];
  let packInstallation: ExtensionInstallation;
  try {
    packInstallation = registration.install({
      Metadata,
      Model,
      Injectables,
    });
    disposers.push(() => packInstallation.dispose());
    if (!baseHooksInstalled) {
      const adapter = Adapter as any;
      previousBaseHooks = {
        repository: adapter._baseRepository,
        sequence: adapter._baseSequence,
        dispatch: adapter._baseDispatch,
      };
      adapter._baseRepository = Repository;
      adapter._baseSequence = Sequence;
      adapter._baseDispatch = Dispatch;
      baseHooksInstalled = true;
      disposers.push(() => {
        if (!baseHooksInstalled) return;
        const target = Adapter as any;
        if (previousBaseHooks) {
          target._baseRepository = previousBaseHooks.repository;
          target._baseSequence = previousBaseHooks.sequence;
          target._baseDispatch = previousBaseHooks.dispatch;
          previousBaseHooks = undefined;
        }
        baseHooksInstalled = false;
      });
    }
    for (const dispose of installCoreModelBuilderExtensions(CORE_EXTENSION)) {
      disposers.push(dispose);
    }
  } catch (error) {
    for (const dispose of disposers.reverse()) dispose();
    registration.dispose();
    registration = undefined;
    throw error;
  }
  const handle: ExtensionInstallation = {
    name: CORE_EXTENSION,
    keys: packInstallation.keys,
    dispose() {
      if (installation !== handle) return;
      for (const dispose of [...disposers].reverse()) dispose();
      disposers.length = 0;
      registration?.dispose();
      registration = undefined;
      if (registryInstalled) {
        Injectables.reset();
        registryInstalled = false;
      }
      installation = undefined;
    },
  };
  installation = handle;
  return handle;
}

/**
 * @description Uninstalls the core extension pack
 * @summary Disposes the active installation, restores base adapter hooks and resets the injectables registry so a later install re-registers the extension.
 * @function uninstallCore
 * @memberOf module:core
 */
export function uninstallCore(): void {
  installation?.dispose();
  installation = undefined;
}

registerCoreInstaller(installCore);

export { autoInstallCore } from "./internal/auto-install";
