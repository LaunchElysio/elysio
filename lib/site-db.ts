import { requestOrigin } from "@/lib/request-origin";
import { studioSql, studioReadOptions } from "./neon";

class Statement {
  constructor(
    readonly text: string,
    readonly values: unknown[] = [],
  ) {}

  bind(...values: unknown[]) {
    return new Statement(this.text, values);
  }

  async first<T = Record<string, unknown>>() {
    const result = await studioSql().query(
      this.text,
      this.values,
      studioReadOptions,
    );
    return (result.rows[0] as T | undefined) ?? null;
  }

  async all<T = Record<string, unknown>>() {
    const result = await studioSql().query(
      this.text,
      this.values,
      studioReadOptions,
    );
    return { results: result.rows as T[] };
  }

  async run() {
    const result = await studioSql().query(this.text, this.values);
    return { meta: { changes: result.rowCount } };
  }
}

const database = {
  prepare(text: string) {
    let index = 0;
    // Application SQL uses question marks only as positional bind parameters.
    return new Statement(text.replace(/\?/g, () => "$" + ++index));
  },
  async batch(statements: Statement[]) {
    if (!statements.length) return;
    const sql = studioSql();
    await sql.transaction(statements.map((s) => sql.query(s.text, s.values)));
  },
};

export function db() {
  return database;
}

export function reply(value: unknown, status = 200) {
  return Response.json(value, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
}
export async function readBody(request: Request, limit = 270000) {
  if (!request.headers.get("content-type")?.includes("application/json"))
    throw Error("Use JSON.");
  const r = request.body?.getReader();
  if (!r) throw Error("The request body is empty.");
  const parts: Uint8Array[] = [];
  let length = 0;
  while (true) {
    const { done, value } = await r.read();
    if (done) break;
    length += value.byteLength;
    if (length > limit) {
      await r.cancel();
      throw Error("The request body is too large.");
    }
    parts.push(value);
  }
  const bytes = new Uint8Array(length);
  let index = 0;
  for (const p of parts) {
    bytes.set(p, index);
    index += p.length;
  }
  return JSON.parse(new TextDecoder().decode(bytes));
}
export function sameOrigin(req: Request) {
  const o = req.headers.get("origin");
  return !o || o === requestOrigin(req).origin;
}
