/**
 * S3-compatible providers as data on top of the one S3 client: where the
 * endpoint is, which region the signature names, whether the bucket goes in
 * the path, and where in the provider's console the keys come from. A preset
 * never adds a code path; Custom S3-compatible is the same client with the
 * endpoint typed in.
 *
 * Region rules, because providers disagree on what "region" means:
 * - "required": the region is part of the endpoint and is also what is signed.
 * - "location": the endpoint names a location (a cluster or a data centre)
 *   and the signature names `signingRegion`, which the provider ignores.
 * - "fixed": there is no choice; `signingRegion` is signed.
 * - "custom": the admin types the endpoint and the region.
 *
 * Google Cloud Storage is deliberately absent (owner decision, 2026-12-08). Its
 * S3 interoperability still works as Custom S3-compatible.
 *
 * Client-safe: the admin panel fills its form from this list.
 */

export type RegionRule = "required" | "location" | "fixed" | "custom";

export interface S3Preset {
  id: string;
  label: string;
  /** https URL with {region} and, for R2, {accountId}. Null for custom. */
  endpoint: string | null;
  regionRule: RegionRule;
  /** What the signature names when the admin does not choose a region. */
  signingRegion?: string;
  /** An example the form shows, and the tests build an endpoint with. */
  sampleRegion?: string;
  pathStyle: boolean;
  /** Where in the provider's console the access key and secret are made. */
  keysFrom: string;
}

export const S3_PRESETS: readonly S3Preset[] = [
  {
    id: "aws",
    label: "Amazon S3",
    endpoint: "https://s3.{region}.amazonaws.com",
    regionRule: "required",
    sampleRegion: "eu-central-1",
    pathStyle: false,
    keysFrom:
      "IAM console, Users, your backup user, Security credentials, Create access key.",
  },
  {
    id: "cloudflare-r2",
    label: "Cloudflare R2",
    endpoint: "https://{accountId}.r2.cloudflarestorage.com",
    regionRule: "fixed",
    signingRegion: "auto",
    pathStyle: true,
    keysFrom:
      "Cloudflare dashboard, R2, Manage API tokens, Create API token. The account ID is on the R2 overview page.",
  },
  {
    id: "backblaze-b2",
    label: "Backblaze B2",
    endpoint: "https://s3.{region}.backblazeb2.com",
    regionRule: "required",
    sampleRegion: "us-west-004",
    pathStyle: false,
    keysFrom:
      "Backblaze, Application Keys, Add a New Application Key. The keyID is the access key; the region is in the bucket's S3 endpoint.",
  },
  {
    id: "wasabi",
    label: "Wasabi",
    endpoint: "https://s3.{region}.wasabisys.com",
    regionRule: "required",
    sampleRegion: "eu-central-1",
    pathStyle: false,
    keysFrom: "Wasabi console, Access Keys, Create New Access Key.",
  },
  {
    id: "minio",
    label: "MinIO",
    endpoint: null,
    regionRule: "custom",
    signingRegion: "us-east-1",
    pathStyle: true,
    keysFrom:
      "MinIO Console, Access Keys, Create access key. A MinIO on your own network needs private network addresses allowed by a super admin.",
  },
  {
    id: "digitalocean-spaces",
    label: "DigitalOcean Spaces",
    endpoint: "https://{region}.digitaloceanspaces.com",
    regionRule: "location",
    signingRegion: "us-east-1",
    sampleRegion: "fra1",
    pathStyle: false,
    keysFrom: "DigitalOcean control panel, Spaces Object Storage, Access Keys.",
  },
  {
    id: "akamai-linode",
    label: "Akamai (Linode) Object Storage",
    endpoint: "https://{region}.linodeobjects.com",
    regionRule: "required",
    sampleRegion: "eu-central-1",
    pathStyle: false,
    keysFrom:
      "Akamai Cloud Manager, Object Storage, Access Keys, Create Access Key.",
  },
  {
    id: "hetzner",
    label: "Hetzner Object Storage",
    endpoint: "https://{region}.your-objectstorage.com",
    regionRule: "required",
    sampleRegion: "fsn1",
    pathStyle: false,
    keysFrom: "Hetzner Cloud Console, your project, Security, S3 credentials.",
  },
  {
    id: "scaleway",
    label: "Scaleway Object Storage",
    endpoint: "https://s3.{region}.scw.cloud",
    regionRule: "required",
    sampleRegion: "fr-par",
    pathStyle: false,
    keysFrom: "Scaleway console, IAM, API keys, Generate API key.",
  },
  {
    id: "ovhcloud",
    label: "OVHcloud Object Storage",
    endpoint: "https://s3.{region}.io.cloud.ovh.net",
    regionRule: "required",
    sampleRegion: "gra",
    pathStyle: false,
    keysFrom:
      "OVHcloud Control Panel, Public Cloud, Object Storage, S3 users, Generate S3 credentials.",
  },
  {
    id: "vultr",
    label: "Vultr Object Storage",
    endpoint: "https://{region}.vultrobjects.com",
    regionRule: "location",
    signingRegion: "us-east-1",
    sampleRegion: "ams1",
    pathStyle: false,
    keysFrom:
      "Vultr customer portal, Object Storage, your subscription, Overview. The hostname's first part is the location.",
  },
  {
    id: "idrive-e2",
    label: "IDrive e2",
    endpoint: null,
    regionRule: "custom",
    signingRegion: "us-east-1",
    pathStyle: true,
    keysFrom:
      "IDrive e2 dashboard, Access Keys, Create Access Key. The endpoint is shown beside your region under Regions.",
  },
  {
    id: "storj",
    label: "Storj (S3 gateway)",
    endpoint: "https://gateway.storjshare.io",
    regionRule: "fixed",
    signingRegion: "us-east-1",
    pathStyle: true,
    keysFrom:
      "Storj console, Access Keys, New Access Key, S3 Credentials. Use the hosted gateway endpoint it shows.",
  },
  {
    id: "custom",
    label: "Custom S3-compatible",
    endpoint: null,
    regionRule: "custom",
    signingRegion: "us-east-1",
    pathStyle: true,
    keysFrom: "Wherever your provider issues S3 access keys.",
  },
];

