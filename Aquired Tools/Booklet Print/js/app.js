/* app.js — UI wiring for the standalone booklet maker. */
(function () {
  "use strict";

  var MAX_FILE_BYTES = 500 * 1024 * 1024;
  var MAX_PREVIEW_SHEETS = 8;

  var state = {
    file: null,
    data: null,
    pageCount: 0,
    plan: null,
    downloadUrl: null,
    loadToken: 0,
    generating: false,
  };

  function $(id) {
    return document.getElementById(id);
  }

  var els = {
    dropZone: $("drop-zone"),
    fileInput: $("file"),
    fileCard: $("file-card"),
    fileName: $("file-name"),
    fileMeta: $("file-meta"),
    changeFile: $("change-file"),
    settings: $("settings"),
    generate: $("generate"),
    progress: $("progress"),
    progressFill: $("progress-fill"),
    progressLabel: $("progress-label"),
    error: $("error"),
    success: $("success"),
    successText: $("success-text"),
    download: $("download"),
    startOver: $("start-over"),
    preview: $("preview"),
    previewNote: $("preview-note"),
    sheetRadios: document.querySelectorAll('input[name="sheet-size"]'),
  };

  function formatBytes(bytes) {
    if (!bytes) return "0 B";
    var units = ["B", "KB", "MB", "GB"];
    var i = Math.floor(Math.log(bytes) / Math.log(1024));
    var value = parseFloat((bytes / Math.pow(1024, i)).toFixed(1));
    return value + " " + units[i];
  }

  function baseName(name) {
    return String(name || "document")
      .replace(/\.pdf$/i, "")
      .replace(/[\\/:*?"<>|]+/g, "-")
      .trim() || "document";
  }

  function isPdf(file) {
    return (
      file &&
      (file.type === "application/pdf" || /\.pdf$/i.test(file.name || ""))
    );
  }

  function selectedSheetSize() {
    for (var i = 0; i < els.sheetRadios.length; i++) {
      if (els.sheetRadios[i].checked) return els.sheetRadios[i].value;
    }
    return "A4";
  }

  function showError(message) {
    els.error.textContent = message;
    els.error.hidden = false;
  }

  function clearError() {
    els.error.textContent = "";
    els.error.hidden = true;
  }

  function revokeDownload() {
    if (state.downloadUrl) {
      URL.revokeObjectURL(state.downloadUrl);
      state.downloadUrl = null;
    }
    els.download.removeAttribute("href");
  }

  function clearOutput() {
    revokeDownload();
    els.success.hidden = true;
    clearError();
    els.progress.hidden = true;
    els.progressFill.style.width = "0%";
    els.progressLabel.textContent = "";
  }

  function setProgress(percent, label) {
    var value = Math.max(0, Math.min(100, percent));
    els.progress.hidden = false;
    els.progressFill.style.width = value + "%";
    els.progressLabel.textContent = label;
    var bar = els.progress.querySelector('[role="progressbar"]');
    if (bar) bar.setAttribute("aria-valuenow", String(value));
  }

  function setGenerating(generating) {
    state.generating = generating;
    els.generate.disabled = generating;
    els.generate.textContent = generating
      ? "Building booklet…"
      : "Create booklet PDF";
  }

  function resetFile() {
    state.loadToken++;
    state.file = null;
    state.data = null;
    state.pageCount = 0;
    state.plan = null;
    clearOutput();
    setGenerating(false);
    els.fileCard.hidden = true;
    els.settings.hidden = true;
    els.generate.hidden = true;
    els.preview.innerHTML =
      '<p class="muted">Choose a PDF to see its imposition.</p>';
    els.previewNote.hidden = true;
    els.fileInput.value = "";
  }

  function pageLabel(index) {
    return index < state.pageCount ? "Page " + (index + 1) : "Blank";
  }

  function makeHalf(index, slot) {
    var half = document.createElement("div");
    half.className = "half" + (slot === 0 ? " half-left" : " half-right");
    if (index >= state.pageCount) half.className += " is-blank";

    var span = document.createElement("span");
    span.textContent = pageLabel(index);
    half.appendChild(span);

    if (index < state.pageCount) {
      var small = document.createElement("small");
      small.textContent = slot === 0 ? "left" : "right";
      half.appendChild(small);
    }

    return half;
  }

  function makeSideCaption(sheetNumber, sideName) {
    var caption = document.createElement("figcaption");
    caption.textContent = "Sheet " + sheetNumber + " · " + sideName;
    return caption;
  }

  function makeSide(sheetNumber, sideName, pair) {
    var figure = document.createElement("figure");
    figure.className = "sheet-side";

    var paper = document.createElement("div");
    paper.className = "sheet-paper";
    paper.appendChild(makeHalf(pair[0], 0));
    paper.appendChild(makeHalf(pair[1], 1));

    figure.appendChild(paper);
    figure.appendChild(makeSideCaption(sheetNumber, sideName));
    return figure;
  }

  function renderPreview() {
    var plan = state.plan;
    els.preview.innerHTML = "";
    els.previewNote.hidden = true;

    if (!plan || !plan.sheets.length) {
      els.preview.innerHTML =
        '<p class="muted">Choose a PDF to see its imposition.</p>';
      return;
    }

    var physicalCount = Math.min(
      plan.physicalSheets,
      MAX_PREVIEW_SHEETS
    );

    for (var i = 0; i < physicalCount; i++) {
      var front = plan.sheets[i * 2];
      var back = plan.sheets[i * 2 + 1];

      if (front) els.preview.appendChild(makeSide(i + 1, "front", front));
      if (back) els.preview.appendChild(makeSide(i + 1, "back", back));
    }

    if (plan.physicalSheets > physicalCount) {
      els.previewNote.hidden = false;
      els.previewNote.textContent =
        "Showing the first " +
        physicalCount +
        " of " +
        plan.physicalSheets +
        " sheets.";
    }
  }

  function renderFileCard() {
    var plan = state.plan;
    els.fileName.textContent = state.file.name;
    els.fileMeta.textContent =
      formatBytes(state.file.size) +
      " · " +
      plan.pageCount +
      (plan.pageCount === 1 ? " page" : " pages") +
      " → " +
      plan.paddedPageCount +
      " padded pages · " +
      plan.physicalSheets +
      (plan.physicalSheets === 1 ? " sheet" : " sheets") +
      " (" +
      plan.sides +
      " printed sides)";
    els.fileCard.hidden = false;
    els.settings.hidden = false;
    els.generate.hidden = false;
  }

  async function readFile(file) {
    if (!isPdf(file)) {
      showError("Please choose a PDF file.");
      return;
    }

    if (file.size > MAX_FILE_BYTES) {
      showError(
        "This file is larger than " +
          formatBytes(MAX_FILE_BYTES) +
          ". Choose a smaller PDF."
      );
      return;
    }

    var token = ++state.loadToken;
    setGenerating(false);
    clearOutput();
    els.fileCard.hidden = true;
    els.settings.hidden = true;
    els.generate.hidden = true;
    els.preview.innerHTML = '<p class="muted">Reading the PDF…</p>';

    try {
      var buffer = await file.arrayBuffer();
      var doc = await window.PDFLib.PDFDocument.load(buffer, {
        ignoreEncryption: true,
      });
      var pageCount = doc.getPageCount();

      if (token !== state.loadToken) return;
      if (!pageCount) throw new Error("The PDF does not contain any pages.");

      state.file = file;
      state.data = buffer;
      state.pageCount = pageCount;
      state.plan = window.BookletKit.plan(pageCount);

      renderFileCard();
      renderPreview();
    } catch (error) {
      if (token !== state.loadToken) return;
      resetFile();
      showError(
        "Could not read this PDF. It may be corrupt or password-protected." +
          (error && error.message ? " (" + error.message + ")" : "")
      );
    }
  }

  async function generate() {
    if (!state.data || !state.plan || state.generating) return;

    var token = state.loadToken;
    clearOutput();
    setGenerating(true);
    setProgress(0, "Preparing…");

    try {
      var bytes = await window.BookletKit.createBookletPdf({
        data: state.data,
        sheetSize: selectedSheetSize(),
        onProgress: function (percent, side, totalSides) {
          setProgress(
            percent,
            "Building printed side " + side + " of " + totalSides + "…"
          );
        },
      });

      if (token !== state.loadToken) return;

      var blob = new Blob([bytes], { type: "application/pdf" });
      revokeDownload();
      state.downloadUrl = URL.createObjectURL(blob);

      els.download.href = state.downloadUrl;
      els.download.download = "booklet-" + baseName(state.file.name) + ".pdf";
      els.successText.textContent =
        "Booklet ready: " +
        state.plan.physicalSheets +
        (state.plan.physicalSheets === 1 ? " sheet" : " sheets") +
        ". Print double-sided (flip on short edge), then fold.";
      els.success.hidden = false;
      setProgress(100, "Done.");
      setGenerating(false);

      // Start the download now; the link above remains available if the
      // browser blocks automatic downloads.
      els.download.click();
    } catch (error) {
      if (token !== state.loadToken) return;
      setGenerating(false);
      els.progress.hidden = true;
      showError(
        "Could not create the booklet. " +
          (error && error.message ? error.message : "Please try again.")
      );
    }
  }

  function wireDropZone() {
    var dragDepth = 0;

    els.dropZone.addEventListener("click", function (event) {
      if (event.target.closest("button")) return;
      els.fileInput.value = "";
      els.fileInput.click();
    });

    els.dropZone.addEventListener("keydown", function (event) {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        els.fileInput.value = "";
        els.fileInput.click();
      }
    });

    els.dropZone.addEventListener("dragenter", function (event) {
      event.preventDefault();
      dragDepth++;
      els.dropZone.classList.add("is-dragging");
    });

    els.dropZone.addEventListener("dragover", function (event) {
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
    });

    els.dropZone.addEventListener("dragleave", function (event) {
      event.preventDefault();
      dragDepth = Math.max(0, dragDepth - 1);
      if (!dragDepth) els.dropZone.classList.remove("is-dragging");
    });

    els.dropZone.addEventListener("drop", function (event) {
      event.preventDefault();
      dragDepth = 0;
      els.dropZone.classList.remove("is-dragging");
      var files = event.dataTransfer && event.dataTransfer.files;
      if (files && files.length) readFile(files[0]);
    });

    els.fileInput.addEventListener("change", function () {
      if (els.fileInput.files && els.fileInput.files[0]) {
        readFile(els.fileInput.files[0]);
      }
    });
  }

  function wireControls() {
    els.changeFile.addEventListener("click", function () {
      els.fileInput.value = "";
      els.fileInput.click();
    });

    els.generate.addEventListener("click", generate);
    els.startOver.addEventListener("click", resetFile);

    for (var i = 0; i < els.sheetRadios.length; i++) {
      els.sheetRadios[i].addEventListener("change", function () {
        if (!state.generating) clearOutput();
      });
    }
  }

  function init() {
    if (!window.PDFLib || !window.BookletKit) {
      showError("The PDF library did not load. Check the vendor folder.");
      return;
    }
    wireDropZone();
    wireControls();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
