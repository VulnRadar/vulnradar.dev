"use client";

import { useId, useState } from "react";
import { Loader2, PlugZap } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { EditDialog } from "@/components/shared/edit-dialog";
import { InlineAlert } from "@/components/shared/inline-alert";
import { useConfirm } from "@/components/shared/use-confirm";
import { API } from "@/lib/config/client-constants";
import {
  backupChoices,
  type BackupChoice,
  type BackupFieldDef,
  type BackupFieldValue,
  type BackupProviderDef,
  type BackupTarget,
  type BackupTargetTestResult,
  HOST_KEY_FIELD,
  offeredHostKey,
} from "./backup-target-types";

interface Props {
  providers: BackupProviderDef[];
  /** The target being edited, or null to add one. */
  target: BackupTarget | null;
  onClose: () => void;
  onSaved: () => void;
}

type Values = Record<string, BackupFieldValue>;

function fieldText(value: BackupFieldValue | undefined): string {
  return value === undefined ? "" : String(value);
}

/** A field the chosen preset fills in itself is not asked for. */
function isHidden(choice: BackupChoice, key: string): boolean {
  return choice.preset?.hide?.includes(key) ?? false;
}

/**
 * Config as the server stores it: numbers as numbers, blanks left out, and
 * the chosen preset named in it (that is where the server reads it from).
 */
function buildConfig(choice: BackupChoice, values: Values): Values {
  const config: Values = choice.preset ? { preset: choice.preset.id } : {};
  for (const field of choice.provider.fields) {
    if (field.kind === "secret" || isHidden(choice, field.key)) continue;
    const raw = values[field.key];
    if (field.kind === "boolean") {
      config[field.key] = raw === true;
      continue;
    }
    const text = fieldText(raw).trim();
    if (text === "") continue;
    config[field.key] = field.kind === "number" ? Number(text) : text;
  }
  return config;
}

function wholeNumberOrNull(text: string): number | null {
  const trimmed = text.trim();
  return trimmed === "" ? null : Number(trimmed);
}

function validWholeNumber(text: string, max: number): boolean {
  const n = wholeNumberOrNull(text);
  return n === null || (Number.isInteger(n) && n >= 1 && n <= max);
}

async function readError(res: Response, fallback: string): Promise<string> {
  const data = (await res.json().catch(() => null)) as {
    error?: unknown;
  } | null;
  return typeof data?.error === "string" && data.error ? data.error : fallback;
}

