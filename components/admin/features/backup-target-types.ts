/**
 * What the Backup panel's off-site section exchanges with
 * /api/internal/admin/backup/targets.
 *
 * The provider catalog (fields and presets) comes from the list route rather
 * than from an import of lib/backup/targets: the registry holds node-only
 * provider code, and the form must show exactly the fields the server will
 * validate. Nothing in here is server code, so it is safe in a client bundle.
 *
 * The server's answer is read through parseTargetsAnswer, which copies only
 * the fields the panel draws. A stored secret is never among them, so it
 * cannot reach the page even if an answer carried one by mistake.
 */

export type BackupProviderId = "s3" | "azure_blob" | "sftp" | "webdav";

export type BackupFieldValue = string | number | boolean;

export interface BackupFieldDef {
  key: string;
  label: string;
  /** "secret" fields are write-only: the server never sends one back. */
  kind: "text" | "number" | "boolean" | "secret" | "select";
  required?: boolean;
  help?: string;
  options?: { value: string; label: string }[];
}

export interface BackupPresetDef {
  id: string;
  label: string;
  /** Where this provider's keys come from. */
  help?: string;
  /** Fields the preset decides itself (endpoint, path style), so the form leaves them out. */
  hide?: string[];
}

export interface BackupProviderDef {
  id: BackupProviderId;
  label: string;
  /** Config fields first, then secret fields, in the order the form draws them. */
  fields: BackupFieldDef[];
  presets: BackupPresetDef[];
}

export interface BackupTarget {
  id: number;
  name: string;
  provider: BackupProviderId;
  preset: string | null;
  config: Record<string, BackupFieldValue>;
  /** Last four characters of the saved secret, never the secret. */
  secretLast4: string | null;
  /** A secret is stored and opens with the current key. */
  secretSaved: boolean;
  /** The stored secret could not be opened with the current key. */
  secretUnreadable: boolean;
  enabled: boolean;
  allowPrivateNetwork: boolean;
  retentionKeepLast: number | null;
  retentionDays: number | null;
  lastUploadAt: string | null;
  lastError: string | null;
  lastErrorAt: string | null;
}

export interface BackupTargetsAnswer {
  targets: BackupTarget[];
  providers: BackupProviderDef[];
  /** Backups are encrypted (BACKUP_ENCRYPTION_KEY or the fallback). Without it nothing leaves the server. */
  encryptionConfigured: boolean;
  /** Encrypted with the API_KEY_ENCRYPTION_KEY fallback, which also seals the target secrets. */
  fallbackKey: boolean;
  /** How many targets may be enabled at once. */
  maxEnabled: number;
}

export interface BackupTargetTestResult {
  ok: boolean;
  error?: string;
  /** SFTP with no pinned key: the key the server offered, to be confirmed. */
  hostKey?: { fingerprint: string };
}

export interface RemoteBackup {
  /** The object's full key, prefix included: what fetch and download take. */
  key: string;
  name: string;
  sizeBytes: number;
  modifiedAt: string | null;
}

export interface BackupChoice {
  provider: BackupProviderDef;
  preset: BackupPresetDef | null;
  label: string;
  group: string;
}

/** The SFTP config field that pins the server's host key. */
export const HOST_KEY_FIELD = "hostKeyFingerprint";

/** The group heading the S3 presets sit under in the picker. */
export const S3_GROUP = "S3-compatible";

/**
 * Every row the provider picker offers. The S3 presets are the choices (Custom
 * S3-compatible is one of them); every other provider offers itself first and
 * then its presets, so WebDAV stays selectable without Nextcloud or ownCloud.
 */
export function backupChoices(providers: BackupProviderDef[]): BackupChoice[] {
  const out: BackupChoice[] = [];
  for (const provider of providers) {
    const group = provider.id === "s3" ? S3_GROUP : provider.label;
    if (provider.id !== "s3" || provider.presets.length === 0) {
      out.push({ provider, preset: null, label: provider.label, group });
    }
    for (const preset of provider.presets) {
      out.push({ provider, preset, label: preset.label, group });
    }
  }
  return out;
}

export function providerLabel(
  providers: BackupProviderDef[],
  target: Pick<BackupTarget, "provider" | "preset">,
): string {
  const provider = providers.find((p) => p.id === target.provider);
  const preset = provider?.presets.find((p) => p.id === target.preset);
  return preset?.label ?? provider?.label ?? target.provider;
}

/** Fallback when the server does not name the command: the bare file name. */
export function restoreCommand(name: string): string {
  return `node scripts/restore-db.mjs --file=${name}`;
}

/** The SHA256:... fingerprint a failed SFTP test names, or null. */
export function offeredHostKey(
  result: BackupTargetTestResult | null,
): string | null {
  if (!result || result.ok) return null;
  return (
    result.hostKey?.fingerprint ??
    /SHA256:[A-Za-z0-9+/]{43}/.exec(result.error ?? "")?.[0] ??
    null
  );
}

