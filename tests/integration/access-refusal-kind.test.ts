import { it, expect, afterAll, beforeEach } from "vitest";
import pool from "@/lib/database/db";
import {
  checkAccessRules,
  clearAccessRulesCache,
} from "@/lib/scanner/access-rules";
import { blockDomain } from "@/lib/domains/owner-control";
import { describeIntegration, createUser, unique } from "./_db";

/**
 * Which kind of blocklist rule refused a target, read off the row Postgres
 * returns. A verified owner's block and an admin's block are the same table
 * and the same shape; only the description blockDomain writes tells them
 * apart, so this needs the real row the real insert leaves behind.
 */
const OWNED = `${unique("owned")}.example`;
const ADMIN = `${unique("admin")}.example`;

describeIntegration("the kind of rule a refusal names", () => {
  beforeEach(() => {
    clearAccessRulesCache();
  });

  afterAll(async () => {
    await pool.query(
      `DELETE FROM access_rules
        WHERE rule_type = 'blacklist' AND value_type = 'url'
          AND value = ANY($1::text[])`,
      [[OWNED, ADMIN]],
    );
    clearAccessRulesCache();
  });

  it("names a verified owner's block BLOCKED_BY_OWNER", async () => {
    const owner = await createUser();
    await blockDomain(OWNED, owner.id, "we scan it ourselves");

    const result = await checkAccessRules(`https://${OWNED}/`, {
      resolvedAddresses: [],
    });
    expect(result.allowed).toBe(false);
    expect(result.refusal).toBe("BLOCKED_BY_OWNER");
  });

  it("names an admin's block BLOCKED_BY_ADMIN", async () => {
    await pool.query(
      `INSERT INTO access_rules (rule_type, value_type, value, description, reason)
       VALUES ('blacklist', 'url', $1, 'Added by staff', 'abuse report')`,
      [ADMIN],
    );

    const result = await checkAccessRules(`https://${ADMIN}/`, {
      resolvedAddresses: [],
    });
    expect(result.allowed).toBe(false);
    expect(result.refusal).toBe("BLOCKED_BY_ADMIN");
  });
});
