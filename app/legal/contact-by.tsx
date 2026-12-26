import { EmailLink } from "@/components/shared/email-link";
import { InlineLink, inlineLinkClass } from "@/components/shared/inline-link";
import { ROUTES } from "@/lib/config/constants";

/**
 * How to reach the operator, inside a sentence: "at <address>", or "through
 * the contact page" when ownEmail() found no address of this instance's own.
 * Here and not in components/ because it is legal text. The translator
 * (components/docs/docs-translate.ts) reads its words as part of the sentence
 * around it, so an address passed as the label goes in a LegalValue.
 */
export function ContactBy({
  address,
  before = "at ",
  otherwise = "through the ",
  subject,
  children,
}: {
  address: string | null;
  before?: string;
  otherwise?: string;
  subject?: string;
  children?: React.ReactNode;
}) {
  return address ? (
    <>
      {before}
      <EmailLink
        address={address}
        subject={subject}
        reveal
        className={inlineLinkClass}
      >
        {children}
      </EmailLink>
    </>
  ) : (
    <>
      {otherwise}
      <InlineLink href={ROUTES.CONTACT}>contact page</InlineLink>
    </>
  );
}
