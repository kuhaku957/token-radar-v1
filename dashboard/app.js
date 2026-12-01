// Token Launch Radar: the page's behaviour. Reads window.RADAR, which main.ts writes from the same
// board it hands in, so the page never restates a figure the board does not carry and never fetches.
//
// Three things a reader does here: scan the ranked radar, narrow it to a slice (watchlist, category,
// chain, or a search term), and open one protocol for the factors behind its implied value and the
// steps to farm it.

(function () {
  'use strict';

  var D = window.RADAR;
  if (!D || !Array.isArray(D.rows)) return;

  var rows = D.rows;
  var bySlug = {};
  for (var i = 0; i < rows.length; i++) bySlug[rows[i].slug] = rows[i];

  var state = { q: '', chip: 'lane:launch', sort: 'rank', sel: null, view: 'split' };

  var $ = function (id) { return document.getElementById(id); };

  // ---------- the address ----------
  //
  // The page reads its state from the query string so a view can be linked to and reopened: ?view=detail
  // focuses one protocol, ?chip=cat:Dexs narrows to a slice, ?q= and ?sort= do what the toolbar does.

  function readAddress() {
    var q = window.location.search.replace(/^\?/, '');
    if (!q) return;
    var pairs = q.split('&');
    for (var i = 0; i < pairs.length; i++) {
      var at = pairs[i].indexOf('=');
      if (at < 0) continue;
      var key = decodeURIComponent(pairs[i].slice(0, at));
      var val = decodeURIComponent(pairs[i].slice(at + 1).replace(/\+/g, ' '));
      if (key === 'q') state.q = val;
      else if (key === 'chip' && val) state.chip = val;
      else if (key === 'sort' && val) state.sort = val;
      else if (key === 'slug' && val) state.sel = val;
      else if (key === 'view' && val) state.view = val;
    }
  }

  // ---------- formatting ----------

  function money(n) {
    if (!isFinite(n)) return '—';
    if (n >= 1e12) return '$' + (n / 1e12).toFixed(2) + 'T';
    if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (n >= 1e6) return '$' + (n / 1e6).toFixed(2) + 'M';
    if (n >= 1e3) return '$' + (n / 1e3).toFixed(1) + 'K';
    return '$' + Math.round(n);
  }

  function pct(n) {
    if (n === null || !isFinite(n)) return '—';
    var s = (n > 0 ? '+' : '') + n.toFixed(1) + '%';
    return s;
  }

  function pctClass(n) {
    if (n === null || !isFinite(n) || n === 0) return '';
    return n > 0 ? 'up' : 'down';
  }

  function days(n) {
    if (n === null || !isFinite(n)) return '—';
    if (n >= 730) return (n / 365).toFixed(1) + 'y';
    if (n >= 60) return Math.round(n / 30) + 'mo';
    return n + 'd';
  }

  function chainLabel(chains) {
    if (!chains || !chains.length) return '—';
    if (chains.length === 1) return chains[0];
    return chains[0] + ' +' + (chains.length - 1);
  }

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined && text !== null) e.textContent = text;
    return e;
  }

  // ---------- the header and the stats ----------

  var totalImplied = rows.reduce(function (a, r) { return a + r.implied_value_usd; }, 0);
  var totalExpected = rows.reduce(function (a, r) { return a + r.expected_value_usd; }, 0);
  var watchRows = rows.filter(function (r) { return r.on_watchlist; }).length;
  var top = rows[0];
  var M = D.model || {};

  $('sub').textContent = 'snapshot as of ' + D.as_of + ' · ' + rows.length + ' launch candidates ranked';

  $('model-name').textContent = M.name || (top ? top.score.model : '—');

  var tf = M.two_fold;
  if (tf) {
    $('model-factors').textContent =
      'held-out R² ' + (tf.a_to_b).toFixed(3) + ' (A→B, n=' + tf.n_a + ') · ' +
      (tf.b_to_a).toFixed(3) + ' (B→A, n=' + tf.n_b + ') · LOO ' + (M.loocv_r2 || 0).toFixed(3);
  }

  if (M.coefficients) {
    var c = M.coefficients;
    $('model-factors').textContent =
      'log mcap = ' + c.b0 + ' + ' + c.b_tvl + '·log TVL ' +
      (c.b_age < 0 ? '− ' : '+ ') + Math.abs(c.b_age) + '·log age ' +
      '+ ' + c.b_chains + '·log₂ chains ' +
      (c.b_growth < 0 ? '− ' : '+ ') + Math.abs(c.b_growth) + '·growth';
  }

  var srcEl = $('src');
  srcEl.textContent = 'source: ' + D.source;

  var stats = [
    ['Protocols ranked', String(rows.length), 'every lane, one fitted model'],
    ['Labelled rows fitted', String(M.n_labelled || 0), 'of ' + (M.n_total || 0) + ' protocols'],
    ['Fit R² / two-fold', (M.r2 || 0).toFixed(3) + ' / ' + ((M.two_fold ? (M.two_fold.a_to_b + M.two_fold.b_to_a) / 2 : 0).toFixed(3)), 'mean held-out, both directions'],
    ['Total implied value', money(totalImplied), 'the board\'s own claim'],
    ['Top implied value', top ? money(top.implied_value_usd) : '—', top ? top.name + ' · ' + top.verdict.kind + ' · p=' + top.launch_probability.toFixed(2) : '']
  ];

  var statBox = $('stats');
  for (var s = 0; s < stats.length; s++) {
    var box = el('div', 'stat');
    box.appendChild(el('div', 'k', stats[s][0]));
    var v = el('div', 'v', stats[s][1]);
    box.appendChild(v);
    box.appendChild(el('div', 'k', stats[s][2]));
    statBox.appendChild(box);
  }

  // ---------- the filter chips ----------

  function chipCounts() {
    var cats = {}, chains = {}, lanes = {};
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      var c = r.category || 'Uncategorised';
      cats[c] = (cats[c] || 0) + 1;
      lanes[r.lane] = (lanes[r.lane] || 0) + 1;
      for (var j = 0; j < r.chains.length; j++) chains[r.chains[j]] = (chains[r.chains[j]] || 0) + 1;
    }
    var topCats = Object.keys(cats).sort(function (a, b) { return cats[b] - cats[a]; }).slice(0, 6);
    var topChains = Object.keys(chains).sort(function (a, b) { return chains[b] - chains[a]; }).slice(0, 4);
    var laneOrder = ['launch', 'trading', 'route', 'receipt', 'company'];
    var laneList = laneOrder.filter(function (l) { return lanes[l]; });
    return { cats: topCats, chains: topChains, lanes: laneList, laneCounts: lanes };
  }

  var counts = chipCounts();
  var chipBox = $('chips');

  function addChip(id, label) {
    var b = el('button', 'chip', label);
    b.type = 'button';
    b.dataset.chip = id;
    if (id === state.chip) b.className = 'chip on';
    b.addEventListener('click', function () {
      state.chip = id;
      var all = chipBox.querySelectorAll('.chip');
      for (var k = 0; k < all.length; k++) all[k].className = 'chip';
      b.className = 'chip on';
      render();
    });
    chipBox.appendChild(b);
  }
  addChip('all', 'All ' + rows.length);
  addChip('watch', 'Watchlist ' + watchRows);
  for (var ln = 0; ln < counts.lanes.length; ln++) {
    addChip('lane:' + counts.lanes[ln], counts.lanes[ln] + ' ' + counts.laneCounts[counts.lanes[ln]]);
  }
  for (var c = 0; c < counts.cats.length; c++) addChip('cat:' + counts.cats[c], counts.cats[c]);
  for (var ch = 0; ch < counts.chains.length; ch++) addChip('chain:' + counts.chains[ch], counts.chains[ch]);

  // ---------- filtering and sorting ----------

  function visible() {
    var q = state.q.toLowerCase();
    var out = rows.filter(function (r) {
      if (state.chip === 'watch' && !r.on_watchlist) return false;
      if (state.chip.indexOf('lane:') === 0 && r.lane !== state.chip.slice(5)) return false;
      if (state.chip.indexOf('cat:') === 0 && (r.category || 'Uncategorised') !== state.chip.slice(4)) return false;
      if (state.chip.indexOf('chain:') === 0 && r.chains.indexOf(state.chip.slice(6)) < 0) return false;
      if (!q) return true;
      if (r.name.toLowerCase().indexOf(q) >= 0) return true;
      if ((r.category || '').toLowerCase().indexOf(q) >= 0) return true;
      if (r.slug.toLowerCase().indexOf(q) >= 0) return true;
      for (var i = 0; i < r.chains.length; i++) if (r.chains[i].toLowerCase().indexOf(q) >= 0) return true;
      return false;
    });

    var sorters = {
      rank: function (a, b) { return a.rank - b.rank; },
      implied: function (a, b) { return b.implied_value_usd - a.implied_value_usd; },
      expected: function (a, b) { return b.expected_value_usd - a.expected_value_usd; },
      odds: function (a, b) { return b.launch_probability - a.launch_probability; },
      tvl: function (a, b) { return b.tvl_usd - a.tvl_usd; },
      growth: function (a, b) { return (b.change_7d === null ? -1e9 : b.change_7d) - (a.change_7d === null ? -1e9 : a.change_7d); },
      age: function (a, b) { return (b.age_days === null ? -1 : b.age_days) - (a.age_days === null ? -1 : a.age_days); }
    };
    return out.sort(sorters[state.sort] || sorters.rank);
  }

  // ---------- the table ----------

  var tbody = $('rows');

  function render() {
    var list = visible();
    tbody.innerHTML = '';

    var frag = document.createDocumentFragment();
    for (var i = 0; i < list.length; i++) {
      var r = list[i];
      var tr = el('tr');
      tr.dataset.slug = r.slug;
      if (r.slug === state.sel) tr.className = 'sel';

      var tdRank = el('td', 'c-rank');
      var rankEl = el('span', 'rank' + (r.rank <= 3 ? ' top' : ''), String(r.rank));
      tdRank.appendChild(rankEl);
      tr.appendChild(tdRank);

      var tdName = el('td', 'c-name');
      var nameEl = el('span', 'name');
      if (r.on_watchlist) nameEl.appendChild(el('span', 'dot'));
      nameEl.appendChild(document.createTextNode(r.name));
      tdName.appendChild(nameEl);
      tr.appendChild(tdName);

      tr.appendChild(el('td', 'c-cat', r.category || 'Uncategorised'));

      var tdLane = el('td', 'c-lane');
      tdLane.appendChild(el('span', 'lane ' + r.lane, r.lane));
      tr.appendChild(tdLane);

      var tdTvl = el('td', 'c-num');
      tdTvl.appendChild(el('span', 'num', money(r.tvl_usd)));
      tr.appendChild(tdTvl);

      var tdG = el('td', 'c-num');
      tdG.appendChild(el('span', 'num ' + pctClass(r.change_7d), pct(r.change_7d)));
      tr.appendChild(tdG);

      var tdAge = el('td', 'c-num');
      tdAge.appendChild(el('span', 'num', days(r.age_days)));
      tr.appendChild(tdAge);

      var tdV = el('td', 'c-num');
      tdV.appendChild(el('span', 'num value', money(r.implied_value_usd)));
      tr.appendChild(tdV);

      var tdP = el('td', 'c-num');
      tdP.appendChild(el('span', 'num odds', r.launch_probability.toFixed(2)));
      tr.appendChild(tdP);

      var tdE = el('td', 'c-num');
      tdE.appendChild(el('span', 'num exp', money(r.expected_value_usd)));
      tr.appendChild(tdE);

      var tdV = el('td', 'c-verdict');
      tdV.appendChild(el('span', 'verdict ' + r.verdict.kind.replace(/ /g, '-'), r.verdict.kind));
      tr.appendChild(tdV);

      var tdI = el('td', 'c-integrity');
      var ib = el('div', 'ibar');
      var ifill = el('div', 'ifill');
      ifill.style.width = Math.round(r.integrity.score * 100) + '%';
      if (r.integrity.score < 1) ifill.className = 'ifill part';
      ib.appendChild(ifill);
      tdI.appendChild(ib);
      tr.appendChild(tdI);

      frag.appendChild(tr);
    }
    tbody.appendChild(frag);

    $('shown').textContent = list.length + ' of ' + rows.length;
    $('empty').hidden = list.length > 0;

    if (!state.sel && list.length) select(list[0].slug);
    else if (state.sel) select(state.sel);
    applyView();
  }

  tbody.addEventListener('click', function (e) {
    var tr = e.target;
    while (tr && tr.tagName !== 'TR') tr = tr.parentNode;
    if (tr && tr.dataset.slug) select(tr.dataset.slug);
  });

  // ---------- the detail view ----------

  /** What each lane means, in one line, under the open protocol's name. */
  var LANE_NOTE = {
    launch: 'records no token and is not a product of one that trades — the radar\'s own claim',
    trading: 'already trades, so its mcap is known and the model is scored against it',
    route: 'a bridge: it moves an asset rather than issuing one',
    receipt: 'a staking or restaking venue: a claim on an asset that already trades',
    company: 'a centralised exchange: a firm, not a protocol awaiting a launch',
  };

  function factorBar(label, value, max, fmt) {
    var row = el('div', 'factor');
    row.appendChild(el('div', 'fl', label));
    var bar = el('div', 'bar');
    var fill = el('div', 'fill' + (value < max * 0.5 ? ' low' : ''));
    fill.style.width = Math.max(2, Math.min(100, (value / max) * 100)) + '%';
    bar.appendChild(fill);
    row.appendChild(bar);
    row.appendChild(el('div', 'fv', fmt));
    return row;
  }

  function select(slug) {
    var r = bySlug[slug];
    if (!r) return;
    state.sel = slug;

    var trs = tbody.querySelectorAll('tr');
    for (var i = 0; i < trs.length; i++) {
      trs[i].className = trs[i].dataset.slug === slug ? 'sel' : '';
    }

    $('detail-empty').hidden = true;
    var box = $('detail-body');
    box.hidden = false;
    box.innerHTML = '';

    var head = el('div', 'd-head');
    head.appendChild(el('div', 'd-rank', 'RANK ' + r.rank + (r.on_watchlist ? ' · ON THE WATCHLIST' : ' · FOUND BELOW THE FLOOR')));
    head.appendChild(el('h2', 'd-name', r.name));
    head.appendChild(el('div', 'd-meta', (r.category || 'Uncategorised') + ' · ' + chainLabel(r.chains)));
    var laneLine = el('div', 'd-lane');
    laneLine.appendChild(el('span', 'lane ' + r.lane, r.lane));
    laneLine.appendChild(el('span', 'd-lane-note', LANE_NOTE[r.lane] || ''));
    head.appendChild(laneLine);
    box.appendChild(head);

    var val = el('div', 'd-value');
    val.appendChild(el('span', 'big', money(r.implied_value_usd)));
    val.appendChild(el('span', 'lbl', 'implied value · × ' + r.launch_probability.toFixed(2) + ' launch odds = ' + money(r.expected_value_usd) + ' expected'));
    box.appendChild(val);

    var kvSec = el('div', 'd-sec');
    kvSec.appendChild(el('h3', 'Inputs from the snapshot'));
    var dl = el('dl', 'kv');
    var pairs = [
      ['TVL', money(r.tvl_usd)],
      ['7-day change', pct(r.change_7d)],
      ['Chains', String(r.chains.length)],
      ['Listed', r.listed_at || 'unreported'],
      ['No token for', days(r.age_days)],
      ['Token on record', 'none']
    ];
    for (var p = 0; p < pairs.length; p++) {
      dl.appendChild(el('dt', null, pairs[p][0]));
      dl.appendChild(el('dd', null, pairs[p][1]));
    }
    kvSec.appendChild(dl);
    box.appendChild(kvSec);

    var fs = el('div', 'd-sec');
    fs.appendChild(el('h3', 'The value model, term by term'));
    var factors = el('div', 'factors');
    factors.appendChild(factorBar('log TVL', r.score.log_tvl, 30, r.score.log_tvl.toFixed(2)));
    factors.appendChild(factorBar('log age', r.score.log_age, 9, r.score.log_age.toFixed(2)));
    factors.appendChild(factorBar('log₂ chains', r.score.log2_chains, 4, r.score.log2_chains.toFixed(2)));
    factors.appendChild(factorBar('growth (clamped)', r.score.growth_clamped + 0.5, 1.5, r.score.growth_clamped.toFixed(3)));
    factors.appendChild(factorBar('category intercept', r.score.category_intercept + 0.6, 1.2, r.score.category_intercept.toFixed(3)));
    fs.appendChild(factors);
    box.appendChild(fs);

    var os = el('div', 'd-sec');
    os.appendChild(el('h3', 'Launch odds'));
    var of = el('div', 'factors');
    of.appendChild(factorBar('category prior', r.score.odds_prior, 1, r.score.odds_prior.toFixed(3)));
    of.appendChild(factorBar('age term', r.score.odds_age_term + 2, 4, r.score.odds_age_term.toFixed(3)));
    of.appendChild(factorBar('growth term', r.score.odds_growth_term + 0.6, 1.2, r.score.odds_growth_term.toFixed(3)));
    os.appendChild(of);
    box.appendChild(os);

    var plan = el('div', 'd-sec');
    plan.appendChild(el('h3', 'Verdict: ' + r.verdict.kind));
    var vbox = el('div', 'vbox');
    vbox.appendChild(el('p', 'vnote', r.verdict.note));
    var vdl = el('dl', 'kv');
    var vpairs = [
      ['Expected value', money(r.expected_value_usd)],
      ['Implied value', money(r.implied_value_usd)],
      ['Launch odds', r.launch_probability.toFixed(3)],
      ['Value per $1 TVL', (r.verdict.ratio * 100).toFixed(1) + '¢'],
      ['Capital locked', money(r.verdict.capital)],
      ['Hold', r.verdict.hold_days + ' days'],
      ['Record complete', Math.round(r.integrity.score * 100) + '%' + (r.integrity.missing.length ? ' · missing ' + r.integrity.missing.join(', ') : '')]
    ];
    for (var vp = 0; vp < vpairs.length; vp++) {
      vdl.appendChild(el('dt', null, vpairs[vp][0]));
      vdl.appendChild(el('dd', null, vpairs[vp][1]));
    }
    vbox.appendChild(vdl);
    plan.appendChild(vbox);
    box.appendChild(plan);

    var plan2 = el('div', 'd-sec');
    plan2.appendChild(el('h3', 'How to farm it: ' + r.farm_steps.length + ' steps'));
    var ol = el('ol', 'steps');
    for (var st = 0; st < r.farm_steps.length; st++) {
      var text = r.farm_steps[st];
      var li = el('li');
      var at = text.indexOf(' Cost: ');
      if (at > 0) {
        li.appendChild(document.createTextNode(text.slice(0, at)));
        var rest = text.slice(at + 7);
        var tt = rest.indexOf(' Time: ');
        var costStr = tt > 0 ? rest.slice(0, tt) : rest;
        var timeStr = tt > 0 ? rest.slice(tt + 7).replace(/\.$/, '') : '';
        li.appendChild(el('span', 'cost', 'Cost: ' + costStr + ' · Time: ' + timeStr));
      } else {
        li.textContent = text;
      }
      ol.appendChild(li);
    }
    plan2.appendChild(ol);
    box.appendChild(plan2);
  }

  // ---------- wiring ----------

  $('search').value = state.q;

  $('search').addEventListener('input', function (e) {
    state.q = e.target.value;
    render();
  });

  var sorts = document.querySelectorAll('.sort');
  function paintSorts() {
    for (var j = 0; j < sorts.length; j++) {
      sorts[j].className = sorts[j].dataset.sort === state.sort ? 'sort on' : 'sort';
    }
  }
  for (var k = 0; k < sorts.length; k++) {
    sorts[k].addEventListener('click', function (e) {
      state.sort = e.currentTarget.dataset.sort;
      paintSorts();
      render();
    });
  }

  function paintChips() {
    var all = chipBox.querySelectorAll('.chip');
    for (var i = 0; i < all.length; i++) {
      all[i].className = all[i].dataset.chip === state.chip ? 'chip on' : 'chip';
    }
  }

  /** ?view=detail hides the table and gives the whole width to the open protocol. */
  function applyView() {
    var detail = state.view === 'detail' && state.sel;
    document.body.className = detail ? 'view-detail' : '';
  }

  readAddress();
  paintChips();
  paintSorts();
  render();
  applyView();
})();
