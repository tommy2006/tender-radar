// Tender Radar, an explainable 3D forecaster of public tenders. Written fresh for this project (three.js r160).
// Encoding: colour AND shape = why we expect the tender (6 signal families, palette validated for colour-blindness);
// height = probability. Every forecast explains itself and links to the public notices behind it.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { CSS2DRenderer, CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { feature } from 'topojson-client';

const $ = id => document.getElementById(id);
const D = await (await fetch('data/radar.json')).json();
const S = D.stats || {};
const HZ = D.horizon_days, ASOF = new Date(D.asof);
const REDUCED = matchMedia('(prefers-reduced-motion: reduce)').matches;
const dayDiff = (a, b) => Math.round((new Date(a) - new Date(b)) / 864e5);
const fmtD = s => new Date(s).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const pct = x => x == null || isNaN(x) ? 'n/a' : `${Math.round(x * 100)}%`;
const eur = v => v == null ? 'unknown' : v >= 1e6 ? `€${(v / 1e6).toFixed(1)} million` : `€${Math.round(v / 1e3)}k`;
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const cleanTitle = t => String(t || '').replace(/^.*? – .*? – /, '');

// ---------- signal families: fixed order, fixed colour, fixed shape ----------
const FAM = [
  { key: 'Announced in advance', c: '#2a78d6', svg: 'sq', rules: ['pin_cfc', 'pin_rtl', 'pin_only'], geo: () => new THREE.CylinderGeometry(.13, .13, 1, 4, 1).rotateY(Math.PI / 4),
    d: 'The buyer published an advance notice saying the purchase is coming.' },
  { key: 'Cancelled, will relaunch', c: '#eb6834', svg: 'tri', rules: ['cancel'], geo: () => new THREE.ConeGeometry(.18, 1, 16),
    d: 'A tender was cancelled. Buyers usually relaunch the same purchase within weeks.' },
  { key: 'Contract is ending', c: '#1baf7a', svg: 'circ', rules: ['clock', 'clock_fw', 'clock_renew'], geo: () => new THREE.CylinderGeometry(.12, .12, 1, 24),
    d: 'A contract the buyer signed is about to expire, so it has to be tendered again.' },
  { key: 'Buys on a cycle', c: '#eda100', svg: 'hex', rules: ['anniv1', 'anniv2', 'anniv3', 'anniv4'], geo: () => new THREE.CylinderGeometry(.13, .13, 1, 6),
    d: 'The buyer tendered the same category one or two years ago. Many purchases repeat on a fixed cycle (three and four-year cycles were tested and dropped).' },
  { key: "Buyer's own rhythm", c: '#e87ba4', svg: 'tri2', rules: ['rec_due'], geo: () => new THREE.CylinderGeometry(.16, .16, 1, 3),
    d: 'The buyer tenders this regularly. At its usual interval, the next one is due now.' },
  { key: 'Won a research grant', c: '#008300', svg: 'pent', rules: ['grant'], geo: () => new THREE.CylinderGeometry(.14, .14, 1, 5),
    d: 'Tested and rejected: 68,353 EU research grants (CORDIS) matched to tender buyers, but no tender category follows them more than chance on six years of TED.' },
  { key: 'Follows another purchase', c: '#6250d6', svg: 'dia', rules: ['angle'], geo: () => new THREE.OctahedronGeometry(.16).scale(1, 3, 1),
    d: 'Tested and rejected: the miner checked 49,601 "A then B" category pairs on six years of TED, and none beat chance after false-discovery control.' },
];
const CPV2 = { '03': 'Agriculture', '09': 'Fuels and energy', '15': 'Food', '18': 'Clothing', '22': 'Printed matter', '24': 'Chemicals', '30': 'Computers and office equipment',
  '31': 'Electrical equipment', '32': 'Telecom and AV', '33': 'Medical equipment', '34': 'Vehicles', '35': 'Security equipment', '37': 'Sports and music', '38': 'Lab instruments',
  '39': 'Furniture', '42': 'Industrial machinery', '43': 'Construction machinery', '44': 'Construction materials', '45': 'Construction works', '48': 'Software',
  '50': 'Repair and maintenance', '51': 'Installation', '55': 'Catering', '60': 'Transport', '64': 'Post and telecom', '65': 'Utilities', '66': 'Finance and insurance',
  '70': 'Real estate', '71': 'Architecture and engineering', '72': 'IT services', '73': 'Research and development', '75': 'Administration', '77': 'Landscaping',
  '79': 'Business services', '80': 'Education', '85': 'Health and social', '90': 'Waste and cleaning', '92': 'Culture', '98': 'Other services' };
const famOf = k => Math.max(0, FAM.findIndex(f => f.key === k));
const RULE = { pin_cfc: 'Advance notice used as the call', pin_rtl: 'Advance notice to shorten deadlines', pin_only: 'Advance information notice',
  cancel: 'Cancelled, will relaunch', clock: 'Contract expiry clock', clock_fw: 'Framework expiry clock', anniv1: 'One-year cycle', anniv2: 'Two-year cycle',
  anniv3: 'Three-year cycle', anniv4: 'Four-year cycle', rec_due: "Buyer's own rhythm", angle: 'Mined "A then B" pattern', recent_call: 'Just tendered it (holds back)',
  active_fw: 'Framework still running (holds back)', n_c3_3y: 'Buys this often', buyer_act: 'Active buyer', wave: 'Topic is trending', eu_funds: 'EU-funded buyer',
  modif: 'Recent contract change', veat: 'Recent direct award', grant: 'Won an EU research grant', clock_renew: 'Expiry clock with renewals', pin_fresh: 'Fresh advance notice' };
const KIND = { pin_cfc: 'advance notice', pin_rtl: 'advance notice', pin_only: 'advance notice', cancel: 'cancellation', award: 'contract award', call: 'call for tenders',
  veat: 'direct award', modif: 'contract change', grant: 'EU research grant' };
const shapeSVG = (k, c, s = 14) => {
  const h = s / 2, p = { sq: `<rect x="2" y="2" width="${s - 4}" height="${s - 4}"/>`, tri: `<polygon points="${h},1 ${s - 1},${s - 1} 1,${s - 1}"/>`,
    circ: `<circle cx="${h}" cy="${h}" r="${h - 1.5}"/>`, hex: `<polygon points="${h},1 ${s - 1},${s * .28} ${s - 1},${s * .72} ${h},${s - 1} 1,${s * .72} 1,${s * .28}"/>`,
    tri2: `<polygon points="1,1 ${s - 1},1 ${h},${s - 1}"/>`, pent: `<polygon points="${h},1 ${s - 1},${s * .4} ${s * .8},${s - 1} ${s * .2},${s - 1} 1,${s * .4}"/>`, dia: `<polygon points="${h},0 ${s},${h} ${h},${s} 0,${h}"/>` }[k];
  return `<svg width="${s}" height="${s}" viewBox="0 0 ${s} ${s}" style="flex:none" aria-hidden="true"><g fill="${c}">${p}</g></svg>`;
};

// ---------- the survey table ----------
const canvas = $('c');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
const labels = new CSS2DRenderer(); labels.domElement.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:3';
document.body.appendChild(labels.domElement);
const scene = new THREE.Scene(); scene.background = new THREE.Color(0xe8edf2); scene.fog = new THREE.Fog(0xe8edf2, 80, 170);
const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 600);
const controls = new OrbitControls(camera, canvas); controls.enableDamping = true; controls.maxPolarAngle = 1.3; controls.minDistance = 4; controls.maxDistance = 120;
scene.add(new THREE.HemisphereLight(0xffffff, 0x9fb0c4, 1.6));
const sun = new THREE.DirectionalLight(0xffffff, 1.3); sun.position.set(-30, 60, 25); scene.add(sun);
function resize() {
  const w = innerWidth, h = innerHeight; renderer.setSize(w, h); labels.setSize(w, h); camera.aspect = w / h;
  const rail = innerWidth > 900 ? 410 : 0; camera.setViewOffset(w + rail, h, 0, 0, w, h); camera.updateProjectionMatrix();
}
addEventListener('resize', resize); resize();
const LON0 = 13, LAT0 = 52, COSL = Math.cos(LAT0 * Math.PI / 180);
const proj = (lat, lon) => new THREE.Vector3((lon - LON0) * COSL, 0, -(lat - LAT0));
const HOME = { pos: [0, 40, 30], tgt: [0, 0, 1] };
camera.position.set(...HOME.pos); controls.target.set(...HOME.tgt);
const ISO = { '040': 'AT', '056': 'BE', '100': 'BG', '191': 'HR', '196': 'CY', '203': 'CZ', '208': 'DK', '233': 'EE', '246': 'FI', '250': 'FR', '276': 'DE', '300': 'EL',
  '348': 'HU', '372': 'IE', '380': 'IT', '428': 'LV', '440': 'LT', '442': 'LU', '470': 'MT', '528': 'NL', '616': 'PL', '620': 'PT', '642': 'RO', '703': 'SK', '705': 'SI',
  '724': 'ES', '752': 'SE', '578': 'NO', '352': 'IS', '438': 'LI', '756': 'CH', '826': 'GB', '807': 'MK', '688': 'RS', '499': 'ME', '008': 'AL', '070': 'BA', '498': 'MD', '804': 'UA' };
