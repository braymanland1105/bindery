/* splitter.js — classic-script build, no modules, no server. */
(function (global) {
  "use strict";
  global.PosterKit = global.PosterKit || {};
  const { jsPDF } = global.jspdf;
  const {
    MAX_DOTS,
    buildDots,
    dotCanvasWidth,
    drawDotsCanvas,
    drawDotsPdf,
    estimateDotCount,
    makeCheckRuler,
    makeTileMarks,
    tileLabel,
    drawShapesPdf,
    planPoster,
    buildVectorTiles,
    RotatedPageError,
    ptToMm,
  } = global.PosterKit;
  const pdfjsLib = global.pdfjsLib;

/**
 * High-level poster splitting pipeline.
 *
 * This joins the four pieces together:
 *   1. layout.js     – how many sheets and where every tile starts;
 *   2. marks.js      – the cut ticks, dashed guides, labels and check ruler;
 *   3. halftone.js   – optional vector dot effect;
 *   4. vector-tiler.js or jsPDF – produce the downloadable PDF.
 *
 * It is a cleaned rewrite of module 23462 in the downloaded r-23462-… chunk.
 * The control flow and the numbers are the same; the React UI, analytics,
 * translations and ad slots are gone.
 */

const LIMITS = {
  maxFileBytes: 120 * 1024 * 1024,
  maxImageMegapixels: 80,
  maxSheets: 120,
  maxTilePixels: 40_000_000,
  maxDots: MAX_DOTS,
};

const PDF_TYPE = "application/pdf";

function isPdfFile(file) {
  return file.type === PDF_TYPE || /\.pdf$/i.test(file.name);
}

function loadImage(url) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("The image could not be decoded."));
    image.src = url;
  });
}

/**
 * Read an image or PDF into the small descriptor used by the rest of the
 * pipeline. The source file never leaves the browser.
 */
