'use strict';
/* DOUBLE SO COMPARATOR PRO — semua pemrosesan dilakukan lokal di browser. */

/* =============== 1. MESIN (tanpa DOM, dipakai Mode 1 & Mode 2) =============== */
const Engine = (() => {
  const ALIASES = {
    odoo: ['odoocode', 'productodoocode', 'kodeodoo'],
    sap: ['sapcode', 'productsapcode', 'kodesap'],
    barcode: ['barcode', 'productbarcode', 'kodebarcode'],
    name: ['productname', 'namaproduk', 'product', 'namabarang', 'itemname'],
    qty: ['qtyfix', 'soqty', 'qtyso', 'quantityso', 'soquantity', 'quantity', 'qty'], // urutan = prioritas
    group: ['group', 'grup', 'team', 'tim', 'kelompok', 'regu', 'groupso', 'sogroup', 'namagroup', 'namagrup', 'groupname', 'teamname', 'timso']
  };
  const HIDDEN = /[\s\u00A0\u00AD\u180E\u200B-\u200F\u2028-\u202F\u2060-\u2064\uFEFF\u0000-\u001F]/g;
  const normCode = v => String(v ?? '').replace(HIDDEN, '').toUpperCase();
  const normHead = v => String(v ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const round = n => Math.round(n * 1e6) / 1e6;

  function findHeader(rows) {
    let best = null;
    for (let r = 0; r < Math.min(rows.length, 30); r++) {
      const heads = (rows[r] || []).map(normHead);
      const cols = {};
      for (const key in ALIASES) {
        for (const a of ALIASES[key]) {
          const i = heads.indexOf(a);
          if (i >= 0) { cols[key] = i; break; }
        }
      }
      const score = Object.keys(cols).length;
      if (score >= 2 && (!best || score > best.score)) best = { row: r, cols, score };
    }
    return best;
  }

  function sheetInfo(sheet) {
    const h = findHeader(sheet.rows);
    const cols = h ? h.cols : {};
    const hasCode = ['odoo', 'sap', 'barcode'].some(k => k in cols);
    const hasQty = 'qty' in cols;
    let start = h ? h.row : sheet.rows.findIndex(r => r && r.some(v => String(v).trim()));
    start = Math.max(start, 0);
    const info = { name: sheet.name, rows: sheet.rows, headerRow: start, cols, hasCode, hasQty, valid: hasCode && hasQty,
      headers: (sheet.rows[start] || []).map((v, i) => String(v || '').trim() || 'Kolom ' + (i + 1)),
      data: [] };
    for (let r = start + 1; r < sheet.rows.length; r++) {
      const row = sheet.rows[r];
      if (row && row.some(v => String(v).trim() !== '')) info.data.push({ cells: row, line: r + 1 });
    }
    return info;
  }

  // 'A' | 'B' | null. allowBare: nilai sel/nama sheet cukup "A" atau "B".
  function groupOf(value, allowBare = true) {
    const s = String(value ?? '').toUpperCase().trim();
    if (allowBare && (s === 'A' || s === 'B')) return s;
    const found = new Set();
    const re = /(?:GROUP|GRUP|TEAM|TIM|KELOMPOK|REGU)[\s_\-.:]*([AB])(?![A-Z])/g;
    let m;
    while ((m = re.exec(s))) found.add(m[1]);
    return found.size === 1 ? [...found][0] : null;
  }

  function parseQty(v) {
    let s = String(v ?? '').replace(HIDDEN, '');
    if (s === '') return { kind: 'blank' };
    let thousands = false;
    if (/^-?[1-9]\d{0,2}(\.\d{3})+(,\d+)?$/.test(s)) { s = s.replace(/\./g, '').replace(',', '.'); thousands = true; }
    else if (/^-?[1-9]\d{0,2}(,\d{3})+(\.\d+)?$/.test(s)) { s = s.replace(/,/g, ''); thousands = true; }
    else if (/^-?\d+,\d+$/.test(s)) s = s.replace(',', '.');
    if (!/^-?(\d+(\.\d*)?|\.\d+)(e[+-]?\d+)?$/i.test(s)) return { kind: 'invalid' };
    return { kind: 'ok', n: Number(s), thousands };
  }

  // Ubah baris sheet menjadi record. `filter` memilih baris milik satu grup.
  function extract(info, filter) {
    const c = info.cols, out = [];
    const get = (cells, k) => k in c ? String(cells[c[k]] ?? '') : '';
    for (const { cells, line } of info.data) {
      if (filter && !filter(cells)) continue;
      const rec = { odoo: normCode(get(cells, 'odoo')), sap: normCode(get(cells, 'sap')), barcode: normCode(get(cells, 'barcode')),
        name: get(cells, 'name').trim(), q: parseQty(get(cells, 'qty')), rawQty: get(cells, 'qty'), sheet: info.name, line };
      // Baris total di bawah tabel: tanpa kode dan tertulis TOTAL.
      if ([rec.odoo, rec.sap, rec.barcode].every(x => !x || /^(GRAND)?TOTAL:?$/.test(x)) && cells.some(v => /^\s*(grand\s*)?total\b/i.test(String(v)))) continue;
      out.push(rec);
    }
    return out;
  }

  // Gabungkan baris per SKU di dalam SATU grup (tanpa menjumlahkan dulu).
  function buildSkus(records) {
    const map = new Map(), noCode = [];
    const sapToOdoo = new Map();
    for (const r of records) if (r.odoo && r.sap) {
      if (!sapToOdoo.has(r.sap)) sapToOdoo.set(r.sap, new Set());
      sapToOdoo.get(r.sap).add(r.odoo);
    }
    for (const r of records) {
      let key;
      if (r.odoo) key = 'O|' + r.odoo;
      else if (r.sap) {
        const o = sapToOdoo.get(r.sap);
        key = o && o.size === 1 ? 'O|' + [...o][0] : 'S|' + r.sap;
      } else if (r.barcode) key = 'B|' + r.barcode;
      else { noCode.push(r); continue; }
      let s = map.get(key);
      if (!s) map.set(key, s = { key, odoo: '', sap: '', barcode: '', name: '', rows: [] });
      for (const k of ['odoo', 'sap', 'barcode', 'name']) if (!s[k]) s[k] = r[k];
      s.rows.push(r);
    }
    const skus = [...map.values()];
    return { skus, noCode, dups: skus.filter(s => s.rows.length > 1) };
  }

  function groupStats(records) {
    const b = buildSkus(records);
    let qty = 0, blank = 0, invalid = 0, thousands = 0;
    for (const r of records) {
      if (r.q.kind === 'ok') { qty += r.q.n; if (r.q.thousands) thousands++; }
      else if (r.q.kind === 'blank') blank++; else invalid++;
    }
    return { sku: b.skus.length, rows: records.length, qty: round(qty), blank, invalid, thousands, dups: b.dups, noCode: b.noCode };
  }

  /* opts.dup: 'sum' | 'exclude' ; opts.badQty: 'zero' | 'skip' */
  function compare(recA, recB, opts) {
    const excluded = [];
    const prep = (records, g) => {
      const usable = records.filter(r => {
        if (r.q.kind === 'ok' || opts.badQty === 'zero') return true;
        excluded.push({ g, reason: 'Quantity kosong/tidak valid', r });
        return false;
      });
      const b = buildSkus(usable);
      b.noCode.forEach(r => excluded.push({ g, reason: 'Tanpa kode produk', r }));
      for (const s of b.skus) s.qty = round(s.rows.reduce((t, r) => t + (r.q.kind === 'ok' ? r.q.n : 0), 0));
      return b.skus;
    };
    const A = prep(recA, 'A'), B = prep(recB, 'B');
    const partner = new Map(), used = new Set();
    // Odoo dahulu; SAP hanya jika Odoo kosong di salah satu sisi; Barcode jika keduanya tak bisa dipakai.
    const passes = [
      ['odoo', () => true],
      ['sap', (a, b) => !(a.odoo && b.odoo)],
      ['barcode', (a, b) => !(a.odoo && b.odoo) && !(a.sap && b.sap)]
    ];
    for (const [field, allowed] of passes) {
      const index = list => {
        const m = new Map();
        for (const s of list) if (s[field]) (m.get(s[field]) || m.set(s[field], []).get(s[field])).push(s);
        return m;
      };
      const ia = index(A.filter(s => !partner.has(s))), ib = index(B.filter(s => !used.has(s)));
      for (const [code, as] of ia) {
        const bs = ib.get(code);
        // Hanya pasangkan bila tidak ambigu.
        if (bs && as.length === 1 && bs.length === 1 && allowed(as[0], bs[0])) { partner.set(as[0], bs[0]); used.add(bs[0]); }
      }
    }
    // SKU duplikat yang tidak boleh dijumlahkan dikeluarkan beserta pasangannya.
    const held = [];
    const isDup = s => s && s.rows.length > 1;
    const pairs = A.map(a => [a, partner.get(a) || null]).concat(B.filter(b => !used.has(b)).map(b => [null, b]));
    const items = [];
    for (const [a, b] of pairs) {
      if (opts.dup === 'exclude' && (isDup(a) || isDup(b))) {
        if (a) a.rows.forEach(r => held.push({ g: 'A', reason: 'SKU duplikat, tidak dijumlahkan', r }));
        if (b) b.rows.forEach(r => held.push({ g: 'B', reason: 'SKU duplikat, tidak dijumlahkan', r }));
        continue;
      }
      const pick = k => (a && a[k]) || (b && b[k]) || '';
      const qa = a ? a.qty : null, qb = b ? b.qty : null;
      const diff = round((qb || 0) - (qa || 0)), abs = Math.abs(diff);
      const base = Math.max(Math.abs(qa || 0), Math.abs(qb || 0));
      items.push({ odoo: pick('odoo'), sap: pick('sap'), barcode: pick('barcode'), name: pick('name'), qa, qb, diff, abs,
        pct: base ? round(abs / base * 100) : 0,
        status: a && b ? (diff === 0 ? 'MATCH' : 'DISCREPANCY') : a ? 'ONLY GROUP A' : 'ONLY GROUP B' });
    }
    items.forEach((it, i) => it.no = i + 1);
    return { items, excluded: excluded.concat(held), stats: stats(items, A.length, B.length) };
  }

  function stats(items, skuA, skuB) {
    const n = s => items.filter(i => i.status === s).length;
    const match = n('MATCH'), disc = n('DISCREPANCY'), compared = match + disc;
    const sum = k => round(items.reduce((t, i) => t + (i[k] || 0), 0));
    const totalA = sum('qa'), totalB = sum('qb');
    return { skuA, skuB, compared, match, disc, onlyA: n('ONLY GROUP A'), onlyB: n('ONLY GROUP B'),
      totalA, totalB, net: round(totalB - totalA), absTotal: sum('abs'),
      agreement: compared ? match / compared * 100 : null, discrepancy: compared ? disc / compared * 100 : null };
  }

  // Indikasi saja, tidak pernah digabung otomatis.
  function hints(items) {
    const out = [];
    const onlyB = new Map(items.filter(i => i.status === 'ONLY GROUP B' && i.barcode).map(i => [i.barcode, i]));
    for (const i of items) if (i.status === 'ONLY GROUP A' && onlyB.has(i.barcode))
      out.push({ type: 'Barcode sama, kode produk beda', x: i, y: onlyB.get(i.barcode) });
    const words = i => new Set(i.name.toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean));
    const similar = (a, b) => { const x = words(a), y = words(b); const n = [...x].filter(w => y.has(w)).length; return n / Math.min(x.size, y.size) >= 0.8; };
    const diff = items.filter(i => i.status === 'DISCREPANCY' && i.abs >= 5), used = new Set();
    for (const a of diff) {
      if (used.has(a)) continue;
      const b = diff.find(c => !used.has(c) && c !== a && c.diff === -a.diff && similar(a, c));
      if (b) { used.add(a); used.add(b); out.push({ type: 'Selisih saling menutup (varian tertukar?)', x: a, y: b }); }
    }
    return out;
  }

  function priority(item, lim) {
    if (item.status === 'MATCH') return 'MATCH';
    if (item.abs > lim.high) return 'CRITICAL';
    if (item.abs > lim.med) return 'HIGH';
    if (item.abs > lim.low) return 'MEDIUM';
    return 'LOW';
  }

  return { normCode, parseQty, findHeader, sheetInfo, groupOf, extract, groupStats, compare, hints, priority };
})();

