/*
 * cmp-select: WordPress比較表セレクタ
 *
 * 対象: figure.wp-block-table.cmp-select > table.has-fixed-layout（thead+tbody）
 * 対象外の表には一切触れない。
 *
 * 初期化は4フェーズ:
 *   A) captureSnapshot   … 注入前の figure.outerHTML を保存
 *   B) injectCheckColumn … 各行左端に比較用チェック列を追加
 *   C) injectSortUi      … theadセルに並び替えUIを追加（セル数不一致なら中止）
 *   D) injectTools       … 「元のHTMLを見る」ボタンを追加
 */
(function () {
  'use strict';

  var MAX_SELECT = 4;
  var STATES = new WeakMap(); // figure -> state
  var activeState = null; // 固定バーの操作対象（チェック操作でのみ切り替え）

  function qsa(selector, context) {
    return Array.prototype.slice.call((context || document).querySelectorAll(selector));
  }

  // ---------------------------------------------------------------------
  // 初期化
  // ---------------------------------------------------------------------

  function init() {
    var figures = qsa('figure.wp-block-table.cmp-select');

    figures.forEach(function (figure) {
      var table = figure.querySelector('table.has-fixed-layout');
      if (!table) return;
      var thead = table.querySelector('thead');
      var tbody = table.querySelector('tbody');
      if (!thead || !tbody || !thead.rows.length) return;

      var state = {
        figure: figure,
        table: table,
        thead: thead,
        tbody: tbody,
        snapshotHtml: null,
        originalRows: null,
        selected: new Set(),
        sortColIndex: null,
        sortDir: null,
        columnTypes: {},
        cellCountMismatch: false,
        toolsContainer: null,
        resultFigure: null
      };

      captureSnapshot(state);
      if (!state.snapshotHtml) return;

      injectCheckColumn(state);
      injectSortUi(state);
      injectTools(state);

      STATES.set(figure, state);
    });

    initFixedBar();
  }

  // A) スナップショット保存（注入前のHTMLをそのまま退避）
  function captureSnapshot(state) {
    if (!state.figure) {
      console.error('cmp: captureSnapshot対象のfigureが見つかりません');
      return;
    }
    state.snapshotHtml = state.figure.outerHTML;
  }

  // B) チェック列の注入（冪等）
  function injectCheckColumn(state) {
    if (!state.snapshotHtml) {
      console.error('cmp: スナップショット未取得のため注入を中止します');
      return;
    }
    if (state.table.querySelector('.cmp-check-col')) return; // 既に注入済み

    var headRow = state.thead.rows[0];
    var headCell = document.createElement('th');
    headCell.className = 'cmp-check-col';
    headCell.setAttribute('data-cmp-ui', '1');
    headCell.setAttribute('scope', 'col');
    headCell.textContent = '比較';
    headRow.insertBefore(headCell, headRow.firstElementChild);

    var rows = qsa('tr', state.tbody);
    state.originalRows = rows.slice();

    rows.forEach(function (tr, index) {
      tr.setAttribute('data-cmp-row', String(index));

      var cell = document.createElement('td');
      cell.className = 'cmp-check-col';
      cell.setAttribute('data-cmp-ui', '1');

      var label = document.createElement('label');
      label.className = 'cmp-check-label';

      var input = document.createElement('input');
      input.type = 'checkbox';
      input.className = 'cmp-check';
      input.setAttribute('data-cmp-ui', '1');
      input.setAttribute('aria-label', '比較に追加');
      input.addEventListener('change', function () {
        onCheckChange(state, tr, input);
      });

      label.appendChild(input);
      cell.appendChild(label);
      tr.insertBefore(cell, tr.firstElementChild);
    });
  }

  function onCheckChange(state, tr, input) {
    activeState = state; // チェック操作でアクティブな表を切り替える

    var key = tr.getAttribute('data-cmp-row');
    if (input.checked) {
      if (state.selected.size >= MAX_SELECT) {
        input.checked = false;
        return;
      }
      state.selected.add(key);
    } else {
      state.selected.delete(key);
    }

    updateCheckboxDisabledState(state);
    updateFixedBar();
  }

  function updateCheckboxDisabledState(state) {
    var atLimit = state.selected.size >= MAX_SELECT;
    qsa('.cmp-check', state.tbody).forEach(function (checkbox) {
      if (checkbox.checked) return;
      checkbox.disabled = atLimit;
      var cell = checkbox.closest('.cmp-check-col');
      if (cell) cell.classList.toggle('cmp-check-col--disabled', atLimit);
    });
  }

  // ---------------------------------------------------------------------
  // C) 並び替えUI
  // ---------------------------------------------------------------------

  function injectSortUi(state) {
    if (hasCellCountMismatch(state)) {
      state.cellCountMismatch = true;
      console.warn('cmp: 行のセル数がヘッダーと一致しないため、この表の並び替えを無効化しました（選択機能のみ有効）', state.table);
      return;
    }

    var headRow = state.thead.rows[0];
    var headerCells = qsa('th', headRow);
    var sortableCount = 0;

    headerCells.forEach(function (th, index) {
      if (th.classList.contains('cmp-check-col')) return;

      var analysis = analyzeColumn(state, index);
      if (!analysis.sortable) return;

      state.columnTypes[index] = analysis.type;
      sortableCount++;

      th.classList.add('cmp-sortable');
      th.setAttribute('data-cmp-col-index', String(index));
      th.setAttribute('data-cmp-action', 'sort');
      th.setAttribute('role', 'button');
      th.setAttribute('tabindex', '0');

      var arrow = document.createElement('span');
      arrow.className = 'cmp-sort-arrow';
      arrow.setAttribute('data-cmp-ui', '1');
      arrow.setAttribute('aria-hidden', 'true');
      arrow.textContent = '⇅'; // 中立の矢印（クリック前のデフォルト表示）
      th.appendChild(arrow);

      th.addEventListener('click', function () {
        onSortClick(state, index);
      });
      th.addEventListener('keydown', function (event) {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          onSortClick(state, index);
        }
      });
    });

    if (sortableCount > 0) {
      injectRestoreButton(state);
    }
  }

  function hasCellCountMismatch(state) {
    var headerCount = state.thead.rows[0].children.length;
    var mismatch = false;
    qsa('tr', state.tbody).forEach(function (tr) {
      if (tr.children.length !== headerCount) mismatch = true;
    });
    return mismatch;
  }

  // 列タイプをセルの多数決で判定し、判定可能なセルが2件以上あるかを返す
  function analyzeColumn(state, colIndex) {
    var votes = { icon: 0, duration: 0, number: 0, text: 0 };
    var totalVotes = 0;

    qsa('tr', state.tbody).forEach(function (tr) {
      var cell = tr.children[colIndex];
      if (!cell) return;
      var text = cellText(cell);
      if (text === '') return; // 空セルは棄権
      votes[classifyType(text)]++;
      totalVotes++;
    });

    if (totalVotes === 0) return { sortable: false, type: null };

    var priority = ['icon', 'duration', 'number', 'text'];
    var type = 'text';
    var best = -1;
    priority.forEach(function (candidate) {
      if (votes[candidate] > best) {
        best = votes[candidate];
        type = candidate;
      }
    });

    var okCount = 0;
    qsa('tr', state.tbody).forEach(function (tr) {
      var cell = tr.children[colIndex];
      if (!cell) return;
      if (cellKey(cellText(cell), type) !== null) okCount++;
    });

    return { sortable: okCount >= 2, type: type };
  }

  function onSortClick(state, colIndex) {
    var type = state.columnTypes[colIndex];
    if (!type) return;

    var newDir = (state.sortColIndex === colIndex && state.sortDir === 'asc') ? 'desc' : 'asc';

    // ソートの入力は常に初期確定した行配列（現在のDOM順を使うと暗黙の複合ソートになる）
    var items = state.originalRows.map(function (tr, index) {
      var cell = tr.children[colIndex];
      var text = cell ? cellText(cell) : '';
      var key = cellKey(text, type);
      return { tr: tr, ok: key !== null, key: key, index: index };
    });

    items.sort(function (a, b) {
      if (a.ok !== b.ok) return a.ok ? -1 : 1; // 判定不能セルは常に末尾
      if (!a.ok) return a.index - b.index; // 不能同士は元の相対順を維持

      var comparison = (type === 'text')
        ? String(a.key).localeCompare(String(b.key), 'ja')
        : (a.key - b.key);

      if (comparison === 0) return a.index - b.index; // 安定ソート（同値は元の相対順）
      return newDir === 'asc' ? comparison : -comparison;
    });

    items.forEach(function (item) {
      state.tbody.appendChild(item.tr);
    });

    state.sortColIndex = colIndex;
    state.sortDir = newDir;
    updateSortArrows(state);
  }

  function updateSortArrows(state) {
    qsa('th[data-cmp-col-index]', state.thead).forEach(function (th) {
      var index = Number(th.getAttribute('data-cmp-col-index'));
      var arrow = th.querySelector('.cmp-sort-arrow');
      th.classList.remove('cmp-sort-asc', 'cmp-sort-desc');
      if (index === state.sortColIndex) {
        th.classList.add(state.sortDir === 'asc' ? 'cmp-sort-asc' : 'cmp-sort-desc');
        if (arrow) arrow.textContent = state.sortDir === 'asc' ? '▲' : '▼';
      } else if (arrow) {
        arrow.textContent = '⇅'; // 非アクティブに戻ったら中立の矢印に戻す
      }
    });
  }

  function injectRestoreButton(state) {
    var container = ensureToolsContainer(state);
    var button = document.createElement('button');
    button.type = 'button';
    button.className = 'cmp-restore-btn';
    button.setAttribute('data-cmp-ui', '1');
    button.textContent = '元の順に戻す';
    button.addEventListener('click', function () {
      restoreOriginalOrder(state);
    });
    container.appendChild(button);
  }

  function restoreOriginalOrder(state) {
    state.originalRows.forEach(function (tr) {
      state.tbody.appendChild(tr);
    });
    state.sortColIndex = null;
    state.sortDir = null;
    updateSortArrows(state);
  }

  // ---- セル値の判定 ------------------------------------------------------

  function cellText(cell) {
    var iconEl = cell.querySelector('[data-cmp-icon]');
    if (iconEl) {
      var value = iconEl.getAttribute('data-cmp-icon') || iconEl.textContent;
      return (value || '').trim();
    }
    return (cell.textContent || '').trim();
  }

  var ICON_VALUES = {
    '○': 1, '◯': 1, '✓': 1, '✔': 1,
    '×': 0, '✕': 0, '－': 0, '-': 0
  };

  function isIcon(text) {
    return Object.prototype.hasOwnProperty.call(ICON_VALUES, text);
  }

  var DURATION_UNITS = [
    { unit: '週間', days: 7 },
    { unit: 'ヶ月', days: 30 },
    { unit: 'か月', days: 30 },
    { unit: 'ヵ月', days: 30 },
    { unit: '時間', days: 1 / 24 },
    { unit: '日', days: 1 },
    { unit: '月', days: 30 },
    { unit: '年', days: 365 },
    { unit: '分', days: 1 / 1440 }
  ];

  // 全角数字（０-９）だけを半角へ変換する（半角の数字はそのまま通す）
  function toHalfWidthDigits(text) {
    return text.replace(/[０-９]/g, function (ch) {
      return String.fromCharCode(ch.charCodeAt(0) - 0xFEE0);
    });
  }

  function parseDuration(text) {
    var normalized = toHalfWidthDigits(text);
    for (var i = 0; i < DURATION_UNITS.length; i++) {
      var unit = DURATION_UNITS[i];
      if (normalized.length <= unit.unit.length) continue;
      if (normalized.slice(-unit.unit.length) !== unit.unit) continue;
      var numberPart = normalized.slice(0, normalized.length - unit.unit.length);
      if (/^[0-9]+(\.[0-9]+)?$/.test(numberPart)) {
        return parseFloat(numberPart) * unit.days;
      }
    }
    return null;
  }

  function parseNumber(text) {
    var normalized = toHalfWidthDigits(text).replace(/[,，]/g, '');
    if (normalized === '') return null;

    // 「1万2000円」のような「万」を挟む表記
    var manMatch = normalized.match(/^([0-9]+(?:\.[0-9]+)?)万([0-9]+)?[円%％]?$/);
    if (manMatch) {
      var man = parseFloat(manMatch[1]) * 10000;
      var rest = manMatch[2] ? parseFloat(manMatch[2]) : 0;
      return man + rest;
    }

    var plain = normalized.replace(/[円%％]/g, '');
    if (/^[0-9]+(\.[0-9]+)?$/.test(plain)) {
      return parseFloat(plain);
    }
    return null;
  }

  function classifyType(text) {
    if (isIcon(text)) return 'icon';
    if (parseDuration(text) !== null) return 'duration';
    if (parseNumber(text) !== null) return 'number';
    return 'text';
  }

  function cellKey(text, type) {
    if (text === '') return null;
    switch (type) {
      case 'icon': return isIcon(text) ? ICON_VALUES[text] : null;
      case 'duration': return parseDuration(text);
      case 'number': return parseNumber(text);
      case 'text': return text;
      default: return null;
    }
  }

  // ---------------------------------------------------------------------
  // D) 「元のHTMLを見る」
  // ---------------------------------------------------------------------

  function ensureToolsContainer(state) {
    if (state.toolsContainer) return state.toolsContainer;
    var container = document.createElement('div');
    container.className = 'cmp-tools';
    container.setAttribute('data-cmp-ui', '1');
    state.figure.insertAdjacentElement('afterend', container);
    state.toolsContainer = container;
    return container;
  }

  function injectTools(state) {
    var container = ensureToolsContainer(state);

    var toggleButton = document.createElement('button');
    toggleButton.type = 'button';
    toggleButton.className = 'cmp-source-toggle';
    toggleButton.setAttribute('data-cmp-ui', '1');
    toggleButton.setAttribute('aria-expanded', 'false');
    toggleButton.textContent = '元のHTMLを見る';

    var panel = document.createElement('div');
    panel.className = 'cmp-source-panel';
    panel.setAttribute('data-cmp-ui', '1');
    panel.hidden = true;

    var rendered = false;
    toggleButton.addEventListener('click', function () {
      var opening = panel.hidden;
      panel.hidden = !opening;
      toggleButton.setAttribute('aria-expanded', String(opening));
      if (opening && !rendered) {
        renderSourcePanel(state, panel);
        rendered = true;
      }
    });

    container.appendChild(toggleButton);
    container.appendChild(panel);
  }

  function renderSourcePanel(state, panel) {
    var pre = document.createElement('pre');
    var code = document.createElement('code');
    code.innerHTML = highlightSnapshot(state.snapshotHtml);
    pre.appendChild(code);
    panel.appendChild(pre);
  }

  function escapeHtml(text) {
    return text
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function highlightSnapshot(html) {
    return escapeHtml(html).replace(/cmp-select/g, '<mark>cmp-select</mark>');
  }

  // ---------------------------------------------------------------------
  // 比較表の生成（転置）
  // ---------------------------------------------------------------------

  function cleanInnerHtml(html) {
    var wrapper = document.createElement('div');
    wrapper.innerHTML = html;
    qsa('.cmp-check, [data-cmp-ui]', wrapper).forEach(function (el) {
      el.remove();
    });
    return wrapper.innerHTML;
  }

  function removeExistingResult(state) {
    if (state.resultFigure && state.resultFigure.parentNode) {
      state.resultFigure.parentNode.removeChild(state.resultFigure);
    }
    state.resultFigure = null;
  }

  function buildComparisonTable(state) {
    removeExistingResult(state);

    var headerCells = qsa('th', state.thead.rows[0]); // [0]=比較列 [1]=識別列 [2..]=比較項目
    var selectedRows = qsa('tr', state.tbody).filter(function (tr) {
      return state.selected.has(tr.getAttribute('data-cmp-row'));
    });
    if (selectedRows.length < 2) return;

    var resultFigure = document.createElement('figure');
    resultFigure.className = 'wp-block-table cmp-result';
    resultFigure.setAttribute('data-cmp-ui', '1');

    var resultTable = document.createElement('table');
    resultTable.className = 'has-fixed-layout';

    var thead = document.createElement('thead');
    var headRow = document.createElement('tr');
    var corner = document.createElement('th');
    corner.textContent = '比較項目';
    corner.setAttribute('scope', 'col');
    headRow.appendChild(corner);

    selectedRows.forEach(function (tr) {
      var nameCell = tr.children[1];
      var th = document.createElement('th');
      th.setAttribute('scope', 'col');
      th.innerHTML = nameCell ? cleanInnerHtml(nameCell.innerHTML) : '';
      headRow.appendChild(th);
    });
    thead.appendChild(headRow);
    resultTable.appendChild(thead);

    var tbody = document.createElement('tbody');
    var attributeCount = headerCells.length - 2; // 比較列・識別列を除いた項目数
    for (var i = 0; i < attributeCount; i++) {
      var labelIndex = i + 2;
      var row = document.createElement('tr');
      var rowHeader = document.createElement('th');
      rowHeader.setAttribute('scope', 'row');
      rowHeader.innerHTML = cleanInnerHtml(headerCells[labelIndex].innerHTML);
      row.appendChild(rowHeader);

      selectedRows.forEach(function (tr) {
        var cell = document.createElement('td');
        var sourceCell = tr.children[labelIndex];
        cell.innerHTML = sourceCell ? cleanInnerHtml(sourceCell.innerHTML) : '';
        row.appendChild(cell);
      });

      tbody.appendChild(row);
    }
    resultTable.appendChild(tbody);
    resultFigure.appendChild(resultTable);

    // ツールコンテナ（元の順に戻す/元のHTMLを見る）の後ろに挿入する
    // ＝ 表示順は「元の表 → ツール → 比較表」になる
    var insertAfter = state.toolsContainer || state.figure;
    insertAfter.insertAdjacentElement('afterend', resultFigure);
    state.resultFigure = resultFigure;
  }

  function resetSelection(state) {
    qsa('.cmp-check', state.tbody).forEach(function (checkbox) {
      checkbox.checked = false;
    });
    state.selected.clear();
    updateCheckboxDisabledState(state);
    removeExistingResult(state);
    updateFixedBar();
  }

  // ---------------------------------------------------------------------
  // 固定バー（HTML側に静的配置、JSが参照して操作する）
  // ---------------------------------------------------------------------

  function initFixedBar() {
    var bar = document.getElementById('cmp-bar');
    if (!bar) return;

    var compareButton = document.getElementById('cmp-bar-compare');
    var resetButton = document.getElementById('cmp-bar-reset');

    if (compareButton) {
      compareButton.addEventListener('click', function () {
        if (!activeState) return;
        buildComparisonTable(activeState);
        if (activeState.resultFigure) {
          activeState.resultFigure.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      });
    }

    if (resetButton) {
      resetButton.addEventListener('click', function () {
        if (!activeState) return;
        resetSelection(activeState);
      });
    }
  }

  function updateFixedBar() {
    var bar = document.getElementById('cmp-bar');
    if (!bar) return;

    if (!activeState || activeState.selected.size < 2) {
      bar.hidden = true;
      return;
    }

    bar.hidden = false;
    var countEl = document.getElementById('cmp-bar-count');
    if (countEl) countEl.textContent = activeState.selected.size + '件選択中';
  }

  // ---------------------------------------------------------------------

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
