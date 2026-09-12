/**
 * Unit tests for export progress formatting.
 *
 * @author John Grimes
 */

import { describe, expect, it } from "vitest";
import { createExportProgress, formatExportProgressStatus } from "./progress";

describe("formatExportProgressStatus", () => {
  it("reports no progress before the first file completes", () => {
    expect(formatExportProgressStatus(createExportProgress(2))).toBe(
      "[0/2 files (0%)] (0 total)",
    );
  });

  it("counts the file in flight towards the running total", () => {
    // The total spans completed files plus the rows written so far for the file
    // currently being streamed, otherwise a long file would appear stalled.
    const progress = createExportProgress(2);
    progress.filesCompleted = 1;
    progress.totalRowsWritten = 3000;
    progress.currentResourceType = "Observation";
    progress.currentRowsWritten = 1500;

    expect(formatExportProgressStatus(progress)).toBe(
      "[1/2 files (50%)] Observation: 1500 rows (4500 total)",
    );
  });

  it("reports completion when every file is written", () => {
    const progress = createExportProgress(4);
    progress.filesCompleted = 4;
    progress.totalRowsWritten = 10;

    expect(formatExportProgressStatus(progress)).toBe(
      "[4/4 files (100%)] (10 total)",
    );
  });
});
