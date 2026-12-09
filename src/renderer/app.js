{
const api = window.api;
const NETS = [['bitcoin', 'Bitcoin'], ['bsc', 'BSC'], ['ethereum', 'Ethereum'], ['arbitrum', 'Arbitrum'], ['base', 'Base'], ['polygon', 'Polygon']];
const NETN = Object.fromEntries(NETS);
const IC = { BTC: 'ti-currency-bitcoin', BTCB: 'ti-currency-bitcoin', ETH: 'ti-currency-ethereum', BNB: 'ti-hexagon', POL: 'ti-polygon', USDT: 'ti-coin', USDC: 'ti-coin' };
const NAV = [['home', 'ti-home', 'Início'], ['send', 'ti-arrow-up-right', 'Enviar'], ['recv', 'ti-arrow-down-left', 'Receber'], ['hist', 'ti-history', 'Histórico'], ['cfg', 'ti-settings', 'Ajustes']];

const S = { screen: 'boot', v: 'home', ov: '', st: null, data: null, loading: false, homeNet: 'all',
  hist: null, histLoading: false, histNet: 'all', recvNet: 'bitcoin', recv: null,
  send: { i: -1, to: '', amt: '', max: false, speed: 1, busy: false, err: '' }, onb: { step: 'start' }, busy: false };

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const brl = (n) => (n == null ? '—' : n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 2 }));
const decOf = (sym) => (sym === 'BTC' || sym === 'BTCB' ? 8 : sym === 'USDT' || sym === 'USDC' ? 2 : 6);
const amt = (str, sym) => Number(str).toLocaleString('pt-BR', { maximumFractionDigits: decOf(sym) });
const hide = (v) => (S.st?.prefs?.hide ? '••••' : v);
const short = (a) => (a ? a.slice(0, 8) + '…' + a.slice(-6) : '');
const icon = (sym) => IC[sym] || 'ti-coin';

async function call(m, ...a) { const r = await api.call(m, ...a); if (!r.ok) throw new Error(r.error); return r.data; }

function normAmount(s) {
  s = String(s || '').trim().replace(/\s/g, '');
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  return /^\d*\.?\d+$/.test(s) ? s : null;
}

// ---------- Onboarding / desbloqueio ----------
function onb() {
  const o = S.onb;
  const wrap = (h) => `<div class="center"><div class="boxw"><div class="brand" style="justify-content:center;font-size:18px;padding-bottom:20px"><i class="ti ti-wallet" style="font-size:24px"></i>Carteira</div>${h}</div></div>`;
  if (o.step === 'start') return wrap(`<div class="card gl"><h2>Bem-vindo</h2><p class="mut sm">Uma carteira para Bitcoin e redes EVM (BSC, Ethereum, Arbitrum, Base e Polygon). A frase de recuperação fica criptografada só neste computador.</p>
    <div style="display:flex;flex-direction:column;gap:8px;margin-top:14px"><button class="btn pri" data-act="onb-new" style="height:38px"><i class="ti ti-plus"></i>Criar nova carteira</button>
    <button class="btn" data-act="onb-imp" style="height:38px"><i class="ti ti-download"></i>Importar frase de recuperação</button></div></div>`);
  const pwFields = `<div class="f"><label for="pw1">Senha deste computador</label><input class="in" id="pw1" type="password" autocomplete="new-password" placeholder="Mínimo 8 caracteres"></div>
    <div class="f"><label for="pw2">Repita a senha</label><input class="in" id="pw2" type="password" autocomplete="new-password"></div>`;
  if (o.step === 'pw') return wrap(`<div class="card gl"><h2>Crie uma senha</h2><p class="mut sm">Ela desbloqueia a carteira neste computador. Se esquecer, você recupera tudo com a frase de 12 palavras.</p>${pwFields}
    <div class="err" id="err"></div><div style="display:flex;gap:8px"><button class="btn" data-act="onb-back">Voltar</button><button class="btn pri sp" data-act="onb-pw">Continuar</button></div></div>`);
  if (o.step === 'words') return wrap(`<div class="card gl"><h2>Sua frase de recuperação</h2>
    <p class="warn"><i class="ti ti-alert-triangle"></i> Anote as 12 palavras em papel, na ordem. Quem tiver essa frase controla seu dinheiro. Nunca tire print nem mande para ninguém.</p>
    <div class="words">${o.phrase.split(' ').map((w, i) => `<div><span>${i + 1}</span>${esc(w)}</div>`).join('')}</div>
    <label class="sm" style="display:flex;gap:8px;align-items:center;margin:10px 0"><input type="checkbox" id="ck"> Anotei as 12 palavras em papel</label>
    <div class="err" id="err"></div><div style="display:flex;gap:8px"><button class="btn" data-act="onb-back">Voltar</button><button class="btn pri sp" data-act="onb-words">Continuar</button></div></div>`);
  if (o.step === 'check') return wrap(`<div class="card gl"><h2>Confirme a frase</h2><p class="mut sm">Digite as palavras pedidas para confirmar que anotou certo.</p>
    ${o.ask.map((n) => `<div class="f"><label for="w${n}">Palavra nº ${n + 1}</label><input class="in" id="w${n}" autocomplete="off" autocapitalize="off" spellcheck="false"></div>`).join('')}
    <div class="err" id="err"></div><div style="display:flex;gap:8px"><button class="btn" data-act="onb-showwords">Ver frase de novo</button><button class="btn pri sp" data-act="onb-check" ${S.busy ? 'disabled' : ''}>Criar carteira</button></div></div>`);
  if (o.step === 'imp') return wrap(`<div class="card gl"><h2>Importar carteira</h2><p class="mut sm">Funciona com frases da MetaMask, Trust, Exodus e outras (12 ou 24 palavras). Os endereços EVM serão os mesmos da MetaMask.</p>
    <div class="f"><label for="ph">Frase de recuperação</label><textarea class="in mono" id="ph" rows="4" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="palavra1 palavra2 palavra3 …"></textarea></div>
    ${pwFields}<div class="err" id="err"></div><div style="display:flex;gap:8px"><button class="btn" data-act="onb-back">Voltar</button><button class="btn pri sp" data-act="onb-import" ${S.busy ? 'disabled' : ''}>Importar</button></div></div>`);
  return '';
}

