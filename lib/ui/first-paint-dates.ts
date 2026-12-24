/**
 * A copy of `data` with every timestamp moved to noon UTC of its day. A loading
 * picture made from real rows is drawn on the server and again in the browser,
 * in another time zone, and both have to print the same day.
 */
export function atNoonUtc<T>(data: T): T {
  return JSON.parse(JSON.stringify(data), (_key, value) =>
    typeof value === "string" && /^\d{4}-\d\d-\d\dT/.test(value)
      ? `${value.slice(0, 10)}T12:00:00.000Z`
      : value,
  );
}
