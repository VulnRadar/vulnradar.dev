import { PaintWhole } from "@/components/providers/paint-whole";
import { SectionWords } from "@/components/providers/section-words";
import type { Metadata } from "next";
import {
  SupportSeed,
  type SeededTicket,
} from "@/components/support/support-seed";
import { getSession } from "@/lib/auth";
import { firstPaint } from "@/lib/database/first-paint";
import pool from "@/lib/database/db";
import { privatePageMetadata } from "@/lib/seo/metadata";

// noindex: this page requires a session, so a crawled copy is just the login
// redirect. Keeping it out of the index also saves crawl budget for the
// public pages that can actually rank.
export const metadata: Metadata = privatePageMetadata("Support", "/support");

async function ownTickets() {
  const session = await getSession();
  if (!session) return [];
  const { rows } = await pool.query<SeededTicket>(
    `SELECT id, subject, status, category FROM support_tickets
      WHERE user_id = $1 ORDER BY last_message_at DESC LIMIT 100`,
    [session.userId],
  );
  return rows;
}

export default async function Layout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <SectionWords section="support">
      <PaintWhole>
        <SupportSeed value={await firstPaint("support", ownTickets, [])}>
          {children}
        </SupportSeed>
      </PaintWhole>
    </SectionWords>
  );
}
