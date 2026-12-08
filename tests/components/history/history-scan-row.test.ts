/**
 * The one rule this suite exists for: a scan that failed, or that was
 * abandoned before it finished, must never be treated in History as a clean
 * result.
 *
 * A scan_history row is inserted as 'pending' with summary '{}',
 * findingsCount 0 and duration 0 BEFORE any work starts, and
 * components/history/history-scan-row.tsx derived its verdict from
 * `findingsCount === 0` alone, so a dead scan drew a green shield and the
 * word "Clean". The list API has projected sh.status since the server half of
 * this fix shipped (see the comment above the SELECT in
 * app/api/v3/history/route.ts); nothing on the client read it.
 *
 * Asserted against scanRowState rather than rendered markup because that is
 * the whole decision: the row and the stats strip both branch on nothing else,
 * and the vitest config here compiles TypeScript but not JSX (no jsx runtime,
 * no jsdom), so a .tsx component cannot be imported into a suite at all.
 */
import { describe, it, expect } from "vitest";
import { scanRowState } from "@/components/history/history-types";

describe("scanRowState", () => {
  it("only calls a scan clean when it completed with nothing found", () => {
    expect(scanRowState({ status: "completed", findingsCount: 0 })).toBe(
      "clean",
    );
    expect(scanRowState({ status: "completed", findingsCount: 2 })).toBe(
      "findings",
    );
  });

  it("treats a row with no status at all as completed", () => {
    // Read-only surfaces (/host, the public-scans row) reuse ScanRecord with
    // their own column list, and every row predating the column has no status
    // either. Neither is a failed scan, so neither may lose its verdict.
    expect(scanRowState({ findingsCount: 0 })).toBe("clean");
    expect(scanRowState({ findingsCount: 4 })).toBe("findings");
  });

  it("never calls a failed scan clean, whatever its findingsCount says", () => {
    expect(scanRowState({ status: "failed", findingsCount: 0 })).toBe(
      "unfinished",
    );
    // finalizeScanFailure drops partialFindings, so a failed row's count is
    // normally 0 -- but a partial count must not promote it to a real result
    // either.
    expect(scanRowState({ status: "failed", findingsCount: 5 })).toBe(
      "unfinished",
    );
  });

  it("never calls an abandoned or in-flight scan clean", () => {
    // "Abandoned" is exactly this state: a row left 'pending' because the user
    // navigated away, until the watchdog or the boot sweep fails it.
    expect(scanRowState({ status: "pending", findingsCount: 0 })).toBe(
      "running",
    );
    expect(scanRowState({ status: "running", findingsCount: 0 })).toBe(
      "running",
    );
  });

  it("says a scan somebody stopped was cancelled, not that it broke", () => {
    expect(
      scanRowState({
        status: "failed",
        errorMessage: "Cancelled",
        findingsCount: 0,
      }),
    ).toBe("cancelled");
    // Any other failure is still just a scan that did not finish.
    expect(
      scanRowState({
        status: "failed",
        errorMessage: "Could not reach the target URL",
        findingsCount: 0,
      }),
    ).toBe("unfinished");
    expect(scanRowState({ status: "failed", findingsCount: 0 })).toBe(
      "unfinished",
    );
  });

  describe("a completed scan that did not look at everything", () => {
    // result_meta.incomplete names an area that never ran. The list endpoints
    // project it as a boolean (lib/history/list-row.ts), and it is the same
    // refusal ScanSummary makes on the detail page: nothing found is not
    // "clean" when part of the host was never read.
    it("is partly checked, never clean, when nothing was found", () => {
      expect(
        scanRowState({
          status: "completed",
          findingsCount: 0,
          incomplete: true,
        }),
      ).toBe("partial");
    });

    it("is still clean when nothing was found and nothing was missed", () => {
      expect(
        scanRowState({
          status: "completed",
          findingsCount: 0,
          incomplete: false,
        }),
      ).toBe("clean");
      // The flag is absent on the read-only surfaces that select their own
      // columns, and absent means the scan is what it says it is.
      expect(scanRowState({ status: "completed", findingsCount: 0 })).toBe(
        "clean",
      );
    });

    it("keeps the severity counts when something was found", () => {
      // The counts are the triage signal. Replacing them with a caveat would
      // hide a critical behind the word "partial", so only the would-be
      // "clean" is replaced.
      expect(
        scanRowState({
          status: "completed",
          findingsCount: 3,
          incomplete: true,
        }),
      ).toBe("findings");
    });

    it("does not let the flag outrank a scan that never finished", () => {
      expect(
        scanRowState({ status: "failed", findingsCount: 0, incomplete: true }),
      ).toBe("unfinished");
      expect(
        scanRowState({
          status: "pending",
          findingsCount: 0,
          incomplete: true,
        }),
      ).toBe("running");
      expect(
        scanRowState({
          status: "failed",
          errorMessage: "Cancelled",
          findingsCount: 0,
          incomplete: true,
        }),
      ).toBe("cancelled");
    });
  });

  it("treats an unrecognised status as completed rather than as a non-result", () => {
    // A status this client does not know is not evidence the scan died, and
    // failing the other way would blank out every row on a schema change.
    expect(scanRowState({ status: "queued", findingsCount: 0 })).toBe("clean");
    expect(scanRowState({ status: "queued", findingsCount: 1 })).toBe(
      "findings",
    );
  });

  // The dashboard's Recent scans widget still reads the internal route's
  // snake_case row. The helper takes both until that widget maps its rows.
  it("reads the dashboard's snake_case row too", () => {
    expect(scanRowState({ status: "completed", findings_count: 0 })).toBe(
      "clean",
    );
    expect(scanRowState({ status: "completed", findings_count: 3 })).toBe(
      "findings",
    );
    expect(
      scanRowState({
        status: "failed",
        findings_count: 0,
        error_message: "Cancelled",
      }),
    ).toBe("cancelled");
  });
});
