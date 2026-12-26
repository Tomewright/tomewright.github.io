/* A forgiving ZIP reader and a strict ZIP writer.
   The reader copes with missing indexes, truncated files, junk before the
   archive and damaged entries. The writer always puts mimetype first. */
(function () {
  'use strict';
  const Z = (window.Tomewright.zip = {});

  const T = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; T[n] = c >>> 0; }
  Z.crc32 = function (u8, crc) {
    let c = ~(crc || 0);
    for (let i = 0; i < u8.length; i++) c = T[(c ^ u8[i]) & 255] ^ (c >>> 8);
    return ~c >>> 0;
  };

  function decodeName(bytes) {
    try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch (e) { return new TextDecoder('windows-1252').decode(bytes); }
  }

  /* Inflate as much as possible. Returns {data, complete}. */
  function inflate(raw, sizeHint) {
    try {
      const data = fflate.inflateSync(raw);
      return { data, complete: !sizeHint || data.length === sizeHint };
    } catch (e) { /* fall through and salvage */ }
    const chunks = [];
    let total = 0, ended = false;
    const inf = new fflate.Inflate((chunk, final) => { if (chunk.length) { chunks.push(chunk.slice()); total += chunk.length; } ended = ended || final; });
    try {
      for (let i = 0; i < raw.length; i += 512) inf.push(raw.subarray(i, i + 512), i + 512 >= raw.length);
    } catch (e) { /* keep what came out */ }
    const data = new Uint8Array(total);
    let o = 0;
    for (const c of chunks) { data.set(c, o); o += c.length; }
    return { data, complete: ended && (!sizeHint || total === sizeHint) };
  }

  /* entry.read() -> {data, state: ok|crc|partial|locked|unsupported} */
  function makeEntry(name, method, flags, crc, usize, raw) {
    return {
      name, method, crc, usize, raw,
      read() {
        if (flags & 1) return { data: new Uint8Array(0), state: 'locked' };
        let data, complete = true;
        if (method === 0) { data = raw; complete = !usize || raw.length === usize; }
        else if (method === 8) { ({ data, complete } = inflate(raw, usize)); }
        else return { data: new Uint8Array(0), state: 'unsupported' };
        const good = Z.crc32(data) === crc;
        if (good) return { data, state: 'ok' };
        return { data, state: complete ? 'crc' : 'partial' };
      },
    };
  }

  function readByIndex(u8, dv) {
    const len = u8.length;
    let e = -1;
    for (let i = len - 22; i >= Math.max(0, len - 65600); i--) if (dv.getUint32(i, true) === 0x06054b50) { e = i; break; }
    if (e < 0) return null;
    const count = dv.getUint16(e + 10, true), cdSize = dv.getUint32(e + 12, true), cdOff = dv.getUint32(e + 16, true);
    if (count === 0xffff || cdOff === 0xffffffff) return null;
    const shift = e - cdSize - cdOff;
    if (shift < 0) return null;
    const out = [];
    let p = cdOff + shift;
    for (let i = 0; i < count; i++) {
      if (p + 46 > len || dv.getUint32(p, true) !== 0x02014b50) return null;
      const flags = dv.getUint16(p + 8, true), method = dv.getUint16(p + 10, true), crc = dv.getUint32(p + 16, true);
      const csize = dv.getUint32(p + 20, true), usize = dv.getUint32(p + 24, true);
      const nl = dv.getUint16(p + 28, true), xl = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true);
      const off = dv.getUint32(p + 42, true) + shift;
      const name = decodeName(u8.subarray(p + 46, p + 46 + nl));
      if (off + 30 > len || dv.getUint32(off, true) !== 0x04034b50) return null;
      const start = off + 30 + dv.getUint16(off + 26, true) + dv.getUint16(off + 28, true);
      if (start + csize > len) return null;
      const ent = makeEntry(name, method, flags, crc, usize, u8.subarray(start, start + csize));
      ent.lead = { off, extra: dv.getUint16(off + 28, true) };
      out.push(ent);
      p += 46 + nl + xl + cl;
    }
    return { entries: out, shift };
  }

  function readByScan(u8, dv) {
    const len = u8.length, out = [];
    const sigAt = (i) => (u8[i] === 0x50 && u8[i + 1] === 0x4b ? dv.getUint32(i, true) : 0);
    let i = 0;
    while (i + 30 <= len) {
      if (sigAt(i) !== 0x04034b50) { i++; continue; }
      const flags = dv.getUint16(i + 6, true), method = dv.getUint16(i + 8, true);
      let crc = dv.getUint32(i + 14, true), csize = dv.getUint32(i + 18, true), usize = dv.getUint32(i + 22, true);
      const nl = dv.getUint16(i + 26, true), xl = dv.getUint16(i + 28, true);
      if (!nl || nl > 1024 || (method !== 0 && method !== 8) || i + 30 + nl > len) { i++; continue; }
      const start = Math.min(len, i + 30 + nl + xl);
      let end, next;
      const follows = (q) => q >= len - 4 || [0x04034b50, 0x02014b50, 0x08074b50, 0x06054b50].includes(sigAt(q));
      if (csize && start + csize <= len && follows(start + csize)) { end = next = start + csize; }
      else {
        end = -1;
        for (let q = start; q + 4 <= len; q++) {
          const s = sigAt(q);
          if (!s) continue;
          if (s === 0x08074b50 && q + 16 <= len && dv.getUint32(q + 8, true) === q - start) {
            crc = dv.getUint32(q + 4, true); usize = dv.getUint32(q + 12, true); end = q; next = q + 16; break;
          }
          if (s === 0x02014b50 || (s === 0x04034b50 && dv.getUint16(q + 4, true) <= 63 && [0, 8].includes(dv.getUint16(q + 8, true)))) { end = next = q; break; }
        }
        if (end < 0) end = next = len;
      }
      out.push(makeEntry(decodeName(u8.subarray(i + 30, i + 30 + nl)), method, flags, crc, usize, u8.subarray(start, end)));
      i = Math.max(next, i + 30);
    }
    return out;
  }

  /* -> {entries, scanned, shift} or null when nothing could be found. */
  Z.read = function (u8) {
    if (u8.length < 30) return null;
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    const idx = readByIndex(u8, dv);
    if (idx && idx.entries.length) return { entries: idx.entries, scanned: false, shift: idx.shift };
    const entries = readByScan(u8, dv);
    return entries.length ? { entries, scanned: true, shift: 0 } : null;
  };

  const PACKED = /\.(jpe?g|png|gif|webp|avif|mp3|m4a|mp4|ogg|woff2?|epub|zip)$/i;

  /* files: [{name, data?, entry?}] -> Blob. Untouched entries are copied as they are. */
  Z.write = function (files, type) {
    const parts = [], central = [], enc = new TextEncoder();
    let offset = 0;
    for (const f of files) {
      let raw, method, crc, usize;
      if (f.entry) { raw = f.entry.raw; method = f.entry.method; crc = f.entry.crc; usize = f.entry.usize; }
      else {
        const store = f.store || PACKED.test(f.name) || !f.data.length;
        crc = f.crc !== undefined ? f.crc : Z.crc32(f.data); usize = f.data.length;
        raw = store ? f.data : fflate.deflateSync(f.data, { level: 6 });
        method = store ? 0 : 8;
      }
      const name = enc.encode(f.name), flag = name.length === f.name.length ? 0 : 0x0800;
      const h = new DataView(new ArrayBuffer(30));
      h.setUint32(0, 0x04034b50, true); h.setUint16(4, method ? 20 : 10, true); h.setUint16(6, flag, true); h.setUint16(8, method, true);
      h.setUint16(12, 0x5a21, true); // 1 Jan 2025, fixed so output is reproducible
      h.setUint32(14, crc, true); h.setUint32(18, raw.length, true); h.setUint32(22, usize, true); h.setUint16(26, name.length, true);
      parts.push(new Uint8Array(h.buffer), name, raw);
      const c = new DataView(new ArrayBuffer(46));
      c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true);
      for (let k = 4; k < 30; k += 2) c.setUint16(k + 2, h.getUint16(k, true), true);
      c.setUint16(30, 0, true); c.setUint32(42, offset, true);
      central.push(new Uint8Array(c.buffer), name);
      offset += 30 + name.length + raw.length;
    }
    const cdSize = central.reduce((a, b) => a + b.length, 0);
    const e = new DataView(new ArrayBuffer(22));
    e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, cdSize, true); e.setUint32(16, offset, true);
    return new Blob([...parts, ...central, new Uint8Array(e.buffer)], { type: type || 'application/epub+zip' });
  };

  /* Bundle of finished blobs (stored, no recompression). */
  Z.bundle = async function (items) {
    const files = [];
    for (const it of items) files.push({ name: it.name, data: new Uint8Array(await it.blob.arrayBuffer()), store: true });
    return Z.write(files, 'application/zip');
  };
})();
