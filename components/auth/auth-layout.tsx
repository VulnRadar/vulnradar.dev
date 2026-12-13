import Link from "next/link";
import { ThemedLogo } from "@/components/shared/themed-logo";
import {
  APP_NAME,
  APP_VERSION,
  HOSTING_PROVIDER,
  ROUTES,
} from "@/lib/config/client-constants";
import { FROZEN } from "@/lib/api/frozen-paths";
import { cn } from "@/lib/ui/utils";
import { focus, transitions } from "@/lib/ui/animations";

interface AuthLayoutProps {
  children: React.ReactNode;
  /** `wide` is for the one screen that is a list rather than a form. */
  width?: "narrow" | "wide";
}

/**
 * Single-column shell for the screens a person lands on from an email link:
 * verify, unsubscribe, team invite. Same wordmark, same footer, same rhythm
 * as the split shell so the flow reads as one surface.
 */
export function AuthLayout({ children, width = "narrow" }: AuthLayoutProps) {
  return (
    <div className="min-h-screen bg-background flex flex-col">
      <header className="px-5 sm:px-8 pt-6 pb-2 shrink-0">
        <AuthWordmark />
      </header>

      <main
        id="main-content"
        tabIndex={-1}
        className="flex-1 flex flex-col items-center justify-center px-5 sm:px-8 py-10"
      >
        <div
          className={cn(
            "w-full",
            width === "wide" ? "max-w-xl" : "max-w-sm",
            "motion-safe:animate-[fade-in_0.2s_ease-out_both]",
          )}
        >
          {children}
        </div>
      </main>

      <AuthFooter className="px-5 sm:px-8 pb-6 pt-2" />
    </div>
  );
}

export function AuthWordmark({ className }: { className?: string }) {
  return (
    <Link
      href="/"
      className={cn(
        "inline-flex min-h-6 items-center gap-2.5 group w-fit rounded-md",
        focus.ring,
        className,
      )}
    >
      <ThemedLogo
        width={26}
        height={26}
        className="h-[26px] w-[26px] shrink-0"
        alt={`${APP_NAME} logo`}
      />
      <span className="text-lg font-semibold tracking-tight text-foreground">
        {APP_NAME}
      </span>
    </Link>
  );
}

const FOOTER_LINKS = [
  { href: ROUTES.LEGAL_TERMS, label: "Terms" },
  { href: ROUTES.LEGAL_PRIVACY, label: "Privacy" },
  // The health endpoint is the only public status surface this repo ships.
  { href: FROZEN.API_HEALTH, label: "Status" },
  { href: ROUTES.CONTACT, label: "Contact" },
  { href: ROUTES.CHANGELOG, label: `v${APP_VERSION}` },
] as const;

const footerLinkClass = cn(
  "block rounded-sm py-1.5 hover:text-foreground",
  transitions.colors,
  focus.ring,
);

/**
 * The quiet footer under every sign-in style page: centred, no full-width rule,
 * so it reads as the end of the form rather than as site chrome. It used to be
 * one "Locked out? Talk to a human" link, which Contact now covers.
 */
export function AuthFooter({ className }: { className?: string }) {
  const host = HOSTING_PROVIDER;
  return (
    <footer
      className={cn(
        // Full-strength muted, not an opacity variant. --muted-foreground
        // only clears AA at full strength: at /70 it measured 3.1:1 in the
        // light theme and 4.27:1 in dark, and this footer holds the only way
        // out for someone who cannot sign in.
        "shrink-0 text-center text-xs text-muted-foreground",
        className,
      )}
    >
      <nav
        aria-label="Footer"
        className="flex flex-wrap items-center justify-center gap-x-5 gap-y-0.5"
      >
        {FOOTER_LINKS.map((l) => (
          <Link key={l.label} href={l.href} className={footerLinkClass}>
            {l.label}
          </Link>
        ))}
      </nav>
      {host && (
        <p className="mt-1.5">
          Hosted by{" "}
          <a
            href={host.url}
            className={cn(
              "rounded-sm py-1.5 underline underline-offset-4 decoration-border hover:text-foreground",
              focus.ring,
            )}
          >
            {host.name}
          </a>
        </p>
      )}
    </footer>
  );
}
