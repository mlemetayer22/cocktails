/* Carnet de cocktails — app autonome (V3).
   Données : classiques.json (livré avec l'app) + recettes perso et bar gardés sur l'appareil,
   synchronisés avec un fichier base.json dans un dépôt GitHub privé. */
(function(){
"use strict";
const VERSION = "3.0.0";

/* ---------- utilitaires ---------- */
const $ = s => document.querySelector(s);
const el = (tag, props, ...kids) => { const n = document.createElement(tag); if (props) for (const k in props){ if (k === "class") n.className = props[k]; else if (k === "text") n.textContent = props[k]; else if (k.startsWith("on")) n.addEventListener(k.slice(2), props[k]); else n.setAttribute(k, props[k]); } for (const c of kids) if (c != null) n.append(c); return n; };
const lsGet = k => { try { return JSON.parse(localStorage.getItem(k)); } catch(e){ return null; } };
const lsSet = (k,v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch(e){ return false; } };
const kebab = s => (s||"").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g,"").replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"") || "recette";
const fmtQ = (q) => q == null ? "" : String(Math.round(q*100)/100).replace(".", ",");
const UNITS = ["cl","ml","trait","goutte","cuillère de bar","cuillère à café","cuillère à soupe","pincée","feuille","tranche","quartier","rondelle","zeste","brin","morceau","pièce"];
const plural = (u,q) => (q != null && q > 1 && u && !["cl","ml"].includes(u)) ? u.replace(/^(\S+)/, m => /[sxz]$/.test(m) ? m : m + (m.endsWith("eau") ? "x" : "s")) : u;
const maintenant = () => new Date().toISOString();
const heure = iso => { try { return new Date(iso).toLocaleTimeString("fr-FR", {hour:"2-digit", minute:"2-digit"}); } catch(e){ return ""; } };
function toast(msg){ const t = $("#toast"); t.textContent = msg; t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(()=> t.hidden = true, 2600); }
const signaler = () => window.dispatchEvent(new Event("cocktails:donnees"));

/* ---------- données locales ---------- */
const CLE_RECETTES = "cocktails.recettes", CLE_SUPPR = "cocktails.supprimees", CLE_BAR = "cocktails.monbar", CLE_SYNC = "cocktails.sync";
let classiques = [];
let perso = (lsGet(CLE_RECETTES) || []).filter(r => r && r.id);
let filtre = "tous";

window.toutesRecettes = () => classiques.concat(perso);

async function chargerClassiques(){
  try { const r = await fetch("classiques.json"); if (!r.ok) throw 0; classiques = (await r.json()).map(x => Object.assign({}, x, {source:"classique"})); }
  catch(e){ classiques = []; }
  render(); signaler();
}

function baseLocale(){
  return {
    recettes: perso.map(r => Object.assign({}, r, {source:"perso"})),
    supprimees: lsGet(CLE_SUPPR) || {},
    bar: { ingredients: lsGet(CLE_BAR) || [], modifieLe: localStorage.getItem(CLE_BAR + ".date") || null }
  };
}
function appliquerLocale(b){
  perso = b.recettes.map(r => Object.assign({}, r, {source:"perso"}));
  lsSet(CLE_RECETTES, perso); lsSet(CLE_SUPPR, b.supprimees);
  lsSet(CLE_BAR, b.bar.ingredients || []);
  try { if (b.bar.modifieLe) localStorage.setItem(CLE_BAR + ".date", b.bar.modifieLe); } catch(e){}
  render(); signaler();
  if (!$("#vue-fiche").hidden && ficheId) ouvrirFiche(ficheId, true);
}

function sauver(rec){
  rec.source = "perso"; rec.modifieLe = maintenant();
  perso = perso.filter(r => r.id !== rec.id).concat([rec]);
  const s = lsGet(CLE_SUPPR) || {}; if (s[rec.id]){ delete s[rec.id]; lsSet(CLE_SUPPR, s); }
  lsSet(CLE_RECETTES, perso); render(); planifierSynchro();
}
function supprimer(id){
  perso = perso.filter(r => r.id !== id);
  const s = lsGet(CLE_SUPPR) || {}; s[id] = maintenant(); lsSet(CLE_SUPPR, s);
  lsSet(CLE_RECETTES, perso); render(); planifierSynchro();
}

/* ---------- fusion de deux bases (appareil / GitHub) ----------
   Par recette : la version modifiée le plus récemment gagne. Une suppression gagne si elle est plus récente
   que la dernière modification. Pour le bar : la liste la plus récente gagne. */
function normaliserBase(b){
  b = b || {};
  const recettes = Array.isArray(b) ? b : (Array.isArray(b.recettes) ? b.recettes : []);
  const bar = b.bar && Array.isArray(b.bar.ingredients) ? b.bar : { ingredients: [], modifieLe: null };
  return { recettes: recettes.filter(r => r && r.id && r.nom), supprimees: (b.supprimees && typeof b.supprimees === "object") ? b.supprimees : {}, bar };
}
function fusionner(a, b){
  a = normaliserBase(a); b = normaliserBase(b);
  const supprimees = Object.assign({}, a.supprimees);
  for (const id in b.supprimees) if (!supprimees[id] || b.supprimees[id] > supprimees[id]) supprimees[id] = b.supprimees[id];
  const parId = {};
  for (const r of a.recettes.concat(b.recettes)){
    const x = parId[r.id];
    if (!x || (r.modifieLe || "") > (x.modifieLe || "")) parId[r.id] = r;
  }
  const recettes = Object.values(parId).filter(r => !(supprimees[r.id] && supprimees[r.id] >= (r.modifieLe || "")))
    .sort((x,y) => x.id.localeCompare(y.id));
  const bar = (b.bar.modifieLe || "") > (a.bar.modifieLe || "") ? b.bar : a.bar;
  return { recettes, supprimees, bar };
}
const empreinte = b => { const n = normaliserBase(b); return JSON.stringify([n.recettes.map(r => [r.id, r.modifieLe || ""]), Object.keys(n.supprimees).sort().map(k => [k, n.supprimees[k]]), n.bar.modifieLe || "", n.bar.ingredients]); };

/* ---------- synchro GitHub ---------- */
let cfg = lsGet(CLE_SYNC) || {};
const sync = { etat: cfg.jeton ? "attente" : "off", message: "", en_cours: false, encore: false, timer: null };

