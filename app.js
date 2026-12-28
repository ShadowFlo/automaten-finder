'use strict';
// Automaten Finder. Einstellungen stehen hier oben.
const CONFIG = {
  impressum: '[Name, Anschrift und E-Mail eintragen]',
  datenschutzKontakt: '[Verantwortliche Person eintragen]',
  tiles: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
  overpass: ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter'],
  nominatim: 'https://nominatim.openstreetmap.org',
  minZoom: 12,
  // Gemeinsame Datenbank (Supabase). Leer: Einträge bleiben auf dem Gerät. Der Schlüssel ist der öffentliche "publishable key".
  dbUrl: 'https://rnzrpengbevzxqeyexgp.supabase.co',
  dbKey: 'sb_publishable_gRAvNh-6n7sPYgFpR4PFxA_BSLax3KD'
};

const $ = (id) => document.getElementById(id);
const sheet = $('sheet');

// Alle Texte laufen über textContent, damit fremde Kartendaten nie als HTML gelten.
function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k in el && k !== 'list') el[k] = v;
    else el.setAttribute(k, v);
  }
  el.append(...kids.flat().filter((x) => x != null && x !== false));
  return el;
}
function icon(path, deg) {
  const t = document.createElement('template');
  t.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"${deg == null ? '' : ` style="transform:rotate(${Number(deg)}deg)"`}>${path}</svg>`;
  return t.content.firstChild;
}
const PLACE = '<path d="M12 21c4-4.5 7-7.8 7-11a7 7 0 0 0-14 0c0 3.2 3 6.5 7 11Z"/><circle cx="12" cy="10" r="2.5"/>';
const CARD = '<rect x="2" y="5" width="20" height="14" rx="2"/><path d="M2 10h20"/>';
const CASH = '<rect x="2" y="6" width="20" height="12" rx="2"/><circle cx="12" cy="12" r="2"/>';
const CHECK = '<circle cx="12" cy="12" r="9"/><path d="M8 12l3 3 5-6"/>';
const CROSS = '<circle cx="12" cy="12" r="9"/><path d="M9 9l6 6M15 9l-6 6"/>';
const CLOCK = '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>';
const TRASH = '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5"/>';
const ALERT = '<path d="M12 4L2.5 20h19ZM12 10v4M12 17v.1"/>';
const STAR = '<path d="M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.9-5.2-2.8-5.2 2.8 1-5.9L3.5 9.7l5.9-.8Z"/>';
const SHARE = '<circle cx="18" cy="5" r="2.5"/><circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="19" r="2.5"/><path d="M8.2 10.8l7.6-4.5M8.2 13.2l7.6 4.5"/>';
const PHOTO = '<path d="M4 7h3.5L9 4.5h6L16.5 7H20a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1Z"/><circle cx="12" cy="13" r="3.5"/>';
const TAG = '<path d="M3 12V4a1 1 0 0 1 1-1h8l9 9-9 9Z"/><path d="M7.5 7.5v.1"/>';
const LIST = '<path d="M8 6h12M8 12h12M8 18h12M4 6v.1M4 12v.1M4 18v.1"/>';
const CLOSE = '<path d="M6 6l12 12M18 6L6 18"/>';
const PIN = '<svg viewBox="0 0 40 48" aria-hidden="true"><path class="p" d="M20 46C13 37 3 29 3 19a17 17 0 0 1 34 0c0 10-10 18-17 27Z"/><rect x="11" y="12" width="18" height="13" rx="2"/><path d="M15 16v5M18.5 16v5M22 16v5M25.5 16v5"/></svg>';
const PIN_NO = PIN.replace(/<rect.*(?=<\/svg>)/, '<path stroke-width="3.5" d="M14 13l12 12M26 13L14 25"/>');

/* ---------- Speicher auf diesem Gerät ---------- */
const store = {
  read(key, fallback) { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } },
  write(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; } }
};
let own = store.read('af.own', []);
let marks = store.read('af.marks', {});
const names = store.read('af.names', {});
let hidden = store.read('af.hidden', []);
// Favoriten mit einer Kopie der Daten, damit sie auch weit weg in der Liste stehen.
let favs = store.read('af.favs', {});

const STATUS = { ok: 'Geht', broken: 'Geht nicht', card: 'Karte geht nicht', empty: 'Leer', note: 'Geldschein klemmt' };
const BRANDS = ['Marlboro', 'Camel', 'Lucky Strike', 'L&M', 'Gauloises', 'West', 'Pall Mall', 'Winston', 'JPS', 'Chesterfield', 'Philip Morris', 'HB'];

/* ---------- Zustand ---------- */
const osm = new Map();
const filters = { card: false, cash: false, works: false, brand: '' };
let view = 'map', selected = null, listOpen = false, me = null;
let load = 'idle', loadedArea = null, loadRun = 0;

