// Núcleo da carteira: cofre criptografado, chaves, saldos, envio e histórico.
// Roda só no processo principal do Electron; a interface nunca vê a seed nem as chaves.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { ethers } = require('ethers');
const bitcoin = require('bitcoinjs-lib');
const ecc = require('@bitcoinerlab/secp256k1');
const { BIP32Factory } = require('bip32');
const { ECPairFactory } = require('ecpair');
const { EVM, BTC, PRICE_IDS } = require('./networks');

bitcoin.initEccLib(ecc);
const bip32 = BIP32Factory(ecc);
const ECPair = ECPairFactory(ecc);
const NET = bitcoin.networks.bitcoin;
const EVM_PATH = "m/44'/60'/0'/0/0";
const BTC_PATH = "m/84'/0'/0'";
const ERC20 = [
  'function balanceOf(address) view returns (uint256)',
  'function transfer(address,uint256) returns (bool)',
  'function symbol() view returns (string)',
  'function decimals() view returns (uint8)',
];
const SCRYPT = { N: 1 << 16, r: 8, p: 1, maxmem: 256 * 1024 * 1024 };
const DUST = 546;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const err = (msg) => Object.assign(new Error(msg), { friendly: true });

async function getJSON(url, opts = {}) {
  const r = await fetch(url, { ...opts, signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error(`HTTP ${r.status} em ${new URL(url).host}`);
  const ct = r.headers.get('content-type') || '';
  return ct.includes('json') ? r.json() : r.text();
}

// ---------- Cofre (seed criptografada com a senha) ----------
function encryptSeed(phrase, password) {
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = crypto.scryptSync(password, salt, 32, SCRYPT);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([c.update(phrase, 'utf8'), c.final()]);
  return { v: 1, kdf: 'scrypt', N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p,
    salt: salt.toString('hex'), iv: iv.toString('hex'), tag: c.getAuthTag().toString('hex'), ct: ct.toString('hex') };
}

function decryptSeed(vault, password) {
  const key = crypto.scryptSync(password, Buffer.from(vault.salt, 'hex'), 32,
    { N: vault.N, r: vault.r, p: vault.p, maxmem: SCRYPT.maxmem });
  const d = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(vault.iv, 'hex'));
  d.setAuthTag(Buffer.from(vault.tag, 'hex'));
  try {
    return Buffer.concat([d.update(Buffer.from(vault.ct, 'hex')), d.final()]).toString('utf8');
  } catch {
    throw err('Senha incorreta.');
  }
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

function fmtUnits(v, dec) {
  const s = ethers.formatUnits(v, dec);
  return s.endsWith('.0') ? s.slice(0, -2) : s;
}

class Wallet {
  constructor(dir) {
    this.dir = dir;
    fs.mkdirSync(dir, { recursive: true });
    this.vaultFile = path.join(dir, 'vault.json');
    this.cfgFile = path.join(dir, 'config.json');
    this.cfg = this._read(this.cfgFile) || {};
    this.cfg.tokens ||= [];
    this.cfg.sent ||= [];
    this.cfg.btc ||= { lastUsed: [-1, -1], fullScan: false };
    this.cfg.prefs ||= { lockMin: 5, theme: 'dark', hide: false, etherscanKey: '' };
    this.keys = null;
    this.prepared = new Map();
    this.providers = {};
    this.prices = { t: 0, data: {} };
  }

  _read(f) { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } }
  _write(f, o) { const tmp = f + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(o, null, 1), { mode: 0o600 }); fs.renameSync(tmp, f); }
  _save() { this._write(this.cfgFile, this.cfg); }

  // ---------- Estado / cofre ----------
  status() {
    return { exists: fs.existsSync(this.vaultFile), unlocked: !!this.keys, prefs: this.cfg.prefs,
      evmAddress: this.keys ? this.keys.evm.address : this.cfg.evmAddress || null };
  }

  newMnemonic() { return ethers.Mnemonic.fromEntropy(crypto.randomBytes(16)).phrase; }

  validMnemonic(p) { return ethers.Mnemonic.isValidMnemonic(normPhrase(p)); }

  create(phrase, password, imported) {
    phrase = normPhrase(phrase);
    if (!this.validMnemonic(phrase)) throw err('Frase de recuperação inválida. Confira as palavras e a ordem.');
    if (!password || password.length < 8) throw err('A senha precisa ter pelo menos 8 caracteres.');
    this._write(this.vaultFile, encryptSeed(phrase, password));
    this.keys = deriveKeys(phrase);
    this.keys.phrase = phrase;
    this.cfg.evmAddress = this.keys.evm.address;
    this.cfg.btc = { lastUsed: [-1, -1], fullScan: !!imported };
    this.cfg.sent = [];
    this._save();
    return this.status();
  }

  unlock(password) {
    const v = this._read(this.vaultFile);
    if (!v) throw err('Nenhuma carteira encontrada.');
    const phrase = decryptSeed(v, password);
    this.keys = deriveKeys(phrase);
    this.keys.phrase = phrase;
    return this.status();
  }

  lock() { this.keys = null; this.prepared.clear(); }

  _need() { if (!this.keys) throw err('Carteira bloqueada.'); return this.keys; }

  revealSeed(password) { const v = this._read(this.vaultFile); return decryptSeed(v, password); }

  changePassword(oldPw, newPw) {
    if (!newPw || newPw.length < 8) throw err('A nova senha precisa ter pelo menos 8 caracteres.');
    const phrase = decryptSeed(this._read(this.vaultFile), oldPw);
    this._write(this.vaultFile, encryptSeed(phrase, newPw));
    return true;
  }

  removeWallet(password) {
    decryptSeed(this._read(this.vaultFile), password);
    this.lock();
    fs.rmSync(this.vaultFile, { force: true });
    this.cfg = { tokens: [], sent: [], btc: { lastUsed: [-1, -1], fullScan: false }, prefs: this.cfg.prefs };
    this._save();
    return true;
  }

  setPrefs(p) {
    const ok = ['lockMin', 'theme', 'hide', 'etherscanKey'];
    for (const k of ok) if (k in p) this.cfg.prefs[k] = p[k];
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
      try { return await getJSON(base + p, opts); } catch (e) { last = e; }
    }
    throw last;
  }

  async btcScan() {
    const { btcAcct } = this._need();
    const full = this.cfg.btc.fullScan;
    const res = { addrs: [], sats: 0, next: [0, 0] };
    for (const chain of [0, 1]) {
      const known = this.cfg.btc.lastUsed[chain];
      const gap = full ? 20 : 3;
      let i = 0, lastUsed = -1;
      while (i <= Math.max(known, lastUsed) + gap) {
        const batch = [];
        for (let k = 0; k < 5; k++, i++) batch.push(i);
        const infos = await Promise.all(batch.map(async (idx) => {
          const address = btcAddressOf(btcAcct, chain, idx);
          const j = await this._btc(`/address/${address}`);
          const cs = j.chain_stats, ms = j.mempool_stats;
          return { address, chain, index: idx, txs: cs.tx_count + ms.tx_count,
            sats: cs.funded_txo_sum - cs.spent_txo_sum + ms.funded_txo_sum - ms.spent_txo_sum };
        }));
        for (const a of infos) {
          res.addrs.push(a);
          if (a.txs > 0) { lastUsed = Math.max(lastUsed, a.index); res.sats += a.sats; }
        }
      }
      this.cfg.btc.lastUsed[chain] = Math.max(known, lastUsed);
      res.next[chain] = this.cfg.btc.lastUsed[chain] + 1;
    }
    this.cfg.btc.fullScan = false;
    this._save();
    this.btcCache = res;
    return res;
  }

  btcReceiveAddress() {
    const { btcAcct } = this._need();
    return btcAddressOf(btcAcct, 0, this.cfg.btc.lastUsed[0] + 1);
  }

  async btcHistory() {
    const scan = this.btcCache || await this.btcScan();
    const mine = new Set(scan.addrs.map((a) => a.address));
    const used = scan.addrs.filter((a) => a.txs > 0);
    const seen = new Map();
    for (const a of used) {
      const txs = await this._btc(`/address/${a.address}/txs`);
      for (const t of txs) seen.set(t.txid, t);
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

  async prepareBtc({ to, amount, max, speed }) {
    const { btcAcct } = this._need();
    to = String(to || '').trim();
    let outScript;
    try { outScript = bitcoin.address.toOutputScript(to, NET); } catch { throw err('Endereço Bitcoin inválido.'); }
    const scan = await this.btcScan();
    const rate = (await this.btcFees())[speed ?? 1];
    const utxos = [];
    for (const a of scan.addrs.filter((x) => x.sats > 0 || x.txs > 0)) {
      const list = await this._btc(`/address/${a.address}/utxo`);
      for (const u of list) utxos.push({ ...u, chain: a.chain, index: a.index, address: a.address });
    }
    utxos.sort((a, b) => b.value - a.value);
    const total = utxos.reduce((s, u) => s + u.value, 0);
    const outSize = 8 + 1 + outScript.length;
    const vsize = (nIn, withChange) => Math.ceil(10.5 + 68 * nIn + outSize + (withChange ? 31 : 0));

    let sel = [], amt, fee, change = 0;
    if (max) {
      sel = utxos;
      fee = vsize(sel.length, false) * rate;
      amt = total - fee;
      if (amt < DUST) throw err('Saldo insuficiente para pagar a taxa.');
    } else {
      amt = Number(ethers.parseUnits(String(amount).replace(',', '.'), 8));
      if (!(amt >= DUST)) throw err('Valor mínimo para envio: 0,00000546 BTC.');
      let acc = 0;
      for (const u of utxos) {
        sel.push(u); acc += u.value;
        fee = vsize(sel.length, true) * rate;
        if (acc >= amt + fee) break;
      }
      if (acc < amt + fee) throw err('Saldo insuficiente (valor + taxa).');
      change = acc - amt - fee;
      if (change < DUST) { fee += change; change = 0; }
    }
    const id = crypto.randomUUID();
    const changeIdx = this.cfg.btc.lastUsed[1] + 1;
    const changeAddr = btcAddressOf(btcAcct, 1, changeIdx);
    this.prepared.set(id, { kind: 'btc', to, outScript, amt, fee, change, changeAddr, changeIdx, sel, t: Date.now() });
    return { id, net: 'bitcoin', netName: 'Bitcoin', sym: 'BTC', to, amount: fmtUnits(amt, 8),
      fee: fmtUnits(fee, 8), feeSym: 'BTC', rate };
  }

  _signBtc(p) {
    const { btcAcct } = this._need();
    const psbt = new bitcoin.Psbt({ network: NET });
    for (const u of p.sel) {
      const pub = Buffer.from(btcAcct.derive(u.chain).derive(u.index).publicKey);
      const script = bitcoin.payments.p2wpkh({ pubkey: pub, network: NET }).output;
      psbt.addInput({ hash: u.txid, index: u.vout, witnessUtxo: { script, value: u.value } });
    }
    psbt.addOutput({ script: p.outScript, value: p.amt });
    if (p.change > 0) psbt.addOutput({ address: p.changeAddr, value: p.change });
    p.sel.forEach((u, i) => {
      const node = btcAcct.derive(u.chain).derive(u.index);
      psbt.signInput(i, ECPair.fromPrivateKey(Buffer.from(node.privateKey), { network: NET }));
    });
    const ok = p.sel.every((_, i) => psbt.validateSignaturesOfInput(i, (pk, h, s) => ecc.verify(h, pk, s)));
    if (!ok) throw err('Falha ao validar a assinatura.');
    psbt.finalizeAllInputs();
    return psbt.extractTransaction().toHex();
  }

  // ---------- EVM ----------
  _provider(key, i = 0) {
    const n = EVM[key];
    const id = `${key}:${i}`;
    if (!this.providers[id]) {
      this.providers[id] = new ethers.JsonRpcProvider(n.rpcs[i], n.chainId, { staticNetwork: true, batchMaxCount: 10 });
    }
    return this.providers[id];
  }

  async _rpc(key, fn) {
    let last;
    for (let i = 0; i < EVM[key].rpcs.length; i++) {
      try { return await fn(this._provider(key, i)); } catch (e) { last = e; if (e.friendly) throw e; }
    }
    throw last;
  }

  tokensOf(key) {
    return [...EVM[key].tokens, ...this.cfg.tokens.filter((t) => t.net === key)];
  }

  async addToken(key, address) {
    if (!EVM[key]) throw err('Rede inválida.');
    let a;
    try { a = ethers.getAddress(String(address).trim().toLowerCase()); } catch { throw err('Endereço de contrato inválido.'); }
    if (this.tokensOf(key).some((t) => t.address.toLowerCase() === a.toLowerCase())) throw err('Esse token já está na lista.');
    const info = await this._rpc(key, async (p) => {
      const c = new ethers.Contract(a, ERC20, p);
      return { symbol: await c.symbol(), decimals: Number(await c.decimals()) };
    }).catch(() => { throw err('Não encontrei um token ERC-20 nesse contrato nessa rede.'); });
    const t = { net: key, address: a, symbol: String(info.symbol).slice(0, 12), decimals: info.decimals };
    this.cfg.tokens.push(t);
    this._save();
    return t;
  }

  removeToken(key, address) {
    this.cfg.tokens = this.cfg.tokens.filter((t) => !(t.net === key && t.address.toLowerCase() === address.toLowerCase()));
    this._save();
  }

  async evmBalances(key) {
    const addr = this._need().evm.address;
    const n = EVM[key];
    return this._rpc(key, async (p) => {
      const toks = this.tokensOf(key);
      const [nat, ...tb] = await Promise.all([
        p.getBalance(addr),
        ...toks.map((t) => new ethers.Contract(t.address, ERC20, p).balanceOf(addr)),
      ]);
      const out = [{ sym: n.native, net: key, netName: n.name, raw: nat, decimals: n.decimals, token: null }];
      toks.forEach((t, i) => out.push({ sym: t.symbol, net: key, netName: n.name, raw: tb[i], decimals: t.decimals, token: t.address }));
      return out;
    });
  }

  async overview() {
    this._need();
    const prices = this.getPrices();
    const jobs = [this.btcScan().then((s) => [{ sym: 'BTC', net: 'bitcoin', netName: 'Bitcoin', raw: BigInt(s.sats), decimals: 8, token: null }]),
      ...Object.keys(EVM).map((k) => this.evmBalances(k))];
    const results = await Promise.allSettled(jobs);
    const pr = await prices;
    const nets = ['bitcoin', ...Object.keys(EVM)];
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
    return { assets, errors, evmAddress: this.keys.evm.address, btcAddress: this.btcReceiveAddress(), prices: pr };
  }

  async _evmFees(key, speed) {
    const n = EVM[key];
    const m = [100n, 120n, 150n][speed ?? 1];
    return this._rpc(key, async (p) => {
      if (!n.eip1559) {
        const gp = BigInt(await p.send('eth_gasPrice', []));
        const g = (gp * m) / 100n;
        return { req: { gasPrice: g, type: 0 }, likely: g, max: g };
      }
      const [blk, tipHex] = await Promise.all([p.getBlock('latest'), p.send('eth_maxPriorityFeePerGas', []).catch(() => '0x3b9aca00')]);
      const base = blk.baseFeePerGas || 0n;
      let tip = (BigInt(tipHex) * m) / 100n;
      if (key === 'polygon' && tip < 30_000_000_000n) tip = 30_000_000_000n;
      const maxFee = base * 2n + tip;
      return { req: { maxFeePerGas: maxFee, maxPriorityFeePerGas: tip, type: 2 }, likely: base + tip, max: maxFee };
    });
  }

  async prepareEvm({ net, token, to, amount, max, speed }) {
    const { evm } = this._need();
    const n = EVM[net];
    if (!n) throw err('Rede inválida.');
    let dest;
    const raw = String(to || '').trim();
    try { if (!/^0x[0-9a-fA-F]{40}$/.test(raw)) throw 0; dest = ethers.getAddress(raw); }
    catch { throw err('Endereço inválido. Ele deve começar com 0x e ter 42 caracteres.'); }
    if (dest.toLowerCase() === evm.address.toLowerCase()) throw err('Esse é o seu próprio endereço.');
    const tok = token ? this.tokensOf(net).find((t) => t.address.toLowerCase() === token.toLowerCase()) : null;
    if (token && !tok) throw err('Token desconhecido.');

    return this._rpc(net, async (p) => {
      const fees = await this._evmFees(net, speed);
      const nat = await p.getBalance(evm.address);
      let l1 = 0n;
      if (net === 'base') {
        const o = new ethers.Contract('0x420000000000000000000000000000000000000F', ['function getL1FeeUpperBound(uint256) view returns (uint256)'], p);
        l1 = await o.getL1FeeUpperBound(200).catch(() => 0n);
      }
      let value = 0n, data = '0x', txTo = dest, gas, amt;
      if (tok) {
        const c = new ethers.Contract(tok.address, ERC20, p);
        const bal = await c.balanceOf(evm.address);
        amt = max ? bal : ethers.parseUnits(String(amount).replace(',', '.'), tok.decimals);
        if (amt <= 0n) throw err('Informe uma quantidade.');
        if (amt > bal) throw err(`Saldo de ${tok.symbol} insuficiente.`);
        data = c.interface.encodeFunctionData('transfer', [dest, amt]);
        txTo = tok.address;
        gas = await p.estimateGas({ from: evm.address, to: txTo, data }).catch(() => { throw err('A rede recusou a simulação do envio. Confira o saldo e o endereço.'); });
        gas = (gas * 125n) / 100n;
      } else {
        gas = await p.estimateGas({ from: evm.address, to: dest, value: 1n }).catch(() => 21000n);
        if (gas > 21000n) gas = (gas * 120n) / 100n;
      }
      const maxCost = gas * fees.max + (l1 * 3n) / 2n;
      const likely = gas * fees.likely + l1;
      if (!tok) {
        amt = max ? nat - maxCost : ethers.parseUnits(String(amount).replace(',', '.'), 18);
        if (amt <= 0n) throw err(max ? `Saldo de ${n.native} não cobre a taxa.` : 'Informe uma quantidade.');
        value = amt;
      }
      if (nat < value + maxCost) throw err(tok
        ? `Você precisa de ~${fmtUnits(maxCost, 18)} ${n.native} na rede ${n.name} para pagar a taxa.`
        : `Saldo de ${n.native} insuficiente (valor + taxa).`);
      const nonce = await p.getTransactionCount(evm.address, 'pending');
      const req = { to: txTo, value, data, gasLimit: gas, nonce, chainId: n.chainId, ...fees.req };
      const id = crypto.randomUUID();
      this.prepared.set(id, { kind: 'evm', net, req, t: Date.now(), sym: tok ? tok.symbol : n.native, amount: fmtUnits(amt, tok ? tok.decimals : 18), to: dest });
      return { id, net, netName: n.name, sym: tok ? tok.symbol : n.native, to: dest,
        amount: fmtUnits(amt, tok ? tok.decimals : 18), fee: fmtUnits(likely, 18), feeMax: fmtUnits(maxCost, 18), feeSym: n.native };
    });
  }

  async prepare(o) { return o.net === 'bitcoin' ? this.prepareBtc(o) : this.prepareEvm(o); }

  async confirm(id) {
    const p = this.prepared.get(id);
    if (!p) throw err('Envio expirou. Revise de novo.');
    if (Date.now() - p.t > 5 * 60 * 1000) { this.prepared.delete(id); throw err('Envio expirou (taxas mudam). Revise de novo.'); }
    this.prepared.delete(id);
    if (p.kind === 'btc') {
      const hex = this._signBtc(p);
      const txid = await this._btc('/tx', { method: 'POST', body: hex });
      if (p.change > 0) this.cfg.btc.lastUsed[1] = Math.max(this.cfg.btc.lastUsed[1], p.changeIdx);
      this._save();
      this.btcCache = null;
      return { hash: String(txid).trim(), url: `${BTC.explorer}/tx/${String(txid).trim()}` };
    }
    const { evm } = this._need();
    const tx = await this._rpc(p.net, async (prov) => evm.connect(prov).sendTransaction(p.req));
    this.cfg.sent.unshift({ net: p.net, hash: tx.hash, sym: p.sym, amount: p.amount, to: p.to, time: Math.floor(Date.now() / 1000) });
    this.cfg.sent = this.cfg.sent.slice(0, 200);
    this._save();
    return { hash: tx.hash, url: `${EVM[p.net].explorer}/tx/${tx.hash}` };
  }

  async evmHistory(key) {
    const addr = this._need().evm.address.toLowerCase();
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
        const dir = (t.from?.hash || '').toLowerCase() === addr ? 'out' : 'in';
        push({ dir, sym: n.native, amount: fmtUnits(BigInt(t.value), 18), time: Date.parse(t.timestamp) / 1000 || 0,
          pending: !t.block_number && !t.block, failed: t.status === 'error', hash: t.hash });
      }
      for (const t of tt.items || []) {
        const tk = allowed.get((t.token?.address_hash || t.token?.address || '').toLowerCase());
        if (!tk) continue; // ignora tokens fora da lista (golpes de airdrop)
        const dir = (t.from?.hash || '').toLowerCase() === addr ? 'out' : 'in';
        push({ dir, sym: tk.symbol, amount: fmtUnits(BigInt(t.total?.value || 0), tk.decimals), time: Date.parse(t.timestamp) / 1000 || 0,
          pending: false, hash: t.transaction_hash || t.tx_hash });
      }
    } else if (this.cfg.prefs.etherscanKey) {
      const k = encodeURIComponent(this.cfg.prefs.etherscanKey);
      const base = `https://api.etherscan.io/v2/api?chainid=${n.chainId}&module=account&address=${addr}&sort=desc&page=1&offset=30&apikey=${k}`;
      const [tx, tt] = await Promise.all([getJSON(base + '&action=txlist').catch(() => ({})), getJSON(base + '&action=tokentx').catch(() => ({}))]);
      for (const t of Array.isArray(tx.result) ? tx.result : []) {
        if (t.value === '0') continue;
        push({ dir: t.from.toLowerCase() === addr ? 'out' : 'in', sym: n.native, amount: fmtUnits(BigInt(t.value), 18),
          time: +t.timeStamp, pending: false, failed: t.isError === '1', hash: t.hash });
      }
      for (const t of Array.isArray(tt.result) ? tt.result : []) {
        const tk = allowed.get(t.contractAddress.toLowerCase());
        if (!tk) continue;
        push({ dir: t.from.toLowerCase() === addr ? 'out' : 'in', sym: tk.symbol, amount: fmtUnits(BigInt(t.value), tk.decimals),
          time: +t.timeStamp, pending: false, hash: t.hash });
      }
    }
    // envios feitos por este app que a API ainda não mostrou
    const known = new Set(out.map((o) => o.hash));
    for (const s of this.cfg.sent.filter((s) => s.net === key && !known.has(s.hash))) {
      const rc = await this._rpc(key, (p) => p.getTransactionReceipt(s.hash)).catch(() => null);
      push({ dir: 'out', sym: s.sym, amount: s.amount, time: s.time, pending: !rc, failed: rc ? rc.status === 0 : false, hash: s.hash });
    }
    return out;
  }

  async history(net) {
    this._need();
    const nets = net && net !== 'all' ? [net] : ['bitcoin', ...Object.keys(EVM)];
    const r = await Promise.allSettled(nets.map((k) => (k === 'bitcoin' ? this.btcHistory() : this.evmHistory(k))));
    const items = r.flatMap((x) => (x.status === 'fulfilled' ? x.value : []));
    items.sort((a, b) => (b.pending - a.pending) || b.time - a.time);
    return { items: items.slice(0, 100), errors: nets.filter((_, i) => r[i].status !== 'fulfilled'), bscNoKey: !this.cfg.prefs.etherscanKey };
  }

  listTokens() { return this.cfg.tokens; }
}

module.exports = { Wallet, encryptSeed, decryptSeed, deriveKeys, btcAddressOf, EVM, BTC, sleep };
