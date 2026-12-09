import JSZip from 'jszip';

const W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const R_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PKG_REL_NS = 'http://schemas.openxmlformats.org/package/2006/relationships';
const CT_NS = 'http://schemas.openxmlformats.org/package/2006/content-types';

const STYLES_TYPE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles';
const NUMBERING_TYPE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering';
const HEADER_TYPE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/header';
const FOOTER_TYPE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer';
const OFFICE_DOCUMENT_TYPE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument';

const STYLES_CONTENT_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml';
const NUMBERING_CONTENT_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml';
const HEADER_CONTENT_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml';
const FOOTER_CONTENT_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml';
const RELS_CONTENT_TYPE = 'application/vnd.openxmlformats-package.relationships+xml';

const STYLE_REFERENCE_TAGS = new Set(['pStyle', 'rStyle', 'tblStyle']);
const STYLE_LINK_TAGS = new Set(['basedOn', 'next', 'link', 'numStyleLink', 'styleLink']);
const REMOVED_REFERENCE_TAGS = new Set([
  'footnoteReference',
  'endnoteReference',
  'commentReference',
  'commentRangeStart',
  'commentRangeEnd',
  'annotationRef'
]);
const STRIPPED_RELATIONSHIPS = [
  '/footnotes',
  '/endnotes',
  '/comments',
  '/people',
  '/commentsExtended',
  '/commentsIds',
  '/commentsExtensible'
];

export type DocxMergeInput = {
  name: string;
  bytes: Uint8Array;
};

export type DocxMergeOptions = {
  shouldAbort?: () => boolean;
};

export type DocxMergeProgress = (percent: number, detail: string) => void;

export class DocxMergeAbortedError extends Error {
  code = 'aborted';
  constructor() {
    super('Operation cancelled.');
    this.name = 'DocxMergeAbortedError';
  }
}

type XmlPart = {
  path: string;
  doc: Document;
  root: Element;
};

type ContentTypes = {
  defaults: Map<string, string>;
  overrides: Map<string, string>;
};

type SourcePackage = {
  name: string;
  zip: JSZip;
  mainPath: string;
  dir: string;
  doc: Document;
  body: Element;
  sectPr: Element | null;
  styles: XmlPart | null;
  numbering: XmlPart | null;
  rels: XmlPart | null;
  contentTypes: ContentTypes;
};

type OutputContext = {
  master: SourcePackage;
  zip: JSZip;
  doc: Document;
  body: Element;
  styles: XmlPart | null;
  numbering: XmlPart | null;
  rels: XmlPart | null;
  contentTypes: ContentTypes;
  styleIds: Set<string>;
  bookmarkNames: Set<string>;
  nextBookmarkId: number;
  nextDrawingId: number;
  nextAbstractId: number;
  nextNumId: number;
  relCounter: number;
  blankHeaderRelId: string | null;
  blankFooterRelId: string | null;
  changedStyles: boolean;
  changedNumbering: boolean;
  changedDocument: boolean;
  changedRels: boolean;
};

type CopyContext = {
  source: SourcePackage;
  output: OutputContext;
  tag: string;
  copied: Map<string, string>;
  styleMap: Map<string, string>;
  numberMap: Map<string, string>;
};

function abortIfNeeded(options: DocxMergeOptions) {
  if (options.shouldAbort?.()) throw new DocxMergeAbortedError();
}

