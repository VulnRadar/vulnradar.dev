import Link from "next/link";
import { Card } from "@/components/ui/card";
import { APP_NAME } from "@/lib/config/constants";
import { PLANS } from "@/lib/billing/catalog";
import {
  DELIVERY_TIMEOUT_MS,
  RETRY_DELAY_MS,
} from "@/lib/webhooks/delivery-contract";
import { FAILURE_PAUSE_THRESHOLD } from "@/lib/webhooks/events";
import { DocsTocSpy } from "../docs-toc-spy";
import { DocsBody } from "@/components/docs/docs-body";
import {
  DocsHero,
  DocsNextSteps,
  DocsRelated,
  DocsSection,
  CodeBlock,
  DocsTable,
  DocsUiPath,
  InlineCode,
} from "@/components/docs";

const LINK =
  "text-primary underline underline-offset-2 hover:decoration-primary decoration-primary/40";

/**
 * The per-plan webhook cap, read off the catalog instead of typed out. It was
 * written by hand in three places on this page, which is three chances for it
 * to disagree with what the create endpoint enforces.
 */
function webhookCapLabel(limit: number): string {
  return limit === -1 ? "unlimited" : String(limit);
}

const WEBHOOK_CAPS = PLANS.map(
  (plan) => `${webhookCapLabel(plan.limits.webhooks)} on ${plan.name}`,
).join(", ");

const DELIVERY_DEADLINE_SECONDS = DELIVERY_TIMEOUT_MS / 1000;
const RETRY_DELAY_SECONDS = RETRY_DELAY_MS / 1000;

const NODE_VERIFY = `import crypto from "node:crypto";
import express from "express";

const app = express();
// The whole string you were shown, used as it is. Do not hex-decode it.
const secret = process.env.VULNRADAR_WEBHOOK_SECRET;

// express.raw, not express.json: the signature covers the exact bytes.
app.post("/hooks/vulnradar", express.raw({ type: "application/json" }), (req, res) => {
  const sent = Buffer.from(req.get("X-VulnRadar-Signature") ?? "");
  const expected = Buffer.from(
    "sha256=" + crypto.createHmac("sha256", secret).update(req.body).digest("hex"),
  );
  if (sent.length !== expected.length || !crypto.timingSafeEqual(sent, expected)) {
    return res.sendStatus(401);
  }

  res.sendStatus(204); // answer first, then do the work
  handleDelivery(JSON.parse(req.body));
});`;

const PYTHON_VERIFY = `import hashlib
import hmac
import os

from flask import Flask, abort, request

app = Flask(__name__)
# The whole string you were shown, used as it is. Do not hex-decode it.
secret = os.environ["VULNRADAR_WEBHOOK_SECRET"].encode()

@app.post("/hooks/vulnradar")
def receive():
    body = request.get_data()  # the exact bytes, before any JSON parsing
    sent = request.headers.get("X-VulnRadar-Signature", "").encode()
    expected = b"sha256=" + hmac.new(secret, body, hashlib.sha256).hexdigest().encode()
    if not hmac.compare_digest(sent, expected):
        abort(401)

    handle_delivery(request.get_json())
    return "", 204`;

