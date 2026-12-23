/**
 * Turns uploaded files into page images the viewer can show and mark up.
 *  - Word (.docx/.doc)  -> PDF (LibreOffice, headless) -> PNG pages (pdftoppm)
 *  - PDF                -> PNG pages (pdftoppm)
 *  - JPG / PNG          -> one normalised PNG page (sharp), colour-corrected to sRGB
 * Every version therefore ends up as pages/1.png, pages/2.png, ... so markup works the same for all types.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import sharp from 'sharp';
import { config } from './config.js';

const run = promisify(execFile);

export type FileType = 'pdf' | 'word' | 'image';

const EXT: Record<string, FileType> = {
  '.pdf': 'pdf',
  '.doc': 'word',
  '.docx': 'word',
  '.jpg': 'image',
  '.jpeg': 'image',
  '.png': 'image',
};

export function detectType(fileName: string): FileType | null {
  return EXT[path.extname(fileName).toLowerCase()] ?? null;
}

export const ACCEPTED_EXTENSIONS = Object.keys(EXT);

export interface PageInfo {
  w: number;
  h: number;
}

const MAX_PAGES = 500;

export async function renderPages(originalPath: string, type: FileType, outDir: string): Promise<PageInfo[]> {
  const pagesDir = path.join(outDir, 'pages');
  await fs.mkdir(pagesDir, { recursive: true });

  if (type === 'image') {
    const out = path.join(pagesDir, '1.png');
    // Respect EXIF rotation, convert CMYK etc. to sRGB, cap very large images at 8000px.
    const info = await sharp(originalPath, { limitInputPixels: 400_000_000 })
      .rotate()
      .resize({ width: 8000, height: 8000, fit: 'inside', withoutEnlargement: true })
      .toColourspace('srgb')
      .png()
      .toFile(out);
    await makeThumb(out, outDir);
    return [{ w: info.width, h: info.height }];
  }

  let pdfPath = originalPath;
  if (type === 'word') {
    const convDir = path.join(outDir, 'converted');
    await fs.mkdir(convDir, { recursive: true });
    // A separate LibreOffice profile per job lets several conversions run at the same time.
    const profile = `file://${path.join(outDir, 'lo-profile')}`;
    await run(
      config.sofficePath,
      [`-env:UserInstallation=${profile}`, '--headless', '--convert-to', 'pdf', '--outdir', convDir, originalPath],
      { timeout: 180_000 },
    );
    const produced = (await fs.readdir(convDir)).find((f) => f.toLowerCase().endsWith('.pdf'));
    if (!produced) throw new Error('Word file could not be converted to PDF');
    pdfPath = path.join(convDir, produced);
    await fs.rm(path.join(outDir, 'lo-profile'), { recursive: true, force: true });
  }

  await run(
    config.pdftoppmPath,
    ['-png', '-r', String(config.renderDpi), '-l', String(MAX_PAGES), pdfPath, path.join(pagesDir, 'p')],
    { timeout: 600_000 },
  );

  // pdftoppm names pages p-1.png or p-01.png depending on page count; normalise to 1.png, 2.png ...
  const files = (await fs.readdir(pagesDir))
    .filter((f) => /^p-\d+\.png$/.test(f))
    .sort((a, b) => Number(a.match(/\d+/)![0]) - Number(b.match(/\d+/)![0]));
  if (files.length === 0) throw new Error('No pages could be rendered from this file');

  const pages: PageInfo[] = [];
  for (let i = 0; i < files.length; i++) {
    const target = path.join(pagesDir, `${i + 1}.png`);
    await fs.rename(path.join(pagesDir, files[i]), target);
    const meta = await sharp(target).metadata();
    pages.push({ w: meta.width ?? 0, h: meta.height ?? 0 });
  }
  await makeThumb(path.join(pagesDir, '1.png'), outDir);
  return pages;
}

async function makeThumb(firstPage: string, outDir: string) {
  await sharp(firstPage).resize({ width: 480, height: 480, fit: 'inside' }).jpeg({ quality: 80 }).toFile(path.join(outDir, 'thumb.jpg'));
}
