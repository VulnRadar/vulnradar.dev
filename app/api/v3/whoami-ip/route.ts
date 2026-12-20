// The v3 spelling of GET /api/whoami-ip, still named by
// NEXT_PUBLIC_IPV4_ECHO_URL on instances set up before 4.0. Answered by the
// same handler, which notes the call. Retires with v3.
export { GET } from "@/app/api/whoami-ip/route";
