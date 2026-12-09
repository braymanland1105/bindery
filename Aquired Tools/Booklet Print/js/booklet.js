/*
 * booklet.js — standalone 2-up booklet imposition.
 *
 * This is a cleaned, framework-free rewrite of the booklet generator that was
 * embedded in OfflinePDFy's downloaded `app/booklet` chunk. The original logic
 * is tiny: pad the page count to a multiple of four, walk inward from both ends
 * to build the saddle-stitch order, then place two source pages on each
 * landscape sheet.
 *
 * It has no React, no bundler and no network calls. Load pdf-lib first, then
 * this file; the global `BookletKit` is created.
 */
(function (root) {
  "use strict";

  var SHEET_SIZES = {
    A4: {
      label: "A4",
      description: "A4 landscape (297 × 210 mm)",
      width: 841.89,
      height: 595.28,
    },
    Letter: {
      label: "US Letter",
      description: "US Letter landscape (11 × 8.5 in)",
      width: 792,
      height: 612,
    },
  };

  function normalizeRotation(angle) {
    var value = Number(angle) || 0;
    value = ((value % 360) + 360) % 360;
    return (Math.round(value / 90) * 90) % 360;
  }

  /**
   * Work out where one source page should be drawn inside one half-sheet.
   *
   * pdf-lib's `drawPage` rotates around the drawing origin, and a source
   * page's `/Rotate` entry is clockwise. This helper compensates for both so
   * rotated pages keep their displayed orientation and stay centred in the
   * half-sheet. (The original site ignored `/Rotate`; this is a small fidelity
   * fix in the clean copy.)
   *
   * @param {number} pageWidth
   * @param {number} pageHeight
   * @param {number} pageRotation clockwise degrees from the PDF page
   * @param {number} boxWidth
   * @param {number} boxHeight
   */
  function fitPage(pageWidth, pageHeight, pageRotation, boxWidth, boxHeight) {
    var sourceRotation = normalizeRotation(pageRotation);
    var drawRotation = (360 - sourceRotation) % 360;
    var quarterTurn = sourceRotation === 90 || sourceRotation === 270;

    var visualWidth = quarterTurn ? pageHeight : pageWidth;
    var visualHeight = quarterTurn ? pageWidth : pageHeight;
    var scale = Math.min(boxWidth / visualWidth, boxHeight / visualHeight);

    var width = pageWidth * scale;
    var height = pageHeight * scale;
    var drawnVisualWidth =
      drawRotation === 90 || drawRotation === 270 ? height : width;
    var drawnVisualHeight =
      drawRotation === 90 || drawRotation === 270 ? width : height;
    var left = (boxWidth - drawnVisualWidth) / 2;
    var bottom = (boxHeight - drawnVisualHeight) / 2;

    var x = left;
    var y = bottom;

    if (drawRotation === 90) {
      x = left + height;
      y = bottom;
    } else if (drawRotation === 180) {
      x = left + width;
      y = bottom + height;
    } else if (drawRotation === 270) {
      x = left;
      y = bottom + width;
    }

    return {
      x: x,
      y: y,
      width: width,
      height: height,
      rotation: drawRotation,
      scale: scale,
      visualWidth: visualWidth,
      visualHeight: visualHeight,
    };
  }

  /**
   * Build the saddle-stitch imposition order.
   *
   * For an 8-page document this returns [7, 0, 1, 6, 5, 2, 3, 4]:
   *
   *   side 1: page 8 | page 1
   *   side 2: page 2 | page 7
   *   side 3: page 6 | page 3
   *   side 4: page 4 | page 5
   *
   * Out-of-range indexes are intentionally kept. They become blank slots when
   * the page count is not a multiple of four.
   *
   * @param {number} pageCount
   * @returns {number[]} page indexes, two per printed side
   */
  function buildOrder(pageCount) {
    if (!Number.isInteger(pageCount) || pageCount < 1) return [];

    var order = [];
    var low = 0;
    var high = 4 * Math.ceil(pageCount / 4) - 1;

    while (low < high) {
      order.push(high, low, low + 1, high - 1);
      low += 2;
      high -= 2;
    }

    return order;
  }

  /**
   * Describe the imposition without generating anything.
   *
   * `sheets` contains one entry per printed side: [leftPageIndex, rightPageIndex].
   * Two consecutive entries are the front and back of one physical sheet.
   *
   * @param {number} pageCount
   */
  function plan(pageCount) {
    var order = buildOrder(pageCount);
    var sheets = [];

    for (var i = 0; i < order.length; i += 2) {
      sheets.push([order[i], order[i + 1]]);
    }

    return {
      pageCount: pageCount,
      order: order,
      sheets: sheets,
      paddedPageCount: 4 * Math.ceil(pageCount / 4),
      sides: sheets.length,
      physicalSheets: Math.ceil(pageCount / 4),
    };
  }

  /**
   * Generate the imposed booklet as PDF bytes.
   *
   * @param {Object} options
   * @param {ArrayBuffer|Uint8Array} options.data Source PDF bytes.
   * @param {"A4"|"Letter"} [options.sheetSize="A4"]
   * @param {Object} [options.PDFLib] Optional pdf-lib namespace (for tests).
   * @param {(percent:number, side:number, totalSides:number)=>void} [options.onProgress]
   * @returns {Promise<Uint8Array>}
   */
  async function createBookletPdf(options) {
    var opts = options || {};
    var PDFLib = opts.PDFLib || root.PDFLib;
    var sheetSize = opts.sheetSize || "A4";

    if (!PDFLib || !PDFLib.PDFDocument) {
      throw new Error(
        "pdf-lib is not loaded. Check that vendor/pdf-lib.min.js is present."
      );
    }

    if (!SHEET_SIZES[sheetSize]) {
      throw new Error('Unknown sheet size "' + sheetSize + '".');
    }

    var source = await PDFLib.PDFDocument.load(opts.data, {
      ignoreEncryption: true,
    });

    var pageCount = source.getPageCount();
    if (!pageCount) {
      throw new Error("The PDF does not contain any pages.");
    }

    var order = buildOrder(pageCount);
    var size = SHEET_SIZES[sheetSize];
    var sheetWidth = size.width;
    var sheetHeight = size.height;
    var halfWidth = sheetWidth / 2;

    var output = await PDFLib.PDFDocument.create();

    for (var i = 0; i < order.length; i += 2) {
      var sheet = output.addPage([sheetWidth, sheetHeight]);

      for (var slot = 0; slot < 2; slot++) {
        var pageIndex = order[i + slot];

        // A padded slot: leave that half of the sheet blank.
        if (pageIndex >= pageCount) continue;

        var embedded = (await output.embedPdf(source, [pageIndex]))[0];
        var sourcePage = source.getPage(pageIndex);
        var pageSize = sourcePage.getSize();
        var geometry = fitPage(
          pageSize.width,
          pageSize.height,
          sourcePage.getRotation().angle,
          halfWidth,
          sheetHeight
        );

        sheet.drawPage(embedded, {
          x: slot * halfWidth + geometry.x,
          y: geometry.y,
          width: geometry.width,
          height: geometry.height,
          rotate: PDFLib.degrees(geometry.rotation),
        });
      }

      if (typeof opts.onProgress === "function") {
        opts.onProgress(
          Math.round(((i + 2) / order.length) * 100),
          i / 2 + 1,
          order.length / 2
        );
      }

      // Let the browser paint the progress bar on large documents.
      await new Promise(function (resolve) {
        root.setTimeout(resolve, 0);
      });
    }

    return output.save();
  }

  var api = {
    SHEET_SIZES: SHEET_SIZES,
    buildOrder: buildOrder,
    plan: plan,
    fitPage: fitPage,
    createBookletPdf: createBookletPdf,
  };

  root.BookletKit = api;

  // Also expose the pure helpers to Node for the geometry test.
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : this);
