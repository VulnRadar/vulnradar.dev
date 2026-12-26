/**
 * Seed data that both the boot path and `npm run db:create` insert.
 *
 * Not schema, so it is not a SchemaStep: register() seeds after the schema is
 * applied, and db:create seeds only when it is NOT copying badges out of a
 * source database (copying the source's rows and then seeding would leave
 * user_badges pointing at badge ids that no longer mean the same thing).
 *
 * It lives here because the two paths had drifted into two different badge
 * sets: the boot path seeded eight badges, db:create seeded six, and the four
 * names they shared disagreed on icon, colour and priority. A database cloned
 * with db:create therefore rendered different badges than the same database
 * booted. One definition, both callers.
 *
 * No Staff badge: a staff role already shows its own STAFF tag beside the name,
 * and a badge listed here comes back at the next boot after staff delete it.
 */
export const DEFAULT_BADGES_SQL = `
  INSERT INTO badges (name, display_name, description, icon, color, priority, is_limited)
  VALUES
    ('beta_tester', 'Beta Tester', 'Early beta program participant', 'flask', '#10b981', 10, true),
    ('early_supporter', 'Early Supporter', 'Supported the project early on', 'heart', '#ec4899', 9, true),
    ('founder', 'Founder', 'Original founding member', 'crown', '#f59e0b', 20, true),
    ('contributor', 'Contributor', 'Open source contributor', 'code', '#8b5cf6', 8, false),
    ('bug_hunter', 'Bug Hunter', 'Found and reported bugs', 'bug', '#ef4444', 7, false),
    ('verified', 'Verified', 'Verified account', 'badge-check', '#3b82f6', 5, false),
    ('premium', 'Premium', 'Premium subscription member', 'star', '#fbbf24', 6, false)
  ON CONFLICT (name) DO NOTHING;
`;

/**
 * The referral program's badge (lib/referrals/code.ts awards it on joining).
 * Boot only, after the set above. The boot that first adds it also gives it to
 * everyone already in the program; later boots add nothing, so a badge staff
 * took away stays away.
 */
export const REFERRAL_BADGE_SQL = `
  WITH added AS (
    INSERT INTO badges (name, display_name, description, icon, color, priority, is_limited)
    VALUES ('referral_partner', 'Referral Partner', 'Member of the referral program', 'gift', '#f97316', 8, false)
    ON CONFLICT (name) DO NOTHING
    RETURNING id
  )
  INSERT INTO user_badges (user_id, badge_id)
  SELECT rc.user_id, added.id FROM referral_codes rc CROSS JOIN added
   WHERE rc.left_at IS NULL AND rc.disabled_at IS NULL
  ON CONFLICT DO NOTHING;
`;
