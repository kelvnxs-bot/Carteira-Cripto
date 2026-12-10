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
  const POOLS = [{ asset: 'BTC.BTC', status: 'Available' }, { asset: 'BSC.BNB', status: 'Available' },
    { asset: 'BSC.USDT-0X55D398326F99059FF775485246999027B3197955', status: 'Available' }, { asset: 'AVAX.AVAX', status: 'Available' }];
  const addr0 = 'bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu';
  let broadcast = null, lastQuote = '';
  w._btc = async (p, o) => {
    if (o?.method === 'POST') { broadcast = o.body; return 'ff'.repeat(32); }
    if (p === '/v1/fees/recommended') return { hourFee: 2, halfHourFee: 4, fastestFee: 8 };
    if (p.endsWith('/utxo')) return p.includes(addr0) ? [{ txid: 'aa'.repeat(32), vout: 0, value: 200000 }] : [];
    const used = p.includes(addr0);
    return { chain_stats: { tx_count: used ? 1 : 0, funded_txo_sum: used ? 200000 : 0, spent_txo_sum: 0 }, mempool_stats: { tx_count: 0, funded_txo_sum: 0, spent_txo_sum: 0 } };
  };
  const VAULT_BTC = 'bc1qnjg0jd8228aq7egyzacy8cys3knf9xvrerkf9g';
  w._thor = async (p) => {
    if (p === '/thorchain/pools') return POOLS;
    lastQuote = p;
    const toBtc = p.includes('to_asset=BTC.BTC');
    return { inbound_address: p.includes('from_asset=BTC.BTC') ? VAULT_BTC : '0x1111111111111111111111111111111111111111',
      router: '0x2222222222222222222222222222222222222222', memo: toBtc ? '=:b:bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu:0/1/0' : '=:BSC.BNB:0x9858EfFD232B4033E47d90003D41EC34EcaEda94:0/1/0',
      expected_amount_out: '1234567', fees: { total: '1000' }, total_swap_seconds: 900, expiry: 1999999999, recommended_min_amount_in: '10000' };
  };

  await t('Lista de pares: só redes e tokens que a carteira conhece', async () => {
    const a = await w.swapAssets();
    assert.deepStrictEqual(a.map((x) => x.asset), ['BTC.BTC', 'BSC.BNB', 'BSC.USDT-0X55D398326F99059FF775485246999027B3197955']);
  });

  await t('Troca BTC → BNB: depósito no cofre + memo OP_RETURN + troco', async () => {
    const q = await w.swapQuote({ from: 'BTC.BTC', to: 'BSC.BNB', amount: '0,001', speed: 1 });
    assert(lastQuote.includes('amount=100000') && lastQuote.includes('liquidity_tolerance_bps=100') && lastQuote.includes('destination=0x9858'));
    assert.strictEqual(q.expectedOut, '0.01234567');
    const r = await w.confirm(q.id);
    assert(r.track.includes('runescan'));
    const tx = bitcoin.Transaction.fromHex(broadcast);
    assert.strictEqual(bitcoin.address.fromOutputScript(tx.outs[0].script), VAULT_BTC);
    assert.strictEqual(tx.outs[0].value, 100000);
    assert.strictEqual(bitcoin.script.decompile(tx.outs[1].script)[1].toString(), '=:BSC.BNB:0x9858EfFD232B4033E47d90003D41EC34EcaEda94:0/1/0');
    assert.strictEqual(tx.outs[1].value, 0);
    assert(tx.outs[2].value > 90000 && tx.outs[2].value < 100000, 'troco volta para a carteira');
    assert.strictEqual(w.cfg.swaps[0].status, 'pending');
  });

  await t('Troca abaixo do mínimo é recusada antes de enviar', async () => {
    await assert.rejects(() => w.swapQuote({ from: 'BTC.BTC', to: 'BSC.BNB', amount: '0.00005' }), /mínimo/);
  });

  await t('Troca USDT (BSC) → BTC: aprovação + depósito no router', async () => {
    const iface = new ethers.Interface(['function balanceOf(address) view returns (uint256)', 'function allowance(address,address) view returns (uint256)']);
    const fake = {
      getBalance: async () => ethers.parseEther('1'), getTransactionCount: async () => 7,
      estimateGas: async () => 100000n, send: async (m) => (m === 'eth_gasPrice' ? '0x3b9aca00' : '0x0'),
      getBlock: async () => ({ baseFeePerGas: 1n }),
      call: async (tx) => (tx.data.startsWith(iface.getFunction('balanceOf').selector)
        ? iface.encodeFunctionResult('balanceOf', [ethers.parseUnits('500', 18)]) : iface.encodeFunctionResult('allowance', [0n])),
    };
    w._rpc = async (k, fn) => fn(fake);
    const q = await w.swapQuote({ from: 'BSC.USDT-0X55D398326F99059FF775485246999027B3197955', to: 'BTC.BTC', amount: '100', speed: 1 });
    assert(lastQuote.includes('amount=10000000000') && lastQuote.includes('destination=bc1q'));
    assert.strictEqual(q.approve, true);
    const p = w.prepared.get(q.id);
    assert.strictEqual(p.txs.length, 2);
    assert.strictEqual(p.txs[0].to, '0x55d398326f99059fF775485246999027B3197955');
    assert.deepStrictEqual([p.txs[0].nonce, p.txs[1].nonce], [7, 8]);
    const dep = new ethers.Interface(['function depositWithExpiry(address,address,uint256,string,uint256)']).decodeFunctionData('depositWithExpiry', p.txs[1].data);
    assert.strictEqual(dep[0], '0x1111111111111111111111111111111111111111');
    assert.strictEqual(dep[2], ethers.parseUnits('100', 18));
    assert(dep[3].startsWith('=:b:bc1q'));
    assert.strictEqual(p.txs[1].to, '0x2222222222222222222222222222222222222222');
    await assert.rejects(() => w.swapQuote({ from: 'BSC.USDT-0X55D398326F99059FF775485246999027B3197955', to: 'BTC.BTC', amount: '9999' }), /insuficiente/);
  });

  await t('Carteira só de visualização não troca nem envia', async () => {
    const watch = w.status().accounts.find((a) => a.type === 'watch');
    w.setActive(watch.id);
    await assert.rejects(() => w.swapQuote({ from: 'BTC.BTC', to: 'BSC.BNB', amount: '0.001' }), /visualização/);
    await assert.rejects(() => w.prepare({ net: 'bsc', to: '0x9858EfFD232B4033E47d90003D41EC34EcaEda94', amount: '1' }), /visualização/);
    w.setActive('main');
  });

  fs.rmSync(dir, { recursive: true, force: true });
  console.log(`\n${n} testes passaram`);
})().catch((e) => { console.error('FALHOU:', e); process.exit(1); });
