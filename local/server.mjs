// Servidor local do Bolão TGA 2026, para testar e programar sem Supabase.
// Usa PGlite (Postgres real em WebAssembly) com o mesmo supabase/schema.sql
// e serve a pasta site/ trocando o cliente do Supabase por um cliente local.
//
//   npm start          → http://localhost:3000
//   npm run reset      → apaga todos os dados e começa do zero (pare o servidor antes)
//   PORT=3100 DATA_DIR=/outra/pasta npm start → outra instância, com dados separados
//
// Só escuta em 127.0.0.1: não fica acessível para outros aparelhos.

import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import http from "http";
import net from "net";
import crypto from "crypto";
import fs from "fs";
import path from "path";

const HERE = path.dirname(new URL(import.meta.url).pathname);
const ROOT = path.resolve(HERE, "..");
const SITE = path.join(ROOT, "site");
const SCHEMA = path.join(ROOT, "supabase", "schema.sql");
const DATA = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(HERE, "data");
const DB_DIR = path.join(DATA, "db");
const PORT = Number(process.env.PORT || 3000);
const HOST = "127.0.0.1";

if (process.argv.includes("--reset")) {
  // Não apaga os dados de um servidor que ainda está rodando.
  const busy = await new Promise((resolve) => {
    const sock = net.connect(PORT, HOST, () => { sock.end(); resolve(true); });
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

// ── Banco ──

// Impressão digital do schema.sql usado para criar o banco: detecta quando ele mudou.
const SCHEMA_TEXT = fs.readFileSync(SCHEMA, "utf8");
const SCHEMA_HASH = crypto.createHash("sha256").update(SCHEMA_TEXT).digest("hex");
const HASH_FILE = path.join(DATA, "schema.sha256");

const db = new PGlite(DB_DIR, { extensions: { pgcrypto } });
const ready = (await db.query("select to_regclass('public.settings') as t")).rows[0].t;
if (ready) {
  const used = fs.existsSync(HASH_FILE) ? fs.readFileSync(HASH_FILE, "utf8").trim() : null;
  if (used !== SCHEMA_HASH) {
    console.error("⚠️  O supabase/schema.sql mudou desde que este banco foi criado.");
    console.error("   Rode  npm run reset  para recriar o banco com a estrutura nova (apaga os dados de teste).");
    process.exit(1);
  }
}
if (!ready) {
  // Partes do Supabase que o schema.sql espera encontrar.
  await db.exec(`
    create schema if not exists extensions;
    create schema if not exists auth;
    create role anon nologin;
    create role authenticated nologin;
    create function auth.uid() returns uuid language sql stable as
      $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    create publication supabase_realtime;
    grant usage on schema public, auth, extensions to anon, authenticated;
    alter default privileges in schema public grant all on tables to anon, authenticated;
    alter default privileges in schema public grant all on functions to anon, authenticated;
  `);
  await db.exec(SCHEMA_TEXT);
  fs.writeFileSync(HASH_FILE, SCHEMA_HASH);
  console.log("🗄️  Banco criado a partir de supabase/schema.sql");
}

// PGlite atende uma consulta por vez: enfileira tudo.
let queue = Promise.resolve();
const serial = (fn) => (queue = queue.then(fn, fn));
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function asUser(uid, sql, params) {
  return serial(async () => {
    await db.query("select set_config('request.jwt.claim.sub', $1, false)", [UUID.test(uid) ? uid : ""]);
    await db.exec("set role authenticated");
    try { return await db.query(sql, params); } finally { await db.exec("reset role"); }
  });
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
    if (size > limit) throw new Error("arquivo grande demais");
    chunks.push(c);
  }
  return Buffer.concat(chunks);
}

function sendFile(res, file) {
  res.writeHead(200, { "content-type": MIME[path.extname(file).toLowerCase()] || "application/octet-stream", "cache-control": "no-cache" });
  fs.createReadStream(file).pipe(res);
}

http.createServer(async (req, res) => {
  const uid = String(req.headers["x-uid"] || "");
  const url = new URL(req.url, "http://x");
  const json = (o) => { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify(o)); };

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
      if (file.startsWith(SITE + path.sep) && fs.existsSync(file) && fs.statSync(file).isFile()) return sendFile(res, file);
    }

    res.writeHead(404); res.end("não encontrado");
  } catch (e) {
    if (req.method === "POST") return json({ data: null, error: { message: e.message } });
    res.writeHead(500); res.end(e.message);
  }
}).listen(PORT, HOST, () => {
  console.log(`🏆 Bolão rodando em http://localhost:${PORT}`);
  console.log("   Dados em local/data/ · Ctrl+C para parar · npm run reset para zerar");
});
