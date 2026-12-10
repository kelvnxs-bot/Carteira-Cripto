// Solana: endereço (igual ao Phantom), saldos de SOL/USDC/USDT, envio, histórico e trocas pela Jupiter.
const crypto = require('crypto');
const { Connection, Keypair, PublicKey, SystemProgram, Transaction, ComputeBudgetProgram, VersionedTransaction, LAMPORTS_PER_SOL } = require('@solana/web3.js');
const { getAssociatedTokenAddressSync, createAssociatedTokenAccountIdempotentInstruction, createTransferCheckedInstruction } = require('@solana/spl-token');
const { derivePath } = require('ed25519-hd-key');
const { ethers } = require('ethers');
const { SOL } = require('./networks');

const PRIORITY_MICROLAMPORTS = 20000; // taxa de prioridade pequena (frações de centavo)
const ATA_RENT = 2039280; // lamports para criar a conta de token do destinatário, quando ele ainda não tem

function deriveSol(phrase, i = 0) {
  const seed = ethers.Mnemonic.fromPhrase(phrase).computeSeed().slice(2);
  return Keypair.fromSeed(derivePath(i ? `m/44'/501'/${i}'/0'` : SOL.path, seed).key);
}

function parseSolAddress(s, err) {
  let pk;
  try { pk = new PublicKey(String(s || '').trim()); } catch { throw err('Endereço Solana inválido.'); }
  if (!PublicKey.isOnCurve(pk.toBytes())) throw err('Esse endereço Solana não é de uma carteira comum.');
  return pk;
}

