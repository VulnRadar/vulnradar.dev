// The v3 spelling of POST /api/webhooks/stripe, where Stripe endpoints made
// before 4.0 still deliver. Answered directly by the same handler, which notes
// a signed delivery here so the operator moves the endpoint. Retires with v3.
export { POST } from "@/app/api/webhooks/stripe/route";
