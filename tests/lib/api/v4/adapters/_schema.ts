import fs from "node:fs";
import path from "node:path";

import Ajv2020 from "ajv/dist/2020";

import { V4_SCHEMAS, type V4SchemaName } from "@/lib/api/v4/schemas";

/** One recorded v3 answer: the status and JSON body a handler sent. */
export interface V3Case {
  status: number;
  body: unknown;
}

const FIXTURES = path.resolve(__dirname, "../../../../fixtures/api/v3");

export function v3Cases(file: string): Record<string, V3Case> {
  return JSON.parse(
    fs.readFileSync(path.join(FIXTURES, `${file}.json`), "utf8"),
  ) as Record<string, V3Case>;
}

export function v3FixtureFiles(): string[] {
  return fs
    .readdirSync(FIXTURES)
    .filter((name) => name.endsWith(".json"))
    .map((name) => name.slice(0, -".json".length));
}

// Strict, so a misspelt keyword in a schema fails instead of being ignored.
const ajv = new Ajv2020({ strict: true, allErrors: true });
// ISO 8601 with a zone, which is what every v4 timestamp is. ajv-formats is
// not a dependency for one format.
ajv.addFormat(
  "date-time",
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/,
);

const validators = new Map<V4SchemaName, ReturnType<typeof ajv.compile>>();

export function compileSchema(name: V4SchemaName) {
  let validate = validators.get(name);
  if (!validate) {
    validate = ajv.compile(V4_SCHEMAS[name]);
    validators.set(name, validate);
  }
  return validate;
}

/** The schema's complaints about `value`, or [] when it is valid. */
export function schemaErrors(name: V4SchemaName, value: unknown): string[] {
  const validate = compileSchema(name);
  // A round trip through JSON, because that is what the client receives.
  if (validate(JSON.parse(JSON.stringify(value)))) return [];
  return (validate.errors ?? []).map(
    (e) =>
      `${e.instancePath || "/"} ${e.message ?? ""} ${JSON.stringify(e.params)}`,
  );
}
