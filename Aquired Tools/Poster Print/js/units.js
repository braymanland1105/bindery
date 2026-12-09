/* units.js — classic-script build, no modules, no server. */
(function (global) {
  "use strict";
  global.PosterKit = global.PosterKit || {};

/**
 * Unit helpers.
 *
 * The original tool does every geometric calculation in millimetres and only
 * converts at the edges (form fields, PDF points, device pixels). Keeping the
 * same rule here avoids rounding drift in the tiling maths.
 */

const MM_PER_INCH = 25.4;
const PT_PER_INCH = 72;
const PT_PER_MM = PT_PER_INCH / MM_PER_INCH;

const UNIT_LABEL = { mm: "mm", cm: "cm", in: "in" };

const UNIT_STEP = { mm: 0.5, cm: 0.1, in: 0.125 };

const mmToPt = (mm) => mm * PT_PER_MM;
const ptToMm = (pt) => pt / PT_PER_MM;
const mmToIn = (mm) => mm / MM_PER_INCH;
const inToMm = (inches) => inches * MM_PER_INCH;

function toUnit(mm, unit) {
  if (unit === "cm") return mm / 10;
  if (unit === "in") return mm / MM_PER_INCH;
  return mm;
}

function fromUnit(value, unit) {
  if (unit === "cm") return value * 10;
  if (unit === "in") return value * MM_PER_INCH;
  return value;
}

/** Decimal places used by the original UI for each unit. */
function unitDigits(unit) {
  if (unit === "in") return 2;
  if (unit === "cm") return 1;
  return 1;
}

function formatLength(mm, unit, digits = unitDigits(unit)) {
  const value = toUnit(mm, unit);
  const factor = 10 ** digits;
  return String(Math.round(value * factor) / factor);
}

  Object.assign(global.PosterKit, {
    MM_PER_INCH,
    PT_PER_INCH,
    PT_PER_MM,
    UNIT_LABEL,
    UNIT_STEP,
    mmToPt,
    ptToMm,
    mmToIn,
    inToMm,
    toUnit,
    fromUnit,
    unitDigits,
    formatLength,
  });
})(window);
