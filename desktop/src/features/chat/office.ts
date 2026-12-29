// Đóng gói câu trả lời của AI thành tệp Office. Tệp Office là một file zip chứa XML, không cần thư viện ngoài.

const encoder = new TextEncoder();
const CRC = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n >>> 0;
});
const crc32 = (bytes: Uint8Array) => {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = CRC[(crc ^ byte) & 255]! ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
};

/** Zip không nén (stored): đủ cho tệp Office vài chục KB. */
export function zip(files: Record<string, string>): Uint8Array {
  const parts: Uint8Array[] = [];
  const index: Uint8Array[] = [];
  let offset = 0;
  const header = (size: number, fields: [number, number, 2 | 4][]) => {
    const view = new DataView(new ArrayBuffer(size));
    for (const [at, value, width] of fields)
      if (width === 2) view.setUint16(at, value, true);
      else view.setUint32(at, value, true);
    return new Uint8Array(view.buffer);
  };
  for (const [name, text] of Object.entries(files)) {
    const path = encoder.encode(name);
    const body = encoder.encode(text);
    const crc = crc32(body);
    // 0x800: tên tệp UTF-8; 0x21: ngày 1980-01-01.
    const shared: [number, number, 2 | 4][] = [
      [0, 20, 2],
      [2, 0x800, 2],
      [8, 0x21, 2],
      [10, crc, 4],
      [14, body.length, 4],
      [18, body.length, 4],
      [22, path.length, 2],
    ];
    const shift = (by: number) =>
      shared.map(([at, value, width]) => [at + by, value, width] as [number, number, 2 | 4]);
    parts.push(header(30, [[0, 0x04034b50, 4], ...shift(4)]), path, body);
    index.push(header(46, [[0, 0x02014b50, 4], [4, 20, 2], ...shift(6), [42, offset, 4]]), path);
    offset += 30 + path.length + body.length;
  }
  const count = Object.keys(files).length;
  const size = index.reduce((sum, part) => sum + part.length, 0);
  const end = header(22, [
    [0, 0x06054b50, 4],
    [8, count, 2],
    [10, count, 2],
    [12, size, 4],
    [16, offset, 4],
  ]);
  const all = [...parts, ...index, end];
  const out = new Uint8Array(offset + size + end.length);
  let at = 0;
  for (const part of all) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

const esc = (text: string) =>
  text
    // XML không nhận ký tự điều khiển.
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
const plain = (line: string) => line.replace(/\*\*|`/g, '');
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const OOXML = 'application/vnd.openxmlformats-officedocument';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const rels = (targets: [string, string][]) =>
  `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${targets
    .map(([type, target], at) => `<Relationship Id="rId${at + 1}" Type="${REL}/${type}" Target="${target}"/>`)
    .join('')}</Relationships>`;
const types = (parts: [string, string][]) =>
  `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${parts
    .map(([name, type]) => `<Override PartName="/${name}" ContentType="${OOXML}.${type}+xml"/>`)
    .join('')}</Types>`;

export function docx(source: string): Uint8Array {
  const body = source
    .split('\n')
    .map((line) => {
      const heading = /^(#{1,3})\s+(.*)/.exec(line);
      const bullet = /^\s*[-*•]\s+(.*)/.exec(line);
      const text = plain(heading ? heading[2]! : bullet ? '•  ' + bullet[1]! : line);
      const size = heading ? 40 - heading[1]!.length * 4 : 24;
      return `<w:p><w:pPr><w:spacing w:after="120"/>${bullet ? '<w:ind w:left="360"/>' : ''}</w:pPr><w:r><w:rPr>${heading ? '<w:b/>' : ''}<w:sz w:val="${size}"/></w:rPr><w:t xml:space="preserve">${esc(text)}</w:t></w:r></w:p>`;
    })
    .join('');
  return zip({
    '[Content_Types].xml': types([['word/document.xml', 'wordprocessingml.document.main']]),
    '_rels/.rels': rels([['officeDocument', 'word/document.xml']]),
    'word/document.xml': `${XML}<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}</w:body></w:document>`,
  });
}

function endCsvCell(rows: string[][], delimiter: string, cell: string) {
  rows.at(-1)!.push(cell);
  if (delimiter === '\n') rows.push([]);
}

export function parseCsv(source: string): string[][] {
  const rows: string[][] = [[]];
  let cell = '';
  let quoted = false;
  const text = source.replace(/\r/g, '').replace(/\n+$/, '');
  for (let at = 0; at < text.length; at++) {
    const char = text[at]!;
    if (quoted) {
      if (char !== '"') cell += char;
      else if (text[at + 1] === '"') cell += text[++at]!;
      else quoted = false;
    } else if (char === '"' && !cell) quoted = true;
    else if (char === ',' || char === '\n') {
      endCsvCell(rows, char, cell);
      cell = '';
    } else cell += char;
  }
  rows.at(-1)!.push(cell);
  return rows;
}

export function xlsx(source: string): Uint8Array {
  // Ô luôn là chữ hoặc số, không bao giờ là công thức.
  const rows = parseCsv(source)
    .map(
      (row) =>
        `<row>${row
          .map((cell) =>
            /^-?(0|[1-9]\d{0,14})(\.\d+)?$/.test(cell)
              ? `<c><v>${cell}</v></c>`
              : `<c t="inlineStr"><is><t xml:space="preserve">${esc(cell)}</t></is></c>`,
          )
          .join('')}</row>`,
    )
    .join('');
  const columns = Math.max(1, ...parseCsv(source).map((row) => row.length));
  const ns = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  return zip({
    '[Content_Types].xml': types([
      ['xl/workbook.xml', 'spreadsheetml.sheet.main'],
      ['xl/worksheets/sheet1.xml', 'spreadsheetml.worksheet'],
    ]),
    '_rels/.rels': rels([['officeDocument', 'xl/workbook.xml']]),
    'xl/workbook.xml': `${XML}<workbook xmlns="${ns}" xmlns:r="${REL}"><sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': rels([['worksheet', 'worksheets/sheet1.xml']]),
    'xl/worksheets/sheet1.xml': `${XML}<worksheet xmlns="${ns}"><cols><col min="1" max="${columns}" width="24" customWidth="1"/></cols><sheetData>${rows}</sheetData></worksheet>`,
  });
}

