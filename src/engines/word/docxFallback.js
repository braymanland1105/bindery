/* Ported from the original Bind compact Word converter. */

/**
 * Bind's Word → PDF entry point.
 *
 * DocxLayout.html performs the high-fidelity layout with docx-preview and
 * pdf-lib. This file keeps the compact Mammoth/pdfmake converter as a
 * fallback for documents the layout engine cannot handle. Both paths produce
 * real, selectable PDF text rather than screenshots of Word pages.
 */
(function () {
  'use strict';

  var PAGE_BREAK = '__BIND_PAGE_BREAK__';
  var MAX_PAGE_POINTS = 2200;

  function decodeEntities(value) {
    return String(value)
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'")
      .replace(/&amp;/g, '&');
  }

  function extractXmlText(xml) {
    var parts = [];
    var pattern = /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/g;
    var match;
    while ((match = pattern.exec(xml))) parts.push(decodeEntities(match[1]));
    return parts.join(' ').replace(/\s+/g, ' ').trim();
  }

  function lastTag(xml, tagName) {
    var pattern = new RegExp('<' + tagName + '\\b[^>]*>', 'g');
    var match;
    var last = '';
    while ((match = pattern.exec(xml))) last = match[0];
    return last;
  }

  function numberAttr(tag, name) {
    if (!tag) return null;
    var match = tag.match(new RegExp('\\b' + name + '="(-?\\d+)"'));
    return match ? parseInt(match[1], 10) : null;
  }

  function readPageSetup(documentXml) {
    var sizeTag = lastTag(documentXml, 'w:pgSz');
    var marginTag = lastTag(documentXml, 'w:pgMar');
    var width = (numberAttr(sizeTag, 'w:w') || 12240) / 20;
    var height = (numberAttr(sizeTag, 'w:h') || 15840) / 20;
    if (width < 200 || width > MAX_PAGE_POINTS || height < 200 || height > MAX_PAGE_POINTS) {
      width = 612;
      height = 792;
    }
    var left = numberAttr(marginTag, 'w:left');
    var top = numberAttr(marginTag, 'w:top');
    var right = numberAttr(marginTag, 'w:right');
    var bottom = numberAttr(marginTag, 'w:bottom');
    return {
      width: width,
      height: height,
      margins: [
        (left === null ? 1440 : left) / 20,
        (top === null ? 1440 : top) / 20,
        (right === null ? 1440 : right) / 20,
        (bottom === null ? 1440 : bottom) / 20
      ]
    };
  }

  async function firstTextPart(zip, prefix) {
    var names = Object.keys(zip.files).filter(function (name) {
      return new RegExp('^word/' + prefix + '\\d*\\.xml$').test(name);
    }).sort();
    for (var i = 0; i < names.length; i += 1) {
      var file = zip.file(names[i]);
      if (!file) continue;
      var text = extractXmlText(await file.async('string'));
      if (text) return text;
    }
    return '';
  }

  function stripMarkerText(root) {
    var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null);
    var nodes = [];
    var node;
    while ((node = walker.nextNode())) {
      if (node.nodeValue.includes(PAGE_BREAK)) nodes.push(node);
    }
    nodes.forEach(function (textNode) {
      textNode.nodeValue = textNode.nodeValue.split(PAGE_BREAK).join('');
    });
  }

  function prepareHtml(html) {
    var container = document.createElement('div');
    container.innerHTML = html;
    var children = Array.prototype.slice.call(container.children);
    var hadMarker = children.map(function (element) {
      return element.textContent.indexOf(PAGE_BREAK) !== -1;
    });
    stripMarkerText(container);

    var output = document.createElement('div');
    var pendingBreak = false;
    children.forEach(function (element, index) {
      var empty = !element.textContent.trim() && !element.querySelector('img, svg, table, hr');
      if (hadMarker[index]) {
        if (empty) {
          pendingBreak = true;
          return;
        }
        output.appendChild(element);
        pendingBreak = true;
        return;
      }
      if (pendingBreak) {
        element.classList.add('bind-page-start');
        pendingBreak = false;
      }
      output.appendChild(element);
    });
    return output.innerHTML;
  }

  function fitImages(node, maxWidth, maxHeight) {
    if (Array.isArray(node)) {
      node.forEach(function (item) { fitImages(item, maxWidth, maxHeight); });
      return;
    }
    if (!node || typeof node !== 'object') return;
    if (node.image) {
      delete node.width;
      delete node.height;
      node.fit = [maxWidth, maxHeight];
    }
    Object.keys(node).forEach(function (key) {
      if (key !== 'image') fitImages(node[key], maxWidth, maxHeight);
    });
  }

  function markPageStarts(element, ret) {
    if (!element || !element.classList || !element.classList.contains('bind-page-start')) return ret;
    if (Array.isArray(ret)) {
      for (var i = 0; i < ret.length; i += 1) {
        if (ret[i] && typeof ret[i] === 'object' && !Array.isArray(ret[i])) {
          ret[i].pageBreak = 'before';
          break;
        }
      }
    } else if (ret && typeof ret === 'object') {
      ret.pageBreak = 'before';
    }
    return ret;
  }

  async function convertReflow(arrayBuffer, fileName, onProgress) {
    var progress = typeof onProgress === 'function' ? onProgress : function () {};
    if (!window.JSZip || !window.mammoth || !window.pdfMake || !window.htmlToPdfmake) {
      throw new Error('The Word conversion tools did not load.');
    }
    if (!window.pdfMake.vfs && window.vfs) window.pdfMake.vfs = window.vfs;

    progress(0.04, 'Reading the Word file…');
    var zip = await window.JSZip.loadAsync(arrayBuffer);
    var documentFile = zip.file('word/document.xml');
    if (!documentFile) throw new Error('This file is not a readable .docx document.');

    var documentXml = await documentFile.async('string');
    var setup = readPageSetup(documentXml);
    var header = await firstTextPart(zip, 'header');
    var footer = await firstTextPart(zip, 'footer');

    progress(0.16, 'Laying out the document…');
    zip.file('word/document.xml', documentXml.replace(/<w:br[^>]*w:type="page"[^>]*\/>/g, '<w:t>' + PAGE_BREAK + '</w:t>'));
    var markedBuffer = await zip.generateAsync({ type: 'arraybuffer' });

    var mammothResult = await window.mammoth.convertToHtml({ arrayBuffer: markedBuffer }, {
      styleMap: [
        "p[style-name='Title'] => h1.doc-title:fresh",
        "p[style-name='Subtitle'] => p.doc-subtitle:fresh",
        "p[style-name='Heading 1'] => h1:fresh",
        "p[style-name='Heading 2'] => h2:fresh",
        "p[style-name='Heading 3'] => h3:fresh",
        "p[style-name='Quote'] => blockquote:fresh"
      ]
    });

    progress(0.48, 'Building real PDF pages…');
    var html = prepareHtml(mammothResult.value);
    var contentWidth = setup.width - setup.margins[0] - setup.margins[2];
    var contentHeight = setup.height - setup.margins[1] - setup.margins[3];
    var content = window.htmlToPdfmake(html, {
      window: window,
      ignoreStyles: ['font-family'],
      tableAutoSize: true,
      collapseMargins: true,
      removeExtraBlanks: true,
      customTag: function (params) {
        return markPageStarts(params.element, params.ret);
      },
      defaultStyles: {
        h1: { bold: true, fontSize: 19, color: '#35546f', marginTop: 14, marginBottom: 6 },
        h2: { bold: true, fontSize: 15, color: '#35546f', marginTop: 12, marginBottom: 4 },
        h3: { bold: true, fontSize: 12.5, color: '#35546f', marginTop: 10, marginBottom: 3 },
        'doc-title': { bold: true, fontSize: 24, color: '#53779f', marginBottom: 10 },
        'doc-subtitle': { fontSize: 12, color: '#5c6878', marginBottom: 10 },
        p: { margin: [0, 0, 0, 6], lineHeight: 1.16 },
        table: { marginTop: 8, marginBottom: 10 },
        th: { bold: true, fillColor: '#eaf0f6' },
        blockquote: { italics: true, marginLeft: 18, color: '#5c6878' }
      }
    });
    fitImages(content, contentWidth, contentHeight);

    var definition = {
      content: content,
      pageSize: { width: setup.width, height: setup.height },
      pageMargins: setup.margins,
      defaultStyle: { font: 'Roboto', fontSize: 10.5, lineHeight: 1.16, color: '#20252b' },
      info: {
        title: String(fileName || 'Word document').replace(/\.docx$/i, ''),
        creator: 'Bind'
      }
    };
    if (header) {
      definition.header = {
        text: header,
        fontSize: 8,
        color: '#66707c',
        margin: [setup.margins[0], Math.max(10, setup.margins[1] - 32), setup.margins[2], 0]
      };
    }
    if (footer) {
      definition.footer = {
        text: footer,
        fontSize: 8,
        color: '#66707c',
        margin: [setup.margins[0], 0, setup.margins[2], Math.max(10, setup.margins[3] - 30)]
      };
    }

    progress(0.78, 'Packing the pages…');
    var pdf = window.pdfMake.createPdf(definition);
    var buffer = await new Promise(function (resolve, reject) {
      var settled = false;
      function done(data) {
        if (settled) return;
        settled = true;
        resolve(data);
      }
      function fail(error) {
        if (settled) return;
        settled = true;
        reject(error || new Error('The PDF could not be written.'));
      }
      try {
        pdf.getBuffer(done, fail);
      } catch (error) {
        fail(error);
      }
      setTimeout(function () {
        if (!settled) fail(new Error('The Word conversion took too long.'));
      }, 300000);
    });
    progress(1, 'Word document ready.');
    return { bytes: new Uint8Array(buffer), pageSetup: setup };
  }

  window.BindDocx = {
    convert: async function (arrayBuffer, fileName, onProgress) {
      var reached = 0.05;
      var report = function (fraction, detail) {
        if (typeof onProgress !== 'function') return;
        var value = Math.max(0, Math.min(1, Number(fraction) || 0));
        reached = Math.max(reached, 0.05 + value * 0.9);
        onProgress(reached, detail);
      };
      var layoutError = '';
      if (window.BindDocxLayout && typeof window.BindDocxLayout.convert === 'function') {
        try {
          var layoutBuffer = arrayBuffer && typeof arrayBuffer.slice === 'function' ? arrayBuffer.slice(0) : arrayBuffer;
          var layoutResult = await window.BindDocxLayout.convert(layoutBuffer, fileName, report);
          layoutResult.engine = 'layout';
          window.__bindLastWordEngine = 'layout';
          window.__bindLastWordError = '';
          return layoutResult;
        } catch (error) {
          layoutError = error && error.message ? error.message : String(error || 'The layout engine failed.');
          console.error('Bind: high-fidelity Word layout failed; using the compact converter.', error);
          var stage = document.getElementById('bindDocxStage');
          if (stage) stage.textContent = '';
        }
      } else {
        layoutError = 'The DocxLayout HTML file is not loaded.';
        console.error('Bind: DocxLayout is not loaded; using the compact Word converter.');
      }
      var fallbackResult = await convertReflow(arrayBuffer, fileName, report);
      fallbackResult.engine = 'reflow';
      fallbackResult.layoutError = layoutError || 'The high-fidelity layout engine was unavailable.';
      window.__bindLastWordEngine = 'reflow';
      window.__bindLastWordError = fallbackResult.layoutError;
      return fallbackResult;
    }
  };
})();


export {};
