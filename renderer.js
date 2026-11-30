const stage = document.getElementById('stage');
const well = document.getElementById('well');
const glyphUse = document.querySelector('#glyph-icon use');
const glyph = document.querySelector('.glyph');
const wellText = document.querySelector('.well-text');
const wellTitle = document.getElementById('well-title');
const wellMeta = document.getElementById('well-meta');
const tPct = document.getElementById('t-pct');
const map = document.getElementById('map');
const warn = document.getElementById('warn');
const warnTitle = document.getElementById('warn-title');
const warningList = document.getElementById('warning-list');
const tDetail = document.getElementById('t-detail');
const tBytes = document.getElementById('t-bytes');
const safeNote = document.getElementById('safe-note');

const modePanel = document.getElementById('mode-panel');
const modeGroup = modePanel.querySelector('.mode-segments');
const modeButtons = Array.from(document.querySelectorAll('.mode-btn'));
const modeNote = document.getElementById('mode-note');
const primary = document.getElementById('primary');
const primaryLabel = primary.querySelector('.label');
const secondary = document.getElementById('secondary');
const srStatus = document.getElementById('sr-status');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

const settingsDialog = document.getElementById('settings');
const settingsButton = document.getElementById('btn-settings');
const segs = Array.from(document.querySelectorAll('.seg[data-setting]'));
const SWITCHES = {
  motion: document.getElementById('set-motion'),
  autoDismiss: document.getElementById('set-dismiss'),
  onTop: document.getElementById('set-top'),
};
const elevateDialog = document.getElementById('elevate');
const elevateTitle = document.getElementById('elevate-title');
const elevateBody = document.getElementById('elevate-body');
const elevateNote = document.getElementById('elevate-note');
const elevateError = document.getElementById('elevate-error');
const elevateConfirm = document.getElementById('elevate-confirm');
const elevateLabel = elevateConfirm.querySelector('.label');

const query = new URLSearchParams(window.location.search);
const smoke = query.has('smoke');

