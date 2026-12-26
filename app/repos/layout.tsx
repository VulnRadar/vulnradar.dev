import { PaintWhole } from "@/components/providers/paint-whole";
import { SectionWords } from "@/components/providers/section-words";
import type { Metadata } from "next";
import { ReposConnectionHint } from "@/components/repos/repos-connect";
import { getSession } from "@/lib/auth";
import { getGithubConnection } from "@/lib/github/github-connections";
import { firstPaint } from "@/lib/database/first-paint";
import { privatePageMetadata } from "@/lib/seo/metadata";

// noindex: this page requires a session, so a crawled copy is just the
// login redirect.
export const metadata: Metadata = privatePageMetadata("Repos", "/repos");

// Unknown is not "no": on a miss the page asks for itself.
async function hasNoConnection() {
  const session = await getSession();
  return !!session && !(await getGithubConnection(session.userId));
}

export default async function Layout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <SectionWords section="repos">
      <PaintWhole>
        <ReposConnectionHint
          notConnected={await firstPaint(
            "repos connection",
            hasNoConnection,
            false,
          )}
        >
          {children}
        </ReposConnectionHint>
      </PaintWhole>
    </SectionWords>
  );
}
