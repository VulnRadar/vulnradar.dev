import { PaintWhole } from "@/components/providers/paint-whole";
import { SectionWords } from "@/components/providers/section-words";

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <SectionWords section="browser-credits">
      <PaintWhole>{children}</PaintWhole>
    </SectionWords>
  );
}
