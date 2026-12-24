import type { Metadata } from "next";
import { NextIntlClientProvider } from "next-intl";
import { getMessages } from "next-intl/server";
import { profileMessages } from "@/lib/i18n/client-messages";
import { privatePageMetadata } from "@/lib/seo/metadata";
import { PlanChangeSeed } from "@/components/billing/plan-change-notice";
import { getSession } from "@/lib/auth";
import { seededNotice } from "@/lib/account/plan-change-seed";
import { loadAccountShape } from "@/lib/account/account-shape";
import { firstPaint } from "@/lib/database/first-paint";
import { AccountShapeProvider } from "@/components/profile/account-shape";

// noindex: this page requires a session, so a crawled copy is just the login
// redirect. Keeping it out of the index also saves crawl budget for the
// public pages that can actually rank.
export const metadata: Metadata = privatePageMetadata("Profile", "/profile");

/** What the skeletons and the notice need to be in the first HTML. */
async function loadFirstPaint() {
  const session = await getSession();
  if (!session) return null;
  const [shape, notice] = await Promise.all([
    loadAccountShape(),
    seededNotice(session.userId),
  ]);
  return { shape, notice };
}

export default async function Layout({
  children,
}: {
  children: React.ReactNode;
}) {
  const [first, messages] = await Promise.all([
    firstPaint("profile", loadFirstPaint, null),
    getMessages(),
  ]);
  return (
    <NextIntlClientProvider messages={profileMessages(messages)}>
      <PlanChangeSeed notice={first?.notice ?? null}>
        <AccountShapeProvider value={first?.shape ?? null}>
          {children}
        </AccountShapeProvider>
      </PlanChangeSeed>
    </NextIntlClientProvider>
  );
}
