// ── Tab navigation ────────────────────────────────────────────

document.querySelectorAll('.tab').forEach(tab => {
  tab.addEventListener('click', () => {
    const target = tab.dataset.tab;

    document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
    document.querySelectorAll('.page').forEach(p => p.classList.remove('active'));

    tab.classList.add('active');
    document.getElementById(`page-${target}`).classList.add('active');
  });
});

// ── Load saved settings ───────────────────────────────────────

chrome.storage.sync.get({
  jpegQuality:    92,
  webpQuality:    90,
  alwaysPrompt:   false,
  filenamePrefix: ''
}, (s) => {
  setSlider('jpegQuality', 'jpegQualityVal', s.jpegQuality);
  setSlider('webpQuality', 'webpQualityVal', s.webpQuality);
  document.getElementById('alwaysPrompt').checked    = s.alwaysPrompt;
  document.getElementById('filenamePrefix').value    = s.filenamePrefix;
});

// ── Live slider labels ────────────────────────────────────────

['jpegQuality', 'webpQuality'].forEach(id => {
  document.getElementById(id).addEventListener('input', function () {
    document.getElementById(id + 'Val').textContent = this.value + '%';
  });
});

// ── Save button ───────────────────────────────────────────────

document.getElementById('saveBtn').addEventListener('click', () => {
  const settings = {
    jpegQuality:    parseInt(document.getElementById('jpegQuality').value, 10),
    webpQuality:    parseInt(document.getElementById('webpQuality').value, 10),
    alwaysPrompt:   document.getElementById('alwaysPrompt').checked,
    filenamePrefix: document.getElementById('filenamePrefix').value.trim()
  };

  chrome.storage.sync.set(settings, () => {
    const toast = document.getElementById('toast');
    toast.classList.add('show');
    setTimeout(() => toast.classList.remove('show'), 2800);
  });
});

// ── Helpers ───────────────────────────────────────────────────

function setSlider(sliderId, labelId, value) {
  document.getElementById(sliderId).value          = value;
  document.getElementById(labelId).textContent     = value + '%';
}
