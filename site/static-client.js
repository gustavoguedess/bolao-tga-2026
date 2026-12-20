// Cliente somente leitura que imita a parte do supabase-js usada pelo app.js.
// Os dados vêm de snapshot.json, exportado do banco depois do fim do bolão.

const CLOSED = { message: "O bolão terminou: o site agora é só para consulta." };
let snapshot;
const loadSnapshot = () => (snapshot ??= fetch("snapshot.json", { cache: "no-cache" }).then((r) => {
  if (!r.ok) throw new Error("não foi possível carregar snapshot.json");
  return r.json();
}));

class Query {
  constructor(t) { this.t = t; this.f = []; this.o = null; this.m = "many"; }
  select() { return this; }
  eq(c, v) { this.f.push([c, v]); return this; }
  order(c, o) { this.o = [c, o?.ascending !== false]; return this; }
  single() { this.m = "single"; return this; }
  maybeSingle() { this.m = "maybe"; return this; }
  async run() {
    const all = (await loadSnapshot())[this.t] || [];
    let rows = all.filter((r) => this.f.every(([c, v]) => r[c] === v));
    if (this.o) {
      const [c, asc] = this.o;
      rows = [...rows].sort((a, b) => (a[c] < b[c] ? -1 : a[c] > b[c] ? 1 : 0) * (asc ? 1 : -1));
    }
    if (this.m === "single") return { data: rows[0] ?? null, error: rows.length === 1 ? null : { message: "esperava 1 linha" } };
    if (this.m === "maybe") return { data: rows[0] ?? null, error: null };
    return { data: rows, error: null };
  }
  then(res, rej) { return this.run().then(res, rej); }
}

export function createClient() {
  return {
    from: (t) => new Query(t),
    rpc: async () => ({ data: null, error: CLOSED }),
    auth: {
      getSession: async () => ({ data: { session: null } }),
      signInAnonymously: async () => ({ data: null, error: CLOSED }),
      signOut: async () => ({ error: null }),
    },
    channel: () => ({ on() { return this; }, subscribe() { return this; } }),
  };
}