const LAND = new THREE.Color(0xfbfcfd);
const countryMats = {};
try {
  const topo = await (await fetch('https://cdn.jsdelivr.net/npm/world-atlas@2.0.2/countries-50m.json')).json();
  const edge = new THREE.LineBasicMaterial({ color: 0x9fb0c4 });
  for (const f of feature(topo, topo.objects.countries).features) {
    const iso = ISO[String(f.id).padStart(3, '0')] || null;
    const mat = new THREE.MeshStandardMaterial({ color: LAND.clone(), roughness: 1 });
    const polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.type === 'MultiPolygon' ? f.geometry.coordinates : [];
    for (const poly of polys) {
      const ring = poly[0].filter(([lo]) => lo > -40 && lo < 70);
      if (ring.length < 4 || !ring.some(([lo, la]) => lo > -32 && lo < 52 && la > 30 && la < 73)) continue;
      const v2 = ([lo, la]) => { const v = proj(la, lo); return new THREE.Vector2(v.x, -v.z); };
      const sh = new THREE.Shape(ring.map(v2)); for (const hole of poly.slice(1)) { const h2 = hole.filter(([lo]) => lo > -40 && lo < 70); if (h2.length > 3) sh.holes.push(new THREE.Path(h2.map(v2))); }
      const g = new THREE.ExtrudeGeometry(sh, { depth: .3, bevelEnabled: false }); g.rotateX(-Math.PI / 2);
      scene.add(new THREE.Mesh(g, mat));
      scene.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(ring.map(([lo, la]) => proj(la, lo).setY(.31))), edge));
    }
    if (iso) countryMats[iso] = mat;
  }
} catch (e) { console.warn('country shapes unavailable', e); }
const sea = new THREE.Mesh(new THREE.PlaneGeometry(500, 500), new THREE.MeshStandardMaterial({ color: 0xd9e3ec, roughness: 1 })); sea.rotation.x = -Math.PI / 2; scene.add(sea);

// ---------- columns: one instanced mesh per family, for any list of items ----------
const M4 = new THREE.Matrix4(), Q = new THREE.Quaternion(), SC = new THREE.Vector3(), tmp = new THREE.Color();
const PAPER = new THREE.Color(0xf4f7fa), GREY = new THREE.Color(0xc3ccd6);
function buildSet(items) {
  items.forEach((it, i) => { it.id = i; it.fi = famOf(it.family); it.v = proj(it.lat, it.lon).setY(.31); });
  const meshes = FAM.map((f, fi) => {
    const idx = items.filter(it => it.fi === fi).map(it => it.id);
    const geo = f.geo(); geo.computeBoundingBox(); geo.translate(0, -geo.boundingBox.min.y, 0);
    const m = new THREE.InstancedMesh(geo, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: .45 }), Math.max(1, idx.length));
    m.count = idx.length; m.userData = { idx, items };
    idx.forEach((id, k) => { items[id].mesh = m; items[id].k = k; m.setColorAt(k, new THREE.Color(f.c)); });
    scene.add(m); return m;
  });
  return { items, meshes, dispose() { meshes.forEach(m => { scene.remove(m); m.geometry.dispose(); m.material.dispose(); }); } };
}
const LIVE = buildSet(D.predictions);
LIVE.items.forEach(p => { p.dd = dayDiff(p.date, ASOF); });
let REP = null, repI = 0;
const ringGeo = new THREE.TorusGeometry(.32, .06, 8, 24).rotateX(Math.PI / 2);
let rings = null;

// ---------- simulated companies + aggregator ----------
const coGroup = new THREE.Group(); scene.add(coGroup);
function addPillar(co, color = 0x6b7c90) {
  co.v = proj(co.lat, co.lon);
  const m = new THREE.Mesh(new THREE.CylinderGeometry(.2, .2, .6, 6), new THREE.MeshStandardMaterial({ color, roughness: .4 }));
  m.position.set(co.v.x, .61, co.v.z); m.userData.co = co; coGroup.add(m); co.mesh = m;
  const el = document.createElement('div'); el.className = 'lbl'; el.textContent = co.name; co.el = el;
  const l = new CSS2DObject(el); l.position.set(0, .85, 0); m.add(l); co.lab = l;
}
for (const co of D.companies) { addPillar(co); $('company').insertAdjacentHTML('beforeend', `<option value="${co.id}">${esc(co.name)} (${co.hq}, ${co.size})</option>`); }
const AGG = new THREE.Vector3(0, 9, -2);
const agg = new THREE.Mesh(new THREE.IcosahedronGeometry(.8, 2), new THREE.MeshStandardMaterial({ color: 0x1f4fbf, roughness: .3 }));
agg.position.copy(AGG); agg.visible = false; scene.add(agg);
const aggLabel = (() => { const el = document.createElement('div'); el.className = 'lbl agg'; el.textContent = 'Aggregator: sees only the sum of masked weights';
  const l = new CSS2DObject(el); l.position.set(0, 1.3, 0); l.visible = false; agg.add(l); return l; })();
const arcs = new THREE.Group(); scene.add(arcs);
const pulses = new THREE.Group(); scene.add(pulses);

// ---------- state ----------
const st = { mode: 'story', tday: HZ, fams: new Set(FAM.map((_, i) => i)), company: null, focus: null, query: '', playing: false, fed: false, showCo: false, rise: REDUCED ? 1 : 0 };
const recMap = () => st.company ? new Map(st.company.recs.map(r => [r.pred, r])) : null;
const matchQ = it => !st.query || `${it.buyer} ${it.category} ${it.country} ${it.nuts || ''}`.toLowerCase().includes(st.query);
function layout() {
  const live = st.mode !== 'replay';
  LIVE.meshes.forEach(m => m.visible = live); if (REP) REP.meshes.forEach(m => m.visible = !live); if (rings) rings.visible = !live;
  let shown = 0;
  if (live) {
    const rs = recMap();
    for (const p of LIVE.items) {
      const on = st.fams.has(p.fi) && p.dd <= st.tday && matchQ(p), mine = !rs || rs.has(p.id), hi = st.focus === p.id;
      const grow = Math.min(1, Math.max(0, (st.rise * (HZ + 20) - p.dd) / 12));
      const h = on ? (0.35 + p.p * 4.5) * (hi ? 1.3 : 1) * grow + 1e-4 : 1e-4, w = on ? (hi ? 1.8 : rs && mine ? 1.4 : 1) : 1e-4;
      M4.compose(p.v, Q, SC.set(w, h, w)); p.mesh.setMatrixAt(p.k, M4);
      tmp.set(FAM[p.fi].c); if (!mine) tmp.lerp(PAPER, .8); p.mesh.setColorAt(p.k, tmp);
      if (on && mine) shown++;
    }
    LIVE.meshes.forEach(m => { m.instanceMatrix.needsUpdate = true; m.instanceColor && (m.instanceColor.needsUpdate = true); });
  } else if (REP) {
    let r = 0;
    for (const it of REP.items) {
      const on = st.fams.has(it.fi) && matchQ(it), came = it.hit && it.day <= st.tday, over = st.tday >= HZ;
      M4.compose(it.v, Q, SC.set(on ? 1 : 1e-4, on ? 0.35 + it.p * 4.5 : 1e-4, on ? 1 : 1e-4)); it.mesh.setMatrixAt(it.k, M4);
      tmp.set(FAM[it.fi].c); if (!came) tmp.lerp(over ? GREY : PAPER, over ? .85 : .55); it.mesh.setColorAt(it.k, tmp);
      if (it.hit) { M4.compose(it.v.clone().setY(.34), Q, SC.setScalar(on && came ? 1 : 1e-4)); rings.setMatrixAt(r++, M4); }
      if (on) shown++;
    }
    REP.meshes.forEach(m => { m.instanceMatrix.needsUpdate = true; m.instanceColor && (m.instanceColor.needsUpdate = true); }); rings.instanceMatrix.needsUpdate = true;
  }
  for (const co of coGroup.children.map(m => m.userData.co)) {
    const sel = st.company === co; co.lab.visible = live && (st.showCo || sel); co.mesh.visible = live;
    co.el.classList.toggle('dim', !!st.company && !sel); co.mesh.material.color.set(sel ? 0x1f4fbf : co.built ? 0x1f4fbf : 0x6b7c90);
  }
  drawArcs(); drawHist(); return shown;
}
function drawArcs() {
  arcs.clear(); if (!st.company || st.mode === 'replay') return;
  const a = st.company.v.clone().setY(1.0);
  for (const r of st.company.recs.slice(0, 150)) {
    const p = LIVE.items[r.pred]; if (!st.fams.has(p.fi) || p.dd > st.tday) continue;
    const b = p.v.clone().setY(.35 + p.p * 4.5), mid = a.clone().add(b).multiplyScalar(.5); mid.y += a.distanceTo(b) * .3 + .8;
    arcs.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(new THREE.QuadraticBezierCurve3(a, mid, b).getPoints(40)),
      new THREE.LineBasicMaterial({ color: FAM[p.fi].c, transparent: true, opacity: .3 + r.rating * .7 })));
  }
}

