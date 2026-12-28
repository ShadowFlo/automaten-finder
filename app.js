'use strict';
// Automaten Finder. Einstellungen stehen hier oben.
const CONFIG = {
  impressum: '[Name, Anschrift und E-Mail eintragen]',
  datenschutzKontakt: '[Verantwortliche Person eintragen]',
  tiles: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
  overpass: ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter'],
  nominatim: 'https://nominatim.openstreetmap.org',
  minZoom: 12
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
const LIST = '<path d="M8 6h12M8 12h12M8 18h12M4 6v.1M4 12v.1M4 18v.1"/>';
const CLOSE = '<path d="M6 6l12 12M18 6L6 18"/>';
const PIN = '<svg viewBox="0 0 40 48" aria-hidden="true"><path class="p" d="M20 46C13 37 3 29 3 19a17 17 0 0 1 34 0c0 10-10 18-17 27Z"/><rect x="11" y="12" width="18" height="13" rx="2"/><path d="M15 16v5M18.5 16v5M22 16v5M25.5 16v5"/></svg>';

/* ---------- Speicher auf diesem Gerät ---------- */
const store = {
  read(key, fallback) { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } },
  write(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; } }
};
let own = store.read('af.own', []);
let marks = store.read('af.marks', {});
const names = store.read('af.names', {});

/* ---------- Zustand ---------- */
const osm = new Map();
const filters = { card: false, cash: false, works: false };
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
      loadedArea = area; load = 'ready'; render(); nameNearest();
      return;
    } catch { if (run !== loadRun) return; }
  }
  load = 'error'; render();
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
  const meters = map.distance(origin(), m), mark = marks[m.id];
  const checked = mark ? day(mark.at) : m.checked ? day(m.checked) : '';
  return { ...m, meters, works: mark ? mark.ok : !m.gone, removed: !!mark?.gone, checked, name: m.address || names[m.id] || 'Zigarettenautomat', dist: distText(meters) };
}
function machines() {
  return [...own, ...osm.values()]
    .filter((m) => (!filters.card || m.card) && (!filters.cash || m.cash))
    .map(describe).filter((m) => !m.removed && (!filters.works || m.works)).sort((a, b) => a.meters - b.meters);
}
function find(id) { const m = own.find((o) => o.id === id) ?? osm.get(id); return m && describe(m); }
const routeUrl = (m) => `https://www.google.com/maps/dir/?api=1&destination=${m.lat},${m.lng}&travelmode=walking`;

