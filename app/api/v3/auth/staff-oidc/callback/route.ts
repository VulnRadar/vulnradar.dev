// The v3 spelling of the staff sign-on callback, still registered with
// identity providers set up before 4.0. Answered directly by the same handler,
// which repeats this address in the token exchange and notes the call.
// Retires with v3.
export { GET } from "@/app/api/auth/staff-oidc/callback/route";
