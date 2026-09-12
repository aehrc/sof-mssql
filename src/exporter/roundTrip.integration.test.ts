/**
 * Database-backed integration tests for the NDJSON exporter.
 *
 * These exercise the exporter end to end against a real SQL Server: a load /
 * export round trip, the resource type filter, the overwrite guard, the unsafe
 * `resource_type` safeguard and the empty-result case.
 *
 * Byte-for-byte fidelity is only asserted for an `NVARCHAR(MAX)` column. SQL
 * Server's native `JSON` type (2025+) normalises a document on storage, so on
 * those servers the round trip is asserted on the parsed resources instead.
 *
 * @author John Grimes
 */

import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "fs";
import { join } from "path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createLoaderIntegrationHarness } from "../tests/utils/loaderIntegration";
import { exportNdjsonFiles } from "./index";

const harness = createLoaderIntegrationHarness();

beforeAll(() => harness.connect());
afterAll(() => harness.cleanup());

/**
 * Patient resources written verbatim, including non-canonical whitespace and
 * non-ASCII text, so a verbatim export is distinguishable from a re-serialised
 * one.
 */
const PATIENT_LINES = [
  '{"resourceType":"Patient","id":"p1","active":true}',
  '{"resourceType":"Patient","id":"p2",  "active":false,"gender":"female"}',
  '{"resourceType":"Patient","id":"p3","name":[{"text":"Zoë Ngāti"}]}',
];

const OBSERVATION_LINES = [
  '{"resourceType":"Observation","id":"o1","status":"final","valueQuantity":{"value":1.50}}',
  '{"resourceType":"Observation","id":"o2","status":"amended"}',
];

/**
 * Load the two-resource-type fixture into a fresh table.
 *
 * @param resourceJsonDataType - Optional storage type for the `json` column.
 * @returns The table the fixture was loaded into.
 */
async function seedTable(resourceJsonDataType?: string): Promise<string> {
  const dir = harness.makeTempDir();
  harness.writeNdjson(dir, "Patient", PATIENT_LINES);
  harness.writeNdjson(dir, "Observation", OBSERVATION_LINES);
  const tableName = harness.makeTableName();
  await harness.loadDirectory(dir, tableName, resourceJsonDataType);
  return tableName;
}

/**
 * Read an exported file as its non-empty lines.
 *
 * @param path - Path to the exported NDJSON file.
 * @returns The lines of the file, excluding the trailing blank.
 */
function readLines(path: string): string[] {
  return readFileSync(path, "utf-8")
    .split("\n")
    .filter((line) => line.length > 0);
}

