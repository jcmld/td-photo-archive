/**
 * Browser-side image renditions (thumbnail, reference) and perceptual hash.
 * - Never upscales.
 * - A JPEG already within the profile's long edge is stored as-is (GPS stripped
 *   unless retention is enabled), so its embedded metadata survives.
 * - A larger image is resized on a canvas (sRGB JPEG at the configured quality);
 *   the canvas re-encode carries no metadata, which is why metadata is also kept
 *   in the database record.
 */
import { dHashFromGray9x8 } from './duplicates';
import { stripGps } from './gpsStrip';

export interface Renditions {
  reference: Blob;
  referenceWidth: number;
  referenceHeight: number;
  referenceResized: boolean;
  thumbnail: Blob;
  phash: string;
  sourceWidth: number;
  sourceHeight: number;
}

type AnyCanvas = OffscreenCanvas | HTMLCanvasElement;

function makeCanvas(w: number, h: number): AnyCanvas {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h);
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}

async function toJpeg(c: AnyCanvas, quality: number): Promise<Blob> {
  if ('convertToBlob' in c) return c.convertToBlob({ type: 'image/jpeg', quality });
  return new Promise((res, rej) => (c as HTMLCanvasElement).toBlob((b) => (b ? res(b) : rej(new Error('JPEG encode failed'))), 'image/jpeg', quality));
}

function fit(w: number, h: number, longEdge: number | null) {
  if (!longEdge || Math.max(w, h) <= longEdge) return { w, h, resized: false };
  const s = longEdge / Math.max(w, h);
  return { w: Math.round(w * s), h: Math.round(h * s), resized: true };
}

function draw(bitmap: ImageBitmap, w: number, h: number): AnyCanvas {
  const c = makeCanvas(w, h);
  const ctx = c.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bitmap, 0, 0, w, h);
  return c;
}

export function perceptualHash(bitmap: ImageBitmap): string {
  const c = draw(bitmap, 9, 8);
  const ctx = c.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
  const { data } = ctx.getImageData(0, 0, 9, 8);
  const gray = new Array(72);
  for (let i = 0; i < 72; i++) gray[i] = 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2];
  return dHashFromGray9x8(gray);
}

export async function decode(bytes: Uint8Array): Promise<ImageBitmap> {
  return createImageBitmap(new Blob([bytes as BlobPart], { type: 'image/jpeg' }), { imageOrientation: 'from-image' } as ImageBitmapOptions);
}

export async function makeThumbnail(bitmap: ImageBitmap, longEdge = 400, quality = 0.8): Promise<Blob> {
  const t = fit(bitmap.width, bitmap.height, longEdge);
  return toJpeg(draw(bitmap, t.w, t.h), quality);
}

export async function makeRenditions(
  bytes: Uint8Array,
  opts: { referenceLongEdge: number | null; thumbnailLongEdge: number; quality: number; retainGps: boolean; bitmap?: ImageBitmap },
): Promise<Renditions> {
  const bitmap = opts.bitmap ?? (await decode(bytes));
  try {
    const ref = fit(bitmap.width, bitmap.height, opts.referenceLongEdge);
    let reference: Blob;
    if (ref.resized) {
      reference = await toJpeg(draw(bitmap, ref.w, ref.h), opts.quality);
    } else {
      const out = opts.retainGps ? bytes : stripGps(bytes).bytes;   // stripGps works on a copy
      reference = new Blob([out as BlobPart], { type: 'image/jpeg' });
    }
    return {
      reference,
      referenceWidth: ref.w,
      referenceHeight: ref.h,
      referenceResized: ref.resized,
      thumbnail: await makeThumbnail(bitmap, opts.thumbnailLongEdge, opts.quality),
      phash: perceptualHash(bitmap),
      sourceWidth: bitmap.width,
      sourceHeight: bitmap.height,
    };
  } finally {
    if (!opts.bitmap) bitmap.close();
  }
}
