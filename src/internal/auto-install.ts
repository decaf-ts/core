import type { ExtensionInstallation } from "@decaf-ts/decoration";

let suppression = 0;
let installer: (() => ExtensionInstallation) | undefined;

/**
 * @description Registers the core extension installer
 * @summary Stores the installer callback used by {@link autoInstallCore} so packages that depend on core can trigger installation lazily.
 * @param {function(): ExtensionInstallation} fn - Installer callback returning the core extension installation.
 * @function registerCoreInstaller
 * @memberOf module:core.internal
 */
export function registerCoreInstaller(
  fn: () => ExtensionInstallation
): void {
  installer = fn;
}

/**
 * @description Suppresses automatic core installation
 * @summary Increments the suppression counter so subsequent {@link autoInstallCore} calls become no-ops until the counter returns to zero.
 * @function suppressCoreAutoInstall
 * @memberOf module:core.internal
 */
export function suppressCoreAutoInstall(): void {
  suppression += 1;
}

/**
 * @description Resumes automatic core installation
 * @summary Decrements the suppression counter, clamped at zero, allowing {@link autoInstallCore} to install again.
 * @function resumeCoreAutoInstall
 * @memberOf module:core.internal
 */
export function resumeCoreAutoInstall(): void {
  if (suppression > 0) suppression -= 1;
}

/**
 * @description Reports whether automatic core installation is suppressed
 * @summary Checks whether the suppression counter is greater than zero.
 * @returns {boolean} `true` when automatic installation is suppressed.
 * @function isCoreAutoInstallSuppressed
 * @memberOf module:core.internal
 */
export function isCoreAutoInstallSuppressed(): boolean {
  return suppression > 0;
}

/**
 * @description Auto-installs the core extension when not suppressed
 * @summary Invokes the registered core installer unless automatic installation is currently suppressed or no installer has been registered.
 * @returns {ExtensionInstallation | undefined} The installation returned by the registered installer, or `undefined` when suppressed or unregistered.
 * @function autoInstallCore
 * @memberOf module:core.internal
 */
export function autoInstallCore(): ExtensionInstallation | undefined {
  if (isCoreAutoInstallSuppressed()) return undefined;
  return installer ? installer() : undefined;
}
