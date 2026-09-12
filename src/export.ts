#!/usr/bin/env node

/**
 * CLI command for exporting FHIR resources from SQL Server to NDJSON files.
 *
 * The inverse of the `load` command: it writes one `{ResourceType}.ndjson` file
 * per distinct resource type, so an exported directory can be loaded again.
 *
 * @author John Grimes
 */

import { Command } from "commander";
import { exportNdjsonFiles } from "./exporter/index.js";
import type { ExporterOptions } from "./exporter/types.js";
import { getDatabaseConfigFromEnv } from "./loader/index.js";

/**
 * Build exporter options from command options.
 *
 * Connection details fall back to the `MSSQL_*` environment variables, exactly
 * as they do for `load`.
 *
 * @param directory - Directory to export into.
 * @param commandOptions - Command options as parsed by commander.
 * @returns Exporter options.
 * @throws Error if the database configuration is incomplete.
 */
export function buildExporterOptions(
  directory: string,
  commandOptions: Record<string, unknown>,
): ExporterOptions {
  return {
    directory,
    database: getDatabaseConfigFromEnv({
      host: commandOptions.host as string | undefined,
      port: commandOptions.port as number | undefined,
      user: commandOptions.user as string | undefined,
      password: commandOptions.password as string | undefined,
      database: commandOptions.database as string | undefined,
      trustServerCertificate: commandOptions.trustServerCertificate as
        | boolean
        | undefined,
      requestTimeout: commandOptions.requestTimeout as number | undefined,
    }),
    resourceType: commandOptions.resourceType as string | undefined,
    tableName: commandOptions.tableName as string | undefined,
    schemaName: commandOptions.schemaName as string | undefined,
    overwrite: commandOptions.overwrite as boolean | undefined,
    verbose: commandOptions.verbose as boolean | undefined,
    quiet: commandOptions.quiet as boolean | undefined,
    progress: commandOptions.progress as boolean | undefined,
  };
}

/**
 * Handle the export command action.
 *
 * @param directory - Directory to export into.
 * @param commandOptions - Command options.
 */
async function handleExportCommand(
  directory: string,
  commandOptions: Record<string, unknown>,
): Promise<void> {
  try {
    await exportNdjsonFiles(buildExporterOptions(directory, commandOptions));
  } catch (err) {
    console.error(`Error: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
}

/**
 * Create the export command.
 *
 * @returns Commander command for exporting NDJSON files.
 */
export function createExportCommand(): Command {
  const command = new Command("export");

  command
    .description("Export FHIR resources from SQL Server to NDJSON files")
    .argument("<directory>", "Directory to write NDJSON files into")
    .option("--host <host>", "Database server hostname")
    .option("--port <port>", "Database server port", parseInt)
    .option("--user <user>", "Database username")
    .option("--password <password>", "Database password")
    .option("--database <database>", "Database name")
    // No commander default: an explicit `false` would shadow
    // MSSQL_TRUST_SERVER_CERTIFICATE, which is resolved downstream.
    .option("--trust-server-certificate", "Trust server certificate")
    .option(
      "--request-timeout <ms>",
      "Request timeout in milliseconds",
      parseInt,
      300000,
    )
    .option("--resource-type <type>", "Only export specific resource type")
    .option("--table-name <name>", "Table name (default: fhir_resources)")
    .option("--schema-name <name>", "Schema name (default: dbo)")
    .option("--overwrite", "Replace existing output files", false)
    .option("--verbose", "Enable verbose logging", false)
    .option("--quiet", "Minimal output", false)
    .option("--progress", "Show progress", false)
    .action(handleExportCommand);

  return command;
}
