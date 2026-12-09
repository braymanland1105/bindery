/* pdf-local.js — make pdf.js work from file:// with no server.
 *
 * pdf.js normally fetches its standard fonts and CMap files over HTTP. A file
 * opened with file:// has an opaque origin and cannot fetch neighbouring
 * files, so the same data is embedded in vendor/pdf-assets.js and supplied by
 * these two small factories.
 *
 * The pdf.js worker is handled differently: vendor/pdf.worker.min.js is loaded
 * as a normal classic script before pdf.min.js. That defines globalThis.pdfjsWorker,
 * which makes pdf.js use its main-thread "fake worker" path instead of trying
 * to start a Worker from file://.
 */
(function (global) {
  "use strict";

  const pdfjsLib = global.pdfjsLib;
  const assets = global.PDF_LOCAL_ASSETS || { fonts: {}, cmaps: {} };

  function base64ToBytes(base64) {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  }

  class LocalStandardFontDataFactory {
    constructor() {}

    async fetch({ filename }) {
      const data = assets.fonts[filename];
      if (!data) throw new Error("Missing embedded standard font: " + filename);
      return base64ToBytes(data);
    }
  }

  class LocalCMapReaderFactory {
    constructor(options = {}) {
      this.isCompressed = options.isCompressed !== false;
    }

    async fetch({ name }) {
      const key = name + (this.isCompressed ? ".bcmap" : "");
      const data = assets.cmaps[key];
      if (!data) throw new Error("Missing embedded CMap: " + key);
      return {
        cMapData: base64ToBytes(data),
        compressionType: this.isCompressed
          ? pdfjsLib.CMapCompressionType.BINARY
          : pdfjsLib.CMapCompressionType.NONE,
      };
    }
  }

  global.PosterKit = global.PosterKit || {};
  global.PosterKit.LocalStandardFontDataFactory = LocalStandardFontDataFactory;
  global.PosterKit.LocalCMapReaderFactory = LocalCMapReaderFactory;
})(window);
