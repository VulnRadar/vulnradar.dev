import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { ERROR_MESSAGES } from "@/lib/config/constants";
import { verifyDomain } from "@/lib/domains/domain-service";
import { withErrorHandling } from "@/lib/api/api-utils";
import { parseIdParam } from "@/lib/api/path-id";

/** POST /api/v3/domains/[id]/verify: check DNS right now. See verifyDomain. */
export const POST = withErrorHandling(
  async (
    _request: NextRequest,
    { params }: { params: Promise<{ id: string }> },
  ) => {
    const session = await getSession();
    if (!session)
      return NextResponse.json(
        { error: ERROR_MESSAGES.UNAUTHORIZED },
        { status: 401 },
      );

    const id = parseIdParam((await params).id);
    const checked = await verifyDomain(session.userId, id);
    if (!checked.ok) {
      return NextResponse.json(
        { error: checked.error },
        { status: checked.status },
      );
    }
    return NextResponse.json({
      verified: checked.verified,
      status: checked.status,
      error: checked.error ?? undefined,
    });
  },
);
