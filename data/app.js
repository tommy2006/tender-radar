/* Tender Radar results page: renders everything from data/v2.json (aggregates only). */
(function () {
  'use strict';
  const $ = (s) => document.querySelector(s);
  const el = (t, a = {}, h = '') => { const e = document.createElement(t); for (const k in a) e.setAttribute(k, a[k]); if (h) e.innerHTML = h; return e; };
  const MODELS = ['v1', 'local_only', 'federated', 'fed_personal', 'pooled'];
  const NAME = { v1: 'v1 · yesterday', local_only: 'Local only', federated: 'Federated', fed_personal: 'Federated + personal', pooled: 'Pooled' };
  const DESC = {
    v1: ['Reference', '24 public rules with one global weight each, trained federated yesterday.', 'Shares: masked weights'],
    local_only: ['Each company alone', 'Each company trains the v2 model on its own rows only. Private, but sees little.', 'Shares: nothing'],
    federated: ['Our method', '28 companies train locally; only masked weight updates travel (FedProx, 40 rounds). The aggregator sees only their sum.', 'Shares: masked weights'],
    fed_personal: ['Variant', 'Federated, then each company fine-tunes on its own rows, anchored to the shared model.', 'Shares: masked weights'],
    pooled: ['Upper bound', 'Every company’s rows in one place. No group of competitors would allow it; it shows the ceiling.', 'Shares: all data']
  };
  const SUBN = { all: 'All test rows', new_market: 'A company’s new market', rare_cells: 'Rare country × category cells', small_companies: 'Small companies', unseen_buyers: 'Buyers never seen in training', incumbent_rows: 'Rows where the company is incumbent' };
  const WN = { none: 'None', weak: 'Weak', default: 'Default', strong: 'Strong' };
  const WORLDS = ['none', 'weak', 'default', 'strong'];
  const PAIRS = [['federated', 'local_only'], ['federated', 'pooled'], ['federated', 'v1'], ['local_only', 'v1'], ['pooled', 'local_only'], ['fed_personal', 'local_only']];
  const css = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
  const col = (m) => `var(--m-${m})`;
  const f3 = (x) => (x == null || isNaN(x)) ? '–' : x.toFixed(3);
  const pc = (x, d = 0) => (x == null || isNaN(x)) ? '–' : (100 * x).toFixed(d) + '%';
  const sg = (x) => (x >= 0 ? '+' : '−') + Math.abs(x).toFixed(3);
  const n0 = (x) => x == null ? '–' : x.toLocaleString('en-US');
  const store = { get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }, set(k, v) { try { localStorage.setItem(k, v); } catch (e) { } } };
  let D, S = { world: 'default', subset: 'all', ti: 68, on: { v1: true, local_only: true, federated: true, fed_personal: false, pooled: true }, cmp: 'federated', tech: false };
  const tip = $('#tip');
  function showTip(ev, html) { tip.innerHTML = html; tip.style.opacity = 1; const x = Math.min(ev.clientX + 14, innerWidth - 280); tip.style.left = x + 'px'; tip.style.top = (ev.clientY + 14) + 'px'; }
  function hideTip() { tip.style.opacity = 0; }
  function bindTips(root) { root.querySelectorAll('[data-tip]').forEach((n) => { n.addEventListener('mousemove', (e) => showTip(e, n.getAttribute('data-tip'))); n.addEventListener('mouseleave', hideTip); n.addEventListener('click', (e) => showTip(e, n.getAttribute('data-tip'))); }); }
  const vis = () => MODELS.filter((m) => S.on[m]);
  const W = () => D.worlds[S.world];
  const thr = () => D.thresholds[S.ti];

  // ---------- controls ----------
  function controls() {
    const seg = $('#worldSeg');
    WORLDS.forEach((w) => { const b = el('button', { type: 'button', 'aria-pressed': w === S.world }, WN[w]); b.onclick = () => { S.world = w; render(); }; seg.appendChild(b); });
    const sel = $('#subsetSel'); D.subsets.forEach((s) => sel.appendChild(el('option', { value: s }, SUBN[s])));
    sel.onchange = () => { S.subset = sel.value; render(); };
    const box = $('#chipBox');
    MODELS.forEach((m) => { const b = el('button', { type: 'button', class: 'chip', style: `--c:${col(m)}`, 'aria-pressed': S.on[m] }, `<i></i>${NAME[m]}`); b.dataset.m = m; b.onclick = () => toggle(m); box.appendChild(b); });
    const tb = el('div', { class: 'ctl' }, '<label for="techSw">Technical detail</label>');
    const sw = el('button', { type: 'button', id: 'techSw', class: 'seg', 'aria-pressed': S.tech, style: 'padding:0' }, '');
    sw.innerHTML = '<button type="button" tabindex="-1">Off</button><button type="button" tabindex="-1">On</button>';
    sw.onclick = () => { S.tech = !S.tech; store.set('tr-tech', S.tech ? '1' : '0'); render(); };
    tb.appendChild(sw); $('#controls').appendChild(tb);
    const r = $('#thr'); r.max = D.thresholds.length - 1; r.value = S.ti; r.oninput = () => { S.ti = +r.value; renderThreshold(); renderLead(); };
    $('#cmpSel').onchange = (e) => { S.cmp = e.target.value; renderScatter(); };
  }
  function toggle(m) { S.on[m] = !S.on[m]; if (!vis().length) S.on[m] = true; render(); }
  function syncControls() {
    document.querySelectorAll('#worldSeg button').forEach((b, i) => b.setAttribute('aria-pressed', WORLDS[i] === S.world));
    document.querySelectorAll('#chipBox .chip').forEach((b) => b.setAttribute('aria-pressed', S.on[b.dataset.m]));
    document.querySelectorAll('.model').forEach((b) => b.setAttribute('aria-pressed', S.on[b.dataset.m]));
    $('#subsetSel').value = S.subset;
    const sw = $('#techSw'); sw.setAttribute('aria-pressed', S.tech); sw.children[0].setAttribute('aria-pressed', !S.tech); sw.children[1].setAttribute('aria-pressed', S.tech);
    document.body.classList.toggle('tech', S.tech);
  }

  // ---------- header ----------
  function kpis() {
    const w = D.worlds.default, s = w.scores, ci = w.ci && w.ci.all && w.ci.all['federated - local_only'];
    const nm = (m) => s[m].new_market.ap; const wins = WORLDS.filter((x) => D.worlds[x].scores.federated.all.ap > D.worlds[x].scores.local_only.all.ap).length;
    $('#kpis').innerHTML = [
      [f3(s.federated.all.ap), `Federated average precision; each company alone ${f3(s.local_only.all.ap)}, pooled ${f3(s.pooled.all.ap)}, v1 ${f3(s.v1.all.ap)}`],
      [ci ? sg(ci.diff) : '–', ci ? `AP, federated over alone; 95% interval ${sg(ci.lo)} to ${sg(ci.hi)} (resampling buyers)` : ''],
      [sg(nm('federated') - nm('local_only')), 'AP on a market the company never sold in, federated over alone'],
      [`${wins} of 4`, 'Simulated worlds where federated beats alone, including one with no private data']
    ].map(([b, t]) => `<div class="stat"><b>${b}</b><span>${t}</span></div>`).join('');
  }
  function modelCards() {
    const box = $('#modelCards');
    MODELS.forEach((m) => {
      const b = el('button', { type: 'button', class: 'model', style: `--c:${col(m)}`, 'aria-pressed': S.on[m] },
        `<span class="k">${DESC[m][0]}</span><h3>${NAME[m]}</h3><p>${DESC[m][1]}</p><div class="shares">${DESC[m][2]}</div>`);
      b.dataset.m = m; b.onclick = () => toggle(m); box.appendChild(b);
    });
  }

  // ---------- scoreboard ----------
  function bars(id, key) {
    const sc = W().scores, ms = vis().filter((m) => sc[m][S.subset]);
    const vals = ms.map((m) => sc[m][S.subset][key]); const mx = Math.max(...vals), best = Math.max(...vals);
    const lo = key === 'auc' ? 0.5 : 0;
    $(id).innerHTML = ms.map((m, i) => {
      const v = vals[i], w = Math.max(2, 100 * (v - lo) / (Math.max(mx, lo + 1e-6) - lo + (key === 'auc' ? 0.02 : 0.05)));
      return `<div class="brow" data-tip="${NAME[m]}: ${key.toUpperCase()} ${f3(v)}"><div class="nm">${NAME[m]}${v === best ? '<span class="best">best</span>' : ''}</div><div class="track"><div class="fill" style="--c:${col(m)};width:${w}%"></div></div><div class="v">${f3(v)}</div></div>`;
    }).join('');
    bindTips($(id));
  }
  function renderScore() {
    const s0 = W().scores.federated[S.subset];
    $('#scoreSub').innerHTML = `${SUBN[S.subset]}: ${n0(s0.n)} forecasts, ${n0(s0.pos)} followed by a real call (base rate ${pc(s0.pos / s0.n)}). World: <b>${WN[S.world]}</b> private signals.`;
    bars('#apBars', 'ap'); bars('#aucBars', 'auc');
    const t = $('#techScore'); const sc = W().scores;
    t.innerHTML = `<h3>All scores, ${WN[S.world]} world</h3><div class="tbl"><table class="t"><tr><th>Rows</th><th>n / calls</th>${MODELS.map((m) => `<th class="n">${NAME[m]}<br>AP · AUC</th>`).join('')}</tr>` +
      D.subsets.map((s) => `<tr><td>${SUBN[s]}</td><td class="n">${n0(sc.federated[s] && sc.federated[s].n)} / ${n0(sc.federated[s] && sc.federated[s].pos)}</td>${MODELS.map((m) => sc[m][s] ? `<td class="n">${f3(sc[m][s].ap)} · ${f3(sc[m][s].auc)}</td>` : '<td class="n">–</td>').join('')}</tr>`).join('') +
      `</table></div><p class="note"><a href="#" id="csvAll">Download this table as CSV</a> · <a href="data/v2.json" download>Download every number on this page (JSON)</a></p>`;
    $('#csvAll').onclick = (e) => { e.preventDefault(); csv(); };
  }
  function csv() {
    const rows = [['world', 'rows', 'model', 'n', 'calls', 'auc', 'ap', 'threshold', 'tp', 'fp', 'fn', 'tn']];
    WORLDS.forEach((w) => D.subsets.forEach((s) => MODELS.forEach((m) => {
      const sc = D.worlds[w].scores[m][s], cu = D.worlds[w].curves[m][s]; if (!sc || !cu) return;
      D.thresholds.forEach((t, i) => { if (Math.round(t * 100) % 10) return; const tp = cu.tp[i], fp = cu.fp[i]; rows.push([w, s, m, sc.n, sc.pos, sc.auc, sc.ap, t, tp, fp, cu.pos - tp, cu.n - cu.pos - fp]); });
    })));
    const blob = new Blob([rows.map((r) => r.join(',')).join('\n')], { type: 'text/csv' });
    const a = el('a', { href: URL.createObjectURL(blob), download: 'tender_radar_v2_scores.csv' }); document.body.appendChild(a); a.click(); a.remove();
  }

  // ---------- threshold ----------
  function conf(m) {
    const cu = W().curves[m][S.subset]; if (!cu) return null; const i = S.ti, tp = cu.tp[i], fp = cu.fp[i], fn = cu.pos - tp, tn = cu.n - cu.pos - fp;
    return { tp, fp, fn, tn, p: tp / Math.max(tp + fp, 1), r: tp / Math.max(cu.pos, 1), f1: 2 * tp / Math.max(2 * tp + fp + fn, 1), fpr: fp / Math.max(fp + tn, 1) };
  }
  function renderThreshold() {
    $('#thrOut').textContent = thr().toFixed(2);
    const ms = vis();
    $('#cm').innerHTML = ms.map((m) => {
      const c = conf(m); if (!c) return '';
      return `<div class="cmc" style="--c:${col(m)}"><h3>${NAME[m]}</h3><div class="pr"><div><b>${pc(c.p)}</b>alerts right</div><div><b>${pc(c.r)}</b>calls caught</div></div>
      <table><tr><td>Hits (true positives)</td><td class="n">${n0(c.tp)}</td></tr><tr><td>False alarms (false positives)</td><td class="n">${n0(c.fp)}</td></tr><tr><td>Missed calls (false negatives)</td><td class="n">${n0(c.fn)}</td></tr>
      <tr class="techonly"><td>Correctly quiet (true negatives)</td><td class="n">${n0(c.tn)}</td></tr><tr class="techonly"><td>F1</td><td class="n">${f3(c.f1)}</td></tr><tr class="techonly"><td>False-alarm rate</td><td class="n">${pc(c.fpr, 2)}</td></tr></table></div>`;
    }).join('');
    prChart();
  }
  function prChart() {
    const svg = $('#pr'), Wd = 440, H = 320, L = 46, B = 40, T = 12, R = 12;
    const x = (r) => L + r * (Wd - L - R), y = (p) => T + (1 - p) * (H - T - B);
    let h = `<line class="ax" x1="${L}" y1="${y(0)}" x2="${Wd - R}" y2="${y(0)}"/><line class="ax" x1="${L}" y1="${T}" x2="${L}" y2="${y(0)}"/>`;
    for (let k = 0; k <= 4; k++) { const v = k / 4; h += `<text x="${x(v)}" y="${H - 22}" text-anchor="middle">${pc(v)}</text><text x="${L - 6}" y="${y(v) + 4}" text-anchor="end">${pc(v)}</text><line class="ax" x1="${L}" x2="${Wd - R}" y1="${y(v)}" y2="${y(v)}" stroke-dasharray="2 4" opacity=".6"/>`; }
    h += `<text x="${(L + Wd) / 2}" y="${H - 4}" text-anchor="middle" class="lbl">Recall: share of real calls caught</text><text transform="translate(12 ${H / 2}) rotate(-90)" text-anchor="middle" class="lbl">Precision</text>`;
    const base = W().curves.federated[S.subset]; if (base) h += `<line x1="${L}" x2="${Wd - R}" y1="${y(base.pos / base.n)}" y2="${y(base.pos / base.n)}" stroke="${css('--ink-3')}" stroke-dasharray="5 4"/><text x="${Wd - R}" y="${y(base.pos / base.n) - 5}" text-anchor="end">random pick</text>`;
    vis().forEach((m) => {
      const cu = W().curves[m][S.subset]; if (!cu) return;
      const pts = cu.tp.map((tp, i) => { const pp = tp + cu.fp[i]; return pp > 0 ? [tp / cu.pos, tp / pp, i] : null; }).filter(Boolean);
      h += `<polyline fill="none" stroke="${col(m)}" stroke-width="2.5" points="${pts.map(([r, p]) => `${x(r).toFixed(1)},${y(p).toFixed(1)}`).join(' ')}"/>`;
      const c = conf(m); if (c) h += `<circle cx="${x(c.r)}" cy="${y(c.p)}" r="6" fill="${col(m)}" stroke="${css('--white')}" stroke-width="2" data-tip="${NAME[m]} at p ≥ ${thr().toFixed(2)}: precision ${pc(c.p)}, recall ${pc(c.r)}"/>`;
      pts.forEach(([r, p, i]) => { h += `<circle cx="${x(r).toFixed(1)}" cy="${y(p).toFixed(1)}" r="7" fill="transparent" data-i="${i}" data-tip="${NAME[m]} at p ≥ ${D.thresholds[i].toFixed(2)}: precision ${pc(p)}, recall ${pc(r)}"/>`; });
    });
    svg.innerHTML = h; bindTips(svg);
    svg.querySelectorAll('[data-i]').forEach((n) => n.addEventListener('click', () => { S.ti = +n.dataset.i; $('#thr').value = S.ti; renderThreshold(); renderLead(); }));
  }

  // ---------- intervals ----------
  function renderCI() {
    const svg = $('#forest'), ci = (W().ci || {})[S.subset];
    if (!ci) { svg.innerHTML = '<text x="20" y="40">No intervals for this selection.</text>'; $('#techCI').innerHTML = ''; return; }
    const rows = PAIRS.filter(([a, b]) => ci[`${a} - ${b}`]);
    const ext = Math.max(0.01, ...rows.map(([a, b]) => { const d = ci[`${a} - ${b}`]; return Math.max(Math.abs(d.lo), Math.abs(d.hi)); })) * 1.15;
    const Wd = 720, L = 230, R = 70, rh = 40, H = rows.length * rh + 46; svg.setAttribute('viewBox', `0 0 ${Wd} ${H}`);
    const x = (v) => L + (v + ext) / (2 * ext) * (Wd - L - R);
    let h = `<line class="ax" x1="${x(0)}" x2="${x(0)}" y1="6" y2="${H - 30}" stroke-width="2"/>`;
    [-ext, -ext / 2, 0, ext / 2, ext].forEach((v) => { h += `<text x="${x(v)}" y="${H - 10}" text-anchor="middle">${v === 0 ? '0' : sg(v)}</text>`; });
    rows.forEach(([a, b], i) => {
      const d = ci[`${a} - ${b}`], cy = 22 + i * rh, holds = d.lo > 0 || d.hi < 0;
      h += `<text x="${L - 12}" y="${cy + 4}" text-anchor="end" class="lbl">${NAME[a]} − ${NAME[b]}</text>`;
      h += `<line x1="${x(d.lo)}" x2="${x(d.hi)}" y1="${cy}" y2="${cy}" stroke="${col(a)}" stroke-width="6" stroke-linecap="round" opacity=".55"/>`;
      h += `<circle cx="${x(d.diff)}" cy="${cy}" r="7" fill="${col(a)}" data-tip="${NAME[a]} − ${NAME[b]}: ${sg(d.diff)} AP, 95% interval ${sg(d.lo)} to ${sg(d.hi)}. ${holds ? 'Holds.' : 'Not distinguishable from zero.'}"/>`;
      h += `<text x="${Wd - R + 8}" y="${cy + 4}">${holds ? (d.diff > 0 ? 'holds' : 'holds (−)') : 'tie'}</text>`;
    });
    svg.innerHTML = h; bindTips(svg);
    $('#techCI').innerHTML = `<h3>All intervals, ${WN[S.world]} world, ${SUBN[S.subset]} (${n0(ci._buyers)} buyers)</h3><div class="tbl"><table class="t"><tr><th>Difference in AP</th><th class="n">Point</th><th class="n">2.5%</th><th class="n">97.5%</th><th class="n">Replicates &gt; 0</th></tr>` +
      Object.keys(ci).filter((k) => k[0] !== '_').map((k) => { const d = ci[k]; return `<tr><td>${k.split(' - ').map((m) => NAME[m]).join(' − ')}</td><td class="n">${sg(d.diff)}</td><td class="n">${sg(d.lo)}</td><td class="n">${sg(d.hi)}</td><td class="n">${pc(d.share_positive, 1)}</td></tr>`; }).join('') + '</table></div>';
  }

  // ---------- worlds ----------
  function renderWorlds() {
    const svg = $('#worldChart'), Wd = 440, H = 300, L = 50, R = 14, T = 14, B = 40;
    const ms = vis(); const all = []; ms.forEach((m) => WORLDS.forEach((w) => { const s = D.worlds[w].scores[m][S.subset]; if (s) all.push(s.ap); }));
    const lo = Math.floor((Math.min(...all) - 0.01) * 50) / 50, hi = Math.ceil((Math.max(...all) + 0.01) * 50) / 50;
    const x = (i) => L + 20 + i * (Wd - L - R - 40) / 3, y = (v) => T + (hi - v) / (hi - lo) * (H - T - B);
    let h = '';
    for (let k = 0; k <= 4; k++) { const v = lo + k * (hi - lo) / 4; h += `<line class="ax" x1="${L}" x2="${Wd - R}" y1="${y(v)}" y2="${y(v)}" stroke-dasharray="2 4"/><text x="${L - 6}" y="${y(v) + 4}" text-anchor="end">${v.toFixed(2)}</text>`; }
    WORLDS.forEach((w, i) => { h += `<text x="${x(i)}" y="${H - 16}" text-anchor="middle" class="lbl" ${w === S.world ? 'style="fill:var(--ink)"' : ''}>${WN[w]}</text>`; });
    h += `<rect x="${x(WORLDS.indexOf(S.world)) - 26}" y="${T}" width="52" height="${H - T - B}" fill="${css('--blue-soft')}" opacity=".5" rx="6"/>`;
    ms.forEach((m) => {
      const pts = WORLDS.map((w, i) => { const s = D.worlds[w].scores[m][S.subset]; return s ? [x(i), y(s.ap), s.ap, w] : null; }).filter(Boolean);
      h += `<polyline fill="none" stroke="${col(m)}" stroke-width="2.5" points="${pts.map((p) => p[0] + ',' + p[1]).join(' ')}"/>`;
      pts.forEach((p) => { h += `<circle cx="${p[0]}" cy="${p[1]}" r="5.5" fill="${col(m)}" data-tip="${NAME[m]}, ${WN[p[3]]} world: AP ${f3(p[2])}"/>`; });
    });
    svg.innerHTML = h; bindTips(svg);
    const sims = D.sims;
    $('#worldTbl').innerHTML = `<tr><th>World</th><th class="n">Incumbents</th><th class="n">Date right</th><th class="n">Hint</th><th class="n">Fed − alone</th></tr>` + WORLDS.map((w) => {
      const s = D.worlds[w].scores, sim = sims[w], d = s.federated[S.subset] && s.local_only[S.subset] ? s.federated[S.subset].ap - s.local_only[S.subset].ap : NaN;
      return `<tr${w === S.world ? ' style="background:var(--blue-soft)"' : ''}><td>${WN[w]}</td><td class="n">${sim.inc_scale ? '×' + sim.inc_scale : 'none'}</td><td class="n">${sim.INC_RELIABLE ? pc(sim.INC_RELIABLE) : '–'}</td><td class="n">${sim.HINT_TP ? pc(sim.HINT_TP) : '–'}</td><td class="n"><b>${isNaN(d) ? '–' : sg(d)}</b></td></tr>`;
    }).join('');
    $('#techWorlds').innerHTML = `<h3>AP and AUC by world, ${SUBN[S.subset]}</h3><div class="tbl"><table class="t"><tr><th>Model</th>${WORLDS.map((w) => `<th class="n">${WN[w]}<br>AP · AUC</th>`).join('')}</tr>` +
      MODELS.map((m) => `<tr><td>${NAME[m]}</td>${WORLDS.map((w) => { const s = D.worlds[w].scores[m][S.subset]; return `<td class="n">${s ? f3(s.ap) + ' · ' + f3(s.auc) : '–'}</td>`; }).join('')}</tr>`).join('') +
      `</table></div><p class="note">Default assumptions: incumbent on ${Object.entries(D.assumptions.INC_SHARE).map(([k, v]) => `${pc(v)} (${k})`).join(', ')} of awarded pairs; date right ${pc(D.assumptions.INC_RELIABLE)} ±${D.assumptions.INC_NOISE_D} d; relationships on ${pc(D.assumptions.REL_SHARE)} of pairs; hint ${pc(D.assumptions.HINT_TP)}, false hint ${pc(D.assumptions.HINT_FP)}.</p>`;
  }

  // ---------- lead ----------
  function renderLead() {
    const svg = $('#leadChart'), Wd = 720, H = 300, L = 50, R = 14, T = 16, B = 46, ms = vis();
    const keys = Object.keys(D.worlds[S.world].lead.federated); const gw = (Wd - L - R) / keys.length, bw = Math.min(46, (gw - 40) / ms.length);
    const y = (v) => T + (1 - v) * (H - T - B);
    let h = '';
    for (let k = 0; k <= 4; k++) { const v = k / 4; h += `<line class="ax" x1="${L}" x2="${Wd - R}" y1="${y(v)}" y2="${y(v)}" stroke-dasharray="2 4"/><text x="${L - 6}" y="${y(v) + 4}" text-anchor="end">${pc(v)}</text>`; }
    keys.forEach((k, gi) => {
      const gx = L + gi * gw + (gw - bw * ms.length) / 2;
      h += `<text x="${L + gi * gw + gw / 2}" y="${H - 20}" text-anchor="middle" class="lbl">Call ${k.replace('-', '–')} days ahead</text>`;
      ms.forEach((m, mi) => { const b = W().lead[m][k], v = b.tp[S.ti] / Math.max(b.pos, 1); h += `<rect x="${gx + mi * bw}" y="${y(v)}" width="${bw - 4}" height="${y(0) - y(v)}" fill="${col(m)}" rx="3" data-tip="${NAME[m]}: ${pc(v)} of ${n0(b.pos)} calls ${k} days ahead caught at p ≥ ${thr().toFixed(2)}"/>`; });
    });
    svg.innerHTML = h; bindTips(svg);
    const sc = W().scores;
    $('#leadNote').textContent = `All test rows, threshold p ≥ ${thr().toFixed(2)}. Bars are recall within each lead band.`;
    $('#techLead').innerHTML = `<h3>Lead time detail, ${WN[S.world]} world (threshold set for 70% precision)</h3><div class="tbl"><table class="t"><tr><th>Model</th><th class="n">0–60 d</th><th class="n">60–120 d</th><th class="n">120–180 d</th><th class="n">Median lead</th><th class="n">“When” window right</th><th class="n">Chance</th></tr>` +
      MODELS.map((m) => { const s = sc[m].all, r = s.recall_by_lead || {}, w = sc[m].when || {}; return `<tr><td>${NAME[m]}</td><td class="n">${pc(r['0-60d'])}</td><td class="n">${pc(r['60-120d'])}</td><td class="n">${pc(r['120-180d'])}</td><td class="n">${s.median_lead == null ? '–' : Math.round(s.median_lead) + ' d'}</td><td class="n">${pc(w.bucket_accuracy)}</td><td class="n">${pc(w.chance)}</td></tr>`; }).join('') + '</table></div>';
  }

  // ---------- companies ----------
  function renderScatter() {
    const svg = $('#scatter'), Wd = 440, H = 380, L = 50, R = 14, T = 14, B = 46, pcA = W().per_company;
    const ids = Object.keys(pcA.local_only).filter((c) => pcA.local_only[c] != null && pcA[S.cmp][c] != null);
    const vals = ids.flatMap((c) => [pcA.local_only[c], pcA[S.cmp][c]]); const lo = Math.max(0, Math.min(...vals) - 0.03), hi = Math.min(1, Math.max(...vals) + 0.03);
    const x = (v) => L + (v - lo) / (hi - lo) * (Wd - L - R), y = (v) => T + (hi - v) / (hi - lo) * (H - T - B);
    let h = `<line x1="${x(lo)}" y1="${y(lo)}" x2="${x(hi)}" y2="${y(hi)}" stroke="${css('--ink-3')}" stroke-dasharray="5 4"/>`;
    for (let k = 0; k <= 4; k++) { const v = lo + k * (hi - lo) / 4; h += `<text x="${x(v)}" y="${H - 24}" text-anchor="middle">${v.toFixed(2)}</text><text x="${L - 6}" y="${y(v) + 4}" text-anchor="end">${v.toFixed(2)}</text>`; }
    h += `<text x="${(L + Wd) / 2}" y="${H - 4}" text-anchor="middle" class="lbl">AP trained alone</text><text transform="translate(12 ${H / 2}) rotate(-90)" text-anchor="middle" class="lbl">AP ${NAME[S.cmp]}</text>`;
    let up = 0; const SZ = { small: 5, medium: 7, large: 9 };
    ids.forEach((c) => { const a = pcA.local_only[c], b = pcA[S.cmp][c], m = D.companies[c] || {}; if (b > a) up++;
      h += `<circle cx="${x(a)}" cy="${y(b)}" r="${SZ[m.size] || 6}" fill="${col(S.cmp)}" fill-opacity=".75" stroke="${css('--white')}" data-tip="<b>${m.name || c}</b> (${m.size}, ${m.hq}; sells in ${(m.markets || []).join(', ')})<br>Alone ${f3(a)} → ${NAME[S.cmp]} ${f3(b)} (${sg(b - a)})"/>`; });
    svg.innerHTML = h; bindTips(svg);
    $('#scNote').textContent = `${up} of ${ids.length} companies score higher with ${NAME[S.cmp].toLowerCase()} than alone (${WN[S.world]} world). Dot size = company size. Companies are fictional.`;
    $('#techCo').innerHTML = `<h3>Per-company AP, ${WN[S.world]} world</h3><div class="tbl"><table class="t"><tr><th>Company</th><th>Size</th><th>Markets</th>${MODELS.map((m) => `<th class="n">${NAME[m]}</th>`).join('')}<th class="n">Fed − alone</th></tr>` +
      ids.sort((p, q) => (pcA.federated[q] - pcA.local_only[q]) - (pcA.federated[p] - pcA.local_only[p])).map((c) => { const m = D.companies[c] || {};
        return `<tr><td>${m.name || c}</td><td>${m.size || ''}</td><td>${(m.markets || []).join(' ')}</td>${MODELS.map((k) => `<td class="n">${f3(pcA[k][c])}</td>`).join('')}<td class="n"><b>${sg(pcA.federated[c] - pcA.local_only[c])}</b></td></tr>`; }).join('') + '</table></div>';
  }

  // ---------- inside ----------
  const BINS = { d_end: ['already due', '0–30', '30–60', '60–90', '90–120', '120–180', '180–270', '270–720'], d_cycle: ['overdue', '0–30', '30–60', '60–90', '90–180', '180–365'], d_last: ['<90', '90–180', '180–365', '1–2 y', '2+ y'], d_pin: ['<30', '30–90', '90–180', '180–365'] };
  const CT = { d_end: 'Days until the predicted contract end', d_cycle: 'Days until the buyer’s next expected cycle', d_last: 'Days since the buyer’s last call in the category', d_pin: 'Days since an advance notice (PIN)' };
  function barChart(svg, labels, vals, fmt) {
    const Wd = 440, H = 220, L = 10, R = 10, T = 18, B = 44; const ext = Math.max(0.2, ...vals.map(Math.abs)) * 1.15; const zero = T + (H - T - B) / 2;
    const y = (v) => zero - v / ext * (H - T - B) / 2, bw = (Wd - L - R) / vals.length;
    let h = `<line class="ax" x1="${L}" x2="${Wd - R}" y1="${zero}" y2="${zero}"/>`;
    vals.forEach((v, i) => { const x0 = L + i * bw + 4; h += `<rect x="${x0}" y="${Math.min(y(v), zero)}" width="${bw - 8}" height="${Math.abs(y(v) - zero)}" rx="3" fill="${v >= 0 ? col('federated') : css('--bad')}" data-tip="${labels[i]}: ${fmt(v)} log-odds"/>`;
      h += `<text x="${x0 + (bw - 8) / 2}" y="${H - 26}" text-anchor="middle">${labels[i]}</text><text x="${x0 + (bw - 8) / 2}" y="${v >= 0 ? y(v) - 4 : y(v) + 14}" text-anchor="middle" class="lbl">${fmt(v)}</text>`; });
    svg.setAttribute('viewBox', `0 0 ${Wd} ${H}`); svg.innerHTML = h; bindTips(svg);
  }
  function inside() {
    const box = $('#curves'); const fmt = (v) => (v >= 0 ? '+' : '−') + Math.abs(v).toFixed(2);
    Object.keys(BINS).forEach((k) => { const p = el('div', { class: 'panel' }, `<h3>${CT[k]}</h3>`); const s = el('svg', { role: 'img', 'aria-label': CT[k] }); s.setAttributeNS(null, 'viewBox', '0 0 440 220'); p.appendChild(s); box.appendChild(p);
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', CT[k]); p.replaceChild(svg, s); barChart(svg, BINS[k], D.timing_curves[k], fmt); });
    const PN = { is_inc: 'Incumbent', hint: 'Buyer hint', rel: 'Relationship', inc_d_0: 'Due <60 d', inc_d_1: '60–120 d', inc_d_2: '120–180 d', inc_d_3: '>180 d' };
    const pk = Object.keys(D.private_weights); barChart($('#privChart'), pk.map((k) => PN[k] || k), pk.map((k) => D.private_weights[k]), fmt);
    // waterfall
    const v1 = D.worlds.default.scores.v1.all.ap, st = [['v1', v1], ['+ timing curves', D.ablation.public_flat.ap], ['+ per-cell weights', D.ablation.public_hier.ap], ['+ private (sim.)', D.worlds.default.scores.pooled.all.ap]];
    const svg = $('#waterfall'), Wd = 440, H = 260, L = 40, R = 10, T = 16, B = 44, lo = Math.floor(v1 * 50) / 50 - 0.02, hi = Math.ceil(st[3][1] * 50) / 50 + 0.01;
    const y = (v) => T + (hi - v) / (hi - lo) * (H - T - B), bw = (Wd - L - R) / st.length; let h = '';
    for (let k = 0; k <= 4; k++) { const v = lo + k * (hi - lo) / 4; h += `<line class="ax" x1="${L}" x2="${Wd - R}" y1="${y(v)}" y2="${y(v)}" stroke-dasharray="2 4"/><text x="${L - 4}" y="${y(v) + 4}" text-anchor="end">${v.toFixed(2)}</text>`; }
    st.forEach(([n, v], i) => { const prev = i ? st[i - 1][1] : lo, x0 = L + i * bw + 8, top = y(Math.max(v, prev)), bot = i ? y(Math.min(v, prev)) : y(lo);
      h += `<rect x="${x0}" y="${top}" width="${bw - 16}" height="${Math.max(2, bot - top)}" rx="3" fill="${i === 0 ? col('v1') : i === 3 ? col('fed_personal') : col('federated')}" data-tip="${n}: AP ${f3(v)}${i ? ' (' + sg(v - prev) + ')' : ''}"/>`;
      h += `<text x="${x0 + (bw - 16) / 2}" y="${top - 5}" text-anchor="middle" class="lbl">${i ? sg(v - prev) : f3(v)}</text><text x="${x0 + (bw - 16) / 2}" y="${H - 26}" text-anchor="middle">${n}</text>`; });
    svg.innerHTML = h; bindTips(svg);
    const hist = D.worlds[S.world].history;
    $('#techInside').innerHTML = `<h3>Federated training, ${WN[S.world]} world</h3><p class="note">Validation loss per round (best round ${D.worlds[S.world].best_round} of ${hist.length}): ${hist.map((v, i) => `${i + 1}: ${v.toFixed(4)}`).join(' · ')}</p>
      <h3>The ${D.rules.length} rules</h3><p class="note">${D.rules.join(', ')}</p><p class="note">Parameters per horizon: ${n0(D.rows.params_per_horizon)}; horizons 60, 120, 180 days. Training rows: ${n0(D.rows.train)}; test rows: ${n0(D.rows.test)}; companies: ${D.rows.companies}. Public check: call to contract start median ${Math.round(D.calibration_checks.call_to_start_median_days)} days (Viran quotes ${D.calibration_checks.viran_quote_days}).</p>`;
  }

  // ---------- failed ----------
  function failed() {
    const A = D.angle_power, dc = D.doc_cards, w = D.worlds.default.scores.federated.when;
    $('#failedBox').innerHTML = `<div class="panel"><span class="pill">Rejected</span><h3 style="margin-top:8px">“Purchase A leads to purchase B”</h3><p>0 significant pairs at 3-digit or 2-digit CPV level (${n0(A.pairs_tested)} division pairs tested, Benjamini–Hochberg 5%). The best real pair has lift ${A.best_real_pair.lift}.</p><p class="note">Power check: an effect planted into the real data is found when ${A.planted.filter((p) => p.found).map((p) => p.buyers).join(' or ')} buyers carry it, missed at ${A.planted.filter((p) => !p.found).map((p) => p.buyers).join(', ')}. So the zero is real, not a bug.</p></div>
      <div class="panel"><span class="pill">Rejected</span><h3 style="margin-top:8px">Phrases in tender documents</h3><div class="tbl"><table class="t"><tr><th>Phrase</th><th class="n">Fires</th><th class="n">On</th><th class="n">Off</th><th class="n">Lift</th></tr>${Object.entries(dc).map(([k, v]) => `<tr><td>${k.replace('_', ' ')}</td><td class="n">${v.fires}</td><td class="n">${pc(v.precision)}</td><td class="n">${pc(v.control)}</td><td class="n ${v.holds ? 'ok' : 'no'}">${v.lift.toFixed(2)}</td></tr>`).join('')}</table></div></div>
      <div class="panel"><span class="pill">Weak</span><h3 style="margin-top:8px">“When” inside 180 days</h3><p>The three horizons pick the right 60-day window ${pc(w.bucket_accuracy)} of the time, against ${pc(w.chance)} for always guessing the most common window.</p></div>
      <div class="panel"><span class="pill">Caveat</span><h3 style="margin-top:8px">Most of v2’s gain is simulated</h3><p>Of v2’s gain over v1, ${sg(D.ablation.public_hier.ap - D.worlds.default.scores.v1.all.ap)} AP is measured on real public data and ${sg(D.worlds.default.scores.pooled.all.ap - D.ablation.public_hier.ap)} comes from the simulated private signals. The federated-over-alone gain does not depend on them (see Four worlds).</p></div>`;
  }

  function render() { syncControls(); renderScore(); renderThreshold(); renderCI(); renderWorlds(); renderLead(); renderScatter(); const ti = $('#techInside'); if (ti) inside2(); }
  function inside2() { const hist = D.worlds[S.world].history; const n = $('#techInside p'); if (n) n.innerHTML = `Validation loss per round (best round ${D.worlds[S.world].best_round} of ${hist.length}): ${hist.map((v, i) => `${i + 1}: ${v.toFixed(4)}`).join(' · ')}`; }

  function addTechSlots() {
    const add = (after, id) => { const d = el('div', { id, class: 'panel techonly', style: 'margin-top:16px' }); $(after).appendChild(d); };
    add('#score', 'techScore'); add('#ci', 'techCI'); add('#worlds', 'techWorlds'); add('#early', 'techLead'); add('#companies', 'techCo'); add('#inside', 'techInside');
  }
  const st = document.createElement('style'); st.textContent = '.techonly{display:none}body.tech .techonly{display:block}body.tech tr.techonly{display:table-row}body.tech details.techonly{display:block}'; document.head.appendChild(st);

  fetch('data/v2.json').then((r) => r.json()).then((d) => {
    D = d; S.tech = store.get('tr-tech') === '1' || /tech=1/.test(location.hash + location.search);
    addTechSlots(); kpis(); modelCards(); controls(); inside(); failed(); render();
  }).catch((e) => { $('#kpis').innerHTML = `<div class="stat"><b>–</b><span>Could not load data/v2.json (${e.message}).</span></div>`; });
})();