function unlockView() {
  return `<div class="center"><div class="boxw"><div class="brand" style="justify-content:center;font-size:18px;padding-bottom:20px"><i class="ti ti-wallet" style="font-size:24px"></i>Carteira</div>
  <div class="card gl"><h2>Desbloquear</h2><div class="f"><label for="upw">Senha</label><input class="in" id="upw" type="password" autocomplete="current-password" autofocus></div>
  <div class="err" id="err"></div><button class="btn pri" data-act="unlock" style="width:100%;height:38px" ${S.busy ? 'disabled' : ''}>${S.busy ? '<i class="ti ti-loader-2 spin"></i>Abrindo…' : 'Entrar'}</button>
  <p class="sm mut" style="margin:12px 0 0">Esqueceu a senha? Use “Remover carteira” em Ajustes depois de entrar, ou reinstale e importe a frase de 12 palavras.</p></div></div></div>`;
}

// ---------- Telas do app ----------
function shell(inner) {
  const nav = NAV.map(([k, i, t]) => `<button class="nav ${S.v === k ? 'on' : ''}" data-v="${k}"><i class="ti ${i}"></i>${t}</button>`).join('');
  return `<div class="app"><aside class="side"><div class="brand"><i class="ti ti-wallet" style="font-size:20px"></i>Carteira</div>${nav}
    <button class="nav lockb" data-act="lock"><i class="ti ti-lock"></i>Bloquear</button></aside>
  <main class="main"><div class="top"><div class="acc gl"><i class="ti ti-key" style="font-size:16px"></i><span>Carteira principal</span></div>
    <button class="btn sp" data-act="theme" aria-label="Trocar tema"><i class="ti ${S.st.prefs.theme === 'light' ? 'ti-moon' : 'ti-sun'}"></i></button>
    <button class="btn" data-act="lock" aria-label="Bloquear"><i class="ti ti-lock"></i></button></div>${inner}</main></div>
  <nav class="bar gl">${nav}</nav>`;
}

