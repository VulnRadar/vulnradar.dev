// The v3 spelling of the Discord connect callback, still registered in
// developer portals set up before 4.0. Answered directly by the same handler,
// which repeats this address in the token exchange and notes the call.
// Retires with v3.
export { GET } from "@/app/api/auth/discord/callback/route";
