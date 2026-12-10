// Robô DCA: compra um valor fixo em reais na Binance de tempos em tempos e saca o acumulado
// para um endereço da própria carteira. Não usa as frases de recuperação.

// Moeda -> par na Binance e redes de saque (rede da carteira -> código da rede na Binance)
const ASSETS = {
  BTC: { symbol: 'BTCBRL', nets: { bitcoin: 'BTC' } },
  ETH: { symbol: 'ETHBRL', nets: { arbitrum: 'ARBITRUM', base: 'BASE', ethereum: 'ETH' } },
  BNB: { symbol: 'BNBBRL', nets: { bsc: 'BSC' } },
  USDT: { symbol: 'USDTBRL', nets: { bsc: 'BSC', arbitrum: 'ARBITRUM', polygon: 'MATIC', ethereum: 'ETH' } },
  SOL: { symbol: 'SOLBRL', nets: { solana: 'SOL' } },
};
const EVERY = [15, 60, 240, 1440];
const TX_URL = { bitcoin: 'https://mempool.space/tx/', bsc: 'https://bscscan.com/tx/', ethereum: 'https://etherscan.io/tx/', arbitrum: 'https://arbiscan.io/tx/',
  base: 'https://basescan.org/tx/', polygon: 'https://polygonscan.com/tx/', solana: 'https://solscan.io/tx/' };
const DEFAULTS = { enabled: false, asset: 'BTC', amount: 5, every: 60, destAcct: null, destNet: 'bitcoin', destAddress: null,
  withdrawAt: 300, dipPct: 5, dipMult: 2, maxPrice: 0, monthlyCap: 0, launchAtLogin: false, notifyBuys: false };

const friendly = (msg) => Object.assign(new Error(msg), { friendly: true });
const floorTo = (x, step) => {
  const s = Number(step) > 0 ? Number(step) : 1e-8;
  const dec = (String(step).split('.')[1] || '').replace(/0+$/, '').length || 8;
  return Number((Math.floor(x / s + 1e-9) * s).toFixed(dec));
};

class Dca {
  constructor({ store, keystore, client, notify = () => {}, now = () => Date.now() }) {
    this.store = store;          // { load(): obj|null, save(obj) }
    this.keystore = keystore;    // { get(): {key,secret}|null, set({key,secret}), clear() }
    this.makeClient = client;    // ({key,secret}) => Binance
    this.notify = notify;
    this.now = now;
    const s = store.load() || {};
    this.cfg = { ...DEFAULTS, ...(s.cfg || {}) };
    this.allowed = s.allowed || [];   // endereços da carteira autorizados para saque
    this.log = s.log || [];
    this.nextRun = s.nextRun || 0;
    this.lastError = s.lastError || null;
    this.cache = s.cache || {};       // último saldo/preço conhecido (para o painel)
    this.busy = false;
    this.timer = null;
    this.step = null; // etapa atual, para mostrar ao vivo
  }

  _step(name) { this.step = name ? { name, t: this.now() } : null; if (this.onStep) this.onStep(this.step); }

  _save() {
    this.log = this.log.slice(-3000);
    this.store.save({ cfg: this.cfg, allowed: this.allowed, log: this.log, nextRun: this.nextRun, lastError: this.lastError, cache: this.cache });
  }

  _client() {
    const k = this.keystore.get();
    if (!k) throw friendly('Adicione a chave da API da Binance primeiro.');
    return this.makeClient(k);
  }

  hasKeys() { return !!this.keystore.get(); }

  // ---------- chave da API ----------
  async saveKeys(key, secret) {
    key = String(key || '').trim(); secret = String(secret || '').trim();
    if (key.length < 20 || secret.length < 20) throw friendly('Cole a API Key e a Secret Key completas.');
    const c = this.makeClient({ key, secret });
    await c.syncTime().catch(() => {});
    const r = await c.restrictions();
    const check = {
      reading: !!r.enableReading,
      spot: !!r.enableSpotAndMarginTrading,
      withdrawals: !!r.enableWithdrawals,
      ipRestrict: !!r.ipRestrict,
      futures: !!r.enableFutures || !!r.enableMargin || !!r.enableInternalTransfer || !!r.permitsUniversalTransfer,
    };
    if (!check.spot) throw Object.assign(friendly('Ative a permissão "Spot & Margin Trading" na chave.'), { check });
    this.keystore.set({ key, secret });
    this.cache.check = check;
    this._save();
    return check;
  }

