/* Pure local ISO/IEC 18004 QR Code SVG generator (Versions 1-10, Byte mode, ECC M/L) */
(function (global) {
  'use strict';

  // GF(256) with primitive polynomial 0x11d
  const EXP = new Uint8Array(512);
  const LOG = new Uint8Array(256);
  (function initGF() {
    let x = 1;
    for (let i = 0; i < 255; i++) {
      EXP[i] = x;
      LOG[x] = i;
      x <<= 1;
      if (x & 0x100) x ^= 0x11d;
    }
    for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
  })();

  function gfMul(a, b) {
    return a === 0 || b === 0 ? 0 : EXP[LOG[a] + LOG[b]];
  }

  function rsGenerator(degree) {
    let poly = [1];
    for (let i = 0; i < degree; i++) {
      const next = new Array(poly.length + 1).fill(0);
      const factor = EXP[i];
      for (let j = 0; j < poly.length; j++) {
        next[j] ^= poly[j];
        next[j + 1] ^= gfMul(poly[j], factor);
      }
      poly = next;
    }
    return poly;
  }

  function rsRemainder(data, ecLen) {
    const gen = rsGenerator(ecLen);
    const rem = new Uint8Array(ecLen);
    for (let i = 0; i < data.length; i++) {
      const factor = data[i] ^ rem[0];
      for (let j = 0; j < ecLen - 1; j++) rem[j] = rem[j + 1];
      rem[ecLen - 1] = 0;
      if (factor !== 0) {
        for (let j = 0; j < ecLen; j++) {
          rem[j] ^= gfMul(gen[j + 1], factor);
        }
      }
    }
    return rem;
  }

  const ALIGN_POS = [
    null,
    [],
    [6, 18],
    [6, 22],
    [6, 26],
    [6, 30],
    [6, 34],
    [6, 22, 38],
    [6, 24, 42],
    [6, 26, 46],
    [6, 28, 50]
  ];

  // [dataCodewords, ecPerBlock, g1Blocks, g1Data, g2Blocks, g2Data]
  const SPEC_M = [
    null,
    [16, 10, 1, 16, 0, 0],
    [28, 16, 1, 28, 0, 0],
    [44, 26, 1, 44, 0, 0],
    [64, 18, 2, 32, 0, 0],
    [86, 24, 2, 43, 0, 0],
    [108, 16, 4, 27, 0, 0],
    [124, 18, 4, 31, 0, 0],
    [154, 22, 2, 38, 2, 39],
    [182, 22, 3, 36, 2, 37],
    [216, 26, 4, 43, 1, 44]
  ];

  const SPEC_L = [
    null,
    [19, 7, 1, 19, 0, 0],
    [34, 10, 1, 34, 0, 0],
    [55, 15, 1, 55, 0, 0],
    [80, 20, 1, 80, 0, 0],
    [108, 26, 1, 108, 0, 0],
    [136, 18, 2, 68, 0, 0],
    [156, 20, 2, 78, 0, 0],
    [194, 24, 2, 97, 0, 0],
    [232, 30, 2, 116, 0, 0],
    [274, 18, 2, 68, 2, 69]
  ];

  function toUtf8Bytes(str) {
    if (typeof TextEncoder !== 'undefined') {
      return Array.from(new TextEncoder().encode(str));
    }
    const bytes = [];
    for (let i = 0; i < str.length; i++) {
      let c = str.charCodeAt(i);
      if (c < 0x80) bytes.push(c);
      else if (c < 0x800) bytes.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
      else bytes.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
    }
    return bytes;
  }

  function formatInfoBits(ecBits, mask) {
    const data = (ecBits << 3) | mask;
    let d = data << 10;
    for (let i = 14; i >= 10; i--) {
      if ((d >>> i) & 1) d ^= (0x537 << (i - 10));
    }
    return ((data << 10) | d) ^ 0x5412;
  }

  function versionInfoBits(ver) {
    let d = ver << 12;
    for (let i = 17; i >= 12; i--) {
      if ((d >>> i) & 1) d ^= (0x1f25 << (i - 12));
    }
    return (ver << 12) | d;
  }

  function chooseSpec(byteLen) {
    // Prefer ECC-M for better scan resilience, fall back to ECC-L for long URLs
    for (let v = 1; v <= 10; v++) {
      const overheadBits = 4 + (v >= 10 ? 16 : 8);
      if (overheadBits + byteLen * 8 <= SPEC_M[v][0] * 8) {
        return { version: v, ecBits: 0, spec: SPEC_M[v] };
      }
    }
    for (let v = 1; v <= 10; v++) {
      const overheadBits = 4 + (v >= 10 ? 16 : 8);
      if (overheadBits + byteLen * 8 <= SPEC_L[v][0] * 8) {
        return { version: v, ecBits: 1, spec: SPEC_L[v] };
      }
    }
    return null;
  }

  function buildCodewords(bytes, version, spec) {
    const [totalData, ecLen, g1Count, g1Size, g2Count, g2Size] = spec;
    const bits = [];
    function pushBits(val, len) {
      for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
    }
    // Byte mode = 0100
    pushBits(0b0100, 4);
    pushBits(bytes.length, version >= 10 ? 16 : 8);
    for (let i = 0; i < bytes.length; i++) pushBits(bytes[i], 8);

    const maxBits = totalData * 8;
    // Terminator (up to 4 zero bits)
    const term = Math.min(4, maxBits - bits.length);
    for (let i = 0; i < term; i++) bits.push(0);
    // Align to byte boundary
    while (bits.length % 8 !== 0) bits.push(0);

    const dataCw = [];
    for (let i = 0; i < bits.length; i += 8) {
      let b = 0;
      for (let j = 0; j < 8; j++) b = (b << 1) | bits[i + j];
      dataCw.push(b);
    }
    let padIdx = 0;
    const pads = [0xec, 0x11];
    while (dataCw.length < totalData) {
      dataCw.push(pads[padIdx++ & 1]);
    }

    // Split into blocks & compute RS error correction
    const dataBlocks = [];
    const ecBlocks = [];
    let offset = 0;
    for (let i = 0; i < g1Count; i++) {
      const blk = dataCw.slice(offset, offset + g1Size);
      offset += g1Size;
      dataBlocks.push(blk);
      ecBlocks.push(rsRemainder(blk, ecLen));
    }
    for (let i = 0; i < g2Count; i++) {
      const blk = dataCw.slice(offset, offset + g2Size);
      offset += g2Size;
      dataBlocks.push(blk);
      ecBlocks.push(rsRemainder(blk, ecLen));
    }

    // Interleave data codewords, then EC codewords
    const out = [];
    const maxDataLen = Math.max(g1Size, g2Size);
    for (let col = 0; col < maxDataLen; col++) {
      for (let b = 0; b < dataBlocks.length; b++) {
        if (col < dataBlocks[b].length) out.push(dataBlocks[b][col]);
      }
    }
    for (let col = 0; col < ecLen; col++) {
      for (let b = 0; b < ecBlocks.length; b++) {
        out.push(ecBlocks[b][col]);
      }
    }
    return out;
  }

  function createBaseMatrix(version) {
    const size = version * 4 + 17;
    const mods = Array.from({ length: size }, () => new Uint8Array(size));
    const isFunc = Array.from({ length: size }, () => new Uint8Array(size));

    function setFunc(r, c, dark) {
      if (r >= 0 && r < size && c >= 0 && c < size) {
        mods[r][c] = dark ? 1 : 0;
        isFunc[r][c] = 1;
      }
    }

    function drawFinder(top, left) {
      for (let dr = -1; dr <= 7; dr++) {
        for (let dc = -1; dc <= 7; dc++) {
          const r = top + dr;
          const c = left + dc;
          if (r < 0 || r >= size || c < 0 || c >= size) continue;
          const inBox = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
          const dark = inBox && (
            dr === 0 || dr === 6 || dc === 0 || dc === 6 ||
            (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4)
          );
          setFunc(r, c, dark);
        }
      }
    }

    drawFinder(0, 0);
    drawFinder(0, size - 7);
    drawFinder(size - 7, 0);

    // Timing patterns
    for (let i = 8; i < size - 8; i++) {
      setFunc(6, i, i % 2 === 0);
      setFunc(i, 6, i % 2 === 0);
    }

    // Alignment patterns
    const pos = ALIGN_POS[version];
    for (let i = 0; i < pos.length; i++) {
      for (let j = 0; j < pos.length; j++) {
        const cr = pos[i];
        const cc = pos[j];
        if (isFunc[cr][cc]) continue;
        for (let dr = -2; dr <= 2; dr++) {
          for (let dc = -2; dc <= 2; dc++) {
            const dist = Math.max(Math.abs(dr), Math.abs(dc));
            setFunc(cr + dr, cc + dc, dist !== 1);
          }
        }
      }
    }

    // Reserve format areas + dark module
    for (let i = 0; i <= 8; i++) {
      if (i !== 6) {
        setFunc(8, i, false);
        setFunc(i, 8, false);
      }
    }
    for (let i = size - 8; i < size; i++) {
      setFunc(8, i, false);
      setFunc(i, 8, false);
    }
    setFunc(size - 8, 8, true);

    // Version info for v >= 7
    if (version >= 7) {
      const vBits = versionInfoBits(version);
      for (let i = 0; i < 18; i++) {
        const bit = ((vBits >>> i) & 1) === 1;
        const a = Math.floor(i / 3);
        const b = size - 11 + (i % 3);
        setFunc(a, b, bit);
        setFunc(b, a, bit);
      }
    }

    return { size, mods, isFunc };
  }

  function placeData(size, mods, isFunc, codewords) {
    let bitIdx = 0;
    const totalBits = codewords.length * 8;
    let upward = true;
    for (let right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (let step = 0; step < size; step++) {
        const r = upward ? size - 1 - step : step;
        for (let dx = 0; dx < 2; dx++) {
          const c = right - dx;
          if (!isFunc[r][c]) {
            let bit = 0;
            if (bitIdx < totalBits) {
              bit = (codewords[bitIdx >>> 3] >>> (7 - (bitIdx & 7))) & 1;
              bitIdx++;
            }
            mods[r][c] = bit;
          }
        }
      }
      upward = !upward;
    }
  }

  function maskBit(mask, r, c) {
    switch (mask) {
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

  function writeFormat(size, mods, ecBits, mask) {
    const bits = formatInfoBits(ecBits, mask);
    // Around top-left
    for (let i = 0; i <= 5; i++) mods[i][8] = (bits >>> i) & 1;
    mods[7][8] = (bits >>> 6) & 1;
    mods[8][8] = (bits >>> 7) & 1;
    mods[8][7] = (bits >>> 8) & 1;
    for (let i = 9; i < 15; i++) mods[8][14 - i] = (bits >>> i) & 1;
    // Top-right & bottom-left
    for (let i = 0; i < 8; i++) mods[8][size - 1 - i] = (bits >>> i) & 1;
    for (let i = 8; i < 15; i++) mods[size - 15 + i][8] = (bits >>> i) & 1;
    mods[size - 8][8] = 1;
  }

  function penaltyScore(size, mods) {
    let score = 0;
    // Rule 1: consecutive modules in rows and columns
    for (let r = 0; r < size; r++) {
      let runColor = mods[r][0], runLen = 1;
      for (let c = 1; c < size; c++) {
        if (mods[r][c] === runColor) {
          runLen++;
          if (runLen === 5) score += 3;
          else if (runLen > 5) score += 1;
        } else {
          runColor = mods[r][c];
          runLen = 1;
        }
      }
    }
    for (let c = 0; c < size; c++) {
      let runColor = mods[0][c], runLen = 1;
      for (let r = 1; r < size; r++) {
        if (mods[r][c] === runColor) {
          runLen++;
          if (runLen === 5) score += 3;
          else if (runLen > 5) score += 1;
        } else {
          runColor = mods[r][c];
          runLen = 1;
        }
      }
    }
    // Rule 2: 2x2 blocks
    for (let r = 0; r < size - 1; r++) {
      for (let c = 0; c < size - 1; c++) {
        const v = mods[r][c];
        if (v === mods[r][c + 1] && v === mods[r + 1][c] && v === mods[r + 1][c + 1]) {
          score += 3;
        }
      }
    }
    // Rule 4: dark ratio balance
    let dark = 0;
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) dark += mods[r][c];
    }
    const pct = (dark * 100) / (size * size);
    score += Math.floor(Math.abs(pct - 50) / 5) * 10;
    return score;
  }

  function encode(text) {
    const bytes = toUtf8Bytes(String(text || ''));
    const chosen = chooseSpec(bytes.length);
    if (!chosen) return null;
    const codewords = buildCodewords(bytes, chosen.version, chosen.spec);
    const { size, mods, isFunc } = createBaseMatrix(chosen.version);
    placeData(size, mods, isFunc, codewords);

    let bestMask = 0;
    let bestScore = Infinity;
    let bestMods = null;

    for (let m = 0; m < 8; m++) {
      const trial = mods.map((row) => new Uint8Array(row));
      for (let r = 0; r < size; r++) {
        for (let c = 0; c < size; c++) {
          if (!isFunc[r][c] && maskBit(m, r, c)) trial[r][c] ^= 1;
        }
      }
      writeFormat(size, trial, chosen.ecBits, m);
      const sc = penaltyScore(size, trial);
      if (sc < bestScore) {
        bestScore = sc;
        bestMask = m;
        bestMods = trial;
      }
    }
    return { size, modules: bestMods, version: chosen.version, mask: bestMask };
  }

  function toSVG(text, pixelSize, fg, bg) {
    const qr = encode(text);
    const dim = pixelSize || 220;
    const dark = fg || '#0b1020';
    const light = bg || '#ffffff';
    if (!qr) {
      return '<div class="qr-fallback">链接过长，请直接复制下方玩家入口链接</div>';
    }
    const quiet = 3;
    const total = qr.size + quiet * 2;
    const paths = [];
    for (let r = 0; r < qr.size; r++) {
      for (let c = 0; c < qr.size; c++) {
        if (qr.modules[r][c]) {
          paths.push('M' + (c + quiet) + ',' + (r + quiet) + 'h1v1h-1z');
        }
      }
    }
    return (
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + total + ' ' + total +
      '" width="' + dim + '" height="' + dim + '" role="img" aria-label="玩家入口二维码" shape-rendering="crispEdges">' +
      '<rect width="100%" height="100%" fill="' + light + '" rx="2"/>' +
      '<path d="' + paths.join('') + '" fill="' + dark + '"/>' +
      '</svg>'
    );
  }

  global.LocalQR = { encode: encode, toSVG: toSVG };
})(window);
