import { APP_NAME, APP_URL } from "@/lib/config/constants";
import { ownEmail } from "@/lib/config/own-email";
import { getSettings } from "@/lib/config/runtime-config";
import { DocsBody } from "@/components/docs/docs-body";
import {
  LegalPageHeader,
  LegalSection,
  LegalList,
  LegalToc,
} from "@/components/legal";
import {
  LegalDate,
  LegalValue,
  OPERATOR,
} from "@/components/legal/legal-value";
import { ContactBy } from "@/app/legal/contact-by";
import { termsShownDate } from "@/lib/auth/terms-revision";
import { EmailLink } from "@/components/shared/email-link";
import { InlineLink, inlineLinkClass } from "@/components/shared/inline-link";

const SECTIONS = [
  { id: "conformance", label: "1. Conformance Status" },
  { id: "features", label: "2. Accessibility Features" },
  { id: "technologies", label: "3. Technologies Used" },
  { id: "limitations", label: "4. Known Limitations" },
  { id: "feedback", label: "5. Feedback" },
  { id: "compatibility", label: "6. Compatibility" },
  { id: "assessment", label: "7. Assessment Approach" },
  { id: "improvement", label: "8. Continuous Improvement" },
];

export default async function AccessibilityPage() {
  const { TERMS_UPDATED_AT: termsUpdatedAt, TERMS_REVISED_AT: termsRevisedAt } =
    await getSettings(["TERMS_UPDATED_AT", "TERMS_REVISED_AT"] as const);
  const supportEmail = await ownEmail("SUPPORT_EMAIL");
  const captchaContact = (
    <ContactBy address={supportEmail} subject="Accessibility CAPTCHA Issue">
      our support team
    </ContactBy>
  );
  const feedbackEmail = supportEmail ? (
    <EmailLink
      address={supportEmail}
      subject="Accessibility Feedback"
      reveal
      className={inlineLinkClass}
    >
      our support team
    </EmailLink>
  ) : (
    "this instance lists no address, so please use the contact form."
  );
  return (
    <DocsBody page="legal-accessibility" as="article" className="space-y-8">
      <LegalPageHeader
        title="Accessibility Statement"
        lastUpdated={termsShownDate(termsUpdatedAt, termsRevisedAt)}
        type="accessibility"
      />

      <p className="max-w-prose text-sm leading-relaxed text-muted-foreground">
        {APP_NAME}, {OPERATOR.operatedBy}, is committed to ensuring digital
        accessibility for people with disabilities. We are continually improving
        the user experience for everyone and applying the relevant accessibility
        standards to ensure we provide equal access to all users.
      </p>

      <LegalToc items={SECTIONS} />

      <LegalSection id="conformance" title="1. Conformance Status">
        <p>
          We strive to conform to the Web Content Accessibility Guidelines
          (WCAG) 2.1 Level AA standards. These guidelines explain how to make
          web content more accessible for people with disabilities and more
          user-friendly for everyone.
        </p>
      </LegalSection>

      <LegalSection id="features" title="2. Accessibility Features">
        <p>Our website includes the following accessibility features:</p>
        <LegalList
          items={[
            <>
              <strong>Keyboard Navigation:</strong> All interactive elements can
              be accessed using keyboard navigation.
            </>,
            <>
              <strong>Screen Reader Compatibility:</strong> Our pages are
              structured with proper headings, landmarks, and ARIA labels.
            </>,
            <>
              <strong>Color Contrast:</strong> We maintain sufficient color
              contrast ratios between text and backgrounds.
            </>,
            <>
              <strong>Focus Indicators:</strong> Visible focus indicators help
              users navigate with keyboards.
            </>,
            <>
              <strong>Alternative Text:</strong> Images include descriptive alt
              text where appropriate.
            </>,
            <>
              <strong>Responsive Design:</strong> Content is accessible across
              different screen sizes and zoom levels.
            </>,
            <>
              <strong>Form Labels:</strong> Form inputs carry associated labels
              or accessible names.
            </>,
            <>
              <strong>Skip Links:</strong> Skip navigation links allow users to
              bypass repetitive content.
            </>,
          ]}
        />
      </LegalSection>

      <LegalSection id="technologies" title="3. Technologies Used">
        <p>Accessibility of {APP_NAME} relies on:</p>
        <LegalList items={["HTML", "CSS", "JavaScript", "WAI-ARIA"]} />
        <p className="mt-2">
          These technologies are relied upon for conformance with accessibility
          standards.
        </p>
      </LegalSection>

      <LegalSection id="limitations" title="4. Known Limitations">
        <p>Despite our best efforts, there may be some limitations:</p>
        <LegalList
          items={[
            <>
              <strong>Third-party content:</strong> Some integrations (such as
              CAPTCHA) may have limitations. If unable to complete a CAPTCHA
              challenge, please contact us {captchaContact}.
            </>,
            <>
              <strong>Complex data visualizations:</strong> Some security scan
              result charts may require additional screen reader descriptions.
            </>,
            <>
              <strong>PDF exports:</strong> Exported PDF reports may not be
              fully accessible. We recommend using the web interface for the
              most accessible experience.
            </>,
          ]}
        />
      </LegalSection>

      <LegalSection id="feedback" title="5. Feedback">
        <p>
          We welcome your feedback on the accessibility of {APP_NAME}. Please
          let us know if you encounter barriers:
        </p>
        <LegalList
          items={[
            <>
              <strong>Email:</strong> {feedbackEmail}
            </>,
            <>
              <strong>Contact Form:</strong>{" "}
              <InlineLink href="/contact">
                <LegalValue>
                  {APP_URL.replace(/^https?:\/\//, "")}/contact
                </LegalValue>
              </InlineLink>
            </>,
          ]}
        />
        <p className="mt-2">
          We try to respond to accessibility feedback within 5 business days.
        </p>
      </LegalSection>

      <LegalSection id="compatibility" title="6. Compatibility">
        <p>{APP_NAME} is designed to be compatible with:</p>
        <LegalList
          items={[
            "Screen readers (NVDA, JAWS, VoiceOver, TalkBack)",
            "Screen magnification software",
            "Speech recognition software",
            "Keyboard-only navigation",
          ]}
        />
        <p className="mt-2">
          {APP_NAME} is not compatible with browsers older than 3 major versions
          or Internet Explorer.
        </p>
      </LegalSection>

      {/* This section used to claim "self-evaluation using automated
          accessibility testing tools" and, below, that accessibility testing is
          part of the development process. Neither was true: the repository has
          no axe, pa11y or Lighthouse dependency and no CI job that runs one. It
          now describes what is actually done, because an unsupported claim in a
          published accessibility statement undermines the parts that are true. */}
      <LegalSection id="assessment" title="7. Assessment Approach">
        <p>{APP_NAME} assessed accessibility by:</p>
        <LegalList
          items={[
            "Self-evaluation by the maintainers, not by an external auditor",
            "Manual keyboard-only navigation and screen reader passes over the main flows",
            "Review of colour contrast and focus visibility against WCAG 2.1 AA",
          ]}
        />
        <p className="mt-2">
          We do not currently run an automated accessibility test suite in
          continuous integration. Adding one is on the roadmap, and this section
          will be updated when it lands rather than in advance of it.
        </p>
      </LegalSection>

      <LegalSection id="improvement" title="8. Continuous Improvement">
        <p>
          We are committed to maintaining and improving accessibility. New
          features get the same manual keyboard and screen reader pass described
          above, and reported barriers are treated as bugs rather than requests.
        </p>
      </LegalSection>

      <div className="max-w-prose border-t border-border/50 pt-6">
        <p className="text-xs text-muted-foreground">
          This statement was created on <LegalDate date={termsUpdatedAt} />. For
          more information, please see our{" "}
          <InlineLink href="/legal/terms">Terms of Service</InlineLink>.
        </p>
      </div>
    </DocsBody>
  );
}
