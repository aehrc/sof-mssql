/**
 * End-to-end tests for the `export` CLI command.
 *
 * These run the command the way a user does - as a process, configured purely
 * through the `MSSQL_*` environment variables - so the commander wiring, option
 * mapping, exit codes and console output are all exercised, not just the
 * library entry point.
 *
 * @author John Grimes
 */

import { execFile } from "child_process";
import { existsSync, readFileSync } from "fs";
import { join } from "path";
import { promisify } from "util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createLoaderIntegrationHarness } from "../tests/utils/loaderIntegration";

const execFileAsync = promisify(execFile);

const harness = createLoaderIntegrationHarness();

const PATIENT_LINES = [
  '{"resourceType":"Patient","id":"p1","active":true}',
  '{"resourceType":"Patient","id":"p2","active":false}',
];

beforeAll(() => harness.connect());
afterAll(() => harness.cleanup());

/**
 * Run the export command in a child process.
 *
 * The connection is configured entirely through the environment, which is how
 * the loader's own documentation tells users to run it, so an environment
 * variable that the CLI ignored would fail here.
 *
 * @param args - Arguments after `export`.
 * @returns The exit code, stdout and stderr.
 */
async function runExport(
  args: string[],
): Promise<{ code: number; stdout: string; stderr: string }> {
  const config = harness.getDatabaseConfig();
  // Assigned rather than declared inline: the MSSQL_* names are environment
  // variables, not code identifiers.
  const env: Record<string, string | undefined> = { ...process.env };
  env.MSSQL_HOST = config.host;
  env.MSSQL_PORT = String(config.port ?? 1433);
  env.MSSQL_USER = config.user;
  env.MSSQL_PASSWORD = config.password;
  env.MSSQL_DATABASE = config.database;
  env.MSSQL_TRUST_SERVER_CERTIFICATE = String(
    config.trustServerCertificate === true,
  );
  try {
    const { stdout, stderr } = await execFileAsync(
      "npx",
      ["tsx", "src/cli.ts", "export", ...args],
      { env, cwd: process.cwd() },
    );
    return { code: 0, stdout, stderr };
  } catch (error) {
    const failure = error as {
      code?: number;
      stdout?: string;
      stderr?: string;
    };
    return {
      code: failure.code ?? 1,
      stdout: failure.stdout ?? "",
      stderr: failure.stderr ?? "",
    };
  }
}

describe("sof-mssql export CLI", () => {
  it("exports resources using only environment configuration", async () => {
    const fixtureDir = harness.makeTempDir();
    harness.writeNdjson(fixtureDir, "Patient", PATIENT_LINES);
    const tableName = harness.makeTableName();
    await harness.loadDirectory(fixtureDir, tableName);
    const outDir = harness.makeTempDir();

    const result = await runExport([
      outDir,
      "--table-name",
      tableName,
      "--verbose",
    ]);

    expect(result.code).toBe(0);
    expect(result.stdout).toContain("Patient: 2 rows");
    expect(readFileSync(join(outDir, "Patient.ndjson"), "utf-8")).toBe(
      PATIENT_LINES.join("\n") + "\n",
    );
  }, 60000);

  it("exits non-zero and explains the collision when a file exists", async () => {
    const fixtureDir = harness.makeTempDir();
    harness.writeNdjson(fixtureDir, "Patient", PATIENT_LINES);
    const tableName = harness.makeTableName();
    await harness.loadDirectory(fixtureDir, tableName);
    const outDir = harness.makeTempDir();

    expect((await runExport([outDir, "--table-name", tableName])).code).toBe(0);
    const second = await runExport([outDir, "--table-name", tableName]);

    expect(second.code).toBe(1);
    expect(second.stderr).toContain("--overwrite");

    // With the flag, the same command succeeds.
    const third = await runExport([
      outDir,
      "--table-name",
      tableName,
      "--overwrite",
    ]);
    expect(third.code).toBe(0);
    expect(existsSync(join(outDir, "Patient.ndjson"))).toBe(true);
  }, 120000);
});