export function BackupTargetDialog({
  providers,
  target,
  onClose,
  onSaved,
}: Props) {
  const choices = backupChoices(providers);
  const idPrefix = useId();
  const { confirm, confirmDialog } = useConfirm();

  const savedChoice: BackupChoice | null = target
    ? (choices.find(
        (c) =>
          c.provider.id === target.provider &&
          (c.preset?.id ?? null) === target.preset,
      ) ??
      choices.find((c) => c.provider.id === target.provider && !c.preset) ??
      null)
    : null;

  const [choice, setChoice] = useState<BackupChoice | null>(savedChoice);
  const [name, setName] = useState(target?.name ?? "");
  const [values, setValues] = useState<Values>(target?.config ?? {});
  const [secrets, setSecrets] = useState<Record<string, string>>({});
  const [keepLast, setKeepLast] = useState(
    fieldText(target?.retentionKeepLast ?? undefined),
  );
  const [days, setDays] = useState(
    fieldText(target?.retentionDays ?? undefined),
  );
  const [allowPrivate, setAllowPrivate] = useState(
    target?.allowPrivateNetwork ?? false,
  );
  const [touched, setTouched] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<BackupTargetTestResult | null>(
    null,
  );

  const provider = choice?.provider ?? null;
  const secretFields = provider?.fields.filter((f) => f.kind === "secret");
  const hasSavedSecret = !!target?.secretSaved;
  const fields =
    choice && provider
      ? provider.fields.filter((f) => !isHidden(choice, f.key))
      : [];

  const pick = (next: BackupChoice) => {
    setChoice(next);
    setValues({});
    setSecrets({});
    setName(next.label);
    setTestResult(null);
  };

  const setValue = (key: string, value: BackupFieldValue) => {
    setTouched(true);
    setValues((prev) => ({ ...prev, [key]: value }));
  };

  const filledSecrets = () =>
    Object.fromEntries(Object.entries(secrets).filter(([, v]) => v !== ""));

  const requiredOk =
    !!provider &&
    fields.every((field) => {
      if (!field.required || field.kind === "boolean") return true;
      if (field.kind === "secret") {
        return (secrets[field.key] ?? "") !== "" || hasSavedSecret;
      }
      return fieldText(values[field.key]).trim() !== "";
    });

  // An SFTP target is never saved without the host key pinned: there is no
  // trust-on-first-use path, so an unpinned target could upload nothing.
  const hostKeyOk =
    !fields.some((f) => f.key === HOST_KEY_FIELD) ||
    fieldText(values[HOST_KEY_FIELD]).trim() !== "";

  const canSave =
    !!choice &&
    name.trim() !== "" &&
    requiredOk &&
    hostKeyOk &&
    validWholeNumber(keepLast, 1000) &&
    validWholeNumber(days, 3650);

  const runTest = async () => {
    if (!choice) return;
    setTesting(true);
    setTestResult(null);
    try {
      const res = await fetch(API.ADMIN_BACKUP_TARGET_TEST, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: target?.id,
          provider: choice.provider.id,
          config: buildConfig(choice, values),
          secrets: filledSecrets(),
          allowPrivateNetwork: allowPrivate,
        }),
      });
      if (!res.ok) {
        setTestResult({
          ok: false,
          error: await readError(res, "The test could not run."),
        });
        return;
      }
      setTestResult((await res.json()) as BackupTargetTestResult);
    } catch {
      setTestResult({ ok: false, error: "The test could not run." });
    } finally {
      setTesting(false);
    }
  };

  const save = async () => {
    if (!choice) return;
    const res = await fetch(
      target ? API.ADMIN_BACKUP_TARGET(target.id) : API.ADMIN_BACKUP_TARGETS,
      {
        method: target ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider: choice.provider.id,
          name: name.trim(),
          config: buildConfig(choice, values),
          // An empty secret field is left out, so it can never erase the
          // stored one.
          secrets: filledSecrets(),
          retentionKeepLast: wholeNumberOrNull(keepLast),
          retentionDays: wholeNumberOrNull(days),
          allowPrivateNetwork: allowPrivate,
        }),
      },
    );
    if (!res.ok)
      return {
        ok: false as const,
        error: await readError(res, "Could not save the target."),
      };
    onSaved();
  };

  const askPrivate = (next: boolean) => {
    if (!next) {
      setAllowPrivate(false);
      setTouched(true);
      return;
    }
    confirm({
      title: "Allow this target on a private network?",
      description:
        "The server will connect to addresses on its own network for this target, including this machine and its neighbours. Turn this on only for storage you run yourself, such as MinIO or Nextcloud on your LAN. Link-local and cloud metadata addresses stay refused.",
      confirmLabel: "Allow private network",
      danger: true,
      onConfirm: () => {
        setAllowPrivate(true);
        setTouched(true);
      },
    });
  };

  const offeredKey = offeredHostKey(testResult);
  const pinnedKey = fieldText(values[HOST_KEY_FIELD]);

  return (
    <>
      <EditDialog
        open
        onOpenChange={(open) => !open && onClose()}
        title={target ? `Edit ${target.name}` : "Add an off-site target"}
        description={
          choice
            ? undefined
            : "Pick where the copies go. Each backup is uploaded to every enabled target."
        }
        size="lg"
        dirty={
          touched || name !== (target?.name ?? "") || !!choice !== !!target
        }
        canSave={canSave}
        saveLabel={target ? "Save changes" : "Add target"}
        onSave={save}
      >
        {!choice || !provider ? (
          <Picker choices={choices} onPick={pick} />
        ) : (
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-3 text-sm">
              <div className="min-w-0">
                <p className="font-medium text-foreground">{choice.label}</p>
                {choice.preset?.help && (
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {choice.preset.help}
                  </p>
                )}
              </div>
              {!target && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-8 shrink-0"
                  onClick={() => setChoice(null)}
                >
                  Change
                </Button>
              )}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor={`${idPrefix}-name`}>Name</Label>
              <Input
                id={`${idPrefix}-name`}
                value={name}
                maxLength={80}
                autoFocus
                onChange={(e) => {
                  setTouched(true);
                  setName(e.target.value);
                }}
              />
            </div>

            {fields.map((field) => (
              <FieldControl
                key={field.key}
                id={`${idPrefix}-${field.key}`}
                field={field}
                value={values[field.key]}
                secret={secrets[field.key] ?? ""}
                savedHint={savedSecretHint(
                  field,
                  secretFields?.length === 1,
                  target,
                )}
                onValue={(v) => setValue(field.key, v)}
                onSecret={(v) => {
                  setTouched(true);
                  setSecrets((prev) => ({ ...prev, [field.key]: v }));
                }}
              />
            ))}

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor={`${idPrefix}-keep`}>Keep the newest</Label>
                <Input
                  id={`${idPrefix}-keep`}
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={1000}
                  value={keepLast}
                  placeholder="All of them"
                  onChange={(e) => {
                    setTouched(true);
                    setKeepLast(e.target.value);
                  }}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={`${idPrefix}-days`}>
                  Delete older than (days)
                </Label>
                <Input
                  id={`${idPrefix}-days`}
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={3650}
                  value={days}
                  placeholder="Never"
                  onChange={(e) => {
                    setTouched(true);
                    setDays(e.target.value);
                  }}
                />
              </div>
              <p className="text-xs text-muted-foreground sm:col-span-2">
                Retention runs after each upload and only touches backup files
                under this target&apos;s folder. Anything else stored there is
                left alone.
              </p>
            </div>

            <div className="flex items-start justify-between gap-4 rounded-md border border-border p-3">
              <div className="min-w-0">
                <Label htmlFor={`${idPrefix}-private`}>
                  Allow private network addresses
                </Label>
                <p className="mt-1 text-xs text-muted-foreground">
                  Off by default. Needed only when the storage sits on your own
                  network.
                </p>
              </div>
              <Switch
                id={`${idPrefix}-private`}
                checked={allowPrivate}
                onCheckedChange={askPrivate}
              />
            </div>

            <div className="space-y-3">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-9 gap-2"
                disabled={testing}
                onClick={runTest}
              >
                {testing ? (
                  <Loader2
                    className="h-4 w-4 animate-spin"
                    aria-hidden="true"
                  />
                ) : (
                  <PlugZap className="h-4 w-4" aria-hidden="true" />
                )}
                {testing ? "Testing..." : "Test this form"}
              </Button>
              {testResult?.ok && (
                <InlineAlert tone="success">
                  Connected. A small probe file was written, read back and
                  deleted.
                </InlineAlert>
              )}
              {testResult && !testResult.ok && testResult.error && (
                <InlineAlert tone="error">{testResult.error}</InlineAlert>
              )}
              {offeredKey && pinnedKey !== offeredKey && (
                <InlineAlert tone="warning" title="Confirm the host key">
                  <p>
                    The server offered this key. Check it against the
                    fingerprint on the server itself before you pin it:
                  </p>
                  <p className="mt-2 break-all font-mono text-xs text-foreground">
                    {offeredKey}
                  </p>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="mt-3 h-8"
                    onClick={() => setValue(HOST_KEY_FIELD, offeredKey)}
                  >
                    Pin this host key
                  </Button>
                </InlineAlert>
              )}
              {offeredKey && pinnedKey === offeredKey && (
                <InlineAlert tone="info">
                  Host key pinned. Run the test again to check the login, then
                  save.
                </InlineAlert>
              )}
            </div>
          </div>
        )}
      </EditDialog>
      {confirmDialog}
    </>
  );
}

