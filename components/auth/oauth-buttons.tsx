"use client";

import { FaGithub } from "react-icons/fa";
import { FcGoogle } from "react-icons/fc";
import { SiDiscord } from "react-icons/si";
import { Button } from "@/components/ui/button";
import { API } from "@/lib/config/client-constants";
import { cn } from "@/lib/ui/utils";
import { authFocusRing } from "@/components/auth/auth-shell";
import { withRedirect } from "@/components/auth/redirect-target";
import { useOAuthProviders } from "@/lib/hooks/use-oauth-providers";

function DiscordIcon() {
  return <SiDiscord className="h-4 w-4" aria-hidden="true" />;
}

interface OAuthButtonsProps {
  /** "Sign in" on the login page, "Sign up" on the signup page. */
  actionLabel: string;
  /**
   * Which page this is -- threaded through to the OAuth start route as
   * `?intent=`, signed into the state, and enforced by the callback:
   * "login" only ever signs in to an EXISTING account (no match means an
   * error telling the user to sign up first, never a new account),
   * "signup" is the only path allowed to create one on no match.
   */
  intent: "login" | "signup";
  /** Where to land afterwards. Sent to the start route as `&redirect=`. */
  redirectTo?: string;
}

type ConfiguredProvider = {
  id: "google" | "github" | "discord";
  name: string;
  icon: React.ReactNode;
};

function ProviderButton({
  provider,
  label,
  showLabel,
  onStart,
}: {
  provider: ConfiguredProvider;
  /** Full sentence, e.g. "Sign in with GitHub". Always the accessible name,
   *  even when the button only shows the provider's name. */
  label: string;
  showLabel: boolean;
  onStart: (id: string) => void;
}) {
  return (
    <Button
      type="button"
      variant="outline"
      size="lg"
      aria-label={label}
      className={cn("h-11 w-full border-border/60 gap-2 px-3", authFocusRing)}
      onClick={() => onStart(provider.id)}
    >
      {provider.icon}
      {showLabel ? label : provider.name}
    </Button>
  );
}

/**
 * Provider sign-in/sign-up buttons for Google, GitHub, and Discord.
 * Each one is individually shown only once its client id/secret is
 * configured server-side (see /api/v3/auth/oauth/info and
 * lib/auth/oauth-providers.ts) -- same "invisible until configured"
 * pattern as the Turnstile widget. Renders nothing at all if none of the
 * three are set up, so a self-hosted instance with no OAuth apps
 * registered sees exactly the password form and nothing else.
 */
export function OAuthButtons({
  actionLabel,
  intent,
  redirectTo,
}: OAuthButtonsProps) {
  const providers = useOAuthProviders();

  const configured: ConfiguredProvider[] = [];
  if (providers.google)
    configured.push({
      id: "google",
      name: "Google",
      icon: <FcGoogle className="h-4 w-4" aria-hidden="true" />,
    });
  if (providers.github)
    configured.push({
      id: "github",
      name: "GitHub",
      icon: <FaGithub className="h-4 w-4" aria-hidden="true" />,
    });
  if (providers.discord)
    configured.push({ id: "discord", name: "Discord", icon: <DiscordIcon /> });

  if (configured.length === 0) return null;

  const startUrl = (provider: string) =>
    withRedirect(
      `${API.AUTH.OAUTH_START(provider)}?intent=${intent}`,
      redirectTo,
    );
  const start = (id: string) => {
    window.location.href = startUrl(id);
  };

  // With all three configured this was three identical full-width bars, the
  // one place the form column read templated. The first keeps the full
  // sentence and the other two pair off underneath it. Every button is still
  // h-11 with the outline border, so neither the 44px target nor the visible
  // control border moves.
  const lead = configured.length === 3 ? configured[0] : null;
  const rest = lead ? configured.slice(1) : configured;

  return (
    <>
      <div className="relative my-1">
        <span className="absolute inset-0 flex items-center" aria-hidden="true">
          <span className="w-full border-t border-border/60" />
        </span>
        <span className="relative flex justify-center">
          <span className="bg-background px-2.5 text-xs text-muted-foreground">
            or
          </span>
        </span>
      </div>

      {lead && (
        <ProviderButton
          provider={lead}
          label={`${actionLabel} with ${lead.name}`}
          showLabel
          onStart={start}
        />
      )}

      {rest.length > 1 ? (
        <div className="grid grid-cols-2 gap-2">
          {rest.map((p) => (
            <ProviderButton
              key={p.id}
              provider={p}
              label={`${actionLabel} with ${p.name}`}
              showLabel={false}
              onStart={start}
            />
          ))}
        </div>
      ) : (
        <ProviderButton
          provider={rest[0]}
          label={`${actionLabel} with ${rest[0].name}`}
          showLabel
          onStart={start}
        />
      )}
    </>
  );
}
