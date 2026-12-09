import { expect, test } from '@playwright/test';
import fs from 'node:fs/promises';
import path from 'node:path';
import { PDFDocument, StandardFonts, degrees, rgb } from 'pdf-lib';
import JSZip from 'jszip';

const fixture = (name: string) => path.resolve('tmp', name);
const infoKeys = (doc: PDFDocument) =>
  (doc as unknown as { getInfoDict: () => { keys: () => unknown[] } }).getInfoDict().keys();

async function extractText(bytes: Uint8Array): Promise<string> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const pdfjs = (await import('pdfjs-dist/legacy/build/pdf.js')) as any;
  const doc = await pdfjs.getDocument({
    data: bytes,
    useWorkerFetch: false,
    isEvalSupported: false,
    useSystemFonts: true
  }).promise;
  const parts: string[] = [];
  for (let index = 1; index <= doc.numPages; index += 1) {
    const page = await doc.getPage(index);
    const content = await page.getTextContent();
    parts.push(content.items.map((item: { str?: string }) => item.str ?? '').join(' '));
  }
  await doc.destroy();
  return parts.join(' ');
}

test('home exposes every tool and the navigation rail', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.home-title')).toContainText('finished');
  await expect(page.getByRole('link', { name: 'Merge', exact: true }).first()).toBeVisible();
  await expect(page.getByRole('link', { name: 'Word', exact: true }).first()).toBeVisible();
  await expect(page.getByRole('link', { name: 'Optimize', exact: true }).first()).toBeVisible();
  await expect(page.getByRole('link', { name: 'Booklet', exact: true }).first()).toBeVisible();
  await expect(page.getByRole('link', { name: 'Poster', exact: true }).first()).toBeVisible();
  await expect(page.locator('.nav-rail')).toBeVisible();
});

test('merge combines PDFs, strips metadata, and downloads a real PDF', async ({ page }) => {
  await page.goto('/#/merge');
  await page.locator('.merge-page > input[type=file]').setInputFiles(fixture('simple-text.pdf'));
  await expect(page.locator('.merge-dock')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText('8 pages', { exact: true }).first()).toBeVisible();
  await page.locator('.merge-dock button.btn--merge').click();
  await expect(page.getByRole('heading', { name: 'Ready.' })).toBeVisible({ timeout: 30_000 });
  const downloadPromise = page.waitForEvent('download');
  await page.locator('dialog[open]').getByRole('button', { name: /Download/ }).click();
  const download = await downloadPromise;
  const downloadPath = await download.path();
  expect(downloadPath).toBeTruthy();
  const bytes = await fs.readFile(downloadPath!);
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  expect(doc.getPageCount()).toBe(8);
  expect(doc.getTitle()).toBeUndefined();
  expect(doc.getAuthor()).toBeUndefined();
  expect(doc.getSubject()).toBeUndefined();
  expect(infoKeys(doc)).toHaveLength(0);
  expect(bytes.byteLength).toBeLessThan(50_000);
});

test('merge recompresses and deduplicates repeated images', async ({ page }) => {
  await page.goto('/#/merge');
  await page.locator('.merge-page > input[type=file]').setInputFiles(fixture('image-heavy.pdf'));
  await expect(page.locator('.merge-dock')).toBeVisible({ timeout: 30_000 });
  await page.locator('.merge-dock button.btn--merge').click();
  await expect(page.getByRole('heading', { name: 'Ready.' })).toBeVisible({ timeout: 60_000 });
  const sizeText = await page.locator('.stats .stat').nth(1).innerText();
  expect(sizeText).not.toContain('3.2 MB');
  const downloadPromise = page.waitForEvent('download');
  await page.locator('dialog[open]').getByRole('button', { name: /Download/ }).click();
  const download = await downloadPromise;
  const outputPath = await download.path();
  expect(outputPath).toBeTruthy();
  const output = await fs.stat(outputPath!);
  expect(output.size).toBeLessThan(1_000_000);
});

test('tool navigation preserves the merge desk', async ({ page }) => {
  await page.goto('/#/merge');
  await page.locator('.merge-page > input[type=file]').setInputFiles(fixture('simple-text.pdf'));
  await expect(page.locator('.merge-dock')).toBeVisible({ timeout: 30_000 });
  await page.locator('.nav-rail .nav-item', { hasText: 'Optimize' }).click();
  await expect(page.locator('.page-title')).toContainText('Optimize');
  await page.locator('.nav-rail .nav-item', { hasText: 'Merge' }).click();
  await expect(page.locator('.page-title')).toContainText('Merge');
  await expect(page.locator('.merge-dock')).toBeVisible();
  await expect(page.getByText('8 pages', { exact: true }).first()).toBeVisible();
});

