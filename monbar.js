/* Module "Mon bar" : recherche de cocktails par ingrédients disponibles. */
(function () {
  "use strict";

  // Ingrédients considérés comme toujours disponibles.
  var BASIQUES = ["glace", "glace pilée", "glaçon", "eau", "sucre", "sirop de sucre", "sel", "poivre"];

  // Équivalences : variantes d'écriture -> nom canonique.
  var EQUIV = {
    "jus de citron vert": "citron vert", "lime": "citron vert", "citron vert frais": "citron vert",
    "jus de citron": "citron jaune", "jus de citron jaune": "citron jaune", "citron": "citron jaune",
    "cointreau": "triple sec", "curacao": "triple sec", "curaçao": "triple sec", "grand marnier": "triple sec", "liqueur d'orange": "triple sec",
    "sirop de canne": "sirop de sucre", "sucre de canne": "sucre", "sucre en poudre": "sucre", "sucre roux": "sucre", "morceau de sucre": "sucre",
    "rhum brun": "rhum ambré", "rhum vieux": "rhum ambré", "rhum blanc agricole": "rhum agricole",
    "eau petillante": "eau gazeuse", "eau pétillante": "eau gazeuse", "soda": "eau gazeuse", "perrier": "eau gazeuse",
    "coca": "cola", "coca-cola": "cola", "coca cola": "cola",
    "tonic water": "tonic", "schweppes": "tonic",
    "feuille de menthe": "menthe", "menthe fraîche": "menthe", "menthe fraiche": "menthe",
    "angostura bitters": "angostura", "bitter angostura": "angostura",
    "kahlua": "liqueur de café", "kahlúa": "liqueur de café", "espresso": "café", "expresso": "café",
    "rye": "whisky rye", "rye whisky": "whisky rye", "bourbon whiskey": "bourbon",
    "vermouth doux": "vermouth rouge", "martini rosso": "vermouth rouge", "martini dry": "vermouth sec", "noilly prat": "vermouth sec",
    "cassis": "crème de cassis", "creme de cassis": "crème de cassis", "lait de coco": "crème de coco",
    "blanc d'oeuf": "blanc d'œuf", "oeuf": "blanc d'œuf", "œuf": "blanc d'œuf",
    "sirop de grenadine": "grenadine", "orgeat": "sirop d'orgeat", "ginger ale": "ginger beer",
    "jus de canneberge": "jus de cranberry", "cranberry": "jus de cranberry",
    "vermouth dry": "vermouth sec", "vermouth blanc sec": "vermouth sec",
    "aperol spritz": "aperol", "worcestershire": "sauce worcestershire"
  };

  var CLE = "cocktails.monbar";

  function sansAccent(s) {
    return String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/œ/g, "oe").replace(/æ/g, "ae");
  }
  function cleNorm(s) {
    return sansAccent(String(s || "").toLowerCase().trim().replace(/[’`]/g, "'")).replace(/\s+/g, " ");
  }
  var EQUIV_N = {};
  Object.keys(EQUIV).forEach(function (k) { EQUIV_N[cleNorm(k)] = EQUIV[k]; });
  var BASIQUES_N = {};
  BASIQUES.forEach(function (b) { BASIQUES_N[cleNorm(b)] = true; });

  // Nom canonique d'un ingrédient (gère pluriels simples et équivalences).
  function canonique(nom) {
    var n = cleNorm(nom);
    if (EQUIV_N[n]) return cleNorm(EQUIV_N[n]);
    if (n.length > 3 && /s$/.test(n) && !/ss$/.test(n)) {
      var sing = n.slice(0, -1);
      if (EQUIV_N[sing]) return cleNorm(EQUIV_N[sing]);
      return sing;
    }
    return n;
  }
  function estBasique(nomCanon) { return !!BASIQUES_N[nomCanon]; }
  function estFacultatif(ing) { return /facultati/i.test(sansAccent(ing.note || "")); }

  function chargerBar() {
    try { var v = JSON.parse(localStorage.getItem(CLE) || "[]"); return Array.isArray(v) ? v : []; }
    catch (e) { return []; }
  }
  // Sauvegarde locale + date de modification ; la synchro (app.js) s'occupe du reste.
  function sauverBar(bar) {
    try { localStorage.setItem(CLE, JSON.stringify(bar)); localStorage.setItem(CLE + ".date", new Date().toISOString()); } catch (e) {}
    if (window.cocktailsPlanifierSynchro) window.cocktailsPlanifierSynchro();
  }

  function echap(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  // Analyse une recette par rapport au bar : liste des ingrédients requis manquants.
  function analyser(recette, barSet) {
    var requis = {}, manquants = [];
    (recette.ingredients || []).forEach(function (ing) {
      var c = canonique(ing.nom);
      if (!c || estBasique(c) || estFacultatif(ing) || requis[c]) return;
      requis[c] = ing.nom;
      if (!barSet[c]) manquants.push(ing.nom);
    });
    return { nbRequis: Object.keys(requis).length, manquants: manquants };
  }

  function initMonBar(conteneur, obtenirRecettes) {
    var bar = chargerBar();
    var ouvert = {};
    // Le bar a pu changer suite à une synchro avec l'autre appareil.
    window.addEventListener("cocktails:donnees", function () {
      var v = chargerBar();
      if (JSON.stringify(v) === JSON.stringify(bar)) return;
      bar = v; rendre();
    });

    conteneur.innerHTML =
      '<div class="mb">' +
      '<header class="top"><h1>Mon bar</h1></header>' +
      '<p class="mb-aide">Tape un ingrédient que tu as, puis choisis-le dans la liste. Tu peux aussi en taper plusieurs séparés par des virgules (ex. gin, citron vert, tonic).</p>' +
      '<div class="mb-champ">' +
      '<input type="text" class="mb-saisie" placeholder="Ex. gin, citron vert, tonic" autocomplete="off" autocapitalize="none" enterkeyhint="done" aria-label="Ajouter un ingrédient">' +
      '<ul class="mb-sugg" role="listbox" hidden></ul>' +
      '</div>' +
      '<div class="mb-etiquettes"></div>' +
      '<p class="mb-basiques">Glace, eau, sucre, sel et poivre sont considérés comme toujours disponibles.</p>' +
      '<div class="mb-resultats"></div>' +
      '</div>';

    var saisie = conteneur.querySelector(".mb-saisie");
    var sugg = conteneur.querySelector(".mb-sugg");
    var etiq = conteneur.querySelector(".mb-etiquettes");
    var res = conteneur.querySelector(".mb-resultats");

    function recettes() {
      try { return obtenirRecettes() || []; } catch (e) { return []; }
    }

    // Catalogue des ingrédients connus (affichage = forme la plus fréquente).
    function catalogue() {
      var m = {};
      recettes().forEach(function (r) {
        (r.ingredients || []).forEach(function (ing) {
          var c = canonique(ing.nom);
          if (!c || estBasique(c)) return;
          if (!m[c]) m[c] = { cle: c, nom: ing.nom.toLowerCase(), nb: 0 };
          m[c].nb++;
        });
      });
      return Object.keys(m).map(function (k) { return m[k]; });
    }

    function barSet() {
      var s = {};
      bar.forEach(function (b) { s[canonique(b)] = true; });
      return s;
    }

    function ajouter(nom) {
      nom = String(nom || "").trim().toLowerCase();
      if (!nom) return;
      var c = canonique(nom);
      var connu = catalogue().filter(function (x) { return x.cle === c; })[0];
      if (connu) nom = connu.nom;
      if (!bar.some(function (b) { return canonique(b) === c; })) {
        bar.push(nom);
        bar.sort(function (a, b) { return a.localeCompare(b, "fr"); });
        sauverBar(bar);
      }
      saisie.value = "";
      fermerSugg();
      rendre();
    }
    function retirer(nom) {
      bar = bar.filter(function (b) { return b !== nom; });
      sauverBar(bar);
      rendre();
    }

    var choixActif = -1, listeSugg = [];
    function fermerSugg() { sugg.hidden = true; sugg.innerHTML = ""; listeSugg = []; choixActif = -1; }
    function afficherSugg() {
      var q = cleNorm(saisie.value);
      if (!q) { fermerSugg(); return; }
      var dans = barSet();
      var cat = catalogue().filter(function (x) { return !dans[x.cle]; });
      var debut = [], milieu = [];
      cat.forEach(function (x) {
        var n = cleNorm(x.nom);
        if (n.indexOf(q) === 0) debut.push(x);
        else if (n.indexOf(" " + q) >= 0 || n.indexOf("'" + q) >= 0) milieu.push(x);
      });
      var tri = function (a, b) { return b.nb - a.nb || a.nom.localeCompare(b.nom, "fr"); };
      listeSugg = debut.sort(tri).concat(milieu.sort(tri)).slice(0, 8);
      var libre = !listeSugg.some(function (x) { return x.cle === canonique(saisie.value); });
      var html = listeSugg.map(function (x, i) {
        return '<li role="option" data-i="' + i + '"' + (i === choixActif ? ' class="actif"' : "") + ">" + echap(x.nom) + "</li>";
      }).join("");
      if (libre) html += '<li role="option" data-libre="1" class="mb-libre">Ajouter « ' + echap(saisie.value.trim()) + " »</li>";
      sugg.innerHTML = html;
      sugg.hidden = false;
    }

    // Meilleure correspondance dans le catalogue pour un texte tapé.
    function meilleur(txt) {
      var c = canonique(txt), q = cleNorm(txt), cat = catalogue();
      var exact = cat.filter(function (x) { return x.cle === c; })[0];
      if (exact) return exact.nom;
      var pref = cat.filter(function (x) { return cleNorm(x.nom).indexOf(q) === 0; })
        .sort(function (a, b) { return b.nb - a.nb; })[0];
      return pref ? pref.nom : txt;
    }
    function ajouterPlusieurs(texte) {
      texte.split(/[,;+\n]|\s+et\s+/).map(function (t) { return t.trim(); }).filter(Boolean)
        .forEach(function (t) { ajouter(meilleur(t)); });
    }
    saisie.addEventListener("input", function () {
      choixActif = -1;
      // Une virgule valide l'ingrédient tapé et laisse continuer la saisie.
      var v = saisie.value;
      if (/^\s/.test(v)) { v = v.replace(/^\s+/, ""); saisie.value = v; }
      var coupe = Math.max(v.lastIndexOf(","), v.lastIndexOf(";"));
      if (coupe >= 0) {
        var reste = v.slice(coupe + 1);
        ajouterPlusieurs(v.slice(0, coupe));
        saisie.value = reste.replace(/^\s+/, "");
      }
      afficherSugg();
    });
    saisie.addEventListener("keydown", function (e) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        if (!listeSugg.length) return;
        e.preventDefault();
        choixActif = (choixActif + (e.key === "ArrowDown" ? 1 : -1) + listeSugg.length) % listeSugg.length;
        afficherSugg();
      } else if (e.key === "Enter") {
        e.preventDefault();
        if (choixActif >= 0 && listeSugg[choixActif]) ajouter(listeSugg[choixActif].nom);
        else if (listeSugg.length && cleNorm(listeSugg[0].nom).indexOf(cleNorm(saisie.value)) === 0) ajouter(listeSugg[0].nom);
        else ajouterPlusieurs(saisie.value);
      } else if (e.key === "Escape") { fermerSugg(); }
    });
    // pointerdown pour agir avant la perte de focus du champ.
    sugg.addEventListener("pointerdown", function (e) {
      var li = e.target.closest("li");
      if (!li) return;
      e.preventDefault();
      if (li.dataset.libre) ajouter(saisie.value);
      else ajouter(listeSugg[+li.dataset.i].nom);
      saisie.focus();
    });
    saisie.addEventListener("blur", function () { setTimeout(fermerSugg, 150); });

    etiq.addEventListener("click", function (e) {
      var b = e.target.closest("button[data-nom]");
      if (b) retirer(b.dataset.nom);
      if (e.target.closest(".mb-vider")) { bar = []; sauverBar(bar); rendre(); }
    });
    res.addEventListener("click", function (e) {
      var ajout = e.target.closest("button[data-ajout]");
      if (ajout) { ajouter(ajout.dataset.ajout); return; }
      var fiche = e.target.closest("button[data-fiche]");
      if (fiche && typeof window.cocktailsOuvrirFiche === "function") {
        window.cocktailsRetourVue = "bar";
        window.cocktailsOuvrirFiche(fiche.dataset.fiche);
        return;
      }
      var carte = e.target.closest("[data-id]");
      if (!carte) return;
      var id = carte.dataset.id;
      ouvert[id] = !ouvert[id];
      rendre();
    });

    function carteHtml(r, a, set) {
      var detail = "";
      if (ouvert[r.id]) {
        detail = '<ul class="mb-ings">' + (r.ingredients || []).map(function (ing) {
          var c = canonique(ing.nom);
          var ok = estBasique(c) || set[c];
          var cls = ok ? "ok" : (estFacultatif(ing) ? "fac" : "ko");
          return '<li class="' + cls + '">' + echap(ing.texte || ing.nom) + "</li>";
        }).join("") + "</ul>" +
          '<button type="button" class="mb-fiche" data-fiche="' + echap(r.id) + '">Voir la fiche complète ›</button>';
      }
      var manque = a.manquants.length
        ? '<span class="mb-manque">Il manque : ' + a.manquants.map(echap).join(", ") + "</span>"
        : "";
      return '<li class="mb-carte"><button type="button" class="mb-entete" data-id="' + echap(r.id) + '" aria-expanded="' + (!!ouvert[r.id]) + '">' +
        '<span class="mb-nom">' + echap(r.nom) + (r.source === "perso" ? ' <span class="mb-perso">perso</span>' : "") + "</span>" +
        (r.verre ? '<span class="mb-verre">' + echap(r.verre) + "</span>" : "") + manque +
        "</button>" + detail + "</li>";
    }

    function rendre() {
      etiq.innerHTML = bar.length
        ? bar.map(function (b) {
            return '<span class="mb-etiq">' + echap(b) + '<button type="button" data-nom="' + echap(b) + '" aria-label="Retirer ' + echap(b) + '">×</button></span>';
          }).join("") + (bar.length > 2 ? '<button type="button" class="mb-vider">Tout effacer</button>' : "")
        : "";

      if (!bar.length) {
        res.innerHTML = '<p class="mb-vide">Ajoute quelques ingrédients pour voir les cocktails que tu peux faire.</p>';
        return;
      }
      var set = barSet();
      var groupes = [[], [], []];
      var deblocage = {};
      recettes().forEach(function (r) {
        var a = analyser(r, set);
        if (a.nbRequis === 0 || a.manquants.length > 2) return;
        groupes[a.manquants.length].push({ r: r, a: a });
        if (a.manquants.length === 1) {
          var c = canonique(a.manquants[0]);
          deblocage[c] = deblocage[c] || { nom: a.manquants[0], nb: 0 };
          deblocage[c].nb++;
        }
      });
      groupes.forEach(function (g) {
        g.sort(function (x, y) { return x.r.nom.localeCompare(y.r.nom, "fr"); });
      });
      var titres = ["Tu peux faire", "Il manque 1 ingrédient", "Il manque 2 ingrédients"];
      var html = "";
      var meilleurs = Object.keys(deblocage).map(function (k) { return deblocage[k]; })
        .filter(function (d) { return d.nb >= 2; })
        .sort(function (a, b) { return b.nb - a.nb; }).slice(0, 3);
      if (meilleurs.length) {
        html += '<div class="mb-astuce"><strong>Achat malin :</strong> ' + meilleurs.map(function (d) {
          return echap(d.nom) + " (+" + d.nb + ' cocktails) <button type="button" data-ajout="' + echap(d.nom) + '">J\'en ai</button>';
        }).join(" · ") + "</div>";
      }
      groupes.forEach(function (g, i) {
        html += '<section class="mb-groupe mb-g' + i + '"><h3>' + titres[i] + ' <span class="mb-nb">' + g.length + "</span></h3>";
        html += g.length
          ? '<ul class="mb-liste">' + g.map(function (x) { return carteHtml(x.r, x.a, set); }).join("") + "</ul>"
          : '<p class="mb-vide">' + (i === 0 ? "Aucun pour l'instant." : "Aucun.") + "</p>";
        html += "</section>";
      });
      res.innerHTML = html;
    }

    rendre();
    return { rafraichir: rendre };
  }

  window.initMonBar = initMonBar;
  window._monBarTest = { canonique: canonique, analyser: analyser };
})();
