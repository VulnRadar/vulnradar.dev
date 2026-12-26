"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import {
  AlertTriangle,
  Check,
  Clock,
  Copy,
  DollarSign,
  MousePointerClick,
  Share2,
  UserPlus,
  UserX,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  SettingRow,
  SettingsPanel,
  SettingsSection,
} from "@/components/profile/settings-layout";
import { EmptyState } from "@/components/shared/empty-state";
import { InfoHint } from "@/components/shared/info-hint";
import { InlineAlert } from "@/components/shared/inline-alert";
import { StatStrip } from "@/components/shared/stat-strip";
import { ReferralsSkeleton } from "@/components/referrals/referrals-skeleton";
import { useConfirm } from "@/components/shared/use-confirm";
import {
  CopiedAnnouncement,
  useCopyFeedback,
} from "@/components/shared/copy-feedback";
import { JoinDialog } from "@/components/referrals/join-dialog";
import {
  formatCreditAmount,
  type ReferralData,
  type ReferralStatus,
} from "@/components/referrals/referral-status";
import { APP_NAME, API } from "@/lib/config/client-constants";
import { apiPost } from "@/lib/api/client";
import { useFormatters } from "@/lib/i18n/hooks";

/** The system share sheet exists on most phones and a few desktops. */
function canShare(): boolean {
  return (
    typeof navigator !== "undefined" && typeof navigator.share === "function"
  );
}

/** Who the section is for: say what is in the way and the one thing to do. */
function NotEligible({
  data,
  onGoToGeneral,
}: {
  data: ReferralData;
  onGoToGeneral: () => void;
}) {
  const t = useTranslations("referrals");
  const reason = data.reason ?? "program_off";
  const canVerify = reason === "unverified";
  return (
    <SettingsPanel>
      <SettingRow
        title={t("notEligible.title")}
        description={t(`notEligible.${reason}`)}
      >
        {canVerify && (
          <Button
            variant="outline"
            className="max-sm:h-11"
            onClick={onGoToGeneral}
            data-primary-action
          >
            {t("notEligible.goToGeneral")}
          </Button>
        )}
      </SettingRow>
    </SettingsPanel>
  );
}

function HowItWorks({ data }: { data: ReferralData }) {
  const t = useTranslations("referrals");
  return (
    <div className="flex flex-col gap-1.5 text-sm text-muted-foreground">
      <p>{t("howItWorks.share")}</p>
      {data.program && <p>{t("howItWorks.amounts", { ...data.program })}</p>}
    </div>
  );
}

function LinkPanel({ data }: { data: ReferralData }) {
  const t = useTranslations("referrals");
  const { copied, copy } = useCopyFeedback();
  const link = data.link ?? "";
  const code = data.code ?? "";
  const copyButton = (key: "link" | "code", text: string) => (
    <Button
      variant="outline"
      size="sm"
      className="gap-1.5 max-sm:h-11"
      data-primary-action
      onClick={() => void copy(text, key)}
    >
      {copied === key ? (
        <Check className="h-4 w-4" aria-hidden="true" />
      ) : (
        <Copy className="h-4 w-4" aria-hidden="true" />
      )}
      {copied === key
        ? t("link.copied")
        : t(key === "link" ? "link.copyLink" : "link.copyCode")}
    </Button>
  );
  return (
    <SettingsPanel>
      <SettingRow
        title={t("link.linkRow")}
        description={
          <span className="block wrap-anywhere font-mono text-[13px] text-foreground">
            {link}
          </span>
        }
      >
        {copyButton("link", link)}
        {canShare() && (
          <Button
            variant="outline"
            size="sm"
            className="gap-1.5 max-sm:h-11"
            data-primary-action
            onClick={() =>
              void navigator
                .share({
                  title: t("link.shareTitle", { app: APP_NAME }),
                  url: link,
                })
                .catch(() => undefined)
            }
          >
            <Share2 className="h-4 w-4" aria-hidden="true" />
            {t("link.share")}
          </Button>
        )}
      </SettingRow>
      <SettingRow
        title={t("link.codeRow")}
        description={
          <span className="block font-mono text-[13px] tracking-wider text-foreground">
            {code}
          </span>
        }
      >
        {copyButton("code", code)}
      </SettingRow>
      <CopiedAnnouncement
        copied={copied}
        noun={copied === "code" ? t("link.nounCode") : t("link.nounLink")}
      />
    </SettingsPanel>
  );
}

