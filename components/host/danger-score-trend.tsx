"use client";

import { useEffect, useState } from "react";
import { TrendingDown, TrendingUp } from "lucide-react";
import { Area, AreaChart, CartesianGrid, XAxis, YAxis } from "recharts";
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart";
import { API } from "@/lib/config/client-constants";
import { cn } from "@/lib/ui/utils";
import {
  SkeletonBlock,
  SkeletonPanel,
  SkeletonRegion,
} from "@/components/shared/skeleton";
import { ScoreHint } from "@/components/scanner/score-hint";
import {
  computeTrendDelta,
  tierColorForScore,
  toChartData,
} from "@/components/host/danger-score-trend-utils";
import type { HostScoreTrendPoint } from "@/app/api/internal/host/[hostname]/trend/route";

interface DangerScoreTrendProps {
  hostname: string;
  /**
   * Trend points the caller already fetched. `undefined` means "fetch them
   * yourself" (the standalone behaviour); an array, including an empty one,
   * means the caller's request succeeded; `null` means it failed.
   *
   * This exists because the only consumer, app/host/[hostname]/page.tsx,
   * mounts this component inside its own result gate, so the trend request
   * could not start until the host report had already resolved: two
   * serialized round trips for two endpoints that share nothing but the
   * hostname. The page now issues both with Promise.all and hands the result
   * down.
   */
  points?: HostScoreTrendPoint[] | null;
  /**
   * "mine" charts the signed-in owner's own scans of the host, private ones
   * included, instead of the public series. The history list uses it.
   */
  scope?: "mine";
}

const chartConfig = {
  dangerScore: {
    label: "Risk score",
    color: "hsl(var(--primary))",
  },
} satisfies ChartConfig;

/**
 * Risk-score history for a host, across up to the last 30 public/completed
 * scans of it (GET /api/v3/host/[hostname]/trend).
 *
 * Loading, failed and "not enough data" used to collapse into one silent
 * `return null`, so a broken endpoint was indistinguishable from a host with
 * a clean history: on a security product, "no chart" reads as "nothing to
 * see here", which is the wrong answer when the truth is "we could not ask".
 * Each of the three now has its own rendering, and the loading one reserves
 * the chart's height so the page does not jump when the data lands.
 */