test('optimizer shrinks an image-heavy PDF in smart mode', async ({ page }) => {
  await page.goto('/#/optimize');
  await page.locator('.optimize-page > input[type=file]').setInputFiles(fixture('image-heavy.pdf'));
  await expect(page.getByText('image-heavy.pdf')).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: /^Optimize$/ }).click();
  await expect(page.locator('dialog[open]')).toBeVisible({ timeout: 60_000 });
  await expect(page.locator('.optimize-result__hero')).toContainText('Smaller.');
  await expect(page.locator('.optimize-result__stats')).toContainText('84%');
  const downloadPromise = page.waitForEvent('download');
  await page.locator('dialog[open]').getByRole('button', { name: /Download/ }).click();
  const download = await downloadPromise;
  const bytes = await fs.readFile((await download.path())!);
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  expect(doc.getPageCount()).toBe(6);
  expect(bytes.byteLength).toBeLessThan(1_000_000);
});

test('optimizer preserves vector text and drops metadata', async ({ page }) => {
  await page.goto('/#/optimize');
  await page.locator('.optimize-page > input[type=file]').setInputFiles(fixture('simple-text.pdf'));
  await expect(page.getByText('simple-text.pdf')).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: /^Optimize$/ }).click();
  await expect(page.locator('dialog[open]')).toBeVisible({ timeout: 60_000 });
  const downloadPromise = page.waitForEvent('download');
  await page.locator('dialog[open]').getByRole('button', { name: /Download/ }).click();
  const download = await downloadPromise;
  const bytes = new Uint8Array(await fs.readFile((await download.path())!));
  const extracted = await extractText(bytes);
  expect(extracted).toContain('The quick brown fox');
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  expect(doc.getPageCount()).toBe(8);
  expect(infoKeys(doc)).toHaveLength(0);
});

test('booklet demo auto-builds saddle-stitch sheets', async ({ page }) => {
  await page.goto('/#/booklet');
  await page.getByRole('button', { name: /Demo/ }).click();
  await expect(page.getByText(/2 sheets/)).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText(/Sheet 1 of 2/)).toBeVisible();
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: /Download/ }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe('bindery-demo-8-pages-booklet.pdf');
  const bytes = new Uint8Array(await fs.readFile((await download.path())!));
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  expect(doc.getPageCount()).toBe(4);
  expect(infoKeys(doc)).toHaveLength(0);
  for (const outputPage of doc.getPages()) {
    expect(outputPage.getWidth()).toBeGreaterThan(outputPage.getHeight());
  }
  const text = await extractText(bytes);
  expect(text).toContain('DEMO PAGE 1');
  expect(text).toContain('DEMO PAGE 8');
});

test('booklet keeps rotated source pages upright in the imposition', async ({ page }) => {
  const source = await PDFDocument.create();
  const font = await source.embedFont(StandardFonts.Helvetica);
  for (let index = 1; index <= 8; index += 1) {
    const sourcePage = source.addPage([595, 842]);
    const rotated = index === 4 || index === 8;
    if (rotated) sourcePage.setRotation(degrees(180));
    sourcePage.drawText(`ROTATED PAGE ${index}`, {
      x: rotated ? 500 : 60,
      y: rotated ? 800 : 760,
      size: 34,
      font,
      color: rgb(0.2, 0.2, 0.6),
      rotate: rotated ? degrees(180) : undefined
    });
  }

  await page.goto('/#/booklet');
  await page.locator('.impose-page > input[type=file]').setInputFiles({
    name: 'rotated-pages.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from(await source.save())
  });
  await expect(page.locator('.impose-sheet-card')).toHaveCount(2, { timeout: 60_000 });
  const downloadButton = page.getByRole('button', { name: /Download/ });
  await expect(downloadButton).toBeEnabled({ timeout: 60_000 });
  const downloadPromise = page.waitForEvent('download');
  await downloadButton.click();
  const download = await downloadPromise;
  const bytes = new Uint8Array(await fs.readFile((await download.path())!));
  const text = await extractText(bytes);
  expect(text).toContain('ROTATED PAGE 4');
  expect(text).toContain('ROTATED PAGE 8');
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  expect(doc.getPageCount()).toBe(4);
});

