(function (global) {
  'use strict';

  var QUIET_ZONE = 4;
  var MAX_BYTES = 106;
  var SVG_NS = 'http://www.w3.org/2000/svg';
  var DARK_COLOR = '#0d0e10';
  var LIGHT_COLOR = '#ffffff';

  // ISO 18004 Version 1..6 tables for Error Correction Level M (00)
  var VERSIONS = [
    { version: 1, size: 21, dataCodewords: 16, ecPerBlock: 10, blocks: 1, blockData: 16, align: [], remainder: 0 },
    { version: 2, size: 25, dataCodewords: 28, ecPerBlock: 16, blocks: 1, blockData: 28, align: [6, 18], remainder: 7 },
    { version: 3, size: 29, dataCodewords: 44, ecPerBlock: 26, blocks: 1, blockData: 44, align: [6, 22], remainder: 7 },
    { version: 4, size: 33, dataCodewords: 64, ecPerBlock: 18, blocks: 2, blockData: 32, align: [6, 26], remainder: 7 },
    { version: 5, size: 37, dataCodewords: 86, ecPerBlock: 24, blocks: 2, blockData: 43, align: [6, 30], remainder: 7 },
    { version: 6, size: 41, dataCodewords: 108, ecPerBlock: 16, blocks: 4, blockData: 27, align: [6, 34], remainder: 7 }
  ];

  // GF(256) with primitive polynomial 0x11d (x^8 + x^4 + x^3 + x^2 + 1)
  var GF_EXP = new Uint8Array(512);
  var GF_LOG = new Uint8Array(256);
  (function initGf() {
    var x = 1;
    for (var i = 0; i < 255; i++) {
      GF_EXP[i] = x;
      GF_LOG[x] = i;
      x <<= 1;
      if (x & 0x100) x ^= 0x11d;
    }
    for (var j = 255; j < 512; j++) {
      GF_EXP[j] = GF_EXP[j - 255];
    }
  })();

  function gfMul(a, b) {
    if (a === 0 || b === 0) return 0;
    return GF_EXP[GF_LOG[a] + GF_LOG[b]];
  }

  function rsGeneratorPoly(degree) {
    var poly = [1];
    for (var i = 0; i < degree; i++) {
      var next = new Array(poly.length + 1);
      for (var k = 0; k < next.length; k++) next[k] = 0;
      var root = GF_EXP[i];
      for (var j = 0; j < poly.length; j++) {
        next[j] ^= poly[j];
        next[j + 1] ^= gfMul(poly[j], root);
      }
      poly = next;
    }
    return poly;
  }

  function rsEncode(data, ecCount) {
    var gen = rsGeneratorPoly(ecCount);
    var rem = new Uint8Array(ecCount);
    for (var i = 0; i < data.length; i++) {
      var factor = data[i] ^ rem[0];
      for (var k = 0; k < ecCount - 1; k++) {
        rem[k] = rem[k + 1];
      }
      rem[ecCount - 1] = 0;
      if (factor !== 0) {
        for (var j = 0; j < ecCount; j++) {
          rem[j] ^= gfMul(gen[j + 1], factor);
        }
      }
    }
    return rem;
  }

  function toUtf8Bytes(text) {
    if (typeof text !== 'string' || text.length === 0) {
      throw new Error('QR input must be a non-empty string');
    }
    var bytes;
    if (typeof TextEncoder !== 'undefined') {
      bytes = new TextEncoder().encode(text);
    } else {
      var arr = [];
      for (var i = 0; i < text.length; i++) {
        var c = text.charCodeAt(i);
        if (c < 0x80) {
          arr.push(c);
        } else if (c < 0x800) {
          arr.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
        } else if (c >= 0xd800 && c <= 0xdbff && i + 1 < text.length) {
          var c2 = text.charCodeAt(++i);
          var cp = 0x10000 + (((c & 0x3ff) << 10) | (c2 & 0x3ff));
          arr.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3f), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
        } else {
          arr.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
        }
      }
      bytes = new Uint8Array(arr);
    }
    if (bytes.length > MAX_BYTES) {
      throw new Error('QR input exceeds ' + MAX_BYTES + ' UTF-8 bytes');
    }
    return bytes;
  }

  function selectVersion(byteLen) {
    for (var i = 0; i < VERSIONS.length; i++) {
      // Byte mode uses 4-bit mode + 8-bit length = 12 bits (2 bytes overhead with terminator)
      if (byteLen <= VERSIONS[i].dataCodewords - 2) {
        return VERSIONS[i];
      }
    }
    throw new Error('QR input exceeds Version 6 EC-M capacity');
  }

  function pushBits(bits, val, count) {
    for (var i = count - 1; i >= 0; i--) {
      bits.push((val >>> i) & 1);
    }
  }

  function encodeDataBits(bytes, spec) {
    var bits = [];
    var maxBits = spec.dataCodewords * 8;

    // Mode indicator: Byte (0100), Character count: 8 bits for V1..V9
    pushBits(bits, 0x4, 4);
    pushBits(bits, bytes.length, 8);
    for (var i = 0; i < bytes.length; i++) {
      pushBits(bits, bytes[i], 8);
    }

    // Terminator (up to 4 zero bits)
    var termLen = Math.min(4, maxBits - bits.length);
    for (var t = 0; t < termLen; t++) bits.push(0);

    // Byte boundary padding
    while (bits.length % 8 !== 0) bits.push(0);

    var codewords = new Uint8Array(spec.dataCodewords);
    var idx = 0;
    for (var b = 0; b < bits.length; b += 8) {
      var byteVal = 0;
      for (var k = 0; k < 8; k++) {
        byteVal = (byteVal << 1) | bits[b + k];
      }
      codewords[idx++] = byteVal;
    }

    // Pad codewords alternating 0xEC, 0x11
    var padToggle = true;
    while (idx < spec.dataCodewords) {
      codewords[idx++] = padToggle ? 0xec : 0x11;
      padToggle = !padToggle;
    }

    // Split into blocks and interleave data + EC codewords
    var dataBlocks = [];
    var ecBlocks = [];
    for (var blk = 0; blk < spec.blocks; blk++) {
      var start = blk * spec.blockData;
      var slice = codewords.subarray(start, start + spec.blockData);
      dataBlocks.push(slice);
      ecBlocks.push(rsEncode(slice, spec.ecPerBlock));
    }

    var finalBits = [];
    for (var d = 0; d < spec.blockData; d++) {
      for (var b1 = 0; b1 < spec.blocks; b1++) {
        pushBits(finalBits, dataBlocks[b1][d], 8);
      }
    }
    for (var e = 0; e < spec.ecPerBlock; e++) {
      for (var b2 = 0; b2 < spec.blocks; b2++) {
        pushBits(finalBits, ecBlocks[b2][e], 8);
      }
    }
    for (var rem = 0; rem < spec.remainder; rem++) {
      finalBits.push(0);
    }

    return finalBits;
  }

  function createGrid(size, fillVal) {
    var grid = new Array(size);
    for (var r = 0; r < size; r++) {
      var row = new Array(size);
      for (var c = 0; c < size; c++) row[c] = fillVal;
      grid[r] = row;
    }
    return grid;
  }

  function placeFinder(modules, isFn, top, left, size) {
    for (var dr = -1; dr <= 7; dr++) {
      var r = top + dr;
      if (r < 0 || r >= size) continue;
      for (var dc = -1; dc <= 7; dc++) {
        var c = left + dc;
        if (c < 0 || c >= size) continue;
        var dark = false;
        if (dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6) {
          dark =
            dr === 0 || dr === 6 ||
            dc === 0 || dc === 6 ||
            (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4);
        }
        modules[r][c] = dark;
        isFn[r][c] = true;
      }
    }
  }

  function placeAlignment(modules, isFn, r0, c0) {
    for (var dr = -2; dr <= 2; dr++) {
      for (var dc = -2; dc <= 2; dc++) {
        if (isFn[r0 + dr][c0 + dc]) return;
      }
    }
    for (var r = -2; r <= 2; r++) {
      for (var c = -2; c <= 2; c++) {
        modules[r0 + r][c0 + c] = Math.max(Math.abs(r), Math.abs(c)) !== 1;
        isFn[r0 + r][c0 + c] = true;
      }
    }
  }

  function placeFunctionPatterns(spec) {
    var size = spec.size;
    var modules = createGrid(size, false);
    var isFn = createGrid(size, false);

    // Three finder patterns + separators
    placeFinder(modules, isFn, 0, 0, size);
    placeFinder(modules, isFn, 0, size - 7, size);
    placeFinder(modules, isFn, size - 7, 0, size);

    // Alignment patterns (V2..V6)
    for (var i = 0; i < spec.align.length; i++) {
      for (var j = 0; j < spec.align.length; j++) {
        placeAlignment(modules, isFn, spec.align[i], spec.align[j]);
      }
    }

    // Timing patterns
    for (var k = 8; k < size - 8; k++) {
      var dark = k % 2 === 0;
      if (!isFn[6][k]) {
        modules[6][k] = dark;
        isFn[6][k] = true;
      }
      if (!isFn[k][6]) {
        modules[k][6] = dark;
        isFn[k][6] = true;
      }
    }

    // Dark module (4*v + 9, 8)
    modules[4 * spec.version + 9][8] = true;
    isFn[4 * spec.version + 9][8] = true;

    // Reserve format information cells
    for (var f = 0; f <= 8; f++) {
      isFn[8][f] = true;
      isFn[f][8] = true;
    }
    for (var f2 = size - 8; f2 < size; f2++) {
      isFn[8][f2] = true;
    }
    for (var f3 = size - 7; f3 < size; f3++) {
      isFn[f3][8] = true;
    }

    return { modules: modules, isFn: isFn };
  }

  function placeDataBits(modules, isFn, bits, size) {
    var bitIdx = 0;
    var upward = true;
    for (var col = size - 1; col >= 1; col -= 2) {
      if (col === 6) col = 5;
      for (var step = 0; step < size; step++) {
        var r = upward ? size - 1 - step : step;
        for (var dx = 0; dx < 2; dx++) {
          var c = col - dx;
          if (!isFn[r][c]) {
            modules[r][c] = bitIdx < bits.length ? bits[bitIdx] === 1 : false;
            bitIdx++;
          }
        }
      }
      upward = !upward;
    }
  }

  function maskBit(maskId, r, c) {
    switch (maskId) {
      case 0: return (r + c) % 2 === 0;
      case 1: return r % 2 === 0;
      case 2: return c % 3 === 0;
      case 3: return (r + c) % 3 === 0;
      case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
      case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
      case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
      case 7: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
      default: return false;
    }
  }

  function formatInfoBits(maskId) {
    // EC level M = 00 -> 5-bit data = (0b00 << 3) | maskId
    var data = maskId & 7;
    var rem = data << 10;
    for (var i = 4; i >= 0; i--) {
      if ((rem >>> (i + 10)) & 1) {
        rem ^= 0x537 << i;
      }
    }
    return ((data << 10) | rem) ^ 0x5412;
  }

  function writeFormatInfo(modules, size, maskId) {
    var fmt = formatInfoBits(maskId);
    for (var i = 0; i < 15; i++) {
      var bit = ((fmt >>> i) & 1) === 1;
      // Top-left copy (LSB at (0, 8), MSB at (8, 0))
      if (i < 6) {
        modules[i][8] = bit;
      } else if (i < 8) {
        modules[i + 1][8] = bit;
      } else if (i === 8) {
        modules[8][7] = bit;
      } else {
        modules[8][14 - i] = bit;
      }
      // Top-right and bottom-left copy (LSB at (8, size-1), MSB at (size-1, 8))
      if (i < 8) {
        modules[8][size - 1 - i] = bit;
      } else {
        modules[size - 15 + i][8] = bit;
      }
    }
  }

  function applyMask(baseModules, isFn, size, maskId) {
    var out = createGrid(size, false);
    for (var r = 0; r < size; r++) {
      for (var c = 0; c < size; c++) {
        var val = baseModules[r][c];
        if (!isFn[r][c] && maskBit(maskId, r, c)) {
          val = !val;
        }
        out[r][c] = val;
      }
    }
    writeFormatInfo(out, size, maskId);
    return out;
  }

  function countLinePenalties(line, size) {
    var penalty = 0;
    var runs = [];
    if (line[0]) runs.push(0);
    var cur = line[0];
    var runLen = 1;
    for (var i = 1; i < size; i++) {
      if (line[i] === cur) {
        runLen++;
      } else {
        runs.push(runLen);
        cur = line[i];
        runLen = 1;
      }
    }
    runs.push(runLen);

    // Rule 1: 5+ consecutive same-color modules
    for (var r = 0; r < runs.length; r++) {
      if (runs[r] >= 5) penalty += 3 + (runs[r] - 5);
    }

    // Rule 3: 1:1:3:1:1 dark:light:dark:light:dark with 4+ light modules before or after (including quiet zone)
    runs[0] += QUIET_ZONE;
    if (runs.length % 2 === 1) {
      runs[runs.length - 1] += QUIET_ZONE;
    } else {
      runs.push(QUIET_ZONE);
    }
    for (var j = 3; j < runs.length - 2; j += 2) {
      var fact = runs[j - 2];
      if (
        fact > 0 &&
        runs[j - 1] === fact &&
        runs[j] === 3 * fact &&
        runs[j + 1] === fact &&
        runs[j + 2] === fact
      ) {
        if (runs[j - 3] >= 4 * fact || (j + 3 < runs.length && runs[j + 3] >= 4 * fact)) {
          penalty += 40;
        }
      }
    }
    return penalty;
  }

  function evaluatePenalty(modules, size) {
    var penalty = 0;
    var colBuf = new Array(size);

    for (var r = 0; r < size; r++) {
      penalty += countLinePenalties(modules[r], size);
    }
    for (var c = 0; c < size; c++) {
      for (var r2 = 0; r2 < size; r2++) colBuf[r2] = modules[r2][c];
      penalty += countLinePenalties(colBuf, size);
    }

    // Rule 2: 2x2 same-color blocks
    for (var r3 = 0; r3 < size - 1; r3++) {
      for (var c3 = 0; c3 < size - 1; c3++) {
        var v = modules[r3][c3];
        if (v === modules[r3][c3 + 1] && v === modules[r3 + 1][c3] && v === modules[r3 + 1][c3 + 1]) {
          penalty += 3;
        }
      }
    }

    // Rule 4: dark module ratio deviation from 50% in 5% steps
    var darkCount = 0;
    for (var r4 = 0; r4 < size; r4++) {
      for (var c4 = 0; c4 < size; c4++) {
        if (modules[r4][c4]) darkCount++;
      }
    }
    var total = size * size;
    penalty += Math.floor(Math.abs(darkCount * 20 - total * 10) / total) * 10;

    return penalty;
  }

  function encodeQr(text) {
    var bytes = toUtf8Bytes(text);
    var spec = selectVersion(bytes.length);
    var bits = encodeDataBits(bytes, spec);
    var grid = placeFunctionPatterns(spec);
    placeDataBits(grid.modules, grid.isFn, bits, spec.size);

    var bestMask = 0;
    var bestModules = null;
    var bestPenalty = Infinity;
    for (var m = 0; m < 8; m++) {
      var candidate = applyMask(grid.modules, grid.isFn, spec.size, m);
      var p = evaluatePenalty(candidate, spec.size);
      if (p < bestPenalty) {
        bestPenalty = p;
        bestMask = m;
        bestModules = candidate;
      }
    }

    return {
      size: spec.size,
      version: spec.version,
      mask: bestMask,
      modules: bestModules
    };
  }

  function buildQrSvgData(text) {
    var qr = encodeQr(text);
    var size = qr.size;
    var viewSize = size + QUIET_ZONE * 2;
    var parts = [];
    for (var r = 0; r < size; r++) {
      var row = qr.modules[r];
      var c = 0;
      while (c < size) {
        if (!row[c]) {
          c++;
          continue;
        }
        var run = 1;
        while (c + run < size && row[c + run]) run++;
        parts.push('M' + (c + QUIET_ZONE) + ' ' + (r + QUIET_ZONE) + 'h' + run + 'v1h-' + run + 'z');
        c += run;
      }
    }
    return {
      qr: qr,
      viewSize: viewSize,
      pathD: parts.join('')
    };
  }

  function renderQrSvg(text) {
    var data = buildQrSvgData(text);
    var n = data.viewSize;
    return (
      '<svg viewBox="0 0 ' + n + ' ' + n + '" role="img" aria-label="QR code for link" xmlns="' + SVG_NS + '" shape-rendering="crispEdges">' +
      '<rect width="' + n + '" height="' + n + '" fill="' + LIGHT_COLOR + '"/>' +
      '<path d="' + data.pathD + '" fill="' + DARK_COLOR + '"/>' +
      '</svg>'
    );
  }

  function clearElement(el) {
    while (el.firstChild) {
      el.removeChild(el.firstChild);
    }
  }

  function renderDistroQr(containerEl, url) {
    if (!containerEl || typeof containerEl.appendChild !== 'function') {
      return false;
    }
    clearElement(containerEl);
    var data;
    try {
      data = buildQrSvgData(url);
    } catch (_err) {
      return false;
    }
    var doc = containerEl.ownerDocument || (typeof document !== 'undefined' ? document : null);
    if (!doc || typeof doc.createElementNS !== 'function') {
      return false;
    }
    var n = String(data.viewSize);
    var svg = doc.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 ' + n + ' ' + n);
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', 'QR code for link');
    svg.setAttribute('shape-rendering', 'crispEdges');

    var rect = doc.createElementNS(SVG_NS, 'rect');
    rect.setAttribute('width', n);
    rect.setAttribute('height', n);
    rect.setAttribute('fill', LIGHT_COLOR);

    var path = doc.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', data.pathD);
    path.setAttribute('fill', DARK_COLOR);

    svg.appendChild(rect);
    svg.appendChild(path);
    containerEl.appendChild(svg);
    return true;
  }

  var api = {
    encodeQr: encodeQr,
    renderQrSvg: renderQrSvg,
    renderDistroQr: renderDistroQr
  };

  global.DistroQr = api;
  global.renderDistroQr = renderDistroQr;

  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : window);
