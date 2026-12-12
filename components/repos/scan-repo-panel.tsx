"use client";

import { useState } from "react";
import { Loader2, Play } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { InfoHint } from "@/components/shared/info-hint";
import type { GithubRepo } from "./types";

/**
 * The quick way to run a scan from the top of /repos: choose one of the
 * selected repositories, optionally name a branch, tag or commit, and go. It
 * calls the same scan handler the row buttons and the repo page call, so the
 * result opens in the same dialog; an empty ref means the default branch,
 * resolved on the server (owner decision D26).
 *
 * A form, so Enter in the ref field starts the scan. The select is a native
 * one: it is a list of the account's own repositories and a phone gives it a
 * better picker than any drawn one.
 */
export function ScanRepoPanel({
  repos,
  scanning,
  onScan,
}: {
  repos: GithubRepo[];
  scanning: boolean;
  onScan: (repoFullName: string, ref?: string) => void;
}) {
  const t = useTranslations("repos");
  const [chosen, setChosen] = useState("");
  const [ref, setRef] = useState("");
  // The first repository until the reader picks one, so the panel is usable
  // without a click and never submits an empty name.
  const repo = repos.some((r) => r.fullName === chosen)
    ? chosen
    : (repos[0]?.fullName ?? "");

  return (
    <section
      data-skeleton-section="scan-panel"
      className="overflow-hidden rounded-xl border border-border bg-card"
    >
      <header className="flex items-center gap-2 border-b border-border px-4 py-3 sm:px-5">
        <h2 className="text-base font-semibold tracking-tight text-foreground">
          {t("scanPanelTitle")}
        </h2>
        <InfoHint label={t("scanPanelAbout")}>
          {t("scanPanelAboutBody")}
        </InfoHint>
      </header>
      <form
        className="grid grid-cols-1 gap-3 px-4 py-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-end sm:px-5"
        onSubmit={(e) => {
          e.preventDefault();
          if (!scanning && repo) onScan(repo, ref.trim() || undefined);
        }}
      >
        <div className="flex min-w-0 flex-col gap-1.5">
          <Label htmlFor="scan-repo-name" className="text-[13px] font-medium">
            {t("scanPanelRepo")}
          </Label>
          <select
            id="scan-repo-name"
            value={repo}
            onChange={(e) => setChosen(e.target.value)}
            className="h-11 w-full min-w-0 rounded-md border border-input bg-background px-3 font-mono text-base text-foreground sm:h-10 sm:text-[13.5px] focus-visible:border-foreground/35 focus-visible:outline-hidden"
          >
            {repos.map((r) => (
              <option key={r.fullName} value={r.fullName}>
                {r.fullName}
              </option>
            ))}
          </select>
        </div>
        <div className="flex min-w-0 flex-col gap-1.5">
          <Label htmlFor="scan-repo-ref" className="text-[13px] font-medium">
            {t("scanPanelRef")}
          </Label>
          <Input
            id="scan-repo-ref"
            value={ref}
            onChange={(e) => setRef(e.target.value)}
            placeholder={t("defaultBranch")}
            maxLength={255}
            autoComplete="off"
            spellCheck={false}
          />
        </div>
        <Button
          type="submit"
          disabled={scanning || !repo}
          data-primary-action
          className="h-11 gap-2 sm:h-10"
        >
          {scanning ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          ) : (
            <Play className="h-4 w-4" aria-hidden="true" />
          )}
          {t("runScan")}
        </Button>
      </form>
    </section>
  );
}
