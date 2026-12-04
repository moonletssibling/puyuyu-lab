// 増殖曲線（Canvas2D）
(function () {
  'use strict';

  // 勢力ごとの色（グラフ・系統樹・ミニマップで共通。シャーレ上の🥺の色は変えない）
  function factionColor(k, alpha = 1) {
    return `hsla(${(10 + (k - 1) * 137.508) % 360}, 68%, 47%, ${alpha})`;
  }

  function fit(c, ctx) {
    const dpr = window.devicePixelRatio || 1;
    const r = c.getBoundingClientRect();
    const w = Math.round(r.width * dpr), h = Math.round(r.height * dpr);
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    return { w, h, dpr };
  }

  function niceTicks(max, n) {
    const raw = max / n;
    const mag = 10 ** Math.floor(Math.log10(raw));
    const step = [1, 2, 5, 10].map((m) => m * mag).find((s) => s >= raw);
    const out = [];
    for (let v = 0; v <= max + 1e-9; v += step) out.push(+v.toPrecision(6));
    return out;
  }

  function fmtTime(min) {
    return min >= 120 ? `${+(min / 60).toFixed(1)}h` : `${Math.round(min)}分`;
  }

  function fmtN(n) {
    if (n >= 1e4) return `${+(n / 1e4).toPrecision(3)}万`;
    return String(Math.round(n));
  }

  function drawChart(canvas, sim, opts) {
    const ctx = canvas.getContext('2d');
    // paper: シャーレの横の方眼紙に描く版。大きさは固定（opts.size）で、見出しと凡例もここに描く
    const paper = opts.size || null;
    const hide = opts.hide || new Set();
    const shown = (k) => !hide.has(k);
    let w, h, dpr;
    if (paper) {
      ({ w, h, dpr } = paper);
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    } else ({ w, h, dpr } = fit(canvas, ctx));
    // mini: 小さい版。目盛りの文字や栄養・薬の線は省いて、個体数の形だけを見せる
    const mini = !!opts.mini;
    const pad = mini ? { l: 4 * dpr, r: 14 * dpr, t: 6 * dpr, b: 4 * dpr }
      : paper ? { l: 50 * dpr, r: 16 * dpr, t: 38 * dpr, b: 46 * dpr }
        : { l: 46 * dpr, r: 10 * dpr, t: 10 * dpr, b: 24 * dpr };
    const pw = w - pad.l - pad.r, ph = h - pad.t - pad.b;
    ctx.clearRect(0, 0, w, h);

    const hist = sim.history;
    const tMax = Math.max(sim.t, opts.minT);
    let nMax = 10, sMax = 1e-9, dMax = 1e-9;
    let phMax = 1, ptMax = 1, prMax = 1;
    for (const p of hist) {
      if (p.n > nMax) nMax = p.n;
      if (p.ph > phMax) phMax = p.ph;
      if (p.pt > ptMax) ptMax = p.pt;
      if (p.pr > prMax) prMax = p.pr;
      if (p.s > sMax) sMax = p.s;
      if (p.b > sMax) sMax = p.b;
      for (const v of p.d) if (v > dMax) dMax = v;
    }
    // 対数軸ではファージの粒子数も同じ軸に載せる（🥺 の数よりずっと多くなる）
    if (opts.log && shown('ph') && phMax > nMax) nMax = phMax;
    if (opts.log && shown('pt') && ptMax > nMax) nMax = ptMax;
    if (shown('pr') && prMax > nMax) nMax = prMax; // 😈 捕食者 は個体数と同じ軸（線形でも）
    nMax *= opts.log ? 2 : 1.1;
    sMax = Math.max(sMax, opts.nutrientRef) * 1.05;
    dMax = Math.max(dMax, 1) * 1.05;

    const xOf = (t) => pad.l + pw * (t / tMax);
    const yN = opts.log
      ? (n) => pad.t + ph * (1 - Math.log10(Math.max(n, 1)) / Math.log10(nMax))
      : (n) => pad.t + ph * (1 - n / nMax);
    const yR = (v, max) => pad.t + ph * (1 - v / max);

    ctx.font = `${10.5 * dpr}px 'IBM Plex Sans JP', system-ui, sans-serif`;
    ctx.fillStyle = '#77726a';
    ctx.strokeStyle = '#e6e3dc';
    ctx.lineWidth = dpr;
    ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
    // グラフが低いときは目盛りを間引いて、文字が重ならないようにする
    const room = Math.max(1, Math.floor(ph / (16 * dpr)));
    let yt = opts.log
      ? Array.from({ length: Math.floor(Math.log10(nMax)) + 1 }, (_, i) => 10 ** i)
      : niceTicks(nMax, Math.min(4, room));
    if (yt.length > room) { const k = Math.ceil(yt.length / room); yt = yt.filter((_, i) => i % k === 0); }
    for (const v of yt) {
      const y = yN(v);
      ctx.beginPath(); ctx.moveTo(pad.l, y); ctx.lineTo(w - pad.r, y); ctx.stroke();
      if (!mini) ctx.fillText(fmtN(v), pad.l - 5 * dpr, y);
    }
    ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    if (!mini) for (const v of niceTicks(tMax, 5)) {
      const x = xOf(v);
      ctx.beginPath(); ctx.moveTo(x, pad.t); ctx.lineTo(x, pad.t + ph); ctx.stroke();
      ctx.fillText(fmtTime(v), x, pad.t + ph + 5 * dpr);
    }

    const line = (color, width, f, dash) => {
      ctx.strokeStyle = color; ctx.lineWidth = width * dpr;
      ctx.setLineDash(dash ? dash.map((d) => d * dpr) : []);
      ctx.beginPath();
      let pen = false;
      for (const p of hist) {
        const y = f(p);
        if (y == null) { pen = false; continue; }
        if (pen) ctx.lineTo(xOf(p.t), y); else ctx.moveTo(xOf(p.t), y);
        pen = true;
      }
      ctx.stroke();
      ctx.setLineDash([]);
    };
    if (!mini && shown('s')) line('#6b9b6b', 1.5, (p) => yR(p.s, sMax), [4, 3]);
    // 🍽️ 副産物（栄養と同じ軸）
    if (!mini && shown('b') && hist.some((p) => p.b > 0.005)) line('#e0892e', 1.5, (p) => yR(p.b || 0, sMax), [4, 3]);
    if (!mini) window.PuyuSim.DRUGS.forEach((d, k) => {
      if (shown(`d${k}`) && hist.some((p) => p.d[k] > 0.01)) line(d.color, 1.5, (p) => yR(p.d[k], dMax), [4, 3]);
    });
    // 持続菌（休眠中）の数。個体数と同じ軸
    if (shown('p') && hist.some((p) => p.p > 0)) line('#8a6d3b', 1.5, (p) => (p.p > 0 || !opts.log ? yN(p.p || 0) : null), [2, 2]);
    // 🕷️🕸️ ファージの粒子数（対数軸では個体数と同じ軸、線形軸では自分の最大に合わせる）
    const phLine = (key, c, max) => {
      if (!shown(key) || !hist.some((p) => p[key] > 0.5)) return;
      line(c, 1.5, (p) => (opts.log ? (p[key] >= 1 ? yN(p[key]) : null) : yR(p[key] || 0, max * 1.05)), [1, 2.5]);
    };
    phLine('ph', window.PuyuSim.PHAGE.color, phMax);
    phLine('pt', window.PuyuSim.TEMPERATE.color, ptMax);
    // 😈 捕食者（泳いでいるものと、獲物の中にいるもの）。🥺 の個体数と同じ軸で比べる
    if (shown('pr') && hist.some((p) => p.pr > 0.5)) line(window.PuyuSim.PREDATOR.color, 2, (p) => (p.pr >= 1 || !opts.log ? yN(p.pr || 0) : null));
    if (shown('n')) line('#e2725b', 2.5, (p) => yN(p.n));

    if (paper) {
      // 見出し（左上）と凡例（下）
      ctx.fillStyle = '#1f1d1a';
      ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
      ctx.font = `600 ${15 * dpr}px 'IBM Plex Sans JP', system-ui, sans-serif`;
      ctx.fillText('増殖曲線', pad.l, 24 * dpr);
      const tw = ctx.measureText('増殖曲線').width;
      ctx.font = `500 ${9 * dpr}px 'IBM Plex Sans JP', system-ui, sans-serif`;
      ctx.fillStyle = '#76716a';
      ctx.fillText(`GROWTH CURVE ・ ${opts.log ? '対数' : '線形'}`, pad.l + tw + 8 * dpr, 24 * dpr);
      let x = pad.l;
      const y = h - 12 * dpr;
      ctx.font = `${10.5 * dpr}px 'IBM Plex Sans JP', system-ui, sans-serif`;
      for (const [name, color] of opts.legend || []) {
        ctx.fillStyle = color;
        ctx.fillRect(x, y - 4 * dpr, 12 * dpr, 2 * dpr);
        ctx.fillStyle = '#76716a';
        ctx.fillText(name, x + 16 * dpr, y);
        x += 16 * dpr + ctx.measureText(name).width + 14 * dpr;
      }
    }

    if (hist.length && shown('n')) {
      const last = hist[hist.length - 1];
      ctx.font = `${(mini ? 11 : 15) * dpr}px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif`;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(last.n > 0 ? '🥺' : '😭', xOf(last.t), yN(Math.max(1, last.n)));
    }
  }

  window.PuyuChart = { drawChart, factionColor };
})();