  clearKeys() { this.keystore.clear(); this.stop(); this.cfg.enabled = false; this._save(); }

  // ---------- configuração ----------
  async markets() {
    const c = this._client();
    const out = {};
    for (const [coin, a] of Object.entries(ASSETS)) {
      try {
        const [rules, nets] = await Promise.all([c.rules(a.symbol), c.coinNetworks(coin)]);
        out[coin] = { symbol: a.symbol, minNotional: rules.minNotional,
          nets: Object.entries(a.nets).map(([net, code]) => {
            const n = nets.find((x) => x.network === code) || {};
            return { net, code, enabled: !!n.withdrawEnable, fee: Number(n.withdrawFee || 0), min: Number(n.withdrawMin || 0) };
          }).filter((n) => n.enabled) };
      } catch (e) { out[coin] = { error: e.message }; }
    }
    this.cache.markets = out;
    this._save();
    return out;
  }

  // allowed: endereços que a carteira gerou (só esses podem receber saques)
  async setConfig(cfg, allowed) {
    const next = { ...this.cfg, ...cfg };
    if (!ASSETS[next.asset]) throw friendly('Moeda não suportada.');
    if (!EVERY.includes(Number(next.every))) throw friendly('Frequência inválida.');
    next.every = Number(next.every);
    next.amount = Number(next.amount);
    if (!(next.amount > 0)) throw friendly('Informe o valor por compra.');
    if (!ASSETS[next.asset].nets[next.destNet]) throw friendly('Essa moeda não pode ser sacada para essa rede.');
    if (allowed) this.allowed = allowed.map((x) => x.toLowerCase());
    if (next.destAddress && !this.allowed.includes(next.destAddress.toLowerCase())) throw friendly('O endereço de destino não é da sua carteira.');
    const m = this.cache.markets?.[next.asset];
    if (m?.minNotional && next.amount < m.minNotional) throw friendly(`A Binance exige no mínimo R$ ${m.minNotional.toFixed(2).replace('.', ',')} por compra de ${next.asset}.`);
    for (const k of ['withdrawAt', 'dipPct', 'dipMult', 'maxPrice', 'monthlyCap']) next[k] = Math.max(0, Number(next[k]) || 0);
    if (next.dipMult && next.dipMult < 1) next.dipMult = 1;
    const changedPlan = next.every !== this.cfg.every || next.asset !== this.cfg.asset;
    this.cfg = next;
    if (changedPlan || !this.nextRun) this.nextRun = this.now();
    this._save();
    return this.status();
  }

