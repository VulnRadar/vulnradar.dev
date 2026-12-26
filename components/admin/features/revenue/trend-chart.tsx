"use client";

import { useTranslations } from "next-intl";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  XAxis,
  YAxis,
} from "recharts";
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart";
import { formatMoney, type ChartPoint } from "./revenue-format";

/**
 * The two Revenue charts. Loaded with next/dynamic from the trend panel so the
 * charting library stays out of the admin chunk until someone opens this tab.
 * The SVG carries no text, so the panel wraps it with an accessible name and a
 * data table; the chart itself is presentational.
 */
export function TrendChart({
  mode,
  currency,
  data,
}: {
  mode: "mrr" | "cash";
  currency: string;
  data: ChartPoint[];
}) {
  const t = useTranslations("adminContent.revenue");
  const mrrConfig = {
    mrr: { label: t("trend.mrr"), color: "hsl(var(--primary))" },
  } satisfies ChartConfig;
  const cashConfig = {
    paid: { label: t("trend.paid"), color: "hsl(var(--primary))" },
    refunded: { label: t("trend.refunded"), color: "hsl(var(--chart-2))" },
  } satisfies ChartConfig;
  const axes = (
    <>
      <CartesianGrid vertical={false} strokeDasharray="3 3" />
      <XAxis
        dataKey="label"
        tickLine={false}
        axisLine={false}
        tickMargin={8}
        minTickGap={24}
      />
      <YAxis
        tickLine={false}
        axisLine={false}
        width={44}
        tickCount={3}
        tickFormatter={(value: number) =>
          formatMoney(Math.round(value * 100), currency)
        }
      />
      <ChartTooltip
        cursor={false}
        content={<ChartTooltipContent indicator="line" />}
      />
    </>
  );

  if (mode === "mrr") {
    return (
      <ChartContainer
        aria-hidden="true"
        config={mrrConfig}
        className="aspect-auto h-40 w-full"
      >
        <AreaChart
          accessibilityLayer={false}
          data={data}
          margin={{ left: 0, right: 8, top: 8, bottom: 0 }}
        >
          <defs>
            <linearGradient id="revenueMrrFill" x1="0" y1="0" x2="0" y2="1">
              <stop
                offset="5%"
                stopColor="hsl(var(--primary))"
                stopOpacity={0.3}
              />
              <stop
                offset="95%"
                stopColor="hsl(var(--primary))"
                stopOpacity={0.02}
              />
            </linearGradient>
          </defs>
          {axes}
          <Area
            dataKey="mrr"
            type="monotone"
            fill="url(#revenueMrrFill)"
            stroke="hsl(var(--primary))"
            strokeWidth={2}
          />
        </AreaChart>
      </ChartContainer>
    );
  }

  return (
    <ChartContainer
      aria-hidden="true"
      config={cashConfig}
      className="aspect-auto h-40 w-full"
    >
      <BarChart
        accessibilityLayer={false}
        data={data}
        margin={{ left: 0, right: 8, top: 8, bottom: 0 }}
      >
        {axes}
        <Bar dataKey="paid" fill="hsl(var(--primary))" radius={[4, 4, 0, 0]} />
        <Bar
          dataKey="refunded"
          fill="hsl(var(--chart-2))"
          radius={[4, 4, 0, 0]}
        />
      </BarChart>
    </ChartContainer>
  );
}
