/**
 * Bind — a local-first document merger for Google Apps Script.
 *
 * The server only serves the HTML shell. Every file the user opens is read,
 * converted, previewed and merged inside the browser. Nothing is uploaded.
 */

/**
 * Optional favicon.
 *
 * 1. Upload `bind-logo.png` (in this project folder) to Google Drive.
 * 2. Share it with "Anyone with the link" (Viewer is enough).
 * 3. Paste either the file ID or the full share link below.
 * 4. Redeploy the web app.
 *
 * Leave it blank to use the embedded Bind logo instead.
 */
const FAVICON_DRIVE_FILE_ID = '';

const EMBEDDED_FAVICON = 'data:image/png;base64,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#.png';



function driveFileId(value) {
  const text = String(value || '').trim();
  if (!text) return '';
  const pathMatch = text.match(/\/d\/([^/?#]+)/);
  if (pathMatch) return pathMatch[1];
  const queryMatch = text.match(/[?&]id=([^&#]+)/);
  if (queryMatch) return queryMatch[1];
  return text;
}

function ensureWordLayout(output) {
  try {
    let html = output.getContent();
    let layout = '';
    const layoutNames = ['DocxLayout', 'DocxLayout.html'];
    for (const name of layoutNames) {
      try {
        layout = include(name);
      } catch (error) {
        layout = '';
      }
      if (layout) break;
    }
    if (!layout || layout.indexOf('window.BindDocxLayout') === -1) return output;

    const scriptMatch = layout.match(/<script\b[^>]*>([\s\S]*?)<\/script>/i);
    const openScript = layout.match(/<script\b[^>]*>/i);
    const styleMatch = layout.match(/<style\b[^>]*>([\s\S]*?)<\/style>/i);
    const layoutScript = scriptMatch
      ? scriptMatch[1]
      : (openScript ? layout.slice(openScript.index + openScript[0].length) : '');
    if (layoutScript.indexOf('window.BindDocxLayout') === -1) return output;
    const layoutStyle = styleMatch ? '<style>' + styleMatch[1] + '</style>' : '';

    let injection = '';
    if (!/<script[^>]+docx-preview/i.test(html)) {
      injection += '<script src="https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js"></script>';
      injection += '<script src="https://cdn.jsdelivr.net/npm/docx-preview@0.4.1/dist/docx-preview.min.js"></script>';
    }
    if (!/<script[^>]+fontkit/i.test(html)) {
      injection += '<script src="https://cdn.jsdelivr.net/npm/@pdf-lib/fontkit@1.1.1/dist/fontkit.umd.min.js"></script>';
    }
    injection += layoutStyle;
    injection += '<script>if (!window.BindDocxLayout) { window.__bindLayoutInjected = true;' + layoutScript + '}</script>';

    const appMarker = '<!-- BIND_APP_START -->';
    if (html.indexOf(appMarker) !== -1) {
      html = html.replace(appMarker, injection + appMarker);
    } else if (/<body[^>]*>/i.test(html)) {
      html = html.replace(/<body([^>]*)>/i, '<body$1>' + injection);
    } else if (html.indexOf('</head>') !== -1) {
      html = html.replace('</head>', injection + '</head>');
    } else {
      return output;
    }
    return HtmlService.createHtmlOutput(html).setTitle('Bind · Document Merger');
  } catch (error) {
    console.warn('Bind: Word layout include check failed: ' + error);
    return output;
  }
}

function doGet() {
  const output = ensureWordLayout(HtmlService.createTemplateFromFile('Index')
    .evaluate()
    .setTitle('Bind · Document Merger'));

  const faviconId = driveFileId(FAVICON_DRIVE_FILE_ID);
  const faviconUrl = faviconId
    ? 'https://drive.google.com/uc?id=' + encodeURIComponent(faviconId) + '&.png'
    : EMBEDDED_FAVICON;

  try {
    output.setFaviconUrl(faviconUrl);
  } catch (error) {
    console.warn('Bind favicon could not be set: ' + error);
    if (faviconId) {
      try {
        output.setFaviconUrl(EMBEDDED_FAVICON);
      } catch (fallbackError) {
        console.warn('Bind fallback favicon could not be set: ' + fallbackError);
      }
    }
  }

  return output;
}

/**
 * Run this from the Apps Script editor to diagnose a Drive favicon.
 * It prints the URL used and whether it can be fetched publicly.
 */
function testFavicon() {
  const id = driveFileId(FAVICON_DRIVE_FILE_ID);
  Logger.log('Favicon link: ' + doGet().getFaviconUrl());
  if (!id) {
    Logger.log('No Drive ID set — using the embedded logo.');
    return;
  }
  const url = 'https://drive.google.com/uc?id=' + encodeURIComponent(id) + '&.png';
  Logger.log('Drive URL: ' + url);
  try {
    const response = UrlFetchApp.fetch(url, {
      followRedirects: true,
      muteHttpExceptions: true
    });
    Logger.log(
      'HTTP ' + response.getResponseCode() +
      ' · ' + response.getContentType() +
      ' · ' + response.getBlob().getBytes().length + ' bytes'
    );
    if (response.getResponseCode() !== 200) {
      Logger.log('The file is not publicly readable. Share it with "Anyone with the link".');
    }
  } catch (error) {
    Logger.log('Could not fetch the favicon: ' + error);
  }
}

/**
 * Used by the HTML templates to inline CSS and client-side JavaScript.
 * @param {string} filename
 * @return {string}
 */
function include(filename) {
  return HtmlService.createHtmlOutputFromFile(filename).getContent();
}
