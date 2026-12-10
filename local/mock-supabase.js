// Cliente local que imita a parte do supabase-js usada pelo app.js.
// Fala com local/server.mjs. Não é usado na versão publicada.

export function createClient() {
  let uid = localStorage.getItem("bolao-local-uid");
  const headers = () => ({ "x-uid": uid || "" });
  const call = (path, body) =>
    fetch(path, { method: "POST", headers: headers(), body: JSON.stringify(body) })
      .then((r) => r.json())
      .catch((e) => ({ data: null, error: { message: "Servidor local fora do ar: " + e.message } }));

  class Query {
    constructor(t) { this.t = t; this.f = []; this.o = null; this.m = "many"; }
    select() { return this; }
    eq(c, v) { this.f.push([c, v]); return this; }
    order(c, o) { this.o = [c, o?.ascending !== false]; return this; }
    single() { this.m = "single"; return this; }
    maybeSingle() { this.m = "maybe"; return this; }
    then(res, rej) { return call("/q", { t: this.t, f: this.f, o: this.o, m: this.m }).then(res, rej); }
  }

  return {
    from: (t) => new Query(t),
    rpc: (fn, args) => call("/rpc", { fn, args }),
    auth: {
      getSession: async () => ({ data: { session: uid ? { user: { id: uid } } : null } }),
      signInAnonymously: async () => {
        uid = crypto.randomUUID();
        localStorage.setItem("bolao-local-uid", uid);
        return { data: { session: { user: { id: uid } } }, error: null };
      },
      signOut: async () => { localStorage.removeItem("bolao-local-uid"); uid = null; },
    },
    // No lugar do tempo real: consulta /version a cada 2 s e avisa quando algo mudou.
    channel: () => {
      const handlers = [];
      return {
        on(_type, _filter, fn) { handlers.push(fn); return this; },
        subscribe() {
          let last = null;
          setInterval(async () => {
            try {
              const { version } = await (await fetch("/version")).json();
              if (last !== null && version !== last) handlers.forEach((h) => h());
              last = version;
            } catch {}
          }, 2000);
          return this;
        },
      };
    },
  };
}
