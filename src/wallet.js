// Núcleo da carteira: cofre criptografado, várias contas, saldos, envio, troca e histórico.
// Roda só no processo principal do Electron; a interface nunca vê as seeds nem as chaves.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { ethers } = require('ethers');
const bitcoin = require('bitcoinjs-lib');
const ecc = require('@bitcoinerlab/secp256k1');
const { BIP32Factory } = require('bip32');
const { ECPairFactory } = require('ecpair');
const bs58check = require('bs58check');
const { EVM, BTC, PRICE_IDS, THOR } = require('./networks');

bitcoin.initEccLib(ecc);
const bip32 = BIP32Factory(ecc);
const ECPair = ECPairFactory(ecc);
const NET = bitcoin.networks.bitcoin;
const EVM_PATH = "m/44'/60'/0'/0/0";
const BTC_PATH = "m/84'/0'/0'";
const ERC20 = [
  'function balanceOf(address) view returns (uint256)',
  'function transfer(address,uint256) returns (bool)',
  'function approve(address,uint256) returns (bool)',
  'function allowance(address,address) view returns (uint256)',
  'function symbol() view returns (string)',
  'function decimals() view returns (uint8)',
];
const ROUTER = ['function depositWithExpiry(address vault,address asset,uint256 amount,string memo,uint256 expiration) payable'];
const SCRYPT = { N: 1 << 16, r: 8, p: 1, maxmem: 256 * 1024 * 1024 };
const DUST = 546;

const err = (msg) => Object.assign(new Error(msg), { friendly: true });

async function getJSON(url, opts = {}) {
  const r = await fetch(url, { ...opts, signal: AbortSignal.timeout(20000) });
  const ct = r.headers.get('content-type') || '';
  const body = ct.includes('json') ? await r.json() : await r.text();
  if (!r.ok) {
    const e = new Error(`HTTP ${r.status} em ${new URL(url).host}`);
    e.status = r.status; e.body = body;
    throw e;
  }
  return body;
}

// ---------- Cofre (conteúdo criptografado com a senha) ----------
const deriveKey = (password, salt, p = SCRYPT) =>
  crypto.scryptSync(password, salt, 32, { N: p.N, r: p.r, p: p.p, maxmem: SCRYPT.maxmem });

function seal(key, salt, text) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([c.update(text, 'utf8'), c.final()]);
  return { v: 2, kdf: 'scrypt', N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p,
    salt: salt.toString('hex'), iv: iv.toString('hex'), tag: c.getAuthTag().toString('hex'), ct: ct.toString('hex') };
}

function openWithKey(vault, key) {
  const d = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(vault.iv, 'hex'));
  d.setAuthTag(Buffer.from(vault.tag, 'hex'));
  try { return Buffer.concat([d.update(Buffer.from(vault.ct, 'hex')), d.final()]).toString('utf8'); }
  catch { throw err('Senha incorreta.'); }
}

function encryptSeed(text, password) {
  const salt = crypto.randomBytes(16);
  return seal(deriveKey(password, salt), salt, text);
}

function decryptSeed(vault, password) {
  return openWithKey(vault, deriveKey(password, Buffer.from(vault.salt, 'hex'), vault));
}

const normPhrase = (p) => String(p || '').trim().toLowerCase().split(/\s+/).join(' ');

function deriveKeys(phrase) {
  const evm = ethers.HDNodeWallet.fromPhrase(phrase, undefined, EVM_PATH);
  const seed = Buffer.from(ethers.Mnemonic.fromPhrase(phrase).computeSeed().slice(2), 'hex');
  const btcAcct = bip32.fromSeed(seed, NET).derivePath(BTC_PATH);
  return { evm, btcAcct };
}

function btcAddressOf(acct, chain, i) {
  const pubkey = Buffer.from(acct.derive(chain).derive(i).publicKey);
  return bitcoin.payments.p2wpkh({ pubkey, network: NET }).address;
}

// zpub (BIP84) -> nó público que gera os endereços bc1q
function parseZpub(s) {
  let raw;
  try { raw = Buffer.from(bs58check.decode(String(s).trim())); } catch { throw err('Chave zpub inválida.'); }
  if (raw.length !== 78 || raw.readUInt32BE(0) !== 0x04b24746) throw err('Use a chave pública zpub (SegWit nativo, bc1q). xpub/ypub não são aceitas.');
  raw.writeUInt32BE(0x0488b21e, 0);
  return bip32.fromBase58(bs58check.encode(raw), NET);
}

function fmtUnits(v, dec) {
  const s = ethers.formatUnits(v, dec);
  return s.endsWith('.0') ? s.slice(0, -2) : s;
}
const parseAmt = (a, dec) => {
  try { return ethers.parseUnits(String(a).replace(',', '.'), dec); } catch { throw err('Quantidade inválida.'); }
};
const newId = () => crypto.randomBytes(6).toString('hex');

class Wallet {
  constructor(dir) {
    this.dir = dir;
    fs.mkdirSync(dir, { recursive: true });
    this.vaultFile = path.join(dir, 'vault.json');
    this.cfgFile = path.join(dir, 'config.json');
    this.cfg = this._read(this.cfgFile) || {};
    this.cfg.tokens ||= [];
    this.cfg.sent ||= [];
    this.cfg.swaps ||= [];
    this.cfg.accounts ||= [];
    this.cfg.btcState ||= {};
    this.cfg.prefs ||= { lockMin: 5, theme: 'dark', hide: false, etherscanKey: '' };
    if (this.cfg.btc) { this.cfg.btcState.main ||= this.cfg.btc; delete this.cfg.btc; }
    this.secrets = null; // { key, salt, seeds:[{id, phrase}] } só enquanto desbloqueada
    this.accts = new Map();
    this.prepared = new Map();
    this.providers = {};
    this.prices = { t: 0, data: {} };
    this.btcCache = {};
    this.pools = { t: 0, list: [] };
  }

