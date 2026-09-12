/**
 * Unit tests for the exporter's checks that must happen before a connection is
 * opened.
 *
 * These run without a database: the configured host does not exist, so any test
 * that finishes quickly with a validation error proves the check ran before the
 * connection attempt.
 *
 * @author John Grimes
 */

import { describe, expect, it } from "vitest";
import { exportNdjsonFiles } from "./index";

/** A database that could never be reached, so connecting would fail loudly. */
const UNREACHABLE_DATABASE = {
  host: "invalid.example",
  port: 1433,
  user: "sa",
  password: "unused",
  database: "unused",
};

describe("exportNdjsonFiles pre-flight validation", () => {
  it("rejects an invalid table name before connecting", async () => {
    await expect(
      exportNdjsonFiles({
        directory: "./out",
        database: UNREACHABLE_DATABASE,
        tableName: "resources]; DROP TABLE x --",
        quiet: true,
      }),
    ).rejects.toThrow(/Table name/);
  });

  it("rejects an invalid schema name before connecting", async () => {
    await expect(
      exportNdjsonFiles({
        directory: "./out",
        database: UNREACHABLE_DATABASE,
        schemaName: "dbo; DROP TABLE x",
        quiet: true,
      }),
    ).rejects.toThrow(/Schema name/);
  });
});
