import { NextRequest, NextResponse } from "next/server";
import { withErrorHandling } from "@/lib/api/api-utils";
import { getSession } from "@/lib/auth";
import { ERROR_MESSAGES } from "@/lib/config/constants";
import { purgeScan } from "@/lib/admin/purge-user-scans";
import { resolveScanRow } from "@/lib/history/resolve-scan";

export const DELETE = withErrorHandling(
  async (
    _request: NextRequest,
    { params }: { params: Promise<{ id: string }> },
  ) => {
    const session = await getSession();
    if (!session) {
      return NextResponse.json(
        { error: ERROR_MESSAGES.UNAUTHORIZED },
        { status: 401 },
      );
    }

    const { id } = await params;

    // Get the scan to verify ownership (by opaque public_id, or a legacy id).
    const scan = await resolveScanRow(id);

    if (!scan) {
      return NextResponse.json({ error: "Scan not found" }, { status: 404 });
    }

    // Only the owner can delete their own scans. Anyone else gets the same 404
    // as a missing id: a 403 here told whoever walked the sequential legacy ids
    // which of them were real scans (bug-api-11).
    if (scan.user_id !== session.userId) {
      return NextResponse.json({ error: "Scan not found" }, { status: 404 });
    }

    // The host report the scan sourced goes in the same statement: deleting the
    // scan first would null its source and leave the findings copy on /host.
    // purgeScan checks the owner in SQL too, so a change to the guard above
    // cannot turn this into delete-any-scan-by-id.
    try {
      await purgeScan(scan.id, session.userId);
      return NextResponse.json({ success: true });
    } catch (error) {
      console.error("Failed to delete scan:", error);
      return NextResponse.json(
        { error: "Failed to delete scan" },
        { status: 500 },
      );
    }
  },
);
