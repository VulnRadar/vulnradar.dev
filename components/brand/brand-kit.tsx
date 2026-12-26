import type { ReactNode } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { APP_NAME, ROUTES } from "@/lib/config/client-constants";
import {
  BRAND_KIT_ZIP,
  CLEAR_SPACE,
  LOCKUP_MIN_WIDTH_PX,
  LOCKUP_SLOTS,
  LOCKUP_VARIANTS,
  LOGO_SIZES,
  MARK_DISC_DIAMETER,
  MARK_GRID,
  MARK_MIN_PX,
  PROFILE_NAVY_SCALE,
  PROFILE_NAVY_SIZES,
  PROFILE_SIZES,
  README_FILE,
  SOURCE_FILES,
  USE_TERMS,
  brandKitFiles,
  fitLockup,
  lockupBox,
  lockupFile,
  logoFile,
  profileFile,
  sourceLockupSize,
  type LockupVariant,
} from "@/lib/brand/kit";
import {
  BRAND_KIT_FILE_BYTES,
  BRAND_KIT_ZIP_BYTES,
} from "@/lib/brand/kit.generated";
import { fromEnglish } from "@/lib/i18n/from-english";
import en from "@/lib/i18n/messages/en/brand.json";
import { focus } from "@/lib/ui/animations";
import { formatBytes } from "@/lib/ui/format-bytes";
import { cn } from "@/lib/ui/utils";
import {
  BrandAccessibility,
  BrandColour,
  BrandDoDont,
  BrandType,
  BrandVoice,
} from "./brand-guidelines";
import {
  DownloadChip,
  KitImage,
  KitSection,
  kitFileName,
  kitHref,
} from "./kit-assets";
import { LockupDownloads, type LockupSlotView } from "./lockup-downloads";

const sizeOf = (path: string) => formatBytes(BRAND_KIT_FILE_BYTES[path]);
const FILE_COUNT = brandKitFiles().length;
const STACKED = LOCKUP_SLOTS.filter(
  ([w, h]) => fitLockup(w, h).layout === "stacked",
).map(([w, h]) => `${w} × ${h}`);

/** The disc's own inset inside the mark's square, in disc diameters. */
const INSET = (MARK_GRID - MARK_DISC_DIAMETER) / 2 / MARK_DISC_DIAMETER;
const SQUARE = MARK_GRID / MARK_DISC_DIAMETER;
const WORDMARK_SHARE = Math.round(
  lockupBox("horizontal").wordmark.height * 100,
);
/** X at the size the site header draws the mark, 24px square. */
const HEADER_X = ((24 * MARK_DISC_DIAMETER) / MARK_GRID) * CLEAR_SPACE;
const HORIZONTAL = sourceLockupSize("horizontal");
const ZIP_SIZE = formatBytes(BRAND_KIT_ZIP_BYTES);

/**
 * The accent for lines and labels in the diagrams. --primary is a fill
 * colour and measures under 2:1 on the light page; --primary-text is the
 * same blue pitched for text and lines, and the tiles re-point it.
 */
const accentStroke = "stroke-[hsl(var(--primary-text))]";
const accentFill = "fill-[hsl(var(--primary-text))]";

const inlineLink = cn(
  "rounded-sm py-1.5 text-primary underline underline-offset-4 decoration-primary/40 hover:decoration-primary",
  focus.ring,
);

/**
 * /brand. Every number on it is read from lib/brand/kit.ts (what the files
 * were drawn with) or lib/brand/kit.generated.ts (what they weigh), so the
 * page cannot describe a kit other than the one on disk.
 */
export function BrandKit() {
  return (
    <>
      <Hero />
      <TheLogo />
      <ClearSpace />
      <MarkDownloads />
      <LockupSection />
      <ProfilePictures />
      <BrandColour />
      <BrandType />
      <BrandVoice />
      <BrandDoDont />
      <BrandAccessibility />
      <Questions />
    </>
  );
}

