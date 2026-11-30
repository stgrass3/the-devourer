const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.DEVOURER_IMPORT_ONLY = '1';

const { app, dialog, nativeTheme } = require('electron');
const { createTarget, createWindow, validateLoadedWindow } = require('../main');

// Settings are real files: point userData at a test folder so the run never touches the user's own. The folder
// is reused (Chromium keeps files in it open until exit) and every run starts from default settings.
const userData = path.join(os.tmpdir(), 'devourer-e2e-userdata');
fs.mkdirSync(userData, { recursive: true });
fs.rmSync(path.join(userData, 'settings.json'), { force: true });
app.setPath('userData', userData);

// Page-side helpers. Hidden windows throttle timers to about once a second, so waits poll generously.
const HELPERS = `
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const state = () => window.__devourerTest.getState();
  const until = async (done, what, ms = 30_000) => {
    const deadline = Date.now() + ms;
    while (!done()) {
      if (Date.now() > deadline) throw new Error('timed out waiting for ' + what + ' (state: ' + state() + ')');
      await sleep(50);
    }
  };
  const primary = () => document.getElementById('primary');
  const pointer = (type) => primary().dispatchEvent(new PointerEvent(type, {
    bubbles: true,
    cancelable: true,
    pointerId: 1,
    pointerType: 'mouse',
    isPrimary: true,
    button: 0,
    buttons: type === 'pointerdown' ? 1 : 0,
  }));
  const press = (key) => document.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
  // Rendered, not merely un-hidden: CSS can override the hidden attribute.
  const shown = (id) => {
    const el = document.getElementById(id);
    return Boolean(el && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden');
  };
`;

function inPage(window, body) {
  return window.webContents.executeJavaScript(`(async () => { ${HELPERS} ${body} })()`);
}

async function settingsPersistAndApply(window) {
  const page = await inPage(window, `
    const api = window.devourer;
    const before = await api.getSettings();
    const results = {
      dismissOff: await api.setSetting('autoDismiss', false),
      badDismiss: await api.setSetting('autoDismiss', 7),
      badKey: await api.setSetting('__proto__', true),
      badTheme: await api.setSetting('theme', 'neon'),
      dark: await api.setSetting('theme', 'dark'),
      onTop: await api.setSetting('onTop', true),
    };
    return { before, results };
  `);
  assert.deepEqual(page.before, {
    theme: 'system', motion: 'system', confirm: 'hold', onTop: false, autoDismiss: true,
  });
  assert.equal(page.results.dismissOff.ok, true);
  assert.equal(page.results.dismissOff.settings.autoDismiss, false);
  for (const bad of ['badDismiss', 'badKey', 'badTheme']) assert.equal(page.results[bad].ok, false, `${bad} must be refused`);
  assert.equal(nativeTheme.themeSource, 'dark', 'the theme setting must reach the native theme');
  assert.equal(window.isAlwaysOnTop(), true, 'keep-on-top must reach the window');
  const saved = JSON.parse(fs.readFileSync(path.join(userData, 'settings.json'), 'utf8'));
  assert.deepEqual({ autoDismiss: saved.autoDismiss, theme: saved.theme, onTop: saved.onTop }, { autoDismiss: false, theme: 'dark', onTop: true });

  await inPage(window, `
    for (const [key, value] of [['autoDismiss', true], ['theme', 'system'], ['onTop', false]]) await window.devourer.setSetting(key, value);
  `);
  assert.equal(nativeTheme.themeSource, 'system');
  assert.equal(window.isAlwaysOnTop(), false);
}

async function settingsPanelControlsSwitches(window) {
  const r = await inPage(window, `
    const panel = document.getElementById('settings');
    const toggle = () => document.getElementById('set-dismiss');
    document.getElementById('btn-settings').click();
    const opened = panel.open;
    toggle().click();
    await until(() => toggle().getAttribute('aria-checked') === 'false', 'the auto-dismiss switch to turn off', 3_000);
    const stored = (await window.devourer.getSettings()).autoDismiss;
    toggle().click();
    await until(() => toggle().getAttribute('aria-checked') === 'true', 'the auto-dismiss switch to turn on', 3_000);
    press('Escape');
    await until(() => !panel.open, 'settings to close', 3_000);
    return { opened, stored, state: state() };
  `);
  assert.equal(r.opened, true, 'the gear button must open settings');
  assert.equal(r.stored, false, 'the switch must persist through the main process');
  assert.equal(r.state, 'idle');
}

