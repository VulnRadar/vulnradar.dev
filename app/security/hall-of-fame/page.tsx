import { getTranslations } from "next-intl/server";
import { ROUTES } from "@/lib/config/constants";
import { PublicPageShell } from "@/components/shared/public-page-shell";
import { InlineLink } from "@/components/shared/inline-link";

export default async function HallOfFamePage() {
  const t = await getTranslations("hallOfFame");
  return (
    <PublicPageShell maxWidth="max-w-3xl" padding="py-8 sm:py-10">
      <article className="space-y-10">
        <header className="border-b border-border/50 pb-6">
          <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight mb-5 text-balance text-foreground">
            {t("title")}
          </h1>
          <p className="max-w-prose text-sm leading-relaxed text-muted-foreground">
            {t("intro")}
          </p>
        </header>

        <section aria-labelledby="credited">
          <h2
            id="credited"
            className="mb-3 text-2xl sm:text-3xl font-semibold tracking-tight text-balance"
          >
            {t("credited")}
          </h2>
          <p className="max-w-prose text-sm leading-relaxed text-muted-foreground">
            {t("none")}
          </p>
        </section>

        <section aria-labelledby="get-listed">
          <h2
            id="get-listed"
            className="mb-3 text-2xl sm:text-3xl font-semibold tracking-tight text-balance"
          >
            {t("howTitle")}
          </h2>
          <p className="max-w-prose text-sm leading-relaxed text-muted-foreground">
            {t.rich("howBody", {
              link: (chunks) => (
                <InlineLink href={ROUTES.SECURITY}>{chunks}</InlineLink>
              ),
            })}
          </p>
        </section>
      </article>
    </PublicPageShell>
  );
}
