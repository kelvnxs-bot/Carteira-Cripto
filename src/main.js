const { app, BrowserWindow, ipcMain, shell, clipboard, Menu, session } = require('electron');
const path = require('path');
const QRCode = require('qrcode');
const { Wallet } = require('./wallet');

app.setName('Carteira');
if (!app.requestSingleInstanceLock()) app.quit();

let win, wallet;
const EXPLORERS = ['mempool.space', 'blockstream.info', 'bscscan.com', 'etherscan.io', 'arbiscan.io', 'basescan.org',
  'polygonscan.com', 'etherscan.io', 'eth.blockscout.com', 'base.blockscout.com', 'arbitrum.blockscout.com', 'polygon.blockscout.com'];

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
    'removeWallet', 'setPrefs', 'overview', 'history', 'prepare', 'confirm', 'btcFees', 'addToken', 'removeToken', 'listTokens'];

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

  ipcMain.handle('openEtherscanKeys', () => { shell.openExternal('https://etherscan.io/myapikey'); return { ok: true }; });

  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});

app.on('window-all-closed', () => {
  if (wallet) wallet.lock();
  if (process.platform !== 'darwin') app.quit();
});