export default function WebhooksPage() {
  return (
    <DocsBody page="webhooks">
      <DocsTocSpy />
      <DocsHero
        id="top"
        title="Webhooks"
        description={`Each finished scan can be posted to your own endpoint as signed JSON. This page is for the code that receives it; to send alerts to Discord, Slack or Microsoft Teams, see Alerts.`}
      />

      <DocsRelated
        app={<DocsUiPath to="profile.developer.webhooks" />}
        api={
          <>
            Receiving is documented below. Adding a webhook is done in the app:
            there is no public API for it yet.
          </>
        }
      />

      <DocsSection id="overview" title="Overview">
        <p>
          A webhook is an HTTPS address that gets one signed POST when a scan
          finishes, and a second when it finds a new critical or high finding.
          Managed in the app at <DocsUiPath to="profile.developer.webhooks" />,
          where you create, test, pause, edit and delete one, rotate its secret
          and read its delivery history, and where the same rows carry the team
          picker; the Discord, Slack and Teams steps are on{" "}
          <Link href="/docs/alerts" className={LINK}>
            Alerts
          </Link>
          .
        </p>
      </DocsSection>

      <DocsSection
        id="receive-and-verify"
        title="Receive and verify a delivery"
      >
        <p className="max-w-[68ch] text-sm leading-relaxed text-muted-foreground">
          Each delivery is one POST with these headers. Check the signature
          before you trust the body, and answer with a 2xx within{" "}
          {DELIVERY_DEADLINE_SECONDS} seconds. A timeout, a network error, a
          408, a 429 or a 5xx gets one retry after {RETRY_DELAY_SECONDS}{" "}
          seconds, and then the delivery is given up on. Any other answer, a
          400, 401, 403, 404 or 410, is given up on at once.
        </p>
        <DocsTable
          caption="Headers sent with every webhook delivery"
          columns={[
            { key: "header", header: "Header" },
            { key: "value", header: "Value" },
          ]}
          data={[
            { header: "Content-Type", value: "application/json" },
            { header: "User-Agent", value: `${APP_NAME}-Webhook/1.0` },
            {
              header: "X-VulnRadar-Signature",
              value:
                "sha256=<hex>, the HMAC-SHA256 of the exact body. Absent only on a webhook with no usable secret.",
            },
            {
              header: "X-VulnRadar-Delivery",
              value: "A UUID for this delivery. The retry sends the same one.",
            },
            {
              header: "X-VulnRadar-Event",
              value: "scan.completed, scan.regressed or test",
            },
            {
              header: "X-VulnRadar-Attempt",
              value: "1, or 2 on the retry",
            },
            {
              header: "X-VulnRadar-Timestamp",
              value: "Unix seconds when this attempt was sent",
            },
            {
              header: "X-VulnRadar-Signature-V2",
              value:
                "t=<unix>,v1=<hex>, the HMAC-SHA256 of the timestamp, a dot, then the body",
            },
          ]}
        />
        <CodeBlock code={NODE_VERIFY} language="javascript" />
        <CodeBlock code={PYTHON_VERIFY} language="python" />
        <p className="max-w-[68ch] text-sm leading-relaxed text-muted-foreground">
          No timestamp is signed in the first signature header, so a captured
          delivery still verifies later. Check that scanned_at is recent, or
          verify the V2 header when present and compare its{" "}
          <InlineCode>t</InlineCode> with your clock, which also covers the
          timestamp itself.
        </p>
        <p className="max-w-[68ch] text-sm leading-relaxed text-muted-foreground">
          A retry can reach you after you already handled the first attempt, if
          your answer was lost on the way back. Treat the event together with
          data.scan_id as the idempotency key, or the{" "}
          <InlineCode>X-VulnRadar-Delivery</InlineCode> value, and ignore a
          repeat.
        </p>
        <DocsTable
          caption="What each event sends to a generic endpoint"
          columns={[
            { key: "event", header: "Event" },
            { key: "payload", header: "Payload" },
          ]}
          data={[
            {
              event: "scan.completed",
              payload:
                "id, event, created_at, api_version, scan_public_id, and data with the target, scan_id, summary, findings_count, duration, scanned_at",
            },
            {
              event: "scan.regressed",
              payload:
                "The same top-level keys, and data with the target, scan_id, scanned_at and the new and outstanding findings",
            },
            {
              event: "test",
              payload:
                "id, event, created_at, api_version, message, webhook_name, timestamp",
            },
          ]}
        />
      </DocsSection>

      <DocsSection id="events" title="Events">
        <DocsTable
          caption="Webhook events, when each fires, and what its payload carries"
          columns={[
            { key: "event", header: "Event" },
            { key: "fires", header: "Fires when" },
            { key: "carries", header: "Payload carries" },
          ]}
          data={[
            {
              event: "scan.completed",
              fires: "Every scan that finishes and is persisted",
              carries: "Severity counts, duration, and what did not finish",
            },
            {
              event: "scan.regressed",
              fires:
                "A scan turns up a critical or high finding that was not in the previous scan of the same target",
              carries: "The new findings themselves, plus what is outstanding",
            },
            {
              event: "test",
              fires:
                "Someone presses the paper-plane Send test webhook button on the row",
              carries:
                "A message and the webhook's name, and no data key. Signed with the stored secret like any other delivery.",
            },
          ]}
        />
        <p className="max-w-[68ch] text-sm leading-relaxed text-muted-foreground">
          Every kind of scan fires them: a single-URL scan, a crawl (what{" "}
          <InlineCode>--crawl</InlineCode> runs in the CLI and the GitHub
          Action), a bulk run, an authenticated scan, and a GitHub repo scan.
          Failed, cancelled and timed-out scans never fire a webhook. The events
          above describe a scan that finished and was saved. A webhook assigned
          to a team fires on any scan shared with that team, for as long as the
          person who created it is still a member.
        </p>
        <p className="max-w-[68ch] text-sm leading-relaxed text-muted-foreground">
          A generic endpoint receives this for <InlineCode>test</InlineCode>.
          Discord, Slack and Teams get a short message in their own format.
        </p>
        <CodeBlock
          code={`{
  "id": "6f1d1c0e-8a43-4f0b-9b7e-1f1c2a3b4c5d",
  "created_at": "2026-03-10T15:30:00.000Z",
  "api_version": "1",
  "event": "test",
  "message": "This is a test webhook from ${APP_NAME}",
  "webhook_name": "Security Alerts",
  "timestamp": "2026-03-10T15:30:00.000Z"
}`}
          language="json"
        />
        <p className="max-w-[68ch] text-sm leading-relaxed text-muted-foreground">
          Both go to the same registered webhooks, and{" "}
          <InlineCode>scan.regressed</InlineCode> is sent after that scan&apos;s{" "}
          <InlineCode>scan.completed</InlineCode>, never instead of it. It is
          the same diff the critical-findings email is built from: a finding you
          have marked a false positive, accepted the risk of, or decided not to
          fix does not count as new, so a persistent finding on an hourly
          schedule does not re-alert every run.
        </p>
        <p className="max-w-[68ch] text-sm leading-relaxed text-muted-foreground">
          It exists because <InlineCode>scan.completed</InlineCode> carries
          counts and not findings, so routing an alert to a person meant a
          second API call to work out what actually changed.{" "}
          <InlineCode>scan.regressed</InlineCode> carries the findings inline,
          which is what makes a Slack, Discord or Teams alert diff-driven rather
          than count-driven.
        </p>
        <p className="max-w-[68ch] text-sm leading-relaxed text-muted-foreground">
          Subscribing a webhook to <InlineCode>scan.regressed</InlineCode> is a
          Pro feature, from the plan-changes date on{" "}
          <Link href="/docs/billing#plan-changes" className={LINK}>
            Plans and Billing
          </Link>
          . The regression email stays free on every plan.
        </p>
      </DocsSection>

      <DocsSection id="payloads" title="Webhook Payloads">
        <p className="max-w-[68ch] text-sm text-muted-foreground">
          The shape follows the address. Discord addresses (discord.com or
          discordapp.com, and their subdomains) get embeds, except one ending in{" "}
          <InlineCode>/slack</InlineCode>, which gets the Slack payload, or{" "}
          <InlineCode>/github</InlineCode>, which gets the generic one.{" "}
          <InlineCode>hooks.slack.com</InlineCode> gets Block Kit. An address on{" "}
          <InlineCode>logic.azure.com</InlineCode> or{" "}
          <InlineCode>api.powerplatform.com</InlineCode>, or a subdomain of
          either, gets a Microsoft Teams message with an Adaptive Card. Any
          other HTTPS address gets the generic body, which is the one to write a
          receiver against. Adding an address is on{" "}
          <Link href="/docs/alerts" className={LINK}>
            Alerts
          </Link>
          .
        </p>
        <p className="max-w-[68ch] text-sm text-muted-foreground">
          The add and edit forms always work the format out from the address,
          and have no way to pick one. So an Azure Logic App or a Power Platform
          flow that you built as a plain receiver of the generic body is sent
          the Teams card instead. To keep the generic body for such an address,
          create or edit the webhook with <InlineCode>type</InlineCode> set to{" "}
          <InlineCode>generic</InlineCode> in a request from a signed-in session
          (Bearer keys cannot manage webhooks). Changing the address in the app
          afterwards works the format out again.
        </p>
        <p className="text-sm text-muted-foreground">
          Each platform receives a tailored payload. The{" "}
          <InlineCode>summary</InlineCode> counts are the same in all four:
          critical, high, medium, low, info, total.
        </p>
        <p className="max-w-[68ch] text-sm text-muted-foreground">
          What identifies the target depends on what was scanned. A web scan
          sends <InlineCode>url</InlineCode> (and{" "}
          <InlineCode>normalizedUrl</InlineCode>, the same value, kept for
          consumers written against the older payload). A GitHub repo scan has
          no URL, so it sends <InlineCode>repository</InlineCode> and no{" "}
          <InlineCode>url</InlineCode> key at all rather than a URL-shaped
          string that is not one. Branch on whichever key is present.
        </p>

        <Card className="p-6 border-border/40">
          <h3 className="text-base font-semibold mb-4">Discord</h3>
          <CodeBlock
            code={`{
  "embeds": [
    {
      "title": "${APP_NAME} Scan Complete",
      "description": "Scan finished for **https://example.com**",
      "color": 15158332,
      "fields": [
        { "name": "Critical", "value": "1", "inline": true },
        { "name": "High", "value": "2", "inline": true },
        { "name": "Medium", "value": "1", "inline": true },
        { "name": "Low", "value": "1", "inline": true },
        { "name": "Info", "value": "0", "inline": true },
        { "name": "Total Issues", "value": "5", "inline": true },
        { "name": "Duration", "value": "1.4s", "inline": true }
      ],
      "footer": { "text": "${APP_NAME} Security Scanner" },
      "timestamp": "2026-03-10T15:30:00.000Z"
    }
  ]
}`}
            language="json"
          />
          <p className="text-xs text-muted-foreground mt-3">
            Embed color follows the scan&rsquo;s safety verdict, the same
            safe/caution/unsafe tier the badge and the host page use, not a raw
            severity count: <InlineCode>0x22c55e</InlineCode> (green, safe),{" "}
            <InlineCode>0xeab308</InlineCode> (yellow, caution),{" "}
            <InlineCode>0xef4444</InlineCode> (red, unsafe). A count-based rule
            cannot tell an exploitable high from a hardening one like a missing
            HSTS header, so it used to paint scans red that the scorer calls
            safe.
          </p>
        </Card>

        <Card className="p-6 border-border/40">
          <h3 className="text-base font-semibold mb-4">Slack</h3>
          <CodeBlock
            code={`{
  "blocks": [
    {
      "type": "header",
      "text": {
        "type": "plain_text",
        "text": "${APP_NAME} Scan Complete"
      }
    },
    {
      "type": "section",
      "text": { "type": "mrkdwn", "text": "*URL:* https://example.com" }
    },
    {
      "type": "section",
      "fields": [
        { "type": "mrkdwn", "text": "*Critical:* 1" },
        { "type": "mrkdwn", "text": "*High:* 2" },
        { "type": "mrkdwn", "text": "*Medium:* 1" },
        { "type": "mrkdwn", "text": "*Low:* 1" },
        { "type": "mrkdwn", "text": "*Total:* 5" },
        { "type": "mrkdwn", "text": "*Duration:* 1.4s" }
      ]
    },
    {
      "type": "context",
      "elements": [
        { "type": "mrkdwn", "text": "Sent by ${APP_NAME} Security Scanner" }
      ]
    }
  ]
}`}
            language="json"
          />
        </Card>

        <Card className="p-6">
          <h3 className="text-base font-semibold mb-4">Microsoft Teams</h3>
          <CodeBlock
            code={`{
  "type": "message",
  "attachments": [
    {
      "contentType": "application/vnd.microsoft.card.adaptive",
      "contentUrl": null,
      "content": {
        "$schema": "http://adaptivecards.io/schemas/adaptive-card.json",
        "type": "AdaptiveCard",
        "version": "1.4",
        "body": [
          {
            "type": "TextBlock",
            "text": "${APP_NAME} Scan Complete",
            "weight": "Bolder",
            "size": "Medium"
          },
          {
            "type": "FactSet",
            "facts": [
              { "title": "URL", "value": "https://example.com/" },
              { "title": "Grade", "value": "F" },
              { "title": "Critical", "value": "1" },
              { "title": "High", "value": "1" },
              { "title": "Medium", "value": "0" },
              { "title": "Low", "value": "2" },
              { "title": "Info", "value": "0" },
              { "title": "Total", "value": "4" },
              { "title": "Duration", "value": "1.4s" }
            ]
          }
        ],
        "actions": [
          {
            "type": "Action.OpenUrl",
            "title": "View the result",
            "url": "https://your-instance.example/history?scan=a1b2c3d4"
          }
        ]
      }
    }
  ]
}`}
            language="json"
          />
          <p className="text-xs text-muted-foreground mt-3">
            This is the envelope the Workflows template &ldquo;Post to a channel
            when a webhook request is received&rdquo; reads. The grade is the
            one the scan row stores, so a finding you marked a false positive
            does not count. The link is left out when the scan row could not be
            read.
          </p>
        </Card>

        <Card className="p-6 border-border/40">
          <h3 className="text-base font-semibold mb-4">
            Generic: scan.completed
          </h3>
          <CodeBlock
            code={`{
  "id": "6f1d1c0e-8a43-4f0b-9b7e-1f1c2a3b4c5d",
  "created_at": "2026-03-10T15:30:00.000Z",
  "api_version": "1",
  "scan_public_id": "9f2c41d7a0b34e6c8d15e27f6b3a904c",
  "event": "scan.completed",
  "data": {
    "url": "https://example.com",
    "normalizedUrl": "https://example.com",
    "scan_id": 4821,
    "summary": {
      "critical": 1, "high": 2, "medium": 1, "low": 1, "info": 0, "total": 5
    },
    "findings_count": 5,
    "duration": 1423,
    "scanned_at": "2026-03-10T15:30:00.000Z",
    "incomplete": ["dns", "tls"]
  }
}`}
            language="json"
          />
          <p className="text-xs text-muted-foreground mt-3">
            <InlineCode>incomplete</InlineCode> is present only when part of the
            scan did not finish, and it is the difference between &ldquo;we
            found nothing&rdquo; and &ldquo;we could not finish looking&rdquo;.
            An area listed there was not checked, so treat a{" "}
            <InlineCode>findings_count</InlineCode> of 0 alongside it as
            unknown, not clean. When every branch ran the key is absent
            entirely, so a consumer that only tests for the key can tell the two
            apart. The Discord embed carries the same fact as a{" "}
            <strong className="text-foreground">Coverage</strong> field and
            Slack as an extra section, since neither format has a key to read.
          </p>
          <p className="text-xs text-muted-foreground mt-3">
            <InlineCode>id</InlineCode> is the same value as the{" "}
            <InlineCode>X-VulnRadar-Delivery</InlineCode> header.{" "}
            <InlineCode>api_version</InlineCode> is the version of this payload
            and moves separately from the REST API.{" "}
            <InlineCode>scan_public_id</InlineCode> is the id the app and its
            URLs use for the scan.
          </p>
        </Card>

        <Card className="p-6 border-border/40">
          <h3 className="text-base font-semibold mb-4">
            Generic: scan.regressed
          </h3>
          <CodeBlock
            code={`{
  "id": "0b7f3a52-1c9e-4d27-a6e4-7c2f90d1b8aa",
  "created_at": "2026-03-10T15:30:00.000Z",
  "api_version": "1",
  "scan_public_id": "9f2c41d7a0b34e6c8d15e27f6b3a904c",
  "event": "scan.regressed",
  "data": {
    "url": "https://example.com",
    "normalizedUrl": "https://example.com",
    "scan_id": 4821,
    "scanned_at": "2026-03-10T15:30:00.000Z",
    "new_findings_count": 1,
    "outstanding_findings_count": 2,
    "new_findings": [
      {
        "id": "exposed-db-credentials--a1b2c3",
        "title": "Database credentials exposed in JavaScript bundle",
        "severity": "critical",
        "category": "secrets-extended"
      }
    ],
    "outstanding_findings": [
      {
        "id": "csp-unsafe-inline--a1b2c3",
        "title": "Content-Security-Policy allows unsafe-inline",
        "severity": "high",
        "category": "headers"
      }
    ]
  }
}`}
            language="json"
          />
          <p className="text-xs text-muted-foreground mt-3">
            <InlineCode>new_findings</InlineCode> is what changed since the
            previous scan of this target: critical and high only, with anything
            you have already triaged removed.{" "}
            <InlineCode>outstanding_findings</InlineCode> is what was already
            there and still is. Finding <InlineCode>id</InlineCode> is stable
            across scans of the same URL, so it works as a deduplication key in
            your own alerting. Discord, Slack and Teams receive the same diff as
            a formatted message listing the first ten new findings.
          </p>
        </Card>
      </DocsSection>

      <DocsSection id="security" title="Security">
        <ul className="list-disc pl-6 space-y-2 text-sm text-muted-foreground">
          <li>
            <strong className="text-foreground">HTTPS only:</strong> the create
            endpoint rejects <InlineCode>http://</InlineCode> URLs.
          </li>
          <li>
            <strong className="text-foreground">SSRF protection:</strong>{" "}
            webhooks cannot target localhost, <InlineCode>127.0.0.1</InlineCode>
            , <InlineCode>0.0.0.0</InlineCode>, <InlineCode>[::1]</InlineCode>,{" "}
            <InlineCode>169.254.169.254</InlineCode> (AWS metadata),{" "}
            <InlineCode>metadata.google.internal</InlineCode>,{" "}
            <InlineCode>*.local</InlineCode>, private IP ranges (10/8,
            172.16/12, 192.168/16), or any hostname that resolves to them. This
            is checked again before every delivery attempt, not just at
            registration or edit time, in case DNS or routing changed in
            between.
          </li>
          <li>
            <strong className="text-foreground">Signed payloads:</strong> each
            webhook gets a secret at creation time, returned once in the create
            response and never shown again. Every delivery includes{" "}
            <InlineCode>{`X-VulnRadar-Signature: sha256=<hex>`}</InlineCode>, an
            HMAC-SHA256 of the exact request body using that secret: compute the
            same HMAC on your end and compare to verify a payload actually came
            from {APP_NAME}. Test deliveries are signed with the stored secret
            too. Lost or leaked the secret? Use{" "}
            <strong className="text-foreground">Rotate secret</strong> on the
            Webhooks page (owner only) for a new one on the same row: the id and
            the URL survive, so your consumer&rsquo;s configuration does not
            have to change. There is no overlap: old signatures stop matching at
            once, so update your consumer as soon as that returns.
          </li>
          <li>
            <strong className="text-foreground">Timeout:</strong> 10 seconds per
            delivery attempt (
            <InlineCode>AbortSignal.timeout(10000)</InlineCode>).
          </li>
          <li>
            <strong className="text-foreground">One retry, then logged:</strong>{" "}
            a network error, a timeout, a 408, a 429 or a 5xx gets one retry a
            few seconds later; an SSRF block or any other answer does not. Every
            attempt (including the retry) is recorded with its status. The first
            failed event of a streak emails the person who created the webhook,
            if they have the notification enabled, whoever&apos;s scan it was.
            After {FAILURE_PAUSE_THRESHOLD} failed events in a row, or at once
            on a 410 Gone, the webhook pauses itself and the list marks it as
            paused by the system; resume it once the endpoint is fixed. This is
            still best-effort delivery, not a guaranteed queue, so build
            idempotency into your consumer regardless.
          </li>
          <li>
            <strong className="text-foreground">Who sees the address.</strong>{" "}
            Teammates whose role manages scans (owner, admin, operator, member)
            can see the full address, pause, rename, test and delete a team
            webhook. A manager or viewer sees the name and the host only,
            because the URL of a Discord or Slack webhook is the credential for
            posting there. Only the creator can change the address, the type or
            the team, or rotate the signing secret.
          </li>
          <li>
            <strong className="text-foreground">Per-user cap, by plan:</strong>{" "}
            {WEBHOOK_CAPS}. Delete or upgrade to add more.
          </li>
          <li>
            <strong className="text-foreground">Session-only API:</strong>{" "}
            Bearer keys cannot manage webhooks: only logged-in users can create,
            list, edit, pause, test, and delete them. Every write is scoped to
            webhooks the caller owns or has team write access to; changing the
            URL or type, rotating the secret and reassigning the team are
            owner-only.
          </li>
        </ul>
      </DocsSection>

      <DocsSection id="examples" title="Try a delivery with webhook.site">
        <Card className="p-6 border-border/40">
          <ol className="list-decimal pl-6 space-y-2 text-sm text-muted-foreground">
            <li>
              Open <InlineCode>https://webhook.site</InlineCode> and copy the
              URL.
            </li>
            <li>
              Add it as a webhook in {APP_NAME}, at{" "}
              <DocsUiPath to="profile.developer.webhooks" />. It is detected as{" "}
              <InlineCode>generic</InlineCode>.
            </li>
            <li>
              Press the paper-plane Send test webhook button on its row, or run
              any scan. The full JSON payload appears at the top of your{" "}
              <InlineCode>webhook.site</InlineCode> page.
            </li>
          </ol>
        </Card>
      </DocsSection>

      <DocsSection id="next" title="Next">
        <DocsNextSteps
          steps={[
            {
              href: "/docs/alerts",
              label: "Alerts: email, Discord, Slack, Teams",
              reason:
                "Add a webhook for a channel your team reads, in four clicks.",
            },
            {
              href: "/docs/api#get-webhooks",
              label: "Webhooks in the API",
              reason:
                "List, make, change and delete them with an API key, and read what they sent.",
            },
            {
              href: "/docs/sdk",
              label: "Building an SDK",
              reason:
                "The checklist for a library that also verifies deliveries.",
            },
          ]}
        />
      </DocsSection>
    </DocsBody>
  );
}
