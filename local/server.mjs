// Servidor do Bolão TGA 2026: serve a pasta site/ e faz o papel do Supabase.
// Usa o mesmo supabase/schema.sql, com todas as regras no banco.
//
// Dois modos:
//   • No PC (sem DATABASE_URL): banco PGlite em arquivo, em local/data/. Só escuta em 127.0.0.1.
//       npm start          → http://localhost:3000
//       npm run reset      → apaga todos os dados e começa do zero (pare o servidor antes)
//       PORT=3100 DATA_DIR=/outra/pasta npm start → outra instância, com dados separados
//   • Em produção (com DATABASE_URL): Postgres de verdade (ex.: Render Postgres). Escuta em 0.0.0.0.
//       DATABASE_URL=postgres://... node server.mjs --reset   → recria o banco (apaga tudo; só manual)

import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import pg from "pg";
import http from "http";
import net from "net";
import crypto from "crypto";
import fs from "fs";
import path from "path";

const HERE = path.dirname(new URL(import.meta.url).pathname);
const ROOT = path.resolve(HERE, "..");
const SITE = path.join(ROOT, "site");
const SCHEMA = path.join(ROOT, "supabase", "schema.sql");
const PG_URL = process.env.DATABASE_URL || "";
const DATA = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(HERE, "data");
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || (PG_URL ? "0.0.0.0" : "127.0.0.1");
const RESET = process.argv.includes("--reset");

const SCHEMA_TEXT = fs.readFileSync(SCHEMA, "utf8");
const SCHEMA_HASH = crypto.createHash("sha256").update(SCHEMA_TEXT).digest("hex");
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// Partes do Supabase que o schema.sql espera encontrar (roles, auth.uid, publicação de tempo real).
const SUPABASE_STUBS = `
  create schema if not exists extensions;
  create schema if not exists auth;
  do $$ begin
    if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
    if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  end $$;
  do $$ begin
    -- Postgres 16+: quem cria o papel pode administrá-lo, mas precisa de "SET" para assumi-lo (set role).
    if not pg_has_role(current_user, 'authenticated', 'SET') then execute format('grant authenticated to %I with set true', current_user); end if;
  end $$;
  create or replace function auth.uid() returns uuid language sql stable as
    $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  do $$ begin
    if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then create publication supabase_realtime; end if;
  end $$;
  grant usage on schema public, auth, extensions to anon, authenticated;
  alter default privileges in schema public grant all on tables to anon, authenticated;
  alter default privileges in schema public grant all on functions to anon, authenticated;
`;

const SCHEMA_CHANGED = [
  "⚠️  O supabase/schema.sql mudou desde que este banco foi criado.",
  PG_URL
    ? "   Recrie o banco rodando uma vez:  DATABASE_URL=... node server.mjs --reset  (apaga todos os dados)."
    : "   Rode  npm run reset  para recriar o banco com a estrutura nova (apaga os dados de teste).",
].join("\n");

// ── Banco: modo PC (PGlite) ──

async function openPglite() {
  if (RESET) {
    const busy = await new Promise((resolve) => {
      const sock = net.connect(PORT, "127.0.0.1", () => { sock.end(); resolve(true); });
      sock.on("error", () => resolve(false));
    });
    if (busy) {
      console.error(`⚠️  Já tem um servidor rodando em http://localhost:${PORT}. Pare ele (Ctrl+C) antes de usar npm run reset.`);
      process.exit(1);
    }
    fs.rmSync(DATA, { recursive: true, force: true });
    console.log("🧹 Dados apagados.");
  }
  fs.mkdirSync(DATA, { recursive: true });
  const HASH_FILE = path.join(DATA, "schema.sha256");
  const db = new PGlite(path.join(DATA, "db"), { extensions: { pgcrypto } });
  const ready = (await db.query("select to_regclass('public.settings') as t")).rows[0].t;
  if (ready) {
    const used = fs.existsSync(HASH_FILE) ? fs.readFileSync(HASH_FILE, "utf8").trim() : null;
    if (used !== SCHEMA_HASH) { console.error(SCHEMA_CHANGED); process.exit(1); }
  } else {
    await db.exec(SUPABASE_STUBS);
    await db.exec(SCHEMA_TEXT);
    fs.writeFileSync(HASH_FILE, SCHEMA_HASH);
    console.log("🗄️  Banco criado a partir de supabase/schema.sql");
  }
  // PGlite atende uma consulta por vez: enfileira tudo.
  let queue = Promise.resolve();
  const serial = (fn) => (queue = queue.then(fn, fn));
  return (uid, sql, params) => serial(async () => {
    await db.query("select set_config('request.jwt.claim.sub', $1, false)", [UUID.test(uid) ? uid : ""]);
    await db.exec("set role authenticated");
    try { return await db.query(sql, params); } finally { await db.exec("reset role"); }
  });
}

