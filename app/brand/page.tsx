import { PublicPageShell } from "@/components/shared/public-page-shell";
import { BrandKit } from "@/components/brand/brand-kit";

// English only: the brand kit is not translated, only the shared nav and
// footer around it are.
export default function BrandPage() {
  return (
    <PublicPageShell fullBleed>
      <BrandKit />
    </PublicPageShell>
  );
}
