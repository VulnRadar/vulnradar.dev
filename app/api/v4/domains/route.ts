import { NextResponse, type NextRequest } from "next/server";
import { API_KEY_SCOPES } from "@/lib/api/api-key-scopes";
import {
  ApiResponse,
  readJsonObject,
  withErrorHandling,
} from "@/lib/api/api-utils";
import { versioned } from "@/lib/api/v4/wrap";
import {
  addDomain,
  domainAddRefusal,
  listDomains,
  type DomainFailure,
} from "@/lib/domains/domain-service";
import { publicDomain } from "@/lib/domains/public-domain";
import { authenticateHistoryCaller, completeCall } from "@/lib/history/caller";

const refused = (request: Request, { error, status }: DomainFailure) =>
  ApiResponse.fail({ message: error, status, request });

export const GET = versioned(
  "domains.list",
  withErrorHandling(async (request: NextRequest) => {
    const authenticated = await authenticateHistoryCaller(
      request,
      API_KEY_SCOPES.DOMAIN_READ,
    );
    if (!authenticated.ok) return authenticated.response;
    const { caller } = authenticated;

    const rows = await listDomains(caller.userId);
    return completeCall(
      caller,
      NextResponse.json({
        domains: rows.map((row) => publicDomain(row, caller)),
      }),
    );
  }),
);

export const POST = versioned(
  "domains.create",
  withErrorHandling(async (request: NextRequest) => {
    const authenticated = await authenticateHistoryCaller(
      request,
      API_KEY_SCOPES.DOMAIN_WRITE,
    );
    if (!authenticated.ok) return authenticated.response;
    const { caller } = authenticated;

    const refusal = await domainAddRefusal(caller.userId);
    if (refusal) return refused(request, refusal);

    const parsed = await readJsonObject(request);
    if (!parsed.ok) return parsed.response;
    const added = await addDomain(caller.userId, parsed.data.domain);
    if (!added.ok) return refused(request, added);

    // The caller's own row with the feature on: verified is all it takes.
    const row = {
      ...added.row,
      usableForScanning: added.row.status === "verified",
    };
    return completeCall(
      caller,
      NextResponse.json(publicDomain(row, caller), {
        status: added.created ? 201 : 200,
      }),
    );
  }),
);
