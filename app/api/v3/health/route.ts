// The v3 spelling of GET /api/health/ready, for container health checks and
// load balancers configured before 4.0. Retires with v3.
export { GET } from "@/app/api/health/ready/route";

export const dynamic = "force-dynamic";
export const revalidate = 0;
