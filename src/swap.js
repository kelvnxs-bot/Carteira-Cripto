// Trocas: compara THORChain, NEAR Intents, Uniswap e PancakeSwap e monta a transação da rota escolhida.
// Endereços de contrato conferidos nas documentações oficiais e checados na blockchain antes de cada troca.

const crypto = require('crypto');
const { ethers } = require('ethers');
const bitcoin = require('bitcoinjs-lib');
const { EVM, SOL, THOR, NEAR, DEX } = require('./networks');

const UNI_QUOTER = ['function WETH9() view returns (address)',
  'function quoteExactInputSingle((address tokenIn,address tokenOut,uint256 amountIn,uint24 fee,uint160 sqrtPriceLimitX96)) returns (uint256 amountOut,uint160,uint32,uint256)',
  'function quoteExactInput(bytes path,uint256 amountIn) returns (uint256 amountOut,uint160[],uint32[],uint256)'];
const UNI_ROUTER = ['function WETH9() view returns (address)',
  'function exactInputSingle((address tokenIn,address tokenOut,uint24 fee,address recipient,uint256 amountIn,uint256 amountOutMinimum,uint160 sqrtPriceLimitX96)) payable returns (uint256)',
  'function exactInput((bytes path,address recipient,uint256 amountIn,uint256 amountOutMinimum)) payable returns (uint256)',
  'function unwrapWETH9(uint256 amountMinimum,address recipient) payable',
  'function multicall(uint256 deadline,bytes[] data) payable returns (bytes[])'];
const V2_ROUTER = ['function WETH() view returns (address)',
  'function getAmountsOut(uint256 amountIn,address[] path) view returns (uint256[])',
  'function swapExactETHForTokens(uint256 amountOutMin,address[] path,address to,uint256 deadline) payable returns (uint256[])',
  'function swapExactTokensForETH(uint256 amountIn,uint256 amountOutMin,address[] path,address to,uint256 deadline) returns (uint256[])',
  'function swapExactTokensForTokens(uint256 amountIn,uint256 amountOutMin,address[] path,address to,uint256 deadline) returns (uint256[])'];
const ADDRESS_THIS = '0x0000000000000000000000000000000000000002'; // SwapRouter02: guarda no router para depois desembrulhar
const NAMES = { thorchain: 'THORChain', near: 'NEAR Intents', uniswap: 'Uniswap', pancake: 'PancakeSwap', jupiter: 'Jupiter' };

const assetId = (net, token) => `${net}:${token ? (token.startsWith('0x') ? token.toLowerCase() : token) : 'native'}`;
const withTimeout = (p, ms) => Promise.race([p, new Promise((_, r) => setTimeout(() => r(new Error('tempo esgotado')), ms))]);
const scale = (v, from, to) => (from === to ? v : from > to ? v / 10n ** BigInt(from - to) : v * 10n ** BigInt(to - from));

