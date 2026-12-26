import { NextResponse, type NextRequest } from "next/server";
import { API_KEY_SCOPES } from "@/lib/api/api-key-scopes";
import { ApiResponse, withErrorHandling } from "@/lib/api/api-utils";
import { parseIdParam } from "@/lib/api/path-id";
import { versioned } from "@/lib/api/v4/wrap";
import { authenticateHistoryCaller, completeCall } from "@/lib/history/caller";
import { publicDelivery } from "@/lib/webhooks/public-webhook";
import { listWebhookDeliveries } from "@/lib/webhooks/webhook-service";

type WebhookContext = { params: Promise<{ webhookId: string }> };

const INVALID_ID = { status: 400, error: "Invalid webhook id" };

const refused = (
  request: Request,
  { error, status }: { error: string; status: number },
) => ApiResponse.fail({ message: error, status, request });

export const GET = versioned(
  "webhooks.deliveries",
  withErrorHandling(
    async (request: NextRequest, { params }: WebhookContext) => {
      const authenticated = await authenticateHistoryCaller(
        request,
        API_KEY_SCOPES.WEBHOOK_READ,
      );
      if (!authenticated.ok) return authenticated.response;
      const { caller } = authenticated;

      const id = parseIdParam((await params).webhookId);
      if (id === null) return refused(request, INVALID_ID);

      const log = await listWebhookDeliveries(caller.userId, id);
      if (!log.ok) return refused(request, log);
      return completeCall(
        caller,
        NextResponse.json({ deliveries: log.deliveries.map(publicDelivery) }),
      );
    },
  ),
);
