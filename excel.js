(function (global) {
  'use strict';

  var ID_KEYS = ['订单号', '单号', '编号', '编码', '货号', 'SKU', 'ID'];

  function isIdColumn(colName) {
    if (!colName) return false;
    var upper = String(colName).toUpperCase();
    for (var i = 0; i < ID_KEYS.length; i++) {
      if (upper.indexOf(ID_KEYS[i].toUpperCase()) >= 0) return true;
    }
    return false;
  }

  function formatDateVal(d) {
    if (!(d instanceof Date) || isNaN(d.getTime())) return '';
    function p(n) { return (n < 10 ? '0' : '') + n; }
    var datePart = d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
    if (d.getHours() === 0 && d.getMinutes() === 0 && d.getSeconds() === 0) return datePart;
    return datePart + ' ' + p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
  }

  function formatCellValue(val, colName) {
    if (val === null || val === undefined) return '';
    if (val instanceof Date) return formatDateVal(val);
    if (isIdColumn(colName)) return global.PomDb.cleanStr(val);
    if (typeof val === 'number') return global.PomDb.cleanStr(val);
    return String(val).trim();
  }

  function readExcelArrayBuffer(arrayBuffer) {
    var XLSX = global.XLSX;
    if (!XLSX) throw new Error('Excel 解析库 (xlsx.full.min.js) 尚未加载');
    var wb = XLSX.read(new Uint8Array(arrayBuffer), { type: 'array', cellDates: true });
    if (!wb.SheetNames || !wb.SheetNames.length) throw new Error('Excel 文件中没有工作表');
    var ws = wb.Sheets[wb.SheetNames[0]];
    var aoa = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '', raw: true });
    var nonEmpty = aoa.filter(function (row) {
      return Array.isArray(row) && row.some(function (c) { return c !== '' && c !== null && c !== undefined; });
    });
    if (!nonEmpty.length) return { columns: [], rows: [] };

    var rawHeaders = nonEmpty[0];
    var maxCols = 0;
    nonEmpty.forEach(function (r) { if (r.length > maxCols) maxCols = r.length; });

    var columns = [];
    var used = {};
    for (var c = 0; c < maxCols; c++) {
      var h = c < rawHeaders.length ? String(rawHeaders[c] == null ? '' : rawHeaders[c]).trim() : '';
      if (!h) h = 'Unnamed_' + c;
      var base = h;
      var dup = 1;
      while (used[h]) { h = base + '_' + (dup++); }
      used[h] = true;
      columns.push(h);
    }

    var rows = [];
    for (var r = 1; r < nonEmpty.length; r++) {
      var rowArr = nonEmpty[r];
      var obj = {};
      for (var ci = 0; ci < columns.length; ci++) {
        var cname = columns[ci];
        obj[cname] = formatCellValue(ci < rowArr.length ? rowArr[ci] : '', cname);
      }
      rows.push(obj);
    }
    return { columns: columns, rows: rows };
  }

  function writeExcelBytes(columns, rows, numericCols) {
    var XLSX = global.XLSX;
    if (!XLSX) throw new Error('Excel 库尚未加载');
    var numSet = {};
    (numericCols || []).forEach(function (c) { numSet[c] = true; });

    var aoa = [columns];
    rows.forEach(function (row) {
      aoa.push(columns.map(function (c) {
        var v = row[c];
        if (v === null || v === undefined) return '';
        if (!isIdColumn(c) && numSet[c] && v !== '' && isFinite(Number(v))) return Number(v);
        return String(v);
      }));
    });

    var ws = XLSX.utils.aoa_to_sheet(aoa);
    // Force text type & '@' number format on all ID columns
    for (var r = 1; r <= rows.length; r++) {
      for (var c = 0; c < columns.length; c++) {
        if (!isIdColumn(columns[c])) continue;
        var addr = XLSX.utils.encode_cell({ r: r, c: c });
        var cell = ws[addr];
        if (cell) {
          cell.t = 's';
          cell.v = String(cell.v == null ? '' : cell.v);
          cell.z = '@';
        }
      }
    }

    var wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Sheet1');
    return XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  }

  function triggerDownload(bytes, filename, mime) {
    var blob = new Blob([bytes], { type: mime || 'application/octet-stream' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () {
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    }, 500);
  }

  function autoMatchPurchaseColumns(headers) {
    var searchMap = {
      '采购单号': ['采购单号', '订单号'],
      '商品编号': ['商品编号', '商品编码', 'SKU'],
      '商品名称': ['商品名称', '品名', '名称'],
      '配送中心': ['配送中心', '配送中心名称'],
      '实收数量': ['实收数量', '收货数量', '入库数量'],
      '采购价格': ['采购价格', '单价', '价格'],
      '成本': ['成本', '成本价'],
      '订购时间': ['订购时间', '下单时间', '创建时间'],
      '入库时间': ['入库时间', '收货时间'],
      '货号': ['货号']
    };
    var colMap = {};
    Object.keys(searchMap).forEach(function (target) {
      var aliases = searchMap[target];
      var found = null;
      for (var i = 0; i < aliases.length; i++) {
        for (var j = 0; j < headers.length; j++) {
          if (String(headers[j]).trim() === aliases[i]) { found = headers[j]; break; }
        }
        if (found) break;
      }
      if (found) colMap[target] = found;
    });
    return colMap;
  }

  function buildPurchasePreviewRows(table, colMap) {
    var db = global.PomDb;
    return table.rows.map(function (src, i) {
      function gs(target) {
        var c = colMap[target];
        return c ? db.cleanStr(src[c]) : '';
      }
      function gn(target) {
        var c = colMap[target];
        return c ? db.cleanFloat(src[c]) : 0;
      }
      return {
        rowIndex: i + 1,
        poNumber: gs('采购单号'),
        sku: gs('商品编号'),
        productName: gs('商品名称'),
        center: gs('配送中心'),
        receivedQty: gn('实收数量'),
        purchasePrice: gn('采购价格'),
        cost: gn('成本'),
        orderTime: gs('订购时间'),
        inboundTime: gs('入库时间'),
        sn: gs('货号')
      };
    });
  }

  function matchReconciliationColumns(headers) {
    var poCol = null, skuCol = null;
    var poAliases = ['采购单号', '采购订单号', '订单号'];
    var skuAliases = ['商品编码', '商品编号', 'SKU', '货号'];
    headers.forEach(function (h) {
      var t = String(h).trim();
      if (!poCol && poAliases.indexOf(t) >= 0) poCol = h;
      else if (!skuCol && skuAliases.indexOf(t) >= 0) skuCol = h;
    });
    return { poCol: poCol, skuCol: skuCol };
  }

  function buildCrc32Table() {
    var table = new Uint32Array(256);
    for (var i = 0; i < 256; i++) {
      var c = i;
      for (var k = 0; k < 8; k++) {
        c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
      }
      table[i] = c >>> 0;
    }
    return table;
  }

  var CRC32_TABLE = buildCrc32Table();

  function crc32(bytes) {
    var c = 0xffffffff;
    for (var i = 0; i < bytes.length; i++) {
      c = CRC32_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    }
    return (c ^ 0xffffffff) >>> 0;
  }

  function createZipBytes(files) {
    var encoder = new TextEncoder();
    var now = new Date();
    var dosTime = ((now.getHours() & 0x1f) << 11) | ((now.getMinutes() & 0x3f) << 5) | ((now.getSeconds() >> 1) & 0x1f);
    var dosDate = (((Math.max(1980, now.getFullYear()) - 1980) & 0x7f) << 9) | (((now.getMonth() + 1) & 0x0f) << 5) | (now.getDate() & 0x1f);

    var localChunks = [];
    var centralChunks = [];
    var offset = 0;

    files.forEach(function (file) {
      var nameBytes = encoder.encode(file.name);
      var data = file.bytes instanceof Uint8Array ? file.bytes : new Uint8Array(file.bytes);
      var crc = crc32(data);

      var lfh = new Uint8Array(30 + nameBytes.length);
      var lv = new DataView(lfh.buffer);
      lv.setUint32(0, 0x04034b50, true);
      lv.setUint16(4, 20, true);
      lv.setUint16(6, 0x0800, true); // UTF-8 filename flag
      lv.setUint16(8, 0, true);      // Store
      lv.setUint16(10, dosTime, true);
      lv.setUint16(12, dosDate, true);
      lv.setUint32(14, crc, true);
      lv.setUint32(18, data.length, true);
      lv.setUint32(22, data.length, true);
      lv.setUint16(26, nameBytes.length, true);
      lv.setUint16(28, 0, true);
      lfh.set(nameBytes, 30);

      var cdh = new Uint8Array(46 + nameBytes.length);
      var cv = new DataView(cdh.buffer);
      cv.setUint32(0, 0x02014b50, true);
      cv.setUint16(4, 20, true);
      cv.setUint16(6, 20, true);
      cv.setUint16(8, 0x0800, true);
      cv.setUint16(10, 0, true);
      cv.setUint16(12, dosTime, true);
      cv.setUint16(14, dosDate, true);
      cv.setUint32(16, crc, true);
      cv.setUint32(20, data.length, true);
      cv.setUint32(24, data.length, true);
      cv.setUint16(28, nameBytes.length, true);
      cv.setUint16(30, 0, true);
      cv.setUint16(32, 0, true);
      cv.setUint16(34, 0, true);
      cv.setUint16(36, 0, true);
      cv.setUint32(38, 0, true);
      cv.setUint32(42, offset, true);
      cdh.set(nameBytes, 46);

      localChunks.push(lfh, data);
      centralChunks.push(cdh);
      offset += lfh.length + data.length;
    });

    var cdSize = centralChunks.reduce(function (s, c) { return s + c.length; }, 0);
    var eocd = new Uint8Array(22);
    var ev = new DataView(eocd.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(4, 0, true);
    ev.setUint16(6, 0, true);
    ev.setUint16(8, files.length, true);
    ev.setUint16(10, files.length, true);
    ev.setUint32(12, cdSize, true);
    ev.setUint32(16, offset, true);
    ev.setUint16(20, 0, true);

    var out = new Uint8Array(offset + cdSize + eocd.length);
    var pos = 0;
    localChunks.concat(centralChunks).concat([eocd]).forEach(function (chunk) {
      out.set(chunk, pos);
      pos += chunk.length;
    });
    return out;
  }

  global.PomExcel = {
    isIdColumn: isIdColumn,
    readExcelArrayBuffer: readExcelArrayBuffer,
    writeExcelBytes: writeExcelBytes,
    createZipBytes: createZipBytes,
    triggerDownload: triggerDownload,
    autoMatchPurchaseColumns: autoMatchPurchaseColumns,
    buildPurchasePreviewRows: buildPurchasePreviewRows,
    matchReconciliationColumns: matchReconciliationColumns
  };
})(typeof window !== 'undefined' ? window : globalThis);