function Hero() {
  const t = useTranslations("brand.hero");
  const word = fromEnglish(en.data, useTranslations("brand.data"));
  return (
    <section aria-labelledby="brand-title" className="tile-base">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-16 sm:py-24">
        <div className="grid grid-cols-1 items-center gap-12 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)] lg:gap-16">
          <div>
            <h1
              id="brand-title"
              className="text-3xl sm:text-4xl font-semibold tracking-tight mb-5 text-balance"
            >
              {t("title", { app: APP_NAME })}
            </h1>
            <p className="mb-8 max-w-xl text-base text-muted-foreground leading-relaxed text-pretty sm:text-lg">
              {t("intro", {
                sizes: LOGO_SIZES.length,
                slots: LOCKUP_SLOTS.length,
                terms: word(USE_TERMS),
              })}
            </p>
            <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
              <Button
                asChild
                size="lg"
                shape="pill"
                className="h-11 px-6 gap-2"
              >
                <a
                  href={kitHref(BRAND_KIT_ZIP)}
                  download={BRAND_KIT_ZIP}
                  className={cn("h-11", focus.ring)}
                >
                  <Download className="h-4 w-4" aria-hidden />
                  {t("downloadAll")}
                  <span className="sr-only">, ZIP, {ZIP_SIZE}</span>
                </a>
              </Button>
              <p className="text-sm text-muted-foreground">
                {t.rich("zip", {
                  size: ZIP_SIZE,
                  count: FILE_COUNT,
                  readme: (chunks) => (
                    <a
                      href={kitHref(README_FILE)}
                      className={inlineLink}
                      download={kitFileName(README_FILE)}
                    >
                      {chunks}
                    </a>
                  ),
                })}
              </p>
            </div>
          </div>
          <ConstructionDrawing />
        </div>
      </div>
    </section>
  );
}

/**
 * The mark on the grid it is drawn on, with the two numbers that define it.
 * favicon.svg is the image; the grid, the dashed disc and the dimensions are
 * drawn over it from MARK_GRID and MARK_DISC_DIAMETER.
 */
function ConstructionDrawing() {
  const t = useTranslations("brand.drawing");
  const lines = Array.from({ length: MARK_GRID + 1 }, (_, i) => i);
  const inset = (MARK_GRID - MARK_DISC_DIAMETER) / 2;
  const c = MARK_GRID / 2;
  return (
    <figure className="mx-auto w-full max-w-[16rem] sm:max-w-[22rem]">
      <svg
        role="img"
        aria-labelledby="construction-title"
        viewBox={`-1 -3.6 ${MARK_GRID + 2} ${MARK_GRID + 7.4}`}
        width={352}
        height={420}
        className="h-auto w-full overflow-visible"
      >
        <title id="construction-title">
          {t("title", {
            app: APP_NAME,
            grid: MARK_GRID,
            disc: MARK_DISC_DIAMETER,
          })}
        </title>
        <image
          href={kitHref(SOURCE_FILES.mark)}
          x={0}
          y={0}
          width={MARK_GRID}
          height={MARK_GRID}
        />
        <g className="stroke-primary/25" strokeWidth={1}>
          {lines.map((i) => (
            <g key={i}>
              <line
                x1={i}
                y1={0}
                x2={i}
                y2={MARK_GRID}
                vectorEffect="non-scaling-stroke"
              />
              <line
                x1={0}
                y1={i}
                x2={MARK_GRID}
                y2={i}
                vectorEffect="non-scaling-stroke"
              />
            </g>
          ))}
        </g>
        <circle
          cx={c}
          cy={c}
          r={MARK_DISC_DIAMETER / 2}
          fill="none"
          className={accentStroke}
          strokeWidth={1.5}
          strokeDasharray="5 4"
          vectorEffect="non-scaling-stroke"
        />
        <g
          className="stroke-muted-foreground"
          strokeWidth={1}
          vectorEffect="non-scaling-stroke"
        >
          <line
            x1={0}
            y1={-1.5}
            x2={MARK_GRID}
            y2={-1.5}
            vectorEffect="non-scaling-stroke"
          />
          <line
            x1={0}
            y1={-2.1}
            x2={0}
            y2={-0.9}
            vectorEffect="non-scaling-stroke"
          />
          <line
            x1={MARK_GRID}
            y1={-2.1}
            x2={MARK_GRID}
            y2={-0.9}
            vectorEffect="non-scaling-stroke"
          />
          <line
            x1={inset}
            y1={MARK_GRID + 1.5}
            x2={MARK_GRID - inset}
            y2={MARK_GRID + 1.5}
            vectorEffect="non-scaling-stroke"
          />
          <line
            x1={inset}
            y1={MARK_GRID + 0.9}
            x2={inset}
            y2={MARK_GRID + 2.1}
            vectorEffect="non-scaling-stroke"
          />
          <line
            x1={MARK_GRID - inset}
            y1={MARK_GRID + 0.9}
            x2={MARK_GRID - inset}
            y2={MARK_GRID + 2.1}
            vectorEffect="non-scaling-stroke"
          />
        </g>
        <g
          className="fill-muted-foreground font-mono"
          fontSize={1.15}
          textAnchor="middle"
        >
          <text x={c} y={-2.3}>
            {MARK_GRID}
          </text>
          <text x={c} y={MARK_GRID + 3.3}>
            {MARK_DISC_DIAMETER}
          </text>
        </g>
      </svg>
      <figcaption className="mt-2 text-sm text-muted-foreground text-pretty">
        {t("caption", { grid: MARK_GRID, disc: MARK_DISC_DIAMETER })}
      </figcaption>
    </figure>
  );
}