export function findS3Preset(id: unknown): S3Preset | undefined {
  return S3_PRESETS.find((p) => p.id === id);
}

/** Region labels a host can carry: letters, digits and hyphens only. */
const REGION_RE = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;
const ACCOUNT_RE = /^[a-f0-9]{32}$/;

export interface ResolvedS3Location {
  /** Scheme, host and port, no path. */
  origin: string;
  region: string;
  pathStyle: boolean;
}

/**
 * Where a config's requests go. Throws an Error with a message the admin can
 * act on when a preset is missing what it needs.
 */
export function resolveS3Location(config: {
  preset?: unknown;
  endpoint?: unknown;
  region?: unknown;
  accountId?: unknown;
  pathStyle?: unknown;
}): ResolvedS3Location {
  const preset = findS3Preset(config.preset ?? "custom");
  if (!preset) throw new Error("Unknown storage preset.");
  const region = typeof config.region === "string" ? config.region.trim() : "";

  let endpoint: string;
  if (preset.endpoint === null) {
    endpoint =
      typeof config.endpoint === "string" ? config.endpoint.trim() : "";
    if (!endpoint) throw new Error("Enter the endpoint URL.");
    if (region && !REGION_RE.test(region)) {
      throw new Error("The region can hold letters, digits and hyphens only.");
    }
  } else {
    endpoint = preset.endpoint;
    if (endpoint.includes("{region}")) {
      if (!REGION_RE.test(region)) {
        throw new Error(
          `Enter the ${preset.regionRule === "location" ? "location" : "region"}, for example ${preset.sampleRegion}.`,
        );
      }
      endpoint = endpoint.replace("{region}", region);
    }
    if (endpoint.includes("{accountId}")) {
      const account =
        typeof config.accountId === "string"
          ? config.accountId.trim().toLowerCase()
          : "";
      if (!ACCOUNT_RE.test(account)) {
        throw new Error("Enter the 32-character account ID.");
      }
      endpoint = endpoint.replace("{accountId}", account);
    }
  }

  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    throw new Error("The endpoint is not a valid URL.");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new Error("The endpoint must be an https URL.");
  }
  if (url.pathname !== "/" || url.search || url.hash) {
    throw new Error(
      "Enter the endpoint without a path; the bucket has its own field.",
    );
  }

  const signingRegion =
    preset.regionRule === "required"
      ? region
      : preset.regionRule === "custom"
        ? region || preset.signingRegion || "us-east-1"
        : (preset.signingRegion ?? "us-east-1");
  const pathStyle =
    preset.regionRule === "custom" && typeof config.pathStyle === "boolean"
      ? config.pathStyle
      : preset.pathStyle;

  return { origin: url.origin, region: signingRegion, pathStyle };
}
