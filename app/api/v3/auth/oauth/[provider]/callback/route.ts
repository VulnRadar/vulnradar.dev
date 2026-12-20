// The v3 spelling of the sign-in callback, still registered in provider
// consoles set up before 4.0. Answered directly by the same handler, which
// repeats this address in the token exchange and notes the call. Retires
// with v3.
export { GET } from "@/app/api/auth/oauth/[provider]/callback/route";
