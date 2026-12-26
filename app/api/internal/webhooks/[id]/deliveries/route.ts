import { NextRequest, NextResponse } from "next/server";
import { withErrorHandling } from "@/lib/api/api-utils";
import { parseIdParam } from "@/lib/api/path-id";
import { getSession } from "@/lib/auth";
import { ERROR_MESSAGES } from "@/lib/config/constants";
import { listWebhookDeliveries } from "@/lib/webhooks/webhook-service";

/** GET /api/internal/webhooks/[id]/deliveries: see listWebhookDeliveries. */
export const GET = withErrorHandling(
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

    const { id: idParam } = await params;
    const id = parseIdParam(idParam);
    if (id === null) {
      return NextResponse.json(
        { error: "Invalid webhook id" },
        { status: 400 },
      );
    }

    const log = await listWebhookDeliveries(session.userId, id);
    return log.ok
      ? NextResponse.json({ deliveries: log.deliveries })
      : NextResponse.json({ error: log.error }, { status: log.status });
  },
);
