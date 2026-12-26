import { getTranslations } from "next-intl/server";
import { APP_NAME, ROUTES } from "@/lib/config/constants";
import { OPERATOR } from "@/lib/config/operator";
import { PublicPageShell } from "@/components/shared/public-page-shell";
import { InlineLink } from "@/components/shared/inline-link";

export default async function AboutPage() {
  const t = await getTranslations("about");
  return (
    <PublicPageShell fullBleed>
      <section>
        <div className="mx-auto max-w-3xl px-4 py-16 sm:px-6 sm:py-20">
          <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight mb-5 text-balance">
            {t("title")}
          </h1>
          <p className="max-w-prose text-base leading-relaxed text-muted-foreground">
            {t("story")}
          </p>
          <p className="mt-6 text-sm font-medium text-foreground">
            RejectModders
          </p>
        </div>
      </section>

      <section className="tile-alt">
        <div className="mx-auto max-w-3xl px-4 py-10 sm:px-6">
          <p className="text-sm text-muted-foreground">
            {OPERATOR.name
              ? t("operatedBy", { app: APP_NAME, name: OPERATOR.name })
              : t("selfRun", { app: APP_NAME })}{" "}
            {t.rich("more", {
              legal: (chunks) => (
                <InlineLink href="/legal">{chunks}</InlineLink>
              ),
              security: (chunks) => (
                <InlineLink href={ROUTES.SECURITY}>{chunks}</InlineLink>
              ),
            })}
          </p>
        </div>
      </section>
    </PublicPageShell>
  );
}