function home() {
  const d = S.data;
  if (!d) return `<section class="hero gl"><span class="mut sm">Saldo total</span><div class="tot skel"><i class="ti ti-loader-2 spin"></i></div><div class="sm mut">Buscando saldos nas 6 redes…</div></section>`;
  const vis = d.assets.filter((a) => a.num > 0);
  const tot = vis.reduce((s, a) => s + (a.brl || 0), 0);
  const prev = vis.reduce((s, a) => s + (a.brl && a.ch != null ? a.brl / (1 + a.ch / 100) : a.brl || 0), 0);
  const ch = prev > 0 ? ((tot - prev) / prev) * 100 : 0;
  const btc = vis.filter((a) => a.net === 'bitcoin').reduce((s, a) => s + a.num, 0);
  const btcBrl = vis.filter((a) => a.net === 'bitcoin').reduce((s, a) => s + (a.brl || 0), 0);
  const evm = vis.filter((a) => a.net !== 'bitcoin');
  const evmBrl = evm.reduce((s, a) => s + (a.brl || 0), 0);
  const nets = ['all', ...NETS.map((n) => n[0]).filter((n) => vis.some((a) => a.net === n))];
  if (!nets.includes(S.homeNet)) S.homeNet = 'all';
  const rows = vis.filter((a) => S.homeNet === 'all' || a.net === S.homeNet).sort((a, b) => (b.brl || 0) - (a.brl || 0));
  return `<section class="hero gl"><div style="display:flex;justify-content:space-between;align-items:center"><span class="mut sm">Saldo total</span>
    <div style="display:flex;gap:6px"><button class="btn" style="height:26px;padding:0 8px" data-act="refresh" aria-label="Atualizar"><i class="ti ti-refresh ${S.loading ? 'spin' : ''}"></i></button>
    <button class="btn" style="height:26px;padding:0 8px" data-act="hide" aria-label="Ocultar saldo"><i class="ti ${S.st.prefs.hide ? 'ti-eye-off' : 'ti-eye'}"></i></button></div></div>
    <div class="tot">${hide(brl(tot))}</div><div class="sm" style="color:${ch >= 0 ? 'var(--up)' : 'var(--down)'}">${ch >= 0 ? '+' : ''}${ch.toFixed(2).replace('.', ',')}% em 24h</div>
    <div class="mini"><div class="mc" style="background:rgba(var(--btc),.09);border:1px solid rgba(var(--btc),.2)"><div class="sm mut">Bitcoin</div><div style="font-weight:600">${hide(amt(btc, 'BTC') + ' BTC')}</div><div class="sm mut">${hide(brl(btcBrl))}</div></div>
    <div class="mc" style="background:rgba(var(--evm),.09);border:1px solid rgba(var(--evm),.2)"><div class="sm mut">Redes EVM</div><div style="font-weight:600">${hide(brl(evmBrl))}</div><div class="sm mut">${new Set(evm.map((a) => a.net)).size} redes com saldo</div></div></div>
    <div class="acts"><button class="btn" data-v="send"><i class="ti ti-arrow-up-right"></i>Enviar</button><button class="btn" data-v="recv"><i class="ti ti-arrow-down-left"></i>Receber</button><button class="btn" data-v="hist"><i class="ti ti-history"></i>Histórico</button></div></section>
  ${d.errors.length ? `<p class="warn" style="margin:10px 2px 0"><i class="ti ti-wifi-off"></i> Não consegui atualizar: ${d.errors.map((n) => NETN[n]).join(', ')}. <a href="#" data-act="refresh" style="color:inherit">Tentar de novo</a></p>` : ''}
  ${vis.length ? `<div class="chips">${nets.map((n) => `<button class="chip ${S.homeNet === n ? 'on' : ''}" data-hnet="${n}">${n === 'all' ? 'Todas' : NETN[n]}</button>`).join('')}</div>
  <div class="list gl">${rows.map((a) => `<div class="row"><div class="ic"><i class="ti ${icon(a.sym)}"></i></div><div><div style="font-weight:500">${esc(a.sym)}</div><div class="sm mut">${esc(a.netName)}</div></div>
    <div class="r"><div>${hide(amt(a.amount, a.sym))}</div><div class="sm mut">${hide(brl(a.brl))}</div></div></div>`).join('')}</div>`
  : d.errors.length ? `<div class="card gl" style="margin-top:16px;text-align:center"><i class="ti ti-wifi-off" style="font-size:28px" aria-hidden="true"></i><p style="margin:8px 0 4px">Não consegui carregar os saldos</p><p class="sm mut" style="margin:0 0 12px">Verifique a internet. Seus fundos continuam seguros na blockchain.</p><button class="btn pri" data-act="refresh">Tentar de novo</button></div>`
  : `<div class="card gl" style="margin-top:16px;text-align:center"><i class="ti ti-wallet" style="font-size:28px" aria-hidden="true"></i><p style="margin:8px 0 4px">Sua carteira está vazia</p><p class="sm mut" style="margin:0 0 12px">Receba BTC ou tokens nos seus endereços para começar.</p><button class="btn pri" data-v="recv">Ver meus endereços</button></div>`}`;
}

function sendView() {
  const d = S.data;
  if (!d) return `<h2>Enviar</h2><p class="mut">Carregando saldos…</p>`;
  const list = d.assets;
  const s = S.send;
  if (s.i < 0 || !list[s.i]) { s.i = Math.max(0, list.findIndex((a) => a.num > 0)); }
  const a = list[s.i];
  if (!a) return `<h2>Enviar</h2><p class="mut">Nenhum ativo disponível.</p>`;
  const isB = a.net === 'bitcoin';
  const n = s.max ? a.num : Number(normAmount(s.amt) || 0);
  const p = d.prices[a.sym]?.brl;
  return `<h2>Enviar</h2><div class="card gl">
  <div class="f"><label for="as">Ativo</label><select class="in" id="as">${list.map((x, i) => `<option value="${i}" ${i === s.i ? 'selected' : ''}>${esc(x.sym)} · ${esc(x.netName)} — saldo ${amt(x.amount, x.sym)}</option>`).join('')}</select></div>
  <div class="f"><label for="to">Endereço de destino (${isB ? 'Bitcoin' : esc(a.netName)})</label><input class="in mono" id="to" placeholder="${isB ? 'bc1q…' : '0x…'}" value="${esc(s.to)}" autocomplete="off" spellcheck="false"></div>
  <div class="f"><label for="amt">Quantidade</label><div style="display:flex;gap:6px"><input class="in" id="amt" inputmode="decimal" placeholder="0,00" value="${s.max ? 'Tudo (' + amt(a.amount, a.sym) + ')' : esc(s.amt)}" ${s.max ? 'readonly' : ''}>
    <button class="btn ${s.max ? 'pri' : ''}" data-act="max" style="height:40px">Máx</button></div><span class="sm mut" id="amtbrl">${p ? '≈ ' + brl(n * p) : ''}</span></div>
  <div class="f"><label>Velocidade da taxa</label><div class="seg">${['Econômica', 'Normal', 'Rápida'].map((t, i) => `<button data-speed="${i}" class="${i === s.speed ? 'on' : ''}">${t}</button>`).join('')}</div>
    <span class="sm mut">O valor exato da taxa aparece na revisão.</span></div>
  <div class="err" id="err">${esc(s.err)}</div>
  <button class="btn pri" data-act="review" style="width:100%;height:38px" ${s.busy ? 'disabled' : ''}>${s.busy ? '<i class="ti ti-loader-2 spin"></i>Calculando…' : 'Revisar envio'}</button></div>
  ${!isB && a.token ? `<p class="sm mut"><i class="ti ti-info-circle"></i> Para enviar ${esc(a.sym)} você precisa de um pouco de ${a.net === 'bsc' ? 'BNB' : a.net === 'polygon' ? 'POL' : 'ETH'} na rede ${esc(a.netName)} para a taxa.</p>` : ''}`;
}

