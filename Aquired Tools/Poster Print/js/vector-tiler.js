/* vector-tiler.js — classic-script build, no modules, no server. */
(function (global) {
  "use strict";
  global.PosterKit = global.PosterKit || {};
  const {
    PDFDocument,
    PDFName,
    PDFNumber,
    StandardFonts,
    LineCapStyle,
    cmyk,
    clip,
    endPath,
    popGraphicsState,
    pushGraphicsState,
    rectangle,
  } = global.PDFLib;
  const { makeTileMarks, PT_PER_MM } = global.PosterKit;

/**
 * Vector tiling for PDF sources.
 *
 * Ported from the live static chunk 81423.12e287321bcb87cb.js, which is the
 * dynamically imported `buildVectorTiles` function referenced by module 23462.
 * It was not present in the saved snapshot because it is only fetched when a
 * user actually generates a vector PDF; the copy in original/chunks/live-… is
 * the version fetched from the same deployment.
 *
 * Each output sheet is a real PDF page. The source page is embedded once, then
 * drawn with a clip rectangle so text, lines and vector shapes stay vector.
 */

class RotatedPageError extends Error {}

function userUnitOf(page) {
  const value = page.node.get(PDFName.of("UserUnit"));
  return value instanceof PDFNumber ? value.asNumber() : 1;
}

function colour(parts) {
  return cmyk(parts[0], parts[1], parts[2], parts[3] ?? 0);
}

function drawShapesPdfLib(page, shapes, fonts) {
  const height = page.getHeight();
  const y = (mm) => height - mm * PT_PER_MM;

  for (const shape of shapes) {
    if (shape.t === "line") {
      page.drawLine({
        start: { x: shape.x1 * PT_PER_MM, y: y(shape.y1) },
        end: { x: shape.x2 * PT_PER_MM, y: y(shape.y2) },
        thickness: shape.width * PT_PER_MM,
        color: colour(shape.color),
        dashArray: shape.dash
          ? [shape.dash[0] * PT_PER_MM, shape.dash[1] * PT_PER_MM]
          : undefined,
        lineCap: LineCapStyle.Butt,
      });
      continue;
    }

    if (shape.t === "rect") {
      if (!shape.fill && !shape.stroke) continue;
      page.drawRectangle({
        x: shape.x * PT_PER_MM,
        y: y(shape.y + shape.h),
        width: shape.w * PT_PER_MM,
        height: shape.h * PT_PER_MM,
        color: shape.fill ? colour(shape.fill) : undefined,
        borderColor: shape.stroke ? colour(shape.stroke) : undefined,
        borderWidth: shape.stroke
          ? (shape.strokeWidth ?? 0.15) * PT_PER_MM
          : undefined,
      });
      continue;
    }

    if (shape.t === "text") {
      const font = shape.bold ? fonts.bold : fonts.regular;
      const text = String(shape.text ?? "");
      if (!text.trim()) continue;

      const width = font.widthOfTextAtSize(text, shape.size);
      const offset =
        shape.align === "center" ? width / 2 : shape.align === "right" ? width : 0;

      page.drawText(text, {
        x: shape.x * PT_PER_MM - offset,
        y: y(shape.y),
        size: shape.size,
        font,
        color: colour(shape.color ?? [0, 0, 0, 1]),
      });
    }
  }
}

async function buildVectorTiles({
  bytes,
  pageNumber,
  cols,
  rows,
  tw,
  th,
  margin,
  overlap,
  targetW,
  targetH,
  imgX0,
  imgY0,
  dispW,
  dispH,
  marks,
  firstTileShapes,
  label,
}) {
  const source = await PDFDocument.load(bytes, { updateMetadata: false });
  const sourcePage = source.getPage(pageNumber - 1);

  if (sourcePage.getRotation().angle % 360 !== 0) {
    throw new RotatedPageError("rotated page");
  }
  if (userUnitOf(sourcePage) !== 1) {
    throw new RotatedPageError("page with a /UserUnit");
  }

  const crop = sourcePage.getCropBox();
  const output = await PDFDocument.create();
  output.setProducer("poster-printing clean extraction");
  output.setCreator("poster-printing clean extraction");

  const embedded = await output.embedPage(sourcePage, {
    left: crop.x,
    bottom: crop.y,
    right: crop.x + crop.width,
    top: crop.y + crop.height,
  });

  const fonts = {
    regular: await output.embedFont(StandardFonts.Helvetica),
    bold: await output.embedFont(StandardFonts.HelveticaBold),
  };

  const printableW = tw - 2 * margin;
  const printableH = th - 2 * margin;
  const stepX = printableW - overlap;
  const stepY = printableH - overlap;
  const pageWidth = tw * PT_PER_MM;
  const pageHeight = th * PT_PER_MM;

  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      const page = output.addPage([pageWidth, pageHeight]);

      const posterX = col * stepX;
      const posterY = row * stepY;
      const coverageX1 = Math.min(posterX + printableW, targetW);
      const coverageY1 = Math.min(posterY + printableH, targetH);

      // Only draw the part of the embedded page that falls on this sheet.
      const clipX0 = Math.max(posterX, imgX0, 0);
      const clipY0 = Math.max(posterY, imgY0, 0);
      const clipX1 = Math.min(coverageX1, imgX0 + dispW);
      const clipY1 = Math.min(coverageY1, imgY0 + dispH);

      if (clipX1 > clipX0 && clipY1 > clipY0) {
        const x = (margin + (clipX0 - posterX)) * PT_PER_MM;
        const y = margin + (clipY0 - posterY);
        const width = (clipX1 - clipX0) * PT_PER_MM;
        const height = (clipY1 - clipY0) * PT_PER_MM;

        page.pushOperators(
          pushGraphicsState(),
          rectangle(x, pageHeight - y * PT_PER_MM - height, width, height),
          clip(),
          endPath(),
        );

        page.drawPage(embedded, {
          x: (margin + (imgX0 - posterX)) * PT_PER_MM,
          y: pageHeight - (margin + (imgY0 - posterY) + dispH) * PT_PER_MM,
          width: dispW * PT_PER_MM,
          height: dispH * PT_PER_MM,
        });

        page.pushOperators(popGraphicsState());
      }

      const shapes = [];
      if (row === 0 && col === 0 && firstTileShapes) {
        shapes.push(...firstTileShapes);
      }
      if (marks) {
        shapes.push(
          ...makeTileMarks({
            tileW: tw,
            tileH: th,
            margin,
            overlap,
            row,
            col,
            rows,
            cols,
            label: label ? label(row, col) : undefined,
          }),
        );
      }

      drawShapesPdfLib(page, shapes, fonts);
    }
  }

  return output.save({ useObjectStreams: false });
}

  Object.assign(global.PosterKit, {
    buildVectorTiles,
    RotatedPageError,
  });
})(window);