async function clickTwiceConfirmMode(window) {
  const r = await inPage(window, `
    const choose = (setting, value) => document.querySelector('[data-setting="' + setting + '"] [data-value="' + value + '"]').click();
    document.getElementById('btn-settings').click();
    choose('confirm', 'double');
    press('Escape');
    window.__devourerTest.setTarget({ id: 'expired-double', name: 'c.bin', size: 1, displayPath: '.../c.bin' });
    const armedLabel = primary().textContent.trim();
    primary().dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    const afterFirst = { state: state(), label: primary().textContent.trim() };
    primary().dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    await until(() => state() === 'error', 'the second click to start deletion', 10_000);
    press('Escape');
    document.getElementById('btn-settings').click();
    choose('confirm', 'hold');
    press('Escape');
    return { armedLabel, afterFirst, stored: (await window.devourer.getSettings()).confirm, state: state() };
  `);
  assert.equal(r.armedLabel, 'Devour');
  assert.deepEqual(r.afterFirst, { state: 'hungry', label: 'Click again' }, 'the first click only asks for the second');
  assert.equal(r.stored, 'hold');
  assert.equal(r.state, 'idle');
}

async function adminPromptIsInApp(window) {
  let nativeDialogs = 0;
  const showMessageBox = dialog.showMessageBox;
  dialog.showMessageBox = async () => {
    nativeDialogs += 1;
    return { response: 1 };
  };
  try {
    const r = await inPage(window, `
      const aggressive = document.querySelector('.mode-btn[data-mode="aggressive"]');
      const modal = document.getElementById('elevate');
      aggressive.click();
      await until(() => modal?.open || aggressive.getAttribute('aria-checked') === 'true', 'the admin prompt', 20_000);
      if (!modal.open) {
        document.querySelector('.mode-btn[data-mode="normal"]').click();
        return { elevated: true };
      }
      const seen = { title: document.getElementById('elevate-title').textContent, focusInside: modal.contains(document.activeElement) };
      press('Escape');
      await until(() => !modal.open, 'the prompt to close', 3_000);
      return { elevated: false, seen, normal: document.querySelector('.mode-btn[data-mode="normal"]').getAttribute('aria-checked') };
    `);
    if (r.elevated) return; // a test run as administrator never needs the prompt
    assert.match(r.seen.title, /aggressive/i);
    assert.equal(r.seen.focusInside, true, 'focus must move into the prompt');
    assert.equal(r.normal, 'true', 'dismissing the prompt keeps Normal');
    assert.equal(nativeDialogs, 0, 'the admin prompt must be in-app, not a native dialog');
  } finally {
    dialog.showMessageBox = showMessageBox;
  }
}

async function escapeDisarmsSelectedFile(window) {
  const result = await inPage(window, `
    window.__devourerTest.setTarget({ id: 'esc-target', name: 'esc.bin', size: 1, displayPath: '.../esc.bin' });
    const modes = document.querySelector('.mode-segments').getBoundingClientRect();
    const cancel = document.getElementById('secondary').getBoundingClientRect();
    const armed = {
      state: state(),
      cancel: shown('secondary'),
      label: primary().textContent.trim(),
      fits: primary().getBoundingClientRect().right <= innerWidth && document.body.scrollWidth <= innerWidth && modes.right <= cancel.left,
    };
    press('Escape');
    return {
      armed,
      after: { state: state(), cancel: shown('secondary'), warnings: shown('warn'), modes: shown('mode-panel'), label: primary().textContent.trim() },
    };
  `);
  assert.equal(result.armed.state, 'hungry');
  assert.ok(result.armed.cancel, 'an armed file must offer Cancel');
  assert.ok(result.armed.fits, 'the armed controls must fit inside the window without overlapping');
  assert.match(result.armed.label, /hold to devour/i);
  assert.equal(result.after.state, 'idle', 'Escape should disarm the selected file');
  assert.deepEqual(
    { cancel: result.after.cancel, warnings: result.after.warnings, modes: result.after.modes },
    { cancel: false, warnings: false, modes: true },
    'idle shows the mode picker and nothing left over from the armed file',
  );
  assert.match(result.after.label, /choose file/i);
}

async function errorsStayVisibleUntilDismissed(window) {
  const result = await inPage(window, `
    window.__devourerTest.setTarget({ id: 'expired-target', name: 'gone.bin', size: 3, displayPath: '.../gone.bin' });
    // Screen readers activate with a pointerless click (detail 0); the first one only asks for confirmation.
    primary().dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 }));
    const afterFirst = state();
    primary().dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 }));
    await until(() => state() === 'error', 'error state');
    await sleep(2_500); // v1.0.x wiped the error after 1.4 s, from a HUD that was already invisible
    const visible = {
      state: state(),
      message: shown('t-detail') ? document.getElementById('t-detail').textContent : '',
      safe: shown('safe-note') ? document.getElementById('safe-note').textContent : '',
    };
    press('Escape');
    return { afterFirst, visible, afterDismiss: state() };
  `);
  assert.equal(result.afterFirst, 'hungry', 'one pointerless activation must not start deletion');
  assert.equal(result.visible.state, 'error');
  assert.match(result.visible.message, /expired or invalid/i, 'the error message must be on screen');
  assert.match(result.visible.safe, /nothing was overwritten/i);
  assert.equal(result.afterDismiss, 'idle');
}

