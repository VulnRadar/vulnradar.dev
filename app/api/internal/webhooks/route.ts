import { NextRequest, NextResponse } from "next/server";
import { readJsonObject, withErrorHandling } from "@/lib/api/api-utils";
import { parseRowId } from "@/lib/teams/parse-id";
import { isIP } from "node:net";
import { getSession } from "@/lib/auth";
import pool from "@/lib/database/db";
import {
  ERROR_MESSAGES,
  APP_NAME,
  BRANDING_PRIMARY_COLOR,
} from "@/lib/config/constants";
import { getSetting } from "@/lib/config/runtime-config";
import { safeFetch, validateScanTarget } from "@/lib/scanner/safe-fetch";
import { extractRootDomain } from "@/lib/scanner/root-domain";
import { isDiscordHost } from "@/lib/net/discord-webhook";
import { isTeamsWorkflowHost, teamsCardMessage } from "@/lib/net/teams-webhook";
import { checkRateLimit } from "@/lib/rate-limiting/rate-limit";
import { burstLimitedResponse } from "@/lib/api/rate-limit-response";
import { TOO_MANY_ATTEMPTS } from "@/lib/api/retry-in";
import { deliveryFormat, detectWebhookType } from "@/lib/webhooks/detect-type";
import {
  readWebhookHost,
  readWebhookSecret,
  readWebhookUrl,
} from "@/lib/webhooks/secret";
import {
  buildDeliveryHeaders,
  readResponseSnippet,
} from "@/lib/webhooks/delivery";
import {
  DELIVERY_TIMEOUT_MS,
  newDeliveryEnvelope,
  TEST_SEND_TARGET_LIMIT,
  TEST_SEND_USER_LIMIT,
} from "@/lib/webhooks/delivery-contract";
import {
  getTeamResourceAccess,
  type TeamResourceAccess,
} from "@/lib/auth/team-resource-access";
import {
  createWebhook,
  deleteWebhook,
  listWebhookRows,
  type WebhookFailure,
} from "@/lib/webhooks/webhook-service";

const TEST_ERROR_SNIPPET_MAX = 100;

const TEST_TARGET_REFUSED =
  "This webhook's address is not a public endpoint, so nothing was sent.";

function parseStoredUrl(url: string): URL | null {
  try {
    return new URL(url);
  } catch {
    return null;
  }
}

function testRateLimited(rl: { retryAfterSeconds: number }) {
  return burstLimitedResponse(
    rl,
    TOO_MANY_ATTEMPTS("test deliveries", rl.retryAfterSeconds),
    { success: false },
  );
}

/**
 * The bucket for the place a test is sent. Normally the registrable domain, so
 * that subdomains cannot be used to dodge it, and the whole address for an IP,
 * whose last two octets are not a domain. Discord, Slack and Teams are the
 * exception: every webhook on the deployment shares those domains (a Teams
 * workflow URL is on Microsoft's logic.azure.com or powerplatform.com, along
 * with every other tenant's), and one bucket there would let a single account
 * spend everybody's Test button, so those count per webhook. By id, because
 * the URL is a credential and this key is stored in plain text.
 *
 * Discord goes by its host rather than the detected type: its /github endpoint
 * is detected as generic and would otherwise land in one discord.com bucket.
 * The trailing dot comes off because new URL() keeps it, and example.com. is
 * example.com to DNS but a second bucket to a string comparison.
 */
function testTargetLimitKey(webhookId: number, url: string): string {
  const parsedHost = parseStoredUrl(url)?.hostname;
  const hostname = parsedHost?.endsWith(".")
    ? parsedHost.slice(0, -1)
    : parsedHost;
  const perWebhook =
    !hostname ||
    isDiscordHost(hostname) ||
    isTeamsWorkflowHost(hostname) ||
    detectWebhookType(url) === "slack";
  const scope = perWebhook
    ? `id-${webhookId}`
    : isIP(hostname)
      ? hostname
      : extractRootDomain(hostname).toLowerCase();
  return `webhook-test-target:${scope}`;
}

/**
 * The answer for a test that never got a response. Written out rather than
 * passed through: the underlying message can name internal addresses and
 * socket errors, and this body goes straight to the browser.
 */
function testFailure(err: unknown): { status: number; error: string } {
  switch ((err as { code?: unknown } | null)?.code) {
    case "timeout":
      return {
        status: 504,
        error: `Your endpoint did not answer within ${DELIVERY_TIMEOUT_MS / 1000} seconds.`,
      };
    case "tls":
      return {
        status: 502,
        error: "Your endpoint's TLS certificate or handshake was refused.",
      };
    case "unreachable":
      return { status: 502, error: "Could not connect to your endpoint." };
    case "cross_host_redirect":
    case "redirect":
      return {
        status: 502,
        error:
          "Your endpoint answered with a redirect to another host, and deliveries do not follow those.",
      };
    case "blocked":
      return { status: 400, error: TEST_TARGET_REFUSED };
    default:
      return { status: 502, error: "Could not reach your endpoint." };
  }
}

