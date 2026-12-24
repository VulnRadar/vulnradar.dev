import Link from "next/link";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/ui/utils";
import { focus } from "@/lib/ui/animations";
import { ROUTES } from "@/lib/config/constants";
import { EmailLink } from "@/components/shared/email-link";
import { supportEmail } from "@/lib/config/support-email";

const INLINE_LINK = cn(
  "text-primary rounded-sm underline underline-offset-4",
  focus.ring,
);

/**
 * The "you might not need to write to us at all" lead.
 *
 * It was three identical label + description + arrow rows under a headline
 * ("Answer might already exist") that was written at caption size and had lost
 * its article. Two of those rows were real destinations; the third put a raw
 * email address in the same slot and the same weight as "Documentation", so
 * the fallback for people who do not want to use a form was presented as a
 * fourth navigation item.
 *
 * It reads as prose now, which is also what stops the page from opening three
 * sections in a row with the same small-caps-ish h2: this is a sentence, the
 * category picker below is a panel, and the form below that is a card. Three
 * different weights, in the order they matter.
 */
export function ContactQuickLinks() {
  const t = useTranslations("support");
  return (
    <section>
      <p className="text-sm text-muted-foreground leading-relaxed">
        {t.rich("quickLinks.answers", {
          docs: (chunks) => (
            <Link href={ROUTES.DOCS} className={INLINE_LINK}>
              {chunks}
            </Link>
          ),
          changelog: (chunks) => (
            <Link href={ROUTES.CHANGELOG} className={INLINE_LINK}>
              {chunks}
            </Link>
          ),
        })}
      </p>
      <p className="text-xs text-muted-foreground mt-2">
        {t.rich("quickLinks.noForm", {
          mail: (chunks) => (
            <EmailLink address={supportEmail()} reveal className={INLINE_LINK}>
              {chunks}
            </EmailLink>
          ),
        })}
      </p>
    </section>
  );
}