/* =============== 2. PEMBACA EXCEL (Web Worker bila bisa) =============== */
// Fungsi ini juga dikirim ke worker, jadi harus berdiri sendiri.
function workbookToSheets(XLSX, buffer) {
  const wb = XLSX.read(new Uint8Array(buffer), { type: 'array', cellNF: true, cellText: true });
  return wb.SheetNames.map(name => {
    const ws = wb.Sheets[name], rows = [];
    for (const addr in ws) {
      if (addr[0] === '!') continue;
      const cell = ws[addr], p = XLSX.utils.decode_cell(addr);
      let v = '';
      if (cell.t === 's' || cell.t === 'str') v = String(cell.v);
      else if (cell.t === 'n') {
        // Format seperti 000000 menyimpan nol di depan pada teks tampilan.
        v = /^0\d+$/.test(String(cell.w || '').trim()) ? String(cell.w).trim() : String(cell.v);
      } else if (cell.v !== undefined && cell.t !== 'e') v = String(cell.v);
      (rows[p.r] || (rows[p.r] = []))[p.c] = v;
    }
    return { name, rows: Array.from(rows, r => r ? Array.from(r, v => v ?? '') : []) };
  });
}

/* =============== 2b. LAPORAN EXCEL (penulis .xlsx sendiri: header berwarna, freeze, filter) =============== */
const Report = (() => {
  const NL = String.fromCharCode(10);
  const x = s => String(s).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const colName = i => { let s = ''; for (i++; i; i = (i - 1) / 26 | 0) s = String.fromCharCode(65 + (i - 1) % 26) + s; return s; };
  const CRC = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xEDB88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
  const crc32 = b => { let c = ~0; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8); return ~c >>> 0; };

  function zip(files) {
    const enc = new TextEncoder(), parts = [], central = [];
    let offset = 0;
    const header = (size, fields) => {
      const v = new DataView(new ArrayBuffer(size)); let p = 0;
      for (const [n, len] of fields) { len === 4 ? v.setUint32(p, n, true) : v.setUint16(p, n, true); p += len; }
      return new Uint8Array(v.buffer);
    };
    for (const [name, text] of files) {
      const n = enc.encode(name), d = enc.encode(text), c = crc32(d);
      const common = [[20, 2], [0x800, 2], [0, 2], [0, 2], [33, 2], [c, 4], [d.length, 4], [d.length, 4], [n.length, 2], [0, 2]];
      parts.push(header(30, [[0x04034b50, 4], ...common]), n, d);
      central.push(header(46, [[0x02014b50, 4], [20, 2], ...common, [0, 2], [0, 2], [0, 2], [0, 4], [offset, 4]]), n);
      offset += 30 + n.length + d.length;
    }
    const size = central.reduce((t, a) => t + a.length, 0);
    const end = header(22, [[0x06054b50, 4], [0, 2], [0, 2], [files.length, 2], [files.length, 2], [size, 4], [offset, 4], [0, 2]]);
    const all = [...parts, ...central, end], out = new Uint8Array(all.reduce((t, a) => t + a.length, 0));
    let p = 0;
    for (const a of all) { out.set(a, p); p += a.length; }
    return out;
  }

  function sheetXml({ rows, widths }) {
    const body = rows.map((r, i) => `<row r="${i + 1}">${r.map((v, c) => {
      const ref = colName(c) + (i + 1), st = i === 0 ? ' s="1"' : '';
      if (v && typeof v === 'object') return typeof v.v === 'number' ? `<c r="${ref}"><f>${x(v.f)}</f><v>${v.v}</v></c>` : `<c r="${ref}" t="str"><f>${x(v.f)}</f><v>${x(v.v)}</v></c>`;
      if (typeof v === 'number' && Number.isFinite(v)) return `<c r="${ref}"${st}><v>${v}</v></c>`;
      if (v === null || v === undefined || v === '') return '';
      return `<c r="${ref}"${st} t="inlineStr"><is><t xml:space="preserve">${x(v)}</t></is></c>`;
    }).join('')}</row>`).join('');
    return `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/><cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols><sheetData>${body}</sheetData><autoFilter ref="A1:${colName(widths.length - 1)}${rows.length}"/></worksheet>`;
  }

  function xlsx(sheets) {
    const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
    const P = 'http://schemas.openxmlformats.org/package/2006';
    const T = 'application/vnd.openxmlformats-officedocument.spreadsheetml';
    const head = '<?xml version="1.0" encoding="UTF-8"?>';
    return zip([
      ['[Content_Types].xml', `${head}<Types xmlns="${P}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${T}.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="${T}.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="${T}.worksheet+xml"/>`).join('')}</Types>`],
      ['_rels/.rels', `${head}<Relationships xmlns="${P}/relationships"><Relationship Id="rId1" Type="${R}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
      ['xl/workbook.xml', `${head}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${R}"><sheets>${sheets.map((s, i) => `<sheet name="${x(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets><definedNames>${sheets.map((s, i) => `<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">'${x(s.name)}'!$A$1:$${colName(s.widths.length - 1)}$${s.rows.length}</definedName>`).join('')}</definedNames></workbook>`],
      ['xl/_rels/workbook.xml.rels', `${head}<Relationships xmlns="${P}/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${R}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="${R}/styles" Target="styles.xml"/></Relationships>`],
      ['xl/styles.xml', `${head}<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF1F4E78"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="2"><xf xfId="0"/><xf xfId="0" fontId="1" fillId="2" applyFont="1" applyFill="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`],
      ...sheets.map((s, i) => [`xl/worksheets/sheet${i + 1}.xml`, sheetXml(s)])
    ]);
  }

  const key = i => i.odoo ? 'ODOO:' + i.odoo.replace(/^0+(?=.)/, '') : i.sap ? 'SAP:' + i.sap : 'BARCODE:' + i.barcode;
  const status = i => i.status === 'MATCH' ? 'Qty sama' : i.status === 'DISCREPANCY' ? 'Qty berbeda' : i.status === 'ONLY GROUP A' ? 'Hanya Group A' : 'Hanya Group B';
  const trend = i => i.diff > 0 ? 'Group B lebih banyak' : 'Group A lebih banyak';
  const HEAD = ['Kunci Pencocokan', 'Odoo Code', 'SAP Code', 'Nama Produk'];
  const W = [18, 12, 12, 60];
  const id = i => [key(i), i.odoo, i.sap, i.name];
  const byKey = (a, b) => key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0;

  // result = keluaran Engine.compare; recount = daftar prioritas; hints = indikasi kode ganda/tertukar.
  function build({ result, recount, hints, info }) {
    const items = [...result.items].sort(byKey), s = result.stats;
    const by = st => items.filter(i => i.status === st);
    const diff = by('DISCREPANCY').sort((a, b) => b.abs - a.abs);
    const sheet = (name, header, widths, rows) => ({ name, widths, rows: [header, ...rows] });
    const rows = info.rows;
    // Hasil SO: otomatis bila A = B; selain itu diambil dari kolom Hasil Hitung Ulang di sheet Recount Priority.
    const last = items.length + 1;
    const find = n => `INDEX('Recount Priority'!$I:$I,MATCH(A${n},'Recount Priority'!$B:$B,0))`;
    const hasil = (i, n) => i.status === 'MATCH' ? { f: `E${n}`, v: i.qa } : { f: `IF(${find(n)}="","",${find(n)})`, v: '' };
    const col = `'Semua Perbandingan'!I2:I${last}`;
    const matched = items.filter(i => i.status === 'MATCH');
    const sheets = [
      sheet('Ringkasan', ['Indikator', 'Group A', 'Group B', 'Selisih B-A'], [59, 12, 12, 13], [
        ['Jumlah baris SO', rows.A, rows.B, rows.B - rows.A],
        ['Total Quantity SO', s.totalA, s.totalB, s.net],
        ['Kode produk unik', s.skuA, s.skuB, s.skuB - s.skuA],
        ['Produk ditemukan di kedua grup', s.compared, s.compared, 0],
        ['Produk hanya ada di grup terkait', s.onlyA, s.onlyB, s.onlyB - s.onlyA],
        ['Produk dengan Qty sama (produk yang ada di kedua grup)', s.match, s.match, 0],
        ['Produk dengan Qty berbeda (produk yang ada di kedua grup)', s.disc, s.disc, 0],
        ['SKU Agreement Rate (%)', s.agreement === null ? '' : Math.round(s.agreement * 100) / 100],
        ['Total absolute variance', s.absTotal],
        ['Total Hasil SO yang sudah final', { f: `SUM(${col})`, v: matched.reduce((t, i) => t + i.qa, 0) }],
        ['SKU belum final (perlu hitung ulang)', { f: `COUNTBLANK(${col})`, v: items.length - matched.length }],
        ['Sumber Group A', info.sourceA], ['Sumber Group B', info.sourceB],
        ...info.notes
      ]),
      sheet('Qty Berbeda', [...HEAD, 'Qty Group A', 'Qty Group B', 'Selisih B-A', 'Status'], [...W, 13, 13, 13, 22], diff.map(i => [...id(i), i.qa, i.qb, i.diff, trend(i)])),
      sheet('Hanya Group A', [...HEAD, 'Qty Group A'], [...W, 13], by('ONLY GROUP A').map(i => [...id(i), i.qa])),
      sheet('Hanya Group B', [...HEAD, 'Qty Group B'], [...W, 13], by('ONLY GROUP B').map(i => [...id(i), i.qb])),
      sheet('Semua Perbandingan', [...HEAD, 'Qty Group A', 'Qty Group B', 'Selisih B-A', 'Status', 'Hasil SO'], [...W, 13, 13, 13, 15, 13], items.map((i, n) => [...id(i), i.qa ?? 0, i.qb ?? 0, i.diff, status(i), hasil(i, n + 2)])),
      sheet('Recount Priority', ['Prioritas', ...HEAD, 'Qty Group A', 'Qty Group B', 'Selisih B-A', 'Hasil Hitung Ulang'], [11, ...W, 13, 13, 13, 20], recount.map(i => [i.prio, ...id(i), i.qa ?? 0, i.qb ?? 0, i.diff, '']))
    ];
    if (hints.length) sheets.push(sheet('Perlu Verifikasi', ['Indikasi', 'Kode 1', 'Nama Produk 1', 'Qty A 1', 'Qty B 1', 'Kode 2', 'Nama Produk 2', 'Qty A 2', 'Qty B 2'], [34, 16, 56, 9, 9, 16, 56, 9, 9],
      hints.map(h => [h.type, key(h.x), h.x.name, h.x.qa ?? 0, h.x.qb ?? 0, key(h.y), h.y.name, h.y.qa ?? 0, h.y.qb ?? 0])));
    if (result.excluded.length) sheets.push(sheet('Catatan Data', ['Group', 'Alasan', 'Sheet', 'Baris', 'Odoo Code', 'SAP Code', 'Barcode', 'Nama Produk', 'Quantity asli'], [8, 32, 22, 8, 12, 12, 18, 60, 14],
      result.excluded.map(({ g, reason, r }) => [g, reason, r.sheet, r.line, r.odoo, r.sap, r.barcode, r.name, r.rawQty])));
    return xlsx(sheets);
  }
  return { build, xlsx };
})();

