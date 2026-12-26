import { TOTAL_CHECKS_LABEL, APP_NAME } from "@/lib/config/constants";
import { ownEmail } from "@/lib/config/own-email";
import { getSettings } from "@/lib/config/runtime-config";
import { DocsBody } from "@/components/docs/docs-body";
import {
  LegalPageHeader,
  LegalSection,
  LegalList,
  LegalCallout,
  LegalToc,
} from "@/components/legal";
import {
  DISCLAIMER_GOVERNING_LAW,
  LegalValue,
  OPERATOR,
} from "@/components/legal/legal-value";
import { ContactBy } from "@/app/legal/contact-by";
import { termsShownDate } from "@/lib/auth/terms-revision";

const SECTIONS = [
  { id: "no-warranty", label: "1. No Warranty" },
  {
    id: "not-professional-advice",
    label: "2. Not Professional Security Advice",
  },
  { id: "accuracy-of-results", label: "3. Accuracy of Results" },
  { id: "your-responsibility", label: "4. Your Responsibility" },
  { id: "limitation-of-liability", label: "5. Limitation of Liability" },
  { id: "indemnification", label: "6. Indemnification" },
  { id: "legal-compliance", label: "7. Legal Compliance" },
  { id: "governing-law", label: "8. Governing Law" },
  { id: "contact", label: "9. Contact" },
];

