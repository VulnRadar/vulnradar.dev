/**
 * The shape every off-site backup destination implements.
 *
 * A provider is a form (its config and secret fields, which the admin panel
 * renders and the routes validate against) plus a connect() that turns a
 * saved or draft target into a client with four operations. The probe that
 * tests a target is written once in ./index.ts on top of those four, so every
 * provider is tested the same way.
 *
 * Client-safe types only: no node imports, so the admin panel can render the
 * forms from the same definitions the server validates with.
 */

export type BackupTargetProviderId = "s3" | "azure_blob" | "sftp" | "webdav";

export type FieldKind = "text" | "number" | "boolean" | "secret" | "select";

export interface ProviderField {
  name: string;
  label: string;
  kind: FieldKind;
  required?: boolean;
  help?: string;
  options?: readonly { value: string; label: string }[];
}

/** One backup as the remote end lists it. */
export interface RemoteObject {
  /** The object's key or path relative to the target's root, prefix included. */
  key: string;
  /** The last segment of the key: the backup's file name. */
  name: string;
  size: number;
  /** ISO time the remote end reports, or null when it reports none. */
  modifiedAt: string | null;
}

/**
 * A body to upload. The digests are taken before the request starts because
 * S3 signs the SHA-256 and every provider checks Content-MD5 against what
 * arrives, so a corrupted transfer is refused by the server rather than stored.
 */
export interface UploadBody {
  size: number;
  sha256: Buffer;
  md5: Buffer;
  /** A fresh stream of the bytes on every call. */
  open: () => ReadableStream<Uint8Array>;
}

export interface TargetClient {
  upload(body: UploadBody, key: string): Promise<void>;
  /** Every object under `prefix` (a folder: "" for the target's root). */
  list(prefix: string): Promise<RemoteObject[]>;
  download(key: string): Promise<{
    body: ReadableStream<Uint8Array>;
    size: number | null;
  }>;
  remove(key: string): Promise<void>;
}

/** What connect() gets: the non-secret config and the opened secrets. */
export interface TargetSettings {
  config: Record<string, unknown>;
  secrets: Record<string, string>;
  allowPrivateNetwork: boolean;
}

export interface BackupTargetProvider {
  id: BackupTargetProviderId;
  label: string;
  configFields: readonly ProviderField[];
  secretFields: readonly ProviderField[];
  /**
   * Checks the parts of a config the field list cannot (a preset that needs
   * an account id, an endpoint that must be a URL). Returns the message, or
   * null when the config is usable.
   */
  validate?(config: Record<string, unknown>): string | null;
  /**
   * Which secret fields are enough on their own. Azure takes an account key OR
   * a SAS token, so neither is `required`; this says one of them must be set.
   */
  secretsComplete?(secrets: Record<string, string>): boolean;
  connect(settings: TargetSettings): TargetClient;
}

/** Thrown for a refusal the admin should read as it is. */
export class BackupTargetError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BackupTargetError";
  }
}
