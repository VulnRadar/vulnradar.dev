import { ROUTES } from "@/lib/config/constants";
import { getSettings } from "@/lib/config/runtime-config";
import { DocsBody } from "@/components/docs/docs-body";
import {
  LegalPageHeader,
  LegalSection,
  LegalList,
  LegalToc,
} from "@/components/legal";
import { InlineLink } from "@/components/shared/inline-link";
import { termsShownDate } from "@/lib/auth/terms-revision";

const SECTIONS = [
  { id: "reply-times", label: "1. Reply Times" },
  { id: "hours", label: "2. Hours" },
  { id: "security-reports", label: "3. Security Reports" },
  { id: "how-to-reach-us", label: "4. How to Reach Us" },
];

export default async function SupportTermsPage() {
  const { TERMS_UPDATED_AT: termsUpdatedAt, TERMS_REVISED_AT: termsRevisedAt } =
    await getSettings(["TERMS_UPDATED_AT", "TERMS_REVISED_AT"] as const);
  return (
    <DocsBody page="legal-support" as="article" className="space-y-8">
      <LegalPageHeader
        title="Support Terms"
        lastUpdated={termsShownDate(termsUpdatedAt, termsRevisedAt)}
        type="support"
      />

      <p className="max-w-prose text-sm leading-relaxed text-muted-foreground">
        What to expect when you write to support.
      </p>

      <LegalToc items={SECTIONS} />

      <LegalSection id="reply-times" title="1. Reply Times">
        <p>
          We reply within 2 business days, on the Free plan and on every paid
          plan.
        </p>
      </LegalSection>

      <LegalSection id="hours" title="2. Hours">
        <p>Monday to Friday, US Central Time.</p>
      </LegalSection>

      <LegalSection id="security-reports" title="3. Security Reports">
        <p>
          Reports of security vulnerabilities follow the timeline in the{" "}
          <InlineLink href="/security#expect">disclosure policy</InlineLink>,
          not the reply times above.
        </p>
      </LegalSection>

      <LegalSection id="how-to-reach-us" title="4. How to Reach Us">
        <LegalList
          items={[
            <>
              The <InlineLink href={ROUTES.CONTACT}>contact page</InlineLink>{" "}
              for anything.
            </>,
            <>
              A <InlineLink href={ROUTES.SUPPORT}>support ticket</InlineLink> to
              follow a conversation in your account.
            </>,
          ]}
        />
      </LegalSection>
    </DocsBody>
  );
}
