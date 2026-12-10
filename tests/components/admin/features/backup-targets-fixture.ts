/**
 * What GET /api/internal/admin/backup/targets answers, written the way the
 * route writes it (backup-targets-core builds it): rows in database column
 * names, each provider's config and secret fields, and the S3 presets.
 */

export const S3_PRESET_LABELS = [
  ["aws", "Amazon S3"],
  ["cloudflare-r2", "Cloudflare R2"],
  ["backblaze-b2", "Backblaze B2"],
  ["wasabi", "Wasabi"],
  ["minio", "MinIO"],
  ["digitalocean-spaces", "DigitalOcean Spaces"],
  ["akamai-linode", "Akamai (Linode) Object Storage"],
  ["hetzner", "Hetzner Object Storage"],
  ["scaleway", "Scaleway"],
  ["ovhcloud", "OVHcloud"],
  ["vultr", "Vultr"],
  ["idrive-e2", "IDrive e2"],
  ["storj", "Storj (S3 gateway)"],
  ["custom", "Custom S3-compatible"],
] as const;

const field = (
  name: string,
  label: string,
  kind: string,
  extra: Record<string, unknown> = {},
) => ({ name, label, kind, ...extra });

export const RAW_PROVIDERS = [
  {
    id: "s3",
    label: "S3-compatible storage",
    configFields: [
      field("preset", "Provider", "select", {
        required: true,
        options: S3_PRESET_LABELS.map(([value, label]) => ({ value, label })),
      }),
      field("endpoint", "Endpoint", "text"),
      field("region", "Region", "text"),
      field("accountId", "Account ID", "text"),
      field("bucket", "Bucket", "text", { required: true }),
      field("prefix", "Folder in the bucket", "text"),
      field("pathStyle", "Path-style addressing", "boolean"),
      field("accessKeyId", "Access key ID", "text", { required: true }),
    ],
    secretFields: [
      field("secretAccessKey", "Secret access key", "secret", {
        required: true,
      }),
    ],
  },
  {
    id: "azure_blob",
    label: "Azure Blob Storage",
    configFields: [
      field("account", "Storage account", "text", { required: true }),
      field("container", "Container", "text", { required: true }),
    ],
    secretFields: [
      field("accountKey", "Account key", "secret"),
      field("sasToken", "SAS token", "secret"),
    ],
  },
  {
    id: "sftp",
    label: "SFTP",
    configFields: [
      field("host", "Host", "text", { required: true }),
      field("port", "Port", "number"),
      field("username", "User name", "text", { required: true }),
      field("hostKeyFingerprint", "Host key fingerprint", "text"),
    ],
    secretFields: [field("password", "Password", "secret")],
  },
  {
    id: "webdav",
    label: "WebDAV",
    configFields: [
      field("preset", "Server", "select", {
        options: [
          { value: "generic", label: "Other WebDAV server" },
          { value: "nextcloud", label: "Nextcloud" },
          { value: "owncloud", label: "ownCloud" },
        ],
      }),
      field("baseUrl", "Server address", "text", { required: true }),
      field("username", "User name", "text", { required: true }),
    ],
    secretFields: [field("password", "Password", "secret", { required: true })],
  },
];

export const RAW_S3_PRESETS = [
  {
    id: "cloudflare-r2",
    label: "Cloudflare R2",
    endpoint: "https://{accountId}.r2.cloudflarestorage.com",
    regionRule: "fixed",
    pathStyle: true,
    keysFrom: "Cloudflare dashboard, R2, Manage API tokens.",
  },
  {
    id: "minio",
    label: "MinIO",
    endpoint: null,
    regionRule: "custom",
    pathStyle: true,
    keysFrom: "Your MinIO console, Access Keys.",
  },
  {
    id: "wasabi",
    label: "Wasabi",
    endpoint: "https://s3.{region}.wasabisys.com",
    regionRule: "required",
    pathStyle: false,
    keysFrom: "Wasabi console, Access Keys.",
  },
];

export const RAW_TARGET = {
  id: 7,
  name: "Offsite R2",
  provider: "s3",
  preset: "cloudflare-r2",
  config: {
    preset: "cloudflare-r2",
    accountId: "acct123",
    bucket: "vr",
    accessKeyId: "AKIA",
  },
  secret_last4: "1a2b",
  secret_state: "ok",
  enabled: true,
  allow_private_network: false,
  retention_keep_last: 14,
  retention_days: null,
  last_upload_at: "2026-12-01T03:00:00.000Z",
  last_error: null,
  last_error_at: null,
};

export function answer(
  over: {
    targets?: unknown[];
    encrypted?: boolean;
    fallbackKey?: boolean;
  } = {},
) {
  return {
    targets: [RAW_TARGET],
    providers: RAW_PROVIDERS,
    s3Presets: RAW_S3_PRESETS,
    maxEnabled: 3,
    encrypted: true,
    fallbackKey: false,
    ...over,
  };
}

interface Reply {
  status?: number;
  body: unknown;
}

type Handler = (body: unknown, url: string) => Reply | Promise<Reply>;

/** Routes keyed by "METHOD path". Records every call as [key, parsed body]. */
export function mockApi(routes: Record<string, Handler>) {
  const calls: [string, unknown][] = [];
  const fn = async (input: unknown, init?: RequestInit) => {
    const url = String(input);
    const path = url.split("?")[0];
    const key = `${init?.method ?? "GET"} ${path}`;
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push([key, body]);
    const handler = routes[key];
    if (!handler) return new Response("{}", { status: 404 });
    const out = await handler(body, url);
    return new Response(JSON.stringify(out.body), {
      status: out.status ?? 200,
      headers: { "content-type": "application/json" },
    });
  };
  return { fn, calls };
}
