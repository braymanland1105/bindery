import {
  PDFArray,
  PDFBool,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFNumber,
  PDFRawStream,
  PDFRef,
  decodePDFRawStream,
  type PDFObject
} from 'pdf-lib';

const originalUpdateInfoDict = (PDFDocument.prototype as unknown as { updateInfoDict: () => void })
  .updateInfoDict;

export type ImageCompressionOptions = {
  maxDimension?: number;
  quality?: number;
  minPixels?: number;
  onProgress?: (fraction: number) => void;
  shouldAbort?: () => boolean;
};

export type ImageCompressionStats = {
  imagesSeen: number;
  imagesCompressed: number;
  bytesBefore: number;
  bytesAfter: number;
};

export function stripMetadata(pdfDoc: PDFDocument): void {
  try {
    const infoRef = (pdfDoc.context as unknown as { trailerInfo?: { Info?: PDFRef } }).trailerInfo
      ?.Info;
    if (infoRef) {
      const info = pdfDoc.context.lookup(infoRef);
      if (info instanceof PDFDict) {
        for (const key of Array.from(info.keys())) info.delete(key);
      }
    }
    pdfDoc.catalog.delete(PDFName.of('Metadata'));
    pdfDoc.catalog.delete(PDFName.of('PieceInfo'));
    const trailer = (pdfDoc.context as unknown as { trailerInfo?: { Info?: PDFRef } }).trailerInfo;
    if (trailer?.Info) delete trailer.Info;
  } catch {
    /* metadata is best-effort */
  }
}

export async function savePdfWithoutMetadata(
  pdfDoc: PDFDocument,
  options: { useObjectStreams?: boolean; addDefaultPage?: boolean } = {}
): Promise<Uint8Array> {
  stripMetadata(pdfDoc);
  const proto = PDFDocument.prototype as unknown as { updateInfoDict: () => void };
  proto.updateInfoDict = () => undefined;
  try {
    return await pdfDoc.save({
      useObjectStreams: options.useObjectStreams ?? true,
      addDefaultPage: options.addDefaultPage ?? false
    });
  } finally {
    proto.updateInfoDict = originalUpdateInfoDict;
  }
}

function numberValue(obj: PDFObject | undefined): number | null {
  if (obj instanceof PDFNumber) return obj.asNumber();
  return null;
}

function nameValue(obj: PDFObject | undefined): string | null {
  if (obj instanceof PDFName) return obj.decodeText();
  return null;
}

function colorComponents(pdfDoc: PDFDocument, stream: PDFRawStream): number | null {
  const dict = stream.dict;
  const colorSpace = pdfDoc.context.lookup(dict.get(PDFName.of('ColorSpace')));
  if (colorSpace instanceof PDFName) {
    const name = colorSpace.decodeText();
    if (name === 'DeviceRGB' || name === 'RGB') return 3;
    if (name === 'DeviceGray' || name === 'G') return 1;
    if (name === 'DeviceCMYK' || name === 'CMYK') return 4;
    return null;
  }
  if (colorSpace instanceof PDFArray) {
    const family = nameValue(colorSpace.get(0));
    if (family === 'ICCBased') {
      const profile = pdfDoc.context.lookup(colorSpace.get(1));
      if (profile instanceof PDFRawStream) {
        return numberValue(profile.dict.get(PDFName.of('N')));
      }
      return null;
    }
    return null;
  }
  return null;
}

function rawPixelsToCanvas(
  bytes: Uint8Array,
  width: number,
  height: number,
  components: number
): HTMLCanvasElement | null {
  const expected = width * height * components;
  if (bytes.length < expected) return null;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) return null;
  const imageData = context.createImageData(width, height);
  const out = imageData.data;
  for (let pixel = 0; pixel < width * height; pixel += 1) {
    const source = pixel * components;
    const target = pixel * 4;
    if (components === 3) {
      out[target] = bytes[source];
      out[target + 1] = bytes[source + 1];
      out[target + 2] = bytes[source + 2];
      out[target + 3] = 255;
    } else if (components === 1) {
      out[target] = out[target + 1] = out[target + 2] = bytes[source];
      out[target + 3] = 255;
    } else if (components === 4) {
      const c = bytes[source] / 255;
      const m = bytes[source + 1] / 255;
      const y = bytes[source + 2] / 255;
      const k = bytes[source + 3] / 255;
      out[target] = Math.round(255 * (1 - c) * (1 - k));
      out[target + 1] = Math.round(255 * (1 - m) * (1 - k));
      out[target + 2] = Math.round(255 * (1 - y) * (1 - k));
      out[target + 3] = 255;
    } else {
      return null;
    }
  }
  context.putImageData(imageData, 0, 0);
  return canvas;
}

