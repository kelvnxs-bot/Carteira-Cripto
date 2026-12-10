// Testes da Solana com rede simulada
const assert = require('assert');
const os = require('os'); const fs = require('fs'); const path = require('path');
const { PublicKey, Keypair, Transaction, SystemProgram, TransactionMessage, VersionedTransaction, SystemInstruction } = require('@solana/web3.js');
const { derivePath, getMasterKeyFromSeed } = require('ed25519-hd-key');
const { Wallet } = require('../src/wallet');
const { deriveSol } = require('../src/solana');

const ABANDON = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
let n = 0;
const t = async (name, fn) => { await fn(); n++; console.log('ok -', name); };

(async () => {
  await t('SLIP-0010 (ed25519): vetor oficial nº 1', () => {
    const s = '000102030405060708090a0b0c0d0e0f';
    assert.strictEqual(getMasterKeyFromSeed(s).key.toString('hex'), '2b4be7f19ee27bbf30c667b642d5f4aa69fd169872f8fc3059c08ebae2eb19e7');
    assert.strictEqual(derivePath("m/0'", s).key.toString('hex'), '68e0fe46dfb67e368c75379acec591dad19df3cde26e63b93a8e704f1dade7a3');
  });

  await t('Endereço Solana igual ao do Phantom (m/44\'/501\'/0\'/0\')', () => {
    assert.strictEqual(deriveSol(ABANDON).publicKey.toBase58(), 'HAgk14JpMQLgt6rVgv7cBQFJWFto5Dqxi472uT3DKpqk');
  });

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sol-'));
  const w = new Wallet(dir);
  w.create('senha-forte-123', { kind: 'seed', phrase: ABANDON });
  const ME = 'HAgk14JpMQLgt6rVgv7cBQFJWFto5Dqxi472uT3DKpqk';
  const OTHER = Keypair.generate().publicKey.toBase58();

  await t('Status e destinos do robô trazem o endereço Solana', () => {
    assert.strictEqual(w.status().solAddress, ME);
    assert.strictEqual(w.dcaDestinations()[0].sol, ME);
  });

  await t('Só visualizar aceita endereço Solana e recusa inválido', () => {
    const st = w.addWatchAccount({ name: 'Phantom (ver)', sol: OTHER });
    assert.strictEqual(st.solAddress, OTHER);
    assert.strictEqual(st.canSign, false);
    assert.throws(() => w.addWatchAccount({ sol: '0x123' }), /Solana inválido/);
    w.setActive('main');
  });

  // conexão simulada
  let sent = null, destHasAta = false;
  const fakeConn = {
    getBalance: async () => 2_000_000_000,
    getTokenAccountBalance: async () => ({ value: { amount: '50000000' } }),
    getAccountInfo: async () => (destHasAta ? { data: Buffer.alloc(0) } : null),
    getLatestBlockhash: async () => ({ blockhash: '9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin', lastValidBlockHeight: 1 }),
    sendRawTransaction: async (raw) => { sent = raw; return 'sig123'; },
  };
  w._sol = async (fn) => fn(fakeConn);

  await t('Enviar SOL: transferência assinada pela carteira, valor exato', async () => {
    const q = await w.prepare({ net: 'solana', to: OTHER, amount: '0,25' });
    assert.strictEqual(q.amount, '0.25');
    await w.confirm(q.id);
    const tx = Transaction.from(sent);
    assert(tx.verifySignatures());
    assert.strictEqual(tx.feePayer.toBase58(), ME);
    const tr = tx.instructions.find((i) => i.programId.equals(SystemProgram.programId));
    const d = SystemInstruction.decodeTransfer(tr);
    assert.strictEqual(d.toPubkey.toBase58(), OTHER);
    assert.strictEqual(d.lamports, 250000000n);
  });

  await t('Enviar USDC: abre a conta de token do destinatário quando precisa e cobra a taxa disso', async () => {
    const q = await w.prepare({ net: 'solana', token: USDC, to: OTHER, amount: '12.5' });
    assert(Number(q.fee) > 0.002, 'inclui o aluguel da conta de token');
    destHasAta = true;
    const q2 = await w.prepare({ net: 'solana', token: USDC, to: OTHER, amount: '12.5' });
    assert(Number(q2.fee) < 0.0001);
    await assert.rejects(() => w.prepare({ net: 'solana', token: USDC, to: OTHER, amount: '999' }), /insuficiente/);
    await assert.rejects(() => w.prepare({ net: 'solana', to: ME, amount: '1' }), /próprio endereço/);
  });

  await t('Lista de trocas inclui Solana com o endereço do token sem mudar maiúsculas', async () => {
    const a = await w.swapAssets();
    assert(a.some((x) => x.asset === 'solana:native'));
    assert(a.some((x) => x.asset === 'solana:' + USDC));
  });

  await t('Jupiter: aceita só transação paga e assinada pela carteira', async () => {
    const me = deriveSol(ABANDON);
    const mk = (payer) => {
      const msg = new TransactionMessage({ payerKey: payer, recentBlockhash: '9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin',
        instructions: [SystemProgram.transfer({ fromPubkey: payer, toPubkey: new PublicKey(OTHER), lamports: 1 })] }).compileToV0Message();
      return Buffer.from(new VersionedTransaction(msg).serialize()).toString('base64');
    };
    let swapTx = mk(me.publicKey);
    w._jup = async (p) => (p.startsWith('/quote') ? { outAmount: '19123456', otherAmountThreshold: '19027839' } : { swapTransaction: swapTx });
    const q = await w.swapQuote({ from: 'solana:native', to: 'solana:' + USDC, amount: '0.1', provider: 'jupiter' });
    assert.strictEqual(q.expectedOut, '19.123456');
    await w.confirm(q.id);
    const vt = VersionedTransaction.deserialize(sent);
    assert(vt.signatures[0].some((b) => b !== 0), 'assinada');
    swapTx = mk(Keypair.generate().publicKey);
    const q2 = await w.swapQuote({ from: 'solana:native', to: 'solana:' + USDC, amount: '0.1', provider: 'jupiter' });
    await assert.rejects(() => w.confirm(q2.id), /segurança/);
  });

  await t('NEAR Intents saindo da Solana: depósito simples em SOL', async () => {
    const DEP = Keypair.generate().publicKey.toBase58();
    w._near = async (p, body) => (p === '/tokens'
      ? [{ assetId: 'nep141:sol.omft.near', blockchain: 'sol', symbol: 'SOL', decimals: 9 }, { assetId: 'nep141:btc.omft.near', blockchain: 'btc', symbol: 'BTC', decimals: 8 }]
      : { quote: { depositAddress: body.dry ? undefined : DEP, amountIn: body.amount, amountOut: '150000', minAmountOut: '148500', timeEstimate: 30 } });
    w.btcCache = {}; w._btc = async () => ({ chain_stats: { tx_count: 0, funded_txo_sum: 0, spent_txo_sum: 0 }, mempool_stats: { tx_count: 0, funded_txo_sum: 0, spent_txo_sum: 0 } });
    const q = await w.swapQuote({ from: 'solana:native', to: 'bitcoin:native', amount: '1', provider: 'near' });
    await w.confirm(q.id);
    const tx = Transaction.from(sent);
    const d = SystemInstruction.decodeTransfer(tx.instructions.find((i) => i.programId.equals(SystemProgram.programId)));
    assert.strictEqual(d.toPubkey.toBase58(), DEP);
    assert.strictEqual(d.lamports, 1000000000n);
  });

  fs.rmSync(dir, { recursive: true, force: true });
  console.log(`\n${n} testes da Solana passaram`);
})().catch((e) => { console.error('FALHOU:', e); process.exit(1); });

