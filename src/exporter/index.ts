/**
 * Main orchestration for the NDJSON exporter.
 *
 * Reads FHIR resources out of the resources table and writes one
 * `{ResourceType}.ndjson` file per distinct resource type, so that an exported
 * directory can be fed straight back into the loader.
 *
 * @author John Grimes
 */

import { join } from "path";
import sql, { type ConnectionPool } from "mssql";
import {
  closeConnectionPool,
  createConnectionPool,
  testConnection,
} from "../loader/connection.js";
import { tableExists } from "../loader/tables.js";
import {
  assertNoExistingOutputFiles,
  assertSafeResourceTypeNames,
  ensureOutputDirectory,
  exportFileName,
} from "./files.js";
import {
  createExportProgress,
  type ExportProgress,
  printExportSummary,
  printSimpleExportProgress,
  printVerboseExportProgress,
} from "./progress.js";
import {
  buildDistinctResourceTypesQuery,
  validateTableIdentifiers,
} from "./queries.js";
import { exportResourceType } from "./stream.js";
import type { ExportedFile, ExporterOptions, ExportSummary } from "./types.js";

/** Schema used when none is given, matching the loader. */
const DEFAULT_SCHEMA_NAME = "dbo";

/** Table used when none is given, matching the loader. */
const DEFAULT_TABLE_NAME = "fhir_resources";

/**
 * The schema and table an export reads from.
 */
interface ExportTarget {
  schemaName: string;
  tableName: string;
}

/**
 * List the distinct resource types held in the table.
 *
 * @param pool - Database connection pool.
 * @param target - Schema and table to read from.
 * @param resourceType - Optional single resource type to restrict the list to.
 * @returns The distinct resource types, in name order.
 */
async function listResourceTypes(
  pool: ConnectionPool,
  target: ExportTarget,
  resourceType?: string,
): Promise<string[]> {
  const request = pool.request();
  if (resourceType !== undefined) {
    request.input("resourceType", sql.NVarChar(64), resourceType);
  }
  const result = await request.query<{ resourceType: string }>(
    buildDistinctResourceTypesQuery(
      target.schemaName,
      target.tableName,
      resourceType !== undefined,
    ),
  );
  return result.recordset.map((row) => row.resourceType);
}

/**
 * Write one resource type's file, updating the progress tracker.
 *
 * @param pool - Database connection pool.
 * @param options - Exporter options.
 * @param target - Schema and table to read from.
 * @param resourceType - Resource type to write.
 * @param progress - Progress tracker to update.
 * @param showProgress - Whether to print the progress line.
 * @returns The file that was written.
 */
async function writeResourceTypeFile(
  pool: ConnectionPool,
  options: ExporterOptions,
  target: ExportTarget,
  resourceType: string,
  progress: ExportProgress,
  showProgress: boolean,
): Promise<ExportedFile> {
  progress.currentResourceType = resourceType;
  progress.currentRowsWritten = 0;
  const path = join(options.directory, exportFileName(resourceType));

  const rowsWritten = await exportResourceType(
    pool,
    target.schemaName,
    target.tableName,
    resourceType,
    path,
    (rows) => {
      progress.currentRowsWritten = rows;
      if (showProgress) {
        printSimpleExportProgress(progress);
      }
    },
  );

  progress.filesCompleted++;
  progress.totalRowsWritten += rowsWritten;
  progress.currentResourceType = null;
  progress.currentRowsWritten = 0;

  return { resourceType, path, rowsWritten };
}

/**
 * Write one file per resource type, in turn.
 *
 * @param pool - Database connection pool.
 * @param options - Exporter options.
 * @param target - Schema and table to read from.
 * @param resourceTypes - Resource types to export.
 * @returns The files written, in the order they were produced.
 */
async function writeResourceTypeFiles(
  pool: ConnectionPool,
  options: ExporterOptions,
  target: ExportTarget,
  resourceTypes: string[],
): Promise<ExportedFile[]> {
  const showProgress =
    options.progress === true && !options.verbose && !options.quiet;
  const progress = createExportProgress(resourceTypes.length);
  const files: ExportedFile[] = [];

  for (const resourceType of resourceTypes) {
    const file = await writeResourceTypeFile(
      pool,
      options,
      target,
      resourceType,
      progress,
      showProgress,
    );
    files.push(file);
    if (options.verbose && !options.quiet) {
      printVerboseExportProgress(file);
    }
    if (showProgress) {
      printSimpleExportProgress(progress);
    }
  }

  if (showProgress) {
    // Clear the progress line before the summary is printed.
    process.stdout.write("\r" + " ".repeat(80) + "\r");
  }

  return files;
}