async function canvasFromImageStream(
  pdfDoc: PDFDocument,
  stream: PDFRawStream
): Promise<HTMLCanvasElement | null> {
  const dict = stream.dict;
  const width = numberValue(pdfDoc.context.lookup(dict.get(PDFName.of('Width'))));
  const height = numberValue(pdfDoc.context.lookup(dict.get(PDFName.of('Height'))));
  if (!width || !height || width <= 0 || height <= 0) return null;

  const filterObj = pdfDoc.context.lookup(dict.get(PDFName.of('Filter')));
  const filters = filterObj instanceof PDFName
    ? [filterObj.decodeText()]
    : filterObj instanceof PDFArray
      ? filterObj.asArray().map((entry) => nameValue(pdfDoc.context.lookup(entry) ?? entry)).filter(Boolean) as string[]
      : [];
  const hasDct = filters.includes('DCTDecode');
  const hasJpx = filters.includes('JPXDecode');
  if (hasJpx) return null;

  const mask = dict.get(PDFName.of('SMask')) || dict.get(PDFName.of('Mask'));
  if (mask) return null;
  const imageMask = pdfDoc.context.lookup(dict.get(PDFName.of('ImageMask')));
  if (imageMask instanceof PDFBool && imageMask.asBoolean()) return null;

  if (hasDct) {
    try {
      const blob = new Blob([stream.contents as unknown as BlobPart], { type: 'image/jpeg' });
      const bitmap = await createImageBitmap(blob);
      const canvas = document.createElement('canvas');
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const context = canvas.getContext('2d');
      if (!context) {
        bitmap.close();
        return null;
      }
      context.drawImage(bitmap, 0, 0);
      bitmap.close();
      return canvas;
    } catch {
      return null;
    }
  }

  const bits = numberValue(pdfDoc.context.lookup(dict.get(PDFName.of('BitsPerComponent'))));
  if (bits !== 8) return null;
  const components = colorComponents(pdfDoc, stream);
  if (!components) return null;
  try {
    const decoded = decodePDFRawStream(stream).decode();
    return rawPixelsToCanvas(decoded, width, height, components);
  } catch {
    return null;
  }
}

async function encodeJpeg(
  canvas: HTMLCanvasElement,
  maxDimension: number,
  quality: number
): Promise<{ bytes: Uint8Array; width: number; height: number } | null> {
  const largest = Math.max(canvas.width, canvas.height);
  const scale = largest > maxDimension ? maxDimension / largest : 1;
  const targetWidth = Math.max(1, Math.round(canvas.width * scale));
  const targetHeight = Math.max(1, Math.round(canvas.height * scale));
  const out = document.createElement('canvas');
  out.width = targetWidth;
  out.height = targetHeight;
  const context = out.getContext('2d', { alpha: false });
  if (!context) return null;
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, targetWidth, targetHeight);
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = 'high';
  context.drawImage(canvas, 0, 0, targetWidth, targetHeight);
  const blob = await new Promise<Blob | null>((resolve) => out.toBlob(resolve, 'image/jpeg', quality));
  out.width = 0;
  out.height = 0;
  canvas.width = 0;
  canvas.height = 0;
  if (!blob) return null;
  return {
    bytes: new Uint8Array(await blob.arrayBuffer()),
    width: targetWidth,
    height: targetHeight
  };
}

function hashBytes(bytes: Uint8Array): string {
  let a = 0x811c9dc5;
  let b = 0x9e3779b9;
  for (let index = 0; index < bytes.length; index += 1) {
    const value = bytes[index];
    a = Math.imul(a ^ value, 0x01000193) >>> 0;
    b = Math.imul(b ^ (value + index), 0x85ebca6b) >>> 0;
  }
  return `${a.toString(16)}:${b.toString(16)}:${bytes.length}`;
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let index = 0; index < a.length; index += 1) {
    if (a[index] !== b[index]) return false;
  }
  return true;
}

function replaceAndDeleteRefs(pdfDoc: PDFDocument, replacements: Map<string, PDFRef>, duplicates: PDFRef[]) {
  if (!replacements.size) return;
  const seen = new WeakSet<object>();
  const visit = (object: PDFObject | undefined) => {
    if (!object) return;
    if (object instanceof PDFDict) {
      if (seen.has(object)) return;
      seen.add(object);
      for (const [key, value] of object.entries()) {
        if (value instanceof PDFRef) {
          const replacement = replacements.get(value.toString());
          if (replacement) object.set(key, replacement);
        } else {
          visit(value);
        }
      }
      return;
    }
    if (object instanceof PDFArray) {
      if (seen.has(object)) return;
      seen.add(object);
      for (let index = 0; index < object.size(); index += 1) {
        const value = object.get(index);
        if (value instanceof PDFRef) {
          const replacement = replacements.get(value.toString());
          if (replacement) object.set(index, replacement);
        } else {
          visit(value);
        }
      }
      return;
    }
    if (object instanceof PDFRawStream) {
      visit(object.dict);
    }
  };
  for (const [, object] of pdfDoc.context.enumerateIndirectObjects()) visit(object);
  for (const ref of duplicates) pdfDoc.context.delete(ref);
}

