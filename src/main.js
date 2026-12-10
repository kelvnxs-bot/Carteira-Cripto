const { app, BrowserWindow, ipcMain, shell, clipboard, Menu, session, utilityProcess } = require('electron');
const os = require('os');
const path = require('path');
const QRCode = require('qrcode');
const { Wallet } = require('./wallet');

app.setName('Carteira');
if (!app.requestSingleInstanceLock()) app.quit();

let win, wallet;
const EXPLORERS = ['mempool.space', 'blockstream.info', 'bscscan.com', 'etherscan.io', 'arbiscan.io', 'basescan.org',
  'polygonscan.com', 'eth.blockscout.com', 'base.blockscout.com', 'arbitrum.blockscout.com', 'polygon.blockscout.com',
  'runescan.io', 'github.com', 'explorer.near-intents.org'];
const REPO = 'kelvnxs-bot/Carteira-Cripto';

function createWindow() {
  win = new BrowserWindow({
    width: 1100, height: 760, minWidth: 380, minHeight: 560,
    backgroundColor: '#070708', title: 'Carteira', autoHideMenuBar: true, show: false,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false },
  });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  win.once('ready-to-show', () => win.show());
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
}

app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });

app.whenReady().then(() => {
  wallet = new Wallet(path.join(app.getPath('userData'), 'carteira'));
  session.defaultSession.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));

  const isMac = process.platform === 'darwin';
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(isMac ? [{ role: 'appMenu' }] : []),
    { role: 'editMenu' },
    { role: 'windowMenu' },
  ]));

  // Só estes métodos da carteira podem ser chamados pela interface.
  const ALLOWED = ['status', 'newMnemonic', 'validMnemonic', 'create', 'unlock', 'lock', 'revealSeed', 'changePassword',
    'removeWallet', 'setPrefs', 'overview', 'history', 'prepare', 'confirm', 'btcFees', 'addToken', 'removeToken', 'listTokens',
    'addSeedAccount', 'addWatchAccount', 'setActive', 'renameAccount', 'removeAccount', 'swapAssets', 'swapRoutes', 'swapQuote', 'swapList'];

  ipcMain.handle('wallet', async (_e, method, args) => {
    if (!ALLOWED.includes(method)) return { ok: false, error: 'Ação não permitida.' };
    try {
      return { ok: true, data: await wallet[method](...(Array.isArray(args) ? args : [])) };
    } catch (e) {
      console.error(method, e);
      return { ok: false, error: e.friendly ? e.message : `Não deu certo agora (${String(e.shortMessage || e.message).slice(0, 140)}). Verifique a internet e tente de novo.` };
    }
  });

  ipcMain.handle('receive', async (_e, net) => {
    try {
      const st = wallet.status();
      if (!st.unlocked) throw new Error('Carteira bloqueada.');
      const address = net === 'bitcoin' ? wallet.btcReceiveAddress() : st.evmAddress;
      if (!address) throw new Error(net === 'bitcoin' ? 'Esta carteira não tem endereço Bitcoin.' : 'Esta carteira não tem endereço EVM.');
      const svg = await QRCode.toString(address, { type: 'svg', margin: 1, errorCorrectionLevel: 'M', color: { dark: '#000000', light: '#ffffff' } });
      return { ok: true, data: { address, svg } };
    } catch (e) { return { ok: false, error: e.message }; }
  });

  ipcMain.handle('copy', (_e, text) => { clipboard.writeText(String(text).slice(0, 200)); return { ok: true }; });

  ipcMain.handle('open', (_e, url) => {
    try {
      const u = new URL(url);
      if (u.protocol === 'https:' && EXPLORERS.includes(u.hostname)) shell.openExternal(u.toString());
    } catch { /* ignora */ }
    return { ok: true };
  });

  // Procura versão nova na página de Releases do GitHub
  ipcMain.handle('checkUpdate', async () => {
    try {
      const r = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(10000) });
      if (!r.ok) return { ok: true, data: null };
      const rel = await r.json();
      const num = (v) => (String(v).match(/(\d+)\.(\d+)\.(\d+)/) || []).slice(1).map(Number);
      const [a, b] = [num(rel.tag_name), num(app.getVersion())];
      if (a.length !== 3) return { ok: true, data: null };
      const newer = a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
      if (newer <= 0) return { ok: true, data: null };
      const want = process.platform === 'win32' ? /win.*\.exe$/ : process.arch === 'arm64' ? /mac-arm64\.dmg$/ : /mac-x64\.dmg$/;
      const asset = (rel.assets || []).find((x) => want.test(x.name));
      return { ok: true, data: { version: rel.tag_name.replace(/^v/, ''), url: asset ? asset.browser_download_url : rel.html_url } };
    } catch { return { ok: true, data: null }; }
  });

  // Gerador de endereço personalizado: um processo por núcleo (menos um, para o Mac não travar)
  const vanity = { procs: [], tries: 0, start: 0, found: null, prefix: '', error: null };
  const vanityStop = () => { for (const p of vanity.procs) { try { p.kill(); } catch { /* já saiu */ } } vanity.procs = []; };
  app.on('before-quit', vanityStop);
  ipcMain.handle('vanityStart', (_e, prefix) => {
    prefix = String(prefix || '').toLowerCase().replace(/^0x/, '');
    if (!/^[0-9a-f]{1,7}$/.test(prefix)) return { ok: false, error: 'Use só 0–9 e a–f, até 7 caracteres.' };
    vanityStop();
    Object.assign(vanity, { tries: 0, start: Date.now(), found: null, prefix, error: null });
    const n = Math.max(1, os.cpus().length - 1);
    for (let i = 0; i < n; i++) {
      const p = utilityProcess.fork(path.join(__dirname, 'vanity-worker.js'), [], { serviceName: 'Carteira - gerador' });
      p.on('message', (m) => {
        if (m.type === 'progress') vanity.tries += m.n;
        else if (m.type === 'found' && !vanity.found) { vanity.found = { phrase: m.phrase, address: m.address }; vanityStop(); }
        else if (m.type === 'error') { vanity.error = m.message; vanityStop(); }
      });
      p.postMessage({ type: 'start', prefix });
      vanity.procs.push(p);
    }
    return { ok: true, data: { workers: n } };
  });
  ipcMain.handle('vanityStatus', () => {
    const secs = (Date.now() - vanity.start) / 1000;
    return { ok: true, data: { running: vanity.procs.length > 0, tries: vanity.tries, rate: secs > 1 ? vanity.tries / secs : 0, secs,
      address: vanity.found?.address || null, prefix: vanity.prefix, error: vanity.error, workers: vanity.procs.length } };
  });
  // entrega a frase uma vez só e apaga da memória do gerador
  ipcMain.handle('vanityTake', () => { const f = vanity.found; vanity.found = null; return { ok: true, data: f }; });
  ipcMain.handle('vanityStop', () => { vanityStop(); return { ok: true }; });

  ipcMain.handle('appVersion', () => ({ ok: true, data: app.getVersion() }));

  ipcMain.handle('openEtherscanKeys', () => { shell.openExternal('https://etherscan.io/myapikey'); return { ok: true }; });

  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});

app.on('window-all-closed', () => {
  if (wallet) wallet.lock();
  if (process.platform !== 'darwin') app.quit();
});
