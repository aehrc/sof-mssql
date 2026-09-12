/**
 * Progress reporting for the NDJSON exporter.
 *
 * The exporter writes one file at a time and fails fast, so its progress model
 * is simpler than the loader's: a file count, a running row count, and the
 * resource type currently being written. The duration and throughput formatting
 * is shared with the loader.
 *
 * @author John Grimes
 */

import { formatDuration, formatThroughput } from "../loader/progress.js";
import type { ExportedFile, ExportSummary } from "./types.js";

/**
 * Progress of an export in flight.
 */
export interface ExportProgress {
  /** Number of resource types to be written. */
  totalFiles: number;
  /** Number of files completed so far. */
  filesCompleted: number;
  /** Rows written across all completed files. */
  totalRowsWritten: number;
  /** Resource type currently being written, if any. */
  currentResourceType: string | null;
  /** Rows written so far for the current resource type. */
  currentRowsWritten: number;
}

/**
 * Create a progress tracker.
 *
 * @param totalFiles - Number of resource types to be written.
 * @returns A tracker with no progress recorded.
 */
export function createExportProgress(totalFiles: number): ExportProgress {
  return {
    totalFiles,
    filesCompleted: 0,
    totalRowsWritten: 0,
    currentResourceType: null,
    currentRowsWritten: 0,
  };
}

/**
 * Format progress as a status string.
 *
 * @param progress - Progress tracker.
 * @returns Formatted status string.
 * @example
 * // "[1/2 files (50%)] Observation: 1500 rows (3500 total)"
 */
export function formatExportProgressStatus(progress: ExportProgress): string {
  const percentage = (
    (progress.filesCompleted / progress.totalFiles) *
    100
  ).toFixed(0);
  const total = progress.totalRowsWritten + progress.currentRowsWritten;
  const current = progress.currentResourceType
    ? ` ${progress.currentResourceType}: ${progress.currentRowsWritten} rows`
    : "";
  return `[${progress.filesCompleted}/${progress.totalFiles} files (${percentage}%)]${current} (${total} total)`;
}

/**
 * Print a single, overwritable progress line.
 *
 * @param progress - Progress tracker.
 */
export function printSimpleExportProgress(progress: ExportProgress): void {
  process.stdout.write(`\r${formatExportProgressStatus(progress)}`);
}

/**
 * Print a line for a completed file.
 *
 * @param file - The file that was written.
 */
export function printVerboseExportProgress(file: ExportedFile): void {
  console.log(
    `  ✓ ${file.resourceType}: ${file.rowsWritten} rows → ${file.path}`,
  );
}

/**
 * Print a summary of the export operation.
 *
 * @param summary - Export summary.
 */
export function printExportSummary(summary: ExportSummary): void {
  console.log("\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━");
  console.log("NDJSON Exporter Summary");
  console.log("━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━");
  console.log(`Files written:  ${summary.filesWritten}`);
  console.log(`Rows written:   ${summary.rowsWritten}`);
  console.log(`Duration:       ${formatDuration(summary.durationMs)}`);
  console.log(
    `Throughput:     ${formatThroughput(summary.rowsWritten, summary.durationMs)} rows/sec`,
  );
  console.log("━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n");
}