const HOLD_MS = 800;
const CLEAN_RESULT_MS = 4000;
const ASSIST_CONFIRM_MS = 5000;
const MAP_COLS = 35;
const MAP_ROWS = 14;
const MAP_PITCH = 15; // cell + gap in px, matches #map in styles.css
const POP = [{ transform: 'scale(1.7)' }, { transform: 'scale(1)' }];
const POP_TIMING = { duration: 300, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' };

let state = 'idle'; // idle | hungry | devouring | done | error
let target = null;
let dropNote = '';
let secureMode = 'normal';
let secureModeRequestPending = false;
let unsubProgress = null;
let dragDepth = 0;
let dragging = false;
let hold = null;
let keyHoldAt = 0;
let assistUntil = 0;
let assistTimer = null;
let nudgeTimer = null;
let resultTimer = null;
let cascadeTimer = null;
let startedAt = 0;
let bytesDone = 0;
let bytesTotal = 0;
let pass = 0;
let written = 0;
let elevateMode = null;
let elevateBusy = false;
let settings = {
  theme: 'system',
  motion: query.get('motion') === 'reduced' ? 'reduced' : 'system',
  confirm: 'hold',
  onTop: false,
  autoDismiss: true,
};

const ELEVATE_COPY = {
  aggressive: 'It adds a ReTrim, which asks Windows to re-trim the whole drive after the wipe. Windows will ask for permission, then The Devourer reopens in Aggressive mode.',
  extreme: 'It adds a ReTrim and a free-space wipe, and both need administrator rights. Windows will ask for permission, then The Devourer reopens in Extreme mode.',
};

const MODE_COPY = {
  normal: { label: 'Normal', note: 'Four overwrite passes, then delete.' },
  aggressive: { label: 'Aggressive', note: 'Adds a drive ReTrim. Needs administrator.' },
  extreme: { label: 'Extreme', note: 'Also wipes free space. Needs administrator, can be slow.' },
};

const PHASE_COPY = {
  INIT: 'Opening the file',
  INSPECT: 'Verifying it is a regular file',
  'LINK GUARD': 'Rejecting links and reparse points',
  'MEDIA RISK': 'Checking SSD, TRIM and BitLocker',
  'VSS CHECK': 'Checking Windows shadow copies',
  'STRIP ATTRS': 'Clearing blocking file attributes',
  'LOCK CHECK': 'Making sure nothing else has it open',
  'ENUM ADS': 'Looking for hidden NTFS streams',
  'RENAME LOCAL': 'Replacing the name with random hex',
  'RELOCATE %TEMP%': 'Moving it into a random temp folder',
  'OPEN DATA': 'Opening it for writing',
  'TRUNC DATA': 'Truncating to zero bytes',
  'WIPE TIMES': 'Resetting timestamps',
  'FINAL FLUSH': 'Flushing metadata to disk',
  ARTIFACTS: 'Removing recent-file shortcuts',
  RETRIM: 'Asking Windows to retrim the drive',
  'FREE SPACE': 'Filling free space with random data, then deleting it',
};

const PASS_COPY = {
  ZERO: (n) => (n === '1' ? 'Writing zeroes (0x00)' : 'Writing zeroes again (0x00)'),
  ONES: () => 'Writing ones (0xFF)',
  RNG: () => 'Writing cryptographic random bytes',
};

const STEP_TITLES = {
  check: 'Checking the file and drive',
  streams: 'Wiping hidden streams',
  rename: 'Randomizing the name',
  unlink: 'Removing the file and its traces',
  retrim: 'Retrimming the drive',
  freespace: 'Wiping free space',
};

const PASS_STATE = [null, 'zero', 'one', 'rng', 'zero'];

const FILE_ICONS = [
  [/^pdf$/, 'file-pdf'],
  [/^(docx?|rtf|odt|pages)$/, 'file-doc'],
  [/^(xlsx?|csv|ods|numbers)$/, 'file-xls'],
  [/^(pptx?|odp|key)$/, 'file-ppt'],
  [/^(zip|7z|rar|tar|gz|tgz|bz2|xz|iso|cab)$/, 'file-zip'],
  [/^(jpe?g|png|gif|webp|bmp|heic|tiff?|svg|raw|psd)$/, 'file-image'],
  [/^(mp4|mov|mkv|avi|webm|wmv|m4v)$/, 'file-video'],
  [/^(mp3|wav|flac|m4a|ogg|aac|wma)$/, 'file-audio'],
  [/^(js|ts|jsx|tsx|py|json|html?|css|c|cpp|h|cs|java|go|rs|rb|php|sh|ps1|bat|sql|xml|ya?ml)$/, 'file-code'],
  [/^(txt|md|log|ini|cfg|conf)$/, 'file-text'],
];

// Pre-flight failures happen before any byte is written, so the card can say the file is intact.
const ERROR_COPY = [
  [/locked by another process/i, 'File is in use', 'Close the program that has it open, then try again.', true],
  [/hard links?/i, 'File has other names', 'Remove its other hard links first, so no copy stays reachable.', true],
  [/symbolic link|reparse point/i, "That's a link, not a file", 'Links are never followed. Choose the real file instead.', true],
  [/not a regular file/i, 'Not a regular file', "Folders and devices can't be devoured. Choose a single file.", true],
  [/expired or invalid/i, 'Selection expired', 'Choose the file again.', true],
  [/already being devoured/i, 'Already devouring', 'Wait for the current file to finish.', true],
  [/ENOENT|no such file/i, 'File not found', 'It may have been moved or deleted already.', false],
  [/EACCES|EPERM|permission|access is denied/i, 'Access denied', 'The file is protected, or administrator rights are needed.', false],
];

function clamp01(n) {
  return Math.max(0, Math.min(1, Number(n) || 0));
}

function unitOf(n) {
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  while (n >= 1024 ** (i + 1) && i < units.length - 1) i++;
  return { div: 1024 ** i, unit: units[i] };
}

function decimalsFor(n, div) {
  return div === 1 || n / div >= 100 ? 0 : 1;
}

function fmtBytes(n) {
  if (!n || n <= 0) return '0 B';
  const { div, unit } = unitOf(n);
  return `${(n / div).toFixed(decimalsFor(n, div))} ${unit}`;
}

// Both numbers share the total's unit and precision so the pair never jitters in width.
function fmtWritten(done, total) {
  const { div, unit } = unitOf(total);
  const places = decimalsFor(total, div);
  return `${(Math.min(done, total) / div).toFixed(places)} of ${(total / div).toFixed(places)} ${unit} written`;
}

function fmtSeconds(s) {
  if (s < 60) return `${s.toFixed(s < 10 ? 1 : 0)} s`;
  return `${Math.floor(s / 60)} min ${Math.round(s % 60)} s`;
}

function extOf(name) {
  const match = /\.([a-z0-9]{1,8})$/i.exec(name || '');
  return match ? match[1].toLowerCase() : '';
}

function iconFor(name) {
  const ext = extOf(name);
  return FILE_ICONS.find(([pattern]) => pattern.test(ext))?.[1] || 'file';
}

function folderOf(displayPath) {
  const parts = String(displayPath || '').split(/[\\/]/).filter(Boolean);
  return parts.length > 1 ? parts[parts.length - 2] : '';
}

function cleanError(message) {
  return String(message || 'Unknown error').replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '');
}