function Results({ data }: { data: ReferralData }) {
  const t = useTranslations("referrals");
  const fmt = useFormatters();
  const n = (v: number) => fmt.number(v) ?? String(v);
  const { stats } = data;
  return (
    <SettingsSection title={t("stats.title")}>
      <StatStrip
        items={[
          {
            label: t("stats.linkOpens"),
            value: n(stats.linkOpens),
            icon: MousePointerClick,
            tone: "primary",
          },
          {
            label: t("stats.signUps"),
            value: n(stats.signUps),
            icon: UserPlus,
            tone: "success",
          },
          {
            label: t("stats.paid"),
            value: n(stats.paidConversions),
            icon: DollarSign,
            tone: "success",
          },
          {
            label: t("stats.creditEarned"),
            icon: DollarSign,
            tone: "purple",
            value: formatCreditAmount(fmt, stats.earnedCents),
          },
          {
            label: t("stats.creditPending"),
            icon: Clock,
            tone: "orange",
            value: formatCreditAmount(fmt, stats.pendingCents),
          },
          {
            label: t("stats.notQualified"),
            icon: UserX,
            tone: "muted",
            value: (
              <span className="inline-flex items-center justify-end gap-1.5">
                {n(stats.notQualified)}
                <InfoHint label={t("stats.notQualifiedLabel")} size="md">
                  {t("stats.notQualifiedHint")}
                </InfoHint>
              </span>
            ),
          },
        ]}
      />
      {data.nextExpiry && (
        <InlineAlert tone="info" live="off">
          {(() => {
            const date = fmt.date(data.nextExpiry);
            if (!date) return null;
            return data.nextExpiryCents
              ? t("expiry.withAmount", {
                  amount: formatCreditAmount(fmt, data.nextExpiryCents),
                  date,
                })
              : t("expiry.noAmount", { date });
          })()}
        </InlineAlert>
      )}
    </SettingsSection>
  );
}

function LeaveRow({ reload }: { reload: () => void }) {
  const t = useTranslations("referrals");
  const { confirm, confirmDialog } = useConfirm();
  return (
    <SettingsPanel danger>
      <SettingRow title={t("leave.title")} description={t("leave.description")}>
        <Button
          variant="outline"
          data-primary-action
          className="border-destructive/40 text-destructive hover:bg-destructive/10 hover:text-destructive max-sm:h-11"
          onClick={() =>
            confirm({
              title: t("leave.confirmTitle"),
              description: t("leave.confirmBody"),
              confirmLabel: t("leave.confirmLabel"),
              danger: true,
              onConfirm: async () => {
                await apiPost(API.REFERRALS, { action: "leave" });
                reload();
              },
            })
          }
        >
          {t("leave.button")}
        </Button>
      </SettingRow>
      {confirmDialog}
    </SettingsPanel>
  );
}

/**
 * Account settings > Referrals. One of five states: loading, could not load,
 * cannot join (with the reason and what to do), not joined, joined (or left,
 * which keeps the numbers and loses the link). The program being off is the
 * parent's business: it never lists the section then.
 */
export function ReferralsSection({
  status,
  reload,
  onGoToGeneral,
}: {
  status: ReferralStatus;
  reload: () => void;
  onGoToGeneral: () => void;
}) {
  const t = useTranslations("referrals");
  const fmt = useFormatters();
  const [joining, setJoining] = useState(false);
  const dialogData = joining && status.kind === "ready" ? status.data : null;

  // The skeleton draws the section's own heading, so it stands alone.
  if (status.kind === "loading" || status.kind === "off") {
    return (
      <div data-qa="referrals-section">
        <ReferralsSkeleton />
      </div>
    );
  }

  let body: React.ReactNode;
  if (status.kind === "error") {
    body = (
      <EmptyState
        icon={AlertTriangle}
        tone="error"
        title={t("loadFailedTitle")}
        description={t("loadFailedBody")}
        action={
          <Button variant="outline" onClick={reload}>
            {t("tryAgain")}
          </Button>
        }
      />
    );
  } else {
    const data = status.data;
    const left = !data.joined && !!data.leftAt;
    if (data.joined && data.codeDisabledAt) {
      body = (
        <>
          <InlineAlert tone="warning" live="off">
            {t("codeDisabled.body", {
              date: fmt.date(data.codeDisabledAt) ?? "",
            })}
          </InlineAlert>
          <Results data={data} />
        </>
      );
    } else if (data.joined) {
      body = (
        <>
          <LinkPanel data={data} />
          <Results data={data} />
          <LeaveRow reload={reload} />
        </>
      );
    } else if (left) {
      body = (
        <>
          <InlineAlert tone="info" live="off">
            {t("left.body", { date: fmt.date(data.leftAt) ?? "" })}
          </InlineAlert>
          {data.eligible ? (
            <SettingsPanel>
              <SettingRow
                title={t("left.rejoinTitle")}
                description={t("left.rejoinBody")}
              >
                <Button
                  data-primary-action
                  className="max-sm:h-11"
                  onClick={() => setJoining(true)}
                >
                  {t("left.rejoinButton")}
                </Button>
              </SettingRow>
            </SettingsPanel>
          ) : (
            <NotEligible data={data} onGoToGeneral={onGoToGeneral} />
          )}
          <Results data={data} />
        </>
      );
    } else if (!data.eligible) {
      body = <NotEligible data={data} onGoToGeneral={onGoToGeneral} />;
    } else {
      body = (
        <SettingsPanel>
          <SettingRow
            title={t("join.rowTitle")}
            description={<HowItWorks data={data} />}
          >
            <Button
              data-primary-action
              className="max-sm:h-11"
              onClick={() => setJoining(true)}
            >
              {t("join.button")}
            </Button>
          </SettingRow>
        </SettingsPanel>
      );
    }
  }

  return (
    <div className="flex flex-col gap-8" data-qa="referrals-section">
      <SettingsSection title={t("title")} description={t("intro")}>
        {body}
      </SettingsSection>
      {dialogData && (
        <JoinDialog
          termsVersion={dialogData.termsVersion}
          onOpenChange={setJoining}
          onJoined={reload}
        />
      )}
    </div>
  );
}
