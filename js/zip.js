// ZIP（圧縮なし）を作る。写真（JPEG）は、もう圧縮してあるので、1つのファイルにまとめるだけ。
// 画面を使わない（Node でもテストできる）。外の部品は使わない。
// 上限: 全体で 4GB まで・6万5千ファイルまで（それより大きい形式には対応していない）。

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

/** ファイルの中身の検算の数字（CRC-32） */
export function crc32(bytes) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}

const enc = new TextEncoder();

/** 日時を、ZIP の中の形（その端末の時刻）にする */
function dosTime(d) {
  const y = Math.max(1980, d.getFullYear());
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1),
    date: ((y - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  };
}

/**
 * @param {Array<{ name: string, bytes: Uint8Array|ArrayBuffer, date?: Date }>} files 名前は「フォルダ/ファイル名」の形でよい
 * @returns {Uint8Array[]} つなげると ZIP になる部品の並び（中身は写さず、そのまま並べる）。
 *   ブラウザでは new Blob(parts, { type: 'application/zip' })、Node では Buffer.concat(parts)
 */
export function makeZip(files) {
  if (files.length > 0xFFFF) throw new Error('ファイルが多すぎます');
  const parts = [], central = [];
  let offset = 0;
  for (const f of files) {
    const data = f.bytes instanceof Uint8Array ? f.bytes : new Uint8Array(f.bytes);
    const name = enc.encode(f.name);
    const { time, date } = dosTime(f.date || new Date());
    const crc = crc32(data);
    // ファイルごとの頭
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034B50, true);
    local.setUint16(4, 20, true);       // 開くのに要る版
    local.setUint16(6, 0x0800, true);   // 名前は UTF-8
    local.setUint16(8, 0, true);        // 圧縮なし
    local.setUint16(10, time, true);
    local.setUint16(12, date, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, data.length, true);
    local.setUint32(22, data.length, true);
    local.setUint16(26, name.length, true);
    local.setUint16(28, 0, true);
    parts.push(new Uint8Array(local.buffer), name, data);
    // 最後に置く目次の1行
    const cd = new DataView(new ArrayBuffer(46));
    cd.setUint32(0, 0x02014B50, true);
    cd.setUint16(4, 20, true);
    cd.setUint16(6, 20, true);
    cd.setUint16(8, 0x0800, true);
    cd.setUint16(10, 0, true);
    cd.setUint16(12, time, true);
    cd.setUint16(14, date, true);
    cd.setUint32(16, crc, true);
    cd.setUint32(20, data.length, true);
    cd.setUint32(24, data.length, true);
    cd.setUint16(28, name.length, true);
    cd.setUint16(30, 0, true);
    cd.setUint16(32, 0, true);
    cd.setUint16(34, 0, true);
    cd.setUint16(36, 0, true);
    cd.setUint32(38, 0, true);
    cd.setUint32(42, offset, true);
    central.push(new Uint8Array(cd.buffer), name);
    offset += 30 + name.length + data.length;
    if (offset > 0xFFFFFFFF) throw new Error('まとめたファイルが大きすぎます（4GB まで）');
  }
  let cdSize = 0;
  for (const c of central) cdSize += c.length;
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054B50, true);
  end.setUint16(4, 0, true);
  end.setUint16(6, 0, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, cdSize, true);
  end.setUint32(16, offset, true);
  end.setUint16(20, 0, true);
  return [...parts, ...central, new Uint8Array(end.buffer)];
}

/** 部品の並びの、合計の大きさ（バイト） */
export function zipSize(parts) {
  let n = 0;
  for (const p of parts) n += p.length;
  return n;
}
