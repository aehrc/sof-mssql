/**
 * Unit tests for the export query builders.
 *
 * The generated T-SQL is an external contract (Constitution Principle II), so
 * these tests pin the identifier quoting, the verbatim `CAST` used to read the
 * `json` column, the deterministic ordering, and the parameterised resource type
 * filter.
 *
 * @author John Grimes
 */

import { describe, expect, it } from "vitest";
import {
  buildDistinctResourceTypesQuery,
  buildResourceExportQuery,
} from "./queries";

/**
 * Collapse whitespace so assertions are indentation-independent.
 *
 * @param sql - The SQL to normalise.
 * @returns The SQL with runs of whitespace collapsed to single spaces.
 */
function normalise(sql: string): string {
  return sql.replace(/\s+/g, " ").trim();
}

describe("buildDistinctResourceTypesQuery", () => {
  it("selects the distinct resource types from the bracketed table", () => {
    const sql = normalise(
      buildDistinctResourceTypesQuery("dbo", "fhir", false),
    );
    expect(sql).toBe(
      "SELECT DISTINCT [resource_type] AS [resourceType] FROM [dbo].[fhir] " +
        "ORDER BY [resourceType]",
    );
  });

  it("adds a parameterised filter when a single resource type is requested", () => {
    const sql = normalise(buildDistinctResourceTypesQuery("dbo", "fhir", true));
    expect(sql).toBe(
      "SELECT DISTINCT [resource_type] AS [resourceType] FROM [dbo].[fhir] " +
        "WHERE [resource_type] = @resourceType ORDER BY [resourceType]",
    );
    // The filter value must never be interpolated into the statement.
    expect(sql).not.toContain("'");
  });

  it("rejects identifiers that are not valid SQL Server identifiers", () => {
    expect(() =>
      buildDistinctResourceTypesQuery("dbo", "fhir]; DROP TABLE x --", false),
    ).toThrow();
    expect(() =>
      buildDistinctResourceTypesQuery("dbo]; DROP TABLE x --", "fhir", false),
    ).toThrow();
  });
});

describe("buildResourceExportQuery", () => {
  it("reads the json column as NVARCHAR(MAX) ordered by id", () => {
    // The CAST gives one code path for both NVARCHAR(MAX) and the SQL Server
    // 2025 native JSON column; ORDER BY [id] makes the output deterministic and
    // preserves load order.
    const sql = normalise(buildResourceExportQuery("dbo", "fhir"));
    expect(sql).toBe(
      "SELECT CAST([json] AS NVARCHAR(MAX)) AS [json] FROM [dbo].[fhir] " +
        "WHERE [resource_type] = @resourceType ORDER BY [id]",
    );
  });

  it("honours a custom schema and table name", () => {
    const sql = normalise(buildResourceExportQuery("staging", "my_resources"));
    expect(sql).toContain("FROM [staging].[my_resources]");
  });

  it("rejects identifiers that are not valid SQL Server identifiers", () => {
    expect(() =>
      buildResourceExportQuery("dbo", "fhir]; DROP TABLE x --"),
    ).toThrow();
    expect(() =>
      buildResourceExportQuery("dbo; DROP TABLE x", "fhir"),
    ).toThrow();
  });
});