test('poster tiles a PDF into forced landscape pages', async ({ page }) => {
  test.slow();
  await page.goto('/#/poster');
  await page.locator('.poster-page > input[type=file]').setInputFiles(fixture('simple-text.pdf'));
  await expect(page.locator('.poster-source__copy strong')).toContainText('simple-text.pdf', { timeout: 30_000 });
  await page.getByRole('button', { name: /^Landscape$/ }).click();
  await expect(page.locator('.poster-preview-head')).toContainText('15 sheets', { timeout: 20_000 });
  await page.getByRole('button', { name: /Generate poster PDF/ }).click();
  await expect(page.locator('.poster-result')).toContainText('Poster ready', { timeout: 60_000 });
  const downloadPromise = page.waitForEvent('download');
  await page.locator('.poster-preview-actions').getByRole('button', { name: /Download/ }).click();
  const download = await downloadPromise;
  const bytes = new Uint8Array(await fs.readFile((await download.path())!));
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  expect(doc.getPageCount()).toBe(15);
  expect(infoKeys(doc)).toHaveLength(0);
  for (const outputPage of doc.getPages()) {
    expect(outputPage.getWidth()).toBeGreaterThan(outputPage.getHeight());
  }
  const text = await extractText(bytes);
  expect(text).toContain('The quick brown fox jumps over the lazy dog.');
  expect(text).toContain('Row 1 of 5');
});

test('poster skips blank sheets and auto-picks an efficient orientation', async ({ page }) => {
  test.slow();
  await page.goto('/#/poster');
  await page.locator('.poster-page > input[type=file]').setInputFiles(fixture('noise.png'));
  await expect(page.locator('.poster-source__copy strong')).toContainText('noise.png', { timeout: 30_000 });
  await page.selectOption('#poster-target', 'custom');
  await page.fill('#poster-custom-w', '1200');
  await page.fill('#poster-custom-h', '400');
  await expect(page.locator('.poster-preview-head')).toContainText('blank pages skipped', { timeout: 20_000 });
  await expect(page.locator('.poster-preview-head')).toContainText('6 sheets');
  await page.getByRole('button', { name: /Generate poster PDF/ }).click();
  await expect(page.locator('.poster-result')).toContainText('6 sheets', { timeout: 60_000 });
  const downloadPromise = page.waitForEvent('download');
  await page.locator('.poster-preview-actions').getByRole('button', { name: /Download/ }).click();
  const download = await downloadPromise;
  const bytes = new Uint8Array(await fs.readFile((await download.path())!));
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  expect(doc.getPageCount()).toBe(6);
});

test('Word documents become paginated, selectable PDFs', async ({ page }) => {
  await page.goto('/#/merge');
  await page.locator('.merge-page > input[type=file]').setInputFiles(fixture('bindery-word-test.docx'));
  await expect(page.locator('.merge-dock')).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText(/2 pages · [\d.]+ KB/).first()).toBeVisible();
  await page.locator('.merge-dock button.btn--merge').click();
  await expect(page.getByRole('heading', { name: 'Ready.' })).toBeVisible({ timeout: 30_000 });
  const downloadPromise = page.waitForEvent('download');
  await page.locator('dialog[open]').getByRole('button', { name: /Download/ }).click();
  const download = await downloadPromise;
  const bytes = await fs.readFile((await download.path())!);
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  expect(doc.getPageCount()).toBe(2);
  expect(infoKeys(doc)).toHaveLength(0);
  expect(bytes.byteLength).toBeLessThan(200_000);
});

test('OCR adds searchable text and exports the recognized words', async ({ page }) => {
  test.slow();
  await page.goto('/#/optimize');
  await page.locator('.optimize-page > input[type=file]').setInputFiles(fixture('scanned-text.pdf'));
  await expect(page.getByText('scanned-text.pdf')).toBeVisible({ timeout: 30_000 });
  await page.locator('#opt-ocr').check();
  await page.getByRole('button', { name: /^All$/ }).click();
  await page.getByRole('button', { name: /^Optimize$/ }).click();
  await expect(page.locator('dialog[open]')).toBeVisible({ timeout: 120_000 });
  await expect(page.getByText(/OCR ·/)).toBeVisible();
  const textDownloadPromise = page.waitForEvent('download');
  await page.locator('dialog[open]').getByRole('button', { name: /OCR text/ }).click();
  const textDownload = await textDownloadPromise;
  const text = await fs.readFile((await textDownload.path())!, 'utf8');
  expect(text.toLowerCase()).toContain('quick brown fox');

  const pdfDownloadPromise = page.waitForEvent('download');
  await page.locator('dialog[open]').getByRole('button', { name: /Download/ }).click();
  const pdfDownload = await pdfDownloadPromise;
  const bytes = new Uint8Array(await fs.readFile((await pdfDownload.path())!));
  const extracted = await extractText(bytes);
  const normalized = extracted.toLowerCase().replace(/\s+/g, ' ');
  expect(normalized).toContain('quick brown fox');
  expect(normalized).toContain('bindery scanned sample');
});