/* =============== 3. ANTARMUKA =============== */
if (typeof document !== 'undefined') (() => {
  const XLSX_URL = 'https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js';
  const $ = id => document.getElementById(id);
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = n => n === null ? '-' : n.toLocaleString('id-ID', { maximumFractionDigits: 4 });
  const pct = n => n === null ? '-' : n.toLocaleString('id-ID', { maximumFractionDigits: 2 }) + '%';
  const msg = (type, text) => `<div class="msg ${type}">${esc(text)}</div>`;
  const PAGE = 100;

  let S;
  const fresh = mode => ({ mode, files: {}, pick: { A: '', B: '' }, manual: { how: '', sa: '', sb: '', sheet: '', col: '', va: '', vb: '' },
    groups: null, choice: { dup: '', badQty: '', skipUnknown: false }, result: null, filter: 'all', sort: null, search: '', page: 0, page2: 0 });
  S = fresh(1);
  const tokens = {};
  const charts = {};
  const limits = { low: 5, med: 20, high: 50 };

  const busy = async text => {
    $('loadingText').textContent = text; $('loading').hidden = false;
    await new Promise(r => requestAnimationFrame(() => setTimeout(r, 30)));
  };
  const idle = () => { $('loading').hidden = true; };

  function parseInWorker(buffer) {
    return new Promise((resolve, reject) => {
      const src = `importScripts(${JSON.stringify(XLSX_URL)});${workbookToSheets.toString()}
        onmessage=e=>{try{postMessage({ok:workbookToSheets(XLSX,e.data)})}catch(err){postMessage({err:String(err.message||err)})}}`;
      const url = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));
      let w;
      try { w = new Worker(url); } catch (e) { URL.revokeObjectURL(url); return reject(e); }
      const done = () => { w.terminate(); URL.revokeObjectURL(url); };
      w.onmessage = e => { done(); e.data.ok ? resolve(e.data.ok) : reject(new Error(e.data.err)); };
      w.onerror = e => { e.preventDefault(); done(); reject(new Error('worker')); };
      w.postMessage(buffer);
    });
  }

  async function loadFile(slot, file) {
    if (!file) return;
    const token = tokens[slot] = (tokens[slot] || 0) + 1;
    const state = S;
    delete state.files[slot]; invalidate(true); render();
    if (!/\.xlsx?$/i.test(file.name)) { state.files[slot] = { name: file.name, error: 'Format harus .xlsx atau .xls.' }; return render(); }
    if (!window.XLSX) { state.files[slot] = { name: file.name, error: 'Pustaka SheetJS belum termuat. Sambungkan internet lalu muat ulang halaman.' }; return render(); }
    await busy('Membaca ' + file.name + '…');
    let entry;
    try {
      const buffer = await file.arrayBuffer();
      let sheets;
      try { sheets = await parseInWorker(buffer); } catch (e) { sheets = workbookToSheets(window.XLSX, buffer); }
      entry = { name: file.name, sheets: sheets.map(Engine.sheetInfo) };
    } catch (e) {
      entry = { name: file.name, error: 'File tidak bisa dibaca. Pastikan file Excel tidak rusak atau terkunci kata sandi.' };
    }
    idle();
    if (state !== S || token !== tokens[slot]) return; // sudah di-reset / diganti
    state.files[slot] = entry;
    render();
  }

  function invalidate(clearPicks) {
    S.result = null; S.choice = { dup: '', badQty: '', skipUnknown: false };
    if (clearPicks) { S.pick = { A: '', B: '' }; S.manual = { how: '', sa: '', sb: '', sheet: '', col: '', va: '', vb: '' }; }
    $('results').hidden = true;
  }

  /* ---------- Deteksi grup ---------- */
  const columnProblem = s => !s.hasCode ? `Sheet "${s.name}": kolom kode produk (Odoo Code / SAP Code / Barcode) tidak ditemukan.`
    : !s.hasQty ? `Sheet "${s.name}": kolom quantity (qtyFix / Qty / Quantity / SO Qty) tidak ditemukan.` : '';
  const columnValues = (s, col) => [...new Set(s.data.map(d => String(d.cells[col] ?? '').trim()).filter(Boolean))];

  function fromSheets(file, sheet, filter, label) {
    return { records: Engine.extract(sheet, filter), source: `${file.name} / ${sheet.name}${label || ''}` };
  }

  function detectSingle() {
    const out = { errors: [], notes: [], groups: null, needManual: false, unknown: 0 };
    const f = S.files.F;
    if (!f) return out;
    if (f.error) { out.errors.push(f.error); return out; }
    const sheets = f.sheets.filter(s => s.data.length);
    out.notes.push(`${f.sheets.length} sheet: ${f.sheets.map(s => s.name).join(', ')}`);
    const valid = sheets.filter(s => s.valid);
    if (!valid.length) {
      if (!sheets.length) out.errors.push('File tidak berisi data.');
      sheets.forEach(s => out.errors.push(columnProblem(s)));
      return out;
    }
    if (S.manual.how) return applyManual(out, f, valid);

    // Prioritas 1: nama sheet
    const named = g => sheets.filter(s => Engine.groupOf(s.name) === g);
    const na = named('A'), nb = named('B');
    if (na.length === 1 && nb.length === 1) {
      const bad = [na[0], nb[0]].map(columnProblem).filter(Boolean);
      if (bad.length) { out.errors.push(...bad); return out; }
      for (const [s, g] of [[na[0], 'A'], [nb[0], 'B']]) {
        if ('group' in s.cols && columnValues(s, s.cols.group).some(v => { const x = Engine.groupOf(v); return x && x !== g; })) {
          out.errors.push(`Sheet "${s.name}" bernama Group ${g}, tetapi kolom grupnya berisi grup lain. Pilih manual di bawah.`);
          out.needManual = true; return out;
        }
      }
      out.groups = { A: fromSheets(f, na[0]), B: fromSheets(f, nb[0]) };
      out.notes.push('Grup dikenali dari nama sheet.');
      return out;
    }
    if (na.length > 1 || nb.length > 1) {
      out.errors.push('Ada lebih dari satu sheet untuk grup yang sama. Pilih sheet yang benar di bawah.');
      out.needManual = true; return out;
    }
    // Prioritas 2: kolom identitas grup
    const withCol = valid.filter(s => 'group' in s.cols && columnValues(s, s.cols.group).some(v => Engine.groupOf(v)));
    if (withCol.length === 1) {
      const s = withCol[0], col = s.cols.group;
      const of = d => Engine.groupOf(d[col]);
      const a = s.data.filter(d => of(d.cells) === 'A').length, b = s.data.filter(d => of(d.cells) === 'B').length;
      if (a && b) {
        out.groups = { A: fromSheets(f, s, c => of(c) === 'A', ` (${s.headers[col]} = A)`), B: fromSheets(f, s, c => of(c) === 'B', ` (${s.headers[col]} = B)`) };
        out.unknown = Engine.extract(s, c => !of(c)).length;
        out.notes.push(`Grup dikenali dari kolom "${s.headers[col]}" di sheet "${s.name}".`);
        return out;
      }
      out.errors.push(`Group ${a ? 'B' : 'A'} belum ditemukan. Silakan periksa file atau pilih kolom identitas grup.`);
    } else if (na.length || nb.length) {
      out.errors.push(`Group ${na.length ? 'B' : 'A'} belum ditemukan. Silakan periksa file atau pilih sheet di bawah.`);
    } else {
      out.errors.push(withCol.length > 1 ? 'Beberapa sheet memiliki kolom grup. Pilih yang benar di bawah.'
        : 'Identitas grup belum dikenali. Pilih sheet atau kolom identitas grup di bawah.');
    }
    out.needManual = true;
    return out;
  }

  function applyManual(out, f, valid) {
    const m = S.manual;
    out.needManual = true;
    const byName = n => valid.find(s => s.name === n);
    if (m.how === 'sheet') {
      const a = byName(m.sa), b = byName(m.sb);
      if (!a || !b) out.errors.push('Pilih sheet untuk Group A dan Group B.');
      else if (a === b) out.errors.push('Sheet Group A dan Group B tidak boleh sama.');
      else { out.groups = { A: fromSheets(f, a), B: fromSheets(f, b) }; out.notes.push('Grup dipilih manual berdasarkan sheet.'); }
    } else {
      const s = byName(m.sheet);
      if (!s || m.col === '' || !m.va || !m.vb) out.errors.push('Pilih sheet, kolom grup, serta nilai untuk Group A dan Group B.');
      else if (m.va === m.vb) out.errors.push('Nilai Group A dan Group B tidak boleh sama.');
      else {
        const col = +m.col, val = c => String(c[col] ?? '').trim();
        out.groups = { A: fromSheets(f, s, c => val(c) === m.va, ` (${m.va})`), B: fromSheets(f, s, c => val(c) === m.vb, ` (${m.vb})`) };
        out.unknown = Engine.extract(s, c => val(c) !== m.va && val(c) !== m.vb).length;
        out.notes.push('Grup dipilih manual berdasarkan kolom.');
      }
    }
    return out;
  }

  function detectTwo() {
    const out = { errors: [], notes: [], groups: null, sheetChoice: {}, unknown: 0 };
    const got = {};
    for (const g of ['A', 'B']) {
      const f = S.files[g], other = g === 'A' ? 'B' : 'A';
      if (!f) continue;
      if (f.error) { out.errors.push(`Group ${g}: ${f.error}`); continue; }
      const sheets = f.sheets.filter(s => s.data.length), valid = sheets.filter(s => s.valid);
      if (!valid.length) {
        if (!sheets.length) out.errors.push(`Group ${g}: file tidak berisi data.`);
        sheets.forEach(s => out.errors.push(`Group ${g}: ${columnProblem(s)}`));
        continue;
      }
      let sheet = valid.find(s => s.name === S.pick[g]);
      if (!sheet) {
        const own = valid.filter(s => Engine.groupOf(s.name) === g);
        const col = valid.filter(s => 'group' in s.cols && columnValues(s, s.cols.group).some(v => Engine.groupOf(v) === g));
        sheet = own.length === 1 ? own[0] : valid.length === 1 ? valid[0] : col.length === 1 ? col[0] : null;
      }
      if (valid.length > 1) out.sheetChoice[g] = { names: valid.map(s => s.name), value: sheet ? sheet.name : '' };
      if (!sheet) { out.errors.push(`Group ${g}: file berisi beberapa sheet data. Pilih sheet yang dipakai.`); continue; }
      if (Engine.groupOf(sheet.name) === other) { out.errors.push(`File untuk Group ${g} memakai sheet "${sheet.name}" (Group ${other}). Periksa apakah file tertukar.`); continue; }
      let filter = null, label = '';
      if ('group' in sheet.cols) {
        const col = sheet.cols.group, of = c => Engine.groupOf(c[col]);
        const found = new Set(sheet.data.map(d => of(d.cells)).filter(Boolean));
        if (found.size) {
          if (!found.has(g)) { out.errors.push(`File untuk Group ${g} hanya berisi Group ${other}. Periksa apakah file tertukar.`); continue; }
          filter = c => of(c) === g; label = ` (${sheet.headers[col]} = ${g})`;
          out.unknown += Engine.extract(sheet, c => !of(c)).length;
          if (found.has(other)) out.notes.push(`File Group ${g} berisi dua grup; hanya baris Group ${g} yang dipakai.`);
        }
      }
      const fileGroup = Engine.groupOf(f.name.replace(/\.xlsx?$/i, ''), false);
      if (fileGroup === other) out.notes.push(`Perhatian: nama file "${f.name}" menyebut Group ${other}, tetapi diunggah sebagai Group ${g}.`);
      got[g] = fromSheets(f, sheet, filter, label);
    }
    if (got.A && got.B) {
      out.groups = got;
      const sig = g => JSON.stringify(got[g].records.map(r => [r.odoo, r.sap, r.barcode, r.rawQty]));
      if (sig('A') === sig('B')) out.notes.push('Perhatian: isi Group A dan Group B persis sama. Pastikan Anda tidak mengunggah file yang sama dua kali.');
    } else if (!out.errors.length && (S.files.A || S.files.B)) {
      out.errors.push(`Group ${S.files.A ? 'B' : 'A'} belum ditemukan. Silakan unggah file Group ${S.files.A ? 'B' : 'A'}.`);
    }
    return out;
  }

  /* ---------- Render bagian upload ---------- */
  const opt = (value, label, cur) => `<option value="${esc(value)}"${String(value) === String(cur) ? ' selected' : ''}>${esc(label)}</option>`;
  const select = (id, items, cur) => `<select data-k="${id}">${opt('', '— pilih —', cur)}${items.map(i => opt(i[0], i[1], cur)).join('')}</select>`;

  function renderDrops() {
    const slots = S.mode === 1 ? [['F', 'File Excel (Group A + Group B)']] : [['A', 'File Group A'], ['B', 'File Group B']];
    $('drops').className = 'drops' + (S.mode === 1 ? ' single' : '');
    $('drops').innerHTML = slots.map(([slot, label]) => {
      const f = S.files[slot];
      const count = f && f.sheets ? f.sheets.reduce((t, s) => t + s.data.length, 0) : 0;
      return `<div class="drop" data-slot="${slot}"><b>${label}</b>
        <p>${f ? esc(f.name) + (f.sheets ? ` · ${fmt(count)} baris data` : '') : 'XLSX atau XLS'}</p>
        <label class="btn ${f ? '' : 'primary'}"><i class="fa-solid fa-file-arrow-up"></i> ${f ? 'GANTI FILE' : 'PILIH FILE'}<input type="file" accept=".xlsx,.xls"></label></div>`;
    }).join('');
  }

  function renderManual(d) {
    let html = '';
    if (S.mode === 2) {
      for (const g in d.sheetChoice) html += `<div class="box"><label>Sheet untuk Group ${g}: ${select('pick' + g, d.sheetChoice[g].names.map(n => [n, n]), d.sheetChoice[g].value)}</label></div>`;
    } else if (d.needManual) {
      const m = S.manual, valid = S.files.F.sheets.filter(s => s.valid && s.data.length);
      const names = valid.map(s => [s.name, s.name]);
      html = `<div class="box"><b>Pilihan manual</b><label>Cara memisahkan grup: ${select('how', [['sheet', 'Berdasarkan sheet'], ['column', 'Berdasarkan kolom']], m.how)}</label>`;
      if (m.how === 'sheet') html += `<label>Sheet Group A: ${select('sa', names, m.sa)}</label><label>Sheet Group B: ${select('sb', names, m.sb)}</label>`;
      if (m.how === 'column') {
        html += `<label>Sheet: ${select('sheet', names, m.sheet)}</label>`;
        const s = valid.find(x => x.name === m.sheet);
        if (s) {
          html += `<label>Kolom identitas grup: ${select('col', s.headers.map((h, i) => [i, h]), m.col)}</label>`;
          if (m.col !== '') {
            const vals = columnValues(s, +m.col).slice(0, 200).map(v => [v, v]);
            html += `<label>Nilai untuk Group A: ${select('va', vals, m.va)}</label><label>Nilai untuk Group B: ${select('vb', vals, m.vb)}</label>`;
          }
        }
      }
      html += '</div>';
    }
    $('manual').innerHTML = html;
  }

  const listRows = rows => `<div>${rows.slice(0, 200).map(esc).join('<br>')}${rows.length > 200 ? '<br>… dan lainnya' : ''}</div>`;

  function render() {
    renderDrops();
    const d = S.mode === 1 ? detectSingle() : detectTwo();
    renderManual(d);
    const errors = [...d.errors];
    let sum = '', dec = '';
    S.groups = null;
    if (d.groups) {
      const st = { A: Engine.groupStats(d.groups.A.records), B: Engine.groupStats(d.groups.B.records) };
      for (const g of ['A', 'B']) if (!st[g].sku) errors.push(`Group ${g} tidak memiliki baris dengan kode produk.`);
      sum = '<div class="groups">' + ['A', 'B'].map(g => `<div><h3>GROUP ${g}</h3><dl>
        <dt>File/sheet</dt><dd>${esc(d.groups[g].source)}</dd><dt>Jumlah SKU</dt><dd>${fmt(st[g].sku)}</dd>
        <dt>Jumlah baris</dt><dd>${fmt(st[g].rows)}</dd><dt>Jumlah quantity</dt><dd>${fmt(st[g].qty)}</dd></dl></div>`).join('') + '</div>';
      const both = k => st.A[k] + st.B[k];
      const nDup = st.A.dups.length + st.B.dups.length;
      if (nDup) {
        const rows = ['A', 'B'].flatMap(g => st[g].dups.map(s => `Group ${g}: ${s.odoo || s.sap || s.barcode} — ${s.rows.length} baris (${s.rows.map(r => r.sheet + ' baris ' + r.line + ': ' + (r.rawQty || 'kosong')).join('; ')})`));
        dec += `<div class="box msg warn"><b>${nDup} SKU muncul lebih dari sekali dalam satu grup.</b><details><summary>Lihat daftar</summary>${listRows(rows)}</details>
          <label>Perlakuan: ${select('dup', [['sum', 'Jumlahkan quantity (agregasi)'], ['exclude', 'Jangan jumlahkan, keluarkan untuk dicek']], S.choice.dup)}</label></div>`;
      }
      const nBad = both('blank') + both('invalid');
      if (nBad) {
        const rows = ['A', 'B'].flatMap(g => d.groups[g].records.filter(r => r.q.kind !== 'ok').map(r => `Group ${g}: ${r.sheet} baris ${r.line}, ${r.odoo || r.sap || r.barcode || '(tanpa kode)'}, qty "${r.rawQty}"`));
        dec += `<div class="box msg warn"><b>${nBad} baris memiliki quantity kosong atau bukan angka.</b><details><summary>Lihat daftar</summary>${listRows(rows)}</details>
          <label>Perlakuan: ${select('badQty', [['zero', 'Hitung sebagai 0'], ['skip', 'Lewati baris tersebut']], S.choice.badQty)}</label></div>`;
      }
      if (d.unknown) dec += `<div class="box msg warn"><label><input type="checkbox" data-k="skipUnknown"${S.choice.skipUnknown ? ' checked' : ''}> ${d.unknown} baris tidak jelas grupnya. Centang untuk melewati baris tersebut dan melanjutkan.</label></div>`;
      const noCode = st.A.noCode.length + st.B.noCode.length;
      if (noCode) d.notes.push(`${noCode} baris tanpa kode produk tidak ikut dibandingkan (tercatat di sheet Catatan Data saat export).`);
      if (both('thousands')) d.notes.push(`${both('thousands')} quantity berupa teks seperti "1.000" dibaca sebagai ribuan. Mohon dicek.`);
      const all = d.groups.A.records.concat(d.groups.B.records);
      const lost = all.filter(r => [r.odoo, r.sap, r.barcode].some(c => /^\d+(\.\d+)?E\+\d+$/.test(c))).length;
      if (lost) errors.push(`${lost} kode produk tersimpan dalam notasi ilmiah (mis. 8.99E+12). Ubah kolom kode menjadi Text di file sumber.`);
      if (!errors.length) S.groups = d.groups;
      S.needs = { dup: !!nDup, badQty: !!nBad, unknown: !!d.unknown };
      S.notes = d.notes;
    }
    $('messages').innerHTML = errors.map(e => msg('error', e)).join('') + d.notes.map(n => msg(/^Perhatian|dicek/.test(n) ? 'warn' : 'info', n)).join('');
    $('summary').innerHTML = sum;
    $('decisions').innerHTML = dec;
    updateButton();
  }

  function updateButton() {
    const b = $('analyzeBtn'), c = S.choice;
    b.hidden = !S.groups;
    b.disabled = !S.groups || (S.needs.dup && !c.dup) || (S.needs.badQty && !c.badQty) || (S.needs.unknown && !c.skipUnknown);
  }

  async function analyze() {
    if (!S.groups || $('analyzeBtn').disabled) return;
    await busy('Menganalisa SKU…');
    try {
      S.result = Engine.compare(S.groups.A.records, S.groups.B.records, S.choice);
      S.filter = 'all'; S.sort = null; S.search = ''; $('search').value = ''; S.page = S.page2 = 0;
      $('results').hidden = false;
      renderResults();
      $('secDash').scrollIntoView();
    } finally { idle(); }
  }

  /* ---------- Hasil ---------- */
  function statList() {
    const s = S.result.stats;
    return [['Total SKU Group A', fmt(s.skuA)], ['Total SKU Group B', fmt(s.skuB)], ['SKU berhasil dibandingkan', fmt(s.compared)],
      ['SKU quantity sama', fmt(s.match)], ['SKU quantity berbeda', fmt(s.disc)], ['Hanya di Group A', fmt(s.onlyA)], ['Hanya di Group B', fmt(s.onlyB)],
      ['Total quantity A', fmt(s.totalA)], ['Total quantity B', fmt(s.totalB)], ['Selisih bersih (B − A)', fmt(s.net)], ['Total absolute variance', fmt(s.absTotal)],
      ['SKU Agreement Rate', pct(s.agreement)], ['Discrepancy Rate', pct(s.discrepancy)]];
  }

  function renderResults() {
    const ex = S.result.excluded.length;
    $('notes').innerHTML = (ex ? msg('warn', `${ex} baris tidak ikut dihitung. Rinciannya ada di sheet Catatan Data pada hasil export.`) : '')
      + Engine.hints(S.result.items).map(h => msg('warn', `${h.type}: ${h.x.odoo || h.x.sap} ${h.x.name} ↔ ${h.y.odoo || h.y.sap} ${h.y.name}`)).join('');
    $('stats').innerHTML = statList().map(([k, v]) => `<div class="stat"><span>${k}</span><b>${v}</b></div>`).join('');
    renderFilters(); renderDetail(); renderRecount(); renderCharts();
  }

  const FILTERS = [['all', 'Semua SKU'], ['match', 'Match'], ['disc', 'Discrepancy'], ['a', 'Hanya Group A'], ['b', 'Hanya Group B'], ['pos', 'Selisih positif'], ['neg', 'Selisih negatif'], ['big', 'Selisih terbesar']];
  const TEST = { all: () => true, big: i => i.abs > 0, match: i => i.status === 'MATCH', disc: i => i.status === 'DISCREPANCY', a: i => i.status === 'ONLY GROUP A', b: i => i.status === 'ONLY GROUP B', pos: i => i.diff > 0, neg: i => i.diff < 0 };
  const COLS = [['no', 'No', 1], ['odoo', 'Odoo Code'], ['sap', 'SAP Code'], ['name', 'Nama Produk'], ['qa', 'Qty A', 1], ['qb', 'Qty B', 1], ['diff', 'Selisih', 1], ['hasil', 'Hasil SO', 1], ['abs', 'Abs. Variance', 1], ['pct', '% Selisih', 1], ['status', 'Status']];

  function renderFilters() {
    $('filters').innerHTML = FILTERS.map(([k, l]) => `<button class="chip${S.filter === k ? ' active' : ''}" data-f="${k}">${l}</button>`).join('');
  }

  function cell(item, key) {
    if (key === 'status' || key === 'prio') return `<td><span class="tag ${esc(item[key].split(' ')[0])}">${esc(item[key])}</span></td>`;
    if (key === 'hasil') return `<td class="num">${item.status === 'MATCH' ? fmt(item.qa) : 'Hitung ulang'}</td>`;
    if (key === 'pct') return `<td class="num">${pct(item.pct)}</td>`;
    if (['no', 'qa', 'qb', 'diff', 'abs'].includes(key)) return `<td class="num">${fmt(item[key])}</td>`;
    return `<td${key === 'name' ? ' class="name"' : ''}>${esc(item[key])}</td>`;
  }

  function table(id, pagerId, pageKey, cols, rows, sortable) {
    const pages = Math.max(1, Math.ceil(rows.length / PAGE));
    S[pageKey] = Math.min(S[pageKey], pages - 1);
    const start = S[pageKey] * PAGE;
    $(id).innerHTML = `<thead><tr>${cols.map(([k, l]) => `<th${sortable ? ` data-s="${k}"` : ''}>${l}${sortable && S.sort && S.sort.key === k ? (S.sort.dir > 0 ? ' ▲' : ' ▼') : ''}</th>`).join('')}</tr></thead>
      <tbody>${rows.slice(start, start + PAGE).map(r => `<tr>${cols.map(([k]) => cell(r, k)).join('')}</tr>`).join('') || `<tr><td colspan="${cols.length}">Tidak ada data.</td></tr>`}</tbody>`;
    $(pagerId).innerHTML = `<span>${fmt(rows.length)} SKU · hal. ${S[pageKey] + 1}/${pages}</span>
      <button class="btn" data-p="-1"${S[pageKey] ? '' : ' disabled'}>‹</button><button class="btn" data-p="1"${S[pageKey] < pages - 1 ? '' : ' disabled'}>›</button>`;
  }

  function renderDetail() {
    const q = S.search.trim().toLowerCase();
    let rows = S.result.items.filter(i => TEST[S.filter](i) && (!q || (i.odoo + '\n' + i.sap + '\n' + i.name).toLowerCase().includes(q)));
    const sort = S.sort || (S.filter === 'big' ? { key: 'abs', dir: -1 } : null);
    if (sort) rows.sort((x, y) => {
      const val = i => sort.key === 'hasil' ? (i.status === 'MATCH' ? i.qa : null) : i[sort.key];
      const a = val(x), b = val(y);
      return sort.dir * (typeof a === 'string' ? a.localeCompare(b) : (a ?? -Infinity) - (b ?? -Infinity) || 0);
    });
    table('detail', 'pager', 'page', COLS, rows, true);
  }

  const ORDER = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'];
  function recountRows() {
    return S.result.items.filter(i => i.status !== 'MATCH').map(i => ({ ...i, prio: Engine.priority(i, limits) }))
      .sort((a, b) => ORDER.indexOf(a.prio) - ORDER.indexOf(b.prio) || b.abs - a.abs);
  }
  function renderRecount() {
    table('recount', 'pager2', 'page2', [['prio', 'Prioritas'], ...COLS.filter(c => !['no', 'pct', 'hasil'].includes(c[0]))], recountRows(), false);
  }

  function chart(id, type, labels, data, colors) {
    if (charts[id]) charts[id].destroy();
    charts[id] = new window.Chart($(id), { type, data: { labels, datasets: [{ data, backgroundColor: colors }] },
      options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: type === 'doughnut', position: 'bottom' } } } });
  }
  function renderPriorityChart() {
    if (!window.Chart) return;
    const rows = recountRows();
    chart('cPrio', 'bar', [...ORDER, 'MATCH'], [...ORDER.map(p => rows.filter(r => r.prio === p).length), S.result.stats.match], ['#c0392b', '#e67e22', '#e0a800', '#1d5fd1', '#17794a']);
  }
  function renderCharts() {
    if (!window.Chart) { $('secChart').innerHTML = msg('warn', 'Grafik tidak tampil karena Chart.js belum termuat (perlu internet).'); return; }
    const s = S.result.stats;
    chart('cQty', 'bar', ['Group A', 'Group B'], [s.totalA, s.totalB], ['#0b1f3a', '#1d5fd1']);
    chart('cMatch', 'doughnut', ['MATCH', 'DISCREPANCY'], [s.match, s.disc], ['#17794a', '#c0392b']);
    renderPriorityChart();
  }

  /* ---------- Export ---------- */
  async function exportExcel() {
    if (!S.result) return;
    await busy('Menyusun Excel…');
    try {
      const bytes = Report.build({
        result: S.result, recount: recountRows(), hints: Engine.hints(S.result.items),
        info: { sourceA: S.groups.A.source, sourceB: S.groups.B.source, rows: { A: S.groups.A.records.length, B: S.groups.B.records.length },
          notes: [['Batas prioritas LOW / MEDIUM / HIGH', `${limits.low} / ${limits.med} / ${limits.high}`],
            ['Perlakuan SKU duplikat', S.needs.dup ? (S.choice.dup === 'sum' ? 'Dijumlahkan' : 'Dikeluarkan') : 'Tidak ada duplikat'],
            ['Perlakuan qty kosong/tidak valid', S.needs.badQty ? (S.choice.badQty === 'zero' ? 'Dihitung 0' : 'Dilewati') : 'Tidak ada'],
            ['Baris tidak ikut dihitung', S.result.excluded.length]] }
      });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
      a.download = `Perbandingan_Quantity_SO_Group_A_vs_B_${new Date().toLocaleDateString('sv-SE')}.xlsx`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    } catch (e) {
      alert('Export gagal: ' + e.message);
    } finally { idle(); }
  }

  /* ---------- Event ---------- */
  document.querySelectorAll('.mode').forEach(b => b.onclick = () => {
    document.querySelectorAll('.mode').forEach(x => x.classList.toggle('active', x === b));
    S = fresh(+b.dataset.mode); $('results').hidden = true; render();
  });
  $('drops').addEventListener('change', e => {
    const slot = e.target.closest('.drop').dataset.slot, file = e.target.files[0];
    e.target.value = '';
    loadFile(slot, file);
  });
  for (const type of ['dragover', 'dragleave', 'drop']) $('drops').addEventListener(type, e => {
    const box = e.target.closest('.drop');
    if (!box) return;
    e.preventDefault();
    box.classList.toggle('over', type === 'dragover');
    if (type === 'drop') loadFile(box.dataset.slot, e.dataTransfer.files[0]);
  });
  $('manual').addEventListener('change', e => {
    const k = e.target.dataset.k, v = e.target.value;
    invalidate(false);
    if (k === 'pickA' || k === 'pickB') S.pick[k.slice(4)] = v;
    else {
      S.manual[k] = v;
      if (k === 'how') Object.assign(S.manual, { sa: '', sb: '', sheet: '', col: '', va: '', vb: '' });
      if (k === 'sheet') Object.assign(S.manual, { col: '', va: '', vb: '' });
      if (k === 'col') Object.assign(S.manual, { va: '', vb: '' });
    }
    render();
  });
  $('decisions').addEventListener('change', e => {
    const k = e.target.dataset.k;
    if (!k) return;
    S.choice[k] = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
    S.result = null; $('results').hidden = true;
    updateButton();
  });
  $('analyzeBtn').onclick = analyze;
  $('exportBtn').onclick = exportExcel;
  $('resetBtn').onclick = () => { S = fresh(S.mode); $('results').hidden = true; render(); window.scrollTo(0, 0); };
  $('filters').onclick = e => { const f = e.target.dataset.f; if (f) { S.filter = f; S.sort = null; S.page = 0; renderFilters(); renderDetail(); } };
  let timer;
  $('search').oninput = e => { clearTimeout(timer); timer = setTimeout(() => { if (S.result) { S.search = e.target.value; S.page = 0; renderDetail(); } }, 200); };
  $('detail').onclick = e => {
    const th = e.target.closest('th');
    if (!th) return;
    const key = th.dataset.s;
    S.sort = { key, dir: S.sort && S.sort.key === key ? -S.sort.dir : (key === 'abs' || key === 'diff' ? -1 : 1) };
    S.page = 0; renderDetail();
  };
  for (const [id, key, fn] of [['pager', 'page', renderDetail], ['pager2', 'page2', renderRecount]])
    $(id).onclick = e => { const b = e.target.closest('[data-p]'); if (b) { S[key] += +b.dataset.p; fn(); } };
  for (const id of ['limLow', 'limMed', 'limHigh']) $(id).oninput = () => {
    const v = ['limLow', 'limMed', 'limHigh'].map(x => $(x).value === '' ? NaN : Number($(x).value));
    const ok = v[0] >= 0 && v[0] < v[1] && v[1] < v[2];
    $('limErr').hidden = ok;
    $('limErr').textContent = ok ? '' : 'Batas harus berurutan: LOW < MEDIUM < HIGH. Nilai terakhir yang valid masih dipakai.';
    if (!ok) return;
    [limits.low, limits.med, limits.high] = v;
    if (S.result) { S.page2 = 0; renderRecount(); renderPriorityChart(); }
  };
  $('menuBtn').onclick = () => document.body.classList.toggle('open');
  $('shade').onclick = $('sidebar').onclick = () => document.body.classList.remove('open');
  // Ikon menu tetap terlihat bila Font Awesome gagal dimuat.
  window.addEventListener('load', () => {
    const i = document.querySelector('#menuBtn i');
    if (getComputedStyle(i, '::before').content === 'none') document.querySelector('.fallback').style.display = 'inline';
  });
  render();
})();

if (typeof module !== 'undefined') module.exports = { Engine, Report, workbookToSheets };
