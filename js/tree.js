// 系統樹（Canvas2D）
// 横軸 = 時間。1系統 = 1本の横線（誕生 → 絶滅 or 現在）。
// 枝の太さは一定、色 = 勢力、線の先に 表情・系統番号・耐性。絶滅した枝は薄く。
// ホイールで時間軸を拡大縮小、ドラッグで移動、ダブルクリックで全期間に戻す。
(function () {
  'use strict';

  const MAX_ROWS = 140;
  const LABEL_W = 126;

  function strainColor(s, alpha = 1) {
    return window.PuyuChart.factionColor(s.faction, alpha);
  }

  // 系統の性質のアイコン（🛡️🧬🎲☣️）
  function traitIcons(s) {
    const { TRAITS } = window.PuyuSim;
    return Object.keys(TRAITS).filter((k) => s[k]).map((k) => TRAITS[k].icon).join('');
  }

  function micLabel(s) {
    const { DRUGS } = window.PuyuSim;
    const parts = [];
    const icons = traitIcons(s);
    if (icons) parts.push(icons);
    // 1 より大きい = 耐性、1 より小さい = 付随感受性（元より効く）
    s.mic.forEach((m, k) => {
      if (m >= 1.05) parts.push(`${DRUGS[k].short}×${m < 10 ? m.toFixed(1) : Math.round(m)}`);
      else if (m <= 0.95) parts.push(`${DRUGS[k].short}×${m.toFixed(2).replace(/^0/, '')}`);
    });
    return parts.join(' ');
  }

  function fmtTime(min) {
    const m = Math.floor(min);
    return m < 60 ? `${m}分` : `${Math.floor(m / 60)}時間${m % 60 ? `${m % 60}分` : ''}`;
  }

  class Tree {
    constructor(canvas, tip, onSelect, onRange) {
      this.canvas = canvas;
      this.tip = tip;
      this.onSelect = onSelect;
      this.onRange = onRange;
      this.rows = [];
      this.range = { mode: 'all' };
      // 1本指（マウス）: ドラッグで時間軸を移動、タップ（クリック）で選択
      // 2本指: ピンチで時間軸を拡大縮小
      const pointers = new Map();
      let drag = null, pinch = null;
      const fracAt = (clientX) => {
        const r = canvas.getBoundingClientRect();
        return Math.min(1, Math.max(0, ((clientX - r.left) * this.geom.dpr - this.geom.pad.l) / this.geom.pw));
      };
      canvas.addEventListener('pointerdown', (ev) => {
        canvas.setPointerCapture(ev.pointerId);
        pointers.set(ev.pointerId, ev.clientX);
        if (pointers.size === 1) {
          drag = { x: ev.clientX, moved: false, view: this.view() };
        } else if (pointers.size === 2 && this.geom) {
          drag = null;
          const [a, b] = [...pointers.values()];
          const v = this.view();
          const frac = fracAt((a + b) / 2);
          pinch = { d0: Math.abs(a - b) || 1, span0: v.t1 - v.t0, at: v.t0 + frac * (v.t1 - v.t0) };
          this.tip.hidden = true;
        }
      });
      canvas.addEventListener('pointermove', (ev) => {
        if (!pointers.has(ev.pointerId)) { if (ev.pointerType === 'mouse') this.hover(ev); return; }
        pointers.set(ev.pointerId, ev.clientX);
        if (pinch && pointers.size >= 2) {
          const [a, b] = [...pointers.values()];
          const span = Math.max(10, Math.min(this.sim.t || 1, pinch.span0 * pinch.d0 / (Math.abs(a - b) || 1)));
          const frac = fracAt((a + b) / 2);
          this.setManual(pinch.at - frac * span, pinch.at - frac * span + span);
          return;
        }
        if (!drag) { if (ev.pointerType === 'mouse') this.hover(ev); return; }
        const dx = ev.clientX - drag.x;
        if (Math.abs(dx) > 6) drag.moved = true;
        if (!drag.moved || !this.geom) return;
        const { t0, t1 } = drag.view;
        const dt = (-dx * this.geom.dpr / this.geom.pw) * (t1 - t0);
        this.setManual(t0 + dt, t1 + dt);
        this.tip.hidden = true;
      });
      const end = (ev) => {
        if (pointers.size === 1 && drag && !drag.moved && ev.type === 'pointerup') {
          const s = this.pick(ev);
          this.onSelect(s && s.id !== this.selected ? s.id : null);
          // タッチではマウスオーバーが無いので、タップしたときに詳細を出す
          if (ev.pointerType !== 'mouse' && s) this.hover(ev); else if (ev.pointerType !== 'mouse') this.tip.hidden = true;
        }
        pointers.delete(ev.pointerId);
        if (pointers.size < 2) pinch = null;
        if (pointers.size === 0) drag = null;
        else if (!pinch) drag = null; // ピンチ後に残った指ではドラッグしない
      };
      canvas.addEventListener('pointerup', end);
      canvas.addEventListener('pointercancel', end);
      canvas.addEventListener('mouseleave', () => { this.tip.hidden = true; });
      canvas.addEventListener('dblclick', () => this.setRange('all'));
      canvas.addEventListener('wheel', (ev) => {
        ev.preventDefault();
        if (!this.geom || !this.sim) return;
        const { t0, t1 } = this.view();
        const r = canvas.getBoundingClientRect();
        const frac = Math.min(1, Math.max(0, ((ev.clientX - r.left) * this.geom.dpr - this.geom.pad.l) / this.geom.pw));
        const at = t0 + frac * (t1 - t0);
        const span = Math.max(10, Math.min(this.sim.t || 1, (t1 - t0) * Math.exp(ev.deltaY * 0.0015)));
        this.setManual(at - frac * span, at - frac * span + span);
      }, { passive: false });
    }

    // 表示中の時間範囲
    view() {
      const now = Math.max(this.sim ? this.sim.t : 1, 1);
      if (this.range.mode === 'last') return { t0: Math.max(0, now - this.range.span), t1: now };
      if (this.range.mode === 'manual') return { t0: this.range.t0, t1: this.range.t1 };
      return { t0: 0, t1: now };
    }

    setRange(mode, span) {
      this.range = mode === 'last' ? { mode, span } : { mode: 'all' };
      this.onRange && this.onRange(this.range);
      if (this.sim) this.draw(this.sim, this.selected);
    }

    setManual(t0, t1) {
      const now = Math.max(this.sim.t, 1);
      const span = t1 - t0;
      if (t0 < 0) { t0 = 0; t1 = span; }
      if (t1 > now) { t1 = now; t0 = Math.max(0, now - span); }
      this.range = { mode: 'manual', t0, t1 };
      this.onRange && this.onRange(this.range);
      this.draw(this.sim, this.selected);
    }

    // 表示する系統を選ぶ。表示範囲に生きていた系統のうち、最大個体数の多い順に
    // 祖先ごと入れていき、行が埋まったら止める
    visible(sim, capacity, t0, t1) {
      const strains = sim.strains;
      const keep = new Uint8Array(strains.length);
      let n = 0;
      const add = (id) => {
        for (let k = id; k >= 0 && !keep[k]; k = strains[k].parent) { keep[k] = 1; n++; }
      };
      const overlaps = (s) => s.born <= t1 && (s.died == null ? sim.t : s.died) >= t0;
      for (const s of strains) if (s.parent < 0 && overlaps(s)) add(s.id);
      if (this.selected != null && strains[this.selected]) add(this.selected);
      const order = strains.filter((s) => s.parent >= 0 && s.peak >= 2 && overlaps(s)).sort((a, b) => b.peak - a.peak);
      for (const s of order) {
        if (n >= capacity) break;
        add(s.id);
      }
      const rows = [];
      const visit = (s) => {
        rows.push({ s });
        for (const c of s.children) if (keep[c]) visit(strains[c]);
      };
      for (const s of strains) if (s.parent < 0 && keep[s.id]) visit(s);
      this.hidden = strains.length - rows.length;
      return rows;
    }

    draw(sim, selected) {
      this.sim = sim;
      this.selected = selected;
      const c = this.canvas;
      const ctx = c.getContext('2d');
      const dpr = window.devicePixelRatio || 1;
      const r = c.getBoundingClientRect();
      const w = Math.round(r.width * dpr), h = Math.round(r.height * dpr);
      if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
      ctx.clearRect(0, 0, w, h);
      if (!w || !h) return;

      const { t0, t1 } = this.view();
      const pad = { l: 8 * dpr, r: LABEL_W * dpr, t: 6 * dpr, b: 18 * dpr };
      const pw = w - pad.l - pad.r, ph = h - pad.t - pad.b;
      const rows = this.visible(sim, Math.min(MAX_ROWS, Math.floor(ph / (13 * dpr))), t0, t1);
      this.rows = rows;
      const rh = Math.min(18 * dpr, ph / Math.max(1, rows.length));
      this.geom = { pad, rh, dpr, pw };
      const span = Math.max(1e-6, t1 - t0);
      const xOf = (t) => pad.l + pw * Math.min(1.02, Math.max(-0.02, (t - t0) / span));
      const yOf = (i) => pad.t + rh * (i + 0.5);
      // 枝の太さは個体数によらず一定（細いと選びにくく、太いと隣と重なる）
      const branchW = Math.max(1.5 * dpr, Math.min(rh * 0.45, 3.5 * dpr));
      const sel = selected != null ? sim.descendants(selected) : null;
      const rowOf = new Map(rows.map((r, i) => [r.s.id, i]));

      // 時間軸
      ctx.font = `${10 * dpr}px 'IBM Plex Sans JP', system-ui, sans-serif`;
      ctx.fillStyle = '#76716a';
      ctx.textBaseline = 'top';
      ctx.textAlign = 'left';
      ctx.fillText(fmtTime(t0), pad.l, h - pad.b + 4 * dpr);
      ctx.textAlign = 'right';
      ctx.fillText(fmtTime(t1), pad.l + pw, h - pad.b + 4 * dpr);
      ctx.strokeStyle = '#e6e3dc';
      ctx.lineWidth = dpr;
      ctx.beginPath(); ctx.moveTo(pad.l, h - pad.b); ctx.lineTo(pad.l + pw, h - pad.b); ctx.stroke();

      // 選択行の背景
      if (selected != null && rowOf.has(selected)) {
        ctx.fillStyle = 'rgba(245,196,0,0.18)';
        ctx.fillRect(0, yOf(rowOf.get(selected)) - rh / 2, w, rh);
      }

      ctx.save();
      ctx.beginPath(); ctx.rect(0, 0, pad.l + pw + 2 * dpr, h - pad.b); ctx.clip();
      rows.forEach(({ s }, i) => {
        const dimSel = sel && !sel[s.id];
        const alive = s.count > 0;
        const a = (alive ? 1 : 0.28) * (dimSel ? 0.25 : 1);
        const y = yOf(i);
        const x0 = xOf(s.born), x1 = Math.max(x0 + 2 * dpr, xOf(alive ? sim.t : s.died));
        if (s.parent >= 0 && rowOf.has(s.parent) && s.born >= t0) {
          ctx.strokeStyle = strainColor(s, a * 0.6);
          ctx.lineWidth = dpr;
          ctx.beginPath(); ctx.moveTo(x0, yOf(rowOf.get(s.parent))); ctx.lineTo(x0, y); ctx.stroke();
        }
        ctx.strokeStyle = strainColor(s, a);
        ctx.lineWidth = branchW;
        ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(x1, y); ctx.stroke();
      });
      ctx.restore();

      // ラベル（表情・番号・耐性）
      if (rh >= 9 * dpr) {
        rows.forEach(({ s }, i) => {
          const alive = s.count > 0;
          const a = (alive ? 1 : 0.35) * (sel && !sel[s.id] ? 0.3 : 1);
          const end = alive ? sim.t : s.died;
          if (end < t0 || s.born > t1) return;
          const x = Math.min(pad.l + pw, xOf(end)) + 4 * dpr, y = yOf(i);
          const fs = Math.min(13 * dpr, rh * 0.85);
          ctx.globalAlpha = a;
          ctx.textBaseline = 'middle';
          ctx.textAlign = 'left';
          ctx.font = `${fs}px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif`;
          ctx.fillText(alive ? window.PuyuEmoji.TIERS[s.tier] : '💀', x, y);
          ctx.font = `${Math.min(10.5 * dpr, rh * 0.75)}px 'IBM Plex Sans JP', system-ui, sans-serif`;
          ctx.fillStyle = '#3a2e2a';
          const id = `#${s.id}`;
          ctx.fillText(id, x + fs + 3 * dpr, y);
          ctx.fillStyle = '#8a7a72';
          const lbl = micLabel(s);
          if (lbl) ctx.fillText(lbl, x + fs + 6 * dpr + ctx.measureText(id).width, y);
          ctx.globalAlpha = 1;
        });
      }
    }

    pick(ev) {
      if (!this.geom) return null;
      const r = this.canvas.getBoundingClientRect();
      const { pad, rh, dpr } = this.geom;
      const i = Math.floor(((ev.clientY - r.top) * dpr - pad.t) / rh);
      return this.rows[i] ? this.rows[i].s : null;
    }

    hover(ev) {
      const s = this.pick(ev);
      if (!s) { this.tip.hidden = true; return; }
      this.tip.innerHTML = window.PuyuTree.describe(this.sim, s) +
        '<br><span class="muted">クリック（タップ）で子孫を強調 ・ ホイール（ピンチ）で拡大 ・ ドラッグで移動</span>';
      this.tip.hidden = false;
      const box = this.canvas.parentElement.getBoundingClientRect();
      const x = ev.clientX - box.left + 12, y = ev.clientY - box.top + 12;
      this.tip.style.left = `${Math.max(0, Math.min(x, box.width - this.tip.offsetWidth - 4))}px`;
      this.tip.style.top = `${Math.max(0, Math.min(y, box.height - this.tip.offsetHeight - 4))}px`;
    }
  }

  // 系統の説明（ツールチップ・ミニマップで共通）
  function describe(sim, s) {
    const { DRUGS } = window.PuyuSim;
    const share = sim.alive ? (s.count / sim.alive) * 100 : 0;
    return `<b>${window.PuyuEmoji.TIERS[s.tier]} 系統#${s.id}</b>` +
      ` <span class="muted">勢力${s.faction}${s.parent >= 0 ? ` ・ 親 #${s.parent}` : ' ・ 祖先'}</span><br>` +
      `${s.count > 0 ? `${s.count.toLocaleString()}匹（${share.toFixed(1)}%）` : `絶滅（${fmtTime(s.died)}）`}` +
      ` ・ 最大 ${s.peak.toLocaleString()}匹<br>` +
      DRUGS.map((d, k) => `${d.icon}×${s.mic[k] < 1 ? s.mic[k].toFixed(2) : s.mic[k].toFixed(1)}`).join(' ') +
      ` ・ 増殖 ${((1 / s.tdF) * 100).toFixed(0)}% ・ ${fmtTime(s.born)} 誕生` +
      traitLines(sim, s);
  }

  function traitLines(sim, s) {
    const { TRAITS, DRUGS } = window.PuyuSim;
    const out = [];
    if (s.enz) out.push(`${TRAITS.enz.icon} 分解酵素：周りの 💊 を分解する`);
    if (s.pl) {
      const d = DRUGS[s.pl.k];
      out.push(`${TRAITS.pl.icon} プラスミド P${s.pl.id}（${d.icon}×${s.pl.f.toFixed(1)}）` +
        (s.hgt >= 0 ? `：勢力${sim.strains[s.hgt].faction} の #${s.hgt} から受け取った` : '：ここで生まれた'));
    }
    if (s.mut) out.push(`${TRAITS.mut.icon} ミューテーター：変異しやすい`);
    if (s.prod) out.push(`${TRAITS.prod.icon} 抗🥺物質を出す：ほかの勢力を寄せつけない`);
    if (s.phR) out.push(`${TRAITS.phR.icon} ファージ耐性：感染しないが、💊🧊 が効きやすい`);
    if (s.lys) out.push(`${TRAITS.lys.icon} プロファージ：🕸️ に感染しない。ストレスで目を覚まして溶ける`);
    if (s.bf) out.push(`${TRAITS.bf.icon} バイオフィルム：集まると膜を作り、薬・毒・ファージを防ぐ`);
    if (s.qs) out.push(`${TRAITS.qs.icon} クオラムセンシング：数がそろってから ${['enz', 'prod', 'bf'].filter((k) => s[k]).map((k) => TRAITS[k].icon).join('') || '（作るものなし）'} を作る`);
    if (s.xf) out.push(`${TRAITS.xf.icon} 副産物を食べる：ほかの🥺の出したもので増える`);
    return out.length ? `<br>${out.join('<br>')}` : '';
  }

  window.PuyuTree = { Tree, strainColor, micLabel, describe };
})();