test('mobile navigation reaches every tool', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await expect(page.locator('.mobile-nav')).toBeVisible();
  await expect(page.locator('.nav-rail')).toBeHidden();
  await page.locator('.mobile-nav__item', { hasText: 'Word' }).click();
  await expect(page).toHaveURL(/#\/word/);
  await expect(page.locator('.page-title')).toContainText('Word');
  await page.locator('.mobile-nav__item', { hasText: 'Optimize' }).click();
  await expect(page).toHaveURL(/#\/optimize/);
  await expect(page.locator('.page-title')).toContainText('Optimize');
  await page.locator('.mobile-nav__item', { hasText: 'Booklet' }).click();
  await expect(page).toHaveURL(/#\/booklet/);
  await expect(page.locator('.page-title')).toContainText('Booklet');
  await page.locator('.mobile-nav__item', { hasText: 'Poster' }).click();
  await expect(page).toHaveURL(/#\/poster/);
  await expect(page.locator('.page-title')).toContainText('Poster');
});

test('password-protected PDFs prompt in place and produce an unlocked result', async ({ page }) => {
  await page.goto('/#/optimize');
  await page.locator('.optimize-page > input[type=file]').setInputFiles(path.resolve('tests/fixtures/protected.pdf'));
  await expect(page.getByRole('heading', { name: 'Password' })).toBeVisible();
  await page.locator('dialog[open] input[type=password]').fill('bindery');
  await page.getByRole('button', { name: 'Unlock' }).click();
  await expect(page.getByText('protected.pdf')).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: /^Optimize$/ }).click();
  await expect(page.locator('dialog[open]')).toBeVisible({ timeout: 120_000 });
  await expect(page.getByText('Rasterized')).toBeVisible();
});


test('dropping a PDF clears the global drop overlay', async ({ page }) => {
  const pdf = await fs.readFile(fixture('simple-text.pdf'));
  await page.goto('/#/merge');
  await expect(page.locator('.merge-empty')).toBeVisible();
  await page.evaluate(
    (data) => {
      const binary = atob(data);
      const bytes = new Uint8Array(binary.length);
      for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
      const transfer = new DataTransfer();
      transfer.items.add(new File([bytes], 'simple-text.pdf', { type: 'application/pdf' }));
      (window as unknown as { __bindDrop?: DataTransfer }).__bindDrop = transfer;
      document.querySelector('.dropzone')?.dispatchEvent(
        new DragEvent('dragenter', { bubbles: true, cancelable: true, dataTransfer: transfer })
      );
    },
    pdf.toString('base64')
  );
  await expect(page.locator('.file-drop-overlay')).toBeVisible();
  await page.evaluate(() => {
    const transfer = (window as unknown as { __bindDrop?: DataTransfer }).__bindDrop;
    const zone = document.querySelector('.dropzone');
    if (!transfer || !zone) return;
    zone.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: transfer }));
    zone.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer }));
  });
  await expect(page.locator('.file-drop-overlay')).toBeHidden();
  await expect(page.locator('.merge-dock')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText('8 pages', { exact: true }).first()).toBeVisible();
});

test('dropping Word files clears the global drop overlay', async ({ page }) => {
  const [first, second] = await Promise.all([
    fs.readFile(fixture('bindery-word-test.docx')),
    fs.readFile(fixture('bindery-word-test-2.docx'))
  ]);
  await page.goto('/#/word');
  await expect(page.locator('.word-empty')).toBeVisible();

  await page.evaluate(
    (docs) => {
      const transfer = new DataTransfer();
      for (const doc of docs) {
        const binary = atob(doc.data);
        const bytes = new Uint8Array(binary.length);
        for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
        transfer.items.add(
          new File([bytes], doc.name, {
            type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
          })
        );
      }
      (window as unknown as { __bindDrop?: DataTransfer }).__bindDrop = transfer;
      document.querySelector('.dropzone')?.dispatchEvent(
        new DragEvent('dragenter', { bubbles: true, cancelable: true, dataTransfer: transfer })
      );
    },
    [
      { name: 'bindery-word-test.docx', data: first.toString('base64') },
      { name: 'bindery-word-test-2.docx', data: second.toString('base64') }
    ]
  );

  await expect(page.locator('.file-drop-overlay')).toBeVisible();
  await page.evaluate(() => {
    const transfer = (window as unknown as { __bindDrop?: DataTransfer }).__bindDrop;
    const zone = document.querySelector('.dropzone');
    if (!transfer || !zone) return;
    zone.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: transfer }));
    zone.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer }));
  });
  await expect(page.locator('.file-drop-overlay')).toBeHidden();
  await expect(page.locator('.word-group')).toHaveCount(2, { timeout: 120_000 });
});