function TheLogo() {
  const t = useTranslations("brand.logo");
  return (
    <section
      id="logo"
      aria-labelledby="logo-title"
      className="tile-alt scroll-mt-20"
    >
      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-16 sm:py-20">
        <div className="grid grid-cols-1 gap-10 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] lg:gap-14">
          <div>
            <h2
              id="logo-title"
              className="text-2xl sm:text-3xl font-semibold tracking-tight mb-4 text-balance"
            >
              {t("title")}
            </h2>
            <p className="mb-6 text-muted-foreground leading-relaxed text-pretty">
              {t("intro", { share: WORDMARK_SHARE })}
            </p>
            <dl className="space-y-4 text-sm leading-relaxed">
              <div>
                <dt className="font-medium text-foreground">
                  {t("markAlone")}
                </dt>
                <dd className="text-muted-foreground">
                  {t("markAloneBody", { px: LOCKUP_MIN_WIDTH_PX })}
                </dd>
              </div>
              <div>
                <dt className="font-medium text-foreground">{t("lockup")}</dt>
                <dd className="text-muted-foreground">{t("lockupBody")}</dd>
              </div>
              <div>
                <dt className="font-medium text-foreground">{t("parts")}</dt>
                <dd className="text-muted-foreground">
                  {t.rich("partsBody", {
                    link: (chunks) => (
                      <a href="#accessibility" className={inlineLink}>
                        {chunks}
                      </a>
                    ),
                  })}
                </dd>
              </div>
            </dl>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {(["on-light", "on-dark"] as const).map((variant) => (
              <figure key={variant}>
                <div
                  className={cn(
                    "flex aspect-[4/3] flex-col justify-between rounded-lg border border-border p-6",
                    variant === "on-dark" ? "dark bg-background" : "bg-white",
                  )}
                >
                  <KitImage
                    path={SOURCE_FILES.mark}
                    alt={t("markAlt", { app: APP_NAME })}
                    width={64}
                    height={64}
                    className="h-16 w-16"
                  />
                  <KitImage
                    path={SOURCE_FILES.lockup.horizontal[variant]}
                    alt={t("logoAlt", { app: APP_NAME })}
                    width={HORIZONTAL.width}
                    height={HORIZONTAL.height}
                    className="h-auto w-full"
                  />
                </div>
                <figcaption className="mt-2 text-sm text-muted-foreground">
                  {variant === "on-light" ? t("onLight") : t("onDark")}
                </figcaption>
              </figure>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}

/**
 * Clear space, drawn from the numbers rather than shown as a picture of
 * itself. Units are disc diameters (D), so X is CLEAR_SPACE wherever it
 * appears; the image sits exactly in the inner box because its square is
 * offset by the disc's one-unit inset.
 */
function ClearSpaceDiagram({ kind }: { kind: "mark" | "lockup" }) {
  const t = useTranslations("brand.clearSpace");
  const box =
    kind === "mark" ? { width: 1, height: 1 } : lockupBox("horizontal");
  const x = CLEAR_SPACE;
  const w = box.width + 2 * x;
  const h = box.height + 2 * x;
  const corners = [
    [0, 0],
    [box.width + x, 0],
    [0, box.height + x],
    [box.width + x, box.height + x],
  ];
  const label = kind === "mark" ? t("markLabel") : t("lockupLabel");
  return (
    <svg
      role="img"
      aria-label={label}
      viewBox={`0 0 ${w} ${h}`}
      width={Math.round(w * 160)}
      height={Math.round(h * 160)}
      className="h-auto w-full"
    >
      <rect
        width={w}
        height={h}
        className={cn("fill-primary/5", accentStroke)}
        strokeDasharray="4 3"
        vectorEffect="non-scaling-stroke"
      />
      {corners.map(([cx, cy]) => (
        <rect
          key={`${cx}-${cy}`}
          x={cx}
          y={cy}
          width={x}
          height={x}
          className="fill-primary/20"
        />
      ))}
      <rect
        x={x}
        y={x}
        width={box.width}
        height={box.height}
        fill="none"
        className={accentStroke}
        vectorEffect="non-scaling-stroke"
      />
      <text
        x={x / 2}
        y={x / 2}
        fontSize={x * 0.55}
        textAnchor="middle"
        dominantBaseline="central"
        className={cn(accentFill, "font-mono font-semibold")}
      >
        X
      </text>
      {kind === "mark" ? (
        <image
          href={kitHref(SOURCE_FILES.mark)}
          x={x - INSET}
          y={x - INSET}
          width={SQUARE}
          height={SQUARE}
        />
      ) : (
        LOCKUP_VARIANTS.map((variant) => (
          <image
            key={variant}
            href={kitHref(SOURCE_FILES.lockup.horizontal[variant])}
            x={x}
            y={x}
            width={box.width}
            height={box.height}
            className={
              variant === "on-light" ? "dark:hidden" : "hidden dark:inline"
            }
          />
        ))
      )}
    </svg>
  );
}

function ClearSpace() {
  const t = useTranslations("brand.clearSpace");
  return (
    <KitSection
      id="clear-space"
      tile="base"
      title={t("title")}
      intro={<p>{t("intro", { percent: CLEAR_SPACE * 100 })}</p>}
    >
      <div className="mb-10 grid grid-cols-1 items-end gap-8 sm:grid-cols-[minmax(0,1fr)_minmax(0,3fr)]">
        <div className="max-w-[12rem]">
          <ClearSpaceDiagram kind="mark" />
        </div>
        <ClearSpaceDiagram kind="lockup" />
      </div>

      <dl className="grid grid-cols-1 divide-y divide-border/50 border-y border-border/50 sm:grid-cols-3 sm:divide-x sm:divide-y-0">
        <div className="py-5 sm:px-6 sm:first:pl-0">
          <dt className="text-sm text-muted-foreground">{t("markMin")}</dt>
          <dd className="flex items-center gap-4 text-lg font-semibold tabular-nums text-foreground">
            <KitImage
              path={logoFile(MARK_MIN_PX)}
              alt=""
              width={MARK_MIN_PX}
              height={MARK_MIN_PX}
              className="h-4 w-4 shrink-0"
            />
            {MARK_MIN_PX} px
          </dd>
        </div>
        <div className="py-5 sm:px-6">
          <dt className="text-sm text-muted-foreground">{t("lockupMin")}</dt>
          <dd className="flex flex-wrap items-center gap-x-4 gap-y-2 text-lg font-semibold tabular-nums text-foreground">
            <KitImage
              path={SOURCE_FILES.lockup.horizontal["on-light"]}
              alt=""
              width={LOCKUP_MIN_WIDTH_PX}
              height={Math.round(
                LOCKUP_MIN_WIDTH_PX / lockupBox("horizontal").width,
              )}
              className="shrink-0 dark:hidden"
            />
            <KitImage
              path={SOURCE_FILES.lockup.horizontal["on-dark"]}
              alt=""
              width={LOCKUP_MIN_WIDTH_PX}
              height={Math.round(
                LOCKUP_MIN_WIDTH_PX / lockupBox("horizontal").width,
              )}
              className="hidden shrink-0 dark:block"
            />
            {t("pxWide", { px: LOCKUP_MIN_WIDTH_PX })}
          </dd>
        </div>
        <div className="py-5 sm:px-6">
          <dt className="text-sm text-muted-foreground">{t("atHeader")}</dt>
          <dd className="text-lg font-semibold tabular-nums text-foreground">
            {t("px", { px: HEADER_X })}
          </dd>
        </div>
      </dl>
      <p className="mt-4 max-w-2xl text-sm text-muted-foreground leading-relaxed">
        {t("minNote", { lockup: LOCKUP_MIN_WIDTH_PX, mark: MARK_MIN_PX })}
      </p>
    </KitSection>
  );
}

function MarkDownloads() {
  const t = useTranslations("brand.marks");
  return (
    <KitSection
      id="download-mark"
      tile="contrast"
      title={t("title")}
      intro={<p>{t("intro")}</p>}
    >
      <ul
        aria-label={t("list")}
        className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7"
      >
        {[...LOGO_SIZES].reverse().map((size) => (
          <li key={size}>
            <DownloadChip
              path={logoFile(size)}
              label={`${size} × ${size}`}
              detail={`PNG, ${sizeOf(logoFile(size))}`}
              context={t("context")}
            />
          </li>
        ))}
        <li>
          <DownloadChip
            path={SOURCE_FILES.mark}
            label={t("anySize")}
            detail={`SVG, ${sizeOf(SOURCE_FILES.mark)}`}
            context={t("context")}
          />
        </li>
      </ul>
    </KitSection>
  );
}

function LockupSection() {
  const t = useTranslations("brand.lockups");
  const slots: LockupSlotView[] = LOCKUP_SLOTS.map(([width, height]) => ({
    width,
    height,
    layout: fitLockup(width, height).layout,
    files: Object.fromEntries(
      LOCKUP_VARIANTS.map((variant) => {
        const path = lockupFile(variant, width, height);
        return [variant, { path, size: sizeOf(path) }];
      }),
    ) as Record<LockupVariant, { path: string; size: string }>,
  }));
  const sources = [
    [t("sources.mark"), SOURCE_FILES.mark],
    [t("sources.wordmark"), SOURCE_FILES.wordmark],
    [t("sources.lockupDark"), SOURCE_FILES.lockup.horizontal["on-dark"]],
    [t("sources.lockupLight"), SOURCE_FILES.lockup.horizontal["on-light"]],
    [t("sources.stackedDark"), SOURCE_FILES.lockup.stacked["on-dark"]],
    [t("sources.stackedLight"), SOURCE_FILES.lockup.stacked["on-light"]],
  ] as const;

  return (
    <KitSection
      id="download-lockup"
      tile="contrast"
      title={t("title")}
      className="pt-4 sm:pt-6"
      intro={<p>{t("intro", { slots: STACKED.join(t("and")) })}</p>}
    >
      <LockupDownloads slots={slots} />

      <h3 className="mt-12 mb-3 text-base font-semibold tracking-tight text-foreground">
        {t("vector")}
      </h3>
      <p className="mb-4 max-w-2xl text-sm text-muted-foreground leading-relaxed">
        {t("vectorBody")}
      </p>
      <ul
        aria-label={t("sourceList")}
        className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6"
      >
        {sources.map(([label, path]) => (
          <li key={path}>
            <DownloadChip
              path={path}
              label={label}
              detail={`SVG, ${sizeOf(path)}`}
            />
          </li>
        ))}
      </ul>
    </KitSection>
  );
}

function ProfilePictures() {
  const t = useTranslations("brand.profile");
  const largest = PROFILE_SIZES[PROFILE_SIZES.length - 1];
  return (
    <KitSection id="profile" tile="base" title={t("title")}>
      <div className="grid grid-cols-1 gap-10 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] lg:gap-14">
        <div className="flex flex-wrap items-end gap-6 self-start">
          <figure>
            <KitImage
              path={profileFile(largest)}
              alt={t("alt", { app: APP_NAME })}
              width={128}
              height={128}
              className="h-28 w-28 rounded-full sm:h-32 sm:w-32"
            />
            <figcaption className="mt-2 text-sm text-muted-foreground">
              {t("transparent")}
            </figcaption>
          </figure>
          <figure>
            <KitImage
              path={profileFile(PROFILE_NAVY_SIZES[0], true)}
              alt={t("altNavy", { app: APP_NAME })}
              width={128}
              height={128}
              className="h-28 w-28 rounded-lg sm:h-32 sm:w-32"
            />
            <figcaption className="mt-2 text-sm text-muted-foreground">
              {t("navyCaption")}
            </figcaption>
          </figure>
        </div>

        <div>
          <div className="mb-6 space-y-3 text-muted-foreground leading-relaxed text-pretty">
            <p>{t("first")}</p>
            <p>{t("second", { percent: PROFILE_NAVY_SCALE * 100 })}</p>
          </div>
          <ul
            aria-label={t("title")}
            className="grid grid-cols-2 gap-2 sm:grid-cols-4"
          >
            {[...PROFILE_SIZES].reverse().map((size) => (
              <li key={size}>
                <DownloadChip
                  path={profileFile(size)}
                  label={`${size} × ${size}`}
                  detail={t("transparentDetail", {
                    size: sizeOf(profileFile(size)),
                  })}
                  context={t("context")}
                />
              </li>
            ))}
            {[...PROFILE_NAVY_SIZES].reverse().map((size) => (
              <li key={`${size}-navy`}>
                <DownloadChip
                  path={profileFile(size, true)}
                  label={`${size} × ${size}`}
                  detail={t("navyDetail", {
                    size: sizeOf(profileFile(size, true)),
                  })}
                  context={t("contextNavy")}
                />
              </li>
            ))}
          </ul>
        </div>
      </div>
    </KitSection>
  );
}

function Questions() {
  const t = useTranslations("brand.questions");
  return (
    <section aria-label={t("label")} className="tile-base">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-10">
        <p className="text-muted-foreground">
          {t.rich("body", {
            link: (chunks: ReactNode) => (
              <Link href={ROUTES.CONTACT} className={inlineLink}>
                {chunks}
              </Link>
            ),
          })}
        </p>
      </div>
    </section>
  );
}
