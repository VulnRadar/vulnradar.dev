export default async function Layout({
  children,
}: {
  children: React.ReactNode;
}) {
  return <SectionWords section="checks">{children}</SectionWords>;
}
import { SectionWords } from "@/components/providers/section-words";
