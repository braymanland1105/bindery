// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import { DocxMergeAbortedError, mergeDocxFiles } from './docxMerge';

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

function sourceDoc(label: string, color: string, image: number[], withHeaders = true) {
  const landscape = label === 'Second';
  const pageSize = landscape
    ? '<w:pgSz w:w="16838" w:h="11906"/>'
    : '<w:pgSz w:w="11906" w:h="16838"/>';
  const headerRefs = withHeaders
    ? '<w:headerReference w:type="default" r:id="rId12"/><w:footerReference w:type="default" r:id="rId13"/>'
    : '';
  const xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="${W}" xmlns:r="${R}" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">
  <w:body>
    <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>${label} title</w:t></w:r></w:p>
    <w:p><w:bookmarkStart w:id="1" w:name="Intro"/><w:r><w:t>${label} body</w:t></w:r><w:bookmarkEnd w:id="1"/></w:p>
    <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>${label} item</w:t></w:r></w:p>
    <w:p><w:hyperlink w:anchor="Intro"><w:r><w:t>${label} internal link</w:t></w:r></w:hyperlink></w:p>
    <w:p><w:hyperlink r:id="rId11"><w:r><w:t>${label} external link</w:t></w:r></w:hyperlink></w:p>
    <w:p><w:r><w:drawing><wp:inline><a:graphic><a:graphicData><pic:pic><pic:blipFill><a:blip r:embed="rId10"/></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>
    <w:sectPr>${headerRefs}${pageSize}<w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr>
  </w:body>
</w:document>`;

  const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="${W}">
  <w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri"/><w:sz w:val="22"/></w:rPr></w:rPrDefault></w:docDefaults>
  <w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>
  <w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:rPr><w:b/><w:color w:val="${color}"/></w:rPr></w:style>
</w:styles>`;

  const numbering = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:numbering xmlns:w="${W}">
  <w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/><w:pStyle w:val="Heading1"/></w:lvl></w:abstractNum>
  <w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>
</w:numbering>`;

  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Default Extension="png" ContentType="image/png"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
  <Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>
  ${withHeaders ? '<Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/><Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/>' : ''}
</Types>`;

  const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/>
  <Relationship Id="rId10" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image1.png"/>
  <Relationship Id="rId11" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="https://example.com/${label.replace(/\s+/g, '-')}" TargetMode="External"/>
  ${withHeaders ? '<Relationship Id="rId12" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header1.xml"/><Relationship Id="rId13" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/>' : ''}
</Relationships>`;

  return { xml, styles, numbering, contentTypes, rels, image };
}

async function makeDocx(label: string, color: string, image: number[], withHeaders = true): Promise<Uint8Array> {
  const source = sourceDoc(label, color, image, withHeaders);
  const zip = new JSZip();
  zip.file('[Content_Types].xml', source.contentTypes);
  zip.file(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`
  );
  zip.file('word/document.xml', source.xml);
  zip.file('word/styles.xml', source.styles);
  zip.file('word/numbering.xml', source.numbering);
  zip.file('word/_rels/document.xml.rels', source.rels);
  if (withHeaders) {
    zip.file(
      'word/header1.xml',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:hdr xmlns:w="${W}"><w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>${label} header</w:t></w:r></w:p></w:hdr>`
    );
    zip.file(
      'word/footer1.xml',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:ftr xmlns:w="${W}"><w:p><w:r><w:t>${label} footer</w:t></w:r></w:p></w:ftr>`
    );
  }
  zip.file('word/media/image1.png', new Uint8Array(image));
  return zip.generateAsync({ type: 'uint8array' });
}