describe("exportNdjsonFiles round trip", () => {
  it("writes one file per resource type, preserving every resource", async () => {
    const tableName = await seedTable();
    const outDir = harness.makeTempDir();

    const summary = await exportNdjsonFiles({
      directory: outDir,
      database: harness.getDatabaseConfig(),
      tableName,
      quiet: true,
    });

    expect(summary.filesWritten).toBe(2);
    expect(summary.rowsWritten).toBe(
      PATIENT_LINES.length + OBSERVATION_LINES.length,
    );

    // Files follow the {ResourceType}.ndjson convention that load expects.
    expect(readdirSync(outDir).sort()).toEqual([
      "Observation.ndjson",
      "Patient.ndjson",
    ]);

    const patients = readLines(join(outDir, "Patient.ndjson"));
    const observations = readLines(join(outDir, "Observation.ndjson"));

    // Load order is preserved by ORDER BY [id].
    expect(patients.map((line) => JSON.parse(line))).toEqual(
      PATIENT_LINES.map((line) => JSON.parse(line)),
    );
    expect(observations.map((line) => JSON.parse(line))).toEqual(
      OBSERVATION_LINES.map((line) => JSON.parse(line)),
    );
  });

  it("writes the NVARCHAR(MAX) json column byte for byte", async () => {
    // The native JSON type normalises documents on storage, so byte equality is
    // only a contract for the NVARCHAR(MAX) column.
    const tableName = await seedTable("NVARCHAR(MAX)");
    const outDir = harness.makeTempDir();

    await exportNdjsonFiles({
      directory: outDir,
      database: harness.getDatabaseConfig(),
      tableName,
      quiet: true,
    });

    expect(readLines(join(outDir, "Patient.ndjson"))).toEqual(PATIENT_LINES);
    expect(readLines(join(outDir, "Observation.ndjson"))).toEqual(
      OBSERVATION_LINES,
    );
  });

  it("exports a native JSON column back to loadable NDJSON", async (ctx) => {
    if (!harness.isNativeJsonSupported()) {
      ctx.skip();
    }
    const tableName = await seedTable("JSON");
    const outDir = harness.makeTempDir();

    const summary = await exportNdjsonFiles({
      directory: outDir,
      database: harness.getDatabaseConfig(),
      tableName,
      quiet: true,
    });

    expect(summary.rowsWritten).toBe(
      PATIENT_LINES.length + OBSERVATION_LINES.length,
    );
    expect(
      readLines(join(outDir, "Patient.ndjson")).map((line) => JSON.parse(line)),
    ).toEqual(PATIENT_LINES.map((line) => JSON.parse(line)));
  });

  it("produces a directory that load can consume again", async () => {
    const tableName = await seedTable();
    const outDir = harness.makeTempDir();

    await exportNdjsonFiles({
      directory: outDir,
      database: harness.getDatabaseConfig(),
      tableName,
      quiet: true,
    });

    // Feed the exported directory straight back into the loader.
    const reloadedTable = harness.makeTableName();
    const rowsLoaded = await harness.loadDirectory(outDir, reloadedTable);

    expect(rowsLoaded).toBe(PATIENT_LINES.length + OBSERVATION_LINES.length);
    expect(await harness.getRowCount(reloadedTable)).toBe(
      PATIENT_LINES.length + OBSERVATION_LINES.length,
    );

    // The loader processes files in parallel, so the reloaded rows carry
    // different identity values; compare the resources themselves.
    const byIdentity = (
      a: { resourceType: string; resource: unknown },
      b: { resourceType: string; resource: unknown },
    ): number =>
      JSON.stringify(a.resource) < JSON.stringify(b.resource) ? -1 : 1;
    const original = (await harness.getResources(tableName)).sort(byIdentity);
    const reloaded = (await harness.getResources(reloadedTable)).sort(
      byIdentity,
    );
    expect(reloaded).toEqual(original);
  });

  it("exports only the requested resource type", async () => {
    const tableName = await seedTable();
    const outDir = harness.makeTempDir();

    const summary = await exportNdjsonFiles({
      directory: outDir,
      database: harness.getDatabaseConfig(),
      tableName,
      resourceType: "Observation",
      quiet: true,
    });

    expect(summary.filesWritten).toBe(1);
    expect(summary.rowsWritten).toBe(OBSERVATION_LINES.length);
    expect(readdirSync(outDir)).toEqual(["Observation.ndjson"]);
  });

  it("creates the output directory when it does not exist", async () => {
    const tableName = await seedTable();
    const outDir = join(harness.makeTempDir(), "nested", "out");

    await exportNdjsonFiles({
      directory: outDir,
      database: harness.getDatabaseConfig(),
      tableName,
      quiet: true,
    });

    expect(existsSync(join(outDir, "Patient.ndjson"))).toBe(true);
  });

  it("reports nothing exported when no rows match", async () => {
    const tableName = await seedTable();
    const outDir = harness.makeTempDir();

    const summary = await exportNdjsonFiles({
      directory: outDir,
      database: harness.getDatabaseConfig(),
      tableName,
      resourceType: "Encounter",
      quiet: true,
    });

    expect(summary.filesWritten).toBe(0);
    expect(summary.rowsWritten).toBe(0);
    expect(readdirSync(outDir)).toEqual([]);
  });
});

