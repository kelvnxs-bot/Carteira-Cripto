// Cliente mínimo da API da Binance (spot + saques). Só o que o robô DCA usa.
const crypto = require('crypto');

const BASE = 'https://api.binance.com';

const ERRORS = {
  '-2015': 'Chave inválida, IP não liberado ou permissão faltando na Binance.',
  '-2014': 'Chave da API em formato inválido.',
  '-1022': 'Assinatura inválida: confira a chave secreta (Secret Key).',
  '-2010': 'Saldo insuficiente na Binance.',
  '-1013': 'Valor abaixo do mínimo da Binance para esse par.',
  '-1021': 'Relógio do computador fora de sincronia com a Binance.',
};

const sign = (secret, qs) => crypto.createHmac('sha256', secret).update(qs).digest('hex');

class Binance {
  constructor(key, secret, opts = {}) {
    this.key = key;
    this.secret = secret;
    this.offset = 0;
    this.fetch = opts.fetch || fetch;
  }

  async _req(method, path, params = {}, signed = false) {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null) qs.set(k, String(v));
    if (signed) {
      qs.set('recvWindow', '10000');
      qs.set('timestamp', String(Date.now() + this.offset));
      qs.set('signature', sign(this.secret, qs.toString()));
    }
    const url = BASE + path + (qs.toString() ? '?' + qs.toString() : '');
    const r = await this.fetch(url, { method, headers: this.key ? { 'X-MBX-APIKEY': this.key } : {}, signal: AbortSignal.timeout(15000) });
    const body = await r.json().catch(() => ({}));
    if (!r.ok || (body && typeof body.code === 'number' && body.code < 0)) {
      const msg = ERRORS[String(body.code)] || body.msg || `Binance respondeu ${r.status}`;
      const e = new Error(msg); e.friendly = true; e.code = body.code; e.raw = body.msg;
      throw e;
    }
    return body;
  }

  async syncTime() {
    const t = await this._req('GET', '/api/v3/time');
    this.offset = t.serverTime - Date.now();
  }

  restrictions() { return this._req('GET', '/sapi/v1/account/apiRestrictions', {}, true); }
  account() { return this._req('GET', '/api/v3/account', { omitZeroBalances: 'true' }, true); }
  async balance(asset) {
    const a = await this.account();
    const b = (a.balances || []).find((x) => x.asset === asset);
    return b ? Number(b.free) : 0;
  }
  async price(symbol) { return Number((await this._req('GET', '/api/v3/ticker/price', { symbol })).price); }
  async change24h(symbol) { return Number((await this._req('GET', '/api/v3/ticker/24hr', { symbol })).priceChangePercent); }

  async rules(symbol) {
    const info = await this._req('GET', '/api/v3/exchangeInfo', { symbol });
    const s = info.symbols && info.symbols[0];
    if (!s || s.status !== 'TRADING') { const e = new Error(`Par ${symbol} indisponível na Binance.`); e.friendly = true; throw e; }
    const f = (t) => s.filters.find((x) => x.filterType === t) || {};
    const minNotional = Number(f('NOTIONAL').minNotional || f('MIN_NOTIONAL').minNotional || 0);
    return { minNotional, quotePrecision: s.quoteAssetPrecision ?? 2 };
  }

  // Compra a mercado gastando um valor exato em reais
  marketBuy(symbol, quoteQty) {
    return this._req('POST', '/api/v3/order', { symbol, side: 'BUY', type: 'MARKET', quoteOrderQty: Number(quoteQty).toFixed(2), newOrderRespType: 'FULL' }, true);
  }

  async coinNetworks(coin) {
    const all = await this._req('GET', '/sapi/v1/capital/config/getall', {}, true);
    const c = all.find((x) => x.coin === coin);
    return c ? c.networkList : [];
  }

  withdraw({ coin, network, address, amount, id }) {
    return this._req('POST', '/sapi/v1/capital/withdraw/apply', { coin, network, address, amount, withdrawOrderId: id, walletType: 0 }, true);
  }

  withdrawHistory(coin) { return this._req('GET', '/sapi/v1/capital/withdraw/history', { coin, limit: 20 }, true); }
}

module.exports = { Binance, sign };