describe('mergeDocxFiles', () => {
  it('appends documents, sections, styles, numbering, headers, footers, bookmarks, and media', async () => {
    const first = await makeDocx('First', 'AA0000', [1, 2, 3, 4]);
    const second = await makeDocx('Second', '0000BB', [9, 8, 7, 6]);
    const output = await mergeDocxFiles([
      { name: 'first.docx', bytes: first },
      { name: 'second.docx', bytes: second }
    ]);
    const zip = await JSZip.loadAsync(output);
    const documentXml = await zip.file('word/document.xml')!.async('string');
    const stylesXml = await zip.file('word/styles.xml')!.async('string');
    const numberingXml = await zip.file('word/numbering.xml')!.async('string');
    const relsXml = await zip.file('word/_rels/document.xml.rels')!.async('string');
    const contentTypesXml = await zip.file('[Content_Types].xml')!.async('string');

    expect(documentXml).toContain('First title');
    expect(documentXml).toContain('Second title');
    expect(documentXml.indexOf('First title')).toBeLessThan(documentXml.indexOf('Second title'));
    expect(documentXml).toContain('w:type w:val="nextPage"');
    expect(documentXml.match(/<w:sectPr/g)).toHaveLength(2);
    expect(documentXml).toContain('headerReference');
    expect(documentXml).toContain('footerReference');
    expect(documentXml).toContain('w:w="16838" w:h="11906"');

    expect(documentXml).toContain('w:val="W2_Heading1"');
    expect(stylesXml).toContain('w:styleId="W2_Heading1"');
    expect(stylesXml).toContain('w:val="W2_Normal"');
    expect(stylesXml).toContain('w:color w:val="0000BB"');

    expect(documentXml).toContain('w:numId w:val="2"');
    expect(numberingXml).toContain('w:abstractNumId="1"');
    expect(numberingXml).toContain('w:numId="2"');
    expect(numberingXml).toContain('w:pStyle w:val="W2_Heading1"');

    expect(documentXml).toContain('w:name="Intro_1"');
    expect(documentXml).toContain('w:anchor="Intro_1"');
    expect(documentXml).toContain('w:id="2"');

    expect(relsXml).toContain('https://example.com/First');
    expect(relsXml).toContain('https://example.com/Second');
    expect(relsXml).toContain('media/image1.png');
    expect(relsXml).toContain('media/image1_w2.png');

    const firstHeader = await zip.file('word/header1.xml')!.async('string');
    const secondHeader = await zip.file('word/header2.xml')!.async('string');
    const firstFooter = await zip.file('word/footer1.xml')!.async('string');
    const secondFooter = await zip.file('word/footer2.xml')!.async('string');
    expect(firstHeader).toContain('First header');
    expect(secondHeader).toContain('Second header');
    expect(firstHeader).toContain('w:val="Heading1"');
    expect(secondHeader).toContain('w:val="W2_Heading1"');
    expect(firstFooter).toContain('First footer');
    expect(secondFooter).toContain('Second footer');
    expect(zip.file('word/header3.xml')).toBeTruthy();
    expect(zip.file('word/footer3.xml')).toBeTruthy();
    expect(relsXml).toContain('header2.xml');
    expect(relsXml).toContain('footer2.xml');
    expect(contentTypesXml).toContain('/word/header2.xml');
    expect(contentTypesXml).toContain('/word/footer2.xml');
    expect(contentTypesXml).toContain('/word/header3.xml');
    expect(contentTypesXml).toContain('/word/footer3.xml');

    const media = Object.keys(zip.files).filter(
      (path) => path.startsWith('word/media/') && !zip.files[path].dir
    );
    expect(media).toHaveLength(2);
    const copiedImage = await zip.file('word/media/image1_w2.png')!.async('uint8array');
    expect(Array.from(copiedImage)).toEqual([9, 8, 7, 6]);
    expect(contentTypesXml).toContain('/word/media/image1_w2.png');
  });

  it('does not leak the previous document headers into a document without headers', async () => {
    const first = await makeDocx('First', 'AA0000', [1, 2, 3, 4], true);
    const second = await makeDocx('Plain', '0000BB', [9, 8, 7, 6], false);
    const output = await mergeDocxFiles([
      { name: 'first.docx', bytes: first },
      { name: 'second.docx', bytes: second }
    ]);
    const zip = await JSZip.loadAsync(output);
    const documentXml = await zip.file('word/document.xml')!.async('string');
    const relsXml = await zip.file('word/_rels/document.xml.rels')!.async('string');
    expect(documentXml.match(/<w:headerReference/g)).toHaveLength(4);
    expect(documentXml.match(/<w:footerReference/g)).toHaveLength(4);
    expect(zip.file('word/header2.xml')).toBeTruthy();
    expect(zip.file('word/footer2.xml')).toBeTruthy();
    expect(relsXml).toContain('header2.xml');
    expect(relsXml).toContain('footer2.xml');
    expect(relsXml).not.toContain('header3.xml');
  });

  it('returns the original bytes for a single document', async () => {
    const first = await makeDocx('Only', 'AA0000', [1, 2, 3]);
    const output = await mergeDocxFiles([{ name: 'only.docx', bytes: first }]);
    expect(Array.from(output)).toEqual(Array.from(first));
  });

  it('stops when the caller aborts', async () => {
    const first = await makeDocx('First', 'AA0000', [1, 2, 3]);
    const second = await makeDocx('Second', '0000BB', [9, 8, 7]);
    await expect(
      mergeDocxFiles(
        [
          { name: 'first.docx', bytes: first },
          { name: 'second.docx', bytes: second }
        ],
        { shouldAbort: () => true }
      )
    ).rejects.toBeInstanceOf(DocxMergeAbortedError);
  });
});