// ---------- timeline: forecasts (or real outcomes in replay) per week ----------
const slider = $('slider'); slider.max = HZ; slider.value = HZ;
function drawHist() {
  const svg = $('hist'), W = svg.clientWidth || 600, H = 30, weeks = Math.ceil(HZ / 7), cnt = new Array(weeks).fill(0);
  if (st.mode === 'replay' && REP) { for (const it of REP.items) if (it.hit && st.fams.has(it.fi)) cnt[Math.min(weeks - 1, Math.floor(it.day / 7))]++; }
  else { const rs = recMap(); for (const p of LIVE.items) if (st.fams.has(p.fi) && (!rs || rs.has(p.id)) && p.dd >= 0 && p.dd <= HZ) cnt[Math.min(weeks - 1, Math.floor(p.dd / 7))]++; }
  const mx = Math.max(1, ...cnt), bw = W / weeks, col = st.mode === 'replay' ? '#0a7a0a' : '#1f4fbf';
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.innerHTML = cnt.map((c, i) => { const h = c ? Math.max(2, c / mx * (H - 3)) : 0;
    return `<rect x="${i * bw + 1}" y="${H - h}" width="${Math.max(1, bw - 2)}" height="${h}" rx="2" fill="${i * 7 <= st.tday ? col : '#d3dce6'}"><title>Week ${i + 1}: ${c} ${st.mode === 'replay' ? 'tenders that came true' : 'forecast tenders'}</title></rect>`; }).join('');
}
function tl() {
  const base = st.mode === 'replay' && REP ? new Date(D.replay[repI].t) : ASOF;
  $('tlabel').textContent = `${Math.round(st.tday)} days after ${fmtD(base)}`;
}
slider.oninput = e => { st.tday = +e.target.value; tl(); layout(); if (st.mode === 'replay') renderReplay(false); };
$('play').onclick = () => { st.playing = !st.playing; $('play').textContent = st.playing ? 'Pause' : 'Play'; if (st.playing && st.tday >= HZ) st.tday = 0; };

// ---------- legend (also a filter) ----------
function drawLegend() {
  const items = st.mode === 'replay' && REP ? REP.items : LIVE.items, n = FAM.map((_, i) => items.filter(p => p.fi === i).length);
  $('legend').innerHTML = `<div style="font-weight:600;margin-bottom:4px">Why we expect the tender</div>` +
    FAM.map((f, i) => `<div class="chip ${st.fams.has(i) ? '' : 'off'}" data-i="${i}" role="checkbox" aria-checked="${st.fams.has(i)}" tabindex="0">${shapeSVG(f.svg, f.c)}<span>${f.key}</span><span style="margin-left:auto;color:var(--ink-3)">${n[i]}</span></div>`).join('') +
    `<div class="hint">${st.mode === 'replay' ? 'Green ring: the tender was really published.' : 'Taller means more likely. Click a column to see why.'}</div>`;
  $('legend').querySelectorAll('.chip').forEach(el => { const t = () => { const i = +el.dataset.i; st.fams.has(i) ? st.fams.delete(i) : st.fams.add(i); drawLegend(); layout(); if (st.mode === 'explore') renderExplore(); };
    el.onclick = t; el.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); t(); } }; });
}

// ---------- plain-language reasons ----------
function because(p) {
  const s = p.signals || [], last = s[s.length - 1], r = p.rule, cat = esc(p.category.toLowerCase());
  const q = x => x && x.title ? `, titled "${esc(cleanTitle(x.title).slice(0, 110))}"` : '';
  if (!last) return `${RULE[r] || r}.`;
  if (r.startsWith('pin')) return `On <b>${fmtD(last.date)}</b> they published an advance notice${q(last)}. Advance notices are usually followed by the real call for tenders.`;
  if (r === 'cancel') return `On <b>${fmtD(last.date)}</b> they cancelled a ${cat} tender${q(last)}. Cancelled tenders are usually relaunched.`;
  if (r.startsWith('clock')) return `A contract they awarded${last.end ? ` ends on <b>${fmtD(last.end)}</b>` : ' is ending'}${q(last)}. In ${p.country} the new call usually comes about ${Math.round((S.gap || {})[p.country] || (S.gap || {})._global || 100)} days before the next contract starts.`;
  if (r.startsWith('anniv')) { const k = +r.slice(-1); return `They tendered ${cat} on <b>${fmtD(last.date)}</b>, ${k === 1 ? 'one year' : k + ' years'} ago${q(last)}. Purchases like this often repeat on that cycle.`; }
  if (r === 'rec_due') return `They buy ${cat} regularly, most recently on <b>${fmtD(last.date)}</b>${q(last)}. At their usual interval, the next one is due now.`;
  if (r === 'grant') return `On <b>${fmtD(last.date)}</b> they signed an EU research grant${q(last)}. Buyers who win grants like this often tender ${cat} within a year.`;
  if (r === 'angle') return `On <b>${fmtD(last.date)}</b> they tendered something that usually comes before ${cat}${q(last)}.`;
  return `${RULE[r] || r}.`;
}
function miniTimeline(p) {
  const evs = (p.signals || []).map(s => ({ d: dayDiff(s.date, ASOF), lab: KIND[s.kind] || s.kind }));
  const lo = Math.min(-60, ...evs.map(e => e.d)), hi = HZ, W = 370, x = d => 12 + (d - lo) / (hi - lo) * (W - 24), cb = dayDiff(p.contact_by, ASOF), pd = p.dd, col = FAM[p.fi].c;
  return `<svg width="100%" viewBox="0 0 ${W} 76" role="img" aria-label="Timeline: signal, today, contact date and expected call">
    <line x1="12" x2="${W - 12}" y1="38" y2="38" stroke="#d3dce6" stroke-width="2"/>
    <rect x="${x(Math.max(0, pd - 21))}" y="31" width="${Math.max(6, x(Math.min(hi, pd + 21)) - x(Math.max(0, pd - 21)))}" height="14" rx="4" fill="${col}" opacity=".3"/>
    ${evs.map(e => `<circle cx="${x(e.d)}" cy="38" r="5" fill="${col}" stroke="#fff" stroke-width="2"><title>${e.lab}</title></circle>`).join('')}
    <line x1="${x(0)}" x2="${x(0)}" y1="24" y2="52" stroke="#13233a" stroke-width="2"/>
    <text x="${x(0)}" y="17" text-anchor="${cb <= 3 ? 'end' : 'middle'}" style="fill:${cb <= 3 ? '#a86a00' : '#13233a'}">${cb <= 3 ? 'today, contact now' : 'today'}</text>
    ${cb > 3 ? `<line x1="${x(cb)}" x2="${x(cb)}" y1="27" y2="49" stroke="#a86a00" stroke-width="2" stroke-dasharray="3 2"/><text x="${x(cb)}" y="68" text-anchor="middle" style="fill:#a86a00">contact by</text>` : ''}
    <text x="${Math.max(x(pd), x(0) + 52)}" y="${cb <= 3 ? 68 : 17}" text-anchor="middle">expected call</text>
    ${evs.length ? `<text x="${x(evs[0].d)}" y="68" text-anchor="middle">signal${evs.length > 1 ? 's' : ''}</text>` : ''}</svg>`;
}
function contribBars(p) {
  const e = Object.entries(p.why || {}); if (!e.length) return '';
  const mx = Math.max(...e.map(([, v]) => Math.abs(v)), .01);
  return `<div class="bars">${e.map(([k, v]) => `<div class="b"><span>${RULE[k] || k}</span><span class="track"><span class="fill" style="width:${Math.abs(v) / mx * 100}%;background:${v < 0 ? 'var(--critical)' : 'var(--blue)'}"></span></span><span class="val">${v > 0 ? '+' : ''}${v.toFixed(2)}</span></div>`).join('')}</div>
    <p class="note">The score is a plain sum of these rule weights (log-odds), turned into a probability. Nothing else goes in.</p>`;
}
function drawer(title, body) {
  $('drawer').innerHTML = `<header><h2>${title}</h2><button class="close" aria-label="Close">✕</button></header>${body}`;
  $('drawer').classList.add('open'); $('drawer').querySelector('.close').onclick = closeDrawer;
}
function closeDrawer() { $('drawer').classList.remove('open'); st.focus = null; layout(); }
function showTender(id, fly = true) {
  const p = LIVE.items[id]; st.focus = id; layout();
  if (fly) flyTo([p.v.x + 3, 9, p.v.z + 9], [p.v.x, 0, p.v.z]);
  const who = D.companies.concat(st.built ? [st.built] : []).map(c => ({ c, r: c.recs.find(r => r.pred === id) })).filter(x => x.r);
  drawer(esc(p.buyer), `<div class="note">${shapeSVG(FAM[p.fi].svg, FAM[p.fi].c, 11)} ${p.family}, ${p.country}${p.nuts ? `, region ${p.nuts}` : ''}${p.exact ? '' : ' (position approximate)'}</div>
    <p class="sentence">Likely to publish a <b>${esc(p.category.toLowerCase())}</b> tender around <b>${fmtD(p.date)}</b>.</p>
    <div class="score"><div><div class="v">${pct(p.p)}</div><div class="l">chance within ${HZ} days</div></div>
      <div><div class="v" style="font-size:20px;color:var(--warning)">${fmtD(p.contact_by)}</div><div class="l">talk to the buyer before this date</div></div></div>
    ${miniTimeline(p)}
    <h3>Why we think so</h3><div class="why">${because(p)}</div>
    ${(p.signals || []).filter(s => s.url).slice(-3).map(s => `<div class="ev"><i style="background:${FAM[p.fi].c}"></i><span>${fmtD(s.date)}</span><span>${KIND[s.kind] || s.kind}</span><a href="${s.url}" target="_blank" rel="noopener">${s.nid}</a></div>`).join('')}
    <p><button class="btn primary" id="pack">Prepare the pre-market contact</button></p>
    <h3>How the score adds up</h3>${contribBars(p)}
    <h3>Is it worth it?</h3><dl class="fields"><dt>Typical contract value</dt><dd>${eur(p.value)}</dd><dt>Past single-bid share</dt><dd>${pct(p.single_bid)}</dd></dl>
    <p class="note">A high single-bid share means weak competition: easier to win.</p>
    <h3>Which companies should prepare</h3>${who.length ? who.map(({ c, r }) => `<dl class="fields"><dt>${esc(c.name)} (${c.size})</dt><dd>${pct(r.rating)}</dd></dl>${r.unsure.map(u => `<span class="tag warn">${esc(u)}</span>`).join('')}`).join('')
      : '<p class="note">None of the companies passes the hard checks (legal entity, category, on-site range, capacity) with enough confidence.</p>'}`);
  $('pack').onclick = () => showPack(id);
}

