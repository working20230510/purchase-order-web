(function (global) {
  'use strict';

  var IDB_NAME = 'PurchaseOrderManagerWebDB';
  var IDB_STORE = 'snapshots';
  var KEY_CURRENT = 'current_db';
  var KEY_LOCAL_LIST = 'local_backups';

  var SQL_MOD = null;
  var db = null;
  var listeners = [];

  function cleanStr(val) {
    if (val === null || val === undefined) return '';
    if (typeof val === 'number') {
      if (!isFinite(val)) return '';
      if (Math.abs(val - Math.trunc(val)) < 1e-9 && Math.abs(val) < 9e15) {
        return String(Math.trunc(val));
      }
      return String(val);
    }
    var s = String(val).trim();
    if (s === 'nan' || s === 'NaN' || s === 'None' || s === 'null' || s === 'undefined') return '';
    if (s.length > 2 && s.slice(-2) === '.0' && /^-?\d+\.0$/.test(s)) {
      return s.slice(0, -2);
    }
    return s;
  }

  function cleanFloat(val, def) {
    if (def === undefined) def = 0;
    if (val === null || val === undefined || val === '') return def;
    var n = Number(val);
    return isFinite(n) ? n : def;
  }

  function computeUniqueKey(po, sku) {
    var keyStr = cleanStr(po) + '|' + cleanStr(sku);
    return global.PomMd5.md5Utf8(keyStr);
  }

  function formatSize(bytes) {
    var b = Number(bytes || 0);
    if (b < 1024) return b + ' B';
    if (b < 1024 * 1024) return (b / 1024).toFixed(1) + ' KB';
    return (b / (1024 * 1024)).toFixed(2) + ' MB';
  }

  function nowLocalStr() {
    var d = new Date();
    function p(n) { return (n < 10 ? '0' : '') + n; }
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' +
      p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
  }

  function nowStamp() {
    var d = new Date();
    function p(n) { return (n < 10 ? '0' : '') + n; }
    return '' + d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '_' +
      p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds());
  }

  // ---------- IndexedDB persistence (browser only) ----------
  function openIdb() {
    return new Promise(function (resolve, reject) {
      if (typeof indexedDB === 'undefined') { resolve(null); return; }
      var req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = function (e) {
        var idb = e.target.result;
        if (!idb.objectStoreNames.contains(IDB_STORE)) {
          idb.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = function (e) { resolve(e.target.result); };
      req.onerror = function () { resolve(null); };
    });
  }

  function idbGet(key) {
    return openIdb().then(function (idb) {
      if (!idb) return null;
      return new Promise(function (resolve) {
        var tx = idb.transaction(IDB_STORE, 'readonly');
        var req = tx.objectStore(IDB_STORE).get(key);
        req.onsuccess = function () { resolve(req.result || null); };
        req.onerror = function () { resolve(null); };
      });
    });
  }

  function idbSet(key, val) {
    return openIdb().then(function (idb) {
      if (!idb) return;
      return new Promise(function (resolve) {
        var tx = idb.transaction(IDB_STORE, 'readwrite');
        tx.objectStore(IDB_STORE).put(val, key);
        tx.oncomplete = function () { resolve(); };
        tx.onerror = function () { resolve(); };
      });
    });
  }

  function persistCurrentDb() {
    if (!db) return Promise.resolve();
    try {
      var bytes = db.export();
      return idbSet(KEY_CURRENT, bytes);
    } catch (e) {
      return Promise.resolve();
    }
  }

  function onDataChanged(fn) {
    if (typeof fn === 'function') listeners.push(fn);
  }

  function notifyDataChanged() {
    persistCurrentDb();
    for (var i = 0; i < listeners.length; i++) {
      try { listeners[i](); } catch (e) { }
    }
  }

  // ---------- SQL helpers ----------
  function queryAll(sql, params) {
    var stmt = db.prepare(sql);
    if (params && params.length) stmt.bind(params);
    var rows = [];
    while (stmt.step()) {
      rows.push(stmt.getAsObject());
    }
    stmt.free();
    return rows;
  }

  function queryOne(sql, params) {
    var rows = queryAll(sql, params);
    return rows.length ? rows[0] : null;
  }

  function execSql(sql, params) {
    if (params && params.length) {
      db.run(sql, params);
    } else {
      db.run(sql);
    }
    return db.getRowsModified();
  }

  function ensureSchemaAndMigrate() {
    db.run([
      "CREATE TABLE IF NOT EXISTS purchase_orders (",
      "  id INTEGER PRIMARY KEY AUTOINCREMENT,",
      "  unique_key TEXT UNIQUE NOT NULL,",
      "  采购单号 TEXT NOT NULL,",
      "  商品编号 TEXT NOT NULL,",
      "  商品名称 TEXT,",
      "  配送中心 TEXT,",
      "  实收数量 REAL DEFAULT 0,",
      "  采购价格 REAL DEFAULT 0,",
      "  成本 REAL DEFAULT 0,",
      "  订购时间 TEXT,",
      "  入库时间 TEXT,",
      "  货号 TEXT,",
      "  created_at TEXT DEFAULT (datetime('now','localtime')),",
      "  updated_at TEXT DEFAULT (datetime('now','localtime'))",
      ");",
      "CREATE INDEX IF NOT EXISTS idx_po ON purchase_orders(采购单号);",
      "CREATE INDEX IF NOT EXISTS idx_sku ON purchase_orders(商品编号);",
      "CREATE INDEX IF NOT EXISTS idx_sn ON purchase_orders(货号);",
      "CREATE INDEX IF NOT EXISTS idx_lookup ON purchase_orders(采购单号, 商品编号);",
      "CREATE TABLE IF NOT EXISTS outbound_records (",
      "  id INTEGER PRIMARY KEY AUTOINCREMENT,",
      "  采购单号 TEXT NOT NULL,",
      "  商品编号 TEXT NOT NULL,",
      "  出库数量 REAL DEFAULT 0,",
      "  单据日期 TEXT,",
      "  单据号 TEXT,",
      "  订单号 TEXT,",
      "  商品名称 TEXT,",
      "  单价 REAL DEFAULT 0,",
      "  结算金额 REAL DEFAULT 0,",
      "  created_at TEXT DEFAULT (datetime('now','localtime')),",
      "  updated_at TEXT DEFAULT (datetime('now','localtime'))",
      ");",
      "CREATE INDEX IF NOT EXISTS idx_ob_lookup ON outbound_records(采购单号, 商品编号);",
      "CREATE INDEX IF NOT EXISTS idx_ob_date ON outbound_records(单据日期);",
      "CREATE INDEX IF NOT EXISTS idx_ob_doc ON outbound_records(单据号);"
    ].join('\n'));

    var rows = queryAll("SELECT id, unique_key, 采购单号, 商品编号 FROM purchase_orders");
    var fixes = [];
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      var expected = computeUniqueKey(r['采购单号'], r['商品编号']);
      if (cleanStr(r['unique_key']) !== expected) {
        fixes.push([expected, r.id]);
      }
    }
    if (fixes.length > 0) {
      db.run("BEGIN TRANSACTION;");
      try {
        for (var j = 0; j < fixes.length; j++) {
          try { db.run("UPDATE purchase_orders SET unique_key=? WHERE id=?", fixes[j]); } catch (e) { }
        }
        db.run("COMMIT;");
      } catch (e) {
        try { db.run("ROLLBACK;"); } catch (e2) { }
      }
    }
  }

  function readStreamBytes(readable) {
    return new Response(readable).arrayBuffer().then(function (ab) {
      return new Uint8Array(ab);
    });
  }

  function gunzipIfNeeded(uint8) {
    var bytes = uint8 instanceof Uint8Array ? uint8 : new Uint8Array(uint8);
    if (!bytes || bytes.length < 2) return Promise.resolve(bytes);
    if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) return Promise.resolve(bytes);
    if (typeof DecompressionStream !== 'undefined') {
      var ds = new DecompressionStream('gzip');
      var writer = ds.writable.getWriter();
      writer.write(bytes);
      writer.close();
      return readStreamBytes(ds.readable);
    }
    if (global.pako && typeof global.pako.ungzip === 'function') {
      return Promise.resolve(global.pako.ungzip(bytes));
    }
    return Promise.reject(new Error('当前浏览器不支持 gzip 解压，请使用最新版 Chrome / Edge / Safari'));
  }

  function gzipBytes(uint8) {
    var bytes = uint8 instanceof Uint8Array ? uint8 : new Uint8Array(uint8);
    if (typeof CompressionStream !== 'undefined') {
      var cs = new CompressionStream('gzip');
      var writer = cs.writable.getWriter();
      writer.write(bytes);
      writer.close();
      return readStreamBytes(cs.readable);
    }
    if (global.pako && typeof global.pako.gzip === 'function') {
      return Promise.resolve(global.pako.gzip(bytes, { level: 6 }));
    }
    return Promise.reject(new Error('当前浏览器不支持 gzip 压缩，请使用最新版 Chrome / Edge / Safari'));
  }

  function validateDbBytes(rawBytes) {
    return gunzipIfNeeded(rawBytes).then(function (plain) {
      if (!plain || plain.length < 100) throw new Error('数据库文件为空或已损坏');
      var hdr = '';
      for (var i = 0; i < 15; i++) hdr += String.fromCharCode(plain[i]);
      if (hdr !== 'SQLite format 3') throw new Error('文件不是有效的 SQLite 数据库格式');

      var testDb = new SQL_MOD.Database(plain);
      try {
        var chk = testDb.exec("PRAGMA integrity_check;");
        var okVal = chk.length && chk[0].values.length ? String(chk[0].values[0][0]).toLowerCase() : '';
        if (okVal !== 'ok') throw new Error('数据库完整性校验失败：' + okVal);

        var tblRes = testDb.exec("SELECT name FROM sqlite_master WHERE type='table';");
        var names = {};
        if (tblRes.length) {
          tblRes[0].values.forEach(function (row) { names[String(row[0])] = true; });
        }
        if (!names['purchase_orders'] || !names['outbound_records']) {
          throw new Error('数据库缺少必要表结构（purchase_orders / outbound_records）');
        }
        var poCnt = testDb.exec("SELECT COUNT(*) FROM purchase_orders;")[0].values[0][0];
        var obCnt = testDb.exec("SELECT COUNT(*) FROM outbound_records;")[0].values[0][0];
        return { plainBytes: plain, poCount: Number(poCnt), obCount: Number(obCnt) };
      } finally {
        testDb.close();
      }
    });
  }

  function init(sqlModule, initialBytes) {
    SQL_MOD = sqlModule;
    if (initialBytes) {
      db = new SQL_MOD.Database(initialBytes);
      ensureSchemaAndMigrate();
      return Promise.resolve({ restoredFromBrowser: false });
    }
    return idbGet(KEY_CURRENT).then(function (savedBytes) {
      if (savedBytes && savedBytes.length > 100) {
        try {
          db = new SQL_MOD.Database(new Uint8Array(savedBytes));
          ensureSchemaAndMigrate();
          return { restoredFromBrowser: true };
        } catch (e) { }
      }
      db = new SQL_MOD.Database();
      ensureSchemaAndMigrate();
      return persistCurrentDb().then(function () {
        return { restoredFromBrowser: false };
      });
    });
  }

  function saveLocalSafetyBackup(labelPrefix) {
    if (!db) return Promise.resolve(null);
    var bytes = db.export();
    var summary = getDbSummary();
    var stamp = nowStamp();
    var item = {
      id: 'bak_' + Date.now() + '_' + Math.random().toString(16).slice(2, 6),
      name: (labelPrefix || 'purchase_orders_backup_') + stamp + '.db',
      time: nowLocalStr(),
      size: bytes.length,
      poCount: summary.poCount,
      obCount: summary.obCount,
      bytes: bytes
    };
    return idbGet(KEY_LOCAL_LIST).then(function (arr) {
      var list = Array.isArray(arr) ? arr : [];
      list.unshift(item);
      if (list.length > 20) list = list.slice(0, 20);
      return idbSet(KEY_LOCAL_LIST, list).then(function () { return item; });
    });
  }

  function listLocalBackups() {
    return idbGet(KEY_LOCAL_LIST).then(function (arr) {
      var list = Array.isArray(arr) ? arr : [];
      return list.map(function (it, i) {
        return {
          index: i + 1,
          id: it.id,
          name: it.name,
          displayTime: it.time,
          size: it.size,
          sizeDisplay: formatSize(it.size),
          poCount: it.poCount,
          obCount: it.obCount,
          bytes: it.bytes
        };
      });
    });
  }

  function deleteLocalBackup(id) {
    return idbGet(KEY_LOCAL_LIST).then(function (arr) {
      var list = (Array.isArray(arr) ? arr : []).filter(function (x) { return x.id !== id; });
      return idbSet(KEY_LOCAL_LIST, list);
    });
  }

  function replaceDatabaseFromBytes(rawBytes) {
    return validateDbBytes(rawBytes).then(function (info) {
      return saveLocalSafetyBackup('purchase_orders_before_restore_').then(function (bakItem) {
        if (db) db.close();
        db = new SQL_MOD.Database(info.plainBytes);
        ensureSchemaAndMigrate();
        notifyDataChanged();
        return {
          poCount: info.poCount,
          obCount: info.obCount,
          localBackupName: bakItem ? bakItem.name : null
        };
      });
    });
  }

  function exportDbBytes() {
    return db ? db.export() : new Uint8Array(0);
  }

  function exportDbGzBytes() {
    return gzipBytes(exportDbBytes());
  }

  function getDbSummary() {
    if (!db) return { exists: false, poCount: 0, obCount: 0, sizeBytes: 0 };
    var po = queryOne("SELECT COUNT(*) AS c FROM purchase_orders");
    var ob = queryOne("SELECT COUNT(*) AS c FROM outbound_records");
    var bytes = db.export();
    return {
      exists: true,
      poCount: po ? Number(po.c) : 0,
      obCount: ob ? Number(ob.c) : 0,
      sizeBytes: bytes.length
    };
  }

  // ---------- Purchase Orders ----------
  function importPurchaseOrders(rows) {
    var result = { totalInFile: rows.length, newCount: 0, updatedCount: 0, unchangedCount: 0, errors: [] };
    var existingMap = {};
    queryAll("SELECT unique_key, 商品名称, 配送中心, 实收数量, 采购价格, 成本, 订购时间, 入库时间, 货号 FROM purchase_orders")
      .forEach(function (r) { existingMap[cleanStr(r['unique_key'])] = r; });

    db.run("BEGIN TRANSACTION;");
    try {
      for (var i = 0; i < rows.length; i++) {
        var row = rows[i];
        var po = cleanStr(row.poNumber);
        var sku = cleanStr(row.sku);
        if (!po) { result.errors.push('第 ' + (i + 2) + ' 行：缺少采购单号，已跳过'); continue; }
        if (!sku) { result.errors.push('第 ' + (i + 2) + ' 行：缺少商品编号，已跳过'); continue; }

        var name = cleanStr(row.productName);
        var center = cleanStr(row.center);
        var qty = cleanFloat(row.receivedQty);
        var price = cleanFloat(row.purchasePrice);
        var cost = cleanFloat(row.cost);
        var orderTime = cleanStr(row.orderTime);
        var inboundTime = cleanStr(row.inboundTime);
        var sn = cleanStr(row.sn);
        var uk = computeUniqueKey(po, sku);
        var now = nowLocalStr();

        var old = existingMap[uk];
        if (old) {
          var changed =
            cleanStr(old['商品名称']) !== name ||
            cleanStr(old['配送中心']) !== center ||
            Math.abs(cleanFloat(old['实收数量']) - qty) > 0.001 ||
            Math.abs(cleanFloat(old['采购价格']) - price) > 0.001 ||
            Math.abs(cleanFloat(old['成本']) - cost) > 0.001 ||
            cleanStr(old['订购时间']) !== orderTime ||
            cleanStr(old['入库时间']) !== inboundTime ||
            cleanStr(old['货号']) !== sn;

          if (!changed) { result.unchangedCount++; continue; }

          db.run(
            "UPDATE purchase_orders SET 商品名称=?, 配送中心=?, 实收数量=?, 采购价格=?, 成本=?, 订购时间=?, 入库时间=?, 货号=?, updated_at=? WHERE unique_key=?",
            [name, center, qty, price, cost, orderTime, inboundTime, sn, now, uk]
          );
          existingMap[uk] = {
            unique_key: uk, 商品名称: name, 配送中心: center, 实收数量: qty,
            采购价格: price, 成本: cost, 订购时间: orderTime, 入库时间: inboundTime, 货号: sn
          };
          result.updatedCount++;
        } else {
          db.run(
            "INSERT INTO purchase_orders (unique_key, 采购单号, 商品编号, 商品名称, 配送中心, 实收数量, 采购价格, 成本, 订购时间, 入库时间, 货号, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
            [uk, po, sku, name, center, qty, price, cost, orderTime, inboundTime, sn, now, now]
          );
          existingMap[uk] = {
            unique_key: uk, 商品名称: name, 配送中心: center, 实收数量: qty,
            采购价格: price, 成本: cost, 订购时间: orderTime, 入库时间: inboundTime, 货号: sn
          };
          result.newCount++;
        }
      }
      db.run("COMMIT;");
    } catch (e) {
      try { db.run("ROLLBACK;"); } catch (e2) { }
      throw e;
    }

    if (result.newCount > 0 || result.updatedCount > 0) notifyDataChanged();
    return result;
  }

  function getPurchaseDiff(rows) {
    var map = {};
    queryAll("SELECT id, 采购单号, 商品编号, 商品名称, 配送中心, 实收数量, 采购价格, 成本, 货号 FROM purchase_orders")
      .forEach(function (r) {
        map[cleanStr(r['采购单号']) + '|' + cleanStr(r['商品编号'])] = r;
      });
    var diffs = [];
    rows.forEach(function (row) {
      var po = cleanStr(row.poNumber);
      var sku = cleanStr(row.sku);
      if (!po || !sku) return;
      var old = map[po + '|' + sku];
      if (!old) return;

      function chkStr(field, oVal, nVal) {
        if (cleanStr(oVal) !== cleanStr(nVal)) {
          diffs.push({ id: old.id, poNumber: po, sku: sku, fieldName: field, oldValue: cleanStr(oVal), newValue: cleanStr(nVal) });
        }
      }
      function chkNum(field, oVal, nVal) {
        var ov = cleanFloat(oVal);
        var nv = cleanFloat(nVal);
        if (Math.abs(ov - nv) > 0.001) {
          diffs.push({ id: old.id, poNumber: po, sku: sku, fieldName: field, oldValue: String(ov), newValue: String(nv) });
        }
      }
      chkStr('配送中心', old['配送中心'], row.center);
      chkNum('成本', old['成本'], row.cost);
      chkNum('实收数量', old['实收数量'], row.receivedQty);
      chkNum('采购价格', old['采购价格'], row.purchasePrice);
      chkStr('商品名称', old['商品名称'], row.productName);
      chkStr('货号', old['货号'], row.sn);
    });
    return diffs;
  }

  function mapPurchaseRow(r) {
    var recv = cleanFloat(r['实收数量']);
    var obTotal = cleanFloat(r['出库总量']);
    return {
      id: Number(r.id),
      uniqueKey: cleanStr(r['unique_key']),
      poNumber: cleanStr(r['采购单号']),
      sku: cleanStr(r['商品编号']),
      productName: cleanStr(r['商品名称']),
      center: cleanStr(r['配送中心']),
      receivedQty: recv,
      purchasePrice: cleanFloat(r['采购价格']),
      cost: cleanFloat(r['成本']),
      orderTime: cleanStr(r['订购时间']),
      inboundTime: cleanStr(r['入库时间']),
      sn: cleanStr(r['货号']),
      outboundTotal: obTotal,
      stockQty: recv - obTotal,
      updatedAt: cleanStr(r['updated_at'])
    };
  }

  function getAllPurchasesWithStock(poFilter, skuFilter, snFilter, orderFilter) {
    var sql = [
      "SELECT po.id, po.unique_key, po.采购单号, po.商品编号, po.商品名称, po.配送中心,",
      "       po.实收数量, po.采购价格, po.成本, po.订购时间, po.入库时间, po.货号, po.updated_at,",
      "       COALESCE(ob.total_outbound, 0) AS 出库总量",
      "FROM purchase_orders po",
      "LEFT JOIN (",
      "  SELECT 采购单号, 商品编号, SUM(出库数量) AS total_outbound FROM outbound_records GROUP BY 采购单号, 商品编号",
      ") ob ON po.采购单号 = ob.采购单号 AND po.商品编号 = ob.商品编号",
      "ORDER BY po.id DESC"
    ].join('\n');
    var pf = (poFilter || '').trim().toLowerCase();
    var sf = (skuFilter || '').trim().toLowerCase();
    var nf = (snFilter || '').trim().toLowerCase();
    var of = (orderFilter || '').trim().toLowerCase();
    var orderMatchedKeys = null;
    if (of) {
      orderMatchedKeys = {};
      queryAll("SELECT 采购单号, 商品编号, 订单号 FROM outbound_records WHERE 订单号 IS NOT NULL AND 订单号 <> ''").forEach(function (orow) {
        if (cleanStr(orow['订单号']).toLowerCase().indexOf(of) >= 0) {
          orderMatchedKeys[cleanStr(orow['采购单号']) + '|' + cleanStr(orow['商品编号'])] = true;
        }
      });
    }
    var list = [];
    var idx = 1;
    queryAll(sql).forEach(function (r) {
      var item = mapPurchaseRow(r);
      if (pf && item.poNumber.toLowerCase().indexOf(pf) < 0) return;
      if (sf && item.sku.toLowerCase().indexOf(sf) < 0) return;
      if (nf && item.sn.toLowerCase().indexOf(nf) < 0) return;
      if (orderMatchedKeys && !orderMatchedKeys[item.poNumber + '|' + item.sku]) return;
      item.rowIndex = idx++;
      list.push(item);
    });
    return list;
  }

  function getPurchaseOrderById(id) {
    var r = queryOne([
      "SELECT po.*, COALESCE(ob.total_outbound, 0) AS 出库总量 FROM purchase_orders po",
      "LEFT JOIN (SELECT 采购单号, 商品编号, SUM(出库数量) AS total_outbound FROM outbound_records GROUP BY 采购单号, 商品编号) ob",
      "ON po.采购单号 = ob.采购单号 AND po.商品编号 = ob.商品编号",
      "WHERE po.id = ?"
    ].join('\n'), [id]);
    return r ? mapPurchaseRow(r) : null;
  }

  function getPurchaseOrderByPoSku(po, sku) {
    var r = queryOne([
      "SELECT po.*, COALESCE(ob.total_outbound, 0) AS 出库总量 FROM purchase_orders po",
      "LEFT JOIN (SELECT 采购单号, 商品编号, SUM(出库数量) AS total_outbound FROM outbound_records GROUP BY 采购单号, 商品编号) ob",
      "ON po.采购单号 = ob.采购单号 AND po.商品编号 = ob.商品编号",
      "WHERE po.采购单号 = ? AND po.商品编号 = ? LIMIT 1"
    ].join('\n'), [cleanStr(po), cleanStr(sku)]);
    return r ? mapPurchaseRow(r) : null;
  }

  function getCandidatePurchasesBySku(sku) {
    var rows = queryAll([
      "SELECT po.*, COALESCE(ob.total_outbound, 0) AS 出库总量 FROM purchase_orders po",
      "LEFT JOIN (SELECT 采购单号, 商品编号, SUM(出库数量) AS total_outbound FROM outbound_records GROUP BY 采购单号, 商品编号) ob",
      "ON po.采购单号 = ob.采购单号 AND po.商品编号 = ob.商品编号",
      "WHERE po.商品编号 = ? ORDER BY po.id DESC"
    ].join('\n'), [cleanStr(sku)]);
    return rows.map(function (r, idx) {
      var item = mapPurchaseRow(r);
      item.rowIndex = idx + 1;
      return item;
    });
  }

  function searchPurchaseOrdersForOutbound(keyword) {
    var kw = cleanStr(keyword);
    if (!kw) return [];
    var like = '%' + kw + '%';
    var rows = queryAll([
      "SELECT po.*, COALESCE(ob.total_outbound, 0) AS 出库总量 FROM purchase_orders po",
      "LEFT JOIN (SELECT 采购单号, 商品编号, SUM(出库数量) AS total_outbound FROM outbound_records GROUP BY 采购单号, 商品编号) ob",
      "ON po.采购单号 = ob.采购单号 AND po.商品编号 = ob.商品编号",
      "WHERE po.商品编号 LIKE ? OR po.货号 LIKE ? OR po.商品名称 LIKE ? OR po.采购单号 LIKE ?",
      "ORDER BY po.id DESC LIMIT 200"
    ].join('\n'), [like, like, like, like]);
    return rows.map(function (r, idx) {
      var item = mapPurchaseRow(r);
      item.rowIndex = idx + 1;
      return item;
    });
  }

  function updatePurchaseOrder(id, updated, cascadeOutbound) {
    var newPo = cleanStr(updated.poNumber);
    var newSku = cleanStr(updated.sku);
    if (!newPo || !newSku) throw new Error('采购单号和商品编号不能为空');
    var oldRow = queryOne("SELECT 采购单号, 商品编号 FROM purchase_orders WHERE id = ?", [id]);
    if (!oldRow) throw new Error('找不到要修改的采购单记录');
    var oldPo = cleanStr(oldRow['采购单号']);
    var oldSku = cleanStr(oldRow['商品编号']);
    var newKey = computeUniqueKey(newPo, newSku);
    var dup = queryOne("SELECT id FROM purchase_orders WHERE unique_key = ? AND id != ?", [newKey, id]);
    if (dup) throw new Error('已存在相同的采购单号(' + newPo + ')与商品编号(' + newSku + ')组合');

    var now = nowLocalStr();
    db.run("BEGIN TRANSACTION;");
    try {
      db.run(
        "UPDATE purchase_orders SET unique_key=?, 采购单号=?, 商品编号=?, 商品名称=?, 配送中心=?, 实收数量=?, 采购价格=?, 成本=?, 订购时间=?, 入库时间=?, 货号=?, updated_at=? WHERE id=?",
        [newKey, newPo, newSku, cleanStr(updated.productName), cleanStr(updated.center),
         cleanFloat(updated.receivedQty), cleanFloat(updated.purchasePrice), cleanFloat(updated.cost),
         cleanStr(updated.orderTime), cleanStr(updated.inboundTime), cleanStr(updated.sn), now, id]
      );
      if (cascadeOutbound && (oldPo !== newPo || oldSku !== newSku)) {
        db.run(
          "UPDATE outbound_records SET 采购单号=?, 商品编号=?, updated_at=? WHERE 采购单号=? AND 商品编号=?",
          [newPo, newSku, now, oldPo, oldSku]
        );
      }
      db.run("COMMIT;");
    } catch (e) {
      try { db.run("ROLLBACK;"); } catch (e2) { }
      throw e;
    }
    notifyDataChanged();
  }

  function updatePurchaseField(id, fieldName, value) {
    var existing = getPurchaseOrderById(id);
    if (!existing) return;
    if (fieldName === '配送中心') existing.center = cleanStr(value);
    else if (fieldName === '成本') existing.cost = cleanFloat(value);
    else if (fieldName === '实收数量') existing.receivedQty = cleanFloat(value);
    else if (fieldName === '采购价格') existing.purchasePrice = cleanFloat(value);
    else if (fieldName === '商品名称') existing.productName = cleanStr(value);
    else if (fieldName === '货号') existing.sn = cleanStr(value);
    else return;
    updatePurchaseOrder(id, existing, false);
  }

  function updatePurchaseCostAndSnByPoSku(po, sku, costVal, snVal) {
    var existing = getPurchaseOrderByPoSku(po, sku);
    if (!existing) return;
    if (costVal !== null && costVal !== undefined && costVal !== '') {
      existing.cost = cleanFloat(costVal);
    }
    if (snVal !== null && snVal !== undefined) {
      existing.sn = cleanStr(snVal);
    }
    updatePurchaseOrder(existing.id, existing, false);
  }

  function batchUpdateProductMeta(sku, productName, sn) {
    var cleanSku = cleanStr(sku);
    if (!cleanSku) return;
    var now = nowLocalStr();
    db.run("BEGIN TRANSACTION;");
    try {
      if (productName !== null && productName !== undefined) {
        var cn = cleanStr(productName);
        db.run("UPDATE purchase_orders SET 商品名称=?, updated_at=? WHERE 商品编号=?", [cn, now, cleanSku]);
        db.run("UPDATE outbound_records SET 商品名称=?, updated_at=? WHERE 商品编号=?", [cn, now, cleanSku]);
      }
      if (sn !== null && sn !== undefined) {
        db.run("UPDATE purchase_orders SET 货号=?, updated_at=? WHERE 商品编号=?", [cleanStr(sn), now, cleanSku]);
      }
      db.run("COMMIT;");
    } catch (e) {
      try { db.run("ROLLBACK;"); } catch (e2) { }
      throw e;
    }
    notifyDataChanged();
  }

  function batchDeletePurchaseOrders(ids) {
    if (!ids || !ids.length) return 0;
    var count = 0;
    db.run("BEGIN TRANSACTION;");
    try {
      for (var i = 0; i < ids.length; i++) {
        count += execSql("DELETE FROM purchase_orders WHERE id = ?", [ids[i]]);
      }
      db.run("COMMIT;");
    } catch (e) {
      try { db.run("ROLLBACK;"); } catch (e2) { }
      throw e;
    }
    if (count > 0) notifyDataChanged();
    return count;
  }

  function buildLookupDict() {
    var map = {};
    queryAll("SELECT 采购单号, 商品编号, 商品名称, 配送中心, 采购价格, 成本, 货号 FROM purchase_orders")
      .forEach(function (r) {
        map[cleanStr(r['采购单号']) + '|' + cleanStr(r['商品编号'])] = {
          cost: cleanFloat(r['成本']),
          purchasePrice: cleanFloat(r['采购价格']),
          sn: cleanStr(r['货号']),
          productName: cleanStr(r['商品名称']),
          center: cleanStr(r['配送中心'])
        };
      });
    return map;
  }

  // ---------- Outbound Records ----------
  function mapOutboundRow(r) {
    return {
      id: Number(r.id),
      poNumber: cleanStr(r['采购单号']),
      sku: cleanStr(r['商品编号']),
      outboundQty: cleanFloat(r['出库数量']),
      docDate: cleanStr(r['单据日期']),
      docNo: cleanStr(r['单据号']),
      orderNo: cleanStr(r['订单号']),
      productName: cleanStr(r['商品名称']),
      unitPrice: cleanFloat(r['单价']),
      settleAmount: cleanFloat(r['结算金额']),
      sn: cleanStr(r['货号']),
      cost: cleanFloat(r['成本']),
      purchasePrice: cleanFloat(r['采购价格']),
      center: cleanStr(r['配送中心']),
      matchStatus: cleanStr(r['匹配'])
    };
  }

  function getAllOutboundRecords(keyword) {
    var kw = (keyword || '').trim().toLowerCase();
    var sql = [
      "SELECT ob.id, ob.采购单号, ob.商品编号, ob.出库数量, ob.单据日期,",
      "       ob.单据号, ob.订单号, ob.商品名称, ob.单价, ob.结算金额,",
      "       po.货号, po.成本, po.采购价格, po.配送中心,",
      "       CASE WHEN po.采购单号 IS NOT NULL THEN '是' ELSE '待匹配' END AS 匹配",
      "FROM outbound_records ob",
      "LEFT JOIN purchase_orders po ON ob.采购单号 = po.采购单号 AND ob.商品编号 = po.商品编号",
      "ORDER BY ob.单据日期 DESC, ob.id DESC"
    ].join('\n');
    var list = [];
    var idx = 1;
    queryAll(sql).forEach(function (r) {
      var item = mapOutboundRow(r);
      if (kw) {
        var hit = item.poNumber.toLowerCase().indexOf(kw) >= 0 ||
          item.sku.toLowerCase().indexOf(kw) >= 0 ||
          item.productName.toLowerCase().indexOf(kw) >= 0 ||
          item.orderNo.toLowerCase().indexOf(kw) >= 0;
        if (!hit) return;
      }
      item.rowIndex = idx++;
      list.push(item);
    });
    return list;
  }

  function getOutboundById(id) {
    var r = queryOne([
      "SELECT ob.id, ob.采购单号, ob.商品编号, ob.出库数量, ob.单据日期,",
      "       ob.单据号, ob.订单号, ob.商品名称, ob.单价, ob.结算金额,",
      "       po.货号, po.成本, po.采购价格, po.配送中心,",
      "       CASE WHEN po.采购单号 IS NOT NULL THEN '是' ELSE '待匹配' END AS 匹配",
      "FROM outbound_records ob",
      "LEFT JOIN purchase_orders po ON ob.采购单号 = po.采购单号 AND ob.商品编号 = po.商品编号",
      "WHERE ob.id = ?"
    ].join('\n'), [id]);
    return r ? mapOutboundRow(r) : null;
  }

  function getOutboundByProduct(po, sku) {
    var rows = queryAll([
      "SELECT ob.id, ob.采购单号, ob.商品编号, ob.出库数量, ob.单据日期,",
      "       ob.单据号, ob.订单号, ob.商品名称, ob.单价, ob.结算金额,",
      "       po.货号, po.成本, po.采购价格, po.配送中心,",
      "       CASE WHEN po.采购单号 IS NOT NULL THEN '是' ELSE '待匹配' END AS 匹配",
      "FROM outbound_records ob",
      "LEFT JOIN purchase_orders po ON ob.采购单号 = po.采购单号 AND ob.商品编号 = po.商品编号",
      "WHERE ob.采购单号 = ? AND ob.商品编号 = ?",
      "ORDER BY ob.单据日期 DESC, ob.id DESC"
    ].join('\n'), [cleanStr(po), cleanStr(sku)]);
    return rows.map(function (r, idx) {
      var item = mapOutboundRow(r);
      item.rowIndex = idx + 1;
      return item;
    });
  }

  function getUnmatchedOutboundRecords(keyword) {
    var kw = (keyword || '').trim().toLowerCase();
    var sql = [
      "SELECT ob.id, ob.采购单号, ob.商品编号, ob.出库数量, ob.单据日期,",
      "       ob.单据号, ob.订单号, ob.商品名称, ob.单价, ob.结算金额",
      "FROM outbound_records ob",
      "WHERE NOT EXISTS (SELECT 1 FROM purchase_orders po WHERE ob.采购单号 = po.采购单号 AND ob.商品编号 = po.商品编号)",
      "ORDER BY ob.单据日期 DESC, ob.id DESC"
    ].join('\n');
    var list = [];
    var idx = 1;
    queryAll(sql).forEach(function (r) {
      var item = mapOutboundRow(r);
      item.matchStatus = '待匹配';
      item.reason = '无对应采购单';
      if (kw) {
        var hit = item.poNumber.toLowerCase().indexOf(kw) >= 0 ||
          item.sku.toLowerCase().indexOf(kw) >= 0 ||
          item.productName.toLowerCase().indexOf(kw) >= 0 ||
          item.orderNo.toLowerCase().indexOf(kw) >= 0;
        if (!hit) return;
      }
      item.rowIndex = idx++;
      list.push(item);
    });
    return list;
  }

  function findExistingOutboundForDupCheck(po, orderNo, sku) {
    var r = queryOne(
      "SELECT id, 出库数量 FROM outbound_records WHERE 采购单号=? AND 订单号=? AND 商品编号=? LIMIT 1",
      [cleanStr(po), cleanStr(orderNo), cleanStr(sku)]
    );
    return r ? { id: Number(r.id), outboundQty: cleanFloat(r['出库数量']) } : null;
  }

  function batchCreateOutboundRecords(items) {
    if (!items || !items.length) return 0;
    var now = nowLocalStr();
    var count = 0;
    db.run("BEGIN TRANSACTION;");
    try {
      for (var i = 0; i < items.length; i++) {
        var it = items[i];
        db.run(
          "INSERT INTO outbound_records (采购单号, 商品编号, 出库数量, 单据日期, 单据号, 订单号, 商品名称, 单价, 结算金额, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
          [cleanStr(it.poNumber), cleanStr(it.sku), Math.abs(cleanFloat(it.outboundQty)),
           cleanStr(it.docDate), cleanStr(it.docNo), cleanStr(it.orderNo),
           cleanStr(it.productName), cleanFloat(it.unitPrice), cleanFloat(it.settleAmount), now, now]
        );
        count++;
      }
      db.run("COMMIT;");
    } catch (e) {
      try { db.run("ROLLBACK;"); } catch (e2) { }
      throw e;
    }
    if (count > 0) notifyDataChanged();
    return count;
  }

  function updateOutboundRecord(id, updated) {
    var po = cleanStr(updated.poNumber);
    var sku = cleanStr(updated.sku);
    if (!po || !sku) throw new Error('采购单号和商品编号不能为空');
    var now = nowLocalStr();
    var changed = execSql(
      "UPDATE outbound_records SET 采购单号=?, 商品编号=?, 出库数量=?, 单据日期=?, 单据号=?, 订单号=?, 商品名称=?, 单价=?, 结算金额=?, updated_at=? WHERE id=?",
      [po, sku, Math.abs(cleanFloat(updated.outboundQty)), cleanStr(updated.docDate),
       cleanStr(updated.docNo), cleanStr(updated.orderNo), cleanStr(updated.productName),
       cleanFloat(updated.unitPrice), cleanFloat(updated.settleAmount), now, id]
    );
    if (changed <= 0) throw new Error('未找到需要更新的出库记录');
    notifyDataChanged();
  }

  function updateOutboundQty(id, newQty) {
    execSql("UPDATE outbound_records SET 出库数量=?, updated_at=? WHERE id=?", [Math.abs(cleanFloat(newQty)), nowLocalStr(), id]);
    notifyDataChanged();
  }

  function batchDeleteOutboundRecords(ids) {
    if (!ids || !ids.length) return 0;
    var count = 0;
    db.run("BEGIN TRANSACTION;");
    try {
      for (var i = 0; i < ids.length; i++) {
        count += execSql("DELETE FROM outbound_records WHERE id=?", [ids[i]]);
      }
      db.run("COMMIT;");
    } catch (e) {
      try { db.run("ROLLBACK;"); } catch (e2) { }
      throw e;
    }
    if (count > 0) notifyDataChanged();
    return count;
  }

  function deleteAllOutboundRecords() {
    var cnt = execSql("DELETE FROM outbound_records");
    if (cnt > 0) notifyDataChanged();
    return cnt;
  }

  // ---------- Product Inventory Pivot & History ----------
  function getProductInventoryByCenter(keyword, onlyNegative) {
    var poRows = queryAll("SELECT 商品编号, COALESCE(配送中心, '') AS 配送中心, SUM(实收数量) AS 采购总量 FROM purchase_orders GROUP BY 商品编号, COALESCE(配送中心, '')");
    var obRows = queryAll([
      "SELECT ob.商品编号, COALESCE(po.配送中心, '') AS 配送中心, SUM(ob.出库数量) AS 出库总量",
      "FROM outbound_records ob",
      "LEFT JOIN purchase_orders po ON ob.采购单号 = po.采购单号 AND ob.商品编号 = po.商品编号",
      "GROUP BY ob.商品编号, COALESCE(po.配送中心, '')"
    ].join('\n'));
    var metaRows = queryAll("SELECT 商品编号, MAX(商品名称) AS 商品名称 FROM purchase_orders GROUP BY 商品编号");
    var snRows = queryAll("SELECT 商品编号, 货号 FROM purchase_orders WHERE 货号 IS NOT NULL AND 货号 != ''");

    if (!poRows.length && !obRows.length) return { centers: [], rows: [] };

    var pMap = {};
    var cSet = {};
    function getOrCreate(sku) {
      if (!pMap[sku]) pMap[sku] = { sku: sku, productName: '', sn: '', centerStocks: {}, totalStock: 0 };
      return pMap[sku];
    }

    poRows.forEach(function (r) {
      var sku = cleanStr(r['商品编号']);
      var center = cleanStr(r['配送中心']) || '(未匹配)';
      var qty = cleanFloat(r['采购总量']);
      cSet[center] = true;
      var row = getOrCreate(sku);
      row.centerStocks[center] = (row.centerStocks[center] || 0) + qty;
    });

    obRows.forEach(function (r) {
      var sku = cleanStr(r['商品编号']);
      var center = cleanStr(r['配送中心']) || '(未匹配)';
      var qty = cleanFloat(r['出库总量']);
      cSet[center] = true;
      var row = getOrCreate(sku);
      row.centerStocks[center] = (row.centerStocks[center] || 0) - qty;
    });

    metaRows.forEach(function (r) {
      var sku = cleanStr(r['商品编号']);
      if (pMap[sku]) pMap[sku].productName = cleanStr(r['商品名称']);
    });

    var snMap = {};
    snRows.forEach(function (r) {
      var sku = cleanStr(r['商品编号']);
      var sn = cleanStr(r['货号']);
      if (!sn) return;
      if (!snMap[sku]) snMap[sku] = [];
      if (snMap[sku].indexOf(sn) < 0) snMap[sku].push(sn);
    });
    Object.keys(snMap).forEach(function (sku) {
      if (pMap[sku]) pMap[sku].sn = snMap[sku].join('/');
    });

    var centers = Object.keys(cSet).sort();
    var kw = (keyword || '').trim().toLowerCase();
    var rows = [];
    var idx = 1;
    Object.keys(pMap).sort().forEach(function (sku) {
      var row = pMap[sku];
      var total = 0;
      var hasNeg = false;
      centers.forEach(function (c) {
        var v = row.centerStocks[c] || 0;
        row.centerStocks[c] = v;
        total += v;
        if (v < -0.0001) hasNeg = true;
      });
      row.totalStock = total;
      if (onlyNegative && !hasNeg && total >= -0.0001) return;
      if (kw) {
        var hit = row.sku.toLowerCase().indexOf(kw) >= 0 ||
          row.productName.toLowerCase().indexOf(kw) >= 0 ||
          row.sn.toLowerCase().indexOf(kw) >= 0;
        if (!hit) return;
      }
      row.rowIndex = idx++;
      rows.push(row);
    });

    return { centers: centers, rows: rows };
  }

  function getProductHistory(sku) {
    var cleanSku = cleanStr(sku);
    var list = [];
    queryAll("SELECT id, 入库时间, 采购单号, 货号, 商品名称, 成本, 采购价格, 实收数量, 配送中心 FROM purchase_orders WHERE 商品编号=? ORDER BY 入库时间 DESC", [cleanSku])
      .forEach(function (r) {
        list.push({
          recordType: '采购',
          recordId: Number(r.id),
          time: cleanStr(r['入库时间']),
          poNumber: cleanStr(r['采购单号']),
          orderNo: '',
          sn: cleanStr(r['货号']),
          productName: cleanStr(r['商品名称']),
          cost: cleanFloat(r['成本']),
          purchasePrice: cleanFloat(r['采购价格']),
          qty: cleanFloat(r['实收数量']),
          center: cleanStr(r['配送中心'])
        });
      });

    queryAll([
      "SELECT ob.id, ob.单据日期, ob.采购单号, ob.订单号, po.货号, ob.商品名称, po.成本, po.采购价格, ob.出库数量, po.配送中心",
      "FROM outbound_records ob",
      "LEFT JOIN purchase_orders po ON ob.采购单号 = po.采购单号 AND ob.商品编号 = po.商品编号",
      "WHERE ob.商品编号 = ? ORDER BY ob.单据日期 DESC"
    ].join('\n'), [cleanSku]).forEach(function (r) {
      list.push({
        recordType: '出库',
        recordId: Number(r.id),
        time: cleanStr(r['单据日期']),
        poNumber: cleanStr(r['采购单号']),
        orderNo: cleanStr(r['订单号']),
        sn: cleanStr(r['货号']),
        productName: cleanStr(r['商品名称']),
        cost: cleanFloat(r['成本']),
        purchasePrice: cleanFloat(r['采购价格']),
        qty: cleanFloat(r['出库数量']),
        center: cleanStr(r['配送中心'])
      });
    });

    list.sort(function (a, b) {
      return (b.time || '').localeCompare(a.time || '');
    });
    list.forEach(function (x, i) { x.rowIndex = i + 1; });
    return list;
  }

  global.PomDb = {
    cleanStr: cleanStr,
    cleanFloat: cleanFloat,
    computeUniqueKey: computeUniqueKey,
    formatSize: formatSize,
    nowStamp: nowStamp,
    gunzipIfNeeded: gunzipIfNeeded,
    gzipBytes: gzipBytes,
    init: init,
    onDataChanged: onDataChanged,
    getDbSummary: getDbSummary,
    validateDbBytes: validateDbBytes,
    replaceDatabaseFromBytes: replaceDatabaseFromBytes,
    exportDbBytes: exportDbBytes,
    exportDbGzBytes: exportDbGzBytes,
    saveLocalSafetyBackup: saveLocalSafetyBackup,
    listLocalBackups: listLocalBackups,
    deleteLocalBackup: deleteLocalBackup,
    importPurchaseOrders: importPurchaseOrders,
    getPurchaseDiff: getPurchaseDiff,
    getAllPurchasesWithStock: getAllPurchasesWithStock,
    getPurchaseOrderById: getPurchaseOrderById,
    getPurchaseOrderByPoSku: getPurchaseOrderByPoSku,
    getCandidatePurchasesBySku: getCandidatePurchasesBySku,
    searchPurchaseOrdersForOutbound: searchPurchaseOrdersForOutbound,
    updatePurchaseOrder: updatePurchaseOrder,
    updatePurchaseField: updatePurchaseField,
    updatePurchaseCostAndSnByPoSku: updatePurchaseCostAndSnByPoSku,
    batchUpdateProductMeta: batchUpdateProductMeta,
    batchDeletePurchaseOrders: batchDeletePurchaseOrders,
    buildLookupDict: buildLookupDict,
    getAllOutboundRecords: getAllOutboundRecords,
    getOutboundById: getOutboundById,
    getOutboundByProduct: getOutboundByProduct,
    getUnmatchedOutboundRecords: getUnmatchedOutboundRecords,
    findExistingOutboundForDupCheck: findExistingOutboundForDupCheck,
    batchCreateOutboundRecords: batchCreateOutboundRecords,
    updateOutboundRecord: updateOutboundRecord,
    updateOutboundQty: updateOutboundQty,
    batchDeleteOutboundRecords: batchDeleteOutboundRecords,
    deleteAllOutboundRecords: deleteAllOutboundRecords,
    getProductInventoryByCenter: getProductInventoryByCenter,
    getProductHistory: getProductHistory
  };
})(typeof window !== 'undefined' ? window : globalThis);
