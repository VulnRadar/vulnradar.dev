import Link from "next/link";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/ui/utils";
import { focus } from "@/lib/ui/animations";
import {
  APP_REPO,
  DISCORD_INVITE_URL,
  ROUTES,
} from "@/lib/config/client-constants";
import { SECURITY_ACK_HOURS } from "@/lib/security/response-times";

const LINK = cn(
  "text-primary rounded-sm hover:underline underline-offset-4",
  focus.ring,
);

/**
 * Three short notes under the form and the category list: where a security
 * report goes, why a signed-in user wants a ticket, and the two places that
 * are not this form. Prose in a ruled strip rather than three cards, so it
 * reads as the end of the page and not as three more things to choose from.
 */
export function ContactReach() {
  const t = useTranslations("support");
  return (
    <div className="mt-10 grid grid-cols-1 border-t border-border md:grid-cols-3">
      <div className="pt-4 text-sm md:pr-5">
        <b className="mb-0.5 block font-semibold text-foreground">
          {t("reach.securityTitle")}
        </b>
        <span className="text-muted-foreground">
          {t("reach.securityBody", { hours: SECURITY_ACK_HOURS })}
        </span>
      </div>
      <div className="pt-4 text-sm md:pr-5">
        <b className="mb-0.5 block font-semibold text-foreground">
          {t("reach.userTitle")}
        </b>
        <span className="text-muted-foreground">
          {t.rich("reach.userBody", {
            link: (chunks) => (
              <Link href={ROUTES.SUPPORT} className={LINK}>
                {chunks}
              </Link>
            ),
          })}
        </span>
      </div>
      <div className="pt-4 text-sm">
        <b className="mb-0.5 block font-semibold text-foreground">
          {t("reach.elsewhereTitle")}
        </b>
        <span className="text-muted-foreground">
          {t.rich(
            DISCORD_INVITE_URL
              ? "reach.elsewhereGithubDiscord"
              : "reach.elsewhereGithub",
            {
              github: (chunks) => (
                <a
                  href={`https://github.com/${APP_REPO}/issues`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={LINK}
                >
                  {chunks}
                </a>
              ),
              discord: (chunks) => (
                <a
                  href={DISCORD_INVITE_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={LINK}
                >
                  {chunks}
                </a>
              ),
            },
          )}
        </span>
      </div>
    </div>
  );
}