const map = L.map('map', { zoomControl: false, attributionControl: false, closePopupOnClick: false }).setView([51.2, 10.4], 6);
L.control.attribution({ position: 'bottomright', prefix: false }).addTo(map);
L.tileLayer(CONFIG.tiles, { maxZoom: 19, attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' }).addTo(map);
const pins = L.layerGroup().addTo(map);
let meMarker = null;

/* ---------- Hinweise ---------- */
let toastTimer;
function toast(text, action, run) {
  clearTimeout(toastTimer);
  const hide = () => $('toast').replaceChildren();
  $('toast').replaceChildren(h('p', {}, text, action && h('button', { type: 'button', onclick: () => { hide(); run(); } }, action)));
  toastTimer = setTimeout(hide, action ? 8000 : 4500);
}

/* ---------- Automaten aus OpenStreetMap ---------- */
const yes = (v) => v != null && v !== 'no';
function payment(tags, keys) {
  const values = keys.map((k) => tags['payment:' + k]).filter((v) => v != null);
  return values.some(yes) ? true : values.length ? false : null;
}
function fromOsm(e) {
  const t = e.tags ?? {};
  return {
    id: e.type + '/' + e.id, lat: e.lat ?? e.center?.lat, lng: e.lon ?? e.center?.lon,
    address: t['addr:street'] ? [t['addr:street'], t['addr:housenumber']].filter(Boolean).join(' ') : '',
    card: payment(t, ['cards', 'debit_cards', 'credit_cards', 'girocard', 'contactless', 'maestro', 'visa', 'mastercard', 'electronic_purses']),
    cash: payment(t, ['cash', 'coins', 'notes']),
    note: t.description || t.note || '', operator: t.operator || t.brand || '', checked: t.check_date || t['survey:date'] || '',
    gone: t.operational_status === 'broken' || t.disused === 'yes'
  };
}
async function fetchJson(url, options = {}, ms = 25000) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ms);
  try {
    const res = await fetch(url, { ...options, signal: ctl.signal });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return await res.json();
  } finally { clearTimeout(timer); }
}
async function loadMachines(force) {
  if (map.getZoom() < CONFIG.minZoom) { loadRun++; load = 'far'; render(); return; }
  if (!force && load === 'ready' && loadedArea?.contains(map.getBounds())) { render(); return; }
  const area = map.getBounds().pad(0.4), run = ++loadRun;
  load = 'loading'; render();
  const box = [area.getSouth(), area.getWest(), area.getNorth(), area.getEast()].map((n) => n.toFixed(5)).join(',');
  const body = new URLSearchParams({ data: `[out:json][timeout:20];nwr["vending"~"cigarettes"](${box});out center;` });
  for (const url of CONFIG.overpass) {
    try {
      const data = await fetchJson(url, { method: 'POST', body });
      if (run !== loadRun) return;
      // "remark" meldet einen Abbruch auf dem Server, die Liste wäre dann unvollständig.
      if (data.remark && /error|timed out/i.test(data.remark)) throw new Error(data.remark);
      for (const id of [...osm.keys()]) { const m = osm.get(id); if (area.contains([m.lat, m.lng])) osm.delete(id); }
      for (const e of data.elements) { const m = fromOsm(e); if (m.lat != null) osm.set(m.id, m); }
      loadedArea = area; load = 'ready'; tidyFavs((id) => !/^(db|own)\//.test(id), area, osm); checkWanted('osm'); render(); nameNearest();
      return;
    } catch { if (run !== loadRun) return; }
  }
  load = 'error'; render();
}

/* ---------- Gemeinsame Datenbank ---------- */
const DB = !!(CONFIG.dbUrl && CONFIG.dbKey);
const shared = new Map();
let sharedMarks = {}, sharedInfos = {}, sharedPhotos = {}, sharedGone = new Set(), sharedError = false, sharedRun = 0;
// Zufälliger Schlüssel dieses Geräts, damit nur du deine Einträge wieder löschen kannst.
let deviceKey = store.read('af.key', '');
if (!deviceKey) {
  deviceKey = [...crypto.getRandomValues(new Uint8Array(24))].map((b) => b.toString(16).padStart(2, '0')).join('');
  store.write('af.key', deviceKey);
}
// Geteilte Einträge sieht nur, wer einmal den Einladungscode eingegeben hat. Geprüft wird das in der Datenbank.
let locked = false;
async function rpc(name, args) {
  const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 12000);
  try {
    const res = await fetch(`${CONFIG.dbUrl}/rest/v1/rpc/${name}`, { method: 'POST', signal: ctl.signal, headers: { apikey: CONFIG.dbKey, 'Content-Type': 'application/json' }, body: JSON.stringify(args) });
    const data = await res.json();
    if (res.ok) return data;
    if (data?.message === 'no access') locked = true;
    throw new Error(data?.message || 'HTTP ' + res.status);
  } finally { clearTimeout(timer); }
}
async function join(code) {
  if (!await rpc('af_join', { p_code: code, p_key: deviceKey })) return false;
  locked = false; await loadShared();
  return true;
}
async function loadShared() {
  if (!DB) return;
  const run = ++sharedRun, b = map.getBounds().pad(0.4);
  try {
    const data = await rpc('af_area', { p_south: b.getSouth(), p_west: b.getWest(), p_north: b.getNorth(), p_east: b.getEast(), p_key: deviceKey });
    if (run !== sharedRun) return;
    shared.clear();
    for (const m of data.machines) shared.set(m.id, m);
    sharedMarks = Object.fromEntries(data.marks.map((k) => [k.id, k]));
    sharedInfos = Object.fromEntries((data.infos ?? []).map((k) => [k.id, k]));
    sharedPhotos = Object.fromEntries((data.photos ?? []).map((k) => [k.id, k.at]));
    sharedGone = new Set(data.gone);
    sharedError = false; locked = false;
    if (data.machines.length < 2000) tidyFavs((id) => id.startsWith('db/'), b, shared);
    if (selected != null) loadPhoto(selected);
    checkWanted('db');
  } catch { if (run !== sharedRun) return; sharedError = !locked; if (locked) checkWanted('db'); }
  render();
}
async function shareMachine(m) {
  const { id, at } = await rpc('af_add', { p_lat: m.lat, p_lng: m.lng, p_address: m.address, p_note: m.note, p_card: m.card, p_cash: m.cash, p_key: deviceKey });
  sharedRun++;
  shared.set(id, { ...m, id, at, own: true });
  if (favs[m.id]) { const next = { ...favs, [id]: { ...favs[m.id], id } }; delete next[m.id]; saveFavs(next); }
  if (m.brands?.length || m.price) await saveInfo({ ...m, id }, m.brands ?? [], m.price ?? null).catch(() => toast('Marken und Preis wurden nicht gespeichert. Trage sie noch einmal ein.'));
  if (names[m.id]) { names[id] = names[m.id]; store.write('af.names', names); }
  return id;
}
async function saveInfo(m, brands, price) {
  const at = await rpc('af_info', { p_id: m.id, p_lat: m.lat, p_lng: m.lng, p_brands: brands, p_price: price, p_key: deviceKey });
  sharedRun++; sharedInfos = { ...sharedInfos, [m.id]: { id: m.id, brands, price, at } };
}
let sharing = false;
async function shareLocal() {
  if (sharing) return;
  sharing = true; render();
  let done = 0, failed = false;
  for (const m of [...own]) {
    try {
      await shareMachine(m); done++;
      own = own.filter((o) => o.id !== m.id); store.write('af.own', own);
    } catch { failed = true; break; }
  }
  sharing = false; render();
  toast(failed ? 'Teilen hat gerade nicht geklappt. Versuche es später noch einmal.' : done === 1 ? 'Dein Eintrag ist jetzt für alle sichtbar.' : `${done} Einträge sind jetzt für alle sichtbar.`);
}

/* ---------- Adressen: höchstens eine Anfrage pro Sekunde ---------- */
let queue = Promise.resolve(), lastCall = 0;
function nominatim(path, params) {
  const job = queue.then(async () => {
    const wait = lastCall + 1100 - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    lastCall = Date.now();
    return fetchJson(CONFIG.nominatim + path + '?' + new URLSearchParams({ format: 'jsonv2', 'accept-language': 'de', ...params }), {}, 12000);
  });
  queue = job.catch(() => {});
  return job;
}
async function addressAt(lat, lng) {
  const a = (await nominatim('/reverse', { lat, lon: lng, zoom: 18 })).address ?? {};
  const street = a.road || a.pedestrian || a.footway || a.neighbourhood || a.suburb || a.village || a.town || a.city || '';
  return [street, street && a.road ? a.house_number : ''].filter(Boolean).join(' ');
}
const asked = new Set(), pending = new Set();
async function nameMachine(m) {
  if (m.address || names[m.id] || asked.has(m.id)) return;
  asked.add(m.id); pending.add(m.id);
  try {
    const found = await addressAt(m.lat, m.lng);
    if (found) { names[m.id] = found; store.write('af.names', names); }
  } catch { asked.delete(m.id); }
  pending.delete(m.id); render();
}
function nameNearest() { machines().slice(0, 3).forEach(nameMachine); }

