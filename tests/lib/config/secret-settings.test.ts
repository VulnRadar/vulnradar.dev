import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { encryptApiKey } from "@/lib/auth/crypto";
import {
  SEALED_SETTING_PREFIX,
  isSealedSetting,
  openSetting,
  sealSetting,
} from "@/lib/config/secret-settings";

/**
 * The seal for secret system_settings (enc-1). Real AES-GCM under test keys:
 * nothing here is mocked, because what matters is that what sealSetting wrote
 * is exactly what openSetting can read back, and nothing else.
 */

const CURRENT = "c3".repeat(32);
const PREVIOUS = "d4".repeat(32);
const saved = {
  current: process.env.API_KEY_ENCRYPTION_KEY,
  previous: process.env.PREVIOUS_API_KEY_ENCRYPTION_KEY,
};

function restore(name: string, value: string | undefined) {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

beforeEach(() => {
  process.env.API_KEY_ENCRYPTION_KEY = CURRENT;
  delete process.env.PREVIOUS_API_KEY_ENCRYPTION_KEY;
});

afterEach(() => {
  restore("API_KEY_ENCRYPTION_KEY", saved.current);
  restore("PREVIOUS_API_KEY_ENCRYPTION_KEY", saved.previous);
});

describe("sealSetting", () => {
  it("writes an enc:v1: value that is not the plaintext and opens back to it", () => {
    const plain = "https://discord.test/api/webhooks/1/abcdefTOKEN";
    const sealed = sealSetting(plain);
    expect(sealed.startsWith(SEALED_SETTING_PREFIX)).toBe(true);
    expect(sealed).not.toContain("abcdefTOKEN");
    expect(isSealedSetting(sealed)).toBe(true);
    expect(openSetting(sealed)).toBe(plain);
  });

  it("uses a fresh IV, so the same secret saved twice is stored differently", () => {
    expect(sealSetting("same")).not.toBe(sealSetting("same"));
  });

  it("keeps '' as '', so a cleared secret still reads as unset", () => {
    expect(sealSetting("")).toBe("");
    expect(openSetting("")).toBe("");
  });

  it("stores the plaintext when no encryption key is configured", () => {
    delete process.env.API_KEY_ENCRYPTION_KEY;
    expect(sealSetting("oidc-secret")).toBe("oidc-secret");
  });

  it("refuses a malformed key rather than storing the credential in the clear", () => {
    process.env.API_KEY_ENCRYPTION_KEY = "not-a-key";
    expect(() => sealSetting("oidc-secret")).toThrow();
  });
});

describe("openSetting", () => {
  it("returns a legacy plaintext row as it is", () => {
    expect(openSetting("legacy-plain-secret")).toBe("legacy-plain-secret");
  });

  it("does not take an unprefixed value that happens to be valid ciphertext for a sealed one", () => {
    const bare = encryptApiKey("inner");
    expect(openSetting(bare)).toBe(bare);
  });

  it("opens a value sealed under the previous key during a rotation", () => {
    process.env.API_KEY_ENCRYPTION_KEY = PREVIOUS;
    const sealed = sealSetting("rotated");
    process.env.API_KEY_ENCRYPTION_KEY = CURRENT;
    process.env.PREVIOUS_API_KEY_ENCRYPTION_KEY = PREVIOUS;
    expect(openSetting(sealed)).toBe("rotated");
  });

  it("returns null for ciphertext under a key it does not hold", () => {
    process.env.API_KEY_ENCRYPTION_KEY = PREVIOUS;
    const sealed = sealSetting("foreign");
    process.env.API_KEY_ENCRYPTION_KEY = CURRENT;
    expect(openSetting(sealed)).toBeNull();
  });

  it("returns null for a sealed value with no key configured at all", () => {
    const sealed = sealSetting("needs-a-key");
    delete process.env.API_KEY_ENCRYPTION_KEY;
    expect(openSetting(sealed)).toBeNull();
  });

  it("returns null for a damaged sealed value", () => {
    expect(openSetting(`${SEALED_SETTING_PREFIX}AAAA`)).toBeNull();
  });
});
