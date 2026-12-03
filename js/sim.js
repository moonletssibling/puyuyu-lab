// シミュレーション本体（描画には依存しない）
//
// モデルの概要
// - シャーレは L×L の格子。1マスに🥺が最大1匹。
// - 栄養 S と 抗🥺物質 D は粗い格子（G×G、1マス = 8×8 サイト）の濃度場で、拡散する。
// - 各🥺は「次のイベント時刻」を持つ。イベント時に
//     1. 抗🥺物質で死ぬか判定（増殖中ほど効きやすい）
//     2. 飢餓で死ぬか判定
//     3. Monod 式 f = S/(Ks+S) の確率で分裂を試みる
// - 寒天培地モードでは、娘細胞は隣のマスへ押し出し（shove）で置かれる。
//   押し出せる距離に上限があるので、コロニーが大きくなると外周しか増えなくなる。
// - 液体培養モードでは、空いているマスにランダムに置かれ、濃度場は常に均一。
// - 抗🥺物質は3種類（殺🥺剤・静🥺剤・溶🥺剤）。それぞれ別の濃度場を持つ。
// - 分裂時に低確率で変異し、どれか1種類への耐性（MIC）が上がった新しい系統が生まれる。
//   耐性が高いほど増殖が遅くなる（コスト）。
(function () {
  'use strict';

  const EMPTY = 0, ALIVE = 1, DYING = 2;
  const COARSE = 8;          // 粗い格子1マスあたりのサイト数（一辺）
  const KS = 0.15;           // Monod 半飽和定数（細胞数相当/サイト）
  const MAINTENANCE = 0.0003; // 生きているだけで消費する栄養（/匹/分）
  const STARVE_C = 0.03;     // これ未満の栄養で飢餓死が起きる
  const STARVE_P = 0.08;     // 飢餓時のイベントあたり死亡確率
  const LYSIS_RELEASE = 0.5; // 死ぬと栄養に戻る量
  const DIFFUSION = 0.06;    // 粗い格子での拡散係数（マス²/分）
  const CORPSE_SEC = 0.7;    // 😭 が表示される実時間（秒）
  const MAX_STRAINS = 60000;

  // 抗🥺物質の種類
  const DRUGS = [
    { key: 'kill', icon: '💊', name: '殺🥺剤', short: '殺', color: '#9b6fd6', halflife: 240, diff: 1,
      desc: '分裂しようとしている🥺を殺す。休眠中の🥺には効きにくい。' },
    { key: 'stop', icon: '🧊', name: '静🥺剤', short: '静', color: '#3b8fd6', halflife: 480, diff: 0.7,
      desc: '分裂を止めるだけで殺さない。長持ちする。' },
    { key: 'lyse', icon: '🧪', name: '溶🥺剤', short: '溶', color: '#e0525a', halflife: 90, diff: 1.5,
      desc: '休眠中でも溶かして殺すが、効きは穏やか。すぐ分解される。' },
  ];
  const ND = DRUGS.length;

  // 組み合わせの効果
  const ANTAGONISM = 0.8; // 🧊 静🥺剤で分裂が止まると、💊 殺🥺剤の効きがこの割合まで落ちる
  const SYNERGY = 1.5;    // 🧪 溶🥺剤で傷むと、💊 殺🥺剤の実効濃度が最大 (1 + SYNERGY) 倍になる
  const INTERACTIONS = [
    { pair: '💊 + 🧊', kind: '拮抗', text: `静🥺剤で分裂が止まった🥺には殺🥺剤が効きにくい（最大 ${ANTAGONISM * 100}% 減）。` },
    { pair: '💊 + 🧪', kind: '相乗', text: `溶🥺剤で傷んだ🥺には殺🥺剤がよく効く（実効濃度が最大 ${1 + SYNERGY} 倍）。` },
    { pair: '🧊 + 🧪', kind: '独立', text: '溶🥺剤は分裂していなくても効くので、静🥺剤と一緒でも効きは変わらない。' },
  ];
  const MAX_TIER = 10;

  // 投与パターン: 各粗格子マスの重み（0〜）を返す。u,v はシャーレ中心からの相対位置（-1〜1）
  const PATTERNS = {
    all: () => 1,
    left: (u) => (u < 0 ? 1 : 0),
    right: (u) => (u >= 0 ? 1 : 0),
    top: (u, v) => (v < 0 ? 1 : 0),
    bottom: (u, v) => (v >= 0 ? 1 : 0),
    quarter: (u, v) => (u < 0 && v < 0 ? 1 : 0),
    rings: (u, v) => [0, 1, 4, 16, 64][Math.min(4, Math.floor(Math.hypot(u, v) * 5))],
    linear: (u) => (u + 1) / 2,
  };

  const RAYS = 48; // 押し出す方向の数（多いほどコロニーが丸くなる）

  // 角度ごとに、中心から外へ伸びる連続したマスの列を作っておく
  function makeRays(maxPush) {
    const rays = [];
    for (let a = 0; a < RAYS; a++) {
      const th = (a / RAYS) * Math.PI * 2;
      const dx = [], dy = [];
      let px = 0, py = 0;
      for (let k = 1; dx.length < maxPush; k++) {
        const x = Math.round(Math.cos(th) * k * 0.5), y = Math.round(Math.sin(th) * k * 0.5);
        if (x === px && y === py) continue;
        dx.push(x); dy.push(y);
        px = x; py = y;
      }
      rays.push({ dx: Int16Array.from(dx), dy: Int16Array.from(dy) });
    }
    return rays;
  }

  function randn() {
    let u = 0;
    while (u === 0) u = Math.random();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * Math.random());
  }

  class Sim {
    constructor(L, cfg) {
      this.cfg = cfg; // 参照を保持（UI から書き換えられる）
      this.L = L;
      this.G = L / COARSE;
      const n = L * L;
      this.occ = new Uint8Array(n);
      this.strain = new Uint16Array(n);
      this.next = new Float32Array(n);
      this.anim = new Float32Array(n); // 状態が変わった時刻（アニメ用の時計）
      this.inside = new Uint8Array(n);
      const c = (L - 1) / 2, R = L / 2 - 1;
      this.dishR = R;
      for (let y = 0; y < L; y++) for (let x = 0; x < L; x++) {
        if ((x - c) ** 2 + (y - c) ** 2 <= R * R) this.inside[y * L + x] = 1;
      }
      const G = this.G;
      this.S = new Float32Array(G * G);
      this.drug = DRUGS.map(() => new Float32Array(G * G));
      this.tmp = new Float32Array(G * G);
      this.gInside = new Uint8Array(G * G);
      for (let gy = 0; gy < G; gy++) for (let gx = 0; gx < G; gx++) {
        const cx = gx * COARSE + COARSE / 2, cy = gy * COARSE + COARSE / 2;
        if ((cx - c) ** 2 + (cy - c) ** 2 <= (R + COARSE) ** 2) this.gInside[gy * G + gx] = 1;
      }
      this.gCount = this.gInside.reduce((a, b) => a + b, 0);
      // 粗い格子ごとのシャーレ内サイト数と、空きサイト数（census で更新）
      this.gCap = new Uint16Array(G * G);
      for (let i = 0; i < n; i++) if (this.inside[i]) {
        this.gCap[((i / L | 0) >> 3) * G + ((i % L) >> 3)]++;
      }
      this.gFree = Uint16Array.from(this.gCap);
      this.freeTotal = this.inside.reduce((a, b) => a + b, 0);
      for (let i = 0; i < G * G; i++) if (this.gInside[i]) this.S[i] = cfg.nutrient;

      this.t = 0;
      this.clock = 0;   // アニメ用の時計（再生中だけ進む実時間）
      this.alive = 0;
      this.deaths = 0;
      this.drugDeaths = 0;
      this.maxAlive = 0;
      this.schedules = [];
      this.strains = [];
      this.factions = 0;
      this.factionCount = [0]; // 勢力ごとの個体数（勢力番号は 1 から）
      this.history = [];
      this.lastSample = -Infinity;
      this.bbox = null;
      this.maxPush = Math.max(8, L >> 3);
      this.rays = makeRays(this.maxPush);
    }

    // ---------- 系統 ----------
    newFaction() {
      const hue = (this.factions * 137.508) % 360;
      this.factions++;
      this.factionCount.push(0);
      return this.addStrain(-1, DRUGS.map(() => 1), hue, this.factions);
    }

    addStrain(parent, mic, hue, faction) {
      if (this.strains.length >= MAX_STRAINS) return parent;
      const id = this.strains.length;
      let cost = 0, top = 0;
      for (const m of mic) {
        const l = Math.log2(Math.max(1, m));
        cost += l;
        if (l > top) top = l;
      }
      const s = {
        id, parent, mic, hue: ((hue % 360) + 360) % 360, faction,
        tdF: 1 + 0.12 * cost,                                  // 耐性のコスト
        tier: Math.min(MAX_TIER, Math.floor(top + 1e-9)),      // 見た目（表情）の段階
        born: this.t, died: null, count: 0, peak: 0, children: [],
      };
      this.strains.push(s);
      if (parent >= 0) this.strains[parent].children.push(id);
      return id;
    }

    // 系統 id とその子孫すべてに印をつけた配列
    descendants(id) {
      const mark = new Uint8Array(this.strains.length);
      const stack = [id];
      while (stack.length) {
        const k = stack.pop();
        mark[k] = 1;
        for (const c of this.strains[k].children) stack.push(c);
      }
      return mark;
    }

    // ---------- 植える ----------
    plant(x, y, strainId) {
      const L = this.L;
      x = Math.round(x); y = Math.round(y);
      if (x < 0 || y < 0 || x >= L || y >= L) return false;
      const i = y * L + x;
      if (!this.inside[i] || this.occ[i] !== EMPTY) return false;
      const sid = strainId ?? this.newFaction();
      this.occ[i] = ALIVE;
      this.strain[i] = sid;
      this.next[i] = this.t + this.cfg.lag + Math.random() * this.cfg.td;
      this.anim[i] = this.clock;
      this.strains[sid].count++;
      this.strains[sid].peak = Math.max(this.strains[sid].peak, this.strains[sid].count);
      this.factionCount[this.strains[sid].faction]++;
      this.alive++;
      return true;
    }

    // ---------- 薬剤・栄養の投下 ----------
    // what: 'food' または 薬剤の番号（0..2）
    field(what) { return what === 'food' ? this.S : this.drug[what]; }

    // 筆: (x, y) を中心にガウス分布でまく
    drop(what, x, y, amount, radius) {
      const G = this.G;
      const gx0 = x / COARSE, gy0 = y / COARSE;
      const r = radius / COARSE;
      const arr = this.field(what);
      for (let gy = Math.max(0, Math.floor(gy0 - r * 2)); gy < Math.min(G, gy0 + r * 2); gy++) {
        for (let gx = Math.max(0, Math.floor(gx0 - r * 2)); gx < Math.min(G, gx0 + r * 2); gx++) {
          const k = gy * G + gx;
          if (!this.gInside[k]) continue;
          const d2 = (gx + 0.5 - gx0) ** 2 + (gy + 0.5 - gy0) ** 2;
          arr[k] += amount * Math.exp(-d2 / (r * r));
        }
      }
      if (this.cfg.liquid) this.stir();
    }

    // パターン投与（全体・半分・1/4・勾配など）
    dose(what, pattern, amount) {
      const { G, gInside } = this;
      const f = PATTERNS[pattern];
      if (!f) return;
      const arr = this.field(what);
      const half = this.L / 2;
      for (let gy = 0; gy < G; gy++) for (let gx = 0; gx < G; gx++) {
        const k = gy * G + gx;
        if (!gInside[k]) continue;
        const u = Math.max(-1, Math.min(0.9999, ((gx + 0.5) * COARSE - half) / this.dishR));
        const v = Math.max(-1, Math.min(0.9999, ((gy + 0.5) * COARSE - half) / this.dishR));
        arr[k] += amount * f(u, v);
      }
      if (this.cfg.liquid) this.stir();
    }

    // 定期投与
    addSchedule(what, pattern, amount, every) {
      this.schedules.push({ what, pattern, amount, every, next: this.t });
    }

    // ---------- 時間発展 ----------
    advance(dtSim, dtReal) {
      this.clock += dtReal;
      const cfg = this.cfg;
      const steps = Math.min(6, Math.max(1, Math.ceil(dtSim / (cfg.td / 6))));
      const h = dtSim / steps;
      for (let s = 0; s < steps; s++) {
        this.t += h;
        for (const sc of this.schedules) {
          while (sc.next <= this.t) { this.dose(sc.what, sc.pattern, sc.amount); sc.next += sc.every; }
        }
        this.events();
        this.fields(h);
        if (this.t - this.lastSample >= 1) this.sample();
      }
    }

    events() {
      const { L, occ, next, strain, S, G, strains, cfg } = this;
      const [D0, D1, D2] = this.drug;
      const t = this.t;
      const shift = Math.log2(COARSE);
      const liquid = cfg.liquid;
      const n = L * L;
      for (let i = 0; i < n; i++) {
        if (occ[i] !== ALIVE || next[i] > t) continue;
        const x = i % L, y = (i / L) | 0;
        const g = (y >> shift) * G + (x >> shift);
        const st = strains[strain[i]];
        const c = Math.max(0, S[g]);
        const f = c / (KS + c);
        // 濃度 / MIC の2乗（ヒル係数2）
        const a1 = D1[g] / st.mic[1], a2 = D2[g] / st.mic[2];
        const x1 = a1 * a1, x2 = a2 * a2;
        const h2 = x2 / (1 + x2);
        const a0 = (D0[g] / st.mic[0]) * (1 + SYNERGY * h2); // 相乗: 溶🥺剤で殺🥺剤が効きやすく
        const x0 = a0 * a0;

        // 1. 抗🥺物質
        //    殺🥺剤: 増殖中ほど効く。静🥺剤で止まっている🥺にも効きにくい
        //    溶🥺剤: 増殖していなくても効く
        const block = x1 / (1 + x1);
        const pKill0 = 0.85 * (x0 / (1 + x0)) * (0.2 + 0.8 * f) * (1 - ANTAGONISM * block); // 拮抗
        const pKill2 = 0.45 * h2;
        const pDrug = 1 - (1 - pKill0) * (1 - pKill2);
        if (pDrug > 0 && Math.random() < pDrug) { this.kill(i, g, true); continue; }
        // 2. 飢餓
        if (c < STARVE_C && Math.random() < STARVE_P * (1 - c / STARVE_C)) { this.kill(i, g, false); continue; }
        // 3. 分裂（栄養が足りないか、薬剤で阻害されると見送り）
        const td = cfg.td * st.tdF;
        if (Math.random() < (f / (1 + x0)) * (1 - 0.97 * block)) {
          const j = liquid
            ? (this.freeTotal > 0 ? this.placeRandom() : -1)
            : (this.freeNear(x >> shift, y >> shift) ? this.shove(x, y) : -1);
          if (j >= 0) {
            // 変異
            let sid = strain[i];
            if (Math.random() < cfg.mutation) {
              const mic = st.mic.slice();
              const k = (Math.random() * ND) | 0;
              mic[k] = Math.max(1, mic[k] * Math.exp(0.45 + 0.5 * randn()));
              sid = this.addStrain(st.id, mic, st.hue + randn() * 40, st.faction);
            }
            occ[j] = ALIVE;
            strain[j] = sid;
            next[j] = t + this.interval(td * strains[sid].tdF / st.tdF);
            this.anim[j] = this.clock;
            this.anim[i] = this.clock;
            strains[sid].count++;
            if (strains[sid].count > strains[sid].peak) strains[sid].peak = strains[sid].count;
            this.factionCount[st.faction]++;
            this.alive++;
            S[g] -= 1 / (COARSE * COARSE);
            next[i] = t + this.interval(td);
            continue;
          }
          // 押し出せない（混みすぎ）。しばらく待つ
          next[i] = t + td * (1 + 2 * Math.random());
        } else {
          next[i] = t + td * (0.3 + 0.7 * Math.random());
        }
      }
    }

    interval(td) {
      return Math.max(td * 0.25, td * (1 + this.cfg.cv * randn()));
    }

    kill(i, g, byDrug) {
      this.occ[i] = DYING;
      this.anim[i] = this.clock;
      const st = this.strains[this.strain[i]];
      if (--st.count === 0) st.died = this.t;
      this.factionCount[st.faction]--;
      this.alive--;
      this.deaths++;
      if (byDrug) this.drugDeaths++;
      this.S[g] += LYSIS_RELEASE / (COARSE * COARSE);
    }

    // 寒天培地: ランダムな方向に一列押し出して隣を空ける
    shove(x, y) {
      const { L, occ, inside, rays } = this;
      let bestRay = null, bestK = Infinity;
      for (let tries = 0; tries < 3; tries++) {
        const ray = rays[(Math.random() * RAYS) | 0];
        const lim = Math.min(ray.dx.length, bestK - 1);
        for (let k = 0; k < lim; k++) {
          const xx = x + ray.dx[k], yy = y + ray.dy[k];
          if (xx < 0 || yy < 0 || xx >= L || yy >= L) break;
          const j = yy * L + xx;
          if (!inside[j]) break;
          if (occ[j] === EMPTY) { bestRay = ray; bestK = k; break; }
        }
      }
      if (!bestRay) return -1;
      // 端から順に1マスずつずらす
      const { dx, dy } = bestRay;
      for (let k = bestK; k > 0; k--) {
        const to = (y + dy[k]) * L + (x + dx[k]);
        const from = (y + dy[k - 1]) * L + (x + dx[k - 1]);
        this.occ[to] = this.occ[from];
        this.strain[to] = this.strain[from];
        this.next[to] = this.next[from];
        this.anim[to] = this.anim[from];
      }
      return (y + dy[0]) * L + (x + dx[0]);
    }

    // 周囲（粗い格子 3×3）に空きがあるか。無ければ押し出しの探索を省く
    freeNear(gx, gy) {
      const { G, gFree } = this;
      for (let oy = -1; oy <= 1; oy++) {
        const yy = gy + oy;
        if (yy < 0 || yy >= G) continue;
        for (let ox = -1; ox <= 1; ox++) {
          const xx = gx + ox;
          if (xx >= 0 && xx < G && gFree[yy * G + xx] > 0) return true;
        }
      }
      return false;
    }

    // 液体培養: 空いている場所にランダムに置く
    placeRandom() {
      const { L, occ, inside } = this;
      for (let tries = 0; tries < 24; tries++) {
        const j = (Math.random() * L * L) | 0;
        if (inside[j] && occ[j] === EMPTY) return j;
      }
      return -1;
    }

    fields(h) {
      const { G, S, gInside, tmp } = this;
      const cellsPer = COARSE * COARSE;
      // 維持消費（生きている🥺の数に比例）。粗い格子ごとに数えるのは重いので、
      // 描画時に集計した粗格子ごとの個体数を使う。
      const pop = this.gPop;
      if (pop) {
        for (let k = 0; k < G * G; k++) {
          if (pop[k]) S[k] = Math.max(0, S[k] - MAINTENANCE * pop[k] * h / cellsPer);
        }
      }
      const fixed = this.cfg.drugFixed; // 寒天に固定: 分解も拡散もしない
      if (!fixed) {
        DRUGS.forEach((d, n) => {
          const decay = Math.exp(-Math.LN2 / d.halflife * h);
          const D = this.drug[n];
          for (let k = 0; k < G * G; k++) D[k] *= decay;
        });
      }

      if (this.cfg.liquid) { this.stir(); return; }
      const spread = (arr, coef) => {
        let a = DIFFUSION * coef * h;
        const iters = Math.ceil(a / 0.2);
        a /= iters;
        for (let it = 0; it < iters; it++) diffuse(arr, tmp, gInside, G, a);
      };
      spread(S, 1);
      if (!fixed) DRUGS.forEach((d, n) => spread(this.drug[n], d.diff));
    }

    stir() {
      for (const arr of [this.S, ...this.drug]) {
        let sum = 0;
        for (let k = 0; k < arr.length; k++) if (this.gInside[k]) sum += arr[k];
        const m = sum / this.gCount;
        for (let k = 0; k < arr.length; k++) if (this.gInside[k]) arr[k] = m;
      }
    }

    // 粗い格子ごとの個体数・コロニーの範囲・死骸の掃除（毎フレーム）
    census() {
      const { L, G, occ, anim, clock } = this;
      if (!this.gPop || this.gPop.length !== G * G) this.gPop = new Uint16Array(G * G);
      const pop = this.gPop;
      pop.fill(0);
      const free = this.gFree;
      free.set(this.gCap);
      let used = 0;
      const shift = Math.log2(COARSE);
      let x0 = L, y0 = L, x1 = -1, y1 = -1;
      for (let y = 0; y < L; y++) {
        const row = y * L;
        const gRow = (y >> shift) * G;
        for (let x = 0; x < L; x++) {
          const o = occ[row + x];
          if (o === EMPTY) continue;
          if (o === DYING && clock - anim[row + x] > CORPSE_SEC) { occ[row + x] = EMPTY; continue; }
          const g = gRow + (x >> shift);
          if (o === ALIVE) pop[g]++;
          free[g]--;
          used++;
          if (x < x0) x0 = x;
          if (x > x1) x1 = x;
          if (y < y0) y0 = y;
          if (y > y1) y1 = y;
        }
      }
      this.bbox = x1 >= 0 ? { x0, y0, x1, y1 } : null;
      this.freeTotal = this.gCap.reduce((a, b) => a + b, 0) - used;
    }

    sample() {
      let s = 0;
      const d = DRUGS.map(() => 0);
      for (let k = 0; k < this.S.length; k++) {
        if (!this.gInside[k]) continue;
        s += this.S[k];
        for (let n = 0; n < ND; n++) d[n] += this.drug[n][k];
      }
      if (this.alive > this.maxAlive) this.maxAlive = this.alive;
      this.history.push({
        t: this.t, n: this.alive, s: s / this.gCount, d: d.map((v) => v / this.gCount),
        f: this.factionCount.slice(),
      });
      this.lastSample = this.t;
      // 長くなりすぎたら間引く
      if (this.history.length > 3000) this.history = this.history.filter((_, i) => i % 2 === 0);
    }

    // 直近の比増殖速度（倍加/分）
    growthRate(window) {
      const h = this.history;
      if (h.length < 2) return 0;
      const now = h[h.length - 1];
      let i = h.length - 1;
      while (i > 0 && now.t - h[i].t < window) i--;
      const past = h[i];
      if (now.t - past.t <= 0 || past.n <= 0 || now.n <= 0) return 0;
      return (Math.log2(now.n) - Math.log2(past.n)) / (now.t - past.t);
    }
  }

  function diffuse(arr, tmp, mask, G, a) {
    for (let y = 0; y < G; y++) for (let x = 0; x < G; x++) {
      const k = y * G + x;
      if (!mask[k]) { tmp[k] = 0; continue; }
      const v = arr[k];
      let lap = 0;
      if (x > 0 && mask[k - 1]) lap += arr[k - 1] - v;
      if (x < G - 1 && mask[k + 1]) lap += arr[k + 1] - v;
      if (y > 0 && mask[k - G]) lap += arr[k - G] - v;
      if (y < G - 1 && mask[k + G]) lap += arr[k + G] - v;
      tmp[k] = v + a * lap;
    }
    arr.set(tmp);
  }

  window.PuyuSim = { Sim, EMPTY, ALIVE, DYING, COARSE, CORPSE_SEC, DRUGS, MAX_TIER, INTERACTIONS };
})();