export async function compressPdfImages(
  pdfDoc: PDFDocument,
  options: ImageCompressionOptions = {}
): Promise<ImageCompressionStats> {
  const maxDimension = options.maxDimension ?? 1800;
  const quality = options.quality ?? 0.82;
  const minPixels = options.minPixels ?? 160_000;
  const stats: ImageCompressionStats = {
    imagesSeen: 0,
    imagesCompressed: 0,
    bytesBefore: 0,
    bytesAfter: 0
  };

  const objects = pdfDoc.context.enumerateIndirectObjects();
  const imageEntries: Array<[PDFRef, PDFRawStream]> = [];
  for (const [ref, object] of objects) {
    if (!(object instanceof PDFRawStream)) continue;
    const subtype = object.dict.get(PDFName.of('Subtype'));
    if (!(subtype instanceof PDFName) || subtype.decodeText() !== 'Image') continue;
    imageEntries.push([ref, object]);
  }

  type Entry = { ref: PDFRef; stream: PDFRawStream; signature: string };
  const groups = new Map<string, Entry[]>();
  for (const [ref, stream] of imageEntries) {
    const dict = stream.dict;
    const width = numberValue(pdfDoc.context.lookup(dict.get(PDFName.of('Width')))) ?? 0;
    const height = numberValue(pdfDoc.context.lookup(dict.get(PDFName.of('Height')))) ?? 0;
    const mask = dict.get(PDFName.of('SMask')) || dict.get(PDFName.of('Mask'));
    const imageMask = pdfDoc.context.lookup(dict.get(PDFName.of('ImageMask')));
    const isMask = imageMask instanceof PDFBool && imageMask.asBoolean();
    if (!width || !height || mask || isMask) {
      stats.imagesSeen += 1;
      stats.bytesBefore += stream.contents.length;
      stats.bytesAfter += stream.contents.length;
      continue;
    }
    const filter = dict.get(PDFName.of('Filter'));
    const filterName = filter instanceof PDFName ? filter.decodeText() : filter instanceof PDFArray ? 'array' : '';
    const components = colorComponents(pdfDoc, stream) ?? 0;
    const signature = `${width}x${height}:${components}:${filterName}:${hashBytes(stream.contents)}`;
    const list = groups.get(signature) ?? [];
    list.push({ ref, stream, signature });
    groups.set(signature, list);
  }

  const replacements = new Map<string, PDFRef>();
  const duplicates: PDFRef[] = [];
  const entries = Array.from(groups.values());
  let processed = 0;

  for (const group of entries) {
    if (options.shouldAbort?.()) break;
    const canonical = group[0];
    stats.imagesSeen += group.length;
    for (const entry of group) stats.bytesBefore += entry.stream.contents.length;
    const width = numberValue(pdfDoc.context.lookup(canonical.stream.dict.get(PDFName.of('Width')))) ?? 0;
    const height = numberValue(pdfDoc.context.lookup(canonical.stream.dict.get(PDFName.of('Height')))) ?? 0;
    let finalBytes = canonical.stream.contents.length;

    if (width * height >= minPixels) {
      const canvas = await canvasFromImageStream(pdfDoc, canonical.stream);
      if (canvas) {
        const jpeg = await encodeJpeg(canvas, maxDimension, quality);
        if (jpeg && jpeg.bytes.length < canonical.stream.contents.length * 0.97) {
          const replacement = pdfDoc.context.stream(jpeg.bytes, {
            Type: 'XObject',
            Subtype: 'Image',
            Width: jpeg.width,
            Height: jpeg.height,
            ColorSpace: 'DeviceRGB',
            BitsPerComponent: 8,
            Filter: 'DCTDecode'
          });
          pdfDoc.context.assign(canonical.ref, replacement);
          finalBytes = jpeg.bytes.length;
          stats.imagesCompressed += 1;
        }
      }
    }

    for (let index = 1; index < group.length; index += 1) {
      const duplicate = group[index];
      if (!sameBytes(canonical.stream.contents, duplicate.stream.contents)) continue;
      replacements.set(duplicate.ref.toString(), canonical.ref);
      duplicates.push(duplicate.ref);
    }
    stats.bytesAfter += finalBytes + (group.length - 1) * (finalBytes === canonical.stream.contents.length ? 0 : 0);
    processed += 1;
    options.onProgress?.(processed / Math.max(1, entries.length));
    if (processed % 2 === 0) await new Promise((resolve) => requestAnimationFrame(() => resolve(null)));
  }

  replaceAndDeleteRefs(pdfDoc, replacements, duplicates);
  return stats;
}

export async function loadPdfLib(bytes: Uint8Array): Promise<PDFDocument> {
  return PDFDocument.load(bytes, { updateMetadata: false });
}

export function countPages(pdfDoc: PDFDocument): number {
  return pdfDoc.getPageCount();
}
