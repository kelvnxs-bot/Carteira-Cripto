const { app, BrowserWindow, ipcMain, shell, clipboard, Menu, session, utilityProcess, safeStorage, Notification, powerSaveBlocker, Tray, nativeImage } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');
const QRCode = require('qrcode');
const { Wallet } = require('./wallet');
const { Dca } = require('./dca');
const { Binance } = require('./binance');

app.setName('Carteira');
if (!app.requestSingleInstanceLock()) app.quit();

let win, wallet, dca, tray, blocker = null;
let startHidden = process.argv.includes('--hidden');
const EXPLORERS = ['mempool.space', 'blockstream.info', 'bscscan.com', 'etherscan.io', 'arbiscan.io', 'basescan.org',
  'polygonscan.com', 'eth.blockscout.com', 'base.blockscout.com', 'arbitrum.blockscout.com', 'polygon.blockscout.com',
  'runescan.io', 'github.com', 'explorer.near-intents.org', 'www.binance.com', 'solscan.io'];
const REPO = 'kelvnxs-bot/Carteira-Cripto';

function createWindow() {
  win = new BrowserWindow({
    width: 1100, height: 760, minWidth: 380, minHeight: 560,
    backgroundColor: '#070708', title: 'Carteira', autoHideMenuBar: true, show: false,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false },
  });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  win.once('ready-to-show', () => { if (!startHidden) win.show(); startHidden = false; });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
}

function updateTray() {
  if (!dca) return;
  const on = dca.cfg.enabled && dca.hasKeys();
  if (!on) { if (tray) { tray.destroy(); tray = null; } return; }
  if (!tray) {
    const img = nativeImage.createFromPath(path.join(__dirname, 'assets', process.platform === 'darwin' ? 'trayTemplate.png' : 'tray.png'));
    if (process.platform === 'darwin') img.setTemplateImage(true);
    tray = new Tray(img);
    tray.setToolTip('Carteira · robô DCA');
  }
  const st = dca.status();
  const mins = Math.max(0, Math.round((st.nextRun - Date.now()) / 60000));
  const label = st.lastError ? `Atenção: ${st.lastError.msg.slice(0, 60)}` : `Robô DCA: R$ ${st.cfg.amount} em ${st.cfg.asset} · próxima em ${mins} min`;
  tray.setContextMenu(Menu.buildFromTemplate([
    { label, enabled: false },
    { label: `Investido: R$ ${st.totals.invested.toFixed(2).replace('.', ',')}`, enabled: false },
    { type: 'separator' },
    { label: 'Abrir carteira', click: () => { if (!win || win.isDestroyed()) createWindow(); win.show(); win.focus(); } },
    { label: 'Pausar robô', click: () => { dca.setEnabled(false); if (blocker !== null) { powerSaveBlocker.stop(blocker); blocker = null; } updateTray(); } },
    { type: 'separator' },
    { label: 'Sair', click: () => { app.quit(); } },
  ]));
}

app.on('second-instance', () => { if (!win || win.isDestroyed()) createWindow(); if (win.isMinimized()) win.restore(); win.show(); win.focus(); });

