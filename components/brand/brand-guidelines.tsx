import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Check, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { LeadingIcon } from "@/components/shared/leading-icon";
import { APP_NAME, TOTAL_CHECKS_LABEL } from "@/lib/config/client-constants";
import {
  INTERFACE_FONTS,
  LOGO_PALETTE,
  SEVERITY_PALETTE,
  SOURCE_FILES,
  UI_PALETTE,
  WORDMARK_COLOURS,
  WORDMARK_FACE,
  WORDMARK_VIEWBOX,
  contrastRatio,
  sourceLockupSize,
} from "@/lib/brand/kit";
import { fromEnglish } from "@/lib/i18n/from-english";
import en from "@/lib/i18n/messages/en/brand.json";
import { cn } from "@/lib/ui/utils";
import { CopyHex } from "./copy-hex";
import { KitImage, KitSection } from "./kit-assets";

/**
 * A colour swatch as SVG rather than a styled box: a `style` attribute per
 * swatch would put thirty inline styles on the page, and our own scanner
 * reports three or more as a CSP hygiene finding.
 */
function Swatch({ hex, size = 40 }: { hex: string; size?: number }) {
  return (
    <svg
      aria-hidden
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      className="shrink-0"
    >
      <rect
        x={0.5}
        y={0.5}
        width={size - 1}
        height={size - 1}
        rx={6}
        fill={hex}
        className="stroke-border"
        strokeWidth={1}
      />
    </svg>
  );
}

const ratio = (a: string, b: string) => `${contrastRatio(a, b).toFixed(1)}:1`;

const background = UI_PALETTE.find((t) => t.token === "background")!;
const primary = UI_PALETTE.find((t) => t.token === "primary")!;
const arcs = LOGO_PALETTE.find((c) => c.name === "Arcs")!;
const HORIZONTAL = sourceLockupSize("horizontal");

/** The palette's names and uses, which live in lib/brand/kit.ts. */
function usePaletteWords() {
  return fromEnglish(en.data, useTranslations("brand.data"));
}

const code = (chunks: ReactNode) => (
  <code className="font-mono text-sm">{chunks}</code>
);

