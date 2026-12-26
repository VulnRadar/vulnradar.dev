import { NextResponse, type NextRequest } from "next/server";
import { API_KEY_SCOPES } from "@/lib/api/api-key-scopes";
import {
  ApiResponse,
  readJsonObject,
  withErrorHandling,
} from "@/lib/api/api-utils";
import { versioned } from "@/lib/api/v4/wrap";
import {
  authenticateHistoryCaller,
  completeCall,
  missingScope,
} from "@/lib/history/caller";
import { publicWebhook, webhookBody } from "@/lib/webhooks/public-webhook";
import { createWebhook, listWebhookRows } from "@/lib/webhooks/webhook-service";

const refused = (
  request: Request,
  { error, status }: { error: string; status: number },
) => ApiResponse.fail({ message: error, status, request });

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
    const body = webhookBody(parsed.data);
    if (!body.ok) return refused(request, body);
    // Its deliveries say what each scan found, so aiming one is reading scans.
    const refusal = missingScope(caller, API_KEY_SCOPES.SCAN_READ, request);
    if (refusal) return refusal;

    const made = await createWebhook(caller, body.body, request);
    if (!made.ok) return refused(request, made);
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
