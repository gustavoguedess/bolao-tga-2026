import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm";
import { SUPABASE_URL, SUPABASE_ANON_KEY } from "./config.js";
import { CATEGORIES, CATEGORY_POINTS, MIN_VOTERS, CHARACTERS, PRESHOW_AT, SHOW_AT } from "./data.js";

const sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

// ───────────────────────── Estado ─────────────────────────

const S = {
  uid: null,
  myId: null,
  settings: { locked: false, finished: false },
  profiles: [], results: [], cvotes: [], preds: [], pvotes: [], reports: [], flags: [],
};
const UI = {
  tab: ["categorias", "previsoes", "ranking", "regras", "admin"].includes(location.hash.slice(1))
    ? location.hash.slice(1) : "categorias",
  rankTab: "categorias",
  actAs: null,
  authMode: "new",
  authShown: false,
};

// ───────────────────────── Utilidades ─────────────────────────

const $ = (sel, root = document) => root.querySelector(sel);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const fmt = (n) => n.toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const hhmm = (ts) => new Date(ts).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

function toast(msg, ok = false) {
  const t = $("#toast");
  t.textContent = msg;
  t.className = "show" + (ok ? " ok" : "");
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => (t.className = ok ? "ok" : ""), 3500);
}

const profile = (id) => S.profiles.find((p) => p.id === id);
// Para o admin: nome de exibição + login, quando forem diferentes.
const adminName = (p) => !p ? "?" : p.login && p.login !== p.name ? `${esc(p.name)} <span class="muted">(usuário: ${esc(p.login)})</span>` : esc(p.name);
const me = () => (S.myId && profile(S.myId)) || null;
const isAdmin = () => !!me()?.is_admin;
const target = () => (isAdmin() && UI.actAs ? UI.actAs : me()?.id);
const actingAsOther = () => isAdmin() && UI.actAs && UI.actAs !== me()?.id;
const canWrite = () => !!me() && (isAdmin() || !S.settings.locked || !!me().unlocked);
const activePreds = () => S.preds.filter((p) => !p.removed);
const predText = (id) => S.preds.find((p) => p.id === id)?.text || "(previsão removida)";

