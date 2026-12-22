import { it, expect, afterAll, beforeEach } from "vitest";
import pool from "@/lib/database/db";
import {
  checkAccessRules,
  clearAccessRulesCache,
} from "@/lib/scanner/access-rules";
import { describeIntegration, unique } from "./_db";

/**
 * A url rule covers the domain and every label under it, and no domain that
 * merely ends in the same letters. That is a LIKE '%.' || value in SQL, so a
 * faked pool answers a weakened pattern (a bare suffix match, or one that
 * stops at the first label) exactly as it answers this one.
 */
const DOMAIN = `${unique("rule").replace(/[^a-z0-9]/g, "")}.example`;

describeIntegration("a url rule against subdomains and look-alikes", () => {
  beforeEach(async () => {
    clearAccessRulesCache();
    await pool.query(
      `INSERT INTO access_rules (rule_type, value_type, value, reason)
       VALUES ('blacklist', 'url', $1, 'abuse report')
       ON CONFLICT (rule_type, value_type, value) DO UPDATE SET is_active = true`,
      [DOMAIN],
    );
  });

  afterAll(async () => {
    await pool.query(
      `DELETE FROM access_rules
        WHERE rule_type = 'blacklist' AND value_type = 'url' AND value = $1`,
      [DOMAIN],
    );
    clearAccessRulesCache();
  });

  it("refuses the domain itself and a subdomain several labels down", async () => {
    for (const url of [`https://${DOMAIN}/`, `https://a.b.${DOMAIN}/`]) {
      const r = await checkAccessRules(url, { resolvedAddresses: [] });
      expect(r.allowed, url).toBe(false);
      expect(r.matchedValue).toBe(DOMAIN);
    }
  });

  it("allows a different domain whose name only ends with the rule's text", async () => {
    const r = await checkAccessRules(`https://not${DOMAIN}/`, {
      resolvedAddresses: [],
    });
    expect(r.allowed).toBe(true);
  });
});