function yieldToUi(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function parseXml(text: string, label: string): Document {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  const root = doc.documentElement;
  if (!root || root.localName === 'parsererror' || doc.getElementsByTagName('parsererror').length) {
    throw new Error(`This Word document has malformed ${label}.`);
  }
  return doc;
}

function serializeXml(doc: Document): string {
  const xml = new XMLSerializer().serializeToString(doc);
  if (/^<\?xml[\s?]/.test(xml)) return xml;
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n${xml}`;
}

function createXmlDoc(rootName: string, xmlns: string): Document {
  return parseXml(`<${rootName} xmlns="${xmlns}"/>`, 'XML');
}

function createWordDoc(rootName: string): Document {
  return parseXml(`<w:${rootName} xmlns:w="${W_NS}"/>`, 'Word XML');
}

function childElements(parent: Element, localName?: string): Element[] {
  const result: Element[] = [];
  for (let child = parent.firstElementChild; child; child = child.nextElementSibling) {
    if (!localName || child.localName === localName) result.push(child);
  }
  return result;
}

function allElements(root: Element): Element[] {
  return [root, ...Array.from(root.getElementsByTagName('*'))];
}

function hasLocalName(root: Element, names: Set<string>): Element[] {
  return allElements(root).filter((element) => names.has(element.localName));
}

function wAttr(element: Element, localName: string): string | null {
  return (
    element.getAttributeNS(W_NS, localName) ??
    element.getAttribute(`w:${localName}`) ??
    element.getAttribute(localName)
  );
}

function setWAttr(element: Element, localName: string, value: string) {
  element.setAttributeNS(W_NS, `w:${localName}`, value);
}

function normalizePath(value: string): string {
  const parts = value.replace(/\\/g, '/').replace(/^\/+/, '').split('/');
  const result: string[] = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') {
      result.pop();
      continue;
    }
    result.push(part);
  }
  return result.join('/');
}

function dirname(path: string): string {
  const index = path.lastIndexOf('/');
  return index >= 0 ? path.slice(0, index) : '';
}

function basename(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1);
}

function extname(path: string): string {
  const file = basename(path);
  const index = file.lastIndexOf('.');
  return index > 0 ? file.slice(index) : '';
}

function isHeaderFooterPart(path: string): boolean {
  return /^(header|footer)[^/]*\.xml$/i.test(basename(path));
}

function contentFallbackForPart(path: string): string | undefined {
  const file = basename(path).toLowerCase();
  if (/^header[^/]*\.xml$/.test(file)) return HEADER_CONTENT_TYPE;
  if (/^footer[^/]*\.xml$/.test(file)) return FOOTER_CONTENT_TYPE;
  return undefined;
}

function decodeTarget(target: string): string {
  try {
    return decodeURIComponent(target);
  } catch {
    return target;
  }
}

function resolveTarget(baseDir: string, target: string): string {
  const decoded = decodeTarget(target).replace(/\\/g, '/');
  if (decoded.startsWith('/')) return normalizePath(decoded);
  return normalizePath(baseDir ? `${baseDir}/${decoded}` : decoded);
}

function relativePath(fromDir: string, toPath: string): string {
  const from = fromDir ? fromDir.split('/').filter(Boolean) : [];
  const to = toPath.split('/').filter(Boolean);
  let common = 0;
  while (common < from.length && common < to.length - 1 && from[common] === to[common]) common += 1;
  return [...Array(from.length - common).fill('..'), ...to.slice(common)].join('/');
}

function encodeTarget(path: string): string {
  return encodeURI(path);
}

function relsPathFor(partPath: string): string {
  return `${dirname(partPath)}/_rels/${basename(partPath)}.rels`;
}

function uniquePartPath(zip: JSZip, sourcePath: string, tag: string): string {
  const dir = dirname(sourcePath);
  const file = basename(sourcePath);
  const extension = extname(file);
  const stem = extension ? file.slice(0, -extension.length) : file;
  let candidate = `${dir ? `${dir}/` : ''}${stem}_${tag}${extension}`;
  let counter = 2;
  while (zip.file(candidate)) {
    candidate = `${dir ? `${dir}/` : ''}${stem}_${tag}${counter}${extension}`;
    counter += 1;
  }
  return candidate;
}

/** Keep copied headers/footers as header2.xml, footer3.xml, … so Word and the preview engine both find them. */
function nextNumberedPartPath(zip: JSZip, dir: string, kind: 'header' | 'footer'): string {
  let index = 1;
  while (zip.file(`${dir ? `${dir}/` : ''}${kind}${index}.xml`)) index += 1;
  return `${dir ? `${dir}/` : ''}${kind}${index}.xml`;
}

function readContentTypes(doc: Document): ContentTypes {
  const defaults = new Map<string, string>();
  const overrides = new Map<string, string>();
  for (const element of childElements(doc.documentElement)) {
    if (element.localName === 'Default') {
      const extension = (element.getAttribute('Extension') ?? '').toLowerCase();
      const type = element.getAttribute('ContentType');
      if (extension && type) defaults.set(extension, type);
    } else if (element.localName === 'Override') {
      const part = normalizePath(element.getAttribute('PartName') ?? '');
      const type = element.getAttribute('ContentType');
      if (part && type) overrides.set(part, type);
    }
  }
  return { defaults, overrides };
}

function contentTypeFor(contentTypes: ContentTypes, partPath: string): string | undefined {
  const override = contentTypes.overrides.get(normalizePath(partPath));
  if (override) return override;
  const extension = extname(partPath).replace(/^\./, '').toLowerCase();
  return extension ? contentTypes.defaults.get(extension) : undefined;
}

function ensurePartContentType(contentTypes: ContentTypes, partPath: string, type: string | undefined) {
  if (!type) return;
  contentTypes.overrides.set(normalizePath(partPath), type);
}

function ensureDefaultContentType(contentTypes: ContentTypes, extension: string, type: string) {
  const key = extension.replace(/^\./, '').toLowerCase();
  if (!key || contentTypes.defaults.has(key)) return;
  contentTypes.defaults.set(key, type);
}

function serializeContentTypes(contentTypes: ContentTypes): string {
  const doc = createXmlDoc('Types', CT_NS);
  const root = doc.documentElement;
  for (const [extension, type] of contentTypes.defaults) {
    const element = doc.createElementNS(CT_NS, 'Default');
    element.setAttribute('Extension', extension);
    element.setAttribute('ContentType', type);
    root.appendChild(element);
  }
  for (const [part, type] of contentTypes.overrides) {
    const element = doc.createElementNS(CT_NS, 'Override');
    element.setAttribute('PartName', `/${normalizePath(part)}`);
    element.setAttribute('ContentType', type);
    root.appendChild(element);
  }
  return serializeXml(doc);
}

async function readPart(zip: JSZip, path: string): Promise<string | null> {
  const file = zip.file(path);
  return file ? file.async('string') : null;
}

async function findMainDocumentPath(zip: JSZip): Promise<string> {
  const relsText = await readPart(zip, '_rels/.rels');
  if (relsText) {
    try {
      const rels = parseXml(relsText, 'package relationships');
      for (const rel of childElements(rels.documentElement, 'Relationship')) {
        const type = rel.getAttribute('Type') ?? '';
        if (type === OFFICE_DOCUMENT_TYPE || type.endsWith('/officeDocument')) {
          const target = rel.getAttribute('Target');
          if (target) {
            const path = normalizePath(target);
            if (zip.file(path)) return path;
          }
        }
      }
    } catch {
      /* fall through to the conventional path */
    }
  }
  return 'word/document.xml';
}

function findRelatedPart(
  zip: JSZip,
  rels: XmlPart | null,
  baseDir: string,
  typeSuffix: string,
  fallback: string
): string | null {
  if (rels) {
    for (const rel of childElements(rels.root, 'Relationship')) {
      const type = rel.getAttribute('Type') ?? '';
      if (!type.endsWith(typeSuffix) || rel.getAttribute('TargetMode') === 'External') continue;
      const target = rel.getAttribute('Target');
      if (!target) continue;
      const path = resolveTarget(baseDir, target);
      if (zip.file(path)) return path;
    }
  }
  return zip.file(fallback) ? fallback : null;
}

async function loadXmlPart(zip: JSZip, path: string | null, label: string): Promise<XmlPart | null> {
  if (!path) return null;
  const text = await readPart(zip, path);
  if (!text) return null;
  const doc = parseXml(text, label);
  return { path, doc, root: doc.documentElement };
}

async function loadSource(input: DocxMergeInput): Promise<SourcePackage> {
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(input.bytes);
  } catch {
    throw new Error(`"${input.name}" is not a valid .docx file.`);
  }
  const mainPath = await findMainDocumentPath(zip);
  const mainText = await readPart(zip, mainPath);
  if (!mainText) throw new Error(`"${input.name}" is missing its main Word document.`);
  const doc = parseXml(mainText, 'main document');
  if (doc.documentElement.localName !== 'document') {
    throw new Error(`"${input.name}" is not a Word document.`);
  }
  if (doc.documentElement.namespaceURI && doc.documentElement.namespaceURI !== W_NS) {
    throw new Error(`"${input.name}" uses a strict Word format that this merger cannot edit. Save it as a regular .docx and try again.`);
  }
  const dir = dirname(mainPath);
  const relsPath = relsPathFor(mainPath);
  const relsText = await readPart(zip, relsPath);
  const rels = relsText
    ? (() => {
        const relDoc = parseXml(relsText, 'document relationships');
        return { path: relsPath, doc: relDoc, root: relDoc.documentElement };
      })()
    : null;
  const stylesPart = findRelatedPart(zip, rels, dir, '/styles', `${dir}/styles.xml`);
  const numberingPart = findRelatedPart(zip, rels, dir, '/numbering', `${dir}/numbering.xml`);
  const styles = await loadXmlPart(zip, stylesPart, 'styles');
  const numbering = await loadXmlPart(zip, numberingPart, 'numbering');
  const contentTypesText = await readPart(zip, '[Content_Types].xml');
  const contentTypes = contentTypesText
    ? readContentTypes(parseXml(contentTypesText, 'content types'))
    : { defaults: new Map(), overrides: new Map() };
  const body = childElements(doc.documentElement, 'body')[0];
  if (!body) throw new Error(`"${input.name}" has no document body.`);
  return {
    name: input.name,
    zip,
    mainPath,
    dir,
    doc,
    body,
    sectPr: childElements(body, 'sectPr')[0] ?? null,
    styles,
    numbering,
    rels,
    contentTypes
  };
}

function styleIdOf(style: Element): string | null {
  return wAttr(style, 'styleId');
}

function nextRelCounter(rels: XmlPart | null): number {
  if (!rels) return 0;
  let max = 0;
  for (const rel of childElements(rels.root, 'Relationship')) {
    const match = /^rId(\d+)$/.exec(rel.getAttribute('Id') ?? '');
    if (match) max = Math.max(max, Number(match[1]));
  }
  return max;
}

function registerMasterBookmarks(nodes: Element[], ctx: OutputContext) {
  for (const node of nodes) {
    for (const bookmark of hasLocalName(node, new Set(['bookmarkStart']))) {
      const name = wAttr(bookmark, 'name');
      if (name) ctx.bookmarkNames.add(name);
      const id = Number(wAttr(bookmark, 'id'));
      if (Number.isFinite(id)) ctx.nextBookmarkId = Math.max(ctx.nextBookmarkId, id + 1);
    }
  }
}

function registerMasterDrawingIds(nodes: Element[], ctx: OutputContext) {
  for (const node of nodes) {
    for (const element of allElements(node)) {
      if (element.localName !== 'docPr' && element.localName !== 'cNvPr') continue;
      const id = Number(element.getAttribute('id'));
      if (Number.isFinite(id)) ctx.nextDrawingId = Math.max(ctx.nextDrawingId, id + 1);
    }
  }
}

function stripUnsupportedReferences(nodes: Element[]) {
  for (const node of nodes) {
    for (const element of hasLocalName(node, REMOVED_REFERENCE_TAGS)) {
      element.remove();
    }
    for (const run of hasLocalName(node, new Set(['r']))) {
      const meaningful = childElements(run).some(
        (child) =>
          !['rPr', 'lastRenderedPageBreak', 'footnoteReference', 'endnoteReference', 'commentReference', 'annotationRef'].includes(
            child.localName
          )
      );
      if (!meaningful) run.remove();
    }
  }
}

function defaultSectPr(doc: Document): Element {
  const section = doc.createElementNS(W_NS, 'w:sectPr');
  const size = doc.createElementNS(W_NS, 'w:pgSz');
  setWAttr(size, 'w', '11906');
  setWAttr(size, 'h', '16838');
  const margins = doc.createElementNS(W_NS, 'w:pgMar');
  setWAttr(margins, 'top', '1440');
  setWAttr(margins, 'right', '1440');
  setWAttr(margins, 'bottom', '1440');
  setWAttr(margins, 'left', '1440');
  setWAttr(margins, 'header', '708');
  setWAttr(margins, 'footer', '708');
  setWAttr(margins, 'gutter', '0');
  section.append(size, margins);
  return section;
}

function setNextPage(section: Element) {
  const types = childElements(section, 'type');
  const type = types[0] ?? section.ownerDocument.createElementNS(W_NS, 'w:type');
  setWAttr(type, 'val', 'nextPage');
  if (!types.length) {
    const before =
      childElements(section).find(
        (child) =>
          !['headerReference', 'footerReference', 'footnotePr', 'endnotePr', 'type'].includes(child.localName)
      ) ?? null;
    section.insertBefore(type, before);
  }
  for (const extra of types.slice(1)) extra.remove();
}

function cloneSection(ctx: OutputContext, source: Element | null): Element {
  return source ? (ctx.doc.importNode(source, true) as Element) : defaultSectPr(ctx.doc);
}

function makeSectionBreak(ctx: OutputContext, source: Element | null): Element {
  const paragraph = ctx.doc.createElementNS(W_NS, 'w:p');
  const properties = ctx.doc.createElementNS(W_NS, 'w:pPr');
  const section = cloneSection(ctx, source);
  setNextPage(section);
  properties.appendChild(section);
  paragraph.appendChild(properties);
  return paragraph;
}

function uniqueBookmarkName(original: string, used: Set<string>): string {
  let base = (original || 'bookmark').replace(/[^A-Za-z0-9_]/g, '_').slice(0, 32) || 'bookmark';
  if (base[0] >= '0' && base[0] <= '9') base = `_${base}`;
  let candidate = base;
  let counter = 1;
  while (used.has(candidate)) {
    candidate = `${base.slice(0, 34 - String(counter).length)}_${counter}`;
    counter += 1;
  }
  return candidate;
}

function remapBookmarks(nodes: Element[], ctx: OutputContext) {
  const starts: Element[] = [];
  for (const node of nodes) {
    starts.push(...hasLocalName(node, new Set(['bookmarkStart'])));
  }
  if (!starts.length) return;

  const nameMap = new Map<string, string>();
  const idMap = new Map<string, string>();
  for (const start of starts) {
    const oldName = wAttr(start, 'name');
    if (oldName) {
      const nextName = ctx.bookmarkNames.has(oldName)
        ? uniqueBookmarkName(oldName, ctx.bookmarkNames)
        : oldName;
      nameMap.set(oldName, nextName);
      ctx.bookmarkNames.add(nextName);
      setWAttr(start, 'name', nextName);
    }
    const oldId = wAttr(start, 'id');
    if (oldId) {
      const nextId = String(ctx.nextBookmarkId++);
      idMap.set(oldId, nextId);
      setWAttr(start, 'id', nextId);
    }
  }

  for (const node of nodes) {
    for (const hyperlink of hasLocalName(node, new Set(['hyperlink']))) {
      const anchor = wAttr(hyperlink, 'anchor');
      if (anchor && nameMap.has(anchor)) setWAttr(hyperlink, 'anchor', nameMap.get(anchor)!);
    }
    for (const end of hasLocalName(node, new Set(['bookmarkEnd']))) {
      const oldId = wAttr(end, 'id');
      if (oldId && idMap.has(oldId)) setWAttr(end, 'id', idMap.get(oldId)!);
    }
  }
}

function remapDrawingIds(nodes: Element[], ctx: OutputContext) {
  for (const node of nodes) {
    for (const element of allElements(node)) {
      if (element.localName !== 'docPr' && element.localName !== 'cNvPr') continue;
      if (!element.hasAttribute('id')) continue;
      element.setAttribute('id', String(ctx.nextDrawingId++));
    }
  }
}

function uniqueStyleId(used: Set<string>, requested: string): string {
  const base = requested.replace(/[^A-Za-z0-9_]/g, '_').slice(0, 56) || 'Style';
  let candidate = base;
  let counter = 2;
  while (used.has(candidate)) {
    candidate = `${base}_${counter}`;
    counter += 1;
  }
  return candidate;
}

function collectStyleMap(
  src: SourcePackage,
  ctx: OutputContext,
  index: number
): { map: Map<string, string>; clones: Element[] } {
  const map = new Map<string, string>();
  const clones: Element[] = [];
  if (!src.styles) return { map, clones };
  if (index === 0) {
    for (const style of childElements(src.styles.root, 'style')) {
      const id = styleIdOf(style);
      if (!id) continue;
      map.set(id, id);
      ctx.styleIds.add(id);
    }
    return { map, clones };
  }

  for (const style of childElements(src.styles.root, 'style')) {
    const id = styleIdOf(style);
    if (!id) continue;
    const nextId = ctx.styleIds.has(id) ? uniqueStyleId(ctx.styleIds, `W${index + 1}_${id}`) : id;
    map.set(id, nextId);
    ctx.styleIds.add(nextId);
    const clone = ctx.doc.importNode(style, true) as Element;
    clone.removeAttributeNS(W_NS, 'default');
    clone.removeAttribute('w:default');
    setWAttr(clone, 'styleId', nextId);
    clones.push(clone);
  }

  if (clones.length) {
    const part = ensureStylesPart(ctx);
    for (const clone of clones) part.root.appendChild(clone);
    ctx.changedStyles = true;
  }
  return { map, clones };
}

function rewriteStyleReferences(root: Element, styleMap: Map<string, string>, numberMap: Map<string, string>) {
  if (styleMap.size) {
    for (const element of allElements(root)) {
      if (STYLE_REFERENCE_TAGS.has(element.localName) || STYLE_LINK_TAGS.has(element.localName)) {
        const value = wAttr(element, 'val');
        if (value && styleMap.has(value)) setWAttr(element, 'val', styleMap.get(value)!);
      }
    }
  }
  if (numberMap.size) {
    for (const element of allElements(root)) {
      if (element.localName !== 'numId') continue;
      const value = wAttr(element, 'val');
      if (value && value !== '0' && numberMap.has(value)) setWAttr(element, 'val', numberMap.get(value)!);
    }
  }
}

function collectNumberingMap(
  src: SourcePackage,
  ctx: OutputContext,
  index: number,
  styleMap: Map<string, string>
): Map<string, string> {
  const map = new Map<string, string>();
  if (!src.numbering) return map;
  const sourceRoot = src.numbering.root;
  const abstractIds = new Map<string, string>();
  const abstractClones: Element[] = [];
  const numberClones: Element[] = [];

  if (index === 0) {
    for (const abstract of childElements(sourceRoot, 'abstractNum')) {
      const id = wAttr(abstract, 'abstractNumId');
      if (id) ctx.nextAbstractId = Math.max(ctx.nextAbstractId, Number(id) + 1 || 0);
    }
    for (const num of childElements(sourceRoot, 'num')) {
      const id = wAttr(num, 'numId');
      if (!id) continue;
      map.set(id, id);
      ctx.nextNumId = Math.max(ctx.nextNumId, Number(id) + 1 || 0);
    }
    return map;
  }

  for (const abstract of childElements(sourceRoot, 'abstractNum')) {
    const oldId = wAttr(abstract, 'abstractNumId');
    if (!oldId) continue;
    const nextId = String(ctx.nextAbstractId++);
    abstractIds.set(oldId, nextId);
    const clone = ctx.doc.importNode(abstract, true) as Element;
    setWAttr(clone, 'abstractNumId', nextId);
    rewriteStyleReferences(clone, styleMap, new Map());
    abstractClones.push(clone);
  }

  for (const num of childElements(sourceRoot, 'num')) {
    const oldId = wAttr(num, 'numId');
    if (!oldId) continue;
    const nextId = String(ctx.nextNumId++);
    map.set(oldId, nextId);
    const clone = ctx.doc.importNode(num, true) as Element;
    setWAttr(clone, 'numId', nextId);
    const abstractRef = childElements(clone, 'abstractNumId')[0] ?? null;
    if (abstractRef) {
      const oldAbstract = wAttr(abstractRef, 'val');
      if (oldAbstract && abstractIds.has(oldAbstract)) setWAttr(abstractRef, 'val', abstractIds.get(oldAbstract)!);
    }
    numberClones.push(clone);
  }

  if (abstractClones.length || numberClones.length) {
    const part = ensureNumberingPart(ctx);
    const cleanup = childElements(part.root, 'numIdMacAtCleanup')[0] ?? null;
    const firstNumber = childElements(part.root, 'num')[0] ?? cleanup;
    for (const clone of abstractClones) part.root.insertBefore(clone, firstNumber);
    for (const clone of numberClones) part.root.insertBefore(clone, cleanup);
    ctx.changedNumbering = true;
  }
  return map;
}

function ensureRelsPart(ctx: OutputContext): XmlPart {
  if (ctx.rels) return ctx.rels;
  const path = relsPathFor(ctx.master.mainPath);
  const doc = createXmlDoc('Relationships', PKG_REL_NS);
  ctx.zip.file(path, serializeXml(doc));
  ensureDefaultContentType(ctx.contentTypes, 'rels', RELS_CONTENT_TYPE);
  const part: XmlPart = { path, doc, root: doc.documentElement };
  ctx.rels = part;
  ctx.changedRels = true;
  return part;
}

function findRelationshipByType(ctx: OutputContext, typeSuffix: string): Element | null {
  if (!ctx.rels) return null;
  for (const rel of childElements(ctx.rels.root, 'Relationship')) {
    if ((rel.getAttribute('Type') ?? '').endsWith(typeSuffix)) return rel;
  }
  return null;
}

function newRelationshipId(ctx: OutputContext): string {
  const rels = ensureRelsPart(ctx);
  let candidate: string;
  do {
    ctx.relCounter += 1;
    candidate = `rId${ctx.relCounter}`;
  } while (childElements(rels.root, 'Relationship').some((rel) => rel.getAttribute('Id') === candidate));
  return candidate;
}

function addRelationship(ctx: OutputContext, type: string, target: string, external: boolean): string {
  const rels = ensureRelsPart(ctx);
  const id = newRelationshipId(ctx);
  const element = rels.doc.createElementNS(PKG_REL_NS, 'Relationship');
  element.setAttribute('Id', id);
  element.setAttribute('Type', type);
  element.setAttribute('Target', target);
  if (external) element.setAttribute('TargetMode', 'External');
  rels.root.appendChild(element);
  ctx.changedRels = true;
  return id;
}

function ensureDocumentRelationship(ctx: OutputContext, type: string, typeSuffix: string, targetPath: string): string {
  const existing = findRelationshipByType(ctx, typeSuffix);
  const target = encodeTarget(relativePath(ctx.master.dir, targetPath));
  if (existing) {
    if (existing.getAttribute('Target') !== target) {
      existing.setAttribute('Target', target);
      ctx.changedRels = true;
    }
    const id = existing.getAttribute('Id');
    if (id) return id;
  }
  return addRelationship(ctx, type, target, false);
}

function ensureBlankHeader(ctx: OutputContext): string {
  if (ctx.blankHeaderRelId) return ctx.blankHeaderRelId;
  const path = nextNumberedPartPath(ctx.zip, ctx.master.dir, 'header');
  ctx.zip.file(
    path,
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n<w:hdr xmlns:w="${W_NS}"><w:p/></w:hdr>`
  );
  ensurePartContentType(ctx.contentTypes, path, HEADER_CONTENT_TYPE);
  const target = encodeTarget(relativePath(ctx.master.dir, path));
  ctx.blankHeaderRelId = addRelationship(ctx, HEADER_TYPE, target, false);
  return ctx.blankHeaderRelId;
}

