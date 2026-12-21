/* =========================================================
   Unser Kochbuch – App-Logik (ohne Frameworks, ohne Build)
   ---------------------------------------------------------
   Datenquelle:  rezepte.json im GitHub-Repository
   Lesen:        jedes Gerät liest rezepte.json (ohne Anmeldung)
   Schreiben:    Geräte mit GitHub-Token speichern direkt ins Repo
   Einkaufsliste: liegt lokal auf dem jeweiligen Gerät
   ========================================================= */
(() => {
  'use strict';

  // ---------- Speicher (localStorage mit Fallback) ----------
  const mem = {};
  const store = {
    get(key, fallback) {
      try { const v = localStorage.getItem(key); return v ? JSON.parse(v) : fallback; }
      catch { return key in mem ? mem[key] : fallback; }
    },
    set(key, value) {
      try { localStorage.setItem(key, JSON.stringify(value)); }
      catch { mem[key] = value; }
    }
  };

  const K = { daten: 'kb.daten', lokal: 'kb.lokalGeaendert', gh: 'kb.github', einkauf: 'kb.einkauf', woche: 'kb.woche', planQueue: 'kb.planQueue', planSha: 'kb.planSha' };
  const BEREICHE = ['Obst & Gemüse', 'Kühlregal', 'Fleisch & Fisch', 'Brot & Backwaren', 'Trockenware', 'Konserven', 'Gewürze', 'Vorrat', 'Tiefkühl', 'Getränke', 'Drogerie', 'Sonstiges'];
  const EINHEITEN = ['g', 'kg', 'ml', 'l', 'Stk', 'EL', 'TL', 'Prise', 'Bund', 'Dose', 'Pck', 'Becher', 'Zehe', 'Scheibe'];

  // ---------- Zustand ----------
  const state = {
    data: { version: 1, kategorien: [], rezepte: [] },
    quelle: '',
    filter: { kategorie: 'alle', tags: new Set(), suche: '' },
    einkauf: { rezepte: [], extra: [], erledigt: {}, bestand: {}, aktiviert: {}, ...store.get(K.einkauf, {}) },
    woche: store.get(K.woche, { rezepte: [], seit: null }),
    planSha: store.get(K.planSha, null),
    gh: store.get(K.gh, { owner: '', repo: '', branch: 'main', pfad: 'rezepte.json', token: '' }),
    lokalGeaendert: store.get(K.lokal, false),
    busy: false
  };
  const ghBereit = () => Boolean(state.gh.owner && state.gh.repo && state.gh.token);

  // ---------- Hilfsfunktionen ----------
  const $ = (sel, root = document) => root.querySelector(sel);
  const app = $('#app');
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const slug = (s) => String(s).toLowerCase()
    .replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'rezept';
  const fmt = (n) => Number.isFinite(n) ? n.toLocaleString('de-DE', { maximumFractionDigits: 2 }) : '';
  const parseMenge = (txt) => {
    const t = String(txt ?? '').trim().replace(',', '.');
    if (!t) return null;
    if (/^\d+\s*\/\s*\d+$/.test(t)) { const [a, b] = t.split('/').map(Number); return b ? a / b : null; }
    if (/^\d+\s+\d+\s*\/\s*\d+$/.test(t)) { const [w, f] = t.split(/\s+/); const [a, b] = f.split('/').map(Number); return Number(w) + a / b; }
    const n = Number(t); return Number.isFinite(n) ? n : null;
  };
  const rezeptById = (id) => state.data.rezepte.find((r) => r.id === id);
  const sortDe = (a, b) => a.localeCompare(b, 'de');

  // Nur für die Anzeige gruppieren, niemals gespeicherte Zutaten ändern.
  function zutatenVorschlaege(rezepte) {
    const gruppen = new Map();
    for (const rezept of rezepte) {
      for (const z of rezept.zutaten || []) {
        if (typeof z?.name !== 'string') continue;
        const name = z.name.normalize('NFC').trim().replace(/\s+/g, ' ');
        if (!name) continue;
        const key = name.toLocaleLowerCase('de');
        if (!gruppen.has(key)) gruppen.set(key, new Map());
        const varianten = gruppen.get(key);
        varianten.set(name, (varianten.get(name) || 0) + 1);
      }
    }
    return Array.from(gruppen.values(), (varianten) =>
      [...varianten].sort((a, b) => b[1] - a[1])[0][0]
    ).sort(sortDe);
  }

  // ---------- Import: Zutaten- und Textauswertung ----------
  const BRUECHE = { '½': .5, '¼': .25, '¾': .75, '⅓': 1 / 3, '⅔': 2 / 3, '⅛': .125 };
  const EINHEIT_ALIAS = [
    [/^(g|gr|gr\.|gramm)$/i, 'g'], [/^(kg|kilo|kilogramm)$/i, 'kg'], [/^(ml|milliliter)$/i, 'ml'], [/^(l|liter|ltr\.?)$/i, 'l'],
    [/^(el|el\.|esslöffel|eßlöffel)$/i, 'EL'], [/^(tl|tl\.|teelöffel)$/i, 'TL'], [/^(prise|prisen)$/i, 'Prise'],
    [/^(bund|bd\.?)$/i, 'Bund'], [/^(dose|dosen)$/i, 'Dose'], [/^(pck\.?|pkg\.?|päckchen|packung|packungen|pack)$/i, 'Pck'],
    [/^(becher)$/i, 'Becher'], [/^(zehe|zehen)$/i, 'Zehe'], [/^(scheibe|scheiben)$/i, 'Scheibe'],
    [/^(stk\.?|stück|st\.)$/i, 'Stk'], [/^(cl)$/i, 'cl'], [/^(tasse|tassen)$/i, 'Tasse'], [/^(glas|gläser)$/i, 'Glas'], [/^(zweig|zweige)$/i, 'Zweig']
  ];
  const BEREICH_RATEN = [
    [/salz|pfeffer|paprikapulver|curry|kümmel|zimt|muskat|oregano|thymian|majoran|rosmarin|chili|kreuzkümmel|gewürz|lorbeer|basilikum, getr|vanille|bohnenkraut|nelke|piment|kurkuma|koriander, gem|pfefferkörner/i, 'Gewürze'],
    [/hähnchen|huhn|pute|rind|schwein|hack|speck|schinken|wurst|würstchen|salami|lachs|fisch|thunfisch|garnele|filet|steak/i, 'Fleisch & Fisch'],
    [/milch|butter|sahne|schmand|quark|joghurt|käse|parmesan|mozzarella|feta|\bei\b|eier|crème|creme fraiche|frischkäse|tofu/i, 'Kühlregal'],
    [/tiefkühl|tk-|tk /i, 'Tiefkühl'],
    [/brot|brötchen|toast|baguette|wrap|tortilla/i, 'Brot & Backwaren'],
    [/olivenöl|rapsöl|sonnenblumenöl|pflanzenöl|\böl\b/i, 'Vorrat'],
    [/passiert|tomatenmark|dose|mais|kichererbsen|kidney|bohnen, dose|kokosmilch|oliven/i, 'Konserven'],
    [/mehl|zucker|nudel|spaghetti|pasta|reis|linsen|haferflocken|grieß|backpulver|hefe|stärke|couscous|bulgur|semmelbrösel|lasagne|getrocknet|graupen/i, 'Trockenware'],
    [/öl|essig|brühe|fond|senf|honig|ketchup|sojasauce|sojasoße|marmelade|sirup|wein/i, 'Vorrat'],
    [/zwiebel|knoblauch|karotte|möhre|kartoffel|tomate|paprika|zucchini|gurke|salat|spinat|lauch|porree|sellerie|pilz|champignon|brokkoli|blumenkohl|kohl|apfel|banane|zitrone|limette|beere|petersilie|schnittlauch|basilikum|ingwer|avocado|aubergine|kürbis|frühlingszwiebel|suppengrün|suppengemüse|obst|gemüse/i, 'Obst & Gemüse'],
    [/wasser|saft|bier|cola/i, 'Getränke']
  ];
  const bereichRaten = (name) => (BEREICH_RATEN.find(([re]) => re.test(name)) || [null, 'Sonstiges'])[1];

  const entitaeten = (s) => { const t = document.createElement('textarea'); t.innerHTML = String(s ?? ''); return t.value.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim(); };

  function zahlLesen(txt) {
    let t = txt.replace(/[½¼¾⅓⅔⅛]/g, (c) => ` ${BRUECHE[c]} `).trim();
    const m = t.match(/^(\d+(?:[.,]\d+)?)(?:\s+(\d+)\s*\/\s*(\d+)|\s*\/\s*(\d+)|\s+(0?\.\d+|0\.\d+))?(?:\s*(?:-|–|bis)\s*\d+(?:[.,]\d+)?)?/);
    if (!m) return null;
    let n = Number(m[1].replace(',', '.'));
    if (m[2]) n += Number(m[2]) / Number(m[3]);
    else if (m[4]) n = n / Number(m[4]);
    else if (m[5]) n += Number(m[5]);
    return { menge: Math.round(n * 1000) / 1000, rest: t.slice(m[0].length).trim() };
  }

  function zutatAusText(zeile) {
    let t = entitaeten(zeile).replace(/^[-–•*·▪︎◦]\s*/, '').trim();
    if (!t) return null;
    let menge = null, einheit = '';
    const z = zahlLesen(t);
    if (z) { menge = z.menge; t = z.rest; }
    const wort = t.split(/\s+/)[0] || '';
    const treffer = EINHEIT_ALIAS.find(([re]) => re.test(wort.replace(/,$/, '')));
    if (treffer) { einheit = treffer[1]; t = t.slice(wort.length).trim(); }
    else if (/^\d+(g|kg|ml|l)\b/i.test(zeile)) { /* "200g" ohne Leerzeichen */ }
    if (menge != null && !einheit) einheit = 'Stk';
    t = t.replace(/^(von|vom)\s+/i, '').replace(/^[,.\s]+|[,.\s]+$/g, '');
    if (/^(etwas|n\.\s?b\.|nach bedarf|evtl\.?)\s*/i.test(t)) t = t.replace(/^(etwas|n\.\s?b\.|nach bedarf|evtl\.?)\s*/i, '');
    if (!t) return null;
    return { menge, einheit, name: t, bereich: bereichRaten(t) };
  }

  // "200g Mehl" → "200 g Mehl"
  const zeileVorbereiten = (s) => s.replace(/^(\d+(?:[.,]\d+)?)(g|kg|ml|l|el|tl)\b/i, '$1 $2');

  const istZutatZeile = (s) => {
    const t = s.replace(/^[-–•*·]\s*/, '');
    if (t.length > 80) return false;
    if (/^(\d|[½¼¾⅓⅔⅛])/.test(t)) return !/^\d+\s*[.)]\s+\S+.{25,}/.test(t); // "1. Zwiebeln schälen …" ist ein Schritt
    if (/^(etwas|prise|n\.\s?b\.|salz|pfeffer)/i.test(t)) return true;
    return /^[-–•*·]/.test(s) && t.split(/\s+/).length <= 6;
  };

  function rezeptAusText(text) {
    text = String(text);
    // Überschriften, die mitten in einer Zeile stehen (z. B. bei markiertem Text), auf eigene Zeilen setzen
    ['zutaten', 'zubereitung|anleitung'].forEach((k) => {
      if (!new RegExp(`^\\s*(${k})\\b`, 'im').test(text)) text = text.replace(new RegExp(`\\s+(${k})\\b\\s*:?`, 'i'), '\n$1\n');
    });
    const zeilen = text.split(/\r?\n/).map((z) => z.trim()).filter(Boolean);
    const r = { titel: '', portionen: 4, zeit: null, zutaten: [], zubereitung: [], notizen: '', quelle: '' };
    if (!zeilen.length) return r;
    const kopfZutaten = /^zutaten\b/i, kopfSchritte = /^(zubereitung|anleitung|so geht'?s|arbeitsschritte|zubereitungsschritte|und so wird'?s gemacht)\b/i;
    if (!kopfZutaten.test(zeilen[0])) r.titel = zeilen.shift();

    const portion = text.match(/(?:für\s*)?(\d+)\s*(portionen|personen|pers\.|stück)/i); if (portion) r.portionen = Number(portion[1]);
    const zeit = text.match(/(?:zubereitungszeit|arbeitszeit|gesamtzeit|zeit)[^\d]{0,15}(\d+)\s*(min|std)/i);
    if (zeit) r.zeit = Number(zeit[1]) * (/std/i.test(zeit[2]) ? 60 : 1);

    let modus = zeilen.some((z) => kopfZutaten.test(z)) ? 'vorspann' : 'auto';
    const zut = [], schritte = [];
    for (let i = 0; i < zeilen.length; i++) {
      let z = zeileVorbereiten(zeilen[i]);
      if (kopfZutaten.test(z)) { modus = 'zutaten'; const rest = z.replace(kopfZutaten, '').replace(/^[^\w\d]*(für.*)?/i, '').trim(); if (rest) zut.push(rest); continue; }
      if (kopfSchritte.test(z)) { modus = 'schritte'; continue; }
      if (/^(portionen|personen|zubereitungszeit|arbeitszeit|gesamtzeit|schwierigkeit|kalorien|für \d+)/i.test(z)) continue;
      if (modus === 'vorspann') continue;
      // Menge und Zutat stehen auf zwei Zeilen (häufig bei Texterkennung)
      const nurMenge = z.match(/^(\d+(?:[.,]\d+)?|[½¼¾⅓⅔⅛])\s*([a-zA-Zäöü.]{0,12})$/);
      const istEinheit = (e) => !e || EINHEITEN.some((x) => x.toLowerCase() === e.toLowerCase()) || EINHEIT_ALIAS.some(([re]) => re.test(e));
      const naechste = zeilen[i + 1];
      if (nurMenge && istEinheit(nurMenge[2]) && naechste && !/^\d/.test(naechste) && !kopfZutaten.test(naechste) && !kopfSchritte.test(naechste) && modus !== 'schritte') { z = `${z} ${zeilen[++i]}`; }
      if (modus === 'zutaten' || (modus === 'auto' && istZutatZeile(z))) zut.push(z);
      else schritte.push(z);
    }
    r.zutaten = zut.map(zutatAusText).filter(Boolean);
    r.zubereitung = schritte.map((s) => s.replace(/^(schritt\s*)?\d+\s*[.):]\s*/i, '').trim()).filter((s) => s.length > 1);
    return r;
  }

  const isoMinuten = (iso) => {
    if (!iso) return null; if (typeof iso === 'number') return iso;
    const m = String(iso).match(/P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?/i);
    if (!m) return parseInt(iso, 10) || null;
    const min = (Number(m[1]) || 0) * 1440 + (Number(m[2]) || 0) * 60 + (Number(m[3]) || 0);
    return min || null;
  };

  // Ein Rezept aus beliebiger Quelle (JSON, Webseite) in das App-Format bringen
  function rezeptVereinheitlichen(x) {
    const zutatenRoh = x.zutaten || x.recipeIngredient || x.ingredients || [];
    const zutaten = (Array.isArray(zutatenRoh) ? zutatenRoh : String(zutatenRoh).split('\n')).map((z) => {
      if (typeof z === 'string') return zutatAusText(zeileVorbereiten(z));
      if (!z || !z.name) return null;
      const menge = z.menge == null || z.menge === '' ? null : (typeof z.menge === 'number' ? z.menge : parseMenge(z.menge));
      return { menge, einheit: String(z.einheit || ''), name: String(z.name).trim(), bereich: BEREICHE.includes(z.bereich) ? z.bereich : bereichRaten(z.name) };
    }).filter(Boolean);
    const schritte = (s) => !s ? [] : typeof s === 'string' ? s.split(/\n+/) : Array.isArray(s) ? s.flatMap(schritte)
      : s.itemListElement ? schritte(s.itemListElement) : s.text ? [s.text] : s.name ? [s.name] : [];
    const portionen = parseInt(String([].concat(x.portionen ?? x.recipeYield ?? 4)[0]).match(/\d+/)?.[0], 10) || 4;
    return {
      titel: entitaeten(x.titel || x.name || '').slice(0, 120),
      kategorie: state.data.kategorien.includes(x.kategorie) ? x.kategorie : (x.kategorie ? String(x.kategorie) : (state.data.kategorien[0] || 'Unsortiert')),
      tags: Array.isArray(x.tags) ? x.tags.map(String) : [],
      portionen,
      zeit: typeof x.zeit === 'number' ? x.zeit : isoMinuten(x.zeit || x.totalTime || x.cookTime),
      zutaten,
      zubereitung: schritte(x.zubereitung || x.recipeInstructions).map(entitaeten).map((s) => s.replace(/^(schritt\s*)?\d+\s*[.):]\s*/i, '')).filter(Boolean),
      notizen: String(x.notizen || ''),
      quelle: String(x.quelle || x.url || '')
    };
  }

  let entwurf = null; // vorausgefülltes Rezept für den Editor

  const icon = {
    plus: '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>',
    check: '<svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
    clock: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/></svg>',
    user: '<svg viewBox="0 0 24 24"><circle cx="12" cy="8.5" r="3.5"/><path d="M5 20c.8-3.6 3.6-5.5 7-5.5s6.2 1.9 7 5.5"/></svg>',
    back: '<svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg>',
    search: '<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4.2-4.2"/></svg>',
    edit: '<svg viewBox="0 0 24 24"><path d="M4 20h4L19 9l-4-4L4 16v4z"/></svg>',
    trash: '<svg viewBox="0 0 24 24"><path d="M5 7h14M10 7V4.5h4V7M7 7l1 13h8l1-13"/></svg>',
    cart: '<svg viewBox="0 0 24 24"><path d="M3 4h2l2.4 11h10.2L20 7H6.2"/><circle cx="9" cy="19.5" r="1.3"/><circle cx="17" cy="19.5" r="1.3"/></svg>',
    share: '<svg viewBox="0 0 24 24"><path d="M12 15V4M8 8l4-4 4 4M5 13v6h14v-6"/></svg>',
    x: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>',
    chev: '<svg viewBox="0 0 24 24"><path d="M6 9l6 6 6-6"/></svg>',
    more: '<svg viewBox="0 0 24 24"><circle cx="5.5" cy="12" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="18.5" cy="12" r="1.2"/></svg>'
  };

  function toast(msg, ms = 2600) {
    const t = $('#toast');
    t.textContent = msg; t.classList.add('show');
    clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('show'), ms);
  }

  function bestaetigen(titel, text, okText = 'Löschen') {
    return new Promise((resolve) => {
      const m = $('#modal');
      $('#modalTitle').textContent = titel; $('#modalText').textContent = text; $('#modalOk').textContent = okText;
      m.hidden = false; $('#modalCancel').focus();
      const done = (val) => { m.hidden = true; $('#modalOk').onclick = $('#modalCancel').onclick = null; resolve(val); };
      $('#modalOk').onclick = () => done(true);
      $('#modalCancel').onclick = () => done(false);
      m.onclick = (e) => { if (e.target === m) done(false); };
    });
  }

  // ---------- GitHub-Anbindung ----------
  const b64encode = (str) => {
    const bytes = new TextEncoder().encode(str); let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(bin);
  };
  const b64decode = (b64) => new TextDecoder().decode(Uint8Array.from(atob(b64.replace(/\s/g, '')), (c) => c.charCodeAt(0)));

  const ghUrl = () => `https://api.github.com/repos/${encodeURIComponent(state.gh.owner)}/${encodeURIComponent(state.gh.repo)}/contents/${state.gh.pfad.split('/').map(encodeURIComponent).join('/')}`;
  const ghHeaders = () => ({ Accept: 'application/vnd.github+json', Authorization: `Bearer ${state.gh.token}`, 'X-GitHub-Api-Version': '2022-11-28' });

  async function ghLesen() {
    const res = await fetch(`${ghUrl()}?ref=${encodeURIComponent(state.gh.branch)}&t=${Date.now()}`, { headers: ghHeaders(), cache: 'no-store' });
    if (!res.ok) throw new Error(ghFehler(res.status));
    const json = await res.json();
    return { daten: JSON.parse(b64decode(json.content)), sha: json.sha };
  }

  async function ghSchreiben(daten, sha, nachricht) {
    const res = await fetch(ghUrl(), {
      method: 'PUT', headers: { ...ghHeaders(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: nachricht, content: b64encode(JSON.stringify(daten, null, 2) + '\n'), sha, branch: state.gh.branch })
    });
    if (!res.ok) { const e = new Error(ghFehler(res.status)); e.status = res.status; throw e; }
    return res.json();
  }

  function ghFehler(status) {
    if (status === 401) return 'GitHub lehnt den Token ab (401). Bitte Token prüfen.';
    if (status === 403) return 'Keine Schreibrechte (403). Token braucht „Contents: Read and write“.';
    if (status === 404) return 'Repository oder Datei nicht gefunden (404). Name, Branch und Pfad prüfen.';
    if (status === 409) return 'Konflikt – jemand hat gleichzeitig gespeichert (409).';
    if (status === 422) return 'GitHub konnte die Datei nicht annehmen (422).';
    return `GitHub-Fehler ${status}`;
  }

  // ---------- Daten laden & speichern ----------
  function normalisieren(d) {
    const daten = { version: 1, kategorien: [], rezepte: [], ...d };
    daten.rezepte = (daten.rezepte || []).map((r) => ({
      id: r.id || slug(r.titel || 'rezept'), titel: r.titel || 'Ohne Titel', kategorie: r.kategorie || 'Ohne Kategorie',
      tags: Array.isArray(r.tags) ? r.tags : [], portionen: Number(r.portionen) || 4, zeit: r.zeit ?? null,
      zutaten: Array.isArray(r.zutaten) ? r.zutaten : [], zubereitung: Array.isArray(r.zubereitung) ? r.zubereitung : String(r.zubereitung || '').split('\n').filter(Boolean),
      notizen: r.notizen || '', quelle: r.quelle || ''
    }));
    daten.rezepte.forEach((r) => { if (!daten.kategorien.includes(r.kategorie)) daten.kategorien.push(r.kategorie); });
    daten.vorrat = Array.isArray(daten.vorrat) ? daten.vorrat : [];
    return daten;
  }

  async function laden() {
    try {
      if (state.lokalGeaendert && !ghBereit()) {
        state.data = normalisieren(store.get(K.daten, state.data)); state.quelle = 'lokal';
      } else if (ghBereit()) {
        const { daten } = await ghLesen(); state.data = normalisieren(daten); state.quelle = 'github';
        store.set(K.daten, state.data);
      } else {
        const res = await fetch(`rezepte.json?t=${Date.now()}`, { cache: 'no-store' });
        if (!res.ok) throw new Error('rezepte.json nicht gefunden');
        state.data = normalisieren(await res.json()); state.quelle = 'datei';
        store.set(K.daten, state.data);
      }
    } catch (err) {
      const cache = store.get(K.daten, null);
      if (cache) { state.data = normalisieren(cache); state.quelle = 'offline'; toast('Offline – zuletzt geladene Rezepte werden angezeigt'); }
      else { state.quelle = 'fehler'; console.error(err); }
    }
    syncbar();
  }

  // Jede Änderung läuft hierüber: mit Token frisch von GitHub holen, ändern, zurückschreiben.
  async function aendern(mutation, nachricht) {
    if (state.busy) return false;
    state.busy = true; syncbar('Speichere …');
    try {
      if (ghBereit()) {
        for (let versuch = 0; versuch < 2; versuch++) {
          try {
            const { daten, sha } = await ghLesen();
            const neu = normalisieren(daten); mutation(neu);
            await ghSchreiben(neu, sha, nachricht);
            state.data = neu; store.set(K.daten, neu); state.quelle = 'github';
            toast('Gespeichert und mit GitHub synchronisiert');
            return true;
          } catch (e) { if (e.status !== 409 || versuch === 1) throw e; }
        }
      } else {
        mutation(state.data);
        store.set(K.daten, state.data);
        state.lokalGeaendert = true; store.set(K.lokal, true);
        toast('Lokal gespeichert – zum Synchronisieren GitHub verbinden');
        return true;
      }
    } catch (e) {
      toast(e.message || 'Speichern fehlgeschlagen', 4500); console.error(e);
      return false;
    } finally { state.busy = false; syncbar(); }
  }

  function syncbar(text) {
    const bar = $('#syncbar');
    if (text) { bar.hidden = false; bar.textContent = text; return; }
    if (state.lokalGeaendert && !ghBereit()) {
      bar.hidden = false;
      bar.innerHTML = 'Es gibt lokale Änderungen, die noch nicht im Repository sind. <a href="#/einstellungen">GitHub verbinden oder Datei exportieren</a>';
    } else if (state.quelle === 'fehler') {
      bar.hidden = false; bar.textContent = 'Rezepte konnten nicht geladen werden. Liegt rezepte.json neben index.html?';
    } else { bar.hidden = true; }
  }

  // ---------- Gemeinsame Planung: Wochenplan, Einkaufsliste, Bestand ----------
  // Lokal sofort ändern, dann im Hintergrund in planung.json (eigener Branch „planung“) speichern.
  // Jede Änderung ist eine kleine „Operation“, die auf den neuesten Stand von GitHub angewendet wird –
  // so überschreiben sich zwei Geräte nicht gegenseitig.
  const PLAN_BRANCH = 'planung', PLAN_PFAD = 'planung.json';
  const neueId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const objekt = (x) => (x && typeof x === 'object' && !Array.isArray(x) ? x : {});
  function planNormalisieren(p) {
    p = objekt(p);
    const e = objekt(p.einkauf), w = objekt(p.woche);
    return {
      version: 1,
      einkauf: {
        rezepte: Array.isArray(e.rezepte) ? e.rezepte.filter((x) => x && x.id) : [],
        extra: (Array.isArray(e.extra) ? e.extra : []).filter(Boolean).map((x) => ({ ...x, id: x.id || neueId() })),
        erledigt: objekt(e.erledigt), bestand: objekt(e.bestand), aktiviert: objekt(e.aktiviert)
      },
      woche: { rezepte: Array.isArray(w.rezepte) ? w.rezepte.filter((x) => x && x.id) : [], seit: w.seit || null }
    };
  }
  function planAnwenden(p, op) {
    const e = p.einkauf, w = p.woche;
    const setzen = (obj, key, wert) => { if (wert == null || wert === false) delete obj[key]; else obj[key] = wert; };
    switch (op.typ) {
      case 'rezeptRein': { const x = e.rezepte.find((r) => r.id === op.id); if (x) x.portionen = op.portionen; else e.rezepte.push({ id: op.id, portionen: op.portionen }); break; }
      case 'rezeptRaus': e.rezepte = e.rezepte.filter((r) => r.id !== op.id); break;
      case 'portionen': { const x = e.rezepte.find((r) => r.id === op.id); if (x) x.portionen = op.portionen; break; }
      case 'erledigt': setzen(e.erledigt, op.key, op.wert ? true : null); break;
      case 'extraNeu': if (!e.extra.some((x) => x.id === op.item.id)) e.extra.push(op.item); break;
      case 'extraErledigt': { const x = e.extra.find((i) => i.id === op.id); if (x) x.erledigt = op.wert; break; }
      case 'extraWeg': e.extra = e.extra.filter((x) => x.id !== op.id); break;
      case 'bestand': setzen(e.bestand, op.key, op.wert); break;
      case 'aktiviert': setzen(e.aktiviert, op.key, op.wert ? true : null); break;
      case 'einkaufLeeren': p.einkauf = planNormalisieren({}).einkauf; break;
      case 'wocheSetzen': p.woche = { rezepte: op.rezepte, seit: op.seit }; break;
      case 'wocheRaus': w.rezepte = w.rezepte.filter((x) => x.id !== op.id); break;
      case 'wocheLeeren': p.woche = { rezepte: [], seit: null }; break;
      default: break; // z. B. 'init'
    }
    return p;
  }
  const planLokalSpeichern = () => { store.set(K.einkauf, state.einkauf); store.set(K.woche, state.woche); badge(); };
  const planQueue = store.get(K.planQueue, []);
  // Eine Änderung an Wochenplan, Einkaufsliste oder Bestand
  function planAendern(op) {
    const p = planAnwenden({ einkauf: state.einkauf, woche: state.woche }, op);
    state.einkauf = p.einkauf; state.woche = p.woche;
    planLokalSpeichern();
    if (ghBereit()) { planQueue.push(op); store.set(K.planQueue, planQueue); planSync(); }
  }

  const ghApi = (pfad) => `https://api.github.com/repos/${encodeURIComponent(state.gh.owner)}/${encodeURIComponent(state.gh.repo)}${pfad}`;
  async function planBranchSicherstellen() {
    const b = await fetch(ghApi(`/branches/${PLAN_BRANCH}`), { headers: ghHeaders(), cache: 'no-store' });
    if (b.ok) return;
    if (b.status !== 404) throw new Error(ghFehler(b.status));
    const basis = await fetch(ghApi(`/git/ref/heads/${encodeURIComponent(state.gh.branch)}`), { headers: ghHeaders(), cache: 'no-store' });
    if (!basis.ok) throw new Error(ghFehler(basis.status));
    const { object } = await basis.json();
    const neu = await fetch(ghApi('/git/refs'), { method: 'POST', headers: { ...ghHeaders(), 'Content-Type': 'application/json' }, body: JSON.stringify({ ref: `refs/heads/${PLAN_BRANCH}`, sha: object.sha }) });
    if (!neu.ok && neu.status !== 422) throw new Error(ghFehler(neu.status)); // 422 = existiert inzwischen
  }
  async function planLesen() {
    const res = await fetch(`${ghApi(`/contents/${PLAN_PFAD}`)}?ref=${PLAN_BRANCH}&t=${Date.now()}`, { headers: ghHeaders(), cache: 'no-store' });
    if (res.status === 404) { await planBranchSicherstellen(); return { plan: null, sha: null }; }
    if (!res.ok) throw new Error(ghFehler(res.status));
    const json = await res.json();
    return { plan: JSON.parse(b64decode(json.content)), sha: json.sha };
  }
  async function planSchreiben(plan, sha) {
    const body = { message: 'Planung aktualisiert', content: b64encode(JSON.stringify(plan, null, 2) + '\n'), branch: PLAN_BRANCH };
    if (sha) body.sha = sha;
    const res = await fetch(ghApi(`/contents/${PLAN_PFAD}`), { method: 'PUT', headers: { ...ghHeaders(), 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (!res.ok) { const e = new Error(ghFehler(res.status)); e.status = res.status; throw e; }
    return (await res.json()).content.sha;
  }
  // Stand von GitHub übernehmen (noch nicht gespeicherte eigene Änderungen bleiben erhalten)
  function planUebernehmen(remote, sha) {
    const vorher = JSON.stringify([state.einkauf, state.woche]);
    const p = planNormalisieren(remote); planQueue.forEach((op) => planAnwenden(p, op));
    state.einkauf = p.einkauf; state.woche = p.woche; state.planSha = sha; store.set(K.planSha, sha);
    planLokalSpeichern();
    if (JSON.stringify([state.einkauf, state.woche]) !== vorher) planNeuZeichnen();
  }
  function planNeuZeichnen() {
    const h = location.hash, aktiv = document.activeElement;
    const tipptGerade = aktiv && app.contains(aktiv) && /INPUT|TEXTAREA/.test(aktiv.tagName) && aktiv.type !== 'checkbox' && aktiv.value.trim();
    if (tipptGerade) { setTimeout(planNeuZeichnen, 5000); return; } // nicht beim Tippen stören, später nachholen
    const fokusId = aktiv && aktiv.id;
    if (!$('#modal').hidden) return;
    if (h.startsWith('#/einkauf')) viewEinkauf(); else if (h.startsWith('#/woche')) viewWoche();
    if (fokusId && document.getElementById(fokusId)) document.getElementById(fokusId).focus({ preventScroll: true });
  }
  let planLaeuft = false, planFehlerGemeldet = false;
  async function planSync() {
    if (planLaeuft || !ghBereit()) return; planLaeuft = true;
    try {
      for (let versuch = 0; planQueue.length && versuch < 4; versuch++) {
        const { plan, sha } = await planLesen();
        // Gibt es noch keine planung.json, wird der Stand dieses Geräts der Ausgangspunkt
        const p = planNormalisieren(plan || { einkauf: state.einkauf, woche: state.woche });
        const ops = planQueue.slice(); ops.forEach((op) => planAnwenden(p, op));
        try {
          const neuSha = await planSchreiben(p, sha);
          planQueue.splice(0, ops.length); store.set(K.planQueue, planQueue);
          planUebernehmen(p, neuSha); planFehlerGemeldet = false; versuch = -1;
        } catch (e) { if (e.status !== 409 && e.status !== 422) throw e; } // anderes Gerät war schneller → neu lesen
      }
    } catch (err) {
      console.warn('Planung nicht synchronisiert', err);
      if (!planFehlerGemeldet) { toast('Planung konnte nicht synchronisiert werden – neuer Versuch später'); planFehlerGemeldet = true; }
    } finally { planLaeuft = false; }
  }
  // Neuesten Stand holen (beim Öffnen und regelmäßig auf Woche/Einkauf)
  let planHolt = false;
  async function planHolen() {
    if (!ghBereit() || planLaeuft || planHolt) return;
    if (planQueue.length) return planSync();
    planHolt = true;
    try {
      const { plan, sha } = await planLesen();
      if (planLaeuft || planQueue.length) return; // inzwischen selbst geändert → das Speichern übernimmt den Abgleich
      if (!plan) { planQueue.push({ typ: 'init' }); store.set(K.planQueue, planQueue); planHolt = false; return planSync(); }
      if (sha !== state.planSha) planUebernehmen(plan, sha);
    } catch (err) { console.warn('Planung nicht geladen', err); }
    finally { planHolt = false; }
  }

  const imEinkauf = (id) => state.einkauf.rezepte.find((e) => e.id === id);
  function einkaufToggle(id) {
    const r = rezeptById(id); if (!r) return;
    if (imEinkauf(id)) { planAendern({ typ: 'rezeptRaus', id }); toast(`„${r.titel}“ von der Einkaufsliste entfernt`); }
    else { planAendern({ typ: 'rezeptRein', id, portionen: r.portionen }); toast(`„${r.titel}“ zur Einkaufsliste hinzugefügt`); }
  }
  function badge() {
    const b = $('#einkaufBadge'); const n = state.einkauf.rezepte.length + state.einkauf.extra.filter((x) => !x.erledigt).length;
    b.hidden = !n; b.textContent = n;
  }

  // Einheiten zusammenführen: kg→g, l→ml
  const BASIS = { kg: ['g', 1000], l: ['ml', 1000], g: ['g', 1], ml: ['ml', 1] };
  function mengeText(menge, einheit, ohneMenge) {
    if (einheit === 'g' && menge >= 1000) { menge /= 1000; einheit = 'kg'; }
    if (einheit === 'ml' && menge >= 1000) { menge /= 1000; einheit = 'l'; }
    return menge > 0 ? `${fmt(Math.round(menge * 100) / 100)} ${einheit}`.trim() : (ohneMenge ? 'nach Bedarf' : '');
  }
  function einkaufsPositionen() {
    const map = new Map();
    state.einkauf.rezepte.forEach((e) => {
      const r = rezeptById(e.id); if (!r) return;
      const faktor = (e.portionen || r.portionen) / (r.portionen || 1);
      r.zutaten.forEach((z) => {
        const name = String(z.name || '').trim(); if (!name) return;
        const roh = (z.einheit || '').trim();
        const [einheit, mult] = BASIS[roh.toLowerCase()] || [roh, 1];
        const key = `${name.toLowerCase()}|${einheit.toLowerCase()}`;
        const pos = map.get(key) || { key, name, einheit, menge: 0, ohneMenge: false, bereich: z.bereich || 'Sonstiges', von: new Set() };
        if (z.menge == null || z.menge === '') pos.ohneMenge = true; else pos.menge += Number(z.menge) * mult * faktor;
        pos.von.add(r.titel); map.set(key, pos);
      });
    });
    return [...map.values()].map((p) => ({ ...p, menge: Math.round(p.menge * 100) / 100, anzeige: mengeText(p.menge, p.einheit, p.ohneMenge), von: [...p.von] }));
  }

  // Vorratsartikel (z. B. Salz, Pfeffer) werden nur auf Wunsch eingekauft
  const istVorrat = (name) => (state.data.vorrat || []).some((v) => v.toLowerCase() === String(name).toLowerCase());

  // Rezept-Zutaten und manuell hinzugefügte Artikel in einer gemeinsamen Liste
  function allePositionen() {
    const e = state.einkauf;
    const rezeptPos = einkaufsPositionen().map((p) => {
      const bestand = Number(e.bestand[p.key]) || 0;
      const rest = Math.max(0, Math.round((p.menge - bestand) * 100) / 100);
      const gedeckt = bestand > 0 && p.menge > 0 && rest <= 0;
      const vorrat = istVorrat(p.name);
      return {
        ...p, bestand, rest, gedeckt, vorrat,
        ausgeblendet: vorrat && !e.aktiviert[p.key],
        anzeige: gedeckt ? 'vorrätig' : mengeText(bestand > 0 ? rest : p.menge, p.einheit, p.ohneMenge),
        erledigt: Boolean(e.erledigt[p.key]) || gedeckt
      };
    });
    const extraPos = e.extra.map((x) => ({
      key: `extra-${x.id}`, extra: x.id, name: x.text, anzeige: '', von: [],
      bereich: x.bereich || 'Sonstiges', erledigt: Boolean(x.erledigt)
    }));
    return [...rezeptPos, ...extraPos];
  }

  function einkaufAlsText() {
    const zeilen = ['Einkaufsliste'];
    gruppieren(allePositionen().filter((p) => !p.ausgeblendet)).forEach(([bereich, items]) => {
      const offen = items.filter((p) => !p.erledigt); if (!offen.length) return;
      zeilen.push('', bereich.toUpperCase());
      offen.forEach((p) => zeilen.push(`- ${p.anzeige && p.anzeige !== 'nach Bedarf' ? p.anzeige + ' ' : ''}${p.name}`));
    });
    return zeilen.join('\n');
  }

  function gruppieren(pos) {
    const g = new Map();
    pos.forEach((p) => { const b = BEREICHE.includes(p.bereich) ? p.bereich : (p.bereich || 'Sonstiges'); if (!g.has(b)) g.set(b, []); g.get(b).push(p); });
    const ordnung = (b) => { const i = BEREICHE.indexOf(b); return i < 0 ? 99 : i; };
    return [...g.entries()].sort((a, b) => ordnung(a[0]) - ordnung(b[0]) || sortDe(a[0], b[0]))
      .map(([b, items]) => [b, items.sort((x, y) => sortDe(x.name, y.name))]);
  }

  // ---------- Ansichten ----------
  function setNav(name) {
    document.querySelectorAll('[data-nav]').forEach((a) => a.classList.toggle('active', a.dataset.nav === name));
  }

  function viewListe() {
    setNav('rezepte');
    const { rezepte, kategorien } = state.data; const f = state.filter;
    const alleTags = new Map();
    rezepte.forEach((r) => r.tags.forEach((t) => alleTags.set(t, (alleTags.get(t) || 0) + 1)));
    const tagsSortiert = [...alleTags.entries()].sort((a, b) => b[1] - a[1] || sortDe(a[0], b[0]));

    const q = f.suche.trim().toLowerCase();
    const treffer = rezepte.filter((r) =>
      (f.kategorie === 'alle' || r.kategorie === f.kategorie) &&
      [...f.tags].every((t) => r.tags.includes(t)) &&
      (!q || r.titel.toLowerCase().includes(q) || r.tags.some((t) => t.toLowerCase().includes(q)) || r.zutaten.some((z) => String(z.name).toLowerCase().includes(q)))
    );
    const katZahl = (k) => rezepte.filter((r) => r.kategorie === k).length;

    const gruppen = kategorien.filter((k) => f.kategorie === 'alle' || k === f.kategorie)
      .map((k) => [k, treffer.filter((r) => r.kategorie === k).sort((a, b) => sortDe(a.titel, b.titel))])
      .filter(([, list]) => list.length);

    app.innerHTML = `
      <div class="page-head">
        <div><h1>Rezepte</h1><p>${rezepte.length} Rezepte in ${kategorien.length} Kategorien</p></div>
        <a class="btn" href="#/neu">${icon.plus} Neues Rezept</a>
      </div>
      <label class="search">${icon.search}<input type="search" id="suche" placeholder="Rezept, Zutat oder Tag suchen" value="${esc(f.suche)}" aria-label="Suche"></label>
      <div class="chips" role="group" aria-label="Kategorien">
        <button class="chip ${f.kategorie === 'alle' ? 'on' : ''}" data-kat="alle">Alle<span class="n">${rezepte.length}</span></button>
        ${kategorien.map((k) => `<button class="chip ${f.kategorie === k ? 'on' : ''}" data-kat="${esc(k)}">${esc(k)}<span class="n">${katZahl(k)}</span></button>`).join('')}
      </div>
      ${tagsSortiert.length ? `
      <details class="tagbox" ${f.tags.size ? 'open' : ''}>
        <summary>Nach Tags filtern${f.tags.size ? ` (${f.tags.size} aktiv)` : ''} ${icon.chev}</summary>
        <div class="chips wrap" role="group" aria-label="Tags">
          ${tagsSortiert.map(([t, n]) => `<button class="chip tag ${f.tags.has(t) ? 'on' : ''}" data-tag="${esc(t)}">${esc(t)}<span class="n">${n}</span></button>`).join('')}
          ${f.tags.size ? '<button class="linkbtn" id="tagsReset">Tags zurücksetzen</button>' : ''}
        </div>
      </details>` : ''}
      <div id="ergebnis">
        ${gruppen.length ? gruppen.map(([k, list]) => `
          <section class="group">
            <h2>${esc(k)} <small>${list.length}</small></h2>
            <div class="grid">${list.map(karte).join('')}</div>
          </section>`).join('') : `
          <div class="empty"><h2>Keine Rezepte gefunden</h2><p>${rezepte.length ? 'Passe Suche, Kategorie oder Tags an.' : 'Lege dein erstes Rezept an.'}</p></div>`}
      </div>`;

    const suche = $('#suche');
    suche.addEventListener('input', () => { f.suche = suche.value; const pos = suche.selectionStart; viewListe(); const s = $('#suche'); s.focus(); s.setSelectionRange(pos, pos); });
    app.querySelectorAll('[data-kat]').forEach((b) => b.onclick = () => { f.kategorie = b.dataset.kat; viewListe(); });
    app.querySelectorAll('[data-tag]').forEach((b) => b.onclick = () => { const t = b.dataset.tag; f.tags.has(t) ? f.tags.delete(t) : f.tags.add(t); viewListe(); });
    const reset = $('#tagsReset'); if (reset) reset.onclick = () => { f.tags.clear(); viewListe(); };
    app.querySelectorAll('[data-add]').forEach((b) => b.onclick = (e) => { e.preventDefault(); e.stopPropagation(); einkaufToggle(b.dataset.add); viewListe(); });
  }

  function karte(r) {
    const drin = imEinkauf(r.id);
    return `<a class="card" href="#/rezept/${encodeURIComponent(r.id)}">
      <h3>${esc(r.titel)}</h3>
      <div class="meta">
        ${r.zeit ? `<span>${icon.clock}${esc(r.zeit)} Min.</span>` : ''}
        <span>${icon.user}${esc(r.portionen)} Port.</span>
        <span>${r.zutaten.length} Zutaten</span>
      </div>
      ${r.tags.length ? `<div class="tags">${r.tags.map((t) => `<span class="tag-pill">${esc(t)}</span>`).join('')}</div>` : ''}
      <button class="icon-btn add ${drin ? 'on' : ''}" data-add="${esc(r.id)}" aria-label="${drin ? 'Von Einkaufsliste entfernen' : 'Zur Einkaufsliste'}" title="${drin ? 'Von Einkaufsliste entfernen' : 'Zur Einkaufsliste'}">${drin ? icon.check : icon.cart}</button>
    </a>`;
  }

  function viewRezept(id) {
    setNav('rezepte');
    const r = rezeptById(id);
    if (!r) { app.innerHTML = `<div class="empty"><h2>Rezept nicht gefunden</h2><p><a href="#/">Zur Übersicht</a></p></div>`; return; }
    let port = imEinkauf(id)?.portionen || r.portionen;

    const render = () => {
      const f = port / r.portionen; const drin = imEinkauf(id);
      app.innerHTML = `
        <a class="back" href="#/">${icon.back} Alle Rezepte</a>
        <div class="recipe-head">
          <div>
            <div class="eyebrow">${esc(r.kategorie)}</div>
            <h1>${esc(r.titel)}</h1>
            ${r.tags.length ? `<div class="tags">${r.tags.map((t) => `<span class="tag-pill">${esc(t)}</span>`).join('')}</div>` : ''}
          </div>
          <div class="recipe-actions">
            <button class="btn ${drin ? 'ghost' : ''}" id="einkauf">${drin ? icon.check + ' Auf der Einkaufsliste' : icon.cart + ' Zur Einkaufsliste'}</button>
            <a class="icon-btn" href="#/bearbeiten/${encodeURIComponent(r.id)}" aria-label="Bearbeiten" title="Bearbeiten">${icon.edit}</a>
            <button class="icon-btn" id="loeschen" aria-label="Löschen" title="Löschen">${icon.trash}</button>
          </div>
        </div>
        <div class="recipe-body">
          <aside class="panel sticky">
            <h2>Zutaten</h2>
            <div class="portions">
              <button class="icon-btn" id="minus" aria-label="Weniger Portionen">−</button>
              <b>${port}</b> Portionen
              <button class="icon-btn" id="plus" aria-label="Mehr Portionen">+</button>
            </div>
            <ul class="ing-list">
              ${r.zutaten.map((z) => `<li><span class="qty">${z.menge != null && z.menge !== '' ? fmt(Math.round(z.menge * f * 100) / 100) + ' ' + esc(z.einheit || '') : ''}</span><span>${esc(z.name)}</span></li>`).join('') || '<li><span></span><span class="note">Keine Zutaten erfasst</span></li>'}
            </ul>
          </aside>
          <div>
            <section class="panel">
              <h2>Zubereitung</h2>
              ${r.zubereitung.length ? `<ol class="steps">${r.zubereitung.map((s) => `<li>${esc(s)}</li>`).join('')}</ol>` : '<p class="note">Noch keine Zubereitung hinterlegt.</p>'}
            </section>
            ${r.notizen || r.quelle || r.zeit ? `
            <section class="panel">
              <h2>Hinweise</h2>
              ${r.zeit ? `<p class="note">Zeitaufwand: ca. ${esc(r.zeit)} Minuten</p>` : ''}
              ${r.notizen ? `<p class="note">${esc(r.notizen)}</p>` : ''}
              ${r.quelle ? `<p class="note">Quelle: ${/^https?:\/\//.test(r.quelle) ? `<a href="${esc(r.quelle)}" target="_blank" rel="noopener">${esc(r.quelle)}</a>` : esc(r.quelle)}</p>` : ''}
            </section>` : ''}
          </div>
        </div>`;

      $('#minus').onclick = () => { if (port > 1) { port--; syncPort(); render(); } };
      $('#plus').onclick = () => { port++; syncPort(); render(); };
      $('#einkauf').onclick = () => {
        if (imEinkauf(id)) einkaufToggle(id);
        else { planAendern({ typ: 'rezeptRein', id, portionen: port }); toast(`„${r.titel}“ für ${port} Portionen zur Einkaufsliste hinzugefügt`); }
        render();
      };
      $('#loeschen').onclick = async () => {
        if (!(await bestaetigen('Rezept löschen?', `„${r.titel}“ wird dauerhaft aus der Sammlung entfernt.`))) return;
        const ok = await aendern((d) => { d.rezepte = d.rezepte.filter((x) => x.id !== id); }, `Rezept gelöscht: ${r.titel}`);
        if (ok) { if (imEinkauf(id)) planAendern({ typ: 'rezeptRaus', id }); if (state.woche.rezepte.some((x) => x.id === id)) planAendern({ typ: 'wocheRaus', id }); location.hash = '#/'; }
      };
    };
    let portTimer; const syncPort = () => { if (!imEinkauf(id)) return; clearTimeout(portTimer); portTimer = setTimeout(() => planAendern({ typ: 'portionen', id, portionen: port }), 600); };
    render();
  }

  function viewEditor(id) {
    setNav(id ? 'rezepte' : 'neu');
    const vorlage = id ? rezeptById(id) : null;
    if (id && !vorlage) { app.innerHTML = `<div class="empty"><h2>Rezept nicht gefunden</h2></div>`; return; }
    const leer = { titel: '', kategorie: state.data.kategorien[0] || '', tags: [], portionen: 4, zeit: '', zutaten: [{}, {}, {}], zubereitung: [], notizen: '', quelle: '' };
    const ausImport = !id && entwurf;
    const r = vorlage ? JSON.parse(JSON.stringify(vorlage)) : ausImport ? { ...leer, ...entwurf, zutaten: entwurf.zutaten.length ? entwurf.zutaten : [{}] } : leer;
    entwurf = null;
    const kategorienAuswahl = state.data.kategorien.includes(r.kategorie) || !r.kategorie ? state.data.kategorien : [...state.data.kategorien, r.kategorie];
    const alleTags = [...new Set(state.data.rezepte.flatMap((x) => x.tags))].sort(sortDe);

    const zeile = (z = {}) => `
      <div class="ing-row">
        <input type="text" inputmode="decimal" class="menge" placeholder="Menge" value="${z.menge != null ? esc(String(z.menge).replace('.', ',')) : ''}" aria-label="Menge">
        <input type="text" class="einheit" list="einheiten" placeholder="Einheit" value="${esc(z.einheit || '')}" aria-label="Einheit">
        <input type="text" class="name" list="zutatenVorschlaege" autocomplete="off" placeholder="Zutat" value="${esc(z.name || '')}" aria-label="Zutat">
        <select class="bereich" aria-label="Bereich im Supermarkt">${BEREICHE.map((b) => `<option ${b === (z.bereich || 'Sonstiges') ? 'selected' : ''}>${esc(b)}</option>`).join('')}</select>
        <button type="button" class="icon-btn del" aria-label="Zutat entfernen">${icon.x}</button>
      </div>`;

    app.innerHTML = `
      <a class="back" href="${id ? '#/rezept/' + encodeURIComponent(id) : '#/'}">${icon.back} ${id ? 'Zurück zum Rezept' : 'Alle Rezepte'}</a>
      <div class="page-head"><h1>${id ? 'Rezept bearbeiten' : 'Neues Rezept'}</h1></div>
      ${!id ? `<div class="import-bar">
        <span>Schneller erfassen:</span>
        <a class="btn ghost small" href="#/import/text">Text einfügen</a>
        <a class="btn ghost small" href="#/import/json">Mehrere als JSON</a>
        <a class="btn ghost small" href="#/import/web">Online-Rezept</a>
      </div>` : ''}
      ${ausImport ? '<div class="hinweis">Aus dem Import übernommen – bitte Kategorie, Mengen und Bereiche prüfen und dann speichern.</div>' : ''}
      <form class="form" id="form" novalidate>
        <section class="panel form">
          <label class="field">Titel<input type="text" name="titel" required value="${esc(r.titel)}" placeholder="z. B. Kartoffelgratin"></label>
          <div class="row">
            <label class="field">Kategorie
              <select name="kategorie">
                ${kategorienAuswahl.map((k) => `<option ${k === r.kategorie ? 'selected' : ''}>${esc(k)}</option>`).join('')}
                <option value="__neu">+ Neue Kategorie …</option>
              </select>
            </label>
            <label class="field" id="neuKatFeld" hidden>Neue Kategorie<input type="text" name="neuKat" placeholder="z. B. Grillen"></label>
            <label class="field">Portionen<input type="number" name="portionen" min="1" value="${esc(r.portionen)}"></label>
            <label class="field">Zeit (Minuten)<input type="number" name="zeit" min="0" value="${esc(r.zeit ?? '')}"></label>
          </div>
          <label class="field">Tags <small>mit Komma trennen</small>
            <input type="text" name="tags" list="tagliste" value="${esc(r.tags.join(', '))}" placeholder="vegetarisch, schnell, Pasta">
          </label>
          ${alleTags.length ? `<div class="chips wrap" style="padding-top:0">${alleTags.map((t) => `<button type="button" class="chip tag" data-addtag="${esc(t)}">+ ${esc(t)}</button>`).join('')}</div>` : ''}
        </section>
        <section class="panel">
          <h2>Zutaten <small style="font:400 .85rem var(--font-body);color:var(--muted)">für die oben angegebenen Portionen</small></h2>
          <div class="ing-row ing-head" aria-hidden="true"><span>Menge</span><span>Einheit</span><span>Zutat</span><span>Bereich</span><span></span></div>
          <div class="ing-rows" id="zutaten">${(r.zutaten.length ? r.zutaten : [{}]).map(zeile).join('')}</div>
          <div class="btn-row"><button type="button" class="btn ghost small" id="zeileNeu">${icon.plus} Zutat hinzufügen</button></div>
          <datalist id="einheiten">${EINHEITEN.map((e) => `<option value="${e}">`).join('')}</datalist>
          <datalist id="zutatenVorschlaege">${zutatenVorschlaege(state.data.rezepte).map((name) => `<option value="${esc(name)}"></option>`).join('')}</datalist>
          <datalist id="tagliste">${alleTags.map((t) => `<option value="${esc(t)}">`).join('')}</datalist>
        </section>
        <section class="panel form">
          <label class="field">Zubereitung <small>ein Arbeitsschritt pro Zeile</small>
            <textarea name="zubereitung" placeholder="Kartoffeln schälen …&#10;Sahne erhitzen …">${esc(r.zubereitung.join('\n'))}</textarea>
          </label>
          <label class="field">Notizen<textarea name="notizen" style="min-height:80px">${esc(r.notizen)}</textarea></label>
          <label class="field">Quelle <small>Buch, Seite oder Link</small><input type="text" name="quelle" value="${esc(r.quelle)}"></label>
        </section>
        <div class="form-actions">
          <a class="btn ghost" href="${id ? '#/rezept/' + encodeURIComponent(id) : '#/'}">Abbrechen</a>
          <button class="btn" type="submit" id="speichern">${icon.check} Speichern</button>
        </div>
      </form>`;

    const form = $('#form'); const liste = $('#zutaten');
    const katSel = form.kategorie; const neuKatFeld = $('#neuKatFeld');
    const katCheck = () => { neuKatFeld.hidden = katSel.value !== '__neu'; if (!neuKatFeld.hidden) form.neuKat.focus(); };
    katSel.onchange = katCheck; if (!state.data.kategorien.length) { katSel.value = '__neu'; neuKatFeld.hidden = false; }

    $('#zeileNeu').onclick = () => { liste.insertAdjacentHTML('beforeend', zeile()); liste.lastElementChild.querySelector('.menge').focus(); };
    liste.addEventListener('click', (e) => { const b = e.target.closest('.del'); if (b) b.closest('.ing-row').remove(); });
    app.querySelectorAll('[data-addtag]').forEach((b) => b.onclick = () => {
      const cur = form.tags.value.split(',').map((s) => s.trim()).filter(Boolean);
      if (!cur.includes(b.dataset.addtag)) cur.push(b.dataset.addtag);
      form.tags.value = cur.join(', ');
    });

    form.onsubmit = async (e) => {
      e.preventDefault();
      const titel = form.titel.value.trim();
      if (!titel) { toast('Bitte einen Titel eingeben'); form.titel.focus(); return; }
      let kategorie = katSel.value;
      if (kategorie === '__neu') { kategorie = form.neuKat.value.trim(); if (!kategorie) { toast('Bitte einen Namen für die neue Kategorie eingeben'); form.neuKat.focus(); return; } }

      const zutaten = [...liste.querySelectorAll('.ing-row')].map((row) => ({
        menge: parseMenge(row.querySelector('.menge').value),
        einheit: row.querySelector('.einheit').value.trim(),
        name: row.querySelector('.name').value.trim(),
        bereich: row.querySelector('.bereich').value
      })).filter((z) => z.name);

      const neu = {
        id: vorlage ? vorlage.id : '',
        titel, kategorie,
        tags: [...new Set(form.tags.value.split(',').map((s) => s.trim()).filter(Boolean))],
        portionen: Math.max(1, parseInt(form.portionen.value, 10) || 4),
        zeit: form.zeit.value ? Number(form.zeit.value) : null,
        zutaten,
        zubereitung: form.zubereitung.value.split('\n').map((s) => s.trim()).filter(Boolean),
        notizen: form.notizen.value.trim(),
        quelle: form.quelle.value.trim()
      };

      $('#speichern').disabled = true;
      const ok = await aendern((d) => {
        if (!d.kategorien.includes(kategorie)) d.kategorien.push(kategorie);
        if (vorlage) {
          const i = d.rezepte.findIndex((x) => x.id === vorlage.id);
          if (i >= 0) d.rezepte[i] = neu; else d.rezepte.push(neu);
        } else {
          let base = slug(titel), idNeu = base, n = 2;
          while (d.rezepte.some((x) => x.id === idNeu)) idNeu = `${base}-${n++}`;
          neu.id = idNeu; d.rezepte.push(neu);
        }
      }, `${vorlage ? 'Rezept geändert' : 'Neues Rezept'}: ${titel}`);
      const btn = $('#speichern'); if (btn) btn.disabled = false;
      if (ok) location.hash = `#/rezept/${encodeURIComponent(neu.id)}`;
    };
  }

  let letzterBereich = 'Sonstiges';
  let offeneOptionen = null; // Position, deren Optionen gerade aufgeklappt sind

  function positionHtml(p) {
    if (p.extra != null) return `
      <li class="${p.erledigt ? 'done' : ''}"><div class="item">
        <label class="item-main"><input type="checkbox" data-extra="${p.extra}" ${p.erledigt ? 'checked' : ''}>
          <span class="txt">${esc(p.name)}<span class="from">manuell hinzugefügt</span></span></label>
        <button class="icon-btn mini" data-delextra="${p.extra}" aria-label="Entfernen">${icon.x}</button>
      </div></li>`;
    const offen = offeneOptionen === p.key;
    return `
      <li class="${p.erledigt ? 'done' : ''}"><div class="item">
        <label class="item-main"><input type="checkbox" data-key="${esc(p.key)}" ${p.erledigt ? 'checked' : ''} ${p.gedeckt ? 'disabled' : ''}>
          <span class="txt">${esc(p.name)}<span class="from">${esc(p.von.join(', '))}</span></span></label>
        <span class="qty"><span class="txt">${esc(p.anzeige)}</span>${p.bestand ? `<small>${esc(mengeText(p.menge, p.einheit))} benötigt · ${esc(mengeText(p.bestand, p.einheit))} da</small>` : ''}</span>
        <button class="icon-btn mini ${offen ? 'on' : ''}" data-mehr="${esc(p.key)}" aria-label="Optionen für ${esc(p.name)}" aria-expanded="${offen}">${icon.more}</button>
      </div>
      ${offen ? `<div class="item-opts">
        ${p.menge > 0 ? `<form class="bestand-form" data-bestand="${esc(p.key)}">
          <label>Schon vorhanden <span class="bestand-eingabe"><input type="text" inputmode="decimal" value="${p.bestand ? esc(String(p.bestand).replace('.', ',')) : ''}" placeholder="0" aria-label="Vorhandene Menge"> ${esc(p.einheit)}</span></label>
          <button class="btn small" type="submit">Abziehen</button>
          ${p.bestand ? `<button class="btn ghost small" type="button" data-bestandweg="${esc(p.key)}">Bestand löschen</button>` : ''}
        </form>` : ''}
        <div class="btn-row" style="margin-top:.5rem">
          ${p.vorrat ? `<button class="btn ghost small" type="button" data-deakt="${esc(p.key)}">Doch nicht kaufen</button>` : ''}
          <button class="btn ghost small" type="button" data-vorrat="${esc(p.name)}">${p.vorrat ? 'Kein Vorratsartikel mehr' : 'Als Vorratsartikel merken'}</button>
        </div>
      </div>` : ''}
    </li>`;
  }

  function viewEinkauf() {
    setNav('einkauf');
    const e = state.einkauf;
    const plan = e.rezepte.map((x) => ({ ...x, r: rezeptById(x.id) })).filter((x) => x.r);
    const pos = allePositionen();
    const sichtbar = pos.filter((p) => !p.ausgeblendet);
    const vorratPos = pos.filter((p) => p.ausgeblendet).sort((a, b) => sortDe(a.name, b.name));
    const gruppen = gruppieren(sichtbar);
    const offen = sichtbar.filter((p) => !p.erledigt).length;

    app.innerHTML = `
      <div class="page-head">
        <div><h1>Einkaufsliste</h1><p>${plan.length || pos.length ? `${plan.length} Gerichte · ${offen} offene Positionen` : 'Noch keine Gerichte ausgewählt'}</p></div>
      </div>
      <div class="shop-layout">
        <section class="panel">
          ${pos.length ? `
          <div class="shop-actions">
            <button class="btn" id="teilen">${icon.share} Teilen</button>
            <button class="btn ghost" id="kopieren">Als Text kopieren</button>
            <button class="btn ghost" id="leeren">Liste leeren</button>
          </div>
          ${gruppen.map(([b, items]) => `
            <div class="shop-section">
              <h3>${esc(b)}</h3>
              <ul class="check-list">${items.map(positionHtml).join('')}
              </ul>
            </div>`).join('')}
          ${vorratPos.length ? `
            <div class="shop-section vorrat">
              <h3>Vorrat – nur bei Bedarf</h3>
              <ul class="check-list">${vorratPos.map((p) => `
                <li><div class="item">
                  <span class="item-main"><span class="txt">${esc(p.name)}<span class="from">${esc(p.von.join(', '))}</span></span></span>
                  <button class="btn ghost small" data-akt="${esc(p.key)}">${icon.plus} Auf die Liste</button>
                </div></li>`).join('')}
              </ul>
            </div>` : ''}
          ` : `<div class="empty" style="padding:1.5rem 0"><h2>Die Liste ist leer</h2><p>Wähle in der <a href="#/">Rezeptübersicht</a> Gerichte über das Einkaufswagen-Symbol aus.</p></div>`}
          <form class="add-extra" id="extraForm">
            <input type="text" id="extraText" placeholder="Weiteres hinzufügen, z. B. Spülmittel" aria-label="Weiteren Artikel hinzufügen">
            <select id="extraBereich" aria-label="Bereich im Supermarkt">
              ${BEREICHE.map((b) => `<option ${b === letzterBereich ? 'selected' : ''}>${esc(b)}</option>`).join('')}
            </select>
            <button class="btn ghost" type="submit" aria-label="Hinzufügen">${icon.plus}</button>
          </form>
        </section>
        <aside class="panel side">
          <h2>Geplante Gerichte</h2>
          ${plan.length ? `<ul class="plan-list">${plan.map((x) => `
            <li>
              <a href="#/rezept/${encodeURIComponent(x.id)}">${esc(x.r.titel)}</a>
              <span class="stepper">
                <button data-pm="${esc(x.id)}" data-d="-1" aria-label="Weniger Portionen">−</button>
                ${x.portionen} P.
                <button data-pm="${esc(x.id)}" data-d="1" aria-label="Mehr Portionen">+</button>
              </span>
              <button class="icon-btn" data-raus="${esc(x.id)}" aria-label="Aus dem Wochenplan entfernen" style="width:30px;height:30px">${icon.x}</button>
            </li>`).join('')}</ul>` : '<p class="note">Gerichte, die du auswählst, erscheinen hier. Die Mengen werden automatisch zusammengerechnet.</p>'}
          <div class="btn-row">
            <a class="btn ghost small" href="#/">${icon.plus} Gericht auswählen</a>
            ${plan.length ? `<button class="btn small" id="alsWoche">${icon.check} Als Wochenplan übernehmen</button>` : ''}
          </div>
        </aside>
      </div>`;

    app.querySelectorAll('[data-key]').forEach((c) => c.onchange = () => { planAendern({ typ: 'erledigt', key: c.dataset.key, wert: c.checked }); viewEinkauf(); });
    app.querySelectorAll('[data-extra]').forEach((c) => c.onchange = () => { planAendern({ typ: 'extraErledigt', id: c.dataset.extra, wert: c.checked }); viewEinkauf(); });
    app.querySelectorAll('[data-delextra]').forEach((b) => b.onclick = (ev) => { ev.preventDefault(); planAendern({ typ: 'extraWeg', id: b.dataset.delextra }); viewEinkauf(); });
    app.querySelectorAll('[data-pm]').forEach((b) => b.onclick = () => { const x = imEinkauf(b.dataset.pm); if (!x) return; planAendern({ typ: 'portionen', id: x.id, portionen: Math.max(1, x.portionen + Number(b.dataset.d)) }); viewEinkauf(); });
    app.querySelectorAll('[data-raus]').forEach((b) => b.onclick = () => { planAendern({ typ: 'rezeptRaus', id: b.dataset.raus }); viewEinkauf(); });
    const alsWoche = $('#alsWoche'); if (alsWoche) alsWoche.onclick = async () => {
      if (state.woche.rezepte.length && !(await bestaetigen('Wochenplan ersetzen?', 'Der bisherige Wochenplan wird durch die geplanten Gerichte ersetzt. Die Einkaufsliste bleibt unverändert.', 'Übernehmen'))) return;
      planAendern({ typ: 'wocheSetzen', rezepte: state.einkauf.rezepte.map((x) => ({ id: x.id, portionen: x.portionen })), seit: new Date().toISOString() });
      toast('Wochenplan übernommen – du kannst jetzt die nächste Liste planen');
    };
    // Optionen je Position: Bestand und Vorrat
    app.querySelectorAll('[data-mehr]').forEach((b) => b.onclick = () => { offeneOptionen = offeneOptionen === b.dataset.mehr ? null : b.dataset.mehr; viewEinkauf(); const f = $('.item-opts input'); if (f) f.focus(); });
    app.querySelectorAll('[data-bestand]').forEach((f) => f.onsubmit = (ev) => {
      ev.preventDefault();
      const wert = parseMenge(f.querySelector('input').value);
      planAendern({ typ: 'bestand', key: f.dataset.bestand, wert: wert && wert > 0 ? wert : null });
      offeneOptionen = null; viewEinkauf();
    });
    app.querySelectorAll('[data-bestandweg]').forEach((b) => b.onclick = () => { planAendern({ typ: 'bestand', key: b.dataset.bestandweg, wert: null }); offeneOptionen = null; viewEinkauf(); });
    app.querySelectorAll('[data-akt]').forEach((b) => b.onclick = () => { planAendern({ typ: 'aktiviert', key: b.dataset.akt, wert: true }); viewEinkauf(); });
    app.querySelectorAll('[data-deakt]').forEach((b) => b.onclick = () => { planAendern({ typ: 'aktiviert', key: b.dataset.deakt, wert: false }); offeneOptionen = null; viewEinkauf(); });
    app.querySelectorAll('[data-vorrat]').forEach((b) => b.onclick = async () => {
      const name = b.dataset.vorrat; const war = istVorrat(name);
      const ok = await aendern((d) => {
        d.vorrat = war ? d.vorrat.filter((v) => v.toLowerCase() !== name.toLowerCase()) : [...d.vorrat, name];
      }, `${war ? 'Vorratsartikel entfernt' : 'Vorratsartikel'}: ${name}`);
      if (ok) { offeneOptionen = null; viewEinkauf(); }
    });

    $('#extraForm').onsubmit = (ev) => {
      ev.preventDefault();
      const t = $('#extraText').value.trim(); if (!t) return;
      letzterBereich = $('#extraBereich').value;
      planAendern({ typ: 'extraNeu', item: { id: neueId(), text: t, bereich: letzterBereich, erledigt: false } });
      viewEinkauf(); $('#extraText').focus();
    };

    const kopieren = async () => {
      const text = einkaufAlsText();
      try { await navigator.clipboard.writeText(text); toast('Einkaufsliste kopiert'); }
      catch {
        const ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta); ta.select();
        try { document.execCommand('copy'); toast('Einkaufsliste kopiert'); } catch { toast('Kopieren nicht möglich'); }
        ta.remove();
      }
    };
    const teilen = $('#teilen'); if (teilen) teilen.onclick = async () => {
      const text = einkaufAlsText();
      if (navigator.share) { try { await navigator.share({ title: 'Einkaufsliste', text }); } catch (err) { if (err.name !== 'AbortError') kopieren(); } }
      else kopieren();
    };
    const kop = $('#kopieren'); if (kop) kop.onclick = kopieren;
    const leer = $('#leeren'); if (leer) leer.onclick = async () => {
      if (!(await bestaetigen('Einkaufsliste leeren?', 'Alle ausgewählten Gerichte und zusätzlichen Artikel werden entfernt.', 'Leeren'))) return;
      planAendern({ typ: 'einkaufLeeren' }); viewEinkauf();
    };
  }

  // ---------- Import-Ansichten ----------
  function bookmarkletCode() {
    const app = location.origin + location.pathname.replace(/index\.html$/, '');
    return `javascript:(()=>{const A=${JSON.stringify(app)};const L=[];const w=x=>{if(Array.isArray(x))x.forEach(w);else if(x&&typeof x==='object'){if([].concat(x['@type']||[]).includes('Recipe'))L.push(x);Object.values(x).forEach(w)}};document.querySelectorAll('script[type="application/ld+json"]').forEach(s=>{try{w(JSON.parse(s.textContent))}catch(e){}});const n=o=>[].concat(o.recipeIngredient||o.ingredients||[]).length;L.sort((a,b)=>n(b)-n(a));const R=L.find(n);let d;if(R){d={name:R.name,recipeYield:R.recipeYield,totalTime:R.totalTime||R.cookTime,recipeIngredient:R.recipeIngredient||R.ingredients||[],recipeInstructions:R.recipeInstructions,quelle:location.href}}else{const s=String(getSelection()).trim();if(!s){alert('Kein Rezept erkannt. Markiere den Rezepttext und tippe das Lesezeichen erneut an.');return}d={text:s,quelle:location.href}}location.href=A+'#/web/'+encodeURIComponent(JSON.stringify(d))})();`;
  }

  function viewImport(art) {
    setNav('neu');
    art = ['text', 'json', 'web'].includes(art) ? art : 'text';
    const tab = (a, t) => `<a class="chip ${art === a ? 'on' : ''}" href="#/import/${a}">${t}</a>`;
    let inhalt = '';
    if (art === 'text') inhalt = `
      <section class="panel form">
        <p class="help" style="margin:0">Füge den Text eines Rezepts ein – kopiert aus einem PDF oder per Texterkennung vom Handy fotografiert (iPhone: Live Text, Android: Google Lens → Text). Am besten funktioniert es mit den Überschriften „Zutaten“ und „Zubereitung“.</p>
        <textarea id="importText" style="min-height:260px" placeholder="Kartoffelgratin&#10;Für 4 Portionen&#10;&#10;Zutaten&#10;1 kg Kartoffeln&#10;200 ml Sahne&#10;1 Prise Muskat&#10;&#10;Zubereitung&#10;1. Kartoffeln schälen und in Scheiben schneiden.&#10;2. …"></textarea>
        <div class="btn-row"><button class="btn" id="textAuswerten">${icon.check} Auswerten und ins Formular übernehmen</button></div>
      </section>`;
    if (art === 'json') inhalt = `
      <section class="panel form">
        <p class="help" style="margin:0">Füge hier das JSON ein, das dir ein KI-Chat erzeugt hat – ein einzelnes Rezept oder eine Liste. Neue Rezepte werden zur Sammlung <b>hinzugefügt</b>; Rezepte mit bereits vorhandenem Titel werden übersprungen.</p>
        <textarea id="importJson" style="min-height:260px;font-family:ui-monospace,monospace;font-size:.85rem" placeholder='[{"titel":"…","kategorie":"…","zutaten":[…],"zubereitung":[…]}]'></textarea>
        <div class="btn-row"><button class="btn ghost" id="jsonPruefen">Prüfen</button></div>
        <div id="jsonVorschau"></div>
      </section>
      <section class="panel">
        <h2>Auftrag für den KI-Chat</h2>
        <p class="help">Kopiere diesen Text, hänge deine Rezepte (Stichpunkte, Text oder Fotos) an und füge das Ergebnis oben ein.</p>
        <textarea id="kiPrompt" readonly style="min-height:180px;font-size:.85rem">${esc(kiAuftrag())}</textarea>
        <div class="btn-row"><button class="btn ghost small" id="promptKopieren">Auftrag kopieren</button></div>
      </section>`;
    if (art === 'web') inhalt = `
      <section class="panel">
        <h2>Lesezeichen „Ins Kochbuch“</h2>
        <p class="help">Das Lesezeichen liest auf einer Rezeptseite (z. B. Chefkoch) die Rezeptdaten aus und öffnet hier ein vorausgefülltes Formular. Findet es keine Rezeptdaten, übernimmt es den Text, den du vorher markiert hast.</p>
        <h3 style="margin-top:1rem">Am PC</h3>
        <p class="help">Lesezeichenleiste einblenden (Strg+Umschalt+B) und diesen Knopf hineinziehen:</p>
        <p><a class="btn" id="bmLink" href="#" draggable="true">${icon.plus} Ins Kochbuch</a></p>
        <h3 style="margin-top:1rem">Am Smartphone</h3>
        <ol class="help">
          <li>Code unten kopieren.</li>
          <li>Diese Seite als Lesezeichen speichern (Android: ⋮ → ☆, iPhone: Teilen → Lesezeichen hinzufügen).</li>
          <li>Lesezeichen bearbeiten: Name „Ins Kochbuch“, als Adresse den kopierten Code einfügen.</li>
          <li>Auf einer Rezeptseite in die Adressleiste „Ins Kochbuch“ tippen und das Lesezeichen auswählen (Android) bzw. es in den Lesezeichen antippen (iPhone).</li>
        </ol>
        <textarea id="bmCode" readonly style="min-height:120px;font-family:ui-monospace,monospace;font-size:.75rem"></textarea>
        <div class="btn-row"><button class="btn ghost small" id="bmKopieren">Code kopieren</button></div>
      </section>`;

    app.innerHTML = `
      <a class="back" href="#/neu">${icon.back} Zum Formular</a>
      <div class="page-head"><div><h1>Rezepte importieren</h1><p>Rezepte schneller erfassen statt abtippen</p></div></div>
      <div class="chips wrap" style="margin-bottom:.75rem">${tab('text', 'Text einfügen')}${tab('json', 'Mehrere als JSON')}${tab('web', 'Online-Rezept')}</div>
      <div class="settings">${inhalt}</div>`;

    const kopieren = async (text, msg) => {
      try { await navigator.clipboard.writeText(text); toast(msg); }
      catch { const ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta); ta.select(); try { document.execCommand('copy'); toast(msg); } catch { toast('Kopieren nicht möglich – bitte von Hand markieren'); } ta.remove(); }
    };

    if (art === 'text') $('#textAuswerten').onclick = () => {
      const t = $('#importText').value.trim(); if (!t) { toast('Bitte zuerst Text einfügen'); return; }
      entwurf = rezeptVereinheitlichen(rezeptAusText(t));
      location.hash = '#/neu';
    };

    if (art === 'json') {
      let kandidaten = [];
      $('#promptKopieren').onclick = () => kopieren($('#kiPrompt').value, 'Auftrag kopiert');
      $('#jsonPruefen').onclick = () => {
        const roh = $('#importJson').value.trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
        const box = $('#jsonVorschau');
        let daten;
        try { daten = JSON.parse(roh); } catch (err) { box.innerHTML = `<p class="hinweis fehler">Das ist kein gültiges JSON: ${esc(err.message)}</p>`; return; }
        const liste = Array.isArray(daten) ? daten : Array.isArray(daten.rezepte) ? daten.rezepte : [daten];
        const vorhanden = new Set(state.data.rezepte.map((r) => r.titel.toLowerCase()));
        kandidaten = liste.map(rezeptVereinheitlichen).filter((r) => r.titel).map((r) => ({ r, doppelt: vorhanden.has(r.titel.toLowerCase()) }));
        const neu = kandidaten.filter((k) => !k.doppelt);
        box.innerHTML = kandidaten.length ? `
          <ul class="plan-list" style="margin-top:.5rem">${kandidaten.map((k) => `<li><span>${esc(k.r.titel)}<span class="from">${esc(k.r.kategorie)} · ${k.r.zutaten.length} Zutaten · ${k.r.zubereitung.length} Schritte</span></span><span class="stepper">${k.doppelt ? 'existiert – wird übersprungen' : 'neu'}</span></li>`).join('')}</ul>
          <div class="btn-row">${neu.length ? `<button class="btn" id="jsonImport">${icon.check} ${neu.length} ${neu.length === 1 ? 'Rezept' : 'Rezepte'} hinzufügen</button>` : '<span class="help">Keine neuen Rezepte gefunden.</span>'}</div>`
          : '<p class="hinweis fehler">Keine Rezepte mit Titel gefunden.</p>';
        const btn = $('#jsonImport'); if (btn) btn.onclick = async () => {
          btn.disabled = true;
          const ok = await aendern((d) => {
            const titel = new Set(d.rezepte.map((r) => r.titel.toLowerCase()));
            neu.forEach(({ r }) => {
              if (titel.has(r.titel.toLowerCase())) return;
              let base = slug(r.titel), idNeu = base, n = 2;
              while (d.rezepte.some((x) => x.id === idNeu)) idNeu = `${base}-${n++}`;
              if (!d.kategorien.includes(r.kategorie)) d.kategorien.push(r.kategorie);
              d.rezepte.push({ id: idNeu, ...r }); titel.add(r.titel.toLowerCase());
            });
          }, `Import: ${neu.length} Rezepte`);
          if (ok) { toast(`${neu.length} Rezepte hinzugefügt`); location.hash = '#/'; } else btn.disabled = false;
        };
      };
    }

    if (art === 'web') {
      const code = bookmarkletCode();
      $('#bmLink').setAttribute('href', code);
      $('#bmLink').onclick = (ev) => { ev.preventDefault(); toast('Ziehe den Knopf in die Lesezeichenleiste'); };
      $('#bmCode').value = code;
      $('#bmKopieren').onclick = () => kopieren(code, 'Code kopiert');
    }
  }

  function kiAuftrag() {
    return `Wandle die folgenden Rezepte in JSON um. Gib nur ein JSON-Array von Objekten in genau diesem Format aus:
{"titel":"","kategorie":"","tags":[],"portionen":4,"zeit":30,
 "zutaten":[{"menge":200,"einheit":"g","name":"Mehl","bereich":"Trockenware"}],
 "zubereitung":["Schritt 1","Schritt 2"],"notizen":"","quelle":""}
Regeln:
- menge als Zahl mit Punkt (1.5), oder null bei "nach Bedarf"
- einheit nur aus: ${EINHEITEN.join(', ')}
- bereich nur aus: ${BEREICHE.join(', ')}
- kategorie nur aus: ${state.data.kategorien.join(', ')}
- Gewürze einzeln aufführen (Salz und Pfeffer getrennt), Zutaten im Singular (Zwiebel, nicht Zwiebeln)
- Bei nicht ausgeschriebenen Rezepten übliche Zutaten und Schritte ergänzen und in "notizen" vermerken: "ergänzt, bitte prüfen"
- Zubereitung in eigenen Worten formulieren
Rezepte:
`;
  }

  // Daten vom Lesezeichen übernehmen
  function vonWeb(param) {
    try {
      const d = JSON.parse(param);
      entwurf = d.text ? { ...rezeptVereinheitlichen(rezeptAusText(d.text)), quelle: d.quelle || '' } : rezeptVereinheitlichen(d);
    } catch { toast('Die Daten vom Lesezeichen konnten nicht gelesen werden'); }
    try { history.replaceState(null, '', '#/neu'); } catch { /* egal */ }
    viewEditor();
  }

  function viewWoche() {
    setNav('woche');
    const w = state.woche;
    const liste = w.rezepte.map((x) => ({ ...x, r: rezeptById(x.id) })).filter((x) => x.r);
    const seit = w.seit ? new Date(w.seit).toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long' }) : '';

    app.innerHTML = `
      <div class="page-head">
        <div><h1>Wochenplan</h1><p>${liste.length ? `${liste.length} Gerichte · übernommen am ${esc(seit)}` : 'Noch kein Wochenplan festgelegt'}</p></div>
        ${liste.length ? '<button class="btn ghost" id="wocheLeeren">Wochenplan leeren</button>' : ''}
      </div>
      ${liste.length ? `
      <section class="panel" style="max-width:720px">
        <ul class="plan-list">${liste.map((x) => `
          <li>
            <a href="#/rezept/${encodeURIComponent(x.id)}">${esc(x.r.titel)}<span class="from">${esc(x.r.kategorie)} · ${x.portionen} Portionen</span></a>
            <button class="icon-btn" data-wraus="${esc(x.id)}" aria-label="Aus dem Wochenplan entfernen" style="width:30px;height:30px">${icon.x}</button>
          </li>`).join('')}
        </ul>
      </section>` : `
      <div class="empty"><h2>Der Wochenplan ist leer</h2><p>Plane Gerichte auf der <a href="#/einkauf">Einkaufsliste</a> und tippe dort auf „Als Wochenplan übernehmen“.</p></div>`}`;

    app.querySelectorAll('[data-wraus]').forEach((b) => b.onclick = () => {
      planAendern({ typ: 'wocheRaus', id: b.dataset.wraus }); viewWoche();
    });
    const leer = $('#wocheLeeren'); if (leer) leer.onclick = async () => {
      if (!(await bestaetigen('Wochenplan leeren?', 'Alle Gerichte werden aus dem Wochenplan entfernt. Die Rezepte selbst bleiben erhalten.', 'Leeren'))) return;
      planAendern({ typ: 'wocheLeeren' }); viewWoche();
    };
  }

  function viewEinstellungen() {
    setNav('einstellungen');
    const g = state.gh; const verbunden = ghBereit();
    const quelleText = { github: 'direkt aus dem GitHub-Repository', datei: 'aus rezepte.json (nur lesen)', lokal: 'aus dem lokalen Speicher dieses Geräts', offline: 'aus dem Offline-Speicher', fehler: 'nicht geladen' }[state.quelle] || '';

    app.innerHTML = `
      <div class="page-head"><div><h1>Synchronisation</h1><p>Rezepte werden ${esc(quelleText)} geladen.</p></div></div>
      <div class="settings">
        <section class="panel">
          <h2><span class="status-dot ${verbunden ? 'ok' : 'warn'}"></span>${verbunden ? 'Mit GitHub verbunden – Bearbeiten aktiv' : 'Nur-Lesen-Modus'}</h2>
          <p class="help">${verbunden
            ? 'Neue und geänderte Rezepte werden sofort in <code>rezepte.json</code> im Repository gespeichert. Andere Geräte sehen sie nach dem nächsten Öffnen der App (bei GitHub Pages ca. 1 Minute Verzögerung).'
            : 'Alle Geräte können Rezepte lesen. Zum Anlegen und Bearbeiten auf diesem Gerät trage unten deinen GitHub-Zugang ein. Familienmitglieder, die nur nachschauen, brauchen das nicht.'}</p>
        </section>
        <section class="panel">
          <h2>GitHub-Zugang</h2>
          <form class="form" id="ghForm">
            <div class="row">
              <label class="field">GitHub-Benutzername<input type="text" name="owner" value="${esc(g.owner)}" autocomplete="off" autocapitalize="off" placeholder="z. B. mnoll"></label>
              <label class="field">Repository<input type="text" name="repo" value="${esc(g.repo)}" autocomplete="off" autocapitalize="off" placeholder="z. B. kochbuch"></label>
            </div>
            <div class="row">
              <label class="field">Branch<input type="text" name="branch" value="${esc(g.branch)}" autocapitalize="off"></label>
              <label class="field">Pfad zur Datei<input type="text" name="pfad" value="${esc(g.pfad)}" autocapitalize="off"></label>
            </div>
            <label class="field">Persönlicher Zugriffstoken <small>wird nur auf diesem Gerät gespeichert</small>
              <input type="password" name="token" value="${esc(g.token)}" autocomplete="off" placeholder="github_pat_…">
            </label>
            <div class="btn-row">
              <button class="btn" type="submit">Speichern & testen</button>
              ${verbunden ? '<button class="btn ghost" type="button" id="trennen">Zugang von diesem Gerät entfernen</button>' : ''}
            </div>
          </form>
          <div class="help">So erstellst du den Token (kostenlos):
            <ol>
              <li>Auf github.com: Profilbild → Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token.</li>
              <li>Repository access: „Only select repositories“ → dein Kochbuch-Repository.</li>
              <li>Permissions → Repository permissions → Contents: „Read and write“.</li>
              <li>Token kopieren und hier einfügen.</li>
            </ol>
          </div>
        </section>
        <section class="panel">
          <h2>Gemeinsame Planung</h2>
          <p class="help">${verbunden
            ? 'Wochenplan, Einkaufsliste und Bestand werden mit allen Geräten geteilt, auf denen der GitHub-Zugang eingetragen ist. Gespeichert wird in <code>planung.json</code> im eigenen Branch „planung“ – so wird die Webseite dabei nicht jedes Mal neu veröffentlicht.'
            : 'Ohne GitHub-Zugang bleiben Wochenplan, Einkaufsliste und Bestand nur auf diesem Gerät. Mit Zugang werden sie mit allen Geräten geteilt.'}</p>
          ${verbunden ? `<p class="help">${planQueue.length ? `${planQueue.length} Änderung(en) warten auf die Übertragung.` : 'Alles übertragen.'}</p>` : ''}
        </section>
        <section class="panel">
          <h2>Kategorien</h2>
          <p class="help">Reihenfolge ändern, umbenennen oder leere Kategorien löschen. Die Reihenfolge gilt auch für die Rezeptübersicht. Benennst du eine Kategorie wie eine bestehende um, werden beide zusammengeführt.</p>
          <ul class="kat-list">${state.data.kategorien.map((k, i, a) => { const n = state.data.rezepte.filter((r) => r.kategorie === k).length; return `
            <li>
              <div class="kat-feld"><input type="text" value="${esc(k)}" data-katname="${esc(k)}" aria-label="Kategorie ${esc(k)} umbenennen">
              <span class="kat-n">${n} ${n === 1 ? 'Rezept' : 'Rezepte'}</span></div>
              <button class="icon-btn" data-katmove="${i}" data-dir="-1" ${i === 0 ? 'disabled' : ''} aria-label="Nach oben">↑</button>
              <button class="icon-btn" data-katmove="${i}" data-dir="1" ${i === a.length - 1 ? 'disabled' : ''} aria-label="Nach unten">↓</button>
              <button class="icon-btn" data-katweg="${esc(k)}" ${n ? `disabled title="Nur leere Kategorien können gelöscht werden"` : ''} aria-label="Kategorie ${esc(k)} löschen">${icon.trash}</button>
            </li>`; }).join('')}</ul>
          <p class="help">Löschen geht nur bei leeren Kategorien – verschiebe die Rezepte vorher (im Rezept auf Bearbeiten) oder führe die Kategorie per Umbenennen mit einer anderen zusammen.</p>
          <form class="add-extra" id="katForm">
            <input type="text" id="katText" placeholder="z. B. Grillen" aria-label="Neue Kategorie" style="flex:1 1 200px">
            <button class="btn ghost" type="submit">${icon.plus} Hinzufügen</button>
          </form>
        </section>
        <section class="panel">
          <h2>Vorratsartikel</h2>
          <p class="help">Diese Zutaten erscheinen auf der Einkaufsliste nur im Abschnitt „Vorrat – nur bei Bedarf“ und werden erst nach Antippen eingekauft. Die Liste wird mit den Rezepten synchronisiert.</p>
          <div class="chips wrap">${(state.data.vorrat || []).slice().sort(sortDe).map((v) => `<button class="chip tag on" data-vorratweg="${esc(v)}" aria-label="${esc(v)} entfernen">${esc(v)} ✕</button>`).join('') || '<span class="help">Noch keine Vorratsartikel festgelegt.</span>'}</div>
          <form class="add-extra" id="vorratForm">
            <input type="text" id="vorratText" placeholder="z. B. Salz" aria-label="Vorratsartikel hinzufügen" style="flex:1 1 200px">
            <button class="btn ghost" type="submit">${icon.plus} Hinzufügen</button>
          </form>
          <p class="help">Der Name muss genau so geschrieben sein wie in den Rezepten.</p>
        </section>
        <section class="panel">
          <h2>Datensicherung</h2>
          <p class="help">Exportiere alle Rezepte als <code>rezepte.json</code> – z. B. als Backup oder um sie in VS Code zu bearbeiten. Beim Import wird die aktuelle Sammlung ersetzt.</p>
          <div class="btn-row">
            <button class="btn ghost" id="export">Rezepte exportieren</button>
            <label class="btn ghost" style="cursor:pointer">Rezepte importieren<input type="file" id="import" accept="application/json,.json" hidden></label>
            <button class="btn ghost" id="neuLaden">Neu laden</button>
          </div>
        </section>
      </div>`;

    $('#ghForm').onsubmit = async (e) => {
      e.preventDefault(); const f = e.target;
      state.gh = { owner: f.owner.value.trim(), repo: f.repo.value.trim(), branch: f.branch.value.trim() || 'main', pfad: f.pfad.value.trim() || 'rezepte.json', token: f.token.value.trim() };
      store.set(K.gh, state.gh);
      if (!ghBereit()) { toast('Bitte Benutzername, Repository und Token ausfüllen'); return; }
      try {
        const { daten } = await ghLesen();
        if (state.lokalGeaendert && await bestaetigen('Lokale Änderungen übertragen?', 'Auf diesem Gerät gibt es Änderungen, die noch nicht im Repository sind. Sollen sie jetzt hochgeladen werden? (Abbrechen = Stand aus GitHub übernehmen)', 'Hochladen')) {
          const lokal = state.data;
          await aendern((d) => { d.kategorien = lokal.kategorien; d.rezepte = lokal.rezepte; }, 'Lokale Änderungen übernommen');
        } else { state.data = normalisieren(daten); store.set(K.daten, state.data); }
        state.lokalGeaendert = false; store.set(K.lokal, false); state.quelle = 'github';
        toast('Verbindung erfolgreich – Bearbeiten ist aktiv'); syncbar(); viewEinstellungen(); planHolen();
      } catch (err) { toast(err.message, 5000); }
    };
    const tr = $('#trennen'); if (tr) tr.onclick = () => { state.gh.token = ''; store.set(K.gh, state.gh); toast('Token von diesem Gerät entfernt'); viewEinstellungen(); };
    // Kategorien verwalten
    const katNeuLaden = () => { state.filter.kategorie = 'alle'; viewEinstellungen(); };
    app.querySelectorAll('[data-katmove]').forEach((b) => b.onclick = async () => {
      const i = Number(b.dataset.katmove);
      const name = state.data.kategorien[i];
      if (await aendern((d) => { const a = d.kategorien; const von = a.indexOf(name); const nach = von + Number(b.dataset.dir); if (von < 0 || nach < 0 || nach >= a.length) return; [a[von], a[nach]] = [a[nach], a[von]]; }, `Kategorie verschoben: ${name}`)) viewEinstellungen();
    });
    app.querySelectorAll('[data-katname]').forEach((inp) => {
      inp.onkeydown = (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); inp.blur(); } if (ev.key === 'Escape') { inp.value = inp.dataset.katname; inp.blur(); } };
      inp.onchange = async () => {
        const alt = inp.dataset.katname, neu = inp.value.trim();
        if (!neu || neu === alt) { inp.value = alt; return; }
        const vorhanden = state.data.kategorien.includes(neu);
        if (vorhanden && !(await bestaetigen('Kategorien zusammenführen?', `„${neu}“ gibt es schon. Alle Rezepte aus „${alt}“ werden nach „${neu}“ verschoben und „${alt}“ entfernt.`, 'Zusammenführen'))) { inp.value = alt; return; }
        const ok = await aendern((d) => {
          d.rezepte.forEach((r) => { if (r.kategorie === alt) r.kategorie = neu; });
          d.kategorien = d.kategorien.includes(neu) ? d.kategorien.filter((k) => k !== alt) : d.kategorien.map((k) => (k === alt ? neu : k));
        }, vorhanden ? `Kategorie zusammengeführt: ${alt} → ${neu}` : `Kategorie umbenannt: ${alt} → ${neu}`);
        if (ok) { toast(vorhanden ? 'Kategorien zusammengeführt' : 'Kategorie umbenannt'); katNeuLaden(); } else inp.value = alt;
      };
    });
    app.querySelectorAll('[data-katweg]').forEach((b) => b.onclick = async () => {
      const name = b.dataset.katweg;
      if (state.data.rezepte.some((r) => r.kategorie === name)) { toast('Die Kategorie enthält noch Rezepte'); return; }
      if (!(await bestaetigen('Kategorie löschen?', `„${name}“ wird entfernt.`))) return;
      if (await aendern((d) => { if (d.rezepte.some((r) => r.kategorie === name)) return; d.kategorien = d.kategorien.filter((k) => k !== name); }, `Kategorie gelöscht: ${name}`)) { toast('Kategorie gelöscht'); katNeuLaden(); }
    });
    $('#katForm').onsubmit = async (ev) => {
      ev.preventDefault(); const name = $('#katText').value.trim(); if (!name) return;
      if (state.data.kategorien.some((k) => k.toLowerCase() === name.toLowerCase())) { toast('Diese Kategorie gibt es schon'); return; }
      if (await aendern((d) => { d.kategorien.push(name); }, `Kategorie: ${name}`)) { toast('Kategorie hinzugefügt'); viewEinstellungen(); }
    };
    app.querySelectorAll('[data-vorratweg]').forEach((b) => b.onclick = async () => {
      const name = b.dataset.vorratweg;
      if (await aendern((d) => { d.vorrat = d.vorrat.filter((v) => v !== name); }, `Vorratsartikel entfernt: ${name}`)) viewEinstellungen();
    });
    $('#vorratForm').onsubmit = async (ev) => {
      ev.preventDefault(); const name = $('#vorratText').value.trim(); if (!name) return;
      if (istVorrat(name)) { toast('Ist bereits ein Vorratsartikel'); return; }
      if (await aendern((d) => { d.vorrat = [...d.vorrat, name]; }, `Vorratsartikel: ${name}`)) viewEinstellungen();
    };
    $('#export').onclick = () => {
      const blob = new Blob([JSON.stringify(state.data, null, 2) + '\n'], { type: 'application/json' });
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'rezepte.json';
      document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    };
    $('#import').onchange = async (e) => {
      const file = e.target.files[0]; if (!file) return;
      try {
        const daten = normalisieren(JSON.parse(await file.text()));
        if (!(await bestaetigen('Rezepte importieren?', `${daten.rezepte.length} Rezepte werden geladen und ersetzen die aktuelle Sammlung.`, 'Importieren'))) return;
        await aendern((d) => { d.kategorien = daten.kategorien; d.rezepte = daten.rezepte; }, `Import: ${daten.rezepte.length} Rezepte`);
        viewEinstellungen();
      } catch { toast('Die Datei ist kein gültiges Rezept-JSON'); }
    };
    $('#neuLaden').onclick = async () => { await laden(); toast('Rezepte neu geladen'); viewEinstellungen(); };
  }

  // ---------- Router ----------
  function route() {
    const [, seite, param] = (location.hash || '#/').split('/');
    const id = param ? decodeURIComponent(param) : '';
    if (seite === 'rezept') viewRezept(id);
    else if (seite === 'neu') viewEditor();
    else if (seite === 'import') viewImport(id);
    else if (seite === 'web') vonWeb(id);
    else if (seite === 'bearbeiten') viewEditor(id);
    else if (seite === 'woche') { viewWoche(); planHolen(); }
    else if (seite === 'einkauf') { viewEinkauf(); planHolen(); }
    else if (seite === 'einstellungen') viewEinstellungen();
    else viewListe();
    if (seite !== undefined && seite !== '') window.scrollTo(0, 0);
  }

  window.addEventListener('hashchange', route);
  // Beim Zurückkehren in die App (z. B. vom Startbildschirm) neue Rezepte holen
  document.addEventListener('visibilitychange', async () => {
    if (document.visibilityState === 'visible') planHolen();
    if (document.visibilityState === 'visible' && !state.busy && !location.hash.startsWith('#/bearbeiten') && !location.hash.startsWith('#/neu') && !location.hash.startsWith('#/import') && !location.hash.startsWith('#/einstellungen')) {
      await laden(); route();
    }
  });

  (async () => {
    const p0 = planNormalisieren({ einkauf: state.einkauf, woche: state.woche }); state.einkauf = p0.einkauf; state.woche = p0.woche;
    badge();
    await laden();
    route();
    planHolen();
    // Solange Woche oder Einkaufsliste offen sind, alle 30 Sekunden nach Änderungen anderer Geräte schauen
    setInterval(() => { if (document.visibilityState === 'visible' && /^#\/(einkauf|woche)/.test(location.hash)) planHolen(); }, 30000);
    if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
      navigator.serviceWorker.register('sw.js').catch(() => {});
    }
  })();
})();
