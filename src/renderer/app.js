{
const api = window.api;
const NETS = [['bitcoin', 'Bitcoin'], ['bsc', 'BSC'], ['ethereum', 'Ethereum'], ['arbitrum', 'Arbitrum'], ['base', 'Base'], ['polygon', 'Polygon'], ['solana', 'Solana']];
const EVM_NETS = NETS.filter(([k]) => k !== 'bitcoin' && k !== 'solana');
const NETN = Object.fromEntries(NETS);
const IC = { BTC: 'ti-currency-bitcoin', BTCB: 'ti-currency-bitcoin', ETH: 'ti-currency-ethereum', BNB: 'ti-hexagon', POL: 'ti-polygon', USDT: 'ti-coin', USDC: 'ti-coin', SOL: 'ti-currency-solana' };
const NAV = [['home', 'ti-home', 'Início'], ['send', 'ti-arrow-up-right', 'Enviar'], ['recv', 'ti-arrow-down-left', 'Receber'],
  ['swap', 'ti-arrows-exchange', 'Trocar'], ['dca', 'ti-repeat', 'Robô'], ['hist', 'ti-history', 'Histórico'], ['cfg', 'ti-settings', 'Ajustes']];
const blankSend = () => ({ i: -1, to: '', amt: '', max: false, speed: 1, busy: false, err: '' });
const blankSwap = () => ({ from: null, to: null, amt: '', max: false, routes: null, routesBusy: false, route: null, showAll: false, busy: false, err: '' });

const S = { screen: 'boot', v: 'home', ov: '', st: null, data: null, loading: false, homeNet: 'all',
  hist: null, histLoading: false, histNet: 'all', recvNet: null, recv: null,
  send: blankSend(), swap: blankSwap(), swapAssets: null, swaps: null, onb: { step: 'start' }, add: null, busy: false, update: null, version: '' };

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const brl = (n) => (n == null || isNaN(n) ? '—' : n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 2 }));
const decOf = (sym) => (sym === 'BTC' || sym === 'BTCB' ? 8 : sym === 'USDT' || sym === 'USDC' ? 2 : 6);
const amt = (str, sym) => Number(str).toLocaleString('pt-BR', { maximumFractionDigits: decOf(sym) });
const hide = (v) => (S.st?.prefs?.hide ? '••••' : v);
const short = (a) => (a ? a.slice(0, 8) + '…' + a.slice(-6) : '');
const icon = (sym) => IC[sym] || 'ti-coin';
const addrLabel = (a) => (a?.addrName || `Endereço ${(a?.idx || 0) + 1}`);
const cur = () => S.st?.accounts?.find((a) => a.id === S.st.active);
const isWatch = () => cur()?.type === 'watch';
const price = (sym) => S.data?.prices?.[sym]?.brl;
const mins = (s) => (s > 0 ? (s < 60 ? `~${Math.round(s)} s` : `~${Math.round(s / 60)} min`) : '—');

async function call(m, ...a) { const r = await api.call(m, ...a); if (!r.ok) throw new Error(r.error); return r.data; }

function normAmount(s) {
  s = String(s || '').trim().replace(/\s/g, '');
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  return /^\d*\.?\d+$/.test(s) ? s : null;
}

const pwFields = `<div class="f"><label for="pw1">Senha deste computador</label><input class="in" id="pw1" type="password" autocomplete="new-password" placeholder="Mínimo 8 caracteres"></div>
  <div class="f"><label for="pw2">Repita a senha</label><input class="in" id="pw2" type="password" autocomplete="new-password"></div>`;
const watchFields = `<div class="f"><label for="wname">Nome</label><input class="in" id="wname" placeholder="OneKey Pro" maxlength="40"></div>
  <div class="f"><label for="wevm">Endereço EVM (opcional)</label><input class="in mono" id="wevm" placeholder="0x…" spellcheck="false" autocomplete="off"></div>
  <div class="f"><label for="wbtc">Bitcoin: endereço bc1… ou chave zpub (opcional)</label><input class="in mono" id="wbtc" placeholder="bc1q… ou zpub…" spellcheck="false" autocomplete="off"></div>
  <div class="f"><label for="wsol">Endereço Solana (opcional)</label><input class="in mono" id="wsol" placeholder="Ex.: HAgk14…" spellcheck="false" autocomplete="off"></div>
  <p class="sm mut" style="margin-top:-4px">A zpub mostra o saldo de todos os endereços Bitcoin da carteira. Na OneKey ela fica em Conta → Exportar chave pública.</p>`;
const words = (ph) => `<div class="words">${ph.split(' ').map((w, i) => `<div><span>${i + 1}</span>${esc(w)}</div>`).join('')}</div>`;
const pickAsk = () => { const a = []; while (a.length < 3) { const n = Math.floor(Math.random() * 12); if (!a.includes(n)) a.push(n); } return a.sort((x, y) => x - y); };
const askFields = (ask) => ask.map((n) => `<div class="f"><label for="w${n}">Palavra nº ${n + 1}</label><input class="in" id="w${n}" autocomplete="off" autocapitalize="off" spellcheck="false"></div>`).join('');

// ---------- Onboarding / desbloqueio ----------
function onb() {
  const o = S.onb;
  const wrap = (h) => `<div class="center"><div class="boxw"><div class="brand" style="justify-content:center;font-size:18px;padding-bottom:20px"><i class="ti ti-wallet" style="font-size:24px"></i>Carteira</div>${h}</div></div>`;
  const nav = (act, label) => `<div class="err" id="err"></div><div style="display:flex;gap:8px"><button class="btn" data-act="onb-back">Voltar</button><button class="btn pri sp" data-act="${act}" ${S.busy ? 'disabled' : ''}>${label}</button></div>`;
  if (o.step === 'start') return wrap(`<div class="card gl"><h2>Bem-vindo</h2><p class="mut sm">Uma carteira para Bitcoin e redes EVM (BSC, Ethereum, Arbitrum, Base e Polygon). As frases de recuperação ficam criptografadas só neste computador.</p>
    <div style="display:flex;flex-direction:column;gap:8px;margin-top:14px"><button class="btn pri" data-act="onb-new" style="height:38px"><i class="ti ti-plus"></i>Criar nova carteira</button>
    <button class="btn" data-act="onb-imp" style="height:38px"><i class="ti ti-download"></i>Importar frase de recuperação</button>
    <button class="btn" data-act="onb-watch" style="height:38px"><i class="ti ti-eye"></i>Só acompanhar endereços</button></div></div>`);
  if (o.step === 'pw') return wrap(`<div class="card gl"><h2>Crie uma senha</h2><p class="mut sm">Ela desbloqueia a carteira neste computador. Se esquecer, você recupera tudo com a frase de 12 palavras.</p>${pwFields}${nav('onb-pw', 'Continuar')}</div>`);
  if (o.step === 'words') return wrap(`<div class="card gl"><h2>Sua frase de recuperação</h2>
    <p class="warn"><i class="ti ti-alert-triangle"></i> Anote as 12 palavras em papel, na ordem. Quem tiver essa frase controla seu dinheiro. Nunca tire print nem mande para ninguém.</p>
    ${words(o.phrase)}<label class="sm" style="display:flex;gap:8px;align-items:center;margin:10px 0"><input type="checkbox" id="ck"> Anotei as 12 palavras em papel</label>${nav('onb-words', 'Continuar')}</div>`);
  if (o.step === 'check') return wrap(`<div class="card gl"><h2>Confirme a frase</h2><p class="mut sm">Digite as palavras pedidas para confirmar que anotou certo.</p>${askFields(o.ask)}
    <div class="err" id="err"></div><div style="display:flex;gap:8px"><button class="btn" data-act="onb-showwords">Ver frase de novo</button><button class="btn pri sp" data-act="onb-check" ${S.busy ? 'disabled' : ''}>Criar carteira</button></div></div>`);
  if (o.step === 'imp') return wrap(`<div class="card gl"><h2>Importar carteira</h2><p class="mut sm">Funciona com frases da MetaMask, Trust, Exodus e outras (12 ou 24 palavras). Os endereços EVM serão os mesmos da MetaMask.</p>
    <div class="f"><label for="ph">Frase de recuperação</label><textarea class="in mono" id="ph" rows="4" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="palavra1 palavra2 palavra3 …"></textarea></div>
    ${pwFields}${nav('onb-import', 'Importar')}</div>`);
  if (o.step === 'watch') return wrap(`<div class="card gl"><h2>Só acompanhar</h2><p class="mut sm">Veja saldo e histórico de qualquer endereço, sem poder enviar. Bom para acompanhar a OneKey ou outra carteira.</p>
    ${watchFields}${pwFields}${nav('onb-watchgo', 'Adicionar')}</div>`);
  return '';
}

function unlockView() {
  return `<div class="center"><div class="boxw"><div class="brand" style="justify-content:center;font-size:18px;padding-bottom:20px"><i class="ti ti-wallet" style="font-size:24px"></i>Carteira</div>
  <div class="card gl"><h2>Desbloquear</h2><div class="f"><label for="upw">Senha</label><input class="in" id="upw" type="password" autocomplete="current-password" autofocus></div>
  <div class="err" id="err"></div><button class="btn pri" data-act="unlock" style="width:100%;height:38px" ${S.busy ? 'disabled' : ''}>${S.busy ? '<i class="ti ti-loader-2 spin"></i>Abrindo…' : 'Entrar'}</button>
  <p class="sm mut" style="margin:12px 0 0">Esqueceu a senha? Reinstale e importe de novo usando as frases de 12 palavras.</p></div></div></div>`;
}

// ---------- Moldura do app ----------
function shell(inner) {
  const nav = NAV.map(([k, i, t]) => `<button class="nav ${S.v === k ? 'on' : ''}" data-v="${k}"><i class="ti ${i}"></i>${t}</button>`).join('');
  const a = cur();
  return `<div class="app"><aside class="side"><div class="brand"><i class="ti ti-wallet" style="font-size:20px"></i>Carteira</div>${nav}
    <button class="nav lockb" data-act="lock"><i class="ti ti-lock"></i>Bloquear</button></aside>
  <main class="main"><div class="top"><button class="acc" data-act="accounts"><span class="ic"><i class="ti ${a?.type === 'watch' ? 'ti-eye' : 'ti-wallet'}"></i></span><span style="text-align:left"><span class="an">${esc(a?.name || 'Carteira')} <i class="ti ti-chevron-down mut"></i></span><span class="sm mut">${a?.type === 'watch' ? 'Só visualização' : `${esc(addrLabel(a))} · ${esc(short(S.st.evmAddress || S.st.solAddress || ''))}`}</span></span></button>
    <button class="btn sp" data-act="theme" aria-label="Trocar tema"><i class="ti ${S.st.prefs.theme === 'light' ? 'ti-moon' : 'ti-sun'}"></i></button>
    <button class="btn" data-act="lock" aria-label="Bloquear"><i class="ti ti-lock"></i></button></div>
    ${updBanner()}${S.update && !S.auto ? `<div class="card gl" style="display:flex;align-items:center;gap:10px;padding:10px 14px"><i class="ti ti-download"></i><span>Nova versão ${esc(S.update.version)} disponível</span><button class="btn pri sp" data-act="open" data-url="${esc(S.update.url)}">Baixar</button><button class="btn" data-act="upd-hide" aria-label="Fechar"><i class="ti ti-x"></i></button></div>` : ''}
    ${inner}</main></div>
  <nav class="bar gl">${nav}</nav>`;
}

const watchNotice = (what) => `<div class="card gl" style="text-align:center"><i class="ti ti-eye" style="font-size:28px" aria-hidden="true"></i><p style="margin:8px 0 4px">Carteira só de visualização</p>
  <p class="sm mut" style="margin:0 0 12px">“${esc(cur()?.name)}” serve só para acompanhar saldos. Para ${what}, troque para uma carteira com frase.</p><button class="btn" data-act="accounts">Trocar de carteira</button></div>`;