function install(Wallet, h) {
  const { err, getJSON, fmtUnits, parseAmt, ERC20, ROUTER, NET } = h;
  const P = Wallet.prototype;

  // ---------- lista de ativos que a carteira conhece ----------
  P.swapAssets = async function swapAssets() {
    const ctx = this._ctx();
    const out = [];
    if (ctx.btcAcct || ctx.btcAddr) out.push({ asset: 'bitcoin:native', net: 'bitcoin', netName: 'Bitcoin', sym: 'BTC', token: null, decimals: 8 });
    if (ctx.evmAddress) {
      for (const [net, n] of Object.entries(EVM)) {
        out.push({ asset: assetId(net, null), net, netName: n.name, sym: n.native, token: null, decimals: 18 });
        for (const t of this.tokensOf(net)) out.push({ asset: assetId(net, t.address), net, netName: n.name, sym: t.symbol, token: t.address, decimals: t.decimals });
      }
    }
    if (ctx.solAddress) {
      out.push({ asset: 'solana:native', net: 'solana', netName: 'Solana', sym: 'SOL', token: null, decimals: 9 });
      for (const t of this.solTokens()) out.push({ asset: assetId('solana', t.address), net: 'solana', netName: 'Solana', sym: t.symbol, token: t.address, decimals: t.decimals });
    }
    return out;
  };

  P._asset = async function (id) {
    const a = (await this.swapAssets()).find((x) => x.asset === id);
    if (!a) throw err('Ativo indisponível para troca.');
    return a;
  };

  const addrOn = (self, ctx, net) => (net === 'bitcoin' ? self.btcReceiveAddress(ctx) : net === 'solana' ? ctx.solAddress : ctx.evmAddress);
  P._destFor = function (ctx, B) { const a = addrOn(this, ctx, B.net); if (!a) throw err(`Esta carteira não tem endereço na rede ${B.netName}.`); return a; };
  P._refundFor = function (ctx, A) { return addrOn(this, ctx, A.net); };

  // quanto entra (em unidades do ativo), com reserva para a taxa quando é "Máx" da moeda da rede
  P._swapIn = async function (ctx, A, amount, max) {
    if (!max) { const v = parseAmt(amount, A.decimals); if (v <= 0n) throw err('Informe uma quantidade.'); return v; }
    let v;
    if (A.net === 'bitcoin') v = BigInt((this.btcCache[ctx.id] || await this.btcScan(ctx)).sats) - 6000n;
    else if (A.net === 'solana') {
      const bals = await this.solBalances(ctx.solAddress);
      const b = bals.find((x) => (x.token || null) === (A.token || null));
      v = (b ? b.raw : 0n) - (A.token ? 0n : 10000000n); // guarda 0,01 SOL para taxas
    } else {
      const bal = await this._rpc(A.net, (p) => (A.token ? new ethers.Contract(A.token, ERC20, p).balanceOf(ctx.evmAddress) : p.getBalance(ctx.evmAddress)));
      v = A.token ? bal : bal - ethers.parseUnits(THOR.gasReserve[A.net] || '0.001', 18);
    }
    if (v <= 0n) throw err('Saldo insuficiente para trocar e pagar a taxa.');
    return v;
  };

  // ---------- THORChain ----------
  P._thor = async function (p) {
    let last;
    for (const base of THOR.apis) {
      try { return await getJSON(base + p); } catch (e) { last = e; if (e.status >= 400 && e.status < 500 && e.status !== 429) break; }
    }
    throw last;
  };

  P._thorPools = async function () {
    if (!this.pools?.t || Date.now() - this.pools.t > 10 * 60 * 1000 || !this.pools.list.length) {
      const pools = await this._thor('/thorchain/pools');
      this.pools = { t: Date.now(), list: pools.filter((p) => p.status === 'Available').map((p) => p.asset) };
    }
    return this.pools.list;
  };

  P._thorAsset = async function (A) {
    const chain = Object.keys(THOR.chains).find((c) => THOR.chains[c] === A.net);
    if (!chain) return null;
    const pools = await this._thorPools();
    return pools.find((p) => {
      if (!p.startsWith(chain + '.')) return false;
      const [sym, contract] = p.slice(chain.length + 1).split('-');
      if (!A.token) return !contract && (A.net === 'bitcoin' ? sym === 'BTC' : sym === EVM[A.net].native);
      return contract && contract.toLowerCase() === A.token.toLowerCase();
    }) || null;
  };

  P._thorErr = function (e) {
    const msg = String(e.body?.message || e.body?.error || (typeof e.body === 'string' ? e.body : '') || e.message || '');
    if (/not enough asset to pay for fees|less than|dust|min/i.test(msg)) return err('Valor muito baixo para cobrir as taxas do THORChain. Tente um valor maior.');
    if (/halt|paused/i.test(msg)) return err('O THORChain pausou essa rede agora.');
    return err('THORChain: ' + msg.slice(0, 120));
  };

  P._thorQuote = async function (ctx, A, B, inUnits) {
    const [ta, tb] = await Promise.all([this._thorAsset(A), this._thorAsset(B)]);
    if (!ta || !tb) return null;
    const in1e8 = scale(inUnits, A.decimals, 8);
    const dest = this._destFor(ctx, B);
    let q;
    try {
      q = await this._thor(`/thorchain/quote/swap?from_asset=${encodeURIComponent(ta)}&to_asset=${encodeURIComponent(tb)}&amount=${in1e8}` +
        `&destination=${encodeURIComponent(dest)}&streaming_interval=1&streaming_quantity=0&liquidity_tolerance_bps=${THOR.toleranceBps}`);
    } catch (e) { throw this._thorErr(e); }
    if (q.error) throw this._thorErr({ body: q });
    if (q.recommended_min_amount_in && BigInt(q.recommended_min_amount_in) > in1e8) {
      throw err(`THORChain: mínimo ~${fmtUnits(BigInt(q.recommended_min_amount_in), 8)} ${A.sym}.`);
    }
    return { q, in1e8, out: scale(BigInt(q.expected_amount_out || 0), 8, B.decimals),
      seconds: Number(q.total_swap_seconds || 0) || Number(q.inbound_confirmation_seconds || 0) + Number(q.outbound_delay_seconds || 0) };
  };

  // ---------- NEAR Intents (1Click) ----------
  P._near = async function (p, body) {
    const headers = { 'Content-Type': 'application/json' };
    if (this.cfg.prefs.nearKey) headers['X-API-Key'] = this.cfg.prefs.nearKey;
    return getJSON(NEAR.api + p, body ? { method: 'POST', headers, body: JSON.stringify(body) } : { headers });
  };

  P._nearAsset = async function (A) {
    if (!this.nearTokens || Date.now() - this.nearTokens.t > 30 * 60 * 1000) {
      this.nearTokens = { t: Date.now(), list: await this._near('/tokens') };
    }
    const chain = NEAR.chains[A.net];
    if (!chain) return null;
    const sym = A.net === 'bitcoin' ? 'BTC' : A.net === 'solana' ? (A.token ? null : 'SOL') : A.token ? null : EVM[A.net].native;
    const hit = this.nearTokens.list.find((t) => t.blockchain === chain && (A.token
      ? (t.contractAddress || '').toLowerCase() === A.token.toLowerCase()
      : (!t.contractAddress || (sym === 'SOL' && t.contractAddress === SOL.wsol)) && (t.symbol === sym || (sym === 'POL' && t.symbol === 'MATIC') || (sym === 'SOL' && t.symbol === 'wSOL'))));
    return hit ? hit.assetId : null;
  };

  P._nearQuote = async function (ctx, A, B, inUnits, dry) {
    const [oa, ob] = await Promise.all([this._nearAsset(A), this._nearAsset(B)]);
    if (!oa || !ob) return null;
    let r;
    try {
      r = await this._near('/quote', { dry, swapType: 'EXACT_INPUT', slippageTolerance: NEAR.slippageBps, originAsset: oa, depositType: 'ORIGIN_CHAIN',
        destinationAsset: ob, amount: inUnits.toString(), refundTo: this._refundFor(ctx, A), refundType: 'ORIGIN_CHAIN',
        recipient: this._destFor(ctx, B), recipientType: 'DESTINATION_CHAIN', deadline: new Date(Date.now() + 40 * 60 * 1000).toISOString(),
        quoteWaitingTimeMs: 3000 });
    } catch (e) {
      const msg = String(e.body?.message || e.message || '');
      throw err('NEAR Intents: ' + (/amount is too low|too small/i.test(msg) ? 'valor muito baixo.' : msg.slice(0, 120)));
    }
    const q = r.quote || {};
    if (!q.amountOut) throw err('NEAR Intents não encontrou cotação.');
    return { q, out: BigInt(q.amountOut), seconds: Number(q.timeEstimate || 0) };
  };

  // ---------- Uniswap v3 ----------
  const encPath = (tokens, fees) => ethers.solidityPacked(
    tokens.flatMap((_, i) => (i < fees.length ? ['address', 'uint24'] : ['address'])),
    tokens.flatMap((t, i) => (i < fees.length ? [t, fees[i]] : [t])));

  P._uniQuote = async function (ctx, A, B, inUnits) {
    const cfg = DEX.uniswap.nets[A.net];
    if (!cfg || A.net !== B.net) return null;
    const tIn = A.token || cfg.wrapped, tOut = B.token || cfg.wrapped;
    if (tIn.toLowerCase() === tOut.toLowerCase()) return null;
    return this._rpc(A.net, async (p) => {
      const q = new ethers.Contract(cfg.quoter, UNI_QUOTER, p);
      const tries = DEX.uniswap.fees.map((fee) => q.quoteExactInputSingle.staticCall({ tokenIn: tIn, tokenOut: tOut, amountIn: inUnits, fee, sqrtPriceLimitX96: 0 })
        .then((r) => ({ out: r[0], route: { single: true, fee } })).catch(() => null));
      const W = cfg.wrapped.toLowerCase();
      if (tIn.toLowerCase() !== W && tOut.toLowerCase() !== W) {
        for (const f1 of [500, 3000]) for (const f2 of [500, 3000]) {
          const path = encPath([tIn, cfg.wrapped, tOut], [f1, f2]);
          tries.push(q.quoteExactInput.staticCall(path, inUnits).then((r) => ({ out: r[0], route: { single: false, path } })).catch(() => null));
        }
      }
      const best = (await Promise.all(tries)).filter(Boolean).sort((a, b) => (b.out > a.out ? 1 : -1))[0];
      return best && best.out > 0n ? { ...best, seconds: 15 } : null;
    });
  };

  // ---------- PancakeSwap (Router V2, BSC) ----------
  P._cakeQuote = async function (ctx, A, B, inUnits) {
    const cfg = DEX.pancake.nets[A.net];
    if (!cfg || A.net !== B.net) return null;
    const tIn = A.token || cfg.wrapped, tOut = B.token || cfg.wrapped;
    if (tIn.toLowerCase() === tOut.toLowerCase()) return null;
    return this._rpc(A.net, async (p) => {
      const r = new ethers.Contract(cfg.router, V2_ROUTER, p);
      const paths = [[tIn, tOut]];
      if (![tIn, tOut].some((t) => t.toLowerCase() === cfg.wrapped.toLowerCase())) paths.push([tIn, cfg.wrapped, tOut]);
      const res = await Promise.all(paths.map((path) => r.getAmountsOut(inUnits, path).then((a) => ({ out: a[a.length - 1], route: { path } })).catch(() => null)));
      const best = res.filter(Boolean).sort((a, b) => (b.out > a.out ? 1 : -1))[0];
      return best && best.out > 0n ? { ...best, seconds: 10 } : null;
    });
  };

  const QUOTERS = { jupiter: '_jupQuote', pancake: '_cakeQuote', uniswap: '_uniQuote', near: '_nearQuote', thorchain: '_thorQuote' };

  // Cotação de todas as rotas para mostrar enquanto a pessoa digita
  P.swapRoutes = async function ({ from, to, amount, max }) {
    const ctx = this._signer();
    const [A, B] = await Promise.all([this._asset(from), this._asset(to)]);
    if (A.asset === B.asset) throw err('Escolha ativos diferentes.');
    const inUnits = await this._swapIn(ctx, A, amount, max);
    const errors = [];
    const results = await Promise.all(Object.entries(QUOTERS).map(async ([id, fn]) => {
      try {
        const r = await withTimeout(this[fn](ctx, A, B, inUnits, true), 15000);
        return r ? { provider: id, name: NAMES[id], out: fmtUnits(r.out, B.decimals), raw: r.out, seconds: r.seconds } : null;
      } catch (e) { errors.push(e.friendly ? e.message : `${NAMES[id]}: indisponível agora`); return null; }
    }));
    const routes = results.filter(Boolean).sort((a, b) => (b.raw > a.raw ? 1 : b.raw < a.raw ? -1 : 0));
    const best = routes[0]?.raw || 0n;
    return { amountIn: fmtUnits(inUnits, A.decimals),
      routes: routes.map((r) => ({ ...r, raw: undefined, diffPct: best ? Number(((best - r.raw) * 10000n) / best) / 100 : 0 })),
      errors };
  };

  // Monta as transações EVM (aprovação do token, se preciso, + chamada) e confere saldo para a taxa
  P._buildEvmTxs = async function (ctx, A, steps, speed) {
    const n = EVM[A.net];
    return this._rpc(A.net, async (p) => {
      const fees = await this._evmFees(A.net, speed);
      let nonce = await p.getTransactionCount(ctx.evmAddress, 'pending');
      const txs = []; let gasTotal = 0n; let value = 0n;
      for (const s of steps) {
        let gas = s.gas;
        if (!gas) gas = ((await p.estimateGas({ from: ctx.evmAddress, to: s.to, data: s.data, value: s.value || 0n }).catch(() => s.fallbackGas || 250000n)) * 130n) / 100n;
        txs.push({ to: s.to, value: s.value || 0n, data: s.data, gasLimit: gas, nonce: nonce++, chainId: n.chainId, ...fees.req });
        gasTotal += gas; value += s.value || 0n;
      }
      const l1 = await this._l1Fee(A.net, p);
      const maxCost = gasTotal * fees.max + l1 * BigInt(txs.length) * 2n;
      const nat = await p.getBalance(ctx.evmAddress);
      if (nat < value + maxCost) throw err(`Você precisa de ~${fmtUnits(value + maxCost, 18)} ${n.native} na rede ${n.name} (valor + taxa).`);
      return { txs, likely: gasTotal * fees.likely + l1 * BigInt(txs.length) };
    });
  };

  // passos de aprovação quando o ativo de entrada é um token
  P._approveSteps = async function (ctx, A, spender, amount) {
    if (!A.token) return [];
    return this._rpc(A.net, async (p) => {
      const c = new ethers.Contract(A.token, ERC20, p);
      const [bal, allow] = await Promise.all([c.balanceOf(ctx.evmAddress), c.allowance(ctx.evmAddress, spender)]);
      if (bal < amount) throw err(`Saldo de ${A.sym} insuficiente.`);
      if (allow >= amount) return [];
      const steps = [];
      if (allow > 0n && A.net === 'ethereum' && A.sym === 'USDT') steps.push({ to: A.token, data: c.interface.encodeFunctionData('approve', [spender, 0n]), gas: 70000n });
      steps.push({ to: A.token, data: c.interface.encodeFunctionData('approve', [spender, amount]), gas: 80000n });
      return steps;
    });
  };

  // Transferência simples (usada pelo NEAR Intents: manda para o endereço de depósito)
  P._transferSteps = function (A, to, amount) {
    if (!A.token) return [{ to, value: amount, data: '0x', fallbackGas: 30000n }];
    const c = new ethers.Interface(ERC20);
    return [{ to: A.token, data: c.encodeFunctionData('transfer', [to, amount]), fallbackGas: 90000n }];
  };

  // Cotação final + transação pronta para a rota escolhida
  P.swapQuote = async function ({ from, to, amount, max, speed, provider }) {
    const ctx = this._signer();
    const [A, B] = await Promise.all([this._asset(from), this._asset(to)]);
    if (A.asset === B.asset) throw err('Escolha ativos diferentes.');
    if (!QUOTERS[provider]) throw err('Escolha uma rota.');
    let inUnits = await this._swapIn(ctx, A, amount, max);
    if (provider === 'thorchain' && A.decimals > 8) inUnits = scale(scale(inUnits, A.decimals, 8), 8, A.decimals);
    const dest = this._destFor(ctx, B);
    const deadline = BigInt(Math.floor(Date.now() / 1000) + 20 * 60);
    const swap = { provider, providerName: NAMES[provider], from: A.asset, to: B.asset, fromSym: A.sym, toSym: B.sym, fromNet: A.netName, toNet: B.netName,
      amountIn: fmtUnits(inUnits, A.decimals), dest, net: A.net };
    let steps = null, btcPlan = null, out, seconds, minOut, swapFee = null, solPrepared = null, solFee = 0n;

    if (provider === 'thorchain') {
      const r = await this._thorQuote(ctx, A, B, inUnits);
      if (!r) throw err('THORChain não tem esse par.');
      const q = r.q;
      if (!q.memo || !q.inbound_address) throw err('Cotação incompleta do THORChain. Tente de novo.');
      out = r.out; seconds = r.seconds; swapFee = fmtUnits(scale(BigInt(q.fees?.total || 0), 8, B.decimals), B.decimals);
      if (A.net === 'bitcoin') {
        if (Buffer.byteLength(q.memo) > 80) throw err('Instrução da troca grande demais para Bitcoin.');
        btcPlan = { outScript: bitcoin.address.toOutputScript(q.inbound_address, NET), extra: [{ script: bitcoin.payments.embed({ data: [Buffer.from(q.memo, 'utf8')] }).output }] };
      } else {
        if (!q.router) throw err('Cotação sem o contrato do THORChain. Tente de novo.');
        const router = ethers.getAddress(q.router);
        const data = new ethers.Interface(ROUTER).encodeFunctionData('depositWithExpiry',
          [ethers.getAddress(q.inbound_address), A.token || ethers.ZeroAddress, inUnits, q.memo, BigInt(q.expiry || Number(deadline))]);
        steps = [...await this._approveSteps(ctx, A, router, inUnits), { to: router, data, value: A.token ? 0n : inUnits, fallbackGas: 180000n }];
        if (steps.length > 1) steps[steps.length - 1].gas = 180000n;
      }
    } else if (provider === 'near') {
      const r = await this._nearQuote(ctx, A, B, inUnits, false);
      if (!r) throw err('NEAR Intents não tem esse par.');
      const dep = r.q.depositAddress;
      if (!dep) throw err('NEAR Intents não devolveu o endereço de depósito.');
      if (r.q.depositMemo) throw err('Essa rota pede memo, que a carteira não suporta.');
      if (BigInt(r.q.amountIn || inUnits) !== inUnits) throw err('NEAR Intents mudou o valor de entrada. Tente de novo.');
      out = r.out; seconds = r.seconds; minOut = BigInt(r.q.minAmountOut || 0);
      swap.depositAddress = dep;
      if (A.net === 'bitcoin') {
        let script;
        try { script = bitcoin.address.toOutputScript(dep, NET); } catch { throw err('Endereço de depósito inválido.'); }
        btcPlan = { outScript: script, extra: [] };
      } else if (A.net === 'solana') {
        const { PublicKey } = require('@solana/web3.js');
        let to; try { to = new PublicKey(dep); } catch { throw err('Endereço de depósito inválido.'); }
        const r2 = await this._solTransfer(ctx, { token: A.token, to, amountUnits: inUnits, max: false });
        solPrepared = { kind: 'swap-sol', ixs: r2.ixs }; solFee = r2.fee;
      } else {
        steps = this._transferSteps(A, ethers.getAddress(dep), inUnits);
        if (A.token) {
          const bal = await this._rpc(A.net, (p) => new ethers.Contract(A.token, ERC20, p).balanceOf(ctx.evmAddress));
          if (bal < inUnits) throw err(`Saldo de ${A.sym} insuficiente.`);
        }
      }
    } else if (provider === 'jupiter') {
      const r = await this._jupQuote(ctx, A, B, inUnits);
      if (!r) throw err('A Jupiter não tem rota para esse par.');
      out = r.out; seconds = r.seconds; minOut = BigInt(r.quote.otherAmountThreshold || 0);
      solPrepared = { kind: 'swap-jup', quote: r.quote }; solFee = 100000n;
    } else if (provider === 'uniswap') {
      const cfg = DEX.uniswap.nets[A.net];
      const r = await this._uniQuote(ctx, A, B, inUnits);
      if (!r) throw err('Uniswap não tem liquidez para esse par.');
      // confere na blockchain que os contratos são os da Uniswap para essa rede
      const ok = await this._rpc(A.net, async (p) => {
        const w = await new ethers.Contract(cfg.router, UNI_ROUTER, p).WETH9();
        return w.toLowerCase() === cfg.wrapped.toLowerCase();
      }).catch(() => false);
      if (!ok) throw err('Não consegui confirmar o contrato da Uniswap nessa rede. Troca cancelada por segurança.');
      out = r.out; seconds = r.seconds; minOut = (r.out * BigInt(10000 - DEX.slippageBps)) / 10000n;
      const ifc = new ethers.Interface(UNI_ROUTER);
      const tIn = A.token || cfg.wrapped, tOut = B.token || cfg.wrapped;
      const recipient = B.token ? ctx.evmAddress : ADDRESS_THIS;
      const call = r.route.single
        ? ifc.encodeFunctionData('exactInputSingle', [{ tokenIn: tIn, tokenOut: tOut, fee: r.route.fee, recipient, amountIn: inUnits, amountOutMinimum: minOut, sqrtPriceLimitX96: 0 }])
        : ifc.encodeFunctionData('exactInput', [{ path: r.route.path, recipient, amountIn: inUnits, amountOutMinimum: minOut }]);
      const calls = B.token ? [call] : [call, ifc.encodeFunctionData('unwrapWETH9', [minOut, ctx.evmAddress])];
      const data = ifc.encodeFunctionData('multicall', [deadline, calls]);
      steps = [...await this._approveSteps(ctx, A, cfg.router, inUnits), { to: cfg.router, data, value: A.token ? 0n : inUnits, fallbackGas: 300000n }];
      if (steps.length > 1) steps[steps.length - 1].gas = 300000n;
    } else if (provider === 'pancake') {
      const cfg = DEX.pancake.nets[A.net];
      const r = await this._cakeQuote(ctx, A, B, inUnits);
      if (!r) throw err('PancakeSwap não tem liquidez para esse par.');
      const ok = await this._rpc(A.net, async (p) => {
        const w = await new ethers.Contract(cfg.router, V2_ROUTER, p).WETH();
        return w.toLowerCase() === cfg.wrapped.toLowerCase();
      }).catch(() => false);
      if (!ok) throw err('Não consegui confirmar o contrato da PancakeSwap. Troca cancelada por segurança.');
      out = r.out; seconds = r.seconds; minOut = (r.out * BigInt(10000 - DEX.slippageBps)) / 10000n;
      const ifc = new ethers.Interface(V2_ROUTER);
      const path = r.route.path;
      const data = !A.token ? ifc.encodeFunctionData('swapExactETHForTokens', [minOut, path, ctx.evmAddress, deadline])
        : !B.token ? ifc.encodeFunctionData('swapExactTokensForETH', [inUnits, minOut, path, ctx.evmAddress, deadline])
          : ifc.encodeFunctionData('swapExactTokensForTokens', [inUnits, minOut, path, ctx.evmAddress, deadline]);
      steps = [...await this._approveSteps(ctx, A, cfg.router, inUnits), { to: cfg.router, data, value: A.token ? 0n : inUnits, fallbackGas: 250000n }];
      if (steps.length > 1) steps[steps.length - 1].gas = 250000n;
    }

    swap.expectedOut = fmtUnits(out, B.decimals);
    swap.minOut = minOut ? fmtUnits(minOut, B.decimals) : null;
    const id = crypto.randomUUID();
    let netFee, netFeeSym;
    if (solPrepared) {
      this.prepared.set(id, { ...solPrepared, acct: ctx.id, net: 'solana', t: Date.now(), swap });
      netFee = fmtUnits(solFee, 9); netFeeSym = 'SOL';
    } else if (btcPlan) {
      const plan = await this._planBtc(ctx, { ...btcPlan, amount: fmtUnits(inUnits, 8), max: false, speed });
      this.prepared.set(id, { ...plan, kind: 'swap-btc', swap });
      netFee = fmtUnits(plan.fee, 8); netFeeSym = 'BTC';
    } else {
      const built = await this._buildEvmTxs(ctx, A, steps, speed);
      this.prepared.set(id, { kind: 'swap-evm', acct: ctx.id, net: A.net, txs: built.txs, t: Date.now(), swap });
      netFee = fmtUnits(built.likely, 18); netFeeSym = EVM[A.net].native;
      swap.approve = built.txs.length > 1;
    }
    return { id, ...swap, netFee, netFeeSym, swapFee, swapFeeSym: B.sym, seconds,
      toleranceBps: provider === 'thorchain' ? THOR.toleranceBps : provider === 'near' ? NEAR.slippageBps : DEX.slippageBps, sameChainDex: ['uniswap', 'pancake', 'jupiter'].includes(provider) };
  };

  P._swapTrack = function (s) {
    if (s.provider === 'thorchain' || !s.provider) return `${THOR.tracker}/${s.hash.replace(/^0x/, '')}`;
    if (s.provider === 'near' && s.depositAddress) return `${NEAR.explorer}/${s.depositAddress}`;
    if (s.net === 'solana') return `${SOL.explorer}/tx/${s.hash}`;
    return s.net === 'bitcoin' || s.fromNet === 'Bitcoin' ? `https://mempool.space/tx/${s.hash}` : `${EVM[s.net || 'bsc'].explorer}/tx/${s.hash}`;
  };

  P.swapList = async function () {
    const ctx = this._ctx();
    const mine = this.cfg.swaps.filter((s) => s.acct === ctx.id).slice(0, 10);
    await Promise.all(mine.filter((s) => s.status === 'pending' && Date.now() / 1000 - s.time < 86400 * 3).map(async (s) => {
      try {
        if (s.provider === 'near') {
          const st = await this._near(`/status?depositAddress=${encodeURIComponent(s.depositAddress)}`);
          const v = st.status;
          if (v === 'SUCCESS') s.status = 'done';
          else if (v === 'REFUNDED') s.status = 'refunded';
          else if (v === 'FAILED') s.status = 'failed';
          s.stage = v === 'PROCESSING' ? 2 : v === 'KNOWN_DEPOSIT_TX' ? 1 : s.stage || 0;
        } else if (s.provider === 'jupiter') {
          const r = await this._sol((c) => c.getSignatureStatuses([s.hash]));
          const v = r.value[0];
          if (v && v.err) s.status = 'failed'; else if (v && (v.confirmationStatus === 'confirmed' || v.confirmationStatus === 'finalized')) s.status = 'done';
        } else if (s.provider === 'uniswap' || s.provider === 'pancake') {
          const rc = await this._rpc(s.net, (p) => p.getTransactionReceipt(s.hash));
          if (rc) s.status = rc.status === 1 ? 'done' : 'failed';
        } else {
          const st = await this._thor(`/thorchain/tx/status/${s.hash.replace(/^0x/, '').toUpperCase()}`);
          const g = st.stages || {};
          if ((st.out_txs || []).some((o) => /^REFUND/i.test(o.memo || ''))) s.status = 'refunded';
          else if (g.outbound_signed?.completed) s.status = 'done';
          s.stage = g.swap_finalised?.completed ? 3 : g.inbound_finalised?.completed ? 2 : g.inbound_observed?.completed ? 1 : 0;
        }
      } catch { /* ainda não visto */ }
    }));
    this._save();
    return mine.map((s) => ({ ...s, track: this._swapTrack(s) }));
  };
}

module.exports = { install, assetId };
