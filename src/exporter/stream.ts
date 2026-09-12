/**
 * Streaming NDJSON exporter.
 *
 * Reads one resource type at a time straight out of SQL Server and appends each
 * resource to its output file as it arrives, so a table far larger than
 * available memory can be exported.
 *
 * @author John Grimes
 */

import { createWriteStream, rmSync, type WriteStream } from "fs";
import { finished } from "stream/promises";
import sql, { type ConnectionPool, type Request } from "mssql";
import { buildResourceExportQuery } from "./queries.js";

/** How often, in rows, to report progress while streaming. */
const PROGRESS_INTERVAL_ROWS = 1000;

/**
 * A row of the export query: the resource's JSON text.
 */
interface ExportRow {
  json: string | null;
}

/**
 * The mutable state shared by the row handler and its caller.
 */
interface RowContext {
  /** File the resources are being written to. */
  output: WriteStream;
  /** Database request the rows are arriving on. */
  request: Request;
  /** Resource type being exported, for error messages. */
  resourceType: string;
  /** Rows written so far. */
  rowsWritten: number;
  /** Optional progress callback. */
  onProgress?: (rowsWritten: number) => void;
  /** Abandon the export with an error. */
  fail: (error: Error) => void;
}

/**
 * Write one row to the output file, applying back-pressure.
 *
 * @param context - The streaming context.
 * @param row - The row to write.
 */
function writeRow(context: RowContext, row: ExportRow): void {
  const json = row.json;
  if (json === null) {
    context.fail(
      new Error(
        `Row ${context.rowsWritten + 1} of ${context.resourceType} has a ` +
          `null json value.`,
      ),
    );
    return;
  }
  // NDJSON carries one resource per line, so a stored document containing a
  // line break cannot be written verbatim without producing a file that cannot
  // be loaded again.
  if (/[\r\n]/.test(json)) {
    context.fail(
      new Error(
        `Row ${context.rowsWritten + 1} of ${context.resourceType} spans ` +
          `multiple lines, which cannot be represented in NDJSON. Store each ` +
          `resource as a single line of JSON.`,
      ),
    );
    return;
  }

  const drained = context.output.write(`${json}\n`);
  context.rowsWritten++;
  if (
    context.onProgress &&
    context.rowsWritten % PROGRESS_INTERVAL_ROWS === 0
  ) {
    context.onProgress(context.rowsWritten);
  }
  if (!drained) {
    // Stop pulling rows until the file has caught up.
    context.request.pause();
    context.output.once("drain", () => context.request.resume());
  }
}

/**
 * Run the query and resolve once every row has been handed to {@link writeRow}.
 *
 * @param context - The streaming context, whose `fail` is wired up here.
 * @param query - The export query.
 * @returns Promise that resolves when the result set is exhausted.
 * @throws Error if the query fails or a row cannot be written.
 */
function consumeRows(context: RowContext, query: string): Promise<void> {
  const request = context.request;
  return new Promise<void>((resolve, reject) => {
    let settled = false;
    context.fail = (error: Error): void => {
      if (settled) {
        return;
      }
      settled = true;
      request.cancel();
      reject(error);
    };

    context.output.on("error", context.fail);
    request.on("error", context.fail);
    request.on("row", (row: ExportRow) => {
      if (!settled) {
        writeRow(context, row);
      }
    });
    request.on("done", () => {
      if (!settled) {
        settled = true;
        resolve();
      }
    });

    // In streaming mode results arrive through the events above; the promise is
    // only watched so that a rejection is not left unhandled.
    void request.query(query).catch(context.fail);
  });
}

/**
 * Stream the rows of one resource type into an open file.
 *
 * @param pool - Database connection pool.
 * @param query - The export query.
 * @param resourceType - FHIR resource type to export.
 * @param output - File to write to.
 * @param onProgress - Optional callback invoked with the running row count.
 * @returns Promise that resolves to the number of rows written.
 * @throws Error if the query fails or a row cannot be written.
 */
async function streamResourceRows(
  pool: ConnectionPool,
  query: string,
  resourceType: string,
  output: WriteStream,
  onProgress?: (rowsWritten: number) => void,
): Promise<number> {
  const request = pool.request();
  request.stream = true;
  request.input("resourceType", sql.NVarChar(64), resourceType);

  const context: RowContext = {
    output,
    request,
    resourceType,
    rowsWritten: 0,
    onProgress,
    fail: () => undefined,
  };

  await consumeRows(context, query);

  return context.rowsWritten;
}

/**
 * Export a single resource type to an NDJSON file.
 *
 * Rows are streamed with back-pressure: when the output file cannot accept more
 * data the database request is paused until the file drains, so neither the
 * result set nor the file buffer grows without bound.
 *
 * @param pool - Database connection pool.
 * @param schemaName - Schema name.
 * @param tableName - Table name.
 * @param resourceType - FHIR resource type to export.
 * @param path - Path of the file to write.
 * @param onProgress - Optional callback invoked with the running row count.
 * @returns Promise that resolves to the number of resources written.
 * @throws Error if the query fails, the file cannot be written, or a stored
 *   resource spans multiple lines. Any partially written file is removed.
 */
export async function exportResourceType(
  pool: ConnectionPool,
  schemaName: string,
  tableName: string,
  resourceType: string,
  path: string,
  onProgress?: (rowsWritten: number) => void,
): Promise<number> {
  const query = buildResourceExportQuery(schemaName, tableName);
  // Truncates any existing file, which is only reachable once the caller's
  // overwrite pre-flight has passed.
  const output = createWriteStream(path, { encoding: "utf-8", flags: "w" });

  try {
    const rowsWritten = await streamResourceRows(
      pool,
      query,
      resourceType,
      output,
      onProgress,
    );
    output.end();
    await finished(output);
    if (onProgress) {
      onProgress(rowsWritten);
    }
    return rowsWritten;
  } catch (error) {
    output.destroy();
    // A half-written file would look like a complete export, so remove it. If
    // the removal itself fails - the path is a directory, say, or the parent is
    // not writable - the original error is still the useful one, so the cleanup
    // failure is swallowed rather than allowed to replace it.
    try {
      rmSync(path, { force: true });
    } catch {
      // Deliberately ignored; see above.
    }
    throw error;
  }
}
