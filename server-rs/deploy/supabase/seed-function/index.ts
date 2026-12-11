// One-off loader for a new Supabase project: creates the Unlight schema (schema.sql, a pg_dump of a database
// made by `unlight-admin copy-db`) and loads the master data seed, both fetched at pinned commits and checked by
// sha256, in one transaction with the project's own SUPABASE_DB_URL. It does nothing once public has tables.
import postgres from "npm:postgres@3.4.5";

const SCHEMA = {
  url: "https://raw.githubusercontent.com/freejerry/Unlight/__SCHEMA_REV__/server-rs/deploy/supabase/schema.sql",
  sha256: "ed72ce9a85e93523ef928c4b1559c216d92b97ea6ef0e57335d2434238baa08a",
};
const SEED = {
  url: "https://raw.githubusercontent.com/freejerry/Unlight/1045bc9ff65eb7603bbc269f1a05cc3c9b68ee24/supabase-seed/unlight-data.sql.gz",
  sha256: "eba9c3b0530e532ada4a4de1850b4b948fac7807814d7ca4326ad323ea556a3c",
};

async function fetchChecked(file: { url: string; sha256: string }): Promise<Uint8Array> {
  const res = await fetch(file.url);
  if (!res.ok) throw new Error(`${file.url}: ${res.status}`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  const digest = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)))
    .map((b) => b.toString(16).padStart(2, "0")).join("");
  if (digest !== file.sha256) throw new Error(`${file.url}: sha256 ${digest}`);
  return bytes;
}

async function gunzip(bytes: Uint8Array): Promise<string> {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
  return await new Response(stream).text();
}

// pg_dump 16 adds \restrict / \unrestrict psql meta-commands, which the server does not understand.
const strip = (sql: string) => sql.split("\n").filter((l) => !/^\\(un)?restrict /.test(l)).join("\n");

Deno.serve(async () => {
  const sql = postgres(Deno.env.get("SUPABASE_DB_URL")!, { max: 1, prepare: false });
  try {
    const [{ n }] = await sql`select count(*)::int as n from pg_tables where schemaname = 'public'`;
    if (n !== 0) return Response.json({ skipped: `public already has ${n} tables` });
    const schema = strip(new TextDecoder().decode(await fetchChecked(SCHEMA)));
    const data = strip(await gunzip(await fetchChecked(SEED)));
    await sql.begin(async (tx) => {
      await tx.unsafe(schema);
      await tx.unsafe(data);
    });
    const [{ tables }] = await sql`select count(*)::int as tables from pg_tables where schemaname = 'public'`;
    return Response.json({ loaded: true, tables });
  } catch (e) {
    return Response.json({ error: String(e) }, { status: 500 });
  } finally {
    await sql.end();
  }
});
