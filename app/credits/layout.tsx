import { PaintWhole } from "@/components/providers/paint-whole";
import { SectionWords } from "@/components/providers/section-words";

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <SectionWords section="credits">
      <PaintWhole>{children}</PaintWhole>
    </SectionWords>
  );
}
