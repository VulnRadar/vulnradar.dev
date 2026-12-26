import { Fragment } from "react";
import { ROUTES } from "@/lib/config/constants";
import { DMCA_AGENT } from "@/lib/config/operator";
import { ownEmail } from "@/lib/config/own-email";
import { getSettings } from "@/lib/config/runtime-config";
import { DocsBody } from "@/components/docs/docs-body";
import { LegalPageHeader, LegalSection, LegalToc } from "@/components/legal";
import { LegalValue, OPERATOR } from "@/components/legal/legal-value";
import { ContactBy } from "@/app/legal/contact-by";
import { termsShownDate } from "@/lib/auth/terms-revision";
import { InlineLink } from "@/components/shared/inline-link";

const SECTIONS = [
  { id: "agent", label: "1. Designated Agent" },
  { id: "notice", label: "2. Filing a Notice of Infringement" },
  { id: "counter-notice", label: "3. Filing a Counter-Notice" },
  { id: "repeat-infringers", label: "4. Repeat Infringers" },
  { id: "false-claims", label: "5. False Claims" },
  { id: "open-source", label: "6. Open-Source Code" },
  { id: "changes", label: "7. Changes to This Policy" },
];

const olClass =
  "list-decimal space-y-2.5 pl-5 text-sm leading-relaxed text-muted-foreground marker:text-primary";

/** A component, so the address around it is one line of words at a time. */
function AgentPhone({ phone }: { phone: string }) {
  return (
    <>
      Phone: <LegalValue>{phone}</LegalValue>
      <br />
    </>
  );
}

