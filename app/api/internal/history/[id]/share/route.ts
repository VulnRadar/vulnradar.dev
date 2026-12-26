import { NextRequest, NextResponse } from "next/server";
import { withErrorHandling } from "@/lib/api/api-utils";
import { getSession } from "@/lib/auth";
import { ERROR_MESSAGES } from "@/lib/config/constants";
import { shareScan, unshareScan } from "@/lib/history/share-scan";

type ShareContext = { params: Promise<{ id: string }> };

export const POST = withErrorHandling(
  async (request: NextRequest, { params }: ShareContext) => {
    const session = await getSession();
    if (!session) {
      return NextResponse.json(
        { error: ERROR_MESSAGES.UNAUTHORIZED },
        { status: 401 },
      );
    }

    const { id } = await params;
    const body: unknown = await request.json().catch(() => null);
    return shareScan(
      session.userId,
      id,
      body && typeof body === "object" ? (body as Record<string, unknown>) : {},
    );
  },
);

export const DELETE = withErrorHandling(
  async (_request: NextRequest, { params }: ShareContext) => {
    const session = await getSession();
    if (!session) {
      return NextResponse.json(
        { error: ERROR_MESSAGES.UNAUTHORIZED },
        { status: 401 },
      );
    }

    const { id } = await params;
    return unshareScan(session.userId, id);
  },
);
