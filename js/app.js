// 画面とユーザー操作
(function () {
  'use strict';

  const { Sim, DRUGS, INTERACTIONS } = window.PuyuSim;
  const $ = (id) => document.getElementById(id);
  const dish = $('dish');

  const ui = {
    td: $('td'), lag: $('lag'), cv: $('cv'), mut: $('mut'), speed: $('speed'),
    size: $('size'), nut: $('nut'), culture: $('culture'), showField: $('showField'),
    tdOut: $('tdOut'), lagOut: $('lagOut'), cvOut: $('cvOut'), mutOut: $('mutOut'), nutOut: $('nutOut'),
    count: $('count'), time: $('time'), deaths: $('deaths'), measuredTd: $('measuredTd'),
    phase: $('phase'), banner: $('banner'), selChip: $('selChip'), toolHint: $('toolHint'),
    playBtn: $('playBtn'), resetBtn: $('resetBtn'),
    axisLog: $('axisLog'), axisLin: $('axisLin'), fitColony: $('fitColony'), fitDish: $('fitDish'),
    chartLegend: $('chartLegend'), treeSummary: $('treeSummary'), tierLegend: $('tierLegend'),
    doseAmt: $('doseAmt'), doseOut: $('doseOut'), doseDesc: $('doseDesc'), dosePattern: $('dosePattern'),
    doseNow: $('doseNow'), doseEvery: $('doseEvery'), doseSchedule: $('doseSchedule'),
    scheduleList: $('scheduleList'), drugFixed: $('drugFixed'),
    bannerText: $('bannerText'), bannerClose: $('bannerClose'),
    shotBtn: $('shotBtn'), shotMenu: $('shotMenu'), shotView: $('shotView'), shotWhole: $('shotWhole'),
    labelMode: $('labelMode'),
    pinBtn: $('pinBtn'), pinCount: $('pinCount'), mapTop: $('mapTop'), mapClear: $('mapClear'),
    mapEmpty: $('mapEmpty'), comboTable: $('comboTable'),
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
  let bannerDismissed = false;
  let selected = null, selMask = null, selKey = '';
  const cam = { x: 0, y: 0, spp: 0.05, follow: 'colony' };

  // ---------- 投与の設定（物質ごとに量を覚えておく） ----------
  // スライダーは log2。薬剤は MIC の倍率、栄養は「最初の栄養」と同じ単位
  const doseLevel = { food: 0, 0: 2, 1: 2, 2: 2 };
  let doseWhat = 0;
  const parseWhat = (v) => (v === 'food' ? 'food' : +v);
  const doseAmount = (what) => 2 ** doseLevel[what];
  const whatInfo = (what) => (what === 'food'
    ? { icon: '🍬', name: '栄養', desc: '🥺 のごはん。足りないと増えられず、尽きると飢えて死ぬ。', color: '#6b9b6b' }
    : DRUGS[what]);
  const fmtAmount = (what, a) => (what === 'food' ? `${+a.toFixed(2)}` : `MIC×${+a.toFixed(2)}`);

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
    minimaps.clear();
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

  function updateCamera(snap) {
    const r = dish.getBoundingClientRect();
    const px = Math.min(r.width, r.height);
    let tx, ty, span;
    if (cam.follow === 'dish' || (cam.follow === 'colony' && !sim.bbox)) {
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
  const clampSpp = (v) => Math.min(Math.max(v, 0.012), (sim.L + 40) / 200);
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
      if (first && sim.plant(Math.floor(p.x), Math.floor(p.y))) {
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
    if (tool === 'plant') text = 'クリックした場所に、新しい勢力を植える';
    else if (tool !== 'look') {
      const what = parseWhat(tool);
      const info = whatInfo(what);
      text = `${info.icon} ${info.name} ${fmtAmount(what, doseAmount(what))} をまく（量は 💉投与 タブで変更）`;
    }
    ui.toolHint.textContent = text;
  }

  document.querySelectorAll('[data-tool]').forEach((b) => b.addEventListener('click', () => setTool(b.dataset.tool)));

  // ---------- 投与タブ ----------
  function setDoseWhat(what) {
    doseWhat = what;
    document.querySelectorAll('#doseWhat button').forEach((b) => b.classList.toggle('on', parseWhat(b.dataset.what) === what));
    ui.doseDesc.textContent = whatInfo(what).desc;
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

  const minimaps = new window.PuyuMiniMap.MiniMaps($('miniGrid'), (id) => select(id === selected ? null : id), (n) => {
    ui.pinCount.hidden = !n;
    ui.pinCount.textContent = n;
    ui.mapEmpty.hidden = n > 0;
    ui.pinBtn.disabled = selected == null || minimaps.has(selected);
  });
  ui.pinBtn.addEventListener('click', () => { minimaps.add(selected); });
  ui.mapTop.addEventListener('click', () => { minimaps.fillTop(sim); minimaps.render(sim, selected); });
  ui.mapClear.addEventListener('click', () => minimaps.clear());

  function select(id) {
    selected = id;
    selKey = '';
    ui.pinBtn.disabled = id == null || minimaps.has(id);
    if (id == null) {
      selMask = null;
      ui.selChip.hidden = true;
      return;
    }
    const s = sim.strains[id];
    ui.selChip.hidden = false;
    ui.selChip.textContent = `${TIERS[s.tier]} 系統#${id} の子孫を強調中 ✕`;
  }
  ui.selChip.addEventListener('click', () => select(null));

  function currentSelMask() {
    if (selected == null) return null;
    const key = `${selected}:${sim.strains.length}`;
    if (key !== selKey) { selMask = sim.descendants(selected); selKey = key; }
    return selMask;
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
    ui.count.textContent = fmtCount(sim.alive);
    ui.time.textContent = fmtTime(sim.t);
    ui.deaths.textContent = fmtCount(sim.deaths);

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
      ui.bannerText.textContent = '😭 ぷゆゆは全滅しました';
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
        ` ・ 最大耐性 MIC×${top.toFixed(1)}` + (tree.hidden ? ` ・ 小さい系統 ${tree.hidden} 本は省略` : '');
      if (!$('tree').closest('.panel').hidden) tree.draw(sim, selected);
      if (!$('miniGrid').closest('.panel').hidden) minimaps.render(sim, selected);
      renderLegend();
    }
  }

  function renderLegend() {
    const items = [['個体数', '#e2725b']];
    items.push(['栄養', '#6b9b6b']);
    DRUGS.forEach((d, k) => { if (sim.history.some((p) => p.d[k] > 0.01)) items.push([d.name, d.color]); });
    const html = items.map(([n, c]) => `<span style="--c:${c}">${n}</span>`).join('');
    if (ui.chartLegend.innerHTML !== html) ui.chartLegend.innerHTML = html;
  }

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

  // ---------- タブ ----------
  document.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => {
    document.querySelectorAll('[data-tab]').forEach((x) => x.classList.toggle('on', x === b));
    document.querySelectorAll('[data-panel]').forEach((p) => { p.hidden = p.dataset.panel !== b.dataset.tab; });
    if (b.dataset.tab === 'tree') tree.draw(sim, selected);
    if (b.dataset.tab === 'map') minimaps.render(sim, selected);
  }));

  // タブはドラッグで並び替えられる（並びはブラウザに保存）
  const tabsEl = $('tabs');
  const TAB_KEY = 'puyuyu.tabOrder';
  try {
    const saved = JSON.parse(localStorage.getItem(TAB_KEY) || 'null');
    if (Array.isArray(saved)) {
      for (const key of saved) {
        const b = tabsEl.querySelector(`[data-tab="${key}"]`);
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

  ui.tierLegend.innerHTML = TIERS.map((e, i) => `<span><b>${e}</b> ×${2 ** i}${i === TIERS.length - 1 ? '〜' : ''}</span>`).join('');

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
    if (now - lastChart > 100) {
      lastChart = now;
      window.PuyuChart.drawChart($('chart'), sim, {
        log: logAxis, minT: cfg.lag + cfg.td * 8, nutrientRef: cfg.nutrient,
      });
    }
    requestAnimationFrame(frame);
  }

  function drawOpts() {
    return { showField: ui.showField.checked, sel: currentSelMask(), label: ui.labelMode.value };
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
  ui.shotBtn.addEventListener('click', (ev) => { ev.stopPropagation(); ui.shotMenu.hidden = !ui.shotMenu.hidden; });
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
  ui.axisLog.addEventListener('click', () => { logAxis = true; ui.axisLog.classList.add('on'); ui.axisLin.classList.remove('on'); });
  ui.axisLin.addEventListener('click', () => { logAxis = false; ui.axisLin.classList.add('on'); ui.axisLog.classList.remove('on'); });
  document.addEventListener('keydown', (ev) => {
    const tag = ev.target.tagName;
    if (ev.code === 'Space' && tag !== 'INPUT' && tag !== 'SELECT' && tag !== 'BUTTON') {
      ev.preventDefault();
      setRunning(!running);
    }
  });

  // Web フォントが読み込まれたら、数字バッジの字形を作り直す
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => renderer.rebuildAtlas());

  updateLabels();
  setDoseWhat(0);
  reset();
  setTool('look');
  updateCamera(true);
  requestAnimationFrame(frame);

  // デバッグ・自動テスト用
  window.puyu = { get sim() { return sim; }, cam, setRunning, select, minimaps, tree, renderer };
})();