const COLORS = ["#e8664a", "#4a90e8", "#3fbf7f", "#b86be8", "#e8b84a", "#e84a8f", "#4ac6e8", "#8fbf3f", "#e8894a", "#6b7be8"];
function avatar(p, cls = "", title = "") {
  const name = p?.name || "?";
  const t = esc(title || name);
  const url = p?.avatar_url;
  if (url && CHARACTERS.some((c) => c.id === url)) {
    return `<img class="av ${cls}" src="${esc(url)}" alt="${esc(name)}" title="${t}" loading="lazy">`;
  }
  let h = 0;
  for (const ch of p?.id || name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const initials = name.trim().split(/\s+/).map((w) => w[0]).slice(0, 2).join("").toUpperCase();
  return `<span class="av ${cls}" style="background:${COLORS[h % COLORS.length]}" title="${t}">${esc(initials)}</span>`;
}

// ───────────────────────── Dados ─────────────────────────

async function load() {
  const q = (t) => sb.from(t).select("*");
  const [device, settings, profiles, results, cvotes, preds, pvotes, reports, flags, notes] = await Promise.all([
    S.uid ? sb.from("devices").select("profile_id").eq("user_id", S.uid).maybeSingle() : Promise.resolve({ data: null, error: null }),
    sb.from("settings").select("*").eq("id", 1).single(),
    sb.from("profiles").select("id,name,display_name,avatar_url,is_admin,unlocked,created_at").order("created_at"),
    q("category_results"), q("category_votes"),
    sb.from("predictions").select("*").order("created_at", { ascending: false }),
    q("prediction_votes"), q("reports"), q("flags"), q("report_notes"),
  ]);
  const err = [device, settings, profiles, results, cvotes, preds, pvotes, reports, flags, notes].find((r) => r.error);
  if (err) throw err.error;
  Object.assign(S, {
    myId: device.data?.profile_id || null,
    // "name" passa a ser o nome de exibição em todo o site; o login fica em "login".
    settings: settings.data, profiles: profiles.data.map((p) => ({ ...p, login: p.name, name: p.display_name || p.name })), results: results.data, cvotes: cvotes.data,
    preds: preds.data, pvotes: pvotes.data, reports: reports.data, flags: flags.data,
    reportNotes: notes.data || [],
  });
}

let reloadTimer;
function scheduleReload() {
  clearTimeout(reloadTimer);
  reloadTimer = setTimeout(async () => {
    try { await load(); render(); } catch (e) { console.error(e); }
  }, 250);
}

async function rpc(name, args, okMsg) {
  const { error } = await sb.rpc(name, args);
  if (error) { toast(error.message); return false; }
  if (okMsg) toast(okMsg, true);
  await load();
  render();
  return true;
}

// ───────────────────────── Pontuação ─────────────────────────

function predStats(p) {
  const votes = S.pvotes.filter((v) => v.prediction_id === p.id);
  const yes = votes.filter((v) => v.vote);
  const no = votes.filter((v) => !v.vote);
  const n = votes.length;
  const pay = (k) => (k ? 1 + Math.log2(n / k) : 0);
  const authorBet = votes.find((v) => v.profile_id === p.author_id)?.vote ?? null;
  return {
    votes, yes, no, n,
    valid: n >= MIN_VOTERS && !p.annulled,
    yesPay: pay(yes.length),
    noPay: pay(no.length),
    authorBet,
    bonus: authorBet === true && n > 0 && yes.length / n <= 0.5,
  };
}

function scores() {
  const sc = new Map(S.profiles.map((p) => [p.id, { cat: 0, catHits: 0, pred: 0, predHits: 0, prophet: 0 }]));
  for (const r of S.results) {
    for (const v of S.cvotes) {
      if (v.category_id === r.category_id && v.nominee_id === r.nominee_id && sc.has(v.profile_id)) {
        const s = sc.get(v.profile_id);
        s.cat += CATEGORY_POINTS;
        s.catHits++;
      }
    }
  }
  if (S.settings.locked) {
    for (const p of activePreds()) {
      const st = predStats(p);
      if (!st.valid) continue;
      const winners = p.happened ? st.yes : st.no;
      const pay = p.happened ? st.yesPay : st.noPay;
      for (const v of winners) {
        const s = sc.get(v.profile_id);
        if (!s) continue;
        let pts = pay;
        if (v.profile_id === p.author_id && p.happened && st.bonus) { pts *= 2; s.prophet++; }
        s.pred += pts;
        s.predHits++;
      }
    }
  }
  return sc;
}

// ───────────────────────── Render ─────────────────────────

function render() {
  const app = $("#app");
  if (!me() && UI.showAuth) {
    if (!UI.authShown) { renderAuth(); UI.authShown = true; }
    return;
  }
  UI.authShown = false;
  if (UI.tab === "admin" && !isAdmin()) UI.tab = "categorias";

  const keepFocus = document.activeElement?.closest?.("#create-form") ? document.activeElement : null;
  const sel = keepFocus && "selectionStart" in keepFocus ? [keepFocus.selectionStart, keepFocus.selectionEnd] : null;
  const scrollY = window.scrollY;

  const st = S.settings;
  const status = st.finished
    ? `<span class="status done">🏁 Encerrado</span>`
    : st.locked
      ? `<span class="status live">🔴 AO VIVO · parcial</span>`
      : `<span class="status open">🟢 Votação aberta</span>`;
  const tabs = [
    ["categorias", "🏆 Categorias"], ["previsoes", "🔮 Previsões"], ["ranking", "📊 Ranking"], ["regras", "📜 Regras"],
    ...(isAdmin() ? [["admin", "⚙️ Admin"]] : []),
  ];

  app.innerHTML = `
    <header class="top">
      <div class="top-inner">
        <div class="brand">Bolão <span>TGA 2026</span></div>
        ${status}
        <div class="spacer"></div>
        ${me()
          ? `<button class="me" data-act="profile" title="Seu perfil">${avatar(me(), "lg")}<span class="me-name">${esc(me().name)}</span></button>`
          : `<button class="btn gold" data-act="show-auth">Entrar para participar</button>`}
      </div>
      <nav class="tabs">${tabs.map(([id, label]) =>
        `<button class="tab ${UI.tab === id ? "on" : ""}" data-act="tab" data-tab="${id}">${label}</button>`).join("")}</nav>
    </header>
    <main>
      <div id="countdown">${countdownHtml()}</div>
      ${banners()}
      ${UI.tab === "categorias" ? renderCategories() : ""}
      ${UI.tab === "previsoes" ? renderPredictions() : ""}
      ${UI.tab === "ranking" ? renderRanking() : ""}
      ${UI.tab === "regras" ? renderRules() : ""}
      ${UI.tab === "admin" ? renderAdmin() : ""}
    </main>`;

  const form = $("#create-form");
  if (form) {
    form.querySelector("textarea").value = UI.draft || "";
    const bet = form.querySelector(`input[name=bet][value="${UI.draftBet || "yes"}"]`);
    if (bet) bet.checked = true;
    if (keepFocus?.name) {
      const el = form.querySelector(`[name="${keepFocus.name}"]`);
      el?.focus();
      if (sel && el?.setSelectionRange) el.setSelectionRange(...sel);
    }
  }
  document.documentElement.style.setProperty("--header-h", $(".top").offsetHeight + "px");
  window.scrollTo(0, scrollY);
}

// ── Contador para o show ──

function countdownHtml() {
  if (S.settings.finished) return "";
  const now = Date.now(), pre = Date.parse(PRESHOW_AT), show = Date.parse(SHOW_AT);
  const at = (t) => new Date(t).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
  const left = (ms) => {
    const t = Math.max(0, Math.floor(ms / 1000));
    const d = Math.floor(t / 86400), h = Math.floor((t % 86400) / 3600), m = Math.floor((t % 3600) / 60), sec = t % 60;
    const pad = (n) => String(n).padStart(2, "0");
    return (d ? `${d}d ` : "") + (d || h ? `${h}h ` : "") + `${pad(m)}min ${pad(sec)}s`;
  };
  const lockHint = isAdmin() && !S.settings.locked ? ` · <b>⚠️ Lembre de trancar a votação no Admin</b>` : "";
  if (now < pre) {
    return `<div class="countdown">⏰ O The Game Awards começa em <b class="cd-time">${left(pre - now)}</b>
      <span class="muted">· pré-show às ${at(pre)}, já com prêmios · cerimônia principal às ${at(show)} (seu horário)</span></div>`;
  }
  if (now < show) {
    return `<div class="countdown live">🔴 O pré-show começou, já com prêmios! A cerimônia principal começa em <b class="cd-time">${left(show - now)}</b>
      <span class="muted">(${at(show)})</span>${lockHint}</div>`;
  }
  if (now < show + 5 * 3600e3) return `<div class="countdown live">🔴 O show começou!${lockHint}</div>`;
  return "";
}

// Atualiza só o contador a cada segundo (sem redesenhar a página).
setInterval(() => {
  const el = document.getElementById("countdown");
  if (el && S.profiles) el.innerHTML = countdownHtml();
}, 1000);

function banners() {
  if (!me()) {
    const msg = S.settings.finished ? "🏁 O bolão terminou. Confira o resultado!"
      : S.settings.locked ? "🔴 O show está rolando: acompanhe o ranking ao vivo."
      : "👀 Você está vendo o bolão como visitante.";
    return `<div class="banner row"><span class="grow">${msg}</span>
      ${S.settings.locked ? "" : `<button class="btn small gold" data-act="show-auth">Entrar para votar</button>`}</div>`;
  }
  let out = "";
  if (isAdmin()) {
    out += `<div class="banner ${actingAsOther() ? "warn" : ""} actas">
      <b>Votando como:</b>
      <select data-act="actas">${S.profiles.map((p) =>
        `<option value="${p.id}" ${p.id === target() ? "selected" : ""}>${esc(p.name)}${p.login !== p.name ? ` (usuário: ${esc(p.login)})` : ""}${p.id === me().id ? " (você)" : ""}</option>`).join("")}</select>
      ${actingAsOther() ? `<span class="small">⚠️ Ajuste manual: os votos vão ficar marcados como "ajustado".</span>` : ""}
    </div>`;
  }
  if (S.settings.locked && me().unlocked && !isAdmin()) {
    out += `<div class="banner">🔓 O admin reabriu a votação só para você. Faça seus ajustes!</div>`;
  } else if (S.settings.locked && !S.settings.finished && !isAdmin()) {
    out += `<div class="banner">🔒 Votação encerrada. Acompanhe o show e avise quando uma previsão acontecer!</div>`;
  }
  return out;
}

// ── Categorias ──

function renderCategories() {
  const tid = target();
  const votedCount = CATEGORIES.filter((c) => S.cvotes.some((v) => v.profile_id === tid && v.category_id === c.id)).length;
  const pct = Math.round((votedCount / CATEGORIES.length) * 100);
  const missing = CATEGORIES.filter((c) => isMissing(c));
  const filtering = !!me() && UI.onlyMissing;
  const progress = me() ? `
    <div class="card progress">
      <div class="row"><b class="grow">${actingAsOther() ? esc(profile(tid)?.name) + " votou" : "Você votou"} em ${votedCount} de ${CATEGORIES.length} categorias</b>
      <span class="muted small">Acerto = ${plural(CATEGORY_POINTS, "ponto", "pontos")}</span></div>
      <div class="bar"><i style="width:${pct}%"></i></div>
      ${canWrite() ? `<div class="row" style="margin-top:10px">
        <button class="btn small ${filtering ? "gold" : ""}" data-act="only-missing" aria-pressed="${filtering}">
          ${filtering ? "✓ " : ""}Mostrar só as que faltam votar (${missing.length})</button>
        ${filtering ? `<button class="btn link small" data-act="only-missing">mostrar todas</button>` : ""}
      </div>` : ""}
    </div>` : "";
  const list = filtering ? missing : CATEGORIES;
  const empty = filtering && !list.length
    ? `<div class="card">🎉 ${actingAsOther() ? esc(profile(tid)?.name) + " votou" : "Você votou"} em todas as categorias abertas!</div>` : "";
  return `<div class="cat-layout">
    <aside class="cat-rank card">${catRankHtml()}</aside>
    <div class="cat-list">${progress}${empty}${list.map(renderCategory).join("")}</div>
  </div>`;
}

// Ranking compacto das categorias, fixo na lateral (ou no topo, no celular).
function catRankHtml() {
  const sc = scores();
  const rows = ranked(sc, (s) => s.cat);
  return `
    <div class="cat-rank-head"><b>🏆 Ranking</b>
      <span class="tiny muted">${S.results.length}/${CATEGORIES.length} definidas</span></div>
    ${rows.length ? "" : `<div class="tiny muted">Ninguém entrou no bolão ainda.</div>`}
    <ol class="cat-rank-list">${rows.map(({ p, s, pos }) => `
      <li class="${p.id === me()?.id ? "me-row" : ""}">
        <span class="pos">${pos}º</span>${avatar(p, "sm")}<span class="nm">${esc(p.name)}</span><b>${s.cat}</b>
      </li>`).join("")}</ol>`;
}

// Ordena e numera (empates dividem a posição).
function ranked(sc, key) {
  const rows = S.profiles.map((p) => ({ p, s: sc.get(p.id) }))
    .sort((a, b) => key(b.s) - key(a.s) || a.p.name.localeCompare(b.p.name));
  let pos = 0, last = null;
  return rows.map((r, i) => {
    const v = key(r.s);
    if (v !== last) { pos = i + 1; last = v; }
    return { ...r, pos, v };
  });
}

// Categoria ainda aberta em que a pessoa (ou quem o admin está ajustando) não votou.
function isMissing(c) {
  if (!me() || !canWrite()) return false;
  if (S.results.some((r) => r.category_id === c.id)) return false;
  return !S.cvotes.some((v) => v.profile_id === target() && v.category_id === c.id);
}

// Selo do vencedor: só a contagem; os nomes aparecem ao passar o mouse (ou tocar, no celular).
function winnerPill(c, hitters) {
  if (!hitters.length) return `<span class="pill yes win-wrap">🏆 ninguém acertou</span>`;
  const meHit = hitters.some((v) => v.profile_id === me()?.id);
  const n = hitters.length;
  const label = meHit
    ? `+${CATEGORY_POINTS} para você${n > 1 ? ` e mais ${n - 1}` : ""}`
    : `+${CATEGORY_POINTS} para ${plural(n, "pessoa", "pessoas")}`;
  return `<span class="win-wrap ${UI.openHitters === c.id ? "open" : ""}">
    <button class="pill yes" data-act="toggle-hitters" data-c="${c.id}" aria-expanded="${UI.openHitters === c.id}">🏆 ${label}</button>
    <span class="hitters-pop" role="tooltip"><b class="tiny muted">Acertaram</b>
      ${hitters.map((v) => { const p = profile(v.profile_id); return `<span class="row small">${avatar(p, "sm")} ${esc(p?.name)}</span>`; }).join("")}
    </span>
  </span>`;
}

function renderCategory(c) {
  const winner = S.results.find((r) => r.category_id === c.id)?.nominee_id;
  const mine = S.cvotes.find((v) => v.profile_id === target() && v.category_id === c.id)?.nominee_id;
  const writable = canWrite() && !winner;
  const hitters = winner ? S.cvotes.filter((v) => v.category_id === c.id && v.nominee_id === winner) : [];
  return `
    <section class="cat card ${winner ? "decided" : ""} ${mine && !winner && me() ? "voted" : ""}">
      <div class="cat-head">
        <h2>${esc(c.name)}</h2>
        ${winner ? winnerPill(c, hitters)
          : mine && me() ? `<span class="pill voted" title="${actingAsOther() ? "Já tem voto nesta categoria" : "Você já votou nesta categoria"}">✅ Votado</span>` : ""}
      </div>
      <div class="noms" style="--n:${c.nominees.length}">${c.nominees.map((n) => {
        const voters = S.cvotes.filter((v) => v.category_id === c.id && v.nominee_id === n.id);
        const cls = [mine === n.id ? "mine" : "", winner ? (winner === n.id ? "win" : "lose") : ""].join(" ");
        return `
          <div style="position:relative">
            <button class="nom ${cls}" data-act="vote-cat" data-c="${c.id}" data-n="${n.id}" ${writable ? "" : "disabled"}
              aria-pressed="${mine === n.id}">
              ${n.img ? `<span class="cover-wrap"><img class="cover" src="${esc(n.img)}" alt="" loading="lazy">
                ${n.game ? `<img class="game-badge" src="${esc(n.game.img)}" alt="${esc(n.game.title)}" title="${esc(n.game.title)}" loading="lazy">` : ""}</span>`
                : `<div class="ph">${esc(n.title)}</div>`}
              <span class="tags">
                ${winner === n.id ? `<span class="win-tag">🏆 Vencedor</span>` : ""}
                ${mine === n.id ? `<span class="mine-tag">${actingAsOther() ? "Voto dela" : "Seu voto"}</span>` : ""}
              </span>
              <div class="info">
                <div class="title">${esc(n.title)}</div>
                <div class="sub">${esc(n.sub)}</div>
                ${n.game ? `<div class="sub game-name">${n.game.icon} ${esc(n.game.title)}</div>` : ""}
                <div class="bubbles">${voters.map((v) => {
                  const p = profile(v.profile_id);
                  return avatar(p, "sm", `${p?.name || "?"} · ${hhmm(v.updated_at)}${v.adjusted ? " (ajustado após o trancamento)" : ""}`);
                }).join("")}</div>
              </div>
            </button>
            ${isAdmin() && S.settings.locked
              ? `<button class="btn small admin-win" data-act="set-winner" data-c="${c.id}" data-n="${winner === n.id ? "" : n.id}">${winner === n.id ? "Desfazer" : "🏆"}</button>`
              : ""}
          </div>`;
      }).join("")}</div>
    </section>`;
}

// ── Previsões ──

function renderPredictions() {
  const tid = target();
  const myActive = activePreds().filter((p) => p.author_id === tid).length;
  const preds = activePreds();
  const createBox = canWrite() ? `
    <form class="card create stack" id="create-form">
      <div class="row"><h2 class="grow" style="font-size:17px">Nova previsão</h2>
        <span class="muted small">${actingAsOther() ? esc(profile(tid)?.name) + " tem" : "Você tem"} ${plural(myActive, "previsão ativa", "previsões ativas")}</span></div>
      <textarea name="text" maxlength="200" placeholder="Ex.: Half-Life 3 é anunciado no show"></textarea>
      <div class="row">
        <span class="small"><b>Eu aposto:</b></span>
        <label class="row small"><input type="radio" name="bet" value="yes" checked> ✅ Vai acontecer</label>
        <label class="row small"><input type="radio" name="bet" value="no"> ❌ Não vai acontecer</label>
        <span class="grow"></span>
        <button class="btn gold">Criar previsão</button>
      </div>
      <div class="tiny muted">Escreva de forma positiva (algo que acontece). Previsões óbvias ou repetidas serão removidas. <a href="#regras" data-act="tab" data-tab="regras">Ver regras</a></div>
    </form>` : "";
  return `<div class="cat-layout">
    <aside class="cat-rank card">${predRankHtml()}</aside>
    <div class="cat-list stack">
      ${createBox}
      ${preds.length ? preds.map(renderPrediction).join("") : `<div class="card muted">Nenhuma previsão ainda. Seja o primeiro profeta!</div>`}
    </div>
  </div>`;
}

// Ranking compacto das previsões, fixo na lateral (ou no topo, no celular).
function predRankHtml() {
  const sc = scores();
  const rows = ranked(sc, (s) => s.pred);
  const status = !S.settings.locked ? "pontos ao trancar" : S.settings.finished ? "final" : "parcial";
  return `
    <div class="cat-rank-head"><b>🔮 Ranking</b><span class="tiny muted">${status}</span></div>
    ${rows.length ? "" : `<div class="tiny muted">Ninguém entrou no bolão ainda.</div>`}
    <ol class="cat-rank-list">${rows.map(({ p, s, pos }) => `
      <li class="${p.id === me()?.id ? "me-row" : ""}">
        <span class="pos">${pos}º</span>${avatar(p, "sm")}<span class="nm">${esc(p.name)}${s.prophet ? ` <span title="Profeta">🔮</span>` : ""}</span><b>${fmt(s.pred)}</b>
      </li>`).join("")}</ol>`;
}

function sideHtml(kind, list, st, p) {
  const isYes = kind === "yes";
  const decided = S.settings.locked && !p.annulled;
  const winSide = decided && st.valid && (p.happened === isYes);
  const loseSide = decided && st.valid && (p.happened !== isYes);
  return `
    <div class="side ${kind} ${winSide ? "win" : ""} ${loseSide ? "dim" : ""}">
      <div class="side-head"><span>${isYes ? "✅ SIM" : "❌ NÃO"} (${list.length})</span></div>
      <div class="bubbles">${list.map((v) => {
        const pr = profile(v.profile_id);
        const author = v.profile_id === p.author_id ? " · autor" : "";
        return avatar(pr, "", `${pr?.name || "?"}${author} · ${hhmm(v.updated_at)}${v.adjusted ? " (ajustado após o trancamento)" : ""}`);
      }).join("")}</div>
    </div>`;
}

function payoutHtml(p, st) {
  if (p.annulled) return `<div class="payout">🚫 Previsão anulada pelo admin. Não vale pontos.</div>`;
  if (st.n < MIN_VOTERS) {
    const miss = MIN_VOTERS - st.n;
    return `<div class="payout">⚠️ Precisa de mais ${plural(miss, "voto", "votos")} para valer pontos.</div>`;
  }
  const author = profile(p.author_id);
  const side = (k, pay) => (k ? `ganha <b>${fmt(pay)}</b>` : "ninguém ganha");
  let authorLine = "";
  if (st.authorBet === true) {
    authorLine = st.bonus
      ? ` · ${esc(author?.name)} ganha <b>${fmt(st.yesPay * 2)}</b> 🔮`
      : ` · ${esc(author?.name)} ganha ${fmt(st.yesPay)} <span class="muted">(sem bônus: mais da metade votou Sim)</span>`;
  }
  return `<div class="payout">
    Se acontecer: Sim ${side(st.yes.length, st.yesPay)}${st.yes.length ? authorLine : ""}<br>
    Se não acontecer: Não ${side(st.no.length, st.noPay)}
  </div>`;
}

function renderPrediction(p) {
  const st = predStats(p);
  const author = profile(p.author_id);
  const tid = target();
  const myVote = st.votes.find((v) => v.profile_id === tid)?.vote;
  const amAuthor = p.author_id === tid;
  const locked = S.settings.locked;
  const isNew = !!me() && !locked && Date.now() - new Date(p.created_at) < 3 * 3600e3 && myVote === undefined;
  const reps = S.reports.filter((r) => r.prediction_id === p.id);
  const obvious = reps.filter((r) => r.reason === "obvious").length;
  const dup = reps.filter((r) => r.reason === "duplicate").length;
  const other = reps.filter((r) => r.reason === "other").length;
  const myReport = reps.find((r) => r.profile_id === me()?.id);
  const flags = S.flags.filter((f) => f.prediction_id === p.id);
  const myFlag = flags.find((f) => f.profile_id === me()?.id);
  const live = locked && !S.settings.finished;
  const canReport = !!me() && !amAuthor && p.author_id !== me().id && (!locked || me().unlocked || isAdmin());

  let statusPill = "";
  if (locked) {
    statusPill = p.annulled ? `<span class="pill">🚫 Anulada</span>`
      : p.happened ? `<span class="pill yes">✅ Cumprida</span>`
      : `<span class="pill no">❌ Não cumprida${S.settings.finished ? "" : " (por enquanto)"}</span>`;
  }

  return `
    <article class="card pred ${locked && !p.annulled ? (p.happened ? "happened" : "not-happened") : ""} ${p.annulled ? "annulled" : ""}">
      <div class="row">
        ${isNew ? `<span class="pill new">nova! vote</span>` : ""}
        ${statusPill}
        ${p.adjusted ? `<span class="pill warn">criada após o trancamento</span>` : ""}
        <span class="grow"></span>
        <span class="row small muted">por ${avatar(author, "sm")} ${esc(author?.name)} · aposta ${st.authorBet === false ? "❌ Não" : "✅ Sim"}</span>
      </div>
      <div class="pred-text">"${esc(p.text)}"</div>
      <div class="sides">${sideHtml("yes", st.yes, st, p)}${sideHtml("no", st.no, st, p)}</div>
      ${payoutHtml(p, st)}
      ${flagsHtml(flags)}
      <div class="row">
        ${canWrite() && !p.happened && !p.annulled ? `
          <button class="btn yes ${myVote === true ? "on" : ""}" data-act="vote-pred" data-p="${p.id}" data-v="${myVote === true && !amAuthor ? "" : "yes"}">✅ Sim</button>
          <button class="btn no ${myVote === false ? "on" : ""}" data-act="vote-pred" data-p="${p.id}" data-v="${myVote === false && !amAuthor ? "" : "no"}">❌ Não</button>` : ""}
        <span class="grow"></span>
        ${reps.length ? `<span class="small muted">${[obvious && `🚩 Óbvia (${obvious})`, dup && `🔁 Repetida (${dup})`, other && `💬 Outros (${other})`].filter(Boolean).join(" · ")}</span>` : ""}
        ${canReport ? (myReport
          ? `<span class="small">Você denunciou (${REASON_LABEL[myReport.reason]})</span>
             <button class="btn link small" data-act="unreport" data-p="${p.id}">desfazer</button>`
          : `<button class="btn small" data-act="report" data-p="${p.id}">🚩 Denunciar</button>`) : ""}
        ${live && me() ? `
          ${myFlag
            ? `<button class="btn link small" data-act="unflag" data-p="${p.id}">desfazer meu aviso</button>`
            : p.happened
              ? `<button class="btn small" data-act="flag" data-p="${p.id}" data-claim="no">🙅 Isso não aconteceu</button>`
              : `<button class="btn small gold" data-act="flag" data-p="${p.id}" data-claim="yes">📣 Aconteceu!</button>`}` : ""}
      </div>
      ${isAdmin() ? adminPredRow(p) : ""}
    </article>`;
}

// Quem avisou que aconteceu / não aconteceu: visível para todos.
function flagsHtml(flags) {
  if (!flags.length) return "";
  const group = (claim, label) => {
    const list = flags.filter((f) => f.claim === claim);
    if (!list.length) return "";
    return `<div class="flag-group"><span class="small">${label} (${list.length})</span>
      <div class="bubbles">${list.map((f) => {
        const pr = profile(f.profile_id);
        return avatar(pr, "sm", `${pr?.name || "?"} · ${hhmm(f.created_at)}`);
      }).join("")}</div></div>`;
  };
  return `<div class="flags">${group(true, "📣 Avisaram que aconteceu")}${group(false, "🙅 Avisaram que não aconteceu")}</div>`;
}

function adminPredRow(p) {
  return `<div class="row admin-row small">
    <b>Admin:</b>
    ${S.settings.locked ? `
      <button class="btn small ${p.happened ? "yes on" : ""}" data-act="happened" data-p="${p.id}" data-v="${p.happened ? "" : "1"}">${p.happened ? "✅ Cumprida" : "Marcar cumprida"}</button>` : ""}
    <button class="btn small" data-act="annul" data-p="${p.id}" data-v="${p.annulled ? "" : "1"}">${p.annulled ? "Desanular" : "Anular"}</button>
    ${activePreds().length > 1 ? `<button class="btn small" data-act="merge" data-a="${p.id}">Mesclar com…</button>` : ""}
    <button class="btn small danger" data-act="remove" data-p="${p.id}">Remover</button>
  </div>`;
}

// ── Ranking ──

function renderRanking() {
  const sc = scores();
  const isCat = UI.rankTab === "categorias";
  const rows = ranked(sc, isCat ? (s) => s.cat : (s) => s.pred);
  return `
    <div class="subtabs">
      ${[["categorias", "🏆 Categorias"], ["previsoes", "🔮 Previsões"]].map(([id, l]) =>
        `<button class="btn small ${UI.rankTab === id ? "gold" : ""}" data-act="ranktab" data-r="${id}">${l}</button>`).join("")}
      <span class="grow"></span>
      <span class="small muted">${S.settings.finished ? "🏁 Resultado final" : isCat
        ? `🔴 Parcial · ${S.results.length}/${CATEGORIES.length} categorias definidas`
        : "🔴 Parcial"}</span>
    </div>
    ${!isCat && !S.settings.locked ? `<div class="banner">Os pontos das previsões aparecem quando a votação for trancada, no início do show.</div>` : ""}
    ${rows.length ? "" : `<div class="card muted">Ninguém entrou no bolão ainda. ${me() ? "" : `<button class="btn small gold" data-act="show-auth">Seja o primeiro</button>`}</div>`}
    <div class="rank">${rows.map(({ p, s, pos, v }) => `
      <div class="rank-row ${p.id === me()?.id ? "me-row" : ""}">
        <div class="rank-pos">${pos}º</div>
        ${avatar(p, "lg")}
        <div>
          <div><b>${esc(p.name)}</b> ${!isCat && s.prophet ? `<span class="pill new" title="Acertou previsão improvável como autor">🔮 Profeta${s.prophet > 1 ? " ×" + s.prophet : ""}</span>` : ""}</div>
          <div class="small muted">${isCat
            ? `${s.catHits} de ${S.results.length} acertos`
            : `${plural(s.predHits, "previsão certa", "previsões certas")}`}</div>
        </div>
        <div class="rank-pts">${isCat ? v : fmt(v)}<small>${isCat ? (v === 1 ? "ponto" : "pontos") : "pontos"}</small></div>
      </div>`).join("")}</div>`;
}

// ── Regras ──

function renderRules() {
  return `<div class="card rules">
    <h2>📜 Regras do bolão</h2>

    <h3>🏆 Categorias</h3>
    <ul>
      <li>Vote em quem você acha que ganha cada categoria. Os votos são públicos.</li>
      <li>Você pode mudar quando quiser até o admin trancar a votação, no início do show.</li>
      <li>Cada acerto vale <b>${plural(CATEGORY_POINTS, "ponto", "pontos")}</b>. As categorias têm um ranking só delas, separado das previsões.</li>
    </ul>

    <h3>🔮 Previsões (ranking separado)</h3>
    <p>Escreva o que você acha que vai ser anunciado ou apresentado no The Game Awards. Quanto mais improvável, mais vale.</p>
    <ul>
      <li>Cada pessoa pode criar <b>quantas previsões quiser</b>. Cada uma é pontuada separadamente: quanto mais você acertar, mais pontos ganha. E cada previsão sua que não se cumprir dá pontos para quem votou contra.</li>
      <li><b>Toda previsão é escrita de forma positiva</b> (algo que acontece), mas o autor escolhe se aposta que <b>vai</b> ou <b>não vai</b> acontecer.<br>
        ❌ "Silksong não aparece" · ✅ "Silksong aparece" (e quem acha que não vai aparecer vota Não).</li>
      <li>Todo mundo vota <b>Sim</b> (vai acontecer) ou <b>Não</b> (não vai acontecer). Os votos são públicos e você pode mudar quando quiser até a votação ser trancada.</li>
      <li>Quando o show começar, o admin tranca a votação. Depois disso, ninguém cria, vota ou muda nada.</li>
    </ul>

    <h3>🎯 Pontuação das previsões</h3>
    <ul>
      <li>Se acontecer, quem votou Sim pontua. Se não acontecer, quem votou Não pontua.</li>
      <li>Quanto menos gente estiver do lado certo, mais pontos cada um ganha: <code>1 + log₂(votantes ÷ acertos)</code>.</li>
      <li>A previsão só vale pontos se tiver <b>pelo menos ${MIN_VOTERS} votantes</b> (o autor + ${MIN_VOTERS - 1}).</li>
      <li><b>Bônus do profeta 🔮:</b> se o autor apostou Sim, a previsão acontecer e no máximo metade do grupo tiver votado Sim, o autor ganha <b>o dobro</b>. Quem aposta Não na própria previsão ganha os pontos normais, sem bônus.</li>
    </ul>
    <p class="muted">Exemplo com 10 votantes, quando a previsão acontece:</p>
    <table>
      <tr><th>Votaram Sim</th><th>Cada Sim</th><th>Autor (apostou Sim)</th></tr>
      <tr><td>9 de 10</td><td>1,2</td><td>1,2 (sem bônus)</td></tr>
      <tr><td>5 de 10</td><td>2,0</td><td>4,0</td></tr>
      <tr><td>3 de 10</td><td>2,7</td><td>5,5</td></tr>
      <tr><td>só o autor</td><td>—</td><td>8,6</td></tr>
    </table>

    <h3>🚩 Previsões óbvias e repetidas serão removidas</h3>
    <p>Previsões que quase certamente vão acontecer não valem. O admin decide e pode remover a qualquer momento. Exemplos:</p>
    <ul>
      <li>❌ "GTA VI vai ganhar pelo menos um prêmio"</li>
      <li>❌ "Geoff Keighley vai apresentar o show"</li>
      <li>❌ "Vai ter trailer de algum jogo novo"</li>
      <li>❌ "Algum jogo da Nintendo vai aparecer"</li>
      <li>❌ "Alguém vai agradecer a família no discurso"</li>
    </ul>
    <p>✅ Exemplos que valem: "Hollow Knight: Silksong ganha DLC anunciada no show", "Half-Life 3 é anunciado", "Trailer novo de The Witcher IV com data de lançamento".</p>
    <p>Se duas previsões disserem a mesma coisa, fica a que foi criada primeiro. Exemplo: "Half-Life 3 é anunciado" e "HL3 aparece no show" são a mesma previsão.
      Seu voto na previsão removida é transferido para a que ficou, se você ainda não tiver votado nela.</p>
    <p>Achou uma óbvia ou repetida? Clique em <b>🚩 Denunciar</b> e escolha o motivo (se for repetida, selecione qual). Para qualquer outro problema, escolha <b>Outros</b> e explique: só o admin vê esse texto. Só dá para denunciar enquanto a votação estiver aberta.</p>

    <h3>📺 Durante o show</h3>
    <ul>
      <li>Quando a votação for trancada, todas as previsões começam como <b>❌ Não cumprida</b>. Quem votou Não já aparece com pontos no ranking parcial.</li>
      <li>Conforme as coisas acontecerem, o admin muda para <b>✅ Cumprida</b> e os pontos passam para quem votou Sim.</li>
      <li>Viu algo acontecer? Clique em <b>📣 Aconteceu!</b> na previsão. Se algo foi marcado errado, clique em <b>🙅 Isso não aconteceu</b>. Todo mundo vê as bolinhas de quem avisou, e o admin decide no final.</li>
      <li>O ranking só é definitivo quando o admin encerrar o evento.</li>
      <li>O admin pode reabrir a votação para alguém específico ou ajustar um voto. Esses ajustes ficam marcados como "ajustado após o trancamento".</li>
    </ul>

    <h3>📊 Ranking</h3>
    <p>São <b>dois rankings separados</b>: o das <b>Categorias</b> (1 ponto por acerto) e o das <b>Previsões</b>. Os pontos de um não somam no outro.</p>
  </div>`;
}

// ── Admin ──

function renderAdmin() {
  const st = S.settings;
  const preds = activePreds();
  const reported = preds
    .map((p) => ({ p, reps: S.reports.filter((r) => r.prediction_id === p.id) }))
    .filter((x) => x.reps.length)
    .sort((a, b) => b.reps.length - a.reps.length);
  const flagged = preds
    .map((p) => ({ p, fl: S.flags.filter((f) => f.prediction_id === p.id && f.claim !== p.happened) }))
    .filter((x) => x.fl.length)
    .sort((a, b) => b.fl.length - a.fl.length);
  const removed = S.preds.filter((p) => p.removed);

  return `<div class="admin-grid">
    <div class="card stack">
      <h2>Controle do evento</h2>
      <div class="row">
        ${st.locked
          ? `<button class="btn" data-act="lock" data-v="">🔓 Reabrir para todos</button>`
          : `<button class="btn gold" data-act="lock" data-v="1">🔒 Trancar votos</button>`}
        ${st.locked ? (st.finished
          ? `<button class="btn" data-act="finish" data-v="">Reabrir evento</button>`
          : `<button class="btn gold" data-act="finish" data-v="1">🏁 Encerrar evento</button>`) : ""}
        <span class="small muted">${st.locked ? `Trancado às ${hhmm(st.locked_at)}` : "Votação aberta"}</span>
      </div>
      <div class="small muted">Trancar fecha votos, criação de previsões e denúncias para todos, e zera as reaberturas individuais.
        Marque os vencedores na aba Categorias (botão 🏆 em cada indicado, visível depois de trancar).</div>
    </div>

    <div class="card">
      <h2>📣 Avisos pendentes (${flagged.length})</h2>
      ${flagged.length ? flagged.map(({ p, fl }) => `
        <div class="list-row">
          <div class="grow">
            <b>"${esc(p.text)}"</b> <span class="small muted">agora: ${p.happened ? "✅ cumprida" : "❌ não cumprida"}</span>
            ${fl.map((f) => {
              const pr = profile(f.profile_id);
              const v = S.pvotes.find((x) => x.prediction_id === p.id && x.profile_id === f.profile_id);
              return `<div class="small">${avatar(pr, "sm")} ${adminName(pr)} (votou ${v ? (v.vote ? "Sim" : "Não") : "—"}): ${f.claim ? "aconteceu" : "não aconteceu"} ${f.note ? `· "${esc(f.note)}"` : ""} <span class="muted">${hhmm(f.created_at)}</span></div>`;
            }).join("")}
          </div>
          <button class="btn small ${p.happened ? "" : "yes on"}" data-act="happened" data-p="${p.id}" data-v="${p.happened ? "" : "1"}">${p.happened ? "Marcar não cumprida" : "Marcar cumprida"}</button>
          <button class="btn small" data-act="clear-flags" data-p="${p.id}">Ignorar</button>
        </div>`).join("") : `<div class="muted small">Nenhum aviso pendente.</div>`}
    </div>

    <div class="card">
      <h2>🚩 Denúncias (${reported.length})</h2>
      ${reported.length ? reported.map(({ p, reps }) => {
        const dupTargets = [...new Set(reps.filter((r) => r.reason === "duplicate" && r.duplicate_of).map((r) => r.duplicate_of))]
          .map((id) => S.preds.find((x) => x.id === id)).filter((x) => x && !x.removed);
        return `<div class="list-row">
          <div class="grow">
            <b>"${esc(p.text)}"</b> <span class="small muted">por ${adminName(profile(p.author_id))} · ${hhmm(p.created_at)}</span>
            ${reps.map((r) => {
              const note = S.reportNotes.find((n) => n.prediction_id === r.prediction_id && n.profile_id === r.profile_id)?.note;
              const why = r.reason === "obvious" ? "óbvia"
                : r.reason === "duplicate" ? `repetida de "${esc(predText(r.duplicate_of))}"`
                : `outros: <i>"${esc(note || "")}"</i>`;
              return `<div class="small">${adminName(profile(r.profile_id))}: ${why}</div>`;
            }).join("")}
          </div>
          <div class="row">
            <button class="btn small danger" data-act="remove" data-p="${p.id}" data-reason="obvious">Remover (óbvia)</button>
            ${dupTargets.map((d) => {
              return `<button class="btn small" data-act="merge" data-a="${p.id}" data-b="${d.id}">Mesclar com "${esc(d.text.slice(0, 40))}"…</button>`;
            }).join("")}
            <button class="btn small" data-act="clear-reports" data-p="${p.id}">Ignorar</button>
          </div>
        </div>`;
      }).join("") : `<div class="muted small">Nenhuma denúncia.</div>`}
    </div>

    <div class="card">
      <h2>👥 Participantes (${S.profiles.length})</h2>
      ${S.profiles.map((p) => `
        <div class="list-row">
          ${avatar(p, "lg")}
          <div class="grow"><b>${esc(p.name)}</b> ${p.is_admin ? `<span class="pill">admin</span>` : ""}
            <div class="small muted">usuário: <b>${esc(p.login)}</b></div>
            <div class="small muted">${CATEGORIES.filter((c) => S.cvotes.some((v) => v.profile_id === p.id && v.category_id === c.id)).length}/${CATEGORIES.length} categorias ·
              ${activePreds().filter((x) => x.author_id === p.id).length} previsões</div></div>
          ${st.locked && !p.is_admin ? `<button class="btn small ${p.unlocked ? "gold" : ""}" data-act="unlock-user" data-u="${p.id}" data-v="${p.unlocked ? "" : "1"}">${p.unlocked ? "🔓 Liberado (trancar)" : "🔓 Reabrir só para ela"}</button>` : ""}
          <button class="btn small" data-act="reset-pin" data-u="${p.id}">Redefinir PIN</button>
          ${p.id !== me().id ? `<button class="btn small danger" data-act="delete-user" data-u="${p.id}">Apagar</button>` : ""}
        </div>`).join("")}
    </div>

    <div class="card">
      <h2>🗑️ Previsões removidas (${removed.length})</h2>
      ${removed.length ? removed.map((p) => `
        <div class="list-row">
          <div class="grow">"${esc(p.text)}" <span class="small muted">por ${adminName(profile(p.author_id))} ·
            ${p.removed_reason === "duplicate" ? `repetida${p.merged_into ? ` de "${esc(predText(p.merged_into))}"` : ""}` : p.removed_reason === "obvious" ? "óbvia" : "removida"}</span></div>
          <button class="btn small" data-act="restore" data-p="${p.id}">Restaurar</button>
        </div>`).join("") : `<div class="muted small">Nenhuma.</div>`}
    </div>
  </div>`;
}

// ───────────────────────── Login / cadastro ─────────────────────────

function renderAuth() {
  const isNew = UI.authMode === "new";
  $("#app").innerHTML = `
    <div class="auth">
      <h1>🏆 Bolão <span style="color:var(--gold)">TGA 2026</span></h1>
      <p class="muted">Vote nos vencedores, faça previsões malucas e dispute o ranking com a galera.</p>
      <button class="btn link small" data-act="hide-auth" style="margin-bottom:10px">← Ver o bolão sem entrar</button>
      <div class="subtabs">
        <button class="btn small ${isNew ? "gold" : ""}" data-act="auth-mode" data-m="new">Sou novo</button>
        <button class="btn small ${!isNew ? "gold" : ""}" data-act="auth-mode" data-m="login">Já tenho cadastro</button>
      </div>
      <form class="card" id="auth-form">
        <label class="field">Seu usuário
          <input name="name" maxlength="30" required autocomplete="nickname"></label>
        <label class="field">PIN (4 a 8 números)
          <input name="pin" inputmode="numeric" pattern="[0-9]{4,8}" maxlength="8" required autocomplete="off" title="De 4 a 8 números"></label>
        ${isNew ? `
          <div class="field">Escolha seu personagem ${charPicker(null)}</div>
          <p class="tiny muted">Use o PIN para entrar em outro aparelho. Não esqueça!</p>` : `
          <p class="tiny muted">Esqueceu o PIN? Peça ao admin para redefinir.</p>`}
        <button class="btn gold" style="width:100%;margin-top:14px">${isNew ? "Entrar no bolão" : "Entrar"}</button>
      </form>
    </div>`;
}

// Galeria de personagens: os já escolhidos por outras pessoas ficam bloqueados.
function charPicker(current) {
  const owner = new Map(S.profiles.filter((p) => p.avatar_url && p.avatar_url !== current).map((p) => [p.avatar_url, p.name]));
  return `<div class="char-grid">${CHARACTERS.map((c) => {
    const taken = owner.get(c.id);
    return `<label class="char ${taken ? "taken" : ""}" title="${esc(taken ? `${c.name} · já é de ${taken}` : c.name)}">
      <input type="radio" name="avatar" value="${esc(c.id)}" ${c.id === current ? "checked" : ""} ${taken ? "disabled" : ""}>
      <img src="${esc(c.id)}" alt="" loading="lazy"><span>${esc(taken || c.name)}</span>
    </label>`;
  }).join("")}</div>`;
}

// ───────────────────────── Modais ─────────────────────────

function openModal(html, onSubmit) {
  const root = $("#modal-root");
  root.innerHTML = `<div class="modal-back"><form class="card modal stack">${html}
    <div class="row"><span class="grow"></span>
      <button type="button" class="btn" data-close>Cancelar</button>
      <button class="btn gold">Confirmar</button></div></form></div>`;
  const form = root.querySelector("form");
  const close = () => (root.innerHTML = "");
  root.querySelector("[data-close]").onclick = close;
  root.querySelector(".modal-back").onclick = (e) => { if (e.target.classList.contains("modal-back")) close(); };
  form.onsubmit = async (e) => {
    e.preventDefault();
    const ok = await onSubmit(new FormData(form));
    if (ok !== false) close();
  };
  form.querySelector("input, select, textarea")?.focus();
}

// Mesclar previsões repetidas: escolhe qual fica e se os votos movidos são invertidos.
function mergeModal(aId, bId) {
  const a = S.preds.find((x) => x.id === aId);
  const others = activePreds().filter((x) => x.id !== aId);
  const tally = (p) => {
    const st = predStats(p);
    return `✅ ${st.yes.length} · ❌ ${st.no.length}`;
  };
  const optLabel = (p) => `"${esc(p.text)}" <span class="muted">— ${esc(profile(p.author_id)?.name)} · ${tally(p)}</span>`;
  openModal(`
    <h2 style="font-size:17px">Mesclar previsões repetidas</h2>
    <div class="small"><b>Previsão A:</b> ${optLabel(a)}</div>
    <label class="field small"><b>Previsão B:</b>
      <select name="b">${others.map((o) => `<option value="${o.id}" ${o.id === bId ? "selected" : ""}>"${esc(o.text)}" — ${esc(profile(o.author_id)?.name)}</option>`).join("")}</select></label>
    <div class="small"><b>Qual fica?</b></div>
    <label class="opt"><input type="radio" name="keep" value="a"> <span>Fica a A (a B é removida)</span></label>
    <label class="opt"><input type="radio" name="keep" value="b"> <span>Fica a B (a A é removida)</span></label>
    <label class="opt"><input type="checkbox" name="invert"> <span><b>Inverter os votos ao mover</b> (Sim vira Não e Não vira Sim).
      Use quando as duas dizem o contrário uma da outra.</span></label>
    <p class="tiny muted">Os votos da removida vão para a que fica, só de quem ainda não votou nela. Quem já votou nas duas mantém o voto que deu na que fica.</p>`,
  (fd) => {
    const b = fd.get("b");
    const keep = fd.get("keep");
    if (!b) { toast("Escolha a previsão B."); return false; }
    if (!keep) { toast("Escolha qual previsão fica."); return false; }
    const [keepId, removeId] = keep === "a" ? [aId, b] : [b, aId];
    return rpc("admin_merge_prediction", { p_remove: removeId, p_keep: keepId, p_invert: fd.get("invert") === "on" },
      fd.get("invert") === "on" ? "Previsões mescladas, com votos invertidos." : "Previsões mescladas.");
  });
  // Sugere manter a mais antiga.
  const pickDefault = () => {
    const b = S.preds.find((x) => x.id === $("#modal-root select[name=b]").value);
    const keepA = !b || new Date(a.created_at) <= new Date(b.created_at);
    $(`#modal-root input[name=keep][value=${keepA ? "a" : "b"}]`).checked = true;
  };
  $("#modal-root select[name=b]").onchange = pickDefault;
  pickDefault();
}

const REASON_LABEL = { obvious: "óbvia", duplicate: "repetida", other: "outros" };

function reportModal(pid) {
  const p = S.preds.find((x) => x.id === pid);
  const others = activePreds().filter((x) => x.id !== pid);
  openModal(`
    <h2 style="font-size:17px">Denunciar "${esc(p.text)}"</h2>
    <label class="opt"><input type="radio" name="reason" value="obvious" checked> <span>É óbvia</span></label>
    <label class="opt"><input type="radio" name="reason" value="duplicate" ${others.length ? "" : "disabled"}> <span>É igual a outra previsão:</span></label>
    <select name="dup" ${others.length ? "" : "disabled"}>
      <option value="">Escolha a previsão…</option>
      ${others.map((o) => `<option value="${o.id}">"${esc(o.text)}" — por ${esc(profile(o.author_id)?.name)}</option>`).join("")}
    </select>
    <label class="opt"><input type="radio" name="reason" value="other"> <span>Outros</span></label>
    <textarea name="note" maxlength="300" rows="3" placeholder="Explique para o admin o problema desta previsão"></textarea>
    <p class="tiny muted">Só o admin vê o texto da denúncia.</p>`, async (fd) => {
    const reason = fd.get("reason");
    const dup = fd.get("dup") || null;
    const note = String(fd.get("note") || "").trim();
    if (reason === "duplicate" && !dup) { toast("Escolha qual previsão é igual."); return false; }
    if (reason === "other" && note.length < 3) { toast("Explique o motivo da denúncia."); return false; }
    return rpc("report_prediction", {
      p_prediction: pid, p_reason: reason,
      p_duplicate_of: reason === "duplicate" ? dup : null,
      p_note: reason === "other" ? note : null,
    }, "Denúncia enviada!");
  });
  const sel = $("#modal-root select");
  sel.onchange = () => { if (sel.value) $("#modal-root input[value=duplicate]").checked = true; };
  const note = $("#modal-root textarea[name=note]");
  note.oninput = () => { if (note.value.trim()) $("#modal-root input[value=other]").checked = true; };
}

function profileModal() {
  openModal(`
    <h2 style="font-size:17px">Seu perfil</h2>
    <div class="field small">Seu personagem ${charPicker(me().avatar_url)}</div>
    <label class="field small">Nome que aparece no bolão
      <input type="text" name="display" maxlength="30" value="${esc(me().display_name || "")}" placeholder="${esc(me().login)}"></label>
    <p class="tiny muted">Deixe em branco para usar seu usuário. Não pode repetir o nome de outra pessoa.</p>
    <p class="small muted">Para entrar em outro aparelho, use seu <b>usuário</b> (<b>${esc(me().login)}</b>) e seu PIN. O usuário não muda.</p>
    <button type="button" class="btn small danger" data-act="logout">Sair deste aparelho</button>`,
  async (fd) => {
    const display = String(fd.get("display") || "").trim();
    if (display !== (me().display_name || "")) {
      const ok = await rpc("set_display_name", { p_name: display || null }, display ? "Nome atualizado!" : "Voltou a mostrar seu login.");
      if (!ok) return false;
    }
    const pick = fd.get("avatar");
    if (pick && pick !== me().avatar_url) return rpc("set_avatar", { p_url: pick }, "Personagem trocado!");
  });
}

// ───────────────────────── Eventos ─────────────────────────

document.addEventListener("click", async (e) => {
  const el = e.target.closest("[data-act]");
  if (!el || el.tagName === "SELECT") return;
  const d = el.dataset;
  const tgt = actingAsOther() ? UI.actAs : null;
  switch (d.act) {
    case "tab":
      e.preventDefault();
      UI.tab = d.tab;
      history.replaceState(null, "", "#" + d.tab);
      render();
      window.scrollTo(0, 0);
      break;
    case "ranktab": UI.rankTab = d.r; render(); break;
    case "toggle-hitters": UI.openHitters = UI.openHitters === d.c ? null : d.c; render(); break;
    case "only-missing": UI.onlyMissing = !UI.onlyMissing; render(); window.scrollTo(0, 0); break;
    case "show-auth": UI.showAuth = true; UI.authShown = false; render(); window.scrollTo(0, 0); break;
    case "hide-auth": UI.showAuth = false; UI.authShown = false; render(); break;
    case "auth-mode": UI.authMode = d.m; renderAuth(); break;
    case "profile": profileModal(); break;
    case "logout":
      if (confirm("Sair deste aparelho? Para voltar, use seu nome e PIN.")) {
        await sb.auth.signOut();
        location.reload();
      }
      break;
    case "vote-cat": {
      const mine = S.cvotes.find((v) => v.profile_id === target() && v.category_id === d.c)?.nominee_id;
      await rpc("vote_category", { p_category: d.c, p_nominee: mine === d.n ? null : d.n, p_target: tgt });
      break;
    }
    case "vote-pred":
      await rpc("vote_prediction", { p_prediction: d.p, p_vote: d.v === "" ? null : d.v === "yes", p_target: tgt });
      break;
    case "report": reportModal(d.p); break;
    case "unreport": await rpc("report_prediction", { p_prediction: d.p, p_reason: null }); break;
    case "flag": await rpc("flag_prediction", { p_prediction: d.p, p_claim: d.claim === "yes" }); break;
    case "unflag": await rpc("flag_prediction", { p_prediction: d.p, p_claim: null }); break;
    // admin
    case "set-winner": await rpc("admin_set_winner", { p_category: d.c, p_nominee: d.n || null }); break;
    case "happened": await rpc("admin_set_happened", { p_prediction: d.p, p_happened: !!d.v }); break;
    case "annul": await rpc("admin_set_annulled", { p_prediction: d.p, p_annulled: !!d.v }); break;
    case "remove":
      if (confirm("Remover esta previsão?")) await rpc("admin_remove_prediction", { p_prediction: d.p, p_reason: d.reason || "admin" }, "Previsão removida.");
      break;
    case "restore": await rpc("admin_restore_prediction", { p_prediction: d.p }, "Previsão restaurada."); break;
    case "merge": mergeModal(d.a, d.b || null); break;
    case "clear-reports": await rpc("admin_clear_reports", { p_prediction: d.p }); break;
    case "clear-flags": await rpc("admin_clear_flags", { p_prediction: d.p }); break;
    case "lock":
      if (confirm(d.v ? "Trancar votos para todos? (início do show)" : "Reabrir a votação para todos?"))
        await rpc("admin_set_locked", { p_locked: !!d.v }, d.v ? "🔒 Votação trancada!" : "Votação reaberta.");
      break;
    case "finish":
      if (confirm(d.v ? "Encerrar o evento? O ranking vira resultado final." : "Reabrir o evento?"))
        await rpc("admin_set_finished", { p_finished: !!d.v }, d.v ? "🏁 Evento encerrado!" : "Evento reaberto.");
      break;
    case "unlock-user": await rpc("admin_set_unlocked", { p_profile: d.u, p_unlocked: !!d.v }); break;
    case "reset-pin": {
      const pin = prompt(`Novo PIN para ${profile(d.u)?.name} (usuário: ${profile(d.u)?.login}) — 4 a 8 números:`);
      if (pin) await rpc("admin_reset_pin", { p_profile: d.u, p_pin: pin }, "PIN redefinido.");
      break;
    }
    case "delete-user":
      if (confirm(`Apagar ${profile(d.u)?.name} (usuário: ${profile(d.u)?.login}) e todos os votos e previsões dela?`))
        await rpc("admin_delete_profile", { p_profile: d.u }, "Participante apagado.");
      break;
  }
});

document.addEventListener("change", async (e) => {
  const el = e.target;
  if (el.dataset.act === "actas") {
    UI.actAs = el.value === me()?.id ? null : el.value;
    render();
  } else if (el.name === "bet" && el.closest("#create-form")) {
    UI.draftBet = el.value;
  }
});

document.addEventListener("input", (e) => {
  if (e.target.closest("#create-form") && e.target.name === "text") UI.draft = e.target.value;
});

document.addEventListener("submit", async (e) => {
  if (e.target.id === "create-form") {
    e.preventDefault();
    const text = (UI.draft || "").trim();
    if (text.length < 3) { toast("Escreva sua previsão."); return; }
    const ok = await rpc("create_prediction", {
      p_text: text, p_bet: (UI.draftBet || "yes") === "yes", p_target: actingAsOther() ? UI.actAs : null,
    }, "Previsão criada! 🔮");
    if (ok) { UI.draft = ""; UI.draftBet = "yes"; render(); }
  } else if (e.target.id === "auth-form") {
    e.preventDefault();
    const fd = new FormData(e.target);
    const fn = UI.authMode === "new" ? "join_pool" : "login_pool";
    if (!S.uid) {
      const { data: auth, error: authError } = await sb.auth.signInAnonymously();
      if (authError) { toast("Não foi possível entrar: " + authError.message); return; }
      S.uid = auth.session.user.id;
    }
    const args = { p_name: String(fd.get("name")).trim(), p_pin: String(fd.get("pin")) };
    if (fn === "join_pool") args.p_avatar = fd.get("avatar") || null;
    const { data, error } = await sb.rpc(fn, args);
    // As mensagens do banco falam em "nome"; na tela de entrada o campo se chama "usuário".
    if (error) { toast(error.message.replace("Nome não encontrado", "Usuário não encontrado").replace("Esse nome já existe", "Esse usuário já existe")); return; }
    if (!data) { toast("PIN incorreto."); return; }
    await load();
    UI.showAuth = false;
    render();
  }
});

// ───────────────────────── Início ─────────────────────────

async function start() {
  if (SUPABASE_URL.startsWith("COLE_AQUI")) {
    $("#app").innerHTML = `<div class="auth card">Configure o Supabase em <code>config.js</code>.</div>`;
    return;
  }
  const { data: { session } } = await sb.auth.getSession();
  S.uid = session?.user.id || null;
  await load();
  render();
  sb.channel("bolao")
    .on("postgres_changes", { event: "*", schema: "public" }, scheduleReload)
    .subscribe();
  document.addEventListener("visibilitychange", () => { if (!document.hidden) scheduleReload(); });
}

start().catch((e) => {
  console.error(e);
  $("#app").innerHTML = `<div class="auth card">Erro ao carregar: ${esc(e.message)}</div>`;
});
