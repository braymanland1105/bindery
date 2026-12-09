/* pdf-shapes.js — classic-script build, no modules, no server. */
(function (global) {
  "use strict";
  global.PosterKit = global.PosterKit || {};

/**
 * Draw the mark/check-ruler shapes into a jsPDF document.
 *
 * Ported from the original drawShapesPdf helper (webpack module 92571).
 * Shapes are in top-left millimetres, which is also jsPDF's default
 * coordinate system, so no flipping is needed here.
 */

function drawShapesPdf(pdf, shapes) {
  pdf.setFont("helvetica", "normal");
  let lastBold = false;
  let lastFont = "helvetica";

  for (const shape of shapes) {
    if (shape.t === "rect") {
      if (!shape.fill && !shape.stroke) continue;
      if (shape.fill) pdf.setFillColor(...shape.fill);
      if (shape.stroke) {
        pdf.setDrawColor(...shape.stroke);
        pdf.setLineWidth(shape.strokeWidth ?? 0.15);
      }
      pdf.rect(
        shape.x,
        shape.y,
        shape.w,
        shape.h,
        shape.fill && shape.stroke ? "FD" : shape.fill ? "F" : "S",
      );
      continue;
    }

    if (shape.t === "line") {
      pdf.setDrawColor(...shape.color);
      pdf.setLineWidth(shape.width);
      if (shape.dash) pdf.setLineDashPattern(shape.dash, 0);
      pdf.line(shape.x1, shape.y1, shape.x2, shape.y2);
      if (shape.dash) pdf.setLineDashPattern([], 0);
      continue;
    }

    if (shape.t === "circle") {
      if (!shape.fill && !shape.stroke) continue;
      if (shape.fill) pdf.setFillColor(...shape.fill);
      if (shape.stroke) {
        pdf.setDrawColor(...shape.stroke);
        pdf.setLineWidth(shape.strokeWidth ?? 0.15);
      }
      pdf.circle(
        shape.cx,
        shape.cy,
        shape.r,
        shape.fill && shape.stroke ? "FD" : shape.fill ? "F" : "S",
      );
      continue;
    }

    if (shape.t === "text") {
      const bold = Boolean(shape.bold);
      const font = "helvetica";
      if (bold !== lastBold || font !== lastFont) {
        pdf.setFont(font, bold ? "bold" : "normal");
        lastBold = bold;
        lastFont = font;
      }
      const text = String(shape.text ?? "");
      if (!text.trim()) continue;
      pdf.setFontSize(shape.size);
      pdf.setTextColor(...(shape.color ?? [0, 0, 0, 1]));

      if (shape.turn) {
        const width = pdf.getTextWidth(text);
        const x =
          shape.align === "center"
            ? shape.x - width / 2
            : shape.align === "right"
              ? shape.x - width
              : shape.x;
        pdf.text(text, 2 * shape.turn[0] - x, 2 * shape.turn[1] - shape.y, {
          angle: 180,
        });
      } else {
        pdf.text(text, shape.x, shape.y, {
          align: shape.align ?? "left",
        });
      }
    }
  }

  if (lastBold || lastFont !== "helvetica") {
    pdf.setFont("helvetica", "normal");
  }
}

  Object.assign(global.PosterKit, {
    drawShapesPdf,
  });
})(window);
