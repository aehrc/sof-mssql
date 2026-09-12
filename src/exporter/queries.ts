/**
 * T-SQL query builders for the NDJSON exporter.
 *
 * Kept as pure functions so the generated SQL can be unit-tested without a
 * database. Identifiers are validated here and bracket-quoted; the resource type
 * filter is always a `@resourceType` parameter, never interpolated.
 *
 * @author John Grimes
 */

import { validateSqlServerIdentifier } from "../validation.js";

/**
 * Validate a schema and table name pair.
 *
 * Exposed so the exporter can reject a bad identifier before it opens a
 * connection.
 *
 * @param schemaName - Schema name.
 * @param tableName - Table name.
 * @throws Error if either identifier is not a valid SQL Server identifier.
 */
export function validateTableIdentifiers(
  schemaName: string,
  tableName: string,
): void {
  validateSqlServerIdentifier(schemaName, "Schema name");
  validateSqlServerIdentifier(tableName, "Table name");
}

/**
 * Build the query that lists the distinct resource types held in the table.
 *
 * @param schemaName - Schema name.
 * @param tableName - Table name.
 * @param filterByResourceType - Whether to restrict the result to the
 *   `@resourceType` parameter.
 * @returns The T-SQL query.
 * @throws Error if either identifier is not a valid SQL Server identifier.
 * @example
 * buildDistinctResourceTypesQuery("dbo", "fhir_resources", false);
 */
export function buildDistinctResourceTypesQuery(
  schemaName: string,
  tableName: string,
  filterByResourceType: boolean,
): string {
  validateTableIdentifiers(schemaName, tableName);
  const where = filterByResourceType
    ? "WHERE [resource_type] = @resourceType\n    "
    : "";
  // Aliased so the driver hands back a camelCase property; DISTINCT requires
  // the ORDER BY to name a select-list item, which the alias is.
  return `
    SELECT DISTINCT [resource_type] AS [resourceType]
    FROM [${schemaName}].[${tableName}]
    ${where}ORDER BY [resourceType]
  `;
}

/**
 * Build the query that streams the resources of a single resource type.
 *
 * The `json` column is read through `CAST(... AS NVARCHAR(MAX))` so that one
 * code path serves both an `NVARCHAR(MAX)` column (where the cast is a no-op and
 * the stored text is returned verbatim) and SQL Server 2025's native `JSON`
 * column. Rows are ordered by the identity column so that the output is
 * deterministic and preserves the order in which the resources were loaded.
 *
 * @param schemaName - Schema name.
 * @param tableName - Table name.
 * @returns The T-SQL query, parameterised on `@resourceType`.
 * @throws Error if either identifier is not a valid SQL Server identifier.
 * @example
 * buildResourceExportQuery("dbo", "fhir_resources");
 */
export function buildResourceExportQuery(
  schemaName: string,
  tableName: string,
): string {
  validateTableIdentifiers(schemaName, tableName);
  return `
    SELECT CAST([json] AS NVARCHAR(MAX)) AS [json]
    FROM [${schemaName}].[${tableName}]
    WHERE [resource_type] = @resourceType
    ORDER BY [id]
  `;
}
