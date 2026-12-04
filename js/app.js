// 画面とユーザー操作
(function () {
  'use strict';

  const { Sim, DRUGS, INTERACTIONS, COLLATERAL } = window.PuyuSim;
  const $ = (id) => document.getElementById(id);
  const dish = $('dish');

  const ui = {
    td: $('td'), lag: $('lag'), cv: $('cv'), mut: $('mut'), speed: $('speed'),
    size: $('size'), nut: $('nut'), culture: $('culture'),
    tdOut: $('tdOut'), lagOut: $('lagOut'), cvOut: $('cvOut'), mutOut: $('mutOut'), nutOut: $('nutOut'),
    count: $('count'), time: $('time'), deaths: $('deaths'),
    measuredTd: $('measuredTd'), drawer: $('drawer'), drawerToggle: $('drawerToggle'),
    phase: $('phase'), banner: $('banner'), selChip: $('selChip'), toolHint: $('toolHint'),
    playBtn: $('playBtn'), resetBtn: $('resetBtn'),
    axisLog: $('axisLog'), axisLin: $('axisLin'), fitColony: $('fitColony'), fitDish: $('fitDish'),
    chartLegend: $('chartLegend'), treeSummary: $('treeSummary'), tierLegend: $('tierLegend'),
    doseAmt: $('doseAmt'), doseOut: $('doseOut'), dosePattern: $('dosePattern'),
    doseNow: $('doseNow'), doseEvery: $('doseEvery'), doseSchedule: $('doseSchedule'),
    scheduleList: $('scheduleList'), drugFixed: $('drugFixed'),
    bannerText: $('bannerText'), bannerClose: $('bannerClose'),
    shotBtn: $('shotBtn'), shotMenu: $('shotMenu'), shotView: $('shotView'), shotWhole: $('shotWhole'),
    labelMode: $('labelMode'), plantKind: $('plantKind'),
    layerBtn: $('layerBtn'), layerMenu: $('layerMenu'),
    rankBody: $('rankBody'), rankDetail: $('rankDetail'), rankSummary: $('rankSummary'),
    sheet: $('sheet'), sheetHandle: $('sheetHandle'), comboTable: $('comboTable'), collateralTable: $('collateralTable'), persist: $('persist'),
  };

  // シミュレーションが参照する設定（UI から直接書き換える）
  const cfg = {};
  function readCfg() {
    cfg.td = +ui.td.value;
    cfg.lag = +ui.lag.value;
    cfg.cv = +ui.cv.value;
    cfg.mutation = 10 ** +ui.mut.value;
    cfg.speed = +ui.speed.value;
    cfg.nutrient = +ui.nut.value;
    cfg.liquid = ui.culture.value === 'liquid';
    cfg.drugFixed = ui.drugFixed.checked;
    cfg.persist = ui.persist.checked;
  }

  let renderer;
  try {
    renderer = new window.PuyuRenderer(dish);
  } catch (e) {
    ui.banner.hidden = false;
    ui.bannerText.textContent = `このブラウザでは表示できません（${e.message}）`;
    throw e;
  }
  const { TIERS } = window.PuyuEmoji;

  let sim, running = false, tool = 'look', logAxis = true, lastPlantT = 0;
  // 方眼紙に増殖曲線を描くか（🧫 層 メニューで切り替え）
  let showChart = true;
  try { showChart = localStorage.getItem('puyuyu.showChart') !== '0'; } catch (e) { /* 無視 */ }
  let bannerDismissed = false;
  let selected = null, selOnly = false, selMask = null, selKey = '';
  const cam = { x: 0, y: 0, spp: 0.05, follow: 'colony' };
  // 画面の形: 縦長（スマホ）はパネルを下から引き出す。それ以外は右の引き出しパネル
  const sheetMQ = window.matchMedia('(max-width: 900px) and (orientation: portrait)');
  const isSheet = () => sheetMQ.matches;
  const appEl = document.querySelector('.app');
  let drawerOpen = true;

  // ---------- 投与の設定（物質ごとに量を覚えておく） ----------
  // スライダーは log2。薬剤は MIC の倍率、栄養は「最初の栄養」と同じ単位
  const doseLevel = { food: 0, 0: 2, 1: 2, 2: 2, phage: 2, temp: 2, pred: 2 };
  let doseWhat = 0;
  const isPhage = (v) => v === 'phage' || v === 'temp' || v === 'pred'; // 1マスあたりの数で撒くもの
  const parseWhat = (v) => (v === 'food' || isPhage(v) ? v : +v);
  // ファージは「1マスあたりの粒子数」。スライダーの値から 1/32〜8 個
  const doseAmount = (what) => 2 ** doseLevel[what] / (isPhage(what) ? 8 : 1);
  const whatInfo = (what) => (what === 'food'
    ? { icon: '🍬', name: '栄養', desc: '🥺 のごはん。足りないと増えられず、尽きると飢えて死ぬ。', color: '#6b9b6b' }
    : what === 'phage' ? window.PuyuSim.PHAGE : what === 'temp' ? window.PuyuSim.TEMPERATE
      : what === 'pred' ? window.PuyuSim.PREDATOR : DRUGS[what]);
  const fmtAmount = (what, a) => (what === 'food' ? `${+a.toFixed(2)}`
    : what === 'pred' ? `${+a.toPrecision(2)}匹/マス` : isPhage(what) ? `${+a.toPrecision(2)}個/マス` : `MIC×${+a.toFixed(2)}`);

  function reset() {
    readCfg();
    sim = new Sim(+ui.size.value, cfg);
    const c = sim.L / 2;
    sim.plant(c - 0.5, c - 0.5);
    lastPlantT = 0;
    sim.census();
    sim.sample();
    setRunning(false);
    setFollow('colony');
    select(null);
    bannerDismissed = false;
    ui.banner.hidden = true;
    renderSchedules();
    updateStats(true);
  }

  // ---------- カメラ ----------
  function setFollow(mode) {
    cam.follow = mode;
    ui.fitColony.classList.toggle('on', mode === 'colony');
    ui.fitDish.classList.toggle('on', mode === 'dish');
  }

  // シャーレを見せる範囲（キャンバスのうち、引き出しパネルに隠れていない部分）
  function viewBox() {
    const r = dish.getBoundingClientRect();
    let w = r.width;
    if (!isSheet() && drawerOpen) w = Math.max(r.width * 0.4, ui.drawer.getBoundingClientRect().left - r.left - 10);
    return { r, w, h: r.height, cx: w / 2, cy: r.height / 2 };
  }

  // 方眼紙に描く増殖曲線の場所（ワールド座標）。横長の画面ではシャーレの右、縦長では下
  function chartRect() {
    const v = viewBox(), L = sim.L;
    if (v.w >= v.h) {
      const W = L * 1.15, H = L * 0.72;
      return { x0: L * 1.08, y0: L / 2 - H / 2, x1: L * 1.08 + W, y1: L / 2 + H / 2, wide: true };
    }
    return { x0: 0, y0: L * 1.06, x1: L, y1: L * 1.06 + L * 0.66, wide: false };
  }
  // シャーレと増殖曲線をまとめて囲む範囲
  function wholeBox() {
    const m = 6;
    if (!showChart) return { x0: -m, y0: -m, x1: sim.L + m, y1: sim.L + m };
    const c = chartRect();
    return { x0: Math.min(-m, c.x0 - m), y0: Math.min(-m, c.y0 - m), x1: Math.max(sim.L + m, c.x1 + m), y1: Math.max(sim.L + m, c.y1 + m) };
  }

  function updateCamera(snap) {
    const v = viewBox(), r = v.r;
    const px = Math.min(v.w, v.h) * 0.96;
    let tx, ty, span;
    if (cam.follow === 'dish') {
      // シャーレと方眼紙の増殖曲線をまとめて見せる
      // 上（縮尺・段階）と下（道具・数値）の部品の分だけ余白を空ける
      const b = wholeBox();
      const top = 40, bottom = isSheet() ? 128 : 70, hh = Math.max(100, v.h - top - bottom);
      tx = (b.x0 + b.x1) / 2;
      ty = (b.y0 + b.y1) / 2;
      span = Math.max((b.x1 - b.x0) * px / (v.w * 0.96), (b.y1 - b.y0) * px / hh);
      v.cy = top + hh / 2;
    } else if (cam.follow === 'colony' && !sim.bbox) {
      tx = ty = sim.L / 2;
      span = sim.L + 8;
    } else if (cam.follow === 'colony') {
      const b = sim.bbox;
      tx = (b.x0 + b.x1 + 1) / 2;
      ty = (b.y0 + b.y1 + 1) / 2;
      span = Math.max(b.x1 - b.x0 + 1, b.y1 - b.y0 + 1, 3) * 1.35 + 2;
      span = Math.min(span, sim.L + 8);
    } else return;
    const tspp = span / px;
    const k = snap ? 1 : tspp > cam.spp ? 0.3 : 0.08; // 引くときは速く
    cam.spp += (tspp - cam.spp) * k;
    // 見せる範囲の中央に来るように、キャンバスの中央からずらす
    tx -= (v.cx - r.width / 2) * cam.spp;
    ty -= (v.cy - r.height / 2) * cam.spp;
    cam.x += (tx - cam.x) * k;
    cam.y += (ty - cam.y) * k;
  }

  function toWorld(ev) {
    const r = dish.getBoundingClientRect();
    return {
      x: cam.x + (ev.clientX - r.left - r.width / 2) * cam.spp,
      y: cam.y + (ev.clientY - r.top - r.height / 2) * cam.spp,
    };
  }

  // ---------- シャーレの操作 ----------
  // 1本指（マウス）: 道具を使う（🔍 なら移動）
  // 2本指: ピンチで拡大縮小＋移動（どの道具でも）
  const clampSpp = (v) => { const b = wholeBox(); return Math.min(Math.max(v, 0.012), (Math.max(b.x1 - b.x0, b.y1 - b.y0) + 40) / 200); };
  const pointers = new Map();
  let drag = null, pinch = null;

  function startPinch() {
    const [a, b] = [...pointers.values()];
    const r = dish.getBoundingClientRect();
    const cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2;
    pinch = {
      d0: Math.hypot(a.x - b.x, a.y - b.y) || 1,
      spp0: cam.spp,
      // 指の中心にあるワールド座標（ここが指の下に留まるように動かす）
      wx: cam.x + (cx - r.left - r.width / 2) * cam.spp,
      wy: cam.y + (cy - r.top - r.height / 2) * cam.spp,
    };
  }

  dish.addEventListener('pointerdown', (ev) => {
    dish.setPointerCapture(ev.pointerId);
    pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    if (pointers.size === 1) {
      drag = { x: ev.clientX, y: ev.clientY, lastApply: 0, pending: 0 };
      if (ev.pointerType === 'touch' && tool !== 'look') {
        // タッチでは少し待つ：すぐ2本目の指が来たらピンチなので、薬や栄養をまかない
        const at = { clientX: ev.clientX, clientY: ev.clientY };
        drag.pending = setTimeout(() => { if (drag) { drag.pending = 0; applyTool(at, true); } }, 90);
      } else {
        applyTool(ev, true);
      }
    } else if (pointers.size === 2) {
      if (drag) clearTimeout(drag.pending);
      drag = null; // 筆やドラッグ移動は中断してピンチに切り替える
      startPinch();
    }
  });
  dish.addEventListener('pointermove', (ev) => {
    if (!pointers.has(ev.pointerId)) return;
    pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    if (pinch && pointers.size >= 2) {
      const [a, b] = [...pointers.values()];
      const r = dish.getBoundingClientRect();
      const cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2;
      cam.spp = clampSpp(pinch.spp0 * pinch.d0 / (Math.hypot(a.x - b.x, a.y - b.y) || 1));
      cam.x = pinch.wx - (cx - r.left - r.width / 2) * cam.spp;
      cam.y = pinch.wy - (cy - r.top - r.height / 2) * cam.spp;
      setFollow(null);
      return;
    }
    if (!drag) return;
    if (tool === 'look') {
      cam.x -= (ev.clientX - drag.x) * cam.spp;
      cam.y -= (ev.clientY - drag.y) * cam.spp;
      drag.x = ev.clientX; drag.y = ev.clientY;
      setFollow(null);
    } else if (!drag.pending) {
      applyTool(ev, false);
    }
  });
  const endPointer = (ev) => {
    pointers.delete(ev.pointerId);
    if (pointers.size >= 2) { startPinch(); return; }
    if (pinch) {
      pinch = null;
      // ピンチの後に残った指では、🔍 のときだけ移動を続ける（勝手に薬をまかない）
      const rest = [...pointers.values()][0];
      drag = rest && tool === 'look' ? { x: rest.x, y: rest.y, lastApply: 0 } : null;
      return;
    }
    if (pointers.size === 0) {
      // すぐ指を離した「タップ」は待たずにその場で適用する
      if (drag && drag.pending) { clearTimeout(drag.pending); drag.pending = 0; applyTool(ev, true); }
      drag = null;
    }
  };
  dish.addEventListener('pointerup', endPointer);
  dish.addEventListener('pointercancel', endPointer);
  dish.addEventListener('wheel', (ev) => {
    ev.preventDefault();
    const before = toWorld(ev);
    cam.spp = clampSpp(cam.spp * Math.exp(ev.deltaY * 0.0015));
    const after = toWorld(ev);
    cam.x += before.x - after.x;
    cam.y += before.y - after.y;
    setFollow(null);
  }, { passive: false });

  function applyTool(ev, first) {
    if (tool === 'look') return;
    const p = toWorld(ev);
    const now = performance.now();
    if (!first && now - drag.lastApply < 60) return;
    drag.lastApply = now;
    if (tool === 'plant') {
      if (first && sim.plant(Math.floor(p.x), Math.floor(p.y), undefined, ui.plantKind.value)) {
        lastPlantT = sim.t;
        sim.census();
        bannerDismissed = false;
        ui.banner.hidden = true;
      }
      return;
    }
    const what = parseWhat(tool);
    const brush = Math.max(12, sim.L / 24);
    sim.drop(what, p.x, p.y, doseAmount(what) * (first ? 1 : 0.35), brush);
  }

  function setTool(t) {
    tool = t;
    document.querySelectorAll('[data-tool]').forEach((x) => x.classList.toggle('on', x.dataset.tool === t));
    dish.className = `tool-${t === 'look' || t === 'plant' ? t : 'brush'}`;
    if (t !== 'look' && t !== 'plant') setDoseWhat(parseWhat(t));
    updateToolHint();
  }

  function updateToolHint() {
    let text = '';
    ui.plantKind.hidden = tool !== 'plant';
    if (tool === 'plant') text = 'クリックした場所に、選んだ品種の新しい勢力を植える';
    else if (tool !== 'look') {
      const what = parseWhat(tool);
      const info = whatInfo(what);
      text = `${info.icon} ${info.name} ${fmtAmount(what, doseAmount(what))} を撒く（量は 💉 投与 タブで）`;
    }
    ui.toolHint.textContent = text;
  }

  document.querySelectorAll('[data-tool]').forEach((b) => b.addEventListener('click', () => setTool(b.dataset.tool)));

  // ---------- 投与タブ ----------
  function setDoseWhat(what) {
    doseWhat = what;
    document.querySelectorAll('#doseWhat button').forEach((b) => b.classList.toggle('on', parseWhat(b.dataset.what) === what));
    ui.doseAmt.value = doseLevel[what];
    updateDoseLabel();
  }
  function updateDoseLabel() {
    ui.doseOut.textContent = fmtAmount(doseWhat, doseAmount(doseWhat));
    updateToolHint();
  }
  document.querySelectorAll('#doseWhat button').forEach((b) => b.addEventListener('click', () => setDoseWhat(parseWhat(b.dataset.what))));
  ui.doseAmt.addEventListener('input', () => { doseLevel[doseWhat] = +ui.doseAmt.value; updateDoseLabel(); });
  ui.doseNow.addEventListener('click', () => sim.dose(doseWhat, ui.dosePattern.value, doseAmount(doseWhat)));
  ui.doseSchedule.addEventListener('click', () => {
    sim.addSchedule(doseWhat, ui.dosePattern.value, doseAmount(doseWhat), +ui.doseEvery.value);
    renderSchedules();
  });
  ui.drugFixed.addEventListener('change', readCfg);
  ui.persist.addEventListener('change', readCfg);

  function renderSchedules() {
    ui.scheduleList.innerHTML = '';
    sim.schedules.forEach((sc, i) => {
      const info = whatInfo(sc.what);
      const li = document.createElement('li');
      const pattern = ui.dosePattern.querySelector(`option[value="${sc.pattern}"]`).textContent;
      const every = ui.doseEvery.querySelector(`option[value="${sc.every}"]`).textContent;
      li.innerHTML = `<span>${info.icon} ${info.name} ${fmtAmount(sc.what, sc.amount)} ・ ${pattern} ・ ${every}</span>`;
      const del = document.createElement('button');
      del.textContent = '✕';
      del.title = 'この定期投与をやめる';
      del.addEventListener('click', () => { sim.schedules.splice(i, 1); renderSchedules(); });
      li.appendChild(del);
      ui.scheduleList.appendChild(li);
    });
  }

  // ---------- 系統の選択 ----------
  const tree = new window.PuyuTree.Tree($('tree'), $('treeTip'), (id) => select(id), (range) => {
    const span = range.mode === 'last' ? range.span : range.mode === 'all' ? 0 : -1;
    document.querySelectorAll('#treeRange button').forEach((b) => b.classList.toggle('on', +b.dataset.span === span));
  });
  document.querySelectorAll('#treeRange button').forEach((b) => b.addEventListener('click', () => {
    const span = +b.dataset.span;
    tree.setRange(span ? 'last' : 'all', span);
  }));

  // 系統を選ぶ。系統樹からは子孫ごと、順位からはその系統だけをシャーレ上で目立たせる
  function select(id, only = false) {
    selected = id;
    selOnly = id != null && only;
    selKey = '';
    if (id == null) {
      selMask = null;
      ui.selChip.hidden = true;
    } else {
      const s = sim.strains[id];
      ui.selChip.hidden = false;
      ui.selChip.textContent = `${TIERS[s.tier]} 系統#${id}${selOnly ? '' : ' の子孫'} を強調中 ✕`;
    }
    if (!$('tree').closest('.panel').hidden) tree.draw(sim, selected);
    renderRanking();
  }
  ui.selChip.addEventListener('click', () => select(null));

  function currentSelMask() {
    if (selected == null) return null;
    const key = `${selected}:${selOnly}:${sim.strains.length}`;
    if (key !== selKey) {
      if (selOnly) { selMask = new Uint8Array(sim.strains.length); selMask[selected] = 1; }
      else selMask = sim.descendants(selected);
      selKey = key;
    }
    return selMask;
  }

  // ---------- 🏆 順位（系統の上位10） ----------
  const RANK_N = 10;
  const rankRows = [];
  for (let r = 0; r < RANK_N; r++) {
    const tr = document.createElement('tr');
    tr.innerHTML = '<td class="no"></td><td class="fac"><i></i><b></b></td><td class="num n"></td>' +
      '<td class="share"><span class="sbar"><span></span></span><small></small></td><td class="num trend"></td><td class="tr"></td>';
    tr.hidden = true;
    ui.rankBody.appendChild(tr);
    rankRows.push(tr);
  }
  // 行は作ったまま中身だけ書き換えるので、更新の途中でも押せる
  ui.rankBody.addEventListener('click', (ev) => {
    const tr = ev.target.closest('tr');
    if (!tr || tr.hidden) return;
    const id = +tr.dataset.id;
    if (id === selected && selOnly) select(null); else select(id, true);
  });

  // 1時間前と比べるため、系統ごとの個体数を5分おきに控えておく
  let rankSnaps = [];
  function snapStrains() {
    const last = rankSnaps[rankSnaps.length - 1];
    if (last && sim.t < last.t) rankSnaps = [];                 // リセットされた
    else if (last && sim.t - last.t < 5) return;
    rankSnaps.push({ t: sim.t, c: Float64Array.from(sim.strains, (s) => s.count) });
    while (rankSnaps.length > 2 && rankSnaps[1].t <= sim.t - 60) rankSnaps.shift();
  }
  function strainCountAgo(min) {
    for (let i = rankSnaps.length - 1; i >= 0; i--) if (rankSnaps[i].t <= sim.t - min) return rankSnaps[i].c;
    return null;
  }

  function renderRanking() {
    snapStrains();
    if ($('rankBody').closest('.panel').hidden) return;
    const { TRAITS } = window.PuyuSim;
    const list = sim.strains.filter((s) => s.count > 0).sort((a, b) => b.count - a.count);
    const ago = strainCountAgo(60);
    const total = Math.max(1, sim.alive);
    ui.rankSummary.textContent = `生きている系統 ${list.length} / これまで ${sim.strains.length}` +
      (list.length > RANK_N ? ` ・ 上位${RANK_N}を表示` : '');
    rankRows.forEach((tr, r) => {
      const s = list[r];
      tr.hidden = !s;
      if (!s) return;
      tr.dataset.id = s.id;
      tr.classList.toggle('on', s.id === selected);
      tr.style.setProperty('--c', window.PuyuChart.factionColor(s.faction));
      const c = tr.children;
      c[0].textContent = r + 1;
      c[1].querySelector('b').textContent = `${TIERS[s.tier]} #${s.id}`;
      c[2].textContent = fmtCount(s.count);
      c[3].querySelector('.sbar > span').style.width = `${(100 * s.count) / total}%`;
      c[3].querySelector('small').textContent = `${((100 * s.count) / total).toFixed(1)}%`;
      if (!ago) { c[4].textContent = '—'; c[4].className = 'num trend'; } else {
        const before = ago[s.id];
        if (before === undefined) { c[4].textContent = '新'; c[4].className = 'num trend up'; } else {
          const d = s.count - before;
          c[4].textContent = d === 0 ? '±0' : `${d > 0 ? '+' : '−'}${fmtCount(Math.abs(d))}`;
          c[4].className = `num trend ${d > 0 ? 'up' : d < 0 ? 'down' : ''}`;
        }
      }
      c[5].textContent = window.PuyuTree.micLabel(s) || '—';
    });
    // 選んだ系統の詳細
    ui.rankDetail.hidden = selected == null;
    if (selected == null) return;
    const s = sim.strains[selected];
    const rank = list.indexOf(s) + 1;
    const head = `<div class="head" style="--c:${window.PuyuChart.factionColor(s.faction)}"><b>${TIERS[s.tier]} 系統#${s.id}</b>` +
      `<span class="muted"> ・ 勢力${s.faction}` + (rank ? ` ・ ${rank}位` : '') + ` ・ ${fmtTime(s.born)}に生まれた</span></div>`;
    if (s.count <= 0) {
      ui.rankDetail.innerHTML = head + `<p class="muted">${s.died != null ? fmtTime(s.died) + 'に' : ''}絶滅しました（最大 ${fmtCount(s.peak)}）。</p>`;
      return;
    }
    const kids = sim.descendants(s.id);
    let kidN = 0, kidAlive = 0;
    for (let k = 0; k < kids.length; k++) if (kids[k] && k !== s.id) { kidN++; if (sim.strains[k].count > 0) kidAlive++; }
    const parent = s.parent >= 0 ? sim.strains[s.parent] : null;
    ui.rankDetail.innerHTML = head +
      `<dl>` +
      `<dt>個体数</dt><dd>${fmtCount(s.count)}（最大 ${fmtCount(s.peak)}）</dd>` +
      `<dt>親</dt><dd>${parent ? `${TIERS[parent.tier]} #${parent.id}` : '植えた🥺'}</dd>` +
      `<dt>子孫</dt><dd>${kidN ? `${kidN}系統（生きている ${kidAlive}）` : 'まだいない'}</dd>` +
      `<dt>耐性</dt><dd>${DRUGS.map((d, k) => `${d.icon}×${s.mic[k] < 1 ? s.mic[k].toFixed(2) : s.mic[k].toFixed(1)}`).join('　')}</dd>` +
      `<dt>性質</dt><dd>${Object.keys(TRAITS).filter((k) => s[k]).map((k) => `${TRAITS[k].icon}${TRAITS[k].name}`).join('　') || 'なし'}</dd>` +
      `</dl>`;
  }

  // ---------- 表示 ----------
  const fmtCount = (n) => {
    n = Math.round(n);
    if (n < 1e4) return n.toLocaleString('ja-JP');
    if (n < 1e8) return `${(n / 1e4).toFixed(n < 1e5 ? 2 : 1)}万`;
    return `${(n / 1e8).toFixed(2)}億`;
  };
  const fmtTime = (min) => {
    const m = Math.floor(min);
    return m < 60 ? `${m}分` : `${Math.floor(m / 60)}時間${m % 60}分`;
  };

  let lastSlow = 0;
  function updateStats(force) {
    ui.count.innerHTML = fmtCount(sim.alive) + (sim.dormant > 0 ? ` <small title="うち休眠中（😔 持続菌）">😔${fmtCount(sim.dormant)}</small>` : '');
    ui.time.textContent = fmtTime(sim.t);
    ui.deaths.textContent = fmtCount(sim.deaths);
    checkAchievements();

    const mu = sim.growthRate(cfg.td);
    const ratio = mu * cfg.td;
    ui.measuredTd.textContent = mu > 1e-3 ? `${(1 / mu).toFixed(1)}分` : mu < -1e-3 ? `半減${(-1 / mu).toFixed(0)}分` : '—';

    let phase, cls;
    if (sim.alive === 0) { phase = '全滅'; cls = 'death'; }
    else if (ratio < -0.015) { phase = '死滅期'; cls = 'death'; }
    else if (ratio >= 0.5) { phase = '対数増殖期'; cls = 'log'; }
    else if (sim.t < lastPlantT + cfg.lag + cfg.td) { phase = '誘導期'; cls = 'lag'; }
    else if (ratio > 0.12) { phase = '減速期'; cls = 'stat'; }
    else { phase = '定常期'; cls = 'stat'; }
    ui.phase.textContent = phase;
    ui.phase.className = `phase ${cls}`;

    if (sim.alive === 0 && sim.deaths > 0 && !bannerDismissed) {
      ui.banner.hidden = false;
      ui.bannerText.textContent = '😭 🥺 は全滅しました';
    } else if (sim.alive > 0) {
      ui.banner.hidden = true;
    }

    const now = performance.now();
    if (force || now - lastSlow > 300) {
      lastSlow = now;
      const alive = sim.strains.filter((s) => s.count > 0);
      const factions = new Set(alive.map((s) => s.faction)).size;
      const top = alive.reduce((m, s) => Math.max(m, ...s.mic), 1);
      ui.treeSummary.textContent =
        `勢力 ${factions} ・ 生きている系統 ${alive.length} / これまで ${sim.strains.length}` +
        ` ・ 最大耐性 MIC×${top.toFixed(1)}` + traitSummary() + (tree.hidden ? ` ・ 小さい系統 ${tree.hidden} 本は省略` : '');
      if (!$('tree').closest('.panel').hidden) tree.draw(sim, selected);
      renderRanking();
      renderLegend();
      if (!$('causeList').closest('.panel').hidden) renderRecords();
    }
  }

  // ---------- 🏅 実績（このページを開いている間だけ。保存しない） ----------
  // 新しい顔（耐性の段階）の🥺が生まれたとき、はじめての死に方で🥺が死んだときに解除する
  // 名前（見出し）と詳細。group: 一覧の区切り
  const achievements = (() => {
    const { DEATH_CAUSES, TRAITS } = window.PuyuSim;
    const list = [];
    // 発見: 新しい顔（いちばん強い耐性の段階）
    const tierNames = ['', 'スターへの一歩', '笑顔さん', '気づき', '怒り', '憤怒', 'これはグレイである。', '鬼ぷゆゆ', 'あっぱれ！', 'シンギュラリティ', '🌝……'];
    window.PuyuEmoji.TIERS.forEach((face, k) => {
      if (k > 0) list.push({ id: `tier${k}`, group: '発見', icon: face, title: tierNames[k] || `耐性×${2 ** k}`, note: `耐性×${2 ** k}の🥺が現れた`, tier: k });
    });
    // 性質: シャーレの中で、新しい性質を持つ🥺が生まれた（植えた🥺は数えない）
    const traitNames = {
      enz: ['自衛手段', '分解酵素を出す🥺が生まれた'],
      pl: ['小さな贈り物', 'プラスミドを持つ🥺が生まれた'],
      mut: ['生き急ぐ者', 'ミューテーターが生まれた'],
      prod: ['宣戦布告', '毒を出す🥺が生まれた'],
      phR: ['門を閉ざせ', 'ファージ耐性の🥺が生まれた'],
      lys: ['眠れる爆弾', 'ファージが🥺の中で眠り込んだ'],
      bf: ['身を寄せ合って', 'バイオフィルムを作る🥺が生まれた'],
      qs: ['耳をすませば', 'クオラムセンシングをする🥺が生まれた'],
      xf: ['残り物には福がある', '副産物を食べる🥺が生まれた'],
    };
    for (const [k, [title, note]] of Object.entries(traitNames)) list.push({ id: `trait-${k}`, group: '性質', icon: TRAITS[k].icon, title, note, trait: k });
    // 出来事
    list.push(
      { id: 'ev-film', group: '出来事', icon: '🫧', title: 'ねばねば同盟', note: 'バイオフィルムができた', test: (s) => s.M.some((v) => v > 0.5) },
      { id: 'ev-signal', group: '出来事', icon: '📡', title: '以心伝心', note: '信号物質が伝わり、数がそろった', test: (s) => [...s.ai.values()].some((A) => A.some((v) => v >= window.PuyuSim.QS_TH)) },
      { id: 'ev-hgt', group: '出来事', icon: '🧬', title: 'おすそわけ', note: 'プラスミドがほかの🥺へ移った', test: (s) => s.transfers > 0 },
      { id: 'ev-chain', group: '出来事', icon: '💥', title: '連鎖爆発', note: '眠っていたファージが1000回目覚めた', test: (s) => s.inductions >= 1000 },
      { id: 'ev-wipe', group: '出来事', icon: '😭', title: '静寂', note: '🥺が全滅した', test: (s) => s.alive === 0 && s.deaths > 0 },
    );
    // 死因
    const deathNames = {
      kill: ['消毒済み', '殺🥺剤'], lyse: ['溶けちゃった', '溶🥺剤'], tox: ['排他主義', 'ほかの勢力の毒'], starve: ['大飢饉', '飢え'],
      phage: ['未知との遭遇', 'ファージ'], temp: ['始まり', '溶原ファージ'], wake: ['Wake-up call', '溶原ファージの目覚め'],
      pred: ['プレデターX', '捕食者'], mutant: ['尊い犠牲', '有害な変異'],
    };
    for (const k of Object.keys(DEATH_CAUSES)) {
      const [title, cause] = deathNames[k] || [DEATH_CAUSES[k].name, DEATH_CAUSES[k].name];
      list.push({ id: `death-${k}`, group: '死因', icon: DEATH_CAUSES[k].icon, title, note: `死因：${cause}`, cause: k });
    }
    return list;
  })();
  const unlocked = new Map(); // id → 解除したときの培養時間（分）
  const toastsEl = document.getElementById('toasts');
  let seenStrains = 0, achSim = null;
  function unlock(a) {
    if (unlocked.has(a.id)) return;
    unlocked.set(a.id, sim.t);
    const el = document.createElement('div');
    el.className = 'toast';
    el.innerHTML = `<b>${a.icon}</b><span><small>実績解除</small>${a.title}<em>${a.note}</em></span>`;
    toastsEl.appendChild(el);
    while (toastsEl.children.length > 3) toastsEl.firstChild.remove();
    setTimeout(() => el.classList.add('out'), 3200);
    setTimeout(() => el.remove(), 3800);
    renderRecords();
  }
  function checkAchievements() {
    if (achSim !== sim) { achSim = sim; seenStrains = 0; }
    const ss = sim.strains;
    for (; seenStrains < ss.length; seenStrains++) {
      const st = ss[seenStrains], pa = st.parent >= 0 ? ss[st.parent] : null;
      for (const a of achievements) {
        if (unlocked.has(a.id)) continue;
        if (a.tier && st.tier >= a.tier) unlock(a);
        else if (a.trait && pa && st[a.trait] && !pa[a.trait]) unlock(a);
      }
    }
    for (const a of achievements) {
      if (unlocked.has(a.id)) continue;
      if ((a.cause && sim.deathBy[a.cause]) || (a.test && a.test(sim))) unlock(a);
    }
  }
  function renderRecords() {
    const achList = document.getElementById('achList');
    if (!achList) return;
    document.getElementById('achCount').textContent = `${unlocked.size} / ${achievements.length}`;
    let group = '';
    achList.innerHTML = achievements.map((a) => {
      const head = a.group !== group ? `<li class="group">${(group = a.group)}</li>` : '';
      return head + (unlocked.has(a.id)
        ? `<li class="on"><b>${a.icon}</b><span>${a.title}<small>${a.note}・${fmtTime(unlocked.get(a.id))}</small></span></li>`
        : '<li><b>❔</b><span>？？？<small>まだ</small></span></li>');
    }).join('');
    const { DEATH_CAUSES } = window.PuyuSim;
    const total = Object.values(sim.deathBy).reduce((x, y) => x + y, 0);
    const rows = Object.entries(sim.deathBy).sort((x, y) => y[1] - x[1]);
    document.getElementById('causeList').innerHTML = rows.length
      ? rows.map(([k, n]) => `<li><b>${DEATH_CAUSES[k].icon}</b><span>${DEATH_CAUSES[k].name}</span><i style="--w:${(n / total * 100).toFixed(1)}%"></i><em>${fmtCount(n)}</em></li>`).join('')
      : '<li class="muted">まだ死んだ🥺はいない</li>';
  }

  // 性質を持つ🥺の数（いるものだけ）
  function traitSummary() {
    const { TRAITS } = window.PuyuSim;
    const parts = Object.keys(TRAITS).filter((k) => sim.traitPop[k] > 0)
      .map((k) => `${TRAITS[k].icon}${fmtCount(sim.traitPop[k])}`);
    if (sim.transfers) parts.push(`🧬移動${fmtCount(sim.transfers)}回`);
    if (sim.inductions) parts.push(`💣目覚め${fmtCount(sim.inductions)}回`);
    if (sim.predKills) parts.push(`😈捕食${fmtCount(sim.predKills)}匹`);
    return parts.length ? ` ・ ${parts.join(' ')}` : '';
  }

  // 増殖曲線の線。いま描ける線を並べ、🧫 層 メニューで選べるようにする（選ばなかった線は描かない）
  const LINES_KEY = 'puyuyu.chartHide';
  let chartHide = new Set();
  try { chartHide = new Set(JSON.parse(localStorage.getItem(LINES_KEY) || '[]')); } catch (e) { /* 無視 */ }
  let lineItems = [], legendItems = [], linesSig = '';
  const chartLinesEl = document.getElementById('chartLines');
  function renderLegend() {
    const { PHAGE, TEMPERATE, PREDATOR } = window.PuyuSim;
    const h = sim.history;
    const items = [['n', '🥺 個体数', '#e2725b']];
    if (h.some((p) => p.p > 0)) items.push(['p', '😔 持続菌', '#8a6d3b']);
    if (h.some((p) => p.ph > 0.5)) items.push(['ph', '🕷️ ファージ', PHAGE.color]);
    if (h.some((p) => p.pt > 0.5)) items.push(['pt', '🕸️ 溶原ファージ', TEMPERATE.color]);
    if (h.some((p) => p.pr > 0.5)) items.push(['pr', '😈 捕食者', PREDATOR.color]);
    items.push(['s', '🍬 栄養', '#6b9b6b']);
    if (h.some((p) => p.b > 0.005)) items.push(['b', '🍽️ 副産物', '#e0892e']);
    DRUGS.forEach((d, k) => { if (h.some((p) => p.d[k] > 0.01)) items.push([`d${k}`, `${d.icon} ${d.name}`, d.color]); });
    lineItems = items;
    legendItems = items.filter(([k]) => !chartHide.has(k)).map(([, name, color]) => [name.replace(/^\S+ /, ''), color]);
    const sig = items.map(([k]) => k).join(',');
    if (sig === linesSig) return;
    linesSig = sig;
    chartLinesEl.innerHTML = items.map(([k, name, color]) =>
      `<label><input type="checkbox" data-line="${k}"${chartHide.has(k) ? '' : ' checked'}><i style="--c:${color}"></i>${name}</label>`).join('');
  }
  chartLinesEl.addEventListener('change', (ev) => {
    const k = ev.target.dataset.line;
    if (!k) return;
    if (ev.target.checked) chartHide.delete(k); else chartHide.add(k);
    try { localStorage.setItem(LINES_KEY, JSON.stringify([...chartHide])); } catch (e) { /* 無視 */ }
    renderLegend();
    lastChart = 0;
  });

  function updateLabels() {
    readCfg();
    ui.tdOut.textContent = `${cfg.td}分`;
    ui.lagOut.textContent = `${cfg.lag}分`;
    ui.cvOut.textContent = `${Math.round(cfg.cv * 100)}%`;
    ui.mutOut.textContent = `1/${fmtCount(Math.round(10 ** -+ui.mut.value))}回`;
    ui.nutOut.textContent = `${cfg.nutrient.toFixed(1)}`;
  }

  function setRunning(v) {
    running = v;
    ui.playBtn.textContent = v ? '\u23F8\uFE0E 一時停止' : '\u25B6\uFE0E 培養開始'; // FE0E: 絵文字ではなく記号で表示
  }

  // 培養を始めていれば、やり直す前に確認する
  function confirmReset(what) {
    const started = sim.t > 0 || sim.alive !== 1 || sim.factions > 1 || sim.schedules.length > 0;
    return !started || window.confirm(`${what}。\nいまの培養（${fmtTime(sim.t)}経過・${fmtCount(sim.alive)}匹）はすべて失われます。よろしいですか？`);
  }

  // ---------- 🧫 層（どの物質の濃さを色で見せるか） ----------
  // 0 栄養, 1 殺🥺剤, 2 静🥺剤, 3 溶🥺剤, 4 毒, 5 分解酵素, 6 ファージ, 7 溶原ファージ, 8 膜, 9 副産物, 10 信号, 11 捕食者
  const LAYER_KEY = 'puyuyu.layers';
  const layers = new Array(12).fill(true);
  const layerBoxes = [...ui.layerMenu.querySelectorAll('[data-layer]')];
  try {
    const saved = JSON.parse(localStorage.getItem(LAYER_KEY) || 'null');
    if (Array.isArray(saved)) saved.forEach((v, k) => { if (k < layers.length) layers[k] = !!v; });
  } catch (e) { /* 保存できない環境では無視 */ }
  const syncLayers = () => {
    layerBoxes.forEach((b) => { b.checked = layers[+b.dataset.layer]; });
    const n = layers.filter(Boolean).length;
    ui.layerBtn.classList.toggle('dim', n === 0);
    try { localStorage.setItem(LAYER_KEY, JSON.stringify(layers)); } catch (e) { /* 無視 */ }
  };
  layerBoxes.forEach((b) => b.addEventListener('change', () => { layers[+b.dataset.layer] = b.checked; syncLayers(); }));
  ui.layerMenu.querySelectorAll('[data-layers]').forEach((b) => b.addEventListener('click', () => {
    layers.fill(b.dataset.layers === 'all');
    syncLayers();
  }));
  ui.layerBtn.addEventListener('click', (ev) => {
    ev.stopPropagation();
    ui.layerMenu.hidden = !ui.layerMenu.hidden;
    ui.shotMenu.hidden = true;
  });
  document.addEventListener('click', (ev) => {
    if (!ui.layerMenu.contains(ev.target) && ev.target !== ui.layerBtn) ui.layerMenu.hidden = true;
  });
  syncLayers();

  // ---------- 下から引き出すパネル（スマホなど縦長の画面） ----------
  // タブを押すと下から伸びてくる。つまみを上下にドラッグすると高さを変えられる
  const SNAP_FULL = 0.86; // 画面の高さに対する割合
  // 半分の高さ。シャーレはパネルの上の残りに縮んで収まる
  const halfSnap = () => 0.45;
  let sheetOpen = false;
  // パネルの高さ。シャーレ（キャンバス）の下端もこれに合わせて動く
  function sheetHeight(px, instant) {
    ui.sheet.classList.toggle('instant', !!instant);
    appEl.classList.toggle('sheet-instant', !!instant);
    ui.sheet.style.setProperty('--sheet-h', px == null ? '' : `${px}px`);
    if (px == null) appEl.style.removeProperty('--sheet-px'); else appEl.style.setProperty('--sheet-px', `${px}px`);
  }
  function setSheet(frac, instant) {
    sheetOpen = frac > 0;
    ui.sheet.classList.toggle('open', sheetOpen);
    // 閉じているときはタブの帯だけが見える（CSS 側で最低限の高さを持つ）
    sheetHeight(sheetOpen ? Math.round(frac * window.innerHeight) : null, instant);
    if (sheetOpen) {
      requestAnimationFrame(() => {
        if (!$('tree').closest('.panel').hidden) tree.draw(sim, selected);
      });
    }
  }
  {
    let drag = null;
    const h = ui.sheetHandle;
    h.addEventListener('pointerdown', (ev) => {
      if (!isSheet()) return;
      h.setPointerCapture(ev.pointerId);
      drag = { y: ev.clientY, h0: ui.sheet.getBoundingClientRect().height, moved: false };
    });
    h.addEventListener('pointermove', (ev) => {
      if (!drag) return;
      const dy = ev.clientY - drag.y;
      if (Math.abs(dy) > 4) drag.moved = true;
      const hNew = Math.max(0, Math.min(window.innerHeight * SNAP_FULL, drag.h0 - dy));
      ui.sheet.classList.add('open');
      sheetHeight(Math.round(Math.max(hNew, 54)), true);
    });
    const end = (ev) => {
      if (!drag) return;
      const hNow = ui.sheet.getBoundingClientRect().height / window.innerHeight;
      if (!drag.moved) setSheet(sheetOpen ? 0 : halfSnap()); // つまみをタップ: 開け閉め
      else {
        // いちばん近い高さに吸い付く（閉じる・半分・ほぼ全部）
        const snaps = [0, halfSnap(), SNAP_FULL];
        setSheet(snaps.reduce((b, v) => (Math.abs(v - hNow) < Math.abs(b - hNow) ? v : b), 0));
      }
      drag = null;
    };
    h.addEventListener('pointerup', end);
    h.addEventListener('pointercancel', end);
    sheetMQ.addEventListener('change', () => setSheet(0, true));
  }

  // ---------- 引き出しパネル（PC など横長の画面）。最初は開いておく ----------
  function setDrawer(open) {
    drawerOpen = open;
    appEl.classList.toggle('drawer-open', open);
    ui.drawerToggle.title = open ? 'パネルを閉じる' : 'パネルを開く';
    if (open) setTimeout(() => { if (!$('tree').closest('.panel').hidden) tree.draw(sim, selected); }, 260);
  }
  ui.drawerToggle.addEventListener('click', () => setDrawer(!drawerOpen));
  // 左の縁をドラッグして幅を変える（ブラウザに保存）
  {
    const KEY = 'puyuyu.drawerW';
    const grip = $('drawerResize');
    const apply = (px) => {
      const w = Math.round(Math.max(320, Math.min(window.innerWidth - 320, px)));
      appEl.style.setProperty('--drawer-w', `${w}px`);
      return w;
    };
    try { const saved = +localStorage.getItem(KEY); if (saved) apply(saved); } catch (e) { /* 無視 */ }
    let drag = null;
    grip.addEventListener('pointerdown', (ev) => {
      if (isSheet()) return;
      grip.setPointerCapture(ev.pointerId);
      drag = { x: ev.clientX, w0: ui.drawer.getBoundingClientRect().width };
      grip.classList.add('on');
      appEl.classList.add('resizing');
    });
    grip.addEventListener('pointermove', (ev) => { if (drag) drag.w = apply(drag.w0 + (drag.x - ev.clientX)); });
    const end = () => {
      if (!drag) return;
      grip.classList.remove('on');
      appEl.classList.remove('resizing');
      try { if (drag.w) localStorage.setItem(KEY, String(drag.w)); } catch (e) { /* 無視 */ }
      drag = null;
      if (!$('tree').closest('.panel').hidden) tree.draw(sim, selected);
    };
    grip.addEventListener('pointerup', end);
    grip.addEventListener('pointercancel', end);
  }

  // ---------- タブ ----------
  document.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => {
    // スマホ縦向き: 閉じていれば開く。開いていて同じタブなら閉じる
    if (isSheet()) {
      if (sheetOpen && b.classList.contains('on')) { setSheet(0); return; }
      if (!sheetOpen) setSheet(halfSnap());
    } else if (!drawerOpen) setDrawer(true);
    document.querySelectorAll('[data-tab]').forEach((x) => x.classList.toggle('on', x === b));
    document.querySelectorAll('[data-panel]').forEach((p) => { p.hidden = p.dataset.panel !== b.dataset.tab; });
    if (b.dataset.tab === 'tree') tree.draw(sim, selected);
    if (b.dataset.tab === 'rank') { renderRanking(); renderRecords(); }
  }));

  // タブはドラッグで並び替えられる（並びはブラウザに保存）
  const tabsEl = $('tabs');
  const TAB_KEY = 'puyuyu.tabOrder';
  try {
    const saved = JSON.parse(localStorage.getItem(TAB_KEY) || 'null');
    if (Array.isArray(saved)) {
      for (const key of saved) {
        const b = tabsEl.querySelector(`[data-tab="${key === 'map' ? 'rank' : key}"]`); // 分布 → 順位
        if (b) tabsEl.appendChild(b);
      }
    }
  } catch (e) { /* 保存できない環境では無視 */ }
  const saveTabOrder = () => {
    try {
      localStorage.setItem(TAB_KEY, JSON.stringify([...tabsEl.querySelectorAll('[data-tab]')].map((b) => b.dataset.tab)));
    } catch (e) { /* 保存できない環境では無視 */ }
  };
  const moveTabTo = (tab, over, clientX) => {
    if (!over || over === tab) return;
    const r = over.getBoundingClientRect();
    tabsEl.insertBefore(tab, clientX < r.left + r.width / 2 ? over : over.nextSibling);
  };

  // スマホ: 長押ししてから横に動かすと並び替え（マウスは下の HTML5 ドラッグ＆ドロップ）
  let lastPointerType = 'mouse', touchTab = null, pressTimer = null, pressStart = null, swallowClick = false;
  tabsEl.addEventListener('pointerdown', (ev) => {
    lastPointerType = ev.pointerType;
    if (ev.pointerType === 'mouse') return;
    const b = ev.target.closest('[data-tab]');
    if (!b) return;
    pressStart = { x: ev.clientX, y: ev.clientY };
    pressTimer = setTimeout(() => {
      touchTab = b;
      b.classList.add('dragging');
      tabsEl.setPointerCapture(ev.pointerId);
      if (navigator.vibrate) navigator.vibrate(15);
    }, 380);
  });
  tabsEl.addEventListener('pointermove', (ev) => {
    if (!touchTab) {
      if (pressStart && Math.hypot(ev.clientX - pressStart.x, ev.clientY - pressStart.y) > 8) clearTimeout(pressTimer);
      return;
    }
    ev.preventDefault();
    const el = document.elementFromPoint(ev.clientX, pressStart.y);
    moveTabTo(touchTab, el && el.closest('[data-tab]'), ev.clientX);
  });
  const endTouchTab = () => {
    clearTimeout(pressTimer);
    pressStart = null;
    if (!touchTab) return;
    touchTab.classList.remove('dragging');
    touchTab = null;
    swallowClick = true; // 並び替えの後の「タップ」でタブが切り替わらないように
    setTimeout(() => { swallowClick = false; }, 50);
    saveTabOrder();
  };
  tabsEl.addEventListener('pointerup', endTouchTab);
  tabsEl.addEventListener('pointercancel', endTouchTab);
  tabsEl.addEventListener('click', (ev) => { if (swallowClick) { ev.stopPropagation(); ev.preventDefault(); } }, true);
  tabsEl.addEventListener('contextmenu', (ev) => { if (lastPointerType !== 'mouse') ev.preventDefault(); });

  let dragTab = null;
  tabsEl.addEventListener('dragstart', (ev) => {
    if (lastPointerType !== 'mouse') { ev.preventDefault(); return; } // タッチは長押しの方で扱う
    dragTab = ev.target.closest('[data-tab]');
    if (!dragTab) return;
    dragTab.classList.add('dragging');
    ev.dataTransfer.effectAllowed = 'move';
    ev.dataTransfer.setData('text/plain', dragTab.dataset.tab);
  });
  tabsEl.addEventListener('dragover', (ev) => {
    if (!dragTab) return;
    ev.preventDefault();
    moveTabTo(dragTab, ev.target.closest('[data-tab]'), ev.clientX);
  });
  tabsEl.addEventListener('dragend', () => {
    if (!dragTab) return;
    dragTab.classList.remove('dragging');
    dragTab = null;
    saveTabOrder();
  });

  ui.comboTable.innerHTML = INTERACTIONS
    .map((x) => `<tr><td>${x.pair}</td><td class="k ${x.kind}">${x.kind}</td><td>${x.text}</td></tr>`).join('');

  ui.collateralTable.innerHTML = COLLATERAL
    .map((x) => `<tr><td>${x.from}<br>→ ${x.to}</td><td>${x.text}</td></tr>`).join('');

  ui.tierLegend.innerHTML = TIERS.map((e, i) => `<span><b>${e}</b> ×${2 ** i}${i === TIERS.length - 1 ? '〜' : ''}</span>`).join('') +
    `<span title="休眠中は耐性の段階に関係なくこの顔"><b>${window.PuyuEmoji.PERSIST}</b> 休眠中</span>` +
    `<span title="ファージに感染中。しばらくするとはじける"><b>${window.PuyuEmoji.INFECTED}</b> 感染中</span>` +
    `<span title="捕食者に入り込まれ、中から食べられている"><b>${window.PuyuEmoji.INVADED}</b> 被食中</span>`;

  // ---------- 方眼紙の増殖曲線 ----------
  // Canvas2D で画面の外に描き、WebGL のテクスチャとして方眼紙に貼る。見えていないときは描かない
  const chartCanvas = document.createElement('canvas');
  let chartVisible = false;
  function drawPaperChart() {
    if (!showChart) { chartVisible = false; return; }
    const c = chartRect(), v = viewBox();
    const half = { x: v.r.width / 2 * cam.spp, y: v.r.height / 2 * cam.spp };
    chartVisible = c.x1 > cam.x - half.x && c.x0 < cam.x + half.x && c.y1 > cam.y - half.y && c.y0 < cam.y + half.y;
    if (!chartVisible) return;
    const W = 1600, H = Math.round(W * (c.y1 - c.y0) / (c.x1 - c.x0));
    window.PuyuChart.drawChart(chartCanvas, sim, {
      log: logAxis, minT: cfg.lag + cfg.td * 8, nutrientRef: cfg.nutrient,
      size: { w: W, h: H, dpr: W / 460 }, legend: legendItems, hide: chartHide,
    });
    renderer.setChart(chartCanvas);
  }

  // ---------- ループ ----------
  let last = performance.now(), lastChart = 0;
  function frame(now) {
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    if (running) {
      sim.advance(dt * cfg.speed, dt);
      sim.census();
      updateStats();
    }
    updateCamera(false);
    renderer.draw(sim, cam, drawOpts());
    updateScale();
    if (now - lastChart > 250) {
      lastChart = now;
      drawPaperChart();
    }
    requestAnimationFrame(frame);
  }

  // 縮尺: 60〜130 ピクセルに収まる切りのよいマス数
  const scaleEl = $('scale');
  let scaleKey = '';
  function updateScale() {
    const steps = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000];
    const n = steps.find((v) => v / cam.spp >= 60) || 1000;
    const px = Math.round(n / cam.spp);
    const key = `${n}:${px}`;
    if (key === scaleKey) return;
    scaleKey = key;
    scaleEl.firstChild.style.width = `${px}px`;
    scaleEl.lastChild.textContent = `${n} マス`;
  }

  function drawOpts() {
    return { layers, sel: currentSelMask(), label: ui.labelMode.value, chart: chartVisible ? chartRect() : null };
  }

  // ---------- 画像保存 ----------
  function stamp() {
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
  }
  function download(blob, name) {
    if (!blob) return;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  ui.shotBtn.addEventListener('click', (ev) => { ev.stopPropagation(); ui.shotMenu.hidden = !ui.shotMenu.hidden; ui.layerMenu.hidden = true; });
  document.addEventListener('click', (ev) => { if (!ui.shotMenu.contains(ev.target)) ui.shotMenu.hidden = true; });
  ui.shotView.addEventListener('click', async () => {
    ui.shotMenu.hidden = true;
    download(await renderer.snapshot(sim, cam, drawOpts()), `puyuyu-${stamp()}.png`);
  });
  ui.shotWhole.addEventListener('click', async () => {
    ui.shotMenu.hidden = true;
    // 1マス 12px（大きいシャーレは上限 6144px に収まるように縮める）
    download(await renderer.snapshotWhole(sim, drawOpts(), 12), `puyuyu-whole-${stamp()}.png`);
  });

  // ---------- イベント ----------
  ui.bannerClose.addEventListener('click', () => { bannerDismissed = true; ui.banner.hidden = true; });
  ui.playBtn.addEventListener('click', () => setRunning(!running));
  ui.resetBtn.addEventListener('click', () => { if (confirmReset('やり直します')) reset(); });
  for (const el of [ui.td, ui.lag, ui.cv, ui.mut, ui.nut]) el.addEventListener('input', updateLabels);
  ui.speed.addEventListener('change', readCfg);
  // シャーレの準備: 変えるとやり直しになるので、培養中なら確認する。やめたら元の値に戻す
  for (const el of [ui.size, ui.nut, ui.culture]) {
    el.dataset.prev = el.value;
    el.addEventListener('change', () => {
      if (confirmReset('シャーレの設定を変えると、シャーレを作り直します')) {
        el.dataset.prev = el.value;
        reset();
      } else {
        el.value = el.dataset.prev;
        updateLabels();
      }
    });
  }
  ui.fitColony.addEventListener('click', () => setFollow('colony'));
  ui.fitDish.addEventListener('click', () => setFollow('dish'));
  const showChartBox = document.getElementById('showChart');
  showChartBox.checked = showChart;
  showChartBox.addEventListener('change', () => {
    showChart = showChartBox.checked;
    try { localStorage.setItem('puyuyu.showChart', showChart ? '1' : '0'); } catch (e) { /* 無視 */ }
    lastChart = 0;
    cam.spp = clampSpp(cam.spp);
  });
  ui.axisLog.addEventListener('click', () => { logAxis = true; ui.axisLog.classList.add('on'); ui.axisLin.classList.remove('on'); lastChart = 0; });
  ui.axisLin.addEventListener('click', () => { logAxis = false; ui.axisLin.classList.add('on'); ui.axisLog.classList.remove('on'); lastChart = 0; });
  document.addEventListener('keydown', (ev) => {
    const tag = ev.target.tagName;
    if (ev.code === 'Space' && tag !== 'INPUT' && tag !== 'SELECT' && tag !== 'BUTTON') {
      ev.preventDefault();
      setRunning(!running);
    }
  });

  // ---------- ロゴとファビコン ----------
  // 絵文字はフォントによって字面の位置や幅がまちまちで、文字のままだと上に寄ったり端が欠けたりする。
  // いったんキャンバスに描いて実際に色の付いた範囲を測り、正方形の真ん中に置き直した画像を使う
  function emojiIcon(e, size) {
    const big = 128, W = big * 2;
    const c = document.createElement('canvas');
    c.width = c.height = W;
    const x = c.getContext('2d', { willReadFrequently: true });
    x.font = `${big}px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif`;
    x.textAlign = 'center'; x.textBaseline = 'middle';
    x.fillText(e, W / 2, W / 2);
    const d = x.getImageData(0, 0, W, W).data;
    let x0 = W, y0 = W, x1 = -1, y1 = -1;
    for (let y = 0; y < W; y++) for (let i = 0; i < W; i++) {
      if (d[(y * W + i) * 4 + 3] > 8) { if (i < x0) x0 = i; if (i > x1) x1 = i; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    }
    if (x1 < 0) return null;
    const out = document.createElement('canvas');
    out.width = out.height = size;
    const w = x1 - x0 + 1, h = y1 - y0 + 1, k = size / Math.max(w, h);
    out.getContext('2d').drawImage(c, x0, y0, w, h, (size - w * k) / 2, (size - h * k) / 2, w * k, h * k);
    return out;
  }
  {
    const fav = emojiIcon('🥺', 64);
    const link = document.querySelector('link[rel=icon]');
    if (fav && link) { link.type = 'image/png'; link.href = fav.toDataURL('image/png'); }
    const mark = document.querySelector('.brand .mark');
    const logo = emojiIcon('🥺', 64);
    if (mark && logo) {
      const img = new Image();
      img.src = logo.toDataURL('image/png');
      img.alt = '🥺';
      mark.textContent = '';
      mark.appendChild(img);
    }
  }

  // Web フォントが読み込まれたら、数字バッジの字形を作り直す
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => renderer.rebuildAtlas());

  updateLabels();
  setDoseWhat(0);
  reset();
  setTool('look');
  updateCamera(true);
  requestAnimationFrame(frame);

  // デバッグ・自動テスト用
  window.puyu = { get sim() { return sim; }, cam, setRunning, select, tree, renderer, setSheet };
})();
