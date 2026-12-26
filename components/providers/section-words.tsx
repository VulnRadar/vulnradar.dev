import { getMessages } from "next-intl/server";
import { AddWords } from "@/components/providers/add-words";
import { sectionMessages, type Section } from "@/lib/i18n/client-messages";

/** Sends a section's own words, next to the ones every page has. */
export async function SectionWords({
  section,
  children,
}: {
  section: Section;
  children: React.ReactNode;
}) {
  return (
    <AddWords words={sectionMessages(await getMessages(), section)}>
      {children}
    </AddWords>
  );
}