async function loadSourceFile(file, pdfjsLib) {
  if (!file) throw new Error("Choose a file first.");
  if (file.size > LIMITS.maxFileBytes) {
    throw new Error(
      `That file is ${(file.size / 1024 / 1024).toFixed(0)} MB. The browser usually runs out of memory above ${Math.round(
        LIMITS.maxFileBytes / 1024 / 1024,
      )} MB.`,
    );
  }

  if (isPdfFile(file)) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const pdf = await pdfjsLib.getDocument({
      data: bytes.slice(0),
      enableXfa: false,
      StandardFontDataFactory: global.PosterKit.LocalStandardFontDataFactory,
      CMapReaderFactory: global.PosterKit.LocalCMapReaderFactory,
      useSystemFonts: true,
    }).promise;
    const page = await pdf.getPage(1);
    const viewport = page.getViewport({ scale: 1 });

    return {
      kind: "pdf",
      name: file.name,
      bytes,
      pdf,
      page,
      pageNumber: 1,
      pages: pdf.numPages,
      widthPt: viewport.width,
      heightPt: viewport.height,
      widthMm: ptToMm(viewport.width),
      heightMm: ptToMm(viewport.height),
      rotated:
        ((page.rotate % 360) + 360) % 360 !== 0 ||
        (page.userUnit ?? 1) !== 1,
    };
  }

  if (!file.type.startsWith("image/")) {
    throw new Error("Choose a PNG, JPG, WebP image or a PDF.");
  }

  const url = URL.createObjectURL(file);
  try {
    const image = await loadImage(url);
    const megapixels = (image.naturalWidth * image.naturalHeight) / 1e6;
    if (megapixels > LIMITS.maxImageMegapixels) {
      throw new Error(
        `That image decodes to ${megapixels.toFixed(0)} megapixels (${image.naturalWidth} × ${image.naturalHeight}). Resize it to about ${LIMITS.maxImageMegapixels} MP first.`,
      );
    }
    return {
      kind: "image",
      name: file.name,
      image,
      width: image.naturalWidth,
      height: image.naturalHeight,
    };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Switch a loaded PDF to another page, keeping the same bytes for vector output. */
async function setPdfPage(source, pageNumber) {
  if (!source || source.kind !== "pdf") return source;
  const page = await source.pdf.getPage(pageNumber);
  const viewport = page.getViewport({ scale: 1 });
  return {
    ...source,
    page,
    pageNumber,
    widthPt: viewport.width,
    heightPt: viewport.height,
    widthMm: ptToMm(viewport.width),
    heightMm: ptToMm(viewport.height),
    rotated:
      ((page.rotate % 360) + 360) % 360 !== 0 || (page.userUnit ?? 1) !== 1,
  };
}

/**
 * The target poster size can be a fixed preset or "same as the source PDF".
 * `source` may be null while the user is still choosing a file.
 */
function sourceTarget(source) {
  if (!source || source.kind !== "pdf") return null;
  return {
    w: source.widthMm,
    h: source.heightMm,
    name: `Same size as the PDF page, 100% (${source.widthMm.toFixed(1)} × ${source.heightMm.toFixed(1)} mm)`,
  };
}

/** Build the plan for the current controls. */
function makePlan({
  source,
  targetW,
  targetH,
  paperW,
  paperH,
  margin,
  overlap,
  fitMode,
}) {
  return planPoster({
    targetW,
    targetH,
    paperW,
    paperH,
    margin,
    overlap,
    fitMode,
    sourceW: source?.kind === "image" ? source.width : source?.widthPt,
    sourceH: source?.kind === "image" ? source.height : source?.heightPt,
  });
}

function drawImageSource(ctx, source, plan, scale) {
  const p = plan.placement;
  if (!p) return;
  ctx.drawImage(
    source.image,
    0,
    0,
    source.width,
    source.height,
    p.imgX0 * scale,
    p.imgY0 * scale,
    p.dispW * scale,
    p.dispH * scale,
  );
}

async function drawPdfPageToCanvas(ctx, source, plan, scale, canvas) {
  const p = plan.placement;
  if (!p) return;
  const renderScale = p.scale * scale; // px per PDF point
  const viewport = source.page.getViewport({ scale: renderScale });
  await source.page.render({
    canvasContext: ctx,
    canvas,
    viewport,
    transform: [1, 0, 0, 1, p.imgX0 * scale, p.imgY0 * scale],
  }).promise;
}

/** Render a complete poster preview (white bars included) to a canvas. */
async function renderPreview(
  source,
  plan,
  maxPixels = 560,
  { effect = "none", style = {}, pitch = 8 } = {},
) {
  if (!plan) return null;
  const scale = maxPixels / Math.max(plan.targetW, plan.targetH);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(plan.targetW * scale));
  canvas.height = Math.max(1, Math.round(plan.targetH * scale));
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  if (source && plan.placement) {
    if (effect !== "none") {
      const art = await renderPosterArt(
        source,
        plan,
        dotCanvasWidth(plan.placement, pitch),
      );
      ctx.drawImage(art.canvas, 0, 0, canvas.width, canvas.height);
      const dots = buildDots(
        art.imageData,
        plan.placement,
        pitch,
        effect,
        style,
        null,
      );
      drawDotsCanvas(ctx, dots, pitch, style.angle ?? 0, scale);
    } else if (source.kind === "image") {
      drawImageSource(ctx, source, plan, scale);
    } else {
      await drawPdfPageToCanvas(ctx, source, plan, scale, canvas);
    }
  }

  // Dashed joint lines, in the same places as the original SVG preview.
  ctx.strokeStyle = "#c8401c";
  ctx.lineWidth = 1;
  ctx.setLineDash([5, 4]);
  for (let col = 1; col < plan.cols; col += 1) {
    const x = Math.min(col * plan.stepX, plan.targetW) * scale;
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, canvas.height);
    ctx.stroke();
  }
  for (let row = 1; row < plan.rows; row += 1) {
    const y = Math.min(row * plan.stepY, plan.targetH) * scale;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(canvas.width, y);
    ctx.stroke();
  }
  ctx.setLineDash([]);

  return canvas;
}

/** Render the whole placed artwork at low resolution for dot sampling. */
async function renderPosterArt(source, plan, widthPixels) {
  const width = Math.max(1, Math.round(widthPixels));
  const height = Math.max(1, Math.round((widthPixels * plan.targetH) / plan.targetW));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, width, height);

  const scale = width / plan.targetW;
  if (source.kind === "image") {
    drawImageSource(ctx, source, plan, scale);
  } else {
    await drawPdfPageToCanvas(ctx, source, plan, scale, canvas);
  }

  return {
    canvas,
    imageData: ctx.getImageData(0, 0, width, height),
  };
}

