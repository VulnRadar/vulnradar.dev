import { SectionWords } from "@/components/providers/section-words";

export default function Layout({ children }: { children: React.ReactNode }) {
  return <SectionWords section="github-credits">{children}</SectionWords>;
}