/** Mỗi trang cách nhau bằng dòng `---`; dòng `#` là tiêu đề, còn lại là nội dung. */
export function slidesOf(source: string) {
  return source
    .split(/^\s*---+\s*$/m)
    .map((block) => {
      const lines = block
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean);
      const title = plain((lines.shift() ?? '').replace(/^#+\s*/, ''));
      return { title, lines: lines.map((line) => plain(line.replace(/^([-*•]|#+)\s*/, ''))) };
    })
    .filter((slide) => slide.title || slide.lines.length);
}

const A = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const P = `xmlns:a="${A}" xmlns:r="${REL}" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"`;
const GROUP = '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>';

const box = (id: number, y: number, height: number, size: number, color: string, lines: string[], bullet: boolean) =>
  `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="Text ${id}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="838200" y="${y}"/><a:ext cx="10515600" cy="${height}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr wrap="square"><a:normAutofit/></a:bodyPr><a:lstStyle/>${(lines.length
    ? lines
    : ['']
  )
    .map(
      (line) =>
        `<a:p>${bullet ? '<a:pPr marL="342900" indent="-342900"><a:spcBef><a:spcPts val="1200"/></a:spcBef><a:buChar char="•"/></a:pPr>' : ''}<a:r><a:rPr lang="vi-VN" sz="${size}"${bullet ? '' : ' b="1"'}><a:solidFill><a:srgbClr val="${color}"/></a:solidFill></a:rPr><a:t>${esc(line)}</a:t></a:r></a:p>`,
    )
    .join('')}</p:txBody></p:sp>`;

function theme() {
  const color = (name: string, value: string) => `<a:${name}><a:srgbClr val="${value}"/></a:${name}>`;
  const colors = Object.entries({
    dk1: '1F2937',
    lt1: 'FFFFFF',
    dk2: '111827',
    lt2: 'F3F4F6',
    accent1: 'A855F7',
    accent2: 'D946EF',
    accent3: '6366F1',
    accent4: '0EA5E9',
    accent5: '10B981',
    accent6: 'F59E0B',
    hlink: '2563EB',
    folHlink: '7C3AED',
  })
    .map(([name, value]) => color(name, value))
    .join('');
  const font = '<a:latin typeface="Arial"/><a:ea typeface=""/><a:cs typeface=""/>';
  const three = (xml: string) => xml.repeat(3);
  const fill = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>';
  return `${XML}<a:theme xmlns:a="${A}" name="Lumina"><a:themeElements><a:clrScheme name="Lumina">${colors}</a:clrScheme><a:fontScheme name="Lumina"><a:majorFont>${font}</a:majorFont><a:minorFont>${font}</a:minorFont></a:fontScheme><a:fmtScheme name="Lumina"><a:fillStyleLst>${three(fill)}</a:fillStyleLst><a:lnStyleLst>${three(`<a:ln w="9525">${fill}</a:ln>`)}</a:lnStyleLst><a:effectStyleLst>${three('<a:effectStyle><a:effectLst/></a:effectStyle>')}</a:effectStyleLst><a:bgFillStyleLst>${three(fill)}</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`;
}

function addSlideFiles(files: Record<string, string>, slides: ReturnType<typeof slidesOf>) {
  slides.forEach((slide, at) => {
    const cover = at === 0;
    files[`ppt/slides/slide${at + 1}.xml`] =
      `${XML}<p:sld ${P}><p:cSld><p:spTree>${GROUP}${box(2, cover ? 2000000 : 500000, 1200000, cover ? 4400 : 3200, '7E22CE', [slide.title], false)}${slide.lines.length ? box(3, cover ? 3400000 : 1850000, cover ? 2400000 : 4500000, 2000, '1F2937', slide.lines, !cover) : ''}</p:spTree></p:cSld></p:sld>`;
    files[`ppt/slides/_rels/slide${at + 1}.xml.rels`] = rels([['slideLayout', '../slideLayouts/slideLayout1.xml']]);
  });
}

export function pptx(source: string): Uint8Array {
  const slides = slidesOf(source);
  if (!slides.length) slides.push({ title: 'Trang trống', lines: [] });
  const files: Record<string, string> = {
    '[Content_Types].xml': types([
      ['ppt/presentation.xml', 'presentationml.presentation.main'],
      ['ppt/slideMasters/slideMaster1.xml', 'presentationml.slideMaster'],
      ['ppt/slideLayouts/slideLayout1.xml', 'presentationml.slideLayout'],
      ['ppt/theme/theme1.xml', 'theme'],
      ...slides.map((_, at): [string, string] => [`ppt/slides/slide${at + 1}.xml`, 'presentationml.slide']),
    ]),
    '_rels/.rels': rels([['officeDocument', 'ppt/presentation.xml']]),
    'ppt/presentation.xml': `${XML}<p:presentation ${P}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst>${slides
      .map((_, at) => `<p:sldId id="${256 + at}" r:id="rId${at + 2}"/>`)
      .join(
        '',
      )}</p:sldIdLst><p:sldSz cx="12192000" cy="6858000"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`,
    'ppt/_rels/presentation.xml.rels': rels([
      ['slideMaster', 'slideMasters/slideMaster1.xml'],
      ...slides.map((_, at): [string, string] => ['slide', `slides/slide${at + 1}.xml`]),
    ]),
    'ppt/slideMasters/slideMaster1.xml': `${XML}<p:sldMaster ${P}><p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill><a:effectLst/></p:bgPr></p:bg><p:spTree>${GROUP}</p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst></p:sldMaster>`,
    'ppt/slideMasters/_rels/slideMaster1.xml.rels': rels([
      ['slideLayout', '../slideLayouts/slideLayout1.xml'],
      ['theme', '../theme/theme1.xml'],
    ]),
    'ppt/slideLayouts/slideLayout1.xml': `${XML}<p:sldLayout ${P} type="blank"><p:cSld><p:spTree>${GROUP}</p:spTree></p:cSld></p:sldLayout>`,
    'ppt/slideLayouts/_rels/slideLayout1.xml.rels': rels([['slideMaster', '../slideMasters/slideMaster1.xml']]),
    'ppt/theme/theme1.xml': theme(),
  };
  addSlideFiles(files, slides);
  return zip(files);
}

export const OFFICE: Record<string, (source: string) => Uint8Array> = { docx, xlsx, pptx };
