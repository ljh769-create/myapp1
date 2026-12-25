// 외부 라이브러리 없이 .xlsx / .csv 를 2차원 배열로 읽기 (첫 번째 시트)
// .xls(옛 형식)는 지원하지 않음 → 엑셀에서 '다른 이름으로 저장 > .xlsx' 후 올리기
window.readSheetFile = async function readSheetFile(file) {
  const buf = new Uint8Array(await file.arrayBuffer());
  const isZip = buf[0] === 0x50 && buf[1] === 0x4b;
  if (isZip) return readXlsx(buf);
  if (buf[0] === 0xd0 && buf[1] === 0xcf) throw new Error('옛날 엑셀(.xls) 파일이에요. 엑셀에서 열고 "다른 이름으로 저장 → Excel 통합 문서(.xlsx)"로 저장해서 올려 주세요.');
  return readCsv(buf);

  function readCsv(bytes) {
    let text = new TextDecoder('utf-8').decode(bytes);
    if (text.includes('�')) text = new TextDecoder('euc-kr').decode(bytes); // 한글 엑셀 CSV 기본 인코딩
    text = text.replace(/^﻿/, '');
    const rows = []; let row = [], cell = '', q = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) {
        if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c;
      } else if (c === '"') q = true;
      else if (c === ',' || c === '\t') { row.push(cell); cell = ''; }
      else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
      else cell += c;
    }
    if (cell || row.length) { row.push(cell); rows.push(row); }
    return rows;
  }

  async function readXlsx(bytes) {
    const files = await unzip(bytes, (n) => n === 'xl/sharedStrings.xml' || n === 'xl/workbook.xml' || n === 'xl/_rels/workbook.xml.rels' || /^xl\/worksheets\/sheet\d+\.xml$/.test(n));
    const xml = (s) => new DOMParser().parseFromString(s, 'application/xml');
    const shared = [];
    if (files['xl/sharedStrings.xml']) {
      for (const si of xml(files['xl/sharedStrings.xml']).getElementsByTagName('si')) {
        shared.push([...si.getElementsByTagName('t')].map((t) => t.textContent).join(''));
      }
    }
    // 첫 번째 시트 경로 찾기
    let sheetPath = 'xl/worksheets/sheet1.xml';
    try {
      const wb = xml(files['xl/workbook.xml']);
      const first = wb.getElementsByTagName('sheet')[0];
      const rid = first.getAttribute('r:id') || first.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id');
      for (const r of xml(files['xl/_rels/workbook.xml.rels']).getElementsByTagName('Relationship')) {
        if (r.getAttribute('Id') === rid) { const t = r.getAttribute('Target').replace(/^\//, ''); sheetPath = t.startsWith('xl/') ? t : 'xl/' + t; }
      }
    } catch { /* 기본값 사용 */ }
    const sheet = files[sheetPath] || files[Object.keys(files).find((k) => k.startsWith('xl/worksheets/'))];
    if (!sheet) throw new Error('시트를 찾지 못했어요.');
    const rows = [];
    const colIdx = (ref) => { let n = 0; for (const ch of ref.replace(/\d+/g, '')) n = n * 26 + ch.charCodeAt(0) - 64; return n - 1; };
    for (const r of xml(sheet).getElementsByTagName('row')) {
      const ri = Number(r.getAttribute('r')) - 1;
      const out = [];
      for (const c of r.getElementsByTagName('c')) {
        const t = c.getAttribute('t');
        const v = c.getElementsByTagName('v')[0];
        let val = '';
        if (t === 's') val = shared[Number(v?.textContent)] ?? '';
        else if (t === 'inlineStr') val = [...c.getElementsByTagName('t')].map((x) => x.textContent).join('');
        else val = v ? v.textContent : '';
        out[colIdx(c.getAttribute('r'))] = val;
      }
      rows[ri >= 0 ? ri : rows.length] = [...out].map((x) => x ?? '');
    }
    return Array.from(rows, (r) => r || []);
  }

  async function unzip(bytes, want) {
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let eocd = -1;
    for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 70000); i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    if (eocd < 0) throw new Error('엑셀 파일을 읽지 못했어요.');
    const count = dv.getUint16(eocd + 10, true);
    let off = dv.getUint32(eocd + 16, true);
    const out = {};
    for (let k = 0; k < count; k++) {
      const method = dv.getUint16(off + 10, true);
      const csize = dv.getUint32(off + 20, true);
      const nlen = dv.getUint16(off + 28, true), xlen = dv.getUint16(off + 30, true), clen = dv.getUint16(off + 32, true);
      const lho = dv.getUint32(off + 42, true);
      const name = new TextDecoder().decode(bytes.subarray(off + 46, off + 46 + nlen));
      off += 46 + nlen + xlen + clen;
      if (!want(name)) continue;
      const start = lho + 30 + dv.getUint16(lho + 26, true) + dv.getUint16(lho + 28, true);
      const data = bytes.subarray(start, start + csize);
      let raw;
      if (method === 0) raw = data;
      else if (method === 8) raw = new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
      else continue;
      out[name] = new TextDecoder('utf-8').decode(raw);
    }
    return out;
  }
};