/* ---------- Liste ---------- */
// Wer woanders sucht, bekommt Entfernungen ab der Kartenmitte.
function nearMe() { return !!me && map.getBounds().pad(1).contains(me); }
function origin() { return nearMe() ? me : map.getCenter(); }
const day = (iso) => { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleDateString('de-DE', { day: 'numeric', month: 'numeric', year: '2-digit' }); };
const distText = (m) => m < 1000 ? Math.max(10, Math.round(m / 10) * 10) + ' m' : (m / 1000).toLocaleString('de-DE', { maximumFractionDigits: 1 }) + ' km';
function describe(m) {
  const meters = map.distance(origin(), m), local = marks[m.id], all = sharedMarks[m.id];
  // Es zählt die neueste Angabe, egal ob von diesem Gerät oder von anderen.
  const mark = local && (!all || new Date(local.at) >= new Date(all.at)) ? local : all;
  const status = mark ? mark.status ?? (mark.ok ? 'ok' : 'broken') : m.gone ? 'broken' : 'ok', info = sharedInfos[m.id];
  return { ...m, meters, status, works: status === 'ok', mark, brands: info?.brands ?? m.brands ?? [], price: info?.price ?? m.price ?? null, fav: !!favs[m.id],
    removed: !!local?.gone || hidden.includes(m.id) || sharedGone.has(m.id), name: m.address || names[m.id] || 'Zigarettenautomat', dist: distText(meters) };
}
const passes = (m) => !m.removed && (!filters.card || m.card) && (!filters.cash || m.cash) && (!filters.works || m.works) && (!filters.brand || m.brands.some((b) => b.toLowerCase() === filters.brand.toLowerCase()));
function machines() {
  return [...own, ...shared.values(), ...osm.values()].map(describe).filter(passes).sort((a, b) => a.meters - b.meters);
}
const euro = (cents) => (cents / 100).toLocaleString('de-DE', { style: 'currency', currency: 'EUR' });
const offer = (m) => [m.price && 'Schachtel ab ' + euro(m.price), m.brands.join(', ')].filter(Boolean).join(' · ');
function find(id) { const m = own.find((o) => o.id === id) ?? shared.get(id) ?? osm.get(id) ?? favs[id]; return m && describe(m); }
const routeUrl = (m) => `https://www.google.com/maps/dir/?api=1&destination=${m.lat},${m.lng}&travelmode=walking`;

