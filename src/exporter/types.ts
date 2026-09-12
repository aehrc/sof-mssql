/**
 * Type definitions for the NDJSON exporter.
 *
 * @author John Grimes
 */

import type { DatabaseConfig } from "../loader/types.js";

/**
 * Options for the NDJSON exporter.
 */
export interface ExporterOptions {
  /** Directory to write the NDJSON files into; created if missing. */
  directory: string;
  /** Database connection configuration. */
  database: DatabaseConfig;
  /** Export only this resource type. */
  resourceType?: string;
  /** Table name holding the resources (default: fhir_resources). */
  tableName?: string;
  /** Schema name (default: dbo). */
  schemaName?: string;
  /** Replace existing output files instead of failing. */
  overwrite?: boolean;
  /** Enable verbose logging. */
  verbose?: boolean;
  /** Minimal output. */
  quiet?: boolean;
  /** Show a progress line. */
  progress?: boolean;
}

/**
 * A single file written by the exporter.
 */
export interface ExportedFile {
  /** FHIR resource type written to the file. */
  resourceType: string;
  /** Full path to the written file. */
  path: string;
  /** Number of resources written. */
  rowsWritten: number;
}

/**
 * Summary of the export operation.
 */
export interface ExportSummary {
  /** Number of files written. */
  filesWritten: number;
  /** Total resources written across all files. */
  rowsWritten: number;
  /** Duration in milliseconds. */
  durationMs: number;
  /** The files written, in the order they were produced. */
  files: ExportedFile[];
}
