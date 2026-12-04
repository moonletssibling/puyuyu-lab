// 系統別ミニマップ: 選んだ系統（とその子孫）がシャーレのどこにいるかを小さな地図で並べる
(function () {
  'use strict';

  const M = 128;          // 地図の解像度（一辺）
  const MAX_PINS = 6;
  const COLORS = ['#e2725b', '#3b8fd6', '#4f9a4f', '#9b6fd6', '#d69a2b', '#2fa79a'];

  function hex(c) {
    return [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
  }

  class MiniMaps {
    constructor(container, onSelect, onChange) {
      this.el = container;
      this.onSelect = onSelect;
      this.onChange = onChange;
      this.pins = [];
      this.tiles = new Map();
    }

    clear() {
      this.pins = [];
      this.sync();
    }

    has(id) { return this.pins.includes(id); }

    add(id) {
      if (id == null || this.has(id)) return;
      if (this.pins.length >= MAX_PINS) this.pins.shift();
      this.pins.push(id);
      this.sync();
    }

    remove(id) {
      this.pins = this.pins.filter((p) => p !== id);
      this.sync();
    }

    // いま数の多い系統で埋める（同じ系統の祖先と子孫が重複しないように）
    fillTop(sim) {
      const alive = sim.strains.filter((s) => s.count > 0).sort((a, b) => b.count - a.count);
      this.pins = alive.slice(0, MAX_PINS).map((s) => s.id);
      this.sync();
    }

    // DOM のタイルをピンに合わせる
    sync() {
      for (const [id, t] of this.tiles) if (!this.has(id)) { t.root.remove(); this.tiles.delete(id); }
      this.pins.forEach((id, k) => {
        let t = this.tiles.get(id);
        if (!t) {
          const root = document.createElement('div');
          root.className = 'tile';
          const canvas = document.createElement('canvas');
          canvas.width = canvas.height = M;
          canvas.title = 'クリックでシャーレ上でも強調';
          canvas.addEventListener('click', () => this.onSelect(id));
          const cap = document.createElement('div');
          cap.className = 'cap';
          const del = document.createElement('button');
          del.className = 'del';
          del.textContent = '✕';
          del.title = 'ミニマップから外す';
          del.addEventListener('click', () => this.remove(id));
          root.append(canvas, cap, del);
          t = { root, canvas, cap };
          this.tiles.set(id, t);
        }
        t.color = COLORS[k % COLORS.length];
        t.root.style.setProperty('--c', t.color);
        this.el.appendChild(t.root); // 並び順をピン順に
      });
      this.onChange && this.onChange(this.pins.length);
    }

    render(sim, selected) {
      if (!this.pins.length) return;
      const pins = this.pins.filter((id) => sim.strains[id]);
      const masks = pins.map((id) => sim.descendants(id));
      const ns = sim.strains.length;
      const bits = new Uint8Array(ns);
      masks.forEach((m, k) => { for (let i = 0; i < ns; i++) if (m[i]) bits[i] |= 1 << k; });

      const { L, occ, strain, inside } = sim;
      const b = Math.max(1, L / M);
      const total = new Uint16Array(M * M);
      const cap = new Uint16Array(M * M);
      const cnt = pins.map(() => new Uint16Array(M * M));
      const clade = pins.map(() => 0);
      for (let y = 0; y < L; y++) {
        const row = y * L, by = ((y / b) | 0) * M;
        for (let x = 0; x < L; x++) {
          const i = row + x;
          if (!inside[i]) continue;
          const k = by + ((x / b) | 0);
          cap[k]++;
          if (occ[i] !== 1) continue;
          total[k]++;
          const bb = bits[strain[i]];
          if (!bb) continue;
          for (let p = 0; p < pins.length; p++) if (bb & (1 << p)) { cnt[p][k]++; clade[p]++; }
        }
      }

      pins.forEach((id, p) => {
        const t = this.tiles.get(id);
        if (!t) return;
        const ctx = t.canvas.getContext('2d');
        const img = ctx.createImageData(M, M);
        const d = img.data;
        const [cr, cg, cb] = hex(t.color);
        for (let k = 0; k < M * M; k++) {
          if (!cap[k]) continue;
          const q = k * 4;
          const tot = total[k] / cap[k];
          const mine = Math.sqrt(cnt[p][k] / cap[k]);
          // 下地（クリーム）→ 他の🥺（灰色）→ この系統（色）
          let r = 252 - 70 * tot, g = 246 - 70 * tot, bl = 236 - 70 * tot;
          r += (cr - r) * mine; g += (cg - g) * mine; bl += (cb - bl) * mine;
          d[q] = r; d[q + 1] = g; d[q + 2] = bl; d[q + 3] = 255;
        }
        ctx.putImageData(img, 0, 0);
        const s = sim.strains[id];
        const share = sim.alive ? (clade[p] / sim.alive) * 100 : 0;
        const html = `<b>${window.PuyuEmoji.TIERS[s.tier]} #${id}</b> ` +
          `<span>${clade[p] ? `子孫 ${clade[p].toLocaleString()}匹 (${share.toFixed(share < 10 ? 1 : 0)}%)` : '全滅'}</span>` +
          `<small>${window.PuyuTree.micLabel(s) || '耐性なし'}</small>`;
        if (t.cap.innerHTML !== html) t.cap.innerHTML = html;
        t.root.classList.toggle('on', id === selected);
      });
    }
  }

  window.PuyuMiniMap = { MiniMaps, MAX_PINS };
})();
