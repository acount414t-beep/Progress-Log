import { fmtClock, fmtDate } from './format';

export const PHOTO_FULL_MAX = 3000;
export const PHOTO_PREVIEW_MAX = 800;
const FULL_QUALITY = 0.9;
const PREVIEW_QUALITY = 0.8;

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not open that photo.'));
    img.src = src;
  });
}

function canvasToBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not process that photo.'))), 'image/jpeg', quality);
  });
}

function drawScaled(img: HTMLImageElement, max: number, stamp: string | null) {
  let w = img.naturalWidth || img.width;
  let h = img.naturalHeight || img.height;
  if (w > max || h > max) {
    const s = max / Math.max(w, h);
    w = Math.round(w * s);
    h = Math.round(h * s);
  }
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(img, 0, 0, w, h);
  if (stamp) {
    const padPx = Math.max(10, Math.round(w * 0.022));
    const font = Math.max(14, Math.round(w * 0.028));
    ctx.font = `bold ${font}px Helvetica, Arial, sans-serif`;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'bottom';
    ctx.lineWidth = Math.max(3, font * 0.18);
    ctx.strokeStyle = 'rgba(0,0,0,0.7)';
    ctx.fillStyle = '#FFFFFF';
    ctx.strokeText(stamp, w - padPx, h - padPx);
    ctx.fillText(stamp, w - padPx, h - padPx);
  }
  return canvas;
}

export interface ProcessedPhoto {
  full: Blob;
  preview: Blob;
  width: number;
  height: number;
}

/**
 * Keeps the photo at up to 3000 px (high quality) for backups and Excel,
 * plus a small preview for the screen and PDFs. Camera photos get the
 * date/time burned into the corner of both copies.
 */
export async function processPhoto(source: Blob | string, stampDate: Date | null): Promise<ProcessedPhoto> {
  const url = typeof source === 'string' ? source : URL.createObjectURL(source);
  try {
    const img = await loadImage(url);
    const stamp = stampDate ? `${fmtDate(stampDate)}  ${fmtClock(stampDate)}` : null;
    const fullCanvas = drawScaled(img, PHOTO_FULL_MAX, stamp);
    const full = await canvasToBlob(fullCanvas, FULL_QUALITY);
    // Preview comes from the original too, so the stamp stays crisp.
    const preview = await canvasToBlob(drawScaled(img, PHOTO_PREVIEW_MAX, stamp), PREVIEW_QUALITY);
    return { full, preview, width: fullCanvas.width, height: fullCanvas.height };
  } finally {
    if (typeof source !== 'string') URL.revokeObjectURL(url);
  }
}

/** Preview made from an already-stored full photo (used when restoring backups). */
export async function makePreview(full: Blob): Promise<{ preview: Blob; width: number; height: number }> {
  const url = URL.createObjectURL(full);
  try {
    const img = await loadImage(url);
    const canvas = drawScaled(img, PHOTO_PREVIEW_MAX, null);
    return { preview: await canvasToBlob(canvas, PREVIEW_QUALITY), width: img.naturalWidth, height: img.naturalHeight };
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

export function dataUrlToBlob(dataUrl: string): Blob {
  const [head, body] = dataUrl.split(',');
  const mime = (head.match(/data:([^;]+)/) || [])[1] || 'image/jpeg';
  const bin = atob(body || '');
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}