/**
 * Render the part of a PDF page that lands on one tile into a separate
 * canvas, then draw it onto the tile. Keeping the intermediate canvas at
 * exactly the artwork rectangle prevents page content bleeding into the
 * margins or overlap.
 */
async function drawPdfTile(ctx, source, plan, tile, pxPerMm) {
  const p = plan.placement;
  const art = tile.art;
  if (!p || !art) return;

  const width = Math.max(1, Math.round((art.x1 - art.x0) * pxPerMm));
  const height = Math.max(1, Math.round((art.y1 - art.y0) * pxPerMm));
  const temp = document.createElement("canvas");
  temp.width = width;
  temp.height = height;
  const tempCtx = temp.getContext("2d");
  tempCtx.fillStyle = "#ffffff";
  tempCtx.fillRect(0, 0, width, height);

  const renderScale = p.scale * pxPerMm; // px per PDF point
  const sourceX = (art.x0 - p.imgX0) / p.scale;
  const sourceY = (art.y0 - p.imgY0) / p.scale;

  await source.page.render({
    canvasContext: tempCtx,
    canvas: temp,
    viewport: source.page.getViewport({ scale: renderScale }),
    transform: [1, 0, 0, 1, -sourceX * renderScale, -sourceY * renderScale],
  }).promise;

  ctx.drawImage(
    temp,
    (plan.margin + art.x0 - tile.posterX) * pxPerMm,
    (plan.margin + art.y0 - tile.posterY) * pxPerMm,
  );
}

function makePdf(plan) {
  const orientation = plan.tileW >= plan.tileH ? "landscape" : "portrait";
  return new jsPDF({
    unit: "mm",
    format: [plan.tileW, plan.tileH],
    orientation,
    compress: true,
  });
}

/**
 * Raster / halftone path: one JPEG per tile (or vector dots), plus vector
 * marks on top.
 */
async function generateRaster({
  source,
  plan,
  dpi,
  marks,
  effect,
  style,
  pitch,
  firstTileShapes,
  onProgress,
}) {
  const pdf = makePdf(plan);
  const pxPerMm = dpi / 25.4;
  const tileWidth = Math.round(plan.tileW * pxPerMm);
  const tileHeight = Math.round(plan.tileH * pxPerMm);
  const tileCanvas = document.createElement("canvas");
  tileCanvas.width = tileWidth;
  tileCanvas.height = tileHeight;
  const ctx = tileCanvas.getContext("2d", { alpha: false });

  const halftone = effect !== "none";
  let dots = null;
  if (halftone) {
    onProgress({ tile: 0, total: plan.sheets, phase: "Preparing dots…" });
    const art = await renderPosterArt(
      source,
      plan,
      dotCanvasWidth(plan.placement, pitch),
    );
    dots = buildDots(
      art.imageData,
      plan.placement,
      pitch,
      effect,
      style,
      null,
    );
  }

  for (let index = 0; index < plan.tiles.length; index += 1) {
    const tile = plan.tiles[index];
    if (index > 0) pdf.addPage([plan.tileW, plan.tileH], plan.tileW >= plan.tileH ? "landscape" : "portrait");

    onProgress({
      tile: index + 1,
      total: plan.sheets,
      phase: `Rendering tile ${index + 1} of ${plan.sheets}…`,
    });

    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, tileWidth, tileHeight);

    if (halftone) {
      drawDotsPdf(
        pdf,
        dots,
        pitch,
        style.angle,
        plan.margin - tile.posterX,
        plan.margin - tile.posterY,
        {
          x: plan.margin,
          y: plan.margin,
          w: tile.coverageW,
          h: tile.coverageH,
        },
      );
    } else {
      if (tile.art) {
        if (source.kind === "image") {
          const p = plan.placement;
          ctx.drawImage(
            source.image,
            (tile.art.x0 - p.imgX0) / p.scale,
            (tile.art.y0 - p.imgY0) / p.scale,
            (tile.art.x1 - tile.art.x0) / p.scale,
            (tile.art.y1 - tile.art.y0) / p.scale,
            (plan.margin + tile.art.x0 - tile.posterX) * pxPerMm,
            (plan.margin + tile.art.y0 - tile.posterY) * pxPerMm,
            (tile.art.x1 - tile.art.x0) * pxPerMm,
            (tile.art.y1 - tile.art.y0) * pxPerMm,
          );
        } else {
          await drawPdfTile(ctx, source, plan, tile, pxPerMm);
        }
      }

      pdf.addImage(
        tileCanvas.toDataURL("image/jpeg", 0.9),
        "JPEG",
        0,
        0,
        plan.tileW,
        plan.tileH,
        undefined,
        "FAST",
      );
    }

    if (index === 0 && firstTileShapes) {
      drawShapesPdf(pdf, firstTileShapes);
    }
    if (marks) {
      drawShapesPdf(
        pdf,
        makeTileMarks({
          tileW: plan.tileW,
          tileH: plan.tileH,
          margin: plan.margin,
          overlap: plan.overlap,
          row: tile.row,
          col: tile.col,
          rows: plan.rows,
          cols: plan.cols,
          label: tileLabel(tile.row, plan.rows, tile.col, plan.cols),
        }),
      );
    }
  }

  onProgress({ tile: plan.sheets, total: plan.sheets, phase: "Building PDF…" });
  return pdf.output("blob");
}

