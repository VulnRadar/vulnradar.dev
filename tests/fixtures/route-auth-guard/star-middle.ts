// The middle hop of star-route.ts: named re-exports, which the `export *`
// above it only reaches if the walk follows the chain to the end.
export { GET, POST } from "./route-shaped";