export const GET = withErrorHandling(async () => {
  const session = await getSession();
  if (!session)
    return NextResponse.json(
      { error: ERROR_MESSAGES.UNAUTHORIZED },
      { status: 401 },
    );

  // Team co-membership alone is enough to see that a webhook exists -- every
  // team role grants "view_reports" (see TEAM_ROLE_PERMISSIONS in
  // lib/config/client-constants.ts). The URL itself is
  // redacted per row below.
  // user_id is selected because the list mixes the caller's own webhooks with
  // teammates', and only the creator may change a webhook's team (PATCH
  // /webhooks/[id] answers 403 to anyone else). Without it the client cannot
  // tell the two apart, so it would either hide the team control from owners
  // or offer everyone a control that 403s.
  const rows = await listWebhookRows(session.userId);

  // Whoever can write to a webhook keeps its address; anyone else gets the
  // host, because the path of a Discord or Slack webhook is the credential for
  // posting there. Asked of getTeamResourceAccess rather than worked out from the roles
  // here, because that function is what decides who may write, and a second
  // copy of the rule is one that can drift into showing a credential. Memoised
  // per creator and team: a creator's own rows answer without a query, and
  // everything else is at most one lookup per teammate per team.
  const accessByOwnerAndTeam = new Map<string, Promise<TeamResourceAccess>>();
  const webhooks = await Promise.all(
    rows.map(async (row) => {
      const key = `${row.user_id}:${row.team_id}`;
      let access = accessByOwnerAndTeam.get(key);
      if (!access) {
        access = getTeamResourceAccess(
          session.userId,
          row.user_id,
          row.team_id,
        );
        accessByOwnerAndTeam.set(key, access);
      }
      const { canWrite } = await access;
      // Opened only for a writer, so a read-only teammate's request never
      // decrypts an address it is not shown.
      const { url_encrypted: _ciphertext, ...listed } = row;
      return {
        ...listed,
        url: canWrite ? readWebhookUrl(row) : null,
        url_host: readWebhookHost(row),
      };
    }),
  );

  // Named-key envelope, matching every other collection endpoint. See the
  // same note on GET /api/v3/schedules: a bare array cannot carry a count or
  // a truncation flag later without breaking its callers.
  return NextResponse.json({ webhooks });
});

const refused = ({ error, status }: WebhookFailure) =>
  NextResponse.json({ error }, { status });

export const POST = withErrorHandling(async (request: NextRequest) => {
  const session = await getSession();
  if (!session)
    return NextResponse.json(
      { error: ERROR_MESSAGES.UNAUTHORIZED },
      { status: 401 },
    );

  const parsed = await readJsonObject(request);
  if (!parsed.ok) return parsed.response;
  const made = await createWebhook(session, parsed.data, request);
  return made.ok ? NextResponse.json(made.row, { status: 201 }) : refused(made);
});