// ---------- pre-market contact pack ----------
const REQ = { '72': ['ISO 27001 information security'], '48': ['ISO 27001 information security'], '33': ['ISO 13485 / CE marking for medical devices'],
  '45': ['ISO 9001 quality', 'registration as a contractor in the buyer country'], '90': ['ISO 14001 environment', 'waste permits'], '79': ['security clearance for staff'],
  '85': ['professional health licences'], '50': ['ISO 9001 quality'], '38': ['ISO 17025 lab accreditation'], '31': ['CE marking'], '42': ['CE marking'], '35': ['security clearance'] };
const LANGN = { FI: 'Finnish or Swedish', SE: 'Swedish', NO: 'Norwegian', DK: 'Danish', EE: 'Estonian', LV: 'Latvian', LT: 'Lithuanian', PL: 'Polish', DE: 'German', AT: 'German',
  NL: 'Dutch', BE: 'Dutch or French', FR: 'French', LU: 'French or German', ES: 'Spanish', PT: 'Portuguese', IT: 'Italian', IE: 'English', CZ: 'Czech', SK: 'Slovak', SI: 'Slovenian',
  HR: 'Croatian', HU: 'Hungarian', RO: 'Romanian', BG: 'Bulgarian', EL: 'Greek', CY: 'Greek', MT: 'English or Maltese', IS: 'Icelandic', GB: 'English' };
function showPack(id) {
  const p = LIVE.items[id], last = (p.signals || []).slice(-1)[0], yearly = p.value ? p.value : null;
  const ref = last ? `${KIND[last.kind] || 'notice'} of ${fmtD(last.date)}${last.nid && /\d/.test(last.nid) ? ` (${last.nid})` : ''}` : 'recent procurement activity';
  const draft = `Subject: Market dialogue on your upcoming ${p.category.toLowerCase()} procurement

Dear procurement team of ${p.buyer},

We noted your ${ref} concerning ${p.category.toLowerCase()}. As a supplier in this field, we would welcome the chance to take part in any preliminary market consultation you hold before the call for tenders is published (Article 40 of Directive 2014/24/EU).

We can share:
- references from comparable contracts,
- current market solutions, lead times and pricing models,
- practical points that could make the specification easier to meet.

Is a market dialogue or information session planned, and how can suppliers register for it?

Kind regards,
[Your name, company, phone]`;
  drawer(`Pre-market contact: ${esc(p.buyer)}`, `<p class="note">For the forecast ${esc(p.category.toLowerCase())} tender around ${fmtD(p.date)} (${pct(p.p)}).</p>
    <h3>Timing</h3><dl class="fields"><dt>Contact the buyer by</dt><dd style="color:var(--warning)">${fmtD(p.contact_by)}</dd><dt>Expected call for tenders</dt><dd>${fmtD(p.date)}</dd></dl>
    <p class="note">The contact date leaves room for the buyer's advance notice and a market dialogue before the specification is frozen.</p>
    <h3>The buyer's paper trail</h3>${(p.signals || []).map(s => `<div class="ev"><i style="background:${FAM[p.fi].c}"></i><span>${fmtD(s.date)}</span><span>${KIND[s.kind] || s.kind}${s.title ? `: ${esc(cleanTitle(s.title).slice(0, 70))}` : ''}</span>${s.url ? `<a href="${s.url}" target="_blank" rel="noopener">open</a>` : '<span></span>'}</div>`).join('') || '<p class="note">No notices attached.</p>'}
    <h3>Get ready for likely requirements</h3><ul>${[...(REQ[p.c3.slice(0, 2)] || []),
      yearly ? `yearly turnover of up to ${eur(2 * yearly)} (buyers may ask for twice the yearly contract value)` : 'turnover requirement unknown until the documents are out',
      `bid documents in ${LANGN[p.country] || 'the local language'}`, 'two or three references from comparable contracts'].map(x => `<li>${x}</li>`).join('')}</ul>
    <h3>Draft message</h3><textarea class="draft" id="draft" aria-label="Draft message to the buyer">${esc(draft)}</textarea>
    <p class="note">Written to the procurement team, not to named officials. Translate it into ${LANGN[p.country] || 'the local language'} before sending.</p>
    <p><button class="btn primary" id="copy">Copy the message</button> <button class="btn" id="back">Back to the forecast</button></p>`);
  $('copy').onclick = async () => { try { await navigator.clipboard.writeText($('draft').value); $('copy').textContent = 'Copied'; } catch { $('draft').select(); } };
  $('back').onclick = () => showTender(id, false);
}

// ---------- company views ----------
const STAGE = { 'all forecasts': 'Every forecast tender', legal: 'Countries it can bid in', category: 'Things it sells', range: 'On-site work in range',
  capacity: 'Contracts its turnover carries', 'confident enough': 'Sure enough for its size' };
function showCompany(co, fly = true) {
  st.company = co; $('company').value = co.built ? '' : co.id; layout();
  if (fly) flyTo([co.v.x + 6, 22, co.v.z + 20], [co.v.x, 0, co.v.z - 2]);
  const f = co.funnel || [], mx = f[0]?.n || 1;
  drawer(esc(co.name), `<div class="note">Headquarters ${co.hq}, ${co.size} company, turnover ${co.turnoverNote || eur(co.turnover)}</div>
    <h3>From every forecast to its shortlist</h3><div class="bars">${f.map(s => `<div class="b"><span>${STAGE[s.stage] || s.stage}</span><span class="track"><span class="fill" style="width:${s.n / mx * 100}%"></span></span><span class="val">${s.n}</span></div>`).join('')}</div>
    <div class="quote">${co.size === 'small' ? 'Small company without a bid team: only a few forecasts we are very sure about.' : co.size === 'large' ? 'Large company with a bid team: every semi-match; they sort it themselves.' : 'Medium company: a balanced list.'} Threshold ${pct(co.threshold)}.</div>
    ${co.built ? `<p class="note">Profile built from ${co.wins} public contract awards. Assumed: it bids where it has won before; turnover is estimated at twice its largest contract.</p>` : ''}
    <h3>Can legally bid in</h3>${co.markets.length ? co.markets.map(m => `<span class="tag good">${m}</span>`).join('') : '<span class="tag bad">No EU or EEA entity, so no access</span>'}
    <h3>Sells (CPV groups)</h3>${co.cpv.map(c => `<span class="tag">${c}</span>`).join('')}
    ${co.regions ? `<h3>On-site work within</h3>${co.regions.map(r => `<span class="tag">${r}</span>`).join('')}` : ''}
    ${co.certs ? `<h3>Certificates</h3>${co.certs.length ? co.certs.map(c => `<span class="tag good">${c}</span>`).join('') : '<span class="note">none</span>'}` : ''}
    <h3>Shortlist (${co.recs.length})</h3><div id="list">${co.recs.slice(0, 60).map(r => { const p = LIVE.items[r.pred]; return `<div class="item" data-i="${p.id}" tabindex="0"><span class="sw" style="background:${FAM[p.fi].c}"></span><span>${esc(p.buyer.slice(0, 46))}<br><span class="note">${esc(p.category)}, around ${fmtD(p.date)}</span></span><b>${pct(r.rating)}</b></div>`; }).join('') || '<p class="note">Nothing passes every check right now.</p>'}</div>`);
  $('drawer').querySelectorAll('.item').forEach(el => el.onclick = () => showTender(+el.dataset.i));
}
$('company').onchange = e => { const co = D.companies.find(c => c.id === e.target.value); if (co) showCompany(co); else { st.company = null; closeDrawer(); } };
$('search').oninput = e => { st.query = e.target.value.trim().toLowerCase(); layout(); if (st.mode === 'explore') renderExplore(); };