async function quickClickDoesNotDelete(window, target, targetPath) {
  const after = await inPage(window, `
    window.__devourerTest.setTarget(${JSON.stringify(target)});
    pointer('pointerdown');
    pointer('pointerup');
    primary().dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    await sleep(1_500);
    return state();
  `);
  assert.equal(after, 'hungry', 'a click without holding must not start deletion');
  assert.ok(fs.existsSync(targetPath), 'target must survive a quick click');
}

async function holdDevoursBehindCloseGuard(window, targetPath) {
  const progress = [];
  const setProgressBar = window.setProgressBar.bind(window);
  window.setProgressBar = (value, options) => {
    progress.push(value);
    return setProgressBar(value, options);
  };
  let closePrompts = 0;
  const showMessageBox = dialog.showMessageBox;
  dialog.showMessageBox = async () => {
    closePrompts += 1;
    return { response: 0 }; // "Keep devouring"
  };

  try {
    await inPage(window, `
      pointer('pointerdown');
      await until(() => state() === 'devouring', 'the hold to start deletion', 5_000);
      pointer('pointerup');
    `);
    window.close();
    await new Promise((resolve) => setTimeout(resolve, 500));
    assert.equal(window.isDestroyed(), false, 'closing mid-deletion must ask first');
    assert.equal(closePrompts, 1);

    const done = await inPage(window, `
      await until(() => state() !== 'devouring', 'deletion to finish');
      const completed = {
        state: state(),
        pct: document.getElementById('t-pct').textContent,
        detail: document.getElementById('t-detail').textContent,
        warnings: document.querySelectorAll('#warning-list li').length,
      };
      await sleep(6_000);
      const later = state();
      if (later === 'done') primary().click();
      return { completed, later, dismissed: state() };
    `);
    assert.equal(done.completed.state, 'done', done.completed.detail);
    assert.equal(done.completed.pct, '100%');
    // Warnings stay readable until dismissed; clean runs go back to idle on their own.
    assert.equal(done.later, done.completed.warnings ? 'done' : 'idle');
    assert.equal(done.dismissed, 'idle');
    assert.equal(fs.existsSync(targetPath), false);
    assert.ok(progress.some((value) => value > 0 && value < 1), `no taskbar progress reported: [${progress}]`);
    assert.equal(progress.at(-1), -1, 'taskbar progress must be cleared after deletion');
  } finally {
    dialog.showMessageBox = showMessageBox;
    delete window.setProgressBar;
  }
}

async function run() {
  // Without a listener Electron quits on the last window close, which would end a failing run with exit 0.
  app.on('window-all-closed', () => {});
  await app.whenReady();
  const window = await createWindow({ show: false, smoke: true });
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'devourer-electron-smoke-'));
  const targetPath = path.join(tempDir, 'ipc-delete-target.bin');
  fs.writeFileSync(targetPath, Buffer.alloc(8 * 1024 * 1024, 0x5a));

  try {
    await validateLoadedWindow(window);

    const target = createTarget(targetPath);
    const checks = [
      ['settings persist and apply', () => settingsPersistAndApply(window)],
      ['the settings panel controls its switches', () => settingsPanelControlsSwitches(window)],
      ['click-twice confirmation', () => clickTwiceConfirmMode(window)],
      ['the admin prompt is in-app', () => adminPromptIsInApp(window)],
      ['Escape disarms a selected file', () => escapeDisarmsSelectedFile(window)],
      ['errors stay visible until dismissed', () => errorsStayVisibleUntilDismissed(window)],
      ['a quick click does not delete', () => quickClickDoesNotDelete(window, target, targetPath)],
      ['holding devours behind a close guard', () => holdDevoursBehindCloseGuard(window, targetPath)],
    ];
    const failures = [];
    for (const [name, check] of checks) {
      if (window.isDestroyed()) {
        failures.push(`${name}: window was destroyed`);
        continue;
      }
      try {
        await check();
      } catch (error) {
        failures.push(`${name}: ${error.message}`);
        console.error(`FAIL ${name}: ${error.message}`);
      }
    }
    if (failures.length) throw new Error(`\n- ${failures.join('\n- ')}`);
    console.log('Electron IPC/UI/delete smoke test passed');
  } finally {
    if (!window.isDestroyed()) window.destroy();
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

run()
  .then(() => app.exit(0))
  .catch((error) => {
    console.error(error);
    app.exit(1);
  });
