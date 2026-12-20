import Link from "next/link";

import { PREFIX, V3_PERMALINKS } from "@/lib/api/route-registry";
import { DocsCallout, DocsTable, InlineCode } from "@/components/docs";
import { MOVED_NOTES, v3Window } from "./versioning-data";

const LINK =
  "text-primary underline underline-offset-2 hover:decoration-primary decoration-primary/40";

const WINDOW = v3Window();

/** The day the old addresses stop answering, or how it will be decided. */
export const MOVED_RETIRE_ON = WINDOW.sunsetOn
  ? `on ${WINDOW.sunsetOn}`
  : "on the v3 Sunset date, six calendar months after the 4.0.0 release";

const ROWS = V3_PERMALINKS.map((link) => ({
  from: <InlineCode>{link.template}</InlineCode>,
  to: <InlineCode>{link.successor}</InlineCode>,
  change: MOVED_NOTES[link.template] ?? "",
}));

/** The banner: the old addresses are being removed, and when. */
export function MovedAddressesCallout() {
  return (
    <DocsCallout
      variant="warning"
      title={`The old ${PREFIX.V3} addresses for webhooks, sign-in and health are being removed`}
    >
      <p>
        The Stripe webhook, the sign-in callbacks, the health check, unsubscribe
        links, avatars, badges and the IPv4 echo moved out of{" "}
        <InlineCode>{PREFIX.V3}</InlineCode> in 4.0.0 to addresses with no
        version in them. The old ones keep answering until API v3 retires{" "}
        {MOVED_RETIRE_ON}, then stop. If you registered one with Stripe, GitHub,
        Discord or an identity provider, change it before then:{" "}
        <Link href="/docs/api/versioning#moved" className={LINK}>
          old and new addresses
        </Link>
        .
      </p>
    </DocsCallout>
  );
}

/** Old address, new address, and what to change, from the registry. */
export function MovedAddressesTable() {
  return (
    <DocsTable
      caption={`The ${V3_PERMALINKS.length} addresses that moved out of ${PREFIX.V3}`}
      columns={[
        { key: "from", header: "Old address", className: "w-[30%]" },
        { key: "to", header: "New address", className: "w-[28%]" },
        { key: "change", header: "What you change" },
      ]}
      data={ROWS}
    />
  );
}