describe("exportNdjsonFiles safeguards", () => {
  it("refuses to clobber an existing file and writes nothing at all", async () => {
    const tableName = await seedTable();
    const outDir = harness.makeTempDir();
    writeFileSync(join(outDir, "Patient.ndjson"), "existing\n", "utf-8");

    await expect(
      exportNdjsonFiles({
        directory: outDir,
        database: harness.getDatabaseConfig(),
        tableName,
        quiet: true,
      }),
    ).rejects.toThrow(/Patient\.ndjson[\s\S]*--overwrite/);

    // The pre-flight check runs before any file is opened, so the existing file
    // is intact and the other resource type was not written either.
    expect(readFileSync(join(outDir, "Patient.ndjson"), "utf-8")).toBe(
      "existing\n",
    );
    expect(existsSync(join(outDir, "Observation.ndjson"))).toBe(false);
  });

  it("replaces existing files when overwrite is requested", async () => {
    const tableName = await seedTable();
    const outDir = harness.makeTempDir();
    writeFileSync(
      join(outDir, "Patient.ndjson"),
      "stale line one\nstale line two\n",
      "utf-8",
    );

    const summary = await exportNdjsonFiles({
      directory: outDir,
      database: harness.getDatabaseConfig(),
      tableName,
      overwrite: true,
      quiet: true,
    });

    expect(summary.rowsWritten).toBe(
      PATIENT_LINES.length + OBSERVATION_LINES.length,
    );
    // Truncated, not appended to.
    expect(readLines(join(outDir, "Patient.ndjson"))).toHaveLength(
      PATIENT_LINES.length,
    );
  });

  it("rejects a resource_type that is unsafe as a filename before writing", async () => {
    const tableName = await seedTable();
    // Simulate data loaded by some other process directly into the table.
    await harness.insertResource(
      tableName,
      "../escape",
      '{"resourceType":"../escape"}',
    );
    const outDir = harness.makeTempDir();

    await expect(
      exportNdjsonFiles({
        directory: outDir,
        database: harness.getDatabaseConfig(),
        tableName,
        quiet: true,
      }),
    ).rejects.toThrow(/\.\.\/escape/);

    expect(readdirSync(outDir)).toEqual([]);
  });

  it("fails when the table does not exist", async () => {
    await expect(
      exportNdjsonFiles({
        directory: harness.makeTempDir(),
        database: harness.getDatabaseConfig(),
        tableName: "no_such_table_here",
        quiet: true,
      }),
    ).rejects.toThrow(/no_such_table_here/);
  });

  it("reports why the file could not be written, not why cleanup failed", async () => {
    // A directory in place of the output file makes both the write and the
    // subsequent tidy-up fail; the error the user sees must be the one that
    // explains the problem.
    const tableName = await seedTable();
    const outDir = harness.makeTempDir();
    mkdirSync(join(outDir, "Patient.ndjson"));

    await expect(
      exportNdjsonFiles({
        directory: outDir,
        database: harness.getDatabaseConfig(),
        tableName,
        overwrite: true,
        quiet: true,
      }),
    ).rejects.toThrow(/illegal operation on a directory/);
  });

  it("rejects a stored resource that spans multiple lines", async () => {
    // NDJSON carries one resource per line, so a pretty-printed document
    // cannot be exported verbatim; it must be reported rather than written out
    // as several unloadable lines.
    const tableName = harness.makeTableName();
    await harness.createTableWithJsonColumnType(tableName, "NVARCHAR(MAX)");
    await harness.insertResource(
      tableName,
      "Patient",
      '{\n  "resourceType": "Patient",\n  "id": "p1"\n}',
    );
    const outDir = harness.makeTempDir();

    await expect(
      exportNdjsonFiles({
        directory: outDir,
        database: harness.getDatabaseConfig(),
        tableName,
        quiet: true,
      }),
    ).rejects.toThrow(/spans multiple lines/);

    // The partially written file must not be left behind.
    expect(existsSync(join(outDir, "Patient.ndjson"))).toBe(false);
  });

  it("streams a result set larger than the write buffer", async () => {
    // Exercises the back-pressure path: the rows are far larger than the
    // default 64 KiB file buffer, so the request must be paused and resumed.
    const rowCount = 5000;
    const padding = "x".repeat(500);
    const lines = Array.from({ length: rowCount }, (_, i) =>
      JSON.stringify({
        resourceType: "Patient",
        id: `p${i}`,
        text: { status: "generated", div: padding },
      }),
    );
    const dir = harness.makeTempDir();
    harness.writeNdjson(dir, "Patient", lines);
    const tableName = harness.makeTableName();
    await harness.loadDirectory(dir, tableName);

    const outDir = harness.makeTempDir();
    const summary = await exportNdjsonFiles({
      directory: outDir,
      database: harness.getDatabaseConfig(),
      tableName,
      quiet: true,
    });

    expect(summary.rowsWritten).toBe(rowCount);
    const exported = readLines(join(outDir, "Patient.ndjson"));
    expect(exported).toHaveLength(rowCount);
    // Order is preserved across the whole result set, not just the first batch.
    expect(JSON.parse(exported[0]).id).toBe("p0");
    expect(JSON.parse(exported[rowCount - 1]).id).toBe(`p${rowCount - 1}`);
  });
});