// ---- Endereços da mesma frase ----
{
  const os = require('os'), fs = require('fs'), path = require('path');
  const { Wallet } = require('../src/wallet.js');
  const w = new Wallet(fs.mkdtempSync(path.join(os.tmpdir(), 'wa')));
  w.create('senha-forte-123', { kind: 'import', phrase: 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about', imported: true });
  const a = w.newAddress();
  const x = a.list[1];
  const ok = x.evm === '0x6Fac4D18c912343BF86fa7049364Dd4E424Ab9C0' && x.sol === 'Hh8QwFUA6MtVu1qAoq12ucvFHNwCcVTV7hpWjeY1Hztb'
    && w.status().evmAddress === x.evm && w._ctx().id === 'main#1' && w.dcaDestinations().length === 2;
  w.useAddress(0);
  console.log((ok && w.status().evmAddress === '0x9858EfFD232B4033E47d90003D41EC34EcaEda94' ? 'ok' : 'not ok') + ' - Endereço 2 da mesma frase igual à MetaMask/Phantom; troca e volta');
}

// ---- Apagar endereço e remover carteira ----
{
  const os = require('os'), fs = require('fs'), path = require('path');
  const { Wallet } = require('../src/wallet.js');
  const w = new Wallet(fs.mkdtempSync(path.join(os.tmpdir(), 'wr')));
  const ph = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
  w.create('senha-forte-123', { kind: 'import', phrase: ph, imported: true });
  w.newAddress(); w.newAddress();
  let blocked = false; try { w.removeAddress(1, undefined, ['0x6fac4d18c912343bf86fa7049364dd4e424ab9c0']); } catch { blocked = true; }
  const st = w.removeAddress(2); let first = false; try { w.removeAddress(0); } catch { first = true; }
  const back = w.newAddress().list.map((x) => x.i).join(',');
  w.addSeedAccount('legal winner thank year wave sausage worth useful legal winner thank yellow', 'Outra');
  const id = w.status().active; const after = w.removeAccount(id, 'senha-forte-123');
  const ok = blocked && first && st.evmAddress === '0x9858EfFD232B4033E47d90003D41EC34EcaEda94' && back === '0,1,2' && after.accounts.length === 1;
  console.log((ok ? 'ok' : 'not ok') + ' - Apaga endereço (protege o do robô e o Endereço 1), reaproveita o número, remove carteira');
}