export default async function DMCAPage() {
  const { TERMS_UPDATED_AT: termsUpdatedAt, TERMS_REVISED_AT: termsRevisedAt } =
    await getSettings(["TERMS_UPDATED_AT", "TERMS_REVISED_AT"] as const);
  const legalEmail = await ownEmail("LEGAL_EMAIL");
  const noticeRecipient = DMCA_AGENT ? "our designated agent" : OPERATOR.party;
  const agentOnlyNote =
    DMCA_AGENT && "This contact is only for copyright notices. ";
  // Without an agent the page says so: no claim of one, of a directory
  // listing, or of alternate names.
  const agentDetails = DMCA_AGENT ? (
    <>
      <p>Send copyright infringement notices to our designated agent:</p>
      <address className="max-w-prose rounded-xl border border-border bg-card p-4 text-sm not-italic leading-relaxed text-foreground sm:p-5">
        <LegalValue>
          {[DMCA_AGENT.name, OPERATOR.name, ...DMCA_AGENT.addressLines]
            .filter(Boolean)
            .map((line) => (
              <Fragment key={line}>
                {line}
                <br />
              </Fragment>
            ))}
        </LegalValue>
        {DMCA_AGENT.phone && <AgentPhone phone={DMCA_AGENT.phone} />}
        <ContactBy
          address={DMCA_AGENT.email}
          before="Email: "
          subject="DMCA Notice"
        >
          <LegalValue>{DMCA_AGENT.email}</LegalValue>
        </ContactBy>
      </address>
      {DMCA_AGENT.directoryNames && (
        <p>
          Our designated agent is listed in the U.S. Copyright Office&apos;s
          DMCA Designated Agent Directory under{" "}
          <LegalValue>{OPERATOR.name}</LegalValue>, with{" "}
          <LegalValue>{DMCA_AGENT.directoryNames}</LegalValue> as alternate
          names.
        </p>
      )}
    </>
  ) : (
    <p>
      This instance has not named a designated agent. Send copyright
      infringement notices to {OPERATOR.party}{" "}
      <ContactBy address={legalEmail} subject="DMCA Notice">
        <LegalValue>{legalEmail}</LegalValue>
      </ContactBy>
      .
    </p>
  );
  return (
    <DocsBody page="legal-dmca" as="article" className="space-y-8">
      <LegalPageHeader
        title="DMCA and Copyright Policy"
        lastUpdated={termsShownDate(termsUpdatedAt, termsRevisedAt)}
        type="dmca"
      />

      <p className="max-w-prose text-sm leading-relaxed text-muted-foreground">
        {OPERATOR.partyAtStart} respects the intellectual property rights of
        others and expects our users to do the same. We respond to notices of
        claimed copyright infringement under the Digital Millennium Copyright
        Act (DMCA), 17 U.S.C. § 512.
      </p>

      <LegalToc items={SECTIONS} />

      <LegalSection id="agent" title="1. Designated Agent">
        {agentDetails}
        <p>
          {agentOnlyNote}To report a security vulnerability in VulnRadar, please
          use the contact in our{" "}
          <InlineLink href="/.well-known/security.txt">security.txt</InlineLink>{" "}
          or our{" "}
          <InlineLink href={ROUTES.SECURITY}>security advisories</InlineLink>{" "}
          page. For other questions, please use our normal support channels.
        </p>
      </LegalSection>

      <LegalSection id="notice" title="2. Filing a Notice of Infringement">
        <p>
          If you believe content on VulnRadar infringes your copyright, for
          example a user-uploaded image, a shared report or a public scan page,
          send a written notice to {noticeRecipient} that includes:
        </p>
        <ol className={olClass}>
          <li>
            Your physical or electronic signature, as the copyright owner or a
            person authorized to act for them.
          </li>
          <li>
            A description of the copyrighted work you believe has been
            infringed. If several works are covered by one notice, a
            representative list of them.
          </li>
          <li>
            The exact location of the infringing material, such as the full URL,
            so we can find it.
          </li>
          <li>
            Your contact information: name, mailing address, phone number and
            email address.
          </li>
          <li>
            A statement that you have a good faith belief that the use of the
            material is not authorized by the copyright owner, its agent or the
            law.
          </li>
          <li>
            A statement that the information in your notice is accurate and,
            under penalty of perjury, that you are the copyright owner or are
            authorized to act on the owner&apos;s behalf.
          </li>
        </ol>
        <p>
          Notices that are missing required information may not be acted on.
          When we receive a valid notice, we will remove or disable access to
          the reported material and notify the user responsible for it.
        </p>
      </LegalSection>

      <LegalSection id="counter-notice" title="3. Filing a Counter-Notice">
        <p>
          If you are a VulnRadar user and believe your content was removed by
          mistake or misidentification, you may send a counter-notice to{" "}
          {noticeRecipient} that includes:
        </p>
        <ol className={olClass}>
          <li>Your physical or electronic signature.</li>
          <li>
            Identification of the material that was removed or disabled, and
            where it appeared before it was removed.
          </li>
          <li>
            A statement, under penalty of perjury, that you have a good faith
            belief the material was removed or disabled as a result of mistake
            or misidentification.
          </li>
          <li>
            Your name, address and phone number, and a statement that you
            consent to the jurisdiction of the federal district court for the
            judicial district where your address is located (or, if you are
            outside the United States, any judicial district in which{" "}
            {OPERATOR.party} may be found), and that you will accept service of
            process from the person who filed the original notice or their
            agent.
          </li>
        </ol>
        <p>
          When we receive a valid counter-notice, we will forward it to the
          person who filed the original notice. If that person does not tell us
          within 10 business days that they have filed a court action seeking to
          restrain the alleged infringement, we may restore the removed material
          within 10 to 14 business days after receiving the counter-notice.
        </p>
      </LegalSection>

      <LegalSection id="repeat-infringers" title="4. Repeat Infringers">
        <p>
          {OPERATOR.partyAtStart} will, in appropriate circumstances, suspend or
          terminate the accounts of users who are repeat infringers.
        </p>
      </LegalSection>

      <LegalSection id="false-claims" title="5. False Claims">
        <p>
          Under 17 U.S.C. § 512(f), anyone who knowingly misrepresents that
          material is infringing, or that material was removed by mistake, may
          be liable for damages, including costs and attorneys&apos; fees. If
          you are unsure whether material infringes your copyright, consider
          speaking with a lawyer before sending a notice.
        </p>
      </LegalSection>

      <LegalSection id="open-source" title="6. Open-Source Code">
        <p>
          VulnRadar&apos;s source code is licensed under GPL-3.0. Questions
          about using or redistributing the code under that license are not DMCA
          matters; please see the LICENSE file in our repository.
        </p>
      </LegalSection>

      <LegalSection id="changes" title="7. Changes to This Policy">
        <p>
          We may update this policy from time to time. The current version is
          always available on this page.
        </p>
      </LegalSection>
    </DocsBody>
  );
}