// ── Banco: modo produção (Postgres) ──

async function openPostgres() {
  const host = new URL(PG_URL).hostname;
  // Conexão de fora do Render (ex.: do seu PC) exige SSL; a interna, não.
  const ssl = process.env.PGSSL ? process.env.PGSSL !== "off" : host.includes(".");
  const pool = new pg.Pool({ connectionString: PG_URL, ssl: ssl ? { rejectUnauthorized: false } : false, max: 8 });
  pool.on("error", (e) => console.error("Erro no Postgres:", e.message));

  const admin = await pool.connect();
  try {
    await admin.query("create schema if not exists bolao_meta; create table if not exists bolao_meta.info (k text primary key, v text)");
    if (RESET) {
      await admin.query(`
        drop schema if exists public cascade; create schema public;
        drop schema if exists auth cascade; drop schema if exists extensions cascade;
        drop publication if exists supabase_realtime;
        delete from bolao_meta.info;
      `);
      console.log("🧹 Banco recriado do zero.");
    }
    const ready = (await admin.query("select to_regclass('public.settings') as t")).rows[0].t;
    if (ready) {
      const used = (await admin.query("select v from bolao_meta.info where k = 'schema_hash'")).rows[0]?.v;
      if (used !== SCHEMA_HASH) { console.error(SCHEMA_CHANGED); process.exit(1); }
    } else {
      await admin.query("begin");
      await admin.query(SUPABASE_STUBS);
      await admin.query(SCHEMA_TEXT);
      await admin.query("insert into bolao_meta.info (k, v) values ('schema_hash', $1) on conflict (k) do update set v = excluded.v", [SCHEMA_HASH]);
      await admin.query("commit");
      console.log("🗄️  Banco criado a partir de supabase/schema.sql");
    }
  } catch (e) {
    await admin.query("rollback").catch(() => {});
    throw e;
  } finally {
    admin.release();
  }

  // Cada requisição numa transação própria, com o usuário e o papel valendo só nela.
  return async (uid, sql, params) => {
    const c = await pool.connect();
    try {
      await c.query("begin");
      await c.query("select set_config('request.jwt.claim.sub', $1, true)", [UUID.test(uid) ? uid : ""]);
      await c.query("set local role authenticated");
      const r = await c.query(sql, params);
      await c.query("commit");
      return r;
    } catch (e) {
      await c.query("rollback").catch(() => {});
      throw e;
    } finally {
      c.release();
    }
  };
}

const asUser = PG_URL ? await openPostgres() : await openPglite();
if (RESET && PG_URL && !process.argv.includes("--serve")) {
  console.log("✅ Pronto. (Use --serve junto para também subir o servidor.)");
  process.exit(0);
}

const ident = (s) => {
  if (typeof s !== "string" || !/^[a-z_]+$/.test(s)) throw new Error("nome inválido");
  return s;
};

// Contador de mudanças: o navegador consulta /version para saber quando recarregar.
let version = 0;

// ── HTTP ──

const MIME = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".svg": "image/svg+xml",
};

async function readBody(req, limit) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > limit) throw new Error("requisição grande demais");
    chunks.push(c);
  }
  return Buffer.concat(chunks);
}

