// ============================================================
// Save Image As Format — offscreen.js
// Runs in a hidden offscreen document to access Canvas API.
// Handles PNG, JPEG, WebP via canvas.toDataURL
// and BMP via a custom pure-JS encoder.
// ============================================================

// Whitelist of MIME types we accept — prevents MIME-injection attacks
const ALLOWED_MIMES = new Set([
  'image/png', 'image/jpeg', 'image/jpg', 'image/webp',
  'image/gif', 'image/bmp', 'image/tiff', 'image/avif',
  'image/svg+xml', 'image/x-icon', 'image/vnd.microsoft.icon'
]);

// Maximum canvas area allowed (~64 MP) — prevents memory exhaustion
const MAX_PIXELS = 64_000_000;

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message.target !== 'offscreen') return false;
  if (message.type !== 'convert-image') return false;

  convertImage(message)
    .then(dataUrl => sendResponse({ success: true, dataUrl }))
    .catch(err  => sendResponse({ success: false, error: err.message }));

  return true; // keep channel open for async response
});

// ── Main conversion function ─────────────────────────────────

async function convertImage({ base64, sourceMime, targetFormat, targetMime, jpegQuality, webpQuality }) {
  // ── Security: validate MIME type against whitelist ──
  const safeMime = ALLOWED_MIMES.has(sourceMime) ? sourceMime : 'image/png';

  const img = await loadImage(base64, safeMime);

  // ── Security: reject unreasonably large images ──
  const pixelCount = img.naturalWidth * img.naturalHeight;
  if (pixelCount > MAX_PIXELS) {
    throw new Error(`Image too large (${img.naturalWidth}×${img.naturalHeight} px). Maximum is ~64 MP.`);
  }

  const canvas = document.getElementById('canvas');
  canvas.width  = img.naturalWidth;
  canvas.height = img.naturalHeight;

  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  // JPEG and BMP have no alpha channel → composite onto white background
  if (targetFormat === 'jpeg' || targetFormat === 'bmp') {
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }

  ctx.drawImage(img, 0, 0);

  switch (targetFormat) {
    case 'png':
      return canvas.toDataURL('image/png');

    case 'jpeg': {
      const q = Math.min(100, Math.max(1, jpegQuality ?? 92)) / 100;
      return canvas.toDataURL('image/jpeg', q);
    }

    case 'webp': {
      const q = Math.min(100, Math.max(1, webpQuality ?? 90)) / 100;
      return canvas.toDataURL('image/webp', q);
    }

    case 'bmp':
      return canvasToBmpDataUrl(canvas, ctx);

    default:
      throw new Error(`Unknown format: ${targetFormat}`);
  }
}

// ── Image loader ─────────────────────────────────────────────

function loadImage(base64, mime) {
  // mime is already whitelist-validated before this call
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload  = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to decode image data'));
    img.src = `data:${mime};base64,${base64}`;
  });
}

// ── Custom BMP encoder ────────────────────────────────────────
//
// Chrome's canvas.toDataURL does not support 'image/bmp'.
// This function writes a valid 24-bit Windows BMP from ImageData.
//
// BMP layout:
//   [14 bytes] BITMAPFILEHEADER
//   [40 bytes] BITMAPINFOHEADER
//   [n bytes ] Pixel rows (24-bit BGR, 4-byte row-padded, top-to-bottom
//              because we use negative height in the header)

function canvasToBmpDataUrl(canvas, ctx) {
  const { width, height } = canvas;
  const imageData = ctx.getImageData(0, 0, width, height);
  const pixels = imageData.data; // RGBA, top-to-bottom

  // Each row is padded to a multiple of 4 bytes (24 bpp → 3 bytes/px)
  const rowStride = Math.floor((24 * width + 31) / 32) * 4;
  const pixelDataSize = rowStride * height;
  const fileSize = 14 + 40 + pixelDataSize;

  const buf  = new ArrayBuffer(fileSize);
  const view = new DataView(buf);
  let off = 0;

  // ── BITMAPFILEHEADER (14 bytes) ──
  setU8(view, off++, 0x42);           // 'B'
  setU8(view, off++, 0x4D);           // 'M'
  setU32LE(view, off, fileSize); off += 4;
  setU32LE(view, off, 0);        off += 4; // reserved
  setU32LE(view, off, 54);       off += 4; // pixel data offset

  // ── BITMAPINFOHEADER (40 bytes) ──
  setU32LE(view, off, 40);       off += 4; // header size
  setS32LE(view, off, width);    off += 4; // width
  setS32LE(view, off, -height);  off += 4; // negative → top-down
  setU16LE(view, off, 1);        off += 2; // color planes
  setU16LE(view, off, 24);       off += 2; // bits per pixel
  setU32LE(view, off, 0);        off += 4; // compression (BI_RGB)
  setU32LE(view, off, pixelDataSize); off += 4;
  setS32LE(view, off, 2835);     off += 4; // X ppm (~72 DPI)
  setS32LE(view, off, 2835);     off += 4; // Y ppm
  setU32LE(view, off, 0);        off += 4; // colors in table
  setU32LE(view, off, 0);        off += 4; // important colors

  // ── Pixel data (BGR, white-composited alpha, row-padded) ──
  const rowBytes = new Uint8Array(rowStride); // reuse buffer for padding

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const src = (y * width + x) * 4;
      const alpha = pixels[src + 3] / 255;
      // Composite RGBA onto white background
      const r = Math.round(pixels[src]     * alpha + 255 * (1 - alpha));
      const g = Math.round(pixels[src + 1] * alpha + 255 * (1 - alpha));
      const b = Math.round(pixels[src + 2] * alpha + 255 * (1 - alpha));
      const dstX = x * 3;
      rowBytes[dstX]     = b; // BMP stores BGR
      rowBytes[dstX + 1] = g;
      rowBytes[dstX + 2] = r;
    }
    // Zero-pad remaining bytes in row
    for (let p = width * 3; p < rowStride; p++) rowBytes[p] = 0;
    // Copy row into buffer
    new Uint8Array(buf, off, rowStride).set(rowBytes);
    off += rowStride;
  }

  // ── Encode to base64 data URL ──
  const bytes = new Uint8Array(buf);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 8192) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192));
  }
  return 'data:image/bmp;base64,' + btoa(binary);
}

// ── DataView helpers ─────────────────────────────────────────

function setU8(view, off, val)     { view.setUint8(off, val); }
function setU16LE(view, off, val)  { view.setUint16(off, val, true); }
function setU32LE(view, off, val)  { view.setUint32(off, val, true); }
function setS32LE(view, off, val)  { view.setInt32(off, val, true); }
