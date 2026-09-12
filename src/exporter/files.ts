/**
 * Output file naming and pre-flight checks for the NDJSON exporter.
 *
 * The exported filenames are derived from the `resource_type` column, which is
 * ordinary table data rather than trusted input, so the values are validated
 * here before they are ever joined onto a path (Constitution Principle IV).
 *
 * @author John Grimes
 */

import { existsSync, mkdirSync } from "fs";
import { join } from "path";

/**
 * The shape of a FHIR resource type name: an upper-case letter followed by
 * letters and digits, no longer than the `resource_type` column
 * (NVARCHAR(64)). This is deliberately the same shape the loader's filename
 * pattern accepts (see `parseFilename` in `../loader/discovery.ts`, which
 * matches `[A-Z][A-Za-z0-9]*`): a name the loader would not recognise - a
 * lower-case `patient`, a path separator, a space - is rejected rather than
 * sanitised, because either would produce a file that `load` silently ignores
 * or reads back as a different resource type.
 */
const RESOURCE_TYPE_PATTERN = /^[A-Z][A-Za-z0-9]{0,63}$/;

/**
 * Build the output filename for a resource type.
 *
 * Follows the `{ResourceType}.ndjson` convention that the loader's default
 * pattern expects, so an exported directory can be fed straight back into
 * `load`.
 *
 * @param resourceType - FHIR resource type.
 * @returns The filename, for example `Patient.ndjson`.
 * @example
 * exportFileName("Patient"); // "Patient.ndjson"
 */
export function exportFileName(resourceType: string): string {
  return `${resourceType}.ndjson`;
}

/**
 * Reject resource type values that are unsafe or invalid as filenames.
 *
 * @param resourceTypes - Resource type values read from the database.
 * @throws Error naming every offending value if any value is not a valid FHIR
 *   resource type name.
 * @example
 * assertSafeResourceTypeNames(["Patient", "../escape"]); // throws
 */
export function assertSafeResourceTypeNames(resourceTypes: string[]): void {
  const offenders = resourceTypes.filter(
    (resourceType) => !RESOURCE_TYPE_PATTERN.test(resourceType),
  );
  if (offenders.length > 0) {
    throw new Error(
      `Cannot export rows whose resource_type is not a valid FHIR resource ` +
        `type name: ${offenders.map((o) => `'${o}'`).join(", ")}. ` +
        `Correct these values in the table before exporting.`,
    );
  }
}

/**
 * Create the output directory, including any missing parents.
 *
 * @param directory - Output directory.
 * @throws Error if the directory cannot be created, including when the path
 *   already exists as a file.
 */
export function ensureOutputDirectory(directory: string): void {
  mkdirSync(directory, { recursive: true });
}

/**
 * Reject the export when an output file already exists.
 *
 * Runs before any file is opened so that a collision leaves the output
 * directory exactly as it was, rather than part-written.
 *
 * @param directory - Output directory.
 * @param resourceTypes - Resource types about to be written.
 * @param overwrite - Whether existing files may be replaced.
 * @throws Error naming every colliding file when overwrite is not requested.
 */
export function assertNoExistingOutputFiles(
  directory: string,
  resourceTypes: string[],
  overwrite: boolean,
): void {
  if (overwrite) {
    return;
  }
  const existing = resourceTypes
    .map((resourceType) => join(directory, exportFileName(resourceType)))
    .filter((path) => existsSync(path));
  if (existing.length > 0) {
    throw new Error(
      `Output file(s) already exist: ${existing.join(", ")}. ` +
        `Pass --overwrite to replace them.`,
    );
  }
}
