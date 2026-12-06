/* Ported from the original Bind high-fidelity Word layout engine. */

(function () {
  'use strict';

/**
 * Bind's high-fidelity Word layout engine.
 *
 * docx-preview handles the OOXML structure and CSS page layout. The rendered
 * DOM is then measured and rebuilt as vector PDF pages with pdf-lib, keeping
 * real text, images, tables, headers/footers, page borders and text boxes.
 * Flowing documents are paginated at block boundaries before the PDF is built.
 */

const PX_TO_PT = 0.75;
const FONT_VERSION = '5.2.5';
const LOCAL_FONT_BASE = new URL('fonts/word/', window.location.href).href;
const SYMBOL_FONT_URL = LOCAL_FONT_BASE + 'DejaVuSans.ttf';
const FONT_BASES = {
  carlito: { label: 'Carlito', files: {
    normal: LOCAL_FONT_BASE + 'carlito-normal.woff',
    bold: LOCAL_FONT_BASE + 'carlito-bold.woff',
    italic: LOCAL_FONT_BASE + 'carlito-italic.woff',
    bolditalic: LOCAL_FONT_BASE + 'carlito-bolditalic.woff'
  }},
  caladea: { label: 'Caladea', files: {
    normal: LOCAL_FONT_BASE + 'caladea-normal.woff',
    bold: LOCAL_FONT_BASE + 'caladea-bold.woff',
    italic: LOCAL_FONT_BASE + 'caladea-italic.woff',
    bolditalic: LOCAL_FONT_BASE + 'caladea-bolditalic.woff'
  }},
  arimo: { label: 'Arimo', files: {
    normal: LOCAL_FONT_BASE + 'arimo-normal.woff',
    bold: LOCAL_FONT_BASE + 'arimo-bold.woff',
    italic: LOCAL_FONT_BASE + 'arimo-italic.woff',
    bolditalic: LOCAL_FONT_BASE + 'arimo-bolditalic.woff'
  }},
  tinos: { label: 'Tinos', files: {
    normal: LOCAL_FONT_BASE + 'tinos-normal.woff',
    bold: LOCAL_FONT_BASE + 'tinos-bold.woff',
    italic: LOCAL_FONT_BASE + 'tinos-italic.woff',
    bolditalic: LOCAL_FONT_BASE + 'tinos-bolditalic.woff'
  }},
  gelasio: { label: 'Gelasio', files: {
    normal: LOCAL_FONT_BASE + 'gelasio-normal.woff',
    bold: LOCAL_FONT_BASE + 'gelasio-bold.woff',
    italic: LOCAL_FONT_BASE + 'gelasio-italic.woff',
    bolditalic: LOCAL_FONT_BASE + 'gelasio-bolditalic.woff'
  }},
  garamond: { label: 'EB Garamond', files: {
    normal: LOCAL_FONT_BASE + 'garamond-normal.woff',
    bold: LOCAL_FONT_BASE + 'garamond-bold.woff',
    italic: LOCAL_FONT_BASE + 'garamond-italic.woff',
    bolditalic: LOCAL_FONT_BASE + 'garamond-bolditalic.woff'
  }},
  cousine: { label: 'Cousine', files: {
    normal: LOCAL_FONT_BASE + 'cousine-normal.woff',
    bold: LOCAL_FONT_BASE + 'cousine-bold.woff',
    italic: LOCAL_FONT_BASE + 'cousine-italic.woff',
    bolditalic: LOCAL_FONT_BASE + 'cousine-bolditalic.woff'
  }},
  noto: { label: 'Noto Sans', files: {
    normal: LOCAL_FONT_BASE + 'noto-normal.woff',
    bold: LOCAL_FONT_BASE + 'noto-bold.woff',
    italic: LOCAL_FONT_BASE + 'noto-italic.woff',
    bolditalic: LOCAL_FONT_BASE + 'noto-bolditalic.woff'
  }}
};
const SAFE_ALIASES = ['Aptos', 'Aptos Display', 'Calibri', 'Calibri Light', 'Cambria', 'Arial', 'Helvetica', 'Times New Roman', 'Times', 'Courier New', 'Courier', 'Georgia', 'Garamond', 'EB Garamond', 'Book Antiqua', 'Segoe UI', 'Tahoma', 'Verdana', 'Consolas', 'Symbol', 'Wingdings', 'Carlito', 'Caladea', 'Arimo', 'Tinos', 'Gelasio', 'Cousine', 'Noto Sans'];
function baseForFont(name) {
  const n = String(name || '').toLowerCase().replace(/^["']|["']$/g, '').trim();
  if (/courier|consolas|monospace|cousine|lucida console|fixed/.test(n)) return 'cousine';
  if (/georgia|gelasio/.test(n)) return 'gelasio';
  if (/garamond/.test(n)) return 'garamond';
  if (/times|serif|book antiqua|palatino|tinos|baskerville|didot|bodoni/.test(n)) return 'tinos';
  if (/cambria|caladea/.test(n)) return 'caladea';
  if (/calibri|carlito|aptos|segoe|tahoma|verdana|trebuchet|sans/.test(n)) return 'carlito';
  if (/arial|helvetica|arimo/.test(n)) return 'arimo';
  return 'carlito';
}
function variantFor(weight, style) {
  const numeric = typeof weight === 'number' ? weight : parseInt(weight, 10);
  const bold = weight === 'bold' || numeric >= 600;
  const italic = /italic|oblique/.test(String(style || ''));
  return bold ? (italic ? 'bolditalic' : 'bold') : (italic ? 'italic' : 'normal');
}
function firstFontFamily(value) {
  const text = String(value || '');
  const first = text.split(',')[0].trim().replace(/^["']|["']$/g, '');
  return first || 'sans-serif';
}
function parseColor(value) {
  if (!value || value === 'transparent') return null;
  let m = value.match(/rgba?\(([^)]+)\)/i);
  if (m) {
    const parts = m[1].split(/[,\s/]+/).filter(Boolean).map(Number);
    if (parts.length >= 3) return { r: parts[0] / 255, g: parts[1] / 255, b: parts[2] / 255, a: parts.length > 3 ? parts[3] : 1 };
  }
  m = value.match(/^#([0-9a-f]{3,8})$/i);
  if (m) {
    let h = m[1];
    if (h.length === 3) h = h.split('').map(c => c + c).join('');
    const r = parseInt(h.slice(0, 2), 16) / 255, g = parseInt(h.slice(2, 4), 16) / 255, b = parseInt(h.slice(4, 6), 16) / 255;
    const a = h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1;
    return { r, g, b, a };
  }
  return null;
}
function cssLength(value, fallback) {
  const n = parseFloat(value);
  return Number.isFinite(n) ? n : fallback;
}
function isVisible(el) {
  if (!el) return false;
  const cs = getComputedStyle(el);
  if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) === 0) return false;
  return true;
}
function decodeCssEscapes(text) {
  const symbolMap = {
    '\uf0b7': '•', '\uf0a7': '▪', '\uf0d8': '➢', '\uf0fc': '✓',
    '\uf06c': '●', '\uf06e': '■', '\uf075': '◆', '\uf076': '❖',
    '\uf0e0': '→', '\uf0e8': '⇒', '\uf0f0': '⇔'
  };
  return String(text).replace(/\\([0-9a-fA-F]{1,6})\s?/g, (_, hex) => {
    const code = parseInt(hex, 16);
    return symbolMap[String.fromCodePoint(code)] || String.fromCodePoint(code);
  }).replace(/[\uf000-\uf0ff]/g, ch => symbolMap[ch] || '').replace(/\\9/g, '\t').replace(/\\A/g, '\n').replace(/\\\\/g, '\\');
}
function decodeCssContent(content) {
  if (!content || content === 'none' || content === 'normal') return '';
  let out = '';
  const pattern = /"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)'|([^"']+)/g;
  let match;
  while ((match = pattern.exec(String(content)))) {
    if (match[1] != null) out += decodeCssEscapes(match[1]);
    else if (match[2] != null) out += decodeCssEscapes(match[2]);
    else {
      const bare = match[3].trim();
      if (bare && !/^(counter|counters)\s*\(/i.test(bare)) out += bare;
    }
  }
  return out;
}
let fontBuffers = {};
let aliasBase = {};
let registeredFontAliases = new Set();
let fontAssetsPromise = null;
let documentDefaultFont = 'Calibri';
const embeddedFonts = {};
const embeddedFontNames = new Set();
const validatedExactFonts = new Set();
let localFontQuery = null;
const measureCanvas = document.createElement('canvas').getContext('2d');
function measureMetrics(fontString, text) {
  measureCanvas.font = fontString;
  const m = measureCanvas.measureText(text || 'M');
  const ascent = m.fontBoundingBoxAscent || m.actualBoundingBoxAscent || 0;
  const descent = m.fontBoundingBoxDescent || m.actualBoundingBoxDescent || 0;
  return { ascent, descent, width: m.width };
}
function baselineForRect(rect, fontString, text) {
  const m = measureMetrics(fontString, text);
  const total = m.ascent + m.descent;
  if (!total) return rect.bottom - Math.max(1, rect.height * 0.2);
  return rect.top + (rect.height - total) / 2 + m.ascent;
}
function formatCounter(value, style) {
  const n = Math.max(0, value | 0);
  const roman = (num) => {
    const map = [[1000,'m'],[900,'cm'],[500,'d'],[400,'cd'],[100,'c'],[90,'xc'],[50,'l'],[40,'xl'],[10,'x'],[9,'ix'],[5,'v'],[4,'iv'],[1,'i']];
    let out = '';
    for (const [v, s] of map) while (num >= v) { out += s; num -= v; }
    return out;
  };
  const alpha = (num) => {
    let out = '';
    while (num > 0) { const rem = (num - 1) % 26; out = String.fromCharCode(97 + rem) + out; num = Math.floor((num - 1) / 26); }
    return out || 'a';
  };
  switch (String(style || 'decimal').trim().toLowerCase()) {
    case 'lower-alpha': case 'lower-latin': return alpha(n);
    case 'upper-alpha': case 'upper-latin': return alpha(n).toUpperCase();
    case 'lower-roman': return roman(n);
    case 'upper-roman': return roman(n).toUpperCase();
    case 'decimal-leading-zero': return String(n).padStart(2, '0');
    default: return String(n);
  }
}
function resolvePseudoTexts(sections, numberingBookmarks) {
  const counters = {};
  const resolve = (el, pseudo) => {
    const cs = getComputedStyle(el, pseudo);
    if (!cs || !cs.content || cs.content === 'none' || cs.content === 'normal') return '';
    let content = cs.content;
    const cls = String(el.className || '');
    const match = cls.match(/\bdocx-num-([^\s]+)-\d+\b/);
    if (match && pseudo === '::before') {
      const name = match[0];
      counters[name] = (counters[name] || 0) + 1;
    }
    content = content.replace(/counter\(\s*([^),]+?)(?:\s*,\s*([^)]+?))?\s*\)/g, (_, name, style) => {
      return formatCounter(counters[name.trim()] || 0, style || 'decimal');
    });
    return decodeCssContent(content);
  };
  for (const section of sections) {
    const walker = document.createTreeWalker(section, NodeFilter.SHOW_ELEMENT);
    let el = section;
    while (el) {
      if (isVisible(el)) {
        if (numberingBookmarks && el.querySelector) {
          const mark = el.querySelector('[id^="__bind_num_"]');
          if (mark && numberingBookmarks[mark.id]) el.__bindComputedMarker = numberingBookmarks[mark.id];
        }
        el.__bindBeforeText = resolve(el, '::before');
        el.__bindAfterText = resolve(el, '::after');
      }
      el = walker.nextNode();
    }
  }
}
function applyTextTransform(text, transform) {
  if (transform === 'uppercase') return text.toUpperCase();
  if (transform === 'lowercase') return text.toLowerCase();
  if (transform === 'capitalize') return text.replace(/\b\p{L}/gu, c => c.toUpperCase());
  return text;
}
function attrValue(tag, name) {
  const m = tag && tag.match(new RegExp('\\b' + name + '="([^"]*)"'));
  return m ? m[1] : null;
}
function allMatches(text, regex) {
  const out = [];
  let m;
  while ((m = regex.exec(text))) out.push(m);
  return out;
}
function xmlAttr(tag, name) {
  if (!tag) return null;
  const m = tag.match(new RegExp('\\b' + name + '="([^"]*)"'));
  return m ? m[1] : null;
}
function parsePageSetups(xml) {
  const setups = [];
  const re = /<w:sectPr\b[^>]*>([\s\S]*?)<\/w:sectPr>/g;
  let m;
  while ((m = re.exec(xml))) {
    const inner = m[1];
    const pgSz = (inner.match(/<w:pgSz\b[^>]*>/) || [''])[0];
    const pgMar = (inner.match(/<w:pgMar\b[^>]*>/) || [''])[0];
    const widthTwips = parseInt(xmlAttr(pgSz, 'w:w'), 10) || 12240;
    const heightTwips = parseInt(xmlAttr(pgSz, 'w:h'), 10) || 15840;
    const margin = (name, fallback) => {
      const value = parseInt(xmlAttr(pgMar, 'w:' + name), 10);
      return (Number.isFinite(value) ? value : fallback) / 20 * 96 / 72;
    };
    const typeTag = (inner.match(/<w:type\b[^>]*>/) || [''])[0];
    const colsTag = (inner.match(/<w:cols\b[^>]*>/) || [''])[0];
    const columnCount = Math.max(1, parseInt(xmlAttr(colsTag, 'w:num'), 10) || 1);
    const columnGap = (parseInt(xmlAttr(colsTag, 'w:space'), 10) || 720) / 20 * 96 / 72;
    const bordersTag = (inner.match(/<w:pgBorders\b[^>]*>/) || [''])[0];
    const offsetFrom = xmlAttr(bordersTag, 'w:offsetFrom') || 'text';
    const borders = [];
    if (bordersTag) {
      for (const side of ['top', 'left', 'bottom', 'right']) {
        const sideTag = (inner.match(new RegExp('<w:' + side + '\\b[^>]*>')) || [''])[0];
        const val = xmlAttr(sideTag, 'w:val') || 'none';
        if (!sideTag || val === 'none' || val === 'nil') continue;
        borders.push({
          side,
          val,
          sz: (parseInt(xmlAttr(sideTag, 'w:sz'), 10) || 4) / 8,
          space: parseInt(xmlAttr(sideTag, 'w:space'), 10) || 0,
          color: xmlAttr(sideTag, 'w:color') || '000000'
        });
      }
    }
    setups.push({
      widthPx: widthTwips / 20 * 96 / 72,
      heightPx: heightTwips / 20 * 96 / 72,
      marginsPx: [margin('left', 1440), margin('top', 1440), margin('right', 1440), margin('bottom', 1440)],
      columns: { count: columnCount, gapPx: columnGap },
      type: xmlAttr(typeTag, 'w:val') || 'nextPage',
      offsetFrom,
      borders
    });
  }
  return setups;
}
function sectionColumnCount(section) {
  try {
    const article = section.querySelector('article') || section;
    return parseInt(getComputedStyle(article).columnCount, 10) || 1;
  } catch (error) {
    return 1;
  }
}
function matchPageSetup(setups, rect, section) {
  if (!setups) return null;
  const list = Array.isArray(setups) ? setups : [setups];
  const domColumns = section ? sectionColumnCount(section) : 1;
  let best = null;
  let bestScore = Infinity;
  for (const setup of list) {
    const setupColumns = setup.columns ? setup.columns.count : 1;
    const score = Math.abs(rect.width - setup.widthPx) + Math.abs(rect.height - setup.heightPx) * 0.5 + Math.abs(domColumns - setupColumns) * 40;
    if (score < bestScore) { best = setup; bestScore = score; }
  }
  return best && bestScore <= 140 ? { setup: best, score: bestScore } : null;
}
function applyPageSize(section, setup) {
  if (!setup) return;
  section.style.width = setup.widthPx + 'px';
  section.style.height = setup.heightPx + 'px';
  section.style.minHeight = setup.heightPx + 'px';
  section.style.maxHeight = setup.heightPx + 'px';
  section.style.overflow = 'hidden';
}
function hexColor(value) {
  const text = String(value || '').replace('#', '');
  if (/^[0-9a-f]{6}$/i.test(text)) return { r: parseInt(text.slice(0, 2), 16) / 255, g: parseInt(text.slice(2, 4), 16) / 255, b: parseInt(text.slice(4, 6), 16) / 255, a: 1 };
  if (/^[0-9a-f]{3}$/i.test(text)) return hexColor(text.split('').map(c => c + c).join(''));
  return { r: 0, g: 0, b: 0, a: 1 };
}
function drawPageBorders(page, setup, pageWidth, pageHeight, PX_TO_PT) {
  if (!setup || !setup.borders || !setup.borders.length) return;
  const margin = setup.marginsPx;
  const base = setup.offsetFrom === 'text'
    ? { left: margin[0] * PX_TO_PT, top: margin[1] * PX_TO_PT, right: pageWidth - margin[2] * PX_TO_PT, bottom: pageHeight - margin[3] * PX_TO_PT }
    : { left: 0, top: 0, right: pageWidth, bottom: pageHeight };
  for (const border of setup.borders) {
    const color = hexColor(border.color);
    const inset = border.space;
    const thickness = Math.max(0.4, border.sz);
    const dash = border.val === 'dashed' ? [thickness * 3, thickness * 2] : border.val === 'dotted' ? [thickness, thickness * 1.6] : undefined;
    const doubleGap = border.val === 'double' ? thickness * 2 : 0;
    const segments = doubleGap ? [inset, inset + thickness + doubleGap] : [inset];
    for (const offset of segments) {
      let x1, y1, x2, y2;
      if (border.side === 'top') { x1 = base.left; x2 = base.right; y1 = y2 = base.top + offset; }
      else if (border.side === 'bottom') { x1 = base.left; x2 = base.right; y1 = y2 = base.bottom - offset; }
      else if (border.side === 'left') { y1 = base.top; y2 = base.bottom; x1 = x2 = base.left + offset; }
      else { y1 = base.top; y2 = base.bottom; x1 = x2 = base.right - offset; }
      page.drawLine({ start: { x: x1, y: y1 }, end: { x: x2, y: y2 }, thickness, color: PDFLib.rgb(color.r, color.g, color.b), opacity: color.a, dashArray: dash });
    }
  }
}
const XML_NS = {
  w: 'http://schemas.openxmlformats.org/wordprocessingml/2006/main',
  wp: 'http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing',
  a: 'http://schemas.openxmlformats.org/drawingml/2006/main',
  wps: 'http://schemas.microsoft.com/office/word/2010/wordprocessingShape',
  r: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
};
function nsElements(root, ns, local) {
  return root ? Array.from(root.getElementsByTagNameNS(ns, local)) : [];
}
function directChildren(el, local) {
  return el ? Array.from(el.children).filter(child => child.localName === local) : [];
}
function directChild(el, local) {
  return directChildren(el, local)[0] || null;
}
function nsAttr(el, ns, local) {
  if (!el) return '';
  return el.getAttributeNS(ns, local) || el.getAttribute(local) || '';
}
function emuToPx(value) {
  return (parseFloat(value) || 0) / 914400 * 96;
}
function escapeHtml(value) {
  return String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
const HIGHLIGHT_COLORS = {
  yellow: '#ffff00', green: '#00ff00', cyan: '#00ffff', magenta: '#ff00ff', blue: '#0000ff',
  red: '#ff0000', darkBlue: '#000080', darkCyan: '#008080', darkGreen: '#008000',
  darkMagenta: '#800080', darkRed: '#800000', darkYellow: '#808000', gray: '#808080',
  lightGray: '#c0c0c0', black: '#000000', white: '#ffffff'
};
function runHtml(run) {
  const rPr = directChild(run, 'rPr');
  const style = [];
  if (rPr) {
    if (directChild(rPr, 'vanish') || directChild(rPr, 'webHidden')) return '';
    if (directChild(rPr, 'b') && nsAttr(directChild(rPr, 'b'), XML_NS.w, 'val') !== '0') style.push('font-weight:700');
    if (directChild(rPr, 'i') && nsAttr(directChild(rPr, 'i'), XML_NS.w, 'val') !== '0') style.push('font-style:italic');
    if (directChild(rPr, 'u') && nsAttr(directChild(rPr, 'u'), XML_NS.w, 'val') !== 'none') style.push('text-decoration:underline');
    if (directChild(rPr, 'strike') || directChild(rPr, 'dstrike')) style.push('text-decoration:line-through');
    if (directChild(rPr, 'caps')) style.push('text-transform:uppercase');
    if (directChild(rPr, 'smallCaps')) style.push('font-variant:small-caps');
    const color = directChild(rPr, 'color');
    if (color) style.push('color:#' + nsAttr(color, XML_NS.w, 'val'));
    const sz = directChild(rPr, 'sz');
    if (sz) style.push('font-size:' + (parseFloat(nsAttr(sz, XML_NS.w, 'val')) / 2) + 'pt');
    const fonts = directChild(rPr, 'rFonts');
    if (fonts) {
      const family = nsAttr(fonts, XML_NS.w, 'ascii') || nsAttr(fonts, XML_NS.w, 'hAnsi');
      if (family) style.push('font-family:"' + family.replace(/"/g, '') + '"');
    }
    const highlight = directChild(rPr, 'highlight');
    if (highlight) {
      const colorName = nsAttr(highlight, XML_NS.w, 'val');
      if (HIGHLIGHT_COLORS[colorName]) style.push('background-color:' + HIGHLIGHT_COLORS[colorName]);
    }
    const shading = directChild(rPr, 'shd');
    if (shading) {
      const fill = nsAttr(shading, XML_NS.w, 'fill');
      if (fill && fill !== 'auto' && fill !== 'FFFFFF') style.push('background-color:#' + fill);
    }
    const vert = directChild(rPr, 'vertAlign');
    if (vert) {
      const value = nsAttr(vert, XML_NS.w, 'val');
      if (value === 'superscript') style.push('vertical-align:super;font-size:70%');
      else if (value === 'subscript') style.push('vertical-align:sub;font-size:70%');
    }
  }
  const text = [];
  for (const node of Array.from(run.childNodes)) {
    if (node.nodeType !== 1) continue;
    if (node.localName === 't') text.push(escapeHtml(node.textContent));
    else if (node.localName === 'tab') text.push('<span style="display:inline-block;width:1em"></span>');
    else if (node.localName === 'br') text.push('<br>');
    else if (node.localName === 'noBreakHyphen') text.push('-');
  }
  if (!text.length) return '';
  return '<span style="' + style.join(';') + '">' + text.join('') + '</span>';
}
function textBoxHtml(contentEl) {
  const paragraphs = Array.from(contentEl.children).filter(el => el.localName === 'p');
  const out = [];
  for (const p of paragraphs) {
    const pPr = directChild(p, 'pPr');
    const jc = directChild(pPr, 'jc');
    const align = jc ? nsAttr(jc, XML_NS.w, 'val') : '';
    let marginTop = 0;
    let marginBottom = 2;
    let lineHeight = '';
    const spacing = directChild(pPr, 'spacing');
    if (spacing) {
      const before = parseFloat(nsAttr(spacing, XML_NS.w, 'before'));
      const after = parseFloat(nsAttr(spacing, XML_NS.w, 'after'));
      const line = parseFloat(nsAttr(spacing, XML_NS.w, 'line'));
      const rule = nsAttr(spacing, XML_NS.w, 'lineRule') || 'auto';
      if (Number.isFinite(before)) marginTop = before / 20 * 96 / 72;
      if (Number.isFinite(after)) marginBottom = after / 20 * 96 / 72;
      if (Number.isFinite(line) && line > 0) {
        if (rule === 'auto') lineHeight = String(line / 240);
        else if (rule === 'exact') lineHeight = (line / 20 * 96 / 72) + 'px';
        else lineHeight = 'max(' + (line / 20 * 96 / 72) + 'px, 1.1em)';
      }
    }
    const pStyle = ['margin:' + marginTop + 'px 0 ' + marginBottom + 'px 0'];
    if (lineHeight) pStyle.push('line-height:' + lineHeight);
    if (align) pStyle.push('text-align:' + ({ both: 'justify', distribute: 'justify', left: 'left', right: 'right', center: 'center' }[align] || align));
    const paragraphShading = directChild(pPr, 'shd');
    if (paragraphShading) {
      const fill = nsAttr(paragraphShading, XML_NS.w, 'fill');
      if (fill && fill !== 'auto' && fill !== 'FFFFFF') pStyle.push('background-color:#' + fill);
    }
    const spans = [];
    for (const child of Array.from(p.children)) {
      if (child.localName === 'r') spans.push(runHtml(child));
      else if (child.localName === 'hyperlink') {
        for (const run of Array.from(child.children).filter(c => c.localName === 'r')) spans.push(runHtml(run));
      }
    }
    out.push('<p style="' + pStyle.join(';') + '">' + spans.join('') + '</p>');
  }
  return out.join('');
}
function parseDrawingShapes(xml) {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  const drawings = nsElements(doc, XML_NS.w, 'drawing');
  const shapes = [];
  let index = 0;
  for (const drawing of drawings) {
    const wsp = nsElements(drawing, XML_NS.wps, 'wsp')[0];
    if (!wsp) continue;
    index += 1;
    const bookmark = '__bind_drawing_' + index;
    const anchor = nsElements(drawing, XML_NS.wp, 'anchor')[0];
    const inline = nsElements(drawing, XML_NS.wp, 'inline')[0];
    const container = anchor || inline;
    if (!container) { shapes.push({ index, bookmark, render: false }); continue; }
    const extent = nsElements(container, XML_NS.wp, 'extent')[0];
    const widthPx = emuToPx(nsAttr(extent, XML_NS.wp, 'cx'));
    const heightPx = emuToPx(nsAttr(extent, XML_NS.wp, 'cy'));
    const posH = nsElements(container, XML_NS.wp, 'positionH')[0];
    const posV = nsElements(container, XML_NS.wp, 'positionV')[0];
    const relativeH = nsAttr(posH, XML_NS.wp, 'relativeFrom') || 'column';
    const relativeV = nsAttr(posV, XML_NS.wp, 'relativeFrom') || 'paragraph';
    const posHOffset = emuToPx((nsElements(posH, XML_NS.wp, 'posOffset')[0] || {}).textContent);
    const posVOffset = emuToPx((nsElements(posV, XML_NS.wp, 'posOffset')[0] || {}).textContent);
    const alignH = (nsElements(posH, XML_NS.wp, 'align')[0] || {}).textContent || '';
    const alignV = (nsElements(posV, XML_NS.wp, 'align')[0] || {}).textContent || '';
    const spPr = nsElements(wsp, XML_NS.wps, 'spPr')[0];
    let fill = null;
    let stroke = null;
    let strokeWidth = 0;
    if (spPr) {
      const solidFill = nsElements(spPr, XML_NS.a, 'solidFill')[0];
      if (solidFill) {
        const srgb = nsElements(solidFill, XML_NS.a, 'srgbClr')[0];
        if (srgb) fill = '#' + nsAttr(srgb, XML_NS.a, 'val');
      }
      const ln = nsElements(spPr, XML_NS.a, 'ln')[0];
      if (ln) {
        const lnFill = nsElements(ln, XML_NS.a, 'solidFill')[0];
        if (lnFill) {
          const srgb = nsElements(lnFill, XML_NS.a, 'srgbClr')[0];
          if (srgb) stroke = '#' + nsAttr(srgb, XML_NS.a, 'val');
        }
        if (nsElements(ln, XML_NS.a, 'noFill').length) stroke = null;
        strokeWidth = (parseFloat(nsAttr(ln, XML_NS.a, 'w')) || 0) / 12700;
      }
    }
    const prstGeom = spPr ? nsElements(spPr, XML_NS.a, 'prstGeom')[0] : null;
    const geometry = nsAttr(prstGeom, XML_NS.a, 'prst') || 'rect';
    const bodyPr = nsElements(wsp, XML_NS.wps, 'bodyPr')[0];
    const insets = {
      left: emuToPx(nsAttr(bodyPr, XML_NS.wps, 'lIns') || 91440),
      top: emuToPx(nsAttr(bodyPr, XML_NS.wps, 'tIns') || 45720),
      right: emuToPx(nsAttr(bodyPr, XML_NS.wps, 'rIns') || 91440),
      bottom: emuToPx(nsAttr(bodyPr, XML_NS.wps, 'bIns') || 45720)
    };
    const anchorV = nsAttr(bodyPr, XML_NS.wps, 'anchor') || 't';
    const txbx = nsElements(wsp, XML_NS.wps, 'txbx')[0];
    const txbxContent = txbx ? nsElements(txbx, XML_NS.w, 'txbxContent')[0] : null;
    const html = txbxContent ? textBoxHtml(txbxContent) : '';
    const hasContent = !!html || !!fill || !!stroke;
    if (!hasContent || widthPx <= 0 || heightPx <= 0) {
      shapes.push({ index, bookmark, render: false });
      continue;
    }
    shapes.push({
      index,
      bookmark,
      render: true,
      anchor: !!anchor,
      behindDoc: anchor ? nsAttr(anchor, XML_NS.wp, 'behindDoc') === '1' : false,
      relativeH,
      relativeV,
      posHOffset,
      posVOffset,
      alignH,
      alignV,
      widthPx,
      heightPx,
      fill,
      stroke,
      strokeWidth,
      geometry,
      insets,
      anchorV,
      html
    });
  }
  return shapes;
}
function wrapDrawingBookmarks(xml) {
  let index = 0;
  const pattern = /<w:r\b[^>]*>(?:(?!<\/w:r>).)*?<w:drawing\b[\s\S]*?<\/w:drawing>[\s\S]*?<\/w:r>/g;
  return xml.replace(pattern, (runXml) => {
    const drawingMatch = runXml.match(/<w:drawing\b[\s\S]*?<\/w:drawing>/);
    if (!drawingMatch || !/<wps:wsp\b/.test(drawingMatch[0])) return runXml;
    index += 1;
    const id = 9000 + index;
    const bookmark = '__bind_drawing_' + index;
    return '<w:bookmarkStart w:id="' + id + '" w:name="' + bookmark + '"/>' + runXml + '<w:bookmarkEnd w:id="' + id + '"/>';
  });
}
function clearBlockBookmarks(doc) {
  const starts = nsElements(doc, XML_NS.w, 'bookmarkStart').filter(el => (nsAttr(el, XML_NS.w, 'name') || '').startsWith('__bind_block_'));
  const ids = new Set(starts.map(el => nsAttr(el, XML_NS.w, 'id')));
  for (const el of starts) if (el.parentNode) el.parentNode.removeChild(el);
  for (const el of nsElements(doc, XML_NS.w, 'bookmarkEnd')) {
    if (ids.has(nsAttr(el, XML_NS.w, 'id')) && el.parentNode) el.parentNode.removeChild(el);
  }
}
function addBlockBookmarks(doc) {
  clearBlockBookmarks(doc);
  const body = nsElements(doc, XML_NS.w, 'body')[0];
  const blocks = {};
  if (!body) return blocks;
  let index = 0;
  for (const child of Array.from(body.children)) {
    if (child.localName !== 'p' && child.localName !== 'tbl') continue;
    index += 1;
    const name = '__bind_block_' + index;
    const id = 9500 + index;
    let host = child;
    if (child.localName === 'tbl') {
      host = nsElements(child, XML_NS.w, 'p')[0];
      if (!host) continue;
    }
    const start = doc.createElementNS(XML_NS.w, 'w:bookmarkStart');
    start.setAttributeNS(XML_NS.w, 'w:id', String(id));
    start.setAttributeNS(XML_NS.w, 'w:name', name);
    const end = doc.createElementNS(XML_NS.w, 'w:bookmarkEnd');
    end.setAttributeNS(XML_NS.w, 'w:id', String(id));
    host.insertBefore(start, host.firstChild);
    host.appendChild(end);
    blocks[name] = child;
  }
  return blocks;
}
function addPageBreakBefore(doc, element) {
  if (!element || !element.parentNode) return false;
  if (element.localName === 'p') {
    let pPr = nsElements(element, XML_NS.w, 'pPr')[0];
    if (!pPr) {
      pPr = doc.createElementNS(XML_NS.w, 'w:pPr');
      element.insertBefore(pPr, element.firstChild);
    }
    if (nsElements(pPr, XML_NS.w, 'pageBreakBefore').length) return false;
    const pageBreak = doc.createElementNS(XML_NS.w, 'w:pageBreakBefore');
    const style = nsElements(pPr, XML_NS.w, 'pStyle')[0];
    if (style && style.nextSibling) pPr.insertBefore(pageBreak, style.nextSibling);
    else pPr.insertBefore(pageBreak, pPr.firstChild);
    return true;
  }
  if (element.localName === 'tbl') {
    const p = doc.createElementNS(XML_NS.w, 'w:p');
    const r = doc.createElementNS(XML_NS.w, 'w:r');
    const br = doc.createElementNS(XML_NS.w, 'w:br');
    br.setAttributeNS(XML_NS.w, 'w:type', 'page');
    r.appendChild(br);
    p.appendChild(r);
    element.parentNode.insertBefore(p, element);
    return true;
  }
  return false;
}
function findTallPage(sections, pageSetups) {
  const list = pageSetups || [];
  for (const section of sections) {
    const rect = section.getBoundingClientRect();
    const domColumns = sectionColumnCount(section);
    let setup = list.find(candidate => Math.abs(rect.width - candidate.widthPx) < 25 && Math.abs(rect.height - candidate.heightPx) < 150 && (candidate.columns ? candidate.columns.count : 1) === domColumns);
    if (!setup) setup = list.find(candidate => Math.abs(rect.width - candidate.widthPx) < 25 && (candidate.columns ? candidate.columns.count : 1) === domColumns);
    if (!setup) setup = list.find(candidate => Math.abs(rect.width - candidate.widthPx) < 25);
    if (!setup) continue;
    if (rect.height > setup.heightPx * 1.05) return { section, setup, rect };
  }
  return null;
}
function planPageBreaks(section, setup, blocks) {
  const rect = section.getBoundingClientRect();
  const article = section.querySelector('article') || section;
  const articleTop = article.getBoundingClientRect().top - rect.top;
  const pageBottom = setup.heightPx - setup.marginsPx[3];
  const available = pageBottom - articleTop;
  const marks = [...section.querySelectorAll('[id^="__bind_block_"]')];
  const items = [];
  for (const mark of marks) {
    const name = mark.id;
    const table = mark.closest('table');
    const block = table || mark.closest('p') || mark.nextElementSibling;
    if (!block) continue;
    const br = block.getBoundingClientRect();
    items.push({
      name,
      top: br.top - rect.top,
      bottom: br.bottom - rect.top,
      height: br.bottom - br.top,
      element: blocks[name],
      text: (block.textContent || '').slice(0, 40)
    });
  }
  const breaks = [];
  let domColumnCount = 1;
  try { domColumnCount = parseInt(getComputedStyle(article).columnCount, 10) || 1; } catch (error) { domColumnCount = 1; }
  const columnCount = Math.max(1, setup.columns ? setup.columns.count : 1, domColumnCount);
  if (columnCount > 1) {
    let column = 0;
    let columnY = articleTop;
    let pageHasContent = false;
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      if (!item.element) continue;
      const next = items[i + 1];
      const gap = next ? Math.max(0, next.top - item.bottom) : 0;
      if (item.height > available - 1) {
        if (pageHasContent) {
          breaks.push(item.name);
          column = 0;
          columnY = articleTop;
          pageHasContent = false;
        }
        columnY = articleTop + item.height + gap;
        pageHasContent = true;
        continue;
      }
      if (columnY + item.height <= pageBottom + 0.5) {
        columnY += item.height + gap;
        pageHasContent = true;
        continue;
      }
      if (pageHasContent && column < columnCount - 1) {
        column += 1;
        columnY = articleTop + item.height + gap;
        pageHasContent = true;
        continue;
      }
      if (pageHasContent) {
        breaks.push(item.name);
        column = 0;
        columnY = articleTop;
        pageHasContent = false;
      }
      columnY = articleTop + item.height + gap;
      pageHasContent = true;
    }
    return breaks;
  }
  let pageY = articleTop;
  let pageHasContent = false;
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    if (!item.element) continue;
    const next = items[i + 1];
    const gap = next ? Math.max(0, next.top - item.bottom) : 0;
    if (item.height > available - 1) {
      if (pageHasContent) {
        breaks.push(item.name);
        pageHasContent = false;
        pageY = articleTop;
      }
      pageY = articleTop + item.height + gap;
      pageHasContent = true;
      continue;
    }
    if (pageY + item.height <= pageBottom + 0.5) {
      pageY += item.height + gap;
      pageHasContent = true;
      continue;
    }
    if (pageHasContent) {
      breaks.push(item.name);
      pageY = articleTop;
      pageHasContent = false;
    }
    pageY = articleTop + item.height + gap;
    pageHasContent = true;
  }
  return breaks;
}
function serializeDocument(doc) {
  return new XMLSerializer().serializeToString(doc);
}
async function prepareDrawingMarkers(zip) {
  const file = zip.file('word/document.xml');
  if (!file) return null;
  const xml = await file.async('string');
  const shapes = parseDrawingShapes(xml);
  if (!shapes.length) return null;
  const wrapped = wrapDrawingBookmarks(xml);
  if (wrapped === xml) return null;
  zip.file('word/document.xml', wrapped);
  return { buffer: await zip.generateAsync({ type: 'arraybuffer' }), shapes };
}
function injectDrawingShapes(sections, shapes, pageSetups) {
  for (const shape of shapes) {
    if (!shape.render) continue;
    const mark = document.getElementById(shape.bookmark);
    if (!mark) continue;
    const section = mark.closest('section.docx');
    if (!section) continue;
    const pageRect = section.getBoundingClientRect();
    const markRect = mark.getBoundingClientRect();
    const setupInfo = matchPageSetup(pageSetups, pageRect, section);
    const setup = setupInfo ? setupInfo.setup : null;
    const relH = shape.relativeH;
    const relV = shape.relativeV;
    let baseX = markRect.left;
    let baseY = markRect.top;
    if (relH === 'page') baseX = pageRect.left;
    else if (relH === 'margin' || relH === 'leftMargin' || relH === 'insideMargin' || relH === 'outsideMargin') baseX = pageRect.left + (setup ? setup.marginsPx[0] : 0);
    else if (relH === 'rightMargin') baseX = pageRect.right - (setup ? setup.marginsPx[2] : 0);
    if (relV === 'page') baseY = pageRect.top;
    else if (relV === 'margin' || relV === 'topMargin' || relV === 'insideMargin' || relV === 'outsideMargin') baseY = pageRect.top + (setup ? setup.marginsPx[1] : 0);
    else if (relV === 'bottomMargin') baseY = pageRect.bottom - (setup ? setup.marginsPx[3] : 0);
    let left = baseX + shape.posHOffset;
    let top = baseY + shape.posVOffset;
    if (shape.alignH === 'center') left = baseX + pageRect.width / 2 - shape.widthPx / 2 + shape.posHOffset;
    else if (shape.alignH === 'right') left = baseX + pageRect.width - shape.widthPx + shape.posHOffset;
    if (shape.alignV === 'center') top = baseY + pageRect.height / 2 - shape.heightPx / 2 + shape.posVOffset;
    else if (shape.alignV === 'bottom') top = baseY + pageRect.height - shape.heightPx + shape.posVOffset;
    if (!shape.anchor) top = markRect.top + shape.posVOffset;
    const div = document.createElement('div');
    div.className = 'bind-drawing-shape';
    div.style.position = 'absolute';
    div.style.left = (left - pageRect.left) + 'px';
    div.style.top = (top - pageRect.top) + 'px';
    div.style.width = shape.widthPx + 'px';
    div.style.height = shape.heightPx + 'px';
    div.style.boxSizing = 'border-box';
    div.style.padding = shape.insets.top + 'px ' + shape.insets.right + 'px ' + shape.insets.bottom + 'px ' + shape.insets.left + 'px';
    div.style.background = shape.fill || 'transparent';
    div.style.border = shape.stroke && shape.strokeWidth > 0 ? (shape.strokeWidth * 96 / 72) + 'px solid ' + shape.stroke : 'none';
    div.style.borderRadius = shape.geometry === 'roundRect' ? '12px' : shape.geometry === 'ellipse' ? '50%' : '0';
    div.style.display = 'flex';
    div.style.flexDirection = 'column';
    div.style.justifyContent = shape.anchorV === 'ctr' ? 'center' : shape.anchorV === 'b' ? 'flex-end' : 'flex-start';
    div.style.alignItems = 'stretch';
    div.style.overflow = 'hidden';
    div.style.zIndex = shape.behindDoc ? '0' : '5';
    div.style.fontFamily = '"' + String(documentDefaultFont).replace(/"/g, '') + '", sans-serif';
    div.style.fontSize = '11pt';
    div.style.lineHeight = '1.15';
    div.style.color = '#000000';
    div.innerHTML = shape.html || '';
    if (shape.behindDoc) section.insertBefore(div, section.firstChild);
    else section.appendChild(div);
  }
}
function parseVmlInset(value) {
  const parts = String(value || '').split(',').map(part => parseFloat(part) || 0);
  const pt = [parts[0] || 0, parts[1] || 0, parts[2] || 0, parts[3] || 0];
  return pt.map(v => v * 96 / 72);
}
function applyVmlInsets(sections, shapes) {
  const textShapes = shapes.filter(shape => shape.hasText);
  let index = 0;
  for (const section of sections) {
    for (const svg of section.querySelectorAll('svg')) {
      const foreign = svg.querySelector('foreignObject');
      if (!foreign) continue;
      const meta = textShapes[index++] || null;
      if (!meta || !meta.inset) continue;
      const inset = parseVmlInset(meta.inset);
      foreign.style.boxSizing = 'border-box';
      foreign.style.padding = `${inset[1]}px ${inset[2]}px ${inset[3]}px ${inset[0]}px`;
    }
  }
}
function parseVmlShapes(xml) {
  const shapes = [];
  const re = /<v:shape\b([^>]*)>([\s\S]*?)<\/v:shape>/g;
  let match;
  while ((match = re.exec(xml))) {
    const attrs = match[1];
    const inner = match[2];
    const style = {};
    const styleText = (attrs.match(/\bstyle="([^"]*)"/) || [])[1] || '';
    for (const part of styleText.split(';')) {
      const idx = part.indexOf(':');
      if (idx === -1) continue;
      style[part.slice(0, idx).trim()] = part.slice(idx + 1).trim();
    }
    const inset = (inner.match(/<v:textbox\b[^>]*\binset="([^"]*)"/) || [])[1] || (attrs.match(/\binset="([^"]*)"/) || [])[1] || '';
    shapes.push({
      hasText: /<v:textbox\b/i.test(inner),
      fill: (attrs.match(/\bfillcolor="([^"]*)"/) || [])[1] || null,
      stroke: (attrs.match(/\bstrokecolor="([^"]*)"/) || [])[1] || null,
      strokeWidth: (attrs.match(/\bstrokeweight="([^"]*)"/) || [])[1] || null,
      inset,
      style
    });
  }
  return shapes;
}
function deobfuscateEmbeddedFont(bytes, fontKey) {
  const hex = String(fontKey || '').replace(/[^0-9a-fA-F]/g, '');
  if (hex.length !== 32) return bytes;
  const key = new Uint8Array(16);
  for (let i = 0; i < 16; i += 1) {
    key[15 - i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  const out = new Uint8Array(bytes);
  const limit = Math.min(32, out.length);
  for (let i = 0; i < limit; i += 1) out[i] ^= key[i % 16];
  return out;
}
function looksLikeFont(bytes) {
  if (!bytes || bytes.length < 4) return false;
  const a = bytes[0], b = bytes[1], c = bytes[2], d = bytes[3];
  return (a === 0x00 && b === 0x01 && c === 0x00 && d === 0x00) ||
    (a === 0x4f && b === 0x54 && c === 0x54 && d === 0x4f) ||
    (a === 0x74 && b === 0x72 && c === 0x75 && d === 0x65) ||
    (a === 0x00 && b === 0x01 && c === 0x00 && d === 0x00);
}
function delay(ms) {
  return new Promise(function (resolve) { setTimeout(resolve, ms); });
}
async function prepareLocalFonts(names) {
  if (typeof window.queryLocalFonts !== 'function' || !names || !names.length) return;
  const wanted = new Set(names.map(function (name) { return String(name).toLowerCase(); }));
  let list;
  try {
    const query = localFontQuery || window.queryLocalFonts();
    list = await Promise.race([
      query,
      delay(6000).then(function () { throw new Error('Local font lookup timed out.'); })
    ]);
  } catch (error) {
    if (error && error.name === 'SecurityError') localFontQuery = null;
    return;
  }
  if (!Array.isArray(list) || !list.length) return;
  const families = {};
  for (const font of list) {
    const family = String(font.family || '').toLowerCase();
    if (!wanted.has(family)) continue;
    const style = String(font.style || '').toLowerCase();
    const variant = style === 'regular' || style === '' ? 'normal'
      : style === 'bold' ? 'bold'
      : style === 'italic' || style === 'oblique' ? 'italic'
      : style === 'bold italic' || style === 'bold oblique' ? 'bolditalic'
      : style === 'light' ? 'light'
      : style === 'light italic' ? 'lightitalic' : null;
    if (!variant) continue;
    families[family] = families[family] || {};
    if (!families[family][variant]) families[family][variant] = font;
  }
  const lightAliases = [];
  for (const name of names) {
    const lightMatch = String(name).match(/^(.*)\s+Light$/i);
    if (!lightMatch) continue;
    lightAliases.push({ name: name.toLowerCase(), base: lightMatch[1].toLowerCase() });
  }
  for (const family of Object.keys(families)) {
    embeddedFonts[family] = embeddedFonts[family] || {};
    for (const variant of Object.keys(families[family])) {
      if (embeddedFonts[family][variant]) continue;
      try {
        const blob = await families[family][variant].blob();
        embeddedFonts[family][variant] = await blob.arrayBuffer();
      } catch (error) { /* keep the substitute */ }
    }
  }
  for (const alias of lightAliases) {
    const source = embeddedFonts[alias.base] && embeddedFonts[alias.base].light;
    if (source) embeddedFonts[alias.name] = { normal: source };
  }
}
async function validateExactFonts() {
  if (!window.PDFLib || !window.fontkit) return;
  let validator;
  try {
    validator = await window.PDFLib.PDFDocument.create();
    validator.registerFontkit(window.fontkit);
  } catch (error) {
    return;
  }
  for (const family of Object.keys(embeddedFonts)) {
    for (const variant of Object.keys(embeddedFonts[family])) {
      const key = family + '|' + variant;
      if (validatedExactFonts.has(key)) continue;
      try {
        await validator.embedFont(embeddedFonts[family][variant].slice(0), { subset: true });
        validatedExactFonts.add(key);
      } catch (error) {
        validatedExactFonts.add(key);
        delete embeddedFonts[family][variant];
      }
    }
    if (!Object.keys(embeddedFonts[family]).length) delete embeddedFonts[family];
  }
}
async function prepareEmbeddedFonts(zip) {
  const tableFile = zip.file('word/fontTable.xml');
  if (!tableFile) return;
  const tableXml = await tableFile.async('string');
  const relsFile = zip.file('word/_rels/fontTable.xml.rels');
  const relsXml = relsFile ? await relsFile.async('string') : '';
  const relationships = {};
  for (const match of allMatches(relsXml, /<Relationship\b([^>]*)\/?>/g)) {
    const attrs = match[1];
    const id = (attrs.match(/\bId="([^"]*)"/) || [])[1];
    const target = (attrs.match(/\bTarget="([^"]*)"/) || [])[1];
    if (id && target) relationships[id] = target;
  }
  const doc = new DOMParser().parseFromString(tableXml, 'application/xml');
  for (const font of nsElements(doc, XML_NS.w, 'font')) {
    const name = nsAttr(font, XML_NS.w, 'name');
    if (!name) continue;
    const entry = {};
    for (const child of Array.from(font.children)) {
      const variant = child.localName === 'embedRegular' ? 'normal'
        : child.localName === 'embedBold' ? 'bold'
        : child.localName === 'embedItalic' ? 'italic'
        : child.localName === 'embedBoldItalic' ? 'bolditalic' : null;
      if (!variant) continue;
      const relationshipId = child.getAttributeNS(XML_NS.r, 'id') || child.getAttribute('r:id');
      const fontKey = nsAttr(child, XML_NS.w, 'fontKey');
      const target = relationships[relationshipId];
      if (!target) continue;
      const path = target.charAt(0) === '/' ? target.slice(1) : 'word/' + target.replace(/^\.\//, '');
      const file = zip.file(path);
      if (!file) continue;
      let bytes = new Uint8Array(await file.async('arraybuffer'));
      if (/\.odttf$/i.test(path)) {
        if (!fontKey) continue;
        bytes = deobfuscateEmbeddedFont(bytes, fontKey);
      }
      if (!looksLikeFont(bytes)) continue;
      entry[variant] = bytes.buffer;
    }
    if (Object.keys(entry).length) {
      embeddedFonts[name.toLowerCase()] = entry;
      embeddedFontNames.add(name.toLowerCase());
    }
  }
}
function parseThemeFonts(xml) {
  const fonts = {};
  if (!xml) return fonts;
  const major = xml.match(/<a:majorFont>[\s\S]*?<a:latin\b[^>]*\btypeface="([^"]*)"/);
  const minor = xml.match(/<a:minorFont>[\s\S]*?<a:latin\b[^>]*\btypeface="([^"]*)"/);
  if (major) fonts.majorHAnsi = fonts.majorAscii = major[1];
  if (minor) fonts.minorHAnsi = fonts.minorAscii = minor[1];
  return fonts;
}
function escapeXmlAttribute(value) {
  return String(value).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
async function prepareDefaultFont(zip) {
  const stylesFile = zip.file('word/styles.xml');
  if (!stylesFile) return;
  let stylesXml = await stylesFile.async('string');
  const themeXml = zip.file('word/theme/theme1.xml') ? await zip.file('word/theme/theme1.xml').async('string') : '';
  const themeFonts = parseThemeFonts(themeXml);
  const normalMatch = stylesXml.match(/<w:style\b[^>]*\bw:type="paragraph"[^>]*\bw:default="1"[^>]*>([\s\S]*?)<\/w:style>/);
  let font = '';
  let size = '';
  if (normalMatch) {
    const rFonts = (normalMatch[1].match(/<w:rFonts\b[^>]*\/?>/) || [''])[0];
    const explicit = xmlAttr(rFonts, 'w:ascii') || xmlAttr(rFonts, 'w:hAnsi');
    const themed = xmlAttr(rFonts, 'w:asciiTheme') || xmlAttr(rFonts, 'w:hAnsiTheme');
    if (explicit) font = explicit;
    else if (themed && themeFonts[themed]) font = themeFonts[themed];
    const sz = (normalMatch[1].match(/<w:sz\b[^>]*\bw:val="(\d+)"/) || [])[1];
    if (sz) size = sz;
  }
  if (!font) return;
  documentDefaultFont = font;
  const rFont = '<w:rFonts w:ascii="' + escapeXmlAttribute(font) + '" w:hAnsi="' + escapeXmlAttribute(font) + '" w:cs="' + escapeXmlAttribute(font) + '"/>';
  let updated = stylesXml.replace(/(<w:rPrDefault>\s*<w:rPr\b[^>]*>)([\s\S]*?)(<\/w:rPr>)/, (match, start, inner, end) => {
    let next = inner.replace(/<w:rFonts\b[^>]*\/?>/g, '');
    next = rFont + next;
    if (size) {
      if (/<w:sz\b[^>]*\/>/.test(next)) next = next.replace(/<w:sz\b[^>]*\/>/g, '<w:sz w:val="' + size + '"/>');
      else next += '<w:sz w:val="' + size + '"/>';
      if (/<w:szCs\b[^>]*\/>/.test(next)) next = next.replace(/<w:szCs\b[^>]*\/>/g, '<w:szCs w:val="' + size + '"/>');
      else next += '<w:szCs w:val="' + size + '"/>';
    }
    return start + next + end;
  });
  if (updated === stylesXml) {
    // No docDefaults block: add the default font to the styles root.
    updated = stylesXml.replace(/<w:styles\b([^>]*)>/, '<w:styles$1><w:docDefaults><w:rPrDefault><w:rPr>' + rFont + (size ? '<w:sz w:val="' + size + '"/><w:szCs w:val="' + size + '"/>' : '') + '</w:rPr></w:rPrDefault><w:pPrDefault/></w:docDefaults>');
  }
  if (updated !== stylesXml) zip.file('word/styles.xml', updated);
}
function formatListNumber(value, format) {
  const n = Math.max(0, value | 0);
  const roman = function (num) {
    const map = [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']];
    let out = '';
    for (const pair of map) while (num >= pair[0]) { out += pair[1]; num -= pair[0]; }
    return out;
  };
  const alpha = function (num) {
    let out = '';
    while (num > 0) { const rem = (num - 1) % 26; out = String.fromCharCode(97 + rem) + out; num = Math.floor((num - 1) / 26); }
    return out || 'a';
  };
  const ordinal = function (num) {
    const mod100 = num % 100;
    if (mod100 >= 11 && mod100 <= 13) return num + 'th';
    const mod10 = num % 10;
    return num + (mod10 === 1 ? 'st' : mod10 === 2 ? 'nd' : mod10 === 3 ? 'rd' : 'th');
  };
  switch (String(format || 'decimal').toLowerCase()) {
    case 'lowerletter': case 'lowerlatin': return alpha(n);
    case 'upperletter': case 'upperlatin': return alpha(n).toUpperCase();
    case 'lowerroman': return roman(n);
    case 'upperroman': return roman(n).toUpperCase();
    case 'decimalzero': case 'decimalleadingzero': return String(n).padStart(2, '0');
    case 'ordinal': return ordinal(n);
    case 'none': return '';
    default: return String(n);
  }
}
function normalizeBulletText(text, level) {
  const map = { '\uf0b7': '•', '\uf0a7': '▪', '\uf0d8': '➢', '\uf0fc': '✓', '\uf06c': '●', '\uf06e': '■' };
  let out = String(text || '').replace(/[\uf000-\uf0ff]/g, function (ch) { return map[ch] || '•'; });
  if (!out.trim()) out = level === 0 ? '•' : level === 1 ? '◦' : '▪';
  return out;
}
function parseNumberingDefinitions(xml) {
  const defs = { abstracts: {}, nums: {} };
  if (!xml) return defs;
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  for (const abs of nsElements(doc, XML_NS.w, 'abstractNum')) {
    const id = nsAttr(abs, XML_NS.w, 'abstractNumId');
    const levels = {};
    for (const lvl of nsElements(abs, XML_NS.w, 'lvl')) {
      const ilvl = parseInt(nsAttr(lvl, XML_NS.w, 'ilvl'), 10) || 0;
      const start = parseInt(nsAttr(directChild(lvl, 'start'), XML_NS.w, 'val'), 10) || 1;
      const format = nsAttr(directChild(lvl, 'numFmt'), XML_NS.w, 'val') || 'decimal';
      const text = nsAttr(directChild(lvl, 'lvlText'), XML_NS.w, 'val') || '';
      const suffix = nsAttr(directChild(lvl, 'suff'), XML_NS.w, 'val') || 'tab';
      levels[ilvl] = { start: start, format: format, text: text, suffix: suffix };
    }
    defs.abstracts[id] = { levels: levels };
  }
  for (const num of nsElements(doc, XML_NS.w, 'num')) {
    const id = nsAttr(num, XML_NS.w, 'numId');
    const abstractId = nsAttr(directChild(num, 'abstractNumId'), XML_NS.w, 'val');
    const overrides = {};
    for (const override of nsElements(num, XML_NS.w, 'lvlOverride')) {
      const ilvl = parseInt(nsAttr(override, XML_NS.w, 'ilvl'), 10) || 0;
      const start = parseInt(nsAttr(directChild(override, 'startOverride'), XML_NS.w, 'val'), 10);
      if (Number.isFinite(start)) overrides[ilvl] = start;
    }
    defs.nums[id] = { abstractId: abstractId, overrides: overrides };
  }
  return defs;
}
function parseParagraphStyles(xml) {
  const styles = {};
  if (!xml) return styles;
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  for (const style of nsElements(doc, XML_NS.w, 'style')) {
    if (nsAttr(style, XML_NS.w, 'type') !== 'paragraph') continue;
    const id = nsAttr(style, XML_NS.w, 'styleId');
    const basedOn = nsAttr(directChild(style, 'basedOn'), XML_NS.w, 'val') || null;
    const pPr = directChild(style, 'pPr');
    const numPr = pPr ? directChild(pPr, 'numPr') : null;
    let num = null;
    if (numPr) {
      const numId = nsAttr(directChild(numPr, 'numId'), XML_NS.w, 'val');
      const ilvl = parseInt(nsAttr(directChild(numPr, 'ilvl'), XML_NS.w, 'val'), 10) || 0;
      if (numId) num = { numId: numId, ilvl: ilvl };
    }
    styles[id] = { basedOn: basedOn, num: num };
  }
  return styles;
}
function prepareNumbering(doc, numberingXml, stylesXml) {
  const defs = parseNumberingDefinitions(numberingXml);
  const styles = parseParagraphStyles(stylesXml);
  const counters = {};
  const bookmarks = {};
  const paragraphs = nsElements(doc, XML_NS.w, 'p');
  let index = 0;
  for (const paragraph of paragraphs) {
    const pPr = directChild(paragraph, 'pPr');
    let numId = null;
    let ilvl = 0;
    const directNumPr = pPr ? directChild(pPr, 'numPr') : null;
    if (directNumPr) {
      numId = nsAttr(directChild(directNumPr, 'numId'), XML_NS.w, 'val') || null;
      ilvl = parseInt(nsAttr(directChild(directNumPr, 'ilvl'), XML_NS.w, 'val'), 10) || 0;
    } else {
      let styleId = pPr ? nsAttr(directChild(pPr, 'pStyle'), XML_NS.w, 'val') : '';
      const seen = new Set();
      while (styleId && styles[styleId] && !seen.has(styleId)) {
        seen.add(styleId);
        if (styles[styleId].num) { numId = styles[styleId].num.numId; ilvl = styles[styleId].num.ilvl; break; }
        styleId = styles[styleId].basedOn;
      }
    }
    if (!numId || numId === '0') continue;
    const num = defs.nums[numId];
    if (!num) continue;
    const abstract = defs.abstracts[num.abstractId];
    if (!abstract) continue;
    const level = Math.max(0, Math.min(8, ilvl));
    const current = abstract.levels[level];
    if (!current) continue;
    counters[numId] = counters[numId] || {};
    const state = counters[numId];
    const start = num.overrides[level] != null ? num.overrides[level] : current.start;
    if (state[level] == null) state[level] = start - 1;
    state[level] += 1;
    for (let deeper = level + 1; deeper < 9; deeper += 1) {
      const next = abstract.levels[deeper];
      if (next) state[deeper] = (num.overrides[deeper] != null ? num.overrides[deeper] : next.start) - 1;
    }
    let text = current.text || ('%' + (level + 1) + '.');
    text = text.replace(/%([1-9])/g, function (match, number) {
      const idx = parseInt(number, 10) - 1;
      const levelDef = abstract.levels[idx];
      return formatListNumber(state[idx] != null ? state[idx] : (levelDef ? levelDef.start : 1), levelDef ? levelDef.format : 'decimal');
    });
    const bullet = current.format === 'bullet';
    if (bullet) text = normalizeBulletText(text, level);
    const suffix = current.suffix === 'nothing' ? '' : current.suffix === 'space' ? ' ' : '\t';
    const marker = text + suffix;
    paragraph.__bindNumberText = marker;
    paragraph.__bindNumberBullet = bullet;
    index += 1;
    const name = '__bind_num_' + index;
    const id = 9700 + index;
    const startMark = doc.createElementNS(XML_NS.w, 'w:bookmarkStart');
    startMark.setAttributeNS(XML_NS.w, 'w:id', String(id));
    startMark.setAttributeNS(XML_NS.w, 'w:name', name);
    const endMark = doc.createElementNS(XML_NS.w, 'w:bookmarkEnd');
    endMark.setAttributeNS(XML_NS.w, 'w:id', String(id));
    let ref = paragraph.firstChild;
    if (ref && ref.localName === 'pPr') ref = ref.nextSibling;
    if (ref && ref.localName === 'bookmarkStart') ref = ref.nextSibling;
    paragraph.insertBefore(startMark, ref || null);
    paragraph.appendChild(endMark);
    bookmarks[name] = { text: marker.replace(/[\t ]+$/, ''), bullet: bullet };
  }
  return bookmarks;
}
async function collectDocumentFontNames(zip) {
  const names = new Set(SAFE_ALIASES);
  const sources = Object.keys(zip.files).filter(function (name) {
    return /^word\/(document|styles|fontTable|header\d*|footer\d*|footnotes|endnotes)\.xml$/.test(name) || /^word\/theme\/theme1\.xml$/.test(name);
  });
  for (const path of sources) {
    const file = zip.file(path);
    if (!file) continue;
    const xml = await file.async('string');
    for (const m of allMatches(xml, /\bw:(?:ascii|hAnsi|cs|eastAsia)="([^"]+)"/g)) names.add(m[1]);
    for (const m of allMatches(xml, /<w:font\b[^>]*\bw:name="([^"]+)"/g)) names.add(m[1]);
    for (const m of allMatches(xml, /\btypeface="([^"]+)"/g)) names.add(m[1]);
  }
  return [...names].filter(n => n && !/^(minor|major)(HAnsi|Ascii|EastAsia|Bidi)$/i.test(n));
}
async function loadFontAssets(onProgress) {
  const buffers = {};
  let done = 0;
  const total = Object.keys(FONT_BASES).length * 4;
  const jobs = [];
  for (const [base, def] of Object.entries(FONT_BASES)) {
    buffers[base] = {};
    for (const [variant, url] of Object.entries(def.files)) {
      jobs.push(fetch(url).then(r => {
        if (!r.ok) throw new Error('Font download failed: ' + url);
        return r.arrayBuffer();
      }).then(buf => {
        buffers[base][variant] = buf;
        done += 1;
        if (typeof onProgress === 'function') onProgress(done / total);
      }));
    }
  }
  await Promise.all(jobs);
  return { buffers };
}
async function registerFontAliases(names, assets) {
  const jobs = [];
  for (const name of names) {
    const base = baseForFont(name);
    aliasBase[name.toLowerCase()] = base;
    if (registeredFontAliases.has(name)) continue;
    registeredFontAliases.add(name);
    const embedded = embeddedFonts[name.toLowerCase()];
    for (const variant of ['normal', 'bold', 'italic', 'bolditalic']) {
      const buffer = embedded && embedded[variant] ? embedded[variant] : assets.buffers[base][variant];
      const face = new FontFace(name, buffer.slice(0), {
        weight: variant.includes('bold') ? '700' : '400',
        style: variant.includes('italic') ? 'italic' : 'normal'
      });
      jobs.push(face.load().then(() => document.fonts.add(face)).catch(() => {}));
    }
  }
  await Promise.all(jobs);
  await document.fonts.ready;
  return aliasBase;
}
async function rasterizeElementToPng(el, scale) {
  const rect = el.getBoundingClientRect();
  if (!rect.width || !rect.height) return null;
  const clone = el.cloneNode(true);
  if (el.tagName.toLowerCase() === 'svg') {
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    clone.setAttribute('width', String(rect.width));
    clone.setAttribute('height', String(rect.height));
  }
  const html = clone.outerHTML;
  const svg = el.tagName.toLowerCase() === 'svg'
    ? html
    : `<svg xmlns="http://www.w3.org/2000/svg" width="${rect.width}" height="${rect.height}"><foreignObject width="100%" height="100%">${html}</foreignObject></svg>`;
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    await new Promise((resolve, reject) => { img.onload = resolve; img.onerror = reject; img.src = url; });
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.ceil(rect.width * scale));
    canvas.height = Math.max(1, Math.ceil(rect.height * scale));
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return await new Promise(resolve => canvas.toBlob(b => b.arrayBuffer().then(resolve), 'image/png'));
  } catch (error) {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}
async function imageBytesFromSrc(src) {
  if (!src) return null;
  if (src.startsWith('data:')) {
    const comma = src.indexOf(',');
    if (comma === -1) return null;
    const meta = src.slice(5, comma);
    const data = src.slice(comma + 1);
    if (/base64/i.test(meta)) {
      const bin = atob(data);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
      return { bytes, type: meta.split(';')[0] };
    }
    return { bytes: new TextEncoder().encode(decodeURIComponent(data)), type: meta.split(';')[0] };
  }
  const response = await fetch(src);
  if (!response.ok) return null;
  return { bytes: new Uint8Array(await response.arrayBuffer()), type: response.headers.get('content-type') || '' };
}
function isPng(bytes) { return bytes.length > 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47; }
function isJpg(bytes) { return bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff; }
async function embedImageBytes(pdfDoc, bytes, type) {
  if (isPng(bytes)) return pdfDoc.embedPng(bytes);
  if (isJpg(bytes)) return pdfDoc.embedJpg(bytes);
  const blob = new Blob([bytes], { type: type || 'application/octet-stream' });
  const bitmap = await createImageBitmap(blob);
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(bitmap, 0, 0);
  const png = await new Promise(resolve => canvas.toBlob(b => b.arrayBuffer().then(resolve), 'image/png'));
  return pdfDoc.embedPng(png);
}
function fieldMarkerFor(instruction) {
  const text = String(instruction || '').toUpperCase();
  if (/\bNUMPAGES\b/.test(text)) return '__BIND_NUMPAGES__';
  if (/\bSECTIONPAGES\b/.test(text)) return '__BIND_SECTIONPAGES__';
  if (/\bPAGE\b/.test(text)) return '__BIND_PAGE__';
  return null;
}
function extractRunProperties(xml) {
  const m = xml.match(/<w:rPr\b[\s\S]*?<\/w:rPr>/);
  return m ? m[0] : '';
}
function replaceFieldInXml(xml) {
  let changed = false;
  xml = xml.replace(/<w:fldSimple\b([^>]*)>([\s\S]*?)<\/w:fldSimple>/g, (match, attrs, inner) => {
    const instrMatch = attrs.match(/\bw:instr="([^"]*)"/);
    const marker = fieldMarkerFor(instrMatch ? instrMatch[1] : '');
    if (!marker) {
      changed = true;
      return inner;
    }
    changed = true;
    const rPr = extractRunProperties(inner);
    return '<w:r>' + rPr + '<w:t xml:space="preserve">' + marker + '</w:t></w:r>';
  });
  xml = xml.replace(/<w:r\b[^>]*>\s*<w:fldChar\b[^>]*w:fldCharType="begin"[^>]*\/>\s*<\/w:r>[\s\S]*?<w:r\b[^>]*>\s*<w:fldChar\b[^>]*w:fldCharType="end"[^>]*\/>\s*<\/w:r>/g, (match) => {
    const instructions = [...match.matchAll(/<w:instrText\b[^>]*>([\s\S]*?)<\/w:instrText>/g)].map(m => m[1]).join('');
    const marker = fieldMarkerFor(instructions);
    if (!marker) return match;
    changed = true;
    const rPr = extractRunProperties(match);
    return '<w:r>' + rPr + '<w:t xml:space="preserve">' + marker + '</w:t></w:r>';
  });
  return { xml, changed };
}
async function prepareFieldMarkers(zip) {
  const names = Object.keys(zip.files).filter(name => /^word\/(document|header\d*|footer\d*|footnotes|endnotes)\.xml$/.test(name));
  let changed = false;
  for (const name of names) {
    const file = zip.file(name);
    if (!file) continue;
    const xml = await file.async('string');
    const result = replaceFieldInXml(xml);
    if (result.changed) {
      zip.file(name, result.xml);
      changed = true;
    }
  }
  if (!changed) return null;
  return await zip.generateAsync({ type: 'arraybuffer' });
}
function alignHeaderFooterTabs(sections) {
  for (const section of sections) {
    for (const container of section.querySelectorAll('header, footer')) {
      for (const p of container.querySelectorAll('p')) {
        const tab = p.querySelector('.docx-tab-stop');
        if (!tab) continue;
        const walker = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
        const texts = [];
        let node;
        while ((node = walker.nextNode())) {
          if (node.nodeValue.trim()) texts.push(node);
        }
        const last = texts[texts.length - 1];
        if (!last || !/^\d+$/.test(last.nodeValue.trim())) continue;
        const range = document.createRange();
        range.selectNodeContents(last);
        const lastRect = range.getBoundingClientRect();
        const pRect = p.getBoundingClientRect();
        const cs = getComputedStyle(p);
        const contentRight = pRect.right - parseFloat(cs.paddingRight || 0);
        const delta = contentRight - lastRect.right;
        if (Math.abs(delta) > 0.4) {
          const current = parseFloat(getComputedStyle(tab).wordSpacing) || 0;
          tab.style.wordSpacing = (current + delta) + 'px';
        }
      }
    }
  }
}
function replaceFieldMarkers(sections) {
  const total = sections.length;
  sections.forEach((section, index) => {
    const walker = document.createTreeWalker(section, NodeFilter.SHOW_TEXT);
    const nodes = [];
    let node;
    while ((node = walker.nextNode())) {
      if (/__BIND_(PAGE|NUMPAGES|SECTIONPAGES)__/.test(node.nodeValue)) nodes.push(node);
    }
    for (const textNode of nodes) {
      textNode.nodeValue = textNode.nodeValue
        .replace(/__BIND_NUMPAGES__/g, String(total))
        .replace(/__BIND_SECTIONPAGES__/g, String(total))
        .replace(/__BIND_PAGE__/g, String(index + 1));
    }
  });
}
async function renderDocx(arrayBuffer, stage) {
  stage.textContent = '';
  await docx.renderAsync(arrayBuffer, stage, null, {
    className: 'docx',
    inWrapper: true,
    breakPages: true,
    ignoreWidth: false,
    ignoreHeight: false,
    ignoreFonts: false,
    renderHeaders: true,
    renderFooters: true,
    renderFootnotes: true,
    renderEndnotes: true,
    renderAltChunks: true,
    experimental: true,
    useBase64URL: true
  });
  await Promise.all([...stage.querySelectorAll('img')].map(img => img.complete ? Promise.resolve() : new Promise(resolve => { img.onload = resolve; img.onerror = resolve; })));
  await document.fonts.ready;
  await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
  return [...stage.querySelectorAll('section.docx')];
}
const COLUMN_BREAK_MARKER = '__BIND_COLUMN_BREAK__';
function markColumnBreaks(doc) {
  const breaks = nsElements(doc, XML_NS.w, 'br').filter(br => (nsAttr(br, XML_NS.w, 'type') || '').toLowerCase() === 'column');
  for (const br of breaks) {
    if (!br.parentNode) continue;
    const text = doc.createElementNS(XML_NS.w, 'w:t');
    text.setAttributeNS('http://www.w3.org/XML/1998/namespace', 'xml:space', 'preserve');
    text.textContent = COLUMN_BREAK_MARKER;
    br.parentNode.replaceChild(text, br);
  }
}
function applyColumnBreaks(sections) {
  for (const section of sections) {
    const walker = document.createTreeWalker(section, NodeFilter.SHOW_TEXT);
    const nodes = [];
    let node;
    while ((node = walker.nextNode())) {
      if (node.nodeValue && node.nodeValue.includes(COLUMN_BREAK_MARKER)) nodes.push(node);
    }
    for (const textNode of nodes) {
      const paragraph = textNode.parentElement && textNode.parentElement.closest('p');
      textNode.nodeValue = textNode.nodeValue.split(COLUMN_BREAK_MARKER).join('');
      if (paragraph) {
        paragraph.style.breakBefore = 'column';
        paragraph.style.breakInside = 'avoid';
      }
    }
  }
}
function mergeContinuousSections(sections, pageSetups) {
  if (!sections || sections.length < 2) return sections || [];
  const merged = [];
  for (const section of sections) {
    const match = matchPageSetup(pageSetups, section.getBoundingClientRect(), section);
    const setup = match ? match.setup : null;
    const previous = merged[merged.length - 1] || null;
    const previousSetup = previous ? previous.__bindSetup : null;
    const previousArticle = previous && previous.querySelector('article');
    const currentArticle = section.querySelector('article');
    const previousHeight = previousArticle ? previousArticle.getBoundingClientRect().height : 0;
    const pageContentHeight = setup ? setup.heightPx - setup.marginsPx[1] - setup.marginsPx[3] : 0;
    const canMerge = previous && setup && previousSetup &&
      setup.type === 'continuous' &&
      setup !== previousSetup &&
      sectionColumnCount(previous) === 1 &&
      sectionColumnCount(section) > 1 &&
      !previous.querySelector('header, footer') &&
      !section.querySelector('header, footer') &&
      previousArticle &&
      currentArticle &&
      previousHeight <= pageContentHeight * 0.45;
    if (canMerge) {
      const target = currentArticle;
      const source = previousArticle;
      const fragment = document.createDocumentFragment();
      for (const child of Array.from(source.childNodes)) {
        if (child.nodeType === 1) {
          const blank = child.tagName === 'P' && !child.textContent.trim() && !child.querySelector('img, svg, table, hr');
          if (blank) continue;
          child.style.columnSpan = 'all';
          child.style.breakInside = 'avoid';
        }
        fragment.appendChild(child);
      }
      target.insertBefore(fragment, target.firstChild);
      previous.remove();
      section.__bindSetup = setup;
      merged[merged.length - 1] = section;
      continue;
    }
    section.__bindSetup = setup;
    merged.push(section);
  }
  return merged;
}
async function preloadPageAssets(section, pdfDoc) {
  const images = [...section.querySelectorAll('img')];
  for (const img of images) {
    const src = img.currentSrc || img.src;
    if (!src) continue;
    try {
      const data = await imageBytesFromSrc(src);
      if (!data) continue;
      img._pdfImage = await embedImageBytes(pdfDoc, data.bytes, data.type);
    } catch (error) {
      console.warn('Bind: image skipped', error);
    }
  }
  const vectors = [...section.querySelectorAll('svg, canvas')].filter(el => !el.querySelector('foreignObject'));
  for (const el of vectors) {
    try {
      const png = await rasterizeElementToPng(el, 3);
      if (png) el._pdfImage = await pdfDoc.embedPng(png);
    } catch (error) {
      console.warn('Bind: vector skipped', error);
    }
  }
}
async function buildPdf(sections, fileName, pageSetups, documentXml, drawingShapes, numberingBookmarks) {
  const pdfDoc = await PDFLib.PDFDocument.create();
  const vmlShapes = parseVmlShapes(documentXml || '');
  let vmlTextIndex = 0;
  applyVmlInsets(sections, vmlShapes);
  pdfDoc.registerFontkit(window.fontkit);
  pdfDoc.setTitle(String(fileName || 'Document').replace(/\.docx$/i, ''));
  pdfDoc.setCreator('Bind');
  pdfDoc.setProducer('Bind');
  const matches = sections.map(section => matchPageSetup(pageSetups, section.getBoundingClientRect(), section));
  for (let i = 0; i < sections.length; i += 1) if (matches[i]) applyPageSize(sections[i], matches[i].setup);
  await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
  injectDrawingShapes(sections, drawingShapes || [], pageSetups);
  await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
  const fontCache = {};
  const failedExactFonts = new Set();
  async function getFont(alias, variant) {
    const lower = String(alias).toLowerCase();
    const embedded = embeddedFonts[lower];
    if (embedded && embedded[variant] && !failedExactFonts.has(lower + '|' + variant)) {
      const embeddedKey = 'embedded|' + lower + '|' + variant;
      if (!fontCache[embeddedKey]) {
        try {
          fontCache[embeddedKey] = await pdfDoc.embedFont(embedded[variant].slice(0), { subset: true });
        } catch (error) {
          failedExactFonts.add(lower + '|' + variant);
        }
      }
      if (fontCache[embeddedKey]) return fontCache[embeddedKey];
    }
    const base = aliasBase[lower] || baseForFont(alias);
    const key = base + '|' + variant;
    if (!fontCache[key]) fontCache[key] = await pdfDoc.embedFont(fontBuffers[base][variant], { subset: true });
    return fontCache[key];
  }
  const fontCharacterSets = new WeakMap();
  let symbolFontPromise = null;
  function characterSet(font) {
    let set = fontCharacterSets.get(font);
    if (!set) {
      try { set = new Set(font.getCharacterSet()); } catch (error) { set = null; }
      fontCharacterSets.set(font, set);
    }
    return set;
  }
  function hasGlyph(font, char) {
    const set = characterSet(font);
    return set ? set.has(char.codePointAt(0)) : true;
  }
  function isFormattingChar(char) {
    return /[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/.test(char);
  }
  function glyphFontFor(char, primary, fallback) {
    if (isFormattingChar(char) || /\s/.test(char)) return primary;
    if (hasGlyph(primary, char)) return primary;
    if (fallback && hasGlyph(fallback, char)) return fallback;
    return primary;
  }
  function fallbackGlyph(char, primary, fallback, size) {
    const naturalWidth = fallback.widthOfTextAtSize(char, size);
    const primaryWidth = primary.widthOfTextAtSize(char, size);
    const targetWidth = naturalWidth > 0
      ? Math.min(naturalWidth, Math.max(primaryWidth, size * 0.55))
      : size * 0.55;
    return {
      glyph: char,
      font: fallback,
      size: naturalWidth > 0 ? size * (targetWidth / naturalWidth) : size,
      advance: targetWidth
    };
  }
  function getSymbolFont() {
    if (!symbolFontPromise) {
      symbolFontPromise = (async () => {
        try {
          const response = await fetch(SYMBOL_FONT_URL);
          if (!response.ok) return null;
          const buffer = await response.arrayBuffer();
          return await pdfDoc.embedFont(buffer, { subset: true });
        } catch (error) {
          return null;
        }
      })();
    }
    return symbolFontPromise;
  }
  async function symbolFontFor(primary, text) {
    for (const char of text) {
      if (isFormattingChar(char) || /\s/.test(char)) continue;
      if (!hasGlyph(primary, char)) return getSymbolFont();
    }
    return null;
  }
  function textFallbackWidth(text, primary, size, fallback) {
    if (!fallback) {
      let safe = '';
      for (const char of text) {
        safe += (isFormattingChar(char) || hasGlyph(primary, char)) ? char : '?';
      }
      return primary.widthOfTextAtSize(safe, size);
    }
    let width = 0;
    let run = '';
    const flush = () => {
      if (!run) return;
      width += primary.widthOfTextAtSize(run, size);
      run = '';
    };
    for (const char of text) {
      const font = glyphFontFor(char, primary, fallback);
      if (font !== primary) {
        flush();
        width += fallbackGlyph(char, primary, fallback, size).advance;
      } else {
        run += (!isFormattingChar(char) && !/\s/.test(char) && !hasGlyph(primary, char)) ? '?' : char;
      }
    }
    flush();
    return width;
  }
  async function drawFallbackText(page, text, x, y, size, primary, fallback, color, opacity) {
    if (!fallback) {
      let safe = '';
      for (const char of text) {
        safe += (isFormattingChar(char) || hasGlyph(primary, char)) ? char : '?';
      }
      try {
        page.drawText(safe, { x, y, size, font: primary, color, opacity });
      } catch (error) { /* skip unsupported text */ }
      return primary.widthOfTextAtSize(safe, size);
    }
    let cursor = x;
    let total = 0;
    let run = '';
    const flush = () => {
      if (!run) return;
      try {
        page.drawText(run, { x: cursor, y, size, font: primary, color, opacity });
      } catch (error) { /* skip unsupported glyph */ }
      const width = primary.widthOfTextAtSize(run, size);
      cursor += width;
      total += width;
      run = '';
    };
    for (const char of text) {
      const font = glyphFontFor(char, primary, fallback);
      if (font === primary) {
        run += (!isFormattingChar(char) && !/\s/.test(char) && !hasGlyph(primary, char)) ? '?' : char;
        continue;
      }
      flush();
      const glyph = fallbackGlyph(char, primary, fallback, size);
      try {
        page.drawText(glyph.glyph, { x: cursor, y: y + (size - glyph.size) * 0.35, size: glyph.size, font: glyph.font, color, opacity });
      } catch (error) { /* skip unsupported glyph */ }
      cursor += glyph.advance;
      total += glyph.advance;
    }
    flush();
    return total;
  }
  const measure = measureMetrics;
  resolvePseudoTexts(sections, numberingBookmarks || {});
  for (const section of sections) await preloadPageAssets(section, pdfDoc);
  for (let pageIndex = 0; pageIndex < sections.length; pageIndex += 1) {
    const section = sections[pageIndex];
    const setupInfo = matches[pageIndex];
    const setup = setupInfo ? setupInfo.setup : null;
    const pageRect = section.getBoundingClientRect();
    const pageWidth = (setup ? setup.widthPx : pageRect.width) * PX_TO_PT;
    const pageHeight = (setup ? setup.heightPx : pageRect.height) * PX_TO_PT;
    const page = pdfDoc.addPage([pageWidth, pageHeight]);
    const pageLeft = pageRect.left;
    const pageTop = pageRect.top;
    const px = value => value * PX_TO_PT;
    const pdfX = value => (value - pageLeft) * PX_TO_PT;
    const pdfY = value => pageHeight - (value - pageTop) * PX_TO_PT;
    const fillRect = (rect, color, opacity) => {
      if (!color) return;
      const x = Math.max(0, pdfX(rect.left));
      const y = Math.max(0, pdfY(rect.bottom));
      const w = Math.min(pageWidth - x, px(rect.width));
      const h = Math.min(pageHeight - y, px(rect.height));
      if (w <= 0 || h <= 0) return;
      page.drawRectangle({ x, y, width: w, height: h, color: PDFLib.rgb(color.r, color.g, color.b), opacity: (color.a ?? 1) * (opacity ?? 1) });
    };
    const drawBorders = (rect, cs) => {
      const sides = [
        ['Top', 'borderTopWidth', 'borderTopStyle', 'borderTopColor', () => [pdfX(rect.left), pdfY(rect.top), pdfX(rect.right), pdfY(rect.top)]],
        ['Right', 'borderRightWidth', 'borderRightStyle', 'borderRightColor', () => [pdfX(rect.right), pdfY(rect.top), pdfX(rect.right), pdfY(rect.bottom)]],
        ['Bottom', 'borderBottomWidth', 'borderBottomStyle', 'borderBottomColor', () => [pdfX(rect.left), pdfY(rect.bottom), pdfX(rect.right), pdfY(rect.bottom)]],
        ['Left', 'borderLeftWidth', 'borderLeftStyle', 'borderLeftColor', () => [pdfX(rect.left), pdfY(rect.top), pdfX(rect.left), pdfY(rect.bottom)]]
      ];
      for (const [, widthProp, styleProp, colorProp, points] of sides) {
        const width = cssLength(cs[widthProp], 0);
        const style = cs[styleProp];
        if (width <= 0 || style === 'none' || style === 'hidden') continue;
        const color = parseColor(cs[colorProp] === 'currentColor' ? cs.color : cs[colorProp]);
        if (!color) continue;
        const [x1, y1, x2, y2] = points();
        page.drawLine({
          start: { x: x1, y: y1 },
          end: { x: x2, y: y2 },
          thickness: px(width),
          color: PDFLib.rgb(color.r, color.g, color.b),
          opacity: color.a,
          dashArray: style === 'dashed' ? [px(width) * 3, px(width) * 2] : style === 'dotted' ? [px(width), px(width) * 1.5] : undefined
        });
      }
    };
    const drawText = async (text, rect, cs, fontString, align) => {
      const color = parseColor(cs.color);
      if (!color || color.a === 0) return;
      const size = cssLength(cs.fontSize, 16) * PX_TO_PT;
      if (size <= 0) return;
      const family = firstFontFamily(cs.fontFamily);
      const variant = variantFor(cs.fontWeight, cs.fontStyle);
      const font = await getFont(family, variant);
      const symbol = await symbolFontFor(font, text);
      const baseline = baselineForRect(rect, fontString, text);
      const x = pdfX(rect.left);
      const y = pdfY(baseline);
      const decoration = cs.textDecorationLine || cs.textDecoration;
      const caps = String(cs.fontVariantCaps || cs.fontVariant || '');
      const smallCaps = /small-caps|all-small-caps/.test(caps);
      let width = textFallbackWidth(text, font, size, symbol);
      if (smallCaps) {
        const target = px(rect.width);
        const items = [...text].map(ch => {
          const letter = /\p{L}/u.test(ch);
          const lower = /\p{Ll}/u.test(ch);
          const small = /all-small-caps/.test(caps) ? letter : lower;
          let glyph = small ? ch.toUpperCase() : ch;
          const glyphSize = small ? size * 0.8 : size;
          const glyphFont = glyphFontFor(glyph, font, symbol);
          if (!hasGlyph(glyphFont, glyph)) glyph = '?';
          return { glyph, font: glyphFont, size: glyphSize, width: glyphFont.widthOfTextAtSize(glyph, glyphSize) };
        });
        const natural = items.reduce((sum, item) => sum + item.width, 0);
        const scale = target > 0 && natural > 0 ? target / natural : 1;
        let cursor = x;
        for (const item of items) {
          if (item.glyph.trim()) {
            try {
              page.drawText(item.glyph, { x: cursor, y, size: item.size, font: item.font, color: PDFLib.rgb(color.r, color.g, color.b), opacity: color.a });
            } catch (error) { /* skip unsupported glyph */ }
          }
          cursor += item.width * scale;
        }
        width = target;
      } else {
        const target = px(rect.width);
        const justify = /justify|distribute|kashida/.test(String(align || cs.textAlign || ''));
        const tokens = text.match(/\s+|\S+/g) || [text];
        const natural = tokens.reduce((sum, token) => sum + textFallbackWidth(token, font, size, symbol), 0);
        const spaceCount = tokens.filter(token => /^\s+$/.test(token)).reduce((sum, token) => sum + token.length, 0);
        if (justify && spaceCount > 0 && target > natural + 0.2) {
          const extra = (target - natural) / spaceCount;
          let cursor = x;
          for (const token of tokens) {
            if (/^\s+$/.test(token)) {
              cursor += textFallbackWidth(token, font, size, symbol) + extra * token.length;
            } else {
              const drawn = await drawFallbackText(page, token, cursor, y, size, font, symbol, PDFLib.rgb(color.r, color.g, color.b), color.a);
              cursor += drawn;
            }
          }
          width = target;
        } else {
          const drawn = await drawFallbackText(page, text, x, y, size, font, symbol, PDFLib.rgb(color.r, color.g, color.b), color.a);
          width = drawn;
        }
      }
      if (/underline/.test(decoration)) {
        page.drawLine({ start: { x, y: y - Math.max(0.6, size * 0.1) }, end: { x: x + width, y: y - Math.max(0.6, size * 0.1) }, thickness: Math.max(0.5, size * 0.055), color: PDFLib.rgb(color.r, color.g, color.b), opacity: color.a });
      }
      if (/line-through/.test(decoration)) {
        page.drawLine({ start: { x, y: y + size * 0.3 }, end: { x: x + width, y: y + size * 0.3 }, thickness: Math.max(0.5, size * 0.055), color: PDFLib.rgb(color.r, color.g, color.b), opacity: color.a });
      }
    };
    const drawTextNode = async (node) => {
      const parent = node.parentElement;
      if (!parent || !isVisible(parent)) return;
      const cs = getComputedStyle(parent);
      const raw = node.nodeValue;
      if (!raw || !raw.trim()) return;
      const text = applyTextTransform(raw, cs.textTransform);
      const fontString = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
      const block = parent.closest('p, li, div, td, th, h1, h2, h3, h4, h5, h6, blockquote') || parent;
      const align = getComputedStyle(block).textAlign;
      const range = document.createRange();
      range.selectNodeContents(node);
      const rects = [...range.getClientRects()].filter(r => r.width > 0.2 && r.height > 0.2);
      if (!rects.length) return;
      let offset = 0;
      for (const rect of rects) {
        if (offset >= text.length) break;
        let lo = offset, hi = text.length;
        while (lo < hi) {
          const mid = Math.ceil((lo + hi) / 2);
          range.setStart(node, offset);
          range.setEnd(node, mid);
          const r = range.getBoundingClientRect();
          if (r.bottom <= rect.bottom + 1.5 && r.top >= rect.top - 1.5) lo = mid; else hi = mid - 1;
        }
        if (lo === offset && offset < text.length) lo = offset + 1;
        const part = text.slice(offset, lo);
        if (part.trim()) await drawText(part, rect, cs, fontString, align);
        offset = lo;
      }
    };
    const drawPseudo = async (el, pseudo, firstTextRect) => {
      const computed = pseudo === '::before' ? el.__bindComputedMarker : null;
      const cs = getComputedStyle(el, pseudo);
      const stored = pseudo === '::before' ? el.__bindBeforeText : el.__bindAfterText;
      const content = computed ? computed.text : stored != null ? stored : decodeCssContent(cs.content);
      if (!content.trim() || cs.display === 'none' || cs.visibility === 'hidden') return;
      const elCs = computed ? getComputedStyle(el) : cs;
      const elRect = el.getBoundingClientRect();
      const indent = cssLength(getComputedStyle(el).textIndent, 0);
      const rect = firstTextRect || { top: elRect.top, bottom: elRect.top + cssLength(elCs.fontSize, 16), height: cssLength(elCs.fontSize, 16) };
      const fontString = `${elCs.fontStyle} ${elCs.fontWeight} ${elCs.fontSize} ${elCs.fontFamily}`;
      const family = firstFontFamily(elCs.fontFamily);
      const variant = variantFor(elCs.fontWeight, elCs.fontStyle);
      const font = await getFont(family, variant);
      const size = cssLength(elCs.fontSize, 16) * PX_TO_PT;
      const color = parseColor(elCs.color) || { r: 0, g: 0, b: 0, a: 1 };
      const markerText = content.replace(/\t/g, ' ').replace(/\s+$/, '');
      const symbol = await symbolFontFor(font, markerText);
      let start = elRect.left + indent;
      if (computed && !computed.bullet && firstTextRect) {
        const markerWidthPx = textFallbackWidth(markerText, font, size, symbol) / PX_TO_PT;
        start = firstTextRect.left - markerWidthPx - 4;
      }
      if (!start && firstTextRect) start = firstTextRect.left - 12;
      const baseline = baselineForRect(rect, fontString, markerText);
      await drawFallbackText(page, markerText, pdfX(start), pdfY(baseline), size, font, symbol, PDFLib.rgb(color.r, color.g, color.b), color.a);
    };
    const drawElement = async (el) => {
      if (!el || el.nodeType !== 1) return;
      if (!isVisible(el)) return;
      const tag = el.tagName.toLowerCase();
      if (tag === 'script' || tag === 'style' || tag === 'colgroup' || tag === 'col') return;
      const cs = getComputedStyle(el);
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) {
        // still handle children if they may be positioned
      }
      const isInline = cs.display.startsWith('inline') && cs.display !== 'inline-block';
      const rects = isInline ? [...el.getClientRects()].filter(r => r.width > 0.2 && r.height > 0.2) : [rect];
      const bg = parseColor(cs.backgroundColor);
      if (bg && bg.a > 0) {
        for (const r of rects) fillRect(r, bg, 1);
      }
      if (cs.backgroundImage && cs.backgroundImage !== 'none') {
        // handled by image pass if possible
      }
      for (const r of rects) drawBorders(r, cs);
      if (tag === 'img') {
        const img = el;
        const src = img.currentSrc || img.src;
        if (src && img._pdfImage) {
          const fit = cs.objectFit;
          const opacity = parseFloat(cs.opacity) || 1;
          let dx = rect.left, dy = rect.top, dw = rect.width, dh = rect.height;
          if (fit === 'contain' || fit === 'cover') {
            const ratio = img._pdfImage.width / img._pdfImage.height;
            const boxRatio = rect.width / rect.height;
            if (fit === 'contain') {
              if (ratio > boxRatio) { dw = rect.width; dh = dw / ratio; } else { dh = rect.height; dw = dh * ratio; }
              dx += (rect.width - dw) / 2; dy += (rect.height - dh) / 2;
            } else if (ratio > boxRatio) { dh = rect.height; dw = dh * ratio; dx += (rect.width - dw) / 2; } else { dw = rect.width; dh = dw / ratio; dy += (rect.height - dh) / 2; }
          }
          page.drawImage(img._pdfImage, { x: pdfX(dx), y: pdfY(dy + dh), width: px(dw), height: px(dh), opacity });
        }
        return;
      }
      if (tag === 'svg') {
        const foreign = el.querySelector('foreignObject');
        if (foreign) {
          const meta = vmlShapes.filter(shape => shape.hasText)[vmlTextIndex++] || null;
          const gFill = el.querySelector('g[fill]') ? el.querySelector('g[fill]').getAttribute('fill') : '';
          const fill = parseColor((meta && meta.fill) || gFill || '');
          const stroke = parseColor((meta && meta.stroke) || '');
          const strokeWidth = meta && meta.strokeWidth ? parseFloat(meta.strokeWidth) : 0;
          const x = pdfX(rect.left);
          const y = pdfY(rect.bottom);
          const w = px(rect.width);
          const h = px(rect.height);
          if (fill) page.drawRectangle({ x, y, width: w, height: h, color: PDFLib.rgb(fill.r, fill.g, fill.b), opacity: fill.a });
          for (const child of foreign.childNodes) {
            if (child.nodeType === 3) await drawTextNode(child);
            else if (child.nodeType === 1) await drawElement(child);
          }
          if (stroke && strokeWidth > 0) {
            page.drawRectangle({ x, y, width: w, height: h, borderColor: PDFLib.rgb(stroke.r, stroke.g, stroke.b), borderWidth: px(strokeWidth), opacity: stroke.a });
          }
          return;
        }
        if (el._pdfImage) {
          page.drawImage(el._pdfImage, { x: pdfX(rect.left), y: pdfY(rect.bottom), width: px(rect.width), height: px(rect.height) });
        }
        return;
      }
      if (tag === 'canvas') {
        if (el._pdfImage) {
          page.drawImage(el._pdfImage, { x: pdfX(rect.left), y: pdfY(rect.bottom), width: px(rect.width), height: px(rect.height) });
        }
        return;
      }
      // pseudo elements
      const before = getComputedStyle(el, '::before');
      if (before.content && before.content !== 'none' && before.content !== 'normal') {
        const firstText = el.querySelector('span') ? el.querySelector('span').getBoundingClientRect() : null;
        await drawPseudo(el, '::before', firstText);
      }
      const after = getComputedStyle(el, '::after');
      if (after.content && after.content !== 'none' && after.content !== 'normal') {
        await drawPseudo(el, '::after', null);
      }
      for (const child of el.childNodes) {
        if (child.nodeType === 3) await drawTextNode(child);
        else if (child.nodeType === 1) await drawElement(child);
      }
    };
    await drawElement(section);
    if (setup) drawPageBorders(page, setup, pageWidth, pageHeight, PX_TO_PT);
  }
  return await pdfDoc.save();
}

  function bindDocxStage() {
    let stage = document.getElementById('bindDocxStage');
    if (!stage) {
      stage = document.createElement('div');
      stage.id = 'bindDocxStage';
      stage.setAttribute('aria-hidden', 'true');
      document.body.appendChild(stage);
    }
    return stage;
  }

  async function getFontAssets(onProgress) {
    if (!fontAssetsPromise) {
      fontAssetsPromise = loadFontAssets(function (fraction) {
        if (typeof onProgress === 'function') onProgress(0.03 + fraction * 0.1, 'Loading document fonts…');
      }).catch(function (error) {
        fontAssetsPromise = null;
        throw error;
      });
    }
    return fontAssetsPromise;
  }

  async function convert(arrayBuffer, fileName, onProgress) {
    var progress = typeof onProgress === 'function' ? onProgress : function () {};
    if (!window.JSZip || !window.docx || typeof window.docx.renderAsync !== 'function' || !window.PDFLib || !window.fontkit) {
      throw new Error('The high-fidelity Word tools did not load.');
    }
    if (typeof window.queryLocalFonts === 'function' && !localFontQuery) {
      try { localFontQuery = window.queryLocalFonts(); } catch (error) { localFontQuery = null; }
    }
    progress(0.01, 'Reading the Word file…');
    var zip = await window.JSZip.loadAsync(arrayBuffer);
    var documentFile = zip.file('word/document.xml');
    if (!documentFile) throw new Error('This file is not a readable .docx document.');
    var documentXml = await documentFile.async('string');
    var pageSetups = parsePageSetups(documentXml);
    await prepareEmbeddedFonts(zip);
    await prepareDefaultFont(zip);
    var names = await collectDocumentFontNames(zip);
    progress(0.12, 'Checking installed fonts.');
    await prepareLocalFonts(names);
    await validateExactFonts();
    var assets = await getFontAssets(progress);
    fontBuffers = assets.buffers;
    progress(0.14, 'Preparing document fonts…');
    await registerFontAliases(names, assets);
    bindDocxStage().style.fontFamily = '"' + String(documentDefaultFont).replace(/"/g, '') + '", sans-serif';

    progress(0.17, 'Reading fields and shapes…');
    await prepareFieldMarkers(zip);
    var drawingPrep = await prepareDrawingMarkers(zip);
    var drawingShapes = drawingPrep ? drawingPrep.shapes : [];
    var workingXml = await zip.file('word/document.xml').async('string');
    var documentDoc = new DOMParser().parseFromString(workingXml, 'application/xml');
    if (documentDoc.getElementsByTagName('parsererror').length) {
      throw new Error('The Word document XML could not be parsed.');
    }
    var numberingXml = zip.file('word/numbering.xml') ? await zip.file('word/numbering.xml').async('string') : '';
    var stylesXml = zip.file('word/styles.xml') ? await zip.file('word/styles.xml').async('string') : '';
    var numberingBookmarks = prepareNumbering(documentDoc, numberingXml, stylesXml);
    markColumnBreaks(documentDoc);
    var blockElements = addBlockBookmarks(documentDoc);
    zip.file('word/document.xml', serializeDocument(documentDoc));
    var renderBuffer = await zip.generateAsync({ type: 'arraybuffer' });
    var sections = [];
    var tallInfo = null;
    for (var pass = 0; pass < 6; pass += 1) {
      progress(0.2 + pass * 0.06, pass === 0 ? 'Laying out the pages…' : 'Paging the document…');
      sections = await renderDocx(renderBuffer, bindDocxStage());
      applyColumnBreaks(sections);
      tallInfo = findTallPage(sections, pageSetups);
      if (!tallInfo) break;
      var breaks = planPageBreaks(tallInfo.section, tallInfo.setup, blockElements);
      if (!breaks.length) break;
      var added = 0;
      for (var i = 0; i < breaks.length; i += 1) {
        if (blockElements[breaks[i]] && addPageBreakBefore(documentDoc, blockElements[breaks[i]])) added += 1;
      }
      if (!added) break;
      zip.file('word/document.xml', serializeDocument(documentDoc));
      renderBuffer = await zip.generateAsync({ type: 'arraybuffer' });
    }
    if (tallInfo && tallInfo.rect.height > tallInfo.setup.heightPx * 1.1) {
      throw new Error('The document has a block that is taller than a page.');
    }
    sections = mergeContinuousSections(sections, pageSetups);
    replaceFieldMarkers(sections);
    progress(0.58, 'Finishing page layout…');
    await new Promise(function (resolve) { setTimeout(resolve, 700); });
    alignHeaderFooterTabs(sections);
    await new Promise(function (resolve) { requestAnimationFrame(function () { requestAnimationFrame(resolve); }); });

    progress(0.64, 'Building real PDF pages…');
    var bytes = await buildPdf(sections, fileName, pageSetups, documentXml, drawingShapes, numberingBookmarks);
    var stage = document.getElementById('bindDocxStage');
    if (stage) stage.textContent = '';
    progress(1, 'Word document ready.');
    return { bytes: new Uint8Array(bytes), pageSetup: pageSetups[0] || null };
  }

  window.BindDocxLayout = { convert: convert };
  window.__bindDocxLayoutBoot = 'ready';

})();


export {};