/* ---------- Ansichten ---------- */
// Fenster direkt am Automaten, wie in der ersten Version der App.
const popup = L.popup({ minWidth: 268, maxWidth: 268, offset: [0, -38], autoPanPaddingTopLeft: [12, 90], autoPanPaddingBottomRight: [12, 30] });
map.on('popupclose', () => select(null));
// Solange ein Fenster offen ist, würden die runden Knöpfe es verdecken.
function select(id) { selected = id; drawFabs(); drawPins(); }
function drawFabs() { $('fabs').hidden = view !== 'map' || selected != null; }
const ago = (iso) => {
  const midnight = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()), days = Math.round((midnight(new Date()) - midnight(new Date(iso))) / 864e5);
  return days <= 0 ? 'heute' : days === 1 ? 'gestern' : 'am ' + day(iso);
};
function trust(m) {
  const k = m.mark;
  if (!k) return m.checked && day(m.checked) ? `Laut OpenStreetMap geprüft am ${day(m.checked)}.` : m.at ? `Eingetragen ${ago(m.at)}, noch nicht bestätigt.` : 'Noch nicht bestätigt.';
  const n = k.n ?? 1, others = n - 1;
  const who = !k.mine ? (n === 1 ? 'Von 1 Person gemeldet' : `Von ${n} Leuten bestätigt`) : !others ? 'Von dir gemeldet' : others === 1 ? 'Von dir und 1 weiteren Person bestätigt' : `Von dir und ${others} weiteren Leuten bestätigt`;
  return `${who}, zuletzt ${ago(k.at)}.`;
}
function cardView(m) {
  const pay = [m.card && h('span', {}, icon(CARD), 'Kartenzahlung'), m.cash && h('span', {}, icon(CASH), 'Bargeld')].filter(Boolean);
  const button = (cls, path, text, run) => h('button', { type: 'button', className: cls, onclick: run }, icon(path), text);
  const hasPhoto = !!sharedPhotos[m.id], src = photoSrc(m.id), fresh = m.mark?.mine && Date.now() - new Date(m.mark.mine) < 864e5;
  // Der Klick endet hier, sonst hält Leaflet ihn nach dem Neuzeichnen für einen Klick auf die Karte und schließt das Fenster.
  return h('div', { className: 'card', onclick: (e) => e.stopPropagation() },
    h('div', { className: 'name' }, h('span', { className: 'tile' }, icon(PLACE)), h('h2', {}, 'Zigarettenautomat')),
    hasPhoto && h('button', { type: 'button', className: 'photo', ariaLabel: 'Foto groß anzeigen', onclick: () => src && showPhoto(m) }, src ? h('img', { src, alt: 'Foto vom Automaten' }) : 'Foto wird geladen …'),
    h('p', {}, m.address || names[m.id] || (pending.has(m.id) ? 'Adresse wird gesucht …' : 'Adresse nicht bekannt'), h('small', {}, m.dist + (nearMe() ? ' entfernt' : ' ab Kartenmitte'))),
    m.note && h('p', {}, m.note),
    h('div', { className: 'pay' }, pay.length ? pay : 'Zahlungsart nicht bekannt'),
    offer(m) && h('p', { className: 'offer' }, offer(m)),
    h('div', { className: 'state' },
      button('toggle ' + (m.works ? 'ok' : 'no'), m.works ? CHECK : CROSS, m.works ? 'Geht' : 'Geht nicht', () => setStatus(m, m.works ? 'broken' : 'ok')),
      !fresh && h('button', { type: 'button', className: 'confirm', onclick: () => setStatus(m, m.status) }, 'Stimmt'),
      m.own && h('button', { type: 'button', className: 'trash', ariaLabel: 'Eintrag löschen', onclick: () => removeOwn(m.id) }, icon(TRASH))),
    h('small', { className: 'trust' }, trust(m)),
    !m.works && h('div', { className: 'why', role: 'group', ariaLabel: 'Was ist los?' }, ['card', 'empty', 'note'].map((k) =>
      h('button', { type: 'button', ariaPressed: String(m.status === k), onclick: () => setStatus(m, m.status === k ? 'broken' : k) }, STATUS[k]))),
    h('div', { className: 'acts' },
      h('button', { type: 'button', className: m.fav ? 'on' : '', ariaPressed: String(m.fav), onclick: () => toggleFav(m) }, icon(STAR), 'Favorit'),
      button('', SHARE, 'Teilen', () => shareLink(m)),
      DB && button('', PHOTO, 'Foto', () => hasPhoto ? src && showPhoto(m) : pickPhoto(m)),
      DB && button('', TAG, 'Preis', () => openPrice(m))),
    h('a', { className: 'wide go', href: routeUrl(m), target: '_blank', rel: 'noopener' }, 'Route starten'),
    button('wide gone', ALERT, 'Gibt es nicht mehr', () => markGone(m)));
}
const fitPopup = () => { popup.options.maxHeight = Math.max(260, map.getContainer().clientHeight - 170); };
map.on('resize', () => { fitPopup(); drawPopup(); });
function drawPopup() {
  if (selected == null) return;
  const m = find(selected);
  if (!m || m.removed) { map.closePopup(popup); return; }
  const top = popup._contentNode?.scrollTop ?? 0;
  popup.setContent(cardView(m));
  if (popup._contentNode) popup._contentNode.scrollTop = top;
}
function drawList() {
  $('panel').hidden = !listOpen;
  $('listbtn').setAttribute('aria-expanded', String(listOpen));
  $('listbtn').setAttribute('aria-label', listOpen ? 'Liste schließen' : 'Liste öffnen');
  $('listbtn').replaceChildren(icon(listOpen ? CLOSE : LIST));
  if (!listOpen) return;
  const starred = Object.keys(favs).map(find).filter(passes).sort((a, b) => a.meters - b.meters);
  const near = [...starred, ...machines().filter((m) => !m.fav && (m.meters < 5000 || map.getBounds().contains(m)))].slice(0, 60 + starred.length);
  drawBrands();
  $('count').textContent = near.length ? (near.length === 1 ? '1 Automat gefunden' : near.length + ' Automaten gefunden') : load === 'loading' ? 'Wird geladen …' : load === 'error' ? 'Konnte nicht geladen werden' : 'Keine Automaten gefunden';
  const pay = (m) => [m.card && 'Karte', m.cash && 'Bargeld'].filter(Boolean).join(' und ') || 'Zahlungsart nicht bekannt';
  $('list').replaceChildren(...near.map((m) => h('li', {}, h('button', { type: 'button', onclick: () => open(m.id) },
    h('div', { className: 'tile' + (m.fav ? ' fav' : '') }, icon(m.fav ? STAR : PLACE)), h('span', {}, m.name, h('small', { className: m.works ? '' : 'bad' }, m.works ? pay(m) : STATUS[m.status]), offer(m) && h('small', {}, offer(m))), m.dist))));
  if (!near.length && load === 'ready') $('list').replaceChildren(h('li', {}, h('p', {}, filters.brand ? `Hier ist noch kein Automat mit ${filters.brand} eingetragen.` : Object.values(filters).some(Boolean) ? 'Mit diesen Filtern gibt es hier keinen Automaten.' : 'Suche einen anderen Ort oder trage einen Automaten ein.')));
}
function drawBrands() {
  const all = new Map(BRANDS.map((b) => [b.toLowerCase(), b]));
  for (const m of [...own, ...Object.values(sharedInfos)]) for (const b of m.brands ?? []) if (!all.has(b.toLowerCase())) all.set(b.toLowerCase(), b);
  const names = [...all.values()], key = names.join('|');
  // Die Auswahl nur bei neuen Marken neu aufbauen, sonst klappt sie beim Aktualisieren zu.
  if ($('brand').dataset.key !== key) { $('brand').dataset.key = key; $('brand').replaceChildren(h('option', { value: '' }, 'Alle Marken'), ...names.map((b) => h('option', { value: b }, b))); }
  $('brand').value = filters.brand;
}
function drawStatus() {
  const line = (text, action, run) => h('p', {}, text, action && h('button', { type: 'button', onclick: run }, action));
  const next = view !== 'map' ? '' : sharing ? line('Einträge werden geteilt …')
    : locked ? line('Automaten von anderen siehst du mit Code.', 'Code eingeben', openCode)
    : DB && own.length ? line(own.length === 1 ? '1 Eintrag ist nur auf diesem Gerät.' : `${own.length} Einträge sind nur auf diesem Gerät.`, 'Für alle teilen', shareLocal)
    : sharedError ? line('Einträge anderer nicht geladen.', 'Erneut versuchen', loadShared) : load === 'error' ? line('Automaten nicht geladen.', 'Erneut versuchen', () => loadMachines(true)) : load === 'far' ? line('Zoome näher heran, um Automaten zu sehen.') : load === 'loading' ? line('Automaten werden geladen …') : '';
  $('status').replaceChildren(next);
}
function head(title, sub) {
  return h('div', { className: 'head' }, h('div', {}, h('h2', {}, title), h('p', {}, sub)), h('button', { type: 'button', className: 'x', ariaLabel: 'Schließen', onclick: closeSheet }, icon(CLOSE)));
}
// Felder für Marken und Preis, beim Eintragen und beim späteren Ergänzen.
function offerFields(m = {}) {
  const has = (b) => (m.brands ?? []).some((x) => x.toLowerCase() === b.toLowerCase());
  const other = (m.brands ?? []).filter((x) => !BRANDS.some((b) => b.toLowerCase() === x.toLowerCase()));
  return [
    h('label', {}, 'Preis für eine Schachtel in Euro', h('input', { name: 'price', type: 'text', inputMode: 'decimal', maxLength: 8, autocomplete: 'off', placeholder: 'z. B. 8,50', value: m.price ? (m.price / 100).toFixed(2).replace('.', ',') : '' })),
    h('fieldset', {}, h('legend', {}, 'Marken'), h('div', { className: 'brands' }, BRANDS.map((b) => h('label', {}, h('input', { type: 'checkbox', name: 'brand', value: b, checked: has(b) }), h('span', {}, b))))),
    h('label', {}, 'Andere Marken', h('input', { name: 'other', type: 'text', maxLength: 120, autocomplete: 'off', placeholder: 'mit Komma trennen', value: other.join(', ') }))];
}
function readOffer(f) {
  const text = f.get('price').replace(/[€\s]/g, '').replace(',', '.'), price = text ? Math.round(Number(text) * 100) : null;
  if (text && (!/^\d+(\.\d{1,2})?$/.test(text) || price < 100 || price > 9900)) return null;
  const brands = f.getAll('brand');
  for (const raw of f.get('other').split(',')) {
    const b = raw.trim().slice(0, 30), known = BRANDS.find((x) => x.toLowerCase() === b.toLowerCase()) ?? b;
    if (b && brands.length < 20 && !brands.some((x) => x.toLowerCase() === b.toLowerCase())) brands.push(known);
  }
  return { brands, price };
}
let editing = null;
function openPrice(m) {
  if (locked && !onlyLocal(m.id)) { openCode(); return; }
  editing = m; map.closePopup(popup); listOpen = false; view = 'price'; render();
}
function priceView() {
  const m = editing, error = h('p', { className: 'bad', role: 'alert', hidden: true }), button = h('button', { type: 'submit', className: 'wide go' }, 'Speichern');
  const fail = (text) => { error.textContent = text; error.hidden = false; button.disabled = false; };
  return [head('Marken und Preis', m.name), h('form', { className: 'sheetform', onsubmit: async (e) => {
    e.preventDefault();
    const o = readOffer(new FormData(e.target));
    if (!o) { fail('Gib den Preis so ein: 8,50'); return; }
    button.disabled = true;
    if (onlyLocal(m.id)) {
      const next = own.map((x) => x.id === m.id ? { ...x, ...o } : x);
      if (!store.write('af.own', next)) { fail('Speichern ging nicht.'); return; }
      own = next;
    } else try { await saveInfo(m, o.brands, o.price); } catch { fail('Keine Verbindung. Versuche es noch einmal.'); return; }
    if (view === 'price') { view = 'map'; open(m.id); }
    toast('Marken und Preis gespeichert.');
  } }, offerFields(m), error, button)];
}
function addView() {
  const error = h('p', { id: 'adderror', className: 'bad', role: 'alert', hidden: true });
  const fail = (text) => { error.textContent = text; error.hidden = false; };
  const box = (name, text, checked) => h('label', { className: 'pick' }, h('input', { type: 'checkbox', name, checked, onchange: () => { error.hidden = true; } }), text);
  return [head('Neuer Automat', 'Tippe auf die Karte, wo der Automat steht.'), h('form', { className: 'sheetform', onsubmit: async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    if (!draft) { fail('Setze zuerst den Marker auf der Karte.'); return; }
    if (!f.has('card') && !f.has('cash')) { fail('Wähle mindestens eine Zahlungsart.'); return; }
    const o = readOffer(f);
    if (!o) { fail('Gib den Preis so ein: 8,50'); return; }
    const at = draft.getLatLng();
    const m = { id: 'own/' + Date.now(), own: true, at: new Date().toISOString(), lat: at.lat, lng: at.lng, address: f.get('address').trim(), card: f.has('card'), cash: f.has('cash'), note: f.get('note').trim(), ...o };
    const button = e.target.querySelector('[type=submit]');
    let id = m.id, text = 'Gespeichert auf diesem Gerät.';
    if (DB) {
      button.disabled = true; button.textContent = 'Wird gespeichert …';
      try { id = await shareMachine(m); text = 'Gespeichert, für alle mit Code sichtbar.'; } catch { text = 'Keine Verbindung. Vorerst nur auf diesem Gerät gespeichert.'; }
    }
    if (id === m.id) {
      if (!store.write('af.own', [...own, m])) { button.disabled = false; button.textContent = 'Speichern'; fail('Speichern ging nicht. Dein Browser erlaubt hier keinen Speicher.'); return; }
      own = [...own, m];
    }
    view = 'map'; resetFilters(); open(id); toast(text);
  } },
    me && h('button', { type: 'button', className: 'wide alt', onclick: () => { placeDraft(me); moveTo(me, Math.max(map.getZoom(), 17)); } }, 'Marker an meinen Standort setzen'),
    h('div', { className: 'two', role: 'group', ariaLabel: 'Zahlung' }, box('card', 'Karte', true), box('cash', 'Bargeld', false)),
    h('label', {}, 'Adresse (nur wenn du sie weißt)', h('input', { id: 'address', name: 'address', type: 'text', maxLength: 120, autocomplete: 'off', placeholder: 'Straße und Hausnummer' })),
    h('label', {}, 'Hinweis (freiwillig)', h('input', { name: 'note', type: 'text', maxLength: 200, autocomplete: 'off', placeholder: 'z. B. neben dem Kiosk' })),
    h('details', {}, h('summary', {}, 'Marken und Preis (freiwillig)'), h('div', {}, offerFields())),
    error, h('button', { type: 'submit', className: 'wide go' }, 'Speichern'))];
}
function infoView() {
  return [head('Automaten Finder', 'Ab 18 Jahren. Bankkarte oder Ausweis für die Altersprüfung mitnehmen.'), h('dl', {}, [
    ['Impressum', CONFIG.impressum],
    ['Datenschutz', `Verantwortlich: ${CONFIG.datenschutzKontakt}. Dein Standort wird im Browser verarbeitet. Kartenausschnitt, Suchbegriffe und abgefragte Orte gehen an OpenStreetMap-Dienste (Kartenbilder, Overpass, Nominatim). „Route“ öffnet Google Maps. ${DB ? 'Eingetragene Automaten, Fotos, Marken, Preise und Statusangaben werden bei Supabase gespeichert und sind für alle sichtbar, die den Einladungscode haben. Dazu speichern wir eine zufällige Gerätekennung, keinen Namen. Fotos werden vor dem Hochladen verkleinert, dabei fallen Aufnahmeort und andere Kameradaten weg. Bitte keine Personen oder Kennzeichen fotografieren.' : 'Eigene Einträge und Meldungen bleiben auf diesem Gerät.'}`],
    ['Daten', '© OpenStreetMap-Mitwirkende, Lizenz ODbL']].flatMap(([k, v]) => [h('dt', {}, k), h('dd', {}, v)]))];
}
function settingsView() {
  const look = Look.read();
  const change = (part) => { Object.assign(look, part); if (!Look.save(look)) toast('Die Einstellung gilt nur, bis du die App schließt.'); };
  const custom = look.color && !Look.colors.some(([, c]) => c.toLowerCase() === look.color.toLowerCase());
  const picker = h('input', { id: 'owncolor', type: 'color', value: look.color || '#F59E0B', oninput: (e) => {
    for (const r of sheet.querySelectorAll('[name=color]')) r.checked = false;
    change({ color: e.target.value.toUpperCase() });
  } });
  return [head('Einstellungen', 'Gilt nur für dieses Gerät.'),
    h('fieldset', {}, h('legend', {}, 'Design'), h('div', { className: 'seg' }, [['light', 'Hell'], ['dark', 'Dunkel'], ['auto', 'Wie Handy']].map(([v, t]) =>
      h('label', {}, h('input', { type: 'radio', name: 'theme', value: v, checked: look.theme === v, onchange: () => change({ theme: v }) }), h('span', {}, t))))),
    h('fieldset', {}, h('legend', {}, 'Farbe'), h('div', { className: 'dots' }, Look.colors.map(([t, c]) =>
      h('label', {}, h('input', { type: 'radio', name: 'color', value: c, checked: !custom && look.color.toLowerCase() === c.toLowerCase(), onchange: () => { change({ color: c }); picker.value = c || '#F59E0B'; } }), h('i', { style: `background:${c || '#F59E0B'}` }), t)))),
    h('label', { className: 'own' }, 'Eigene Farbe', picker),
    h('button', { type: 'button', className: 'wide alt', onclick: () => { view = 'info'; render(); } }, 'Info und Impressum')];
}
function codeView() {
  const error = h('p', { className: 'bad', role: 'alert', hidden: true });
  const button = h('button', { type: 'submit', className: 'wide go' }, 'Weiter');
  return [head('Einladungscode', 'Du brauchst ihn nur einmal auf diesem Gerät.'), h('form', { className: 'sheetform', onsubmit: async (e) => {
    e.preventDefault();
    const code = new FormData(e.target).get('code').trim();
    error.hidden = true;
    if (!code) { error.textContent = 'Gib den Code ein.'; error.hidden = false; return; }
    button.disabled = true;
    try {
      if (await join(code)) { closeSheet(); toast('Willkommen! Du siehst jetzt alle eingetragenen Automaten.'); return; }
      error.textContent = 'Dieser Code stimmt nicht.';
    } catch { error.textContent = 'Keine Verbindung. Versuche es noch einmal.'; }
    error.hidden = false; button.disabled = false;
  } },
    h('label', {}, 'Code', h('input', { id: 'code', name: 'code', type: 'text', maxLength: 20, autocomplete: 'off', autocapitalize: 'characters', spellcheck: false })),
    h('p', {}, 'Mit dem Code siehst du die Automaten, die andere eingetragen haben, und kannst selbst welche eintragen oder ändern.'),
    error, button)];
}
const views = { code: codeView, add: addView, price: priceView, info: infoView, settings: settingsView };
let drawn = 'map';
function render() {
  drawPins(); drawPopup(); drawList(); drawStatus();
  // Formulare nicht neu zeichnen, solange jemand darin schreibt.
  if (drawn === view) return;
  drawn = view;
  sheet.hidden = view === 'map'; $('gear').hidden = view !== 'map'; drawFabs(); if (view !== 'add') clearDraft();
  sheet.replaceChildren(...(views[view]?.() ?? []));
}
// Automaten, deren Pins sich überdecken würden, werden zu einer Zahl zusammengefasst.
function groupPins(list) {
  const zoom = map.getZoom(), groups = [];
  if (zoom >= 18) return list.map((m) => [m]);
  for (const m of [...list].sort((a, b) => a.id < b.id ? -1 : 1)) {
    const p = map.project(m, zoom);
    const near = m.id !== selected && groups.find((g) => g.at && Math.abs(g.at.x - p.x) < 38 && Math.abs(g.at.y - p.y) < 42);
    if (near) near.push(m); else { const g = [m]; if (m.id !== selected) g.at = p; groups.push(g); }
  }
  return groups;
}
function drawPins() {
  pins.clearLayers();
  if (view === 'add') return;
  const seen = map.getBounds().pad(0.2);
  for (const g of groupPins(machines().filter((x) => seen.contains(x)).slice(0, 2000)).slice(0, 400)) {
    const m = g[0];
    if (g.length > 1) {
      const area = L.latLngBounds(g);
      L.marker(area.getCenter(), { alt: `${g.length} Automaten, näher heranzoomen`, title: `${g.length} Automaten`, icon: L.divIcon({ className: 'cluster', html: `<b>${g.length}</b>`, iconSize: [46, 46] }) })
        .on('click', () => { listOpen = false; map.setView(area.getCenter(), Math.min(18, Math.max(map.getZoom() + 1, map.getBoundsZoom(area, false, L.point(120, 220)))), { animate: !matchMedia('(prefers-reduced-motion: reduce)').matches }); }).addTo(pins);
      continue;
    }
    L.marker(m, { alt: `${m.name}, ${STATUS[m.status]}${m.fav ? ', Favorit' : ''}`, title: m.name, icon: L.divIcon({ className: 'pin' + (m.works ? '' : ' no'), html: (m.works ? PIN : PIN_NO) + (m.fav ? '<i>★</i>' : ''), iconSize: [40, 48], iconAnchor: [20, 46] }) })
      .on('click', () => open(m.id)).addTo(pins);
  }
}

