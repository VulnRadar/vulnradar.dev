import Link from "next/link";
import { cn } from "@/lib/ui/utils";
import { focus } from "@/lib/ui/animations";
import {
  APP_REPO,
  DISCORD_INVITE_URL,
  ROUTES,
} from "@/lib/config/client-constants";
import { SECURITY_ACK_HOURS } from "@/lib/security/response-times";
import { pluralize } from "@/lib/ui/plural";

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
  return (
    <div className="mt-10 grid grid-cols-1 border-t border-border md:grid-cols-3">
      <div className="pt-4 text-sm md:pr-5">
        <b className="mb-0.5 block font-semibold text-foreground">
          Security reports
        </b>
        <span className="text-muted-foreground">
          Choose Security Issue above. We aim to acknowledge inside{" "}
          {pluralize(SECURITY_ACK_HOURS, "hour")}.
        </span>
      </div>
      <div className="pt-4 text-sm md:pr-5">
        <b className="mb-0.5 block font-semibold text-foreground">
          Already a user?
        </b>
        <span className="text-muted-foreground">
          A Support Ticket keeps the whole thread in one place, on every plan
          including free. Your tickets are on the{" "}
          <Link href={ROUTES.SUPPORT} className={LINK}>
            Support page
          </Link>
          .
        </span>
      </div>
      <div className="pt-4 text-sm">
        <b className="mb-0.5 block font-semibold text-foreground">Elsewhere</b>
        <span className="text-muted-foreground">
          <a
            href={`https://github.com/${APP_REPO}/issues`}
            target="_blank"
            rel="noopener noreferrer"
            className={LINK}
          >
            GitHub issues
          </a>{" "}
          for code
          {DISCORD_INVITE_URL && (
            <>
              ,{" "}
              <a
                href={DISCORD_INVITE_URL}
                target="_blank"
                rel="noopener noreferrer"
                className={LINK}
              >
                Discord
              </a>{" "}
              for chat
            </>
          )}
          .
        </span>
      </div>
    </div>
  );
}