function reviewDlg(r) {
  const pr = S.data.prices;
  const v = pr[r.sym] ? Number(r.amount) * pr[r.sym].brl : null;
  const f = pr[r.feeSym] ? Number(r.fee) * pr[r.feeSym].brl : null;
  return `<div class="ov"><div class="dlg gl"><h2>Confirmar envio</h2>
  <div class="kv"><span class="mut">Envia</span><b class="v">${amt(r.amount, r.sym)} ${esc(r.sym)}</b></div>
  <div class="kv"><span class="mut">Valor</span><span class="v">${brl(v)}</span></div>
  <div class="kv"><span class="mut">Rede</span><span class="v">${esc(r.netName)}</span></div>
  <div class="kv" style="align-items:flex-start"><span class="mut">Para</span><span class="v mono" style="font-size:12px">${esc(r.to)}</span></div>
  <div class="kv"><span class="mut">Taxa estimada</span><span class="v">${amt(r.fee, r.feeSym)} ${esc(r.feeSym)} ${f != null ? '· ' + brl(f) : ''}${r.rate ? `<br><span class="sm mut">${r.rate} sat/vB</span>` : ''}</span></div>
  ${v > 1000 ? '<p class="warn"><i class="ti ti-alert-triangle"></i> Valor alto: confira o endereço caractere por caractere. Envios não podem ser desfeitos.</p>' : '<p class="sm mut">Envios na blockchain não podem ser desfeitos.</p>'}
  <div class="err" id="err2"></div>
  <div style="display:flex;gap:8px;margin-top:8px"><button class="btn" data-act="close" style="flex:1">Cancelar</button><button class="btn pri" data-act="confirm" data-id="${esc(r.id)}" style="flex:1" ${S.busy ? 'disabled' : ''}>${S.busy ? '<i class="ti ti-loader-2 spin"></i>Enviando…' : 'Enviar agora'}</button></div></div></div>`;
}

function recvView() {
  const r = S.recv;
  const isB = S.recvNet === 'bitcoin';
  return `<h2>Receber</h2><div class="chips" style="margin-top:0">${NETS.map(([k, t]) => `<button class="chip ${S.recvNet === k ? 'on' : ''}" data-rnet="${k}">${t}</button>`).join('')}</div>
  <div class="card gl" style="text-align:center">${r ? `<div class="qr">${r.svg}</div><div class="sm mut" style="margin-bottom:8px">${isB ? 'Bitcoin · SegWit nativo (bc1q)' : esc(NETN[S.recvNet]) + ' · mesmo endereço em todas as redes EVM'}</div>
    <div class="addr mono">${esc(r.address)}</div><div style="margin-top:12px"><button class="btn" data-act="copy" data-text="${esc(r.address)}"><i class="ti ti-copy"></i>Copiar endereço</button></div>` : '<p class="mut"><i class="ti ti-loader-2 spin"></i></p>'}</div>
  <p class="sm mut">${isB ? 'Envie somente BTC na rede Bitcoin. A cada recebimento a carteira mostra um endereço novo (mais privacidade); os antigos continuam funcionando.'
    : `Envie somente ativos da rede ${esc(NETN[S.recvNet])}. Escolha essa mesma rede em quem for enviar.`}</p>`;
}