const brlShort = (n) => (n >= 10000 ? 'R$ ' + (n / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + ' mil' : brl(n));

// Mini gráfico do saldo: guarda um ponto por hora neste computador (7 dias), só com saldos reais
function spark(tot, good) {
  const key = 'spk:' + (cur()?.id || '') + ':' + (cur()?.idx || 0);
  let arr = [];
  try { arr = JSON.parse(localStorage.getItem(key) || '[]'); } catch { arr = []; }
  const now = Date.now();
  if (good && tot >= 0 && (!arr.length || now - arr[arr.length - 1][0] > 3600e3)) {
    arr.push([now, tot]); arr = arr.filter((x) => now - x[0] < 7 * 864e5).slice(-168);
    try { localStorage.setItem(key, JSON.stringify(arr)); } catch { /* sem armazenamento */ }
  } else if (good && arr.length) arr[arr.length - 1][1] = tot;
  if (arr.length < 3) return '';
  const v = arr.map((x) => x[1]); const lo = Math.min(...v), hi = Math.max(...v), r = hi - lo || 1;
  return v.map((y, i) => `${((i / (v.length - 1)) * 300).toFixed(1)},${(36 - ((y - lo) / r) * 32).toFixed(1)}`).join(' ');
}

// ---------- Início ----------
function home() {
  const d = S.data;
  if (!d) return `<section class="hero gl"><span class="mut sm">Saldo total</span><div class="tot skel"><i class="ti ti-loader-2 spin"></i></div><div class="sm mut">Buscando saldos…</div></section>`;
  const vis = d.assets.filter((a) => a.num > 0);
  const tot = vis.reduce((s, a) => s + (a.brl || 0), 0);
  const prev = vis.reduce((s, a) => s + (a.brl && a.ch != null ? a.brl / (1 + a.ch / 100) : a.brl || 0), 0);
  const ch = prev > 0 ? ((tot - prev) / prev) * 100 : 0;
  const sum = (f) => vis.filter(f).reduce((s, a) => s + (a.brl || 0), 0);
  const groups = [
    d.nets.includes('bitcoin') && ['Bitcoin', '--btc', sum((a) => a.net === 'bitcoin')],
    d.evmAddress && ['EVM', '--evm', sum((a) => a.net !== 'bitcoin' && a.net !== 'solana')],
    d.solAddress && ['Solana', '--hw', sum((a) => a.net === 'solana')],
  ].filter(Boolean);
  const nets = ['all', ...NETS.map((n) => n[0]).filter((n) => vis.some((a) => a.net === n))];
  const pts = spark(tot, d.errors.length === 0);
  if (!nets.includes(S.homeNet)) S.homeNet = 'all';
  const rows = vis.filter((a) => S.homeNet === 'all' || a.net === S.homeNet).sort((a, b) => (b.brl || 0) - (a.brl || 0));
  const acts = d.watch ? [['recv', 'ti-arrow-down-left', 'Receber'], ['hist', 'ti-history', 'Histórico']]
    : [['send', 'ti-arrow-up-right', 'Enviar'], ['recv', 'ti-arrow-down-left', 'Receber'], ['swap', 'ti-arrows-exchange', 'Trocar']];
  return `<section class="hero gl"><div style="display:flex;justify-content:space-between;align-items:center"><span class="mut sm">Saldo total</span>
    <div style="display:flex;gap:6px"><button class="btn" style="height:26px;padding:0 8px" data-act="refresh" aria-label="Atualizar"><i class="ti ti-refresh ${S.loading ? 'spin' : ''}"></i></button>
    <button class="btn" style="height:26px;padding:0 8px" data-act="hide" aria-label="Ocultar saldo"><i class="ti ${S.st.prefs.hide ? 'ti-eye-off' : 'ti-eye'}"></i></button></div></div>
    <div class="tot">${hide(brl(tot))}</div><div class="sm" style="color:${ch >= 0 ? 'var(--up)' : 'var(--down)'}">${ch >= 0 ? '+' : ''}${ch.toFixed(2).replace('.', ',')}% em 24h</div>
    ${pts && !S.st.prefs.hide ? `<svg class="spk" viewBox="0 0 300 40" preserveAspectRatio="none" aria-hidden="true"><polyline points="${pts}"/></svg>` : ''}
    <div class="mini" style="grid-template-columns:repeat(${groups.length || 1},minmax(0,1fr))">${groups.map(([t, c, v]) => `<div class="mc" style="background:rgba(var(${c}),.09)"><div class="sm mut">${t}</div><div style="font-weight:500">${hide(brlShort(v))}</div></div>`).join('')}</div>
    <div class="acts">${acts.map(([v, i, t]) => `<button class="btn" data-v="${v}"><i class="ti ${i}"></i>${t}</button>`).join('')}</div></section>
  ${d.errors.length ? `<p class="warn" style="margin:10px 2px 0"><i class="ti ti-wifi-off"></i> Não consegui atualizar: ${d.errors.map((n) => NETN[n]).join(', ')}. <a href="#" data-act="refresh" style="color:inherit">Tentar de novo</a></p>` : ''}
  ${vis.length ? `<div class="lh"><span style="font-weight:500">Ativos</span><select class="chip on2" id="hnet" aria-label="Filtrar por rede">${nets.map((n) => `<option value="${n}" ${S.homeNet === n ? 'selected' : ''}>${n === 'all' ? 'Todas as redes' : NETN[n]}</option>`).join('')}</select></div>
  <div class="list gl">${rows.map((a) => `<div class="row"><div class="ic"><i class="ti ${icon(a.sym)}"></i></div><div><div style="font-weight:500">${esc(a.sym)}</div><div class="sm mut">${esc(a.netName)}</div></div>
    <div class="r"><div>${hide(amt(a.amount, a.sym))}</div><div class="sm mut">${hide(brl(a.brl))}</div></div></div>`).join('')}</div>`
  : d.errors.length && d.errors.length === d.nets.length ? `<div class="card gl" style="margin-top:16px;text-align:center"><i class="ti ti-wifi-off" style="font-size:28px" aria-hidden="true"></i><p style="margin:8px 0 4px">Não consegui carregar os saldos</p><p class="sm mut" style="margin:0 0 12px">Verifique a internet. Seus fundos continuam seguros na blockchain.</p><button class="btn pri" data-act="refresh">Tentar de novo</button></div>`
  : `<div class="card gl" style="margin-top:16px;text-align:center"><i class="ti ti-wallet" style="font-size:28px" aria-hidden="true"></i><p style="margin:8px 0 4px">${d.watch ? 'Nenhum saldo nesses endereços' : 'Sua carteira está vazia'}</p><p class="sm mut" style="margin:0 0 12px">${d.watch ? 'Assim que houver saldo ele aparece aqui.' : 'Receba BTC ou tokens nos seus endereços para começar.'}</p><button class="btn pri" data-v="recv">Ver endereços</button></div>`}`;
}

// ---------- Enviar ----------
function sendView() {
  if (isWatch()) return `<h2>Enviar</h2>` + watchNotice('enviar');
  const d = S.data;
  if (!d) return `<h2>Enviar</h2><p class="mut">Carregando saldos…</p>`;
  const list = d.assets;
  const s = S.send;
  if (s.i < 0 || !list[s.i]) s.i = Math.max(0, list.findIndex((a) => a.num > 0));
  const a = list[s.i];
  if (!a) return `<h2>Enviar</h2><p class="mut">Nenhum ativo disponível.</p>`;
  const isB = a.net === 'bitcoin';
  const n = s.max ? a.num : Number(normAmount(s.amt) || 0);
  const p = price(a.sym);
  return `<h2>Enviar</h2><div class="card gl">
  <div class="f"><label for="as">Ativo</label><select class="in" id="as">${list.map((x, i) => `<option value="${i}" ${i === s.i ? 'selected' : ''}>${esc(x.sym)} · ${esc(x.netName)} — saldo ${amt(x.amount, x.sym)}</option>`).join('')}</select></div>
  <div class="f"><label for="to">Endereço de destino (${isB ? 'Bitcoin' : esc(a.netName)})</label><input class="in mono" id="to" placeholder="${isB ? 'bc1q…' : a.net === 'solana' ? 'Endereço Solana' : '0x…'}" value="${esc(s.to)}" autocomplete="off" spellcheck="false"></div>
  <div class="f"><label for="amt">Quantidade</label><div style="display:flex;gap:6px"><input class="in" id="amt" inputmode="decimal" placeholder="0,00" value="${s.max ? 'Tudo (' + amt(a.amount, a.sym) + ')' : esc(s.amt)}" ${s.max ? 'readonly' : ''}>
    <button class="btn ${s.max ? 'pri' : ''}" data-act="max" style="height:40px">Máx</button></div><span class="sm mut" id="amtbrl">${p ? '≈ ' + brl(n * p) : ''}</span></div>
  <div class="f"><label>Velocidade da taxa</label><div class="seg">${['Econômica', 'Normal', 'Rápida'].map((t, i) => `<button data-speed="${i}" class="${i === s.speed ? 'on' : ''}">${t}</button>`).join('')}</div>
    <span class="sm mut">O valor exato da taxa aparece na revisão.</span></div>
  <div class="err" id="err">${esc(s.err)}</div>
  <button class="btn pri" data-act="review" style="width:100%;height:38px" ${s.busy ? 'disabled' : ''}>${s.busy ? '<i class="ti ti-loader-2 spin"></i>Calculando…' : 'Revisar envio'}</button></div>
  ${!isB && a.token ? `<p class="sm mut"><i class="ti ti-info-circle"></i> Para enviar ${esc(a.sym)} você precisa de um pouco de ${a.net === 'bsc' ? 'BNB' : a.net === 'polygon' ? 'POL' : a.net === 'solana' ? 'SOL' : 'ETH'} na rede ${esc(a.netName)} para a taxa.</p>` : ''}`;
}

function reviewDlg(r) {
  const v = price(r.sym) ? Number(r.amount) * price(r.sym) : null;
  const f = price(r.feeSym) ? Number(r.fee) * price(r.feeSym) : null;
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

// ---------- Receber ----------
function recvNets() {
  const a = S.data;
  return NETS.filter(([k]) => (k === 'bitcoin' ? S.st.hasBtc : k === 'solana' ? !!S.st.solAddress : !!S.st.evmAddress) || (a && a.nets.includes(k)));
}

function recvView() {
  const nets = recvNets();
  if (!nets.length) return `<h2>Receber</h2><p class="mut">Esta carteira não tem endereços.</p>`;
  if (!nets.some(([k]) => k === S.recvNet)) { S.recvNet = nets[0][0]; loadRecv(); }
  const r = S.recv;
  const isB = S.recvNet === 'bitcoin';
  return `<h2>Receber</h2><div class="chips" style="margin-top:0">${nets.map(([k, t]) => `<button class="chip ${S.recvNet === k ? 'on' : ''}" data-rnet="${k}">${t}</button>`).join('')}</div>
  <div class="card gl" style="text-align:center">${r ? `<div class="qr">${r.svg}</div><div class="sm mut" style="margin-bottom:8px">${isB ? 'Bitcoin · SegWit nativo (bc1q)' : S.recvNet === 'solana' ? 'Solana · o mesmo endereço do Phantom' : esc(NETN[S.recvNet]) + ' · mesmo endereço em todas as redes EVM'}</div>
    <div class="addr mono">${esc(r.address)}</div><div style="margin-top:12px"><button class="btn" data-act="copy" data-text="${esc(r.address)}"><i class="ti ti-copy"></i>Copiar endereço</button></div>` : '<p class="mut"><i class="ti ti-loader-2 spin"></i></p>'}</div>
  <p class="sm mut">${isB ? 'Envie somente BTC na rede Bitcoin. A cada recebimento a carteira mostra um endereço novo (mais privacidade); os antigos continuam funcionando.'
    : `Envie somente ativos da rede ${esc(NETN[S.recvNet])}. Escolha essa mesma rede em quem for enviar.`}</p>`;
}

// ---------- Trocar ----------
function swapBal(asset) {
  const a = S.data?.assets.find((x) => x.net === asset.net && (x.token || '').toLowerCase() === (asset.token || '').toLowerCase());
  return a || { amount: '0', num: 0 };
}

function swapView() {
  if (isWatch()) return `<h2>Trocar</h2>` + watchNotice('trocar');
  const list = S.swapAssets;
  if (!list) return `<h2>Trocar</h2><p class="mut"><i class="ti ti-loader-2 spin"></i> Carregando…</p>`;
  const s = S.swap;
  const byId = (id) => list.find((a) => a.asset === id);
  if (!byId(s.from)) s.from = (byId('bsc:native') || list[0]).asset;
  if (!byId(s.to) || s.to === s.from) s.to = ((s.from !== 'bitcoin:native' && byId('bitcoin:native')) || list.find((a) => a.asset !== s.from)).asset;
  const A = byId(s.from), B = byId(s.to);
  const bal = swapBal(A);
  const inNum = s.max ? Number(s.routes?.amountIn || bal.num) : Number(normAmount(s.amt) || 0);
  const routes = s.routes?.routes || [];
  if (routes.length && !routes.some((r) => r.provider === s.route)) s.route = routes[0].provider;
  const sel = routes.find((r) => r.provider === s.route);
  const outNum = sel ? Number(sel.out) : 0;
  const opt = (cur) => list.map((x) => `<option value="${esc(x.asset)}" ${x.asset === cur ? 'selected' : ''}>${esc(x.sym)} · ${esc(x.netName)}</option>`).join('');
  const row = (r, i) => `<div class="row click" data-act="swap-pick" data-p="${esc(r.provider)}" style="padding:9px 14px;${r.provider === s.route ? 'background:rgba(95,208,143,.06)' : ''}">
    <i class="ti ${r.provider === s.route ? 'ti-circle-check' : 'ti-route'}" style="font-size:16px"></i>
    <div><div>${esc(r.name)} ${i === 0 ? '<span class="tag" style="background:rgba(95,208,143,.15);color:var(--up)">Melhor rota</span>' : ''}</div><div class="sm mut">${mins(r.seconds)}</div></div>
    <div class="r"><div>${amt(r.out, B.sym)}</div>${i ? `<div class="sm" style="color:var(--down)">−${String(r.diffPct).replace('.', ',')}%</div>` : ''}</div></div>`;
  const swaps = S.swaps || [];
  const stLabel = (x) => x.status === 'done' ? '<span style="color:var(--up)">Concluída</span>' : x.status === 'refunded' ? '<span class="warn">Devolvida</span>'
    : x.status === 'failed' ? '<span style="color:var(--down)">Falhou</span>' : `<span class="warn">${['Enviada, aguardando', 'Depósito recebido', 'Trocando', 'Enviando para você'][x.stage || 0]}</span>`;
  return `<h2>Trocar</h2>
  <div class="card gl" style="margin-bottom:0;border-radius:14px">
    <div style="display:flex;justify-content:space-between" class="sm mut"><span>Você envia</span><span>Saldo ${amt(bal.amount, A.sym)} · <a href="#" data-act="swap-max" style="color:inherit">${s.max ? 'Digitar valor' : 'Máx'}</a></span></div>
    <div style="display:flex;gap:8px;margin-top:6px;align-items:center"><input class="in" id="samt" inputmode="decimal" placeholder="0,00" style="font-size:20px;height:44px;flex:1" value="${s.max ? 'Tudo' : esc(s.amt)}" ${s.max ? 'readonly' : ''}>
      <select class="in" id="sfrom" style="width:170px;height:44px">${opt(s.from)}</select></div>
    <div class="sm mut" style="margin-top:4px">${price(A.sym) && inNum ? '≈ ' + brl(inNum * price(A.sym)) : '&nbsp;'}</div>
  </div>
  <div style="display:flex;justify-content:center;margin:-10px 0;position:relative;z-index:1"><button class="btn" data-act="swap-flip" aria-label="Inverter" style="width:34px;height:34px;padding:0;border-radius:50%;background:var(--bg)"><i class="ti ti-arrows-down-up"></i></button></div>
  <div class="card gl" style="border-radius:14px">
    <div class="sm mut">Você recebe</div>
    <div style="display:flex;gap:8px;margin-top:6px;align-items:center"><div style="font-size:20px;font-weight:600;flex:1;min-height:44px;display:flex;align-items:center">${s.routesBusy ? '<i class="ti ti-loader-2 spin"></i>' : outNum ? amt(sel.out, B.sym) : '0'}</div>
      <select class="in" id="sto" style="width:170px;height:44px">${opt(s.to)}</select></div>
    <div class="sm mut" style="margin-top:4px">${outNum && price(B.sym) ? '≈ ' + brl(outNum * price(B.sym)) + ' · ' : ''}chega na sua ${esc(cur()?.name)}</div>
  </div>
  ${routes.length ? `<div class="list gl" style="margin-bottom:10px">${row(routes.find((r) => r.provider === s.route), routes.findIndex((r) => r.provider === s.route))}
    ${routes.length > 1 ? `<div class="row click sm mut" data-act="swap-more" style="padding:8px 14px;justify-content:space-between"><span>${s.showAll ? 'Esconder outras rotas' : `Ver outras rotas (${routes.length - 1})`}</span><i class="ti ti-chevron-${s.showAll ? 'up' : 'down'}"></i></div>` : ''}
    ${s.showAll ? routes.map((r, i) => (r.provider === s.route ? '' : row(r, i))).join('') : ''}</div>
    <p class="sm mut" style="margin:0 2px 10px">Os valores já descontam as taxas da troca. A taxa da rede aparece na revisão.</p>` : ''}
  ${s.routes && !routes.length && !s.routesBusy ? `<p class="warn">Nenhuma rota para esse par agora.${s.routes.errors?.length ? ' ' + esc(s.routes.errors[0]) : ''}</p>` : ''}
  <div class="err" id="err">${esc(s.err)}</div>
  <button class="btn pri" data-act="swap-review" style="width:100%;height:38px" ${s.busy || !sel ? 'disabled' : ''}>${s.busy ? '<i class="ti ti-loader-2 spin"></i>Preparando…' : 'Revisar troca'}</button>
  ${swaps.length ? `<div class="list gl" style="margin-top:14px"><div class="sm mut" style="padding:10px 14px 0">Suas trocas</div>${swaps.map((x) => `<div class="row click" data-act="open" data-url="${esc(x.track)}">
    <i class="ti ${x.status === 'pending' ? 'ti-loader-2 spin' : x.status === 'done' ? 'ti-circle-check' : 'ti-arrow-back-up'}" style="font-size:17px"></i>
    <div><div>${amt(x.amountIn, x.fromSym)} ${esc(x.fromSym)} → ${esc(x.toSym)}</div><div class="sm">${stLabel(x)} <span class="mut">· ${esc(x.providerName || 'THORChain')}</span></div></div>
    <div class="r sm mut">${new Date(x.time * 1000).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}</div></div>`).join('')}</div>` : ''}`;
}

function swapDlg(q) {
  const vIn = price(q.fromSym) ? Number(q.amountIn) * price(q.fromSym) : null;
  const vOut = price(q.toSym) ? Number(q.expectedOut) * price(q.toSym) : null;
  const fNet = price(q.netFeeSym) ? Number(q.netFee) * price(q.netFeeSym) : null;
  const pct = (q.toleranceBps / 100).toString().replace('.', ',');
  return `<div class="ov"><div class="dlg gl"><h2>Confirmar troca</h2>
  <div class="kv"><span class="mut">Envia</span><b class="v">${amt(q.amountIn, q.fromSym)} ${esc(q.fromSym)} <span class="sm mut">(${esc(q.fromNet)})</span><br><span class="sm mut">${brl(vIn)}</span></b></div>
  <div class="kv"><span class="mut">Recebe</span><b class="v">${amt(q.expectedOut, q.toSym)} ${esc(q.toSym)} <span class="sm mut">(${esc(q.toNet)})</span><br><span class="sm mut">${brl(vOut)}</span></b></div>
  <div class="kv"><span class="mut">Rota</span><span class="v">${esc(q.providerName)}</span></div>
  <div class="kv" style="align-items:flex-start"><span class="mut">Chega em</span><span class="v mono" style="font-size:12px">${esc(q.dest)}</span></div>
  <div class="kv"><span class="mut">Taxa da rede</span><span class="v">${amt(q.netFee, q.netFeeSym)} ${esc(q.netFeeSym)}${fNet != null ? ' · ' + brl(fNet) : ''}</span></div>
  <div class="kv"><span class="mut">Tempo estimado</span><span class="v">${mins(q.seconds)}</span></div>
  <p class="sm mut">Se o preço piorar mais de ${pct}% até a troca acontecer, ela é cancelada${q.provider === 'uniswap' || q.provider === 'pancake' ? ' e nada é trocado (só a taxa da rede é gasta)' : ' e o valor volta para você (menos as taxas de rede)'}.${q.approve ? ' Antes, uma transação rápida autoriza o uso do token — são duas assinaturas automáticas.' : ''}</p>
  <div class="err" id="err2"></div>
  <div style="display:flex;gap:8px;margin-top:8px"><button class="btn" data-act="close" style="flex:1">Cancelar</button><button class="btn pri" data-act="swap-go" data-id="${esc(q.id)}" style="flex:1" ${S.busy ? 'disabled' : ''}>${S.busy ? `<i class="ti ti-loader-2 spin"></i>${q.approve ? 'Autorizando e enviando…' : 'Enviando…'}` : 'Trocar agora'}</button></div></div></div>`;
}

// ---------- Histórico ----------
function histView() {
  const h = S.hist;
  const head = `<div style="display:flex;align-items:center"><h2>Histórico</h2><button class="btn sp" data-act="hist-reload" aria-label="Atualizar"><i class="ti ti-refresh ${S.histLoading ? 'spin' : ''}"></i></button></div>
  <div class="chips" style="margin-top:0">${[['all', 'Todas'], ...NETS].map(([k, t]) => `<button class="chip ${S.histNet === k ? 'on' : ''}" data-hinet="${k}">${t}</button>`).join('')}</div>`;
  if (!h) return head + `<p class="mut"><i class="ti ti-loader-2 spin"></i> Buscando transações…</p>`;
  const rows = h.items.filter((t) => S.histNet === 'all' || t.net === S.histNet);
  const dt = (s) => new Date(s * 1000).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  return head + `<div class="list gl">${rows.length ? rows.map((t) => `<div class="row click" data-act="open" data-url="${esc(t.url)}">
    <div class="ic"><i class="ti ${t.dir === 'in' ? 'ti-arrow-down-left' : 'ti-arrow-up-right'}"></i></div>
    <div><div style="font-weight:500">${t.dir === 'in' ? 'Recebido' : 'Enviado'} ${esc(t.sym)}</div><div class="sm mut">${esc(t.netName)} · ${dt(t.time)}${t.pending ? ' · <span class="warn">Pendente</span>' : ''}${t.failed ? ' · <span style="color:var(--down)">Falhou</span>' : ''}</div></div>
    <div class="r"><div style="color:${t.dir === 'in' ? 'var(--up)' : 'var(--ink)'}">${t.dir === 'in' ? '+' : '−'}${hide(amt(t.amount, t.sym))}</div><div class="sm mut"><i class="ti ti-external-link"></i></div></div></div>`).join('')
    : '<div class="row mut">Nenhuma transação aqui ainda.</div>'}</div>
  ${h.errors.length ? `<p class="warn">Não consegui carregar: ${h.errors.map((n) => NETN[n]).join(', ')}.</p>` : ''}
  ${h.bscNoKey && (S.histNet === 'all' || S.histNet === 'bsc') ? '<p class="sm mut"><i class="ti ti-info-circle"></i> Na BSC aparecem só os envios feitos por este app. Para ver tudo, adicione uma chave grátis da Etherscan em Ajustes.</p>' : ''}`;
}

// ---------- Ajustes ----------
function cfgView() {
  const p = S.st.prefs;
  const d = S.data;
  const toks = S.tokens || [];
  const a = cur();
  return `<h2>Ajustes</h2>
  <div class="card gl"><div style="display:flex;align-items:center;margin-bottom:4px"><span class="sm mut">Carteiras</span><button class="btn sp" data-act="add-start" style="height:26px"><i class="ti ti-plus"></i>Adicionar</button></div>
    ${S.st.accounts.map((x) => `<div class="kv"><span><i class="ti ${x.type === 'watch' ? 'ti-eye' : 'ti-key'}"></i> ${esc(x.name)} ${x.id === S.st.active ? '<span class="tag">Em uso</span>' : ''} ${x.type === 'watch' ? '<span class="sm mut">só ver</span>' : ''}</span>
      <span class="v" style="display:flex;gap:4px">${x.id !== S.st.active ? `<button class="btn" style="height:26px" data-act="acc-use" data-id="${esc(x.id)}">Usar</button>` : ''}<button class="btn" style="height:26px;padding:0 8px" data-act="acc-ren" data-id="${esc(x.id)}" aria-label="Renomear"><i class="ti ti-pencil"></i></button><button class="btn" style="height:26px;padding:0 8px" data-act="acc-rm" data-id="${esc(x.id)}" aria-label="Remover"><i class="ti ti-trash"></i></button></span></div>`).join('')}</div>

  <div class="card gl"><div class="sm mut" style="margin-bottom:4px">Endereços de “${esc(a?.name)}”</div>
    ${S.st.evmAddress ? `<div class="kv"><span>EVM (todas as redes)</span><span class="v mono sm">${esc(short(S.st.evmAddress))} <button class="btn" style="height:24px;padding:0 6px" data-act="copy" data-text="${esc(S.st.evmAddress)}" aria-label="Copiar"><i class="ti ti-copy"></i></button></span></div>` : ''}
    ${S.st.solAddress ? `<div class="kv"><span>Solana</span><span class="v mono sm">${esc(short(S.st.solAddress))} <button class="btn" style="height:24px;padding:0 6px" data-act="copy" data-text="${esc(S.st.solAddress)}" aria-label="Copiar"><i class="ti ti-copy"></i></button></span></div>` : ''}
    ${d?.btcAddress ? `<div class="kv"><span>Bitcoin (atual)</span><span class="v mono sm">${esc(short(d.btcAddress))} <button class="btn" style="height:24px;padding:0 6px" data-act="copy" data-text="${esc(d.btcAddress)}" aria-label="Copiar"><i class="ti ti-copy"></i></button></span></div>` : ''}</div>

  <div class="card gl"><div class="sm mut" style="margin-bottom:4px">Hardware wallet</div>
    <div class="kv"><span><i class="ti ti-usb"></i> OneKey Pro e Classic (assinar pelo aparelho)</span><span class="mut sm">Etapa 2</span></div>
    <p class="sm mut" style="margin:6px 0 0">Enquanto isso, dá para acompanhar a OneKey como carteira “só visualizar”.</p></div>

  <div class="card gl"><div class="sm mut" style="margin-bottom:4px">Tokens adicionados</div>
    ${toks.length ? toks.map((t) => `<div class="kv"><span>${esc(t.symbol)} <span class="mut sm">· ${esc(NETN[t.net])}</span></span><span class="v"><span class="mono sm mut">${esc(short(t.address))}</span> <button class="btn" style="height:24px;padding:0 6px" data-act="rmtoken" data-net="${esc(t.net)}" data-addr="${esc(t.address)}" aria-label="Remover"><i class="ti ti-trash"></i></button></span></div>`).join('') : '<p class="sm mut" style="margin:4px 0">USDT, USDC e BTCB já vêm incluídos. Adicione outros pelo contrato.</p>'}
    <div style="display:flex;gap:6px;margin-top:10px;flex-wrap:wrap"><select class="in" id="tnet" style="width:130px">${EVM_NETS.map(([k, t]) => `<option value="${k}">${t}</option>`).join('')}</select>
    <input class="in mono" id="taddr" placeholder="0x… contrato do token" style="flex:1;min-width:180px" spellcheck="false"><button class="btn" data-act="addtoken" style="height:40px">Adicionar</button></div><div class="err" id="terr"></div></div>

  <div class="card gl"><div class="sm mut" style="margin-bottom:4px">Preferências</div>
    <div class="kv"><span>Tema escuro</span><button class="sw ${p.theme === 'light' ? '' : 'on'}" data-act="theme" role="switch" aria-checked="${p.theme !== 'light'}" aria-label="Tema escuro"></button></div>
    <div class="kv"><span>Ocultar saldos</span><button class="sw ${p.hide ? 'on' : ''}" data-act="hide" role="switch" aria-checked="${!!p.hide}" aria-label="Ocultar saldos"></button></div>
    <div class="kv"><span>Bloquear sozinho após</span><select class="in" id="lockMin" style="width:120px;height:32px">${[1, 5, 15, 30].map((m) => `<option value="${m}" ${p.lockMin === m ? 'selected' : ''}>${m} min</option>`).join('')}</select></div>
    <div class="kv" style="flex-wrap:wrap"><span>Chave Etherscan <span class="sm mut">(opcional, histórico da BSC)</span></span><span style="display:flex;gap:6px;flex:1;min-width:220px"><input class="in mono" id="eskey" type="password" value="${esc(p.etherscanKey)}" placeholder="Cole a chave" style="height:32px;font-size:13px"><button class="btn" data-act="savekey">Salvar</button></span></div>
    <p class="sm mut" style="margin:6px 0 0"><a href="#" data-act="eskeys" style="color:inherit">Criar chave grátis no site da Etherscan</a></p>
    <div class="kv" style="flex-wrap:wrap"><span>Chave NEAR Intents <span class="sm mut">(opcional, troca ~0,2% mais barata)</span></span><span style="display:flex;gap:6px;flex:1;min-width:220px"><input class="in mono" id="nkey" type="password" value="${esc(p.nearKey || '')}" placeholder="Cole a chave" style="height:32px;font-size:13px"><button class="btn" data-act="savenkey">Salvar</button></span></div></div>

  <div class="card gl"><div class="sm mut" style="margin-bottom:4px">Segurança</div>
    ${a?.type === 'seed' ? `<div class="kv"><span>Ver frase de “${esc(a.name)}”</span><button class="btn" data-act="seed">Mostrar</button></div>` : ''}
    <div class="kv"><span>Trocar senha</span><button class="btn" data-act="pwdlg">Trocar</button></div>
    <div class="kv"><span>Remover tudo deste computador</span><button class="btn danger" data-act="rmdlg">Remover</button></div></div>
  <div class="card gl"><div class="kv"><span>Versão ${esc(S.version)}</span><button class="btn" data-act="upd-check">Procurar atualização</button></div><div class="sm mut" id="updmsg"></div></div>`;
}

// ---------- Robô DCA ----------
const EVERY_LBL = { 15: '15 min', 60: '1 h', 240: '4 h', 1440: '1 dia' };
const DCA_NETS = { BTC: ['bitcoin'], ETH: ['arbitrum', 'base', 'ethereum'], BNB: ['bsc'], USDT: ['bsc', 'arbitrum', 'polygon', 'ethereum'], SOL: ['solana'] };
const STEP_LBL = { price: 'Conferindo o preço…', balance: 'Conferindo o saldo em reais…', buy: 'Comprando…', withdraw: 'Sacando para a sua carteira…' };
const brlN = (n) => 'R$ ' + Number(n || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const inMins = (t) => { const m = Math.max(0, Math.round((t - Date.now()) / 60000)); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`; };

function dcaSetup() {
  const d = S.dca;
  return `<h2>Robô DCA</h2>
  <div class="card gl"><div style="font-weight:500;margin-bottom:6px">1. Crie uma chave de API na Binance</div>
    <p class="sm mut" style="margin:0 0 8px">Na Binance: Perfil → Gerenciamento de API → Criar API (tipo "gerada pelo sistema"). Na hora de editar as permissões, marque:</p>
    <div class="kv"><span><i class="ti ti-check"></i> Ativar leitura</span><span class="sm mut">já vem marcado</span></div>
    <div class="kv"><span><i class="ti ti-check"></i> Ativar trading Spot e Margem</span><span class="sm mut">para comprar</span></div>
    <div class="kv"><span><i class="ti ti-check"></i> Ativar saques</span><span class="sm mut">para mandar à carteira</span></div>
    <div class="kv"><span><i class="ti ti-lock"></i> Restringir a IPs confiáveis</span><span class="v mono sm">${d.ip ? esc(d.ip) + ` <button class="btn" style="height:24px;padding:0 6px" data-act="copy" data-text="${esc(d.ip)}" aria-label="Copiar IP"><i class="ti ti-copy"></i></button>` : '…'}</span></div>
    <p class="sm mut" style="margin:8px 0">Deixe desmarcado: futuros, margem, transferências universais. Assim, mesmo que a chave vaze, ninguém consegue tirar dinheiro para outro lugar.</p>
    <button class="btn" data-act="bn-open" data-w="api"><i class="ti ti-external-link"></i>Abrir Binance</button></div>
  <div class="card gl"><div style="font-weight:500;margin-bottom:6px">2. Cole a chave aqui</div>
    <div class="f"><label for="bkey">API Key</label><input class="in mono" id="bkey" autocomplete="off" spellcheck="false"></div>
    <div class="f"><label for="bsec">Secret Key</label><input class="in mono" id="bsec" type="password" autocomplete="off" spellcheck="false"></div>
    <p class="sm mut">A chave fica no Chaveiro do sistema, separada das suas frases de recuperação.</p>
    <div class="err" id="err">${esc(d.err || '')}</div>
    <button class="btn pri" data-act="bn-save" style="width:100%;height:38px" ${d.busy ? 'disabled' : ''}>${d.busy ? '<i class="ti ti-loader-2 spin"></i>Testando…' : 'Testar e salvar'}</button></div>`;
}

function dcaDestOptions(asset) {
  const opts = [];
  for (const dst of S.dca.dests || []) {
    for (const net of DCA_NETS[asset] || []) {
      const addr = net === 'bitcoin' ? dst.btc : net === 'solana' ? dst.sol : dst.evm;
      if (!addr) continue;
      const m = S.dca.st?.markets?.[asset]?.nets?.find((x) => x.net === net);
      if (S.dca.st?.markets?.[asset] && !m) continue;
      opts.push({ key: `${dst.acct}|${net}`, acct: dst.acct, net, addr, label: `${dst.name} · ${NETN[net]}${m && price(asset) ? ` (taxa ~${brlN(m.fee * price(asset))})` : ''}` });
    }
  }
  return opts;
}

function dcaForm() {
  if (!S.dca.form) S.dca.form = { ...S.dca.st.cfg, more: false };
  const st = S.dca.st, f = S.dca.form;
  const mk = st.markets || {};
  const assets = ['BTC', 'ETH', 'BNB', 'SOL', 'USDT'].filter((a) => !mk[a] || !mk[a].error);
  const opts = dcaDestOptions(f.asset);
  if (!opts.some((o) => o.key === `${f.destAcct}|${f.destNet}`) && opts[0]) { f.destAcct = opts[0].acct; f.destNet = opts[0].net; }
  const dest = opts.find((o) => o.key === `${f.destAcct}|${f.destNet}`);
  const min = mk[f.asset]?.minNotional;
  return `<div style="display:flex;align-items:center"><h2>Ajustar robô</h2>${st.cfg.destAddress ? '<button class="btn sp" data-act="dca-cancel">Voltar</button>' : ''}</div>
  <div class="card gl" style="padding:4px 16px">
    <div class="kv"><span class="mut">Comprar</span><select class="in" id="d_asset" style="width:140px;height:32px">${assets.map((a) => `<option ${a === f.asset ? 'selected' : ''}>${a}</option>`).join('')}</select></div>
    <div class="kv"><span class="mut">Valor por compra</span><span style="display:flex;align-items:center;gap:6px">R$ <input class="in" id="d_amount" inputmode="decimal" value="${esc(String(f.amount).replace('.', ','))}" style="width:90px;height:32px;text-align:right"></span></div>
    ${min ? `<div class="sm mut" style="margin:-4px 0 4px;text-align:right">mínimo da Binance: ${brlN(min)}</div>` : ''}
    <div class="kv"><span class="mut">A cada</span><span class="seg" style="grid-template-columns:repeat(4,auto);gap:4px">${[15, 60, 240, 1440].map((m) => `<button data-act="d-every" data-m="${m}" class="${f.every === m ? 'on' : ''}" style="padding:4px 8px">${EVERY_LBL[m]}</button>`).join('')}</span></div>
    <div class="kv"><span class="mut">Mandar para</span><select class="in" id="d_dest" style="max-width:260px;height:32px">${opts.map((o) => `<option value="${esc(o.key)}" ${dest && o.key === dest.key ? 'selected' : ''}>${esc(o.label)}</option>`).join('') || '<option>Nenhuma carteira com essa rede</option>'}</select></div>
    <div class="kv"><span class="mut">Sacar quando juntar</span><span style="display:flex;align-items:center;gap:6px">R$ <input class="in" id="d_wat" inputmode="decimal" value="${esc(String(f.withdrawAt).replace('.', ','))}" style="width:90px;height:32px;text-align:right"></span></div>
    <div class="kv click" data-act="d-more" style="cursor:pointer"><span class="mut">Mais opções</span><i class="ti ti-chevron-${f.more ? 'up' : 'down'} mut"></i></div>
    ${f.more ? `
    <div class="kv"><span>Comprar mais na queda<br><span class="sm mut">se cair em 24 h, multiplica a compra</span></span><span style="display:flex;align-items:center;gap:4px" class="sm">caiu <input class="in" id="d_dip" value="${f.dipPct}" style="width:48px;height:30px;text-align:right">% → ×<input class="in" id="d_mult" value="${f.dipMult}" style="width:44px;height:30px;text-align:right"></span></div>
    <div class="kv"><span>Pausar se o preço passar de<br><span class="sm mut">0 = sem teto</span></span><span style="display:flex;align-items:center;gap:6px">R$ <input class="in" id="d_max" inputmode="decimal" value="${f.maxPrice || 0}" style="width:110px;height:32px;text-align:right"></span></div>
    <div class="kv"><span>Limite por mês<br><span class="sm mut">0 = sem limite</span></span><span style="display:flex;align-items:center;gap:6px">R$ <input class="in" id="d_cap" inputmode="decimal" value="${f.monthlyCap || 0}" style="width:90px;height:32px;text-align:right"></span></div>
    <div class="kv"><span>Abrir junto com o computador<br><span class="sm mut">o robô volta sozinho depois de reiniciar</span></span><button class="sw ${f.launchAtLogin ? 'on' : ''}" data-act="d-login" role="switch" aria-checked="${!!f.launchAtLogin}" aria-label="Abrir junto com o computador"></button></div>
    <div class="kv"><span>Avisar a cada compra<br><span class="sm mut">notificação do sistema</span></span><button class="sw ${f.notifyBuys ? 'on' : ''}" data-act="d-notify" role="switch" aria-checked="${!!f.notifyBuys}" aria-label="Avisar a cada compra"></button></div>
    <div class="kv"><span>Chave da API</span><span style="display:flex;gap:6px"><button class="btn" data-act="bn-test">Testar</button><button class="btn danger" data-act="bn-clear">Remover</button></span></div>` : ''}
  </div>
  ${dest ? `<div class="card gl"><div class="sm mut" style="margin-bottom:6px">Coloque este endereço na lista de endereços liberados da Binance (rede ${esc(NETN[dest.net])}):</div>
    <div class="addr mono">${esc(dest.addr)}</div>
    <div style="display:flex;gap:6px;margin-top:8px"><button class="btn" data-act="copy" data-text="${esc(dest.addr)}"><i class="ti ti-copy"></i>Copiar</button><button class="btn" data-act="bn-open" data-w="whitelist"><i class="ti ti-external-link"></i>Lista de endereços</button></div></div>` : ''}
  <div class="err" id="err">${esc(S.dca.err || '')}</div>
  <button class="btn pri" data-act="dca-save" style="width:100%;height:38px" ${S.dca.busy ? 'disabled' : ''}>${S.dca.busy ? '<i class="ti ti-loader-2 spin"></i>' : 'Salvar'}</button>`;
}

function dcaPanel() {
  const st = S.dca.st, c = st.cfg, T = st.totals;
  const dec = c.asset === 'BTC' ? 8 : c.asset === 'USDT' ? 2 : c.asset === 'SOL' ? 4 : 6;
  const q = (x) => Number(x || 0).toLocaleString('pt-BR', { maximumFractionDigits: dec });
  const now = T.qty * (T.price || 0);
  const gain = T.invested ? (now / T.invested - 1) * 100 : 0;
  const pill = st.running ? (st.lastError ? ['Atenção', 'var(--warn)', '232,176,74'] : ['Rodando', 'var(--up)', '95,208,143']) : ['Pausado', 'var(--mut)', '139,139,144'];
  const dest = (S.dca.dests || []).find((d) => d.acct === c.destAcct);
  const row = (x) => {
    const when = new Date(x.t).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
    if (x.type === 'buy') return `<div class="kv"><span>${when} · ${brlN(x.quote)} ${x.dip ? '<span class="warn sm">queda</span>' : ''}</span><span class="v">${q(x.qty)} ${esc(x.asset)}</span></div>`;
    if (x.type === 'withdraw') return `<div class="kv ${x.url ? 'click' : ''}" ${x.url ? `data-act="open" data-url="${esc(x.url)}" style="cursor:pointer"` : ''}><span>${when} · Saque para a carteira ${x.status === 'pending' ? '<span class="warn sm">Binance processando</span>' : x.status === 'failed' ? '<span class="sm" style="color:var(--down)">recusado</span>' : '<span class="sm" style="color:var(--up)">enviado</span>'}</span><span class="v" style="color:var(--up)">${q(x.qty)} ${esc(x.asset)} ${x.url ? '<i class="ti ti-external-link mut"></i>' : ''}</span></div>`;
    return `<div class="kv"><span class="${x.type === 'error' ? '' : 'mut'}">${when} · ${esc(x.msg)}</span><span class="v"><i class="ti ${x.type === 'error' ? 'ti-alert-triangle warn' : 'ti-player-skip-forward mut'}"></i></span></div>`;
  };
  return `<div style="display:flex;align-items:center;margin-bottom:12px"><h2 style="margin:0">Robô DCA</h2><span class="sp sm" style="padding:2px 10px;border-radius:20px;background:rgba(${pill[2]},.14);color:${pill[1]}">● ${pill[0]}</span></div>
  <section class="hero gl">
    <div style="display:flex;justify-content:space-between" class="sm mut"><span>${brlN(c.amount)} em ${esc(c.asset)} a cada ${EVERY_LBL[c.every]}</span><span>${st.step ? `<span style="color:var(--ink)"><i class="ti ti-loader-2 spin"></i> ${STEP_LBL[st.step.name] || 'Trabalhando…'}</span>` : st.running ? 'Próxima em ' + inMins(st.nextRun) : 'Pausado'}</span></div>
    <div class="tot">${hide(q(T.qty) + ' ' + esc(c.asset))}</div>
    <div class="sm" style="color:${gain >= 0 ? 'var(--up)' : 'var(--down)'}">${T.invested ? (gain >= 0 ? '+' : '') + gain.toFixed(1).replace('.', ',') + '% sobre o investido' : 'Nenhuma compra ainda'}</div>
    <div class="mini">
      <div class="mc" style="background:rgba(var(--btc),.08);border:1px solid rgba(var(--btc),.18)"><div class="sm mut">Investido</div><div style="font-weight:600">${hide(brlN(T.invested))}</div><div class="sm mut">${T.buys} compras · mês ${brlN(T.monthSpent)}</div></div>
      <div class="mc" style="background:rgba(var(--evm),.08);border:1px solid rgba(var(--evm),.18)"><div class="sm mut">Preço médio</div><div style="font-weight:600">${T.avg ? brlN(T.avg) : '—'}</div><div class="sm mut">hoje ${T.price ? brlN(T.price) : '—'}</div></div>
      <div class="mc" style="background:rgba(var(--hw),.08);border:1px solid rgba(var(--hw),.18)"><div class="sm mut">Na sua carteira</div><div style="font-weight:600">${hide(q(T.withdrawn))}</div><div class="sm mut">${T.withdrawals} saques · ${esc(dest?.name || '')}</div></div>
      <div class="mc" style="background:var(--glass2);border:1px solid var(--line)"><div class="sm mut">Na Binance</div><div style="font-weight:600">${T.assetBal == null ? '—' : hide(q(T.assetBal))}</div><div class="sm mut">${c.withdrawAt ? 'saque ao chegar ' + brlN(c.withdrawAt) : 'saque manual'}</div></div>
    </div>
    <div class="acts">
      <button class="btn" data-act="dca-toggle"><i class="ti ${st.running ? 'ti-player-pause' : 'ti-player-play'}"></i>${st.running ? 'Pausar' : 'Ligar'}</button>
      <button class="btn" data-act="dca-wd" ${S.dca.busy ? 'disabled' : ''}><i class="ti ti-arrow-down-left"></i>Sacar agora</button>
      <button class="btn" data-act="dca-edit"><i class="ti ti-adjustments"></i>Ajustar</button>
    </div>
  </section>
  <p class="sm mut" style="display:flex;align-items:center;gap:8px;margin:10px 2px"><i class="ti ti-wallet"></i>Saldo em reais na Binance: ${T.brl == null ? '…' : hide(brlN(T.brl))}${T.brlLastsHours != null && T.brl != null ? ` · dura ~${T.brlLastsHours >= 48 ? Math.floor(T.brlLastsHours / 24) + ' dias' : Math.floor(T.brlLastsHours) + ' h'}` : ''}
    <a href="#" class="sp" data-act="bn-open" data-w="deposit" style="color:inherit">Depositar via PIX</a></p>
  ${st.lastError ? `<p class="warn"><i class="ti ti-alert-triangle"></i> ${esc(st.lastError.msg)}</p>` : ''}
  <div class="err" id="err">${esc(S.dca.err || '')}</div>
  <div class="card gl" style="padding:6px 16px"><div class="sm mut" style="padding:6px 0">Atividade</div>${st.recent.length ? st.recent.slice(0, 15).map(row).join('') : '<p class="sm mut">Assim que ligar, as compras aparecem aqui.</p>'}</div>`;
}

function dcaView() {
  const d = S.dca;
  if (!d || !d.st) return `<h2>Robô DCA</h2><p class="mut"><i class="ti ti-loader-2 spin"></i></p>`;
  if (!d.st.hasKeys) return dcaSetup();
  if (d.editing || !d.st.cfg.destAddress) return dcaForm();
  return dcaPanel();
}

async function loadDca(full) {
  S.dca ||= { st: null };
  const r = await api.dca('status');
  if (r.ok) S.dca.st = r.data;
  if (!S.dca.st?.hasKeys && !S.dca.ip) api.publicIp().then((x) => { S.dca.ip = x.data; soft(); });
  if (full && S.dca.st?.hasKeys) {
    api.dca('destinations').then((x) => { if (x.ok) { S.dca.dests = x.data; soft(); } });
    if (!S.dca.st.markets) api.dca('markets').then(async () => { const s2 = await api.dca('status'); if (s2.ok) S.dca.st = s2.data; soft(); });
    api.dca('balances').then(async () => { const s2 = await api.dca('status'); if (s2.ok) S.dca.st = s2.data; soft(); });
  }
  soft();
}

function dcaStartEdit() {
  const c = S.dca.st.cfg;
  S.dca.form = { ...c, more: false };
  S.dca.editing = true; S.dca.err = '';
}

function dcaReadForm() {
  const f = S.dca.form, num = (id) => Number(String($(id)?.value ?? '').replace(/\./g, '').replace(',', '.'));
  f.amount = num('d_amount'); f.withdrawAt = num('d_wat');
  if ($('d_dip')) { f.dipPct = num('d_dip'); f.dipMult = num('d_mult'); f.maxPrice = num('d_max'); f.monthlyCap = num('d_cap'); }
  const opt = dcaDestOptions(f.asset).find((o) => o.key === ($('d_dest')?.value || ''));
  if (opt) { f.destAcct = opt.acct; f.destNet = opt.net; f.destAddress = opt.addr; }
}

// ---------- Janelinhas ----------
function pwDlg(title, body, act, extra = '', id = '') {
  return `<div class="ov"><div class="dlg gl"><h2>${title}</h2>${body}
  <div class="f"><label for="dpw">Senha</label><input class="in" id="dpw" type="password" autocomplete="current-password"></div>${extra}
  <div class="err" id="err2"></div><div style="display:flex;gap:8px"><button class="btn" data-act="close" style="flex:1">Cancelar</button><button class="btn pri" data-act="${act}" data-id="${esc(id)}" style="flex:1">Continuar</button></div></div></div>`;
}

function accountsDlg() {
  const A = S.addrs;
  const shown = A ? A.list.filter((x) => !x.hidden || S.showHidden) : [];
  const nHidden = A ? A.list.filter((x) => x.hidden).length : 0;
  const addr = A && A.list.length ? `<div class="sec"><div style="display:flex;justify-content:space-between;align-items:center"><span style="font-weight:500">Endereços desta carteira</span><button class="btn ico" data-act="close" aria-label="Fechar"><i class="ti ti-x"></i></button></div>
    <p class="sm mut" style="margin:2px 0 10px">Todos saem da mesma frase secreta. Trocar não move dinheiro.</p>
    ${shown.map((x) => `<div class="ad ${x.i === A.idx ? 'on' : ''}"><button class="adb" data-act="addr-use" data-i="${x.i}"><span class="ic">${x.i + 1}</span><span style="flex:1;text-align:left;min-width:0"><span style="display:block;font-weight:500">${esc(x.name || 'Endereço ' + (x.i + 1))}${x.hidden ? ' <span class="tag">Oculto</span>' : ''}</span><span class="sm mut ell">${esc(short(x.evm))} · ${esc(short(x.btc))} · ${esc(short(x.sol))}</span></span>
      <span class="r sm">${x.brl != null ? hide(brlShort(x.brl)) : '<span class="mut">—</span>'}${x.i === A.idx ? '<span style="display:block;color:var(--up)"><i class="ti ti-check"></i> em uso</span>' : ''}</span></button>
      <span class="adx"><button class="btn ico" data-act="addr-name" data-i="${x.i}" aria-label="Dar nome"><i class="ti ti-pencil"></i></button>${x.hidden ? `<button class="btn ico" data-act="addr-hide" data-i="${x.i}" data-h="" aria-label="Mostrar"><i class="ti ti-eye"></i></button>` : ''}${x.i !== 0 ? `<button class="btn ico" data-act="addr-rm" data-i="${x.i}" aria-label="Apagar"><i class="ti ti-trash"></i></button>` : ''}</span></div>`).join('')}
    <div style="display:flex;gap:6px;margin-top:10px;flex-wrap:wrap">${A.canAdd ? '<button class="btn" data-act="addr-new"><i class="ti ti-plus"></i>Novo endereço</button>' : ''}${nHidden ? `<button class="btn" data-act="addr-showh">${S.showHidden ? 'Esconder ocultos' : `Ver ocultos (${nHidden})`}</button>` : ''}</div></div>` : '';
  const many = S.st.accounts.length > 1 || !addr;
  return `<div class="ov"><div class="dlg gl" style="text-align:left">${addr}
  ${many ? `<div class="sec">${addr ? '<span style="font-weight:500">Outras carteiras</span>' : '<h2>Carteiras</h2>'}
  ${S.st.accounts.map((x) => `<button class="nav ${x.id === S.st.active ? 'on' : ''}" data-act="acc-use" data-id="${esc(x.id)}"><i class="ti ${x.type === 'watch' ? 'ti-eye' : 'ti-wallet'}"></i><span style="flex:1">${esc(x.name)}</span>${x.type === 'watch' ? '<span class="tag">Só ver</span>' : ''}${x.id === S.st.active ? '<i class="ti ti-check"></i>' : ''}</button>`).join('')}</div>` : ''}
  <button class="btn" data-act="add-start" style="width:100%;margin-top:10px"><i class="ti ti-plus"></i>Adicionar carteira</button></div></div>`;
}

async function openAccounts() {
  S.addrs = null;
  if (cur()?.type === 'seed') { try { S.addrs = await call('addresses'); } catch { S.addrs = null; } }
  S.ov = accountsDlg(); draw();
}

async function addrChanged(st, keep) {
  S.st = st;
  Object.assign(S, { data: null, hist: null, recv: null, recvNet: null, send: blankSend(), swap: blankSwap(), swaps: null, homeNet: 'all' });
  S.addrs = await call('addresses'); S.ov = keep ? accountsDlg() : ''; draw(); refresh();
}

function addDlg() {
  const a = S.add;
  const box = (h) => `<div class="ov"><div class="dlg gl">${h}</div></div>`;
  const foot = (act, label) => `<div class="err" id="err2"></div><div style="display:flex;gap:8px;margin-top:6px"><button class="btn" data-act="close" style="flex:1">Cancelar</button><button class="btn pri" data-act="${act}" style="flex:1" ${S.busy ? 'disabled' : ''}>${S.busy ? '<i class="ti ti-loader-2 spin"></i>' : label}</button></div>`;
  const nameF = `<div class="f"><label for="aname">Nome</label><input class="in" id="aname" maxlength="40" value="${esc(a.name || '')}" placeholder="Reserva"></div>`;
  if (a.step === 'choose') return box(`<h2>Adicionar carteira</h2><div style="display:flex;flex-direction:column;gap:8px">
    <button class="btn" data-act="add-new" style="height:38px"><i class="ti ti-plus"></i>Criar nova (12 palavras)</button>
    <button class="btn" data-act="add-imp" style="height:38px"><i class="ti ti-download"></i>Importar frase de recuperação</button>
    <button class="btn" data-act="add-vanity" style="height:38px"><i class="ti ti-sparkles"></i>Endereço personalizado (0xCAFE…)</button>
    <button class="btn" data-act="add-watch" style="height:38px"><i class="ti ti-eye"></i>Só visualizar (endereço ou zpub)</button></div>
    <button class="btn" data-act="close" style="width:100%;margin-top:12px">Cancelar</button>`);
  if (a.step === 'vanity') {
    const v = vanityPrefix(a.raw || '');
    const t = v.ok && v.hex ? vanityEta(v.hex.length) : '';
    return box(`<h2>Endereço personalizado</h2><p class="sm mut">Digite como o endereço deve começar. Letras que não existem viram números parecidos: o→0, i/l→1, s→5, g→6, t→7, z→2.</p>
    <div class="f"><label for="vraw">Começo do endereço</label><input class="in mono" id="vraw" maxlength="7" value="${esc(a.raw || '')}" placeholder="cafe, gabiel, 51995…" autocomplete="off" spellcheck="false"></div>
    <div class="addr mono" style="font-size:18px;text-align:center" id="vprev">${v.ok && v.hex ? `0x<b>${esc(v.hex.toUpperCase())}</b>…` : '0x…'}</div>
    <p class="sm ${v.ok ? 'mut' : 'warn'}" id="vinfo" style="text-align:center">${v.ok ? t : esc(v.msg)}</p>
    <p class="sm mut">A busca roda só no seu computador e cria uma carteira nova com frase de 12 palavras, como qualquer outra.</p>
    ${foot('vanity-go', 'Gerar')}`);
  }
  if (a.step === 'vanityRun') {
    const st = a.st || {};
    return box(`<h2>Procurando 0x${esc((a.hex || '').toUpperCase())}…</h2>
    <div style="text-align:center;margin:14px 0"><i class="ti ti-loader-2 spin" style="font-size:30px"></i></div>
    <div class="kv"><span class="mut">Tentativas</span><span class="v">${(st.tries || 0).toLocaleString('pt-BR')}</span></div>
    <div class="kv"><span class="mut">Velocidade</span><span class="v">${Math.round(st.rate || 0).toLocaleString('pt-BR')} por segundo · ${st.workers || '…'} núcleos</span></div>
    <div class="kv"><span class="mut">Tempo</span><span class="v">${fmtSecs(st.secs || 0)} ${st.rate ? '· previsão ~' + fmtSecs(16 ** a.hex.length / st.rate) : ''}</span></div>
    <p class="sm mut">É sorte: pode sair antes ou depois da previsão. Pode deixar rodando e usar o computador normalmente.</p>
    <div class="err" id="err2">${esc(st.error || '')}</div>
    <button class="btn" data-act="vanity-stop" style="width:100%">Cancelar busca</button>`);
  }
  if (a.step === 'new') return box(`<h2>${a.vanity ? 'Endereço encontrado' : 'Nova carteira'}</h2>${a.vanity ? `<div class="addr mono" style="text-align:center;margin-bottom:10px">${esc(a.vanity)}</div>` : ''}${nameF}<p class="warn"><i class="ti ti-alert-triangle"></i> Anote as 12 palavras em papel, na ordem. Elas são diferentes das da sua outra carteira.</p>${words(a.phrase)}
    <label class="sm" style="display:flex;gap:8px;align-items:center;margin:10px 0"><input type="checkbox" id="ck"> Anotei as 12 palavras em papel</label>${foot('add-new-next', 'Continuar')}`);
  if (a.step === 'check') return box(`<h2>Confirme a frase</h2>${askFields(a.ask)}${foot('add-new-save', 'Criar carteira')}`);
  if (a.step === 'imp') return box(`<h2>Importar carteira</h2>${nameF}<div class="f"><label for="ph">Frase de recuperação</label><textarea class="in mono" id="ph" rows="4" autocomplete="off" autocapitalize="off" spellcheck="false"></textarea></div>${foot('add-imp-save', 'Importar')}`);
  if (a.step === 'watch') return box(`<h2>Só visualizar</h2>${watchFields}${foot('add-watch-save', 'Adicionar')}`);
  return '';
}

const LEET = { o: '0', i: '1', l: '1', s: '5', g: '6', t: '7', z: '2' };
function vanityPrefix(raw) {
  const r = String(raw).toLowerCase().replace(/^0x/, '').replace(/\s/g, '');
  const hex = [...r].map((c) => LEET[c] || c).join('');
  const bad = [...new Set([...hex].filter((c) => !/[0-9a-f]/.test(c)))];
  if (bad.length) return { ok: false, hex, msg: `Não existe no endereço: ${bad.join(', ')}` };
  if (hex.length > 7) return { ok: false, hex, msg: 'Máximo de 7 caracteres (8 levaria dias).' };
  return { ok: true, hex };
}
const fmtSecs = (x) => (x < 60 ? `${Math.max(1, Math.round(x))} s` : x < 3600 ? `${Math.round(x / 60)} min` : x < 86400 ? `${(x / 3600).toFixed(1).replace('.', ',')} h` : `${Math.round(x / 86400)} dias`);
function vanityEta(len) { const rate = S.vanityRate || 4000; return `Previsão: ~${fmtSecs(16 ** len / rate)} ${S.vanityRate ? '' : '(estimativa)'}`; }

let vanityTimer;
async function vanityPoll() {
  clearTimeout(vanityTimer);
  if (!S.add || S.add.step !== 'vanityRun') return;
  const r = await api.vanityStatus();
  const st = r.data;
  S.add.st = st;
  if (st.rate) S.vanityRate = st.rate;
  if (st.address) {
    const f = (await api.vanityTake()).data;
    if (f) { S.add = { step: 'new', phrase: f.phrase, vanity: f.address, name: '0x' + S.add.hex.toUpperCase() }; return draw(); }
  }
  if (!st.running && st.error) return draw();
  draw();
  vanityTimer = setTimeout(vanityPoll, 700);
}

// ---------- Desenho e navegação ----------
function draw() {
  document.documentElement.dataset.t = S.st?.prefs?.theme === 'light' ? 'light' : '';
  const keep = document.activeElement?.id;
  const selStart = document.activeElement?.selectionStart;
  let h = '';
  if (S.screen === 'onb') h = onb();
  else if (S.screen === 'unlock') h = unlockView();
  else if (S.screen === 'app') h = shell(({ home, send: sendView, recv: recvView, swap: swapView, dca: dcaView, hist: histView, cfg: cfgView })[S.v]()) + (S.add ? addDlg() : S.ov);
  $('root').innerHTML = h;
  if (keep && $(keep) && !S.ov && !S.add) { $(keep).focus(); try { if (selStart != null) $(keep).setSelectionRange(selStart, selStart); } catch {} }
  if (S.screen === 'unlock' && $('upw')) $('upw').focus();
}

// redesenha sem apagar o que a pessoa está digitando numa janelinha
function soft() { if (!document.querySelector('.dlg input, .dlg textarea')) draw(); }

async function refresh() {
  if (S.loading) return;
  S.loading = true; soft();
  try { S.data = await call('overview'); } catch (e) { S.loading = false; if (/bloqueada/.test(e.message)) return toLock(); }
  S.loading = false; S.lastRefresh = Date.now(); soft();
}

async function loadHist() {
  S.histLoading = true; soft();
  try { S.hist = await call('history'); } catch { S.hist = { items: [], errors: [], bscNoKey: false }; }
  S.histLoading = false; soft();
}

async function loadRecv() {
  if (!S.recvNet) return;
  S.recv = null; soft();
  const r = await api.receive(S.recvNet);
  S.recv = r.ok ? r.data : null; soft();
}

async function loadSwap() {
  if (isWatch()) return;
  try { S.swapAssets = await call('swapAssets'); } catch { S.swapAssets = []; }
  soft();
  try { S.swaps = await call('swapList'); } catch { /* fica sem lista */ }
  soft();
}

let estTimer, estSeq = 0;
function estimate() {
  clearTimeout(estTimer);
  const s = S.swap;
  const v = s.max ? null : normAmount(s.amt);
  if (!s.max && !(Number(v) > 0)) { s.routes = null; s.routesBusy = false; return soft(); }
  s.routesBusy = true; soft();
  estTimer = setTimeout(async () => {
    const my = ++estSeq;
    let r;
    try { r = await call('swapRoutes', { from: s.from, to: s.to, amount: v, max: s.max }); } catch (e) { r = { routes: [], errors: [e.message] }; }
    if (my !== estSeq) return; // chegou uma cotação mais nova
    s.routes = r; s.routesBusy = false; soft();
  }, 700);
}

function go(v) {
  S.v = v; S.ov = ''; S.add = null;
  if (v === 'hist' && !S.hist) loadHist();
  if (v === 'recv') { S.recvNet ||= recvNets()[0]?.[0]; loadRecv(); }
  if (v === 'swap') loadSwap();
  if (v === 'dca') { if (S.dca) S.dca.editing = false; loadDca(true); }
  if (v === 'cfg') call('listTokens').then((t) => { S.tokens = t; soft(); });
  draw(); scrollTo(0, 0);
}

async function toLock() {
  await call('lock').catch(() => {});
  Object.assign(S, { screen: 'unlock', data: null, hist: null, recv: null, recvNet: null, ov: '', add: null, v: 'home', send: blankSend(), swap: blankSwap(), swaps: null });
  draw();
}

async function enterApp() {
  S.st = await call('status');
  S.screen = 'app'; S.v = 'home'; draw();
  refresh();
  api.appVersion().then((r) => { S.version = r.data; });
  api.updState().then((r) => {
    S.auto = !!(r.ok && r.data.auto);
    if (S.auto) { S.upd = r.data; soft(); api.onUpd((u) => { S.upd = u; if (S.v === 'home' && !S.ov) soft(); }); }
    else api.checkUpdate().then((x) => { if (x.ok && x.data) { S.update = x.data; soft(); } });
  });
}

function updBanner() {
  const u = S.auto && S.upd;
  if (!u || S.updLater || !['downloading', 'ready'].includes(u.state)) return '';
  if (u.state === 'downloading') return `<div class="card gl upd"><i class="ti ti-download"></i><div style="flex:1"><div>Baixando a versão ${esc(u.version || '')}</div><div class="pb"><span style="width:${Number(u.pct) || 0}%"></span></div></div><span class="sm mut">${Number(u.pct) || 0}%</span></div>`;
  return `<div class="card gl upd"><i class="ti ti-circle-check" style="color:var(--up)"></i><div style="flex:1"><div>Versão ${esc(u.version || '')} pronta</div><div class="sm mut">Reinicia em poucos segundos</div></div><button class="btn" data-act="upd-later">Depois</button><button class="btn pri" data-act="upd-go"><i class="ti ti-refresh"></i>Reiniciar</button></div>`;
}

async function switchTo(id) {
  S.st = await call('setActive', id);
  Object.assign(S, { data: null, hist: null, recv: null, recvNet: null, ov: '', add: null, send: blankSend(), swap: blankSwap(), swaps: null, homeNet: 'all' });
  go(S.v === 'cfg' ? 'cfg' : 'home');
  refresh();
}

async function afterAdd(st) {
  S.st = st; S.busy = false; S.add = null;
  Object.assign(S, { data: null, hist: null, recv: null, recvNet: null, send: blankSend(), swap: blankSwap(), swaps: null });
  go('home'); refresh();
}

async function setPref(o) { S.st.prefs = await call('setPrefs', o); draw(); }
function showErr(id, msg) { const e = $(id); if (e) e.textContent = msg; }
function readPw() {
  const a = $('pw1').value, b = $('pw2').value;
  if (a.length < 8) throw new Error('A senha precisa ter pelo menos 8 caracteres.');
  if (a !== b) throw new Error('As senhas não são iguais.');
  return a;
}
const watchInput = () => ({ name: $('wname').value, evm: $('wevm').value, btc: $('wbtc').value, sol: $('wsol').value });

async function busyRun(errId, fn) {
  S.busy = true; draw();
  try { await fn(); } catch (e) { S.busy = false; draw(); showErr(errId, e.message); return; }
  S.busy = false;
}

// ---------- Ações ----------
const actions = {
  'onb-new': () => { S.onb = { step: 'pw' }; draw(); },
  'onb-imp': () => { S.onb = { step: 'imp' }; draw(); },
  'onb-watch': () => { S.onb = { step: 'watch' }; draw(); },
  'onb-back': () => { S.onb = { step: S.onb.step === 'words' ? 'pw' : 'start' }; draw(); },
  'onb-pw': async () => { try { const pw = readPw(); S.onb = { step: 'words', pw, phrase: await call('newMnemonic') }; draw(); } catch (e) { showErr('err', e.message); } },
  'onb-words': () => {
    if (!$('ck').checked) return showErr('err', 'Marque a caixa depois de anotar as palavras.');
    S.onb.step = 'check'; S.onb.ask = pickAsk(); draw();
  },
  'onb-showwords': () => { S.onb.step = 'words'; draw(); },
  'onb-check': () => {
    const w = S.onb.phrase.split(' ');
    if (!S.onb.ask.every((n) => $('w' + n).value.trim().toLowerCase() === w[n])) return showErr('err', 'Alguma palavra não confere. Confira no papel.');
    busyRun('err', async () => { await call('create', S.onb.pw, { kind: 'seed', phrase: S.onb.phrase, imported: false }); S.onb = { step: 'start' }; S.busy = false; await enterApp(); });
  },
  'onb-import': async () => {
    const ph = $('ph').value;
    let pw;
    try { if (!(await call('validMnemonic', ph))) throw new Error('Frase inválida. Confira as palavras, a ordem e a grafia.'); pw = readPw(); } catch (e) { return showErr('err', e.message); }
    busyRun('err', async () => { await call('create', pw, { kind: 'seed', phrase: ph, imported: true }); S.busy = false; await enterApp(); });
  },
  'onb-watchgo': () => {
    let pw; const w = watchInput();
    try { pw = readPw(); } catch (e) { return showErr('err', e.message); }
    busyRun('err', async () => { await call('create', pw, { kind: 'watch', ...w }); S.busy = false; await enterApp(); });
  },
  unlock: () => {
    const pw = $('upw').value;
    if (!pw) return showErr('err', 'Digite a senha.');
    busyRun('err', async () => { await call('unlock', pw); S.busy = false; await enterApp(); });
  },
  lock: () => toLock(),
  refresh: () => refresh(),
  hide: () => setPref({ hide: !S.st.prefs.hide }),
  theme: () => setPref({ theme: S.st.prefs.theme === 'light' ? 'dark' : 'light' }),
  accounts: () => openAccounts(),
  'addr-use': async (el) => { const i = Number(el.dataset.i); if (S.addrs && i === S.addrs.idx) { S.ov = ''; return draw(); } addrChanged(await call('useAddress', i)); },
  'addr-new': async () => { await call('newAddress'); addrChanged(await call('status'), true); },
  'addr-rm': (el) => {
    const x = S.addrs.list.find((y) => y.i === Number(el.dataset.i));
    const nm = esc(x.name || 'Endereço ' + (x.i + 1));
    const bal = x.brl == null ? '<p class="warn"><i class="ti ti-alert-triangle"></i> O saldo deste endereço ainda não foi conferido. Use ele uma vez antes, ou confira depois criando de novo.</p>'
      : x.brl > 0.01 ? `<p class="warn"><i class="ti ti-alert-triangle"></i> Este endereço tem ${brl(x.brl)}. O dinheiro não some: ele continua na sua frase secreta e volta ao criar um novo endereço, mas o ideal é enviar para outro antes.</p>`
      : '<p class="sm mut">Sem saldo. Ele sai só da lista; se criar um novo endereço depois, esse número volta.</p>';
    S.ov = `<div class="ov"><div class="dlg gl"><h2>Apagar ${nm}?</h2>${bal}<div class="err" id="err2"></div>
      <div style="display:flex;gap:8px"><button class="btn" data-act="accounts" style="flex:1">Cancelar</button><button class="btn pri" data-act="addr-rm-go" data-i="${x.i}" style="flex:1">Apagar</button></div></div></div>`;
    draw();
  },
  'addr-rm-go': async (el) => {
    try { await addrChanged(await call('removeAddress', Number(el.dataset.i)), true); }
    catch (e) { showErr('err2', e.message); }
  },
  'addr-showh': () => { S.showHidden = !S.showHidden; S.ov = accountsDlg(); draw(); },
  'addr-hide': async (el) => { try { S.addrs = await call('hideAddress', Number(el.dataset.i), !!el.dataset.h); } catch { return; } S.ov = accountsDlg(); draw(); },
  'addr-name': (el) => {
    const x = S.addrs.list.find((y) => y.i === Number(el.dataset.i));
    S.ov = `<div class="ov"><div class="dlg gl"><h2>Nome do endereço ${x.i + 1}</h2><div class="f"><label for="anm">Nome</label><input class="in" id="anm" maxlength="24" value="${esc(x.name)}" placeholder="Trabalho"></div>
      <div style="display:flex;gap:8px"><button class="btn" data-act="accounts" style="flex:1">Voltar</button><button class="btn pri" data-act="addr-name-save" data-i="${x.i}" style="flex:1">Salvar</button></div></div></div>`;
    draw(); $('anm')?.focus();
  },
  'addr-name-save': async (el) => { await call('nameAddress', Number(el.dataset.i), $('anm').value); S.st = await call('status'); openAccounts(); },
  'acc-use': (el) => { if (el.dataset.id === S.st.active) { S.ov = ''; return draw(); } switchTo(el.dataset.id); },
  'acc-ren': (el) => {
    const x = S.st.accounts.find((a) => a.id === el.dataset.id);
    S.ov = `<div class="ov"><div class="dlg gl"><h2>Renomear</h2><div class="f"><label for="rn">Nome</label><input class="in" id="rn" maxlength="40" value="${esc(x.name)}"></div>
      <div style="display:flex;gap:8px"><button class="btn" data-act="close" style="flex:1">Cancelar</button><button class="btn pri" data-act="acc-ren-save" data-id="${esc(x.id)}" style="flex:1">Salvar</button></div></div></div>`;
    draw(); $('rn').select();
  },
  'acc-ren-save': async (el) => { S.st = await call('renameAccount', el.dataset.id, $('rn').value); S.ov = ''; draw(); },
  'acc-rm': (el) => {
    const x = S.st.accounts.find((a) => a.id === el.dataset.id);
    S.ov = pwDlg(`Remover “${esc(x.name)}”`, x.type === 'seed'
      ? '<p class="warn"><i class="ti ti-alert-triangle"></i> Sem as 12 palavras dessa carteira anotadas, o dinheiro dela fica inacessível. Confirme que você tem a frase antes.</p>'
      : '<p class="sm mut">É só uma carteira de visualização: nenhum dinheiro é afetado.</p>', 'acc-rm-go', '', x.id);
    draw(); $('dpw').focus();
  },
  'acc-rm-go': async (el) => {
    try { S.st = await call('removeAccount', el.dataset.id, $('dpw').value); S.ov = ''; Object.assign(S, { data: null, hist: null, recv: null, recvNet: null, swaps: null }); go('cfg'); refresh(); }
    catch (e) { showErr('err2', e.message); }
  },
  'add-start': () => { S.ov = ''; S.add = { step: 'choose' }; draw(); },
  'add-new': async () => { S.add = { step: 'new', phrase: await call('newMnemonic'), name: '' }; draw(); },
  'add-imp': () => { S.add = { step: 'imp' }; draw(); },
  'add-watch': () => { S.add = { step: 'watch' }; draw(); },
  'add-vanity': () => { S.add = { step: 'vanity', raw: '' }; draw(); $('vraw').focus(); },
  'vanity-go': async () => {
    const v = vanityPrefix($('vraw').value);
    if (!v.ok || !v.hex) return showErr('err2', v.msg || 'Digite o começo do endereço.');
    const r = await api.vanityStart(v.hex);
    if (!r.ok) return showErr('err2', r.error);
    S.add = { step: 'vanityRun', hex: v.hex, st: { workers: r.data.workers } }; draw(); vanityPoll();
  },
  'vanity-stop': async () => { await api.vanityStop(); S.add = { step: 'vanity', raw: S.add.hex }; draw(); },
  'add-new-next': () => {
    if (!$('ck').checked) return showErr('err2', 'Marque a caixa depois de anotar as palavras.');
    S.add.name = $('aname').value; S.add.step = 'check'; S.add.ask = pickAsk(); draw();
  },
  'add-new-save': () => {
    const w = S.add.phrase.split(' ');
    if (!S.add.ask.every((n) => $('w' + n).value.trim().toLowerCase() === w[n])) return showErr('err2', 'Alguma palavra não confere. Confira no papel.');
    busyRun('err2', async () => afterAdd(await call('addSeedAccount', S.add.phrase, S.add.name || 'Nova carteira', false)));
  },
  'add-imp-save': () => { const n = $('aname').value, ph = $('ph').value; busyRun('err2', async () => afterAdd(await call('addSeedAccount', ph, n || 'Importada', true))); },
  'add-watch-save': () => { const w = watchInput(); busyRun('err2', async () => afterAdd(await call('addWatchAccount', w))); },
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
      s.busy = false; S.review = r; S.ov = reviewDlg(r); draw();
    } catch (e) { s.busy = false; s.err = e.message; draw(); }
  },
  confirm: async (el) => {
    S.busy = true; S.ov = reviewDlg(S.review); draw();
    try {
      const r = await call('confirm', el.dataset.id);
      S.busy = false;
      S.ov = doneDlg('Enviado', `${amt(S.review.amount, S.review.sym)} ${esc(S.review.sym)} a caminho na rede ${esc(S.review.netName)}.`, r, 'sent-done');
      S.send = { ...blankSend(), i: S.send.i };
      draw();
    } catch (e) { S.busy = false; S.ov = reviewDlg(S.review); draw(); showErr('err2', e.message); }
  },
  'sent-done': () => { S.ov = ''; S.hist = null; go('hist'); setTimeout(refresh, 4000); },
  'swap-max': () => { S.swap.max = !S.swap.max; S.swap.err = ''; estimate(); draw(); },
  'swap-flip': () => { const s = S.swap; [s.from, s.to] = [s.to, s.from]; s.amt = ''; s.max = false; s.routes = null; draw(); },
  'swap-more': () => { S.swap.showAll = !S.swap.showAll; draw(); },
  'swap-pick': (el) => { S.swap.route = el.dataset.p; S.swap.showAll = false; draw(); },
  'swap-review': async () => {
    const s = S.swap;
    const v = s.max ? null : normAmount(s.amt);
    if (!s.max && !(Number(v) > 0)) { s.err = 'Informe uma quantidade válida.'; return draw(); }
    s.err = ''; s.busy = true; draw();
    try { const q = await call('swapQuote', { from: s.from, to: s.to, amount: v, max: s.max, speed: 1, provider: s.route }); s.busy = false; S.squote = q; S.ov = swapDlg(q); draw(); }
    catch (e) { s.busy = false; s.err = e.message; draw(); }
  },
  'swap-go': async (el) => {
    S.busy = true; S.ov = swapDlg(S.squote); draw();
    try {
      const r = await call('confirm', el.dataset.id);
      S.busy = false;
      S.ov = doneDlg('Troca enviada', `${amt(S.squote.amountIn, S.squote.fromSym)} ${esc(S.squote.fromSym)} → ${esc(S.squote.toSym)} pela ${esc(S.squote.providerName)}. Em ${mins(S.squote.seconds)} chega na sua carteira; acompanhe em “Suas trocas”.`, { ...r, url: r.track || r.url }, 'swap-done');
      S.swap = { ...blankSwap(), from: S.swap.from, to: S.swap.to };
      draw();
    } catch (e) { S.busy = false; S.ov = swapDlg(S.squote); draw(); showErr('err2', e.message); }
  },
  'swap-done': () => { S.ov = ''; S.hist = null; loadSwap(); draw(); setTimeout(refresh, 5000); },
  'bn-open': (el) => api.openBinance(el.dataset.w),
  'bn-save': async () => {
    const key = $('bkey').value, sec = $('bsec').value;
    S.dca.busy = true; S.dca.err = ''; draw();
    const r = await api.dca('saveKeys', key, sec);
    S.dca.busy = false;
    if (!r.ok) { S.dca.err = r.error; return draw(); }
    await loadDca(true); dcaStartEdit(); draw();
  },
  'bn-test': async () => {
    const r = await api.dca('markets');
    S.dca.err = r.ok ? 'Chave funcionando.' : r.error; draw();
  },
  'bn-clear': async () => { await api.dca('clearKeys'); S.dca.editing = false; await loadDca(false); },
  'd-every': (el) => { dcaReadForm(); S.dca.form.every = +el.dataset.m; draw(); },
  'd-more': () => { dcaReadForm(); S.dca.form.more = !S.dca.form.more; draw(); },
  'd-notify': () => { dcaReadForm(); S.dca.form.notifyBuys = !S.dca.form.notifyBuys; draw(); },
  'd-login': () => { dcaReadForm(); S.dca.form.launchAtLogin = !S.dca.form.launchAtLogin; draw(); },
  'dca-edit': () => { dcaStartEdit(); draw(); },
  'dca-cancel': () => { S.dca.editing = false; S.dca.err = ''; draw(); },
  'dca-save': async () => {
    dcaReadForm();
    const f = S.dca.form;
    const { more, ...cfg } = f;
    S.dca.busy = true; S.dca.err = ''; draw();
    const r = await api.dca('setConfig', cfg);
    S.dca.busy = false;
    if (!r.ok) { S.dca.err = r.error; return draw(); }
    S.dca.st = r.data; S.dca.editing = false; draw();
  },
  'dca-toggle': async () => {
    const r = await api.dca('setEnabled', !S.dca.st.running);
    if (!r.ok) S.dca.err = r.error; else { S.dca.err = ''; S.dca.st = r.data; }
    draw(); setTimeout(() => loadDca(false), 3000);
  },
  'dca-wd': async () => {
    S.dca.busy = true; S.dca.err = ''; draw();
    const r = await api.dca('withdrawNow');
    S.dca.busy = false;
    S.dca.err = r.ok ? (r.data ? '' : 'Nada para sacar ainda.') : r.error;
    await loadDca(true);
  },
  close: () => { if (S.add?.step === 'vanityRun') api.vanityStop(); S.ov = ''; S.add = null; S.busy = false; draw(); },
  copy: async (el) => { await api.copy(el.dataset.text); const old = el.innerHTML; el.innerHTML = '<i class="ti ti-check"></i>' + (old.includes('Copiar') ? 'Copiado' : ''); setTimeout(() => { if (el.isConnected) el.innerHTML = old; }, 1500); },
  open: (el) => api.open(el.dataset.url),
  'hist-reload': () => loadHist(),
  eskeys: () => api.openEtherscanKeys(),
  savenkey: async () => { await setPref({ nearKey: $('nkey').value.trim() }); },
  savekey: async () => { await setPref({ etherscanKey: $('eskey').value.trim() }); S.hist = null; },
  addtoken: async () => {
    const net = $('tnet').value, addr = $('taddr').value.trim();
    if (!addr) return showErr('terr', 'Cole o endereço do contrato.');
    try { await call('addToken', net, addr); S.tokens = await call('listTokens'); S.swapAssets = null; draw(); refresh(); }
    catch (e) { showErr('terr', e.message); }
  },
  rmtoken: async (el) => { await call('removeToken', el.dataset.net, el.dataset.addr); S.tokens = await call('listTokens'); S.swapAssets = null; draw(); refresh(); },
  seed: () => { S.ov = pwDlg('Ver frase de recuperação', '<p class="warn"><i class="ti ti-alert-triangle"></i> Confira se ninguém está vendo sua tela.</p>', 'seed-show'); draw(); $('dpw').focus(); },
  'seed-show': async () => {
    try { const ph = await call('revealSeed', $('dpw').value, S.st.active); S.ov = `<div class="ov"><div class="dlg gl"><h2>Frase de “${esc(cur()?.name)}”</h2>${words(ph)}<button class="btn pri" data-act="close" style="width:100%">Fechar</button></div></div>`; draw(); }
    catch (e) { showErr('err2', e.message); }
  },
  pwdlg: () => { S.ov = pwDlg('Trocar senha', '', 'pw-save', `<div class="f"><label for="npw1">Nova senha</label><input class="in" id="npw1" type="password" autocomplete="new-password"></div><div class="f"><label for="npw2">Repita a nova senha</label><input class="in" id="npw2" type="password" autocomplete="new-password"></div>`); draw(); $('dpw').focus(); },
  'pw-save': async () => {
    if ($('npw1').value !== $('npw2').value) return showErr('err2', 'As senhas novas não são iguais.');
    try { await call('changePassword', $('dpw').value, $('npw1').value); S.ov = ''; draw(); } catch (e) { showErr('err2', e.message); }
  },
  rmdlg: () => { S.ov = pwDlg('Remover tudo', '<p class="warn"><i class="ti ti-alert-triangle"></i> Isso apaga todas as carteiras deste computador. Sem as frases de 12 palavras anotadas, o dinheiro fica perdido para sempre.</p>', 'rm-go', '<div class="f"><label for="cf">Digite APAGAR para confirmar</label><input class="in" id="cf" autocomplete="off"></div>'); draw(); $('dpw').focus(); },
  'rm-go': async () => {
    if ($('cf').value.trim() !== 'APAGAR') return showErr('err2', 'Digite APAGAR para confirmar.');
    try { await call('removeWallet', $('dpw').value); S.st = await call('status'); Object.assign(S, { screen: 'onb', onb: { step: 'start' }, ov: '', data: null, hist: null }); draw(); }
    catch (e) { showErr('err2', e.message); }
  },
  'upd-hide': () => { S.update = null; draw(); },
  'upd-later': () => { S.updLater = true; draw(); },
  'upd-go': async () => { await api.updInstall(); },
  'upd-check': async () => {
    showErr('updmsg', 'Procurando…');
    if (S.auto) {
      if (S.upd?.state === 'ready') { S.updLater = false; go('home'); return; }
      const a = await api.updCheck();
      return showErr('updmsg', a.data ? 'Baixando a versão nova. O aviso aparece no início quando estiver pronta.' : 'Você já está na versão mais recente.');
    }
    const r = await api.checkUpdate();
    if (r.ok && r.data) { S.update = r.data; draw(); } else showErr('updmsg', 'Você já está na versão mais recente.');
  },
};

function doneDlg(title, text, r, act) {
  return `<div class="ov"><div class="dlg gl" style="text-align:center"><i class="ti ti-circle-check" style="font-size:44px;color:var(--up)"></i><h2 style="margin:8px 0 4px">${title}</h2>
    <p class="sm mut">${text}</p><p class="mono sm mut" style="word-break:break-all">${esc(r.hash)}</p>
    <div style="display:flex;gap:8px;justify-content:center"><button class="btn" data-act="open" data-url="${esc(r.url)}"><i class="ti ti-external-link"></i>Acompanhar</button><button class="btn pri" data-act="${act}">Ok</button></div></div></div>`;
}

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
    const a = S.data?.assets[S.send.i], p = a && price(a.sym);
    if ($('amtbrl') && p) $('amtbrl').textContent = '≈ ' + brl(Number(normAmount(e.target.value) || 0) * p);
  }
  if (id === 'samt' && !S.swap.max) { S.swap.amt = e.target.value; S.swap.err = ''; estimate(); }
  if (id === 'vraw' && S.add) {
    S.add.raw = e.target.value;
    const v = vanityPrefix(e.target.value);
    $('vprev').innerHTML = v.ok && v.hex ? `0x<b>${esc(v.hex.toUpperCase())}</b>…` : '0x…';
    $('vinfo').className = 'sm ' + (v.ok ? 'mut' : 'warn');
    $('vinfo').textContent = v.ok ? (v.hex ? vanityEta(v.hex.length) : '') : v.msg;
  }
});

document.addEventListener('change', (e) => {
  const id = e.target.id;
  if (id === 'hnet') { S.homeNet = e.target.value; return draw(); }
  if (id === 'as') { S.send.i = +e.target.value; S.send.amt = ''; S.send.max = false; S.send.err = ''; draw(); }
  if (id === 'lockMin') setPref({ lockMin: +e.target.value });
  if (id === 'd_asset') { dcaReadForm(); S.dca.form.asset = e.target.value; S.dca.form.destAcct = null; draw(); }
  if (id === 'd_dest') { dcaReadForm(); draw(); }
  if (id === 'sfrom' || id === 'sto') {
    const s = S.swap;
    const v = e.target.value;
    if (id === 'sfrom') { if (v === s.to) s.to = s.from; s.from = v; s.amt = ''; s.max = false; } else { if (v === s.from) s.from = s.to; s.to = v; }
    s.routes = null; s.route = null; s.err = ''; draw(); estimate();
  }
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && (S.ov || S.add) && !S.busy) return actions.close();
  if (e.key !== 'Enter' || e.target.tagName === 'TEXTAREA') return;
  if (e.target.id === 'upw') actions.unlock();
  else if (e.target.id === 'vraw') actions['vanity-go']();
  else if (e.target.closest('.dlg')) { const b = e.target.closest('.dlg').querySelector('.btn.pri'); if (b) b.click(); }
});

// Bloqueio automático por inatividade e atualização periódica
let lastAct = Date.now();
['mousemove', 'keydown', 'click', 'wheel'].forEach((ev) => document.addEventListener(ev, () => { lastAct = Date.now(); }, { passive: true }));
setInterval(() => {
  if (S.screen !== 'app' || S.busy) return;
  if (Date.now() - lastAct > (S.st.prefs.lockMin || 5) * 60000) return toLock();
  if (S.v === 'home' && Date.now() - (S.lastRefresh || 0) > 90000) refresh();
  if (S.v === 'dca' && S.dca?.st?.hasKeys && !S.dca.editing) loadDca(false);
  if (S.v === 'swap' && (S.swaps || []).some((x) => x.status === 'pending') && Date.now() - (S.lastSwapPoll || 0) > 30000) { S.lastSwapPoll = Date.now(); loadSwap(); }
}, 15000);

if (api.onDcaStep) api.onDcaStep((step) => { if (S.dca?.st) { S.dca.st.step = step; soft(); if (!step) loadDca(true); } });

(async () => {
  S.st = await call('status');
  S.screen = S.st.exists ? (S.st.unlocked ? 'app' : 'unlock') : 'onb';
  draw();
  if (S.screen === 'app') enterApp();
})();
}
