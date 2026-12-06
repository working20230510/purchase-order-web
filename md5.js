(function (global) {
  'use strict';

  function rotl(x, n) {
    return (x << n) | (x >>> (32 - n));
  }

  function add32(a, b) {
    return (a + b) | 0;
  }

  function cmn(q, a, b, x, s, t) {
    a = add32(add32(a, q), add32(x, t));
    return add32(rotl(a, s), b);
  }

  function ff(a, b, c, d, x, s, t) { return cmn((b & c) | (~b & d), a, b, x, s, t); }
  function gg(a, b, c, d, x, s, t) { return cmn((b & d) | (c & ~d), a, b, x, s, t); }
  function hh(a, b, c, d, x, s, t) { return cmn(b ^ c ^ d, a, b, x, s, t); }
  function ii(a, b, c, d, x, s, t) { return cmn(c ^ (b | ~d), a, b, x, s, t); }

  var K = [
    -680876936, -389564586, 606105819, -1044525330,
    -176418897, 1200080426, -1473231341, -45705983,
    1770035416, -1958414417, -42063, -1990404162,
    1804603682, -40341101, -1502002290, 1236535329,
    -165796510, -1069501632, 643717713, -373897302,
    -701558691, 38016083, -660478335, -405537848,
    568446438, -1019803690, -187363961, 1163531501,
    -1444681467, -51403784, 1735328473, -1926607734,
    -378558, -2022574463, 1839030562, -35309556,
    -1530992060, 1272893353, -155497632, -1094730640,
    681279174, -358537222, -722521979, 76029189,
    -640364487, -421815835, 530742520, -995338651,
    -198630844, 1126891415, -1416354905, -57434055,
    1700485571, -1894986606, -1051523, -2054922799,
    1873313359, -30611744, -1560198380, 1309151649,
    -145523070, -1120210379, 718787259, -343485551
  ];

  function md5Bytes(bytes) {
    var origLen = bytes.length;
    var paddedLen = (((origLen + 8) >>> 6) + 1) << 6;
    var buf = new Uint8Array(paddedLen);
    buf.set(bytes);
    buf[origLen] = 0x80;
    var bitLenLo = (origLen << 3) >>> 0;
    var bitLenHi = (origLen >>> 29) >>> 0;
    buf[paddedLen - 8] = bitLenLo & 0xff;
    buf[paddedLen - 7] = (bitLenLo >>> 8) & 0xff;
    buf[paddedLen - 6] = (bitLenLo >>> 16) & 0xff;
    buf[paddedLen - 5] = (bitLenLo >>> 24) & 0xff;
    buf[paddedLen - 4] = bitLenHi & 0xff;
    buf[paddedLen - 3] = (bitLenHi >>> 8) & 0xff;
    buf[paddedLen - 2] = (bitLenHi >>> 16) & 0xff;
    buf[paddedLen - 1] = (bitLenHi >>> 24) & 0xff;

    var a = 1732584193;
    var b = -271733879;
    var c = -1732584194;
    var d = 271733878;
    var x = new Int32Array(16);

    for (var offset = 0; offset < paddedLen; offset += 64) {
      for (var j = 0; j < 16; j++) {
        var i4 = offset + (j << 2);
        x[j] = buf[i4] | (buf[i4 + 1] << 8) | (buf[i4 + 2] << 16) | (buf[i4 + 3] << 24);
      }

      var oa = a, ob = b, oc = c, od = d;

      a = ff(a, b, c, d, x[0], 7, K[0]); d = ff(d, a, b, c, x[1], 12, K[1]);
      c = ff(c, d, a, b, x[2], 17, K[2]); b = ff(b, c, d, a, x[3], 22, K[3]);
      a = ff(a, b, c, d, x[4], 7, K[4]); d = ff(d, a, b, c, x[5], 12, K[5]);
      c = ff(c, d, a, b, x[6], 17, K[6]); b = ff(b, c, d, a, x[7], 22, K[7]);
      a = ff(a, b, c, d, x[8], 7, K[8]); d = ff(d, a, b, c, x[9], 12, K[9]);
      c = ff(c, d, a, b, x[10], 17, K[10]); b = ff(b, c, d, a, x[11], 22, K[11]);
      a = ff(a, b, c, d, x[12], 7, K[12]); d = ff(d, a, b, c, x[13], 12, K[13]);
      c = ff(c, d, a, b, x[14], 17, K[14]); b = ff(b, c, d, a, x[15], 22, K[15]);

      a = gg(a, b, c, d, x[1], 5, K[16]); d = gg(d, a, b, c, x[6], 9, K[17]);
      c = gg(c, d, a, b, x[11], 14, K[18]); b = gg(b, c, d, a, x[0], 20, K[19]);
      a = gg(a, b, c, d, x[5], 5, K[20]); d = gg(d, a, b, c, x[10], 9, K[21]);
      c = gg(c, d, a, b, x[15], 14, K[22]); b = gg(b, c, d, a, x[4], 20, K[23]);
      a = gg(a, b, c, d, x[9], 5, K[24]); d = gg(d, a, b, c, x[14], 9, K[25]);
      c = gg(c, d, a, b, x[3], 14, K[26]); b = gg(b, c, d, a, x[8], 20, K[27]);
      a = gg(a, b, c, d, x[13], 5, K[28]); d = gg(d, a, b, c, x[2], 9, K[29]);
      c = gg(c, d, a, b, x[7], 14, K[30]); b = gg(b, c, d, a, x[12], 20, K[31]);

      a = hh(a, b, c, d, x[5], 4, K[32]); d = hh(d, a, b, c, x[8], 11, K[33]);
      c = hh(c, d, a, b, x[11], 16, K[34]); b = hh(b, c, d, a, x[14], 23, K[35]);
      a = hh(a, b, c, d, x[1], 4, K[36]); d = hh(d, a, b, c, x[4], 11, K[37]);
      c = hh(c, d, a, b, x[7], 16, K[38]); b = hh(b, c, d, a, x[10], 23, K[39]);
      a = hh(a, b, c, d, x[13], 4, K[40]); d = hh(d, a, b, c, x[0], 11, K[41]);
      c = hh(c, d, a, b, x[3], 16, K[42]); b = hh(b, c, d, a, x[6], 23, K[43]);
      a = hh(a, b, c, d, x[9], 4, K[44]); d = hh(d, a, b, c, x[12], 11, K[45]);
      c = hh(c, d, a, b, x[15], 16, K[46]); b = hh(b, c, d, a, x[2], 23, K[47]);

      a = ii(a, b, c, d, x[0], 6, K[48]); d = ii(d, a, b, c, x[7], 10, K[49]);
      c = ii(c, d, a, b, x[14], 15, K[50]); b = ii(b, c, d, a, x[5], 21, K[51]);
      a = ii(a, b, c, d, x[12], 6, K[52]); d = ii(d, a, b, c, x[3], 10, K[53]);
      c = ii(c, d, a, b, x[10], 15, K[54]); b = ii(b, c, d, a, x[1], 21, K[55]);
      a = ii(a, b, c, d, x[8], 6, K[56]); d = ii(d, a, b, c, x[15], 10, K[57]);
      c = ii(c, d, a, b, x[6], 15, K[58]); b = ii(b, c, d, a, x[13], 21, K[59]);
      a = ii(a, b, c, d, x[4], 6, K[60]); d = ii(d, a, b, c, x[11], 10, K[61]);
      c = ii(c, d, a, b, x[2], 15, K[62]); b = ii(b, c, d, a, x[9], 21, K[63]);

      a = add32(a, oa);
      b = add32(b, ob);
      c = add32(c, oc);
      d = add32(d, od);
    }

    var out = [a, b, c, d];
    var hex = '';
    for (var k = 0; k < 4; k++) {
      var v = out[k];
      for (var byteIdx = 0; byteIdx < 4; byteIdx++) {
        var bVal = (v >>> (byteIdx * 8)) & 0xff;
        hex += (bVal < 16 ? '0' : '') + bVal.toString(16);
      }
    }
    return hex;
  }

  function md5Utf8(str) {
    var bytes = new TextEncoder().encode(String(str == null ? '' : str));
    return md5Bytes(bytes);
  }

  global.PomMd5 = { md5Utf8: md5Utf8 };
})(typeof window !== 'undefined' ? window : globalThis);
