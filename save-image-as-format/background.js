// ============================================================
// Save Image As Format — background.js (Service Worker)
// Clean, privacy-first image format converter.
// No analytics. No telemetry. No external requests.
// ============================================================

const FORMATS = {
  png:  { label: 'PNG (.png)',  mime: 'image/png',  ext: 'png'  },
  jpeg: { label: 'JPEG (.jpg)', mime: 'image/jpeg', ext: 'jpg'  },
  webp: { label: 'WebP (.webp)',mime: 'image/webp', ext: 'webp' },
  bmp:  { label: 'BMP (.bmp)', mime: 'image/bmp',  ext: 'bmp'  }
};

// ── Context menu setup ──────────────────────────────────────

chrome.runtime.onInstalled.addListener(() => {
  buildContextMenus();
  // Open side panel when the extension icon is clicked
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
});
chrome.runtime.onStartup.addListener(buildContextMenus);

function buildContextMenus() {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: 'siaf-parent',
      title: 'Save Image As Format',
      contexts: ['image']
    });
    for (const [key, { label }] of Object.entries(FORMATS)) {
      chrome.contextMenus.create({
        id: `siaf-${key}`,
        parentId: 'siaf-parent',
        title: label,
        contexts: ['image']
      });
    }
  });
}

// ── Context menu click handler ──────────────────────────────

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  const id = info.menuItemId;
  if (!id.startsWith('siaf-')) return;

  const formatKey = id.replace('siaf-', '');
  const format = FORMATS[formatKey];
  if (!format) return;

  const imageUrl = info.srcUrl;
  if (!imageUrl) return;

  try {
    await convertAndDownload(imageUrl, formatKey, format);
  } catch (err) {
    console.error('[SaveImageAsFormat] Conversion failed:', err);
  }
});

// ── Core conversion pipeline ────────────────────────────────

async function convertAndDownload(url, formatKey, format) {
  // 1. Fetch the image (extension host permissions bypass CORS)
  const response = await fetch(url, { credentials: 'omit' });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status} fetching image`);
  }

  const blob = await response.blob();
  const sourceMime = blob.type || 'image/png';

  // 2. Convert ArrayBuffer → base64 string (chunked to avoid stack overflow)
  const arrayBuffer = await blob.arrayBuffer();
  const base64 = arrayBufferToBase64(arrayBuffer);

  // 3. Load user settings
  const settings = await getSettings();

  // 4. Ensure offscreen document is alive for canvas operations
  await ensureOffscreenDocument();

  // 5. Send to offscreen document for canvas conversion
  const result = await chrome.runtime.sendMessage({
    target: 'offscreen',
    type: 'convert-image',
    base64,
    sourceMime,
    targetFormat: formatKey,
    targetMime: format.mime,
    jpegQuality: settings.jpegQuality ?? 92,
    webpQuality: settings.webpQuality ?? 90
  });

  if (!result || !result.success) {
    throw new Error(result?.error ?? 'Unknown conversion error');
  }

  // 6. Build clean filename
  const filename = buildFilename(url, format.ext, settings);

  // 7. Trigger download via chrome.downloads
  await chrome.downloads.download({
    url: result.dataUrl,
    filename: filename,
    saveAs: settings.alwaysPrompt ?? false
  });
}

// ── Offscreen document management ───────────────────────────

let offscreenCreating = null;

async function ensureOffscreenDocument() {
  const contexts = await chrome.runtime.getContexts({
    contextTypes: ['OFFSCREEN_DOCUMENT']
  });
  if (contexts.length > 0) return;

  // Guard against concurrent creation
  if (offscreenCreating) {
    await offscreenCreating;
    return;
  }

  offscreenCreating = chrome.offscreen.createDocument({
    url: chrome.runtime.getURL('offscreen.html'),
    reasons: ['BLOBS'],
    justification: 'Canvas-based image format conversion (PNG/JPEG/WebP/BMP)'
  });

  await offscreenCreating;
  offscreenCreating = null;
}

// ── Utility helpers ─────────────────────────────────────────

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 8192;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function buildFilename(url, ext, settings) {
  try {
    const pathname = new URL(url).pathname;
    let name = pathname.split('/').pop() || 'image';
    // Strip existing extension
    name = name.replace(/\.[a-zA-Z0-9]{1,6}$/, '');
    // Keep only safe characters
    name = name.replace(/[^a-zA-Z0-9_\-. ]/g, '_').trim() || 'image';
    // Sanitize user-supplied prefix: only alphanumeric, dash, underscore — no path separators
    const rawPrefix = (settings.filenamePrefix ?? '').replace(/[^a-zA-Z0-9_\-]/g, '').slice(0, 32);
    const prefix = rawPrefix ? rawPrefix + '_' : '';
    return `${prefix}${name}.${ext}`;
  } catch {
    return `image.${ext}`;
  }
}

async function getSettings() {
  return new Promise((resolve) => {
    chrome.storage.sync.get({
      jpegQuality: 92,
      webpQuality: 90,
      alwaysPrompt: false,
      filenamePrefix: ''
    }, resolve);
  });
}
