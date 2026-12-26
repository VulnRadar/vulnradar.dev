import { NextRequest, NextResponse } from "next/server";
import { readJsonObject, withErrorHandling } from "@/lib/api/api-utils";
import { parseIdParam } from "@/lib/api/path-id";
import { getSession } from "@/lib/auth";
import { ERROR_MESSAGES } from "@/lib/config/constants";
import { updateWebhook } from "@/lib/webhooks/webhook-service";

/**
 * Edit or pause/resume a webhook. PATCH /webhooks without an id sends a test
 * payload instead. The rules are in updateWebhook, shared with API v4.
 */
export const PATCH = withErrorHandling(
  async (
    request: NextRequest,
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

    // An empty body is allowed through so that it is answered as "Nothing to
    // update", the same as `{}`.
    const parsed = await readJsonObject(request, { allowEmpty: true });
    if (!parsed.ok) return parsed.response;
    const saved = await updateWebhook(session, id, parsed.data, request);
    return saved.ok
      ? NextResponse.json(saved.row)
      : NextResponse.json({ error: saved.error }, { status: saved.status });
  },
);