// "Find your company": any real supplier, profiled from its public award history, run through the same fit rules
const EU = new Set(['AT', 'BE', 'BG', 'HR', 'CY', 'CZ', 'DK', 'EE', 'FI', 'FR', 'DE', 'EL', 'HU', 'IE', 'IT', 'LV', 'LT', 'LU', 'MT', 'NL', 'PL', 'PT', 'RO', 'SK', 'SI', 'ES', 'SE', 'NO', 'IS', 'LI']);
const ONSITE = ['45', '50', '90', '77', '55', '60', '85', '98', '797'];
let WIN = null;
async function winners() { if (!WIN) { try { WIN = await (await fetch('data/winners.json')).json(); } catch { WIN = []; } } return WIN; }
$('who').onfocus = winners;
$('who').oninput = async e => {
  const q = e.target.value.trim().toLowerCase(), box = $('whoList');
  if (q.length < 3) { box.style.display = 'none'; return; }
  const hits = (await winners()).filter(w => w.k.includes(q)).sort((a, b) => b.wins - a.wins).slice(0, 12);
  box.innerHTML = hits.length ? hits.map(w => `<div data-i="${WIN.indexOf(w)}" tabindex="0">${esc(w.name)}<br><span class="note">${w.wins} contracts won, ${w.countries.map(c => c[0]).join(', ')}</span></div>`).join('')
    : `<div class="note">No supplier with three or more public contract wins matches "${esc(q)}". Try a shorter name.</div>`;
  box.style.display = 'block';
  box.querySelectorAll('[data-i]').forEach(el => el.onclick = () => { box.style.display = 'none'; buildCompany(WIN[+el.dataset.i]); });
};
function buildCompany(w) {
  const markets = w.countries.map(c => c[0]).filter(c => EU.has(c)), cpv = w.cpv.map(c => c[0]), divs = new Set(cpv.map(c => c.slice(0, 2)));
  const regions = w.nuts.map(n => n[0]), turnover = w.vmax ? 2 * w.vmax : null, size = w.wins >= 40 ? 'large' : w.wins >= 10 ? 'medium' : 'small';
  const thr = { small: .55, medium: .35, large: .15 }[size], top = w.countries[0]?.[0] || 'EU';
  const co = { id: 'built', built: true, name: w.name, hq: top, size, turnover, turnoverNote: turnover ? `about ${eur(turnover)} (estimated)` : 'unknown', markets, cpv, regions: regions.length ? regions : null,
    certs: null, threshold: thr, wins: w.wins, lat: 0, lon: 0 };
  const c0 = LIVE.items.find(p => p.nuts && regions.some(r => p.nuts.startsWith(r)));
  const cen = { FI: [61, 25], SE: [60, 16], NO: [60, 10], DK: [56, 10], DE: [51, 10], FR: [47, 2], PL: [52, 19], ES: [40, -3.6], IT: [43, 12.5], NL: [52, 5.3] };
  [co.lat, co.lon] = c0 ? [c0.lat, c0.lon] : cen[top] || [50, 10];
  const fun = { all: 0, legal: 0, category: 0, range: 0, capacity: 0 }, recs = [];
  for (const p of LIVE.items) {
    fun.all++; if (!markets.includes(p.country)) continue; fun.legal++;
    const exact = cpv.includes(p.c3), near = divs.has(p.c3.slice(0, 2)); if (!exact && !near) continue; fun.category++;
    const unsure = []; if (!exact) unsure.push('outside its usual category');
    if (ONSITE.some(o => p.c3.startsWith(o))) { if (!p.nuts) unsure.push('place unknown'); else if (regions.length && !regions.some(r => p.nuts.startsWith(r))) continue; }
    fun.range++;
    if (p.value && turnover) { if (p.value > turnover) continue; if (p.value * 2 > turnover) unsure.push('turnover may be below the 2x limit'); } else unsure.push('value unknown');
    fun.capacity++;
    (REQ[p.c3.slice(0, 2)] || []).forEach(r => unsure.push(`may require ${r}`));
    const rating = p.p * Math.pow(.85, unsure.length); if (rating >= thr) recs.push({ pred: p.id, rating, unsure });
  }
  recs.sort((a, b) => b.rating - a.rating);
  co.recs = recs.slice(0, { small: 5, medium: 25, large: 500 }[size]);
  co.funnel = [{ stage: 'all forecasts', n: fun.all }, { stage: 'legal', n: fun.legal }, { stage: 'category', n: fun.category }, { stage: 'range', n: fun.range },
    { stage: 'capacity', n: fun.capacity }, { stage: 'confident enough', n: co.recs.length }];
  if (st.built) coGroup.remove(st.built.mesh);
  addPillar(co, 0x1f4fbf); st.built = co; st.showCo = false;
  if (st.mode === 'replay') setMode('explore');
  showCompany(co);
}

// ---------- replay: what the radar said on a past day, and what happened next ----------
function loadReplay(i) {
  repI = i; if (REP) REP.dispose(); if (rings) { scene.remove(rings); rings = null; }
  const snap = D.replay[i]; REP = buildSet(snap.items.map(x => ({ ...x })));
  rings = new THREE.InstancedMesh(ringGeo, new THREE.MeshStandardMaterial({ color: 0x0a7a0a, roughness: .5 }), Math.max(1, REP.items.filter(x => x.hit).length)); scene.add(rings);
}
function renderReplay(full = true) {
  const snap = D.replay?.[repI]; if (!snap) { $('chapter').innerHTML = '<p>Replay needs the back-test run.</p>'; return; }
  const items = REP.items.filter(it => st.fams.has(it.fi)), came = items.filter(it => it.hit && it.day <= st.tday), all = items.filter(it => it.hit);
  const box = `<div class="score"><div><div class="v">${came.length} of ${items.length}</div><div class="l">forecasts came true so far</div></div>
      <div><div class="v">${pct(items.length ? all.length / items.length : NaN)}</div><div class="l">came true in the end<br>random pick: ${pct(snap.base)}</div></div></div>`;
  const recent = came.sort((a, b) => b.day - a.day).slice(0, 8).map(it => `<div class="ev"><i style="background:${FAM[it.fi].c}"></i><span>day ${Math.round(it.day)}</span><span>${esc(it.buyer.slice(0, 40))}: ${esc(it.category.toLowerCase())}</span>${it.url ? `<a href="${it.url}" target="_blank" rel="noopener">${it.nid}</a>` : `<span class="note">${esc(String(it.nid || '').slice(0, 14))}</span>`}</div>`).join('');
  if (!full && $('repScore')) { $('repScore').innerHTML = box; $('repList').innerHTML = recent || '<p class="note">Press play on the timeline.</p>'; return; }
  $('chapter').innerHTML = `<h2>What the radar said on ${fmtD(snap.t)}</h2>
    <p>On this day, using only notices public at that time, the radar forecast these ${snap.n} tenders. Press play and watch what was really published over the next ${snap.horizon} days.</p>
    <div style="display:flex;gap:6px;flex-wrap:wrap;margin:10px 0">${D.replay.map((r, k) => `<button class="btn ${k === repI ? 'primary' : ''}" data-r="${k}">${fmtD(r.t)}</button>`).join('')}</div>
    <div id="repScore">${box}</div><h3>Just published</h3><div id="repList">${recent || '<p class="note">Press play on the timeline.</p>'}</div>
    <p class="note">This period was never used to build or tune the model.</p>`;
  $('chapter').querySelectorAll('[data-r]').forEach(b => b.onclick = () => { loadReplay(+b.dataset.r); st.tday = 0; slider.value = 0; tl(); drawLegend(); layout(); renderReplay(); });
}

// ---------- story ----------
const card = (S.rule_cards || {}).test || [];
const famStats = FAM.map(f => { const rc = card.filter(r => f.rules.includes(r.rule) && r.fires > 0 && (S.active_rules || []).includes(r.rule)).sort((a, b) => b.precision - a.precision)[0];
  return rc ? { lift: rc.lift, prec: rc.precision } : null; });