function ensureBlankFooter(ctx: OutputContext): string {
  if (ctx.blankFooterRelId) return ctx.blankFooterRelId;
  const path = nextNumberedPartPath(ctx.zip, ctx.master.dir, 'footer');
  ctx.zip.file(
    path,
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n<w:ftr xmlns:w="${W_NS}"><w:p/></w:ftr>`
  );
  ensurePartContentType(ctx.contentTypes, path, FOOTER_CONTENT_TYPE);
  const target = encodeTarget(relativePath(ctx.master.dir, path));
  ctx.blankFooterRelId = addRelationship(ctx, FOOTER_TYPE, target, false);
  return ctx.blankFooterRelId;
}

function firstSectionOf(nodes: Element[], fallback: Element | null): Element | null {
  for (const node of nodes) {
    for (const element of allElements(node)) {
      if (element.localName === 'sectPr') return element;
    }
  }
  return fallback;
}

function removeBrokenHeaderFooterReferences(section: Element | null) {
  if (!section) return;
  for (const element of childElements(section)) {
    if (element.localName !== 'headerReference' && element.localName !== 'footerReference') continue;
    const id = element.getAttributeNS(R_NS, 'id') ?? element.getAttribute('r:id');
    if (!id) element.remove();
  }
}

function insertHeaderFooterReference(section: Element, localName: 'headerReference' | 'footerReference', type: string, id: string) {
  const reference = section.ownerDocument.createElementNS(W_NS, `w:${localName}`);
  setWAttr(reference, 'type', type);
  reference.setAttributeNS(R_NS, 'r:id', id);
  if (localName === 'headerReference') {
    const before = childElements(section).find((child) => child.localName !== 'headerReference') ?? null;
    section.insertBefore(reference, before);
  } else {
    const before =
      childElements(section).find(
        (child) => child.localName !== 'headerReference' && child.localName !== 'footerReference'
      ) ?? null;
    section.insertBefore(reference, before);
  }
}

/**
 * A section with no header/footer reference inherits the previous section's
 * header or footer in Word. At a document boundary that would leak the
 * previous document's branding, so fill every missing type with a blank part.
 */
function isolateFirstSectionHeaders(section: Element | null, ctx: OutputContext) {
  if (!section) return;
  removeBrokenHeaderFooterReferences(section);
  const headerTypes = new Set(
    childElements(section, 'headerReference').map((element) => wAttr(element, 'type') ?? 'default')
  );
  const footerTypes = new Set(
    childElements(section, 'footerReference').map((element) => wAttr(element, 'type') ?? 'default')
  );
  for (const type of ['default', 'first', 'even']) {
    if (!headerTypes.has(type)) insertHeaderFooterReference(section, 'headerReference', type, ensureBlankHeader(ctx));
    if (!footerTypes.has(type)) insertHeaderFooterReference(section, 'footerReference', type, ensureBlankFooter(ctx));
  }
}

function ensureStylesPart(ctx: OutputContext): XmlPart {
  if (ctx.styles) return ctx.styles;
  const path = `${ctx.master.dir}/styles.xml`;
  const doc = createWordDoc('styles');
  ctx.zip.file(path, serializeXml(doc));
  ensurePartContentType(ctx.contentTypes, path, STYLES_CONTENT_TYPE);
  ensureDocumentRelationship(ctx, STYLES_TYPE, '/styles', path);
  const part: XmlPart = { path, doc, root: doc.documentElement };
  ctx.styles = part;
  ctx.changedStyles = true;
  return part;
}

function ensureNumberingPart(ctx: OutputContext): XmlPart {
  if (ctx.numbering) return ctx.numbering;
  const path = `${ctx.master.dir}/numbering.xml`;
  const doc = createWordDoc('numbering');
  ctx.zip.file(path, serializeXml(doc));
  ensurePartContentType(ctx.contentTypes, path, NUMBERING_CONTENT_TYPE);
  ensureDocumentRelationship(ctx, NUMBERING_TYPE, '/numbering', path);
  const part: XmlPart = { path, doc, root: doc.documentElement };
  ctx.numbering = part;
  ctx.changedNumbering = true;
  return part;
}

function copyContextFor(
  src: SourcePackage,
  ctx: OutputContext,
  index: number,
  styleMap: Map<string, string>,
  numberMap: Map<string, string>
): CopyContext {
  return {
    source: src,
    output: ctx,
    tag: `w${index + 1}`,
    copied: new Map(),
    styleMap,
    numberMap
  };
}

async function copySourcePart(copy: CopyContext, sourcePath: string): Promise<string | null> {
  const normalized = normalizePath(sourcePath);
  const existing = copy.copied.get(normalized);
  if (existing) return existing;
  const file = copy.source.zip.file(normalized);
  if (!file) return null;
  const kind = basename(normalized).toLowerCase().startsWith('header')
    ? 'header'
    : basename(normalized).toLowerCase().startsWith('footer')
      ? 'footer'
      : null;
  const destination =
    isHeaderFooterPart(normalized) && kind
      ? nextNumberedPartPath(copy.output.zip, copy.output.master.dir, kind)
      : uniquePartPath(copy.output.zip, normalized, copy.tag);
  copy.copied.set(normalized, destination);
  const data = await file.async('uint8array');
  if (isHeaderFooterPart(normalized) && (copy.styleMap.size || copy.numberMap.size)) {
    const doc = parseXml(new TextDecoder().decode(data), 'header or footer');
    rewriteStyleReferences(doc.documentElement, copy.styleMap, copy.numberMap);
    copy.output.zip.file(destination, serializeXml(doc));
  } else {
    copy.output.zip.file(destination, data);
  }
  ensurePartContentType(
    copy.output.contentTypes,
    destination,
    contentTypeFor(copy.source.contentTypes, normalized) ?? contentFallbackForPart(destination)
  );

  const sourceRelsPath = relsPathFor(normalized);
  const sourceRelsText = await readPart(copy.source.zip, sourceRelsPath);
  if (sourceRelsText) {
    const relsDoc = parseXml(sourceRelsText, 'part relationships');
    for (const rel of childElements(relsDoc.documentElement, 'Relationship')) {
      if (rel.getAttribute('TargetMode') === 'External') continue;
      const target = rel.getAttribute('Target');
      if (!target) continue;
      const childSource = resolveTarget(dirname(normalized), target);
      const childDestination = await copySourcePart(copy, childSource);
      if (childDestination) {
        rel.setAttribute('Target', encodeTarget(relativePath(dirname(destination), childDestination)));
      }
    }
    copy.output.zip.file(relsPathFor(destination), serializeXml(relsDoc));
    ensureDefaultContentType(copy.output.contentTypes, 'rels', RELS_CONTENT_TYPE);
  }
  return destination;
}

function collectRelationshipIds(nodes: Element[], section: Element | null): Set<string> {
  const ids = new Set<string>();
  const visit = (element: Element) => {
    for (let index = 0; index < element.attributes.length; index += 1) {
      const attribute = element.attributes[index];
      const isRelAttribute =
        attribute.namespaceURI === R_NS || attribute.localName.toLowerCase() === 'relid';
      if (isRelAttribute && attribute.value) ids.add(attribute.value);
    }
  };
  for (const node of nodes) for (const element of allElements(node)) visit(element);
  if (section) for (const element of allElements(section)) visit(element);
  return ids;
}

function rewriteRelationshipAttributes(nodes: Element[], section: Element | null, map: Map<string, string | null>) {
  const rewrite = (element: Element) => {
    const attributes: Attr[] = [];
    for (let index = 0; index < element.attributes.length; index += 1) attributes.push(element.attributes[index]);
    for (const attribute of attributes) {
      const isRelAttribute =
        attribute.namespaceURI === R_NS || attribute.localName.toLowerCase() === 'relid';
      if (!isRelAttribute) continue;
      const mapped = map.get(attribute.value);
      if (mapped === undefined) continue;
      if (mapped === null) {
        element.removeAttributeNode(attribute);
      } else if (attribute.namespaceURI) {
        element.setAttributeNS(attribute.namespaceURI, attribute.name, mapped);
      } else {
        element.setAttribute(attribute.name, mapped);
      }
    }
  };
  for (const node of nodes) for (const element of allElements(node)) rewrite(element);
  if (section) for (const element of allElements(section)) rewrite(element);

  for (const node of nodes) {
    for (const chunk of hasLocalName(node, new Set(['altChunk']))) {
      const hasId = Array.from(chunk.attributes).some(
        (attribute) => attribute.namespaceURI === R_NS && attribute.localName === 'id'
      );
      if (!hasId) chunk.remove();
    }
  }
}

function isStrippedRelationship(type: string): boolean {
  return STRIPPED_RELATIONSHIPS.some((suffix) => type.endsWith(suffix));
}

async function remapRelationships(
  nodes: Element[],
  section: Element | null,
  src: SourcePackage,
  ctx: OutputContext,
  index: number,
  styleMap: Map<string, string>,
  numberMap: Map<string, string>
) {
  const used = collectRelationshipIds(nodes, section);
  if (!used.size) return;
  const sourceRelationships = new Map<string, Element>();
  if (src.rels) {
    for (const rel of childElements(src.rels.root, 'Relationship')) {
      const id = rel.getAttribute('Id');
      if (id) sourceRelationships.set(id, rel);
    }
  }
  const map = new Map<string, string | null>();
  const copy = copyContextFor(src, ctx, index, styleMap, numberMap);
  for (const id of used) {
    const rel = sourceRelationships.get(id);
    if (!rel) {
      map.set(id, null);
      continue;
    }
    const type = rel.getAttribute('Type') ?? '';
    if (isStrippedRelationship(type)) {
      map.set(id, null);
      continue;
    }
    const target = rel.getAttribute('Target') ?? '';
    if (rel.getAttribute('TargetMode') === 'External') {
      map.set(id, addRelationship(ctx, type, target, true));
      continue;
    }
    if (!target) {
      map.set(id, null);
      continue;
    }
    const sourcePath = resolveTarget(src.dir, target);
    const destination = await copySourcePart(copy, sourcePath);
    if (!destination) {
      map.set(id, null);
      continue;
    }
    const newTarget = encodeTarget(relativePath(ctx.master.dir, destination));
    map.set(id, addRelationship(ctx, type, newTarget, false));
  }
  rewriteRelationshipAttributes(nodes, section, map);
}

async function prepareLaterSource(
  nodes: Element[],
  section: Element | null,
  src: SourcePackage,
  ctx: OutputContext,
  index: number
) {
  const firstSection = firstSectionOf(nodes, section);
  stripUnsupportedReferences(nodes);
  const styleResult = collectStyleMap(src, ctx, index);
  const numberMap = collectNumberingMap(src, ctx, index, styleResult.map);
  for (const clone of styleResult.clones) rewriteStyleReferences(clone, styleResult.map, numberMap);
  for (const node of nodes) rewriteStyleReferences(node, styleResult.map, numberMap);
  if (section) rewriteStyleReferences(section, styleResult.map, numberMap);
  remapBookmarks(nodes, ctx);
  remapDrawingIds(nodes, ctx);
  await remapRelationships(nodes, section, src, ctx, index, styleResult.map, numberMap);
  isolateFirstSectionHeaders(firstSection, ctx);
}

function ensureOutputRelationships(ctx: OutputContext) {
  if (ctx.styles) {
    ensurePartContentType(ctx.contentTypes, ctx.styles.path, STYLES_CONTENT_TYPE);
    ensureDocumentRelationship(ctx, STYLES_TYPE, '/styles', ctx.styles.path);
  }
  if (ctx.numbering) {
    ensurePartContentType(ctx.contentTypes, ctx.numbering.path, NUMBERING_CONTENT_TYPE);
    ensureDocumentRelationship(ctx, NUMBERING_TYPE, '/numbering', ctx.numbering.path);
  }
}

export async function mergeDocxFiles(
  inputs: DocxMergeInput[],
  options: DocxMergeOptions = {},
  onProgress: DocxMergeProgress = () => undefined
): Promise<Uint8Array> {
  if (!inputs.length) throw new Error('Add at least one Word document.');
  if (inputs.length === 1) return new Uint8Array(inputs[0].bytes);

  onProgress(2, 'Opening the Word documents…');
  const sources: SourcePackage[] = [];
  for (let index = 0; index < inputs.length; index += 1) {
    abortIfNeeded(options);
    const source = await loadSource(inputs[index]);
    sources.push(source);
    onProgress(4 + (10 * (index + 1)) / inputs.length, `Reading ${inputs[index].name}…`);
    await yieldToUi();
  }

  const master = sources[0];
  const ctx: OutputContext = {
    master,
    zip: master.zip,
    doc: master.doc,
    body: master.body,
    styles: master.styles,
    numbering: master.numbering,
    rels: master.rels,
    contentTypes: master.contentTypes,
    styleIds: new Set(),
    bookmarkNames: new Set(),
    nextBookmarkId: 1,
    nextDrawingId: 1,
    nextAbstractId: 1,
    nextNumId: 1,
    relCounter: nextRelCounter(master.rels),
    blankHeaderRelId: null,
    blankFooterRelId: null,
    changedStyles: false,
    changedNumbering: false,
    changedDocument: false,
    changedRels: false
  };

  const masterSectPr = master.sectPr;
  const masterContent = childElements(master.body).filter((element) => element.localName !== 'sectPr');
  stripUnsupportedReferences(masterContent);
  registerMasterBookmarks(masterContent, ctx);
  registerMasterDrawingIds(masterContent, ctx);
  for (const style of master.styles ? childElements(master.styles.root, 'style') : []) {
    const id = styleIdOf(style);
    if (id) ctx.styleIds.add(id);
  }
  if (master.numbering) {
    for (const abstract of childElements(master.numbering.root, 'abstractNum')) {
      const id = Number(wAttr(abstract, 'abstractNumId'));
      if (Number.isFinite(id)) ctx.nextAbstractId = Math.max(ctx.nextAbstractId, id + 1);
    }
    for (const num of childElements(master.numbering.root, 'num')) {
      const id = Number(wAttr(num, 'numId'));
      if (Number.isFinite(id)) ctx.nextNumId = Math.max(ctx.nextNumId, id + 1);
    }
  }

  for (const child of Array.from(master.body.childNodes)) master.body.removeChild(child);

  let finalSection: Element | null = null;
  for (let index = 0; index < sources.length; index += 1) {
    abortIfNeeded(options);
    const src = sources[index];
    const isMaster = index === 0;
    const content = isMaster
      ? masterContent
      : childElements(src.body)
          .filter((element) => element.localName !== 'sectPr')
          .map((element) => master.doc.importNode(element, true) as Element);
    const sourceSection = isMaster ? masterSectPr : src.sectPr;
    if (!isMaster) {
      await prepareLaterSource(content, sourceSection, src, ctx, index);
    }
    for (const element of content) master.body.appendChild(element);
    if (index < sources.length - 1) {
      master.body.appendChild(makeSectionBreak(ctx, sourceSection));
    } else {
      finalSection = cloneSection(ctx, sourceSection);
      for (const type of childElements(finalSection, 'type')) type.remove();
    }
    onProgress(
      15 + (70 * (index + 1)) / sources.length,
      `Placing ${src.name}…`
    );
    await yieldToUi();
  }

  abortIfNeeded(options);
  if (!finalSection) finalSection = defaultSectPr(master.doc);
  if (!childElements(master.body).some((element) => element.localName !== 'sectPr')) {
    master.body.appendChild(master.doc.createElementNS(W_NS, 'w:p'));
  }
  master.body.appendChild(finalSection);
  ensureOutputRelationships(ctx);

  ctx.changedDocument = true;
  ctx.zip.file(master.mainPath, serializeXml(master.doc));
  if (ctx.styles && ctx.changedStyles) ctx.zip.file(ctx.styles.path, serializeXml(ctx.styles.doc));
  if (ctx.numbering && ctx.changedNumbering) ctx.zip.file(ctx.numbering.path, serializeXml(ctx.numbering.doc));
  if (ctx.rels && ctx.changedRels) ctx.zip.file(ctx.rels.path, serializeXml(ctx.rels.doc));
  ctx.zip.file('[Content_Types].xml', serializeContentTypes(ctx.contentTypes));

  onProgress(88, 'Packing the merged document…');
  abortIfNeeded(options);
  const bytes = await ctx.zip.generateAsync(
    {
      type: 'uint8array',
      compression: 'DEFLATE',
      compressionOptions: { level: 6 }
    },
    (meta) => onProgress(88 + meta.percent * 0.11, 'Packing the merged document…')
  );
  onProgress(100, 'Merged.');
  return bytes;
}