/* ---------- Aktionen ---------- */
// Punkt in der freien Kartenfläche über oder neben dem Bedienfeld.
function freePoint() {
  const size = map.getSize();
  return size.x >= 760 && !sheet.hidden ? L.point((432 + size.x) / 2, size.y / 2) : L.point(size.x / 2, sheet.hidden ? size.y / 2 : Math.max(150, (size.y - sheet.offsetHeight) / 2 + 40));
}
function moveTo(latlng, zoom = map.getZoom()) {
  const offset = map.getSize().divideBy(2).subtract(freePoint());
  map.setView(map.unproject(map.project(latlng, zoom).add(offset), zoom), zoom, { animate: !matchMedia('(prefers-reduced-motion: reduce)').matches });
}
function open(id) {
  const m = find(id);
  if (!m) return;
  view = 'map'; listOpen = false; render();
  if (map.getZoom() < 14 || !map.getBounds().contains(m)) map.setView(m, Math.max(map.getZoom(), 15), { animate: false });
  nameMachine(osm.get(id) ?? m);
  loadPhoto(id);
  fitPopup();
  popup.setLatLng(m).setContent(cardView(m)).openOn(map);
  select(id);
}
function closeSheet() { view = 'map'; render(); loadMachines(); loadShared(); }
function resetFilters() {
  filters.brand = '';
  for (const b of $('chips').children) { filters[b.dataset.filter] = false; b.setAttribute('aria-pressed', 'false'); }
  render();
}
function saveMarks(next) {
  if (!store.write('af.marks', next)) { toast('Speichern ging nicht. Dein Browser erlaubt hier keinen Speicher.'); return false; }
  marks = next; render(); return true;
}
const onlyLocal = (id) => id.startsWith('own/');
async function setStatus(m, status) {
  if (locked && !onlyLocal(m.id)) { openCode(); return; }
  // Kurz vor die Angabe anderer stellen, auch wenn die Uhr dieses Geräts nachgeht.
  const at = new Date(Math.max(Date.now(), sharedMarks[m.id] ? new Date(sharedMarks[m.id].at).getTime() + 1 : 0)).toISOString();
  const before = sharedMarks[m.id], same = before?.status === status;
  const n = same ? before.n + (before.mine ? 0 : 1) : 1;
  if (!saveMarks({ ...marks, [m.id]: { ok: status === 'ok', status, at, mine: at, n } }) || !DB || onlyLocal(m.id)) return;
  try {
    const saved = await rpc('af_report', { p_id: m.id, p_lat: m.lat, p_lng: m.lng, p_status: status, p_key: deviceKey });
    if (marks[m.id]?.at !== at) return;
    sharedMarks = { ...sharedMarks, [m.id]: { id: m.id, ok: status === 'ok', status, at: saved, mine: saved, n } };
    const next = { ...marks }; delete next[m.id]; saveMarks(next);
    loadShared();
  } catch { toast('Keine Verbindung. Die Änderung gilt nur auf diesem Gerät.'); }
}

