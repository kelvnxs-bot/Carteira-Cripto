// Testes offline: derivação de endereços (vetores oficiais), cofre, checksums e assinatura.
const assert = require('assert');
const os = require('os');
const fs = require('fs');
const path = require('path');
const { ethers } = require('ethers');
const bitcoin = require('bitcoinjs-lib');
const { Wallet, encryptSeed, decryptSeed, deriveKeys, btcAddressOf, EVM } = require('../src/wallet');

const ABANDON = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
let n = 0;
const t = async (name, fn) => { await fn(); n++; console.log('ok -', name); };

(async () => {
  await t('BIP84: endereço Bitcoin de recebimento e troco (vetor oficial)', () => {
    const { btcAcct } = deriveKeys(ABANDON);
    assert.strictEqual(btcAddressOf(btcAcct, 0, 0), 'bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu');
    assert.strictEqual(btcAddressOf(btcAcct, 0, 1), 'bc1qnjg0jd8228aq7egyzacy8cys3knf9xvrerkf9g');
    assert.strictEqual(btcAddressOf(btcAcct, 1, 0), 'bc1q8c6fshw2dlwun7ekn9qwf37cu2rn755upcp6el');
  });

  await t('BIP44: endereço EVM igual ao da MetaMask', () => {
    const { evm } = deriveKeys(ABANDON);
    assert.strictEqual(evm.address, '0x9858EfFD232B4033E47d90003D41EC34EcaEda94');
  });

  await t('Contratos de tokens com checksum EIP-55 válido', () => {
    for (const net of Object.values(EVM)) for (const tk of net.tokens) assert.strictEqual(ethers.getAddress(tk.address), tk.address, `${net.name} ${tk.symbol}`);
  });

  await t('Cofre: criptografa, abre com a senha certa e recusa a errada', () => {
    const v = encryptSeed(ABANDON, 'senha-forte-123');
    assert(!JSON.stringify(v).includes('abandon'));
    assert.strictEqual(decryptSeed(v, 'senha-forte-123'), ABANDON);
    assert.throws(() => decryptSeed(v, 'errada123'), /Senha incorreta/);
  });

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cart-'));
  const w = new Wallet(dir);

  await t('Criar, bloquear e desbloquear carteira', () => {
    const p = w.newMnemonic();
    assert.strictEqual(p.split(' ').length, 12);
    assert(w.validMnemonic(p));
    assert(!w.validMnemonic(ABANDON.replace('about', 'abandon')));
    assert.throws(() => w.create('curta', { kind: 'seed', phrase: p }), /8 caracteres/);
    w.create('senha-forte-123', { kind: 'seed', phrase: '  Abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon ABOUT ', imported: true });
    assert.strictEqual(w.status().evmAddress, '0x9858EfFD232B4033E47d90003D41EC34EcaEda94');
    w.lock();
    assert.strictEqual(w.status().unlocked, false);
    assert.throws(() => w.unlock('errada123'), /Senha incorreta/);
    w.unlock('senha-forte-123');
    assert(w.status().unlocked);
    const raw = fs.readFileSync(path.join(dir, 'vault.json'), 'utf8') + fs.readFileSync(path.join(dir, 'config.json'), 'utf8');
    assert(!raw.includes('abandon'), 'seed não pode aparecer em texto puro');
  });

  await t('Assinatura Bitcoin (PSBT SegWit) válida e com valores corretos', () => {
    const to = 'bc1qnjg0jd8228aq7egyzacy8cys3knf9xvrerkf9g';
    const p = { acct: 'main', outScript: bitcoin.address.toOutputScript(to), amt: 50000, change: 40000, fee: 10000,
      changeAddr: btcAddressOf(w._ctx().btcAcct, 1, 0),
      sel: [{ txid: 'aa'.repeat(32), vout: 0, value: 100000, chain: 0, index: 0 }] };
    const hex = w._signBtc(p);
    const tx = bitcoin.Transaction.fromHex(hex);
    assert.strictEqual(tx.ins.length, 1);
    assert.strictEqual(tx.outs[0].value, 50000);
    assert.strictEqual(tx.outs[1].value, 40000);
    assert.strictEqual(tx.ins[0].witness.length, 2);
  });

  await t('Endereço Taproot (bc1p) aceito como destino', () => {
    bitcoin.address.toOutputScript('bc1p5d7rjq7g6rdk2yhzks9smlaqtedr4dekq08ge8ztwac72sfr9rusxg3297');
  });

  await t('Assinatura EVM recupera o endereço certo', async () => {
    const req = { to: '0x0000000000000000000000000000000000000001', value: 1n, gasLimit: 21000n, nonce: 0, chainId: 56, gasPrice: 1000000000n, type: 0 };
    const signed = await w._ctx().evm.signTransaction(req);
    assert.strictEqual(ethers.Transaction.from(signed).from, w._ctx().evm.address);
  });

  await t('Validação de endereço EVM recusa endereço com checksum errado', async () => {
    await assert.rejects(() => w.prepareEvm({ net: 'bsc', to: '0x9858EfFD232B4033E47d90003D41EC34EcaEda95'.replace('E', 'e'), amount: '1' }), /inválido/);
    await assert.rejects(() => w.prepareEvm({ net: 'bsc', to: '0x123', amount: '1' }), /inválido/);
  });


  const ZPUB = 'zpub6rFR7y4Q2AijBEqTUquhVz398htDFrtymD9xYYfG1m4wAcvPhXNfE3EfH1r1ADqtfSdVCToUG868RvUUkgDKf31mGDtKsAYz2oz2AGutZYs';
  await t('zpub (vetor BIP84) gera os mesmos endereços da seed', () => {
    const { parseZpub } = require('../src/wallet');
    const node = parseZpub(ZPUB);
    assert.strictEqual(btcAddressOf(node, 0, 0), 'bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu');
    assert.throws(() => parseZpub('xpub6BosfCnifzxcFwrSzQiqu2DBVTshkCXacvNsWGYJVVhhawA7d4R5WSWGFNbi8Aw6ZRc1brxMyWMzG3DSSSSoekkudhUd9yLb6qx39T9nMdj'), /zpub/);
  });

  await t('Migra cofre da versão 1.0 (uma frase) sem perder nada', () => {
    const d2 = fs.mkdtempSync(path.join(os.tmpdir(), 'cart-'));
    fs.writeFileSync(path.join(d2, 'vault.json'), JSON.stringify(encryptSeed(ABANDON, 'senha-forte-123')));
    fs.writeFileSync(path.join(d2, 'config.json'), JSON.stringify({ evmAddress: '0x9858EfFD232B4033E47d90003D41EC34EcaEda94', btc: { lastUsed: [4, 2], fullScan: false }, sent: [], tokens: [] }));
    const w2 = new Wallet(d2);
    const st = w2.unlock('senha-forte-123');
    assert.strictEqual(st.accounts.length, 1);
    assert.strictEqual(st.accounts[0].name, 'Carteira principal');
    assert.strictEqual(st.evmAddress, '0x9858EfFD232B4033E47d90003D41EC34EcaEda94');
    assert.deepStrictEqual(w2.cfg.btcState.main.lastUsed, [4, 2]);
    assert.strictEqual(JSON.parse(fs.readFileSync(path.join(d2, 'vault.json'))).v, 2);
    w2.lock(); w2.unlock('senha-forte-123');
    assert.strictEqual(w2.revealSeed('senha-forte-123'), ABANDON);
    fs.rmSync(d2, { recursive: true, force: true });
  });

  await t('Várias carteiras: adicionar, trocar, só visualizar, remover', () => {
    const LEGAL = 'legal winner thank year wave sausage worth useful legal winner thank yellow';
    let st = w.addSeedAccount(LEGAL, 'Reserva', true);
    assert.strictEqual(st.accounts.length, 2);
    assert.notStrictEqual(st.evmAddress, '0x9858EfFD232B4033E47d90003D41EC34EcaEda94');
    assert.throws(() => w.addSeedAccount(LEGAL, 'De novo'), /já foi adicionada/);
    st = w.addWatchAccount({ name: 'OneKey (ver)', evm: '0x9858effd232b4033e47d90003d41ec34ecaeda94', btc: ZPUB });
    assert.strictEqual(st.canSign, false);
    assert.strictEqual(w.btcReceiveAddress(), 'bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu');
    assert.throws(() => w._signer(), /só de visualização/);
    assert.throws(() => w.addWatchAccount({ evm: '0x123' }), /inválido/);
    st = w.addWatchAccount({ name: 'Só BTC', btc: 'bc1qnjg0jd8228aq7egyzacy8cys3knf9xvrerkf9g' });
    assert.strictEqual(st.evmAddress, null);
    w.lock(); w.unlock('senha-forte-123');
    assert.strictEqual(w.status().accounts.length, 4);
    assert.strictEqual(w.revealSeed('senha-forte-123', st.accounts[1].id), LEGAL);
    assert.throws(() => w.removeAccount(st.accounts[1].id, 'errada123'), /Senha incorreta/);
    w.removeAccount(st.accounts[1].id, 'senha-forte-123');
    w.lock(); w.unlock('senha-forte-123');
    assert.strictEqual(w.status().accounts.length, 3);
    assert.throws(() => w.revealSeed('senha-forte-123', st.accounts[1].id), /visualização/);
    w.setActive('main');
    assert.strictEqual(w.status().canSign, true);
    const raw = fs.readFileSync(path.join(dir, 'vault.json'), 'utf8') + fs.readFileSync(path.join(dir, 'config.json'), 'utf8');
    assert(!/abandon|legal winner/.test(raw), 'frases não podem aparecer em texto puro');
  });

  // ---------- trocas com rede simulada ----------
  const { DEX } = require('../src/networks');
  const addr0 = 'bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu';
  const ME = '0x9858EfFD232B4033E47d90003D41EC34EcaEda94';
  const USDT_BSC = '0x55d398326f99059fF775485246999027B3197955';
  let broadcast = null, lastQuote = '', nearBody = null;
  w._btc = async (p, o) => {
    if (o?.method === 'POST') { broadcast = o.body; return 'ff'.repeat(32); }
    if (p === '/v1/fees/recommended') return { hourFee: 2, halfHourFee: 4, fastestFee: 8 };
    if (p.endsWith('/utxo')) return p.includes(addr0) ? [{ txid: 'aa'.repeat(32), vout: 0, value: 200000 }] : [];
    const used = p.includes(addr0);
    return { chain_stats: { tx_count: used ? 1 : 0, funded_txo_sum: used ? 200000 : 0, spent_txo_sum: 0 }, mempool_stats: { tx_count: 0, funded_txo_sum: 0, spent_txo_sum: 0 } };
  };
  const VAULT_BTC = 'bc1qnjg0jd8228aq7egyzacy8cys3knf9xvrerkf9g';
  w._thor = async (p) => {
    if (p === '/thorchain/pools') return [{ asset: 'BTC.BTC', status: 'Available' }, { asset: 'BSC.BNB', status: 'Available' },
      { asset: 'BSC.USDT-0X55D398326F99059FF775485246999027B3197955', status: 'Available' }, { asset: 'AVAX.AVAX', status: 'Available' }];
    lastQuote = p;
    const toBtc = p.includes('to_asset=BTC.BTC');
    return { inbound_address: p.includes('from_asset=BTC.BTC') ? VAULT_BTC : '0x1111111111111111111111111111111111111111',
      router: '0x2222222222222222222222222222222222222222', memo: toBtc ? '=:b:' + addr0 + ':0/1/0' : '=:BSC.BNB:' + ME + ':0/1/0',
      expected_amount_out: '1234567', fees: { total: '1000' }, total_swap_seconds: 900, expiry: 1999999999, recommended_min_amount_in: '10000' };
  };
  w._near = async (p, body) => {
    if (p === '/tokens') return [{ assetId: 'nep141:btc.omft.near', blockchain: 'btc', symbol: 'BTC', decimals: 8 },
      { assetId: 'nep141:bsc.omft.near', blockchain: 'bsc', symbol: 'BNB', decimals: 18 },
      { assetId: 'nep141:bsc-usdt', blockchain: 'bsc', symbol: 'USDT', decimals: 18, contractAddress: USDT_BSC.toLowerCase() }];
    nearBody = body;
    return { quote: { depositAddress: body.dry ? undefined : (body.originAsset.includes('btc') ? 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq' : '0x3333333333333333333333333333333333333333'), amountIn: body.amount,
      amountOut: '7000000000000000000', minAmountOut: '6930000000000000000', timeEstimate: 60 } };
  };

  await t('Lista de ativos para troca usa ids próprios (rede:token)', async () => {
    const a = await w.swapAssets();
    assert(a.some((x) => x.asset === 'bitcoin:native'));
    assert(a.some((x) => x.asset === 'bsc:' + USDT_BSC.toLowerCase()));
    assert(a.some((x) => x.asset === 'polygon:native' && x.sym === 'POL'));
  });

  await t('THORChain BTC → BNB: depósito no cofre + memo OP_RETURN + troco', async () => {
    const q = await w.swapQuote({ from: 'bitcoin:native', to: 'bsc:native', amount: '0,001', speed: 1, provider: 'thorchain' });
    assert(lastQuote.includes('amount=100000') && lastQuote.includes('liquidity_tolerance_bps=100') && lastQuote.includes('destination=0x9858'));
    assert.strictEqual(q.expectedOut, '0.01234567');
    const r = await w.confirm(q.id);
    assert(r.track.includes('runescan'));
    const tx = bitcoin.Transaction.fromHex(broadcast);
    assert.strictEqual(bitcoin.address.fromOutputScript(tx.outs[0].script), VAULT_BTC);
    assert.strictEqual(tx.outs[0].value, 100000);
    assert.strictEqual(bitcoin.script.decompile(tx.outs[1].script)[1].toString(), '=:BSC.BNB:' + ME + ':0/1/0');
    assert(tx.outs[2].value > 90000 && tx.outs[2].value < 100000, 'troco volta para a carteira');
    assert.strictEqual(w.cfg.swaps[0].provider, 'thorchain');
  });

  await t('THORChain abaixo do mínimo é recusado antes de enviar', async () => {
    await assert.rejects(() => w.swapQuote({ from: 'bitcoin:native', to: 'bsc:native', amount: '0.00005', provider: 'thorchain' }), /mínimo/);
  });

  await t('NEAR Intents BTC → USDT: envio simples ao endereço de depósito, reembolso para a carteira', async () => {
    const q = await w.swapQuote({ from: 'bitcoin:native', to: 'bsc:' + USDT_BSC.toLowerCase(), amount: '0.001', speed: 1, provider: 'near' });
    assert.strictEqual(nearBody.dry, false);
    assert.strictEqual(nearBody.amount, '100000');
    assert.strictEqual(nearBody.recipient, ME);
    assert(nearBody.refundTo.startsWith('bc1q'));
    assert.strictEqual(q.expectedOut, '7');
    await w.confirm(q.id);
    const tx = bitcoin.Transaction.fromHex(broadcast);
    assert.strictEqual(bitcoin.address.fromOutputScript(tx.outs[0].script), q.depositAddress);
    assert.strictEqual(tx.outs[0].value, 100000);
    assert.strictEqual(tx.outs.length, 2, 'sem OP_RETURN: só depósito + troco');
    assert.strictEqual(w.cfg.swaps[0].provider, 'near');
  });

  // provedor EVM simulado: responde saldo, permissão, cotações da Uniswap e da PancakeSwap
  const erc = new ethers.Interface(['function balanceOf(address) view returns (uint256)', 'function allowance(address,address) view returns (uint256)']);
  const uq = new ethers.Interface(['function quoteExactInputSingle((address,address,uint256,uint24,uint160)) returns (uint256,uint160,uint32,uint256)',
    'function quoteExactInput(bytes,uint256) returns (uint256,uint160[],uint32[],uint256)', 'function WETH9() view returns (address)']);
  const v2 = new ethers.Interface(['function getAmountsOut(uint256,address[]) view returns (uint256[])', 'function WETH() view returns (address)']);
  const sel = (i, f) => i.getFunction(f).selector;
  let fakeWrapped = DEX.uniswap.nets.bsc.wrapped;
  const fake = {
    getBalance: async () => ethers.parseEther('5'), getTransactionCount: async () => 7,
    estimateGas: async () => 100000n, send: async (m) => (m === 'eth_gasPrice' ? '0x3b9aca00' : '0x0'),
    getBlock: async () => ({ baseFeePerGas: 1n }),
    call: async (tx) => {
      const d = tx.data;
      if (d.startsWith(sel(erc, 'balanceOf'))) return erc.encodeFunctionResult('balanceOf', [ethers.parseUnits('500', 18)]);
      if (d.startsWith(sel(erc, 'allowance'))) return erc.encodeFunctionResult('allowance', [0n]);
      if (d.startsWith(sel(uq, 'WETH9'))) return uq.encodeFunctionResult('WETH9', [fakeWrapped]);
      if (d.startsWith(sel(uq, 'quoteExactInputSingle'))) {
        const fee = Number(uq.decodeFunctionData('quoteExactInputSingle', d)[0][3]);
        return uq.encodeFunctionResult('quoteExactInputSingle', [fee === 500 ? 650n * 10n ** 18n : 600n * 10n ** 18n, 0n, 0, 0n]);
      }
      if (d.startsWith(sel(uq, 'quoteExactInput'))) return uq.encodeFunctionResult('quoteExactInput', [100n, [], [], 0n]);
      if (d.startsWith(sel(v2, 'WETH'))) return v2.encodeFunctionResult('WETH', [fakeWrapped]);
      if (d.startsWith(sel(v2, 'getAmountsOut'))) { const [amt, path] = v2.decodeFunctionData('getAmountsOut', d); return v2.encodeFunctionResult('getAmountsOut', [[amt, ...path.slice(1).map(() => 660n * 10n ** 18n)]]); }
      throw new Error('chamada inesperada ' + d.slice(0, 10));
    },
  };
  w._rpc = async (k, fn) => fn(fake);

  await t('Rotas: compara provedores e ordena do melhor para o pior', async () => {
    const r = await w.swapRoutes({ from: 'bsc:native', to: 'bsc:' + USDT_BSC.toLowerCase(), amount: '1' });
    const names = r.routes.map((x) => x.provider);
    assert.deepStrictEqual(names, ['pancake', 'uniswap', 'near', 'thorchain']); // 660 > 650 > 7 > 0,0123 USDT
    assert.strictEqual(r.routes[0].diffPct, 0);
    assert(r.routes[2].diffPct > 0);
  });

  await t('PancakeSwap BNB → USDT: swapExactETHForTokens com proteção de 0,5%', async () => {
    const q = await w.swapQuote({ from: 'bsc:native', to: 'bsc:' + USDT_BSC.toLowerCase(), amount: '1', provider: 'pancake' });
    const p = w.prepared.get(q.id);
    assert.strictEqual(p.txs.length, 1);
    assert.strictEqual(p.txs[0].to, DEX.pancake.nets.bsc.router);
    assert.strictEqual(p.txs[0].value, ethers.parseEther('1'));
    const d = new ethers.Interface(['function swapExactETHForTokens(uint256,address[],address,uint256)']).decodeFunctionData('swapExactETHForTokens', p.txs[0].data);
    assert.strictEqual(d[0], (660n * 10n ** 18n * 9950n) / 10000n);
    assert.strictEqual(d[2], ME);
  });

  await t('Uniswap USDT → BNB: aprova, troca para o router e desembrulha para a carteira', async () => {
    const q = await w.swapQuote({ from: 'bsc:' + USDT_BSC.toLowerCase(), to: 'bsc:native', amount: '100', provider: 'uniswap' });
    const p = w.prepared.get(q.id);
    assert.strictEqual(p.txs.length, 2, 'aprovação + troca');
    assert.strictEqual(p.txs[1].to, DEX.uniswap.nets.bsc.router);
    const ifc = new ethers.Interface(['function multicall(uint256,bytes[])', 'function exactInputSingle((address,address,uint24,address,uint256,uint256,uint160))', 'function unwrapWETH9(uint256,address)']);
    const [, calls] = ifc.decodeFunctionData('multicall', p.txs[1].data);
    const sw = ifc.decodeFunctionData('exactInputSingle', calls[0])[0];
    assert.strictEqual(Number(sw[2]), 500, 'escolhe a faixa de taxa com melhor cotação');
    assert.strictEqual(sw[3], '0x0000000000000000000000000000000000000002');
    const un = ifc.decodeFunctionData('unwrapWETH9', calls[1]);
    assert.strictEqual(un[1], ME);
    assert.strictEqual(un[0], sw[5]);
  });

  await t('Troca cancelada se o contrato da DEX não confere na blockchain', async () => {
    fakeWrapped = '0x000000000000000000000000000000000000dEaD';
    await assert.rejects(() => w.swapQuote({ from: 'bsc:native', to: 'bsc:' + USDT_BSC.toLowerCase(), amount: '1', provider: 'pancake' }), /segurança/);
    fakeWrapped = DEX.uniswap.nets.bsc.wrapped;
  });

  await t('Contratos das DEX com checksum EIP-55 válido', () => {
    for (const n of Object.values(DEX.uniswap.nets)) for (const a of [n.quoter, n.router, n.wrapped]) assert.strictEqual(ethers.getAddress(a), a);
    for (const n of Object.values(DEX.pancake.nets)) for (const a of [n.router, n.wrapped]) assert.strictEqual(ethers.getAddress(a), a);
  });

  await t('Carteira só de visualização não troca nem envia', async () => {
    const watch = w.status().accounts.find((a) => a.type === 'watch');
    w.setActive(watch.id);
    await assert.rejects(() => w.swapQuote({ from: 'bitcoin:native', to: 'bsc:native', amount: '0.001', provider: 'thorchain' }), /visualização/);
    await assert.rejects(() => w.prepare({ net: 'bsc', to: ME, amount: '1' }), /visualização/);
    w.setActive('main');
  });

  await t('Gerador de endereço: acha o prefixo e a frase gera exatamente esse endereço', () => new Promise((ok, bad) => {
    const p = require('child_process').fork(path.join(__dirname, '..', 'src', 'vanity-worker.js'));
    const timer = setTimeout(() => { p.kill(); bad(new Error('demorou demais')); }, 60000);
    p.on('message', (m) => {
      if (m.type !== 'found') return;
      clearTimeout(timer); p.kill();
      try {
        assert(m.address.toLowerCase().startsWith('0xca'));
        assert.strictEqual(ethers.HDNodeWallet.fromPhrase(m.phrase, undefined, "m/44'/60'/0'/0/0").address, m.address);
        assert(ethers.Mnemonic.isValidMnemonic(m.phrase));
        ok();
      } catch (e) { bad(e); }
    });
    p.send({ type: 'start', prefix: 'ca' });
  }));

  fs.rmSync(dir, { recursive: true, force: true });
  console.log(`\n${n} testes passaram`);
})().catch((e) => { console.error('FALHOU:', e); process.exit(1); });
