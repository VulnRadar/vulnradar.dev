import { LEGAL_ENTITY, ROUTES } from "@/lib/config/constants";
import { getSettings } from "@/lib/config/runtime-config";
import { DocsBody } from "@/components/docs/docs-body";
import {
  LegalPageHeader,
  LegalSection,
  LegalList,
  LegalToc,
} from "@/components/legal";
import { LegalValue } from "@/components/legal/legal-value";
import { InlineLink } from "@/components/shared/inline-link";
import { termsShownDate } from "@/lib/auth/terms-revision";

const SECTIONS = [
  { id: "first-purchase", label: "1. Your First Purchase" },
  { id: "renewals", label: "2. Renewals and Cancelling" },
  { id: "credit-packs", label: "3. Credit Packs" },
  { id: "how-to-ask", label: "4. How to Ask" },
];

export default async function RefundsPage() {
  const { TERMS_UPDATED_AT: termsUpdatedAt, TERMS_REVISED_AT: termsRevisedAt } =
    await getSettings(["TERMS_UPDATED_AT", "TERMS_REVISED_AT"] as const);
  return (
    <DocsBody page="legal-refunds" as="article" className="space-y-8">
      <LegalPageHeader
        title="Refund Policy"
        lastUpdated={termsShownDate(termsUpdatedAt, termsRevisedAt)}
        type="refunds"
      />

      <p className="max-w-prose text-sm leading-relaxed text-muted-foreground">
        {LEGAL_ENTITY.billedBy && (
          <>
            Billed by{" "}
            <LegalValue>
              {LEGAL_ENTITY.billedBy.replace("Billed by ", "")}
            </LegalValue>
            .{" "}
          </>
        )}
        This is the whole policy: 14 days to change your mind on your first paid
        purchase, no questions asked.
      </p>

      <LegalToc items={SECTIONS} />

      <LegalSection id="first-purchase" title="1. Your First Purchase">
        <p>
          The first purchase of a paid plan is fully refundable for 14 days. You
          get a full refund and we do not ask why.
        </p>
      </LegalSection>

      <LegalSection id="renewals" title="2. Renewals and Cancelling">
        <LegalList
          items={[
            "Renewals are not refundable.",
            "You can cancel anytime. You keep access to the end of the period you already paid for.",
          ]}
        />
      </LegalSection>

      <LegalSection id="credit-packs" title="3. Credit Packs">
        <LegalList
          items={[
            "Unused credits are refundable within the same 14 days.",
            "Used credits are not refundable.",
          ]}
        />
      </LegalSection>

      <LegalSection id="how-to-ask" title="4. How to Ask">
        <p>
          Send the request through the{" "}
          <InlineLink href={ROUTES.CONTACT}>contact page</InlineLink> or a{" "}
          <InlineLink href={ROUTES.SUPPORT}>support ticket</InlineLink>. See the{" "}
          <InlineLink href={ROUTES.LEGAL_SUPPORT}>Support Terms</InlineLink> for
          reply times, and the{" "}
          <InlineLink href={ROUTES.LEGAL_TERMS}>Terms of Service</InlineLink>{" "}
          for everything else about your account. Please open a ticket rather
          than disputing the charge with your bank: a dispute removes any
          credits the payment bought.
        </p>
      </LegalSection>
    </DocsBody>
  );
}