const gm = S.global_models || {}, mt = D.metrics.test || {}, proofs = D.proof || [];
let proofI = 0;
function proofHTML(c) {
  const fi = Math.max(0, FAM.findIndex(f => f.rules.includes(c.rule)));
  const pts = [...(c.signals || []).map(s => ({ d: s.date, t: KIND[s.kind] || s.kind, url: s.url, nid: s.nid, col: FAM[fi].c })), { d: c.snapshot, t: `our forecast, ${pct(c.p)}`, col: '#13233a' },
    { d: c.outcome.date, t: 'tender published', url: c.outcome.url, nid: c.outcome.nid, col: '#0a7a0a' }].filter(x => x.d);
  const t0 = Math.min(...pts.map(p => +new Date(p.d))), t1 = Math.max(...pts.map(p => +new Date(p.d))), W = 360, x = d => 12 + (+new Date(d) - t0) / Math.max(1, t1 - t0) * (W - 24);
  return `<div class="case"><b>${esc(c.buyer_name || c.buyer)}</b>, ${c.country}<br><span class="note">${esc(c.category)}: the tender came ${Math.round(c.lead_days)} days after the forecast.</span>
    <svg width="100%" viewBox="0 0 ${W} 54" role="img" aria-label="Signal to tender timeline"><line x1="12" x2="${W - 12}" y1="22" y2="22" stroke="#d3dce6" stroke-width="2"/>
      ${pts.map(p => `<circle cx="${x(p.d)}" cy="22" r="6" fill="${p.col}" stroke="#fff" stroke-width="2"><title>${fmtD(p.d)}: ${p.t}</title></circle>`).join('')}
      <text x="12" y="48">${fmtD(pts[0].d)}</text><text x="${W - 12}" y="48" text-anchor="end">${fmtD(pts[pts.length - 1].d)}</text></svg>
    ${pts.map(p => `<div class="ev"><i style="background:${p.col}"></i><span>${fmtD(p.d)}</span><span>${p.t}</span>${p.url ? `<a href="${p.url}" target="_blank" rel="noopener">${p.nid}</a>` : '<span></span>'}</div>`).join('')}
    ${c.outcome.title ? `<p class="quote">${esc(cleanTitle(c.outcome.title))}</p>` : ''}</div>`;
}
function flyToCase(c) { if (!c) return; const v = proj(c.lat ?? 50, c.lon ?? 10); flyTo([v.x + 3, 10, v.z + 10], [v.x, 0, v.z]); }
const CH = [
  { title: 'Win before the tender drops', enter: () => { reset(); st.rise = REDUCED ? 1 : 0; flyTo(HOME.pos, HOME.tgt); },
    html: () => `<p>By the time a public tender is published, the specification is already written, usually with whoever talked to the buyer first. Tender Radar reads the public paper trail that comes before a tender and tells a supplier who will buy what, roughly when, and whom to call by when.</p>
      ${proofs[0] ? `<h3>One real example</h3>${proofHTML(proofs[0])}` : ''}
      <p>Each column on the map is a tender we expect in the next ${HZ} days, from ${(S.n_events || 0).toLocaleString()} public notices of ${(S.n_buyers || 0).toLocaleString()} buyers in ${S.n_countries || 'many'} countries.</p>` },
  { title: 'Six public signals come first', enter: () => { reset(); flyTo(HOME.pos, HOME.tgt); },
    html: () => `<p>Every forecast comes from explicit rules you can read. Click a signal to see where it fires.</p>` +
      FAM.map((f, i) => `<div class="fam" data-i="${i}" tabindex="0">${shapeSVG(f.svg, f.c, 18)}<div><div class="t">${f.key}</div><div class="d">${f.d}</div></div>
        <div class="x">${famStats[i] ? `<b>${famStats[i].lift.toFixed(0)} times</b> more likely<br>${pct(famStats[i].prec)} came true` : '<span class="tag bad">did not hold</span>'}</div></div>`).join('') +
      `<p class="note">Measured on data the model never saw: buyers where the signal fired against buyers where it did not.</p>`,
    after: () => document.querySelectorAll('.fam').forEach(el => el.onclick = () => { st.fams = new Set([+el.dataset.i]); drawLegend(); layout();
      document.querySelectorAll('.fam').forEach(e => e.classList.toggle('on', e === el)); }) },
  { title: 'The Signal Lab: test any source', enter: () => { reset(); flyTo(HOME.pos, HOME.tgt); },
    html: () => { const L = S.signal_lab || {}, f2 = v => v == null ? 'n/a' : pct(v);
      const srcCard = c => `<h3>${esc(c.source)}</h3><p class="note">${esc(c.verdict || '')}</p>
        <dl class="fields">${c.events != null ? `<dt>Signals matched to tender buyers</dt><dd>${c.events.toLocaleString()} (${c.buyers.toLocaleString()} buyers)</dd>` : ''}
        ${c.notices != null ? `<dt>Notices read</dt><dd>${c.notices.toLocaleString()} in ${c.countries} countries</dd>` : ''}
        <dt>Followed by a tender (after the training period)</dt><dd>${f2(c.precision)}</dd><dt>Same search backwards in time</dt><dd>${f2(c.placebo)}</dd>
        ${c.lead_median != null ? `<dt>Typical lead time</dt><dd>${Math.round(c.lead_median)} days</dd>` : ''}${c.coverage_of_specific_notices != null ? `<dt>Tenders announced this way</dt><dd>${pct(c.coverage_of_specific_notices)}</dd>` : ''}</dl>
        ${(c.mined_targets || []).length ? `<p class="note">Found automatically, what grant holders tender next: ${c.mined_targets.slice(0, 6).map(t => `${CPV2[t.b.slice(0, 2)] || t.b} (${t.lift.toFixed(1)} times)`).join(', ')}.</p>` : ''}`;
      const rc = Object.fromEntries(((L.rules || {}).test || []).map(r => [r.rule, r]));
      return `<p>The tenders are the outcome. The real question is which other public sources point at them first. The Signal Lab gives any source the same honest test: discover on old data, prove on newer data, and compare with the same search run backwards in time.</p>
      ${(L.sources || []).map(srcCard).join('')}
      <h3>Contract end dates: with or without renewal options?</h3>
      <dl class="fields"><dt>End date as stated</dt><dd>${rc.clock?.fires ? `${pct(rc.clock.precision)} of ${rc.clock.fires}` : 'not enough data yet'}</dd><dt>End date plus renewal options</dt><dd>${rc.clock_renew?.fires ? `${pct(rc.clock_renew.precision)} of ${rc.clock_renew.fires}` : 'not enough data yet'}</dd></dl>
      <h3>Test your own idea</h3><p>Give us a list of dated events with a buyer name, for example council decisions, building permits or budget lines, and run:</p>
      <p class="quote">python signal_lab.py --csv council.csv --name "Council decisions"</p>
      <p class="note">Columns: date, country, buyer_name, and optionally buyer_id. The same test decides whether it becomes a rule.</p>`; } },
  { title: 'Proof: the signal came first', enter: () => { reset(); flyToCase(proofs[proofI]); },
    html: () => proofs.length ? `<p>Each forecast was made on a past day with only the notices public then, and checked against what was really published.</p><div id="proofbox">${proofHTML(proofs[proofI])}</div>
      <p><button class="btn" id="pprev">Previous case</button> <button class="btn" id="pnext">Next case</button> <span class="note">Case ${proofI + 1} of ${proofs.length}</span></p>
      <p>Want to see hundreds at once? Switch to <a href="#" id="toReplay">Replay the past</a>.</p>` : '<p>No proof cases yet.</p>',
    after: () => { if (!$('pnext')) return; const show = d => { proofI = (proofI + d + proofs.length) % proofs.length; renderChapter(); };
      $('pnext').onclick = () => show(1); $('pprev').onclick = () => show(-1); $('toReplay').onclick = e => { e.preventDefault(); setMode('replay'); }; } },
  { title: `The next ${HZ} days`, enter: () => { reset(); flyTo(HOME.pos, HOME.tgt); st.tday = 0; st.playing = true; },
    html: () => `<p>Forecasts appear in the order we expect them to be published. The bars above the timeline count them per week.</p>
      <p>Hover a column for a one-line summary. Click it for the reasons, the notices behind it, who should prepare, and a ready pre-market contact.</p>
      <p>${LIVE.items.length.toLocaleString()} forecasts are on the map; ${LIVE.items.filter(p => p.p >= .7).length} are at least 70% likely. In testing, ${pct(mt['prec@0.7'])} of forecasts that confident came true.</p>` },
  { title: 'Can this company actually bid?', enter: () => { reset(); st.showCo = true; showCompany(D.companies.find(c => c.id === 'kalliora') || D.companies[0]); },
    html: () => `<p>A forecast only helps if the company can win it. We apply what Viran told us, in this order, and the panel on the right counts what survives each step.</p>
      <ol class="steps">${[['Legal entity', 'An EU entity can bid anywhere in the EU; Japan needs a Japanese entity.'], ['Category', 'Only what it sells, best-matching past projects first.'],
        ['Physical range', 'Construction, cleaning or catering only inside its regions.'], ['Capacity', 'EU law lets buyers ask for turnover up to twice the yearly value.'],
        ['Unsure requirements', 'Each criterion we cannot confirm, such as a certificate or a language, lowers the rating.'], ['Company size', 'Small: a few, very sure. Large: every semi-match.']]
        .map(([t, d]) => `<li><b>${t}</b><br><span class="note">${d}</span></li>`).join('')}</ol>
      <p>Try a <a href="#" data-co="arcbolt">US robotics start-up</a>, a <a href="#" data-co="medisvea">large Swedish medtech firm</a>, or a <a href="#" data-co="hoshimi">Japanese firm without an EU entity</a>. Or type any real supplier into "Find your company by name".</p>`,
    after: () => document.querySelectorAll('[data-co]').forEach(a => a.onclick = e => { e.preventDefault(); const co = D.companies.find(c => c.id === a.dataset.co); if (co) showCompany(co); }) },
  { title: 'Learning together, sharing nothing', enter: () => { reset(); st.showCo = true; fedOn(true); layout(); flyTo([0, 30, 34], [0, 3, -2]); },
    html: () => { const cm = Object.fromEntries((S.company_models || []).map(r => [r.model, r])), f = v => v == null ? 'n/a' : v.toFixed(2);
      return `<p>Each of the ${D.companies.length} simulated companies trains its own copy of the model on its own market. Only the weights travel to the aggregator, masked so that it can only read their sum. No tender rows and no customer data leave a company.</p>
      <h3>Validation loss per round, from a swarm of separate processes</h3><div id="loss">${lossSVG(S.swarm || [])}</div>
      <h3>What a company gets (average ranking quality on unseen data)</h3>
      <dl class="fields"><dt>Training alone on its own data</dt><dd>${f(cm.local_only?.auc)}</dd><dt>Federated, sharing only weights</dt><dd>${f(cm.federated?.auc)}</dd><dt>All data pooled (not private)</dt><dd>${f(cm.central?.auc)}</dd></dl>
      <p class="note">The same code runs as one process per company on a laptop, or one Maritime virtual machine per company.</p>`; } },
  { title: 'Can you trust the numbers?', enter: () => { reset(); flyTo(HOME.pos, HOME.tgt); },
    after: () => { const t = $('thr'); if (!t) return; const draw = () => { const r = (S.pr || [])[+t.value]; if (!r) return;
      $('thrOut').innerHTML = `<div class="b"><span>Alert when at least</span><span></span><span class="val"><b>${pct(r.thr)}</b></span></div>
        <div class="b"><span>Alerts that came true</span><span class="track"><span class="fill" style="width:${(r.precision || 0) * 100}%"></span></span><span class="val">${pct(r.precision)}</span></div>
        <div class="b"><span>Real tenders caught</span><span class="track"><span class="fill" style="width:${r.recall * 100}%;background:var(--s3)"></span></span><span class="val">${pct(r.recall)}</span></div>
        <div class="b"><span>Alerts per forecast day</span><span></span><span class="val">${Math.round(r.alerts_per_snapshot).toLocaleString()}</span></div>`; }; t.oninput = draw; draw(); },
    html: () => `<h3>How we tested</h3>${splitBar()}
      <h3>Results on the final exam</h3><dl class="fields"><dt>Ranking quality (AUC, 0.5 is a coin flip)</dt><dd>${(gm.fed_global?.auc ?? mt.auc ?? NaN).toFixed(2)}</dd>
      <dt>On buyers never seen in training</dt><dd>${(S.unseen?.auc ?? NaN).toFixed(2)}</dd><dt>Top 100 forecasts that came true</dt><dd>${pct(mt['p@100'])}</dd><dt>Random pick</dt><dd>${pct(mt.base)}</dd></dl>
      <h3>Fewer false alarms or fewer misses?</h3>
      <input type="range" id="thr" min="0" max="${Math.max(0, (S.pr || []).length - 1)}" value="${Math.max(0, (S.pr || []).findIndex(r => r.thr >= .3))}" style="width:100%" aria-label="Alert threshold">
      <div class="bars" id="thrOut"></div>
      <p class="note">Move left to miss fewer tenders (more false alarms), right for fewer false alarms (more misses). Other knobs: each rule's time window, adding or dropping a rule, and the company-size threshold.</p>
      <h3>Are the probabilities honest?</h3>${reliabilitySVG()}
      <h3>Rules that held, and rules we dropped</h3>${(S.rule_cards?.val || []).map(r => `<span class="tag ${(S.active_rules || []).includes(r.rule) ? 'good' : 'bad'}">${RULE[r.rule] || r.rule}</span>`).join('')}
      <p class="note">A rule stays only if, on tuning data, it beats the rows where it is silent with non-overlapping 95% intervals and improves the model.</p>` },
  { title: 'Where it works', enter: () => { reset(); choro('auc'); flyTo([0, 46, 26], [0, 0, 0]); },
    html: () => { const bc = Object.entries(S.by_country || {}).sort((a, b) => b[1].n - a[1].n);
      return `<p>Countries are shaded by forecast quality on the final exam; darker blue is better. The method needs only buyer, category and date, so it ports to any portal; extra signals switch on where the data has them.</p>
      <p><button class="btn" id="cAuc">Shade by quality</button> <button class="btn" id="cCov">Shade by data volume</button></p>
      <dl class="fields">${bc.slice(0, 16).map(([k, m]) => `<dt>${k}, ${m.n.toLocaleString()} checks</dt><dd>${(m.auc ?? NaN).toFixed(2)}</dd>`).join('')}</dl>
      <p class="note">Contract end dates published (expiry clock works): ${(S.coverage || []).filter(c => c.end_dates > .5).map(c => c.country).join(', ') || 'none yet'}. Frequent advance notices: ${(S.coverage || []).filter(c => c.prior_notices > 50).map(c => c.country).join(', ') || 'none yet'}.</p>`; },
    after: () => { $('cAuc').onclick = () => choro('auc'); $('cCov').onclick = () => choro('coverage'); } },
];
function reliabilitySVG() {
  const r = (S.reliability || []).filter(b => b.n >= 20), W = 360, H = 200, x = v => 36 + v * (W - 46), y = v => H - 28 - v * (H - 40);
  return `<svg width="100%" viewBox="0 0 ${W} ${H}" role="img" aria-label="Forecast probability against share that came true">
    ${[0, .25, .5, .75, 1].map(t => `<line x1="${x(0)}" x2="${x(1)}" y1="${y(t)}" y2="${y(t)}" stroke="#e8edf2"/><text x="30" y="${y(t) + 4}" text-anchor="end">${t * 100}%</text><text x="${x(t)}" y="${H - 12}" text-anchor="middle">${t * 100}%</text>`).join('')}
    <line x1="${x(0)}" y1="${y(0)}" x2="${x(1)}" y2="${y(1)}" stroke="#a9b8c8" stroke-dasharray="4 3"/>
    <polyline fill="none" stroke="#1f4fbf" stroke-width="2" points="${r.map(b => `${x(b.pred)},${y(b.obs)}`).join(' ')}"/>
    ${r.map(b => `<circle cx="${x(b.pred)}" cy="${y(b.obs)}" r="${4 + Math.min(5, Math.log10(b.n))}" fill="#1f4fbf" stroke="#fff" stroke-width="2"><title>Forecast ${pct(b.pred)}, came true ${pct(b.obs)}, ${b.n} forecasts</title></circle>`).join('')}
    <text x="${x(.5)}" y="${H}" text-anchor="middle">forecast probability (across) against share that came true (up)</text></svg>
    <p class="note">On the dashed line, the probabilities are honest. Bigger dots stand for more forecasts.</p>`;
}
function lossSVG(log, cur = 1e9) {
  if (!log.length) return '<p class="note">Run the swarm to see this chart.</p>';
  const W = 360, H = 110, v = log.map(l => l.val_loss), lo = Math.min(...v), hi = Math.max(...v), x = i => 30 + i / Math.max(1, log.length - 1) * (W - 40), y = q => 10 + (hi - q) / Math.max(1e-9, hi - lo) * (H - 34);
  return `<svg width="100%" viewBox="0 0 ${W} ${H}" role="img" aria-label="Validation loss by round">
    <polyline fill="none" stroke="#1f4fbf" stroke-width="2" points="${log.map((l, i) => `${x(i)},${y(l.val_loss)}`).join(' ')}"/>
    ${log.map((l, i) => i <= cur ? `<circle cx="${x(i)}" cy="${y(l.val_loss)}" r="3.5" fill="#1f4fbf"><title>Round ${l.round}: loss ${l.val_loss.toFixed(4)} from ${l.clients} companies</title></circle>` : '').join('')}
    <text x="30" y="${H - 6}">round 1</text><text x="${W - 10}" y="${H - 6}" text-anchor="end">round ${log.length}</text></svg>`;
}
function splitBar() {
  const s = S.splits || {}, parts = [['train', 'Learn', '#2a78d6'], ['val', 'Tune', '#eda100'], ['test', 'Final exam', '#1baf7a']];
  return `<div style="display:flex;gap:4px;margin:8px 0">${parts.map(([k, n, c]) => `<div style="flex:1;border-top:4px solid ${c};background:var(--paper-2);padding:6px 8px;font-size:12px"><b style="font-size:13px">${n}</b><br>${(s[k] || []).slice(0, 1).map(fmtD)} to ${(s[k] || []).slice(-1).map(fmtD)}</div>`).join('')}</div>
    <p class="note">Gaps between stages stop any outcome from leaking into the next stage, and 15% of buyers stay hidden until the final exam.</p>`;
}
const RAMP = ['#d9e6f7', '#9ec5f4', '#5598e7', '#2a78d6', '#1c5cab'];
function choro(kind) {
  const val = {};
  if (kind === 'auc') for (const [k, m] of Object.entries(S.by_country || {})) if (m.auc != null) val[k] = Math.max(0, (m.auc - .5) / .5);
  if (kind === 'coverage') { const cv = S.coverage || [], mx = Math.max(1, ...cv.map(c => Math.log10(c.events + 1))); for (const c of cv) val[c.country] = Math.log10(c.events + 1) / mx; }
  for (const [iso, mat] of Object.entries(countryMats)) { if (!kind || val[iso] == null) mat.color.copy(LAND); else mat.color.set(RAMP[Math.max(0, Math.min(4, Math.floor(val[iso] * 5)))]); }
}
let fedT0 = 0;
function fedOn(on) {
  st.fed = on; agg.visible = on; aggLabel.visible = on; pulses.clear(); if (!on) return; fedT0 = performance.now();
  for (const co of D.companies) {
    if (!co.markets.length) continue;
    const a = co.v.clone().setY(1.5), mid = a.clone().add(AGG).multiplyScalar(.5); mid.y += 4;
    const curve = new THREE.QuadraticBezierCurve3(a, mid, AGG.clone());
    pulses.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(curve.getPoints(40)), new THREE.LineBasicMaterial({ color: 0x1f4fbf, transparent: true, opacity: .25 })));
    if (!REDUCED) { const dot = new THREE.Mesh(new THREE.SphereGeometry(.13, 10, 10), new THREE.MeshBasicMaterial({ color: 0x1f4fbf })); dot.userData = { curve, off: Math.random() }; pulses.add(dot); }
  }
}
let ch = 0;
function reset() { st.showCo = false; st.fams = new Set(FAM.map((_, i) => i)); st.company = null; st.focus = null; st.playing = false; st.tday = HZ; slider.value = HZ; $('company').value = ''; fedOn(false); choro(null); $('drawer').classList.remove('open'); drawLegend(); tl(); layout(); }
function renderChapter() {
  const c = CH[ch];
  $('chapter').innerHTML = `<h2>${c.title}</h2>${c.html()}`;
  $('ccount').textContent = `Chapter ${ch + 1} of ${CH.length}`;
  $('prev').disabled = ch === 0; $('next').textContent = ch === CH.length - 1 ? 'Explore the map' : 'Next';
  c.enter(); c.after && c.after(); $('chapter').scrollTop = 0;
}
function go(i) { if (i >= CH.length) return setMode('explore'); ch = Math.max(0, i); renderChapter(); }
$('prev').onclick = () => go(ch - 1); $('next').onclick = () => go(ch + 1);

