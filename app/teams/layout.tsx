import { PaintWhole } from "@/components/providers/paint-whole";
import { SectionWords } from "@/components/providers/section-words";
import type { Metadata } from "next";
import { TeamsSeed } from "@/components/teams/teams-seed";
import { getSession } from "@/lib/auth";
import { firstPaint } from "@/lib/database/first-paint";
import { loadTeamsSeed } from "@/lib/teams/first-paint-seed";
import { privatePageMetadata } from "@/lib/seo/metadata";

// noindex: this page requires a session, so a crawled copy is just the login
// redirect. Keeping it out of the index also saves crawl budget for the
// public pages that can actually rank.
export const metadata: Metadata = privatePageMetadata("Teams", "/teams", {
  isSectionRoot: true,
});

async function seed() {
  const session = await getSession();
  return session ? loadTeamsSeed(session.userId) : null;
}

export default async function Layout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <SectionWords section="teams">
      <PaintWhole>
        <TeamsSeed value={await firstPaint("teams", seed, null)}>
          {children}
        </TeamsSeed>
      </PaintWhole>
    </SectionWords>
  );
}