/* ---------- Ansichten ---------- */
// Fenster direkt am Automaten, wie in der ersten Version der App.
const popup = L.popup({ minWidth: 264, maxWidth: 264, offset: [0, -38], autoPanPaddingTopLeft: [12, 90], autoPanPaddingBottomRight: [12, 30] });
map.on('popupclose', () => { selected = null; });
function cardView(m) {
  const pay = [m.card && h('span', {}, icon(CARD), 'Kartenzahlung'), m.cash && h('span', {}, icon(CASH), 'Bargeld')].filter(Boolean);
  const button = (cls, path, text, run) => h('button', { type: 'button', className: cls, onclick: run }, icon(path), text);
  // Der Klick endet hier, sonst hält Leaflet ihn nach dem Neuzeichnen für einen Klick auf die Karte und schließt das Fenster.
  return h('div', { className: 'card', onclick: (e) => e.stopPropagation() },
    h('div', { className: 'name' }, h('span', { className: 'tile' }, icon(PLACE)), h('h2', {}, 'Zigarettenautomat')),
    h('p', {}, m.address || names[m.id] || (pending.has(m.id) ? 'Adresse wird gesucht …' : 'Adresse nicht bekannt'), h('small', {}, m.dist + (nearMe() ? ' entfernt' : ' ab Kartenmitte'))),
    m.note && h('p', {}, m.note),
    h('div', { className: 'pay' }, pay.length ? pay : 'Zahlungsart nicht bekannt'),
    h('div', { className: 'state' },
      button('toggle ' + (m.works ? 'ok' : 'no'), m.works ? CHECK : CROSS, m.works ? 'Geht' : 'Geht nicht', () => toggle(m)),
      h('span', { className: 'badge' + (m.checked ? ' yes' : '') }, m.checked ? (m.own ? '' : 'Stand ') + m.checked : 'Nicht verifiziert'),
      m.own && h('button', { type: 'button', className: 'trash', ariaLabel: 'Eintrag löschen', onclick: () => removeOwn(m.id) }, icon(TRASH))),
    h('a', { className: 'wide go', href: routeUrl(m), target: '_blank', rel: 'noopener' }, 'Route starten'),
    button('wide gone', ALERT, 'Gibt es nicht mehr', () => markGone(m)));
}
function drawPopup() {
  if (selected == null) return;
  const m = find(selected);
  if (!m || m.removed) { map.closePopup(popup); return; }
  popup.setContent(cardView(m));
}
function drawList() {
  $('panel').hidden = !listOpen;
  $('listbtn').setAttribute('aria-expanded', String(listOpen));
  $('listbtn').setAttribute('aria-label', listOpen ? 'Liste schließen' : 'Liste öffnen');
  $('listbtn').replaceChildren(icon(listOpen ? CLOSE : LIST));
  if (!listOpen) return;
  const near = machines().filter((m) => m.meters < 5000 || map.getBounds().contains(m)).slice(0, 60);
  $('count').textContent = near.length ? (near.length === 1 ? '1 Automat gefunden' : near.length + ' Automaten gefunden') : load === 'loading' ? 'Wird geladen …' : load === 'error' ? 'Konnte nicht geladen werden' : 'Keine Automaten gefunden';
  const pay = (m) => [m.card && 'Karte', m.cash && 'Bargeld'].filter(Boolean).join(' und ') || 'Zahlungsart nicht bekannt';
  $('list').replaceChildren(...near.map((m) => h('li', {}, h('button', { type: 'button', onclick: () => open(m.id) },
    h('div', { className: 'tile' }, icon(PLACE)), h('span', {}, m.name, h('small', { className: m.works ? '' : 'bad' }, m.works ? pay(m) : 'Geht nicht')), m.dist))));
  if (!near.length && load === 'ready') $('list').replaceChildren(h('li', {}, h('p', {}, Object.values(filters).some(Boolean) ? 'Mit diesen Filtern gibt es hier keinen Automaten.' : 'Suche einen anderen Ort oder trage einen Automaten ein.')));
}
function drawStatus() {
  const line = (text, action, run) => h('p', {}, text, action && h('button', { type: 'button', onclick: run }, action));
  const next = view !== 'map' ? '' : load === 'error' ? line('Automaten nicht geladen.', 'Erneut versuchen', () => loadMachines(true)) : load === 'far' ? line('Zoome näher heran, um Automaten zu sehen.') : load === 'loading' ? line('Automaten werden geladen …') : '';
  $('status').replaceChildren(next);
}
function head(title, sub) {
  return h('div', { className: 'head' }, h('div', {}, h('h2', {}, title), h('p', {}, sub)), h('button', { type: 'button', className: 'x', ariaLabel: 'Schließen', onclick: closeSheet }, icon(CLOSE)));
}
function addView() {
  const error = h('p', { id: 'adderror', className: 'bad', role: 'alert', hidden: true });
  const fail = (text) => { error.textContent = text; error.hidden = false; };
  const box = (name, text, checked) => h('label', { className: 'pick' }, h('input', { type: 'checkbox', name, checked, onchange: () => { error.hidden = true; } }), text);
  return [head('Neuer Automat', 'Tippe auf die Karte, wo der Automat steht.'), h('form', { className: 'sheetform', onsubmit: (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    if (!draft) { fail('Setze zuerst den Marker auf der Karte.'); return; }
    if (!f.has('card') && !f.has('cash')) { fail('Wähle mindestens eine Zahlungsart.'); return; }
    const at = draft.getLatLng();
    const m = { id: 'own/' + Date.now(), own: true, at: new Date().toISOString(), lat: at.lat, lng: at.lng, address: f.get('address').trim(), card: f.has('card'), cash: f.has('cash'), note: f.get('note').trim() };
    if (!store.write('af.own', [...own, m])) { toast('Speichern ging nicht. Dein Browser erlaubt hier keinen Speicher.'); return; }
    own = [...own, m];
    view = 'map'; resetFilters(); open(m.id); toast('Gespeichert auf diesem Gerät.');
  } },
me && h('button', { type: 'button', className: 'wide alt', onclick: () => { placeDraft(me); moveTo(me, Math.max(map.getZoom(), 17)); } }, 'Marker an meinen Standort setzen'),
    h('div', { className: 'two', role: 'group', ariaLabel: 'Zahlung' }, box('card', 'Karte', true), box('cash', 'Bargeld', false)),
    h('label', {}, 'Adresse (nur wenn du sie weißt)', h('input', { id: 'address', name: 'address', type: 'text', maxLength: 120, autocomplete: 'off', placeholder: 'Straße und Hausnummer' })),
    h('label', {}, 'Hinweis (freiwillig)', h('input', { name: 'note', type: 'text', maxLength: 200, autocomplete: 'off', placeholder: 'z. B. neben dem Kiosk' })),
    error, h('button', { type: 'submit', className: 'wide go' }, 'Speichern'))];
}
function infoView() {
  return [head('Automaten Finder', 'Ab 18 Jahren. Bankkarte oder Ausweis für die Altersprüfung mitnehmen.'), h('dl', {}, [
    ['Impressum', CONFIG.impressum],
    ['Datenschutz', `Verantwortlich: ${CONFIG.datenschutzKontakt}. Dein Standort wird im Browser verarbeitet. Kartenausschnitt, Suchbegriffe und abgefragte Orte gehen an OpenStreetMap-Dienste (Kartenbilder, Overpass, Nominatim). „Route“ öffnet Google Maps. Eigene Einträge und Meldungen bleiben auf diesem Gerät.`],
    ['Daten', '© OpenStreetMap-Mitwirkende, Lizenz ODbL']].flatMap(([k, v]) => [h('dt', {}, k), h('dd', {}, v)]))];
}
const views = { add: addView, info: infoView };
let drawn = 'map';
function render() {
  drawPins(); drawPopup(); drawList(); drawStatus();
  // Formulare nicht neu zeichnen, solange jemand darin schreibt.
  if (drawn === view) return;
  drawn = view;
  sheet.hidden = view === 'map'; $('fabs').hidden = view !== 'map'; if (view !== 'add') clearDraft();
  sheet.replaceChildren(...(views[view]?.() ?? []));
}
function drawPins() {
  pins.clearLayers();
  if (view === 'add') return;
  const seen = map.getBounds().pad(0.2);
  for (const m of machines().filter((x) => seen.contains(x)).slice(0, 300)) {
    L.marker(m, { alt: `${m.name}, ${m.works ? 'geht' : 'geht nicht'}`, title: m.name, icon: L.divIcon({ className: 'pin' + (m.works ? '' : ' no'), html: PIN, iconSize: [40, 48], iconAnchor: [20, 46] }) })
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
  popup.setLatLng(m).setContent(cardView(m)).openOn(map);
  selected = id;
}
function closeSheet() { view = 'map'; render(); loadMachines(); }
function resetFilters() {
  for (const b of $('chips').children) { filters[b.dataset.filter] = false; b.setAttribute('aria-pressed', 'false'); }
  render();
}
function saveMarks(next) {
  if (!store.write('af.marks', next)) { toast('Speichern ging nicht. Dein Browser erlaubt hier keinen Speicher.'); return false; }
  marks = next; render(); return true;
}
function toggle(m) { saveMarks({ ...marks, [m.id]: { ok: !m.works, at: new Date().toISOString() } }); }
function markGone(m) {
  const before = marks[m.id];
  if (!saveMarks({ ...marks, [m.id]: { ok: false, gone: true, at: new Date().toISOString() } })) return;
  toast('Automat ausgeblendet.', 'Rückgängig', () => {
    const next = { ...marks }; if (before) next[m.id] = before; else delete next[m.id];
    saveMarks(next);
  });
}
function removeOwn(id) {
  const gone = own.find((m) => m.id === id), next = own.filter((m) => m.id !== id);
  if (!store.write('af.own', next)) { toast('Löschen ging nicht.'); return; }
  own = next; render();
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
  map.closePopup(popup); listOpen = false; view = 'add'; render();
  moveTo(origin(), Math.max(map.getZoom(), me ? 16 : 0));
}

/* ---------- Standort ---------- */
let watching = null, wantCenter = false;
function locate(byUser) {
  if (!navigator.geolocation) { toast('Dein Browser kann den Standort nicht bestimmen. Suche stattdessen einen Ort.'); return; }
  wantCenter = true;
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
$('info').addEventListener('click', () => { listOpen = false; view = 'info'; render(); });
$('listbtn').addEventListener('click', () => { map.closePopup(popup); listOpen = !listOpen; render(); });
$('chips').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  const k = b.dataset.filter; filters[k] = !filters[k]; b.setAttribute('aria-pressed', String(filters[k])); render(); nameNearest();
});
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
  clearTimeout(moveTimer); moveTimer = setTimeout(() => loadMachines(), 500);
});
map.on('click', (e) => { if (view === 'add') placeDraft(e.latlng); else if (selected != null) map.closePopup(popup); else if (listOpen) { listOpen = false; render(); } });
addEventListener('online', () => { if (load === 'error') loadMachines(true); });
loadMachines();
locate(false);