/**
 * Generate the tiled PDF. Returns a Blob.
 *
 * `vector` is only honoured for an unrotated PDF page with no halftone
 * effect; otherwise the raster path is used, exactly like the original.
 */
async function generatePdf({
  source,
  plan,
  dpi = 150,
  marks = true,
  effect = "none",
  style = {},
  pitch = 8,
  vector = true,
  paperSlug = "a4",
  onProgress = () => {},
}) {
  if (!source) throw new Error("Choose a file first.");
  if (!plan) throw new Error("Adjust the size and paper so a grid fits.");

  if (plan.sheets > LIMITS.maxSheets) {
    throw new Error(
      `That configuration needs ${plan.sheets} sheets, above the ${LIMITS.maxSheets}-sheet limit.`,
    );
  }

  const halftone = effect !== "none";
  const useVector =
    vector && source.kind === "pdf" && !halftone && !source.rotated;

  if (halftone) {
    const estimate = estimateDotCount(plan.placement, pitch);
    if (estimate > LIMITS.maxDots) {
      throw new Error(
        `That is about ${estimate.toLocaleString()} dots, above the ${LIMITS.maxDots.toLocaleString()} limit. Choose a wider dot spacing.`,
      );
    }
  } else if (!useVector) {
    const px =
      Math.round(plan.tileW * (dpi / 25.4)) *
      Math.round(plan.tileH * (dpi / 25.4));
    if (px > LIMITS.maxTilePixels) {
      throw new Error(
        `At ${dpi} DPI each sheet would render at ${(px / 1e6).toFixed(0)} megapixels, which most browsers cannot allocate. Lower the output DPI.`,
      );
    }
  }

  const ruler = makeCheckRuler({
    tileW: plan.tileW,
    tileH: plan.tileH,
    margin: plan.margin,
    overlap: plan.overlap,
    rows: plan.rows,
    cols: plan.cols,
    inches: paperSlug === "letter" || paperSlug === "tabloid",
  });
  const firstTileShapes = ruler?.shapes ?? null;

  if (useVector) {
    onProgress({ tile: 0, total: plan.sheets, phase: "Building vector PDF…" });
    try {
      const bytes = await buildVectorTiles({
        bytes: source.bytes,
        pageNumber: source.pageNumber,
        cols: plan.cols,
        rows: plan.rows,
        tw: plan.tileW,
        th: plan.tileH,
        margin: plan.margin,
        overlap: plan.overlap,
        targetW: plan.targetW,
        targetH: plan.targetH,
        imgX0: plan.placement.imgX0,
        imgY0: plan.placement.imgY0,
        dispW: plan.placement.dispW,
        dispH: plan.placement.dispH,
        marks,
        firstTileShapes,
        label: (row, col) => tileLabel(row, plan.rows, col, plan.cols),
      });
      return new Blob([bytes], { type: "application/pdf" });
    } catch (error) {
      if (!(error instanceof RotatedPageError)) throw error;
      // Rotated pages fall back to the raster path below.
    }
  }

  return generateRaster({
    source,
    plan,
    dpi,
    marks,
    effect,
    style,
    pitch,
    firstTileShapes,
    onProgress,
  });
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

  Object.assign(global.PosterKit, {
    LIMITS,
    loadSourceFile,
    setPdfPage,
    sourceTarget,
    makePlan,
    renderPreview,
    generatePdf,
    downloadBlob,
  });
})(window);