// ---------- explore = the table view of the map ----------
function renderExplore() {
  const rs = recMap(), rows = LIVE.items.filter(p => st.fams.has(p.fi) && p.dd <= st.tday && matchQ(p) && (!rs || rs.has(p.id))).sort((a, b) => b.p - a.p);
  $('chapter').innerHTML = `<h2>${rows.length.toLocaleString()} forecast tenders</h2>
    <p class="note">Most likely first. Narrow the list with the legend, the search box, the timeline or a company.</p>
    <div id="list">${rows.slice(0, 300).map(p => `<div class="item" data-i="${p.id}" tabindex="0"><span class="sw" style="background:${FAM[p.fi].c}"></span><span>${esc(p.buyer.slice(0, 52))}<br><span class="note">${esc(p.category)} in ${p.country}, around ${fmtD(p.date)}</span></span><b>${pct(p.p)}</b></div>`).join('')}</div>`;
  $('chapter').querySelectorAll('.item').forEach(el => { el.onclick = () => showTender(+el.dataset.i); el.onkeydown = e => { if (e.key === 'Enter') showTender(+el.dataset.i); }; });
}
function setMode(m) {
  st.mode = m; document.querySelectorAll('#modes button').forEach(b => b.classList.toggle('on', b.dataset.m === m));
  $('nav').style.display = m === 'story' ? 'flex' : 'none';
  if (m === 'story') renderChapter();
  else if (m === 'replay') { reset(); if (D.replay?.length) { loadReplay(repI); st.tday = 0; slider.value = 0; } st.mode = 'replay'; tl(); drawLegend(); layout(); renderReplay(); flyTo(HOME.pos, HOME.tgt); }
  else { reset(); flyTo(HOME.pos, HOME.tgt); renderExplore(); }
}
document.querySelectorAll('#modes button').forEach(b => b.onclick = () => setMode(b.dataset.m));
addEventListener('keydown', e => { if (['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return; if (e.key === 'Escape') closeDrawer();
  if (st.mode === 'story') { if (e.key === 'ArrowRight') go(ch + 1); if (e.key === 'ArrowLeft') go(ch - 1); } });

// ---------- picking and tooltip ----------
const ray = new THREE.Raycaster(), mouse = new THREE.Vector2();
function pick(e) {
  mouse.set(e.clientX / innerWidth * 2 - 1, -(e.clientY / innerHeight) * 2 + 1); ray.setFromCamera(mouse, camera);
  if (st.mode !== 'replay') { const c = ray.intersectObjects(coGroup.children)[0]; if (c) return { co: c.object.userData.co }; }
  const set = st.mode === 'replay' ? REP : LIVE; if (!set) return {};
  for (const h of ray.intersectObjects(set.meshes)) { const it = set.items[h.object.userData.idx[h.instanceId]]; if (it && st.fams.has(it.fi)) return { it }; }
  return {};
}
canvas.addEventListener('pointermove', e => {
  const { it, co } = pick(e), tip = $('tip');
  if (it && st.mode === 'replay') tip.innerHTML = `<b>${pct(it.p)}</b> forecast: ${esc(it.category.toLowerCase())}<br>${esc(it.buyer.slice(0, 60))}<br><span class="note">${it.hit ? (it.day <= st.tday ? `Published on day ${Math.round(it.day)}${it.title ? `: ${esc(cleanTitle(it.title).slice(0, 60))}` : ''}` : 'Not yet published at this point') : st.tday >= HZ ? 'Not published within the window' : 'Not yet published at this point'}</span>`;
  else if (it) tip.innerHTML = `<b>${pct(it.p)}</b> ${esc(it.category.toLowerCase())} tender<br>${esc(it.buyer.slice(0, 60))}<br><span class="note">expected around ${fmtD(it.date)}; ${it.family.toLowerCase()}</span>`;
  else if (co) tip.innerHTML = `<b>${esc(co.name)}</b><br><span class="note">${co.size} company; ${co.recs.length} forecasts fit. Click to open.</span>`;
  tip.style.display = it || co ? 'block' : 'none'; tip.style.left = e.clientX + 14 + 'px'; tip.style.top = e.clientY + 12 + 'px';
  canvas.style.cursor = it || co ? 'pointer' : 'default';
});
canvas.addEventListener('click', e => { const { it, co } = pick(e); if (co) showCompany(co); else if (it && st.mode !== 'replay') showTender(it.id);
  else if (it && it.url) window.open(it.url, '_blank', 'noopener'); });

// ---------- camera and loop ----------
let fly = null;
function flyTo(pos, tgt) {
  if (REDUCED) { camera.position.set(...pos); controls.target.set(...tgt); return; }
  fly = { p0: camera.position.clone(), t0: controls.target.clone(), p1: new THREE.Vector3(...pos), t1: new THREE.Vector3(...tgt), s: performance.now() };
}
let last = performance.now();
renderer.setAnimationLoop(now => {
  const dt = Math.min(.1, (now - last) / 1000); last = now;
  if (st.rise < 1) { st.rise = Math.min(1, st.rise + dt / 2.2); layout(); }
  if (st.playing) { st.tday = Math.min(HZ, st.tday + dt * HZ / 9); slider.value = st.tday; tl(); layout(); if (st.mode === 'replay') renderReplay(false);
    if (st.tday >= HZ) { st.playing = false; $('play').textContent = 'Play'; } }
  if (fly) { const k = Math.min(1, (now - fly.s) / 1500), e = k * k * (3 - 2 * k); camera.position.lerpVectors(fly.p0, fly.p1, e); controls.target.lerpVectors(fly.t0, fly.t1, e); if (k >= 1) fly = null; }
  if (st.fed) {
    const T = (now - fedT0) / 1000, phase = (T % 3) / 3, back = Math.floor(T / 3) % 2 === 1;
    for (const o of pulses.children) if (o.userData.curve) { const u = (phase + o.userData.off * .15) % 1; o.position.copy(o.userData.curve.getPoint(back ? 1 - u : u)); o.material.color.set(back ? 0x0a7a0a : 0x1f4fbf); }
    agg.rotation.y += dt * .5;
    const lb = $('loss'), log = S.swarm || []; if (lb && log.length) { const r = String(Math.floor(T / 6) % (log.length + 2)); if (r !== lb.dataset.r) { lb.dataset.r = r; lb.innerHTML = lossSVG(log, +r); } }
  }
  controls.update(); renderer.render(scene, camera); labels.render(scene, camera);
});
drawLegend(); tl(); setMode('story');
