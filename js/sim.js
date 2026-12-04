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
// - 付随感受性: ある薬への耐性が上がると、別の薬には弱くなる（MIC が下がる）。
// - 持続菌（😔）: 遺伝ではなく「状態」。ときどき休眠に入り、分裂しない代わりに
//   殺🥺剤や飢えに強くなる。溶🥺剤は休眠中でも効く。栄養があるとそのうち目を覚ます。
// - 系統の性質（変異でまれに得る。植えるときに選ぶこともできる）
//   🛡️ 分解酵素: 周りの殺🥺剤を分解する。近くにいるだけの🥺も守られる（ただ乗り）。
//   🧬 プラスミド: 耐性遺伝子の乗った小さな環状 DNA。触れた🥺へ、勢力をまたいで移る。
//   🎲 ミューテーター: 変異率が高い。薬の多い環境では有利だが、生きられない子も生まれる。
//   ☣️ 抗🥺物質を出す: 自分の勢力以外を殺す物質を出す。周りに他の勢力が入れない輪ができる。
// - 🕷️ ファージ（🥺 だけに感染するウイルス）: 粗い格子の濃度場（1マスあたりの粒子数）。
//   増殖中の🥺に吸着して感染（🤢）させ、潜伏期間のあと🥺を溶かして子ファージを放出する。
//   放出数は🥺の調子（栄養）で決まるので、増えていない🥺の中では増えられない。休眠中の🥺には感染しない。
//   🔒 ファージ耐性: ファージが入り口にしている「くみ出しポンプ」を失った🥺。感染しない代わりに
//   薬をくみ出せなくなり、🧊 静🥺剤と 💊 殺🥺剤が効きやすくなる
//   （実際に、排出ポンプを入り口にするファージで同じことが知られている。ファージと抗生物質の併用の根拠のひとつ）。
// - 🕸️ 溶原ファージ（テンペレートファージ）: 感染すると、すぐ溶かす代わりに🥺の染色体に入って眠る（溶原化）ことがある。
//   飢えているときや、たくさんのファージが同時に入ったときほど眠りやすい。眠っているファージ（💣 プロファージ）は
//   分裂のたびに娘へ受け継がれ、同じファージの感染を防ぐ。薬などのストレスで目を覚まし（誘発）、🥺を溶かして飛び出す。
// - 🫧 バイオフィルム: 集まった🥺が出すねばねばの膜（粗い格子の量 M。動かず、ゆっくり分解）。
//   膜の中では薬・毒・ファージが届きにくい。膜は同じ場所にいるほかの🥺も守る。
// - 📡 クオラムセンシング: 信号物質を出し、まわりの濃さで仲間の数を知る（勢力ごとの濃度場）。
//   数がそろうまでは酵素・毒・膜を作らず、そのコストも払わない。
// - 😈 捕食者（ブデロビブリオのような捕食細菌）: 泳ぎ回る小さな🥺（粗い格子の濃度場 R）。ほかの🥺にぶつかると
//   中に入り込み（🫠）、中身を食べて育ち、数匹に分かれて飛び出す。獲物が増えていなくても（休眠中でも）襲え、
//   🔒 でも防げず、🫧 膜の中にも入り込む。獲物がいないと少しずつ死ぬ。🧪 溶🥺剤は泳いでいる捕食者にも効く。
// - 🍽️ 副産物を食べる: ふつうの🥺は分裂のときに副産物（酢酸のようなもの）を出し、たまると自分の増殖を妨げる。
//   副産物を食べる🥺は栄養は苦手だが、副産物で増え、副産物を減らしてほかの🥺を助ける（ただ乗り・共生）。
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
      desc: '分裂しようとしている🥺を殺す。休眠中の🥺（😔 持続菌）にはほとんど効かない。' },
    { key: 'stop', icon: '🧊', name: '静🥺剤', short: '静', color: '#3b8fd6', halflife: 480, diff: 0.7,
      desc: '分裂を止めるだけで殺さない。長持ちする。' },
    { key: 'lyse', icon: '🧪', name: '溶🥺剤', short: '溶', color: '#e0525a', halflife: 90, diff: 1.5,
      desc: '休眠中の🥺（😔 持続菌）でも溶かして殺すが、効きは穏やか。すぐ分解される。' },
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

  // 付随感受性: CS[k][j] = 薬 k への耐性が 2倍 上がるごとに、薬 j の MIC が 2^-CS 倍になる
  // （実際の例: アミノグリコシド耐性で膜電位が下がった菌は、排出ポンプが弱まり他の薬が効きやすくなる。
  //   ここでは 3種類の薬に当てはめて単純化している）
  const CS = [
    [0, 0, 0.35],   // 💊 殺🥺剤に強くなる → 🧪 溶🥺剤に少し弱くなる
    [0, 0, 0.6],    // 🧊 静🥺剤に強くなる（排出ポンプ） → 🧪 溶🥺剤に弱くなる
    [0.35, 0.6, 0], // 🧪 溶🥺剤に強くなる（膜の変化） → 🧊 静🥺剤と 💊 殺🥺剤に弱くなる
  ];
  const MIC_FLOOR = 1 / 16;
  const COLLATERAL = [
    { from: '💊 殺🥺剤', to: '🧪 溶🥺剤', text: '殺🥺剤に強くなった🥺は、溶🥺剤に少し弱くなる。' },
    { from: '🧊 静🥺剤', to: '🧪 溶🥺剤', text: '静🥺剤を外へくみ出すポンプで強くなった🥺は、膜を狙う溶🥺剤に弱くなる。' },
    { from: '🧪 溶🥺剤', to: '🧊 静🥺剤・💊 殺🥺剤', text: '膜を変えて溶🥺剤に強くなった🥺は、ポンプが弱って静🥺剤と殺🥺剤に弱くなる。' },
  ];

  // 持続菌（休眠）。実際の割合（増殖中で 1/10万〜1/1000 程度）より、見えるように多めにしている
  const PERSIST_BASE = 0.002;   // 普段、イベントごとに休眠に入る確率
  const PERSIST_STARVE = 0.008; // 栄養が無いときに上乗せ
  const PERSIST_STRESS = 0.05;  // 薬にさらされたときに上乗せ（ストレス応答）
  const WAKE = 0.07;            // 栄養が十分なとき、イベントごとに目を覚ます確率

  // 系統の性質
  const TRAITS = {
    enz: { icon: '🛡️', name: '分解酵素', cost: 0.08, bit: 1,
      desc: '周りの 💊 殺🥺剤を分解する。近くにいるだけの🥺も守られる（ただ乗り）。' },
    pl: { icon: '🧬', name: 'プラスミド', cost: 0.03, bit: 2,
      desc: '耐性遺伝子の乗った小さな環状 DNA。触れた🥺へ、勢力をまたいで耐性ごと移る。' },
    mut: { icon: '🎲', name: 'ミューテーター', cost: 0.04, bit: 4,
      desc: `変異率が ${100} 倍。薬の多い環境では耐性がすぐ出て有利だが、生きられない子（😭）も生まれる。` },
    prod: { icon: '☣️', name: '抗🥺物質を出す', cost: 0.1, bit: 8,
      desc: '自分の勢力以外の🥺を殺す物質（毒）を出す。周りに他の勢力が入れない輪ができる。' },
    phR: { icon: '🔒', name: 'ファージ耐性', cost: 0.05, bit: 16,
      desc: 'ファージ（🕷️🕸️）が入り口にしている「くみ出しポンプ」を失い、感染しなくなった。代わりに薬をくみ出せず、🧊 静🥺剤（MIC×1/4）と 💊 殺🥺剤（MIC×1/2）が効きやすい。' },
    lys: { icon: '💣', name: 'プロファージ', cost: 0.02, bit: 32,
      desc: '🕸️ 溶原ファージが染色体の中で眠っている（溶原化）。同じファージにはもう感染しない。薬などのストレスで目を覚まし、🥺を溶かして子ファージをまき散らす。' },
    bf: { icon: '🫧', name: 'バイオフィルム', cost: 0.1, bit: 64,
      desc: '集まるとねばねばの膜を作る。膜の中には薬・毒・ファージが届きにくい。同じ場所にいるほかの🥺も守られる。' },
    qs: { icon: '📡', name: 'クオラムセンシング', cost: 0.02, bit: 128,
      desc: '信号物質で仲間の数を知る。数がそろうまでは 🛡️酵素・☣️毒・🫧膜 を作らず、そのコストも払わない。' },
    xf: { icon: '🍽️', name: '副産物を食べる', cost: 0, bit: 256,
      desc: 'ほかの🥺が出す副産物で増える。栄養は苦手。副産物を減らすので、たまった副産物で増えにくくなったほかの🥺も助かる。' },
  };
  const TRAIT_P = 0.15;        // 変異のうち、性質を得る変異の割合
  const ENZ_RATE = 0.3;        // 殺🥺剤の分解速度（/分。粗格子が分解酵素の🥺で埋まったとき）
  const MUTATOR_F = 100;       // ミューテーターの変異率の倍率
  const MUTATOR_LETHAL = 0.03; // ミューテーターの子が生きられない確率
  const CONJ = 0.06;           // イベントごとにプラスミドを隣へ渡す確率（接合）
  const PL_LOSS = 0.003;       // 分裂のときに娘がプラスミドを失う確率
  const TOX_RATE = 0.2;        // 毒を出す速さ（/分。粗格子が埋まったとき、MIC 単位）
  const TOX_HALF = 120;        // 毒の半減期（分）
  const TOX_DIFF = 1.2;        // 毒の拡散のしやすさ
  const TOX_KILL = 0.6;        // 毒による死亡確率の上限（イベントあたり）

  // 🕷️ ファージ
  const PHAGE = { icon: '🕷️', name: 'ファージ', color: '#a0367f',
    desc: '🥺 だけに感染するウイルス。増えている🥺の中で増え、溶かして飛び出す。休眠中の🥺や、増えていない🥺の中では増えられない。' };
  const PH_ADS = 0.6;     // 吸着のしやすさ（1マスあたり粒子1つのとき、イベントあたり 1-e^-0.6 ≈ 45%）
  const PH_BURST = 40;    // 1匹から出てくるファージの数（栄養が十分なとき）
  const PH_LATENT = 0.8;  // 潜伏期間（倍加時間に対する比）
  const PH_HALF = 480;    // 粒子の半減期（分）
  const PH_DIFF = 0.35;   // 拡散のしやすさ（粒子が大きいので薬より遅い）
  const PH_STOP = 0.85;   // 🧊 静🥺剤でタンパク質合成が止まると、放出数がこの割合まで減る
  const PH_PAS = 1.0;     // 💊 殺🥺剤が少し効いて🥺が細長くなると、放出数が最大 (1 + PH_PAS) 倍（ファージと抗生物質の相乗効果）
  const PHR_P = 0.1;      // 変異のうち、ファージの入り口を失う変異の割合（変異率に対して）
  const PHR_MIC = [1 / 2, 1 / 4, 1]; // 🔒 ファージ耐性の MIC の倍率（ポンプが無いので 💊 と 🧊 が効きやすい）

  // 🕸️ 溶原ファージ（テンペレートファージ）。粒子の性質は 🕷️ と同じで、入り口（ポンプ）も同じ
  const TEMPERATE = { icon: '🕸️', name: '溶原ファージ', color: '#3f6f8f',
    desc: '感染すると🥺の中に入って眠る（溶原化）ことがあるファージ。眠ったファージ（💣）は子孫へ受け継がれ、同じファージの感染を防ぐが、薬などのストレスで目を覚まして🥺を溶かす。' };
  const LYSO_BASE = 0.15;   // 溶原化する確率（栄養が十分で、粒子が少ないとき）
  const LYSO_STARVE = 0.55; // 飢えているときに上乗せ
  const LYSO_MOI = 0.3;     // まわりの粒子が多い（多重感染）ときに上乗せ
  const IND_BASE = 0.0015;  // 自然に目を覚ます確率（イベントあたり）
  const IND_STRESS = 0.35;  // 薬のストレス（SOS 応答）で上乗せ

  // 😈 捕食者
  const PREDATOR = { icon: '😈', name: '捕食者', color: '#9c2a4a',
    desc: 'ほかの🥺の中に入り込んで食べる小さな細菌（ブデロビブリオがモデル）。休眠中の🥺やバイオフィルムの中の🥺も襲える。獲物がいないと少しずつ死ぬ。' };
  const PR_ATT = 0.2;     // 襲う速さ（1マスあたり1匹のとき、イベントあたり 1-e^-0.2 ≈ 18%）
  const PR_BURST = 4;     // 1匹の獲物から出てくる捕食者の数
  const PR_LATENT = 5;    // 獲物の中で育つ時間（倍加時間に対する比）
  const PR_HALF = 120;    // 泳いでいるときの半減期（分）。獲物が濃くないと増えられない
  const PR_DIFF = 0.6;    // 広がりやすさ（自分で泳ぐので、ファージより速い）
  const PR_LYSE = 0.08;   // 🧪 溶🥺剤で泳いでいる捕食者が死ぬ速さ（MIC 1 のとき /分）

  // 🫧 バイオフィルム
  const BF_RATE = 0.08;   // 膜を作る速さ（/分。粗格子が膜を作る🥺で埋まったとき）
  const BF_HALF = 900;    // 膜の半減期（分）
  const BF_MAX = 2;       // 膜の量の上限
  const BF_K = 0.4;       // 守りが半分になる膜の量
  const BF_SHIELD = 0.85; // 膜の中で、薬・毒・ファージが届かなくなる割合の上限

  // 📡 クオラムセンシング
  const QS_RATE = 0.03;   // 信号物質を出す速さ（/分。粗格子が埋まったとき）
  const QS_HALF = 40;     // 信号物質の半減期（分）
  const QS_DIFF = 1.5;    // 拡散のしやすさ（小さな分子なのでよく広がる）
  const QS_TH = 0.5;      // この濃さを超えると「数がそろった」
  const QS_REG = ['enz', 'prod', 'bf']; // 数がそろってから作るもの

  // 🍽️ 副産物（酢酸のようなもの）
  const BY_YIELD = 0.35;  // 分裂1回で出る量（栄養1回分に対する比）
  const BY_INH = 1.5;     // たまると増殖が妨げられる（最初の栄養に対する比で、この量で半分）
  const XF_S = 0.3;       // 副産物を食べる🥺の、栄養の使いにくさ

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

  // 死因（実績と記録に使う）
  const DEATH_CAUSES = {
    kill: { icon: '💊', name: '殺🥺剤' },
    lyse: { icon: '🧪', name: '溶🥺剤' },
    tox: { icon: '☣️', name: 'ほかの勢力の毒' },
    starve: { icon: '🍂', name: '飢え' },
    phage: { icon: '🕷️', name: 'ファージ' },
    temp: { icon: '🕸️', name: '溶原ファージ' },
    wake: { icon: '💣', name: '眠っていたファージの目覚め' },
    pred: { icon: '😈', name: '捕食者' },
    mutant: { icon: '🎲', name: '有害な変異' },
  };
  // 薬・毒で死んだとき、どれのせいかを効き具合の割合で決める
  function drugCause(p0, p2, pt) {
    const r = Math.random() * (p0 + p2 + pt);
    return r < p0 ? 'kill' : r < p0 + p2 ? 'lyse' : 'tox';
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
      this.dorm = new Uint8Array(n);   // 1 なら休眠中（😔 持続菌）
      this.inf = new Uint8Array(n);    // 1 ならファージに感染中（🤢）。next がはじける時刻
      this.burstF = new Float32Array(n); // 感染したときの放出数の倍率（薬の影響）
      this.inside = new Uint8Array(n);
      const c = (L - 1) / 2, R = L / 2 - 1;
      this.dishR = R;
      for (let y = 0; y < L; y++) for (let x = 0; x < L; x++) {
        if ((x - c) ** 2 + (y - c) ** 2 <= R * R) this.inside[y * L + x] = 1;
      }
      const G = this.G;
      this.S = new Float32Array(G * G);
      this.drug = DRUGS.map(() => new Float32Array(G * G));
      this.P = new Float32Array(G * G); // 🕷️ ファージ（1マスあたりの粒子数）
      this.Q = new Float32Array(G * G); // 🕸️ 溶原ファージ
      this.M = new Float32Array(G * G); // 🫧 バイオフィルムの膜
      this.B = new Float32Array(G * G); // 🍽️ 副産物
      this.R = new Float32Array(G * G); // 😈 泳いでいる捕食者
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
      this.dormant = 0;
      this.infected = 0;    // いま感染している🥺
      this.phageKills = 0;  // ファージで溶けた🥺
      this.maxAlive = 0;
      this.schedules = [];
      this.strains = [];
      this.factions = 0;
      this.factionCount = [0]; // 勢力ごとの個体数（勢力番号は 1 から）
      this.factionInfo = [null]; // 勢力ごとの { founder: 最初の系統, born: 植えた時刻, kind: 品種 }
      this.history = [];
      this.lastSample = -Infinity;
      this.sFlag = new Uint16Array(MAX_STRAINS); // 系統ごとの性質のビット（census で使う）
      this.sFac = new Uint16Array(MAX_STRAINS); // 系統ごとの勢力
      this.tox = new Map();      // 勢力 → 毒の濃度場（☣️ がいる勢力だけ）
      this.gEnz = new Uint16Array(G * G);
      this.gProd = new Map();    // 勢力 → 粗格子ごとの ☣️ の数
      this.traitPop = {};
      for (const k in TRAITS) this.traitPop[k] = 0;
      this.ai = new Map();       // 勢力 → 📡 信号物質の濃度場
      this.gQs = new Map();      // 勢力 → 粗格子ごとの 📡 の数
      this.gBf = new Uint16Array(G * G); // 粗格子ごとの、膜を作っている🥺の数
      this.deathBy = {};         // 死因ごとの数
      this.invaded = 0;          // いま捕食者に入り込まれている🥺（🫠）
      this.predKills = 0;        // 捕食者に食べられた🥺
      this.lysogens = 0;         // 溶原化した回数
      this.inductions = 0;       // プロファージが目を覚ました回数
      this.plasmids = 0;         // これまでに生まれたプラスミドの数（番号に使う）
      this.transfers = 0;        // プラスミドが移った回数
      this.bbox = null;
      this.maxPush = Math.max(8, L >> 3);
      this.rays = makeRays(this.maxPush);
    }

    // ---------- 系統 ----------
    // kind: 植える品種（'' / 'enz' / 'pl' / 'mut' / 'prod'）
    newFaction(kind) {
      const hue = (this.factions * 137.508) % 360;
      this.factions++;
      this.factionCount.push(0);
      const mic = DRUGS.map(() => 1);
      const tr = {};
      if (kind === 'pl') {
        // 💊 殺🥺剤への耐性（×8）を乗せたプラスミドを持たせる
        tr.pl = { id: ++this.plasmids, k: 0, f: 8, from: this.strains.length };
        mic[0] = 8;
      } else if (kind === 'qs') { tr.qs = true; tr.prod = true; // 数がそろってから毒を出す
      } else if (kind) tr[kind] = true;
      if (kind === 'phR') PHR_MIC.forEach((m, k) => { mic[k] *= m; });
      const id = this.addStrain(-1, mic, hue, this.factions, tr);
      this.factionInfo[this.factions] = { founder: id, born: this.t, kind: kind || '' };
      if (kind === 'pl') {
        // プラスミドを失ったときの系統（耐性なし）
        this.linkNoPl(id, this.addStrain(id, DRUGS.map(() => 1), hue, this.factions, {}));
      }
      return id;
    }

    // tr: { enz, mut, prod, pl: {id, k, f, from}, hgt: プラスミドをくれた系統 }
    addStrain(parent, mic, hue, faction, tr = {}) {
      if (this.strains.length >= MAX_STRAINS) return parent;
      const id = this.strains.length;
      let cost = 0, top = 0;
      for (const m of mic) {
        const l = Math.log2(Math.max(1, m));
        cost += l;
        if (l > top) top = l;
      }
      let traitCost = 0, flag = 0, regCost = 0;
      for (const k in TRAITS) if (tr[k]) { traitCost += TRAITS[k].cost; flag |= TRAITS[k].bit; }
      if (tr.qs) for (const k of QS_REG) if (tr[k]) regCost += TRAITS[k].cost;
      const s = {
        id, parent, mic, hue: ((hue % 360) + 360) % 360, faction,
        tdF: 1 + 0.12 * cost + traitCost,                      // 耐性と性質のコスト
        tdOff: 1 + 0.12 * cost + traitCost - regCost,          // 📡 数がそろっていないとき（作らないものの分は払わない）
        tier: Math.min(MAX_TIER, Math.floor(top + 1e-9)),      // 見た目（表情）の段階
        born: this.t, died: null, count: 0, peak: 0, children: [],
        enz: !!tr.enz, mut: !!tr.mut, prod: !!tr.prod, phR: !!tr.phR, pl: tr.pl || null,
        lys: !!tr.lys, bf: !!tr.bf, qs: !!tr.qs, xf: !!tr.xf,
        hgt: tr.hgt ?? -1, noPl: null, plMap: null, phRKid: null, lysKid: null,
      };
      this.strains.push(s);
      this.sFlag[id] = flag;
      this.sFac[id] = faction;
      if (parent >= 0) this.strains[parent].children.push(id);
      return id;
    }

    // 性質を受け継ぐ（プラスミドは別扱い）
    static traitsOf(s) {
      return { enz: s.enz, mut: s.mut, prod: s.prod, phR: s.phR, pl: s.pl, lys: s.lys, bf: s.bf, qs: s.qs, xf: s.xf };
    }

    // 💣 溶原ファージが眠り込んだ系統（無ければ作る）
    withLys(sid) {
      const s = this.strains[sid];
      if (s.lys) return sid;
      if (s.lysKid == null) {
        const id = this.addStrain(sid, s.mic.slice(), s.hue + 15, s.faction, { ...Sim.traitsOf(s), lys: true });
        if (id === sid) return sid;
        s.lysKid = id;
      }
      return s.lysKid;
    }

    // マス i の🥺を別の系統に置きかえる（溶原化など。勢力は同じ）
    switchStrain(i, nid) {
      const { strains, strain } = this;
      const os = strains[strain[i]];
      if (os.id === nid) return;
      if (--os.count === 0) os.died = this.t;
      const ns = strains[nid];
      ns.count++;
      if (ns.count > ns.peak) ns.peak = ns.count;
      if (ns.died != null) ns.died = null;
      strain[i] = nid;
    }

    // 📡 この勢力は、粗格子 g で数がそろっているか
    quorum(fac, g) {
      const A = this.ai.get(fac);
      return !!A && A[g] >= QS_TH;
    }

    // 🔒 ファージの入り口（くみ出しポンプ）を失った系統（無ければ作る）
    withPhR(sid) {
      const s = this.strains[sid];
      if (s.phR) return sid;
      if (s.phRKid == null) {
        const mic = s.mic.slice();
        PHR_MIC.forEach((m, k) => { mic[k] = Math.max(MIC_FLOOR, mic[k] * m); });
        const id = this.addStrain(sid, mic, s.hue + randn() * 20, s.faction, { ...Sim.traitsOf(s), phR: true });
        if (id === sid) return sid;
        s.phRKid = id;
      }
      return s.phRKid;
    }

    // 分裂のときの変異。新しい系統の番号を返す
    mutate(st) {
      const hue = st.hue + randn() * 40;
      if (Math.random() < TRAIT_P) {
        const options = [];
        if (!st.enz) options.push('enz');
        if (!st.mut) options.push('mut');
        if (!st.prod) options.push('prod');
        if (!st.bf) options.push('bf');
        if (!st.qs) options.push('qs');
        if (!st.xf) options.push('xf');
        // すでに持っている耐性遺伝子がプラスミドに乗る（動く遺伝子による）
        const top = st.mic.indexOf(Math.max(...st.mic));
        if (!st.pl && st.mic[top] >= 2) options.push('pl');
        if (options.length) {
          const kind = options[(Math.random() * options.length) | 0];
          const tr = Sim.traitsOf(st);
          if (kind === 'pl') {
            tr.pl = { id: ++this.plasmids, k: top, f: st.mic[top], from: st.id };
            const id = this.addStrain(st.id, st.mic.slice(), hue, st.faction, tr);
            if (id !== st.id) {
              const mic = st.mic.slice();
              mic[top] = 1; // 耐性遺伝子はプラスミドの方へ移った
              this.linkNoPl(id, this.addStrain(id, mic, hue, st.faction, Sim.traitsOf({ ...st, pl: null })));
            }
            return id;
          }
          tr[kind] = true;
          return this.addStrain(st.id, st.mic.slice(), hue, st.faction, tr);
        }
      }
      const mic = st.mic.slice();
      const k = (Math.random() * ND) | 0;
      const gain = Math.max(1, Math.exp(0.45 + 0.5 * randn()));
      mic[k] *= gain;
      // 付随感受性: 上がった分に応じて、ほかの薬には弱くなる
      for (let j = 0; j < ND; j++) {
        if (CS[k][j] > 0) mic[j] = Math.max(MIC_FLOOR, mic[j] * 2 ** (-CS[k][j] * Math.log2(gain)));
      }
      return this.addStrain(st.id, mic, hue, st.faction, Sim.traitsOf(st));
    }

    // プラスミドを持つ系統 id と、それを失った系統 noId を結びつける（同じプラスミドを受け取り直したら id に戻る）
    linkNoPl(id, noId) {
      if (noId === id) return;
      const s = this.strains[id];
      s.noPl = noId;
      const n = this.strains[noId];
      n.plMap = n.plMap || {};
      n.plMap[s.pl.id] = id;
    }

    // プラスミドを失った系統（無ければ作る）
    withoutPlasmid(sid) {
      const s = this.strains[sid];
      if (!s.pl) return sid;
      if (s.noPl == null) {
        const mic = s.mic.slice();
        mic[s.pl.k] = Math.max(MIC_FLOOR, mic[s.pl.k] / s.pl.f);
        this.linkNoPl(sid, this.addStrain(sid, mic, s.hue, s.faction, { ...Sim.traitsOf(s), pl: null }));
      }
      return s.noPl ?? sid; // 系統の数が上限なら、そのまま
    }

    // プラスミドを受け取った系統（無ければ作る）。受け取れなければ -1
    withPlasmid(sid, pl, donor) {
      const r = this.strains[sid];
      if (r.pl) return -1;
      if (!r.plMap) r.plMap = {};
      if (r.plMap[pl.id] == null) {
        const mic = r.mic.slice();
        mic[pl.k] *= pl.f;
        const id = this.addStrain(sid, mic, r.hue + 25, r.faction, { ...Sim.traitsOf(r), pl, hgt: donor });
        if (id === sid) return -1;
        this.strains[id].noPl = sid;
        r.plMap[pl.id] = id;
      }
      return r.plMap[pl.id];
    }

    // 接合: 隣の🥺（液体培養なら誰か）にプラスミドを渡す
    conjugate(i, x, y, st) {
      const { L, occ, strain, strains } = this;
      let j;
      if (this.cfg.liquid) j = (Math.random() * L * L) | 0;
      else {
        const d = (Math.random() * 8) | 0;
        const dx = [-1, 0, 1, -1, 1, -1, 0, 1][d], dy = [-1, -1, -1, 0, 0, 1, 1, 1][d];
        const xx = x + dx, yy = y + dy;
        if (xx < 0 || yy < 0 || xx >= L || yy >= L) return;
        j = yy * L + xx;
      }
      if (occ[j] !== ALIVE) return;
      const rs = strains[strain[j]];
      const nid = this.withPlasmid(rs.id, st.pl, st.id);
      if (nid < 0) return;
      if (--rs.count === 0) rs.died = this.t;
      const ns = strains[nid];
      ns.count++;
      if (ns.count > ns.peak) ns.peak = ns.count;
      if (ns.died != null) ns.died = null;
      strain[j] = nid;
      this.transfers++;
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
    plant(x, y, strainId, kind) {
      const L = this.L;
      x = Math.round(x); y = Math.round(y);
      if (x < 0 || y < 0 || x >= L || y >= L) return false;
      const i = y * L + x;
      if (!this.inside[i] || this.occ[i] !== EMPTY) return false;
      const sid = strainId ?? this.newFaction(kind);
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
    field(what) {
      return what === 'food' ? this.S : what === 'phage' ? this.P : what === 'temp' ? this.Q : what === 'pred' ? this.R : this.drug[what];
    }

    // 筆: (x, y) を中心にガウス分布で撒く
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
      const { P, Q, M, B, R } = this;
      const cellsPer = COARSE * COARSE;
      const byInh = BY_INH * Math.max(0.2, cfg.nutrient);
      const t = this.t;
      const shift = Math.log2(COARSE);
      const liquid = cfg.liquid;
      const n = L * L;
      for (let i = 0; i < n; i++) {
        if (occ[i] !== ALIVE || next[i] > t) continue;
        const x = i % L, y = (i / L) | 0;
        const g = (y >> shift) * G + (x >> shift);
        const st = strains[strain[i]];
        // 栄養。🍽️ 副産物を食べる🥺は副産物を主に使う。ふつうの🥺は副産物がたまると増えにくい
        const cS = Math.max(0, S[g]), cB = Math.max(0, B[g]);
        let c, f;
        if (st.xf) {
          c = cB + XF_S * cS;
          f = Math.min(1, cB / (KS + cB) + XF_S * cS / (KS + cS));
        } else {
          c = cS;
          f = (cS / (KS + cS)) / (1 + cB / byInh);
        }
        // 🫧 膜の中では薬・毒・ファージが届きにくい
        const pen = M[g] > 0.005 ? 1 - BF_SHIELD * M[g] / (BF_K + M[g]) : 1;
        // 🫠 中で育った捕食者が、獲物を食べ尽くして飛び出す
        if (this.inf[i] === 3) {
          R[g] += PR_BURST / cellsPer;
          this.kill(i, g, 'pred');
          this.predKills++;
          continue;
        }
        // 😈 捕食者に入り込まれる。増えていない🥺や休眠中の🥺も襲われ、膜も 🔒 も効かない
        if (R[g] > 1e-4 && Math.random() < 1 - Math.exp(-PR_ATT * R[g])) {
          R[g] = Math.max(0, R[g] - 1 / cellsPer);
          if (this.dorm[i]) { this.dorm[i] = 0; this.dormant--; }
          this.inf[i] = 3;
          this.invaded++;
          this.anim[i] = this.clock;
          next[i] = t + cfg.td * PR_LATENT * (0.8 + 0.4 * Math.random());
          continue;
        }
        // 🤢 感染していた🥺がはじけて、子ファージを出す（1: 🕷️、2: 🕸️、4: 💣 目覚めた 🕸️）
        if (this.inf[i]) {
          const kind = this.inf[i];
          (kind === 1 ? P : Q)[g] += (PH_BURST * this.burstF[i]) / cellsPer;
          this.kill(i, g, kind === 1 ? 'phage' : kind === 4 ? 'wake' : 'temp');
          this.phageKills++;
          continue;
        }
        // 濃度 / MIC の2乗（ヒル係数2）
        const a1 = D1[g] * pen / st.mic[1], a2 = D2[g] * pen / st.mic[2];
        const x1 = a1 * a1, x2 = a2 * a2;
        const h2 = x2 / (1 + x2);
        const a0 = (D0[g] * pen / st.mic[0]) * (1 + SYNERGY * h2); // 相乗: 溶🥺剤で殺🥺剤が効きやすく
        const x0 = a0 * a0;
        const block = x1 / (1 + x1);
        // ☣️ ほかの勢力が出した毒（休眠中でも効く）
        let pTox = 0;
        if (this.tox.size) {
          for (const [fac, T] of this.tox) {
            if (fac === st.faction || T[g] < 0.02) continue;
            const xt = (T[g] * pen) ** 2;
            pTox = 1 - (1 - pTox) * (1 - TOX_KILL * xt / (1 + xt));
          }
        }

        // 休眠中（😔 持続菌）: 分裂しないので殺🥺剤はほとんど効かず、飢えにも強い。溶🥺剤は効く
        if (this.dorm[i]) {
          const pDrug = 1 - (1 - 0.02 * 0.85 * (x0 / (1 + x0))) * (1 - 0.45 * h2) * (1 - pTox);
          if (Math.random() < pDrug) { this.kill(i, g, drugCause(0.02 * 0.85 * (x0 / (1 + x0)), 0.45 * h2, pTox)); continue; }
          if (c < STARVE_C && Math.random() < 0.1 * STARVE_P * (1 - c / STARVE_C)) { this.kill(i, g, 'starve'); continue; }
          // 栄養があって、薬で分裂が止められていなければ、そのうち目を覚ます
          if (Math.random() < WAKE * f * (1 - block)) { this.dorm[i] = 0; this.dormant--; this.anim[i] = this.clock; }
          next[i] = t + cfg.td * (0.7 + 0.6 * Math.random());
          continue;
        }

        // 1. 抗🥺物質
        //    殺🥺剤: 増殖中ほど効く。静🥺剤で止まっている🥺にも効きにくい
        //    溶🥺剤: 増殖していなくても効く
        const pKill0 = 0.85 * (x0 / (1 + x0)) * (0.2 + 0.8 * f) * (1 - ANTAGONISM * block); // 拮抗
        const pKill2 = 0.45 * h2;
        const pDrug = 1 - (1 - pKill0) * (1 - pKill2) * (1 - pTox);
        if (pDrug > 0 && Math.random() < pDrug) { this.kill(i, g, drugCause(pKill0, pKill2, pTox)); continue; }
        // 2. 飢餓
        if (c < STARVE_C && Math.random() < STARVE_P * (1 - c / STARVE_C)) { this.kill(i, g, 'starve'); continue; }
        // 休眠に入る（飢えや薬のストレスで増える）
        if (cfg.persist) {
          const stress = Math.max(x0 / (1 + x0), block, h2);
          if (Math.random() < PERSIST_BASE + PERSIST_STARVE * (1 - f) + PERSIST_STRESS * stress) {
            this.dorm[i] = 1;
            this.dormant++;
            this.anim[i] = this.clock;
            next[i] = t + cfg.td * (0.7 + 0.6 * Math.random());
            continue;
          }
        }
        const h0 = x0 / (1 + x0);
        // 💣 眠っていたファージが、ストレス（SOS 応答）で目を覚ます
        if (st.lys && Math.random() < IND_BASE + IND_STRESS * Math.max(h0, h2)) {
          this.inf[i] = 4;
          this.infected++;
          this.inductions++;
          this.burstF[i] = Math.max(0.2, f) * (1 - PH_STOP * block);
          this.anim[i] = this.clock;
          next[i] = t + cfg.td * PH_LATENT * (0.8 + 0.4 * Math.random());
          continue;
        }
        // 🕷️🕸️ ファージの吸着・感染（増えている🥺ほど、たくさんのファージを作れる）。入り口は同じ
        const lamP = PH_ADS * P[g] * pen, lamQ = PH_ADS * Q[g] * pen;
        if (!st.phR && lamP + lamQ > 1e-4 && Math.random() < 1 - Math.exp(-(lamP + lamQ))) {
          const temperate = Math.random() * (lamP + lamQ) >= lamP;
          const F = temperate ? Q : P;
          F[g] = Math.max(0, F[g] - 1 / cellsPer);
          let lytic = true;
          if (temperate) {
            // 💣 もう眠っているファージがいれば、同じファージは入れない（免疫）
            if (st.lys) lytic = false;
            // 飢えているときや、粒子が多い（多重感染）ときほど眠り込む
            else if (Math.random() < LYSO_BASE + LYSO_STARVE * (1 - f) + LYSO_MOI * (1 - Math.exp(-Q[g]))) {
              this.switchStrain(i, this.withLys(st.id));
              this.lysogens++;
              this.anim[i] = this.clock;
              next[i] = t + this.interval(cfg.td * st.tdF);
              continue;
            }
          }
          if (lytic) {
            this.inf[i] = temperate ? 2 : 1;
            this.infected++;
            this.burstF[i] = f * (1 - PH_STOP * block) * (1 + PH_PAS * h0 * (1 - h0) * 4);
            this.anim[i] = this.clock;
            next[i] = t + cfg.td * PH_LATENT * (0.8 + 0.4 * Math.random());
            continue;
          }
        }
        // 🧬 接合: プラスミドを隣へ渡す
        if (st.pl && Math.random() < CONJ) this.conjugate(i, x, y, st);
        // 3. 分裂（栄養が足りないか、薬剤で阻害されると見送り）
        // 📡 数がそろっていなければ、酵素・毒・膜のコストを払わない
        const td = cfg.td * (st.qs && !this.quorum(st.faction, g) ? st.tdOff : st.tdF);
        if (Math.random() < (f / (1 + x0)) * (1 - 0.97 * block)) {
          const j = liquid
            ? (this.freeTotal > 0 ? this.placeRandom() : -1)
            : (this.freeNear(x >> shift, y >> shift) ? this.shove(x, y) : -1);
          if (j >= 0) {
            // 変異
            let sid = strain[i];
            if (Math.random() < cfg.mutation * (st.mut ? MUTATOR_F : 1)) sid = this.mutate(st);
            // プラスミドは分裂のときにまれに失われる
            if (strains[sid].pl && Math.random() < PL_LOSS) sid = this.withoutPlasmid(sid);
            // 🔒 ファージの入り口を失う変異（失う変異は、得る変異より起きやすい）
            if (!strains[sid].phR && Math.random() < cfg.mutation * (st.mut ? MUTATOR_F : 1) * PHR_P) sid = this.withPhR(sid);
            occ[j] = ALIVE;
            strain[j] = sid;
            next[j] = t + this.interval(td * strains[sid].tdF / st.tdF);
            this.anim[j] = this.clock;
            this.anim[i] = this.clock;
            strains[sid].count++;
            if (strains[sid].count > strains[sid].peak) strains[sid].peak = strains[sid].count;
            this.factionCount[st.faction]++;
            this.alive++;
            // 食べたもの。🍽️ は副産物を先に使う。ふつうの🥺は副産物を出す
            if (st.xf && cB > 0 && Math.random() * f < cB / (KS + cB)) B[g] -= 1 / cellsPer;
            else {
              S[g] -= 1 / cellsPer;
              if (!st.xf) B[g] += BY_YIELD / cellsPer;
            }
            next[i] = t + this.interval(td);
            // 🎲 ミューテーターは有害な変異も多く、生きられない子が生まれる
            if (st.mut && Math.random() < MUTATOR_LETHAL) this.kill(j, g, 'mutant');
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

    // cause: 死因（DEATH_CAUSES のキー）
    kill(i, g, cause) {
      this.occ[i] = DYING;
      if (this.dorm[i]) { this.dorm[i] = 0; this.dormant--; }
      if (this.inf[i] === 3) { this.inf[i] = 0; this.invaded--; } else if (this.inf[i]) { this.inf[i] = 0; this.infected--; }
      this.anim[i] = this.clock;
      const st = this.strains[this.strain[i]];
      if (--st.count === 0) st.died = this.t;
      this.factionCount[st.faction]--;
      this.alive--;
      this.deaths++;
      if (cause === 'kill' || cause === 'lyse' || cause === 'tox') this.drugDeaths++;
      this.deathBy[cause] = (this.deathBy[cause] || 0) + 1;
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
        this.dorm[to] = this.dorm[from];
        this.inf[to] = this.inf[from];
        this.burstF[to] = this.burstF[from];
      }
      this.dorm[(y + dy[0]) * L + (x + dx[0])] = 0;
      this.inf[(y + dy[0]) * L + (x + dx[0])] = 0;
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

      // 🛡️ 分解酵素: 殺🥺剤を分解する（寒天に固定した薬も分解される）
      const enz = this.gEnz, D0 = this.drug[0];
      for (let k = 0; k < G * G; k++) if (enz[k]) D0[k] *= Math.exp(-ENZ_RATE * (enz[k] / cellsPer) * h);
      // ☣️ 毒: 出して、分解されて、広がる
      for (const [fac, cnt] of this.gProd) {
        if (!this.tox.has(fac)) this.tox.set(fac, new Float32Array(G * G));
        const T = this.tox.get(fac);
        for (let k = 0; k < G * G; k++) if (cnt[k]) T[k] += TOX_RATE * (cnt[k] / cellsPer) * h;
      }
      const phDecay = Math.exp(-Math.LN2 / PH_HALF * h);
      for (let k = 0; k < G * G; k++) { this.P[k] *= phDecay; this.Q[k] *= phDecay; }
      // 😈 泳いでいる捕食者: 獲物がいないと死んでいく。🧪 溶🥺剤も効く
      const prDecay = Math.LN2 / PR_HALF, D2f = this.drug[2];
      for (let k = 0; k < G * G; k++) if (this.R[k] > 0) this.R[k] *= Math.exp(-(prDecay + PR_LYSE * D2f[k]) * h);
      // 🫧 膜: 集まっているほどよく作る（まばらだと作らない）。動かず、ゆっくり分解される
      const M = this.M, bf = this.gBf, pop2 = this.gPop, bfDecay = Math.exp(-Math.LN2 / BF_HALF * h);
      for (let k = 0; k < G * G; k++) {
        let m = M[k] * bfDecay;
        if (bf[k] && pop2) m += BF_RATE * (bf[k] / cellsPer) * Math.min(1, pop2[k] / (0.6 * cellsPer)) * h;
        M[k] = Math.min(BF_MAX, m);
      }
      // 📡 信号物質
      for (const [fac, cnt] of this.gQs) {
        if (!this.ai.has(fac)) this.ai.set(fac, new Float32Array(G * G));
        const A = this.ai.get(fac);
        for (let k = 0; k < G * G; k++) if (cnt[k]) A[k] += QS_RATE * (cnt[k] / cellsPer) * h;
      }
      const aiDecay = Math.exp(-Math.LN2 / QS_HALF * h);
      for (const A of this.ai.values()) for (let k = 0; k < G * G; k++) A[k] *= aiDecay;
      const toxDecay = Math.exp(-Math.LN2 / TOX_HALF * h);
      for (const T of this.tox.values()) for (let k = 0; k < G * G; k++) T[k] *= toxDecay;

      if (this.cfg.liquid) { this.stir(); return; }
      const spread = (arr, coef) => {
        let a = DIFFUSION * coef * h;
        const iters = Math.ceil(a / 0.2);
        a /= iters;
        for (let it = 0; it < iters; it++) diffuse(arr, tmp, gInside, G, a);
      };
      spread(S, 1);
      spread(this.B, 1);
      for (const A of this.ai.values()) spread(A, QS_DIFF);
      if (!fixed) DRUGS.forEach((d, n) => spread(this.drug[n], d.diff));
      for (const T of this.tox.values()) spread(T, TOX_DIFF);
      spread(this.P, PH_DIFF);
      spread(this.Q, PH_DIFF);
      spread(this.R, PR_DIFF);
    }

    stir() {
      for (const arr of [this.S, this.B, this.M, ...this.drug, this.P, this.Q, this.R, ...this.tox.values(), ...this.ai.values()]) {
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
      const { sFlag, sFac, strain, dorm } = this;
      const gEnz = this.gEnz, gBf = this.gBf;
      gEnz.fill(0);
      gBf.fill(0);
      for (const a of this.gProd.values()) a.fill(0);
      for (const a of this.gQs.values()) a.fill(0);
      const tp = this.traitPop;
      for (const k in tp) tp[k] = 0;
      const perFac = (map, fac) => {
        let a = map.get(fac);
        if (!a) { a = new Uint16Array(G * G); map.set(fac, a); }
        return a;
      };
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
          if (o === ALIVE) {
            pop[g]++;
            const fl = sFlag[strain[row + x]];
            if (fl) {
              const fac = sFac[strain[row + x]];
              const awake = !dorm[row + x]; // 休眠中は酵素も毒も膜も信号も出さない
              // 📡 クオラムセンシングの🥺は、数がそろってから酵素・毒・膜を作る
              let on = awake;
              if (fl & 128) {
                tp.qs++;
                if (awake) { perFac(this.gQs, fac)[g]++; on = this.quorum(fac, g); }
              }
              if (fl & 1) { tp.enz++; if (on) gEnz[g]++; }
              if (fl & 2) tp.pl++;
              if (fl & 4) tp.mut++;
              if (fl & 16) tp.phR++;
              if (fl & 32) tp.lys++;
              if (fl & 256) tp.xf++;
              if (fl & 64) { tp.bf++; if (on) gBf[g]++; }
              if (fl & 8) { tp.prod++; if (on) perFac(this.gProd, fac)[g]++; }
            }
          }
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
      let s = 0, ph = 0, pt = 0, b = 0, pr = 0;
      const d = DRUGS.map(() => 0);
      for (let k = 0; k < this.S.length; k++) {
        if (!this.gInside[k]) continue;
        s += this.S[k];
        ph += this.P[k];
        pt += this.Q[k];
        b += this.B[k];
        pr += this.R[k];
        for (let n = 0; n < ND; n++) d[n] += this.drug[n][k];
      }
      if (this.alive > this.maxAlive) this.maxAlive = this.alive;
      this.history.push({
        t: this.t, n: this.alive, p: this.dormant, ph: ph * COARSE * COARSE, pt: pt * COARSE * COARSE, pr: pr * COARSE * COARSE + this.invaded, b: b / this.gCount, i: this.infected, s: s / this.gCount, d: d.map((v) => v / this.gCount),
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

  window.PuyuSim = { Sim, EMPTY, ALIVE, DYING, COARSE, CORPSE_SEC, DRUGS, MAX_TIER, INTERACTIONS, COLLATERAL, TRAITS, PHAGE, TEMPERATE, PREDATOR, DEATH_CAUSES, QS_TH, BY_INH };
})();