function histView() {
  const h = S.hist;
  const head = `<div style="display:flex;align-items:center"><h2>Histórico</h2><button class="btn sp" data-act="hist-reload" aria-label="Atualizar"><i class="ti ti-refresh ${S.histLoading ? 'spin' : ''}"></i></button></div>
  <div class="chips" style="margin-top:0">${[['all', 'Todas'], ...NETS].map(([k, t]) => `<button class="chip ${S.histNet === k ? 'on' : ''}" data-hinet="${k}">${t}</button>`).join('')}</div>`;
  if (!h) return head + `<p class="mut"><i class="ti ti-loader-2 spin"></i> Buscando transações…</p>`;
  const rows = h.items.filter((t) => S.histNet === 'all' || t.net === S.histNet);
  const dt = (s) => new Date(s * 1000).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  return head + `<div class="list gl">${rows.length ? rows.map((t, i) => `<div class="row click" data-act="open" data-url="${esc(t.url)}">
    <div class="ic"><i class="ti ${t.dir === 'in' ? 'ti-arrow-down-left' : 'ti-arrow-up-right'}"></i></div>
    <div><div style="font-weight:500">${t.dir === 'in' ? 'Recebido' : 'Enviado'} ${esc(t.sym)}</div><div class="sm mut">${esc(t.netName)} · ${dt(t.time)}${t.pending ? ' · <span class="warn">Pendente</span>' : ''}${t.failed ? ' · <span style="color:var(--down)">Falhou</span>' : ''}</div></div>
    <div class="r"><div style="color:${t.dir === 'in' ? 'var(--up)' : 'var(--ink)'}">${t.dir === 'in' ? '+' : '−'}${hide(amt(t.amount, t.sym))}</div><div class="sm mut"><i class="ti ti-external-link"></i></div></div></div>`).join('')
    : '<div class="row mut">Nenhuma transação aqui ainda.</div>'}</div>
  ${h.errors.length ? `<p class="warn">Não consegui carregar: ${h.errors.map((n) => NETN[n]).join(', ')}.</p>` : ''}
  ${h.bscNoKey && (S.histNet === 'all' || S.histNet === 'bsc') ? '<p class="sm mut"><i class="ti ti-info-circle"></i> Na BSC aparecem só os envios feitos por este app. Para ver tudo, adicione uma chave grátis da Etherscan em Ajustes.</p>' : ''}`;
}

function cfgView() {
  const p = S.st.prefs;
  const d = S.data;
  const toks = S.tokens || [];
  return `<h2>Ajustes</h2>
  <div class="card gl"><div class="sm mut" style="margin-bottom:4px">Seus endereços</div>
    <div class="kv"><span>EVM (todas as redes)</span><span class="v mono sm">${esc(short(S.st.evmAddress))} <button class="btn" style="height:24px;padding:0 6px" data-act="copy" data-text="${esc(S.st.evmAddress)}" aria-label="Copiar"><i class="ti ti-copy"></i></button></span></div>
    ${d ? `<div class="kv"><span>Bitcoin (atual)</span><span class="v mono sm">${esc(short(d.btcAddress))} <button class="btn" style="height:24px;padding:0 6px" data-act="copy" data-text="${esc(d.btcAddress)}" aria-label="Copiar"><i class="ti ti-copy"></i></button></span></div>` : ''}</div>

  <div class="card gl"><div class="sm mut" style="margin-bottom:4px">Hardware wallet</div>
    <div class="kv"><span><i class="ti ti-usb"></i> OneKey Pro e Classic</span><span class="mut sm">Chega na etapa 2</span></div></div>

  <div class="card gl"><div class="sm mut" style="margin-bottom:4px">Tokens adicionados</div>
    ${toks.length ? toks.map((t) => `<div class="kv"><span>${esc(t.symbol)} <span class="mut sm">· ${esc(NETN[t.net])}</span></span><span class="v"><span class="mono sm mut">${esc(short(t.address))}</span> <button class="btn" style="height:24px;padding:0 6px" data-act="rmtoken" data-net="${esc(t.net)}" data-addr="${esc(t.address)}" aria-label="Remover"><i class="ti ti-trash"></i></button></span></div>`).join('') : '<p class="sm mut" style="margin:4px 0">USDT, USDC e BTCB já vêm incluídos. Adicione outros pelo contrato.</p>'}
    <div style="display:flex;gap:6px;margin-top:10px;flex-wrap:wrap"><select class="in" id="tnet" style="width:130px">${NETS.slice(1).map(([k, t]) => `<option value="${k}">${t}</option>`).join('')}</select>
    <input class="in mono" id="taddr" placeholder="0x… contrato do token" style="flex:1;min-width:180px" spellcheck="false"><button class="btn" data-act="addtoken" style="height:40px">Adicionar</button></div><div class="err" id="terr"></div></div>

  <div class="card gl"><div class="sm mut" style="margin-bottom:4px">Preferências</div>
    <div class="kv"><span>Tema escuro</span><button class="sw ${p.theme === 'light' ? '' : 'on'}" data-act="theme" role="switch" aria-checked="${p.theme !== 'light'}" aria-label="Tema escuro"></button></div>
    <div class="kv"><span>Ocultar saldos</span><button class="sw ${p.hide ? 'on' : ''}" data-act="hide" role="switch" aria-checked="${!!p.hide}" aria-label="Ocultar saldos"></button></div>
    <div class="kv"><span>Bloquear sozinho após</span><select class="in" id="lockMin" style="width:120px;height:32px">${[1, 5, 15, 30].map((m) => `<option value="${m}" ${p.lockMin === m ? 'selected' : ''}>${m} min</option>`).join('')}</select></div>
    <div class="kv" style="flex-wrap:wrap"><span>Chave Etherscan <span class="sm mut">(opcional, histórico da BSC)</span></span><span style="display:flex;gap:6px;flex:1;min-width:220px"><input class="in mono" id="eskey" type="password" value="${esc(p.etherscanKey)}" placeholder="Cole a chave" style="height:32px;font-size:13px"><button class="btn" data-act="savekey">Salvar</button></span></div>
    <p class="sm mut" style="margin:6px 0 0"><a href="#" data-act="eskeys" style="color:inherit">Criar chave grátis no site da Etherscan</a></p></div>

  <div class="card gl"><div class="sm mut" style="margin-bottom:4px">Segurança</div>
    <div class="kv"><span>Ver frase de recuperação</span><button class="btn" data-act="seed">Mostrar</button></div>
    <div class="kv"><span>Trocar senha</span><button class="btn" data-act="pwdlg">Trocar</button></div>
    <div class="kv"><span>Remover carteira deste computador</span><button class="btn danger" data-act="rmdlg">Remover</button></div></div>
  <p class="sm mut">Carteira 1.0 · Endereços: BIP44 (EVM) e BIP84 (Bitcoin).</p>`;
}