/* ---------- Favoriten und Teilen ---------- */
function saveFavs(next) { if (!store.write('af.favs', next)) return false; favs = next; return true; }
function toggleFav(m) {
  const next = { ...favs };
  if (next[m.id]) delete next[m.id];
  else next[m.id] = { id: m.id, lat: m.lat, lng: m.lng, address: m.address || names[m.id] || '', note: m.note, card: m.card, cash: m.cash, brands: m.brands, price: m.price };
  if (!saveFavs(next)) { toast('Speichern ging nicht. Dein Browser erlaubt hier keinen Speicher.'); return; }
  render();
}
// Gelöschte Automaten verschwinden auch aus den Favoriten.
function tidyFavs(mine, area, source) {
  const next = Object.fromEntries(Object.entries(favs).filter(([id, m]) => !mine(id) || !area.contains([m.lat, m.lng]) || source.has(id)));
  if (Object.keys(next).length !== Object.keys(favs).length) saveFavs(next);
}
async function shareLink(m) {
  if (onlyLocal(m.id)) { toast('Dieser Automat ist nur auf diesem Gerät. Teile ihn zuerst oben für alle.'); return; }
  const url = `${location.origin}${location.pathname}#m=${m.id}&at=${m.lat.toFixed(5)},${m.lng.toFixed(5)}`;
  const text = m.name === 'Zigarettenautomat' ? m.name : 'Zigarettenautomat, ' + m.name;
  if (navigator.share) { try { await navigator.share({ title: 'Zigarettenautomat', text, url }); return; } catch (e) { if (e.name === 'AbortError') return; } }
  try { await navigator.clipboard.writeText(url); toast('Link kopiert.'); } catch { toast('Teilen geht in diesem Browser nicht.'); }
}
// Automat aus einem geteilten Link: öffnen, sobald seine Daten geladen sind.
let wanted = null;
function checkWanted(source) {
  if (!wanted || (wanted.id.startsWith('db/') ? 'db' : 'osm') !== source || !map.getBounds().contains(wanted.at)) return;
  const { id } = wanted;
  if (source === 'db' && locked) { openCode(); toast('Diesen Automaten siehst du nur mit Einladungscode.'); return; }
  wanted = null;
  if (find(id) && !find(id).removed) setTimeout(() => open(id)); else toast('Diesen Automaten gibt es nicht mehr.');
}

