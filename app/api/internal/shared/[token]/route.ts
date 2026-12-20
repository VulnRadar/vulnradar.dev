import { NextRequest, NextResponse } from "next/server";
import { withErrorHandling } from "@/lib/api/api-utils";
import { loadSharedScan } from "@/lib/shared/load-shared-scan";

export const GET = withErrorHandling(
  async (
    _request: NextRequest,
    { params }: { params: Promise<{ token: string }> },
  ) => {
    const { token } = await params;

    if (!token || token.length !== 64) {
      return NextResponse.json(
        { error: "Invalid share link" },
        { status: 400 },
      );
    }

    const report = await loadSharedScan(token);
    if (!report) {
      return NextResponse.json(
        { error: "Shared scan not found or link has been revoked" },
        { status: 404 },
      );
    }
    return NextResponse.json(report);
  },
);