/**
 * Work out which resource types to export, rejecting anything that cannot be
 * written safely.
 *
 * Every check here runs before a single file is opened, so a failure leaves the
 * output directory exactly as it was.
 *
 * @param pool - Database connection pool.
 * @param options - Exporter options.
 * @param target - Schema and table to read from.
 * @returns The resource types to export, empty if there is nothing to do.
 * @throws Error if the table is missing, a `resource_type` value is unsafe as a
 *   filename, or an output file already exists without `overwrite`.
 */
async function planExport(
  pool: ConnectionPool,
  options: ExporterOptions,
  target: ExportTarget,
): Promise<string[]> {
  if (!(await tableExists(pool, target.schemaName, target.tableName))) {
    throw new Error(
      `Table [${target.schemaName}].[${target.tableName}] does not exist. ` +
        `Load resources before exporting, or pass --table-name.`,
    );
  }

  const resourceTypes = await listResourceTypes(
    pool,
    target,
    options.resourceType,
  );
  if (resourceTypes.length === 0) {
    if (!options.quiet) {
      const scope = options.resourceType
        ? ` of type ${options.resourceType}`
        : "";
      console.log(
        `No resources${scope} found in [${target.schemaName}].` +
          `[${target.tableName}]; nothing to export.`,
      );
    }
    return [];
  }

  assertSafeResourceTypeNames(resourceTypes);
  assertNoExistingOutputFiles(
    options.directory,
    resourceTypes,
    options.overwrite === true,
  );
  return resourceTypes;
}

/**
 * Run the export against an open connection.
 *
 * @param pool - Database connection pool.
 * @param options - Exporter options.
 * @param target - Schema and table to read from.
 * @returns The files written.
 * @throws Error if the connection is unusable or the export cannot proceed.
 */
async function performExport(
  pool: ConnectionPool,
  options: ExporterOptions,
  target: ExportTarget,
): Promise<ExportedFile[]> {
  if (!(await testConnection(pool))) {
    throw new Error("Failed to connect to database");
  }

  const resourceTypes = await planExport(pool, options, target);
  if (resourceTypes.length === 0) {
    return [];
  }

  ensureOutputDirectory(options.directory);
  if (!options.quiet) {
    console.log(
      `Exporting ${resourceTypes.length} resource type(s) to ${options.directory}...`,
    );
  }

  return writeResourceTypeFiles(pool, options, target, resourceTypes);
}

/**
 * Export FHIR resources from SQL Server into NDJSON files.
 *
 * Writes one `{ResourceType}.ndjson` file per distinct resource type, streaming
 * rows so that a table larger than available memory can be exported. The `json`
 * column is written verbatim for an `NVARCHAR(MAX)` column; a native `JSON`
 * column (SQL Server 2025+) is written as SQL Server renders it, which is
 * equivalent but not necessarily byte-identical to what was loaded.
 *
 * @param options - Exporter options.
 * @returns Promise that resolves to the export summary.
 * @throws Error if the schema or table name is invalid, the table is missing, a
 *   `resource_type` value is not a valid FHIR resource type name, an output file
 *   already exists and `overwrite` was not requested, or the export fails part
 *   way through.
 * @example
 * await exportNdjsonFiles({
 *   directory: "./out",
 *   database: { host: "localhost", user: "sa", password: "pass", database: "fhir" },
 * });
 */
export async function exportNdjsonFiles(
  options: ExporterOptions,
): Promise<ExportSummary> {
  const startTime = Date.now();
  const target: ExportTarget = {
    schemaName: options.schemaName ?? DEFAULT_SCHEMA_NAME,
    tableName: options.tableName ?? DEFAULT_TABLE_NAME,
  };

  // Reject a malformed schema or table name before a connection is opened, so
  // misconfiguration is reported immediately (Constitution Principle IV).
  validateTableIdentifiers(target.schemaName, target.tableName);

  if (!options.quiet) {
    console.log(
      `Connecting to SQL Server at ${options.database.host}:${options.database.port ?? 1433}...`,
    );
  }
  const pool = await createConnectionPool(options.database);

  let files: ExportedFile[];
  try {
    files = await performExport(pool, options, target);
  } finally {
    await closeConnectionPool(pool);
  }

  const summary: ExportSummary = {
    filesWritten: files.length,
    rowsWritten: files.reduce((total, file) => total + file.rowsWritten, 0),
    durationMs: Date.now() - startTime,
    files,
  };

  if (!options.quiet && files.length > 0) {
    printExportSummary(summary);
  }

  return summary;
}

export * from "./types.js";
export * from "./files.js";
export * from "./queries.js";
export * from "./stream.js";
export * from "./progress.js";