// ---------------------------------------------------------------------------
// Reading the server's answers
// ---------------------------------------------------------------------------

type Raw = Record<string, unknown>;

const isObject = (v: unknown): v is Raw =>
  !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const strOrNull = (v: unknown): string | null =>
  typeof v === "string" && v ? v : null;
const numOrNull = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v) ? v : null;
const list = (v: unknown): Raw[] =>
  Array.isArray(v) ? v.filter(isObject) : [];

function toField(raw: Raw, forceKind?: "secret"): BackupFieldDef {
  const kind = forceKind ?? (str(raw.kind) as BackupFieldDef["kind"]);
  return {
    key: str(raw.name),
    label: str(raw.label),
    kind,
    required: raw.required === true,
    help: strOrNull(raw.help) ?? undefined,
    options: list(raw.options).map((o) => ({
      value: str(o.value),
      label: str(o.label),
    })),
  };
}

/**
 * The S3 preset decides the endpoint, the path style and (for a fixed-region
 * provider) the region, so the form only asks for what is left. Custom
 * S3-compatible has no endpoint pattern and asks for all of it.
 */
function s3Hidden(preset: Raw | undefined): string[] {
  if (!preset) return [];
  const endpoint = strOrNull(preset.endpoint);
  const hide: string[] = [];
  if (endpoint) hide.push("endpoint", "pathStyle");
  if (preset.regionRule === "fixed") hide.push("region");
  if (!endpoint?.includes("{accountId}")) hide.push("accountId");
  return hide;
}

function toProvider(raw: Raw, s3Presets: Raw[]): BackupProviderDef {
  const id = str(raw.id) as BackupProviderId;
  const config = list(raw.configFields);
  // A provider's presets are the options of its own "preset" select. The
  // generic WebDAV option is the provider itself, not a second choice.
  const presetField = config.find((f) => f.name === "preset");
  const presets = list(presetField?.options)
    .filter((o) => o.value !== "generic")
    .map((o): BackupPresetDef => {
      const s3 = id === "s3" ? s3Presets.find((p) => p.id === o.value) : null;
      return {
        id: str(o.value),
        label: str(o.label),
        help: s3 ? (strOrNull(s3.keysFrom) ?? undefined) : undefined,
        hide: s3 ? s3Hidden(s3) : undefined,
      };
    });
  return {
    id,
    label: str(raw.label),
    fields: [
      ...config.filter((f) => f.name !== "preset").map((f) => toField(f)),
      ...list(raw.secretFields).map((f) => toField(f, "secret")),
    ],
    presets,
  };
}

function toTarget(raw: Raw): BackupTarget {
  const config: Record<string, BackupFieldValue> = {};
  if (isObject(raw.config)) {
    for (const [k, v] of Object.entries(raw.config)) {
      if (
        typeof v === "string" ||
        typeof v === "number" ||
        typeof v === "boolean"
      ) {
        config[k] = v;
      }
    }
  }
  const state = raw.secret_state;
  return {
    id: Number(raw.id),
    name: str(raw.name),
    provider: str(raw.provider) as BackupProviderId,
    preset: strOrNull(raw.preset) ?? strOrNull(config.preset),
    config,
    secretLast4: strOrNull(raw.secret_last4),
    secretSaved: state === "ok",
    secretUnreadable: state === "unreadable",
    enabled: raw.enabled === true,
    allowPrivateNetwork: raw.allow_private_network === true,
    retentionKeepLast: numOrNull(raw.retention_keep_last),
    retentionDays: numOrNull(raw.retention_days),
    lastUploadAt: strOrNull(raw.last_upload_at),
    lastError: strOrNull(raw.last_error),
    lastErrorAt: strOrNull(raw.last_error_at),
  };
}

export function parseTargetsAnswer(raw: unknown): BackupTargetsAnswer {
  const body = isObject(raw) ? raw : {};
  const s3Presets = list(body.s3Presets);
  return {
    targets: list(body.targets).map(toTarget),
    providers: list(body.providers).map((p) => toProvider(p, s3Presets)),
    encryptionConfigured: body.encrypted === true,
    fallbackKey: body.fallbackKey === true,
    maxEnabled: numOrNull(body.maxEnabled) ?? 3,
  };
}

export function parseRemoteBackups(raw: unknown): RemoteBackup[] {
  return list(isObject(raw) ? raw.objects : null).map((o) => ({
    key: str(o.key) || str(o.name),
    name: str(o.name),
    sizeBytes: numOrNull(o.size) ?? 0,
    modifiedAt: strOrNull(o.modifiedAt),
  }));
}
