import {
  Scale,
  Shield,
  AlertTriangle,
  FileText,
  Accessibility,
  Copyright,
  Gift,
  Receipt,
  LifeBuoy,
  type LucideIcon,
} from "lucide-react";

export interface LegalNavPage {
  href: string;
  /** Names the document's words: `legal.pages.<key>` in the catalog. */
  key:
    | "terms"
    | "privacy"
    | "disclaimer"
    | "acceptable-use"
    | "accessibility"
    | "dmca"
    | "refunds"
    | "support"
    | "referral-program";
  icon: LucideIcon;
}

export const LEGAL_NAV_PAGES: readonly LegalNavPage[] = [
  {
    href: "/legal/terms",
    key: "terms",
    icon: Scale,
  },
  {
    href: "/legal/privacy",
    key: "privacy",
    icon: Shield,
  },
  {
    href: "/legal/disclaimer",
    key: "disclaimer",
    icon: AlertTriangle,
  },
  {
    href: "/legal/acceptable-use",
    key: "acceptable-use",
    icon: FileText,
  },
  {
    href: "/legal/accessibility",
    key: "accessibility",
    icon: Accessibility,
  },
  {
    href: "/legal/dmca",
    key: "dmca",
    icon: Copyright,
  },
  {
    href: "/legal/refunds",
    key: "refunds",
    icon: Receipt,
  },
  {
    href: "/legal/support",
    key: "support",
    icon: LifeBuoy,
  },
  {
    href: "/legal/referral-program",
    key: "referral-program",
    icon: Gift,
  },
];
