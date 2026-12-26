"use client";

import React, {
  useState,
  useEffect,
  useMemo,
  useCallback,
  useRef,
} from "react";
import { useTranslations } from "next-intl";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import {
  Settings,
  AlertTriangle,
  RefreshCw,
  Loader2,
  Trash2,
  Download,
  Upload,
} from "lucide-react";
import {
  SaveConfirmationModal,
  type ChangeItem,
} from "@/components/shared/save-confirmation-modal";
import { ListSearchInput } from "@/components/shared/list-filter-bar";
import { InlineAlert } from "@/components/shared/inline-alert";
import { InfoHint } from "@/components/shared/info-hint";
import type { AiModelChoices } from "@/lib/ai/instance-model";
import { downloadBlob } from "@/lib/ui/download";
import { API, APP_SLUG } from "@/lib/config/client-constants";
import {
  SkeletonRegion,
  AdminPanelHeader,
  StatusPill,
  useUnsavedChangesWarning,
  AdminMobileToc,
  AdminMobileTocTrigger,
  type AdminTocItem,
} from "@/components/admin/shared";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { FloatingSaveBar } from "@/components/shared/floating-save-bar";
import { cn } from "@/lib/ui/utils";
import {
  SETTINGS_REGISTRY,
  isSecretSetting,
  isWritableSetting,
  type SettingKey,
} from "@/lib/config/registry";
import {
  SETTINGS_TABS,
  FIELDS_BY_GROUP,
  formatFieldValue,
  isCustomized,
  isDestructiveToggle,
  effectiveValueFor,
  buildSettingBlocks,
  blockKeys,
  settingMatchesQuery,
  type FieldValue,
  type SettingBlock,
} from "./settings-registry-utils";
import { useSettingDef } from "./use-setting-words";
import {
  SettingField,
  type SettingFieldState,
  type SettingResetHandler,
} from "./settings-field";
import { SettingRateLimitRow, SettingsPlanMatrix } from "./settings-blocks";

type EffectiveMap = Partial<Record<SettingKey, FieldValue>>;
type ChangesMap = Partial<Record<SettingKey, FieldValue>>;

/** Each tab's layout, derived once: the registry does not change at runtime. */
const BLOCKS_BY_TAB: Record<string, SettingBlock[]> = Object.fromEntries(
  SETTINGS_TABS.map((tab) => [
    tab,
    buildSettingBlocks((FIELDS_BY_GROUP[tab] ?? []).map(([key]) => key)),
  ]),
);

const TOTAL_SETTINGS = Object.keys(SETTINGS_REGISTRY).length;

/**
 * For a cleanup count added to CleanupStats (lib/database/cleanup.ts) with no
 * `cleanupStats` message yet: "old webhook deliveries", not the identifier.
 */
function deCamel(key: string): string {
  return key
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/_/g, " ")
    .toLowerCase();
}

async function callFeaturesApi(
  body: Record<string, unknown>,
): Promise<{ ok: boolean; data: Record<string, unknown> }> {
  const res = await fetch(`${API.ADMIN}/features`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, data };
}

/**
 * Write each setting with its own request and report which went through.
 *
 * Never throws. A dropped connection on one key used to escape the save loop,
 * which skipped the `setSaving(false)` after it, so Save and Discard stayed
 * disabled until a reload, and the keys that had already saved were never
 * marked as saved, which invited saving the same values a second time.
 */
export async function saveSettingsOneByOne(
  entries: [SettingKey, FieldValue][],
  call: (
    body: Record<string, unknown>,
  ) => Promise<{ ok: boolean; data: Record<string, unknown> }>,
  verb: "save" | "import",
  t: (key: string, values: { key: string }) => string,
): Promise<{
  saved: SettingKey[];
  /** The saved keys left with no row, because the value was the default. */
  unstored: SettingKey[];
  failures: string[];
}> {
  const saved: SettingKey[] = [];
  const unstored: SettingKey[] = [];
  const failures: string[] = [];
  const [failed, unreachable] =
    verb === "save"
      ? ["saveFailed", "saveUnreachable"]
      : ["importFailed", "importUnreachable"];
  for (const [key, value] of entries) {
    try {
      const { ok, data } = await call({
        section: "system_settings",
        action: "set",
        key,
        value,
      });
      if (ok) {
        saved.push(key);
        if (data.stored === false) unstored.push(key);
      } else failures.push((data.error as string) || t(failed, { key }));
    } catch {
      failures.push(t(unreachable, { key }));
    }
  }
  return { saved, unstored, failures };
}

