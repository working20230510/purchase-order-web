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
    var rawBytes = new Uint8Array(arrayBuffer.slice(0));
    var wb = XLSX.read(rawBytes, { type: 'array', cellDates: true });
    if (!wb.SheetNames || !wb.SheetNames.length) throw new Error('Excel 文件中没有工作表');
    var ws = wb.Sheets[wb.SheetNames[0]];
    var ref = ws['!ref'] ? XLSX.utils.decode_range(ws['!ref']) : { s: { c: 0, r: 0 }, e: { c: 0, r: 0 } };
    var aoa = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '', raw: true });
    var nonEmptyEntries = [];
    for (var ri = 0; ri < aoa.length; ri++) {
      var rowArr = aoa[ri];
      if (Array.isArray(rowArr) && rowArr.some(function (c) { return c !== '' && c !== null && c !== undefined; })) {
        nonEmptyEntries.push({ excelRow: ref.s.r + ri + 1, cells: rowArr });
      }
    }
    if (!nonEmptyEntries.length) return { columns: [], rows: [], colIndices: {}, dataExcelRows: [] };

    var rawHeaders = nonEmptyEntries[0].cells;
    var headerExcelRow = nonEmptyEntries[0].excelRow;
    var maxCols = 0;
    nonEmptyEntries.forEach(function (entry) { if (entry.cells.length > maxCols) maxCols = entry.cells.length; });

    var columns = [];
    var colIndices = {};
    var used = {};
    for (var c = 0; c < maxCols; c++) {
      var h = c < rawHeaders.length ? String(rawHeaders[c] == null ? '' : rawHeaders[c]).trim() : '';
      if (!h) h = 'Unnamed_' + c;
      var base = h;
      var dup = 1;
      while (used[h]) { h = base + '_' + (dup++); }
      used[h] = true;
      columns.push(h);
      colIndices[h] = ref.s.c + c;
    }

    var rows = [];
    var dataExcelRows = [];
    for (var r = 1; r < nonEmptyEntries.length; r++) {
      var rowArr2 = nonEmptyEntries[r].cells;
      var obj = {};
      for (var ci = 0; ci < columns.length; ci++) {
        var cname = columns[ci];
        obj[cname] = formatCellValue(ci < rowArr2.length ? rowArr2[ci] : '', cname);
      }
      rows.push(obj);
      dataExcelRows.push(nonEmptyEntries[r].excelRow);
    }

    var sourceSheetPath = null;
    var isXlsxZip = rawBytes.length >= 2 && rawBytes[0] === 0x50 && rawBytes[1] === 0x4b;
    if (isXlsxZip && XLSX.CFB) {
      try {
        var pkg = XLSX.CFB.read(rawBytes, { type: 'array' });
        sourceSheetPath = findFirstSheetPathFromCfb(pkg, XLSX.CFB);
      } catch (e) {
        sourceSheetPath = null;
      }
    }

    return {
      columns: columns,
      rows: rows,
      sourceXlsxBytes: sourceSheetPath ? rawBytes : null,
      sourceSheetPath: sourceSheetPath,
      headerExcelRow: headerExcelRow,
      colIndices: colIndices,
      dataExcelRows: dataExcelRows
    };
  }

  function findFirstSheetPathFromCfb(pkg, CFB) {
    var dec = new TextDecoder('utf-8');
    var wbEntry = CFB.find(pkg, '/xl/workbook.xml');
    if (!wbEntry || !wbEntry.content) {
      return CFB.find(pkg, '/xl/worksheets/sheet1.xml') ? 'xl/worksheets/sheet1.xml' : null;
    }
    var wbXml = dec.decode(new Uint8Array(wbEntry.content));
    var sheetMatch = wbXml.match(/<sheet\b[^>]*>/);
    if (sheetMatch) {
      var ridMatch = sheetMatch[0].match(/\br:id="([^"]+)"/) || sheetMatch[0].match(/\bid="([^"]+)"/);
      if (ridMatch) {
        var relId = ridMatch[1];
        var relsEntry = CFB.find(pkg, '/xl/_rels/workbook.xml.rels');
        if (relsEntry && relsEntry.content) {
          var relsXml = dec.decode(new Uint8Array(relsEntry.content));
          var relRegex = /<Relationship\b[^>]*>/g;
          var rm;
          while ((rm = relRegex.exec(relsXml)) !== null) {
            var idM = rm[0].match(/\bId="([^"]+)"/);
            var tgtM = rm[0].match(/\bTarget="([^"]+)"/);
            if (idM && tgtM && idM[1] === relId) {
              var tgt = tgtM[1].replace(/\\/g, '/').replace(/^\/+/, '');
              if (tgt.toLowerCase().indexOf('xl/') !== 0) tgt = 'xl/' + tgt;
              if (CFB.find(pkg, '/' + tgt)) return tgt;
            }
          }
        }
      }
    }
    return CFB.find(pkg, '/xl/worksheets/sheet1.xml') ? 'xl/worksheets/sheet1.xml' : null;
  }

  function parseColIndex(cellRef) {
    var col = 0;
    for (var i = 0; i < cellRef.length; i++) {
      var code = cellRef.charCodeAt(i);
      if (code >= 65 && code <= 90) col = col * 26 + (code - 64);
      else if (code >= 97 && code <= 122) col = col * 26 + (code - 96);
      else break;
    }
    return Math.max(0, col - 1);
  }

  function indexToColLetters(zeroBased) {
    var s = '';
    var n = zeroBased + 1;
    while (n > 0) {
      var rem = (n - 1) % 26;
      s = String.fromCharCode(65 + rem) + s;
      n = Math.floor((n - 1) / 26);
    }
    return s;
  }

  function stripInvalidXmlChars(text) {
    return String(text == null ? '' : text).replace(/[^\x09\x0A\x0D\x20-\uD7FF\uE000-\uFFFD]/g, '');
  }

  function escapeXml(text) {
    return stripInvalidXmlChars(text)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function buildCellXml(cellRef, styleAttrVal, value, asNumber) {
    var sPart = styleAttrVal ? (' s="' + styleAttrVal + '"') : '';
    var safe = stripInvalidXmlChars(value == null ? '' : String(value));
    if (asNumber && safe !== '' && isFinite(Number(safe))) {
      return '<c r="' + cellRef + '"' + sPart + '><v>' + Number(safe) + '</v></c>';
    }
    if (safe !== '') {
      var spaceAttr = (/^\s|\s$/.test(safe)) ? ' xml:space="preserve"' : '';
      return '<c r="' + cellRef + '"' + sPart + ' t="inlineStr"><is><t' + spaceAttr + '>' + escapeXml(safe) + '</t></is></c>';
    }
    return '<c r="' + cellRef + '"' + sPart + '/>';
  }

  function upsertCellInRowInner(innerXml, colIdx, rowNum, value, asNumber, fallbackStyle, stateRef) {
    var cellRef = indexToColLetters(colIdx) + rowNum;
    var cellRe = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
    var m;
    var replaceStart = -1;
    var replaceEnd = -1;
    var insertAt = -1;
    var styleVal = fallbackStyle;

    while ((m = cellRe.exec(innerXml)) !== null) {
      var attrs = m[1] || '';
      var rm = attrs.match(/\br="([^"]+)"/);
      if (!rm) continue;
      var curCol = parseColIndex(rm[1]);
      if (curCol === colIdx) {
        replaceStart = m.index;
        replaceEnd = m.index + m[0].length;
        var sm = attrs.match(/\bs="([^"]+)"/);
        if (sm) styleVal = sm[1];
        if (m[2] && /<f\b/.test(m[2])) stateRef.removedFormula = true;
        break;
      }
      if (curCol > colIdx) {
        insertAt = m.index;
        break;
      }
    }

    var newXml = buildCellXml(cellRef, styleVal, value, asNumber);
    if (replaceStart >= 0) {
      return innerXml.slice(0, replaceStart) + newXml + innerXml.slice(replaceEnd);
    }
    if (insertAt >= 0) {
      return innerXml.slice(0, insertAt) + newXml + innerXml.slice(insertAt);
    }
    return innerXml + newXml;
  }

  function getFallbackRowStyleFromXml(rowOpenTag, innerXml) {
    var lastStyle = null;
    var sm = null;
    var cStyleRe = /<c\b[^>]*\bs="([^"]+)"/g;
    while ((sm = cStyleRe.exec(innerXml)) !== null) {
      lastStyle = sm[1];
    }
    if (lastStyle) return lastStyle;
    var rsm = rowOpenTag.match(/\bs="([^"]+)"/);
    return rsm ? rsm[1] : null;
  }

  function exportReconciliationBytes(sourceTable, baseColumns, rows) {
    var XLSX = global.XLSX;
    if (sourceTable && sourceTable.sourceXlsxBytes && sourceTable.sourceSheetPath && XLSX && XLSX.CFB &&
        rows && rows.some(function (r) { return r.excelRow > 0; })) {
      try {
        var pkg = XLSX.CFB.read(new Uint8Array(sourceTable.sourceXlsxBytes), { type: 'array' });
        var sheetEntry = XLSX.CFB.find(pkg, '/' + sourceTable.sourceSheetPath);
        if (sheetEntry && sheetEntry.content) {
          var dec = new TextDecoder('utf-8');
          var enc = new TextEncoder();
          var xml = dec.decode(new Uint8Array(sheetEntry.content));

          var maxColInSheet = Math.max(0, (sourceTable.columns ? sourceTable.columns.length : 1) - 1);
          var cRefRe = /<c\b[^>]*\br="([A-Za-z]+)\d+"/g;
          var cm;
          while ((cm = cRefRe.exec(xml)) !== null) {
            maxColInSheet = Math.max(maxColInSheet, parseColIndex(cm[1] + '1'));
          }

          var colIndices = sourceTable.colIndices || {};
          var nextAppend = maxColInSheet + 1;
          var appendCost = !Object.prototype.hasOwnProperty.call(colIndices, '成本');
          var costCol = appendCost ? nextAppend++ : colIndices['成本'];
          var appendSn = !Object.prototype.hasOwnProperty.call(colIndices, '货号');
          var snCol = appendSn ? nextAppend++ : colIndices['货号'];

          var rowMap = {};
          rows.forEach(function (r) {
            if (r.excelRow > 0) rowMap[r.excelRow] = r;
          });

          var stateRef = { removedFormula: false };
          var rowRe = /(<row\b[^>]*\br="(\d+)"[^>]*>)([\s\S]*?)<\/row>/g;
          xml = xml.replace(rowRe, function (full, openTag, rNumStr, inner) {
            var rNum = parseInt(rNumStr, 10);
            if (rNum === sourceTable.headerExcelRow) {
              if (!appendCost && !appendSn) return full;
              var hdrStyle = getFallbackRowStyleFromXml(openTag, inner);
              var newHdrInner = inner;
              if (appendCost) newHdrInner = upsertCellInRowInner(newHdrInner, costCol, rNum, '成本', false, hdrStyle, stateRef);
              if (appendSn) newHdrInner = upsertCellInRowInner(newHdrInner, snCol, rNum, '货号', false, hdrStyle, stateRef);
              return openTag + newHdrInner + '</row>';
            }
            var rec = rowMap[rNum];
            if (!rec) return full;

            var rowStyle = getFallbackRowStyleFromXml(openTag, inner);
            var newInner = inner;
            (baseColumns || []).forEach(function (colName) {
              if (colName === '成本' || colName === '货号') return;
              if (!Object.prototype.hasOwnProperty.call(colIndices, colName)) return;
              var newVal = (rec.cells && rec.cells[colName] != null) ? String(rec.cells[colName]) : '';
              var origVal = (rec.origCells && rec.origCells[colName] != null) ? String(rec.origCells[colName]) : '';
              if (newVal !== origVal) {
                newInner = upsertCellInRowInner(newInner, colIndices[colName], rNum, newVal, false, rowStyle, stateRef);
              }
            });

            newInner = upsertCellInRowInner(newInner, costCol, rNum, rec.matchedCost || '', true, rowStyle, stateRef);
            newInner = upsertCellInRowInner(newInner, snCol, rNum, rec.matchedSn || '', false, rowStyle, stateRef);
            return openTag + newInner + '</row>';
          });

          var highestCol = Math.max(costCol, snCol);
          xml = xml.replace(/(<dimension\b[^>]*\bref=")([A-Za-z]+\d+:)([A-Za-z]+)(\d+")/, function (m, p1, p2, endC, endR) {
            var oldEndCol = parseColIndex(endC + '1');
            return highestCol > oldEndCol ? (p1 + p2 + indexToColLetters(highestCol) + endR) : m;
          });

          var updatedBytes = enc.encode(xml);
          sheetEntry.content = updatedBytes;
          sheetEntry.size = updatedBytes.length;

          if (stateRef.removedFormula && XLSX.CFB.utils && XLSX.CFB.utils.rm) {
            try { XLSX.CFB.utils.rm(pkg, '/xl/calcChain.xml'); } catch (e2) { }
          }
          return new Uint8Array(XLSX.CFB.write(pkg, { fileType: 'zip', type: 'array' }));
        }
      } catch (err) {
        // Fallback to standard export if source XML cannot be patched
      }
    }

    var cols = (baseColumns || []).slice();
    if (cols.indexOf('成本') < 0) cols.push('成本');
    if (cols.indexOf('货号') < 0) cols.push('货号');
    var outRows = (rows || []).map(function (r) {
      var obj = {};
      cols.forEach(function (c) {
        if (c === '成本') obj[c] = r.matchedCost;
        else if (c === '货号') obj[c] = r.matchedSn;
        else obj[c] = (r.cells && r.cells[c]) || '';
      });
      return obj;
    });
    return writeExcelBytes(cols, outRows, ['成本']);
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
    exportReconciliationBytes: exportReconciliationBytes,
    createZipBytes: createZipBytes,
    triggerDownload: triggerDownload,
    autoMatchPurchaseColumns: autoMatchPurchaseColumns,
    buildPurchasePreviewRows: buildPurchasePreviewRows,
    matchReconciliationColumns: matchReconciliationColumns
  };
})(typeof window !== 'undefined' ? window : globalThis);
