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
    assert.throws(() => w.create(p, 'curta'), /8 caracteres/);
    w.create('  Abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon ABOUT ', 'senha-forte-123', true);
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
    const p = { outScript: bitcoin.address.toOutputScript(to), amt: 50000, change: 40000, fee: 10000,
      changeAddr: btcAddressOf(w.keys.btcAcct, 1, 0),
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
    const signed = await w.keys.evm.signTransaction(req);
    assert.strictEqual(ethers.Transaction.from(signed).from, w.keys.evm.address);
  });

  await t('Validação de endereço EVM recusa endereço com checksum errado', async () => {
    await assert.rejects(() => w.prepareEvm({ net: 'bsc', to: '0x9858EfFD232B4033E47d90003D41EC34EcaEda95'.replace('E', 'e'), amount: '1' }), /inválido/);
    await assert.rejects(() => w.prepareEvm({ net: 'bsc', to: '0x123', amount: '1' }), /inválido/);
  });

  fs.rmSync(dir, { recursive: true, force: true });
  console.log(`\n${n} testes passaram`);
})().catch((e) => { console.error('FALHOU:', e); process.exit(1); });
