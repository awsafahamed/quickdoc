import { BadRequestException } from '@nestjs/common';
import { strFromU8, unzipSync } from 'fflate';
import { PDFDocument } from 'pdf-lib';
import sharp from 'sharp';

/**
 * Document types customers can upload for printing.
 * - PDFs are stored as they are.
 * - Images are converted to a print-ready A4 PDF (one page per image) on upload.
 * - Office/OpenDocument files are stored as they are; the page or slide count is read from the
 *   file's own metadata, so the price is based on what the shop will print.
 */
export type DocumentFormat = {
  ext: string;
  label: string;
  kind: 'pdf' | 'image' | 'office';
  /** Extension and content type of the stored object (images become PDFs). */
  storedExt: string;
  storedMime: string;
};

const OOXML = 'application/vnd.openxmlformats-officedocument';
const FORMATS: DocumentFormat[] = [
  { ext: 'pdf', label: 'PDF', kind: 'pdf', storedExt: 'pdf', storedMime: 'application/pdf' },
  ...['jpg', 'jpeg', 'png', 'webp', 'gif', 'tif', 'tiff', 'avif'].map((ext): DocumentFormat => ({
    ext, label: ext.toUpperCase(), kind: 'image', storedExt: 'pdf', storedMime: 'application/pdf',
  })),
  { ext: 'docx', label: 'Word', kind: 'office', storedExt: 'docx', storedMime: `${OOXML}.wordprocessingml.document` },
  { ext: 'pptx', label: 'PowerPoint', kind: 'office', storedExt: 'pptx', storedMime: `${OOXML}.presentationml.presentation` },
  { ext: 'odt', label: 'OpenDocument text', kind: 'office', storedExt: 'odt', storedMime: 'application/vnd.oasis.opendocument.text' },
  { ext: 'odp', label: 'OpenDocument presentation', kind: 'office', storedExt: 'odp', storedMime: 'application/vnd.oasis.opendocument.presentation' },
];

export const STORED_EXTENSIONS = [...new Set(FORMATS.map((format) => format.storedExt))];
export const UNSUPPORTED_MESSAGE = 'This file type can’t be printed yet. Upload a PDF, Word (.docx), PowerPoint (.pptx), OpenDocument or image file (JPG, PNG). For other files, save or export them as PDF first.';

export function extensionOf(fileName: string): string {
  const match = /\.([a-z0-9]{2,5})$/i.exec(fileName.trim());
  return match ? match[1].toLowerCase() : '';
}

/** Finds the format from the file name (browsers report content types inconsistently). */
export function formatForFile(fileName: string): DocumentFormat | null {
  return FORMATS.find((format) => format.ext === extensionOf(fileName)) ?? null;
}

export function formatForStoredKey(objectKey: string): DocumentFormat {
  const ext = extensionOf(objectKey);
  return FORMATS.find((format) => format.storedExt === ext && format.kind !== 'image') ?? FORMATS[0];
}

/** Name shown for a stored document; converted images are saved as PDFs. */
export function storedFileName(fileName: string, format: DocumentFormat): string {
  if (format.kind !== 'image') return fileName.trim();
  return `${fileName.trim().replace(/\.[a-z0-9]{2,5}$/i, '')}.pdf`;
}

const A4: [number, number] = [595.28, 841.89];
const MARGIN = 24;

/** Converts any supported image to a one-page A4 PDF, rotated to fit and EXIF-orientated. */
export async function imageToPdf(image: Buffer): Promise<Uint8Array> {
  let jpeg: Buffer;
  let width: number;
  let height: number;
  try {
    const { data, info } = await sharp(image, { limitInputPixels: 80_000_000 })
      .rotate()
      .flatten({ background: '#ffffff' })
      .resize({ width: 3508, height: 3508, fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 88 })
      .toBuffer({ resolveWithObject: true });
    jpeg = data;
    width = info.width;
    height = info.height;
  } catch {
    throw new BadRequestException('This image could not be read. Try a JPG or PNG file.');
  }
  const pdf = await PDFDocument.create();
  const landscape = width > height;
  const [pageWidth, pageHeight] = landscape ? [A4[1], A4[0]] : A4;
  const page = pdf.addPage([pageWidth, pageHeight]);
  const embedded = await pdf.embedJpg(jpeg);
  const scale = Math.min((pageWidth - MARGIN * 2) / width, (pageHeight - MARGIN * 2) / height);
  const drawWidth = width * scale;
  const drawHeight = height * scale;
  page.drawImage(embedded, { x: (pageWidth - drawWidth) / 2, y: (pageHeight - drawHeight) / 2, width: drawWidth, height: drawHeight });
  return pdf.save();
}

function readZip(bytes: Uint8Array): Record<string, Uint8Array> {
  try {
    return unzipSync(bytes, {
      filter: (file) => ['[Content_Types].xml', 'docProps/app.xml', 'mimetype', 'meta.xml', 'content.xml'].includes(file.name),
    });
  } catch {
    throw new BadRequestException('This document is damaged or not a real Office/OpenDocument file. Save it again and re-upload.');
  }
}

/** Checks the bytes really are the declared kind of file before anything is stored. */
export function assertFileMatches(bytes: Uint8Array, format: DocumentFormat): void {
  if (format.kind === 'pdf' && Buffer.from(bytes.subarray(0, 5)).toString('ascii') !== '%PDF-') {
    throw new BadRequestException('The uploaded file is not a valid PDF');
  }
  if (format.kind === 'office') {
    if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) throw new BadRequestException(`The uploaded file is not a valid ${format.label} file`);
    const entries = readZip(bytes);
    const ok = format.ext === 'docx' || format.ext === 'pptx' ? Boolean(entries['[Content_Types].xml']) : Boolean(entries.mimetype);
    if (!ok) throw new BadRequestException(`The uploaded file is not a valid ${format.label} file`);
  }
}

/** Page (or slide) count recorded in an Office/OpenDocument file. */
export function countOfficePages(bytes: Uint8Array, format: DocumentFormat): number {
  const entries = readZip(bytes);
  let count: number | null = null;
  if (format.ext === 'docx' || format.ext === 'pptx') {
    const app = entries['docProps/app.xml'] ? strFromU8(entries['docProps/app.xml']) : '';
    const tag = format.ext === 'docx' ? 'Pages' : 'Slides';
    const match = new RegExp(`<${tag}>(\\d+)</${tag}>`).exec(app);
    count = match ? Number(match[1]) : null;
  } else {
    const meta = entries['meta.xml'] ? strFromU8(entries['meta.xml']) : '';
    const match = /meta:page-count="(\d+)"/.exec(meta);
    count = match ? Number(match[1]) : null;
    if (!count && format.ext === 'odp' && entries['content.xml']) {
      count = (strFromU8(entries['content.xml']).match(/<draw:page[\s>]/g) ?? []).length || null;
    }
  }
  if (!count || count < 1) {
    throw new BadRequestException(`We couldn’t read the number of pages in this ${format.label} file. Open it, save it again (or save it as PDF), then re-upload.`);
  }
  if (count > 10000) throw new BadRequestException('Documents can have at most 10,000 pages');
  return count;
}
