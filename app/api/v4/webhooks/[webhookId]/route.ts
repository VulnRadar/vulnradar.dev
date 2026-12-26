import { NextResponse, type NextRequest } from "next/server";
import { API_KEY_SCOPES } from "@/lib/api/api-key-scopes";
import {
  ApiResponse,
  readJsonObject,
  withErrorHandling,
} from "@/lib/api/api-utils";
import { parseIdParam } from "@/lib/api/path-id";
import { versioned } from "@/lib/api/v4/wrap";
import {
  authenticateHistoryCaller,
  completeCall,
  missingScope,
} from "@/lib/history/caller";
import { publicWebhook, webhookBody } from "@/lib/webhooks/public-webhook";
import { deleteWebhook, updateWebhook } from "@/lib/webhooks/webhook-service";

type WebhookContext = { params: Promise<{ webhookId: string }> };

const INVALID_ID = { status: 400, error: "Invalid webhook id" };

const refused = (
  request: Request,
  { error, status }: { error: string; status: number },
) => ApiResponse.fail({ message: error, status, request });

export const PATCH = versioned(
  "webhooks.update",
  withErrorHandling(
    async (request: NextRequest, { params }: WebhookContext) => {
      const authenticated = await authenticateHistoryCaller(
        request,
        API_KEY_SCOPES.WEBHOOK_WRITE,
      );
      if (!authenticated.ok) return authenticated.response;
      const { caller } = authenticated;

      const id = parseIdParam((await params).webhookId);
      if (id === null) return refused(request, INVALID_ID);

      const parsed = await readJsonObject(request);
      if (!parsed.ok) return parsed.response;
      const body = webhookBody(parsed.data);
      if (!body.ok) return refused(request, body);
      // Its deliveries say what each scan found, so aiming one is reading scans.
      if (body.body.url !== undefined) {
        const refusal = missingScope(caller, API_KEY_SCOPES.SCAN_READ, request);
        if (refusal) return refusal;
      }
      const saved = await updateWebhook(caller, id, body.body, request);
      if (!saved.ok) return refused(request, saved);
      return completeCall(
        caller,
        NextResponse.json(publicWebhook(saved.row, caller.userId)),
      );
    },
  ),
);

export const DELETE = versioned(
  "webhooks.delete",
  withErrorHandling(
    async (request: NextRequest, { params }: WebhookContext) => {
      const authenticated = await authenticateHistoryCaller(
        request,
        API_KEY_SCOPES.WEBHOOK_WRITE,
      );
      if (!authenticated.ok) return authenticated.response;
      const { caller } = authenticated;

      const id = parseIdParam((await params).webhookId);
      if (id === null) return refused(request, INVALID_ID);

      const deleted = await deleteWebhook(caller, id, request);
      if (!deleted.ok) return refused(request, deleted);
      return completeCall(
        caller,
        NextResponse.json({ success: true, message: "Webhook deleted." }),
      );
    },
  ),
);