/* ---------- Fotos ---------- */
const photos = new Map();
const photoSrc = (id) => { const p = photos.get(id); return p?.src && p.at === sharedPhotos[id] ? p.src : null; };
async function loadPhoto(id) {
  const at = sharedPhotos[id];
  if (!at || photos.get(id)?.at === at) return;
  photos.set(id, { at });
  try {
    const data = await rpc('af_photo', { p_id: id, p_key: deviceKey });
    if (!data) throw new Error('no photo');
    photos.set(id, { at, src: 'data:image/jpeg;base64,' + data });
  } catch { photos.delete(id); }
  if (selected === id) drawPopup();
}
let photoFor = null;
function pickPhoto(m) {
  if (onlyLocal(m.id)) { toast('Dieser Automat ist nur auf diesem Gerät. Teile ihn zuerst oben für alle.'); return; }
  if (locked) { openCode(); return; }
  photoFor = m; $('photofile').value = ''; $('photofile').click();
}
// Verkleinern spart Platz und entfernt zugleich Aufnahmeort und andere Kameradaten.
async function shrink(file) {
  const url = URL.createObjectURL(file), img = new Image();
  try {
    img.src = url; await img.decode();
    for (const [size, quality] of [[1000, 0.72], [900, 0.6], [720, 0.5], [560, 0.45]]) {
      const k = Math.min(1, size / Math.max(img.naturalWidth, img.naturalHeight)), c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(img.naturalWidth * k)); c.height = Math.max(1, Math.round(img.naturalHeight * k));
      const ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height); ctx.drawImage(img, 0, 0, c.width, c.height);
      const data = c.toDataURL('image/jpeg', quality).split(',')[1];
      if (data.length <= 200000) return data;
    }
    throw new Error('too big');
  } finally { URL.revokeObjectURL(url); }
}
async function addPhoto(m, data) {
  const at = await rpc('af_photo_add', { p_id: m.id, p_lat: m.lat, p_lng: m.lng, p_image: data, p_key: deviceKey });
  if (!at) { loadShared(); return false; }
  sharedRun++; sharedPhotos = { ...sharedPhotos, [m.id]: at }; photos.set(m.id, { at, src: 'data:image/jpeg;base64,' + data }); render();
  return true;
}
async function removePhoto(m) {
  const data = photoSrc(m.id)?.split(',')[1];
  try { await rpc('af_photo_delete', { p_id: m.id, p_key: deviceKey }); } catch { toast('Löschen hat nicht geklappt. Versuche es noch einmal.'); return; }
  sharedRun++; const next = { ...sharedPhotos }; delete next[m.id]; sharedPhotos = next; photos.delete(m.id); render();
  toast('Foto für alle gelöscht.', data && 'Rückgängig', () => addPhoto(m, data).catch(() => toast('Keine Verbindung. Das Foto ist weg.')));
}
$('photofile').addEventListener('change', async () => {
  const file = $('photofile').files[0], m = photoFor;
  if (!file || !m) return;
  toast('Foto wird hochgeladen …');
  let data;
  try { data = await shrink(file); } catch { toast('Dieses Bild kann ich nicht lesen. Nimm ein anderes Foto.'); return; }
  try {
    if (await addPhoto(m, data)) toast('Foto gespeichert, für alle mit Code sichtbar.', 'Rückgängig', () => removePhoto(m));
    else toast('Hier hat gerade schon jemand ein Foto gespeichert.');
  } catch (e) { toast(e.message === 'too many photos' ? 'Gerade sind keine weiteren Fotos möglich.' : 'Das Foto wurde nicht gespeichert. Prüfe die Verbindung und versuche es noch einmal.'); }
});
function showPhoto(m) {
  const box = $('viewer');
  box.replaceChildren(h('img', { src: photoSrc(m.id), alt: 'Foto vom Automaten' }), h('div', {},
    h('button', { type: 'button', className: 'wide gone', onclick: () => { box.close(); removePhoto(m); } }, 'Foto löschen'),
    h('button', { type: 'button', className: 'wide go', onclick: () => box.close() }, 'Schließen')));
  box.showModal();
}
function markGone(m) {
  if (locked && !onlyLocal(m.id)) { openCode(); return; }
  if (!store.write('af.hidden', [...hidden, m.id])) { toast('Speichern ging nicht. Dein Browser erlaubt hier keinen Speicher.'); return; }
  hidden = [...hidden, m.id]; render();
  const report = (gone) => DB && !onlyLocal(m.id) ? rpc('af_gone', { p_id: m.id, p_lat: m.lat, p_lng: m.lng, p_gone: gone, p_key: deviceKey }).then(() => true, () => false) : Promise.resolve(true);
  const sent = report(true);
  toast(DB ? 'Bei dir ausgeblendet. Ab zwei Meldungen verschwindet er für alle.' : 'Automat ausgeblendet.', 'Rückgängig', async () => {
    hidden = hidden.filter((id) => id !== m.id); store.write('af.hidden', hidden); render();
    await sent; await report(false); loadShared();
  });
}
async function removeOwn(id) {
  if (!onlyLocal(id)) {
    const m = { ...shared.get(id), brands: sharedInfos[id]?.brands, price: sharedInfos[id]?.price }, photo = photoSrc(id)?.split(',')[1], star = favs[id];
    try { if (!await rpc('af_delete', { p_id: id, p_key: deviceKey })) throw new Error('not deleted'); } catch { toast('Löschen hat nicht geklappt. Versuche es noch einmal.'); return; }
    sharedRun++; shared.delete(id); if (star) { const rest = { ...favs }; delete rest[id]; saveFavs(rest); } render();
    toast('Eintrag für alle gelöscht.', 'Rückgängig', async () => {
      try {
        const back = await shareMachine(m);
        if (star) saveFavs({ ...favs, [back]: { ...star, id: back } });
        if (photo) await addPhoto({ ...m, id: back }, photo).catch(() => toast('Das Foto konnte nicht wiederhergestellt werden.'));
        render();
      } catch { own = [...own, { ...m, id: 'own/' + Date.now() }]; store.write('af.own', own); render(); toast('Keine Verbindung. Vorerst nur auf diesem Gerät.'); }
    });
    return;
  }
  const gone = own.find((m) => m.id === id), next = own.filter((m) => m.id !== id);
  if (!store.write('af.own', next)) { toast('Löschen ging nicht.'); return; }
  own = next; if (favs[id]) { const rest = { ...favs }; delete rest[id]; saveFavs(rest); } render();
  toast('Eintrag gelöscht.', 'Rückgängig', () => { own = [...own, gone]; store.write('af.own', own); render(); });
}
// Marker für einen neuen Automaten: tippen setzt ihn, ziehen verschiebt ihn.
let draft = null;
function placeDraft(latlng) {
  if (draft) draft.setLatLng(latlng);
  else draft = L.marker(latlng, { draggable: true, zIndexOffset: 1000, alt: 'Neuer Automat, Marker verschiebbar', icon: L.divIcon({ className: 'pin new', html: PIN, iconSize: [46, 55], iconAnchor: [23, 53] }) }).addTo(map);
  if ($('adderror')) $('adderror').hidden = true;
}
function clearDraft() { draft?.remove(); draft = null; }
function startAdd() {
  if (locked) { openCode(); return; }
  map.closePopup(popup); listOpen = false; view = 'add'; render();
  moveTo(origin(), Math.max(map.getZoom(), me ? 16 : 0));
}
function openCode() { map.closePopup(popup); listOpen = false; view = 'code'; render(); }
function openSettings() { map.closePopup(popup); listOpen = false; view = 'settings'; render(); }

