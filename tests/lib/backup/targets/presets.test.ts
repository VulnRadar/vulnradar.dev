import { describe, expect, it } from "vitest";
import {
  S3_PRESETS,
  findS3Preset,
  resolveS3Location,
} from "@/lib/backup/targets/presets";
import { s3Provider } from "@/lib/backup/targets/s3";

const R2_ACCOUNT = "0123456789abcdef0123456789abcdef";

function sampleConfig(id: string) {
  const preset = findS3Preset(id)!;
  return {
    preset: id,
    region: preset.sampleRegion ?? "us-east-1",
    accountId: R2_ACCOUNT,
    endpoint: "https://storage.example.com:9000",
    bucket: "backups",
    accessKeyId: "AKIAEXAMPLE",
  };
}

describe("S3 presets", () => {
  it.each(S3_PRESETS.map((p) => [p.id]))(
    "%s gives a valid endpoint for a sample region and bucket",
    (id) => {
      const loc = resolveS3Location(sampleConfig(id));
      const url = new URL(loc.origin);
      expect(url.protocol).toBe("https:");
      expect(url.pathname).toBe("/");
      expect(url.host).not.toMatch(/[{}]/);
      expect(loc.region).toMatch(/^[a-z0-9-]+$/);
      expect(s3Provider.validate!(sampleConfig(id))).toBeNull();
    },
  );

  it("names no Google storage, which is entered as Custom S3-compatible", () => {
    for (const p of S3_PRESETS) {
      expect(`${p.id} ${p.label} ${p.endpoint ?? ""}`).not.toMatch(
        /google|gcs|googleapis/i,
      );
    }
    expect(findS3Preset("custom")).toBeDefined();
  });

  it("keeps the list the plan names", () => {
    expect(S3_PRESETS.map((p) => p.id)).toEqual([
      "aws",
      "cloudflare-r2",
      "backblaze-b2",
      "wasabi",
      "minio",
      "digitalocean-spaces",
      "akamai-linode",
      "hetzner",
      "scaleway",
      "ovhcloud",
      "vultr",
      "idrive-e2",
      "storj",
      "custom",
    ]);
  });

  it("fills the region into both the host and the signature where they are the same", () => {
    expect(resolveS3Location({ preset: "aws", region: "eu-west-2" })).toEqual({
      origin: "https://s3.eu-west-2.amazonaws.com",
      region: "eu-west-2",
      pathStyle: false,
    });
  });

  it("signs a fixed region where the endpoint names a location", () => {
    expect(
      resolveS3Location({ preset: "digitalocean-spaces", region: "fra1" }),
    ).toEqual({
      origin: "https://fra1.digitaloceanspaces.com",
      region: "us-east-1",
      pathStyle: false,
    });
    expect(
      resolveS3Location({ preset: "cloudflare-r2", accountId: R2_ACCOUNT }),
    ).toMatchObject({ region: "auto", pathStyle: true });
  });

  it("refuses a region that would change the host", () => {
    expect(() =>
      resolveS3Location({ preset: "aws", region: "evil.com/x" }),
    ).toThrow(/region/);
    expect(() =>
      resolveS3Location({ preset: "cloudflare-r2", accountId: "nope" }),
    ).toThrow(/account ID/);
  });

  it("takes a custom endpoint as is, with path-style by choice, and refuses a path on it", () => {
    expect(
      resolveS3Location({
        preset: "custom",
        endpoint: "http://10.0.0.5:9000",
        pathStyle: false,
      }),
    ).toEqual({
      origin: "http://10.0.0.5:9000",
      region: "us-east-1",
      pathStyle: false,
    });
    expect(() =>
      resolveS3Location({
        preset: "custom",
        endpoint: "https://s3.example.com/bucket",
      }),
    ).toThrow(/without a path/);
    expect(() => resolveS3Location({ preset: "minio" })).toThrow(/endpoint/);
  });
});