export function BrandColour() {
  const t = useTranslations("brand.colour");
  const word = usePaletteWords();
  return (
    <KitSection
      id="colour"
      tile="alt"
      title={t("title")}
      intro={<p>{t.rich("intro", { code })}</p>}
    >
      <div className="grid grid-cols-1 gap-12 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] lg:gap-14">
        <div>
          <h3 className="mb-1 text-base font-semibold tracking-tight text-foreground">
            {t("inLogo")}
          </h3>
          <p className="mb-4 text-sm text-muted-foreground leading-relaxed">
            {t("inLogoBody")}
          </p>
          <ul className="divide-y divide-border/50 border-y border-border/50">
            {LOGO_PALETTE.map((colour) => (
              <li key={colour.hex} className="flex items-center gap-4 py-3">
                <Swatch hex={colour.hex} />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-foreground">
                    {word(colour.name)}
                  </p>
                  <p className="text-xs text-muted-foreground leading-relaxed">
                    {word(colour.part)}
                  </p>
                </div>
                <CopyHex value={colour.hex} name={word(colour.name)} />
              </li>
            ))}
          </ul>
        </div>

        <div>
          <h3 className="mb-1 text-base font-semibold tracking-tight text-foreground">
            {t("inInterface")}
          </h3>
          <p className="mb-4 text-sm text-muted-foreground leading-relaxed">
            {t.rich("inInterfaceBody", {
              arcs: arcs.hex,
              primary: primary.light.hex,
              mono: (chunks) => <span className="font-mono">{chunks}</span>,
            })}
          </p>
          <table className="w-full border-y border-border/50 text-left text-sm">
            <thead>
              <tr className="border-b border-border/50 text-muted-foreground">
                <th scope="col" className="py-2 pr-3 font-medium">
                  {t("token")}
                </th>
                <th scope="col" className="px-2 py-2 font-medium">
                  {t("light")}
                </th>
                <th scope="col" className="py-2 pl-2 font-medium">
                  {t("dark")}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/50">
              {UI_PALETTE.map((u) => (
                <TokenRow key={u.token} entry={u} use={u.use} />
              ))}
            </tbody>
            {/* Its own tbody, so the rowgroup header heads only these rows. */}
            <tbody className="divide-y divide-border/50 border-t border-border/50">
              <tr>
                <th
                  scope="rowgroup"
                  colSpan={3}
                  className="pt-6 pb-2 text-left font-medium text-muted-foreground"
                >
                  {t("severity")}
                </th>
              </tr>
              {SEVERITY_PALETTE.map((s) => (
                <TokenRow key={s.token} entry={s} />
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </KitSection>
  );
}

function TokenRow({
  entry,
  use,
}: {
  entry: (typeof UI_PALETTE)[number] | (typeof SEVERITY_PALETTE)[number];
  use?: string;
}) {
  const t = useTranslations("brand.colour");
  const word = usePaletteWords();
  return (
    <tr>
      <th scope="row" className="py-3 pr-3 align-top font-normal">
        <span className="block font-medium text-foreground">
          {word(entry.name)}
        </span>
        <code className="block wrap-anywhere font-mono text-xs text-muted-foreground">
          --{entry.token}
        </code>
        {use && (
          <span className="mt-1 hidden text-xs text-muted-foreground sm:block">
            {word(use)}
          </span>
        )}
      </th>
      {(["light", "dark"] as const).map((theme) => (
        <td
          key={theme}
          className={cn("py-3 align-top", theme === "light" ? "px-2" : "pl-2")}
        >
          <div className="flex flex-col items-start gap-1 sm:flex-row sm:items-center sm:gap-3">
            <Swatch hex={entry[theme].hex} size={28} />
            <CopyHex
              value={entry[theme].hex}
              name={t(theme === "light" ? "themeLight" : "themeDark", {
                name: word(entry.name),
              })}
            />
          </div>
        </td>
      ))}
    </tr>
  );
}

/**
 * Tailwind's type scale in CSS pixels at the default 16px root.
 * tests/components/brand/brand-kit.test.tsx checks it against the installed
 * tailwindcss/theme.css.
 */
export const TEXT_PX = {
  base: 16,
  lg: 18,
  xl: 20,
  "2xl": 24,
  "3xl": 30,
  "4xl": 36,
} as const;

/** "30 px, 36 px from sm", read off the class names the sample is set in. */
export function typeSizeLabel(className: string) {
  const step = (prefix: string) => {
    const match = className.match(
      new RegExp(
        `(?:^|\\s)${prefix}text-(${Object.keys(TEXT_PX).join("|")})(?=\\s|$)`,
      ),
    );
    return match ? TEXT_PX[match[1] as keyof typeof TEXT_PX] : undefined;
  };
  const base = step("");
  const sm = step("sm:");
  if (base === undefined) throw new Error(`No text size in "${className}"`);
  return sm === undefined ? `${base} px` : `${base} px, ${sm} px from sm`;
}

export const HIERARCHY = [
  {
    role: "Page title (Tier A)",
    sample: "Report a security issue",
    className: "text-3xl sm:text-4xl font-semibold tracking-tight",
  },
  {
    role: "Marketing section title",
    sample: "Run it twice, get the same answer twice",
    className: "text-2xl sm:text-3xl font-semibold tracking-tight",
  },
  {
    role: "Sub-page title (Tier B)",
    sample: "Attack surface",
    className: "text-xl sm:text-2xl font-semibold tracking-tight",
  },
  {
    role: "Panel-group heading",
    sample: "Billing overview",
    className: "text-lg font-semibold tracking-tight",
  },
  {
    role: "Panel heading",
    sample: "Verified domains",
    className: "text-base font-semibold tracking-tight",
  },
] as const;

const RADII = [
  { name: "Panel", use: "rounded-xl", className: "rounded-xl" },
  { name: "Card, dialog", use: "rounded-lg", className: "rounded-lg" },
  { name: "Control, chip", use: "rounded-md", className: "rounded-md" },
  { name: "Pill, avatar", use: "rounded-full", className: "rounded-full" },
] as const;

export function BrandType() {
  const t = useTranslations("brand.type");
  const word = usePaletteWords();
  const sizes = (className: string) => {
    const [base, sm] = typeSizeLabel(className).match(/\d+/g)!;
    return sm ? t("sizeFromSm", { base, sm }) : `${base} px`;
  };
  return (
    <KitSection id="type" tile="base" title={t("title")}>
      <div className="grid grid-cols-1 gap-12 lg:grid-cols-2 lg:gap-14">
        <div>
          <h3 className="mb-3 text-base font-semibold tracking-tight text-foreground">
            {t("wordmark")}
          </h3>
          {/* The master is navy, so it is shown on white in both themes:
              putting it on the dark page would mean recolouring it. */}
          <div className="mb-5 rounded-lg border border-border bg-white px-6 py-8">
            <KitImage
              path={SOURCE_FILES.wordmark}
              alt={APP_NAME}
              width={Math.round(WORDMARK_VIEWBOX.width)}
              height={WORDMARK_VIEWBOX.height}
              className="mx-auto h-auto w-full max-w-[24rem]"
            />
          </div>
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-6 gap-y-2 text-sm">
            <dt className="text-muted-foreground">{t("face")}</dt>
            <dd className="text-foreground">
              {t("faceValue", {
                family: WORDMARK_FACE.family,
                version: WORDMARK_FACE.version,
              })}
            </dd>
            <dt className="text-muted-foreground">{t("licence")}</dt>
            <dd className="text-foreground">{WORDMARK_FACE.license}</dd>
            <dt className="text-muted-foreground">{t("tracking")}</dt>
            <dd className="text-foreground">
              {t.rich("trackingValue", {
                value: WORDMARK_FACE.tracking,
                mono: (chunks) => <span className="font-mono">{chunks}</span>,
              })}
            </dd>
            <dt className="text-muted-foreground">{t("deliveredAs")}</dt>
            <dd className="text-foreground">{t("deliveredValue")}</dd>
          </dl>
        </div>

        <div>
          <h3 className="mb-3 text-base font-semibold tracking-tight text-foreground">
            {t("interface")}
          </h3>
          <p className="mb-6 text-sm text-muted-foreground leading-relaxed">
            {t("interfaceBody")}
          </p>
          <div className="space-y-6">
            <div>
              <p className="font-sans text-2xl tracking-tight text-foreground">
                {t("sansSample")}
              </p>
              <p className="mt-2 text-xs text-muted-foreground">
                {t("sansNote")}
              </p>
              <p className="mt-1 break-words font-mono text-xs text-muted-foreground">
                {INTERFACE_FONTS.sans}
              </p>
            </div>
            <div>
              <p className="break-words font-mono text-lg text-foreground">
                content-security-policy: default-src &apos;self&apos;
              </p>
              <p className="mt-2 text-xs text-muted-foreground">
                {t("monoNote")}
              </p>
              <p className="mt-1 break-words font-mono text-xs text-muted-foreground">
                {INTERFACE_FONTS.mono}
              </p>
            </div>
          </div>
        </div>
      </div>

      <h3 className="mt-14 mb-1 text-base font-semibold tracking-tight text-foreground">
        {t("hierarchy")}
      </h3>
      <p className="mb-4 max-w-2xl text-sm text-muted-foreground leading-relaxed">
        {t("hierarchyBody")}
      </p>
      <ul className="divide-y divide-border/50 border-y border-border/50">
        {HIERARCHY.map((level) => (
          <li
            key={level.role}
            className="grid grid-cols-1 gap-1 py-4 sm:grid-cols-[minmax(0,1fr)_17rem] sm:items-baseline sm:gap-6"
          >
            <p className={cn(level.className, "text-balance text-foreground")}>
              {word(level.sample)}
            </p>
            <p className="text-sm text-muted-foreground">
              <span className="text-foreground">{word(level.role)}</span>,{" "}
              {sizes(level.className)}
            </p>
          </li>
        ))}
      </ul>

      <h3 className="mt-14 mb-1 text-base font-semibold tracking-tight text-foreground">
        {t("shape")}
      </h3>
      <p className="mb-4 max-w-2xl text-sm text-muted-foreground leading-relaxed">
        {t("shapeBody")}
      </p>
      <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {RADII.map((rung) => (
          <li key={rung.name} className="text-sm">
            <div
              className={cn(
                "mb-2 h-14 border border-border bg-card",
                rung.className,
              )}
            />
            <span className="block font-medium text-foreground">
              {word(rung.name)}
            </span>
            <span className="text-muted-foreground">{rung.use}</span>
          </li>
        ))}
      </ul>
      <div className="mt-6 flex flex-wrap items-center gap-3">
        <Button size="lg" shape="pill" className="h-11 px-6" tabIndex={-1}>
          {t("marketingAction")}
        </Button>
        <Button variant="outline" tabIndex={-1}>
          {t("otherAction")}
        </Button>
      </div>
      <p className="mt-4 max-w-2xl text-sm text-muted-foreground leading-relaxed">
        {t("focusNote")}
      </p>
    </KitSection>
  );
}

const VOICE = [
  "fast",
  "developer",
  "privacy",
  "coverage",
  "start",
  "seriously",
] as const;

export function BrandVoice() {
  const t = useTranslations("brand.voice");
  return (
    <KitSection id="voice" tile="contrast" title={t("title")}>
      <div className="grid grid-cols-1 gap-10 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] lg:gap-14">
        <div className="space-y-3 text-muted-foreground leading-relaxed text-pretty">
          <p>{t("first")}</p>
          <p>{t("second")}</p>
        </div>
        {/* `relative` so the sr-only caption, which is absolutely
            positioned, stays inside this box instead of widening the page
            (tests/app/table-scroll-containment.test.ts). */}
        <div className="relative overflow-x-auto">
          <table className="w-full text-left text-sm">
            <caption className="sr-only">{t("caption")}</caption>
            <thead>
              <tr className="border-b border-border text-muted-foreground">
                <th scope="col" className="w-2/5 py-2 pr-4 font-medium">
                  {t("instead")}
                </th>
                <th scope="col" className="py-2 font-medium">
                  {t("write")}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {VOICE.map((row) => (
                <tr key={row}>
                  <td className="py-3 pr-4 align-top text-muted-foreground">
                    <s className="decoration-muted-foreground/60">
                      {t(`rows.${row}.instead`)}
                    </s>
                  </td>
                  <td className="py-3 align-top text-foreground">
                    {t(`rows.${row}.write`, { checks: TOTAL_CHECKS_LABEL })}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-3 text-xs text-muted-foreground">{t("note")}</p>
        </div>
      </div>
    </KitSection>
  );
}

type ExampleKey = keyof typeof en.doDont.examples;
type Example = { label: ExampleKey; surface: string; art: ReactNode };

const MARK = (className?: string) => (
  <KitImage
    path={SOURCE_FILES.mark}
    alt=""
    width={96}
    height={96}
    className={cn("h-20 w-20 sm:h-24 sm:w-24", className)}
  />
);

const DOS: Example[] = [
  { label: "asShipped", surface: "bg-white", art: MARK() },
  {
    label: "darkSurface",
    surface: "dark bg-background",
    art: MARK(),
  },
  {
    label: "lockupWhole",
    surface: "bg-white",
    art: (
      <KitImage
        path={SOURCE_FILES.lockup.horizontal["on-light"]}
        alt=""
        width={HORIZONTAL.width}
        height={HORIZONTAL.height}
        className="h-auto w-4/5"
      />
    ),
  },
];

const DONTS: Example[] = [
  {
    label: "stretch",
    surface: "bg-white",
    art: MARK("scale-x-150"),
  },
  {
    label: "recolour",
    surface: "bg-white",
    art: MARK("hue-rotate-[150deg] saturate-150"),
  },
  {
    label: "shadow",
    surface: "bg-white",
    art: MARK(
      "rounded-full ring-4 ring-amber-400 drop-shadow-[0_10px_8px_rgba(0,0,0,0.55)]",
    ),
  },
  {
    label: "busy",
    surface:
      "bg-[repeating-linear-gradient(45deg,#2563eb_0_10px,#f97316_10px_20px)]",
    art: MARK(),
  },
  {
    label: "retype",
    surface: "bg-white",
    art: (
      <span className="flex items-center gap-2">
        {MARK("h-10 w-10 sm:h-10 sm:w-10")}
        {/* aria-hidden: it is a picture of a mistake, and read aloud it
            would be the page saying the product's name out of nowhere. */}
        <span aria-hidden className="font-serif text-2xl italic text-[#0f172a]">
          VulnRadar
        </span>
      </span>
    ),
  },
];

function ExampleTile({ example, ok }: { example: Example; ok: boolean }) {
  const t = useTranslations("brand.doDont");
  return (
    <figure>
      <div
        className={cn(
          // Wider on a phone, where the tiles stack: three 4:3 tiles a
          // column wide were a screen and a half of mostly empty surface.
          "flex aspect-[16/9] items-center justify-center overflow-hidden rounded-lg border border-border sm:aspect-[4/3]",
          example.surface,
        )}
      >
        {example.art}
      </div>
      <figcaption className="mt-2 flex gap-2 text-sm text-foreground">
        <LeadingIcon
          icon={ok ? Check : X}
          className={
            ok
              ? "text-[hsl(var(--success))]"
              : "text-[hsl(var(--severity-critical))]"
          }
        />
        <span>
          <span className="font-medium">{ok ? t("do") : t("dont")}</span>{" "}
          {t(`examples.${example.label}`)}
        </span>
      </figcaption>
    </figure>
  );
}

export function BrandDoDont() {
  const t = useTranslations("brand.doDont");
  return (
    <KitSection
      id="do-dont"
      tile="base"
      title={t("title")}
      intro={<p>{t("intro")}</p>}
    >
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        {DOS.map((example) => (
          <ExampleTile key={example.label} example={example} ok />
        ))}
      </div>
      <div className="mt-8 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
        {DONTS.map((example) => (
          <ExampleTile key={example.label} example={example} ok={false} />
        ))}
      </div>
    </KitSection>
  );
}

export function BrandAccessibility() {
  const t = useTranslations("brand.accessibility");
  const disc = LOGO_PALETTE[0].hex;
  const pairs = [
    {
      wordmark: "on-light",
      on: t("white"),
      hex: "#ffffff",
    },
    {
      wordmark: "on-light",
      on: t("lightPage"),
      hex: background.light.hex,
    },
    {
      wordmark: "on-dark",
      on: t("darkPage"),
      hex: background.dark.hex,
    },
    { wordmark: "on-dark", on: t("discNavy"), hex: disc },
  ] as const;

  return (
    <KitSection id="accessibility" tile="alt" title={t("title")}>
      <div className="grid grid-cols-1 gap-12 lg:grid-cols-2 lg:gap-14">
        <div>
          <h3 className="mb-3 text-base font-semibold tracking-tight text-foreground">
            {t("altText")}
          </h3>
          <div className="space-y-5 text-sm text-muted-foreground leading-relaxed">
            <div>
              <p className="mb-2">{t("altName")}</p>
              <pre className="whitespace-pre-wrap break-words rounded-md border border-border bg-card px-3 py-2 font-mono text-xs text-foreground">
                {`<img src="vulnradar-logo-64x64.png" alt="${APP_NAME} logo">`}
              </pre>
            </div>
            <div>
              <p className="mb-2">{t("altEmpty")}</p>
              <pre className="whitespace-pre-wrap break-words rounded-md border border-border bg-card px-3 py-2 font-mono text-xs text-foreground">
                {`<img src="vulnradar-logo-32x32.png" alt=""> ${APP_NAME}`}
              </pre>
            </div>
          </div>
        </div>

        <div>
          <h3 className="mb-3 text-base font-semibold tracking-tight text-foreground">
            {t("which")}
          </h3>
          <table className="w-full border-y border-border/50 text-left text-sm">
            <thead>
              <tr className="border-b border-border/50 text-muted-foreground">
                <th scope="col" className="py-2 pr-3 font-medium">
                  {t("wordmark")}
                </th>
                <th scope="col" className="py-2 pr-3 font-medium">
                  {t("on")}
                </th>
                <th scope="col" className="py-2 text-right font-medium">
                  {t("contrast")}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/50">
              {pairs.map((pair) => (
                <tr key={`${pair.wordmark}-${pair.hex}`}>
                  <td className="py-3 pr-3 align-top">
                    <span className="block text-foreground">
                      {pair.wordmark}
                    </span>
                    <span className="font-mono text-xs text-muted-foreground">
                      {WORDMARK_COLOURS[pair.wordmark]}
                    </span>
                  </td>
                  <td className="py-3 pr-3 align-top">
                    <span className="block text-foreground">{pair.on}</span>
                    <span className="font-mono text-xs text-muted-foreground">
                      {pair.hex}
                    </span>
                  </td>
                  <td className="py-3 text-right align-top font-medium tabular-nums text-foreground">
                    {ratio(WORDMARK_COLOURS[pair.wordmark], pair.hex)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-4 text-sm text-muted-foreground leading-relaxed">
            {t("note", { ratio: ratio(disc, background.dark.hex) })}
          </p>
        </div>
      </div>
    </KitSection>
  );
}