function b64VersTexte(b64){ const bin = atob(b64.replace(/\s/g,"")); const u = new Uint8Array(bin.length); for (let i=0;i<bin.length;i++) u[i] = bin.charCodeAt(i); return new TextDecoder().decode(u); }
function texteVersB64(t){ const u = new TextEncoder().encode(t); let bin = ""; for (let i=0;i<u.length;i+=0x8000) bin += String.fromCharCode.apply(null, u.subarray(i, i+0x8000)); return btoa(bin); }

async function gh(chemin, options){
  const r = await fetch("https://api.github.com" + chemin, Object.assign({ cache: "no-store" }, options, {
    headers: Object.assign({ "Accept": "application/vnd.github+json", "Authorization": "Bearer " + cfg.jeton, "X-GitHub-Api-Version": "2022-11-28" }, (options && options.headers) || {})
  }));
  if (!r.ok){ const e = new Error("github " + r.status); e.status = r.status; try { e.detail = (await r.json()).message; } catch(_){} throw e; }
  return r.status === 204 ? null : r.json();
}
function messageErreur(e){
  if (!navigator.onLine) return "Hors connexion : tes changements restent sur l'appareil et partiront à la prochaine connexion.";
  if (e && e.status === 401) return "Jeton refusé ou expiré. Crée un nouveau jeton et colle-le dans Réglages.";
  if (e && e.status === 403) return "Ce jeton n'a pas le droit d'écrire dans le dépôt (permission Contents : Read and write).";
  if (e && e.status === 404) return "Dépôt introuvable avec ce jeton. Vérifie le nom du dépôt et que le jeton y a accès.";
  return "Synchro impossible pour l'instant (" + ((e && (e.detail || e.message)) || "erreur inconnue") + ").";
}

async function synchroniser(){
  if (!cfg.jeton || !cfg.depot) { majEtat("off"); return; }
  if (sync.en_cours){ sync.encore = true; return; }
  sync.en_cours = true; majEtat("en_cours");
  try {
    if (!cfg.proprio){ const u = await gh("/user"); cfg.proprio = u.login; lsSet(CLE_SYNC, cfg); }
    const chemin = "/repos/" + encodeURIComponent(cfg.proprio) + "/" + encodeURIComponent(cfg.depot) + "/contents/base.json";
    for (let essai = 0; essai < 3; essai++){
      let distant = null, sha = null;
      try { const f = await gh(chemin); sha = f.sha; distant = JSON.parse(b64VersTexte(f.content)); }
      catch(e){ if (e.status !== 404 || !(await depotExiste())) throw e; }
      const fusion = fusionner(baseLocale(), distant);
      if (empreinte(fusion) !== empreinte(baseLocale())) appliquerLocale(fusion);
      if (distant && empreinte(fusion) === empreinte(distant)) break;
      const fichier = { format: "cocktails-base", version: 1, modifieLe: maintenant(), recettes: fusion.recettes, supprimees: fusion.supprimees, bar: fusion.bar };
      try {
        await gh(chemin, { method: "PUT", headers: {"Content-Type":"application/json"}, body: JSON.stringify({
          message: "Cocktails : mise à jour depuis " + appareil(), content: texteVersB64(JSON.stringify(fichier, null, 1) + "\n"), sha: sha || undefined }) });
        break;
      } catch(e){ if ((e.status === 409 || e.status === 422) && essai < 2) continue; throw e; }
    }
    cfg.derniere = maintenant(); lsSet(CLE_SYNC, cfg);
    majEtat("ok");
  } catch(e){
    majEtat(e && [401,403,404].includes(e.status) ? "erreur" : "attente", messageErreur(e));
  } finally {
    sync.en_cours = false;
    if (sync.encore){ sync.encore = false; planifierSynchro(); }
  }
}
async function depotExiste(){
  try { await gh("/repos/" + encodeURIComponent(cfg.proprio) + "/" + encodeURIComponent(cfg.depot)); return true; } catch(e){ return false; }
}
function appareil(){ return /Android/i.test(navigator.userAgent) ? "Android" : (/iPhone|iPad/i.test(navigator.userAgent) ? "iPhone" : "PC"); }
function planifierSynchro(){
  if (!cfg.jeton) { majEtat("off"); return; }
  majEtat("attente");
  clearTimeout(sync.timer); sync.timer = setTimeout(synchroniser, 1500);
}
window.cocktailsPlanifierSynchro = planifierSynchro;

function majEtat(etat, message){
  sync.etat = etat; if (message !== undefined) sync.message = message; else if (etat !== "attente") sync.message = "";
  const p = $("#etat-synchro"), r = $("#sync-etat");
  let txt, cls, detail;
  if (etat === "off"){ txt = "Synchro désactivée"; cls = "warn"; detail = "Pas encore de synchronisation : tes recettes ne sont que sur cet appareil."; }
  else if (etat === "en_cours"){ txt = "Synchronisation…"; cls = ""; detail = "Synchronisation en cours…"; }
  else if (etat === "ok"){ txt = "Synchronisé à " + heure(cfg.derniere); cls = "ok"; detail = "Synchronisé avec " + cfg.proprio + "/" + cfg.depot + " à " + heure(cfg.derniere) + "."; }
  else if (etat === "erreur"){ txt = "Synchro en erreur"; cls = "warn"; detail = sync.message; }
  else { txt = sync.message ? "En attente de synchro" : "Synchro…"; cls = sync.message ? "warn" : ""; detail = sync.message || "Changements en attente d'envoi."; }
  if (p){ p.textContent = txt; p.className = "sync-pill " + cls; }
  if (r){ r.textContent = detail; r.className = "status small" + (cls === "warn" ? " warn" : ""); }
}

/* ---------- navigation ---------- */
const VUES = { collection:"#vue-collection", ajout:"#vue-ajout", bar:"#vue-bar", fiche:"#vue-fiche", reglages:"#vue-reglages" };
function montrer(v){
  for (const k in VUES) $(VUES[k]).hidden = (k !== v);
  document.querySelectorAll("nav.tabs button").forEach(b => { if ((b.dataset.tab === v) || (v === "fiche" && b.dataset.tab === "collection")) b.setAttribute("aria-current","page"); else b.removeAttribute("aria-current"); });
  window.scrollTo(0,0);
}
document.querySelectorAll("nav.tabs button").forEach(b => b.addEventListener("click", () => { window.cocktailsRetourVue = null; montrer(b.dataset.tab); }));
$("#etat-synchro").addEventListener("click", () => { if (cfg.jeton) synchroniser(); else montrer("reglages"); });
window.cocktailsMontrer = montrer;
window.cocktailsOuvrirFiche = id => ouvrirFiche(id);

