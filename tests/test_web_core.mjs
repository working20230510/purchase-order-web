import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const webDir = path.resolve('D:\\DSH_app\\采购单管理工具Web');

// Load vendor libs and project scripts into globalThis
const initSqlJs = require(path.join(webDir, 'vendor', 'sql-wasm.js'));
globalThis.XLSX = require(path.join(webDir, 'vendor', 'xlsx.full.min.js'));

for (const file of ['md5.js', 'db.js', 'excel.js', 'cloud.js']) {
  const code = fs.readFileSync(path.join(webDir, file), 'utf8');
  vm.runInThisContext(code, { filename: file });
}

// Simple localStorage polyfill for cloud.js
const lsStore = new Map();
globalThis.localStorage = {
  getItem: (k) => (lsStore.has(k) ? lsStore.get(k) : null),
  setItem: (k, v) => { lsStore.set(k, String(v)); },
  removeItem: (k) => { lsStore.delete(k); }
};

async function run() {
  const SQL = await initSqlJs({
    locateFile: (f) => path.join(webDir, 'vendor', f)
  });

  await PomDb.init(SQL);

  // 1. MD5 parity check against Node/OpenSSL crypto MD5
  const md5 = (s) => crypto.createHash('md5').update(Buffer.from(s, 'utf8')).digest('hex');
  assert.equal(PomMd5.md5Utf8('1|23'), md5('1|23'));
  assert.notEqual(PomDb.computeUniqueKey('1', '23'), PomDb.computeUniqueKey('12', '3'));
  assert.equal(PomMd5.md5Utf8('采购单|商品'), md5('采购单|商品'));

  // 2. Inventory & cascade tests
  const imp = PomDb.importPurchaseOrders([
    { poNumber: 'PA1', sku: 'SKU_A', productName: 'A品', center: '上海', receivedQty: 1, purchasePrice: 10, cost: 8, sn: 'SN-A1' },
    { poNumber: 'PA2', sku: 'SKU_A', productName: 'A品', center: '上海', receivedQty: 1, purchasePrice: 10, cost: 8, sn: 'SN-A2' },
    { poNumber: 'PB1', sku: 'SKU_B', productName: 'B品', center: '北京', receivedQty: 2, cost: 5, sn: 'SN-B' },
    { poNumber: 'PB2', sku: 'SKU_B', productName: 'B品', center: '北京', receivedQty: 2, cost: 5, sn: 'SN-B' },
    { poNumber: 'PB3', sku: 'SKU_B', productName: 'B品', center: '北京', receivedQty: 2, cost: 5, sn: 'SN-B' },
    { poNumber: 'PB4', sku: 'SKU_B', productName: 'B品', center: '北京', receivedQty: 2, cost: 5, sn: 'SN-B' },
    { poNumber: 'PB5', sku: 'SKU_B', productName: 'B品', center: '北京', receivedQty: 2, cost: 5, sn: 'SN-B' }
  ]);
  assert.equal(imp.newCount, 7);

  PomDb.batchCreateOutboundRecords([
    { poNumber: 'PA1', sku: 'SKU_A', outboundQty: 1, orderNo: '3579403014746441' },
    { poNumber: 'PA2', sku: 'SKU_A', outboundQty: 1, orderNo: '3579403014746442' },
    { poNumber: 'PB1', sku: 'SKU_B', outboundQty: 9, orderNo: 'ORD-B' },
    { poNumber: 'WRONG_PO', sku: 'SKU_A', outboundQty: 1, orderNo: 'ORD-UNMATCHED' }
  ]);

  let inv = PomDb.getProductInventoryByCenter();
  assert.equal(inv.rows.find((r) => r.sku === 'SKU_A').centerStocks['上海'], 0);
  assert.equal(inv.rows.find((r) => r.sku === 'SKU_B').centerStocks['北京'], 1);

  // Fix unmatched -> updates inventory to -1
  const unmatched = PomDb.getUnmatchedOutboundRecords();
  assert.equal(unmatched.length, 1);
  assert.equal(PomDb.getCandidatePurchasesBySku('SKU_A').length, 2);
  const u = unmatched[0];
  u.poNumber = 'PA1';
  PomDb.updateOutboundRecord(u.id, u);
  assert.equal(PomDb.getUnmatchedOutboundRecords().length, 0);
  inv = PomDb.getProductInventoryByCenter();
  assert.equal(inv.rows.find((r) => r.sku === 'SKU_A').centerStocks['上海'], -1);

  // Rename PO with cascade
  const pa1 = PomDb.getPurchaseOrderByPoSku('PA1', 'SKU_A');
  pa1.poNumber = 'PA1_RENAMED';
  PomDb.updatePurchaseOrder(pa1.id, pa1, true);
  assert.equal(PomDb.getUnmatchedOutboundRecords().length, 0);
  assert.equal(PomDb.getOutboundByProduct('PA1_RENAMED', 'SKU_A').length, 2);
  const orderHits = PomDb.getAllPurchasesWithStock('', '', '', '3579403014746441');
  assert.equal(orderHits.length, 1);
  assert.equal(orderHits[0].poNumber, 'PA1_RENAMED');

  // 3. Real Excel sample reading + 16-digit text export roundtrip
  const sampleDir = 'D:\\DSH_app\\采购单管理工具\\测试文档';
  if (fs.existsSync(sampleDir)) {
    for (const fname of fs.readdirSync(sampleDir)) {
      if (!fname.endsWith('.xlsx')) continue;
      const buf = fs.readFileSync(path.join(sampleDir, fname));
      const tbl = PomExcel.readExcelArrayBuffer(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
      assert.ok(tbl.columns.length > 0, `No columns in ${fname}`);
    }
  }
  const xlsxOut = PomExcel.writeExcelBytes(
    ['采购单号', '订单号', '成本'],
    [{ 采购单号: 'PA1_RENAMED', 订单号: '3579403014746441', 成本: '8' }],
    ['成本']
  );
  const parsedBack = PomExcel.readExcelArrayBuffer(xlsxOut);
  assert.equal(parsedBack.rows[0]['订单号'], '3579403014746441');

  // Style-preserving reconciliation export check (custom fill #FFFFFF00 on A2)
  const pkgStyled = XLSX.CFB.read(new Uint8Array(xlsxOut), { type: 'array' });
  const stEnt = XLSX.CFB.find(pkgStyled, '/xl/styles.xml');
  stEnt.content = new TextEncoder().encode('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="1"><font><sz val="11"/><name val="Microsoft YaHei UI"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFFFF00"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="0" fillId="2" borderId="0" xfId="0" applyFill="1"/></cellXfs></styleSheet>');
  stEnt.size = stEnt.content.length;
  const shEnt = XLSX.CFB.find(pkgStyled, '/xl/worksheets/sheet1.xml');
  const shStr = new TextDecoder().decode(new Uint8Array(shEnt.content)).replace('r="A2"', 'r="A2" s="1"');
  shEnt.content = new TextEncoder().encode(shStr);
  shEnt.size = shEnt.content.length;
  const styledBuf = new Uint8Array(XLSX.CFB.write(pkgStyled, { fileType: 'zip', type: 'array' }));
  const styledTbl = PomExcel.readExcelArrayBuffer(styledBuf.buffer.slice(styledBuf.byteOffset, styledBuf.byteOffset + styledBuf.byteLength));
  const styledOut = PomExcel.exportReconciliationBytes(styledTbl, styledTbl.columns, [{
    excelRow: styledTbl.dataExcelRows[0],
    cells: Object.assign({}, styledTbl.rows[0]),
    origCells: Object.assign({}, styledTbl.rows[0]),
    matchedCost: '99.5',
    matchedSn: 'SN-WEB-STYLE'
  }]);
  const pkgOut = XLSX.CFB.read(new Uint8Array(styledOut), { type: 'array' });
  const outStyles = new TextDecoder().decode(new Uint8Array(XLSX.CFB.find(pkgOut, '/xl/styles.xml').content));
  const outSheet = new TextDecoder().decode(new Uint8Array(XLSX.CFB.find(pkgOut, '/xl/worksheets/sheet1.xml').content));
  assert.ok(outStyles.includes('FFFFFF00'));
  assert.ok(outSheet.includes('r="A2" s="1"'));
  const styledBack = PomExcel.readExcelArrayBuffer(styledOut.buffer.slice(styledOut.byteOffset, styledOut.byteOffset + styledOut.byteLength));
  assert.equal(styledBack.rows[0]['成本'], '99.5');
  assert.equal(styledBack.rows[0]['货号'], 'SN-WEB-STYLE');

  const zipOut = PomExcel.createZipBytes([
    { name: '全部采购单_test.xlsx', bytes: xlsxOut },
    { name: '全部出库单_test.xlsx', bytes: xlsxOut }
  ]);
  assert.equal(zipOut[0], 0x50);
  assert.equal(zipOut[1], 0x4b);
  assert.ok(Buffer.from(zipOut).includes(Buffer.from('全部采购单_test.xlsx', 'utf8')));
  assert.ok(Buffer.from(zipOut).includes(Buffer.from('全部出库单_test.xlsx', 'utf8')));

  // 4. Mock GitHub REST API cloud sync end-to-end
  const ghFiles = new Map();
  const server = http.createServer((req, res) => {
    const urlPath = req.url.split('?')[0];
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const bodyStr = Buffer.concat(chunks).toString('utf8');
      if (req.method === 'GET' && urlPath === '/repos/u/r') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ private: true, default_branch: 'main', permissions: { push: true } }));
      } else if (req.method === 'GET' && urlPath === '/repos/u/r/branches/main') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ name: 'main' }));
      } else if (req.method === 'GET' && urlPath === '/repos/u/r/contents/db_backups') {
        const items = [{ type: 'dir', name: 'archive', path: 'db_backups/archive', sha: 'sha-dir', size: 0 }];
        for (const [p, buf] of ghFiles.entries()) {
          if (!p.startsWith('db_backups/') || p.slice('db_backups/'.length).includes('/')) continue;
          const name = p.split('/').pop();
          items.push({ type: 'file', name, path: p, sha: 'sha-' + name, size: buf.length });
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(items));
      } else if (req.method === 'GET' && urlPath === '/repos/u/r/contents/db_backups/archive') {
        const items = [];
        for (const [p, buf] of ghFiles.entries()) {
          if (!p.startsWith('db_backups/archive/')) continue;
          const name = p.split('/').pop();
          items.push({ type: 'file', name, path: p, sha: 'sha-' + name, size: buf.length });
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(items));
      } else if (req.method === 'PUT' && urlPath.startsWith('/repos/u/r/contents/')) {
        const rel = decodeURIComponent(urlPath.split('/contents/')[1]);
        const payload = JSON.parse(bodyStr);
        ghFiles.set(rel, Buffer.from(payload.content, 'base64'));
        res.writeHead(201, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ content: { path: rel } }));
      } else if (req.method === 'GET' && urlPath.startsWith('/repos/u/r/git/blobs/sha-')) {
        const fname = decodeURIComponent(urlPath.split('sha-')[1]);
        const buf = ghFiles.get('db_backups/' + fname);
        res.writeHead(buf ? 200 : 404);
        res.end(buf || '');
      } else if (req.method === 'DELETE' && urlPath.startsWith('/repos/u/r/contents/')) {
        const rel = decodeURIComponent(urlPath.split('/contents/')[1]);
        ghFiles.delete(rel);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end('{}');
      } else {
        res.writeHead(404);
        res.end('{}');
      }
    });
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  try {
    const cfg = PomCloud.saveConfig({
      repo: 'u/r',
      branch: 'main',
      folder: 'db_backups',
      token: 'tok',
      apiBase: `http://127.0.0.1:${port}`
    });
    const connMsg = await PomCloud.testConnection(cfg);
    assert.match(connMsg, /GitHub 连接成功/);

    const up = await PomCloud.uploadBackup(cfg, 'web-test');
    assert.equal(up.poCount, 7);
    assert.equal(up.obCount, 4);

    const dirRes = await PomCloud.listDirectory(cfg, 'db_backups');
    assert.equal(dirRes.folder, 'db_backups');
    assert.ok(dirRes.entries.some((x) => x.isDir && x.rawName === 'archive'));
    const list = await PomCloud.listBackups(cfg);
    assert.equal(list.length, 1);
    assert.match(list[0].dateKey, /^\d{4}-\d{2}-\d{2}$/);

    PomDb.deleteAllOutboundRecords();
    assert.equal(PomDb.getDbSummary().obCount, 0);

    const rest = await PomCloud.restoreBackup(list[0], cfg);
    assert.equal(rest.obCount, 4);
    assert.equal(PomDb.getDbSummary().obCount, 4);

    await PomCloud.deleteBackup(list[0], cfg);
    assert.equal((await PomCloud.listBackups(cfg)).length, 0);
  } finally {
    server.close();
  }

  console.log('ALL_WEB_TESTS_PASSED');
}

run().catch((e) => {
  console.error(e);
  process.exit(1);
});
