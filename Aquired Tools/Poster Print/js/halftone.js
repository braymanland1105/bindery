/* halftone.js — classic-script build, no modules, no server. */
(function (global) {
  "use strict";
  global.PosterKit = global.PosterKit || {};

/**
 * Halftone engine.
 *
 * Ported from the downloaded r-74973-… chunk (webpack module 53788).
 *
 * The input is the placed artwork rendered to a canvas. The output is a list
 * of vector "dots" in poster millimetres. Each dot is really a short line with
 * a wide stroke, so it can be drawn identically by canvas, SVG, jsPDF and
 * pdf-lib: a round cap makes a dot, a butt cap makes a square or a line.
 *
 * Dots are generated for the whole poster once, then clipped per sheet. That
 * is what keeps the pattern continuous across the joins.
 */

const DOT_SPACINGS_MM = [4, 6, 8, 12, 16];
const DEFAULT_PITCH_MM = 8;
const MAX_DOTS = 150000;

const HALFTONE_SHAPES = ["circle", "square", "line"];
const HALFTONE_ANGLES = [0, 15, 30, 45];
const HALFTONE_CONTRASTS = [1, 1.5, 2.2];

const DEFAULT_STYLE = {
  shape: "circle",
  angle: 0,
  contrast: 1,
  invert: false,
};

const SQRT3_OVER_2 = Math.sqrt(3) / 2;
const clamp01 = (value) => Math.max(0, Math.min(1, value));

/** The part of the poster that actually contains artwork. */
function visibleArtRect(placement) {
  const x0 = Math.max(0, placement.imgX0);
  const y0 = Math.max(0, placement.imgY0);
  const x1 = Math.min(placement.targetW, placement.imgX0 + placement.dispW);
  const y1 = Math.min(placement.targetH, placement.imgY0 + placement.dispH);
  return x1 > x0 && y1 > y0 ? { x0, y0, x1, y1 } : null;
}

/**
 * Canvas width used for sampling. Three samples per dot is enough because
 * every dot averages a whole cell. The original caps it at 2400 px.
 */
function dotCanvasWidth(placement, pitch) {
  return Math.max(8, Math.min(2400, Math.round((placement.dispW / pitch) * 3)));
}

/** Cheap upper bound used before allocating a giant dot list. */
function estimateDotCount(placement, pitch) {
  const rect = visibleArtRect(placement);
  if (!rect) return 0;
  return (
    Math.ceil((rect.x1 - rect.x0) / pitch + 1) *
    Math.ceil((rect.y1 - rect.y0) / (pitch * SQRT3_OVER_2) + 1)
  );
}

/**
 * Average colour of a rectangle, expressed as fractions of the image size.
 * Transparent pixels are composited over white, like the original sampler.
 */
function sampleAverage(imageData, x0, y0, x1, y1) {
  const { width, height, data } = imageData;
  const ix0 = Math.max(0, Math.min(width - 1, Math.floor(x0 * width)));
  const ix1 = Math.max(ix0, Math.min(width - 1, Math.ceil(x1 * width) - 1));
  const iy0 = Math.max(0, Math.min(height - 1, Math.floor(y0 * height)));
  const iy1 = Math.max(iy0, Math.min(height - 1, Math.ceil(y1 * height) - 1));

  let r = 0;
  let g = 0;
  let b = 0;
  let count = 0;
  for (let y = iy0; y <= iy1; y += 1) {
    for (let x = ix0; x <= ix1; x += 1) {
      const offset = (y * width + x) * 4;
      const alpha = data[offset + 3] / 255;
      r += data[offset] * alpha + 255 * (1 - alpha);
      g += data[offset + 1] * alpha + 255 * (1 - alpha);
      b += data[offset + 2] * alpha + 255 * (1 - alpha);
      count += 1;
    }
  }
  return [r / count, g / count, b / count];
}

function applyContrast(level, style) {
  const source = style.invert ? 1 - level : level;
  return clamp01((source - 0.5) * style.contrast + 0.5);
}

function radiusFor(level, pitch, shape) {
  if (shape === "circle") return pitch * Math.sqrt((clamp01(level) * SQRT3_OVER_2) / Math.PI);
  if (shape === "square") return (pitch * Math.sqrt(clamp01(level))) / 2;
  return (pitch * clamp01(level)) / 2;
}

/**
 * A black/white or colour dot from one averaged sample.
 * Returns null when the dot is below the visibility threshold.
 */
function dotFromSample([r, g, b], pitch, mode, style) {
  if (mode === "black") {
    const grey = 1 - (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
    const radius = radiusFor(applyContrast(grey, style), pitch, "circle");
    return radius < 0.04 * pitch ? null : { r: radius };
  }

  // Colour: the darkest channel controls the size, the other channels give
  // the ink colour. This keeps a red area red without inventing grey dots.
  const [rr, gg, bb] = style.invert ? [255 - r, 255 - g, 255 - b] : [r, g, b];
  const darkness = 1 - Math.min(rr, gg, bb) / 255;
  const level = applyContrast(darkness, { ...style, invert: false });
  const radius = radiusFor(level, pitch, "circle");
  if (radius < 0.04 * pitch) return null;

  const channel = (value) =>
    darkness <= 0
      ? 0
      : Math.max(0, Math.min(255, Math.round(255 - (255 - value) / darkness)));
  return { r: radius, rgb: [channel(rr), channel(gg), channel(bb)] };
}

function fastCircleDots(imageData, placement, pitch, mode, style, clip) {
  const visible = visibleArtRect(placement);
  if (!visible || pitch <= 0) return [];

  const bounds = clip ?? {
    x0: 0,
    y0: 0,
    x1: placement.targetW,
    y1: placement.targetH,
  };
  const radiusMax = 0.53 * pitch;
  const rowStep = pitch * SQRT3_OVER_2;
  const rowStart = Math.max(
    0,
    Math.floor((Math.max(bounds.y0, visible.y0) - radiusMax) / rowStep),
  );
  const rowEnd = Math.ceil(
    (Math.min(bounds.y1, visible.y1) + radiusMax) / rowStep,
  );

  const dots = [];
  for (let row = rowStart; row <= rowEnd; row += 1) {
    const y = row * rowStep;
    if (y < visible.y0 || y > visible.y1) continue;

    const offset = row % 2 ? pitch / 2 : 0;
    const colStart = Math.max(
      0,
      Math.floor(
        (Math.max(bounds.x0, visible.x0) - radiusMax - offset) / pitch,
      ),
    );
    const colEnd = Math.ceil(
      (Math.min(bounds.x1, visible.x1) + radiusMax - offset) / pitch,
    );

    for (let col = colStart; col <= colEnd; col += 1) {
      const x = col * pitch + offset;
      if (x < visible.x0 || x > visible.x1) continue;

      const fx = (x - placement.imgX0) / placement.dispW;
      const fy = (y - placement.imgY0) / placement.dispH;
      const halfX = pitch / 2 / placement.dispW;
      const halfY = rowStep / 2 / placement.dispH;
      const dot = dotFromSample(
        sampleAverage(imageData, fx - halfX, fy - halfY, fx + halfX, fy + halfY),
        pitch,
        mode,
        style,
      );
      if (!dot) continue;

      if (
        x + dot.r < bounds.x0 ||
        x - dot.r > bounds.x1 ||
        y + dot.r < bounds.y0 ||
        y - dot.r > bounds.y1
      ) {
        continue;
      }

      dots.push(
        dot.rgb
          ? { x, y, r: dot.r, rgb: dot.rgb, shape: "circle" }
          : { x, y, r: dot.r, shape: "circle" },
      );
    }
  }
  return dots;
}

function generalDots(imageData, placement, pitch, mode, style, clip) {
  const visible = visibleArtRect(placement);
  if (!visible || pitch <= 0) return [];

  const bounds = clip ?? {
    x0: 0,
    y0: 0,
    x1: placement.targetW,
    y1: placement.targetH,
  };
  const isCircle = style.shape === "circle";
  const spacing = isCircle ? pitch * SQRT3_OVER_2 : pitch;
  const angle = (style.angle * Math.PI) / 180;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const padding = 0.75 * pitch;
  const minX = Math.max(bounds.x0, visible.x0) - padding;
  const maxX = Math.min(bounds.x1, visible.x1) + padding;
  const minY = Math.max(bounds.y0, visible.y0) - padding;
  const maxY = Math.min(bounds.y1, visible.y1) + padding;
  if (maxX <= minX || maxY <= minY) return [];

  // Bounding box of the clip rect in screen-rotated coordinates.
  const rotatedX = [];
  const rotatedY = [];
  for (const [x, y] of [
    [minX, minY],
    [maxX, minY],
    [minX, maxY],
    [maxX, maxY],
  ]) {
    rotatedX.push(x * cos + y * sin);
    rotatedY.push(-x * sin + y * cos);
  }

  const rowStart = Math.floor(Math.min(...rotatedY) / spacing);
  const rowEnd = Math.ceil(Math.max(...rotatedY) / spacing);
  const halfX = pitch / 2 / placement.dispW;
  const halfY = spacing / 2 / placement.dispH;
  const dots = [];

  for (let row = rowStart; row <= rowEnd; row += 1) {
    const rowY = row * spacing;
    const offset = isCircle && ((row % 2) + 2) % 2 ? pitch / 2 : 0;
    const colStart = Math.floor((Math.min(...rotatedX) - offset) / pitch);
    const colEnd = Math.ceil((Math.max(...rotatedX) - offset) / pitch);

    for (let col = colStart; col <= colEnd; col += 1) {
      const colX = col * pitch + offset;

      // Rotate the grid point back into poster space.
      const x = colX * cos - rowY * sin;
      const y = colX * sin + rowY * cos;
      if (x < visible.x0 || x > visible.x1 || y < visible.y0 || y > visible.y1) {
        continue;
      }

      const fx = (x - placement.imgX0) / placement.dispW;
      const fy = (y - placement.imgY0) / placement.dispH;
      const [r, g, b] = sampleAverage(
        imageData,
        fx - halfX,
        fy - halfY,
        fx + halfX,
        fy + halfY,
      );

      let level;
      let rgb;
      if (mode === "black") {
        level = applyContrast(
          1 - (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255,
          style,
        );
      } else {
        const [rr, gg, bb] = style.invert ? [255 - r, 255 - g, 255 - b] : [r, g, b];
        const darkness = 1 - Math.min(rr, gg, bb) / 255;
        level = applyContrast(darkness, { ...style, invert: false });
        const channel = (value) =>
          darkness <= 0
            ? 0
            : Math.max(
                0,
                Math.min(255, Math.round(255 - (255 - value) / darkness)),
              );
        rgb = [channel(rr), channel(gg), channel(bb)];
      }

      let radius;
      if (style.shape === "circle") {
        radius = radiusFor(level, pitch, "circle");
      } else if (style.shape === "square") {
        radius = (pitch * Math.sqrt(clamp01(level))) / 2;
      } else {
        radius = (pitch * clamp01(level)) / 2;
      }

      if (radius < (0.04 * pitch) / (style.shape === "line" ? 2 : 1)) continue;

      const extent = style.shape === "line" ? 0.75 * pitch : 1.5 * radius;
      if (
        x + extent < bounds.x0 ||
        x - extent > bounds.x1 ||
        y + extent < bounds.y0 ||
        y - extent > bounds.y1
      ) {
        continue;
      }

      dots.push(
        rgb
          ? { x, y, r: radius, rgb, shape: style.shape }
          : { x, y, r: radius, shape: style.shape },
      );
    }
  }
  return dots;
}

/**
 * Build the vector dots for the whole poster (or a clip rectangle of it).
 */
function buildDots(
  imageData,
  placement,
  pitch = DEFAULT_PITCH_MM,
  mode = "black",
  style = DEFAULT_STYLE,
  clip = null,
) {
  const s = { ...DEFAULT_STYLE, ...style };
  if (
    s.shape === "circle" &&
    s.angle === 0 &&
    s.contrast === 1 &&
    !s.invert
  ) {
    return fastCircleDots(imageData, placement, pitch, mode, s, clip);
  }
  return generalDots(imageData, placement, pitch, mode, s, clip);
}

/**
 * A dot is drawn as a line whose stroke width is the dot diameter. A round
 * cap makes a circle; a butt cap makes a square or a line.
 */
function dotToLine(dot, pitch, angle) {
  const radians = (angle * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  const halfLength =
    dot.shape === "circle"
      ? 0.01
      : dot.shape === "square"
        ? dot.r
        : pitch / 2 + 0.02;

  return {
    x1: dot.x - halfLength * cos,
    y1: dot.y - halfLength * sin,
    x2: dot.x + halfLength * cos,
    y2: dot.y + halfLength * sin,
    width: 2 * dot.r,
    cap: dot.shape === "circle" ? "round" : "butt",
  };
}

/**
 * Draw dots into a jsPDF document. jsPDF coordinates start at the top-left,
 * so the offsets are simple translations; the clip rectangle is in the same
 * top-left millimetre space.
 */
function drawDotsPdf(pdf, dots, pitch, angle, offsetX, offsetY, clipRect) {
  pdf.saveGraphicsState();
  pdf.rect(clipRect.x, clipRect.y, clipRect.w, clipRect.h, null);
  pdf.clip();
  pdf.discardPath();

  let lastColour = "";
  let lastCap = "";
  for (const dot of dots) {
    const line = dotToLine(dot, pitch, angle);
    if (line.cap !== lastCap) {
      pdf.setLineCap(line.cap);
      lastCap = line.cap;
    }

    const colour = dot.rgb ? dot.rgb.join(",") : "black";
    if (colour !== lastColour) {
      if (dot.rgb) pdf.setDrawColor(dot.rgb[0], dot.rgb[1], dot.rgb[2]);
      else pdf.setDrawColor(0, 0, 0, 1);
      lastColour = colour;
    }

    pdf.setLineWidth(line.width);
    pdf.line(
      offsetX + line.x1,
      offsetY + line.y1,
      offsetX + line.x2,
      offsetY + line.y2,
    );
  }

  pdf.setLineCap("butt");
  pdf.restoreGraphicsState();
}

/** SVG export of the dots, at finished size in millimetres. */
function dotsToSvg(dots, pitch, angle, widthMm, heightMm, title = "Halftone") {
  const n = (value) => Number(value.toFixed(2));
  const groups = [];
  let last = "";
  for (const dot of dots) {
    const line = dotToLine(dot, pitch, angle);
    const colour = dot.rgb ? `rgb(${dot.rgb[0]},${dot.rgb[1]},${dot.rgb[2]})` : "#000";
    const key = `${colour}|${line.cap}`;
    if (key !== last) {
      if (last) groups.push("</g>");
      groups.push(`<g stroke="${colour}" stroke-linecap="${line.cap}">`);
      last = key;
    }
    groups.push(
      `<path d="M${n(line.x1)} ${n(line.y1)}L${n(line.x2)} ${n(line.y2)}" stroke-width="${n(line.width)}"/>`,
    );
  }
  if (last) groups.push("</g>");

  const safeTitle = String(title).replace(/[<&>]/g, "");
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${n(widthMm)}mm" height="${n(heightMm)}mm" ` +
    `viewBox="0 0 ${n(widthMm)} ${n(heightMm)}"><title>${safeTitle}</title>` +
    `<rect width="${n(widthMm)}" height="${n(heightMm)}" fill="#fff"/>` +
    `<g fill="none">${groups.join("")}</g></svg>`
  );
}

/**
 * Draw dots to a 2D canvas for the live preview. `scale` is pixels per mm.
 */
function drawDotsCanvas(ctx, dots, pitch, angle, scale) {
  let lastColour = "";
  let lastCap = "";
  for (const dot of dots) {
    const line = dotToLine(dot, pitch, angle);
    if (line.cap !== lastCap) {
      ctx.lineCap = line.cap;
      lastCap = line.cap;
    }
    const colour = dot.rgb ? `rgb(${dot.rgb.join(",")})` : "#000";
    if (colour !== lastColour) {
      ctx.strokeStyle = colour;
      lastColour = colour;
    }
    ctx.lineWidth = line.width * scale;
    ctx.beginPath();
    ctx.moveTo(line.x1 * scale, line.y1 * scale);
    ctx.lineTo(line.x2 * scale, line.y2 * scale);
    ctx.stroke();
  }
  ctx.lineCap = "butt";
}

  Object.assign(global.PosterKit, {
    DOT_SPACINGS_MM,
    DEFAULT_PITCH_MM,
    MAX_DOTS,
    HALFTONE_SHAPES,
    HALFTONE_ANGLES,
    HALFTONE_CONTRASTS,
    DEFAULT_STYLE,
    visibleArtRect,
    dotCanvasWidth,
    estimateDotCount,
    sampleAverage,
    buildDots,
    dotToLine,
    drawDotsPdf,
    dotsToSvg,
    drawDotsCanvas,
  });
})(window);
