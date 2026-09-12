/**
 * Unit tests for the `export` command option mapping.
 *
 * Verifies that commander's parsed options are mapped onto `ExporterOptions`,
 * including the database connection options that are shared with `load`.
 *
 * @author John Grimes
 */

import { describe, expect, it } from "vitest";
import { buildExporterOptions } from "../export";

/** Connection options supplied explicitly so the tests never read the environment. */
const DATABASE_FLAGS = {
  host: "db.example.com",
  port: 14330,
  user: "someone",
  password: "secret",
  database: "fhir",
};

describe("buildExporterOptions", () => {
  it("maps the output directory and database flags", () => {
    const options = buildExporterOptions("./out", { ...DATABASE_FLAGS });

    expect(options.directory).toBe("./out");
    expect(options.database).toMatchObject({
      host: "db.example.com",
      port: 14330,
      user: "someone",
      password: "secret",
      database: "fhir",
    });
  });

  it("maps the table, schema and resource type selectors", () => {
    const options = buildExporterOptions("./out", {
      ...DATABASE_FLAGS,
      tableName: "my_resources",
      schemaName: "staging",
      resourceType: "Patient",
    });

    expect(options.tableName).toBe("my_resources");
    expect(options.schemaName).toBe("staging");
    expect(options.resourceType).toBe("Patient");
  });

  it("maps the output flags", () => {
    const options = buildExporterOptions("./out", {
      ...DATABASE_FLAGS,
      overwrite: true,
      verbose: true,
      quiet: true,
      progress: true,
    });

    expect(options.overwrite).toBe(true);
    expect(options.verbose).toBe(true);
    expect(options.quiet).toBe(true);
    expect(options.progress).toBe(true);
  });

  it("maps the connection security and timeout flags", () => {
    const options = buildExporterOptions("./out", {
      ...DATABASE_FLAGS,
      trustServerCertificate: true,
      requestTimeout: 60000,
    });

    expect(options.database.trustServerCertificate).toBe(true);
    expect(options.database.requestTimeout).toBe(60000);
  });

  it("leaves optional selectors undefined when the flags are absent", () => {
    const options = buildExporterOptions("./out", { ...DATABASE_FLAGS });

    expect(options.tableName).toBeUndefined();
    expect(options.schemaName).toBeUndefined();
    expect(options.resourceType).toBeUndefined();
    expect(options.overwrite).toBeUndefined();
  });
});