function pwDlg(title, body, act, extra = '') {
  return `<div class="ov"><div class="dlg gl"><h2>${title}</h2>${body}
  <div class="f"><label for="dpw">Senha atual</label><input class="in" id="dpw" type="password" autocomplete="current-password"></div>${extra}
  <div class="err" id="err2"></div><div style="display:flex;gap:8px"><button class="btn" data-act="close" style="flex:1">Cancelar</button><button class="btn pri" data-act="${act}" style="flex:1">Continuar</button></div></div></div>`;
}

// ---------- Desenho e navegação ----------
function draw() {
  document.documentElement.dataset.t = S.st?.prefs?.theme === 'light' ? 'light' : '';
  const keep = document.activeElement?.id;
  let h = '';
  if (S.screen === 'onb') h = onb();
  else if (S.screen === 'unlock') h = unlockView();
  else if (S.screen === 'app') h = shell(({ home, send: sendView, recv: recvView, hist: histView, cfg: cfgView })[S.v]()) + S.ov;
  $('root').innerHTML = h;
  if (keep && $(keep) && !S.ov) $(keep).focus();
  if (S.screen === 'unlock' && $('upw')) $('upw').focus();
}

// redesenha sem apagar o que a pessoa está digitando numa janelinha
function soft() { if (!document.querySelector('.dlg input')) draw(); }

async function refresh() {
  if (S.loading) return;
  S.loading = true; soft();
  try { S.data = await call('overview'); } catch (e) { S.loading = false; if (/bloqueada/.test(e.message)) return toLock(); }
  S.loading = false; S.lastRefresh = Date.now(); soft();
}

async function loadHist() {
  S.histLoading = true; soft();
  try { S.hist = await call('history', 'all'); } catch (e) { S.hist = { items: [], errors: [], bscNoKey: false }; }
  S.histLoading = false; soft();
}

async function loadRecv() {
  S.recv = null; draw();
  const r = await api.receive(S.recvNet);
  S.recv = r.ok ? r.data : null; draw();
}

function go(v) {
  S.v = v; S.ov = '';
  if (v === 'hist' && !S.hist) loadHist();
  if (v === 'recv') loadRecv();
  if (v === 'cfg') call('listTokens').then((t) => { S.tokens = t; draw(); });
  draw(); scrollTo(0, 0);
}

async function toLock() {
  await call('lock').catch(() => {});
  Object.assign(S, { screen: 'unlock', data: null, hist: null, recv: null, ov: '', v: 'home', send: { i: -1, to: '', amt: '', max: false, speed: 1, busy: false, err: '' } });
  draw();
}

async function enterApp() {
  S.st = await call('status');
  S.screen = 'app'; S.v = 'home'; draw();
  refresh();
}

async function setPref(o) { S.st.prefs = await call('setPrefs', o); draw(); }

function showErr(id, msg) { const e = $(id); if (e) e.textContent = msg; }