test('word merges DOCX files in order with page previews', async ({ page }) => {
  const layoutErrors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') layoutErrors.push(message.text());
  });
  await page.goto('/#/word');
  await expect(page.locator('.page-title')).toContainText('Word');
  await page
    .locator('.word-merge-page > input[type=file]')
    .setInputFiles([fixture('bindery-word-test.docx'), fixture('bindery-word-test-2.docx')]);
  await expect(page.locator('.word-group')).toHaveCount(2, { timeout: 120_000 });
  await expect(page.locator('.word-group .word-page')).toHaveCount(4, { timeout: 60_000 });

  await page.locator('.word-group .word-page').first().click();
  await expect(page.locator('.preview-shell')).toBeVisible();
  await expect(page.getByText('Page 1 of 4')).toBeVisible();
  await page.getByRole('button', { name: 'Close preview' }).click();

  await page.getByRole('button', { name: 'Merge', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Ready.' })).toBeVisible({ timeout: 180_000 });
  await expect(page.locator('.stats .stat').first()).toContainText('4');
  await expect(page.locator('.word-result-preview')).toBeVisible();

  await page.locator('.word-result-preview').click();
  await expect(page.getByText('Page 1 of 4')).toBeVisible();
  await page.getByRole('button', { name: 'Next page' }).click();
  await page.getByRole('button', { name: 'Next page' }).click();
  await expect(page.getByText('Page 3 of 4')).toBeVisible();
  await page.getByRole('button', { name: 'Close preview' }).click();

  const downloadPromise = page.waitForEvent('download');
  await page.locator('dialog[open]').getByRole('button', { name: /Download/ }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/\.docx$/);
  const bytes = await fs.readFile((await download.path())!);
  const zip = await JSZip.loadAsync(bytes);
  const documentXml = await zip.file('word/document.xml')!.async('string');
  const stylesXml = await zip.file('word/styles.xml')!.async('string');
  const relsXml = await zip.file('word/_rels/document.xml.rels')!.async('string');
  const contentTypesXml = await zip.file('[Content_Types].xml')!.async('string');
  const firstHeader = await zip.file('word/header1.xml')!.async('string');
  const secondHeader = await zip.file('word/header2.xml')!.async('string');
  const firstFooter = await zip.file('word/footer1.xml')!.async('string');
  const secondFooter = await zip.file('word/footer2.xml')!.async('string');
  const media = Object.keys(zip.files).filter(
    (name) => name.startsWith('word/media/') && !zip.files[name].dir
  );

  expect(documentXml).toContain('headerReference');
  expect(documentXml).toContain('footerReference');
  expect(firstHeader).toContain('Bindery Word Header');
  expect(secondHeader).toContain('Second Word Header');
  expect(firstFooter).toContain('Bindery Word Footer');
  expect(secondFooter).toContain('Second Word Footer');
  expect(relsXml).toContain('header2.xml');
  expect(relsXml).toContain('footer2.xml');
  expect(contentTypesXml).toContain('/word/header2.xml');
  expect(contentTypesXml).toContain('/word/footer2.xml');
  expect(documentXml).toContain('Bindery Word Test');
  expect(documentXml).toContain('Second Word Test');
  expect(documentXml.indexOf('Bindery Word Test')).toBeLessThan(documentXml.indexOf('Second Word Test'));
  expect(documentXml).toContain('w:type w:val="nextPage"');
  expect(documentXml.match(/<w:sectPr/g)).toHaveLength(2);
  expect(documentXml).toContain('W2_Heading1');
  expect(stylesXml).toContain('W2_Heading1');
  expect(stylesXml).toContain('7A4E00');
  expect(media).toHaveLength(2);
  expect(relsXml).toContain('media/image1.png');
  expect(relsXml).toContain('media/image1_w2.png');
  expect(contentTypesXml).toContain('/word/media/image1_w2.png');
  expect(layoutErrors.filter((text) => text.includes('high-fidelity Word layout failed'))).toHaveLength(0);
});