function describeError(message) {
  const hit = ERROR_COPY.find(([pattern]) => pattern.test(message));
  return hit
    ? { title: hit[1], hint: hit[2], untouched: hit[3] }
    : { title: "Couldn't devour that file", hint: 'Nothing else was changed after this error.', untouched: false };
}

function announce(text, urgent = false) {
  srStatus.setAttribute('aria-live', urgent ? 'assertive' : 'polite');
  srStatus.textContent = text;
}

function moving() {
  return !document.documentElement.classList.contains('reduce-motion');
}

function syncMotion() {
  document.documentElement.classList.toggle('reduce-motion', settings.motion === 'reduced' || reducedMotion.matches);
}

function armedLabel() {
  return settings.confirm === 'double' ? 'Devour' : 'Hold to devour';
}

function kbd(text) {
  const el = document.createElement('kbd');
  el.textContent = text;
  return el;
}

// ---------------------------------------------------------------- the block map

const cells = Array.from({ length: MAP_COLS * MAP_ROWS }, (_, i) => {
  const cell = document.createElement('i');
  const col = i % MAP_COLS;
  const row = Math.floor(i / MAP_COLS);
  cell.style.setProperty('--col', col);
  cell.style.setProperty('--d', Math.round(Math.hypot(col - (MAP_COLS - 1) / 2, (row - (MAP_ROWS - 1) / 2) * 1.4) * 24));
  cell.style.setProperty('--fy', `${((MAP_ROWS - 1) / 2 - row) * MAP_PITCH}px`);
  return cell;
});
map.append(...cells);

function mapIdle() {
  map.classList.remove('flat');
  setHead(-1);
  for (const cell of cells) delete cell.dataset.s;
}