/* ---------- Standort ---------- */
let watching = null, wantCenter = false;
function locate(byUser, center = true) {
  if (!navigator.geolocation) { toast('Dein Browser kann den Standort nicht bestimmen. Suche stattdessen einen Ort.'); return; }
  wantCenter = center;
  if (me) { moveTo(me, Math.max(map.getZoom(), 15)); wantCenter = false; return; }
  if (watching != null) navigator.geolocation.clearWatch(watching);
  watching = navigator.geolocation.watchPosition(({ coords }) => {
    const next = L.latLng(coords.latitude, coords.longitude), far = !me || me.distanceTo(next) > 15;
    me = next;
    if (!meMarker) meMarker = L.marker(me, { interactive: false, keyboard: false, icon: L.divIcon({ className: 'me', iconSize: [26, 26] }) }).addTo(map);
    meMarker.setLatLng(me);
    if (wantCenter) { wantCenter = false; if (view === 'map') moveTo(me, 15); }
    if (far) { render(); nameNearest(); }
  }, (err) => {
    if (me) return;
    watching = null;
    if (byUser) toast(err.code === 1 ? 'Standort ist gesperrt. Erlaube ihn in den Browser-Einstellungen oder suche einen Ort.' : 'Standort nicht gefunden. Versuche es noch einmal oder suche einen Ort.');
  }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 10000 });
}

/* ---------- Bedienung ---------- */
$('locate').addEventListener('click', () => locate(true));
$('add').addEventListener('click', startAdd);
$('gear').addEventListener('click', openSettings);
$('info').addEventListener('click', () => { listOpen = false; view = 'info'; render(); });
$('listbtn').addEventListener('click', () => { map.closePopup(popup); listOpen = !listOpen; render(); });
$('chips').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  const k = b.dataset.filter; filters[k] = !filters[k]; b.setAttribute('aria-pressed', String(filters[k])); render(); nameNearest();
});
$('brand').addEventListener('change', (e) => { filters.brand = e.target.value; render(); nameNearest(); });
$('search').addEventListener('submit', async (e) => {
  e.preventDefault();
  const q = $('q').value.trim(); if (!q) return;
  $('q').blur();
  try {
    const [hit] = await nominatim('/search', { q, limit: 1, countrycodes: 'de,at,ch' });
    if (!hit) { toast('Diesen Ort habe ich nicht gefunden.'); return; }
    wantCenter = false; listOpen = false; render(); moveTo(L.latLng(+hit.lat, +hit.lon), 15);
  } catch { toast('Die Suche hat gerade keine Verbindung.'); }
});
let moveTimer;
map.on('moveend', () => {
  if (view === 'add') return;
  clearTimeout(moveTimer); moveTimer = setTimeout(() => { loadMachines(); loadShared(); }, 500);
});
map.on('click', (e) => { if (view === 'add') placeDraft(e.latlng); else if (selected != null) map.closePopup(popup); else if (listOpen) { listOpen = false; render(); } });
addEventListener('online', () => { if (load === 'error') loadMachines(true); loadShared(); });
// Neue Einträge anderer kommen auch ohne Verschieben der Karte an.
setInterval(() => { if (!document.hidden && view === 'map') loadShared(); }, 60000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) loadShared(); });
// Neue Version holen: Vom Startbildschirm geöffnet bleibt die App sonst oft tagelang auf dem alten Stand.
const version = document.querySelector('script[src^="app.js"]').getAttribute('src');
let checkedAt = Date.now();
async function checkUpdate() {
  if (document.hidden || Date.now() - checkedAt < 60000) return;
  checkedAt = Date.now();
  try {
    const res = await fetch(location.pathname, { cache: 'no-store' }), next = res.ok && (await res.text()).match(/app\.js\?v=\d+/)?.[0];
    if (!next || next === version || sessionStorage.getItem('af.update') === next) return;
    // Nicht mitten in einer Eingabe neu laden, dann beim nächsten Mal.
    if (view !== 'map' || selected != null || listOpen || sharing || $('viewer').open || $('toast').hasChildNodes()) return;
    sessionStorage.setItem('af.update', next); location.reload();
  } catch { /* offline: später noch einmal */ }
}
setInterval(checkUpdate, 90000);
document.addEventListener('visibilitychange', checkUpdate);
// Links: …/#code=ABCD2345 lädt ein, …/#m=node/1&at=52.1,8.6 zeigt einen Automaten. Beides verschwindet danach aus der Adresszeile.
async function start() {
  const p = new URLSearchParams(location.hash.slice(1)), code = p.get('code'), id = p.get('m'), [lat, lng] = (p.get('at') ?? '').split(',').map(Number);
  if (code || id) history.replaceState(null, '', location.pathname + location.search);
  if (id && /^((node|way|relation)\/\d{1,18}|db\/[0-9a-f-]{36})$/.test(id) && Math.abs(lat) <= 85 && Math.abs(lng) <= 180) {
    wanted = { id, at: L.latLng(lat, lng) }; wantCenter = false; map.closePopup(popup); view = 'map'; listOpen = false; resetFilters();
    map.setView(wanted.at, 17, { animate: false });
    loadMachines();
    if (load === 'ready') checkWanted('osm');
  }
  if (code && DB) {
    try { if (await join(code)) { toast('Willkommen! Du siehst jetzt alle eingetragenen Automaten.'); return; } toast('Der Code im Link stimmt nicht.'); } catch { toast('Der Code konnte nicht geprüft werden. Öffne den Link noch einmal.'); }
  }
  loadShared();
}
addEventListener('hashchange', () => { if (location.hash.length > 1) start(); });
start();
if (!wanted) loadMachines();
locate(false, !wanted);
