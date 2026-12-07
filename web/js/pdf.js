// Planche d'étiquettes en PDF (A4), sans bibliothèque : QR codes dessinés en vecteurs, texte en Helvetica.
/* global qrcode */

const W = 595.28;
const H = 841.89;
const MM = 72 / 25.4;
export const MARGIN_MM = 10;
const MARGIN = MARGIN_MM * MM;

// Une planche remplit une page A4. qr, pad : millimètres ; font : points. Marge d'erreur du QR code plus faible sur
// les plus petites : ses carrés sont plus gros, donc plus faciles à lire.
export const SIZES = {
  grande: { label: 'Grande', cols: 4, rows: 6, qr: 33, pad: 3, font: 9, level: 'M' },
  moyenne: { label: 'Moyenne', cols: 6, rows: 8, qr: 24, pad: 2.5, font: 7, level: 'M' },
  petite: { label: 'Petite', cols: 8, rows: 12, qr: 16, pad: 2, font: 5.5, level: 'L' },
  mini: { label: 'Mini', cols: 10, rows: 14, qr: 13, pad: 2, font: 4.5, level: 'L' },
};

// Helvetica de base : caractères Windows-1252. Les autres (emojis…) sont retirés.
const EXTRA = { '€': 0x80, '…': 0x85, Œ: 0x8c, '‘': 0x91, '’': 0x92, '“': 0x93, '”': 0x94, '–': 0x96, '—': 0x97, œ: 0x9c, Ÿ: 0x9f };
function encode(text) {
  let out = '';
  for (const c of String(text).normalize('NFC')) {
    const n = EXTRA[c] || c.codePointAt(0);
    if ((n >= 0x20 && n < 0x7f) || (n >= 0x80 && n <= 0xff)) out += String.fromCharCode(n);
  }
  return out.replace(/\s+/g, ' ').trim();
}

const ruler = document.createElement('canvas').getContext('2d');
function width(text, size, bold) {
  ruler.font = `${bold ? 'bold ' : ''}100px Helvetica, Arial, sans-serif`;
  return (ruler.measureText(text).width * size) / 100;
}
function fit(text, size, bold, max) {
  let t = String(text);
  if (width(t, size, bold) <= max) return t;
  while (t && width(t + '…', size, bold) > max) t = [...t].slice(0, -1).join('');
  return t.trimEnd() + '…';
}

const num = (x) => x.toFixed(2);
function textAt(text, size, bold, cx, y, max) {
  const t = fit(text, size, bold, max);
  const x = cx - width(t, size, bold) / 2;
  return `BT /F${bold ? 2 : 1} ${size} Tf ${num(x)} ${num(y)} Td (${encode(t).replace(/[\\()]/g, '\\$&')}) Tj ET\n`;
}

function qrAt(url, x, y, side, level) {
  const q = qrcode(0, level);
  q.addData(url);
  q.make();
  const n = q.getModuleCount();
  const k = (side / n).toFixed(5);
  let s = `q ${k} 0 0 ${k} ${num(x)} ${num(y)} cm\n`;
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (!q.isDark(r, c)) continue;
      let e = c;
      while (e + 1 < n && q.isDark(r, e + 1)) e++;
      s += `${c} ${n - 1 - r} ${e - c + 1} 1 re\n`;
      c = e;
    }
  }
  return s + 'f Q\n';
}

// labels : [{ url, title, text }] ; sz : une entrée de SIZES.
export function labelsPdf(labels, sz) {
  const { cols, rows, font: size } = sz;
  const side = sz.qr * MM;
  const pad = sz.pad * MM;
  const cw = (W - 2 * MARGIN) / cols;
  const ch = (H - 2 * MARGIN) / rows;
  const pages = [];
  labels.forEach((l, i) => {
    const k = i % (cols * rows);
    if (k === 0) pages.push('0.7 G 0.4 w [2 3] 0 d\n');
    const x = MARGIN + (k % cols) * cw;
    const top = H - MARGIN - Math.floor(k / cols) * ch;
    // Un seul trait de coupe entre deux étiquettes.
    let s = `${num(x)} ${num(top - ch)} ${num(cw)} ${num(ch)} re S\n`;
    s += qrAt(l.url, x + (cw - side) / 2, top - pad - side, side, sz.level);
    let y = top - pad - side - size * 1.25;
    if (l.title) {
      s += textAt(l.title, size, true, x + cw / 2, y, cw - 4);
      y -= size * 1.15;
    }
    s += textAt(l.text, size, false, x + cw / 2, y, cw - 4);
    pages[pages.length - 1] += s;
  });

  const font = (name) => `<< /Type /Font /Subtype /Type1 /BaseFont /${name} /Encoding /WinAnsiEncoding >>`;
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${5 + 2 * i} 0 R`).join(' ')}] >>`,
    font('Helvetica'), font('Helvetica-Bold')];
  pages.forEach((p, i) => {
    objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${6 + 2 * i} 0 R >>`);
    objs.push(`<< /Length ${p.length} >>\nstream\n${p}endstream`);
  });
  let out = '%PDF-1.4\n';
  const at = objs.map((o, i) => {
    const pos = out.length;
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
    return pos;
  });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${at.map((p) => String(p).padStart(10, '0') + ' 00000 n \n').join('')}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Uint8Array.from(out, (c) => c.charCodeAt(0)); // un caractère = un octet
}

// Ouvre le menu Partager du téléphone (Imprimer, Fichiers, Mail…) ; à défaut, télécharge.
export async function sharePdf(bytes, name) {
  const file = new File([bytes], name, { type: 'application/pdf' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return;
    } catch (e) {
      if (e.name === 'AbortError') return; // menu refermé
    }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file);
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
}