app.whenReady().then(() => {
  wallet = new Wallet(path.join(app.getPath('userData'), 'carteira'));
  session.defaultSession.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));

  // ---------- Robô DCA ----------
  // A chave da Binance fica no chaveiro do sistema (Keychain no Mac), separada das frases da carteira.
  const dir = path.join(app.getPath('userData'), 'carteira');
  const keyFile = path.join(dir, 'binance.key');
  const dcaFile = path.join(dir, 'dca.json');
  const sign = (m, o) => require('crypto').createHmac('sha256', m).update(JSON.stringify([o.cfg.destAddress, o.cfg.destNet, o.cfg.destAcct, o.allowed])).digest('hex');
  const keystore = {
    get() {
      try { return JSON.parse(safeStorage.decryptString(fs.readFileSync(keyFile))); } catch { return null; }
    },
    set(k) {
      if (!safeStorage.isEncryptionAvailable() || (process.platform === 'linux' && safeStorage.getSelectedStorageBackend?.() === 'basic_text')) throw Object.assign(new Error('O cofre do sistema não está disponível neste computador.'), { friendly: true });
      fs.writeFileSync(keyFile, safeStorage.encryptString(JSON.stringify(k)), { mode: 0o600 });
    },
    // Segredo local para assinar o destino dos saques: quem editar dca.json não consegue trocar o endereço.
    mac() {
      const f = path.join(dir, 'dca.mac');
      try { return safeStorage.decryptString(fs.readFileSync(f)); } catch { /* cria */ }
      if (!safeStorage.isEncryptionAvailable()) return null;
      const m = require('crypto').randomBytes(32).toString('hex');
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(f, safeStorage.encryptString(m), { mode: 0o600 });
      return m;
    },
    clear() { fs.rmSync(keyFile, { force: true }); },
  };
  dca = new Dca({
    store: {
      load: () => {
        let o; try { o = JSON.parse(fs.readFileSync(dcaFile, 'utf8')); } catch { return null; }
        const m = keystore.mac();
        if (m && o.cfg && o.cfg.destAddress && o.sig !== sign(m, o)) {
          // arquivo alterado fora do app: desliga o robô e esquece o destino
          o.cfg.enabled = false; o.cfg.destAddress = ''; o.allowed = [];
          o.lastError = 'Configuração do robô alterada fora do app. Escolha o endereço de saque de novo.';
        }
        return o;
      },
      save: (o) => {
        const m = keystore.mac(); if (m) o.sig = sign(m, o);
        const tmp = dcaFile + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(o), { mode: 0o600 }); fs.renameSync(tmp, dcaFile);
      } },
    keystore,
    client: (k) => new Binance(k.key, k.secret),
    notify: (title, body) => { try { new Notification({ title, body }).show(); } catch { /* sem notificações */ } updateTray(); },
  });
  const syncRunning = () => {
    const on = dca.cfg.enabled && dca.hasKeys();
    if (on && blocker === null) blocker = powerSaveBlocker.start('prevent-app-suspension');
    if (!on && blocker !== null) { powerSaveBlocker.stop(blocker); blocker = null; }
    updateTray();
  };
  dca.onStep = (step) => { try { if (win && !win.isDestroyed()) win.webContents.send('dcaStep', step); } catch { /* janela fechada */ } };
  if (dca.cfg.enabled && dca.hasKeys()) dca.start();
  syncRunning();
  setInterval(updateTray, 60000);

  const DCA_ALLOWED = ['status', 'saveKeys', 'clearKeys', 'markets', 'setEnabled', 'withdrawNow', 'balances', 'refreshWithdrawals', 'runOnce'];
  ipcMain.handle('dca', async (_e, method, args) => {
    try {
      if (method === 'destinations') return { ok: true, data: wallet.dcaDestinations() };
      if (method === 'setConfig') {
        const dests = wallet.dcaDestinations();
        const allowed = dests.flatMap((d) => [d.evm, d.btc, d.sol]).filter(Boolean);
        const data = await dca.setConfig(args[0], allowed);
        app.setLoginItemSettings({ openAtLogin: !!dca.cfg.launchAtLogin, openAsHidden: true, args: ['--hidden'] });
        return { ok: true, data };
      }
      if (!DCA_ALLOWED.includes(method)) return { ok: false, error: 'Ação não permitida.' };
      const data = await dca[method](...(Array.isArray(args) ? args : []));
      if (method === 'setEnabled' || method === 'clearKeys') syncRunning();
      return { ok: true, data: method === 'runOnce' ? dca.status() : data };
    } catch (e) {
      console.error('dca', method, e);
      if (/fetch failed|ENOTFOUND|ECONN|timeout|aborted/i.test(String(e.message))) return { ok: false, error: 'Não consegui falar com a Binance. Verifique a internet e tente de novo.' };
      return { ok: false, error: e.friendly ? e.message : `Não deu certo (${String(e.message).slice(0, 140)}).` };
    }
  });

  const isMac = process.platform === 'darwin';
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(isMac ? [{ role: 'appMenu' }] : []),
    { role: 'editMenu' },
    { role: 'windowMenu' },
  ]));

  // Só estes métodos da carteira podem ser chamados pela interface.
  const ALLOWED = ['status', 'newMnemonic', 'validMnemonic', 'create', 'unlock', 'lock', 'revealSeed', 'changePassword',
    'removeWallet', 'setPrefs', 'overview', 'history', 'prepare', 'confirm', 'btcFees', 'addToken', 'removeToken', 'listTokens',
    'addSeedAccount', 'addWatchAccount', 'setActive', 'renameAccount', 'removeAccount', 'swapAssets', 'swapRoutes', 'swapQuote', 'swapList',
    'addresses', 'newAddress', 'useAddress', 'nameAddress', 'hideAddress', 'removeAddress'];

  ipcMain.handle('wallet', async (_e, method, args) => {
    if (!ALLOWED.includes(method)) return { ok: false, error: 'Ação não permitida.' };
    try {
      if (method === 'removeAddress') args = [args?.[0], undefined, [dca?.cfg?.destAddress].filter(Boolean)];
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
      const address = net === 'bitcoin' ? wallet.btcReceiveAddress() : net === 'solana' ? st.solAddress : st.evmAddress;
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

  // Windows: baixa e instala a versão nova sem sair do app (no Mac o aviso abre o link de download)
  let upd = { state: 'idle' };
  const updSend = (o) => { upd = { ...upd, ...o }; if (win && !win.isDestroyed()) win.webContents.send('upd', upd); };
  const auto = process.platform === 'win32' && app.isPackaged;
  let autoUpdater = null;
  if (auto) {
    ({ autoUpdater } = require('electron-updater'));
    autoUpdater.autoDownload = true;
    autoUpdater.autoInstallOnAppQuit = true;
    autoUpdater.on('update-available', (i) => updSend({ state: 'downloading', version: i.version, pct: 0 }));
    autoUpdater.on('download-progress', (p) => updSend({ state: 'downloading', pct: Math.floor(p.percent || 0) }));
    autoUpdater.on('update-downloaded', (i) => updSend({ state: 'ready', version: i.version }));
    autoUpdater.on('update-not-available', () => updSend({ state: 'idle' }));
    autoUpdater.on('error', (e) => { console.error('update', e); updSend({ state: upd.state === 'ready' ? 'ready' : 'error' }); });
    const check = () => autoUpdater.checkForUpdates().catch(() => {});
    setTimeout(check, 8000);
    setInterval(check, 6 * 3600e3);
  }
  ipcMain.handle('updState', () => ({ ok: true, data: { auto, ...upd } }));
  ipcMain.handle('updCheck', async () => {
    if (!auto) return { ok: false };
    try { const r = await autoUpdater.checkForUpdates(); return { ok: true, data: !!(r && r.isUpdateAvailable) }; } catch { return { ok: true, data: false }; }
  });
  ipcMain.handle('updInstall', () => {
    if (!auto || upd.state !== 'ready') return { ok: false };
    // o robô fica salvo como ligado e volta a rodar quando o app reabre
    try { dca && dca.stop(); } catch { /* segue */ }
    setImmediate(() => autoUpdater.quitAndInstall(true, true));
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

  ipcMain.handle('openBinance', (_e, which) => {
    const urls = { api: 'https://www.binance.com/pt-BR/my/settings/api-management', deposit: 'https://www.binance.com/pt-BR/my/wallet/account/main/deposit/fiat/BRL', whitelist: 'https://www.binance.com/pt-BR/my/security/address-management' };
    if (urls[which]) shell.openExternal(urls[which]);
    return { ok: true };
  });
  ipcMain.handle('publicIp', async () => {
    try { const r = await fetch('https://api.ipify.org?format=json', { signal: AbortSignal.timeout(8000) }); return { ok: true, data: (await r.json()).ip }; } catch { return { ok: true, data: null }; }
  });

  ipcMain.handle('openEtherscanKeys', () => { shell.openExternal('https://etherscan.io/myapikey'); return { ok: true }; });

  if (process.platform === 'darwin' && app.getLoginItemSettings().wasOpenedAsHidden) startHidden = true;
  // abriu sozinho ao ligar o computador, mas sem robô ligado: mostra a janela normalmente
  if (startHidden && !(dca.cfg.enabled && dca.hasKeys())) startHidden = false;
  createWindow();
  app.on('activate', () => { if (!win || win.isDestroyed()) createWindow(); else { win.show(); win.focus(); } });
});

app.on('window-all-closed', () => {
  if (wallet) wallet.lock();
  // com o robô ligado, o app continua rodando na bandeja / barra de menu
  if (process.platform !== 'darwin' && !(dca && dca.cfg.enabled && dca.hasKeys())) app.quit();
});
