import { NextResponse, type NextRequest } from "next/server";
import { API_KEY_SCOPES } from "@/lib/api/api-key-scopes";
import {
  ApiResponse,
  readJsonObject,
  withErrorHandling,
} from "@/lib/api/api-utils";
import { versioned } from "@/lib/api/v4/wrap";
import { authenticateHistoryCaller, completeCall } from "@/lib/history/caller";
import { publicWebhook, webhookBody } from "@/lib/webhooks/public-webhook";
import { createWebhook, listWebhookRows } from "@/lib/webhooks/webhook-service";

export const GET = versioned(
  "webhooks.list",
  withErrorHandling(async (request: NextRequest) => {
    const authenticated = await authenticateHistoryCaller(
      request,
      API_KEY_SCOPES.WEBHOOK_READ,
    );
    if (!authenticated.ok) return authenticated.response;
    const { caller } = authenticated;

    const rows = await listWebhookRows(caller.userId);
    return completeCall(
      caller,
      NextResponse.json({
        webhooks: rows.map((row) => publicWebhook(row, caller.userId)),
      }),
    );
  }),
);

export const POST = versioned(
  "webhooks.create",
  withErrorHandling(async (request: NextRequest) => {
    const authenticated = await authenticateHistoryCaller(
      request,
      API_KEY_SCOPES.WEBHOOK_WRITE,
    );
    if (!authenticated.ok) return authenticated.response;
    const { caller } = authenticated;

    const parsed = await readJsonObject(request);
    if (!parsed.ok) return parsed.response;
    const made = await createWebhook(caller, webhookBody(parsed.data), request);
    if (!made.ok) {
      return ApiResponse.fail({
        message: made.error,
        status: made.status,
        request,
      });
    }
    return completeCall(
      caller,
      NextResponse.json(
        {
          ...publicWebhook(made.row, caller.userId),
          secret: made.row.secret,
        },
        { status: 201 },
      ),
    );
  }),
);
