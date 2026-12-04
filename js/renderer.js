// WebGL2 描画
// 個体ごとにポリゴンを描くのではなく、格子の状態をテクスチャとして渡し、
// フラグメントシェーダで「このピクセルはどのマスの🥺のどこか」を計算して絵文字を貼る。
// そのため描画コストは画面のピクセル数だけで決まり、個体数（〜80万）に依存しない。
(function () {
  'use strict';

  // 耐性の段階ごとの表情（低い → 高い）。フォントに無い絵文字は次の候補を使う
  const TIER_CANDIDATES = [
    ['🥺'], ['😎'], ['😁'], ['🫪', '😵‍💫', '😬'], ['😠'], ['😡'], ['👽'], ['👹'], ['👺'], ['🤖'], ['🌝'],
  ];
  const DEATH = '😭';
  const PERSIST = '😔'; // 休眠中の持続菌（耐性の段階に関係なくこの顔）
  const INFECTED = '🤢'; // ファージに感染中（耐性の段階に関係なくこの顔）
  const ATLAS = 128;
  const FONT = '"Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif';

  // 絵文字がカラーで描けるか（未対応だと白黒の豆腐や記号になる）
  function renders(e) {
    const c = document.createElement('canvas');
    c.width = c.height = 32;
    const x = c.getContext('2d', { willReadFrequently: true });
    x.font = `26px ${FONT}`;
    x.textBaseline = 'middle';
    x.fillText(e, 2, 16);
    const d = x.getImageData(0, 0, 32, 32).data;
    let colored = 0;
    for (let i = 0; i < d.length; i += 4) {
      if (d[i + 3] > 100 && Math.max(d[i], d[i + 1], d[i + 2]) - Math.min(d[i], d[i + 1], d[i + 2]) > 40) colored++;
    }
    return colored > 20;
  }
  const TIERS = TIER_CANDIDATES.map((list) => list.find(renders) || list[list.length - 1]);
  const INVADED = ['🫠', '😵'].find(renders) || '😵'; // 捕食者に入り込まれ、中から食べられている
  const EMOJIS = [...TIERS, DEATH, PERSIST, INFECTED, INVADED];
  const DEAD_KIND = TIERS.length + 1, PERSIST_KIND = TIERS.length + 2, INFECT_KIND = TIERS.length + 3; // state テクスチャの種類（0 は空き）
  const INVADED_KIND = TIERS.length + 4;
  window.PuyuEmoji = { TIERS, DEATH, PERSIST, INFECTED, INVADED };

  const VS = `#version 300 es
  void main() {
    vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
    gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
  }`;

  const DIGIT0 = EMOJIS.length; // 数字 0〜9 のレイヤー番号の先頭

  const FS = `#version 300 es
  precision highp float;
  precision highp sampler2DArray;
  uniform sampler2D uState;   // R: 種類 + 強調ビット(128), G/B: 表示する番号(16bit), A: アニメ
  uniform sampler2D uField;   // R: 栄養, G/B/A: 殺・静・溶🥺剤
  uniform sampler2D uField2;  // R: ☣️ 毒（全勢力の最大）, G: 🛡️ 分解酵素の働き, B: 🕷️ ファージ, A: 🫧 膜
  uniform sampler2D uField3;  // R: 🍽️ 副産物, G: 📡 信号物質（全勢力の最大）, B: 🕸️ 溶原ファージ, A: 😈 捕食者
  uniform vec4 uShow;         // 層の表示: 栄養・殺・静・溶
  uniform vec4 uShow2;        // 層の表示: 毒・分解酵素・ファージ・溶原ファージ
  uniform vec4 uShow3;        // 層の表示: 膜・副産物・信号・捕食者
  uniform sampler2DArray uAtlas;
  uniform float uL;
  uniform vec2 uRes;
  uniform vec2 uCam;     // 画面中央のワールド座標（サイト単位）
  uniform float uSpp;    // 1ピクセルあたりのサイト数
  uniform float uDishR;
  uniform float uSel;    // 系統を選択中なら 1
  uniform float uLabel;  // 番号を表示するなら 1
  uniform sampler2D uChart; // 方眼紙に描く増殖曲線（Canvas2D で描いたもの）
  uniform vec4 uChartR;     // 増殖曲線を置く場所（ワールド座標 x0, y0, x1, y1）
  uniform float uChartOn;
  out vec4 outColor;

  float easeOutBack(float x) {
    // pow() は負の底で未定義なので掛け算で書く
    float c1 = 1.70158, c3 = c1 + 1.0, t = x - 1.0;
    return 1.0 + c3 * t * t * t + c1 * t * t;
  }

  // 顔の右下に番号のバッジを重ねる
  vec4 badge(vec2 cell, int num, vec2 gx, vec2 gy) {
    int nd = num >= 10000 ? 5 : num >= 1000 ? 4 : num >= 100 ? 3 : num >= 10 ? 2 : 1;
    float bh = 0.34, dw = bh * 0.52;
    float x1 = 0.99, x0 = x1 - float(nd) * dw - 0.04, y0 = 0.98 - bh, y1 = 0.98;
    if (cell.x < x0 || cell.x > x1 || cell.y < y0 || cell.y > y1) return vec4(0.0);
    vec4 bg = vec4(0.16, 0.12, 0.11, 1.0) * 0.78;
    float fx = (cell.x - x0 - 0.02) / dw;
    int idx = int(floor(fx));
    if (fx < 0.0 || idx >= nd) return bg;
    int p = 1;
    for (int k = 0; k < nd - 1 - idx; k++) p *= 10;
    int d = (num / p) % 10;
    vec2 uv = vec2(0.5 + (fract(fx) - 0.5) * 0.55, 0.12 + (cell.y - y0) / bh * 0.78);
    vec2 k = vec2(0.55 / dw, 0.78 / bh);
    vec4 g = textureGrad(uAtlas, vec3(uv, float(${DIGIT0} + d)), gx * k, gy * k);
    return g + bg * (1.0 - g.a);
  }

  void main() {
    vec2 px = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y);
    vec2 w = uCam + (px - uRes * 0.5) * uSpp;
    vec2 gx = dFdx(w), gy = dFdy(w); // 分岐の外で微分を取っておく
    float r = length(w - vec2(uL * 0.5));
    float rim = max(1.5, 4.0 * uSpp);
    if (r > uDishR + rim) {
      // シャーレの外: 方眼紙。目はシャーレと一緒に動く（拡大に合わせて 8, 16, 32… マスに切り替わる）
      vec3 page = vec3(0.965, 0.961, 0.945);
      float gs = 8.0 * exp2(max(0.0, ceil(log2(18.0 * uSpp / 8.0))));
      vec2 gq = fract(w / gs);
      float lw = uSpp / gs;
      if (gq.x < lw || gq.y < lw) page = vec3(0.906, 0.898, 0.875);
      // 増殖曲線は方眼紙に描いてある（遠くから見るとシャーレと並んで見える）
      if (uChartOn > 0.5) {
        vec2 sz = uChartR.zw - uChartR.xy;
        vec2 cuv = (w - uChartR.xy) / sz;
        if (all(greaterThanEqual(cuv, vec2(0.0))) && all(lessThanEqual(cuv, vec2(1.0)))) {
          vec4 cc = textureGrad(uChart, cuv, gx / sz, gy / sz); // アルファ乗算済み
          page = page * (1.0 - cc.a) + cc.rgb;
        }
      }
      outColor = vec4(page, 1.0);
      return;
    }
    if (r > uDishR) { outColor = vec4(0.78, 0.77, 0.74, 1.0); return; }

    vec4 f = texture(uField, w / uL);
    vec4 f2 = texture(uField2, w / uL);
    vec4 f3 = texture(uField3, w / uL);
    vec3 rich = vec3(1.0, 0.976, 0.902);
    vec3 poor = vec3(0.80, 0.78, 0.74);
    vec3 base = mix(rich, poor, uShow.x * (1.0 - smoothstep(0.0, 1.0, f.r)));
    // 🍽️ 副産物: だいだい色のうすい色
    base = mix(base, vec3(0.95, 0.60, 0.20), uShow3.y * clamp(f3.r, 0.0, 1.0) * 0.5);
    // 🛡️ 分解酵素: 青緑のうすい色
    base = mix(base, vec3(0.16, 0.62, 0.56), uShow2.y * clamp(f2.g, 0.0, 1.0) * 0.45);
    base = mix(base, vec3(0.61, 0.44, 0.84), uShow.y * clamp(f.g, 0.0, 0.7));
    base = mix(base, vec3(0.23, 0.56, 0.84), uShow.z * clamp(f.b, 0.0, 0.7));
    base = mix(base, vec3(0.88, 0.32, 0.35), uShow.w * clamp(f.a, 0.0, 0.7));
    // ☣️ 毒: 斜めの縞にして、ほかの色と重なっても見分けられるように
    float stripe = step(0.5, fract((px.x + px.y) / 12.0));
    base = mix(base, vec3(0.24, 0.30, 0.10), uShow2.x * clamp(f2.r, 0.0, 0.8) * (0.25 + 0.75 * stripe));
    ivec2 site = ivec2(floor(w));
    vec3 col = base;
    if (site.x >= 0 && site.y >= 0 && float(site.x) < uL && float(site.y) < uL) {
      vec4 st = texelFetch(uState, site, 0);
      int raw = int(st.r * 255.0 + 0.5);
      int kind = raw & 127;
      bool hi = raw >= 128;
      if (kind > 0) {
        bool dying = kind == ${DEAD_KIND};
        float s = dying ? mix(1.0, 0.6, st.a) : mix(0.55, 1.0, easeOutBack(st.a));
        vec2 cell = fract(w);
        vec2 local = (cell - 0.5) / s + 0.5;
        vec4 e = vec4(0.0);
        if (all(greaterThanEqual(local, vec2(0.0))) && all(lessThanEqual(local, vec2(1.0)))) {
          e = textureGrad(uAtlas, vec3(local, float(kind - 1)), gx / s, gy / s);
          if (dying) e *= 1.0 - st.a * 0.6;
        }
        // 番号（十分に拡大したときだけ）
        if (uLabel > 0.5 && !dying && uSpp < 1.0 / 26.0) {
          int num = int(st.g * 255.0 + 0.5) + 256 * int(st.b * 255.0 + 0.5);
          vec4 b = badge(cell, num, gx, gy);
          e = b + e * (1.0 - b.a);
        }
        if (uSel > 0.5 && !hi) {
          // 選択した系統以外は薄く
          float g = dot(e.rgb, vec3(0.3, 0.59, 0.11));
          e = vec4(vec3(g), e.a) * 0.22;
        }
        col = base * (1.0 - e.a) + clamp(e.rgb, 0.0, 1.0);
      }
    }

    // ---- 前面の層（🥺 の上にかぶせて透かす）: 🥺 を襲うもの・🥺 を覆うもの ----
    // 🫧 膜: 黄土色のうすい膜。シャーレと一緒に動く、ゆるいまだら模様（細かい粒や穴は使わない）
    vec2 mw = w * 0.22;
    float mar = 0.5 + 0.5 * sin(mw.x + 1.8 * sin(mw.y * 0.8)) * sin(mw.y + 1.8 * sin(mw.x * 0.7));
    col = mix(col, vec3(0.62, 0.50, 0.26), uShow3.x * clamp(f2.a * 1.2, 0.0, 0.45) * (0.6 + 0.4 * mar));
    // 📡 信号物質: 波線。数がそろう濃さ（しきい値）を超えると濃くなる
    float wave = 1.0 - smoothstep(0.04, 0.11, abs(fract((px.y + 2.5 * sin(px.x / 5.0)) / 10.0) - 0.5));
    col = mix(col, vec3(0.30, 0.62, 0.22), uShow3.z * clamp(f3.g, 0.0, 1.0) * (0.15 + 0.85 * smoothstep(0.45, 0.55, f3.g)) * 0.35 * wave);
    // 😈 捕食者: なめらかな濃さ（ファージの点々と見分けられるように、模様はつけない）
    col = mix(col, vec3(0.61, 0.16, 0.29), uShow3.w * clamp(f3.a * 0.75, 0.0, 0.55));
    // 🕷️ ファージ: 点々（粒子のつもり）。濃いほど点が大きく濃くなる
    vec2 dp = fract(px / 7.0) - 0.5;
    float dotm = 1.0 - smoothstep(0.12 + 0.18 * f2.b, 0.2 + 0.18 * f2.b, length(dp));
    col = mix(col, vec3(0.63, 0.21, 0.50), uShow2.z * clamp(f2.b * 1.2, 0.0, 0.65) * (0.08 + 0.92 * dotm));
    // 🕸️ 溶原ファージ: 🕷️ と互い違いの点々
    vec2 dq = fract((px + 3.5) / 7.0) - 0.5;
    float dotq = 1.0 - smoothstep(0.12 + 0.18 * f3.b, 0.2 + 0.18 * f3.b, length(dq));
    col = mix(col, vec3(0.25, 0.44, 0.56), uShow2.w * clamp(f3.b * 1.2, 0.0, 0.65) * (0.08 + 0.92 * dotq));
    outColor = vec4(col, 1.0);
  }`;

  class Renderer {
    constructor(canvas) {
      this.canvas = canvas;
      const gl = canvas.getContext('webgl2', { antialias: false, alpha: false });
      if (!gl) throw new Error('WebGL2 が使えないブラウザです');
      this.gl = gl;
      // スマホでブラウザを離れると GPU のメモリが解放され、描画の文脈（コンテキスト）が失われることがある。
      // preventDefault しておくと戻ったときに復元イベントが来るので、GPU 側の資源を全部作り直す
      canvas.addEventListener('webglcontextlost', (ev) => { ev.preventDefault(); });
      canvas.addEventListener('webglcontextrestored', () => this.init());
      this.init();
    }

    get lost() { return this.gl.isContextLost(); }

    init() {
      const gl = this.gl;
      this.maxSize = Math.min(gl.getParameter(gl.MAX_TEXTURE_SIZE), gl.getParameter(gl.MAX_VIEWPORT_DIMS)[0]);
      this.prog = link(gl, VS, FS);
      this.u = {};
      for (const name of ['uState', 'uField', 'uField2', 'uField3', 'uAtlas', 'uL', 'uRes', 'uCam', 'uSpp', 'uDishR', 'uShow', 'uShow2', 'uShow3', 'uSel', 'uLabel', 'uChart', 'uChartR', 'uChartOn']) {
        this.u[name] = gl.getUniformLocation(this.prog, name);
      }
      this.vao = gl.createVertexArray();
      this.atlas = this.makeAtlas();
      this.fbo = null;
      this.stateTex = null;
      this.fieldTex = null;
      this.field2Tex = null;
      this.field3Tex = null;
      this.chartTex = null;
      this.L = 0;
    }

    // Web フォントの読み込み後に数字の字形を作り直す
    rebuildAtlas() {
      if (this.lost) return; // 復元時に作り直される
      const old = this.atlas;
      this.atlas = this.makeAtlas();
      this.gl.deleteTexture(old);
    }

    makeAtlas() {
      const gl = this.gl;
      const layers = EMOJIS.length + 10;
      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, tex);
      gl.texStorage3D(gl.TEXTURE_2D_ARRAY, Math.log2(ATLAS) + 1, gl.RGBA8, ATLAS, ATLAS, layers);
      const c = document.createElement('canvas');
      c.width = c.height = ATLAS;
      const x = c.getContext('2d', { willReadFrequently: true });
      x.textAlign = 'center';
      x.textBaseline = 'middle';
      // キャンバスを直接テクスチャに渡すと、一部のスマホのブラウザでは描き換える前の絵が使い回され、
      // 数字のレイヤーに絵文字が入ってしまうことがある。画素を読み出してから渡す（アルファは自分で乗算）
      const px = new Uint8Array(ATLAS * ATLAS * 4);
      const put = (layer) => {
        const d = x.getImageData(0, 0, ATLAS, ATLAS).data;
        for (let i = 0; i < d.length; i += 4) {
          const a = d[i + 3] / 255;
          px[i] = d[i] * a + 0.5; px[i + 1] = d[i + 1] * a + 0.5; px[i + 2] = d[i + 2] * a + 0.5; px[i + 3] = d[i + 3];
        }
        gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, layer, ATLAS, ATLAS, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
      };
      EMOJIS.forEach((e, layer) => {
        x.clearRect(0, 0, ATLAS, ATLAS);
        x.font = `${ATLAS * 0.8}px ${FONT}`;
        x.fillText(e, ATLAS / 2, ATLAS / 2 + ATLAS * 0.05);
        put(layer);
      });
      for (let d = 0; d < 10; d++) {
        x.clearRect(0, 0, ATLAS, ATLAS);
        x.font = `bold ${ATLAS * 0.95}px 'IBM Plex Sans JP', system-ui, sans-serif`;
        x.fillStyle = '#fff';
        x.fillText(String(d), ATLAS / 2, ATLAS / 2 + ATLAS * 0.04);
        put(EMOJIS.length + d);
      }
      gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      return tex;
    }

    ensureTextures(L, G) {
      const gl = this.gl;
      if (this.L === L) return;
      this.L = L;
      this.G = G;
      for (const t of [this.stateTex, this.fieldTex, this.field2Tex, this.field3Tex]) if (t) gl.deleteTexture(t);
      this.stateTex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, this.stateTex);
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, L, L);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      this.stateBuf = new Uint8Array(L * L * 4);

      this.fieldTex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, this.fieldTex);
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, G, G);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      this.fieldBuf = new Uint8Array(G * G * 4);

      this.field2Tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, this.field2Tex);
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, G, G);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      this.field2Buf = new Uint8Array(G * G * 4);

      this.field3Tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, this.field3Tex);
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, G, G);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      this.field3Buf = new Uint8Array(G * G * 4);
    }

    // label: 'strain'（系統番号） / 'faction'（勢力番号） / 'none'
    upload(sim, sel, label) {
      const gl = this.gl;
      const { L, G, occ, strain, anim, strains, clock, S } = sim;
      this.ensureTextures(L, G);
      const buf = this.stateBuf;
      const ns = strains.length;
      const kindByte = new Uint8Array(ns), numLo = new Uint8Array(ns), numHi = new Uint8Array(ns);
      for (let k = 0; k < ns; k++) {
        const st = strains[k];
        kindByte[k] = (1 + st.tier) | (sel && sel[k] ? 128 : 0);
        const num = label === 'faction' ? st.faction : st.id;
        numLo[k] = num & 255;
        numHi[k] = (num >> 8) & 255;
      }
      const deadKind = DEAD_KIND;
      const dorm = sim.dorm, inf = sim.inf;
      const popSec = Math.max(0.03, Math.min(0.25, 0.3 * sim.cfg.td / sim.cfg.speed)), corpse = window.PuyuSim.CORPSE_SEC;
      for (let i = 0, p = 0; i < L * L; i++, p += 4) {
        const o = occ[i];
        if (o === 0) { buf[p] = 0; continue; }
        const sid = strain[i];
        const age = clock - anim[i];
        if (o === 1) {
          buf[p] = dorm[i] ? PERSIST_KIND | (kindByte[sid] & 128)
            : inf[i] === 3 ? INVADED_KIND | (kindByte[sid] & 128)
              : inf[i] ? INFECT_KIND | (kindByte[sid] & 128) : kindByte[sid];
          buf[p + 1] = numLo[sid];
          buf[p + 2] = numHi[sid];
          buf[p + 3] = Math.min(255, (age / popSec) * 255);
        } else {
          buf[p] = deadKind | (kindByte[sid] & 128);
          buf[p + 3] = Math.min(255, (age / corpse) * 255);
        }
      }
      gl.bindTexture(gl.TEXTURE_2D, this.stateTex);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, L, L, gl.RGBA, gl.UNSIGNED_BYTE, buf);

      const fb = this.fieldBuf, ref = sim.cfg.nutrient || 1;
      const [D0, D1, D2] = sim.drug;
      // 薬剤は対数で色の濃さにする（MIC の 1倍〜64倍くらいまで見分けられるように）
      const lg = (v) => Math.min(255, (Math.log2(1 + v) / 6) * 255);
      for (let k = 0, p = 0; k < G * G; k++, p += 4) {
        fb[p] = Math.min(255, (S[k] / ref) * 255);
        fb[p + 1] = lg(D0[k]);
        fb[p + 2] = lg(D1[k]);
        fb[p + 3] = lg(D2[k]);
      }
      gl.bindTexture(gl.TEXTURE_2D, this.fieldTex);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, G, G, gl.RGBA, gl.UNSIGNED_BYTE, fb);

      // ☣️ 毒（勢力ごとの濃度の最大）と 🛡️ 分解酵素の働き（粗格子のうち酵素持ちが起きている割合）
      const f2 = this.field2Buf, toxes = [...sim.tox.values()], enz = sim.gEnz, cells = window.PuyuSim.COARSE ** 2;
      for (let k = 0, p = 0; k < G * G; k++, p += 4) {
        let tx = 0;
        for (const T of toxes) if (T[k] > tx) tx = T[k];
        f2[p] = lg(tx);
        f2[p + 1] = Math.min(255, (enz[k] / cells) * 255);
        f2[p + 2] = Math.min(255, (Math.log2(1 + sim.P[k]) / 6) * 255); // 1マスあたり 0〜63 粒子
        f2[p + 3] = Math.min(255, (sim.M[k] / 2) * 255);
      }
      gl.bindTexture(gl.TEXTURE_2D, this.field2Tex);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, G, G, gl.RGBA, gl.UNSIGNED_BYTE, f2);

      // 🍽️ 副産物（増殖を妨げ始める量で最大）、📡 信号（しきい値の2倍で最大）、🕸️ 溶原ファージ
      const f3 = this.field3Buf, ais = [...sim.ai.values()];
      const { QS_TH, BY_INH } = window.PuyuSim;
      const bRef = BY_INH * Math.max(0.2, sim.cfg.nutrient) * 0.5;
      for (let k = 0, p = 0; k < G * G; k++, p += 4) {
        let a = 0;
        for (const A of ais) if (A[k] > a) a = A[k];
        f3[p] = Math.min(255, (sim.B[k] / bRef) * 255);
        f3[p + 1] = Math.min(255, (a / (2 * QS_TH)) * 255);
        f3[p + 2] = Math.min(255, (Math.log2(1 + sim.Q[k]) / 6) * 255);
        f3[p + 3] = Math.min(255, (Math.log2(1 + sim.R[k] * 4) / 5) * 255); // 1マスあたり 0〜8 匹
      }
      gl.bindTexture(gl.TEXTURE_2D, this.field3Tex);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, G, G, gl.RGBA, gl.UNSIGNED_BYTE, f3);
    }

    // opts: { layers: [栄養, 殺, 静, 溶, 毒, 分解酵素, ファージ, 溶原ファージ, 膜, 副産物, 信号, 捕食者] の表示（真偽）, sel, label, target: 画像保存用の描画先 }
    // cam.spp は CSS ピクセルあたりのサイト数。size を指定したときはデバイスピクセルあたり
    draw(sim, cam, opts) {
      const gl = this.gl, c = this.canvas;
      if (gl.isContextLost()) return;
      let w, h, spp;
      if (opts.target) {
        // 画像保存用: 画面外のフレームバッファに描く
        ({ w, h } = opts.target);
        spp = cam.spp;
        gl.bindFramebuffer(gl.FRAMEBUFFER, opts.target.fbo);
      } else {
        const dpr = window.devicePixelRatio || 1;
        const r = c.getBoundingClientRect();
        w = Math.round(r.width * dpr); h = Math.round(r.height * dpr);
        spp = cam.spp / dpr;
        if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      }
      gl.viewport(0, 0, w, h);
      if (!opts.skipUpload) this.upload(sim, opts.sel, opts.label);
      gl.useProgram(this.prog);
      gl.bindVertexArray(this.vao);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.stateTex);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.fieldTex);
      gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, this.field2Tex);
      gl.uniform1i(this.u.uField2, 3);
      gl.activeTexture(gl.TEXTURE5); gl.bindTexture(gl.TEXTURE_2D, this.field3Tex);
      gl.uniform1i(this.u.uField3, 5);
      gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.atlas);
      gl.uniform1i(this.u.uState, 0);
      gl.uniform1i(this.u.uField, 1);
      gl.uniform1i(this.u.uAtlas, 2);
      gl.uniform1f(this.u.uL, sim.L);
      gl.uniform2f(this.u.uRes, w, h);
      gl.uniform2f(this.u.uCam, cam.x, cam.y);
      gl.uniform1f(this.u.uSpp, spp);
      gl.uniform1f(this.u.uDishR, sim.dishR + 0.5);
      const ly = (opts.layers || []).map((v) => (v ? 1 : 0));
      gl.uniform4f(this.u.uShow, ly[0] || 0, ly[1] || 0, ly[2] || 0, ly[3] || 0);
      gl.uniform4f(this.u.uShow2, ly[4] || 0, ly[5] || 0, ly[6] || 0, ly[7] || 0);
      gl.uniform4f(this.u.uShow3, ly[8] || 0, ly[9] || 0, ly[10] || 0, ly[11] || 0);
      gl.uniform1f(this.u.uSel, opts.sel ? 1 : 0);
      gl.uniform1f(this.u.uLabel, opts.label && opts.label !== 'none' ? 1 : 0);
      const cr = opts.chart && this.chartTex ? opts.chart : null;
      gl.activeTexture(gl.TEXTURE4); gl.bindTexture(gl.TEXTURE_2D, cr ? this.chartTex : null);
      gl.uniform1i(this.u.uChart, 4);
      gl.uniform1f(this.u.uChartOn, cr ? 1 : 0);
      if (cr) gl.uniform4f(this.u.uChartR, cr.x0, cr.y0, cr.x1, cr.y1);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    // 方眼紙に描く増殖曲線を更新する（canvas: Canvas2D で描いたもの）
    setChart(canvas) {
      const gl = this.gl;
      if (this.lost) return;
      if (!this.chartTex) {
        this.chartTex = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, this.chartTex);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      }
      gl.bindTexture(gl.TEXTURE_2D, this.chartTex);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.generateMipmap(gl.TEXTURE_2D);
    }

    // 今の画面をそのまま PNG に
    snapshot(sim, cam, opts) {
      if (this.lost) return Promise.resolve(null);
      this.draw(sim, cam, opts);
      return new Promise((res) => this.canvas.toBlob(res, 'image/png'));
    }

    // シャーレ全体を高解像度で PNG に（1マス = pxPerSite ピクセル）
    // WebGL の描画バッファには大きさの上限があるので、タイルに分けて画面外に描き、2D キャンバスでつなぐ
    snapshotWhole(sim, opts, pxPerSite) {
      const gl = this.gl;
      if (this.lost) return Promise.resolve(null);
      const span = sim.L + 8;                       // シャーレ + 縁の余白（サイト）
      const size = Math.min(6144, Math.round(span * pxPerSite));
      const spp = span / size;                      // 1ピクセルあたりのサイト数
      const T = Math.min(2048, this.maxSize);
      if (!this.fbo) {
        this.fbo = gl.createFramebuffer();
        this.fboTex = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, this.fboTex);
        gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, T, T);
        gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.fboTex, 0);
        this.fboSize = T;
      }
      const out = document.createElement('canvas');
      out.width = out.height = size;
      const octx = out.getContext('2d');
      const pixels = new Uint8Array(T * T * 4);
      const img = new ImageData(T, T);
      const x0 = sim.L / 2 - span / 2;              // 画像の左上（ワールド座標）
      this.upload(sim, opts.sel, opts.label);
      for (let ty = 0; ty < size; ty += T) {
        for (let tx = 0; tx < size; tx += T) {
          const cam = { x: x0 + (tx + T / 2) * spp, y: x0 + (ty + T / 2) * spp, spp };
          this.draw(sim, cam, { ...opts, target: { fbo: this.fbo, w: T, h: T }, skipUpload: true });
          gl.readPixels(0, 0, T, T, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
          // GL は下から上なので上下を反転してコピー
          for (let y = 0; y < T; y++) {
            img.data.set(pixels.subarray((T - 1 - y) * T * 4, (T - y) * T * 4), y * T * 4);
          }
          octx.putImageData(img, tx, ty);
        }
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      return new Promise((res) => out.toBlob(res, 'image/png'));
    }
  }

  function link(gl, vs, fs) {
    const p = gl.createProgram();
    for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
      const s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
      gl.attachShader(p, s);
    }
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    return p;
  }

  window.PuyuRenderer = Renderer;
})();
