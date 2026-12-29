import {
  Constructor,
  Decoration,
  DefaultFlavour,
  metadata,
  Metadata,
} from "@decaf-ts/decoration";
import { Migration, MigrationRule } from "./types";
import { PersistenceKeys } from "../persistence/constants";
import { MigrationService } from "./MigrationService";

/**
 * @description Declares a model migration using the provided reference and options.
 * @summary Declares a model migration using the provided reference and options.
 * @param {any} reference - The reference input.
 * @returns {any} The resulting value.
 */
export function migration(reference: string): (target: object) => any;
/**
 * @description Declares a model migration with an explicit precedence and optional rules.
 * @summary Declares a model migration with an explicit precedence and optional rules.
 * @param {any} reference - The reference input.
 * @param {any} precedence - The precedence input.
 * @returns {any} The resulting value.
 */
export function migration(
  reference: string,
  precedence: Constructor<Migration<any, any>> | null
): (target: object) => any;
/**
 * @description Declares a model migration using ordering, flavour, or rule options.
 * @summary Declares a model migration using ordering, flavour, or rule options.
 * @param {any} reference - The reference input.
 * @param {any} flavour - The flavour input.
 * @param {any} rules - The rules input.
 * @returns {any} The resulting value.
 */
export function migration(
  reference: string,
  flavour: string,
  rules?: MigrationRule[]
): (target: object) => any;
/**
 * @description Declares a model migration with precedence and flavour configuration.
 * @summary Declares a model migration with precedence and flavour configuration.
 * @param {any} reference - The reference input.
 * @param {any} precedence - The precedence input.
 * @param {any} flavour - The flavour input.
 * @returns {any} The resulting value.
 */
export function migration(
  reference: string,
  precedence: Constructor<Migration<any, any>>,
  flavour: string
): (target: object) => any;
/**
 * @description Declares a model migration with precedence, flavour, and rules.
 * @summary Declares a model migration with precedence, flavour, and rules.
 * @param {any} reference - The reference input.
 * @param {any} precedence - The precedence input.
 * @param {any} flavour - The flavour input.
 * @param {any} rules - The rules input.
 * @returns {any} The resulting value.
 */
export function migration(
  reference: string,
  precedence?: Constructor<Migration<any, any>> | string | null,
  flavour?: string | MigrationRule[],
  rules?: MigrationRule[]
): (target: object) => any;
/**
 * @description Declares a model migration with optional precedence configuration.
 * @summary Declares a model migration with optional precedence configuration.
 * @param {any} reference - The reference input.
 * @param {any} opts - The opts input.
 * @returns {any} The resulting value.
 */
export function migration(
  reference: string,
  opts?: {
    precedence?: Constructor<Migration<any, any>> | string | null;
    flavour?: string;
    rules?: MigrationRule[];
  }
): (target: object) => any;
/**
 * @description Declares a model migration using a reference and option object.
 * @summary Declares a model migration using a reference and option object.
 * @param {any} reference - The reference input.
 * @param {any} precedence - The precedence input.
 * @param {any} flavour - The flavour input.
 * @param {any} rules - The rules input.
 * @returns {any} The resulting value.
 */
export function migration(
  reference: string,
  precedence?:
    | Constructor<Migration<any, any>>
    | string
    | null
    | {
        precedence?: Constructor<Migration<any, any>> | string | null;
        flavour?: string;
        rules?: MigrationRule[];
      },
  flavour?: string | MigrationRule[],
  rules?: MigrationRule[]
): (target: object) => any {
  function innerMigration(
    precedence?:
      | Constructor<Migration<any, any>>
      | string
      | null
      | {
          precedence?: Constructor<Migration<any, any>> | string | null;
          flavour?: string;
          rules?: MigrationRule[];
        },
    flavour?: string | MigrationRule[],
    rules?: MigrationRule[]
  ): (original: object) => void {
    return function (original: object) {
      const fromOptions =
        precedence && typeof precedence === "object" && !("name" in precedence)
          ? precedence
          : undefined;
      const explicitPrecedence = fromOptions?.precedence;
      const explicitFlavour = fromOptions?.flavour;
      const explicitRules = fromOptions?.rules;
      const normalizedPrecedence = fromOptions
        ? explicitPrecedence
        : precedence;
      const normalizedFlavour = fromOptions ? explicitFlavour : flavour;
      const normalizedRules = fromOptions ? explicitRules : rules;
      const positionalStringIsPrecedence =
        typeof normalizedPrecedence === "string" &&
        typeof normalizedFlavour === "string";
      const hasExplicitPrecedence = fromOptions
        ? typeof explicitPrecedence !== "undefined"
        : typeof normalizedPrecedence !== "undefined" &&
          (typeof normalizedPrecedence !== "string" ||
            positionalStringIsPrecedence);

      let parsedPrecedence:
        | Constructor<Migration<any, any>>
        | string
        | null
        | undefined = normalizedPrecedence as any;
      let parsedFlavour: string | undefined;
      let parsedRules: MigrationRule[] | undefined;

      if (typeof normalizedPrecedence === "string") {
        if (typeof normalizedFlavour === "string") {
          parsedPrecedence = normalizedPrecedence;
          parsedFlavour = normalizedFlavour;
          parsedRules = normalizedRules;
        } else if (Array.isArray(normalizedFlavour as any)) {
          // Legacy overload support: @migration(reference, flavour, rules)
          parsedPrecedence = undefined;
          parsedFlavour = normalizedPrecedence;
          parsedRules = normalizedFlavour as MigrationRule[];
        } else {
          // Legacy overload support: @migration(reference, flavour)
          parsedPrecedence = undefined;
          parsedFlavour = normalizedPrecedence;
          parsedRules = normalizedRules;
        }
      } else if (Array.isArray(normalizedFlavour as any)) {
        parsedRules = normalizedFlavour as MigrationRule[];
      } else {
        parsedFlavour = normalizedFlavour as string | undefined;
        parsedRules = normalizedRules;
      }

      // Missing precedence means this migration is not part of a versioned
      // migration plan. Keep it registered so callers can still invoke it by
      // reference (for example through a contract migration endpoint).
      if (parsedPrecedence === undefined) parsedPrecedence = null;

      const fallbackFlavour =
        Metadata.flavourOf(original as Constructor) || DefaultFlavour;
      const preferReferenceFlavour =
        hasExplicitPrecedence &&
        parsedPrecedence === MigrationService &&
        reference &&
        reference !== parsedFlavour;
      const finalFlavour =
        (preferReferenceFlavour ? reference : parsedFlavour) || fallbackFlavour;

      const current =
        Metadata["innerGet"](
          Symbol.for(
            [PersistenceKeys.MIGRATION, PersistenceKeys.BY_KEY].join("-")
          ),
          finalFlavour || DefaultFlavour
        ) || [];
      Metadata.set(
        [PersistenceKeys.MIGRATION, PersistenceKeys.BY_KEY].join("-"),
        finalFlavour || DefaultFlavour,
        [...current, { class: original }]
      );

      Metadata.set(PersistenceKeys.MIGRATION, reference, original);

      return metadata(PersistenceKeys.MIGRATION, {
        reference: reference || (original as Constructor).name,
        precedence: parsedPrecedence,
        flavour: finalFlavour || DefaultFlavour,
        rules: parsedRules,
      })(original);
    };
  }

  return Decoration.for(PersistenceKeys.MIGRATION)
    .define({
      decorator: innerMigration,
      args: [precedence, flavour, rules],
    })
    .apply();
}
