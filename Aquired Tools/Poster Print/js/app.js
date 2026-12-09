/* app.js — classic-script build, no modules, no server. */
(function (global) {
  "use strict";
  global.PosterKit = global.PosterKit || {};
  const {
    DEFAULT_MARGIN_MM,
    DEFAULT_OVERLAP_MM,
    PAPER_SIZES,
    TARGET_SIZES,
    imageDpi,
    DOT_SPACINGS_MM,
    HALFTONE_ANGLES,
    HALFTONE_SHAPES,
    downloadBlob,
    generatePdf,
    loadSourceFile,
    makePlan,
    renderPreview,
    setPdfPage,
    sourceTarget,
    UNIT_STEP,
    formatLength,
    fromUnit,
    toUnit,
  } = global.PosterKit;
  const pdfjsLib = global.pdfjsLib;

const $ = (id) => document.getElementById(id);

const state = {
  unit: "mm",
  targetSlug: "a1",
  customW: 700,
  customH: 1000,
  paperSlug: "a4",
  margin: DEFAULT_MARGIN_MM,
  overlap: DEFAULT_OVERLAP_MM,
  fitMode: "fit",
  dpi: 150,
  marks: true,
  effect: "none",
  pitch: 8,
  style: {
    shape: "circle",
    angle: 0,
    contrast: 1,
    invert: false,
  },
  vector: true,
  source: null,
  busy: false,
};

let previewToken = 0;
let previewTimer = 0;

/* ------------------------------------------------------------------ *
 * Selects and unit display
 * ------------------------------------------------------------------ */

function fillPaperOptions() {
  const select = $("paper");
  select.replaceChildren(
    ...Object.values(PAPER_SIZES).map((paper) => {
      const option = document.createElement("option");
      option.value = paper.slug;
      option.textContent = paper.name;
      return option;
    }),
  );
  select.value = state.paperSlug;
}

function renderTargetOptions() {
  const select = $("target");
  const previous = state.targetSlug;
  const options = [];

  if (state.source?.kind === "pdf") {
    const source = sourceTarget(state.source);
    const option = document.createElement("option");
    option.value = "source";
    option.textContent = source.name;
    options.push(option);
  }

  for (const target of Object.values(TARGET_SIZES)) {
    const option = document.createElement("option");
    option.value = target.slug;
    option.textContent = target.name;
    options.push(option);
  }

  const custom = document.createElement("option");
  custom.value = "custom";
  custom.textContent = "Custom size…";
  options.push(custom);

  select.replaceChildren(...options);
  const values = new Set(options.map((option) => option.value));
  if (!values.has(previous)) {
    state.targetSlug = "a1";
  }
  if (state.targetSlug === "source" && state.source?.kind !== "pdf") {
    state.targetSlug = "a1";
  }
  select.value = state.targetSlug;
}

function renderPitchOptions() {
  const select = $("pitch");
  const options = DOT_SPACINGS_MM.map((mm) => {
    const option = document.createElement("option");
    option.value = String(mm);
    option.textContent = `${formatLength(mm, state.unit)} ${state.unit}`;
    return option;
  });
  select.replaceChildren(...options);
  if (!DOT_SPACINGS_MM.includes(state.pitch)) state.pitch = 8;
  select.value = String(state.pitch);
}

function syncUnitDisplay() {
  document
    .querySelectorAll(".unit-label")
    .forEach((node) => (node.textContent = state.unit));

  const digits = state.unit === "in" ? 2 : 1;
  $("margin").step = String(UNIT_STEP[state.unit]);
  $("overlap").step = String(UNIT_STEP[state.unit]);
  $("custom-width").step = String(UNIT_STEP[state.unit]);
  $("custom-height").step = String(UNIT_STEP[state.unit]);

  $("margin").value = formatLength(state.margin, state.unit, digits);
  $("overlap").value = formatLength(state.overlap, state.unit, digits);
  $("custom-width").value = formatLength(state.customW, state.unit, digits);
  $("custom-height").value = formatLength(state.customH, state.unit, digits);
  renderPitchOptions();
}

/* ------------------------------------------------------------------ *
 * State readers
 * ------------------------------------------------------------------ */

function currentTarget() {
  if (state.targetSlug === "source") {
    const source = sourceTarget(state.source);
    if (source) return { slug: "source", w: source.w, h: source.h };
    state.targetSlug = "a1";
  }
  if (state.targetSlug === "custom") {
    return { slug: "custom", w: state.customW, h: state.customH };
  }
  const target = TARGET_SIZES[state.targetSlug] ?? TARGET_SIZES.a1;
  return { slug: target.slug, w: target.w, h: target.h };
}

function currentPlan() {
  const target = currentTarget();
  const paper = PAPER_SIZES[state.paperSlug] ?? PAPER_SIZES.a4;
  return makePlan({
    source: state.source,
    targetW: target.w,
    targetH: target.h,
    paperW: paper.w,
    paperH: paper.h,
    margin: state.margin,
    overlap: state.overlap,
    fitMode: state.fitMode,
  });
}

function halftoneStyle() {
  return {
    shape: state.style.shape,
    angle: state.style.angle,
    contrast: state.style.contrast,
    invert: state.style.invert,
  };
}

/* ------------------------------------------------------------------ *
 * UI updates
 * ------------------------------------------------------------------ */

function updateCustomVisibility() {
  $("custom-size").hidden = state.targetSlug !== "custom";
  $("target-note").hidden = state.targetSlug !== "source";
  if (state.targetSlug === "source") {
    $("target-note").textContent =
      "The PDF is tiled at its own size, 100%: a 100 mm line in it measures 100 mm on the assembled sheets.";
  }
}

function updateEffectVisibility() {
  const halftone = state.effect !== "none";
  $("pitch-row").hidden = !halftone;
  $("halftone-style").hidden = !halftone;
  $("vector-row").hidden = halftone || state.source?.kind !== "pdf";

  const note = $("vector-hint");
  note.hidden =
    halftone ||
    state.source?.kind !== "pdf" ||
    !state.vector ||
    state.source.rotated;

  if (state.source?.kind === "pdf") {
    if (state.source.rotated) {
      state.vector = false;
      note.textContent =
        "This PDF page is rotated or uses a custom unit size, so it is tiled as an image at the output DPI.";
    } else {
      note.textContent =
        "Each sheet is cut from your original PDF, so text and lines stay vector. The output DPI is not used.";
    }
  }

  $("vector").checked = state.vector;
  $("vector").disabled = state.source?.rotated === true;
}

function updateFileInfo() {
  const info = $("file-info");
  const pageRow = $("pdf-page-row");

  if (!state.source) {
    info.hidden = true;
    pageRow.hidden = true;
    return;
  }

  info.hidden = false;
  const title = document.createElement("strong");
  title.textContent = state.source.name;
  const detail = document.createElement("span");

  if (state.source.kind === "image") {
    const dpi = imageDpi(state.source, currentPlan());
    detail.textContent = `${state.source.width} × ${state.source.height} px${
      dpi ? ` · ≈ ${dpi} DPI at this poster size` : ""
    }`;
    pageRow.hidden = true;
  } else {
    detail.textContent = `PDF page ${state.source.pageNumber} of ${state.source.pages} — ${state.source.widthMm.toFixed(
      1,
    )} × ${state.source.heightMm.toFixed(1)} mm${
      state.source.rotated ? " · rotated / custom unit: raster path" : ""
    }`;
    pageRow.hidden = state.source.pages <= 1;
    $("pdf-page").max = String(state.source.pages);
    $("pdf-page").value = String(state.source.pageNumber);
  }

  info.replaceChildren(title, detail);
}

function updateResult() {
  const result = $("result");
  const plan = currentPlan();

  if (!plan) {
    result.innerHTML =
      '<p class="warning">The margin and overlap leave no printable area on this paper size. Reduce one of them.</p>';
    return;
  }

  const target = currentTarget();
  const targetLine = `${formatLength(target.w, state.unit)} × ${formatLength(
    target.h,
    state.unit,
  )} ${state.unit}`;
  const printable = `${formatLength(plan.printableW, state.unit)} × ${formatLength(
    plan.printableH,
    state.unit,
  )} ${state.unit}`;
  const coverage = `${formatLength(
    plan.printableW - state.overlap,
    state.unit,
  )} × ${formatLength(plan.printableH - state.overlap, state.unit)} ${state.unit}`;

  result.innerHTML = `
    <p class="panel-label">Result</p>
    <p class="sheets">${plan.sheets} sheet${plan.sheets === 1 ? "" : "s"}</p>
    <div class="result-line"><span>Target</span><strong>${targetLine}</strong></div>
    <div class="result-line"><span>Grid</span><strong>${plan.cols} × ${plan.rows}</strong></div>
    <div class="result-line"><span>Tile orientation</span><strong>${
      plan.orientation === "portrait" ? "Portrait" : "Landscape"
    }</strong></div>
    <div class="result-line"><span>Printable per tile</span><strong>${printable}</strong></div>
    <div class="result-line"><span>Coverage per inner tile</span><strong>${coverage}</strong></div>
  `;
}

function updateGenerateButton() {
  const plan = currentPlan();
  const button = $("generate");
  if (state.busy) return;
  button.disabled = !state.source || !plan;
  button.textContent = plan
    ? `Generate tiled PDF (${plan.sheets} page${plan.sheets === 1 ? "" : "s"})`
    : "Generate tiled PDF";
}

function schedulePreview() {
  clearTimeout(previewTimer);
  previewTimer = window.setTimeout(renderPreviewUI, 120);
}

async function renderPreviewUI() {
  const token = ++previewToken;
  const plan = currentPlan();
  const preview = $("preview");
  const caption = $("preview-caption");

  if (!plan) {
    preview.innerHTML =
      '<p class="muted">Adjust the settings to see a preview.</p>';
    caption.textContent = "";
    return;
  }

  try {
    const canvas = await renderPreview(state.source, plan, 560, {
      effect: state.effect,
      style: halftoneStyle(),
      pitch: state.pitch,
    });
    if (token !== previewToken || !canvas) return;
    preview.replaceChildren(canvas);
    caption.textContent = `Dashed lines are tile joints. Each joint hides a ${formatLength(
      state.overlap,
      state.unit,
    )} ${state.unit} overlap.${
      state.source ? " Your artwork is shown where it will land on the poster." : ""
    }`;
  } catch (error) {
    if (token !== previewToken) return;
    preview.innerHTML = `<p class="warning">${escapeHtml(
      error.message || "The preview could not be rendered.",
    )}</p>`;
    caption.textContent = "";
  }
}

function updateAll() {
  updateCustomVisibility();
  updateEffectVisibility();
  updateFileInfo();
  updateResult();
  updateGenerateButton();
  schedulePreview();
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/* ------------------------------------------------------------------ *
 * Events
 * ------------------------------------------------------------------ */

function bindNumberField(id, min, max, key) {
  const input = $(id);
  input.addEventListener("input", () => {
    const value = Number(input.value);
    if (!Number.isFinite(value)) return;
    const mm = fromUnit(value, state.unit);
    if (mm < min || mm > max) return;
    state[key] = mm;
    updateResult();
    updateGenerateButton();
    schedulePreview();
  });
  input.addEventListener("change", () => {
    const value = Number(input.value);
    const mm = Number.isFinite(value)
      ? Math.min(max, Math.max(min, fromUnit(value, state.unit)))
      : state[key];
    state[key] = mm;
    input.value = formatLength(mm, state.unit, state.unit === "in" ? 2 : 1);
    updateResult();
    updateGenerateButton();
    schedulePreview();
  });
}

function bindSelect(id, key, transform = (value) => value) {
  const select = $(id);
  select.addEventListener("change", () => {
    state[key] = transform(select.value);
    updateAll();
  });
}

function bindCheckbox(id, key) {
  const input = $(id);
  input.addEventListener("change", () => {
    state[key] = input.checked;
    updateAll();
  });
}

function setBusy(busy) {
  state.busy = busy;
  const button = $("generate");
  button.disabled = busy || !state.source || !currentPlan();
  if (!busy) updateGenerateButton();
}

function showError(message) {
  const error = $("error");
  error.hidden = !message;
  error.textContent = message || "";
}

function showDone(message) {
  const done = $("done");
  done.hidden = !message;
  done.textContent = message || "";
}

async function onFileChange(event) {
  const file = event.target.files?.[0];
  event.target.value = "";
  if (!file) return;

  showError("");
  showDone("");
  setBusy(true);
  $("progress").hidden = false;
  $("progress-bar").style.width = "0%";
  $("progress-label").textContent = "Reading file…";

  try {
    const source = await loadSourceFile(file, pdfjsLib);
    state.source = source;
    state.vector = source.kind === "pdf" && !source.rotated;

    if (source.kind === "pdf") {
      $("pdf-page").max = String(source.pages);
      $("pdf-page").value = "1";
    }
    if (state.targetSlug === "source" && source.kind !== "pdf") {
      state.targetSlug = "a1";
    }

    renderTargetOptions();
    updateAll();
    $("progress-label").textContent = "File ready.";
  } catch (error) {
    state.source = null;
    showError(error.message || "The file could not be read.");
    $("progress-label").textContent = "";
    $("progress-bar").style.width = "0%";
    updateAll();
  } finally {
    setBusy(false);
  }
}

async function onPdfPageChange() {
  if (!state.source || state.source.kind !== "pdf" || state.busy) return;
  const page = Math.min(
    state.source.pages,
    Math.max(1, Math.round(Number($("pdf-page").value) || 1)),
  );
  try {
    state.source = await setPdfPage(state.source, page);
    renderTargetOptions();
    updateAll();
  } catch (error) {
    showError(error.message || "That page could not be read.");
  }
}

async function onGenerate() {
  if (state.busy) return;
  const plan = currentPlan();
  if (!state.source) {
    showError("Choose an image or PDF first.");
    return;
  }
  if (!plan) {
    showError("Adjust the size and paper so a grid fits.");
    return;
  }

  showError("");
  showDone("");
  setBusy(true);
  $("progress").hidden = false;
  $("progress-bar").style.width = "0%";
  $("progress-label").textContent = "Preparing…";

  const updateProgress = ({ tile, total, phase }) => {
    const percent = total > 0 ? Math.round((tile / total) * 100) : 0;
    $("progress-bar").style.width = `${percent}%`;
    const bar = document.querySelector("#progress [role=progressbar]");
    bar.setAttribute("aria-valuenow", String(percent));
    $("progress-label").textContent = phase;
  };

  try {
    const blob = await generatePdf({
      source: state.source,
      plan,
      dpi: state.dpi,
      marks: state.marks,
      effect: state.effect,
      style: halftoneStyle(),
      pitch: state.pitch,
      vector: state.vector,
      paperSlug: state.paperSlug,
      onProgress: updateProgress,
    });

    const suffix = state.effect !== "none" ? "-halftone" : "";
    const name = `poster-${plan.cols}x${plan.rows}-tiles${suffix}.pdf`;
    downloadBlob(blob, name);
    updateProgress({ tile: plan.sheets, total: plan.sheets, phase: "Done." });
    showDone(
      `Downloaded ${name} — a ${(blob.size / 1024 / 1024).toFixed(1)} MB PDF.`,
    );
  } catch (error) {
    showError(error.message || "The tiles could not be built.");
    $("progress-label").textContent = "";
    $("progress-bar").style.width = "0%";
  } finally {
    setBusy(false);
  }
}

/* ------------------------------------------------------------------ *
 * Init
 * ------------------------------------------------------------------ */

function init() {
  fillPaperOptions();
  renderTargetOptions();
  syncUnitDisplay();

  $("unit").addEventListener("change", () => {
    state.unit = $("unit").value;
    syncUnitDisplay();
    updateAll();
  });
  $("paper").addEventListener("change", () => {
    state.paperSlug = $("paper").value;
    updateAll();
  });
  $("target").addEventListener("change", () => {
    state.targetSlug = $("target").value;
    updateAll();
  });
  $("fit").addEventListener("change", () => {
    state.fitMode = $("fit").value;
    updateAll();
  });
  $("dpi").addEventListener("change", () => {
    state.dpi = Number($("dpi").value);
    updateAll();
  });
  $("marks").addEventListener("change", () => {
    state.marks = $("marks").checked;
  });
  $("effect").addEventListener("change", () => {
    state.effect = $("effect").value;
    updateAll();
  });
  $("pitch").addEventListener("change", () => {
    state.pitch = Number($("pitch").value);
    updateAll();
  });
  $("h-shape").addEventListener("change", () => {
    state.style.shape = $("h-shape").value;
    updateAll();
  });
  $("h-angle").addEventListener("change", () => {
    state.style.angle = Number($("h-angle").value);
    updateAll();
  });
  $("h-contrast").addEventListener("change", () => {
    state.style.contrast = Number($("h-contrast").value);
    updateAll();
  });
  $("h-invert").addEventListener("change", () => {
    state.style.invert = $("h-invert").checked;
    updateAll();
  });
  $("vector").addEventListener("change", () => {
    state.vector = $("vector").checked;
    updateAll();
  });
  $("file").addEventListener("change", onFileChange);
  $("pdf-page").addEventListener("change", onPdfPageChange);
  $("generate").addEventListener("click", onGenerate);

  bindNumberField("margin", 0, 20, "margin");
  bindNumberField("overlap", 0, 40, "overlap");
  bindNumberField("custom-width", 20, 5000, "customW");
  bindNumberField("custom-height", 20, 5000, "customH");

  // Halftone selects that are built from constants.
  const shapeSelect = $("h-shape");
  shapeSelect.replaceChildren(
    ...HALFTONE_SHAPES.map((shape, index) => {
      const option = document.createElement("option");
      option.value = shape;
      option.textContent = ["Dots", "Squares", "Lines"][index];
      return option;
    }),
  );
  const angleSelect = $("h-angle");
  angleSelect.replaceChildren(
    ...HALFTONE_ANGLES.map((angle) => {
      const option = document.createElement("option");
      option.value = String(angle);
      option.textContent = `${angle}°`;
      return option;
    }),
  );

  updateAll();
}

init();
})(window);
