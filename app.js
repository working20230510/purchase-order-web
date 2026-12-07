(function () {
  'use strict';

  var state = {
    importRawTable: null,
    importColMap: {},
    importRows: [],
    reconBaseCols: [],
    reconPoCol: null,
    reconSkuCol: null,
    reconRows: [],
    outboundRows: [],
    editRows: [],
    productCenters: [],
    productRows: [],
    unmatchedRows: [],
    localBackups: [],
    cloudBackups: [],
    cloudAllEntries: [],
    currentCloudFolder: null,
    cloudAutoLoaded: false,
    selectedLocalBakId: null,
    selectedCloudBakName: null
  };

  function $(id) { return document.getElementById(id); }

  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function setStatus(msg) {
    $('statusMessage').textContent = msg;
    updateDbStatusUI();
  }

  function updateDbStatusUI() {
    var sum = PomDb.getDbSummary();
    $('statusStats').textContent = '采购单: ' + sum.poCount + ' 条 | 出库: ' + sum.obCount + ' 条 | ' + PomDb.formatSize(sum.sizeBytes);
    $('dbStatusPill').textContent = '🗄️ 采购单 ' + sum.poCount + ' | 出库 ' + sum.obCount;
    var dbSumEl = $('bakDbSummaryText');
    if (dbSumEl) {
      dbSumEl.textContent = '当前数据库：采购单 ' + sum.poCount + ' 条 | 出库记录 ' + sum.obCount + ' 条 | 大小 ' + PomDb.formatSize(sum.sizeBytes);
    }
  }

  function updateCloudStatusUI() {
    var cfg = PomCloud.loadConfig();
    var pill = $('cloudStatusPill');
    var sumEl = $('bakCloudSummaryText');
    if (PomCloud.isConfigured(cfg)) {
      pill.textContent = '☁️ ' + cfg.repo + ' (' + cfg.branch + ')';
      pill.className = 'pill ok';
      if (sumEl) sumEl.textContent = '当前 GitHub 云端：' + cfg.repo + ' / ' + cfg.folder + '（分支 ' + cfg.branch + '）';
      if ($('bakCloudFolderBox') && state.currentCloudFolder === null) {
        $('bakCloudFolderBox').value = cfg.folder || 'db_backups';
      }
    } else {
      pill.textContent = '☁️ 未配置 GitHub 云端';
      pill.className = 'pill';
      if (sumEl) sumEl.textContent = '当前 GitHub 云端：尚未配置（点击右侧「GitHub 云端设置」配置）';
    }
  }

  // ---------- Modal Manager ----------
  function openModal(title, bodyBuilder, footerBuilder, wide) {
    var backdrop = $('modalBackdrop');
    var box = $('modalBox');
    box.style.width = wide ? 'min(1040px, 100%)' : 'min(840px, 100%)';
    $('modalTitle').textContent = title;
    var body = $('modalBody');
    var footer = $('modalFooter');
    body.innerHTML = '';
    footer.innerHTML = '';
    if (bodyBuilder) bodyBuilder(body);
    if (footerBuilder) footerBuilder(footer);
    backdrop.classList.add('open');
  }

  function closeModal() {
    $('modalBackdrop').classList.remove('open');
  }

  $('modalCloseX').addEventListener('click', closeModal);
  $('modalBackdrop').addEventListener('click', function (e) {
    if (e.target === $('modalBackdrop')) closeModal();
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && $('modalBackdrop').classList.contains('open')) closeModal();
  });

  // ---------- Generic Grid Renderer ----------
  function renderGrid(tableEl, columns, rows, opts) {
    opts = opts || {};
    tableEl.innerHTML = '';
    var sortState = tableEl._sortState || { key: null, rev: false };

    var thead = document.createElement('thead');
    var trH = document.createElement('tr');

    if (opts.hasCheckbox) {
      var thChk = el('th', 'center', '选择');
      thChk.style.width = '46px';
      thChk.title = '点击全选/全不选';
      thChk.addEventListener('click', function (e) {
        e.stopPropagation();
        var allChecked = rows.length > 0 && rows.every(function (r) { return !!r._checked; });
        rows.forEach(function (r) { r._checked = !allChecked; });
        renderGrid(tableEl, columns, rows, opts);
      });
      trH.appendChild(thChk);
    }

    columns.forEach(function (col) {
      var arrow = (sortState.key === col.key) ? (sortState.rev ? ' ▼' : ' ▲') : '';
      var th = el('th', col.cls || '', col.label + arrow);
      if (col.width) th.style.minWidth = col.width + 'px';
      th.addEventListener('dblclick', function (e) {
        if (opts.onHeaderDblClick) {
          e.stopPropagation();
          opts.onHeaderDblClick(col);
        }
      });
      th.addEventListener('click', function () {
        if (opts.disableSort || col.noSort) return;
        if (sortState.key === col.key) sortState.rev = !sortState.rev;
        else { sortState.key = col.key; sortState.rev = false; }
        tableEl._sortState = sortState;
        rows.sort(function (a, b) {
          var va = col.getVal ? col.getVal(a) : a[col.key];
          var vb = col.getVal ? col.getVal(b) : b[col.key];
          var na = Number(va), nb = Number(vb);
          var cmp;
          if (va !== '' && vb !== '' && isFinite(na) && isFinite(nb)) cmp = na - nb;
          else cmp = String(va == null ? '' : va).localeCompare(String(vb == null ? '' : vb), 'zh-CN');
          return sortState.rev ? -cmp : cmp;
        });
        renderGrid(tableEl, columns, rows, opts);
      });
      trH.appendChild(th);
    });
    thead.appendChild(trH);
    tableEl.appendChild(thead);

    var tbody = document.createElement('tbody');
    if (!rows.length) {
      var emptyTr = document.createElement('tr');
      var emptyTd = el('td', 'center muted', opts.emptyText || '暂无数据');
      emptyTd.colSpan = columns.length + (opts.hasCheckbox ? 1 : 0);
      emptyTd.style.padding = '28px';
      emptyTr.appendChild(emptyTd);
      tbody.appendChild(emptyTr);
    } else {
      rows.forEach(function (row) {
        var tr = document.createElement('tr');
        if (opts.rowClass) {
          var rc = opts.rowClass(row);
          if (rc) tr.classList.add(rc);
        }
        if (opts.isSelected && opts.isSelected(row)) tr.classList.add('selected');

        if (opts.hasCheckbox) {
          var tdChk = el('td', 'center');
          var chk = document.createElement('input');
          chk.type = 'checkbox';
          chk.checked = !!row._checked;
          chk.addEventListener('click', function (e) {
            e.stopPropagation();
            row._checked = chk.checked;
          });
          tdChk.appendChild(chk);
          tr.appendChild(tdChk);
        }

        columns.forEach(function (col) {
          var val = col.getVal ? col.getVal(row) : row[col.key];
          var display = col.format ? col.format(val, row) : (val == null ? '' : String(val));
          var tdCls = col.cls || '';
          if (col.cellClass) {
            var extra = col.cellClass(val, row);
            if (extra) tdCls += ' ' + extra;
          }
          var td = el('td', tdCls, display);
          td.title = display;
          tr.appendChild(td);
        });

        tr.addEventListener('click', function () {
          var prev = tbody.querySelectorAll('tr.selected');
          for (var i = 0; i < prev.length; i++) prev[i].classList.remove('selected');
          tr.classList.add('selected');
          tableEl._selectedRow = row;
          if (opts.onRowSelect) opts.onRowSelect(row);
        });

        tr.addEventListener('dblclick', function () {
          if (opts.onRowDblClick) opts.onRowDblClick(row);
        });

        tbody.appendChild(tr);
      });
    }
    tableEl.appendChild(tbody);
  }

  function debounce(fn, waitMs) {
    var timer = null;
    return function () {
      var args = arguments;
      clearTimeout(timer);
      timer = setTimeout(function () { fn.apply(null, args); }, waitMs || 200);
    };
  }

  // ---------- Unified Preview -> Edit -> Cascade Modals ----------
  function buildFieldInputs(defs) {
    var wrap = el('div', 'field-grid');
    defs.forEach(function (d) {
      var item = el('div', 'field-item');
      item.appendChild(el('label', '', d.label));
      var inp = document.createElement('input');
      inp.type = 'text';
      inp.value = d.value == null ? '' : String(d.value);
      inp.readOnly = true;
      d.input = inp;
      item.appendChild(inp);
      wrap.appendChild(item);
    });
    return wrap;
  }

  function toggleFieldInputs(defs, editing) {
    defs.forEach(function (d) {
      if (d.input) d.input.readOnly = !(editing && d.editable);
    });
  }

  function revertFieldInputs(defs) {
    defs.forEach(function (d) {
      if (d.input) d.input.value = d.value == null ? '' : String(d.value);
    });
  }

  function fieldVal(defs, key) {
    for (var i = 0; i < defs.length; i++) {
      if (defs[i].key === key && defs[i].input) return defs[i].input.value.trim();
    }
    return '';
  }

  // 1. Import Row Preview/Edit
  function openImportRowPreviewModal(row) {
    var existing = (row.poNumber && row.sku) ? PomDb.getPurchaseOrderByPoSku(row.poNumber, row.sku) : null;
    var defs = [
      { key: 'poNumber', label: '采购单号', value: row.poNumber, editable: true },
      { key: 'sku', label: '商品编号', value: row.sku, editable: true },
      { key: 'productName', label: '商品名称', value: row.productName, editable: true },
      { key: 'center', label: '配送中心', value: row.center, editable: true },
      { key: 'receivedQty', label: '实收数量', value: row.receivedQty, editable: true },
      { key: 'purchasePrice', label: '采购价格', value: row.purchasePrice, editable: true },
      { key: 'cost', label: '成本', value: row.cost, editable: true },
      { key: 'sn', label: '货号', value: row.sn, editable: true },
      { key: 'orderTime', label: '订购时间', value: row.orderTime, editable: true },
      { key: 'inboundTime', label: '入库时间', value: row.inboundTime, editable: true }
    ];
    var syncChk = null;

    openModal('📥 导入采购单预览与编辑', function (body) {
      body.appendChild(el('div', 'banner', '当前为只读预览模式。点击下方「✏️ 编辑」可修改本行待导入数据。'));
      body.appendChild(buildFieldInputs(defs));
      if (existing) {
        body.appendChild(el('div', 'banner warn',
          '数据库中已存在同单号+商品：品名=' + existing.productName + ' | 配送中心=' + existing.center +
          ' | 实收=' + existing.receivedQty + ' | 成本=' + existing.cost + ' | 货号=' + existing.sn +
          ' | 在库=' + existing.stockQty));
        var lbl = el('label', '');
        lbl.style.display = 'none';
        lbl.style.gap = '6px';
        lbl.style.alignItems = 'center';
        syncChk = document.createElement('input');
        syncChk.type = 'checkbox';
        lbl.appendChild(syncChk);
        lbl.appendChild(document.createTextNode('保存时同步更新数据库中的对应采购单（并刷新关联库存）'));
        lbl._wrap = true;
        body.appendChild(lbl);
        syncChk._label = lbl;
      }
    }, function (footer) {
      var left = el('div', 'toolbar');
      var btnEdit = el('button', 'btn primary', '✏️ 编辑');
      var btnSave = el('button', 'btn success', '💾 保存修改');
      var btnCancel = el('button', 'btn', '取消编辑');
      btnSave.style.display = 'none';
      btnCancel.style.display = 'none';
      left.appendChild(btnEdit);
      left.appendChild(btnSave);
      left.appendChild(btnCancel);

      var btnClose = el('button', 'btn', '关闭');
      btnClose.addEventListener('click', closeModal);
      footer.appendChild(left);
      footer.appendChild(btnClose);

      btnEdit.addEventListener('click', function () {
        toggleFieldInputs(defs, true);
        btnEdit.style.display = 'none';
        btnSave.style.display = 'inline-flex';
        btnCancel.style.display = 'inline-flex';
        if (syncChk && syncChk._label) syncChk._label.style.display = 'inline-flex';
      });
      btnCancel.addEventListener('click', function () {
        revertFieldInputs(defs);
        toggleFieldInputs(defs, false);
        btnEdit.style.display = 'inline-flex';
        btnSave.style.display = 'none';
        btnCancel.style.display = 'none';
        if (syncChk && syncChk._label) syncChk._label.style.display = 'none';
      });
      btnSave.addEventListener('click', function () {
        var po = fieldVal(defs, 'poNumber');
        var sku = fieldVal(defs, 'sku');
        if (!po || !sku) { alert('采购单号和商品编号不能为空'); return; }
        row.poNumber = po;
        row.sku = sku;
        row.productName = fieldVal(defs, 'productName');
        row.center = fieldVal(defs, 'center');
        row.receivedQty = PomDb.cleanFloat(fieldVal(defs, 'receivedQty'));
        row.purchasePrice = PomDb.cleanFloat(fieldVal(defs, 'purchasePrice'));
        row.cost = PomDb.cleanFloat(fieldVal(defs, 'cost'));
        row.sn = fieldVal(defs, 'sn');
        row.orderTime = fieldVal(defs, 'orderTime');
        row.inboundTime = fieldVal(defs, 'inboundTime');

        if (syncChk && syncChk.checked && existing) {
          try {
            PomDb.updatePurchaseOrder(existing.id, Object.assign({}, row), true);
          } catch (e) {
            alert('同步数据库失败：' + e.message);
            return;
          }
        }
        renderImportTable();
        closeModal();
        setStatus('已更新导入预览行');
      });
    });
  }

  // 2. Reconciliation Row Preview/Edit
  function openReconRowPreviewModal(row) {
    var matchedPo = (row.poNumber && row.sku) ? PomDb.getPurchaseOrderByPoSku(row.poNumber, row.sku) : null;
    var defs = [
      { key: '__PO', label: '采购单号', value: row.poNumber, editable: true },
      { key: '__SKU', label: '商品编码', value: row.sku, editable: true },
      { key: '__COST', label: '匹配成本', value: row.matchedCost, editable: true },
      { key: '__SN', label: '匹配货号', value: row.matchedSn, editable: true }
    ];
    state.reconBaseCols.forEach(function (c) {
      if (c === state.reconPoCol || c === state.reconSkuCol || c === '成本' || c === '货号') return;
      defs.push({ key: 'CELL_' + c, label: c, value: row.cells[c] || '', editable: true });
    });

    var syncChk = null;
    openModal('📄 对账单据预览与编辑', function (body) {
      body.appendChild(el('div', 'banner', '预览对账行字段。点击「✏️ 编辑」可修改单号、成本或货号，并可选同步回写采购单主库。'));
      body.appendChild(buildFieldInputs(defs));
      if (matchedPo) {
        body.appendChild(el('div', 'banner ok',
          '关联采购单：品名=' + matchedPo.productName + ' | 配送中心=' + matchedPo.center +
          ' | 库内成本=' + matchedPo.cost + ' | 库内货号=' + matchedPo.sn + ' | 在库=' + matchedPo.stockQty));
      } else {
        body.appendChild(el('div', 'banner warn', '数据库中未匹配到对应采购单'));
      }
      var lbl = el('label', '');
      lbl.style.display = 'none';
      lbl.style.gap = '6px';
      lbl.style.alignItems = 'center';
      syncChk = document.createElement('input');
      syncChk.type = 'checkbox';
      syncChk.checked = !!matchedPo;
      lbl.appendChild(syncChk);
      lbl.appendChild(document.createTextNode('保存时同步回写「成本 / 货号」到数据库采购单（并刷新出库/商品/编辑页签）'));
      body.appendChild(lbl);
      syncChk._label = lbl;
    }, function (footer) {
      var left = el('div', 'toolbar');
      var btnEdit = el('button', 'btn primary', '✏️ 编辑');
      var btnSave = el('button', 'btn success', '💾 保存并同步');
      var btnCancel = el('button', 'btn', '取消编辑');
      btnSave.style.display = 'none';
      btnCancel.style.display = 'none';
      left.appendChild(btnEdit);
      left.appendChild(btnSave);
      left.appendChild(btnCancel);
      var btnClose = el('button', 'btn', '关闭');
      btnClose.addEventListener('click', closeModal);
      footer.appendChild(left);
      footer.appendChild(btnClose);

      btnEdit.addEventListener('click', function () {
        toggleFieldInputs(defs, true);
        btnEdit.style.display = 'none';
        btnSave.style.display = 'inline-flex';
        btnCancel.style.display = 'inline-flex';
        syncChk._label.style.display = 'inline-flex';
      });
      btnCancel.addEventListener('click', function () {
        revertFieldInputs(defs);
        toggleFieldInputs(defs, false);
        btnEdit.style.display = 'inline-flex';
        btnSave.style.display = 'none';
        btnCancel.style.display = 'none';
        syncChk._label.style.display = 'none';
      });
      btnSave.addEventListener('click', function () {
        var newPo = PomDb.cleanStr(fieldVal(defs, '__PO'));
        var newSku = PomDb.cleanStr(fieldVal(defs, '__SKU'));
        var newCost = fieldVal(defs, '__COST');
        var newSn = fieldVal(defs, '__SN');
        var keyChanged = newPo !== row.poNumber || newSku !== row.sku;

        row.poNumber = newPo;
        row.sku = newSku;
        if (state.reconPoCol) row.cells[state.reconPoCol] = newPo;
        if (state.reconSkuCol) row.cells[state.reconSkuCol] = newSku;
        defs.forEach(function (d) {
          if (d.key.indexOf('CELL_') === 0) {
            row.cells[d.key.slice(5)] = d.input.value;
          }
        });

        var targetPo = (newPo && newSku) ? PomDb.getPurchaseOrderByPoSku(newPo, newSku) : null;
        if (keyChanged && targetPo && !newCost && !newSn) {
          row.matchedCost = String(targetPo.cost);
          row.matchedSn = targetPo.sn;
          row.isMatched = true;
        } else {
          row.matchedCost = newCost;
          row.matchedSn = newSn;
          row.isMatched = !!(targetPo || newCost || newSn);
        }

        if (syncChk.checked && targetPo) {
          try {
            PomDb.updatePurchaseCostAndSnByPoSku(newPo, newSku, newCost, newSn);
          } catch (e) {
            alert('回写采购单失败：' + e.message);
            return;
          }
        }
        renderReconTable();
        closeModal();
        setStatus('对账记录已更新');
      });
    });
  }

  // 3 & 6. Outbound / Unmatched Preview & Edit
  function openOutboundPreviewModal(outboundId, unmatchedFocus, onAfterSave) {
    var row = PomDb.getOutboundById(outboundId);
    if (!row) { alert('未找到该出库记录'); return; }
    var linkedPo = PomDb.getPurchaseOrderByPoSku(row.poNumber, row.sku);
    var candidates = (!linkedPo || unmatchedFocus) ? PomDb.getCandidatePurchasesBySku(row.sku) : [];

    var defs = [
      { key: 'id', label: '记录 ID', value: row.id, editable: false },
      { key: 'matchStatus', label: '匹配状态', value: row.matchStatus, editable: false },
      { key: 'poNumber', label: '采购单号', value: row.poNumber, editable: true },
      { key: 'sku', label: '商品编号', value: row.sku, editable: true },
      { key: 'outboundQty', label: '出库数量', value: row.outboundQty, editable: true },
      { key: 'docDate', label: '单据日期', value: row.docDate, editable: true },
      { key: 'docNo', label: '单据号', value: row.docNo, editable: true },
      { key: 'orderNo', label: '订单号', value: row.orderNo, editable: true },
      { key: 'productName', label: '商品名称', value: row.productName, editable: true },
      { key: 'unitPrice', label: '单价', value: row.unitPrice, editable: true },
      { key: 'settleAmount', label: '结算金额', value: row.settleAmount, editable: true }
    ];

    var isEditing = false;
    var btnUseCand = null;
    var candSelected = null;

    openModal(unmatchedFocus ? '📋 未匹配出库预览与关联修复' : '📤 出库记录预览与编辑', function (body) {
      body.appendChild(el('div', 'banner', '当前为只读预览模式。点击「✏️ 编辑」可修改单号、商品编号或数量；保存后自动更新出库匹配状态、未匹配列表及商品库存。'));
      body.appendChild(buildFieldInputs(defs));

      if (linkedPo) {
        body.appendChild(el('div', 'banner ok',
          '关联采购单：品名=' + linkedPo.productName + ' | 配送中心=' + linkedPo.center +
          ' | 货号=' + linkedPo.sn + ' | 成本=' + linkedPo.cost +
          ' | 实收=' + linkedPo.receivedQty + ' | 在库库存=' + linkedPo.stockQty));
      } else {
        body.appendChild(el('div', 'banner warn', '当前无匹配采购单（属于「未匹配商品」）。修正采购单号或商品编号后将自动归入已匹配并重算库存。'));
      }

      if (candidates.length) {
        var hdr = el('div', 'toolbar');
        hdr.appendChild(el('strong', '', '同商品编号（' + row.sku + '）候选采购单（双击或选中填入）：'));
        hdr.appendChild(el('span', 'spacer'));
        btnUseCand = el('button', 'btn teal', '📥 填入选中采购单号');
        btnUseCand.disabled = true;
        hdr.appendChild(btnUseCand);
        body.appendChild(hdr);

        var wrap = el('div', 'table-wrap');
        wrap.style.maxHeight = '190px';
        var tbl = el('table', 'grid');
        wrap.appendChild(tbl);
        body.appendChild(wrap);

        renderGrid(tbl, [
          { key: 'poNumber', label: '采购单号', width: 130 },
          { key: 'productName', label: '商品名称', width: 180 },
          { key: 'center', label: '配送中心', width: 80 },
          { key: 'sn', label: '货号', width: 100 },
          { key: 'receivedQty', label: '实收', cls: 'num', width: 65 },
          { key: 'stockQty', label: '在库库存', cls: 'num', width: 75 }
        ], candidates, {
          onRowSelect: function (c) { candSelected = c; },
          onRowDblClick: function (c) {
            candSelected = c;
            if (!isEditing) enterEditFn();
            applyCand(c);
          }
        });
      }
    }, function (footer) {
      var left = el('div', 'toolbar');
      var btnEdit = el('button', 'btn primary', '✏️ 编辑');
      var btnSave = el('button', 'btn success', '💾 保存并更新关联数据');
      var btnCancel = el('button', 'btn', '取消编辑');
      btnSave.style.display = 'none';
      btnCancel.style.display = 'none';
      left.appendChild(btnEdit);
      left.appendChild(btnSave);
      left.appendChild(btnCancel);
      var btnClose = el('button', 'btn', '关闭');
      btnClose.addEventListener('click', closeModal);
      footer.appendChild(left);
      footer.appendChild(btnClose);

      window.enterEditFn = function () {
        isEditing = true;
        toggleFieldInputs(defs, true);
        btnEdit.style.display = 'none';
        btnSave.style.display = 'inline-flex';
        btnCancel.style.display = 'inline-flex';
        if (btnUseCand) btnUseCand.disabled = false;
      };
      window.applyCand = function (c) {
        if (!c) return;
        defs.forEach(function (d) {
          if (d.key === 'poNumber') d.input.value = c.poNumber;
          if (d.key === 'productName' && !d.input.value.trim()) d.input.value = c.productName;
        });
      };

      if (btnUseCand) {
        btnUseCand.addEventListener('click', function () {
          if (!candSelected) { alert('请先选中一条候选采购单'); return; }
          if (!isEditing) window.enterEditFn();
          window.applyCand(candSelected);
        });
      }
      btnEdit.addEventListener('click', window.enterEditFn);
      btnCancel.addEventListener('click', function () {
        isEditing = false;
        revertFieldInputs(defs);
        toggleFieldInputs(defs, false);
        btnEdit.style.display = 'inline-flex';
        btnSave.style.display = 'none';
        btnCancel.style.display = 'none';
        if (btnUseCand) btnUseCand.disabled = true;
      });
      btnSave.addEventListener('click', function () {
        var po = fieldVal(defs, 'poNumber');
        var sku = fieldVal(defs, 'sku');
        if (!po || !sku) { alert('采购单号和商品编号不能为空'); return; }
        try {
          PomDb.updateOutboundRecord(row.id, {
            poNumber: po,
            sku: sku,
            outboundQty: Math.abs(PomDb.cleanFloat(fieldVal(defs, 'outboundQty'))),
            docDate: fieldVal(defs, 'docDate'),
            docNo: fieldVal(defs, 'docNo'),
            orderNo: fieldVal(defs, 'orderNo'),
            productName: fieldVal(defs, 'productName'),
            unitPrice: PomDb.cleanFloat(fieldVal(defs, 'unitPrice')),
            settleAmount: PomDb.cleanFloat(fieldVal(defs, 'settleAmount'))
          });
          closeModal();
          if (onAfterSave) onAfterSave();
          setStatus('出库记录已更新并同步关联数据');
        } catch (e) {
          alert('保存失败：' + e.message);
        }
      });
    }, candidates.length > 0);
  }

  // 4. Purchase Order Preview/Edit + Linked Outbound Cascade
  function openPurchasePreviewModal(purchaseId, onAfterSave) {
    var row = PomDb.getPurchaseOrderById(purchaseId);
    if (!row) { alert('未找到该采购单记录'); return; }
    var linkedObs = PomDb.getOutboundByProduct(row.poNumber, row.sku);

    var defs = [
      { key: 'id', label: '记录 ID', value: row.id, editable: false },
      { key: 'stockQty', label: '当前在库库存', value: row.stockQty, editable: false },
      { key: 'poNumber', label: '采购单号', value: row.poNumber, editable: true },
      { key: 'sku', label: '商品编号', value: row.sku, editable: true },
      { key: 'productName', label: '商品名称', value: row.productName, editable: true },
      { key: 'center', label: '配送中心', value: row.center, editable: true },
      { key: 'receivedQty', label: '实收数量', value: row.receivedQty, editable: true },
      { key: 'purchasePrice', label: '采购价格', value: row.purchasePrice, editable: true },
      { key: 'cost', label: '成本', value: row.cost, editable: true },
      { key: 'sn', label: '货号', value: row.sn, editable: true },
      { key: 'orderTime', label: '订购时间', value: row.orderTime, editable: true },
      { key: 'inboundTime', label: '入库时间', value: row.inboundTime, editable: true }
    ];

    var cascadeChk = null;
    openModal('✏️ 采购单预览与编辑 - ' + row.poNumber, function (body) {
      body.appendChild(el('div', 'banner', '当前为只读预览模式。点击「✏️ 编辑」可修改字段；若修改采购单号或商品编号，可一键级联同步名下关联出库单。'));
      body.appendChild(buildFieldInputs(defs));

      if (linkedObs.length) {
        var lbl = el('label', '');
        lbl.style.display = 'none';
        lbl.style.gap = '6px';
        lbl.style.alignItems = 'center';
        cascadeChk = document.createElement('input');
        cascadeChk.type = 'checkbox';
        cascadeChk.checked = true;
        lbl.appendChild(cascadeChk);
        lbl.appendChild(document.createTextNode('若更改了采购单号或商品编号，同步更新名下 ' + linkedObs.length + ' 条关联出库记录'));
        body.appendChild(lbl);
        cascadeChk._label = lbl;
      }

      var relBar = el('div', 'toolbar');
      relBar.style.marginTop = '6px';
      relBar.style.marginBottom = '4px';
      var relTitle = el('span', '', '关联出入库明细（入库 ' + row.receivedQty + ' | 出库 ' + row.outboundTotal + ' | 在库 ' + row.stockQty + ' | 共 ' + linkedObs.length + ' 条出库，双击可预览/编辑）：');
      var relSpacer = el('span', 'spacer', '');
      var btnDelLinked = el('button', 'btn danger', '🗑️ 删除选中关联记录');
      relBar.appendChild(relTitle);
      relBar.appendChild(relSpacer);
      relBar.appendChild(btnDelLinked);
      body.appendChild(relBar);

      var wrap = el('div', 'table-wrap');
      wrap.style.maxHeight = '190px';
      var tbl = el('table', 'grid');
      wrap.appendChild(tbl);
      body.appendChild(wrap);

      function renderLinkedObs() {
        renderGrid(tbl, [
          { key: 'rowIndex', label: '#', cls: 'center', width: 42 },
          { key: 'outboundQty', label: '出库数量', cls: 'num', width: 75 },
          { key: 'docDate', label: '单据日期', width: 110 },
          { key: 'docNo', label: '单据号', width: 110 },
          { key: 'orderNo', label: '订单号', width: 140 },
          { key: 'productName', label: '商品名称', width: 180 }
        ], linkedObs, {
          hasCheckbox: true,
          emptyText: '暂无关联出库记录',
          onRowDblClick: function (ob) {
            openOutboundPreviewModal(ob.id, false, function () {
              if (onAfterSave) onAfterSave();
              openPurchasePreviewModal(purchaseId, onAfterSave);
            });
          }
        });
      }
      renderLinkedObs();

      btnDelLinked.addEventListener('click', function () {
        var ids = linkedObs.filter(function (x) { return x._checked; }).map(function (x) { return x.id; });
        if (!ids.length && tbl._selectedRow) ids.push(tbl._selectedRow.id);
        if (!ids.length) { alert('请先勾选或选中要删除的关联出库记录'); return; }
        if (!confirm('确定永久删除选中的 ' + ids.length + ' 条关联出库记录吗？删除后将自动重算当前采购单在库库存。')) return;
        PomDb.batchDeleteOutboundRecords(ids);
        var refreshed = PomDb.getPurchaseOrderById(purchaseId);
        linkedObs = refreshed ? PomDb.getOutboundByProduct(refreshed.poNumber, refreshed.sku) : [];
        if (refreshed) {
          var stDef = defs.find(function (d) { return d.key === 'stockQty'; });
          if (stDef && stDef._input) stDef._input.value = refreshed.stockQty;
          relTitle.textContent = '关联出入库明细（入库 ' + refreshed.receivedQty + ' | 出库 ' + refreshed.outboundTotal + ' | 在库 ' + refreshed.stockQty + ' | 共 ' + linkedObs.length + ' 条出库，双击可预览/编辑）：';
        }
        renderLinkedObs();
        if (onAfterSave) onAfterSave();
        setStatus('已删除 ' + ids.length + ' 条关联出库记录');
      });
    }, function (footer) {
      var left = el('div', 'toolbar');
      var btnEdit = el('button', 'btn primary', '✏️ 编辑');
      var btnSave = el('button', 'btn success', '💾 保存并同步关联数据');
      var btnCancel = el('button', 'btn', '取消编辑');
      var btnDelSelf = el('button', 'btn danger', '🗑️ 删除本采购单');
      btnSave.style.display = 'none';
      btnCancel.style.display = 'none';
      left.appendChild(btnEdit);
      left.appendChild(btnSave);
      left.appendChild(btnCancel);
      left.appendChild(btnDelSelf);
      var btnClose = el('button', 'btn', '关闭');
      btnClose.addEventListener('click', closeModal);
      footer.appendChild(left);
      footer.appendChild(btnClose);

      btnDelSelf.addEventListener('click', function () {
        if (!confirm('确定永久删除当前采购单（入库记录）「' + row.poNumber + ' / ' + row.sku + '」吗？（关联出库记录将自动转入未匹配列表）')) return;
        PomDb.batchDeletePurchaseOrders([row.id]);
        closeModal();
        if (onAfterSave) onAfterSave();
        setStatus('已删除采购单 ' + row.poNumber);
      });

      btnEdit.addEventListener('click', function () {
        toggleFieldInputs(defs, true);
        btnEdit.style.display = 'none';
        btnSave.style.display = 'inline-flex';
        btnCancel.style.display = 'inline-flex';
        if (cascadeChk && cascadeChk._label) cascadeChk._label.style.display = 'inline-flex';
      });
      btnCancel.addEventListener('click', function () {
        revertFieldInputs(defs);
        toggleFieldInputs(defs, false);
        btnEdit.style.display = 'inline-flex';
        btnSave.style.display = 'none';
        btnCancel.style.display = 'none';
        if (cascadeChk && cascadeChk._label) cascadeChk._label.style.display = 'none';
      });
      btnSave.addEventListener('click', function () {
        var po = fieldVal(defs, 'poNumber');
        var sku = fieldVal(defs, 'sku');
        if (!po || !sku) { alert('采购单号和商品编号不能为空'); return; }
        try {
          PomDb.updatePurchaseOrder(row.id, {
            poNumber: po,
            sku: sku,
            productName: fieldVal(defs, 'productName'),
            center: fieldVal(defs, 'center'),
            receivedQty: PomDb.cleanFloat(fieldVal(defs, 'receivedQty')),
            purchasePrice: PomDb.cleanFloat(fieldVal(defs, 'purchasePrice')),
            cost: PomDb.cleanFloat(fieldVal(defs, 'cost')),
            sn: fieldVal(defs, 'sn'),
            orderTime: fieldVal(defs, 'orderTime'),
            inboundTime: fieldVal(defs, 'inboundTime')
          }, !!(cascadeChk && cascadeChk.checked));
          closeModal();
          if (onAfterSave) onAfterSave();
          setStatus('采购单已更新并同步关联数据');
        } catch (e) {
          alert('保存失败：' + e.message);
        }
      });
    }, true);
  }

  // 5. Product Detail Preview & Edit
  function openProductDetailModal(summary) {
    var history = PomDb.getProductHistory(summary.sku);
    var latestPivot = PomDb.getProductInventoryByCenter(summary.sku, false);
    var latest = latestPivot.rows.find(function (r) { return r.sku === summary.sku; }) || summary;
    var selectedHistory = null;

    openModal('📦 商品预览与明细编辑 - ' + summary.sku, function (body) {
      var infoCard = el('div', 'card');
      var titleEl = el('div', '', '商品编号：' + latest.sku + ' | 品名：' + latest.productName + ' | 货号：' + latest.sn + ' | 总库存：' + latest.totalStock);
      titleEl.style.fontWeight = '700';
      infoCard.appendChild(titleEl);

      var centerText = latestPivot.centers.map(function (c) {
        return c + ': ' + (latest.centerStocks[c] || 0);
      }).join(' | ');
      infoCard.appendChild(el('div', 'muted', '各配送中心库存：' + (centerText || '无')));

      var metaEditBar = el('div', 'toolbar');
      metaEditBar.style.marginTop = '8px';
      metaEditBar.style.display = 'none';
      metaEditBar.appendChild(el('span', '', '品名：'));
      var nameInp = document.createElement('input');
      nameInp.type = 'text';
      nameInp.value = latest.productName || '';
      nameInp.style.width = '200px';
      metaEditBar.appendChild(nameInp);
      metaEditBar.appendChild(el('span', '', '货号：'));
      var snInp = document.createElement('input');
      snInp.type = 'text';
      snInp.value = latest.sn || '';
      snInp.style.width = '140px';
      metaEditBar.appendChild(snInp);
      var btnSaveMeta = el('button', 'btn success', '💾 保存品名/货号');
      var btnCancelMeta = el('button', 'btn', '取消');
      metaEditBar.appendChild(btnSaveMeta);
      metaEditBar.appendChild(btnCancelMeta);
      infoCard.appendChild(metaEditBar);
      body.appendChild(infoCard);

      body.appendChild(el('div', 'muted', '双击任意采购/出库明细行或选中后点击「✏️ 编辑选中明细」，保存后实时重算库存：'));

      var wrap = el('div', 'table-wrap');
      wrap.style.maxHeight = '320px';
      var tbl = el('table', 'grid');
      wrap.appendChild(tbl);
      body.appendChild(wrap);

      renderGrid(tbl, [
        { key: 'rowIndex', label: '#', cls: 'center', width: 42 },
        { key: 'recordType', label: '类型', cls: 'center', width: 55 },
        { key: 'time', label: '时间', width: 130 },
        { key: 'poNumber', label: '采购单号', width: 130 },
        { key: 'orderNo', label: '订单号', width: 130 },
        { key: 'sn', label: '货号', width: 100 },
        { key: 'cost', label: '成本', cls: 'num', width: 70 },
        { key: 'purchasePrice', label: '采购价', cls: 'num', width: 70 },
        { key: 'qty', label: '数量', cls: 'num', width: 65 },
        { key: 'center', label: '配送中心', width: 80 }
      ], history, {
        rowClass: function (r) { return r.recordType === '采购' ? 'po-row' : 'ob-row'; },
        onRowSelect: function (r) { selectedHistory = r; },
        onRowDblClick: function (r) { editDetail(r); }
      });

      function editDetail(r) {
        if (!r) { alert('请先选中一条明细'); return; }
        if (r.recordType === '采购') {
          openPurchasePreviewModal(r.recordId, function () { openProductDetailModal(summary); });
        } else {
          openOutboundPreviewModal(r.recordId, false, function () { openProductDetailModal(summary); });
        }
      }

      btnSaveMeta.addEventListener('click', function () {
        PomDb.batchUpdateProductMeta(summary.sku, nameInp.value, snInp.value);
        openProductDetailModal(summary);
      });
      btnCancelMeta.addEventListener('click', function () { metaEditBar.style.display = 'none'; });

      body._openMetaEdit = function () { metaEditBar.style.display = 'flex'; };
      body._editSelected = function () { editDetail(selectedHistory); };
    }, function (footer) {
      var left = el('div', 'toolbar');
      var btnMeta = el('button', 'btn primary', '✏️ 编辑品名/货号');
      var btnDet = el('button', 'btn teal', '✏️ 编辑选中明细');
      left.appendChild(btnMeta);
      left.appendChild(btnDet);
      var btnClose = el('button', 'btn', '关闭');
      btnClose.addEventListener('click', closeModal);
      footer.appendChild(left);
      footer.appendChild(btnClose);

      btnMeta.addEventListener('click', function () { $('modalBody')._openMetaEdit(); });
      btnDet.addEventListener('click', function () { $('modalBody')._editSelected(); });
    }, true);
  }

  // ---------- Column Mapping & Diff Modals ----------
  function openColumnMappingModal(title, fields, availableCols, onConfirm) {
    var controls = {};
    openModal(title, function (body) {
      fields.forEach(function (f) {
        var row = el('div', 'toolbar');
        row.style.marginBottom = '6px';
        var lbl = el('span', '', (f.required ? '🔴 ' : '⚪ ') + f.targetName + '：');
        lbl.style.width = '120px';
        row.appendChild(lbl);

        var sel = document.createElement('select');
        sel.style.flex = '1';
        var optEmpty = document.createElement('option');
        optEmpty.value = '';
        optEmpty.textContent = '-- 不选择 --';
        sel.appendChild(optEmpty);
        availableCols.forEach(function (c) {
          var opt = document.createElement('option');
          opt.value = c;
          opt.textContent = c;
          if (f.selected === c) opt.selected = true;
          sel.appendChild(opt);
        });
        row.appendChild(sel);

        var defChk = null;
        if (f.allowDefaultOne) {
          var lblDef = el('label', '');
          lblDef.style.display = 'inline-flex';
          lblDef.style.gap = '4px';
          lblDef.style.alignItems = 'center';
          defChk = document.createElement('input');
          defChk.type = 'checkbox';
          defChk.addEventListener('change', function () { sel.disabled = defChk.checked; });
          lblDef.appendChild(defChk);
          lblDef.appendChild(document.createTextNode('默认填1'));
          row.appendChild(lblDef);
        }
        controls[f.targetName] = { sel: sel, defChk: defChk, required: f.required };
        body.appendChild(row);
      });
    }, function (footer) {
      var btnOk = el('button', 'btn primary', '确认映射');
      var btnCancel = el('button', 'btn', '取消');
      btnCancel.addEventListener('click', closeModal);
      footer.appendChild(btnOk);
      footer.appendChild(btnCancel);

      btnOk.addEventListener('click', function () {
        var map = {};
        var missing = [];
        Object.keys(controls).forEach(function (k) {
          var c = controls[k];
          if (c.defChk && c.defChk.checked) map[k] = 'default:1';
          else if (c.sel.value) map[k] = c.sel.value;
          else if (c.required) missing.push(k);
        });
        if (missing.length) {
          alert('以下必填字段未选择对应列：' + missing.join('、'));
          return;
        }
        closeModal();
        onConfirm(map);
      });
    });
  }

  function openPurchaseDiffModal(diffs) {
    openModal('⚠️ 导入差异核对', function (body) {
      body.appendChild(el('div', 'banner warn', '以下字段与数据库已有值存在差异，可直接修改「新值」后点击提交：'));
      var wrap = el('div', 'table-wrap');
      wrap.style.maxHeight = '360px';
      var tbl = el('table', 'grid');
      var thead = document.createElement('thead');
      var trh = document.createElement('tr');
      ['采购单号', '商品编号', '字段', '原值', '新值（可编辑）'].forEach(function (h) { trh.appendChild(el('th', '', h)); });
      thead.appendChild(trh);
      tbl.appendChild(thead);
      var tbody = document.createElement('tbody');
      diffs.forEach(function (d) {
        var tr = document.createElement('tr');
        tr.appendChild(el('td', '', d.poNumber));
        tr.appendChild(el('td', '', d.sku));
        tr.appendChild(el('td', '', d.fieldName));
        tr.appendChild(el('td', '', d.oldValue));
        var tdNew = el('td');
        var inp = document.createElement('input');
        inp.type = 'text';
        inp.value = d.newValue;
        inp.style.width = '100%';
        inp.addEventListener('input', function () { d.newValue = inp.value; });
        tdNew.appendChild(inp);
        tr.appendChild(tdNew);
        tbody.appendChild(tr);
      });
      tbl.appendChild(tbody);
      wrap.appendChild(tbl);
      body.appendChild(wrap);
    }, function (footer) {
      var btnSubmit = el('button', 'btn primary', '✅ 以导入数据为准，提交更新');
      var btnClose = el('button', 'btn', '关闭');
      btnClose.addEventListener('click', closeModal);
      footer.appendChild(btnSubmit);
      footer.appendChild(btnClose);
      btnSubmit.addEventListener('click', function () {
        var cnt = 0;
        diffs.forEach(function (d) {
          if (String(d.oldValue).trim() === String(d.newValue).trim()) return;
          PomDb.updatePurchaseField(d.id, d.fieldName, d.newValue);
          cnt++;
        });
        closeModal();
        alert('✅ 已更新 ' + cnt + ' 个字段');
      });
    }, true);
  }

  // ---------- Create Outbound Modal ----------
  function openCreateOutboundModal() {
    var draftItems = [];
    var currentMatches = [];

    openModal('📝 创建出库单', function (body) {
      var searchRow = el('div', 'toolbar');
      var searchInp = document.createElement('input');
      searchInp.type = 'text';
      searchInp.placeholder = '输入商品编号 / 货号 / 名称 / 采购单号';
      searchInp.style.width = '260px';
      var btnSearch = el('button', 'btn primary', '查询匹配');
      var excelInp = document.createElement('input');
      excelInp.type = 'file';
      excelInp.accept = '.xlsx,.xls';
      excelInp.style.display = 'none';
      var btnImport = el('button', 'btn orange', '📥 导入 Excel 建单');
      searchRow.appendChild(searchInp);
      searchRow.appendChild(btnSearch);
      searchRow.appendChild(el('span', 'spacer'));
      searchRow.appendChild(excelInp);
      searchRow.appendChild(btnImport);
      body.appendChild(searchRow);

      var addCard = el('div', 'card');
      var matchSel = document.createElement('select');
      matchSel.style.width = '100%';
      matchSel.style.marginBottom = '8px';
      addCard.appendChild(matchSel);

      var addBar = el('div', 'toolbar');
      var qtyInp = document.createElement('input'); qtyInp.type = 'number'; qtyInp.value = '1'; qtyInp.style.width = '75px';
      var ordInp = document.createElement('input'); ordInp.type = 'text'; ordInp.placeholder = '订单号'; ordInp.style.width = '130px';
      var docInp = document.createElement('input'); docInp.type = 'text'; docInp.placeholder = '单据号'; docInp.style.width = '110px';
      var dateInp = document.createElement('input'); dateInp.type = 'text'; dateInp.value = new Date().toISOString().slice(0, 10); dateInp.style.width = '105px';
      var btnAdd = el('button', 'btn teal', '➕ 添加到列表');
      addBar.appendChild(el('span', '', '数量:')); addBar.appendChild(qtyInp);
      addBar.appendChild(ordInp); addBar.appendChild(docInp); addBar.appendChild(dateInp);
      addBar.appendChild(btnAdd);
      addCard.appendChild(addBar);
      body.appendChild(addCard);

      var wrap = el('div', 'table-wrap');
      wrap.style.maxHeight = '260px';
      var listTbl = el('table', 'grid');
      wrap.appendChild(listTbl);
      body.appendChild(wrap);

      function renderDrafts() {
        draftItems.forEach(function (it, i) { it.index = i + 1; });
        renderGrid(listTbl, [
          { key: 'index', label: '#', cls: 'center', width: 42 },
          { key: 'poNumber', label: '采购单号', width: 120 },
          { key: 'sku', label: '商品编号', width: 105 },
          { key: 'productName', label: '商品名称', width: 170 },
          { key: 'center', label: '配送中心', width: 80 },
          { key: 'stockQty', label: '在库库存', cls: 'num', width: 70 },
          { key: 'outboundQty', label: '出库数量', cls: 'num', width: 70 },
          { key: 'orderNo', label: '订单号', width: 120 }
        ], draftItems, { emptyText: '请先搜索添加或导入出库单 Excel' });
      }
      renderDrafts();

      btnSearch.addEventListener('click', function () {
        currentMatches = PomDb.searchPurchaseOrdersForOutbound(searchInp.value);
        matchSel.innerHTML = '';
        currentMatches.forEach(function (m, i) {
          var opt = document.createElement('option');
          opt.value = String(i);
          opt.textContent = m.poNumber + ' | ' + m.sku + ' | ' + m.productName + ' | ' + m.center + ' | 库存:' + m.stockQty;
          matchSel.appendChild(opt);
        });
        if (!currentMatches.length) alert('未找到匹配的采购单');
      });

      btnAdd.addEventListener('click', function () {
        var idx = Number(matchSel.value);
        if (!currentMatches.length || isNaN(idx) || !currentMatches[idx]) { alert('请先查询并选择采购单'); return; }
        var po = currentMatches[idx];
        draftItems.push({
          poNumber: po.poNumber,
          sku: po.sku,
          productName: po.productName,
          sn: po.sn,
          center: po.center,
          stockQty: po.stockQty,
          outboundQty: Math.abs(PomDb.cleanFloat(qtyInp.value, 1)) || 1,
          orderNo: ordInp.value.trim(),
          docNo: docInp.value.trim(),
          docDate: dateInp.value.trim()
        });
        renderDrafts();
      });

      btnImport.addEventListener('click', function () { excelInp.click(); });
      excelInp.addEventListener('change', function () {
        var file = excelInp.files[0];
        if (!file) return;
        var reader = new FileReader();
        reader.onload = function (ev) {
          try {
            var table = PomExcel.readExcelArrayBuffer(ev.target.result);
            var aliases = {
              '采购单号': ['采购单号', '订单号'],
              '商品编号': ['商品编号', '商品编码', 'SKU'],
              '出库数量': ['出库数量', '销售数量', '采购数量', '实收数量'],
              '单据日期': ['单据日期'],
              '单据号': ['单据号'],
              '订单号': ['订单号'],
              '商品名称': ['商品名称', '品名']
            };
            var reqSet = { '采购单号': true, '商品编号': true, '出库数量': true };
            var fields = Object.keys(aliases).map(function (t) {
              var found = null;
              aliases[t].forEach(function (a) {
                if (!found) found = table.columns.find(function (c) { return String(c).trim() === a; }) || null;
              });
              return { targetName: t, required: !!reqSet[t], allowDefaultOne: t === '出库数量', selected: found };
            });
            var needPrompt = fields.some(function (f) { return !f.selected; });

            function processWithMap(colMap) {
              var added = 0, skipped = 0;
              var diffs = [];
              table.rows.forEach(function (r) {
                function g(k) { return colMap[k] && colMap[k] !== 'default:1' ? PomDb.cleanStr(r[colMap[k]]) : ''; }
                var po = g('采购单号');
                var sku = g('商品编号');
                if (!po || !sku) { skipped++; return; }
                var qty = colMap['出库数量'] === 'default:1' ? 1 : Math.abs(PomDb.cleanFloat(g('出库数量'), 0));
                var orderNo = g('订单号');
                var existing = PomDb.findExistingOutboundForDupCheck(po, orderNo, sku);
                if (existing) {
                  if (Math.abs(existing.outboundQty - qty) < 0.001) { skipped++; return; }
                  diffs.push({ existingId: existing.id, poNumber: po, sku: sku, orderNo: orderNo, oldQty: existing.outboundQty, newQty: qty });
                  return;
                }
                var poMatch = PomDb.getPurchaseOrderByPoSku(po, sku);
                draftItems.push({
                  poNumber: po,
                  sku: sku,
                  productName: (poMatch && poMatch.productName) || g('商品名称'),
                  sn: poMatch ? poMatch.sn : '',
                  center: poMatch ? poMatch.center : '',
                  stockQty: poMatch ? poMatch.stockQty : 0,
                  outboundQty: qty,
                  orderNo: orderNo,
                  docNo: g('单据号'),
                  docDate: g('单据日期')
                });
                added++;
              });
              renderDrafts();
              if (diffs.length) {
                if (confirm('已添加 ' + added + ' 项（跳过 ' + skipped + ' 项），发现 ' + diffs.length + ' 条出库数量存在差异，是否立即按 Excel 新数量更新数据库？')) {
                  diffs.forEach(function (d) { PomDb.updateOutboundQty(d.existingId, d.newQty); });
                }
              } else {
                alert('✅ 已添加 ' + added + ' 项到待生成列表，跳过 ' + skipped + ' 项。');
              }
            }

            if (needPrompt) {
              // Keep open inside same flow by temporarily closing or using simple inline select? Use prompt via second modal then reopen not ideal; let's auto-map if all required found or alert!
              var missingReq = fields.filter(function (f) { return f.required && !f.selected; });
              if (missingReq.length) {
                alert('Excel 缺少必填列：' + missingReq.map(function (x) { return x.targetName; }).join('、') + '（请确保表头包含采购单号、商品编号/编码、出库/销售数量）');
                return;
              }
            }
            var autoMap = {};
            fields.forEach(function (f) { if (f.selected) autoMap[f.targetName] = f.selected; });
            processWithMap(autoMap);
          } catch (ex) {
            alert('读取出库 Excel 失败：' + ex.message);
          }
        };
        reader.readAsArrayBuffer(file);
        excelInp.value = '';
      });

      body._getDrafts = function () { return draftItems; };
    }, function (footer) {
      var btnGen = el('button', 'btn success', '📄 生成出库单写入数据库');
      var btnClose = el('button', 'btn', '关闭');
      btnClose.addEventListener('click', closeModal);
      footer.appendChild(btnGen);
      footer.appendChild(btnClose);
      btnGen.addEventListener('click', function () {
        var list = $('modalBody')._getDrafts();
        if (!list.length) { alert('待生成列表为空'); return; }
        var cnt = PomDb.batchCreateOutboundRecords(list);
        closeModal();
        alert('✅ 已生成 ' + cnt + ' 条出库记录，关联库存已更新！');
      });
    }, true);
  }

  // ---------- GitHub Cloud Config Modal ----------
  function openCloudConfigModal(onSaved) {
    var cfg = PomCloud.loadConfig();
    var repoInp, branchInp, folderInp, tokenInp, apiInp, statusText;
    openModal('⚙️ GitHub 私有仓库云端设置', function (body) {
      body.appendChild(el('div', 'banner',
        '1. 建议在 GitHub 新建一个专门的「Private 私有仓库」用于存放数据库备份（可与 Windows 桌面端共用同一仓库）。\n' +
        '2. Token 仅保存在您当前设备浏览器的 localStorage，不会上传至任何第三方。\n' +
        '3. 请勿在公共电脑保存 Token；建议使用 Fine-grained PAT 仅授权目标备份仓库 Contents 读写权限。'));

      var grid = el('div', 'field-grid');
      function addField(label, val, isPwd) {
        var item = el('div', 'field-item');
        item.appendChild(el('label', '', label));
        var inp = document.createElement('input');
        inp.type = isPwd ? 'password' : 'text';
        inp.value = val || '';
        item.appendChild(inp);
        grid.appendChild(item);
        return inp;
      }
      repoInp = addField('仓库（用户名/仓库名）', cfg.repo);
      branchInp = addField('分支名称', cfg.branch || 'main');
      folderInp = addField('备份目录', cfg.folder || 'db_backups');
      tokenInp = addField('GitHub Token (PAT)', cfg.token, true);
      apiInp = addField('API 地址', cfg.apiBase || 'https://api.github.com');
      body.appendChild(grid);

      var showLbl = el('label', '');
      showLbl.style.display = 'inline-flex';
      showLbl.style.gap = '6px';
      showLbl.style.alignItems = 'center';
      var showChk = document.createElement('input');
      showChk.type = 'checkbox';
      showChk.addEventListener('change', function () { tokenInp.type = showChk.checked ? 'text' : 'password'; });
      showLbl.appendChild(showChk);
      showLbl.appendChild(document.createTextNode('显示 Token 明文'));
      body.appendChild(showLbl);

      statusText = el('div', 'muted', '');
      body.appendChild(statusText);
    }, function (footer) {
      var left = el('div', 'toolbar');
      var btnTest = el('button', 'btn teal', '🔌 测试连接');
      var btnSave = el('button', 'btn primary', '💾 保存设置');
      left.appendChild(btnTest);
      left.appendChild(btnSave);
      var btnClose = el('button', 'btn', '关闭');
      btnClose.addEventListener('click', closeModal);
      footer.appendChild(left);
      footer.appendChild(btnClose);

      function collect() {
        return {
          repo: repoInp.value.trim(),
          branch: branchInp.value.trim() || 'main',
          folder: folderInp.value.trim() || 'db_backups',
          token: tokenInp.value.trim(),
          apiBase: apiInp.value.trim() || 'https://api.github.com'
        };
      }

      btnTest.addEventListener('click', function () {
        btnTest.disabled = true;
        statusText.textContent = '正在连接 GitHub...';
        PomCloud.testConnection(collect()).then(function (msg) {
          statusText.textContent = '连接成功';
          alert(msg);
        }).catch(function (err) {
          statusText.textContent = '连接失败';
          alert('连接失败：' + err.message);
        }).finally(function () {
          btnTest.disabled = false;
        });
      });

      btnSave.addEventListener('click', function () {
        PomCloud.saveConfig(collect());
        state.currentCloudFolder = null;
        state.cloudAutoLoaded = false;
        updateCloudStatusUI();
        closeModal();
        setStatus('GitHub 云端设置已保存');
        if (onSaved) onSaved();
      });
    });
  }

  // ---------- Tab Renderers ----------
  function renderImportTable() {
    renderGrid($('importTable'), [
      { key: 'rowIndex', label: '#', cls: 'center', width: 42 },
      { key: 'poNumber', label: '采购单号', width: 130 },
      { key: 'sku', label: '商品编号', width: 110 },
      { key: 'productName', label: '商品名称', width: 220 },
      { key: 'center', label: '配送中心', width: 85 },
      { key: 'receivedQty', label: '实收数量', cls: 'num', width: 75 },
      { key: 'purchasePrice', label: '采购价格', cls: 'num', width: 80 },
      { key: 'cost', label: '成本', cls: 'num', width: 80 },
      { key: 'orderTime', label: '订购时间', width: 130 },
      { key: 'inboundTime', label: '入库时间', width: 130 },
      { key: 'sn', label: '货号', width: 105 }
    ], state.importRows, {
      disableSort: true,
      emptyText: '请选择采购单 Excel 文件预览',
      onRowDblClick: openImportRowPreviewModal,
      onHeaderDblClick: function (col) {
        if (!state.importRawTable || col.key === 'rowIndex') return;
        var mapName = col.label;
        openColumnMappingModal('重设列映射：' + mapName, [
          { targetName: mapName, required: true, selected: state.importColMap[mapName] }
        ], state.importRawTable.columns, function (res) {
          state.importColMap[mapName] = res[mapName];
          rebuildImportRows();
        });
      }
    });
  }

  function rebuildImportRows() {
    state.importRows = PomExcel.buildPurchasePreviewRows(state.importRawTable, state.importColMap);
    var mapStr = Object.keys(state.importColMap).filter(function (k) { return state.importColMap[k]; })
      .map(function (k) { return k + '→' + state.importColMap[k]; }).join(' | ');
    $('importMapInfo').textContent = '识别 ' + state.importRows.length + ' 行（双击行预览编辑，双击表头改列映射） | ' + mapStr;
    renderImportTable();
  }

  function renderReconTable() {
    var cols = [{ key: 'rowIndex', label: '#', cls: 'center', width: 42 }];
    state.reconBaseCols.forEach(function (c) {
      if (c === '成本' || c === '货号') return;
      cols.push({
        key: 'cell_' + c,
        label: c,
        width: 115,
        getVal: function (r) { return r.cells[c] || ''; }
      });
    });
    cols.push({ key: 'matchedCost', label: '成本', cls: 'num', width: 80 });
    cols.push({ key: 'matchedSn', label: '货号', width: 110 });

    renderGrid($('reconTable'), cols, state.reconRows, {
      hasCheckbox: true,
      emptyText: '请先上传对账单据 Excel',
      onRowDblClick: openReconRowPreviewModal
    });

    var matched = state.reconRows.filter(function (r) { return r.isMatched; }).length;
    var unmatched = state.reconRows.length - matched;
    $('reconCountLabel').textContent = '总计 ' + state.reconRows.length + ' 行 | ✅ 匹配 ' + matched + ' 条 | ❌ 未匹配 ' + unmatched + ' 条';
  }

  function refreshOutboundTab() {
    var kw = $('outboundSearchBox').value;
    state.outboundRows = PomDb.getAllOutboundRecords(kw);
    var sum = state.outboundRows.reduce(function (acc, r) { return acc + r.outboundQty; }, 0);
    $('outboundInfoLabel').textContent = '出库记录 ' + state.outboundRows.length + ' 条 | 出库总量 ' + sum;
    renderGrid($('outboundTable'), [
      { key: 'rowIndex', label: '#', cls: 'center', width: 42 },
      { key: 'poNumber', label: '采购单号', width: 130 },
      { key: 'sku', label: '商品编号', width: 105 },
      { key: 'productName', label: '商品名称', width: 200 },
      { key: 'outboundQty', label: '出库数量', cls: 'num', width: 75 },
      { key: 'docDate', label: '单据日期', width: 110 },
      { key: 'docNo', label: '单据号', width: 105 },
      { key: 'orderNo', label: '订单号', width: 135 },
      { key: 'sn', label: '货号', width: 100 },
      { key: 'cost', label: '成本', cls: 'num', width: 70 },
      { key: 'purchasePrice', label: '采购价格', cls: 'num', width: 75 },
      { key: 'center', label: '配送中心', width: 80 },
      { key: 'matchStatus', label: '匹配', cls: 'center', width: 65 }
    ], state.outboundRows, {
      hasCheckbox: true,
      onRowDblClick: function (r) { openOutboundPreviewModal(r.id, false); }
    });
  }

  function refreshEditTab() {
    state.editRows = PomDb.getAllPurchasesWithStock(
      $('editFilterPo').value,
      $('editFilterSku').value,
      $('editFilterSn').value,
      $('editFilterOrderNo').value
    );
    $('editCountLabel').textContent = '共 ' + state.editRows.length + ' 条采购单记录';
    renderGrid($('editTable'), [
      { key: 'rowIndex', label: '#', cls: 'center', width: 42 },
      { key: 'poNumber', label: '采购单号', width: 130 },
      { key: 'sku', label: '商品编号', width: 105 },
      { key: 'productName', label: '商品名称', width: 200 },
      { key: 'center', label: '配送中心', width: 80 },
      { key: 'receivedQty', label: '实收', cls: 'num', width: 65 },
      { key: 'outboundTotal', label: '出库总量', cls: 'num', width: 75 },
      {
        key: 'stockQty', label: '在库库存', cls: 'num', width: 75,
        cellClass: function (v) { return Number(v) < -0.0001 ? 'neg' : ''; }
      },
      { key: 'purchasePrice', label: '采购价格', cls: 'num', width: 75 },
      { key: 'cost', label: '成本', cls: 'num', width: 70 },
      { key: 'sn', label: '货号', width: 100 },
      { key: 'orderTime', label: '订购时间', width: 125 },
      { key: 'inboundTime', label: '入库时间', width: 125 }
    ], state.editRows, {
      hasCheckbox: true,
      onRowDblClick: function (r) { openPurchasePreviewModal(r.id); }
    });
  }

  function refreshProductTab() {
    var res = PomDb.getProductInventoryByCenter($('productSearchBox').value, $('productNegOnly').checked);
    state.productCenters = res.centers;
    state.productRows = res.rows;
    var negCnt = res.rows.filter(function (r) { return r.totalStock < -0.0001; }).length;
    $('productCountLabel').textContent = negCnt > 0 ? ('共 ' + res.rows.length + ' 个商品（负库存 ' + negCnt + ' 个）') : ('共 ' + res.rows.length + ' 个商品');

    var cols = [
      { key: 'rowIndex', label: '#', cls: 'center', width: 42 },
      { key: 'sku', label: '商品编号', width: 115 },
      { key: 'productName', label: '商品名称', width: 220 },
      { key: 'sn', label: '货号', width: 115 }
    ];
    res.centers.forEach(function (c) {
      cols.push({
        key: 'c_' + c,
        label: c,
        cls: 'num',
        width: 80,
        getVal: function (r) { return r.centerStocks[c] || 0; },
        cellClass: function (v) { return Number(v) < -0.0001 ? 'neg' : ''; }
      });
    });
    cols.push({
      key: 'totalStock', label: '合计', cls: 'num', width: 85,
      cellClass: function (v) { return Number(v) < -0.0001 ? 'neg' : ''; }
    });

    renderGrid($('productTable'), cols, state.productRows, {
      onRowDblClick: openProductDetailModal
    });
  }

  function refreshUnmatchedTab() {
    state.unmatchedRows = PomDb.getUnmatchedOutboundRecords($('unmatchedSearchBox').value);
    $('unmatchedCountLabel').textContent = '共 ' + state.unmatchedRows.length + ' 条未匹配商品';
    renderGrid($('unmatchedTable'), [
      { key: 'rowIndex', label: '#', cls: 'center', width: 42 },
      { key: 'poNumber', label: '采购单号', width: 130 },
      { key: 'sku', label: '商品编号', width: 105 },
      { key: 'productName', label: '商品名称', width: 200 },
      { key: 'outboundQty', label: '数量', cls: 'num', width: 70 },
      { key: 'docDate', label: '单据日期', width: 110 },
      { key: 'docNo', label: '单据号', width: 105 },
      { key: 'orderNo', label: '订单号', width: 135 },
      { key: 'reason', label: '原因', width: 110 }
    ], state.unmatchedRows, {
      hasCheckbox: true,
      onRowDblClick: function (r) { openOutboundPreviewModal(r.id, true); }
    });
  }

  function updateDateFilterOptions(selectEl, dates) {
    var prev = selectEl.value;
    selectEl.innerHTML = '';
    var optAll = document.createElement('option');
    optAll.value = '';
    optAll.textContent = '全部日期 (' + dates.length + ' 天)';
    selectEl.appendChild(optAll);
    dates.forEach(function (d) {
      var opt = document.createElement('option');
      opt.value = d;
      opt.textContent = d;
      if (d === prev) opt.selected = true;
      selectEl.appendChild(opt);
    });
  }

  function refreshLocalBackupTable() {
    PomDb.listLocalBackups().then(function (list) {
      var dateSet = {};
      list.forEach(function (it) {
        var dk = String(it.displayTime || '').slice(0, 10);
        if (/^\d{4}-\d{2}-\d{2}$/.test(dk)) dateSet[dk] = true;
      });
      var dates = Object.keys(dateSet).sort().reverse();
      var filterEl = $('bakLocalDateFilter');
      if (filterEl) updateDateFilterOptions(filterEl, dates);
      var selectedDate = filterEl ? filterEl.value : '';
      var filtered = selectedDate
        ? list.filter(function (it) { return String(it.displayTime || '').indexOf(selectedDate) === 0; })
        : list;

      state.localBackups = filtered;
      $('bakLocalCountLabel').textContent = filtered.length + ' 个浏览器快照（双击可直接恢复）';
      renderGrid($('bakLocalTable'), [
        { key: 'index', label: '#', cls: 'center', width: 36 },
        { key: 'displayTime', label: '时间', width: 140 },
        { key: 'name', label: '快照名', width: 200 },
        { key: 'poCount', label: '采购单', cls: 'num', width: 65 },
        { key: 'sizeDisplay', label: '大小', cls: 'num', width: 75 }
      ], filtered, {
        emptyText: '暂无浏览器快照',
        isSelected: function (r) { return r.id === state.selectedLocalBakId; },
        onRowSelect: function (r) { state.selectedLocalBakId = r.id; },
        onRowDblClick: restoreLocalSnapItem
      });
    });
  }

  function renderCloudBackupTable() {
    var filterEl = $('bakCloudDateFilter');
    var selectedDate = filterEl ? filterEl.value : '';
    var filtered = (state.cloudAllEntries || []).filter(function (it) {
      if (it.isDir) return true;
      if (!selectedDate) return true;
      return it.dateKey === selectedDate;
    });
    state.cloudBackups = filtered;

    renderGrid($('bakCloudTable'), [
      { key: 'index', label: '#', cls: 'center', width: 36 },
      { key: 'displayTime', label: '备份日期与时间', width: 145 },
      { key: 'name', label: '文件名 / 子目录', width: 210 },
      { key: 'sizeDisplay', label: '大小', cls: 'num', width: 75 }
    ], filtered, {
      emptyText: '该目录下暂无匹配日期的备份，可切换目录或点击「读取备份目录」',
      isSelected: function (r) { return r.name === state.selectedCloudBakName; },
      onRowSelect: function (r) { state.selectedCloudBakName = r.name; },
      onRowDblClick: function (item) {
        if (!item) return;
        if (item.isDir) loadCloudList(item.remoteId);
        else restoreCloudBackupItem(item);
      }
    });
  }

  function restoreLocalSnapItem(item) {
    if (!item) { alert('请先选择一个浏览器快照'); return; }
    var cur = PomDb.getDbSummary();
    if (!confirm('确认恢复本地快照「' + item.name + '」？\n含采购单 ' + item.poCount + ' 条，出库 ' + item.obCount + ' 条。\n当前库（采购单 ' + cur.poCount + ' 条）将先自动另存一份安全备份。')) return;
    PomDb.replaceDatabaseFromBytes(item.bytes).then(function (res) {
      refreshAllTabs();
      alert('✅ 已恢复快照！当前：采购单 ' + res.poCount + ' 条，出库 ' + res.obCount + ' 条');
    }).catch(function (e) { alert('恢复失败：' + e.message); });
  }

  function loadCloudList(folderOverride) {
    var cfg = PomCloud.loadConfig();
    if (!PomCloud.isConfigured(cfg)) {
      openCloudConfigModal(function () { loadCloudList(); });
      return;
    }
    var box = $('bakCloudFolderBox');
    var targetFolder;
    if (folderOverride !== undefined && folderOverride !== null) {
      targetFolder = String(folderOverride).replace(/^\/+|\/+$/g, '');
      if (box) box.value = targetFolder;
    } else if (box && state.currentCloudFolder !== null) {
      targetFolder = box.value.trim().replace(/^\/+|\/+$/g, '');
    } else {
      targetFolder = String(cfg.folder || 'db_backups').replace(/^\/+|\/+$/g, '');
      if (box) box.value = targetFolder;
    }
    state.currentCloudFolder = targetFolder;
    state.cloudAutoLoaded = true;

    $('bakCloudStatusText').textContent = '正在读取远端目录「/' + targetFolder + '」...';
    $('btnCloudRefresh').disabled = true;
    PomCloud.listDirectory(cfg, targetFolder).then(function (res) {
      state.cloudAllEntries = res.entries;
      var dateSet = {};
      res.entries.forEach(function (it) {
        if (!it.isDir && it.dateKey) dateSet[it.dateKey] = true;
      });
      var dates = Object.keys(dateSet).sort().reverse();
      var filterEl = $('bakCloudDateFilter');
      if (filterEl) updateDateFilterOptions(filterEl, dates);

      var firstFile = res.entries.find(function (x) { return !x.isDir; });
      state.selectedCloudBakName = firstFile ? firstFile.name : null;
      renderCloudBackupTable();

      var fileCnt = res.entries.filter(function (x) { return !x.isDir; }).length;
      var dirCnt = res.entries.length - fileCnt;
      $('bakCloudStatusText').textContent = res.entries.length
        ? ('目录 /' + (res.folder || '') + '：' + fileCnt + ' 个备份' + (dirCnt ? ('、' + dirCnt + ' 个子目录') : '') + '（可选日期筛选或双击恢复）')
        : ('目录 /' + (res.folder || '') + ' 下暂无备份文件');
    }).catch(function (e) {
      $('bakCloudStatusText').textContent = '读取远端目录失败';
      alert('获取远端目录失败：' + e.message);
    }).finally(function () {
      $('btnCloudRefresh').disabled = false;
    });
  }

  function restoreCloudBackupItem(item) {
    if (!item || item.isDir) { alert('请先在列表中选择一个具体日期的备份文件（非目录）'); return; }
    var cur = PomDb.getDbSummary();
    if (!confirm('确定从云端备份恢复数据库吗？\n\n文件：' + item.name + '\n时间：' + item.displayTime + '\n大小：' + item.sizeDisplay + '\n\n当前本地库（采购单 ' + cur.poCount + ' 条，出库 ' + cur.obCount + ' 条）将先自动备份到浏览器快照中。')) return;

    var cfg = PomCloud.loadConfig();
    $('bakCloudStatusText').textContent = '正在下载并校验 ' + item.name + '...';
    PomCloud.restoreBackup(item, cfg).then(function (res) {
      refreshAllTabs();
      $('bakCloudStatusText').textContent = '已恢复：' + item.name;
      setStatus('已从云端恢复：' + item.name);
      alert('✅ 云端数据库恢复成功！\n采购单 ' + res.poCount + ' 条，出库 ' + res.obCount + ' 条');
    }).catch(function (e) {
      $('bakCloudStatusText').textContent = '恢复失败';
      alert('恢复失败：' + e.message);
    });
  }

  function refreshAllTabs() {
    refreshOutboundTab();
    refreshEditTab();
    refreshProductTab();
    refreshUnmatchedTab();
    refreshLocalBackupTable();
    updateDbStatusUI();
    updateCloudStatusUI();
  }

  // ---------- Event Wiring ----------
  function bindEvents() {
    // Tab switching
    $('tabNav').addEventListener('click', function (e) {
      var btn = e.target.closest('.tab-btn');
      if (!btn) return;
      var target = btn.getAttribute('data-tab');
      var allBtns = document.querySelectorAll('.tab-btn');
      var allPanels = document.querySelectorAll('.tab-panel');
      for (var i = 0; i < allBtns.length; i++) allBtns[i].classList.remove('active');
      for (var j = 0; j < allPanels.length; j++) allPanels[j].classList.remove('active');
      btn.classList.add('active');
      $('tab-' + target).classList.add('active');
      if (target === 'backup' && PomCloud.isConfigured() && !state.cloudAutoLoaded) {
        loadCloudList();
      }
    });

    // Theme toggle
    $('btnThemeToggle').addEventListener('click', function () {
      var next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
      document.documentElement.setAttribute('data-theme', next);
      localStorage.setItem('pom_web_theme', next);
    });

    $('btnCloudConfigTop').addEventListener('click', function () { openCloudConfigModal(); });
    $('btnBakCloudConfig').addEventListener('click', function () { openCloudConfigModal(); });
    $('btnQuickSync').addEventListener('click', function () {
      document.querySelector('[data-tab="backup"]').click();
      if (PomCloud.isConfigured()) loadCloudList();
      else openCloudConfigModal(loadCloudList);
    });

    // Tab 1: Import
    $('btnSelectImport').addEventListener('click', function () { $('importFileInput').click(); });
    $('importFileInput').addEventListener('change', function () {
      var file = $('importFileInput').files[0];
      if (!file) return;
      $('importFileLabel').textContent = file.name;
      var reader = new FileReader();
      reader.onload = function (ev) {
        try {
          var table = PomExcel.readExcelArrayBuffer(ev.target.result);
          var colMap = PomExcel.autoMatchPurchaseColumns(table.columns);
          state.importRawTable = table;
          state.importColMap = colMap;

          var missingReq = [];
          if (!colMap['采购单号']) missingReq.push({ targetName: '采购单号', required: true });
          if (!colMap['商品编号']) missingReq.push({ targetName: '商品编号', required: true });
          if (!colMap['成本']) missingReq.push({ targetName: '成本', required: false });

          if (missingReq.length) {
            openColumnMappingModal('采购单列映射', missingReq, table.columns, function (picked) {
              Object.keys(picked).forEach(function (k) { state.importColMap[k] = picked[k]; });
              rebuildImportRows();
            });
          } else {
            rebuildImportRows();
          }
        } catch (ex) {
          alert('读取 Excel 失败：' + ex.message);
        }
      };
      reader.readAsArrayBuffer(file);
      $('importFileInput').value = '';
    });

    $('btnExportImport').addEventListener('click', function () {
      if (!state.importRows.length) { alert('请先选择并预览采购单 Excel'); return; }
      var cols = ['采购单号', '商品编号', '商品名称', '配送中心', '实收数量', '采购价格', '成本', '订购时间', '入库时间', '货号'];
      var rows = state.importRows.map(function (r) {
        return {
          采购单号: r.poNumber, 商品编号: r.sku, 商品名称: r.productName, 配送中心: r.center,
          实收数量: r.receivedQty, 采购价格: r.purchasePrice, 成本: r.cost,
          订购时间: r.orderTime, 入库时间: r.inboundTime, 货号: r.sn
        };
      });
      PomExcel.triggerDownload(
        PomExcel.writeExcelBytes(cols, rows, ['实收数量', '采购价格', '成本']),
        '导入采购单预览_' + PomDb.nowStamp() + '.xlsx'
      );
    });

    $('btnConfirmImport').addEventListener('click', function () {
      if (!state.importRows.length) { alert('请先选择并预览采购单 Excel'); return; }
      if (!confirm('即将导入 ' + state.importRows.length + ' 条采购单到数据库，确认继续？')) return;
      var diffs = PomDb.getPurchaseDiff(state.importRows);
      var res = PomDb.importPurchaseOrders(state.importRows);
      var log = [
        '📥 文件总行数：' + res.totalInFile,
        '🆕 新增记录：' + res.newCount + ' 条',
        '🔄 更新（有变化）：' + res.updatedCount + ' 条',
        '⏭️ 跳过（无变化）：' + res.unchangedCount + ' 条'
      ];
      if (res.errors.length) log.push('⚠️ 错误：\n' + res.errors.slice(0, 20).join('\n'));
      $('importResultLog').value = log.join('\n');
      setStatus('导入完成：新增 ' + res.newCount + '，更新 ' + res.updatedCount);
      if (diffs.length && confirm('导入完成！发现 ' + diffs.length + ' 条记录与原库存在差异，是否打开差异核对？')) {
        openPurchaseDiffModal(diffs);
      } else {
        alert('✅ 导入完成：新增 ' + res.newCount + ' 条，更新 ' + res.updatedCount + ' 条');
      }
    });

    // Tab 2: Reconciliation
    $('btnSelectRecon').addEventListener('click', function () {
      if (PomDb.getDbSummary().poCount === 0) { alert('数据库为空，请先导入采购单或从云端恢复数据库'); return; }
      $('reconFileInput').click();
    });
    $('reconFileInput').addEventListener('change', function () {
      var file = $('reconFileInput').files[0];
      if (!file) return;
      var reader = new FileReader();
      reader.onload = function (ev) {
        try {
          var table = PomExcel.readExcelArrayBuffer(ev.target.result);
          var m = PomExcel.matchReconciliationColumns(table.columns);
          function runWithCols(poCol, skuCol) {
            state.reconPoCol = poCol;
            state.reconSkuCol = skuCol;
            state.reconBaseCols = table.columns.slice();
            var lookup = PomDb.buildLookupDict();
            state.reconRows = table.rows.map(function (src, i) {
              var po = PomDb.cleanStr(src[poCol]);
              var sku = PomDb.cleanStr(src[skuCol]);
              var info = (po && sku) ? lookup[po + '|' + sku] : null;
              return {
                rowIndex: i + 1,
                poNumber: po,
                sku: sku,
                cells: Object.assign({}, src),
                matchedCost: info ? String(info.cost) : '',
                matchedSn: info ? info.sn : '',
                isMatched: !!info
              };
            });
            $('reconInfoLabel').textContent = '识别列：采购单号=' + poCol + ', 商品编码=' + skuCol + ' | 共 ' + state.reconRows.length + ' 行';
            renderReconTable();
            setStatus('对账匹配完成');
          }
          if (!m.poCol || !m.skuCol) {
            openColumnMappingModal('对账单列映射', [
              { targetName: '采购单号', required: true, selected: m.poCol },
              { targetName: '商品编码', required: true, selected: m.skuCol }
            ], table.columns, function (res) { runWithCols(res['采购单号'], res['商品编码']); });
          } else {
            runWithCols(m.poCol, m.skuCol);
          }
        } catch (ex) {
          alert('对账读取失败：' + ex.message);
        }
      };
      reader.readAsArrayBuffer(file);
      $('reconFileInput').value = '';
    });

    $('btnExportRecon').addEventListener('click', function () {
      if (!state.reconRows.length) { alert('没有可导出的对账结果'); return; }
      var cols = state.reconBaseCols.slice();
      if (cols.indexOf('成本') < 0) cols.push('成本');
      if (cols.indexOf('货号') < 0) cols.push('货号');
      var rows = state.reconRows.map(function (r) {
        var obj = {};
        cols.forEach(function (c) {
          if (c === '成本') obj[c] = r.matchedCost;
          else if (c === '货号') obj[c] = r.matchedSn;
          else obj[c] = r.cells[c] || '';
        });
        return obj;
      });
      var bytes = PomExcel.writeExcelBytes(cols, rows, ['成本']);
      PomExcel.triggerDownload(bytes, '对账匹配结果_' + PomDb.nowStamp() + '.xlsx');
    });

    // Tab 3: Outbound
    $('btnRefreshOutbound').addEventListener('click', refreshOutboundTab);
    $('btnCreateOutbound').addEventListener('click', openCreateOutboundModal);
    $('btnJumpUnmatched').addEventListener('click', function () { document.querySelector('[data-tab="unmatched"]').click(); });
    $('outboundSearchBox').addEventListener('input', debounce(refreshOutboundTab, 200));
    $('btnDeleteOutbound').addEventListener('click', function () {
      var ids = state.outboundRows.filter(function (r) { return r._checked; }).map(function (r) { return r.id; });
      if (!ids.length && $('outboundTable')._selectedRow) ids.push($('outboundTable')._selectedRow.id);
      if (!ids.length) { alert('请先勾选要删除的出库记录'); return; }
      if (!confirm('确定删除选中的 ' + ids.length + ' 条出库记录？')) return;
      var cnt = PomDb.batchDeleteOutboundRecords(ids);
      alert('已删除 ' + cnt + ' 条出库记录');
    });
    function buildOutboundExportBytes(allOb) {
      var cols = ['采购单号', '商品编号', '商品名称', '出库数量', '单据日期', '单据号', '订单号', '匹配'];
      var rows = allOb.map(function (r) {
        return { 采购单号: r.poNumber, 商品编号: r.sku, 商品名称: r.productName, 出库数量: r.outboundQty, 单据日期: r.docDate, 单据号: r.docNo, 订单号: r.orderNo, 匹配: r.matchStatus };
      });
      return PomExcel.writeExcelBytes(cols, rows, ['出库数量']);
    }

    $('btnExportOutbound').addEventListener('click', function () {
      var all = PomDb.getAllOutboundRecords('');
      if (!all.length) { alert('暂无出库记录'); return; }
      PomExcel.triggerDownload(buildOutboundExportBytes(all), '全部出库记录_' + PomDb.nowStamp() + '.xlsx');
    });

    // Tab 4: Edit
    ['editFilterPo', 'editFilterSku', 'editFilterSn', 'editFilterOrderNo'].forEach(function (id) {
      $(id).addEventListener('input', debounce(refreshEditTab, 200));
    });
    $('btnClearEditFilter').addEventListener('click', function () {
      $('editFilterPo').value = '';
      $('editFilterSku').value = '';
      $('editFilterSn').value = '';
      $('editFilterOrderNo').value = '';
      refreshEditTab();
    });
    $('btnPreviewSelectedPo').addEventListener('click', function () {
      var sel = $('editTable')._selectedRow;
      if (!sel) { alert('请先选择一条采购单'); return; }
      openPurchasePreviewModal(sel.id);
    });
    $('btnDeleteSelectedPo').addEventListener('click', function () {
      var ids = state.editRows.filter(function (r) { return r._checked; }).map(function (r) { return r.id; });
      if (!ids.length && $('editTable')._selectedRow) ids.push($('editTable')._selectedRow.id);
      if (!ids.length) { alert('请先勾选要删除的采购单'); return; }
      if (!confirm('确定删除选中的 ' + ids.length + ' 条采购单？')) return;
      var cnt = PomDb.batchDeletePurchaseOrders(ids);
      alert('已删除 ' + cnt + ' 条采购单');
    });

    function buildPurchaseExportBytes(allPo) {
      var cols = ['id', '采购单号', '商品编号', '商品名称', '配送中心', '实收数量', '采购价格', '成本', '订购时间', '入库时间', '货号'];
      var rows = allPo.map(function (r) {
        return {
          id: r.id, 采购单号: r.poNumber, 商品编号: r.sku, 商品名称: r.productName, 配送中心: r.center,
          实收数量: r.receivedQty, 采购价格: r.purchasePrice, 成本: r.cost, 订购时间: r.orderTime, 入库时间: r.inboundTime, 货号: r.sn
        };
      });
      return PomExcel.writeExcelBytes(cols, rows, ['id', '实收数量', '采购价格', '成本']);
    }

    function exportAllPo() {
      var all = PomDb.getAllPurchasesWithStock();
      if (!all.length) { alert('数据库为空'); return; }
      PomExcel.triggerDownload(buildPurchaseExportBytes(all), '数据库导出_' + PomDb.nowStamp() + '.xlsx');
    }

    function exportAllDbZip() {
      var allPo = PomDb.getAllPurchasesWithStock();
      var allOb = PomDb.getAllOutboundRecords('');
      if (!allPo.length && !allOb.length) { alert('当前采购单与出库单均为空，无法导出'); return; }
      var stamp = PomDb.nowStamp();
      var poBytes = buildPurchaseExportBytes(allPo);
      var obBytes = buildOutboundExportBytes(allOb);
      var zipBytes = PomExcel.createZipBytes([
        { name: '全部采购单_' + stamp + '.xlsx', bytes: poBytes },
        { name: '全部出库单_' + stamp + '.xlsx', bytes: obBytes }
      ]);
      PomExcel.triggerDownload(zipBytes, '全库Excel导出_' + stamp + '.zip', 'application/zip');
      setStatus('已打包导出全库 Excel（采购单 ' + allPo.length + ' 条 + 出库单 ' + allOb.length + ' 条）');
    }

    $('btnExportAllPo').addEventListener('click', exportAllPo);
    $('btnExportAllDbExcel').addEventListener('click', exportAllDbZip);

    // Tab 5: Product
    $('productSearchBox').addEventListener('input', debounce(refreshProductTab, 200));
    $('productNegOnly').addEventListener('change', refreshProductTab);
    $('btnRefreshProduct').addEventListener('click', refreshProductTab);
    $('btnExportProduct').addEventListener('click', function () {
      if (!state.productRows || !state.productRows.length) { alert('暂无商品库存数据可导出'); return; }
      var centers = state.productCenters || [];
      var cols = ['商品编号', '商品名称', '货号'].concat(centers).concat(['合计']);
      var numCols = centers.concat(['合计']);
      var rows = state.productRows.map(function (r) {
        var obj = { 商品编号: r.sku, 商品名称: r.productName, 货号: r.sn };
        centers.forEach(function (c) { obj[c] = r.centerStocks[c] || 0; });
        obj['合计'] = r.totalStock;
        return obj;
      });
      PomExcel.triggerDownload(
        PomExcel.writeExcelBytes(cols, rows, numCols),
        '商品库存汇总_' + PomDb.nowStamp() + '.xlsx'
      );
    });

    // Tab 6: Unmatched
    $('unmatchedSearchBox').addEventListener('input', debounce(refreshUnmatchedTab, 200));
    $('btnFixSelectedUnmatched').addEventListener('click', function () {
      var sel = $('unmatchedTable')._selectedRow;
      if (!sel) { alert('请先选择一条未匹配记录'); return; }
      openOutboundPreviewModal(sel.id, true);
    });
    $('btnDeleteUnmatched').addEventListener('click', function () {
      var ids = state.unmatchedRows.filter(function (r) { return r._checked; }).map(function (r) { return r.id; });
      if (!ids.length && $('unmatchedTable')._selectedRow) ids.push($('unmatchedTable')._selectedRow.id);
      if (!ids.length) { alert('请先勾选要删除的记录'); return; }
      if (!confirm('确定删除选中的 ' + ids.length + ' 条未匹配记录？')) return;
      PomDb.batchDeleteOutboundRecords(ids);
    });
    $('btnExportUnmatched').addEventListener('click', function () {
      if (!state.unmatchedRows.length) { alert('暂无未匹配记录'); return; }
      var cols = ['采购单号', '商品编号', '商品名称', '数量', '单据日期', '单据号', '订单号', '原因'];
      var rows = state.unmatchedRows.map(function (r) {
        return { 采购单号: r.poNumber, 商品编号: r.sku, 商品名称: r.productName, 数量: r.outboundQty, 单据日期: r.docDate, 单据号: r.docNo, 订单号: r.orderNo, 原因: r.reason };
      });
      PomExcel.triggerDownload(PomExcel.writeExcelBytes(cols, rows, ['数量']), '未匹配商品_' + PomDb.nowStamp() + '.xlsx');
    });
    $('btnClearAllOutbound').addEventListener('click', function () {
      if (!confirm('危险操作：确定清空全部出库记录？')) return;
      var cnt = PomDb.deleteAllOutboundRecords();
      alert('已清空 ' + cnt + ' 条出库记录');
    });

    // Tab 7: Backup & Restore
    $('btnBakTestCloud').addEventListener('click', function () {
      var cfg = PomCloud.loadConfig();
      if (!PomCloud.isConfigured(cfg)) { openCloudConfigModal(); return; }
      PomCloud.testConnection(cfg).then(alert).catch(function (e) { alert('连接失败：' + e.message); });
    });
    $('btnSaveBrowserSnap').addEventListener('click', function () {
      PomDb.saveLocalSafetyBackup('purchase_orders_backup_').then(function (item) {
        refreshLocalBackupTable();
        setStatus('已保存浏览器快照：' + item.name);
      });
    });
    $('btnImportDbFile').addEventListener('click', function () { $('importDbFileInput').click(); });
    $('importDbFileInput').addEventListener('change', function () {
      var file = $('importDbFileInput').files[0];
      if (!file) return;
      var reader = new FileReader();
      reader.onload = function (ev) {
        PomDb.replaceDatabaseFromBytes(new Uint8Array(ev.target.result)).then(function (res) {
          refreshAllTabs();
          alert('✅ 成功导入本地数据库文件！\n采购单 ' + res.poCount + ' 条，出库 ' + res.obCount + ' 条');
        }).catch(function (e) { alert('导入数据库失败：' + e.message); });
      };
      reader.readAsArrayBuffer(file);
      $('importDbFileInput').value = '';
    });
    $('btnDownloadDbFile').addEventListener('click', function () {
      PomExcel.triggerDownload(PomDb.exportDbBytes(), 'purchase_orders_' + PomDb.nowStamp() + '.db');
    });
    $('btnDownloadDbGzFile').addEventListener('click', function () {
      PomDb.exportDbGzBytes().then(function (gz) {
        PomExcel.triggerDownload(gz, 'purchase_orders_' + PomDb.nowStamp() + '.db.gz');
      });
    });
    $('btnRestoreBrowserSnap').addEventListener('click', function () {
      var item = state.localBackups.find(function (x) { return x.id === state.selectedLocalBakId; });
      restoreLocalSnapItem(item);
    });
    $('btnDeleteBrowserSnap').addEventListener('click', function () {
      var item = state.localBackups.find(function (x) { return x.id === state.selectedLocalBakId; });
      if (!item) { alert('请先选择一个浏览器快照'); return; }
      if (!confirm('确定删除快照「' + item.name + '」？')) return;
      PomDb.deleteLocalBackup(item.id).then(refreshLocalBackupTable);
    });

    $('bakLocalDateFilter').addEventListener('change', refreshLocalBackupTable);
    $('bakCloudDateFilter').addEventListener('change', renderCloudBackupTable);
    $('btnCloudUpDir').addEventListener('click', function () {
      var cur = ($('bakCloudFolderBox').value || '').trim().replace(/^\/+|\/+$/g, '');
      if (!cur) { loadCloudList(''); return; }
      var parts = cur.split('/').filter(Boolean);
      parts.pop();
      loadCloudList(parts.join('/'));
    });
    $('btnCloudRefresh').addEventListener('click', function () { loadCloudList(); });
    $('btnCloudUpload').addEventListener('click', function () {
      var cfg = PomCloud.loadConfig();
      if (!PomCloud.isConfigured(cfg)) { openCloudConfigModal(); return; }
      $('btnCloudUpload').disabled = true;
      $('bakCloudStatusText').textContent = '正在检查云端最新状态...';

      PomCloud.checkNewerCloudBackup(cfg).then(function (chk) {
        if (chk.hasNewer) {
          var go = confirm('⚠️ 检测到 GitHub 云端已有更新的备份：\n' + chk.latestName + '\n（您上次加载的是：' + chk.lastLoadedName + '）\n\n直接推送会生成新快照但不会合并云端新版更改。是否仍继续推送？');
          if (!go) throw new Error('__CANCELLED__');
        }
        $('bakCloudStatusText').textContent = '正在压缩并推送到 GitHub...';
        return PomCloud.uploadBackup(cfg, $('bakCloudNoteBox').value);
      }).then(function (res) {
        $('bakCloudNoteBox').value = '';
        setStatus('已推送云端备份：' + res.filename);
        alert('✅ 已推送到 GitHub 私有仓库！\n文件：' + res.filename + '\n压缩后：' + PomDb.formatSize(res.compressedSize));
        loadCloudList();
      }).catch(function (e) {
        if (e.message !== '__CANCELLED__') alert('推送失败：' + e.message);
        $('bakCloudStatusText').textContent = '就绪';
      }).finally(function () {
        $('btnCloudUpload').disabled = false;
      });
    });
    $('btnCloudRestore').addEventListener('click', function () {
      var item = state.cloudBackups.find(function (x) { return x.name === state.selectedCloudBakName; });
      restoreCloudBackupItem(item);
    });
    $('btnCloudDelete').addEventListener('click', function () {
      var item = state.cloudBackups.find(function (x) { return x.name === state.selectedCloudBakName; });
      if (!item || item.isDir) { alert('请先选择一个云端备份文件'); return; }
      if (!confirm('确定永久删除云端备份「' + item.name + '」？')) return;
      PomCloud.deleteBackup(item).then(function () { loadCloudList(); }).catch(function (e) { alert('删除失败：' + e.message); });
    });
  }

  // ---------- Bootstrap ----------
  function bootstrap() {
    var savedTheme = localStorage.getItem('pom_web_theme');
    if (savedTheme === 'dark') document.documentElement.setAttribute('data-theme', 'dark');

    bindEvents();
    updateCloudStatusUI();

    if (typeof initSqlJs !== 'function') {
      $('dbStatusPill').textContent = '❌ sql-wasm.js 未加载';
      return;
    }

    initSqlJs({
      locateFile: function (file) { return 'vendor/' + file; }
    }).then(function (SQL) {
      return PomDb.init(SQL);
    }).then(function (info) {
      PomDb.onDataChanged(refreshAllTabs);
      refreshAllTabs();
      renderImportTable();
      renderReconTable();
      renderCloudBackupTable();
      setStatus(info.restoredFromBrowser ? '已恢复浏览器本地缓存数据库' : '就绪（新建本地空库，可在「💾 备份与恢复」从云端/本地加载）');
    }).catch(function (err) {
      $('dbStatusPill').textContent = '❌ SQLite 初始化失败';
      alert('初始化失败：' + err.message);
    });
  }

  bootstrap();
})();
