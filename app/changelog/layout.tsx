export default async function Layout({
  children,
}: {
  children: React.ReactNode;
}) {
  return <SectionWords section="changelog">{children}</SectionWords>;
}
import { SectionWords } from "@/components/providers/section-words";