/* ---------- collection ---------- */
const glassIcon = () => { const s = document.createElementNS("http://www.w3.org/2000/svg","svg"); s.setAttribute("viewBox","0 0 24 24"); s.setAttribute("width","22"); s.setAttribute("height","22"); s.innerHTML = '<path d="M5 4h14l-6 8v6l3 2H8l3-2v-6z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>'; return s; };
function norm(s){ return (s||"").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g,""); }
function render(){
  const q = norm($("#search").value.trim());
  let all = window.toutesRecettes().slice().sort((a,b)=> a.nom.localeCompare(b.nom, "fr"));
  if (filtre !== "tous") all = all.filter(r => r.source === filtre);
  if (q){
    const termes = q.split(/[,;+]|\s+et\s+|\s+/).map(t => t.trim()).filter(t => t.length > 1 || /\d/.test(t));
    const mots = r => [r.nom].concat((r.ingredients||[]).map(i => i.nom)).map(x => norm(x).split(/[\s'’-]+/)).flat();
    const tous = new Set(window.toutesRecettes().map(mots).flat());
    all = all.filter(r => { const m = mots(r); return termes.every(t => tous.has(t) ? m.includes(t) : m.some(x => x.startsWith(t))); });
  }
  $("#count").textContent = window.toutesRecettes().length + " recettes";
  const list = $("#list"); list.textContent = "";
  if (!all.length){ list.append(el("p",{class:"empty", text: q ? "Aucune recette ne correspond." : (filtre === "perso" ? "Pas encore de recette perso. Ajoute-en une depuis l'onglet Ajouter." : "Aucune recette.")})); return; }
  for (const r of all){
    list.append(el("button",{class:"item", onclick: ()=> ouvrirFiche(r.id)},
      el("span",{class:"glass"}, glassIcon()),
      el("span",{class:"grow"}, el("div",{class:"t", text:r.nom}), el("div",{class:"s", text:(r.ingredients||[]).map(i=>i.nom).join(", ")})),
      el("span",{class:"tag" + (r.source === "perso" ? " perso" : ""), text: r.source === "perso" ? "Perso" : "Classique"})));
  }
}
$("#search").addEventListener("input", render);
document.querySelectorAll(".chip").forEach(c => c.addEventListener("click", () => { filtre = c.dataset.f; document.querySelectorAll(".chip").forEach(x => x.setAttribute("aria-pressed", x === c ? "true":"false")); render(); }));

/* ---------- fiche ---------- */
let ficheId = null;
function ouvrirFiche(id, silencieux){
  const r = window.toutesRecettes().find(x => x.id === id);
  const box = $("#fiche"); box.textContent = "";
  if (!r){ montrer("collection"); return; }
  ficheId = id;
  const sheet = el("article",{class:"sheet"});
  sheet.append(el("div",{class:"row", style:"justify-content:space-between"}, el("h2",{text:r.nom}), el("span",{class:"tag"+(r.source==="perso"?" perso":""), text: r.source==="perso"?"Perso":"Classique"})));
  const meta = el("div",{class:"meta"});
  if (r.verre) meta.append(el("span",null,"Verre : ", el("b",{text:r.verre})));
  if (r.garniture) meta.append(el("span",null,"Garniture : ", el("b",{text:r.garniture})));
  if (meta.childNodes.length) sheet.append(meta);
  const ul = el("ul",{class:"ing"});
  for (const i of (r.ingredients||[])){
    const q = [fmtQ(i.quantite), plural(i.unite, i.quantite)].filter(Boolean).join(" ");
    ul.append(el("li",{class:"q", text: q || "—"}), el("li",{class:"n"}, i.nom, i.note ? el("small",{text:" · " + i.note}) : null));
  }
  sheet.append(el("div",{class:"panel"}, el("h3",{text:"Ingrédients"}), ul));
  if ((r.materiel||[]).length){ const m = el("div",{class:"mat"}); r.materiel.forEach(x => m.append(el("span",{text:x}))); sheet.append(el("div",{class:"panel"}, el("h3",{text:"Matériel"}), m)); }
  if ((r.etapes||[]).length){ const ol = el("ol",{class:"steps"}); r.etapes.forEach(x => ol.append(el("li",{text:x}))); sheet.append(el("div",{class:"panel"}, el("h3",{text:"Étapes"}), ol)); }
  const actions = el("div",{class:"row"});
  if (r.source === "perso"){
    actions.append(el("button",{class:"btn ghost grow", text:"Modifier", onclick: ()=> editer(r)}));
    const del = el("button",{class:"btn ghost", text:"Supprimer", onclick: ()=>{
      del.hidden = true;
      const c = el("div",{class:"confirm"}, el("span",{class:"grow", text:"Supprimer « " + r.nom + " » ?"}),
        el("button",{class:"btn danger", text:"Oui, supprimer", onclick: ()=>{ supprimer(r.id); toast("Recette supprimée"); montrer("collection"); }}),
        el("button",{class:"btn ghost", text:"Non", onclick: ()=>{ c.remove(); del.hidden = false; }}));
      actions.after(c);
    }});
    actions.append(del);
  } else {
    actions.append(el("button",{class:"btn ghost grow", text:"Copier dans mes recettes pour l'adapter", onclick: ()=> editer(Object.assign({}, r, {id:null, nom: r.nom + " (ma version)"}))}));
  }
  sheet.append(actions);
  box.append(sheet);
  if (!silencieux) montrer("fiche");
}
$("#fiche-back").addEventListener("click", ()=> { montrer(window.cocktailsRetourVue || "collection"); window.cocktailsRetourVue = null; });

/* ---------- analyse locale ---------- */
const FRAC = {"½":".5","¼":".25","¾":".75","⅓":".333","⅔":".667"};
const UNIT_RX = [
  [/^(cl|centilitres?)\b/i, "cl"], [/^(ml|millilitres?)\b/i, "ml"], [/^(oz|onces?|ounces?)\b/i, "oz"],
  [/^(traits?|dash(es)?)\b/i, "trait"], [/^(gouttes?|drops?)\b/i, "goutte"],
  [/^(cuill[eè]res?\s+de\s+bar|bar\s*spoons?|barspoons?)\b/i, "cuillère de bar"],
  [/^(cuill[eè]res?\s+[àa]\s+caf[ée]|c\.?\s*[àa]\s*c\.?|cc|tsp|teaspoons?)(?=\s|$)/i, "cuillère à café"],
  [/^(cuill[eè]res?\s+[àa]\s+soupe|c\.?\s*[àa]\s*s\.?|cs|tbsp|tablespoons?)(?=\s|$)/i, "cuillère à soupe"],
  [/^(pinc[ée]es?|pinch(es)?)\b/i, "pincée"], [/^(feuilles?|leaves|leaf)\b/i, "feuille"],
  [/^(tranches?|slices?)\b/i, "tranche"], [/^(quartiers?|wedges?)\b/i, "quartier"], [/^(rondelles?|wheels?)\b/i, "rondelle"],
  [/^(zestes?|twists?|peels?)\b/i, "zeste"], [/^(brins?|sprigs?)\b/i, "brin"], [/^(morceaux?|cubes?)\b/i, "morceau"]
];
const WORDNUM = {un:1, une:1, deux:2, trois:3, quatre:4, cinq:5, six:6, huit:8, dix:10, one:1, two:2, three:3};
const EN = {"white rum":"rhum blanc","dark rum":"rhum ambré","lime juice":"jus de citron vert","lemon juice":"jus de citron","simple syrup":"sirop de sucre","sugar syrup":"sirop de sucre","mint":"menthe","soda water":"eau gazeuse","club soda":"eau gazeuse","sugar":"sucre","ice":"glaçon","orange juice":"jus d'orange","sweet vermouth":"vermouth rouge","dry vermouth":"vermouth dry","egg white":"blanc d'œuf","lime":"citron vert","lemon":"citron","orange":"orange","angostura bitters":"angostura","tonic water":"tonic","ginger beer":"ginger beer","orgeat syrup":"sirop d'orgeat","orgeat":"sirop d'orgeat","grenadine syrup":"sirop de grenadine","grenadine":"sirop de grenadine","orange curaçao":"triple sec","orange curacao":"triple sec","cranberry juice":"jus de cranberry","pineapple juice":"jus d'ananas","grapefruit juice":"jus de pamplemousse","coconut cream":"crème de coco","heavy cream":"crème fraîche liquide","egg white":"blanc d'œuf"};
const SYN = {"angostura bitters":"angostura","eau pétillante":"eau gazeuse","soda":"eau gazeuse","cointreau":"triple sec","curaçao":"triple sec","curacao":"triple sec","grand marnier":"triple sec","rhum brun":"rhum ambré","rhum vieux":"rhum ambré","orange curaçao":"triple sec","curaçao orange":"triple sec","curaçao bleu":"blue curaçao","orgeat":"sirop d'orgeat","citron":"citron jaune","lime":"citron vert"};
/* conventions partagées avec la recherche par ingrédients : agrumes nommés par le fruit, sirop de canne = sirop de sucre */
const POST = [
  [/^jus (?:de |d')?(citron vert|citron jaune|citron|lime)$/, m => ({nom: m[1] === "citron" ? "citron jaune" : (m[1] === "lime" ? "citron vert" : m[1]), note:"jus frais"})],
  [/^jus (?:de |d')?pamplemousse$/, () => ({nom:"pamplemousse", note:"jus frais"})],
  [/^(?:sirop de canne|sirop de sucre de canne|sucre de canne liquide|sirop de sucre de canne liquide)$/, () => ({nom:"sirop de sucre", note:"de canne"})]
];
const IGNORE = /^(glace|glace pilée|glaçon|glaçons pilés|glaçon pilé|ice|crushed ice)$/;
const KEEP_S = new Set(["jus","ananas","cassis","anis","pastis","bitters","frais","noix","mais","maïs","pilés","pilé","gras","cognac's"]);
function singular(name){
  return name.split(" ").map(w => (w.length > 3 && /s$/.test(w) && !KEEP_S.has(w) && !/ss$/.test(w)) ? w.slice(0,-1) : w).join(" ");
}
function canon(raw){
  let n = raw.toLowerCase().replace(/[’]/g,"'").replace(/\s+/g," ").trim().replace(/[.;,]+$/,"");
  n = n.replace(/^(de |d'|of )/,"").trim();
  if (EN[n]) n = EN[n];
  n = singular(n);
  if (SYN[n]) n = SYN[n];
  return n;
}
function parseQty(s){
  s = s.replace(/[½¼¾⅓⅔]/g, m => FRAC[m]).replace(/(\d)\s*\.(\d)/, "$1.$2");
  let m = s.match(/^(\d+)\s+(\d+)\s*\/\s*(\d+)/); if (m) return [+m[1] + m[2]/m[3], s.slice(m[0].length)];
  m = s.match(/^(\d+)\s*\/\s*(\d+)/); if (m) return [m[1]/m[2], s.slice(m[0].length)];
  m = s.match(/^(\d*[.,]?\d+)(?:\s*(?:à|-|–)\s*\d*[.,]?\d+)?/); if (m) return [parseFloat(m[1].replace(",", ".")), s.slice(m[0].length)];
  m = s.match(/^([a-zé]+)\b/i); if (m && WORDNUM[m[1].toLowerCase()]) return [WORDNUM[m[1].toLowerCase()], s.slice(m[0].length)];
  return [null, s];
}
function parseUnit(s){
  s = s.trim();
  for (const [rx,u] of UNIT_RX){ const m = s.match(rx); if (m) return [u, s.slice(m[0].length).trim()]; }
  return [null, s];
}
function parseIngredient(line){
  const texte = line.trim();
  let s = texte.replace(/^[-•*·▪●–]\s*/, "");
  let note = null;
  const par = s.match(/\(([^)]*)\)/); if (par){ note = par[1].trim(); s = s.replace(par[0], " ").replace(/\s+/g," ").trim(); }
  // "Rhum blanc : 5 cl"  ou "Rhum blanc 5cl"
  const tail = s.match(/^(.*?[a-zéèàç'])\s*[:–-]?\s*(\d[\d.,/\s]*)\s*([a-zA-Zéè.\s]{1,22})?$/i);
  let q = null, u = null, name = s;
  const startsNum = /^[\d½¼¾⅓⅔]/.test(s) || /^(une?|deux|trois|quatre|cinq|six|huit|dix|one|two|three)\b/i.test(s);
  if (startsNum){ [q, name] = parseQty(s); [u, name] = parseUnit(name); }
  else if (tail && parseUnit(tail[3]||"")[0]){ name = tail[1]; [q] = parseQty(tail[2].trim()); [u] = parseUnit(tail[3]); }
  else { [u, name] = parseUnit(s); }
  if (u === "oz" && q != null){ q = Math.round(q * 3 * 2) / 2; u = "cl"; }
  else if (u === "oz"){ u = "cl"; }
  const fill = name.match(/\s*(pour compl[ée]ter|à compl[ée]ter|compl[ée]ter|top|to top|en finition|selon le go[uû]t)\s*$/i);
  if (fill){ name = name.slice(0, fill.index); note = note ? note + ", " + fill[1] : fill[1]; }
  const prep = name.match(/\s+((?:coupée?s?|pressée?s?|écrasée?s?|râpée?s?|tranchée?s?)(?=\s|$).*|en (?:quartiers?|rondelles?|morceaux|dés)(?=\s|$).*)$/i);
  if (prep){ name = name.slice(0, prep.index); note = note ? note + ", " + prep[1].toLowerCase() : prep[1].toLowerCase(); }
  const frais = name.match(/\s+(frais|fra[iî]che|fra[iî]chement press[ée]e?)$/i);
  if (frais){ name = name.slice(0, frais.index); note = note ? note + ", " + frais[1].toLowerCase() : frais[1].toLowerCase(); }
  let nom = canon(name);
  for (const [rx,f] of POST){ const m = nom.match(rx); if (m){ const r = f(m); nom = r.nom; if (!note || note === "frais") note = r.note; else if (!/jus|canne/.test(note)) note = r.note + ", " + note; break; } }
  if (note && /facultati|optionn?el|optional/i.test(note)) note = "facultatif";
  return { nom, quantite: q, unite: u, note, texte, _ignore: IGNORE.test(nom), _score: (q != null ? 2 : 0) + (u ? 2 : 0) };
}
const HEAD = [
  [/^(ingr[ée]dients?|ingredients|il (vous |te )?faut)\b/i, "ing"],
  [/^(pr[ée]paration|[ée]tapes?|instructions?|m[ée]thode|method|directions|r[ée]alisation|recette)\b/i, "steps"],
  [/^(mat[ée]riel|ustensiles?|equipment|tools|mat[ée]riaux)\b/i, "mat"],
  [/^(verres?|glass(ware)?)\b/i, "verre"],
  [/^(garniture|d[ée]cor(ation)?|garnish)\b/i, "garn"]
];
const VERBS = /\b(verser|ajouter|secouer|mélanger|melanger|remuer|filtrer|servir|décorer|decorer|garnir|piler|écraser|ecraser|remplir|compléter|completer|presser|frapper|mixer|déposer|deposer|givrer|refroidir|placer|mettre|couper|shake|stir|strain|pour|add|fill|garnish|top|muddle|serve|combine)\b/i;
const GLASSES = [
  [/old[\s-]?fashioned|tumbler bas|rocks/i, "verre old fashioned"], [/highball|collins|tumbler haut|tumbler/i, "verre highball"],
  [/coupette|\bcoupe\b/i, "coupe"], [/verre [àa] martini|martini glass|verre [àa] cocktail/i, "verre à martini"],
  [/fl[ûu]te/i, "flûte"], [/tiki/i, "verre tiki"], [/mug (en )?cuivre|copper mug/i, "mug en cuivre"],
  [/verre ballon|verre [àa] vin|wine glass/i, "verre ballon"], [/hurricane/i, "verre hurricane"]
];
const MATS = [
  [/shaker|secouer|frapper|shake/i, "shaker"], [/double filtr|passoire fine|fine strain/i, "passoire fine"],
  [/filtr|passoire|strain/i, "passoire"], [/verre [àa] m[ée]lange|mixing glass|stir\b|remuer/i, "verre à mélange"],
  [/cuill[eè]re de bar|bar ?spoon|remuer|stir\b/i, "cuillère de bar"], [/piler|pilon|[ée]craser|muddl/i, "pilon"],
  [/mixer|blender|mixeur/i, "blender"], [/presse[\s-]?agrumes|presser|squeez/i, "presse-agrumes"],
  [/\bcl\b|\bml\b|\boz\b|doseur|jigger/i, "doseur"], [/couteau|[ée]plucheur|zest(er)?\b|peeler/i, "couteau ou éplucheur"]
];
function detectGlass(t){ for (const [rx,g] of GLASSES) if (rx.test(t)) return g; return null; }

function analyseLocale(text){
  const lines = text.replace(/\r/g,"").split("\n").map(l => l.trim()).filter(Boolean);
  let nom = "", verre = null, garniture = null, sec = null, matExplicit = [];
  const ing = [], steps = [];
  for (let raw of lines){
    let line = raw.replace(/^[#*_]+\s*|\s*[*_]+$/g, "");
    let h = null;
    for (const [rx,k] of HEAD){ const m = line.match(rx); if (m && line.length < 80){ const rest = line.slice(m[0].length).replace(/^[^:]*?:\s*|^\s*[-–]\s*/, "").trim(); const isHead = /:\s*/.test(line.slice(m[0].length, m[0].length+15)) || !rest || line.length < 30; if (isHead){ h = [k, line.includes(":") ? line.slice(line.indexOf(":")+1).trim() : ""]; } break; } }
    if (h){
      sec = h[0];
      if (h[1]){
        if (sec === "ing") h[1].split(/[,;]\s*/).forEach(x => x && ing.push(parseIngredient(x)));
        else if (sec === "verre") verre = detectGlass(h[1]) || h[1].toLowerCase();
        else if (sec === "garn") garniture = h[1];
        else if (sec === "mat") h[1].split(/[,;]\s*/).forEach(x => x && matExplicit.push(x.toLowerCase()));
        else steps.push(h[1]);
      }
      continue;
    }
    const numbered = /^\d+\s*[.)]\s+/.test(line) && !/^\d+\s*[.)]\s*\d/.test(line);
    const clean = line.replace(/^\d+\s*[.)]\s+/, "").replace(/^[-•*·▪●–]\s*/, "");
    if (!nom && !sec && clean.length < 60 && !VERBS.test(clean) && parseIngredient(clean)._score === 0){ nom = clean.replace(/^(recette (du|de la|de l'|des|de)\s+|cocktail\s*:\s*)/i,"").replace(/[:.]$/,"").trim(); continue; }
    if (sec === "ing"){ const pi = parseIngredient(clean); if (pi._score === 0 && (/[.!]$/.test(clean) || (VERBS.test(clean) && clean.length > 35))){ sec = "steps"; clean.split(/(?<=[.!])\s+(?=[A-ZÉÈÀ])/).forEach(x => steps.push(x)); } else ing.push(pi); continue; }
    if (sec === "mat"){ matExplicit.push(clean.toLowerCase()); continue; }
    if (sec === "verre"){ verre = detectGlass(clean) || clean.toLowerCase(); continue; }
    if (sec === "garn"){ garniture = clean; continue; }
    // phrase contenant une liste d'ingrédients séparés par des virgules ("Cosmopolitan : 4 cl vodka, 2 cl ...")
    const nl = clean.match(/^([^:\d]{2,40}):\s*(.+)$/);
    if (!nom && nl && !VERBS.test(nl[1])){ nom = nl[1].trim(); line = nl[2]; }
    const sentences = (nl && nom === nl[1].trim() ? nl[2] : clean).split(/(?<=[.!])\s+(?=[A-ZÉÈÀ])/);
    if (sentences.length > 1 || (nl && nom === nl[1].trim())){
      let used = false;
      for (const sent of sentences){
        const parts = sent.replace(/[.!]$/,"").split(/,\s*|\s+et\s+(?=\d)/);
        const parsed = parts.map(parseIngredient);
        if (parts.length >= 2 && parsed.filter(x => x._score >= 2).length >= Math.ceil(parts.length * 0.6) && !VERBS.test(sent)) { parsed.forEach(x => ing.push(x)); used = true; }
        else if (parts.length === 1 && parsed[0]._score >= 2 && !VERBS.test(sent) && sent.length < 50) { ing.push(parsed[0]); used = true; }
        else { steps.push(sent); used = true; }
      }
      if (used) continue;
    }
    if (sec === "steps" || numbered){ clean.split(/(?<=[.!])\s+(?=[A-ZÉÈÀ])/).forEach(x => steps.push(x)); continue; }
    // sans section : on devine
    const p = parseIngredient(clean);
    if (p._score >= 2 || (clean.length < 35 && !VERBS.test(clean) && !/[.!]$/.test(clean))) ing.push(p);
    else clean.split(/(?<=[.!])\s+(?=[A-ZÉÈÀ])/).forEach(x => steps.push(x));
  }
  const all = text.toLowerCase();
  if (!verre) verre = detectGlass(all);
  const mat = [];
  matExplicit.forEach(m => { const g = detectGlass(m); const v = g || m; if (!mat.includes(v)) mat.push(v); });
  for (const [rx,m] of MATS) if (rx.test(all) && !mat.includes(m)) mat.push(m);
  if (mat.includes("passoire fine") && !mat.includes("passoire")) mat.splice(mat.indexOf("passoire fine"),0,"passoire");
  if (verre){ const vg = verre.startsWith("verre") || ["coupe","flûte","mug en cuivre"].includes(verre) ? verre : "verre " + verre; if (!mat.includes(vg)) mat.push(vg); }
  if (!garniture){ const g = all.match(/(?:d[ée]corer|garnir)\s+(?:avec\s+|d['’]une?\s+|de\s+|d['’])([^.\n]+)/i); if (g) garniture = g[1].trim(); }
  return { nom: nom || "Cocktail sans nom", verre, garniture, materiel: mat,
           ingredients: ing.filter(i => i.nom && !i._ignore).map(({_score, _ignore, ...i}) => i), etapes: steps.map(s => s.trim()).filter(Boolean) };
}


/* ---------- passerelle Claude : demande à copier, réponse JSON à recoller ---------- */
function demandeClaude(text){
  return `Tu extrais une recette de cocktail pour mon application. Réponds UNIQUEMENT avec un bloc de code json (rien avant, rien après), en français, au format :
{"nom": string, "verre": string|null, "garniture": string|null,
 "ingredients": [{"nom": string, "quantite": number|null, "unite": string|null, "note": string|null, "texte": string}],
 "materiel": [string], "etapes": [string]}
S'il y a plusieurs recettes, renvoie un tableau de ces objets.
Règles :
- ingredients.nom : nom canonique en minuscules, au singulier, sans quantité ni adjectif de fraîcheur (ex. "rhum blanc", "sirop de sucre", "menthe", "angostura", "eau gazeuse"). Jus d'agrumes : nom du fruit avec note "jus frais" ("citron vert", "citron jaune", "pamplemousse") ; les autres jus gardent "jus de ..." ("jus d'orange", "jus d'ananas", "jus de cranberry"). "sirop de canne" -> "sirop de sucre" avec note "de canne". Cointreau, curaçao -> "triple sec". Rhum brun -> "rhum ambré". Marques qui sont l'ingrédient : garder ("campari"). La glace et les glaçons ne sont PAS des ingrédients (mentionne-les dans les étapes). Ingrédient optionnel : note "facultatif".
- unite parmi : ${UNITS.join(", ")}, ou null. Convertis oz en cl (1 oz = 3 cl). "8 feuilles de menthe" -> quantite 8, unite "feuille", nom "menthe".
- note : précision utile ("frais", "pour compléter"), sinon null. texte : la ligne d'origine.
- materiel : tout le matériel nécessaire, même implicite (secouer -> "shaker", filtrer -> "passoire", remuer -> "verre à mélange" et "cuillère de bar", piler -> "pilon", dosages -> "doseur"), plus le verre (ex. "verre old fashioned", "coupe", "verre highball"). En minuscules.
- verre : type de verre court ("coupe", "highball", "old fashioned"…) ou null.
- etapes : phrases courtes, dans l'ordre, à l'infinitif.
- Ne rien inventer qui ne soit pas dans le texte, sauf le matériel implicite.

Recette :
"""
${text.slice(0, 8000)}
"""`;
}

/* Reconnaît un JSON collé (réponse de Claude, fichier de sauvegarde). Renvoie null si ce n'est pas du JSON. */
function lireJson(text){
  let t = text.trim();
  const bloc = t.match(/```(?:json)?\s*([\s\S]*?)```/i); if (bloc) t = bloc[1].trim();
  const i = t.search(/[[{]/); if (i < 0) return null;
  const fin = Math.max(t.lastIndexOf("}"), t.lastIndexOf("]")); if (fin < i) return null;
  try { return JSON.parse(t.slice(i, fin + 1)); } catch(e){ return null; }
}
function nettoyerRecette(r){
  if (!r || typeof r !== "object" || !Array.isArray(r.ingredients)) return null;
  const txt = v => (v == null || v === "") ? null : String(v).trim();
  return {
    nom: txt(r.nom) || "Cocktail sans nom", verre: txt(r.verre), garniture: txt(r.garniture),
    ingredients: r.ingredients.filter(i => i && i.nom).map(i => ({ nom: String(i.nom).trim().toLowerCase(), quantite: (i.quantite == null || isNaN(+i.quantite)) ? null : +i.quantite, unite: txt(i.unite), note: txt(i.note), texte: txt(i.texte) || String(i.nom) })),
    materiel: (Array.isArray(r.materiel) ? r.materiel : []).map(x => String(x).toLowerCase().trim()).filter(Boolean),
    etapes: (Array.isArray(r.etapes) ? r.etapes : []).map(x => String(x).trim()).filter(Boolean)
  };
}

/* ---------- formulaire d'ajout ---------- */
let enEdition = null;
function ligneIng(i){
  i = i || {nom:"", quantite:null, unite:null, note:null, texte:""};
  const sel = el("select",{"aria-label":"Unité"}); sel.append(el("option",{value:"", text:"—"}));
  const units = UNITS.slice(); if (i.unite && !units.includes(i.unite)) units.push(i.unite);
  units.forEach(u => { const o = el("option",{value:u, text:u}); if (u === i.unite) o.selected = true; sel.append(o); });
  const row = el("div",{class:"ing-row"},
    el("input",{type:"text", inputmode:"decimal", value: fmtQ(i.quantite), "aria-label":"Quantité", placeholder:"Qté", class:"q"}),
    sel,
    el("input",{type:"text", value: i.nom + (i.note ? " (" + i.note + ")" : ""), "aria-label":"Ingrédient", placeholder:"Ingrédient (précision entre parenthèses)", class:"n"}),
    el("button",{class:"x", "aria-label":"Retirer", text:"×", onclick: ()=> row.remove()}));
  if (i.texte && i.texte.toLowerCase() !== (i.nom||"").toLowerCase()) row.append(el("div",{class:"orig", text:"Texte d'origine : " + i.texte}));
  row._texte = i.texte;
  return row;
}
function remplirForm(r, statut, cls){
  $("#analyse-status").textContent = statut; $("#analyse-status").className = "status small" + (cls ? " " + cls : "");
  $("#f-nom").value = r.nom || ""; $("#f-verre").value = r.verre || ""; $("#f-garniture").value = r.garniture || "";
  const box = $("#f-ing"); box.textContent = ""; (r.ingredients||[]).forEach(i => box.append(ligneIng(i)));
  $("#f-mat").value = (r.materiel||[]).join("\n"); $("#f-etapes").value = (r.etapes||[]).join("\n");
  $("#etape-coller").hidden = true; $("#etape-lot").hidden = true; $("#etape-verif").hidden = false; window.scrollTo(0,0);
}
function lireForm(){
  const ingredients = [...document.querySelectorAll("#f-ing .ing-row")].map(row => {
    const qv = row.querySelector(".q").value.trim().replace(",", ".");
    let n = row.querySelector(".n").value.trim(), note = null;
    const p = n.match(/\(([^)]*)\)\s*$/); if (p){ note = p[1].trim() || null; n = n.slice(0, p.index).trim(); }
    const quantite = qv === "" || isNaN(parseFloat(qv)) ? null : parseFloat(qv);
    const unite = row.querySelector("select").value || null;
    const nom = n.toLowerCase();
    const texte = row._texte || [fmtQ(quantite), plural(unite, quantite), nom].filter(Boolean).join(" ");
    return { nom, quantite, unite, note, texte };
  }).filter(i => i.nom);
  const lines = id => $(id).value.split("\n").map(s => s.trim()).filter(Boolean);
  return { nom: $("#f-nom").value.trim() || "Cocktail sans nom", verre: $("#f-verre").value.trim() || null, garniture: $("#f-garniture").value.trim() || null,
           ingredients, materiel: lines("#f-mat").map(s => s.toLowerCase()), etapes: lines("#f-etapes") };
}
function resetAjout(){ enEdition = null; lot = []; $("#ajout-titre").textContent = "Ajouter une recette"; $("#etape-coller").hidden = false; $("#etape-verif").hidden = true; $("#etape-lot").hidden = true; $("#partage-note").hidden = true; }
function editer(r){ enEdition = r.id; $("#ajout-titre").textContent = r.id ? "Modifier la recette" : "Adapter la recette"; remplirForm(r, r.id ? "Modifie ce que tu veux puis enregistre." : "Cette copie sera enregistrée dans tes recettes.", ""); montrer("ajout"); }
const nouvelId = nom => kebab(nom) + "-" + Date.now().toString(36) + Math.random().toString(36).slice(2,5);

/* plusieurs recettes d'un coup (tableau renvoyé par Claude) */
let lot = [];
function montrerLot(recettes){
  lot = recettes;
  $("#lot-status").textContent = recettes.length + " recettes reconnues. Tu pourras les modifier une par une ensuite.";
  const ul = $("#lot-liste"); ul.textContent = "";
  recettes.forEach(r => ul.append(el("li",null, r.nom, el("small",{text: r.ingredients.map(i => i.nom).join(", ")}))));
  $("#etape-coller").hidden = true; $("#etape-verif").hidden = true; $("#etape-lot").hidden = false; window.scrollTo(0,0);
}
$("#lot-ok").addEventListener("click", () => {
  lot.forEach(r => sauver(Object.assign(r, { id: nouvelId(r.nom) })));
  toast(lot.length + " recettes enregistrées"); $("#brut").value = ""; resetAjout(); filtre = "perso";
  document.querySelectorAll(".chip").forEach(x => x.setAttribute("aria-pressed", x.dataset.f === "perso" ? "true":"false")); render(); montrer("collection");
});
$("#lot-annuler").addEventListener("click", resetAjout);

function analyserTexte(text){
  const j = lireJson(text);
  if (j && !Array.isArray(j) && Array.isArray(j.recettes)){ importerBase(j); return; }
  if (j){
    const liste = (Array.isArray(j) ? j : [j]).map(nettoyerRecette).filter(Boolean);
    if (liste.length > 1){ montrerLot(liste); return; }
    if (liste.length === 1){ enEdition = null; remplirForm(liste[0], "Recette lue depuis la réponse de Claude. Vérifie et enregistre.", ""); return; }
  }
  const r = analyseLocale(text);
  let statut = "Analyse automatique (sans Claude). Vérifie bien chaque ligne.", cls = "warn";
  if (!r.ingredients.length){ statut += " Aucun ingrédient reconnu : ajoute-les à la main."; cls = "err"; }
  enEdition = null; remplirForm(r, statut, cls);
}
$("#analyser").addEventListener("click", () => {
  const text = $("#brut").value.trim();
  if (!text){ toast("Colle d'abord une recette ou la réponse de Claude."); return; }
  analyserTexte(text);
});
async function copier(t){
  try { await navigator.clipboard.writeText(t); return true; }
  catch(e){ const ta = el("textarea"); ta.value = t; document.body.append(ta); ta.select(); let ok = false; try { ok = document.execCommand("copy"); } catch(_){} ta.remove(); return ok; }
}
$("#preparer-claude").addEventListener("click", async () => {
  const text = $("#brut").value.trim();
  if (!text){ toast("Colle d'abord le texte de la recette."); return; }
  if (lireJson(text)){ toast("C'est déjà une réponse de Claude : appuie sur Analyser."); return; }
  if (await copier(demandeClaude(text))){ toast("Demande copiée. Colle-la dans Claude."); $("#brut").value = ""; $("#brut").placeholder = "Colle ici la réponse de Claude, puis appuie sur Analyser."; }
  else toast("Copie impossible sur cet appareil.");
});
$("#exemple").addEventListener("click", () => {
  $("#brut").value = "Whisky Sour\n\nIngrédients :\n- 2 oz de bourbon\n- 3/4 oz de jus de citron frais\n- 2 cl de sirop de sucre\n- 1 blanc d'œuf (facultatif)\n- 2 traits d'angostura\n\nPréparation :\n1. Verser tous les ingrédients dans un shaker sans glace et secouer 10 secondes.\n2. Ajouter des glaçons et secouer à nouveau vigoureusement.\n3. Filtrer dans un verre old fashioned rempli de glaçons.\n4. Décorer avec quelques gouttes d'angostura et une cerise.";
});
$("#add-ing").addEventListener("click", () => { const row = ligneIng(); $("#f-ing").append(row); row.querySelector(".n").focus(); });
$("#recommencer").addEventListener("click", () => { const back = enEdition; resetAjout(); if (back) ouvrirFiche(back); });
$("#enregistrer").addEventListener("click", () => {
  const r = lireForm();
  if (!r.ingredients.length){ toast("Ajoute au moins un ingrédient."); return; }
  r.id = enEdition || nouvelId(r.nom);
  sauver(r); toast("Recette enregistrée"); $("#brut").value = ""; resetAjout(); ouvrirFiche(r.id);
});

/* ---------- réglages ---------- */
function remplirReglages(){ $("#r-jeton").value = cfg.jeton || ""; $("#r-depot").value = cfg.depot || "cocktails-donnees"; $("#r-version").textContent = "Version " + VERSION; majEtat(sync.etat); }
$("#r-connecter").addEventListener("click", () => {
  const jeton = $("#r-jeton").value.trim(), depot = $("#r-depot").value.trim().replace(/^.*\//, "");
  if (!jeton || !depot){ toast("Renseigne le jeton et le nom du dépôt."); return; }
  if (jeton !== cfg.jeton || depot !== cfg.depot) cfg = { jeton, depot };
  lsSet(CLE_SYNC, cfg); synchroniser();
});
$("#r-deconnecter").addEventListener("click", () => { cfg = {}; lsSet(CLE_SYNC, cfg); remplirReglages(); majEtat("off"); toast("Jeton oublié sur cet appareil. Tes recettes restent ici."); });
document.querySelector('nav.tabs button[data-tab="reglages"]').addEventListener("click", remplirReglages);

$("#r-exporter").addEventListener("click", () => {
  const b = baseLocale();
  const fichier = { format: "cocktails-base", version: 1, modifieLe: maintenant(), recettes: b.recettes, supprimees: b.supprimees, bar: b.bar };
  const url = URL.createObjectURL(new Blob([JSON.stringify(fichier, null, 1)], {type:"application/json"}));
  const a = el("a",{href:url, download:"cocktails-" + new Date().toISOString().slice(0,10) + ".json"}); document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
});
function importerBase(j){
  const avant = perso.length;
  const fusion = fusionner(baseLocale(), j);
  appliquerLocale(fusion); planifierSynchro();
  toast("Import terminé : " + fusion.recettes.length + " recettes perso (" + Math.max(0, fusion.recettes.length - avant) + " nouvelles).");
  resetAjout(); $("#brut").value = ""; montrer("collection");
}
$("#r-importer").addEventListener("change", async e => {
  const f = e.target.files[0]; e.target.value = ""; if (!f) return;
  const j = lireJson(await f.text());
  if (!j){ toast("Ce fichier n'est pas une sauvegarde de cocktails."); return; }
  if (Array.isArray(j) && j.length && !j[0].id){ montrer("ajout"); montrerLot(j.map(nettoyerRecette).filter(Boolean)); return; }
  importerBase(j);
});

/* installation (Chrome / Edge) */
let invite = null;
window.addEventListener("beforeinstallprompt", e => { e.preventDefault(); invite = e; $("#r-installer").hidden = false; });
$("#r-installer").addEventListener("click", async () => { if (!invite) return; invite.prompt(); await invite.userChoice; invite = null; $("#r-installer").hidden = true; });

/* ---------- partage depuis une autre appli (Android : bouton Partager > Cocktails) ---------- */
function recevoirPartage(){
  const p = new URLSearchParams(location.search);
  const morceaux = [p.get("titre"), p.get("texte"), p.get("lien")].filter(Boolean);
  if (!p.has("partage")) return;
  history.replaceState(null, "", location.pathname);
  if (!morceaux.length) return;
  const text = morceaux.join("\n");
  montrer("ajout"); $("#brut").value = text;
  if (lireJson(text)){ analyserTexte(text); return; }
  const n = $("#partage-note"); n.hidden = false;
  n.textContent = "Texte reçu. Appuie sur Analyser, ou sur Préparer pour Claude pour une analyse plus précise.";
}

/* ---------- démarrage ---------- */
window.cocktailsAnalyseLocale = analyseLocale;
window._cocktailsTest = { fusionner, lireJson, nettoyerRecette, empreinte };
render();
majEtat(cfg.jeton ? "attente" : "off");
chargerClassiques();
recevoirPartage();
if (cfg.jeton) synchroniser();
window.addEventListener("online", () => { if (cfg.jeton) synchroniser(); });
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && cfg.jeton && !sync.en_cours) synchroniser(); });
if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost")) navigator.serviceWorker.register("sw.js").catch(() => {});
})();
