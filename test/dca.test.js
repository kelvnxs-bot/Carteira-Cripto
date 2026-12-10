// Testes do robô DCA com uma Binance simulada (nada sai do computador)
const assert = require('assert');
const { Dca, floorTo } = require('../src/dca');
const { sign, Binance } = require('../src/binance');

let n = 0;
const t = async (name, fn) => { await fn(); n++; console.log('ok -', name); };
const ADDR = 'bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu';

function fakeBinance(o = {}) {
  const st = { brl: o.brl ?? 1000, btc: 0, price: o.price ?? 500000, ch: o.ch ?? 0, orders: [], withdrawals: [], fee: o.fee ?? 0.00001 };
  return {
    st,
    syncTime: async () => {},
    restrictions: async () => ({ enableReading: true, enableSpotAndMarginTrading: true, enableWithdrawals: true, ipRestrict: true }),
    price: async () => st.price,
    change24h: async () => st.ch,
    balance: async (a) => (a === 'BRL' ? st.brl : st.btc),
    rules: async () => ({ minNotional: 5 }),
    marketBuy: async (sym, q) => {
      if (st.brl < q) { const e = new Error('Saldo insuficiente na Binance.'); e.friendly = true; e.code = -2010; throw e; }
      const qty = q / st.price; st.brl -= q; st.btc += qty * 0.999; st.orders.push(q);
      return { orderId: st.orders.length, executedQty: String(qty), cummulativeQuoteQty: String(q), fills: [{ commission: String(qty * 0.001), commissionAsset: 'BTC' }] };
    },
    coinNetworks: async () => [{ network: 'BTC', withdrawEnable: true, withdrawFee: String(st.fee), withdrawMin: '0.0001', withdrawIntegerMultiple: '0.00000001' }],
    withdraw: async (w) => { st.withdrawals.push(w); st.btc -= w.amount; return { id: 'wd' + st.withdrawals.length }; },
    withdrawHistory: async () => st.withdrawals.map((w, i) => ({ id: 'wd' + (i + 1), status: 6, txId: 'tx' + i })),
  };
}

function make(o) {
  let saved = null, keys = { key: 'k'.repeat(64), secret: 's'.repeat(64) }, clock = o?.clock ?? Date.UTC(2026, 11, 10, 12);
  const fb = fakeBinance(o);
  const notes = [];
  const d = new Dca({ store: { load: () => saved, save: (x) => { saved = JSON.parse(JSON.stringify(x)); } },
    keystore: { get: () => keys, set: (k) => { keys = k; }, clear: () => { keys = null; } },
    client: () => fb, notify: (a, b) => notes.push(b), now: () => clock });
  return { d, fb, notes, tick: (ms) => { clock += ms; }, get saved() { return saved; } };
}