// Test a webhook by sending a test payload
export const PATCH = withErrorHandling(async (request: NextRequest) => {
  const session = await getSession();
  if (!session)
    return NextResponse.json(
      { error: ERROR_MESSAGES.UNAUTHORIZED },
      { status: 401 },
    );

  if (!(await getSetting("FEATURE_WEBHOOKS"))) {
    return NextResponse.json(
      { success: false, error: "Webhooks are disabled on this deployment." },
      { status: 403 },
    );
  }

  const userLimit = await checkRateLimit({
    key: `webhook-test:${session.userId}`,
    ...TEST_SEND_USER_LIMIT,
  });
  if (!userLimit.allowed) return testRateLimited(userLimit);

  const parsed = await readJsonObject(request);
  if (!parsed.ok) return parsed.response;
  const { id: rawId } = parsed.data;
  if (!rawId) {
    return NextResponse.json(
      { error: "Webhook ID is required" },
      { status: 400 },
    );
  }
  const id = parseRowId(rawId);
  if (id === null) {
    return NextResponse.json({ error: "Invalid webhook id" }, { status: 400 });
  }

  // Get webhook details
  const result = await pool.query(
    "SELECT id, url, url_encrypted, name, type, user_id, team_id, secret FROM webhooks WHERE id = $1",
    [id],
  );

  if (result.rows.length === 0) {
    return NextResponse.json({ error: "Webhook not found" }, { status: 404 });
  }

  const webhook = result.rows[0];
  const access = await getTeamResourceAccess(
    session.userId,
    webhook.user_id,
    webhook.team_id,
  );
  if (!access.canRead) {
    return NextResponse.json({ error: "Webhook not found" }, { status: 404 });
  }
  if (!access.canWrite) {
    return NextResponse.json(
      { error: "You don't have permission to test this webhook." },
      { status: 403 },
    );
  }

  const webhookUrl = readWebhookUrl(webhook);
  if (!webhookUrl) {
    return NextResponse.json(
      {
        success: false,
        error:
          "This webhook's saved address could not be read, so nothing was sent. Edit the webhook and save its URL again.",
      },
      { status: 409 },
    );
  }

  // After the access checks, so a stranger cannot spend a target's bucket by
  // guessing webhook ids.
  const targetLimit = await checkRateLimit({
    key: testTargetLimitKey(webhook.id, webhookUrl),
    ...TEST_SEND_TARGET_LIMIT,
  });
  if (!targetLimit.allowed) return testRateLimited(targetLimit);

  // ssrf: re-run validation on the stored URL — it may have been
  // written via DB migration, admin path, or any code path that
  // bypassed POST validation. DNS or routing may also have changed since
  // registration, and safeFetch separately blocks redirects to private IPs.
  const targetCheck = await validateScanTarget(webhookUrl);
  if (!targetCheck.safe) {
    // Same reading safeFetch gives this result: a name that no longer resolves
    // is the far end being down (502), and only a real refusal is a 400.
    const { status, error } = testFailure({
      code: targetCheck.code ?? "blocked",
    });
    return NextResponse.json({ success: false, error }, { status });
  }

  const envelope = newDeliveryEnvelope();

  // The payload a real delivery to this row gets (deliveryFormat), not its
  // stored type: a row saved as discord before /slack and /github were told
  // apart still holds that type, and its test was sent an embed those
  // endpoints do not read, while its scan notifications already worked.
  const format = deliveryFormat(webhook.type, webhookUrl);
  const testPayload =
    format === "discord"
      ? {
          content: null,
          embeds: [
            {
              title: `${APP_NAME} Test Webhook`,
              description: `This is a test message from ${APP_NAME} to verify your webhook is working correctly.`,
              color: parseInt(BRANDING_PRIMARY_COLOR.slice(1), 16),
              fields: [
                { name: "Status", value: "Connected", inline: true },
                // Discord refuses a field over 1024 characters, and a name
                // saved before the create route capped it can be longer.
                {
                  name: "Webhook Name",
                  value: webhook.name.slice(0, 1024),
                  inline: true,
                },
              ],
              footer: { text: `${APP_NAME} Security Scanner` },
              timestamp: new Date().toISOString(),
            },
          ],
        }
      : format === "slack"
        ? {
            text: `${APP_NAME} Test Webhook`,
            blocks: [
              {
                type: "header",
                text: {
                  type: "plain_text",
                  text: `${APP_NAME} Test Webhook`,
                  emoji: true,
                },
              },
              {
                type: "section",
                text: {
                  type: "mrkdwn",
                  text: `This is a test message from ${APP_NAME} to verify your webhook is working correctly.`,
                },
              },
              {
                type: "section",
                fields: [
                  { type: "mrkdwn", text: "*Status:*\nConnected" },
                  {
                    type: "mrkdwn",
                    text: `*Webhook Name:*\n${webhook.name.slice(0, 1024)}`,
                  },
                ],
              },
            ],
          }
        : format === "teams"
          ? teamsCardMessage([
              {
                type: "TextBlock",
                text: `${APP_NAME} Test Webhook`,
                weight: "Bolder",
                size: "Medium",
              },
              {
                type: "TextBlock",
                text: `This is a test message from ${APP_NAME} to verify your webhook is working correctly.`,
                wrap: true,
              },
              {
                type: "FactSet",
                facts: [
                  { title: "Status", value: "Connected" },
                  { title: "Webhook Name", value: webhook.name.slice(0, 1024) },
                ],
              },
            ])
          : {
              ...envelope,
              event: "test",
              message: `This is a test webhook from ${APP_NAME}`,
              webhook_name: webhook.name,
              timestamp: new Date().toISOString(),
            };

  try {
    const body = JSON.stringify(testPayload);
    const res = await safeFetch(webhookUrl, {
      method: "POST",
      headers: buildDeliveryHeaders(body, readWebhookSecret(webhook.secret), {
        id: envelope.id,
        event: "test",
        attempt: 1,
      }),
      body,
      signal: AbortSignal.timeout(DELIVERY_TIMEOUT_MS),
    });

    if (!res.ok) {
      const snippet = await readResponseSnippet(res, TEST_ERROR_SNIPPET_MAX);
      // The route worked and the far end did not, which is a bad gateway, not
      // a bad request. 400 also read as "you sent something wrong".
      return NextResponse.json(
        {
          success: false,
          error: `Webhook returned ${res.status}${snippet ? `: ${snippet}` : ""}`,
        },
        { status: 502 },
      );
    }

    return NextResponse.json({
      success: true,
      message: "Test webhook sent successfully",
    });
  } catch (err) {
    const { status, error } = testFailure(err);
    return NextResponse.json({ success: false, error }, { status });
  }
});

export const DELETE = withErrorHandling(async (request: NextRequest) => {
  const session = await getSession();
  if (!session)
    return NextResponse.json(
      { error: ERROR_MESSAGES.UNAUTHORIZED },
      { status: 401 },
    );

  const parsed = await readJsonObject(request);
  if (!parsed.ok) return parsed.response;
  const { id: rawId } = parsed.data;
  if (!rawId) {
    return NextResponse.json(
      { error: "Webhook ID is required" },
      { status: 400 },
    );
  }
  const id = parseRowId(rawId);
  if (id === null) {
    return NextResponse.json({ error: "Invalid webhook id" }, { status: 400 });
  }

  const deleted = await deleteWebhook(session, id, request);
  return deleted.ok ? NextResponse.json({ success: true }) : refused(deleted);
});
