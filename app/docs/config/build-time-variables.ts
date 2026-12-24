import {
  SETTINGS_REGISTRY,
  type SettingDefinition,
} from "@/lib/config/registry";

/**
 * The NEXT_PUBLIC_* names docker-compose.yml passes under build.args. Mirrors
 * that file by hand because a page cannot read it at render time;
 * tests/app/docs/config-page.test.ts compares the two. .dockerignore keeps
 * .env out of the build context, so a name missing from this list never
 * reaches a Docker build however it is set.
 */
export const COMPOSE_BUILD_ARGS: readonly string[] = [
  "NEXT_PUBLIC_APP_URL",
  "NEXT_PUBLIC_SUPPORT_EMAIL",
  "NEXT_PUBLIC_DISCORD_INVITE_URL",
  "NEXT_PUBLIC_CHROME_WEB_STORE_URL",
  "NEXT_PUBLIC_FIREFOX_ADDON_URL",
  "NEXT_PUBLIC_TURNSTILE_SITE_KEY",
  "NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY",
];

export interface BuildTimeVariable {
  name: string;
  sets: string;
  apply: string;
}

const REBUILD = "docker compose build app, or npm run build";

function applyFor(name: string, dockerFallback: string): string {
  return COMPOSE_BUILD_ARGS.includes(name)
    ? REBUILD
    : `npm run build. Not a Docker build arg, so under Docker ${dockerFallback}`;
}

/** The ones with no registry row whose env is the NEXT_PUBLIC name. */
const WITHOUT_SETTING: BuildTimeVariable[] = [
  {
    name: "NEXT_PUBLIC_APP_URL",
    sets: "Your own domain in pages, canonical tags, social cards, sitemap.xml, the API document and email links. The server reads it when it starts, and that wins over the value a build had. APP_URL, if set, wins over both.",
    apply:
      "docker compose up -d app, or a restart of the server. No rebuild, on a pulled image either.",
  },
  {
    name: "NEXT_PUBLIC_SUPPORT_EMAIL",
    sets: "An older name for SUPPORT_EMAIL, still read. Admin > Settings > Support email wins over both, then SUPPORT_EMAIL.",
    apply:
      "docker compose up -d app, or a restart of the server. No rebuild, on a pulled image either.",
  },
  {
    name: "NEXT_PUBLIC_TURNSTILE_SITE_KEY",
    sets: "Turns on the Turnstile widget. The secret key beside it is an ordinary runtime variable.",
    apply: REBUILD,
  },
  {
    name: "NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY",
    sets: "Stripe checkout in the browser.",
    apply: REBUILD,
  },
  ...(["GOOGLE", "BING"] as const).map((engine) => ({
    name: `NEXT_PUBLIC_${engine}_SITE_VERIFICATION`,
    sets: `${engine === "GOOGLE" ? "Google" : "Bing"} verification token. A fallback only: set ${engine}_SITE_VERIFICATION on the running container instead, which needs no rebuild.`,
    apply: applyFor(
      `NEXT_PUBLIC_${engine}_SITE_VERIFICATION`,
      `set ${engine}_SITE_VERIFICATION on the container instead`,
    ),
  })),
  {
    name: "NEXT_PUBLIC_IPV4_ECHO_URL",
    sets: "IPv4 capture on dual-stack sign-ins.",
    apply: applyFor(
      "NEXT_PUBLIC_IPV4_ECHO_URL",
      "add it to the Dockerfile and to build.args in docker-compose.yml first",
    ),
  },
];

/**
 * Every NEXT_PUBLIC_* the code reads. The registry-backed rows are derived so
 * a new SOCIAL_* or SEO_* override appears here without anyone remembering to
 * add it.
 */
export const BUILD_TIME_VARIABLES: BuildTimeVariable[] = [
  ...WITHOUT_SETTING,
  ...(Object.entries(SETTINGS_REGISTRY) as [string, SettingDefinition][])
    .filter(([, def]) => def.env?.startsWith("NEXT_PUBLIC_"))
    .map(([key, def]) => ({
      name: def.env as string,
      sets: def.label,
      apply: applyFor(
        def.env as string,
        `edit CONFIG_${key} in lib/config/config-values.ts, then docker compose build app`,
      ),
    })),
];
