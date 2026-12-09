import { NextRequest } from "next/server";
import { getSession } from "@/lib/auth";
import pool from "@/lib/database/db";
import {
  ApiResponse,
  readJsonObject,
  withErrorHandling,
} from "@/lib/api/api-utils";
import { ERROR_MESSAGES } from "@/lib/config/constants";
import { refuseWhileImpersonating } from "@/lib/auth/impersonation-guard";
import {
  MAX_UI_STATE_BYTES,
  MAX_UI_STATE_TOURS,
  parseUiStateChange,
  readUiState,
  type UiStateChange,
} from "@/lib/account/ui-state";

/**
 * GET/PATCH /api/internal/account/ui-state
 *
 * The tour and getting-started state that follows an account across devices
 * (lib/account/ui-state.ts). The web app reads it from /auth/me; this GET is
 * for a caller that wants it alone. Session only: it is the web app's own
 * state, and internal routes never take an API key.
 */

export const GET = withErrorHandling(async () => {
  const session = await getSession();
  if (!session) return ApiResponse.unauthorized(ERROR_MESSAGES.UNAUTHORIZED);

  const result = await pool.query<{ ui_state: unknown }>(
    "SELECT ui_state FROM users WHERE id = $1",
    [session.userId],
  );
  return ApiResponse.success({
    uiState: readUiState(result.rows[0]?.ui_state),
  });
});

/**
 * The new value for one change, as an expression over the row's own
 * ui_state. jsonb_set on the one path rather than a read-modify-write of the
 * whole object, so two tabs finishing two different tours both persist: the
 * second UPDATE waits for the first and is evaluated against the row it left.
 * jsonb_set does not create a missing parent, so the map is put in first.
 */
function nextStateSql(change: UiStateChange): {
  expr: string;
  params: unknown[];
} {
  switch (change.kind) {
    case "tour":
      return {
        expr: `jsonb_set(ui_state || jsonb_build_object('tours', COALESCE(ui_state->'tours', '{}'::jsonb)), ARRAY['tours', $2::text], to_jsonb($3::text))`,
        params: [change.tour, change.state],
      };
    case "tourHint":
      return {
        expr: `jsonb_set(ui_state || jsonb_build_object('tourHints', COALESCE(ui_state->'tourHints', '{}'::jsonb)), ARRAY['tourHints', $2::text], 'true'::jsonb)`,
        params: [change.tour],
      };
    case "checklistDismissed":
      return {
        expr: `ui_state || jsonb_build_object('checklistDismissed', $2::boolean)`,
        params: [change.value],
      };
  }
}

export const PATCH = withErrorHandling(async (request: NextRequest) => {
  const session = await getSession();
  if (!session) return ApiResponse.unauthorized(ERROR_MESSAGES.UNAUTHORIZED);
  const refused = refuseWhileImpersonating(
    session,
    "Changing the account's tour and checklist state",
  );
  if (refused) return refused;

  const body = await readJsonObject(request);
  if (!body.ok) return body.response;
  const parsed = parseUiStateChange(body.data);
  if (!parsed.ok) return ApiResponse.badRequest(parsed.error);

  const { expr, params } = nextStateSql(parsed.change);
  // The limits are checked on the value being written, in the same statement,
  // so a concurrent write cannot slip the state past them.
  const result = await pool.query<{ ui_state: unknown }>(
    `UPDATE users SET ui_state = ${expr}
      WHERE id = $1
        AND (SELECT count(*) FROM jsonb_object_keys(COALESCE((${expr})->'tours', '{}'::jsonb))) <= ${MAX_UI_STATE_TOURS}
        AND (SELECT count(*) FROM jsonb_object_keys(COALESCE((${expr})->'tourHints', '{}'::jsonb))) <= ${MAX_UI_STATE_TOURS}
        AND octet_length((${expr})::text) <= ${MAX_UI_STATE_BYTES}
      RETURNING ui_state`,
    [session.userId, ...params],
  );
  if (result.rows.length === 0) {
    return ApiResponse.badRequest(
      "The tour state is full. Nothing was changed.",
    );
  }
  return ApiResponse.success({ uiState: readUiState(result.rows[0].ui_state) });
});