// ---------- Ações ----------
const actions = {
  'onb-new': () => { S.onb = { step: 'pw', mode: 'new' }; draw(); },
  'onb-imp': () => { S.onb = { step: 'imp' }; draw(); },
  'onb-back': () => { S.onb = { step: S.onb.step === 'words' ? 'pw' : 'start', mode: S.onb.mode }; draw(); },
  'onb-pw': async () => {
    const a = $('pw1').value, b = $('pw2').value;
    if (a.length < 8) return showErr('err', 'A senha precisa ter pelo menos 8 caracteres.');
    if (a !== b) return showErr('err', 'As senhas não são iguais.');
    S.onb = { step: 'words', pw: a, phrase: await call('newMnemonic') }; draw();
  },
  'onb-words': () => {
    if (!$('ck').checked) return showErr('err', 'Marque a caixa depois de anotar as palavras.');
    const ask = []; while (ask.length < 3) { const n = Math.floor(Math.random() * 12); if (!ask.includes(n)) ask.push(n); }
    S.onb.step = 'check'; S.onb.ask = ask.sort((x, y) => x - y); draw();
  },
  'onb-showwords': () => { S.onb.step = 'words'; draw(); },
  'onb-check': async () => {
    const w = S.onb.phrase.split(' ');
    if (!S.onb.ask.every((n) => $('w' + n).value.trim().toLowerCase() === w[n])) return showErr('err', 'Alguma palavra não confere. Confira no papel.');
    S.busy = true; draw();
    try { await call('create', S.onb.phrase, S.onb.pw, false); S.onb = { step: 'start' }; S.busy = false; await enterApp(); }
    catch (e) { S.busy = false; draw(); showErr('err', e.message); }
  },
  'onb-import': async () => {
    const ph = $('ph').value, a = $('pw1').value, b = $('pw2').value;
    if (!(await call('validMnemonic', ph))) return showErr('err', 'Frase inválida. Confira as palavras, a ordem e a grafia.');
    if (a.length < 8) return showErr('err', 'A senha precisa ter pelo menos 8 caracteres.');
    if (a !== b) return showErr('err', 'As senhas não são iguais.');
    S.busy = true; draw();
    try { await call('create', ph, a, true); S.busy = false; await enterApp(); }
    catch (e) { S.busy = false; draw(); showErr('err', e.message); }
  },
  unlock: async () => {
    const pw = $('upw').value;
    if (!pw) return showErr('err', 'Digite a senha.');
    S.busy = true; draw();
    try { await call('unlock', pw); S.busy = false; await enterApp(); }
    catch (e) { S.busy = false; draw(); showErr('err', e.message); }
  },
  lock: () => toLock(),
  refresh: () => refresh(),
  hide: () => setPref({ hide: !S.st.prefs.hide }),
  theme: () => setPref({ theme: S.st.prefs.theme === 'light' ? 'dark' : 'light' }),
  max: () => { S.send.max = !S.send.max; S.send.err = ''; draw(); },
  review: async () => {
    const s = S.send, a = S.data.assets[s.i];
    s.to = $('to').value.trim();
    if (!s.to) { s.err = 'Informe o endereço de destino.'; return draw(); }
    const v = s.max ? null : normAmount(s.amt);
    if (!s.max && !(Number(v) > 0)) { s.err = 'Informe uma quantidade válida.'; return draw(); }
    s.err = ''; s.busy = true; draw();
    try {
      const r = await call('prepare', { net: a.net, token: a.token, to: s.to, amount: v, max: s.max, speed: s.speed });
      s.busy = false; S.ov = reviewDlg(r); S.review = r; draw();
    } catch (e) { s.busy = false; s.err = e.message; draw(); }
  },
  confirm: async (el) => {
    S.busy = true; S.ov = reviewDlg(S.review); draw();
    try {
      const r = await call('confirm', el.dataset.id);
      S.busy = false;
      S.ov = `<div class="ov"><div class="dlg gl" style="text-align:center"><i class="ti ti-circle-check" style="font-size:44px;color:var(--up)"></i><h2 style="margin:8px 0 4px">Enviado</h2>
        <p class="sm mut">${amt(S.review.amount, S.review.sym)} ${esc(S.review.sym)} a caminho na rede ${esc(S.review.netName)}.</p>
        <p class="mono sm mut" style="word-break:break-all">${esc(r.hash)}</p>
        <div style="display:flex;gap:8px;justify-content:center"><button class="btn" data-act="open" data-url="${esc(r.url)}"><i class="ti ti-external-link"></i>Ver no explorador</button><button class="btn pri" data-act="sent-done">Ok</button></div></div></div>`;
      S.send = { i: S.send.i, to: '', amt: '', max: false, speed: 1, busy: false, err: '' };
      draw();
    } catch (e) { S.busy = false; S.ov = reviewDlg(S.review); draw(); showErr('err2', e.message); }
  },
  'sent-done': () => { S.ov = ''; S.hist = null; go('hist'); setTimeout(refresh, 4000); },
  close: () => { S.ov = ''; S.busy = false; draw(); },
  copy: async (el) => { await api.copy(el.dataset.text); const old = el.innerHTML; el.innerHTML = '<i class="ti ti-check"></i>' + (old.includes('Copiar') ? 'Copiado' : ''); setTimeout(() => { if (el.isConnected) el.innerHTML = old; }, 1500); },
  open: (el) => api.open(el.dataset.url),
  'hist-reload': () => loadHist(),
  eskeys: () => api.openEtherscanKeys(),
  savekey: async () => { await setPref({ etherscanKey: $('eskey').value.trim() }); S.hist = null; },
  addtoken: async () => {
    const net = $('tnet').value, addr = $('taddr').value.trim();
    if (!addr) return showErr('terr', 'Cole o endereço do contrato.');
    try { await call('addToken', net, addr); S.tokens = await call('listTokens'); draw(); refresh(); }
    catch (e) { showErr('terr', e.message); }
  },
  rmtoken: async (el) => { await call('removeToken', el.dataset.net, el.dataset.addr); S.tokens = await call('listTokens'); draw(); refresh(); },
  seed: () => { S.ov = pwDlg('Ver frase de recuperação', '<p class="warn"><i class="ti ti-alert-triangle"></i> Confira se ninguém está vendo sua tela.</p>', 'seed-show'); draw(); $('dpw').focus(); },
  'seed-show': async () => {
    try {
      const ph = await call('revealSeed', $('dpw').value);
      S.ov = `<div class="ov"><div class="dlg gl"><h2>Frase de recuperação</h2><div class="words">${ph.split(' ').map((w, i) => `<div><span>${i + 1}</span>${esc(w)}</div>`).join('')}</div><button class="btn pri" data-act="close" style="width:100%">Fechar</button></div></div>`;
      draw();
    } catch (e) { showErr('err2', e.message); }
  },
  pwdlg: () => { S.ov = pwDlg('Trocar senha', '', 'pw-save', `<div class="f"><label for="npw1">Nova senha</label><input class="in" id="npw1" type="password" autocomplete="new-password"></div><div class="f"><label for="npw2">Repita a nova senha</label><input class="in" id="npw2" type="password" autocomplete="new-password"></div>`); draw(); $('dpw').focus(); },
  'pw-save': async () => {
    const a = $('npw1').value, b = $('npw2').value;
    if (a !== b) return showErr('err2', 'As senhas novas não são iguais.');
    try { await call('changePassword', $('dpw').value, a); S.ov = ''; draw(); } catch (e) { showErr('err2', e.message); }
  },
  rmdlg: () => { S.ov = pwDlg('Remover carteira', '<p class="warn"><i class="ti ti-alert-triangle"></i> Isso apaga a carteira deste computador. Sem a frase de 12 palavras anotada, o dinheiro fica perdido para sempre.</p>', 'rm-go', '<div class="f"><label for="cf">Digite APAGAR para confirmar</label><input class="in" id="cf" autocomplete="off"></div>'); draw(); $('dpw').focus(); },
  'rm-go': async () => {
    if ($('cf').value.trim() !== 'APAGAR') return showErr('err2', 'Digite APAGAR para confirmar.');
    try { await call('removeWallet', $('dpw').value); S.st = await call('status'); Object.assign(S, { screen: 'onb', onb: { step: 'start' }, ov: '', data: null, hist: null }); draw(); }
    catch (e) { showErr('err2', e.message); }
  },
};