  setEnabled(on) {
    if (on) {
      this._client();
      if (!this.cfg.destAddress) throw friendly('Escolha para qual carteira o robô vai sacar.');
      if (!this.nextRun || this.nextRun < this.now()) this.nextRun = this.now();
    }
    this.cfg.enabled = !!on;
    this._save();
    if (on) this.start(); else this.stop();
    return this.status();
  }

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => this.tick().catch(() => {}), 20000);
    this.tick().catch(() => {});
  }

  stop() { if (this.timer) clearInterval(this.timer); this.timer = null; }

  async tick() {
    if (!this.cfg.enabled || this.busy) return;
    if (this.now() < this.nextRun) {
      const pend = this.log.some((x) => x.type === 'withdraw' && x.status === 'pending');
      if (this.now() - (this.cache.wdCheck || 0) > (pend ? 2 : 10) * 60000) await this.refreshWithdrawals().catch(() => {});
      return;
    }
    await this.runOnce();
  }

  monthSpent(t = this.now()) {
    const d = new Date(t);
    const start = new Date(d.getFullYear(), d.getMonth(), 1).getTime();
    return this.log.filter((x) => x.type === 'buy' && x.t >= start).reduce((s, x) => s + x.quote, 0);
  }

  _schedule() {
    const step = this.cfg.every * 60000;
    // mantém o horário certinho; se o computador dormiu, não compra em dobro: pula para a próxima
    let n = (this.nextRun || this.now()) + step;
    if (n <= this.now()) n = this.now() + step;
    this.nextRun = n;
  }

  _err(msg, notifyKey) {
    this.lastError = { t: this.now(), msg };
    this.log.push({ t: this.now(), type: 'error', msg });
    if (notifyKey && this.cache.lastNotify?.[notifyKey] && this.now() - this.cache.lastNotify[notifyKey] < 6 * 3600000) return;
    (this.cache.lastNotify ||= {})[notifyKey || msg] = this.now();
    this.notify('Robô DCA', msg);
  }

  async runOnce() {
    this.busy = true;
    const cfg = this.cfg;
    const a = ASSETS[cfg.asset];
    try {
      const c = this._client();
      await c.syncTime().catch(() => {});
      this._step('price');
      const price = await c.price(a.symbol);
      this.cache.price = price;
      if (cfg.maxPrice > 0 && price > cfg.maxPrice) {
        this.log.push({ t: this.now(), type: 'skip', msg: `Preço acima do teto (R$ ${Math.round(price).toLocaleString('pt-BR')})` });
        return;
      }
      let amount = cfg.amount, dip = false;
      if (cfg.dipPct > 0 && cfg.dipMult > 1) {
        const ch = await c.change24h(a.symbol).catch(() => 0);
        if (ch <= -cfg.dipPct) { amount = Math.round(cfg.amount * cfg.dipMult * 100) / 100; dip = true; }
      }
      if (cfg.monthlyCap > 0 && this.monthSpent() + amount > cfg.monthlyCap + 1e-9) {
        if (dip && this.monthSpent() + cfg.amount <= cfg.monthlyCap) { amount = cfg.amount; dip = false; }
        else { this.log.push({ t: this.now(), type: 'skip', msg: 'Limite do mês atingido' }); return; }
      }
      this._step('balance');
      const brl = await c.balance('BRL');
      this.cache.brl = brl;
      if (brl < amount) { this._err(`Saldo em reais insuficiente na Binance (R$ ${brl.toFixed(2).replace('.', ',')}). Deposite via PIX.`, 'nobrl'); return; }
      this._step('buy');
      const o = await c.marketBuy(a.symbol, amount);
      const qty = Number(o.executedQty || 0);
      const fee = (o.fills || []).filter((f) => f.commissionAsset === cfg.asset).reduce((s, f) => s + Number(f.commission), 0);
      const quote = Number(o.cummulativeQuoteQty || amount);
      this.cache.brl = brl - quote;
      this.log.push({ t: this.now(), type: 'buy', asset: cfg.asset, quote, qty: qty - fee, price: qty ? quote / qty : price, dip, orderId: o.orderId });
      this.lastError = null;
      if (cfg.notifyBuys) this.notify('Robô DCA', `Comprado: R$ ${quote.toFixed(2).replace('.', ',')} em ${cfg.asset}${dip ? ' (compra em dobro na queda)' : ''}.`);
      await this.maybeWithdraw(false, price);
    } catch (e) {
      this._err(e.friendly ? e.message : `Falha na compra: ${String(e.message).slice(0, 120)}`, e.code ? 'api' + e.code : 'buy');
    } finally {
      this._schedule();
      this.busy = false;
      this._step(null);
      this._save();
    }
  }

  async maybeWithdraw(force, price) {
    const cfg = this.cfg;
    const a = ASSETS[cfg.asset];
    const code = a.nets[cfg.destNet];
    if (!cfg.destAddress || !this.allowed.includes(cfg.destAddress.toLowerCase())) throw friendly('Endereço de saque não é da sua carteira.');
    const c = this._client();
    price = price || await c.price(a.symbol);
    const bal = await c.balance(cfg.asset);
    this.cache.assetBal = bal;
    const value = bal * price;
    if (!force && !(cfg.withdrawAt > 0 && value >= cfg.withdrawAt)) return null;
    const n = (await c.coinNetworks(cfg.asset)).find((x) => x.network === code);
    if (!n || !n.withdrawEnable) throw friendly(`A Binance está com saques de ${cfg.asset} na rede ${code} pausados agora.`);
    const fee = Number(n.withdrawFee || 0), min = Number(n.withdrawMin || 0);
    const amount = floorTo(bal, n.withdrawIntegerMultiple || '0.00000001');
    if (amount < min || amount <= fee) {
      if (force) throw friendly(`Ainda não dá para sacar: mínimo da Binance é ${min} ${cfg.asset}.`);
      return null;
    }
    if (!force && fee * price > value * 0.03) {
      this.log.push({ t: this.now(), type: 'skip', msg: `Taxa de saque alta (R$ ${(fee * price).toFixed(2).replace('.', ',')}); esperando juntar mais` });
      return null;
    }
    const id = `carteira-${this.now()}`;
    this._step('withdraw');
    const r = await c.withdraw({ coin: cfg.asset, network: code, address: cfg.destAddress, amount, id });
    const w = { t: this.now(), type: 'withdraw', asset: cfg.asset, qty: amount, fee, net: cfg.destNet, address: cfg.destAddress, id: r.id, status: 'pending' };
    this.log.push(w);
    this.cache.assetBal = Math.max(0, bal - amount);
    this.notify('Robô DCA', `Saque de ${amount} ${cfg.asset} a caminho da sua carteira.`);
    this._save();
    return w;
  }

  async withdrawNow() {
    this.busy = true;
    try { const w = await this.maybeWithdraw(true); return w; }
    finally { this.busy = false; this._step(null); this._save(); }
  }

  async refreshWithdrawals() {
    const pend = this.log.filter((x) => x.type === 'withdraw' && x.status === 'pending');
    this.cache.wdCheck = this.now();
    if (!pend.length || !this.hasKeys()) return;
    const hist = await this._client().withdrawHistory(this.cfg.asset);
    for (const w of pend) {
      const h = hist.find((x) => x.id === w.id);
      if (!h) continue;
      if (h.status === 6) { w.status = 'done'; w.txId = h.txId; if (h.txId && TX_URL[w.net]) w.url = TX_URL[w.net] + h.txId; }
      else if (h.status === 4 || h.status === 2) w.status = 'pending';
      else if ([1, 3, 5].includes(h.status)) { w.status = 'failed'; this._err(`A Binance recusou o saque de ${w.qty} ${w.asset}.`, 'wdfail'); }
    }
    this._save();
  }

  async balances() {
    const c = this._client();
    const a = ASSETS[this.cfg.asset];
    const [brl, bal, price] = await Promise.all([c.balance('BRL'), c.balance(this.cfg.asset), c.price(a.symbol)]);
    Object.assign(this.cache, { brl, assetBal: bal, price });
    this._save();
    return { brl, assetBal: bal, price };
  }

  status() {
    const buys = this.log.filter((x) => x.type === 'buy' && x.asset === this.cfg.asset);
    const invested = buys.reduce((s, x) => s + x.quote, 0);
    const qty = buys.reduce((s, x) => s + x.qty, 0);
    const wds = this.log.filter((x) => x.type === 'withdraw' && x.asset === this.cfg.asset && x.status !== 'failed');
    const withdrawn = wds.reduce((s, x) => s + x.qty - (x.fee || 0), 0);
    const perBuy = this.cfg.amount;
    const brl = this.cache.brl;
    return {
      cfg: this.cfg, hasKeys: this.hasKeys(), check: this.cache.check || null, markets: this.cache.markets || null,
      running: this.cfg.enabled && !!this.timer, nextRun: this.nextRun, lastError: this.lastError, step: this.step, busy: this.busy,
      totals: { invested, qty, avg: qty ? invested / qty : 0, buys: buys.length, withdrawn, withdrawals: wds.length,
        monthSpent: this.monthSpent(), price: this.cache.price || 0, brl: brl ?? null, assetBal: this.cache.assetBal ?? null,
        brlLastsHours: brl != null && perBuy ? Math.floor(brl / perBuy) * this.cfg.every / 60 : null },
      recent: this.log.slice(-40).reverse(),
    };
  }
}

module.exports = { Dca, ASSETS, EVERY, DEFAULTS, floorTo };