export default async function DisclaimerPage() {
  const { TERMS_UPDATED_AT: termsUpdatedAt, TERMS_REVISED_AT: termsRevisedAt } =
    await getSettings(["TERMS_UPDATED_AT", "TERMS_REVISED_AT"] as const);
  const operatorLine = OPERATOR.name && (
    <p className="mt-2">
      {APP_NAME} is operated by{" "}
      <LegalValue>
        {OPERATOR.legalParty}
        {OPERATOR.addressLine && `, ${OPERATOR.addressLine}`}
      </LegalValue>
      .
    </p>
  );
  const legalEmail = await ownEmail("LEGAL_EMAIL");
  const legalContact = (
    <ContactBy address={legalEmail}>our legal team</ContactBy>
  );
  return (
    <DocsBody page="legal-disclaimer" as="article" className="space-y-8">
      <LegalPageHeader
        title="Disclaimer"
        lastUpdated={termsShownDate(termsUpdatedAt, termsRevisedAt)}
        type="disclaimer"
      />

      <LegalCallout variant="danger" title="Important Notice">
        <p>
          {APP_NAME} is provided strictly for{" "}
          <strong>
            authorized security testing, research, and educational purposes
          </strong>
          . The operators of{" "}
          {OPERATOR.name ? (
            <>
              {APP_NAME}, {OPERATOR.legalParty},
            </>
          ) : (
            "this instance"
          )}{" "}
          are <strong>NOT responsible</strong> for any misuse, damages, legal
          consequences, or any other outcome resulting from the use of this
          tool. You use {APP_NAME} entirely at your own risk.
        </p>
      </LegalCallout>

      <LegalToc items={SECTIONS} />

      <LegalSection id="no-warranty" title="1. No Warranty">
        <p className="uppercase text-xs font-medium text-foreground">
          THE SERVICE IS PROVIDED &quot;AS IS&quot; AND &quot;AS AVAILABLE&quot;
          WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED.
        </p>
        <p>We make no warranty that:</p>
        <LegalList
          items={[
            "Scan results are complete, accurate, or free from errors.",
            "The Service will identify all vulnerabilities present on a target.",
            "The Service will be uninterrupted, timely, or error-free.",
            "Remediation guidance will resolve all security issues.",
            "The Service will meet your specific requirements.",
          ]}
        />
      </LegalSection>

      <LegalSection
        id="not-professional-advice"
        title="2. Not Professional Security Advice"
      >
        <p>
          {APP_NAME} scan results do{" "}
          <strong className="text-foreground">NOT</strong> constitute
          professional security advice, a security audit, or a penetration test.
          The results should be used as a starting point for further
          investigation. For comprehensive security assessments, consult a
          qualified cybersecurity professional.
        </p>
      </LegalSection>

      <LegalSection id="accuracy-of-results" title="3. Accuracy of Results">
        <p>
          {APP_NAME} performs {TOTAL_CHECKS_LABEL} automated vulnerability
          checks. Most read only what the target already returns: response
          headers, page content, certificates, and DNS records. A smaller set
          confirms a finding by sending a test payload to the target, and those
          run only when a scan asks for them by name and only against a domain
          verified on the requesting account. Results may include:
        </p>
        <LegalList
          items={[
            <>
              <strong>False positives</strong>: issues flagged that are not
              actual vulnerabilities in your context.
            </>,
            <>
              <strong>False negatives</strong>: real vulnerabilities that the
              scanner does not detect.
            </>,
            <>
              <strong>Incomplete coverage</strong>: the scanner checks specific
              known issues, not all vulnerability classes.
            </>,
          ]}
        />
      </LegalSection>

      <LegalSection id="your-responsibility" title="4. Your Responsibility">
        <p>You are solely responsible for:</p>
        <LegalList
          items={[
            "Ensuring you have proper authorization before scanning any website.",
            "Verifying scan results before taking any action.",
            "Any consequences resulting from scanning a website.",
            "Compliance with all applicable laws and regulations.",
            "Any damages to systems or data resulting from actions based on scan results.",
          ]}
        />
      </LegalSection>

      <LegalSection
        id="limitation-of-liability"
        title="5. Limitation of Liability"
      >
        <p className="uppercase text-xs font-medium text-foreground">
          IN NO EVENT SHALL {OPERATOR.legalPartyInCapitals}, ITS OPERATORS,
          CONTRIBUTORS, OR AFFILIATES BE LIABLE FOR ANY DIRECT, INDIRECT,
          INCIDENTAL, SPECIAL, CONSEQUENTIAL, OR EXEMPLARY DAMAGES.
        </p>
        <p className="text-xs font-medium text-foreground mt-3">
          OUR TOTAL AGGREGATE LIABILITY SHALL NOT EXCEED THE GREATER OF (A) THE
          AMOUNTS YOU HAVE PAID IN THE TWELVE (12) MONTHS PRIOR TO THE CLAIM, OR
          (B) $100 USD.
        </p>
      </LegalSection>

      <LegalSection id="indemnification" title="6. Indemnification">
        <p>
          You agree to indemnify, defend, and hold harmless{" "}
          {OPERATOR.legalParty} and its operators from any claims, damages, or
          expenses arising from:
        </p>
        <LegalList
          items={[
            "Your use of and access to the Service.",
            "Your violation of any term of these Terms or related policies.",
            "Your violation of any third-party right.",
            "Any claim that your use of the Service caused damage to a third party.",
            "Unauthorized scanning of websites you do not own or have permission to test.",
          ]}
        />
      </LegalSection>

      <LegalSection id="legal-compliance" title="7. Legal Compliance">
        <p>
          Unauthorized computer scanning may violate criminal and civil laws
          including:
        </p>
        <LegalList
          items={[
            <>
              <strong>United States</strong>: Computer Fraud and Abuse Act
              (CFAA), 18 U.S.C. § 1030
            </>,
            <>
              <strong>Missouri</strong>: Missouri Computer Tampering Laws, Mo.
              Rev. Stat. § 569.095-569.099
            </>,
            <>
              <strong>United Kingdom</strong>: Computer Misuse Act 1990
            </>,
            <>
              <strong>Germany</strong>: Strafgesetzbuch (StGB) Section 202c
            </>,
            <>
              <strong>European Union</strong>: Directive 2013/40/EU on attacks
              against information systems
            </>,
          ]}
        />
        <p className="mt-3">
          It is your responsibility to understand and comply with the laws
          applicable in your jurisdiction and the jurisdiction where the target
          systems are located.
        </p>
      </LegalSection>

      <LegalSection id="governing-law" title="8. Governing Law">
        <p>{DISCLAIMER_GOVERNING_LAW}</p>
      </LegalSection>

      <LegalSection id="contact" title="9. Contact">
        <p>
          For questions about this Disclaimer, please contact us {legalContact}.
        </p>
        {operatorLine}
      </LegalSection>
    </DocsBody>
  );
}
