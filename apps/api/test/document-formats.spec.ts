import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { strToU8, zipSync } from 'fflate';
import { PDFDocument } from 'pdf-lib';
import sharp from 'sharp';
import { countOfficePages, formatForFile, imageToPdf, storedFileName } from '../src/storage/document-formats';
import { PrivateObjectStorageService } from '../src/storage/private-object-storage.service';

function docx(pages?: number) {
  return Buffer.from(zipSync({
    '[Content_Types].xml': strToU8('<Types/>'),
    'docProps/app.xml': strToU8(pages ? `<Properties><Pages>${pages}</Pages></Properties>` : '<Properties/>'),
    'word/document.xml': strToU8('<w:document/>'),
  }));
}

describe('document formats', () => {
  let directory: string;
  beforeEach(async () => { directory = await mkdtemp(join(tmpdir(), 'quickdoc-formats-')); });
  afterEach(async () => { await rm(directory, { recursive: true, force: true }); });
  const storage = () => new PrivateObjectStorageService({ get: (key: string) => ({ STORAGE_DRIVER: 'local', LOCAL_STORAGE_PATH: directory, LOCAL_STORAGE_SIGNING_SECRET: 's'.repeat(40) } as Record<string, string>)[key] } as unknown as ConfigService);
  const tokenOf = (url: string) => new URL(url).pathname.split('/').pop()!;

  it('accepts PDFs, images, Word, PowerPoint and OpenDocument, and refuses the rest', () => {
    for (const name of ['a.pdf', 'photo.JPG', 'scan.png', 'img.webp', 'cv.docx', 'deck.pptx', 'notes.odt', 'slides.odp']) {
      expect(formatForFile(name)).not.toBeNull();
    }
    for (const name of ['sheet.xlsx', 'old.doc', 'virus.exe', 'noextension']) expect(formatForFile(name)).toBeNull();
    expect(storedFileName('Holiday photo.jpeg', formatForFile('x.jpeg')!)).toBe('Holiday photo.pdf');
  });

  it('turns a photo into a one-page A4 PDF that is stored and priced as one page', async () => {
    const png = await sharp({ create: { width: 1200, height: 800, channels: 3, background: '#3366cc' } }).png().toBuffer();
    const pdf = await PDFDocument.load(await imageToPdf(png));
    expect(pdf.getPageCount()).toBe(1);
    expect(pdf.getPage(0).getWidth()).toBeGreaterThan(pdf.getPage(0).getHeight()); // landscape image → landscape page

    const service = storage();
    const key = `private/customers/${randomUUID()}/${randomUUID()}.pdf`;
    await service.writeUpload(tokenOf(await service.createUploadUrl(key, 'png')), 'image/png', png);
    await expect(service.verifyUpload(key, png.length, { converted: true })).resolves.toEqual(expect.objectContaining({ pageCount: 1, mimeType: 'application/pdf' }));
  });

  it('stores Word documents as they are and reads the page count from the file', async () => {
    const service = storage();
    const file = docx(7);
    const key = `private/customers/${randomUUID()}/${randomUUID()}.docx`;
    await service.writeUpload(tokenOf(await service.createUploadUrl(key, 'docx')), 'application/octet-stream', file);
    await expect(service.verifyUpload(key, file.length)).resolves.toEqual({
      pageCount: 7,
      sizeBytes: file.length,
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    });
  });

  it('asks for a re-save when a Word file has no page count, and rejects files that are not what they claim', async () => {
    expect(() => countOfficePages(docx(), formatForFile('a.docx')!)).toThrow('couldn’t read the number of pages');
    const service = storage();
    const key = `private/customers/${randomUUID()}/${randomUUID()}.docx`;
    const jpeg = await sharp({ create: { width: 10, height: 10, channels: 3, background: '#fff' } }).jpeg().toBuffer();
    await expect(service.writeUpload(tokenOf(await service.createUploadUrl(key, 'docx')), 'application/msword', jpeg)).rejects.toThrow('not a valid Word file');
  });
});
