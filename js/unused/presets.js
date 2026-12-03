// 【未使用】シャーレのプリセット
// 「条件」タブのプリセット機能は一旦外した。再び使うときは index.html に
//   <select id="preset"> と <script src="js/unused/presets.js"></script> を戻し、
// app.js の reset() で sim を作った直後に PuyuPresets[ui.preset.value](sim, ui) を呼ぶ。
(function () {
  'use strict';

  window.PuyuPresets = {
    none: () => {},
    // MEGAプレート: 中心から外へ 0, 1, 4, 16, 64 倍の殺🥺剤の環。寒天に固定
    mega: (s, ui) => { ui.drugFixed.checked = true; s.dose(0, 'rings', 1); },
    // 直線勾配: 右ほど濃い殺🥺剤。寒天に固定
    linear: (s, ui) => { ui.drugFixed.checked = true; s.dose(0, 'linear', 16); },
    // 右半分に殺🥺剤
    half: (s) => s.dose(0, 'right', 4),
    // 左上 1/4 に溶🥺剤
    quarter: (s) => s.dose(2, 'quarter', 4),
  };

  // 選択肢（index.html に戻すとき用）
  window.PuyuPresetOptions = [
    ['none', 'なし'],
    ['mega', 'MEGAプレート（外ほど濃い殺🥺剤）'],
    ['linear', '直線勾配（右ほど濃い殺🥺剤）'],
    ['half', '右半分に殺🥺剤'],
    ['quarter', '左上 1/4 に溶🥺剤'],
  ];
})();