  _read(f) { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } }
  _write(f, o) { const tmp = f + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(o, null, 1), { mode: 0o600 }); fs.renameSync(tmp, f); }
  _save() { this._write(this.cfgFile, this.cfg); }
  _saveVault() { this._write(this.vaultFile, seal(this.secrets.key, this.secrets.salt, JSON.stringify({ seeds: this.secrets.seeds }))); }
  _unlocked() { if (!this.secrets) throw err('Carteira bloqueada.'); }

  // ---------- Contas ----------
  _load() {
    this.accts.clear();
    const seeds = new Map(this.secrets.seeds.map((s) => [s.id, s]));
    for (const meta of this.cfg.accounts) {
      if (meta.type === 'seed') {
        const s = seeds.get(meta.id);
        if (!s) continue;
        const k = deriveKeys(s.phrase);
        this.accts.set(meta.id, { ...meta, evm: k.evm, evmAddress: k.evm.address, btcAcct: k.btcAcct });
      } else {
        this.accts.set(meta.id, { ...meta, evm: null, btcAcct: meta.zpub ? parseZpub(meta.zpub) : null, btcAddr: meta.btcAddr || null });
      }
    }
    if (!this.accts.has(this.cfg.active)) this.cfg.active = [...this.accts.keys()][0];
  }

  _ctx() { this._unlocked(); const c = this.accts.get(this.cfg.active); if (!c) throw err('Nenhuma carteira selecionada.'); return c; }
  _signer() { const c = this._ctx(); if (c.type !== 'seed') throw err('Esta carteira é só de visualização: não dá para enviar nem trocar.'); return c; }
  _bstate(id) { return (this.cfg.btcState[id] ||= { lastUsed: [-1, -1], fullScan: false }); }

  accountsPublic() {
    return this.cfg.accounts.map((a) => ({ id: a.id, name: a.name, type: a.type, evmAddress: a.evmAddress || null,
      btc: a.type === 'seed' ? 'seed' : a.zpub ? 'zpub' : a.btcAddr ? 'addr' : null }));
  }

  status() {
    const cur = this.secrets ? this.accts.get(this.cfg.active) : null;
    return { exists: fs.existsSync(this.vaultFile), unlocked: !!this.secrets, prefs: this.cfg.prefs,
      active: this.cfg.active || null, accounts: this.accountsPublic(),
      evmAddress: cur?.evmAddress || null, canSign: cur?.type === 'seed', hasBtc: !!(cur?.btcAcct || cur?.btcAddr) };
  }

  newMnemonic() { return ethers.Mnemonic.fromEntropy(crypto.randomBytes(16)).phrase; }
  validMnemonic(p) { return ethers.Mnemonic.isValidMnemonic(normPhrase(p)); }

  _seedMeta(phrase, name, imported) {
    phrase = normPhrase(phrase);
    if (!this.validMnemonic(phrase)) throw err('Frase de recuperação inválida. Confira as palavras e a ordem.');
    const addr = deriveKeys(phrase).evm.address;
    if (this.cfg.accounts.some((a) => a.type === 'seed' && a.evmAddress?.toLowerCase() === addr.toLowerCase())) throw err('Essa carteira já foi adicionada.');
    const id = this.cfg.accounts.some((a) => a.id === 'main') ? newId() : 'main';
    this._bstate(id).fullScan = !!imported;
    return { seed: { id, phrase }, meta: { id, name: String(name || 'Carteira').trim().slice(0, 40) || 'Carteira', type: 'seed', evmAddress: addr } };
  }

  _watchMeta({ name, evm, btc }) {
    const meta = { id: newId(), name: String(name || 'Visualização').trim().slice(0, 40) || 'Visualização', type: 'watch' };
    evm = String(evm || '').trim();
    btc = String(btc || '').trim();
    if (!evm && !btc) throw err('Informe um endereço EVM (0x…) e/ou Bitcoin.');
    if (evm) {
      if (!/^0x[0-9a-fA-F]{40}$/.test(evm)) throw err('Endereço EVM inválido.');
      try { meta.evmAddress = ethers.getAddress(evm); } catch { throw err('Endereço EVM inválido (letras maiúsculas/minúsculas não conferem).'); }
    }
    if (btc) {
      if (/^zpub/i.test(btc)) { parseZpub(btc); meta.zpub = btc; this._bstate(meta.id).fullScan = true; }
      else { try { bitcoin.address.toOutputScript(btc, NET); meta.btcAddr = btc; } catch { throw err('Endereço Bitcoin inválido.'); } }
    }
    return meta;
  }

  // Primeira vez: cria o cofre com a senha e a primeira conta.
  // first: { kind:'seed', phrase, imported, name } | { kind:'watch', name, evm, btc }
  create(password, first, legacyImported) {
    if (!password || password.length < 8) throw err('A senha precisa ter pelo menos 8 caracteres.');
    if (typeof first === 'string') first = { kind: 'seed', phrase: first, imported: legacyImported === true };
    this.cfg.accounts = []; this.cfg.btcState = {}; this.cfg.sent = []; this.cfg.swaps = [];
    const salt = crypto.randomBytes(16);
    const secrets = { key: deriveKey(password, salt), salt, seeds: [] };
    if (first.kind === 'watch') this.cfg.accounts.push(this._watchMeta(first));
    else {
      const { seed, meta } = this._seedMeta(first.phrase, first.name || 'Carteira principal', first.imported);
      secrets.seeds.push(seed); this.cfg.accounts.push(meta);
    }
    this.secrets = secrets;
    this.cfg.active = this.cfg.accounts[0].id;
    this._saveVault(); this._save(); this._load();
    return this.status();
  }

  unlock(password) {
    const v = this._read(this.vaultFile);
    if (!v) throw err('Nenhuma carteira encontrada.');
    const salt = Buffer.from(v.salt, 'hex');
    const key = deriveKey(password, salt, v);
    const plain = openWithKey(v, key);
    let seeds;
    if (plain.trim().startsWith('{')) seeds = JSON.parse(plain).seeds || [];
    else { // cofre da versão 1.0: uma frase só
      seeds = [{ id: 'main', phrase: plain }];
      if (!this.cfg.accounts.some((a) => a.id === 'main')) {
        this.cfg.accounts.unshift({ id: 'main', name: 'Carteira principal', type: 'seed', evmAddress: deriveKeys(plain).evm.address });
      }
    }
    const same = v.N === SCRYPT.N && v.r === SCRYPT.r && v.p === SCRYPT.p;
    this.secrets = { key: same ? key : deriveKey(password, salt), salt, seeds };
    if (v.v !== 2 || !same) this._saveVault();
    this._load(); this._save();
    return this.status();
  }

  lock() { if (this.secrets) this.secrets.key.fill(0); this.secrets = null; this.accts.clear(); this.prepared.clear(); this.btcCache = {}; }

  addSeedAccount(phrase, name, imported) {
    this._unlocked();
    const { seed, meta } = this._seedMeta(phrase, name, imported);
    this.secrets.seeds.push(seed); this.cfg.accounts.push(meta); this.cfg.active = meta.id;
    this._saveVault(); this._save(); this._load();
    return this.status();
  }

  addWatchAccount(o) {
    this._unlocked();
    const meta = this._watchMeta(o || {});
    this.cfg.accounts.push(meta); this.cfg.active = meta.id;
    this._save(); this._load();
    return this.status();
  }

  setActive(id) { this._unlocked(); if (!this.accts.has(id)) throw err('Carteira não encontrada.'); this.cfg.active = id; this.prepared.clear(); this._save(); return this.status(); }

  renameAccount(id, name) {
    const a = this.cfg.accounts.find((x) => x.id === id);
    if (!a) throw err('Carteira não encontrada.');
    a.name = String(name || '').trim().slice(0, 40) || a.name;
    this._save(); if (this.secrets) this._load();
    return this.status();
  }

  removeAccount(id, password) {
    this._unlocked();
    const a = this.cfg.accounts.find((x) => x.id === id);
    if (!a) throw err('Carteira não encontrada.');
    if (this.cfg.accounts.length < 2) throw err('Essa é a única carteira. Para apagar tudo, use “Remover tudo deste computador”.');
    decryptSeed(this._read(this.vaultFile), password);
    if (a.type === 'seed') { this.secrets.seeds = this.secrets.seeds.filter((s) => s.id !== id); this._saveVault(); }
    this.cfg.accounts = this.cfg.accounts.filter((x) => x.id !== id);
    delete this.cfg.btcState[id];
    if (this.cfg.active === id) this.cfg.active = this.cfg.accounts[0].id;
    this._save(); this._load();
    return this.status();
  }

  revealSeed(password, id) {
    const plain = decryptSeed(this._read(this.vaultFile), password);
    const seeds = plain.trim().startsWith('{') ? JSON.parse(plain).seeds : [{ id: 'main', phrase: plain }];
    const s = seeds.find((x) => x.id === (id || this.cfg.active));
    if (!s) throw err('Esta carteira é só de visualização: ela não tem frase de recuperação.');
    return s.phrase;
  }

  changePassword(oldPw, newPw) {
    if (!newPw || newPw.length < 8) throw err('A nova senha precisa ter pelo menos 8 caracteres.');
    const plain = decryptSeed(this._read(this.vaultFile), oldPw);
    const salt = crypto.randomBytes(16);
    const key = deriveKey(newPw, salt);
    this._write(this.vaultFile, seal(key, salt, plain));
    if (this.secrets) { this.secrets.key = key; this.secrets.salt = salt; }
    return true;
  }

  removeWallet(password) {
    decryptSeed(this._read(this.vaultFile), password);
    this.lock();
    fs.rmSync(this.vaultFile, { force: true });
    this.cfg = { tokens: [], sent: [], swaps: [], accounts: [], btcState: {}, prefs: this.cfg.prefs };
    this._save();
    return true;
  }

  setPrefs(p) {
    for (const k of ['lockMin', 'theme', 'hide', 'etherscanKey']) if (k in p) this.cfg.prefs[k] = p[k];
    this._save();
    return this.cfg.prefs;
  }

  // ---------- Preços ----------
  async getPrices() {
    if (Date.now() - this.prices.t < 60000) return this.prices.data;
    const ids = [...new Set(Object.values(PRICE_IDS))].join(',');
    try {
      const j = await getJSON(`https://api.coingecko.com/api/v3/simple/price?ids=${ids}&vs_currencies=brl&include_24hr_change=true`);
      const out = {};
      for (const [sym, id] of Object.entries(PRICE_IDS)) if (j[id]) out[sym] = { brl: j[id].brl, ch: j[id].brl_24h_change || 0 };
      this.prices = { t: Date.now(), data: out };
    } catch { /* mantém os últimos preços */ }
    return this.prices.data;
  }

  // ---------- Bitcoin ----------
  async _btc(p, opts) {
    let last;
    for (const base of BTC.apis) {
      try { return await getJSON(base + p, opts); } catch (e) { last = e; if (opts?.method === 'POST' && e.status === 400) break; }
    }
    if (opts?.method === 'POST' && last?.body) throw err('A rede Bitcoin recusou a transação: ' + String(last.body).slice(0, 140));
    throw last;
  }

  async _addrInfo(address, chain, index) {
    const j = await this._btc(`/address/${address}`);
    const cs = j.chain_stats, ms = j.mempool_stats;
    return { address, chain, index, txs: cs.tx_count + ms.tx_count,
      sats: cs.funded_txo_sum - cs.spent_txo_sum + ms.funded_txo_sum - ms.spent_txo_sum };
  }

  async btcScan(ctx = this._ctx()) {
    const res = { addrs: [], sats: 0 };
    if (ctx.btcAddr) {
      const a = await this._addrInfo(ctx.btcAddr, 0, 0);
      res.addrs.push(a); res.sats = a.sats;
    } else if (ctx.btcAcct) {
      const st = this._bstate(ctx.id);
      for (const chain of [0, 1]) {
        const known = st.lastUsed[chain];
        const gap = st.fullScan ? 20 : 3;
        let i = 0, lastUsed = -1;
        while (i <= Math.max(known, lastUsed) + gap) {
          const batch = [];
          for (let k = 0; k < 5; k++, i++) batch.push(i);
          const infos = await Promise.all(batch.map((idx) => this._addrInfo(btcAddressOf(ctx.btcAcct, chain, idx), chain, idx)));
          for (const a of infos) {
            res.addrs.push(a);
            if (a.txs > 0) { lastUsed = Math.max(lastUsed, a.index); res.sats += a.sats; }
          }
        }
        st.lastUsed[chain] = Math.max(known, lastUsed);
      }
      st.fullScan = false;
      this._save();
    }
    this.btcCache[ctx.id] = res;
    return res;
  }

  btcReceiveAddress(ctx = this._ctx()) {
    if (ctx.btcAddr) return ctx.btcAddr;
    if (!ctx.btcAcct) return null;
    return btcAddressOf(ctx.btcAcct, 0, this._bstate(ctx.id).lastUsed[0] + 1);
  }

  async btcHistory(ctx = this._ctx()) {
    if (!ctx.btcAddr && !ctx.btcAcct) return [];
    const scan = this.btcCache[ctx.id] || await this.btcScan(ctx);
    const mine = new Set(scan.addrs.map((a) => a.address));
    const seen = new Map();
    for (const a of scan.addrs.filter((x) => x.txs > 0)) {
      for (const t of await this._btc(`/address/${a.address}/txs`)) seen.set(t.txid, t);
    }
    return [...seen.values()].map((t) => {
      const inn = t.vout.filter((o) => mine.has(o.scriptpubkey_address)).reduce((s, o) => s + o.value, 0);
      const out = t.vin.filter((i) => i.prevout && mine.has(i.prevout.scriptpubkey_address)).reduce((s, i) => s + i.prevout.value, 0);
      const net = inn - out;
      const dir = net >= 0 ? 'in' : 'out';
      const sats = dir === 'in' ? net : -net - (t.fee || 0);
      return { net: 'bitcoin', netName: 'Bitcoin', dir, sym: 'BTC', amount: fmtUnits(sats, 8),
        time: t.status.block_time || Math.floor(Date.now() / 1000), pending: !t.status.confirmed,
        hash: t.txid, url: `${BTC.explorer}/tx/${t.txid}` };
    });
  }

  async btcFees() {
    const f = await this._btc('/v1/fees/recommended').catch(() => null);
    if (!f) return [3, 6, 12];
    return [Math.max(1, f.hourFee), Math.max(1, f.halfHourFee), Math.max(1, f.fastestFee)];
  }

  // Monta (sem assinar) uma transação Bitcoin: destino + saídas extras (memo OP_RETURN) + troco
  async _planBtc(ctx, { outScript, amount, max, speed, extra = [] }) {
    const scan = await this.btcScan(ctx);
    const rate = (await this.btcFees())[speed ?? 1];
    const utxos = [];
    for (const a of scan.addrs.filter((x) => x.txs > 0)) {
      for (const u of await this._btc(`/address/${a.address}/utxo`)) utxos.push({ ...u, chain: a.chain, index: a.index });
    }
    utxos.sort((a, b) => b.value - a.value);
    const total = utxos.reduce((s, u) => s + u.value, 0);
    const outSize = 9 + outScript.length + extra.reduce((s, e) => s + 9 + e.script.length, 0);
    const vsize = (nIn, withChange) => Math.ceil(10.5 + 68 * nIn + outSize + (withChange ? 31 : 0));
    let sel = [], amt, fee, change = 0;
    if (max) {
      sel = utxos;
      fee = vsize(sel.length, false) * rate;
      amt = total - fee;
      if (amt < DUST) throw err('Saldo insuficiente para pagar a taxa.');
    } else {
      amt = Number(parseAmt(amount, 8));
      if (!(amt >= DUST)) throw err('Valor mínimo: 0,00000546 BTC.');
      let acc = 0;
      for (const u of utxos) {
        sel.push(u); acc += u.value;
        fee = vsize(sel.length, true) * rate;
        if (acc >= amt + fee) break;
      }
      if (!sel.length || acc < amt + fee) throw err('Saldo de BTC insuficiente (valor + taxa).');
      change = acc - amt - fee;
      if (change < DUST) { fee += change; change = 0; }
    }
    const changeIdx = this._bstate(ctx.id).lastUsed[1] + 1;
    return { kind: 'btc', acct: ctx.id, net: 'bitcoin', outScript, extra, amt, fee, change, changeIdx,
      changeAddr: btcAddressOf(ctx.btcAcct, 1, changeIdx), sel, rate, t: Date.now() };
  }

  async prepareBtc({ to, amount, max, speed }) {
    const ctx = this._signer();
    to = String(to || '').trim();
    let outScript;
    try { outScript = bitcoin.address.toOutputScript(to, NET); } catch { throw err('Endereço Bitcoin inválido.'); }
    const p = await this._planBtc(ctx, { outScript, amount, max, speed });
    const id = crypto.randomUUID();
    this.prepared.set(id, { ...p, to });
    return { id, net: 'bitcoin', netName: 'Bitcoin', sym: 'BTC', to, amount: fmtUnits(p.amt, 8), fee: fmtUnits(p.fee, 8), feeSym: 'BTC', rate: p.rate };
  }

  _signBtc(p) {
    const ctx = this.accts.get(p.acct);
    if (!ctx || ctx.type !== 'seed') throw err('Conta sem chave para assinar.');
    const acct = ctx.btcAcct;
    const psbt = new bitcoin.Psbt({ network: NET });
    for (const u of p.sel) {
      const pub = Buffer.from(acct.derive(u.chain).derive(u.index).publicKey);
      const script = bitcoin.payments.p2wpkh({ pubkey: pub, network: NET }).output;
      psbt.addInput({ hash: u.txid, index: u.vout, witnessUtxo: { script, value: u.value } });
    }
    psbt.addOutput({ script: p.outScript, value: p.amt });
    for (const e of p.extra || []) psbt.addOutput({ script: e.script, value: 0 });
    if (p.change > 0) psbt.addOutput({ address: p.changeAddr, value: p.change });
    p.sel.forEach((u, i) => {
      const node = acct.derive(u.chain).derive(u.index);
      psbt.signInput(i, ECPair.fromPrivateKey(Buffer.from(node.privateKey), { network: NET }));
    });
    if (!p.sel.every((_, i) => psbt.validateSignaturesOfInput(i, (pk, h, s) => ecc.verify(h, pk, s)))) throw err('Falha ao validar a assinatura.');
    psbt.finalizeAllInputs();
    return psbt.extractTransaction().toHex();
  }

  async _sendBtc(p) {
    const hex = this._signBtc(p);
    const txid = String(await this._btc('/tx', { method: 'POST', body: hex })).trim();
    const st = this._bstate(p.acct);
    if (p.change > 0) st.lastUsed[1] = Math.max(st.lastUsed[1], p.changeIdx);
    this._save();
    delete this.btcCache[p.acct];
    return txid;
  }

  // ---------- EVM ----------
  _provider(key, i = 0) {
    const n = EVM[key];
    const id = `${key}:${i}`;
    if (!this.providers[id]) this.providers[id] = new ethers.JsonRpcProvider(n.rpcs[i], n.chainId, { staticNetwork: true, batchMaxCount: 10 });
    return this.providers[id];
  }

  async _rpc(key, fn) {
    let last;
    for (let i = 0; i < EVM[key].rpcs.length; i++) {
      try { return await fn(this._provider(key, i)); } catch (e) { last = e; if (e.friendly) throw e; }
    }
    throw last;
  }

  tokensOf(key) { return [...EVM[key].tokens, ...this.cfg.tokens.filter((t) => t.net === key)]; }

  async addToken(key, address) {
    if (!EVM[key]) throw err('Rede inválida.');
    let a;
    try { a = ethers.getAddress(String(address).trim().toLowerCase()); } catch { throw err('Endereço de contrato inválido.'); }
    if (this.tokensOf(key).some((t) => t.address.toLowerCase() === a.toLowerCase())) throw err('Esse token já está na lista.');
    const info = await this._rpc(key, async (p) => {
      const c = new ethers.Contract(a, ERC20, p);
      return { symbol: await c.symbol(), decimals: Number(await c.decimals()) };
    }).catch(() => { throw err('Não encontrei um token ERC-20 nesse contrato nessa rede.'); });
    const t = { net: key, address: a, symbol: String(info.symbol).replace(/[^\w.$-]/g, '').slice(0, 12) || 'TOKEN', decimals: info.decimals };
    this.cfg.tokens.push(t);
    this._save();
    return t;
  }

  removeToken(key, address) {
    this.cfg.tokens = this.cfg.tokens.filter((t) => !(t.net === key && t.address.toLowerCase() === String(address).toLowerCase()));
    this._save();
  }

  async evmBalances(key, addr) {
    const n = EVM[key];
    return this._rpc(key, async (p) => {
      const toks = this.tokensOf(key);
      const [nat, ...tb] = await Promise.all([p.getBalance(addr), ...toks.map((t) => new ethers.Contract(t.address, ERC20, p).balanceOf(addr))]);
      const out = [{ sym: n.native, net: key, netName: n.name, raw: nat, decimals: n.decimals, token: null }];
      toks.forEach((t, i) => out.push({ sym: t.symbol, net: key, netName: n.name, raw: tb[i], decimals: t.decimals, token: t.address }));
      return out;
    });
  }

  async overview() {
    const ctx = this._ctx();
    const prices = this.getPrices();
    const jobs = [], nets = [];
    if (ctx.btcAcct || ctx.btcAddr) {
      nets.push('bitcoin');
      jobs.push(this.btcScan(ctx).then((s) => [{ sym: 'BTC', net: 'bitcoin', netName: 'Bitcoin', raw: BigInt(s.sats), decimals: 8, token: null }]));
    }
    if (ctx.evmAddress) for (const k of Object.keys(EVM)) { nets.push(k); jobs.push(this.evmBalances(k, ctx.evmAddress)); }
    const results = await Promise.allSettled(jobs);
    const pr = await prices;
    const assets = [], errors = [];
    results.forEach((r, i) => {
      if (r.status !== 'fulfilled') { errors.push(nets[i]); return; }
      for (const a of r.value) {
        const isDefault = a.token === null || (EVM[a.net] && EVM[a.net].tokens.some((t) => t.address === a.token));
        if (a.raw === 0n && !isDefault) continue;
        const amount = fmtUnits(a.raw, a.decimals);
        const num = Number(amount);
        const p = pr[a.sym];
        assets.push({ sym: a.sym, net: a.net, netName: a.netName, token: a.token, decimals: a.decimals, amount, num,
          brl: p ? num * p.brl : null, ch: p ? p.ch : null });
      }
    });
    return { assets, errors, nets, evmAddress: ctx.evmAddress || null, btcAddress: this.btcReceiveAddress(ctx), prices: pr, watch: ctx.type === 'watch' };
  }

  async _evmFees(key, speed) {
    const n = EVM[key];
    const m = [100n, 120n, 150n][speed ?? 1];
    return this._rpc(key, async (p) => {
      if (!n.eip1559) {
        const g = (BigInt(await p.send('eth_gasPrice', [])) * m) / 100n;
        return { req: { gasPrice: g, type: 0 }, likely: g, max: g };
      }
      const [blk, tipHex] = await Promise.all([p.getBlock('latest'), p.send('eth_maxPriorityFeePerGas', []).catch(() => '0x3b9aca00')]);
      const base = blk.baseFeePerGas || 0n;
      let tip = (BigInt(tipHex) * m) / 100n;
      if (key === 'polygon' && tip < 30_000_000_000n) tip = 30_000_000_000n;
      return { req: { maxFeePerGas: base * 2n + tip, maxPriorityFeePerGas: tip, type: 2 }, likely: base + tip, max: base * 2n + tip };
    });
  }

  async _l1Fee(net, p) {
    if (net !== 'base') return 0n;
    const o = new ethers.Contract('0x420000000000000000000000000000000000000F', ['function getL1FeeUpperBound(uint256) view returns (uint256)'], p);
    return o.getL1FeeUpperBound(300).catch(() => 0n);
  }

  _checkAddr(raw) {
    raw = String(raw || '').trim();
    try { if (!/^0x[0-9a-fA-F]{40}$/.test(raw)) throw 0; return ethers.getAddress(raw); }
    catch { throw err('Endereço inválido. Ele deve começar com 0x e ter 42 caracteres.'); }
  }

  async prepareEvm({ net, token, to, amount, max, speed }) {
    const ctx = this._signer();
    const n = EVM[net];
    if (!n) throw err('Rede inválida.');
    const dest = this._checkAddr(to);
    if (dest.toLowerCase() === ctx.evmAddress.toLowerCase()) throw err('Esse é o seu próprio endereço.');
    const tok = token ? this.tokensOf(net).find((t) => t.address.toLowerCase() === token.toLowerCase()) : null;
    if (token && !tok) throw err('Token desconhecido.');
    return this._rpc(net, async (p) => {
      const fees = await this._evmFees(net, speed);
      const nat = await p.getBalance(ctx.evmAddress);
      const l1 = await this._l1Fee(net, p);
      let value = 0n, data = '0x', txTo = dest, gas, amt;
      if (tok) {
        const c = new ethers.Contract(tok.address, ERC20, p);
        const bal = await c.balanceOf(ctx.evmAddress);
        amt = max ? bal : parseAmt(amount, tok.decimals);
        if (amt <= 0n) throw err('Informe uma quantidade.');
        if (amt > bal) throw err(`Saldo de ${tok.symbol} insuficiente.`);
        data = c.interface.encodeFunctionData('transfer', [dest, amt]);
        txTo = tok.address;
        gas = await p.estimateGas({ from: ctx.evmAddress, to: txTo, data }).catch(() => { throw err('A rede recusou a simulação do envio. Confira o saldo e o endereço.'); });
        gas = (gas * 125n) / 100n;
      } else {
        gas = await p.estimateGas({ from: ctx.evmAddress, to: dest, value: 1n }).catch(() => 21000n);
        if (gas > 21000n) gas = (gas * 120n) / 100n;
      }
      const maxCost = gas * fees.max + (l1 * 3n) / 2n;
      const likely = gas * fees.likely + l1;
      if (!tok) {
        amt = max ? nat - maxCost : parseAmt(amount, 18);
        if (amt <= 0n) throw err(max ? `Saldo de ${n.native} não cobre a taxa.` : 'Informe uma quantidade.');
        value = amt;
      }
      if (nat < value + maxCost) throw err(tok
        ? `Você precisa de ~${fmtUnits(maxCost, 18)} ${n.native} na rede ${n.name} para pagar a taxa.`
        : `Saldo de ${n.native} insuficiente (valor + taxa).`);
      const nonce = await p.getTransactionCount(ctx.evmAddress, 'pending');
      const id = crypto.randomUUID();
      const sym = tok ? tok.symbol : n.native;
      const amountStr = fmtUnits(amt, tok ? tok.decimals : 18);
      this.prepared.set(id, { kind: 'evm', acct: ctx.id, net, txs: [{ to: txTo, value, data, gasLimit: gas, nonce, chainId: n.chainId, ...fees.req }],
        t: Date.now(), sym, amount: amountStr, to: dest });
      return { id, net, netName: n.name, sym, to: dest, amount: amountStr, fee: fmtUnits(likely, 18), feeMax: fmtUnits(maxCost, 18), feeSym: n.native };
    });
  }

  async prepare(o) { return o.net === 'bitcoin' ? this.prepareBtc(o) : this.prepareEvm(o); }

  async confirm(id) {
    const p = this.prepared.get(id);
    if (!p) throw err('Expirou. Revise de novo.');
    this.prepared.delete(id);
    if (Date.now() - p.t > 4 * 60 * 1000) throw err('Expirou (taxas e cotações mudam). Revise de novo.');
    if (p.acct !== this.cfg.active) throw err('A carteira ativa mudou. Revise de novo.');
    let hash;
    if (p.net === 'bitcoin') hash = await this._sendBtc(p);
    else {
      const ctx = this._signer();
      for (let i = 0; i < p.txs.length; i++) {
        const tx = await this._rpc(p.net, (prov) => ctx.evm.connect(prov).sendTransaction(p.txs[i]));
        hash = tx.hash;
        if (i < p.txs.length - 1) {
          const rc = await this._rpc(p.net, (prov) => prov.waitForTransaction(tx.hash, 1, 180000)).catch(() => null);
          if (!rc || rc.status !== 1) throw err('A aprovação do token não confirmou a tempo. Nada foi trocado; tente de novo em alguns minutos.');
        }
      }
      if (p.kind === 'evm') {
        this.cfg.sent.unshift({ acct: p.acct, net: p.net, hash, sym: p.sym, amount: p.amount, to: p.to, time: Math.floor(Date.now() / 1000) });
        this.cfg.sent = this.cfg.sent.slice(0, 200);
      }
    }
    if (p.swap) {
      this.cfg.swaps.unshift({ ...p.swap, acct: p.acct, hash, time: Math.floor(Date.now() / 1000), status: 'pending', stage: 0 });
      this.cfg.swaps = this.cfg.swaps.slice(0, 100);
    }
    this._save();
    const explorer = p.net === 'bitcoin' ? BTC.explorer : EVM[p.net].explorer;
    return { hash, url: `${explorer}/tx/${hash}`, track: p.swap ? `${THOR.tracker}/${hash.replace(/^0x/, '')}` : null };
  }

  async evmHistory(key, ctx = this._ctx()) {
    if (!ctx.evmAddress) return [];
    const addr = ctx.evmAddress.toLowerCase();
    const n = EVM[key];
    const allowed = new Map(this.tokensOf(key).map((t) => [t.address.toLowerCase(), t]));
    const out = [];
    const push = (o) => out.push({ net: key, netName: n.name, url: `${n.explorer}/tx/${o.hash}`, ...o });
    if (n.blockscout) {
      const [tx, tt] = await Promise.all([
        getJSON(`${n.blockscout}/api/v2/addresses/${addr}/transactions`).catch(() => ({ items: [] })),
        getJSON(`${n.blockscout}/api/v2/addresses/${addr}/token-transfers?type=ERC-20`).catch(() => ({ items: [] })),
      ]);
      for (const t of tx.items || []) {
        if (!t.value || t.value === '0') continue;
        push({ dir: (t.from?.hash || '').toLowerCase() === addr ? 'out' : 'in', sym: n.native, amount: fmtUnits(BigInt(t.value), 18),
          time: Date.parse(t.timestamp) / 1000 || 0, pending: !t.block_number && !t.block, failed: t.status === 'error', hash: t.hash });
      }
      for (const t of tt.items || []) {
        const tk = allowed.get((t.token?.address_hash || t.token?.address || '').toLowerCase());
        if (!tk) continue; // ignora tokens fora da lista (golpes de airdrop)
        push({ dir: (t.from?.hash || '').toLowerCase() === addr ? 'out' : 'in', sym: tk.symbol, amount: fmtUnits(BigInt(t.total?.value || 0), tk.decimals),
          time: Date.parse(t.timestamp) / 1000 || 0, pending: false, hash: t.transaction_hash || t.tx_hash });
      }
    } else if (this.cfg.prefs.etherscanKey) {
      const k = encodeURIComponent(this.cfg.prefs.etherscanKey);
      const base = `https://api.etherscan.io/v2/api?chainid=${n.chainId}&module=account&address=${addr}&sort=desc&page=1&offset=30&apikey=${k}`;
      const [tx, tt] = await Promise.all([getJSON(base + '&action=txlist').catch(() => ({})), getJSON(base + '&action=tokentx').catch(() => ({}))]);
      for (const t of Array.isArray(tx.result) ? tx.result : []) {
        if (t.value === '0') continue;
        push({ dir: t.from.toLowerCase() === addr ? 'out' : 'in', sym: n.native, amount: fmtUnits(BigInt(t.value), 18), time: +t.timeStamp, pending: false, failed: t.isError === '1', hash: t.hash });
      }
      for (const t of Array.isArray(tt.result) ? tt.result : []) {
        const tk = allowed.get(t.contractAddress.toLowerCase());
        if (!tk) continue;
        push({ dir: t.from.toLowerCase() === addr ? 'out' : 'in', sym: tk.symbol, amount: fmtUnits(BigInt(t.value), tk.decimals), time: +t.timeStamp, pending: false, hash: t.hash });
      }
    }
    const known = new Set(out.map((o) => o.hash));
    for (const s of this.cfg.sent.filter((s) => s.net === key && (s.acct || 'main') === ctx.id && !known.has(s.hash))) {
      const rc = await this._rpc(key, (p) => p.getTransactionReceipt(s.hash)).catch(() => null);
      push({ dir: 'out', sym: s.sym, amount: s.amount, time: s.time, pending: !rc, failed: rc ? rc.status === 0 : false, hash: s.hash });
    }
    return out;
  }

  async history() {
    const ctx = this._ctx();
    const nets = [...(ctx.btcAcct || ctx.btcAddr ? ['bitcoin'] : []), ...(ctx.evmAddress ? Object.keys(EVM) : [])];
    const r = await Promise.allSettled(nets.map((k) => (k === 'bitcoin' ? this.btcHistory(ctx) : this.evmHistory(k, ctx))));
    const items = r.flatMap((x) => (x.status === 'fulfilled' ? x.value : []));
    items.sort((a, b) => (b.pending - a.pending) || b.time - a.time);
    return { items: items.slice(0, 100), errors: nets.filter((_, i) => r[i].status !== 'fulfilled'), bscNoKey: !this.cfg.prefs.etherscanKey && !!ctx.evmAddress };
  }

  listTokens() { return this.cfg.tokens; }

  // ---------- Troca (THORChain) ----------
  async _thor(p) {
    let last;
    for (const base of THOR.apis) {
      try { return await getJSON(base + p); } catch (e) { last = e; if (e.status >= 400 && e.status < 500 && e.status !== 429) break; }
    }
    throw last;
  }

  async swapAssets() {
    this._ctx();
    if (Date.now() - this.pools.t > 10 * 60 * 1000 || !this.pools.list.length) {
      const pools = await this._thor('/thorchain/pools');
      this.pools = { t: Date.now(), list: pools.filter((p) => p.status === 'Available').map((p) => p.asset) };
    }
    const out = [];
    for (const asset of this.pools.list) {
      const dot = asset.indexOf('.');
      const net = THOR.chains[asset.slice(0, dot)];
      if (!net) continue;
      const [sym, contract] = asset.slice(dot + 1).split('-');
      if (net === 'bitcoin') { if (sym === 'BTC') out.push({ asset, net, netName: 'Bitcoin', sym: 'BTC', token: null, decimals: 8 }); continue; }
      const n = EVM[net];
      if (!contract) { if (sym === n.native) out.push({ asset, net, netName: n.name, sym, token: null, decimals: 18 }); continue; }
      const t = this.tokensOf(net).find((x) => x.address.toLowerCase() === contract.toLowerCase());
      if (t) out.push({ asset, net, netName: n.name, sym: t.symbol, token: t.address, decimals: t.decimals });
    }
    const order = ['bitcoin', 'bsc', 'ethereum', 'base'];
    return out.sort((a, b) => order.indexOf(a.net) - order.indexOf(b.net) || (a.token ? 1 : 0) - (b.token ? 1 : 0));
  }

  _thorErr(e) {
    const msg = String(e.body?.message || e.body?.error || (typeof e.body === 'string' ? e.body : '') || e.message || '');
    if (/not enough asset to pay for fees|less than|dust|min/i.test(msg)) return err('Valor muito baixo para cobrir as taxas da troca. Tente um valor maior.');
    if (/halt|paused/i.test(msg)) return err('As trocas nessa rede estão pausadas no THORChain agora. Tente mais tarde.');
    if (/pool/i.test(msg)) return err('Esse par não está disponível para troca no momento.');
    return err('Não consegui cotar a troca agora. ' + msg.slice(0, 120));
  }

  // Cotação rápida só para mostrar "você recebe" enquanto a pessoa digita (não monta transação)
  async swapEstimate({ from, to, amount }) {
    const ctx = this._ctx();
    const assets = await this.swapAssets();
    const A = assets.find((a) => a.asset === from), B = assets.find((a) => a.asset === to);
    if (!A || !B || A.asset === B.asset) return null;
    const d = BigInt(A.decimals);
    const u = parseAmt(amount, A.decimals);
    const in1e8 = d >= 8n ? u / 10n ** (d - 8n) : u * 10n ** (8n - d);
    if (in1e8 <= 0n) return null;
    const dest = B.net === 'bitcoin' ? this.btcReceiveAddress(ctx) : ctx.evmAddress;
    let q;
    try {
      q = await this._thor(`/thorchain/quote/swap?from_asset=${encodeURIComponent(A.asset)}&to_asset=${encodeURIComponent(B.asset)}&amount=${in1e8}` +
        (dest ? `&destination=${encodeURIComponent(dest)}` : '') + `&streaming_interval=1&streaming_quantity=0&liquidity_tolerance_bps=${THOR.toleranceBps}`);
    } catch (e) { return { error: this._thorErr(e).message }; }
    if (q.error) return { error: this._thorErr({ body: q }).message };
    const min = q.recommended_min_amount_in ? BigInt(q.recommended_min_amount_in) : 0n;
    return { expectedOut: fmtUnits(BigInt(q.expected_amount_out || 0), 8), swapFee: fmtUnits(BigInt(q.fees?.total || 0), 8),
      seconds: Number(q.total_swap_seconds || 0), min: min ? fmtUnits(min, 8) : null, belowMin: min > in1e8 };
  }

  async swapQuote({ from, to, amount, max, speed }) {
    const ctx = this._signer();
    const assets = await this.swapAssets();
    const A = assets.find((a) => a.asset === from), B = assets.find((a) => a.asset === to);
    if (!A || !B) throw err('Par de troca indisponível.');
    if (A.asset === B.asset) throw err('Escolha ativos diferentes.');
    const dest = B.net === 'bitcoin' ? this.btcReceiveAddress(ctx) : ctx.evmAddress;

    let inUnits;
    if (max) {
      if (A.net === 'bitcoin') inUnits = BigInt((this.btcCache[ctx.id] || await this.btcScan(ctx)).sats) - 5000n; // reserva p/ taxa
      else {
        const bal = await this._rpc(A.net, (p) => (A.token ? new ethers.Contract(A.token, ERC20, p).balanceOf(ctx.evmAddress) : p.getBalance(ctx.evmAddress)));
        inUnits = A.token ? bal : bal - ethers.parseUnits(THOR.gasReserve[A.net] || '0.001', 18);
      }
    } else inUnits = parseAmt(amount, A.decimals);
    if (inUnits <= 0n) throw err('Saldo insuficiente para trocar e pagar a taxa.');
    const d = BigInt(A.decimals);
    const in1e8 = d >= 8n ? inUnits / 10n ** (d - 8n) : inUnits * 10n ** (8n - d);
    if (d > 8n) inUnits = in1e8 * 10n ** (d - 8n); // descarta casas que o THORChain não usa

    let q;
    try {
      q = await this._thor(`/thorchain/quote/swap?from_asset=${encodeURIComponent(A.asset)}&to_asset=${encodeURIComponent(B.asset)}&amount=${in1e8}` +
        `&destination=${encodeURIComponent(dest)}&streaming_interval=1&streaming_quantity=0&liquidity_tolerance_bps=${THOR.toleranceBps}`);
    } catch (e) { throw this._thorErr(e); }
    if (q.error) throw this._thorErr({ body: q });
    if (q.recommended_min_amount_in && BigInt(q.recommended_min_amount_in) > in1e8) {
      throw err(`Valor mínimo para essa troca: ~${fmtUnits(BigInt(q.recommended_min_amount_in), 8)} ${A.sym}.`);
    }
    if (!q.memo || !q.inbound_address) throw err('Cotação incompleta do THORChain. Tente de novo.');
    const swapInfo = { from: A.asset, to: B.asset, fromSym: A.sym, toSym: B.sym, fromNet: A.netName, toNet: B.netName,
      amountIn: fmtUnits(inUnits, A.decimals), expectedOut: fmtUnits(BigInt(q.expected_amount_out), 8), dest };

    const id = crypto.randomUUID();
    let netFee, netFeeSym;
    if (A.net === 'bitcoin') {
      if (Buffer.byteLength(q.memo) > 80) throw err('Instrução da troca grande demais para Bitcoin.');
      const memoScript = bitcoin.payments.embed({ data: [Buffer.from(q.memo, 'utf8')] }).output;
      const plan = await this._planBtc(ctx, { outScript: bitcoin.address.toOutputScript(q.inbound_address, NET),
        amount: fmtUnits(inUnits, 8), max: false, speed, extra: [{ script: memoScript }] });
      this.prepared.set(id, { ...plan, kind: 'swap-btc', swap: swapInfo });
      netFee = fmtUnits(plan.fee, 8); netFeeSym = 'BTC';
    } else {
      const n = EVM[A.net];
      if (!q.router) throw err('Cotação sem o contrato do THORChain. Tente de novo.');
      const router = ethers.getAddress(q.router);
      const vault = ethers.getAddress(q.inbound_address);
      const expiry = BigInt(q.expiry || Math.floor(Date.now() / 1000) + 900);
      const data = new ethers.Interface(ROUTER).encodeFunctionData('depositWithExpiry', [vault, A.token || ethers.ZeroAddress, inUnits, q.memo, expiry]);
      const built = await this._rpc(A.net, async (p) => {
        const fees = await this._evmFees(A.net, speed);
        const nat = await p.getBalance(ctx.evmAddress);
        let nonce = await p.getTransactionCount(ctx.evmAddress, 'pending');
        const txs = [];
        let gasTotal = 0n;
        const add = (to, value, dataX, gas) => { txs.push({ to, value, data: dataX, gasLimit: gas, nonce: nonce++, chainId: n.chainId, ...fees.req }); gasTotal += gas; };
        if (A.token) {
          const c = new ethers.Contract(A.token, ERC20, p);
          const [bal, allow] = await Promise.all([c.balanceOf(ctx.evmAddress), c.allowance(ctx.evmAddress, router)]);
          if (bal < inUnits) throw err(`Saldo de ${A.sym} insuficiente.`);
          if (allow < inUnits) {
            if (allow > 0n && A.net === 'ethereum' && A.sym === 'USDT') add(A.token, 0n, c.interface.encodeFunctionData('approve', [router, 0n]), 70000n);
            add(A.token, 0n, c.interface.encodeFunctionData('approve', [router, inUnits]), 80000n);
            add(router, 0n, data, 180000n);
          } else {
            const g = await p.estimateGas({ from: ctx.evmAddress, to: router, data }).catch(() => 150000n);
            add(router, 0n, data, (g * 130n) / 100n);
          }
        } else {
          const g = await p.estimateGas({ from: ctx.evmAddress, to: router, data, value: inUnits }).catch(() => 120000n);
          add(router, inUnits, data, (g * 130n) / 100n);
        }
        const l1 = await this._l1Fee(A.net, p);
        const maxCost = gasTotal * fees.max + l1 * BigInt(txs.length) * 2n;
        const value = A.token ? 0n : inUnits;
        if (nat < value + maxCost) throw err(`Você precisa de ~${fmtUnits(value + maxCost, 18)} ${n.native} na rede ${n.name} (valor + taxa).`);
        return { txs, likely: gasTotal * fees.likely + l1 * BigInt(txs.length) };
      });
      this.prepared.set(id, { kind: 'swap-evm', acct: ctx.id, net: A.net, txs: built.txs, t: Date.now(), swap: swapInfo });
      netFee = fmtUnits(built.likely, 18); netFeeSym = n.native;
      swapInfo.approve = built.txs.length > 1;
    }
    return { id, ...swapInfo, netFee, netFeeSym, swapFee: fmtUnits(BigInt(q.fees?.total || 0), 8), swapFeeSym: B.sym,
      seconds: Number(q.total_swap_seconds || 0) || Number(q.inbound_confirmation_seconds || 0) + Number(q.outbound_delay_seconds || 0),
      toleranceBps: THOR.toleranceBps, warning: q.warning || '' };
  }

  async swapList() {
    const ctx = this._ctx();
    const mine = this.cfg.swaps.filter((s) => s.acct === ctx.id).slice(0, 10);
    await Promise.all(mine.filter((s) => s.status === 'pending' && Date.now() / 1000 - s.time < 86400 * 3).map(async (s) => {
      try {
        const st = await this._thor(`/thorchain/tx/status/${s.hash.replace(/^0x/, '').toUpperCase()}`);
        const g = st.stages || {};
        const outs = st.out_txs || [];
        if (outs.some((o) => /^REFUND/i.test(o.memo || ''))) s.status = 'refunded';
        else if (g.outbound_signed?.completed) s.status = 'done';
        s.stage = g.swap_finalised?.completed ? 3 : g.inbound_finalised?.completed ? 2 : g.inbound_observed?.completed ? 1 : 0;
      } catch { /* o THORChain ainda não viu a transação */ }
    }));
    this._save();
    return mine.map((s) => ({ ...s, track: `${THOR.tracker}/${s.hash.replace(/^0x/, '')}` }));
  }
}

module.exports = { Wallet, encryptSeed, decryptSeed, deriveKeys, btcAddressOf, parseZpub, EVM, BTC };