/**
 * Only one secret's last four characters are stored, so the ending is named
 * only when the provider has a single secret field. Azure has two (account
 * key or SAS token) and cannot say which one the ending belongs to.
 */
function savedSecretHint(
  field: BackupFieldDef,
  singleSecret: boolean,
  target: BackupTarget | null,
): string | null {
  if (field.kind !== "secret" || !target?.secretSaved) return null;
  return singleSecret && target.secretLast4
    ? `Saved, ends in ${target.secretLast4}. Leave it empty to keep it.`
    : "Saved. Leave it empty to keep it.";
}

function Picker({
  choices,
  onPick,
}: {
  choices: BackupChoice[];
  onPick: (choice: BackupChoice) => void;
}) {
  const groups: { name: string; items: BackupChoice[] }[] = [];
  for (const c of choices) {
    const group = groups.find((g) => g.name === c.group);
    if (group) group.items.push(c);
    else groups.push({ name: c.group, items: [c] });
  }
  return (
    <div className="space-y-5">
      {groups.map((group) => (
        <section key={group.name} aria-label={group.name}>
          <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            {group.name}
          </p>
          <ul className="grid gap-2 sm:grid-cols-2">
            {group.items.map((c) => (
              <li key={`${c.provider.id}:${c.preset?.id ?? ""}`}>
                <button
                  type="button"
                  onClick={() => onPick(c)}
                  className="w-full rounded-md border border-border px-3 py-2.5 text-left text-sm font-medium text-foreground transition-colors hover:bg-muted/50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                >
                  {c.label}
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

function FieldControl({
  id,
  field,
  value,
  secret,
  savedHint,
  onValue,
  onSecret,
}: {
  id: string;
  field: BackupFieldDef;
  value: BackupFieldValue | undefined;
  secret: string;
  savedHint: string | null;
  onValue: (value: BackupFieldValue) => void;
  onSecret: (value: string) => void;
}) {
  const help = savedHint ?? field.help;
  const helpId = help ? `${id}-help` : undefined;
  let control: React.ReactNode;

  if (field.kind === "boolean") {
    control = (
      <Switch
        id={id}
        checked={value === true}
        aria-describedby={helpId}
        onCheckedChange={onValue}
      />
    );
  } else if (field.kind === "select") {
    control = (
      <Select value={fieldText(value)} onValueChange={onValue}>
        <SelectTrigger id={id} aria-describedby={helpId}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {(field.options ?? []).map((o) => (
            <SelectItem key={o.value} value={o.value}>
              {o.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    );
  } else if (field.kind === "secret") {
    // Write-only. The value shown is only what was typed in this dialog: a
    // saved secret is never sent to the browser, so there is nothing to show.
    control = (
      <Input
        id={id}
        type="password"
        autoComplete="new-password"
        spellCheck={false}
        value={secret}
        aria-describedby={helpId}
        placeholder={savedHint ? "Not changed" : undefined}
        onChange={(e) => onSecret(e.target.value)}
      />
    );
  } else {
    control = (
      <Input
        id={id}
        type={field.kind === "number" ? "number" : "text"}
        value={fieldText(value)}
        aria-describedby={helpId}
        autoComplete="off"
        spellCheck={false}
        onChange={(e) => onValue(e.target.value)}
      />
    );
  }

  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>
        {field.label}
        {field.required && field.kind !== "boolean" ? (
          <span className="text-muted-foreground"> (required)</span>
        ) : null}
      </Label>
      {control}
      {help && (
        <p id={helpId} className="text-xs text-muted-foreground">
          {help}
        </p>
      )}
    </div>
  );
}
