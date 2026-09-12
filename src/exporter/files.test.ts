/**
 * Unit tests for export output file naming and pre-flight safety checks.
 *
 * The exporter derives a filename from a value read out of the database's
 * `resource_type` column, so these tests pin down both the naming convention
 * that `load` expects and the rejection of values that are unsafe or invalid as
 * filenames.
 *
 * @author John Grimes
 */

import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { afterEach, describe, expect, it } from "vitest";
import {
  assertNoExistingOutputFiles,
  assertSafeResourceTypeNames,
  ensureOutputDirectory,
  exportFileName,
} from "./files";

const tempDirs: string[] = [];

/**
 * Create a temporary directory that is removed after the test.
 *
 * @returns Path to the new directory.
 */
function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "sof-export-files-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop() as string, { recursive: true, force: true });
  }
});

describe("exportFileName", () => {
  it("uses the {ResourceType}.ndjson convention that load expects", () => {
    expect(exportFileName("Patient")).toBe("Patient.ndjson");
    expect(exportFileName("MedicationRequest")).toBe(
      "MedicationRequest.ndjson",
    );
  });
});

describe("assertSafeResourceTypeNames", () => {
  it("accepts FHIR resource type names", () => {
    expect(() =>
      assertSafeResourceTypeNames(["Patient", "Observation", "List"]),
    ).not.toThrow();
  });

  it("rejects a value that would escape the output directory", () => {
    // The resource_type column is NVARCHAR(64) and holds whatever was loaded,
    // so a path traversal attempt must be refused rather than sanitised.
    expect(() => assertSafeResourceTypeNames(["../escape"])).toThrow(
      /\.\.\/escape/,
    );
  });

  it("rejects path separators, spaces and leading digits", () => {
    expect(() => assertSafeResourceTypeNames(["Patient/1"])).toThrow(
      /Patient\/1/,
    );
    expect(() => assertSafeResourceTypeNames(["Patient x"])).toThrow(
      /Patient x/,
    );
    expect(() => assertSafeResourceTypeNames(["1Patient"])).toThrow(/1Patient/);
    expect(() => assertSafeResourceTypeNames([""])).toThrow();
  });

  it("rejects a lower-case initial letter that load would not discover", () => {
    // The loader only recognises {ResourceType}.ndjson where the resource type
    // starts with an upper-case letter, so exporting a row whose resource_type
    // is `patient` would produce a file that a subsequent load silently skips.
    expect(() => assertSafeResourceTypeNames(["patient"])).toThrow(/patient/);
  });

  it("rejects a value longer than the resource_type column allows", () => {
    const tooLong = "A".repeat(65);
    expect(() => assertSafeResourceTypeNames([tooLong])).toThrow();
  });

  it("names every offending value, not just the first", () => {
    // A single failure should tell the operator about all the bad rows so the
    // data can be fixed in one pass.
    expect(() =>
      assertSafeResourceTypeNames(["Patient", "../escape", "bad name"]),
    ).toThrow(/\.\.\/escape.*bad name|bad name.*\.\.\/escape/s);
  });
});

describe("ensureOutputDirectory", () => {
  it("creates the directory, including missing parents", () => {
    const dir = join(makeTempDir(), "nested", "out");
    ensureOutputDirectory(dir);
    expect(existsSync(dir)).toBe(true);
  });

  it("is a no-op when the directory already exists", () => {
    const dir = makeTempDir();
    ensureOutputDirectory(dir);
    ensureOutputDirectory(dir);
    expect(existsSync(dir)).toBe(true);
  });

  it("throws when the path exists as a file", () => {
    const file = join(makeTempDir(), "not-a-directory");
    writeFileSync(file, "x", "utf-8");
    expect(() => ensureOutputDirectory(file)).toThrow();
  });
});

describe("assertNoExistingOutputFiles", () => {
  it("passes when no output file exists", () => {
    const dir = makeTempDir();
    expect(() =>
      assertNoExistingOutputFiles(dir, ["Patient", "Observation"], false),
    ).not.toThrow();
  });

  it("rejects before writing when an output file already exists", () => {
    const dir = makeTempDir();
    writeFileSync(join(dir, "Patient.ndjson"), "existing\n", "utf-8");

    // The message must name the file and point at the escape hatch.
    expect(() =>
      assertNoExistingOutputFiles(dir, ["Patient", "Observation"], false),
    ).toThrow(/Patient\.ndjson[\s\S]*--overwrite/);

    // The pre-flight check must leave the existing file untouched.
    expect(readFileSync(join(dir, "Patient.ndjson"), "utf-8")).toBe(
      "existing\n",
    );
  });

  it("names every colliding file so one run reports them all", () => {
    const dir = makeTempDir();
    writeFileSync(join(dir, "Patient.ndjson"), "a\n", "utf-8");
    writeFileSync(join(dir, "Observation.ndjson"), "b\n", "utf-8");
    expect(() =>
      assertNoExistingOutputFiles(dir, ["Patient", "Observation"], false),
    ).toThrow(/Observation\.ndjson/);
  });

  it("permits existing files when overwrite is requested", () => {
    const dir = makeTempDir();
    writeFileSync(join(dir, "Patient.ndjson"), "existing\n", "utf-8");
    expect(() =>
      assertNoExistingOutputFiles(dir, ["Patient"], true),
    ).not.toThrow();
  });
});