/** The keys with a saved row once a save or an import has gone through. */
function storedAfterSave(
  prev: Set<SettingKey>,
  outcome: { saved: SettingKey[]; unstored: SettingKey[] },
): Set<SettingKey> {
  const next = new Set([...prev, ...outcome.saved]);
  for (const key of outcome.unstored) next.delete(key);
  return next;
}

/** `placeholder` is the admin skeleton: the same editor, never fetching. */
export function SystemSettingsManager({
  placeholder = false,
}: {
  placeholder?: boolean;
} = {}) {
  const t = useTranslations("adminSystem.settings");
  const settingDef = useSettingDef();
  const tc = useTranslations("adminShell.common");
  // A group added to the registry shows under its own name until it has a message.
  const tabLabel = (tab: string) =>
    t.has(`tabs.${tab}`) ? t(`tabs.${tab}`) : tab;
  const [activeTab, setActiveTab] = useState<string>(SETTINGS_TABS[0] ?? "");
  // True until the first read: false drew shipped defaults for a frame.
  const [loading, setLoading] = useState(true);
  const [effective, setEffective] = useState<EffectiveMap>({});
  const [overridden, setOverridden] = useState<Set<SettingKey>>(new Set());
  const [secretsSet, setSecretsSet] = useState<Set<SettingKey>>(new Set());
  const [aiModel, setAiModel] = useState<AiModelChoices | null>(null);
  const [changes, setChanges] = useState<ChangesMap>({});
  const [saving, setSaving] = useState(false);
  const [showSaveModal, setShowSaveModal] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [resetTarget, setResetTarget] = useState<SettingKey[] | null>(null);
  const [confirmCleanup, setConfirmCleanup] = useState(false);
  const [resettingKeys, setResettingKeys] = useState<Set<SettingKey>>(
    new Set(),
  );
  const [query, setQuery] = useState("");
  const [changedOnly, setChangedOnly] = useState(false);
  // A failed load must not render every field at its shipped default with no
  // "Customized" badges. That looks exactly like a clean install, so an admin
  // edits from a false baseline and can silently revert real configuration
  // across the whole product on the next save.
  const [loadError, setLoadError] = useState<string | null>(null);

  const [cleanupRunning, setCleanupRunning] = useState(false);
  const [cleanupResult, setCleanupResult] = useState<{
    success: boolean;
    stats?: Record<string, number>;
    error?: string;
  } | null>(null);
  const [tocOpen, setTocOpen] = useState(false);

  const customized = new Set(
    [...overridden].filter((key) =>
      isCustomized(key, effective, overridden, secretsSet),
    ),
  );
  // What "Changed only" lists: a saved value nothing reads is not a
  // customisation, but it is there to be cleaned up.
  const isChanged = (key: SettingKey) =>
    customized.has(key) || (overridden.has(key) && !isWritableSetting(key));

  const filtering = query.trim() !== "" || changedOnly;

  // "On this page" jump list for phones, where the tab rail is hidden: one
  // entry per settings tab (switches the tab, then scrolls the panel into
  // view) plus the cleanup card below it.
  const tocItems: AdminTocItem[] = [
    ...SETTINGS_TABS.map((tab) => ({
      id: `settings-tab-${tab}`,
      targetId: "settings-panel",
      label: tabLabel(tab),
      active: !filtering && activeTab === tab,
      onSelect: () => {
        setQuery("");
        setChangedOnly(false);
        setActiveTab(tab);
      },
    })),
    { id: "settings-cleanup", label: t("cleanupTitle") },
  ];

  const fetchEffective = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const { ok, data } = await callFeaturesApi({
        section: "system_settings",
        action: "effective",
      });
      if (!ok) {
        setLoadError((data.error as string) || t("loadFailed"));
        return;
      }
      setEffective((data.effective as EffectiveMap) ?? {});
      setOverridden(new Set((data.overridden as SettingKey[]) ?? []));
      setSecretsSet(new Set((data.secretsSet as SettingKey[]) ?? []));
      setAiModel((data.aiModel as AiModelChoices | null) ?? null);
    } catch (error) {
      console.error("Error fetching effective settings:", error);
      setLoadError(t("loadFailed"));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- fetch-on-mount: setState only fires after the request resolves, not synchronously in this effect
    if (!placeholder) fetchEffective();
  }, [fetchEffective, placeholder]);

  const pendingKeys = Object.keys(changes) as SettingKey[];
  useUnsavedChangesWarning(pendingKeys.length > 0);

  const handleFieldChange = (key: SettingKey, value: FieldValue) => {
    setChanges((prev) => ({ ...prev, [key]: value }));
    setSaveError(null);
  };

  const stateOf = (key: SettingKey): SettingFieldState => ({
    value: (changes[key] ?? effectiveValueFor(key, effective)) as FieldValue,
    isOverridden: overridden.has(key),
    isCustomized: customized.has(key),
    isPending: key in changes,
    isResetting: resettingKeys.has(key),
    secretIsSet: secretsSet.has(key),
    ...(key === "AI_MODEL" ? { aiModel } : {}),
  });

  const pendingCountByTab = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const tab of SETTINGS_TABS) {
      counts[tab] = (FIELDS_BY_GROUP[tab] ?? []).filter(
        ([key]) => key in changes,
      ).length;
    }
    return counts;
  }, [changes]);

  // The confirmation dialog shows before and after. For a credential that
  // would print the value the admin just typed, on screen, in a dialog built to
  // be read over someone's shoulder, so it says what happens instead.
  const secretLabel = (key: SettingKey) =>
    secretsSet.has(key) ? t("valueStored") : t("valueNotSet");

  const modalChanges: ChangeItem[] = pendingKeys.map((key) => ({
    field: key,
    label: settingDef(key).label,
    oldValue: isSecretSetting(key)
      ? secretLabel(key)
      : effectiveValueFor(key, effective),
    newValue: isSecretSetting(key)
      ? changes[key] === ""
        ? t("valueCleared")
        : t("valueNew")
      : (changes[key] as FieldValue),
  }));

  const destructiveKeys = pendingKeys.filter((key) =>
    isDestructiveToggle(key, changes[key] as FieldValue),
  );

  const discardChanges = () => {
    setChanges({});
    setSaveError(null);
  };

  const handleSave = async () => {
    setSaving(true);
    setSaveError(null);
    try {
      await applySave();
    } finally {
      setSaving(false);
    }
  };

  const applySave = async () => {
    const outcome = await saveSettingsOneByOne(
      pendingKeys.map((key) => [key, changes[key] as FieldValue]),
      callFeaturesApi,
      "save",
      t,
    );
    const { saved: succeeded, failures } = outcome;

    if (succeeded.length > 0) {
      setEffective((prev) => {
        const next = { ...prev };
        for (const key of succeeded) {
          if (!isSecretSetting(key)) next[key] = changes[key];
        }
        return next;
      });
      setSecretsSet((prev) => {
        const next = new Set(prev);
        for (const key of succeeded) {
          if (!isSecretSetting(key)) continue;
          if (changes[key]) next.add(key);
          else next.delete(key);
        }
        return next;
      });
      setOverridden((prev) => storedAfterSave(prev, outcome));
      setChanges((prev) => {
        const next = { ...prev };
        for (const key of succeeded) delete next[key];
        return next;
      });
    }

    if (failures.length > 0) {
      setSaveError(failures.join(" "));
      // Thrown so SaveConfirmationModal's own try/catch keeps the dialog
      // open instead of playing the success animation. The modal prints the
      // message, and the banner on the page sits behind its scrim, so the
      // reasons go in the message.
      throw new Error(failures.join(" "));
    }
  };

  const handleResetRequest: SettingResetHandler = (keys) => {
    if (keys.length > 0) setResetTarget(keys);
  };

  const handleResetConfirm = async () => {
    const keys = resetTarget;
    if (!keys) return;
    setResettingKeys(new Set(keys));
    const failures: string[] = [];
    const done: SettingKey[] = [];
    for (const key of keys) {
      try {
        const { ok, data } = await callFeaturesApi({
          section: "system_settings",
          action: "reset",
          key,
        });
        if (ok) done.push(key);
        else failures.push((data.error as string) || t("resetFailed", { key }));
      } catch (error) {
        console.error("Error resetting setting:", error);
        failures.push(t("resetFailed", { key }));
      }
    }
    const drop = <T,>(prev: Set<T>) => {
      const next = new Set(prev);
      for (const key of done) next.delete(key as T);
      return next;
    };
    setOverridden(drop);
    setSecretsSet(drop);
    setEffective((prev) => {
      const next = { ...prev };
      for (const key of done) delete next[key];
      return next;
    });
    setChanges((prev) => {
      const next = { ...prev };
      for (const key of done) delete next[key];
      return next;
    });
    setResettingKeys(new Set());
    setResetTarget(null);
    if (failures.length > 0) setSaveError(failures.join(" "));
  };

  // Credentials are left out: the browser never has their values, and an
  // export is a file that gets attached to tickets and committed to repos.
  // So are compiled values, which nothing reads and the API no longer saves.
  const handleExport = () => {
    const dump = Object.fromEntries(
      [...overridden]
        .filter((key) => !isSecretSetting(key) && isWritableSetting(key))
        .map((key) => [key, effectiveValueFor(key, effective)]),
    );
    const blob = new Blob([JSON.stringify(dump, null, 2)], {
      type: "application/json",
    });
    downloadBlob(blob, `${APP_SLUG}-settings-export.json`);
  };

  const importInputRef = useRef<HTMLInputElement>(null);
  const [importPreview, setImportPreview] = useState<ChangeItem[] | null>(null);
  const [importPending, setImportPending] = useState<ChangesMap>({});
  const [importSkippedKeys, setImportSkippedKeys] = useState<string[]>([]);
  const [importing, setImporting] = useState(false);

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = ""; // allow re-selecting the same file next time
    if (!file) return;

    let parsed: unknown;
    try {
      parsed = JSON.parse(await file.text());
    } catch {
      setSaveError(t("notJson"));
      return;
    }
    if (
      typeof parsed !== "object" ||
      parsed === null ||
      Array.isArray(parsed)
    ) {
      setSaveError(t("notFlatObject"));
      return;
    }

    const skipped: string[] = [];
    const pending: ChangesMap = {};
    const preview: ChangeItem[] = [];

    for (const [key, value] of Object.entries(
      parsed as Record<string, unknown>,
    )) {
      // Unknown keys, compiled keys the API refuses, and anything that is not
      // a plain scalar are all skipped and named in the confirmation.
      if (
        !(key in SETTINGS_REGISTRY) ||
        !isWritableSetting(key as SettingKey)
      ) {
        skipped.push(key);
        continue;
      }
      const settingKey = key as SettingKey;
      if (
        typeof value !== "string" &&
        typeof value !== "number" &&
        typeof value !== "boolean"
      ) {
        skipped.push(key);
        continue;
      }
      const secret = isSecretSetting(settingKey);
      const current = effectiveValueFor(settingKey, effective);
      if (!secret && value === current) continue; // already matches
      pending[settingKey] = value;
      preview.push({
        field: settingKey,
        label: settingDef(settingKey).label,
        oldValue: secret ? secretLabel(settingKey) : current,
        newValue: secret
          ? value === ""
            ? t("valueCleared")
            : t("valueNew")
          : value,
      });
    }

    setImportSkippedKeys(skipped);
    setImportPending(pending);
    setSaveError(null);

    if (preview.length === 0) {
      setSaveError(
        skipped.length > 0
          ? t("nothingToImportSkipped", { count: skipped.length })
          : t("nothingToImport"),
      );
      return;
    }
    setImportPreview(preview);
  };

  const handleConfirmImport = async () => {
    setImporting(true);
    let outcome: Awaited<ReturnType<typeof saveSettingsOneByOne>>;
    try {
      outcome = await saveSettingsOneByOne(
        Object.entries(importPending) as [SettingKey, FieldValue][],
        callFeaturesApi,
        "import",
        t,
      );
    } finally {
      setImporting(false);
    }
    const { saved, failures } = outcome;
    if (saved.length > 0) {
      setSecretsSet((prev) => {
        const next = new Set(prev);
        for (const key of saved) {
          if (!isSecretSetting(key)) continue;
          if (importPending[key]) next.add(key);
          else next.delete(key);
        }
        return next;
      });
      setEffective((prev) => {
        const next = { ...prev };
        for (const key of saved) {
          if (!isSecretSetting(key)) next[key] = importPending[key];
        }
        return next;
      });
      setOverridden((prev) => storedAfterSave(prev, outcome));
    }
    if (failures.length > 0) {
      setSaveError(failures.join(" "));
      // What did go through is applied, so a retry from the same dialog
      // sends only what is left rather than the whole file again.
      const done = new Set<string>(saved);
      setImportPending((prev) => {
        const next = { ...prev };
        for (const key of done) delete next[key as SettingKey];
        return next;
      });
      setImportPreview(
        (prev) => prev?.filter((item) => !done.has(item.field)) ?? prev,
      );
      throw new Error(failures.join(" "));
    }
    setImportPreview(null);
    setImportPending({});
    if (importSkippedKeys.length > 0) {
      setSaveError(
        t("importedSkipped", {
          count: importSkippedKeys.length,
          keys: importSkippedKeys.join(", "),
        }),
      );
    }
  };

  // Retention cleanup is irreversible and database-wide, so it is the action
  // that gets the confirmation.
  const runCleanup = async () => {
    setConfirmCleanup(false);
    setCleanupRunning(true);
    setCleanupResult(null);
    try {
      const res = await fetch(`${API.ADMIN}/cleanup`, { method: "POST" });
      const data = await res.json();
      setCleanupResult(data);
    } catch {
      setCleanupResult({ success: false, error: t("requestFailed") });
    } finally {
      setCleanupRunning(false);
    }
  };

  const keyMatches = (key: SettingKey) =>
    (!query.trim() || settingMatchesQuery(key, query, settingDef(key))) &&
    (!changedOnly || isChanged(key) || key in changes);

  const filterBlocks = (blocks: SettingBlock[]): SettingBlock[] =>
    blocks.flatMap((block): SettingBlock[] => {
      if (block.kind === "plans") {
        const metrics = block.metrics.filter((m) =>
          Object.values(m.keys).some(keyMatches),
        );
        return metrics.length > 0 ? [{ ...block, metrics }] : [];
      }
      return blockKeys(block).some(keyMatches) ? [block] : [];
    });

  const renderBlocks = (blocks: SettingBlock[]) => (
    <div className="divide-y divide-border/40 overflow-hidden rounded-lg border border-border/40">
      {blocks.map((block) => {
        if (block.kind === "plans") {
          return (
            <SettingsPlanMatrix
              key={`plans-${block.metrics[0]?.metric}`}
              metrics={block.metrics}
              stateOf={stateOf}
              onChange={handleFieldChange}
              onResetRequest={handleResetRequest}
            />
          );
        }
        if (block.kind === "rate") {
          return (
            <SettingRateLimitRow
              key={block.limit}
              limitKey={block.limit}
              windowKey={block.window}
              stateOf={stateOf}
              onChange={handleFieldChange}
              onResetRequest={handleResetRequest}
            />
          );
        }
        return (
          <SettingField
            key={block.key}
            fieldKey={block.key}
            state={stateOf(block.key)}
            onChange={handleFieldChange}
            onResetRequest={handleResetRequest}
          />
        );
      })}
    </div>
  );

  const tabSummary = (tab: string) => {
    const keys = (FIELDS_BY_GROUP[tab] ?? []).map(([key]) => key);
    const changed = keys.filter((key) => customized.has(key)).length;
    const compiled = keys.filter((key) => !isWritableSetting(key)).length;
    return { total: keys.length, changed, compiled };
  };

  const filteredTabs = filtering
    ? SETTINGS_TABS.map((tab) => ({
        tab,
        blocks: filterBlocks(BLOCKS_BY_TAB[tab] ?? []),
      })).filter((entry) => entry.blocks.length > 0)
    : [];
  const filteredCount = filteredTabs.reduce(
    (sum, entry) =>
      sum + entry.blocks.flatMap(blockKeys).filter(keyMatches).length,
    0,
  );

  const editor = (
    <Tabs
      value={activeTab}
      onValueChange={setActiveTab}
      orientation="vertical"
      className="lg:grid lg:grid-cols-[12rem_minmax(0,1fr)] lg:gap-5"
    >
      {/* A rail rather than a strip: thirteen tabs wrapped onto two
                  lines above the fields and pushed the first setting below
                  the fold. Below lg the "Contents" drawer switches tabs. */}
      <TabsList className="hidden h-auto flex-col items-stretch justify-start gap-0.5 self-start bg-transparent p-0 lg:sticky lg:top-4 lg:flex">
        {SETTINGS_TABS.map((tab) => (
          <TabsTrigger
            key={tab}
            value={tab}
            className="justify-between gap-2 px-3 py-2 text-left text-sm font-normal text-muted-foreground hover:bg-muted/50 hover:text-foreground data-[state=active]:bg-muted data-[state=active]:font-medium"
          >
            <span className="truncate">{tabLabel(tab)}</span>
            {pendingCountByTab[tab] > 0 ? (
              <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1.5 text-[11px] font-semibold text-primary-foreground tabular-nums">
                <span className="sr-only">{t("unsavedInTab")} </span>
                {pendingCountByTab[tab]}
              </span>
            ) : (
              <span className="text-xs text-muted-foreground tabular-nums">
                {tabSummary(tab).total}
              </span>
            )}
          </TabsTrigger>
        ))}
      </TabsList>

      {SETTINGS_TABS.map((tab) => {
        const summary = tabSummary(tab);
        return (
          <TabsContent key={tab} value={tab} className="mt-0">
            <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-1">
              <h3 className="text-base font-semibold text-foreground">
                {tabLabel(tab)}
              </h3>
              <p className="text-xs text-muted-foreground tabular-nums">
                {summary.changed > 0
                  ? t("tabSummaryChanged", {
                      total: summary.total,
                      changed: summary.changed,
                    })
                  : t("tabSummary", { total: summary.total })}
              </p>
            </div>
            {summary.compiled === summary.total && (
              <p className="mb-3 px-1 text-xs leading-relaxed text-muted-foreground">
                {t("allCompiled")}
              </p>
            )}
            {renderBlocks(BLOCKS_BY_TAB[tab] ?? [])}
          </TabsContent>
        );
      })}
    </Tabs>
  );

  const resetDefs = (resetTarget ?? []).map(settingDef);

  const loadingRegion = (node: React.ReactNode) =>
    placeholder ? (
      node
    ) : (
      <SkeletonRegion label={t("loading")}>{node}</SkeletonRegion>
    );

  return (
    <div
      className="space-y-6"
      aria-hidden={placeholder || undefined}
      inert={placeholder}
    >
      {saveError && (
        <InlineAlert
          tone="error"
          title={t("saveErrorTitle")}
          onDismiss={() => setSaveError(null)}
        >
          <p className="wrap-break-word">{saveError}</p>
        </InlineAlert>
      )}

      <Card
        data-skeleton-section="settings"
        id="settings-panel"
        className="overflow-hidden"
      >
        <AdminPanelHeader
          icon={Settings}
          title={t("title")}
          subtitle={t.rich("subtitle", {
            changed: customized.size,
            total: TOTAL_SETTINGS,
            num: (chunks) => <span className="tabular-nums">{chunks}</span>,
          })}
          status={
            customized.size > 0 ? (
              <StatusPill tone="info">{t("customized")}</StatusPill>
            ) : null
          }
          actions={
            <>
              <Button
                variant="outline"
                size="sm"
                className="h-9 gap-2 border-border/40 px-3"
                onClick={handleExport}
                disabled={overridden.size === 0}
                aria-label={t("exportLabel")}
              >
                <Download className="h-4 w-4" aria-hidden="true" />
                <span className="hidden sm:inline">{t("export")}</span>
              </Button>
              <input
                ref={importInputRef}
                type="file"
                accept="application/json,.json"
                className="hidden"
                onChange={handleImportFile}
              />
              <Button
                variant="outline"
                size="sm"
                className="h-9 gap-2 border-border/40 px-3"
                onClick={() => importInputRef.current?.click()}
                aria-label={t("importLabel")}
              >
                <Upload className="h-4 w-4" aria-hidden="true" />
                <span className="hidden sm:inline">{t("import")}</span>
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="h-9 gap-2 border-border/40 px-3"
                onClick={fetchEffective}
                disabled={loading}
                aria-label={t("refreshLabel")}
              >
                <RefreshCw
                  className={cn("h-4 w-4", loading && "animate-spin")}
                  aria-hidden="true"
                />
                <span className="hidden sm:inline">{tc("refresh")}</span>
              </Button>
            </>
          }
        >
          {!loadError && (
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <ListSearchInput
                value={query}
                onChange={setQuery}
                placeholder={t("searchPlaceholder", { total: TOTAL_SETTINGS })}
                label={t("searchLabel")}
              />
              <Button
                variant="outline"
                size="sm"
                aria-pressed={changedOnly}
                onClick={() => setChangedOnly((v) => !v)}
                className={cn(
                  "h-10 shrink-0 gap-2 border-border/40 px-3",
                  changedOnly &&
                    "border-primary/30 bg-primary/10 text-primary hover:bg-primary/15 hover:text-primary",
                )}
              >
                {t("changedOnly")}
              </Button>
            </div>
          )}
        </AdminPanelHeader>

        <CardContent className="p-3 sm:p-4">
          {loadError ? (
            <div className="flex flex-col items-center gap-3 px-4 py-10 text-center">
              <div className="rounded-lg bg-destructive/10 p-2.5">
                <AlertTriangle
                  className="h-5 w-5 text-destructive"
                  aria-hidden="true"
                />
              </div>
              <div>
                <p className="text-sm font-semibold text-foreground">
                  {t("loadErrorTitle")}
                </p>
                <p className="mt-1 max-w-md text-xs leading-relaxed text-muted-foreground">
                  {t("loadErrorBody", { error: loadError })}
                </p>
              </div>
              <Button
                variant="outline"
                size="sm"
                className="h-8 gap-1.5 border-border/40"
                onClick={fetchEffective}
                disabled={loading}
              >
                <RefreshCw
                  className={cn("h-4 w-4", loading && "animate-spin")}
                  aria-hidden="true"
                />
                {t("tryAgain")}
              </Button>
            </div>
          ) : loading ? (
            // The editor itself over the shipped defaults, inert and with
            // its values blanked: every label and hint is static, so this is
            // the height the loaded one takes. Switches lose their thumb and
            // colour: a default drawn as "off" may be on.
            // As the admin placeholder the region around it says loading.
            loadingRegion(
              <div className="[&_[role=switch]>*]:invisible [&_[role=switch]]:bg-muted! [&_input]:text-transparent [&_select]:text-transparent [&_textarea]:text-transparent">
                {editor}
              </div>,
            )
          ) : filtering ? (
            <div aria-live="polite">
              <p className="mb-3 px-1 text-xs text-muted-foreground">
                {filteredCount === 0
                  ? t("noMatch")
                  : t("matchCount", {
                      settings: filteredCount,
                      tabs: filteredTabs.length,
                    })}
              </p>
              {filteredCount === 0 ? (
                <div className="rounded-lg border border-dashed border-border/60 px-4 py-10 text-center">
                  <p className="text-sm text-foreground">
                    {changedOnly && !query.trim()
                      ? t("nothingChanged")
                      : t("nothingMatches")}
                  </p>
                  <Button
                    variant="outline"
                    size="sm"
                    className="mt-3 h-8 border-border/40"
                    onClick={() => {
                      setQuery("");
                      setChangedOnly(false);
                    }}
                  >
                    {t("showAll")}
                  </Button>
                </div>
              ) : (
                <div className="space-y-6">
                  {filteredTabs.map(({ tab, blocks }) => (
                    <section key={tab} aria-label={tabLabel(tab)}>
                      <h3 className="mb-2 px-1 text-sm font-semibold text-foreground">
                        {tabLabel(tab)}
                      </h3>
                      {renderBlocks(blocks)}
                    </section>
                  ))}
                </div>
              )}
            </div>
          ) : (
            editor
          )}
        </CardContent>
      </Card>

      <Card
        data-skeleton-section="cleanup"
        id="settings-cleanup"
        className="overflow-hidden"
      >
        <AdminPanelHeader
          icon={Trash2}
          tone="crit"
          title={t("cleanupTitle")}
          subtitle={t("cleanupSubtitle")}
          hint={
            <InfoHint label={t("cleanupAbout")} size="lg">
              {t("cleanupHint")}
            </InfoHint>
          }
        />
        <CardContent className="p-4 sm:p-5">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
            {/* Solid destructive: this deletes scan history and audit rows
                across every account on the instance and cannot be undone. */}
            <Button
              variant="destructive"
              size="sm"
              className="h-9 shrink-0 gap-2 px-3"
              onClick={() => setConfirmCleanup(true)}
              disabled={cleanupRunning}
            >
              {cleanupRunning ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Trash2 className="h-4 w-4" aria-hidden="true" />
              )}
              {cleanupRunning ? t("cleanupRunning") : t("cleanupRun")}
            </Button>
          </div>
          {cleanupResult &&
            (cleanupResult.success ? (
              <InlineAlert
                tone="success"
                title={t("cleanupDone")}
                className="mt-4"
                onDismiss={() => setCleanupResult(null)}
              >
                {cleanupResult.stats &&
                  Object.keys(cleanupResult.stats).length > 0 && (
                    <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3">
                      {Object.entries(cleanupResult.stats).map(
                        ([key, count]) =>
                          count > 0 ? (
                            <div
                              key={key}
                              className="text-xs text-muted-foreground"
                            >
                              {t.has(`cleanupStats.${key}`) ? (
                                t.rich(`cleanupStats.${key}`, {
                                  count,
                                  num: (chunks) => (
                                    <span className="font-medium text-foreground tabular-nums">
                                      {chunks}
                                    </span>
                                  ),
                                })
                              ) : (
                                <>
                                  <span className="font-medium text-foreground tabular-nums">
                                    {count.toLocaleString()}
                                  </span>{" "}
                                  {deCamel(key)}
                                </>
                              )}
                            </div>
                          ) : null,
                      )}
                    </div>
                  )}
              </InlineAlert>
            ) : (
              <InlineAlert
                tone="error"
                className="mt-4"
                onDismiss={() => setCleanupResult(null)}
              >
                {cleanupResult.error || t("cleanupFailed")}
              </InlineAlert>
            ))}
        </CardContent>
      </Card>

      {/* The bar and the dialogs: nothing to overlay on a placeholder. */}
      {!placeholder && (
        <>
          {/* Floating save bar for every pending change, whichever tab it is on.
          It used to save only the open tab, so an edit made on Billing and
          then left for Rate Limits sat unsaved behind a bar that did not
          mention it. The shared bar clears the cookie notice and, on a
          phone, the tab bar. Save opens the review dialog below rather than
          saving at once, so onSave has nothing to wait for. */}
          <FloatingSaveBar
            count={pendingKeys.length}
            onDiscard={discardChanges}
            onSave={() => {
              setShowSaveModal(true);
            }}
          />

          <SaveConfirmationModal
            isOpen={showSaveModal}
            onClose={() => setShowSaveModal(false)}
            onConfirm={async () => {
              await handleSave();
              setShowSaveModal(false);
            }}
            title={t("saveTitle")}
            description={
              destructiveKeys.length > 0
                ? destructiveKeys.map((key) => settingDef(key).help).join(" ")
                : t("saveDescription")
            }
            changes={modalChanges}
            loading={saving}
            confirmText={t("saveTitle")}
            variant={destructiveKeys.length > 0 ? "destructive" : "default"}
          />

          {/* Import can span every tab at once, since a settings export is a
          whole-site snapshot. */}
          <SaveConfirmationModal
            isOpen={importPreview !== null}
            onClose={() => {
              setImportPreview(null);
              setImportPending({});
            }}
            onConfirm={handleConfirmImport}
            title={t("importTitle")}
            description={
              importSkippedKeys.length > 0
                ? t("importSkippedDescription", {
                    count: importSkippedKeys.length,
                    keys: importSkippedKeys.join(", "),
                  })
                : t("importDescription")
            }
            changes={importPreview ?? []}
            loading={importing}
            confirmText={t("importTitle")}
            variant="destructive"
          />

          <ConfirmDialog
            open={confirmCleanup}
            title={t("cleanupConfirmTitle")}
            description={t("cleanupConfirmBody")}
            confirmLabel={t("cleanupConfirmLabel")}
            danger
            onConfirm={runCleanup}
            onCancel={() => setConfirmCleanup(false)}
          />

          <ConfirmDialog
            open={resetTarget !== null}
            title={t("resetToDefault")}
            description={
              resetDefs.length === 1
                ? t("resetOne", {
                    name: resetDefs[0].label,
                    value:
                      typeof resetDefs[0].default === "boolean"
                        ? tc(resetDefs[0].default ? "yes" : "no")
                        : formatFieldValue(resetDefs[0].default),
                  })
                : resetDefs.length > 1
                  ? // Only a rate limit and its window reset together.
                    t("resetTwo", {
                      first: resetDefs[0].label,
                      second: resetDefs[1].label,
                    })
                  : ""
            }
            confirmLabel={t("reset")}
            onConfirm={handleResetConfirm}
            onCancel={() => setResetTarget(null)}
          />

          <AdminMobileTocTrigger
            isOpen={tocOpen}
            onToggle={() => setTocOpen((o) => !o)}
            raised={pendingKeys.length > 0}
          />
          <AdminMobileToc
            title={t("title")}
            items={tocItems}
            isOpen={tocOpen}
            onClose={() => setTocOpen(false)}
          />
        </>
      )}
    </div>
  );
}