document.addEventListener('click', (e) => {
  const t = e.target.closest('[data-v],[data-act],[data-hnet],[data-hinet],[data-rnet],[data-speed]');
  if (!t) { if (e.target.classList.contains('ov') && !S.busy) actions.close(); return; }
  if (t.tagName === 'A') e.preventDefault();
  if (t.dataset.v) return go(t.dataset.v);
  if (t.dataset.hnet) { S.homeNet = t.dataset.hnet; return draw(); }
  if (t.dataset.hinet) { S.histNet = t.dataset.hinet; return draw(); }
  if (t.dataset.rnet) { S.recvNet = t.dataset.rnet; return loadRecv(); }
  if (t.dataset.speed) { S.send.speed = +t.dataset.speed; return draw(); }
  const f = actions[t.dataset.act];
  if (f && !t.disabled) f(t);
});

document.addEventListener('input', (e) => {
  const id = e.target.id;
  if (id === 'to') S.send.to = e.target.value;
  if (id === 'amt' && !S.send.max) {
    S.send.amt = e.target.value;
    const a = S.data?.assets[S.send.i], p = a && S.data.prices[a.sym]?.brl;
    if ($('amtbrl') && p) $('amtbrl').textContent = '≈ ' + brl(Number(normAmount(e.target.value) || 0) * p);
  }
});

document.addEventListener('change', (e) => {
  if (e.target.id === 'as') { S.send.i = +e.target.value; S.send.amt = ''; S.send.max = false; S.send.err = ''; draw(); }
  if (e.target.id === 'lockMin') setPref({ lockMin: +e.target.value });
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && S.ov && !S.busy) return actions.close();
  if (e.key !== 'Enter' || e.target.tagName === 'TEXTAREA') return;
  if (e.target.id === 'upw') actions.unlock();
  else if (e.target.id === 'dpw' || e.target.id === 'npw2' || e.target.id === 'cf') { const b = document.querySelector('.dlg .btn.pri'); if (b) b.click(); }
});

// Bloqueio automático por inatividade
let lastAct = Date.now();
['mousemove', 'keydown', 'click', 'wheel'].forEach((ev) => document.addEventListener(ev, () => { lastAct = Date.now(); }, { passive: true }));
setInterval(() => {
  if (S.screen !== 'app' || S.busy) return;
  if (Date.now() - lastAct > (S.st.prefs.lockMin || 5) * 60000) toLock();
  else if (S.v === 'home' && Date.now() - (S.lastRefresh || 0) > 90000) { S.lastRefresh = Date.now(); refresh(); }
}, 15000);

(async () => {
  S.st = await call('status');
  S.screen = S.st.exists ? (S.st.unlocked ? 'app' : 'unlock') : 'onb';
  draw();
  if (S.screen === 'app') refresh();
})();
}