// Illustration only: the renderer never sees file contents, so the pattern is seeded from the name.
function mapData(name, cascade) {
  let seed = [...String(name)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
  const rand = () => {
    seed = (seed * 1103515245 + 12345) >>> 0;
    return seed / 4294967296;
  };
  const phase = rand() * 6;
  clearTimeout(cascadeTimer);
  map.classList.remove('flat');
  map.classList.toggle('cascade', cascade && moving());
  setHead(-1);
  cells.forEach((cell, i) => {
    const col = i % MAP_COLS;
    const row = Math.floor(i / MAP_COLS);
    const wave = 0.5 + 0.5 * Math.sin(col * 0.31 + phase) * Math.cos(row * 0.83 + phase * 0.7);
    cell.style.setProperty('--o', (0.14 + 0.52 * (0.6 * wave + 0.4 * rand())).toFixed(2));
    cell.dataset.s = 'data';
  });
  if (cascade) cascadeTimer = setTimeout(() => map.classList.remove('cascade'), 900);
}

function setHead(index) {
  map.querySelector('[data-head]')?.removeAttribute('data-head');
  if (index >= 0 && index < cells.length) cells[index].dataset.head = '';
}

function flipTo(n, count) {
  const next = PASS_STATE[n];
  let pops = 0;
  for (; written < Math.min(count, cells.length); written++) {
    const cell = cells[written];
    if (next === 'rng') cell.style.setProperty('--o', (0.12 + Math.random() * 0.88).toFixed(2));
    cell.dataset.s = next;
    if (moving() && pops++ < 48) cell.animate(POP, POP_TIMING);
  }
  setHead(written < cells.length ? written : -1);
}

// ---------------------------------------------------------------- view helpers

function setIcon(name) {
  const href = `#i-${name}`;
  if (glyphUse.getAttribute('href') === href) return;
  glyphUse.setAttribute('href', href);
  if (moving()) glyph.animate([{ transform: 'scale(0.82)', opacity: 0.4 }, { transform: 'scale(1)', opacity: 1 }], { duration: 420, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' });
}

function setHeader(title, meta) {
  const changed = wellTitle.textContent !== title;
  wellTitle.textContent = title;
  wellMeta.replaceChildren(...(Array.isArray(meta) ? meta : [meta]));
  if (changed && moving()) wellText.animate([{ opacity: 0, transform: 'translateY(4px)' }, { opacity: 1, transform: 'none' }], { duration: 260, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' });
}

function setFoot(detail, bytes = '') {
  tDetail.textContent = detail;
  tBytes.textContent = bytes;
  tDetail.hidden = !detail;
  tBytes.hidden = !bytes;
}

function setPrimary(label) {
  if (primaryLabel.textContent === label) return;
  primaryLabel.textContent = label;
  primaryLabel.classList.remove('swap');
  void primaryLabel.offsetWidth;
  primaryLabel.classList.add('swap');
}

function setFill(value) {
  primary.style.setProperty('--fill', value);
}

function idleMeta() {
  return ['or press ', kbd('Ctrl'), ' ', kbd('O'), ' to choose one'];
}

function armedMeta() {
  const folder = folderOf(target.displayPath);
  return folder ? `${fmtBytes(target.size)} in ${folder}` : fmtBytes(target.size);
}

function renderRest() {
  if (dragging && (state === 'idle' || state === 'hungry')) {
    setIcon('tray-arrow-down');
    setHeader(state === 'hungry' ? 'Release to swap the file' : 'Release to arm', 'One file at a time');
  } else if (state === 'idle') {
    setIcon('tray-arrow-down');
    setHeader('Drop a file to devour', idleMeta());
  } else if (state === 'hungry') {
    setIcon(iconFor(target.name));
    setHeader(target.name, armedMeta());
  }
}

function enter(next) {
  state = next;
  stage.classList.remove('state-idle', 'state-hungry', 'state-devouring', 'state-done', 'state-error');
  stage.classList.add(`state-${next}`);
  secondary.hidden = next !== 'hungry';
  warn.hidden = true;
  safeNote.hidden = true;
  primary.setAttribute('aria-disabled', next === 'devouring' ? 'true' : 'false');
  setModeLocked(next === 'devouring' || secureModeRequestPending);
}

function clearTimers() {
  clearTimeout(resultTimer);
  clearTimeout(nudgeTimer);
  clearTimeout(assistTimer);
  resultTimer = nudgeTimer = assistTimer = null;
  assistUntil = 0;
  stage.classList.remove('auto-return');
}

function stopProgress() {
  if (unsubProgress) {
    unsubProgress();
    unsubProgress = null;
  }
}

// ---------------------------------------------------------------- secure mode

function applySecureMode(mode) {
  if (!MODE_COPY[mode] || state === 'devouring') return;
  secureMode = mode;
  modeButtons.forEach((button, i) => {
    const active = button.dataset.mode === mode;
    button.setAttribute('aria-checked', active ? 'true' : 'false');
    button.tabIndex = active ? 0 : -1;
    if (active) modeGroup.style.setProperty('--mode-index', i);
  });
  modeNote.textContent = MODE_COPY[mode].note;
}

async function requestSecureMode(mode) {
  if (!MODE_COPY[mode] || mode === secureMode || state === 'devouring' || secureModeRequestPending) return;

  secureModeRequestPending = true;
  setModeLocked(true);
  try {
    const response = await devourer.requestSecureMode(mode);
    if (response?.approved) {
      applySecureMode(response.mode);
    } else if (response?.needsElevation) {
      openElevate(response.mode);
    }
  } catch (error) {
    console.error('[devourer] secure mode request failed', error);
  } finally {
    secureModeRequestPending = false;
    if (state !== 'devouring') setModeLocked(false);
  }
}

function setModeLocked(locked) {
  modePanel.classList.toggle('is-locked', locked);
  for (const button of modeButtons) button.disabled = locked;
}

// ---------------------------------------------------------------- dialogs

function openDialog(dialog) {
  if (dialog.open) return;
  dialog.showModal();
}

function closeDialog(dialog) {
  if (!dialog.open) return;
  dialog.close();
}

function setElevateBusy(busy, label) {
  elevateBusy = busy;
  elevateConfirm.setAttribute('aria-disabled', busy ? 'true' : 'false');
  elevateLabel.textContent = label;
}

function openElevate(mode) {
  elevateMode = mode;
  elevateTitle.textContent = `${MODE_COPY[mode].label} mode needs administrator access`;
  elevateBody.textContent = ELEVATE_COPY[mode];
  elevateNote.hidden = !target;
  elevateError.hidden = true;
  elevateError.textContent = '';
  setElevateBusy(false, 'Restart as admin');
  openDialog(elevateDialog);
}

async function confirmElevate() {
  if (elevateBusy || !elevateMode) return;
  setElevateBusy(true, 'Waiting for Windows');
  const response = await devourer.restartElevated(elevateMode).catch((error) => ({ ok: false, error: error.message }));
  if (response?.ok) return; // the elevated copy is starting and this one is quitting
  setElevateBusy(false, 'Try again');
  elevateError.textContent = response?.error || "Windows didn't grant administrator access, so nothing changed.";
  elevateError.hidden = false;
}

// ---------------------------------------------------------------- settings

function renderSettings() {
  for (const [key, el] of Object.entries(SWITCHES)) {
    const on = key === 'motion' ? settings.motion === 'reduced' : Boolean(settings[key]);
    el.setAttribute('aria-checked', on ? 'true' : 'false');
  }
  for (const seg of segs) {
    const buttons = Array.from(seg.querySelectorAll('[data-value]'));
    buttons.forEach((button, i) => {
      const active = button.dataset.value === settings[seg.dataset.setting];
      button.setAttribute('aria-checked', active ? 'true' : 'false');
      button.tabIndex = active ? 0 : -1;
      if (active) seg.style.setProperty('--seg-index', i);
    });
  }
}

function applySettings(next) {
  settings = { ...settings, ...next };
  syncMotion();
  renderSettings();
  if (state === 'hungry' && !hold && !assistUntil) setPrimary(armedLabel());
}

// Optimistic: the UI follows at once, main validates and stores, and its answer is the final word.
function updateSetting(key, value) {
  applySettings({ [key]: value });
  devourer.setSetting(key, value)
    .then((response) => response?.settings && applySettings(response.settings))
    .catch((error) => console.error('[devourer] saving a setting failed', error));
}

function toggleSettings() {
  if (settingsDialog.open) closeDialog(settingsDialog);
  else openDialog(settingsDialog);
}

// ---------------------------------------------------------------- progress

function stepOf(phase) {
  if (/^(INIT|INSPECT|LINK GUARD|MEDIA RISK|VSS CHECK|STRIP ATTRS|LOCK CHECK)$/.test(phase)) return 'check';
  if (phase === 'ENUM ADS' || phase === 'ADS MAP' || phase.startsWith('ADS ')) return 'streams';
  if (/^(RENAME LOCAL|RELOCATE %TEMP%|OPEN DATA)$/.test(phase)) return 'rename';
  if (phase.startsWith('DATA ')) return 'overwrite';
  if (/^(TRUNC DATA|WIPE TIMES|FINAL FLUSH|ARTIFACTS)$/.test(phase)) return 'unlink';
  if (phase === 'RETRIM') return 'retrim';
  if (phase === 'FREE SPACE') return 'freespace';
  return null;
}

function detailFor(phase, detail) {
  const dataPass = /^DATA (\d)\/4 (ZERO|ONES|RNG)$/.exec(phase);
  if (dataPass) return PASS_COPY[dataPass[2]](dataPass[1]);
  if (phase === 'ADS MAP') return detail ? `${detail[0].toUpperCase()}${detail.slice(1)}` : 'Hidden streams mapped';
  if (phase.startsWith('ADS ')) return 'Overwriting a hidden stream';
  if ((phase === 'RETRIM' || phase === 'FREE SPACE') && /not selected/.test(detail || '')) return 'Not part of this mode';
  return PHASE_COPY[phase] || '';
}

function passFraction(n) {
  const main = target?.size || 0;
  if (main <= 0 || bytesTotal <= 0) return 1;
  const offset = bytesTotal - 4 * main + (n - 1) * main;
  return clamp01((bytesDone - offset) / main);
}

function showPass(n, fraction) {
  if (n !== pass) {
    if (pass) flipTo(pass, cells.length);
    pass = n;
    written = 0;
    announce(`Pass ${n} of 4`);
  }
  flipTo(n, Math.floor(fraction * cells.length));
}

function flatten() {
  if (pass) flipTo(pass, cells.length);
  pass = 0;
  setHead(-1);
  map.classList.add('flat');
}

function onProgress(p) {
  if (state !== 'devouring' || !p) return;
  const phase = String(p.phase || '');
  const step = stepOf(phase);
  if (Number.isFinite(p.bytesDone)) bytesDone = p.bytesDone;
  if (Number.isFinite(p.bytesTotal)) bytesTotal = p.bytesTotal;

  const pct = clamp01(p.pct);
  tPct.textContent = `${Math.round(pct * 100)}%`;
  setFill(pct);

  const dataPass = /^DATA (\d)\/4/.exec(phase);
  if (dataPass) showPass(Number(dataPass[1]), passFraction(Number(dataPass[1])));
  else if (['unlink', 'retrim', 'freespace'].includes(step) && !map.classList.contains('flat')) flatten();

  const meta = step === 'overwrite' && pass ? `Overwriting, pass ${pass} of 4` : STEP_TITLES[step];
  if (meta) setHeader(target.name, meta);
  setFoot(detailFor(phase, p.detail), bytesTotal > 0 ? fmtWritten(bytesDone, bytesTotal) : '');
}

// ---------------------------------------------------------------- the flow

function setTarget(file) {
  if (state === 'devouring') return;
  clearTimers();
  endHold(true);
  target = {
    id: file.id,
    name: file.name || 'file',
    size: file.size || 0,
    displayPath: file.displayPath || file.name,
  };
  enter('hungry');
  renderRest();
  setFoot(dropNote);
  setPrimary(armedLabel());
  setFill(0);
  mapData(target.name, true);
  primary.focus({ preventScroll: true });
  announce(settings.confirm === 'double'
    ? `${target.name}, ${fmtBytes(target.size)}, selected. Activate Devour twice to delete it permanently, or press Escape to cancel.`
    : `${target.name}, ${fmtBytes(target.size)}, selected. Press and hold Devour to delete it permanently, or press Escape to cancel.`);
}

function resetUI() {
  clearTimers();
  stopProgress();
  endHold(true);
  target = null;
  dropNote = '';
  pass = 0;
  written = 0;
  enter('idle');
  renderRest();
  setFoot('');
  setPrimary('Choose file');
  setFill(0);
  tPct.textContent = '0%';
  mapIdle();
}

async function startDevour() {
  if (!target || state !== 'hungry') return;
  clearTimers();
  endHold(true);
  const { id } = target;
  bytesDone = 0;
  bytesTotal = 0;
  pass = 0;
  written = 0;
  startedAt = performance.now();
  enter('devouring');
  setPrimary('Devouring');
  setFill(0);
  tPct.textContent = '0%';
  announce(`Devouring ${target.name}`);

  stopProgress();
  unsubProgress = devourer.onProgress(onProgress);
  onProgress({ pct: 0, phase: 'INIT' });

  try {
    const response = await devourer.shredFile(id, { mode: secureMode });
    stopProgress();
    if (!response?.success) throw new Error(response?.error || 'Unknown error');
    showDone(response);
  } catch (err) {
    showError(err.message);
  }
}

function renderWarnings(warnings) {
  warningList.replaceChildren(...warnings.map((warning, n) => {
    const item = document.createElement('li');
    const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
    const text = document.createElement('span');
    icon.classList.add('icon');
    icon.setAttribute('aria-hidden', 'true');
    use.setAttribute('href', '#i-warning');
    icon.append(use);
    text.textContent = warning;
    item.style.setProperty('--n', n);
    item.append(icon, text);
    return item;
  }));
  warnTitle.textContent = `${warnings.length} best-effort warning${warnings.length === 1 ? '' : 's'}`;
  warn.hidden = warnings.length === 0;
}

function showDone(response) {
  flatten();
  tPct.textContent = '100%';
  const warnings = Array.isArray(response.warnings) ? response.warnings : [];
  setFill(warnings.length ? 0 : 1);
  const mode = MODE_COPY[response.mode]?.label || MODE_COPY[secureMode].label;

  enter('done');
  setIcon('check-circle');
  setHeader('Devoured', `${target.name}, ${fmtBytes(target.size)}, in ${fmtSeconds((performance.now() - startedAt) / 1000)}`);
  setFoot(warnings.length ? `${mode} mode finished with warnings` : `${mode} mode, no warnings`, bytesTotal > 0 ? `${fmtBytes(bytesTotal)} written` : '');
  renderWarnings(warnings);
  setPrimary('Done');
  if (warnings.length === 0 && settings.autoDismiss) {
    stage.classList.add('auto-return');
    resultTimer = setTimeout(resetUI, CLEAN_RESULT_MS);
  }
  announce(warnings.length
    ? `Devoured, with ${warnings.length} best-effort warning${warnings.length === 1 ? '' : 's'}.`
    : 'Devoured.');
}

function showError(rawMessage) {
  stopProgress();
  clearTimers();
  endHold(true);
  const message = cleanError(rawMessage);
  const info = describeError(message);
  const name = target?.name;

  enter('error');
  setIcon('warning-circle');
  setHeader(info.title, info.hint);
  setFoot(message);
  safeNote.querySelector('span').textContent = info.untouched ? 'Nothing was overwritten' : '';
  safeNote.hidden = !info.untouched;
  setPrimary('OK');
  setFill(0);
  if (info.untouched && name) mapData(name, false);
  announce(`${info.title}. ${info.hint} ${info.untouched ? 'Nothing was overwritten.' : ''}`, true);
  console.error('[devourer]', message);
}

async function pick() {
  if (state === 'devouring') return;
  try {
    const file = await devourer.pickFile();
    if (file) {
      dropNote = '';
      setTarget(file);
    }
  } catch (err) {
    showError(err.message);
  }
}

// ---------------------------------------------------------------- hold to devour

function beginHold() {
  if (state !== 'hungry' || hold) return;
  clearTimeout(nudgeTimer);
  hold = { timer: setTimeout(completeHold, HOLD_MS) };
  stage.classList.add('is-holding');
  setPrimary('Keep holding');
}

function endHold(silent = false) {
  if (!hold) return;
  clearTimeout(hold.timer);
  hold = null;
  stage.classList.remove('is-holding');
  if (state === 'hungry') setPrimary(armedLabel());
  if (!silent && state === 'hungry') {
    nudge();
  }
}

function completeHold() {
  hold = null;
  stage.classList.remove('is-holding');
  startDevour();
}

function nudge() {
  primary.classList.remove('nudge');
  void primary.offsetWidth;
  primary.classList.add('nudge');
  tDetail.hidden = false;
  tDetail.textContent = 'Keep holding the button to devour';
  clearTimeout(nudgeTimer);
  nudgeTimer = setTimeout(() => state === 'hungry' && setFoot(dropNote), 1800);
}

// The click-twice setting, and screen readers (a pointerless click, no way to hold), confirm with a second activation.
function confirmTwice(assistive) {
  if (Date.now() < assistUntil) {
    clearTimers();
    startDevour();
    return;
  }
  assistUntil = Date.now() + ASSIST_CONFIRM_MS;
  setPrimary(assistive ? 'Activate again' : 'Click again');
  announce(`${assistive ? 'Activate' : 'Click'} again to permanently devour ${target.name}.`, true);
  clearTimeout(assistTimer);
  assistTimer = setTimeout(() => {
    assistUntil = 0;
    if (state === 'hungry') setPrimary(armedLabel());
  }, ASSIST_CONFIRM_MS);
}

primary.addEventListener('pointerdown', (event) => {
  if (event.button !== 0 || state !== 'hungry' || settings.confirm !== 'hold') return;
  try {
    primary.setPointerCapture(event.pointerId);
  } catch (_) {
    // Synthetic pointers have nothing to capture.
  }
  beginHold();
});
primary.addEventListener('pointerup', () => endHold());
primary.addEventListener('pointercancel', () => endHold(true));
primary.addEventListener('contextmenu', (event) => state === 'hungry' && event.preventDefault());

primary.addEventListener('keydown', (event) => {
  if (state !== 'hungry' || settings.confirm !== 'hold' || (event.key !== 'Enter' && event.key !== ' ')) return;
  event.preventDefault();
  keyHoldAt = Date.now();
  if (!event.repeat) beginHold();
});

primary.addEventListener('keyup', (event) => {
  if (settings.confirm !== 'hold' || (event.key !== 'Enter' && event.key !== ' ')) return;
  if (state === 'hungry') event.preventDefault();
  keyHoldAt = Date.now();
  endHold();
});

function dismiss() {
  resetUI();
}

function cancelTarget() {
  resetUI();
}

primary.addEventListener('click', (event) => {
  if (state === 'idle') pick();
  else if (state === 'done' || state === 'error') dismiss();
  else if (state === 'hungry' && settings.confirm === 'double') confirmTwice(false);
  else if (state === 'hungry' && event.detail === 0 && Date.now() - keyHoldAt > 600) confirmTwice(true);
});

well.addEventListener('click', () => {
  if (state === 'idle') pick();
});

secondary.addEventListener('click', cancelTarget);

settingsButton.addEventListener('click', toggleSettings);
document.getElementById('btn-min').addEventListener('click', () => {
  devourer.minimizeWindow();
});
document.getElementById('btn-close').addEventListener('click', () => devourer.closeWindow());

for (const dialog of [settingsDialog, elevateDialog]) {
  for (const el of dialog.querySelectorAll('[data-close]')) {
    el.addEventListener('click', () => closeDialog(dialog));
  }
}
elevateConfirm.addEventListener('click', confirmElevate);

for (const [key, el] of Object.entries(SWITCHES)) {
  el.addEventListener('click', () => {
    const on = el.getAttribute('aria-checked') !== 'true';
    updateSetting(key, key === 'motion' ? (on ? 'reduced' : 'system') : on);
  });
}

for (const seg of segs) {
  for (const button of seg.querySelectorAll('[data-value]')) {
    button.addEventListener('click', () => {
      if (settings[seg.dataset.setting] === button.dataset.value) return;
      updateSetting(seg.dataset.setting, button.dataset.value);
    });
  }
}


for (const button of modeButtons) {
  button.addEventListener('click', () => requestSecureMode(button.dataset.mode));
}

// Arrow keys only move focus: selecting Aggressive or Extreme can open an elevation prompt.
modeGroup.addEventListener('keydown', (event) => {
  const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
  if (!step) return;
  event.preventDefault();
  const i = modeButtons.indexOf(document.activeElement);
  const next = modeButtons[(i + step + modeButtons.length) % modeButtons.length];
  modeButtons.forEach((button) => { button.tabIndex = button === next ? 0 : -1; });
  next.focus();
});

// In the settings radio groups the arrows select, as radios do; nothing here can trigger an elevation prompt.
for (const seg of segs) {
  seg.addEventListener('keydown', (event) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const buttons = Array.from(seg.querySelectorAll('[data-value]'));
    const next = buttons[(buttons.indexOf(document.activeElement) + step + buttons.length) % buttons.length];
    next.click();
    next.focus();
  });
}

document.addEventListener('keydown', (event) => {
  const openDialogEl = [elevateDialog, settingsDialog].find((dialog) => dialog.open);
  if (event.key === 'Escape') {
    if (openDialogEl) {
      event.preventDefault();
      closeDialog(openDialogEl);
    } else if (hold) {
      endHold(true);
    } else if (state === 'hungry') {
      cancelTarget();
    } else if (state === 'done' || state === 'error') {
      dismiss();
    }
    return;
  }
  if ((event.ctrlKey || event.metaKey) && event.key === ',') {
    event.preventDefault();
    if (!elevateDialog.open) toggleSettings();
    return;
  }
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'o') {
    event.preventDefault();
    if (state !== 'devouring' && !openDialogEl) pick();
  }
});

// ---------------------------------------------------------------- drag and drop

function isFileDrag(event) {
  return Array.from(event.dataTransfer?.types || []).includes('Files');
}

function setDragging(on) {
  if (dragging === on) return;
  dragging = on;
  stage.classList.toggle('dragover', on && state !== 'devouring');
  renderRest();
}

document.addEventListener('dragenter', (event) => {
  event.preventDefault();
  if (!isFileDrag(event)) return;
  dragDepth++;
  if (state !== 'devouring') setDragging(true);
});

// Always cancel dragover/drop: an unhandled file drop would navigate the window to that file.
document.addEventListener('dragover', (event) => {
  event.preventDefault();
  if (event.dataTransfer) event.dataTransfer.dropEffect = isFileDrag(event) && state !== 'devouring' ? 'copy' : 'none';
});

document.addEventListener('dragleave', (event) => {
  event.preventDefault();
  if (!isFileDrag(event)) return;
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) setDragging(false);
});

document.addEventListener('drop', async (event) => {
  event.preventDefault();
  dragDepth = 0;
  setDragging(false);
  if (state === 'devouring') return;

  const files = event.dataTransfer?.files;
  if (!files || files.length === 0) return;
  const file = files[0];

  try {
    const dropped = await devourer.registerDroppedFile(file) || await devourer.resolvePath(file.name);
    if (!dropped) return;
    dropNote = files.length > 1 ? `Only the first of ${files.length} dropped files was taken` : '';
    setTarget(dropped);
  } catch (err) {
    showError(err.message);
  }
});

// ---------------------------------------------------------------- boot

syncMotion();
reducedMotion.addEventListener('change', syncMotion);
renderSettings();
resetUI();
applySecureMode(secureMode);
devourer.getStartupSecureMode()
  .then((mode) => applySecureMode(mode))
  .catch(() => applySecureMode('normal'));
devourer.getSettings()
  .then(applySettings)
  .catch((error) => console.error('[devourer] reading settings failed', error));

if (smoke) {
  Object.defineProperty(window, '__devourerTest', {
    value: Object.freeze({
      getState: () => state,
      setTarget,
    }),
  });
}
