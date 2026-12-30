// Last-Line Deduper: keep one copy of every distinct line, the copy at its
// last occurrence, in the order of those last occurrences. Byte-exact;
// only LF (10) ends a line. Reads the one file in /input, writes the
// matching .out file in /output. Node.js 22, built-in modules only.
//
// One backward pass over the raw bytes: walking from the end, the first
// time a line is met is its last occurrence. Kept lines are compacted in
// place toward the end of the same buffer (their compacted offsets are
// what the long-line table stores, and that region is never overwritten
// again), so the answer is a single write of a subarray. Nothing is ever
// decoded as text, so a byte-order mark, U+2028 and friends, blanks,
// tabs and accent composition are all ordinary bytes.
//
// Lines of at most two bytes use a direct-address table. Lines of three
// to six bytes pack exactly into one number in an open-addressing table,
// so equality needs no byte comparison. Longer lines are keyed by a
// 32-bit hash built during the same backward walk (sampled for very long
// lines, whose start is found with the native lastIndexOf), and every
// hash hit is verified against all the candidate's bytes, so planted
// hash collisions cannot merge two different lines. Tables grow by
// doubling if a file holds more distinct lines than the initial sizing
// from the input length allows.

import { chmodSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';

function growShort(old, cap) {
  const next = new Float64Array(cap * 2);
  const shift = 32 - Math.log2(cap * 2);
  for (let i = 0; i < cap; i++) {
    const key = old[i];
    if (key !== 0) {
      const hi = Math.floor(key / 4294967296);
      const lo = (key - hi * 4294967296) | 0;
      let idx = Math.imul(lo ^ Math.imul(hi, 0x9e3779b1), 2654435761) >>> shift;
      while (next[idx] !== 0) idx = (idx + 1) & (cap * 2 - 1);
      next[idx] = key;
    }
  }
  return next;
}

function growLong(oldSlots, oldHashes, cap) {
  const slots = new Int32Array(cap * 2);
  const hashes = new Int32Array(cap * 2);
  const shift = 32 - Math.log2(cap * 2);
  for (let i = 0; i < cap; i++) {
    const off = oldSlots[i];
    if (off !== 0) {
      const h = oldHashes[i];
      let idx = Math.imul(h ^ (h >>> 16), 2654435761) >>> shift;
      while (slots[idx] !== 0) idx = (idx + 1) & (cap * 2 - 1);
      slots[idx] = off;
      hashes[idx] = h;
    }
  }
  return [slots, hashes];
}

const name = readdirSync('/input')[0];
let buf = readFileSync('/input/' + name);
if (buf.length === 0 || buf[buf.length - 1] !== 10) {
  // The brief promises a trailing LF; tolerate its absence (and an empty
  // file) by appending one, so the output still ends with a single LF.
  buf = Buffer.concat([buf, Buffer.from([10])]);
  if (buf.length === 1) buf = Buffer.alloc(0);
}
const n = buf.length;

let scap = 1024;
while (scap < n / 8) scap <<= 1;
let lcap = 1024;
while (lcap < n / 32) lcap <<= 1;
let smask = scap - 1;
let lmask = lcap - 1;
let sshift = 32 - Math.log2(scap);
let lshift = 32 - Math.log2(lcap);
let short = new Float64Array(scap);
let slots = new Int32Array(lcap);
let hashes = new Int32Array(lcap);
let sthresh = (scap * 0.65) | 0;
let lthresh = (lcap * 0.65) | 0;
let scount = 0;
let lcount = 0;
// Index: two-byte lines by their bytes, one-byte lines above 65536,
// the empty line (which the brief excludes) at 65792.
const direct = new Uint8Array(65793);

let outEnd = n;
let e = n - 1; // index of the LF ending the current line
while (e >= 7) {
  const b0 = buf[e - 1];
  if (b0 === 10) { // empty line
    if (!direct[65792]) { direct[65792] = 1; outEnd--; buf[outEnd] = 10; }
    e--;
    continue;
  }
  const b1 = buf[e - 2];
  if (b1 === 10) { // one byte
    const dk = 65536 + b0;
    if (!direct[dk]) {
      direct[dk] = 1;
      const dest = outEnd - 2;
      if (dest !== e - 1) { buf[dest + 1] = 10; buf[dest] = b0; }
      outEnd = dest;
    }
    e -= 2;
    continue;
  }
  const b2 = buf[e - 3];
  if (b2 === 10) { // two bytes
    const dk = b1 * 256 + b0;
    if (!direct[dk]) {
      direct[dk] = 1;
      const dest = outEnd - 3;
      if (dest !== e - 2) { buf[dest + 2] = 10; buf[dest + 1] = b0; buf[dest] = b1; }
      outEnd = dest;
    }
    e -= 3;
    continue;
  }
  const b3 = buf[e - 4];
  let lo, hi, len;
  if (b3 === 10) {
    len = 3; lo = b0 | (b1 << 8) | (b2 << 16); hi = 3 << 16;
  } else {
    const b4 = buf[e - 5];
    if (b4 === 10) {
      len = 4; lo = b0 | (b1 << 8) | (b2 << 16) | (b3 << 24); hi = 4 << 16;
    } else {
      const b5 = buf[e - 6];
      if (b5 === 10) {
        len = 5; lo = b0 | (b1 << 8) | (b2 << 16) | (b3 << 24); hi = b4 | (5 << 16);
      } else {
        const b6 = buf[e - 7];
        if (b6 === 10) {
          len = 6; lo = b0 | (b1 << 8) | (b2 << 16) | (b3 << 24);
          hi = b4 | (b5 << 8) | (6 << 16);
        } else {
          // Long line, at least seven bytes. Walk back to its start,
          // hashing as we go; for a very long line, let the native
          // search find the start and sample the first bytes into the
          // hash instead of hashing every byte in JavaScript.
          let h = 0x811c9dc5 | 0;
          let i = e - 7;
          const limit = e - 64;
          while (i >= 0) {
            const b = buf[i];
            if (b === 10) break;
            h = Math.imul(h ^ b, 16777619);
            i--;
            if (i === limit && limit >= 0) { i = buf.lastIndexOf(10, i); break; }
          }
          const s = i + 1;
          const llen = e - s;
          if (llen >= 64) {
            for (let j = s; j < s + 8; j++) h = Math.imul(h ^ buf[j], 16777619);
          }
          h = Math.imul(h ^ b6, 16777619);
          h = Math.imul(h ^ b5, 16777619);
          h = Math.imul(h ^ b4, 16777619);
          h = Math.imul(h ^ b3, 16777619);
          h = Math.imul(h ^ b2, 16777619);
          h = Math.imul(h ^ b1, 16777619);
          h = Math.imul(h ^ b0, 16777619);
          h ^= llen;
          let idx = Math.imul(h ^ (h >>> 16), 2654435761) >>> lshift;
          for (;;) {
            const off = slots[idx];
            if (off === 0) {
              const dest = outEnd - llen - 1;
              slots[idx] = dest + 1;
              hashes[idx] = h;
              if (dest !== s) {
                if (llen > 32) buf.copyWithin(dest, s, e + 1);
                else for (let j = llen; j >= 0; j--) buf[dest + j] = buf[s + j];
              }
              outEnd = dest;
              if (++lcount === lthresh) {
                const grown = growLong(slots, hashes, lcap);
                slots = grown[0]; hashes = grown[1];
                lcap <<= 1; lmask = lcap - 1; lshift--;
                lthresh = (lcap * 0.65) | 0;
              }
              break;
            }
            if (hashes[idx] === h) {
              const o = off - 1;
              if (buf[o + llen] === 10) {
                let eq;
                if (llen > 32) {
                  eq = buf.compare(buf, o, o + llen, s, e) === 0;
                } else {
                  eq = true;
                  for (let j = 0; j < llen; j++) {
                    if (buf[o + j] !== buf[s + j]) { eq = false; break; }
                  }
                }
                if (eq) break;
              }
            }
            idx = (idx + 1) & lmask;
          }
          e = i;
          continue;
        }
      }
    }
  }
  // Three to six bytes: the packed key is exact, no byte comparison.
  const key = hi * 4294967296 + (lo >>> 0);
  let idx = Math.imul(lo ^ Math.imul(hi, 0x9e3779b1), 2654435761) >>> sshift;
  for (;;) {
    const k = short[idx];
    if (k === 0) {
      short[idx] = key;
      const s = e - len;
      const dest = outEnd - len - 1;
      if (dest !== s) {
        // Copy from the end backwards (dest >= s, so this cannot
        // overwrite a byte still to be read); b0..b3 are already in hand.
        buf[dest + len] = 10;
        buf[dest + len - 1] = b0;
        buf[dest + len - 2] = b1;
        buf[dest + len - 3] = b2;
        if (len > 3) buf[dest + len - 4] = b3;
        if (len > 5) buf[dest + 1] = buf[s + 1];
        if (len > 4) buf[dest] = buf[s];
      }
      outEnd = dest;
      if (++scount === sthresh) {
        short = growShort(short, scap);
        scap <<= 1; smask = scap - 1; sshift--;
        sthresh = (scap * 0.65) | 0;
      }
      break;
    }
    if (k === key) break;
    idx = (idx + 1) & smask;
  }
  e -= len + 1;
}

// The remaining prefix is at most seven bytes past the last LF handled
// above, but its first line may run to the start of the file; handle it
// with the same tables, without the unrolled checks.
while (e >= 0) {
  let i = e - 1;
  while (i >= 0 && buf[i] !== 10) i--;
  const s = i + 1;
  const len = e - s;
  if (len <= 2) {
    const dk = len === 0 ? 65792 : len === 1 ? 65536 + buf[s] : buf[s] * 256 + buf[s + 1];
    if (!direct[dk]) {
      direct[dk] = 1;
      const dest = outEnd - len - 1;
      if (dest !== s) for (let j = len; j >= 0; j--) buf[dest + j] = buf[s + j];
      outEnd = dest;
    }
  } else if (len <= 6) {
    let lo = 0;
    let hi = len << 16;
    for (let j = 0; j < len; j++) {
      const b = buf[e - 1 - j];
      if (j < 4) lo |= b << (j * 8); else hi |= b << ((j - 4) * 8);
    }
    const key = hi * 4294967296 + (lo >>> 0);
    let idx = Math.imul(lo ^ Math.imul(hi, 0x9e3779b1), 2654435761) >>> sshift;
    for (;;) {
      const k = short[idx];
      if (k === 0) {
        short[idx] = key;
        const dest = outEnd - len - 1;
        if (dest !== s) for (let j = len; j >= 0; j--) buf[dest + j] = buf[s + j];
        outEnd = dest;
        if (++scount === sthresh) {
          short = growShort(short, scap);
          scap <<= 1; smask = scap - 1; sshift--;
          sthresh = (scap * 0.65) | 0;
        }
        break;
      }
      if (k === key) break;
      idx = (idx + 1) & smask;
    }
  } else {
    let h = 0x811c9dc5 | 0;
    for (let j = e - 1; j >= s; j--) h = Math.imul(h ^ buf[j], 16777619);
    h ^= len;
    let idx = Math.imul(h ^ (h >>> 16), 2654435761) >>> lshift;
    for (;;) {
      const off = slots[idx];
      if (off === 0) {
        const dest = outEnd - len - 1;
        slots[idx] = dest + 1;
        hashes[idx] = h;
        if (dest !== s) buf.copyWithin(dest, s, e + 1);
        outEnd = dest;
        if (++lcount === lthresh) {
          const grown = growLong(slots, hashes, lcap);
          slots = grown[0]; hashes = grown[1];
          lcap <<= 1; lmask = lcap - 1; lshift--;
          lthresh = (lcap * 0.65) | 0;
        }
        break;
      }
      if (hashes[idx] === h) {
        const o = off - 1;
        if (buf[o + len] === 10) {
          let eq = true;
          for (let j = 0; j < len; j++) {
            if (buf[o + j] !== buf[s + j]) { eq = false; break; }
          }
          if (eq) break;
        }
      }
      idx = (idx + 1) & lmask;
    }
  }
  e = i;
}

const outName = name.endsWith('.in') ? name.slice(0, -3) + '.out' : name + '.out';
writeFileSync('/output/' + outName, buf.subarray(outEnd, n), { mode: 0o644 });
chmodSync('/output/' + outName, 0o644);