function install(Wallet, h) {
  const { err, fmtUnits, parseAmt } = h;
  const P = Wallet.prototype;

  P._solConn = function (i = 0) {
    this.solConns ||= [];
    if (!this.solConns[i]) this.solConns[i] = new Connection(SOL.rpcs[i], { commitment: 'confirmed', disableRetryOnRateLimit: true });
    return this.solConns[i];
  };

  P._sol = async function (fn) {
    let last;
    for (let i = 0; i < SOL.rpcs.length; i++) {
      try { return await fn(this._solConn(i)); } catch (e) { last = e; if (e.friendly) throw e; }
    }
    throw last;
  };

  P.solTokens = function () { return [...SOL.tokens, ...this.cfg.tokens.filter((t) => t.net === 'solana')]; };

  P.solBalances = async function (addr) {
    const owner = new PublicKey(addr);
    return this._sol(async (c) => {
      const toks = this.solTokens();
      const [lamports, accs] = await Promise.all([
        c.getBalance(owner),
        c.getParsedTokenAccountsByOwner(owner, { programId: new PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA') }),
      ]);
      const byMint = {};
      for (const a of accs.value) {
        const info = a.account.data.parsed.info;
        byMint[info.mint] = (byMint[info.mint] || 0n) + BigInt(info.tokenAmount.amount);
      }
      return [{ sym: 'SOL', net: 'solana', netName: 'Solana', raw: BigInt(lamports), decimals: 9, token: null },
        ...toks.map((t) => ({ sym: t.symbol, net: 'solana', netName: 'Solana', raw: byMint[t.address] || 0n, decimals: t.decimals, token: t.address }))];
    });
  };

  // Monta as instruções de um envio (SOL ou token). Usado no "Enviar" e no depósito do NEAR Intents.
  P._solTransfer = async function (ctx, { token, to, amountUnits, max }) {
    const owner = ctx.solKp.publicKey;
    const dest = typeof to === 'string' ? parseSolAddress(to, err) : to;
    if (dest.equals(owner)) throw err('Esse é o seu próprio endereço.');
    return this._sol(async (c) => {
      const ixs = [ComputeBudgetProgram.setComputeUnitPrice({ microLamports: PRIORITY_MICROLAMPORTS })];
      const lamports = BigInt(await c.getBalance(owner));
      let fee = 5000n + 200000n * BigInt(PRIORITY_MICROLAMPORTS) / 1000000n;
      let amt;
      if (!token) {
        amt = max ? lamports - fee : amountUnits;
        if (amt <= 0n) throw err(max ? 'Saldo de SOL não cobre a taxa.' : 'Informe uma quantidade.');
        if (lamports < amt + fee) throw err('Saldo de SOL insuficiente (valor + taxa).');
        ixs.push(SystemProgram.transfer({ fromPubkey: owner, toPubkey: dest, lamports: amt }));
        return { ixs, amt, fee, decimals: 9, sym: 'SOL' };
      }
      const t = this.solTokens().find((x) => x.address === token);
      if (!t) throw err('Token desconhecido.');
      const mint = new PublicKey(t.address);
      const fromAta = getAssociatedTokenAddressSync(mint, owner);
      const toAta = getAssociatedTokenAddressSync(mint, dest);
      const [bal, destInfo] = await Promise.all([c.getTokenAccountBalance(fromAta).then((r) => BigInt(r.value.amount)).catch(() => 0n), c.getAccountInfo(toAta)]);
      amt = max ? bal : amountUnits;
      if (amt <= 0n) throw err('Informe uma quantidade.');
      if (amt > bal) throw err(`Saldo de ${t.symbol} insuficiente.`);
      if (!destInfo) { ixs.push(createAssociatedTokenAccountIdempotentInstruction(owner, toAta, dest, mint)); fee += BigInt(ATA_RENT); }
      ixs.push(createTransferCheckedInstruction(fromAta, mint, toAta, owner, amt, t.decimals));
      if (lamports < fee) throw err(`Você precisa de ~${fmtUnits(fee, 9)} SOL para a taxa${destInfo ? '' : ' (inclui abrir a conta de token do destinatário)'}.`);
      return { ixs, amt, fee, decimals: t.decimals, sym: t.symbol };
    });
  };

  P.prepareSol = async function ({ token, to, amount, max }) {
    const ctx = this._signer();
    if (!ctx.solKp) throw err('Esta carteira não tem Solana.');
    const t = token ? this.solTokens().find((x) => x.address === token) : null;
    const units = max ? 0n : parseAmt(amount, t ? t.decimals : 9);
    const r = await this._solTransfer(ctx, { token, to, amountUnits: units, max });
    const id = crypto.randomUUID();
    const dest = parseSolAddress(to, err).toBase58();
    this.prepared.set(id, { kind: 'sol', acct: ctx.id, net: 'solana', ixs: r.ixs, t: Date.now(), sym: r.sym, amount: fmtUnits(r.amt, r.decimals), to: dest });
    return { id, net: 'solana', netName: 'Solana', sym: r.sym, to: dest, amount: fmtUnits(r.amt, r.decimals), fee: fmtUnits(r.fee, 9), feeSym: 'SOL' };
  };

  // Assina e envia (chamado pelo confirm). Para a Jupiter, a transação já vem montada.
  P._sendSol = async function (p) {
    const ctx = this._byKey(p.acct);
    if (!ctx?.solKp) throw err('Conta sem chave Solana.');
    return this._sol(async (c) => {
      if (p.kind === 'swap-jup') {
        const tx = await this._jupBuild(ctx, p.quote);
        tx.sign([ctx.solKp]);
        return c.sendRawTransaction(tx.serialize(), { maxRetries: 3 });
      }
      const { blockhash } = await c.getLatestBlockhash('confirmed');
      const tx = new Transaction({ feePayer: ctx.solKp.publicKey, recentBlockhash: blockhash }).add(...p.ixs);
      tx.sign(ctx.solKp);
      return c.sendRawTransaction(tx.serialize(), { maxRetries: 3 });
    });
  };

  P.solHistory = async function (ctx) {
    if (!ctx.solAddress) return [];
    const owner = new PublicKey(ctx.solAddress);
    const known = new Map(this.solTokens().map((t) => [t.address, t]));
    return this._sol(async (c) => {
      const sigs = await c.getSignaturesForAddress(owner, { limit: 15 });
      if (!sigs.length) return [];
      const txs = await c.getParsedTransactions(sigs.map((s) => s.signature), { maxSupportedTransactionVersion: 0 });
      const out = [];
      txs.forEach((tx, i) => {
        if (!tx || !tx.meta) return;
        const sig = sigs[i].signature;
        const base = { net: 'solana', netName: 'Solana', time: tx.blockTime || sigs[i].blockTime || 0, pending: false, failed: !!tx.meta.err, hash: sig, url: `${SOL.explorer}/tx/${sig}` };
        const keys = tx.transaction.message.accountKeys.map((k) => (k.pubkey ? k.pubkey.toBase58() : String(k)));
        const idx = keys.indexOf(owner.toBase58());
        if (idx >= 0) {
          let d = BigInt(tx.meta.postBalances[idx]) - BigInt(tx.meta.preBalances[idx]);
          if (idx === 0) d += BigInt(tx.meta.fee); // a taxa não conta como "enviado"
          if (d !== 0n) out.push({ ...base, dir: d > 0n ? 'in' : 'out', sym: 'SOL', amount: fmtUnits(d > 0n ? d : -d, 9) });
        }
        const pre = new Map((tx.meta.preTokenBalances || []).filter((b) => b.owner === owner.toBase58()).map((b) => [b.mint, BigInt(b.uiTokenAmount.amount)]));
        for (const b of (tx.meta.postTokenBalances || []).filter((x) => x.owner === owner.toBase58())) {
          const t = known.get(b.mint);
          if (!t) continue; // ignora tokens desconhecidos (golpes de airdrop)
          const d = BigInt(b.uiTokenAmount.amount) - (pre.get(b.mint) || 0n);
          if (d !== 0n) out.push({ ...base, dir: d > 0n ? 'in' : 'out', sym: t.symbol, amount: fmtUnits(d > 0n ? d : -d, t.decimals) });
        }
      });
      return out;
    });
  };

  // ---------- Jupiter (trocas dentro da Solana) ----------
  P._jup = async function (path, body) {
    const key = this.cfg.prefs.jupKey;
    const base = key ? SOL.jupiter.keyed : SOL.jupiter.free;
    const headers = { 'Content-Type': 'application/json', ...(key ? { 'x-api-key': key } : {}) };
    return h.getJSON(base + path, body ? { method: 'POST', headers, body: JSON.stringify(body) } : { headers });
  };

  P._jupQuote = async function (ctx, A, B, inUnits) {
    if (A.net !== 'solana' || B.net !== 'solana') return null;
    const mint = (x) => x.token || SOL.wsol;
    if (mint(A) === mint(B)) return null;
    let q;
    try { q = await this._jup(`/quote?inputMint=${mint(A)}&outputMint=${mint(B)}&amount=${inUnits}&slippageBps=${50}&restrictIntermediateTokens=true`); }
    catch (e) { throw err('Jupiter: ' + String(e.body?.error || e.message).slice(0, 100)); }
    if (!q.outAmount) return null;
    return { out: BigInt(q.outAmount), seconds: 10, quote: q };
  };

  P._jupBuild = async function (ctx, quote) {
    const r = await this._jup('/swap', { quoteResponse: quote, userPublicKey: ctx.solAddress, wrapAndUnwrapSol: true, dynamicComputeUnitLimit: true,
      prioritizationFeeLamports: { priorityLevelWithMaxLamports: { maxLamports: 2000000, priorityLevel: 'medium' } } });
    const tx = VersionedTransaction.deserialize(Buffer.from(r.swapTransaction, 'base64'));
    // segurança: quem paga e assina tem que ser só você
    const keys = tx.message.staticAccountKeys;
    if (!keys[0].equals(ctx.solKp.publicKey) || tx.message.header.numRequiredSignatures !== 1) throw err('Transação da Jupiter não confere. Troca cancelada por segurança.');
    return tx;
  };
}

module.exports = { install, deriveSol, parseSolAddress, LAMPORTS_PER_SOL };