export function DangerScoreTrend({
  hostname,
  points: suppliedPoints,
  scope,
}: DangerScoreTrendProps) {
  const noun = scope === "mine" ? "scans of yours" : "public scans";
  const controlled = suppliedPoints !== undefined;
  const [fetchedPoints, setFetchedPoints] = useState<
    HostScoreTrendPoint[] | null
  >(null);
  const [fetchFailed, setFetchFailed] = useState(false);

  useEffect(() => {
    if (controlled) return;
    let cancelled = false;
    async function load() {
      try {
        const res = await fetch(API.HOST_TREND(hostname, scope));
        if (!res.ok) {
          if (!cancelled) setFetchFailed(true);
          return;
        }
        const body: { points?: HostScoreTrendPoint[] } = await res.json();
        if (!cancelled) setFetchedPoints(body.points ?? []);
      } catch {
        if (!cancelled) setFetchFailed(true);
      }
    }
    load();
    return () => {
      cancelled = true;
    };
  }, [hostname, controlled, scope]);

  const points = controlled ? suppliedPoints : fetchedPoints;
  const failed = controlled ? suppliedPoints === null : fetchFailed;

  if (failed && !points) {
    return (
      <div className="flex flex-col gap-2 border-t border-border/50 pt-5">
        <h2 className="text-base font-semibold tracking-tight text-foreground">
          Risk score over time
        </h2>
        <p className="text-sm leading-relaxed text-muted-foreground">
          The score history for this host could not be loaded. That is a problem
          on our side, not an empty history: reload the page to try again.
        </p>
      </div>
    );
  }

  // Still loading: a picture of the loaded chart, section for section (the
  // header line and the chart panel), so the report does not shift when the
  // line appears. Its heights are the real ones: a 24px heading line, a 16px
  // count line, and the chart's h-36 (h-40 from sm) inside the panel's padding.
  if (!points) {
    return (
      <div className="flex flex-col gap-3 border-t border-border/50 pt-5">
        <SkeletonRegion label="Loading risk score history">
          <div className="flex flex-col gap-3">
            <div
              data-skeleton-section="header"
              className="flex flex-wrap items-baseline justify-between gap-2"
            >
              <SkeletonBlock width={160} height={24} />
              <SkeletonBlock width={128} height={16} />
            </div>
            <div data-skeleton-section="chart">
              <SkeletonPanel>
                <SkeletonBlock className="h-36 w-full sm:h-40" />
              </SkeletonPanel>
            </div>
          </div>
        </SkeletonRegion>
      </div>
    );
  }

  // Known host, but not enough scans to draw a line yet. Say so plainly
  // instead of rendering nothing, which reads as the chart being broken.
  if (points.length < 2) {
    return (
      <div className="flex flex-col gap-2 border-t border-border/50 pt-5">
        <h2 className="text-base font-semibold tracking-tight text-foreground">
          Risk score over time
        </h2>
        <p className="text-sm leading-relaxed text-muted-foreground">
          {points.length === 1
            ? `Only one ${scope === "mine" ? "scan of yours" : "public scan"} of this host on record so far.`
            : `No ${noun} of this host on record yet.`}{" "}
          {scope === "mine"
            ? "Scan it again to start charting how its risk score changes over time."
            : "Scan it again and keep the result public to start charting how its risk score changes over time."}
        </p>
      </div>
    );
  }

  const latest = points[points.length - 1];
  const delta = computeTrendDelta(points);
  const strokeColor = tierColorForScore(latest.dangerScore);
  const data = toChartData(points);

  return (
    <div className="flex flex-col gap-3 border-t border-border/50 pt-5">
      <div
        data-skeleton-section="header"
        className="flex flex-wrap items-baseline justify-between gap-2"
      >
        <div className="flex items-center gap-1.5">
          <h2 className="text-base font-semibold tracking-tight text-foreground">
            Risk score over time
          </h2>
          <ScoreHint hint="dangerTrend" />
        </div>
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          {points.length} {noun} on record
          {delta && delta.direction !== "flat" && (
            <span
              className={cn(
                "inline-flex items-center gap-0.5 font-medium",
                delta.direction === "up"
                  ? "text-[hsl(var(--severity-critical))]"
                  : "text-[hsl(var(--success))]",
              )}
            >
              {delta.direction === "up" ? (
                <TrendingUp aria-hidden className="h-3 w-3" />
              ) : (
                <TrendingDown aria-hidden className="h-3 w-3" />
              )}
              {delta.value > 0 ? "+" : ""}
              {delta.value} since the oldest scan shown
            </span>
          )}
        </p>
      </div>

      <div
        data-skeleton-section="chart"
        className="rounded-xl border border-border bg-card p-4 sm:p-5"
      >
        {/* The SVG recharts draws carries no text, so without this the whole
            series is unreadable to a screen reader and unreachable from the
            keyboard: the tooltip is the only way to read a value and it is
            mouse-only. The table below is the text alternative; the chart
            itself is then marked presentational so the same numbers are not
            announced twice.

            The div carries sr-only, not the table: a table ignores width: 1px
            and overflow: hidden, so an sr-only table stayed about 470px wide
            and widened the layout viewport on a phone. */}
        <div className="sr-only">
          <table>
            <caption>
              Risk score for each of the last {data.length} {noun}, on a scale
              of 0 to 10
            </caption>
            <thead>
              <tr>
                <th scope="col">Scan date</th>
                <th scope="col">Risk score</th>
              </tr>
            </thead>
            <tbody>
              {data.map((point) => (
                <tr key={point.date}>
                  <th scope="row">{point.date}</th>
                  <td>{point.dangerScore}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <ChartContainer
          aria-hidden="true"
          config={chartConfig}
          className="aspect-auto h-36 w-full sm:h-40"
        >
          <AreaChart
            data={data}
            margin={{ left: -20, right: 8, top: 8, bottom: 0 }}
          >
            <defs>
              <linearGradient id="dangerScoreFill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor={strokeColor} stopOpacity={0.3} />
                <stop offset="95%" stopColor={strokeColor} stopOpacity={0.02} />
              </linearGradient>
            </defs>
            <CartesianGrid vertical={false} strokeDasharray="3 3" />
            <XAxis
              dataKey="date"
              tickLine={false}
              axisLine={false}
              tickMargin={8}
              minTickGap={24}
            />
            <YAxis
              domain={[0, 10]}
              tickCount={3}
              tickLine={false}
              axisLine={false}
              width={24}
            />
            <ChartTooltip
              cursor={false}
              content={<ChartTooltipContent indicator="line" />}
            />
            <Area
              dataKey="dangerScore"
              type="monotone"
              fill="url(#dangerScoreFill)"
              stroke={strokeColor}
              strokeWidth={2}
            />
          </AreaChart>
        </ChartContainer>
      </div>
    </div>
  );
}