function sendFile(res, file, cache = "no-cache") {
  res.writeHead(200, { "content-type": MIME[path.extname(file).toLowerCase()] || "application/octet-stream", "cache-control": cache });
  fs.createReadStream(file).pipe(res);
}

http.createServer(async (req, res) => {
  const uid = String(req.headers["x-uid"] || "");
  const url = new URL(req.url, "http://x");
  const json = (o) => { res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" }); res.end(JSON.stringify(o)); };

  try {
    if (req.method === "POST" && url.pathname === "/q") {
      const b = JSON.parse(await readBody(req, 1e5));
      const params = [];
      let sql = `select * from public.${ident(b.t)}`;
      if (b.f?.length) sql += " where " + b.f.map(([c, v]) => { params.push(v); return `${ident(c)} = $${params.length}`; }).join(" and ");
      if (b.o) sql += ` order by ${ident(b.o[0])} ${b.o[1] ? "asc" : "desc"}`;
      const r = await asUser(uid, sql, params);
      if (b.m === "single") return json({ data: r.rows[0] ?? null, error: r.rows.length === 1 ? null : { message: "esperava 1 linha" } });
      if (b.m === "maybe") return json({ data: r.rows[0] ?? null, error: null });
      return json({ data: r.rows, error: null });
    }

    if (req.method === "POST" && url.pathname === "/rpc") {
      const b = JSON.parse(await readBody(req, 1e5));
      const keys = Object.keys(b.args || {});
      const sql = `select public.${ident(b.fn)}(${keys.map((k, i) => `${ident(k)} => $${i + 1}`).join(", ")}) as r`;
      const r = await asUser(uid, sql, keys.map((k) => b.args[k]));
      version++;
      return json({ data: r.rows[0]?.r ?? null, error: null });
    }

    if (req.method === "GET" && url.pathname === "/version") return json({ version });
    if (req.method === "GET" && url.pathname === "/healthz") return json({ ok: true });

    if (req.method === "GET" && url.pathname === "/mock-supabase.js") return sendFile(res, path.join(HERE, "mock-supabase.js"));

    if (req.method === "GET" && url.pathname === "/config.js") {
      res.writeHead(200, { "content-type": MIME[".js"], "cache-control": "no-cache" });
      return res.end('export const SUPABASE_URL = "local"; export const SUPABASE_ANON_KEY = "local";');
    }

    if (req.method === "GET" && url.pathname === "/app.js") {
      const code = fs.readFileSync(path.join(SITE, "app.js"), "utf8")
        .replace(/from "https:\/\/cdn\.jsdelivr\.net\/npm\/@supabase\/supabase-js[^"]*"/, 'from "./mock-supabase.js"');
      res.writeHead(200, { "content-type": MIME[".js"], "cache-control": "no-cache" });
      return res.end(code);
    }

    if (req.method === "GET") {
      const rel = url.pathname === "/" ? "index.html" : decodeURIComponent(url.pathname.slice(1));
      const file = path.join(SITE, path.normalize(rel));
      if (file.startsWith(SITE + path.sep) && fs.existsSync(file) && fs.statSync(file).isFile()) {
        // Imagens quase nunca mudam: cache de 1 dia deixa o site mais rápido.
        const isImage = /^(img|chars)\//.test(rel);
        return sendFile(res, file, isImage ? "public, max-age=86400" : "no-cache");
      }
    }

    res.writeHead(404); res.end("não encontrado");
  } catch (e) {
    if (req.method === "POST") return json({ data: null, error: { message: e.message } });
    res.writeHead(500); res.end(e.message);
  }
}).listen(PORT, HOST, () => {
  console.log(`🏆 Bolão rodando em http://${HOST === "0.0.0.0" ? "0.0.0.0" : "localhost"}:${PORT}`);
  console.log(PG_URL ? "   Banco: Postgres (DATABASE_URL)" : `   Dados em ${DATA} · Ctrl+C para parar · npm run reset para zerar`);
});