(async () => {
  await t('Assinatura HMAC igual ao exemplo oficial da Binance', () => {
    const secret = 'NhqPtmdSJYdKjVHjA7PZj4Mge3R5YNiP1e3UZjInClVN65XAbvqqM6A7H5fATj0j';
    const qs = 'symbol=LTCBTC&side=BUY&type=LIMIT&timeInForce=GTC&quantity=1&price=0.1&recvWindow=5000&timestamp=1499827319559';
    assert.strictEqual(sign(secret, qs), 'c8db56825ae71d6d79447849e617115f4a920fa2acdcab2b053c4b2838bd6b71');
  });

  await t('Pedido assinado leva chave no cabeçalho e assinatura no fim', async () => {
    let seen;
    const b = new Binance('KEY', 'SECRET', { fetch: async (url, opts) => { seen = { url, opts }; return { ok: true, json: async () => ({ ok: 1 }) }; } });
    await b.marketBuy('BTCBRL', 5);
    assert(seen.url.startsWith('https://api.binance.com/api/v3/order?symbol=BTCBRL&side=BUY&type=MARKET&quoteOrderQty=5.00'));
    assert(/&signature=[0-9a-f]{64}$/.test(seen.url));
    assert.strictEqual(seen.opts.headers['X-MBX-APIKEY'], 'KEY');
  });

  await t('Erro da Binance vira mensagem em português', async () => {
    const b = new Binance('K', 'S', { fetch: async () => ({ ok: false, status: 401, json: async () => ({ code: -2015, msg: 'Invalid API-key' }) }) });
    await assert.rejects(() => b.account(), /IP não liberado/);
  });

  await t('Arredonda o saque para o múltiplo aceito', () => {
    assert.strictEqual(floorTo(0.123456789, '0.00000001'), 0.12345678);
    assert.strictEqual(floorTo(1.239, '0.01'), 1.23);
  });

  await t('Não aceita sacar para endereço fora da carteira', async () => {
    const { d } = make();
    await assert.rejects(() => d.setConfig({ destAddress: 'bc1qoutro', destNet: 'bitcoin' }, [ADDR]), /não é da sua carteira/);
  });

  await t('Compra R$ 5 a cada hora e não compra em dobro se o computador dormir', async () => {
    const { d, fb, tick } = make();
    await d.setConfig({ amount: 5, every: 60, destAddress: ADDR, destNet: 'bitcoin', withdrawAt: 0 }, [ADDR]);
    d.cfg.enabled = true;
    await d.tick(); assert.deepStrictEqual(fb.st.orders, [5]);
    tick(30 * 60000); await d.tick(); assert.strictEqual(fb.st.orders.length, 1, 'ainda não deu 1 h');
    tick(31 * 60000); await d.tick(); assert.strictEqual(fb.st.orders.length, 2);
    tick(5 * 3600000); await d.tick(); assert.strictEqual(fb.st.orders.length, 3, 'dormiu 5 h: compra só uma vez');
    assert(d.nextRun > Date.UTC(2026, 11, 10, 12) + 6 * 3600000);
    const s = d.status();
    assert.strictEqual(s.totals.invested, 15);
    assert(Math.abs(s.totals.avg - 500000 / 0.999) < 1, 'preço médio desconta a taxa da Binance');
  });

  await t('Compra em dobro na queda e respeita o limite do mês', async () => {
    const { d, fb, tick } = make({ ch: -6 });
    await d.setConfig({ amount: 5, every: 60, destAddress: ADDR, destNet: 'bitcoin', withdrawAt: 0, dipPct: 5, dipMult: 2, monthlyCap: 15 }, [ADDR]);
    d.cfg.enabled = true;
    await d.tick(); assert.deepStrictEqual(fb.st.orders, [10]);
    tick(3600000); await d.tick(); assert.deepStrictEqual(fb.st.orders, [10, 5], 'dobro estouraria o limite: compra o normal');
    tick(3600000); await d.tick(); assert.deepStrictEqual(fb.st.orders, [10, 5], 'limite do mês atingido');
    assert.strictEqual(d.status().recent[0].msg, 'Limite do mês atingido');
  });

  await t('Pausa acima do preço teto', async () => {
    const { d, fb } = make({ price: 600000 });
    await d.setConfig({ amount: 5, every: 60, destAddress: ADDR, destNet: 'bitcoin', maxPrice: 550000 }, [ADDR]);
    d.cfg.enabled = true;
    await d.tick();
    assert.strictEqual(fb.st.orders.length, 0);
  });

  await t('Sem saldo em reais: avisa uma vez e não insiste no aviso', async () => {
    const { d, fb, notes, tick } = make({ brl: 3 });
    await d.setConfig({ amount: 5, every: 60, destAddress: ADDR, destNet: 'bitcoin' }, [ADDR]);
    d.cfg.enabled = true;
    await d.tick(); tick(3600000); await d.tick();
    assert.strictEqual(fb.st.orders.length, 0);
    assert.strictEqual(notes.filter((x) => /insuficiente/.test(x)).length, 1);
  });

  await t('Saca automaticamente ao juntar R$ 300, só para o endereço da carteira', async () => {
    const { d, fb, tick } = make({ fee: 0.000002 });
    await d.setConfig({ amount: 100, every: 60, destAddress: ADDR, destNet: 'bitcoin', withdrawAt: 290 }, [ADDR]); // 3 × R$ 100 menos 0,1% de taxa = R$ 299,70
    d.cfg.enabled = true;
    await d.tick(); tick(3600000); await d.tick();
    assert.strictEqual(fb.st.withdrawals.length, 0, 'R$ 200 ainda não chega em R$ 290');
    tick(3600000); await d.tick();
    assert.strictEqual(fb.st.withdrawals.length, 1);
    const w = fb.st.withdrawals[0];
    assert.strictEqual(w.address, ADDR);
    assert.strictEqual(w.network, 'BTC');
    assert(w.amount > 0.00059 && w.amount < 0.0006);
    await d.refreshWithdrawals();
    assert.strictEqual(d.log.find((x) => x.type === 'withdraw').status, 'done');
  });

  await t('Espera juntar mais quando a taxa de saque passa de 3%', async () => {
    const { d, fb } = make({ fee: 0.0002 });
    await d.setConfig({ amount: 300, every: 60, destAddress: ADDR, destNet: 'bitcoin', withdrawAt: 250 }, [ADDR]);
    d.cfg.enabled = true;
    await d.tick();
    assert.strictEqual(fb.st.withdrawals.length, 0);
    assert(/Taxa de saque alta/.test(d.status().recent[0].msg));
  });

  await t('Valor abaixo do mínimo da Binance é recusado na configuração', async () => {
    const { d } = make();
    await d.markets();
    await assert.rejects(() => d.setConfig({ amount: 2, destAddress: ADDR, destNet: 'bitcoin' }, [ADDR]), /no mínimo R\$ 5,00/);
  });

  console.log(`\n${n} testes do DCA passaram`);
})().catch((e) => { console.error('FALHOU:', e); process.exit(1); });
