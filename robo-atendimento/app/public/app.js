// Painel — Angelu's Sistemas
const $ = (s) => document.querySelector(s);
const $$ = (s) => document.querySelectorAll(s);
const DIAS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
const SITUACOES = { marcado: 'Marcado', confirmado: 'Confirmado', cancelado: 'Cancelado', concluido: 'Atendido', faltou: 'Faltou' };

let token = localStorage.getItem('token_painel') || '';
let config = null;
let diaAtual = hoje();
let modoSemana = false;
let ultimoEvento = 0;
let agendaAtual = [];
const FORMAS = { pix: 'Pix', dinheiro: 'Dinheiro', debito: 'Débito', credito: 'Crédito' };

function hoje() { const d = new Date(); return fmt(d); }
function fmt(d) { return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
function somar(s, n) { const [a, m, d] = s.split('-').map(Number); const x = new Date(a, m - 1, d); x.setDate(x.getDate() + n); return fmt(x); }
function bonita(s) { const [a, m, d] = s.split('-').map(Number); const x = new Date(a, m - 1, d); const dia = DIAS[x.getDay()]; return `${dia[0].toUpperCase() + dia.slice(1)}, ${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}`; }
const dinheiro = (v) => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

async function api(caminho, opcoes = {}) {
  const r = await fetch(caminho, {
    ...opcoes,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: opcoes.body ? JSON.stringify(opcoes.body) : undefined,
  });
  const dados = await r.json().catch(() => ({}));
  if (r.status === 401 && !caminho.includes('login')) { sair(); throw new Error(dados.erro || 'Faça login novamente.'); }
  if (!r.ok) throw new Error(dados.erro || 'Algo deu errado.');
  return dados;
}

function avisar(texto, tipo = '') {
  const el = document.createElement('div');
  el.className = `aviso ${tipo}`; el.textContent = texto;
  $('#avisos').appendChild(el);
  setTimeout(() => el.remove(), 6000);
}

function bip() {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    [0, 0.18].forEach((t) => {
      const o = ctx.createOscillator(); const g = ctx.createGain();
      o.frequency.value = 880; o.connect(g); g.connect(ctx.destination);
      g.gain.setValueAtTime(0.15, ctx.currentTime + t); o.start(ctx.currentTime + t); o.stop(ctx.currentTime + t + 0.12);
    });
  } catch { /* sem som */ }
}

// ---------------- Entrada ----------------
let criandoSenha = false;
async function iniciar() {
  let info;
  try { info = await fetch('/api/inicio').then((r) => r.json()); }
  catch {
    document.body.innerHTML = '<p style="font-family:sans-serif;padding:40px;text-align:center">Não consegui falar com o robô. Aguarde alguns segundos e a tela vai recarregar…</p>';
    setTimeout(() => location.reload(), 3000);
    return;
  }
  $('#nomeEmpresa').textContent = info.empresa;
  document.title = `Agenda — ${info.empresa}`;
  if (token) { try { await api('/api/status'); return abrirApp(); } catch { /* pede login */ } }
  criandoSenha = !info.temSenha;
  $('#telaEntrada').classList.remove('oculto');
  if (criandoSenha) {
    $('#textoEntrada').textContent = 'Primeiro acesso: crie a senha do painel';
    $('#senha2').classList.remove('oculto'); $('#senha2').required = true;
    $('#botaoEntrar').textContent = 'Criar senha e entrar';
  }
}

$('#formEntrada').addEventListener('submit', async (e) => {
  e.preventDefault(); $('#erroEntrada').textContent = '';
  const senha = $('#senha').value;
  try {
    let r;
    if (criandoSenha) {
      if (senha !== $('#senha2').value) throw new Error('As senhas não são iguais.');
      r = await api('/api/senha/criar', { method: 'POST', body: { senha } });
    } else r = await api('/api/login', { method: 'POST', body: { senha } });
    token = r.token; localStorage.setItem('token_painel', token);
    $('#telaEntrada').classList.add('oculto');
    abrirApp();
  } catch (err) { $('#erroEntrada').textContent = err.message; }
});

function sair() { localStorage.removeItem('token_painel'); token = ''; location.reload(); }

async function abrirApp() {
  $('#app').classList.remove('oculto');
  config = await api('/api/config');
  $('#tituloTopo').textContent = config.empresa;
  preencherProcedimentos();
  $('#novoData').value = hoje(); $('#bloqData').value = hoje();
  carregarAgenda(); atualizarStatus(); carregarBloqueios(); preencherAjustes(); montarGrade(); carregarDia(); carregarInfoApp(); carregarLicenca();
  const ev = await api('/api/eventos'); ultimoEvento = ev.ultimo;
  setInterval(atualizarStatus, 5000);
  setInterval(verificarEventos, 10000);
}

// ---------------- Situação do WhatsApp ----------------
async function atualizarStatus() {
  try {
    const s = await api('/api/status');
    const el = $('#situacao');
    el.textContent = s.conectado ? `WhatsApp conectado${s.robo_ligado ? '' : ' · robô pausado'}` : (s.qr ? 'WhatsApp aguardando conexão' : 'Conectando ao WhatsApp…');
    el.classList.toggle('ok', s.conectado);
    $('#roboLigado').checked = s.robo_ligado;
    $('#avisoQr').classList.toggle('oculto', s.conectado);
    $('#imagemQr').classList.toggle('oculto', !s.qr);
    if (s.qr) $('#imagemQr').src = s.qr;
  } catch { /* tenta de novo */ }
}
$('#roboLigado').addEventListener('change', async (e) => {
  await api('/api/robo', { method: 'POST', body: { ligado: e.target.checked } });
  avisar(e.target.checked ? 'Robô ligado: ele volta a responder os clientes.' : 'Robô pausado: ninguém vai receber resposta automática.');
  atualizarStatus();
});

async function verificarEventos() {
  try {
    const r = await api(`/api/eventos?desde=${ultimoEvento}`);
    ultimoEvento = r.ultimo;
    for (const ev of r.eventos) {
      if (ev.tipo === 'whatsapp') continue;
      avisar(ev.texto, ev.tipo); bip();
    }
    if (r.eventos.length) { carregarAgenda(); carregarSino(); const b = $('#btSino'); b.classList.remove('tocando'); void b.offsetWidth; b.classList.add('tocando'); }
  } catch { /* tenta de novo */ }
}

// ---------------- Agenda ----------------
let pedidoAgenda = 0;
async function carregarAgenda() {
  const meuPedido = ++pedidoAgenda;
  const de = diaAtual; const ate = modoSemana ? somar(diaAtual, 6) : diaAtual;
  $('#diaEscolhido').value = diaAtual;
  $('#diaTitulo').textContent = modoSemana ? `${bonita(de)} a ${bonita(ate).toLowerCase()}` : (diaAtual === hoje() ? `Hoje · ${bonita(de)}` : bonita(de));
  $$('.atalhos button').forEach((b) => b.classList.toggle('ativo',
    (b.dataset.atalho === 'semana' && modoSemana) || (!modoSemana && b.dataset.atalho === 'hoje' && diaAtual === hoje()) ||
    (!modoSemana && b.dataset.atalho === 'amanha' && diaAtual === somar(hoje(), 1))));

  const lista = await api(`/api/agenda?de=${de}&ate=${ate}`);
  if (meuPedido !== pedidoAgenda) return; // chegou uma resposta antiga, ignora
  agendaAtual = lista;
  const ativos = lista.filter((a) => a.status !== 'cancelado');
  const total = ativos.reduce((s, a) => s + (a.preco || 0), 0);
  $('#resumoDia').textContent = ativos.length ? `${ativos.length} atendimento(s) · previsão ${dinheiro(total)}` : '';

  const caixa = $('#listaAgenda'); caixa.innerHTML = '';
  if (!lista.length) { caixa.innerHTML = '<div class="vazio">Nenhum agendamento neste período. 🌿</div>'; return; }
  let diaAnterior = null;
  for (const a of lista) {
    if (modoSemana && a.data !== diaAnterior) {
      diaAnterior = a.data;
      caixa.insertAdjacentHTML('beforeend', `<div class="cabeca-dia">${bonita(a.data)}</div>`);
    }
    const zap = a.cliente_tel ? `<a class="zap" href="https://wa.me/${esc(a.cliente_tel)}" target="_blank">WhatsApp</a>` : '';
    const pagoTxt = a.pago ? `<span class="selo pago">Pago ${dinheiro(a.valor_pago)} · ${FORMAS[a.forma_pagamento] || ''}</span>` : '';
    const receber = !a.pago && a.status !== 'cancelado' && a.status !== 'faltou' ? `<button class="receber" data-receber="${a.id}">💰 Receber</button>` : '';
    const botoes = a.status === 'cancelado' ? '' : `${receber}
      ${a.status !== 'confirmado' ? `<button data-st="confirmado" data-id="${a.id}">Confirmar</button>` : ''}
      <button data-st="concluido" data-id="${a.id}">Atendido</button>
      <button data-st="faltou" data-id="${a.id}">Faltou</button>
      <button class="cancelar" data-st="cancelado" data-id="${a.id}">Cancelar</button>`;
    const editar = a.status === 'cancelado' ? '' : `<button type="button" class="btn-editar" data-editar="${a.id}">✏️ Editar</button>`;
    caixa.insertAdjacentHTML('beforeend', `
      <div class="item ${a.status} ${a.origem === 'teste' ? 'teste' : ''}">
        <div class="hora">${a.hora}<small>até ${a.hora_fim}</small></div>
        <div>
          <div class="nome">${esc(a.cliente_nome)} <span class="selo ${a.status}">${SITUACOES[a.status] || a.status}</span>${pagoTxt}</div>
          <div class="proc">${esc(a.procedimento)}${a.medida ? ` — ${esc(a.medida)}` : ''} · ${a.preco > 0 ? dinheiro(a.preco) : 'valor após avaliação'}${a.origem === 'whatsapp' ? ' · 🤖 robô' : a.origem === 'teste' ? ' · 🧪 teste' : ''}</div>
          ${a.obs ? `<div class="proc">📝 ${esc(a.obs)}</div>` : ''}
        </div>
        <div class="acoes"><button type="button" class="btn-ficha" data-ficha-ag="${a.id}">📋 Ficha</button>${editar}${zap}${botoes}</div>
      </div>`);
  }
}

$('#listaAgenda').addEventListener('click', async (e) => {
  const bf = e.target.closest('[data-ficha-ag]');
  if (bf) { const ag = agendaAtual.find((x) => x.id === Number(bf.dataset.fichaAg)); if (ag) abrirFichaDoCliente(ag.cliente_nome, ag.cliente_tel); return; }
  const be = e.target.closest('[data-editar]');
  if (be) { const ag = agendaAtual.find((x) => x.id === Number(be.dataset.editar)); if (ag) abrirEdicao(ag); return; }
  const rb = e.target.closest('[data-receber]');
  if (rb) { const ag = agendaAtual.find((x) => x.id === Number(rb.dataset.receber)); if (ag) abrirReceber(ag); return; }
  const b = e.target.closest('button[data-st]'); if (!b) return;
  const status = b.dataset.st; let avisarCliente = false;
  if (status === 'cancelado') {
    if (!confirm('Cancelar este agendamento?')) return;
    avisarCliente = confirm('Avisar o cliente pelo WhatsApp sobre o cancelamento?');
  }
  try { await api(`/api/agendamentos/${b.dataset.id}/status`, { method: 'POST', body: { status, avisar: avisarCliente } }); carregarAgenda(); }
  catch (err) { avisar(err.message, 'cancelado'); }
});

$$('.seta').forEach((b) => b.addEventListener('click', () => { diaAtual = somar(diaAtual, Number(b.dataset.dia) * (modoSemana ? 7 : 1)); carregarAgenda(); }));
$('#diaEscolhido').addEventListener('change', (e) => { if (e.target.value) { diaAtual = e.target.value; carregarAgenda(); } });
$$('.atalhos button').forEach((b) => b.addEventListener('click', () => {
  const a = b.dataset.atalho;
  if (a === 'semana') { modoSemana = true; diaAtual = hoje(); }
  else { modoSemana = false; diaAtual = a === 'hoje' ? hoje() : somar(hoje(), 1); }
  carregarAgenda();
}));

// ---------------- Abas ----------------
$$('.menu-baixo button').forEach((b) => b.addEventListener('click', () => {
  $$('.menu-baixo button').forEach((x) => x.classList.toggle('ativo', x === b));
  $$('.aba').forEach((s) => s.classList.toggle('oculto', s.id !== b.dataset.aba));
  if (b.dataset.aba === 'abaAgenda') carregarAgenda();
  if (b.dataset.aba === 'abaCaixa') { carregarCaixa(); carregarListaProdutos(); }
  if (b.dataset.aba === 'abaHorarios') carregarDia();
  if (b.dataset.aba === 'abaFichas') mostrarLista();
  if (b.dataset.aba === 'abaNovo' && editandoId) modoNovo();
  if (b.dataset.aba === 'abaNovo' && !editandoId) carregarHorariosNovo($('#novoHora').value);
  window.scrollTo(0, 0);
}));

// ---------------- Novo agendamento ----------------
function preencherProcedimentos() {
  $('#novoProc').innerHTML = '<option value="">Escolha…</option>' + config.procedimentos.filter((p) => p.ativo !== false)
    .map((p) => `<option value="${esc(p.nome)}">${esc(p.nome)} (${p.duracao} min)</option>`).join('');
}
function medidasNovo() {
  const p = config.procedimentos.find((x) => x.nome === $('#novoProc').value);
  const meds = (p && Array.isArray(p.medidas)) ? p.medidas : [];
  $('#campoMedida').classList.toggle('oculto', !meds.length);
  $('#novoMedida').innerHTML = meds.map((m) => `<option value="${esc(m.nome)}">${esc(m.nome)} — ${dinheiro(m.preco)}</option>`).join('');
}
$('#novoProc').addEventListener('change', medidasNovo);
let editandoId = null;
async function carregarHorariosNovo(manter) {
  const proc = $('#novoProc').value; const data = $('#novoData').value;
  if (!proc || !data) return;
  const horas = await api(`/api/horarios?painel=1&data=${data}&procedimento=${encodeURIComponent(proc)}${editandoId ? `&ignorar=${editandoId}` : ''}`);
  $('#novoHora').innerHTML = horas.length ? horas.map((h) => `<option>${h}</option>`).join('') : '<option value="">Sem horários livres neste dia</option>';
  if (typeof manter === 'string' && horas.includes(manter)) $('#novoHora').value = manter;
}
function modoNovo() {
  editandoId = null;
  $('#tituloNovo').textContent = 'Novo agendamento';
  $('#novoSalvar').textContent = 'Marcar horário';
  $('#novoAvisarTxt').textContent = 'Avisar o cliente pelo WhatsApp';
  $('#novoCancelarEd').classList.add('oculto');
  $('#formNovo').reset(); $('#novoData').value = hoje(); $('#novoAvisar').checked = true; medidasNovo();
}
async function abrirEdicao(a) {
  $('.menu-baixo button[data-aba="abaNovo"]').click();
  editandoId = a.id;
  $('#tituloNovo').textContent = `✏️ Corrigir agendamento de ${a.cliente_nome || 'cliente'}`;
  $('#novoSalvar').textContent = 'Salvar correção';
  $('#novoAvisarTxt').textContent = 'Avisar o cliente pelo WhatsApp sobre a mudança';
  $('#novoCancelarEd').classList.remove('oculto');
  $('#novoNome').value = a.cliente_nome || '';
  $('#novoTel').value = a.cliente_tel ? String(a.cliente_tel).replace(/^55/, '') : '';
  if (![...$('#novoProc').options].some((o) => o.value === a.procedimento)) $('#novoProc').insertAdjacentHTML('beforeend', `<option value="${esc(a.procedimento)}">${esc(a.procedimento)}</option>`);
  $('#novoProc').value = a.procedimento; medidasNovo();
  if (a.medida) $('#novoMedida').value = a.medida;
  $('#novoData').value = a.data;
  $('#novoObs').value = a.obs || '';
  $('#novoAvisar').checked = false;
  await carregarHorariosNovo(a.hora);
  window.scrollTo(0, 0);
}
$('#novoCancelarEd').addEventListener('click', () => { modoNovo(); $('.menu-baixo button[data-aba="abaAgenda"]').click(); });
$('#novoProc').addEventListener('change', carregarHorariosNovo);
$('#novoData').addEventListener('change', carregarHorariosNovo);
$('#formNovo').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const corpo = {
      nome: $('#novoNome').value.trim(), tel: $('#novoTel').value, procedimento: $('#novoProc').value, medida: $('#campoMedida').classList.contains('oculto') ? null : $('#novoMedida').value,
      data: $('#novoData').value, hora: $('#novoHora').value, obs: $('#novoObs').value, avisar: $('#novoAvisar').checked,
    };
    if (editandoId) await api(`/api/agendamentos/${editandoId}`, { method: 'PUT', body: corpo });
    else await api('/api/agendamentos', { method: 'POST', body: corpo });
    avisar(editandoId ? 'Agendamento corrigido! ✅' : 'Agendamento marcado! ✅', 'novo');
    diaAtual = $('#novoData').value; modoSemana = false;
    modoNovo();
    $('.menu-baixo button[data-aba="abaAgenda"]').click();
  } catch (err) { avisar(err.message, 'cancelado'); }
});

// ---------------- Bloqueios ----------------
async function carregarBloqueios() {
  const lista = await api('/api/bloqueios');
  $('#listaBloqueios').innerHTML = lista.length ? lista.map((b) => `
    <div class="item"><div class="hora">${b.inicio === 0 && b.fim === 1440 ? 'Dia<small>inteiro</small>' : `${b.hora}<small>até ${b.hora_fim}</small>`}</div>
    <div><div class="nome">${bonita(b.data)}</div><div class="proc">${esc(b.motivo || 'Bloqueado')}</div></div>
    <div class="acoes"><button class="cancelar" data-bloq="${b.id}">Remover</button></div></div>`).join('')
    : '<div class="vazio">Nenhum horário bloqueado.</div>';
}
$('#formBloqueio').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    await api('/api/bloqueios', { method: 'POST', body: { data: $('#bloqData').value, inicio: $('#bloqIni').value, fim: $('#bloqFim').value, motivo: $('#bloqMotivo').value } });
    avisar('Horário bloqueado.'); $('#bloqIni').value = ''; $('#bloqFim').value = ''; $('#bloqMotivo').value = '';
    carregarBloqueios();
  } catch (err) { avisar(err.message, 'cancelado'); }
});
$('#listaBloqueios').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-bloq]'); if (!b || !confirm('Remover este bloqueio?')) return;
  await api(`/api/bloqueios/${b.dataset.bloq}`, { method: 'DELETE' }); carregarBloqueios();
});

// ---------------- Ajustes ----------------
function preencherAjustes() {
  $('#cfgEmpresa').value = config.empresa; $('#cfgEndereco').value = config.endereco; $('#cfgDona').value = config.telefone_dona;
  $('#cfgProf').value = config.profissionais; $('#cfgIntervalo').value = config.intervalo_minutos;
  $('#cfgLembrete').value = (config.lembretes_horas || [config.lembrete_horas_antes || 24]).join(', ');
  $('#cfgPresenca').checked = config.perguntar_presenca !== false; $('#cfgFalta').checked = config.avisar_cliente_falta !== false; $('#cfgResumo').value = config.resumo_diario_hora || '';
  $('#cfgTolerancia').value = config.tolerancia_minutos ?? 15; $('#cfgAvisoAtraso').value = config.aviso_atraso_minutos ?? 5;
  $('#cfgProcs').innerHTML = '<div class="proc-titulos"><span>Nome</span><span>Apelidos</span><span>Min.</span><span>Valor (R$)</span><span>Ativo</span></div>';
  for (const k of Object.keys(config.mensagens_padrao || {})) {
    const el = $(`#msg-${k}`); if (!el) continue;
    el.value = (config.mensagens && typeof config.mensagens[k] === 'string') ? config.mensagens[k] : config.mensagens_padrao[k];
    el.placeholder = config.mensagens_padrao[k];
  }
  $('#iaLigada').checked = !!config.ia_ligada; $('#iaInfo').value = config.ia_informacoes || ''; $('#iaChave').value = '';
  $('#iaChaveInfo').textContent = config.ia_tem_chave ? '(já tem uma chave salva — deixe em branco para manter)' : '(ainda sem chave)';
  config.procedimentos.forEach(addLinhaProc);
}
function addLinhaProc(p = { nome: '', duracao: 30, preco: 0, ativo: true, apelidos: '' }) {
  $('#cfgProcs').insertAdjacentHTML('beforeend', `
    <div class="proc-linha"><input class="pNome" value="${esc(p.nome)}" placeholder="Nome do procedimento"><input class="pApelidos" value="${esc(p.apelidos || '')}" placeholder="ex.: botox">
    <input class="pDur" type="number" min="5" step="5" value="${p.duracao}"><input class="pPreco" type="number" min="0" step="0.01" value="${p.preco}">
    <input class="pAtivo" type="checkbox" ${p.ativo !== false ? 'checked' : ''}>
    <label class="pAval"><input class="pAvalChk" type="checkbox" ${p.sob_avaliacao ? 'checked' : ''}> Valor só após avaliação <small>(procedimento personalizado, sem preço fixo)</small></label>
    <div class="pDoses">
      <div class="doses-lista">${(p.medidas || []).map(linhaDose).join('')}</div>
      <button type="button" class="botao-leve add-dose">+ Adicionar dose / medida</button>
    </div></div>`);
}
function linhaDose(m = { nome: '', preco: '' }) {
  return `<div class="dose-linha"><input class="dNome" value="${esc(m.nome)}" placeholder="Dose ou medida (ex.: Dose de 2,5 mg)">
    <span class="dRs">R$</span><input class="dPreco" type="number" min="0" step="0.01" value="${m.preco}" placeholder="Preço">
    <button type="button" class="tirar-dose" title="Remover esta dose">✕</button></div>`;
}
$('#cfgProcs').addEventListener('click', (e) => {
  if (e.target.classList.contains('add-dose')) {
    const lista = e.target.parentElement.querySelector('.doses-lista');
    lista.insertAdjacentHTML('beforeend', linhaDose());
    lista.lastElementChild.querySelector('.dNome').focus();
  }
  if (e.target.classList.contains('tirar-dose')) e.target.closest('.dose-linha').remove();
});
$('#addProc').addEventListener('click', () => addLinhaProc());
function lerMedidas(linha, nomeProc) {
  return [...linha.querySelectorAll('.dose-linha')].map((d) => ({ nome: d.querySelector('.dNome').value.trim(), preco: d.querySelector('.dPreco').value }))
    .filter((m) => m.nome || m.preco !== '')
    .map((m) => {
      if (!m.nome) throw new Error(`Falta o nome de uma dose em "${nomeProc}".`);
      if (m.preco === '' || Number(m.preco) < 0) throw new Error(`Falta o preço da dose "${m.nome}" em "${nomeProc}".`);
      return { nome: m.nome, preco: Number(m.preco) };
    });
}
$('#msgOriginais').addEventListener('click', () => {
  if (!confirm('Voltar todas as mensagens ao texto original? (Só vale depois de clicar em Salvar ajustes.)')) return;
  for (const k of Object.keys(config.mensagens_padrao || {})) { const el = $(`#msg-${k}`); if (el) el.value = config.mensagens_padrao[k]; }
});
$('#iaTestar').addEventListener('click', async () => {
  $('#iaTestar').disabled = true; $('#iaResultado').classList.remove('oculto'); $('#iaResultado').textContent = 'Testando… (salve os ajustes antes, se mudou a chave)';
  try { const r = await api('/api/ia/testar', { method: 'POST' }); $('#iaResultado').innerHTML = `✅ Funcionando! Resposta de teste: <i>${esc(r.resposta)}</i>`; }
  catch (err) { $('#iaResultado').innerHTML = `❌ ${esc(err.message)}`; }
  $('#iaTestar').disabled = false;
});
$('#formAjustes').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const procedimentos = [...$$('.proc-linha')].map((l) => ({
      nome: l.querySelector('.pNome').value.trim(), duracao: Number(l.querySelector('.pDur').value),
      preco: Number(l.querySelector('.pPreco').value), ativo: l.querySelector('.pAtivo').checked, sob_avaliacao: l.querySelector('.pAvalChk').checked, apelidos: l.querySelector('.pApelidos').value.trim(),
      medidas: lerMedidas(l, l.querySelector('.pNome').value),
    })).filter((p) => p.nome);
    const mensagens = {};
    for (const k of Object.keys(config.mensagens_padrao || {})) { const el = $(`#msg-${k}`); if (el) mensagens[k] = el.value.trim() || (k === 'obrigado' ? '' : config.mensagens_padrao[k]); }
    config = await api('/api/config', { method: 'PUT', body: {
      empresa: $('#cfgEmpresa').value.trim(), endereco: $('#cfgEndereco').value.trim(), telefone_dona: $('#cfgDona').value.replace(/\D/g, '').replace(/^(?!55)(\d{10,11})$/, '55$1'),
      profissionais: Number($('#cfgProf').value) || 1, intervalo_minutos: Number($('#cfgIntervalo').value) || 30,
      lembretes_horas: $('#cfgLembrete').value.split(/[,;\s]+/).map(Number).filter((h) => h > 0),
      perguntar_presenca: $('#cfgPresenca').checked, avisar_cliente_falta: $('#cfgFalta').checked, resumo_diario_hora: $('#cfgResumo').value, procedimentos, mensagens,
      tolerancia_minutos: Math.max(0, Number($('#cfgTolerancia').value) || 0), aviso_atraso_minutos: Math.max(1, Number($('#cfgAvisoAtraso').value) || 5),
      ia_ligada: $('#iaLigada').checked, ia_chave: $('#iaChave').value.trim(), ia_informacoes: $('#iaInfo').value.trim(),
    } });
    $('#tituloTopo').textContent = config.empresa;
    preencherProcedimentos(); preencherAjustes(); montarGrade();
    avisar('Ajustes salvos! ✅', 'novo');
  } catch (err) { avisar(err.message, 'cancelado'); }
});
$('#trocarSenha').addEventListener('click', async () => {
  try {
    await api('/api/senha/trocar', { method: 'POST', body: { atual: $('#senhaAtual').value, nova: $('#senhaNova').value } });
    $('#senhaAtual').value = ''; $('#senhaNova').value = ''; avisar('Senha trocada! ✅', 'novo');
  } catch (err) { avisar(err.message, 'cancelado'); }
});
$('#desconectar').addEventListener('click', async () => {
  if (!confirm('Desconectar o WhatsApp? O robô para de responder até conectar de novo pelo QR Code.')) return;
  await api('/api/whatsapp/desconectar', { method: 'POST' }); avisar('WhatsApp desconectado. Aguarde o novo QR Code.'); atualizarStatus();
});
$('#sair').addEventListener('click', sair);
$('#gerarCodigo').addEventListener('click', async () => {
  try {
    $('#gerarCodigo').disabled = true;
    const r = await api('/api/whatsapp/codigo', { method: 'POST', body: { numero: $('#numeroClinica').value } });
    $('#codigoGerado').textContent = r.codigo; $('#codigoGerado').classList.remove('oculto'); $('#instrucaoCodigo').classList.remove('oculto');
  } catch (err) { avisar(err.message, 'cancelado'); }
  finally { $('#gerarCodigo').disabled = false; }
});

// ---------------- Testar conversa ----------------
function formatarZap(texto) {
  return esc(texto).replace(/\*([^*\n]+)\*/g, '<b>$1</b>').replace(/(^|\s)_([^_\n]+)_/g, '$1<i>$2</i>');
}
function balao(tipo, texto) {
  const el = document.createElement('div');
  el.className = `balao ${tipo}`; el.innerHTML = formatarZap(texto);
  // opções numeradas viram botõezinhos clicáveis (1, 2, 3...)
  if (tipo === 'robo') {
    const nums = [...new Set([...String(texto).matchAll(/\*(\d{1,2})\.\*/g)].map((m) => m[1]))];
    if (nums.length) {
      const caixa = document.createElement('div'); caixa.className = 'opcoes-chat';
      for (const k of nums) {
        const b = document.createElement('button'); b.type = 'button'; b.className = 'opcao-num'; b.textContent = k;
        b.addEventListener('click', () => { $('#textoChat').value = k; $('#formChat').requestSubmit(); });
        caixa.appendChild(b);
      }
      el.appendChild(caixa);
    }
  }
  $('#chat').appendChild(el); $('#chat').scrollTop = $('#chat').scrollHeight;
}
$('#formChat').addEventListener('submit', async (e) => {
  e.preventDefault();
  const texto = $('#textoChat').value.trim(); if (!texto) return;
  $('#textoChat').value = ''; balao('cliente', texto);
  try {
    const respostas = await api('/api/simular', { method: 'POST', body: { texto } });
    if (!respostas.length) balao('dona', 'O robô não respondeu: a conversa está com uma atendente. Toque em "Recomeçar teste".');
    for (const r of respostas) balao(r.para === 'cliente' ? 'robo' : 'dona', r.texto);
  } catch (err) { avisar(err.message, 'cancelado'); }
  $('#textoChat').focus();
});
$('#reiniciarTeste').addEventListener('click', async () => {
  const r = await api('/api/simular/reiniciar', { method: 'POST' });
  $('#chat').innerHTML = ''; avisar(`Teste recomeçado. ${r.apagados} agendamento(s) de teste apagado(s).`);
  carregarAgenda();
});

// ---------------- Receber pagamento (procedimento + produtos) ----------------
let recebendo = null;   // agendamento sendo recebido (null = venda só de produtos)
let modoVenda = false;
let itensVenda = [];
let produtos = [];
const paraNumero = (t) => Number(String(t || '').replace(/\./g, '').replace(',', '.'));
async function carregarProdutos() { try { produtos = await api('/api/produtos'); } catch { produtos = []; } }
function montarSelectProdutos() {
  $('#recProd').innerHTML = produtos.length
    ? '<option value="">Escolha o produto…</option>' + produtos.map((p) => `<option value="${p.id}">${esc(p.nome)} — ${dinheiro(p.preco)}${p.estoque !== null ? ` (${p.estoque} em estoque)` : ''}</option>`).join('')
    : '<option value="">Nenhum produto cadastrado (cadastre no Caixa)</option>';
}
function atualizarTotalVenda() {
  const proc = modoVenda ? 0 : paraNumero($('#recValor').value);
  const prods = itensVenda.reduce((s, i) => s + i.preco * i.qtd, 0);
  $('#recTotal').textContent = dinheiro(proc + prods);
  $('#recItens').innerHTML = itensVenda.map((i, k) => `<div class="item-venda"><span>${i.qtd}x ${esc(i.nome)}</span><span>${dinheiro(i.preco * i.qtd)} <button type="button" data-tirar="${k}" title="Tirar">✕</button></span></div>`).join('');
}
async function abrirJanelaVenda(ag) {
  await carregarProdutos(); montarSelectProdutos();
  recebendo = ag; modoVenda = !ag; itensVenda = []; $('#recQtd').value = 1;
  $('#recTitulo').textContent = modoVenda ? '🛍️ Vender produto' : '💰 Receber pagamento';
  $('#recCampoValor').classList.toggle('oculto', modoVenda);
  $('#recCampoCliente').classList.toggle('oculto', !modoVenda);
  $('#recProdOpc').classList.toggle('oculto', modoVenda);
  $('#recCliente').value = '';
  $('#recInfo').textContent = ag ? `${ag.cliente_nome} — ${ag.procedimento} (${bonita(ag.data)} às ${ag.hora})` : 'Venda avulsa, sem atendimento.';
  $('#recValor').value = ag ? Number(ag.preco || 0).toFixed(2).replace('.', ',') : '';
  atualizarTotalVenda();
  $('#janelaReceber').classList.remove('oculto');
}
const abrirReceber = (ag) => abrirJanelaVenda(ag);
$('#recValor').addEventListener('input', atualizarTotalVenda);
$('#recAddProd').addEventListener('click', () => {
  const p = produtos.find((x) => x.id === Number($('#recProd').value));
  if (!p) { avisar('Escolha um produto.', 'cancelado'); return; }
  const qtd = Math.max(1, Math.round(Number($('#recQtd').value) || 1));
  const ja = itensVenda.find((i) => i.produto_id === p.id);
  if (ja) ja.qtd += qtd; else itensVenda.push({ produto_id: p.id, nome: p.nome, preco: p.preco, qtd });
  $('#recQtd').value = 1; $('#recProd').value = '';
  atualizarTotalVenda();
});
$('#recItens').addEventListener('click', (e) => {
  const b = e.target.closest('[data-tirar]'); if (!b) return;
  itensVenda.splice(Number(b.dataset.tirar), 1); atualizarTotalVenda();
});
$('#fecharReceber').addEventListener('click', () => { $('#janelaReceber').classList.add('oculto'); recebendo = null; });
$('#janelaReceber').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-forma]'); if (!b) return;
  const forma = b.dataset.forma;
  const itens = itensVenda.map((i) => ({ produto_id: i.produto_id, qtd: i.qtd }));
  try {
    if (modoVenda) {
      const r = await api('/api/caixa/venda', { method: 'POST', body: { itens, forma, cliente: $('#recCliente').value } });
      avisar(`Venda de ${dinheiro(r.total)} no ${FORMAS[forma]} ✅`, 'novo');
    } else {
      if (!recebendo) return;
      await api(`/api/agendamentos/${recebendo.id}/receber`, { method: 'POST', body: { valor: paraNumero($('#recValor').value), forma, itens } });
      avisar(`Recebido ${$('#recTotal').textContent} no ${FORMAS[forma]} ✅`, 'novo');
    }
    $('#janelaReceber').classList.add('oculto'); recebendo = null;
    carregarAgenda(); carregarCaixa();
  } catch (err) { avisar(err.message, 'cancelado'); }
});
$('#venderProduto').addEventListener('click', () => abrirJanelaVenda(null));

// ---------------- Cadastro de produtos ----------------
async function carregarListaProdutos() {
  let lista = [];
  try { lista = await api('/api/produtos?todos=1'); } catch { /* sem lista */ }
  $('#listaProdutos').innerHTML = `<div class="prod-cad tit"><span>Produto</span><span>Preço (R$)</span><span>Estoque</span><span>Ativo</span><span></span></div>` +
    (lista.length ? lista.map((p) => linhaProduto(p)).join('') : '<p class="dica" id="semProdutos">Nenhum produto ainda. Clique em "+ Novo produto".</p>');
}
function linhaProduto(p = { id: '', nome: '', preco: '', estoque: null, ativo: 1 }) {
  const baixo = p.estoque !== null && p.estoque !== '' && Number(p.estoque) <= 2;
  return `<div class="prod-cad" data-prod="${p.id}">
    <input class="cNome" value="${esc(p.nome)}" placeholder="Ex.: Protetor solar">
    <input class="cPreco" inputmode="decimal" value="${p.preco === '' ? '' : String(Number(p.preco).toFixed(2)).replace('.', ',')}" placeholder="0,00">
    <input class="cEst ${baixo ? 'baixo' : ''}" inputmode="decimal" value="${p.estoque ?? ''}" placeholder="—" title="${baixo ? 'Estoque acabando' : ''}">
    <input class="cAtivo" type="checkbox" ${p.ativo ? 'checked' : ''}>
    <button type="button" class="cSalvar">Salvar</button></div>`;
}
$('#novoProduto').addEventListener('click', () => {
  $('#semProdutos')?.remove();
  $('#listaProdutos').insertAdjacentHTML('beforeend', linhaProduto());
  $('#listaProdutos .prod-cad:last-child .cNome').focus();
});
$('#listaProdutos').addEventListener('click', async (e) => {
  const b = e.target.closest('.cSalvar'); if (!b) return;
  const l = b.closest('.prod-cad');
  try {
    await api('/api/produtos', { method: 'POST', body: {
      id: l.dataset.prod ? Number(l.dataset.prod) : undefined, nome: l.querySelector('.cNome').value,
      preco: paraNumero(l.querySelector('.cPreco').value), estoque: l.querySelector('.cEst').value.trim() === '' ? null : paraNumero(l.querySelector('.cEst').value),
      ativo: l.querySelector('.cAtivo').checked,
    } });
    avisar('Produto salvo ✅', 'novo'); carregarListaProdutos();
  } catch (err) { avisar(err.message, 'cancelado'); }
});

// ---------------- Caixa ----------------
let periodoCaixa = 'hoje';
function intervaloCaixa() {
  const h = hoje();
  if (periodoCaixa === '7') return [somar(h, -6), h];
  if (periodoCaixa === 'mes') return [h.slice(0, 8) + '01', h];
  if (periodoCaixa === 'passado') {
    const [a, m] = h.split('-').map(Number); const ini = new Date(a, m - 2, 1); const fim = new Date(a, m - 1, 0);
    return [fmt(ini), fmt(fim)];
  }
  return [h, h];
}
async function carregarCaixa() {
  const [de, ate] = intervaloCaixa();
  const r = await api(`/api/caixa?de=${de}&ate=${ate}`);
  $('#cxEnt').textContent = dinheiro(r.totais.entradas); $('#cxSai').textContent = dinheiro(r.totais.saidas); $('#cxSal').textContent = dinheiro(r.totais.saldo);
  $('#cxFormas').innerHTML = Object.entries(FORMAS).map(([k, n]) => `<span class="chip-forma"><small>${n}</small><b>${dinheiro(r.totais.porForma[k])}</b></span>`).join('');
  caixaReceber = r.aReceber;
  $('#cxReceber').innerHTML = r.aReceber.length ? r.aReceber.map((a) => `
    <div class="item"><div class="hora">${a.hora}<small>${a.dia.split(',')[1] || ''}</small></div>
    <div><div class="nome">${esc(a.cliente_nome)}</div><div class="proc">${esc(a.procedimento)}${a.medida ? ` — ${esc(a.medida)}` : ''} · ${a.preco > 0 ? dinheiro(a.preco) : 'valor após avaliação'}</div></div>
    <div class="acoes"><button class="receber" data-receber-cx="${a.id}">💰 Receber</button></div></div>`).join('')
    : '<div class="vazio">Ninguém devendo. 🌿</div>';
  $('#cxMovs').innerHTML = r.movimentos.length ? r.movimentos.map((m) => `
    <div class="item mov mov-${m.tipo}"><div class="hora">${m.tipo === 'entrada' ? '+' : '−'}<small>${m.data.split('-').reverse().slice(0, 2).join('/')} ${m.hora || ''}</small></div>
    <div><div class="nome">${dinheiro(m.valor)}</div><div class="proc">${esc(m.descricao)}${m.forma ? ` · ${FORMAS[m.forma]}` : ''}</div></div>
    <div class="acoes"><button class="cancelar" data-estornar="${m.id}">Apagar</button></div></div>`).join('')
    : '<div class="vazio">Nenhum lançamento neste período.</div>';
}
let caixaReceber = [];
$('#periodosCaixa').addEventListener('click', (e) => {
  const b = e.target.closest('[data-per]'); if (!b) return;
  periodoCaixa = b.dataset.per; $$('#periodosCaixa button').forEach((x) => x.classList.toggle('ativo', x === b)); carregarCaixa();
});
$('#cxReceber').addEventListener('click', (e) => {
  const b = e.target.closest('[data-receber-cx]'); if (!b) return;
  const a = caixaReceber.find((x) => x.id === Number(b.dataset.receberCx)); if (a) abrirReceber(a);
});
$('#cxMovs').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-estornar]'); if (!b) return;
  if (!confirm('Apagar este lançamento do caixa? Se for pagamento de uma cliente, ela volta para "A receber".')) return;
  try { await api(`/api/caixa/${b.dataset.estornar}`, { method: 'DELETE' }); carregarCaixa(); carregarAgenda(); } catch (err) { avisar(err.message, 'cancelado'); }
});
let tipoLanc = 'entrada';
$$('[data-lanc]').forEach((b) => b.addEventListener('click', () => {
  tipoLanc = b.dataset.lanc;
  $('#tituloLanc').textContent = tipoLanc === 'entrada' ? 'Nova entrada avulsa' : 'Nova despesa';
  $('#lancDesc').placeholder = tipoLanc === 'entrada' ? 'Ex.: venda de produto' : 'Ex.: compra de material, aluguel';
  $('#lancData').value = hoje(); $('#formLanc').classList.remove('oculto'); $('#lancDesc').focus();
}));
$('#cancelarLanc').addEventListener('click', () => $('#formLanc').classList.add('oculto'));
$('#formLanc').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    await api('/api/caixa', { method: 'POST', body: { tipo: tipoLanc, descricao: $('#lancDesc').value, valor: paraNumero($('#lancValor').value), forma: $('#lancForma').value, data: $('#lancData').value } });
    avisar(tipoLanc === 'entrada' ? 'Entrada lançada ✅' : 'Despesa lançada ✅', 'novo');
    $('#formLanc').reset(); $('#formLanc').classList.add('oculto'); carregarCaixa();
  } catch (err) { avisar(err.message, 'cancelado'); }
});

// ---------------- Levar os dados para o servidor ----------------
$('#exportarDados').addEventListener('click', async () => {
  try {
    const r = await fetch('/api/dados/exportar', { headers: { Authorization: `Bearer ${token}` } });
    if (!r.ok) throw new Error('Não consegui baixar os dados.');
    const url = URL.createObjectURL(await r.blob());
    const a = document.createElement('a'); a.href = url; a.download = `dados-robo-${hoje()}.db`; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    avisar('Arquivo baixado ✅ Guarde ele para carregar no servidor.', 'novo');
  } catch (err) { avisar(err.message, 'cancelado'); }
});
$('#importarDados').addEventListener('change', async (e) => {
  const arq = e.target.files[0]; e.target.value = ''; if (!arq) return;
  if (!confirm(`Carregar os dados do arquivo "${arq.name}"? Tudo que está neste painel agora será trocado pelos dados do arquivo (fica uma cópia de segurança).`)) return;
  try {
    const r = await fetch('/api/dados/importar', { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/octet-stream' }, body: arq });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.erro || 'Não consegui carregar.');
    alert('Dados carregados! ✅ O painel vai recarregar. Se pedir, entre com a senha que você usava no outro computador.');
    localStorage.removeItem('token_painel'); location.reload();
  } catch (err) { avisar(err.message, 'cancelado'); }
});

// ---------------- Fichas dos pacientes ----------------
let tiposFicha = {}; let fichaAtual = null; let buscaTimer = null;
const dataBr = (d) => (d ? d.split('-').reverse().join('/') : '');
async function carregarFichas() {
  try {
    const r = await api(`/api/pacientes?q=${encodeURIComponent($('#buscaFicha').value)}`);
    tiposFicha = r.tipos;
    $('#listaFichas').innerHTML = r.lista.length ? r.lista.map((p) => `
      <div class="item ficha-item" data-ficha="${p.id}">
        <div class="hora">📋</div>
        <div><div class="nome">${esc(p.nome)}</div>
          <div class="proc">${p.telefone ? esc(p.telefone) + ' · ' : ''}${p.qtd} registro(s)${p.ultimo ? ' · último em ' + dataBr(p.ultimo) : ''}</div></div>
        <div class="acoes"><button type="button">Abrir</button></div>
      </div>`).join('') : `<p class="vazio">${$('#buscaFicha').value ? 'Nenhuma ficha encontrada.' : 'Nenhuma ficha ainda. Toque em "+ Nova ficha".'}</p>`;
  } catch (err) { avisar(err.message, 'cancelado'); }
}
function mostrarLista() { $('#fichaAberta').classList.add('oculto'); $('#fichasLista').classList.remove('oculto'); fichaAtual = null; carregarFichas(); }
async function abrirFichaPaciente(id) {
  try {
    const f = await api(`/api/pacientes/${id}`); fichaAtual = f; tiposFicha = f.tipos;
    $('#fichasLista').classList.add('oculto'); $('#fichaAberta').classList.remove('oculto');
    $('#pacId').value = f.id; $('#pacNome').value = f.nome || ''; $('#pacTel').value = f.telefone || ''; $('#pacNasc').value = f.nascimento || '';
    $('#pacEnd').value = f.endereco || ''; $('#pacAlerg').value = f.alergias || ''; $('#pacObs').value = f.observacoes || '';
    $('#apagarFicha').classList.remove('oculto'); $('#formRegistro').classList.remove('oculto');
    $('#regTipo').innerHTML = Object.entries(tiposFicha).map(([k, v]) => `<option value="${k}">${v}</option>`).join('');
    $('#regData').value = hoje(); $('#regTexto').value = '';
    desenharHistorico(f);
    window.scrollTo(0, 0);
  } catch (err) { avisar(err.message, 'cancelado'); }
}
function desenharHistorico(f) {
  const itens = [
    ...f.registros.map((r) => ({ data: r.data, html: `<div class="reg ${r.tipo}"><div class="reg-topo"><b>${esc(tiposFicha[r.tipo] || r.tipo)}</b><span>${dataBr(r.data)}</span><button type="button" class="tirar-reg" data-reg="${r.id}" title="Apagar">✕</button></div><div class="reg-texto">${esc(r.texto).replace(/\n/g, '<br>')}</div></div>` })),
    ...f.atendimentos.map((a) => ({ data: a.data, html: `<div class="reg agenda"><div class="reg-topo"><b>📅 Agenda: ${esc(a.procedimento)}${a.medida ? ' — ' + esc(a.medida) : ''}</b><span>${dataBr(a.data)} ${hm(a.inicio)}</span></div><div class="reg-texto">${SITUACOES[a.status] || a.status}${a.valor_pago ? ' · pago ' + dinheiro(a.valor_pago) : ''}</div></div>` })),
  ].sort((x, y) => (x.data < y.data ? 1 : x.data > y.data ? -1 : 0));
  $('#historicoFicha').innerHTML = itens.length ? itens.map((i) => i.html).join('') : '<p class="vazio">Nada registrado ainda.</p>';
}
$('#buscaFicha').addEventListener('input', () => { clearTimeout(buscaTimer); buscaTimer = setTimeout(carregarFichas, 250); });
$('#listaFichas').addEventListener('click', (e) => { const it = e.target.closest('[data-ficha]'); if (it) abrirFichaPaciente(it.dataset.ficha); });
$('#voltarFichas').addEventListener('click', mostrarLista);
$('#novaFicha').addEventListener('click', () => {
  fichaAtual = null; $('#fichasLista').classList.add('oculto'); $('#fichaAberta').classList.remove('oculto');
  $('#formPaciente').reset(); $('#pacId').value = ''; $('#pacNome').value = $('#buscaFicha').value.replace(/[\d()+-]/g, '').trim();
  $('#apagarFicha').classList.add('oculto'); $('#formRegistro').classList.add('oculto');
  $('#historicoFicha').innerHTML = '<p class="vazio">Salve os dados do paciente para começar a registrar.</p>'; $('#pacNome').focus();
});
$('#formPaciente').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const r = await api('/api/pacientes', { method: 'POST', body: { id: $('#pacId').value || null, nome: $('#pacNome').value, telefone: $('#pacTel').value, nascimento: $('#pacNasc').value, endereco: $('#pacEnd').value, alergias: $('#pacAlerg').value, observacoes: $('#pacObs').value } });
    avisar('Ficha salva ✅', 'novo'); abrirFichaPaciente(r.id);
  } catch (err) { avisar(err.message, 'cancelado'); }
});
$('#formRegistro').addEventListener('submit', async (e) => {
  e.preventDefault(); if (!fichaAtual) return;
  try {
    await api(`/api/pacientes/${fichaAtual.id}/registros`, { method: 'POST', body: { tipo: $('#regTipo').value, data: $('#regData').value, texto: $('#regTexto').value } });
    avisar('Salvo na ficha ✅', 'novo'); abrirFichaPaciente(fichaAtual.id);
  } catch (err) { avisar(err.message, 'cancelado'); }
});
$('#historicoFicha').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-reg]'); if (!b || !confirm('Apagar este registro da ficha?')) return;
  try { await api(`/api/registros/${b.dataset.reg}`, { method: 'DELETE' }); abrirFichaPaciente(fichaAtual.id); } catch (err) { avisar(err.message, 'cancelado'); }
});
$('#apagarFicha').addEventListener('click', async () => {
  if (!fichaAtual || !confirm(`Apagar a ficha de ${fichaAtual.nome} e todo o histórico dela? Não dá para desfazer.`)) return;
  try { await api(`/api/pacientes/${fichaAtual.id}`, { method: 'DELETE' }); avisar('Ficha apagada.'); mostrarLista(); } catch (err) { avisar(err.message, 'cancelado'); }
});
$('#imprimirFicha').addEventListener('click', () => {
  if (!fichaAtual) return;
  const f = fichaAtual; const w = window.open('', '_blank');
  const linhas = f.registros.map((r) => `<div class="r"><b>${esc(tiposFicha[r.tipo] || r.tipo)}</b> — ${dataBr(r.data)}<br>${esc(r.texto).replace(/\n/g, '<br>')}</div>`).join('');
  w.document.write(`<html><head><title>Ficha — ${esc(f.nome)}</title><style>body{font-family:Arial,sans-serif;padding:24px;color:#222}h1{font-size:20px;margin:0}h2{font-size:15px;margin-top:20px;border-bottom:1px solid #ccc}.r{margin:10px 0;padding:8px;border-left:3px solid #c9a227}small{color:#666}</style></head><body>
    <h1>${esc(config.empresa || '')}</h1><small>Ficha do paciente — impressa em ${new Date().toLocaleDateString('pt-BR')}</small>
    <h2>${esc(f.nome)}</h2><p>${f.telefone ? 'Telefone: ' + esc(f.telefone) + '<br>' : ''}${f.nascimento ? 'Nascimento: ' + dataBr(f.nascimento) + '<br>' : ''}${f.endereco ? 'Endereço: ' + esc(f.endereco) + '<br>' : ''}${f.alergias ? '<b>Alergias e cuidados:</b> ' + esc(f.alergias) + '<br>' : ''}${f.observacoes ? 'Observações: ' + esc(f.observacoes) : ''}</p>
    <h2>Prescrições e anotações</h2>${linhas || '<p>Nada registrado.</p>'}<script>window.print()<\/script></body></html>`);
  w.document.close();
});
async function abrirFichaDoCliente(nome, telefone) {
  try {
    const r = await api('/api/pacientes/do-cliente', { method: 'POST', body: { nome, telefone } });
    $$('.menu-baixo button').forEach((x) => x.classList.toggle('ativo', x.dataset.aba === 'abaFichas'));
    $$('.aba').forEach((x) => x.classList.toggle('oculto', x.id !== 'abaFichas'));
    abrirFichaPaciente(r.id);
  } catch (err) { avisar(err.message, 'cancelado'); }
}

// ---------------- Agenda da semana (cada quadradinho vale só para aquele dia) ----------------
let semIni = null; // segunda-feira da semana mostrada (AAAA-MM-DD)
let semDados = {}; // semDados[data] = { slots }
let semDia = null; // dia escolhido para a lista de pacientes
const isoDia = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
function segundaDe(iso) { const d = new Date(`${iso}T12:00:00`); const dw = (d.getDay() + 6) % 7; d.setDate(d.getDate() - dw); return isoDia(d); }
function diasDaSemana() { const d0 = new Date(`${semIni}T12:00:00`); return [...Array(7)].map((_, i) => { const d = new Date(d0); d.setDate(d0.getDate() + i); return isoDia(d); }); }
async function carregarDia() { // nome antigo, mantido: carrega a semana
  if (!semIni) semIni = segundaDe(hoje());
  const dias = diasDaSemana();
  const f = (iso) => new Date(`${iso}T12:00:00`).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
  $('#semTitulo').textContent = `${f(dias[0])} a ${f(dias[6])}`;
  try {
    const lista = await Promise.all(dias.map((d) => api(`/api/dia/${d}`)));
    semDados = {}; dias.forEach((d, i) => { semDados[d] = lista[i]; });
    desenharSemana();
  } catch (err) { avisar(err.message, 'cancelado'); }
  if (!semDia || !dias.includes(semDia)) semDia = dias.includes(hoje()) ? hoje() : dias[0];
  carregarPacientesDia();
}
async function carregarPacientesDia() {
  const d = semDia; if (!d) return;
  const dt = new Date(`${d}T12:00:00`);
  $('#pacDiaTitulo').textContent = `👥 Pacientes ${d === hoje() ? 'de hoje' : 'do dia'} — ${NOMES_LONGOS[dt.getDay()]}, ${dt.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })}`;
  $$('#gradeSemana thead th[data-d]').forEach((th) => th.classList.toggle('escolhido', th.dataset.d === d));
  try {
    const lista = (await api(`/api/agenda?de=${d}`)).filter((a) => a.status !== 'cancelado');
    $('#pacDiaLista').innerHTML = lista.length
      ? lista.map((a) => `<div class="pac-item st-${esc(a.status || '')}"><b>${a.hora}–${a.hora_fim}</b> <span>${esc(a.cliente_nome || '')}</span> <small>${esc(a.procedimento || '')}${a.medida ? ` — ${esc(a.medida)}` : ''}${a.status && a.status !== 'marcado' ? ` · ${SITUACOES[a.status] || a.status}` : ''}${a.status === 'concluido' ? ' ✅' : ''}</small></div>`).join('')
      : '<p class="dica" style="margin:4px 0">Nenhum paciente marcado neste dia.</p>';
  } catch (err) { $('#pacDiaLista').innerHTML = `<p class="dica">${esc(err.message)}</p>`; }
}
function desenharSemana() {
  const dias = diasDaSemana();
  const tempos = new Set(); for (const d of dias) for (const s of semDados[d].slots) tempos.add(s.t);
  const linhas = [...tempos].sort((x, y) => x - y);
  const hojeIso = hoje();
  let html = `<thead><tr><th></th>${dias.map((d) => { const dt = new Date(`${d}T12:00:00`); const dw = dt.getDay();
    return `<th data-d="${d}" class="${d === hojeIso ? 'hoje' : ''}${d === semDia ? ' escolhido' : ''}"><span class="curto">${NOMES_CURTOS[dw]}</span><span class="longo">${NOMES_LONGOS[dw]}</span><br><small>${dt.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })}</small></th>`; }).join('')}</tr></thead><tbody>`;
  for (const t of linhas) {
    html += `<tr><th class="hora-lin">${hm(t)}</th>${dias.map((d) => {
      const s = semDados[d].slots.find((x) => x.t === t);
      if (!s) return '<td class="cel vazio"></td>';
      const passou = d < hojeIso;
      return `<td class="cel e-${s.estado}${passou ? ' passado' : ''}" data-d="${d}" data-t="${t}" title="${s.cliente ? esc(s.cliente) : ''}">${s.estado === 'agendado' ? '●' : ''}</td>`;
    }).join('')}</tr>`;
  }
  $('#gradeSemana').innerHTML = html + '</tbody>';
}
let modoSem = null; const filaSem = []; let rodandoSem = false;
async function processarFilaSem() {
  if (rodandoSem) return; rodandoSem = true;
  while (filaSem.length) {
    const { d, t } = filaSem.shift();
    try { const g = await api(`/api/dia/${d}/janela`, { method: 'POST', body: { t } }); semDados[d] = g; }
    catch (err) { avisar(err.message, 'cancelado'); }
  }
  rodandoSem = false; desenharSemana();
}
function aplicarSem(td) {
  if (!td || !td.dataset.d) return;
  const aberto = td.classList.contains('e-livre');
  const fechado = td.classList.contains('e-fechado') || td.classList.contains('e-fora');
  if (td.classList.contains('e-agendado')) { if (!modoSem || modoSem === 'clique') avisar(`Esse horário já tem cliente (${td.title}). Para liberar, cancele na Agenda.`, 'cancelado'); return; }
  if ((modoSem === 'fechar' && !aberto) || (modoSem === 'abrir' && !fechado)) return;
  td.className = `cel ${aberto ? 'e-fechado' : 'e-livre'}`; // muda na tela na hora
  filaSem.push({ d: td.dataset.d, t: Number(td.dataset.t) }); processarFilaSem();
}
$('#gradeSemana').addEventListener('pointerdown', (e) => {
  const td = e.target.closest('td.cel'); if (!td || !td.dataset.d) return;
  if (td.classList.contains('e-agendado')) { modoSem = 'clique'; aplicarSem(td); modoSem = null; return; }
  modoSem = td.classList.contains('e-livre') ? 'fechar' : 'abrir';
  aplicarSem(td);
  if (e.pointerType !== 'mouse') modoSem = null;
});
$('#gradeSemana').addEventListener('click', (e) => {
  const th = e.target.closest('thead th[data-d]'); if (!th) return;
  semDia = th.dataset.d; carregarPacientesDia();
});
$('#gradeSemana').addEventListener('pointerover', (e) => { if (modoSem && modoSem !== 'clique') aplicarSem(e.target.closest('td.cel')); });
document.addEventListener('pointerup', () => { modoSem = null; });
const mudarSemana = (n) => { const d = new Date(`${semIni}T12:00:00`); d.setDate(d.getDate() + 7 * n); semIni = isoDia(d); carregarDia(); };
$('#semAnt').addEventListener('click', () => mudarSemana(-1));
$('#semProx').addEventListener('click', () => mudarSemana(1));
$('#semHoje').addEventListener('click', () => { semIni = segundaDe(hoje()); carregarDia(); });

// ---------------- Horários (grade da semana) ----------------
const ORDEM_DIAS = [1, 2, 3, 4, 5, 6, 0];
const NOMES_CURTOS = { 0: 'Dom', 1: 'Seg', 2: 'Ter', 3: 'Qua', 4: 'Qui', 5: 'Sex', 6: 'Sáb' };
const NOMES_LONGOS = { 0: 'Domingo', 1: 'Segunda', 2: 'Terça', 3: 'Quarta', 4: 'Quinta', 5: 'Sexta', 6: 'Sábado' };
const hm = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const mh = (s) => { const [h, m] = s.split(':').map(Number); return h * 60 + m; };
let grade = {}; // grade[dia] = Set de minutos disponíveis
let passoGrade = 30, iniGrade = 360, fimGrade = 1320;
function montarGrade() {
  passoGrade = Number(config.intervalo_minutos) || 30;
  grade = {};
  let menor = 360, maior = 1320;
  for (const d of ORDEM_DIAS) {
    grade[d] = new Set();
    for (const [a, b] of (config.horarios[d] || [])) {
      menor = Math.min(menor, mh(a)); maior = Math.max(maior, mh(b));
      for (let t = mh(a); t + passoGrade <= mh(b); t += passoGrade) grade[d].add(t);
    }
  }
  iniGrade = Math.floor(menor / 60) * 60; fimGrade = Math.ceil(maior / 60) * 60;
  desenharGrade(); $('#avisoGrade').classList.add('oculto');
}
function desenharGrade() {
  let html = `<thead><tr><th></th>${ORDEM_DIAS.map((d) => `<th data-dia-todo="${d}" title="Toque para fechar ou abrir o dia inteiro"><span class="curto">${NOMES_CURTOS[d]}</span><span class="longo">${NOMES_LONGOS[d]}</span></th>`).join('')}</tr></thead><tbody>`;
  for (let t = iniGrade; t < fimGrade; t += passoGrade) {
    html += `<tr><th class="hora-lin">${hm(t)}</th>${ORDEM_DIAS.map((d) => `<td class="cel ${grade[d].has(t) ? 'livre' : 'ocup'}" data-d="${d}" data-t="${t}"></td>`).join('')}</tr>`;
  }
  $('#grade').innerHTML = html + '</tbody>';
}
let pintando = null;
function pintar(td, modo) {
  const d = Number(td.dataset.d), t = Number(td.dataset.t);
  if (modo === 'liberar') grade[d].add(t); else grade[d].delete(t);
  td.className = `cel ${modo === 'liberar' ? 'livre' : 'ocup'}`;
  $('#avisoGrade').classList.remove('oculto');
}
$('#grade').addEventListener('pointerdown', (e) => {
  const td = e.target.closest('.cel');
  if (td) {
    pintando = td.classList.contains('livre') ? 'bloquear' : 'liberar';
    pintar(td, pintando);
    if (e.pointerType !== 'mouse') pintando = null;
    return;
  }
  const th = e.target.closest('[data-dia-todo]');
  if (th) {
    const d = Number(th.dataset.diaTodo);
    if (grade[d].size) grade[d] = new Set();
    else { grade[d] = new Set(); for (let t = 480; t + passoGrade <= 1080; t += passoGrade) grade[d].add(t); }
    desenharGrade(); $('#avisoGrade').classList.remove('oculto');
  }
});
$('#grade').addEventListener('pointerover', (e) => {
  if (!pintando) return; const td = e.target.closest('.cel'); if (td) pintar(td, pintando);
});
document.addEventListener('pointerup', () => { pintando = null; });
$('#copiarSegunda').addEventListener('click', () => {
  for (const d of [2, 3, 4, 5]) grade[d] = new Set(grade[1]);
  desenharGrade(); $('#avisoGrade').classList.remove('oculto'); avisar('Segunda-feira copiada para terça a sexta. Clique em Salvar horários.');
});
$('#salvarGrade').addEventListener('click', async () => {
  const horarios = {};
  for (const d of ORDEM_DIAS) {
    const lista = [...grade[d]].sort((a, b) => a - b); const periodos = [];
    for (const t of lista) {
      const ult = periodos[periodos.length - 1];
      if (ult && ult[1] === t) ult[1] = t + passoGrade; else periodos.push([t, t + passoGrade]);
    }
    horarios[d] = periodos.map(([a, b]) => [hm(a), hm(b)]);
  }
  try {
    config = await api('/api/config', { method: 'PUT', body: { horarios } });
    montarGrade(); carregarDia(); avisar('Horários padrão salvos! ✅', 'novo');
  } catch (err) { avisar(err.message, 'cancelado'); }
});

// ---------------- Suporte ----------------
let infoApp = null;
async function carregarInfoApp() {
  try { infoApp = await api('/api/atualizacao'); } catch { return; }
  const quando = infoApp.verificadoEm ? new Date(infoApp.verificadoEm).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '';
  $('#atuInfo').innerHTML = `Versão <b>${esc(infoApp.versao)}</b>. ${infoApp.disponivel ? 'O programa procura versão nova sozinho ao abrir e de 2 em 2 horas.' : 'A atualização automática funciona no programa instalado no Windows.'}${quando ? ` · conferido ${quando}` : ''}${infoApp.mensagem ? `<br>${esc(infoApp.mensagem)}` : ''}`;
  $('#atuNotas').textContent = infoApp.notas ? `Novidades: ${infoApp.notas}` : '';
  $('#atuNotas').classList.toggle('oculto', !infoApp.notas);
}
$('#procurarAtu').addEventListener('click', async () => {
  $('#procurarAtu').disabled = true; $('#atuInfo').textContent = 'Procurando atualização…';
  try {
    const r = await api('/api/atualizacao/verificar', { method: 'POST' }); avisar(r.mensagem || 'Pronto.');
    if (/servidor/.test(r.mensagem || '') && r.situacao === 'baixando') setTimeout(() => location.reload(), 60000);
  } catch (err) { avisar(err.message, 'cancelado'); }
  $('#procurarAtu').disabled = false; carregarInfoApp();
});
function abrirSuporte() {
  const msg = `Olá! Preciso de suporte no robô de atendimento - ${config?.empresa || ''}.`;
  $('#supZap').href = `https://wa.me/5563991203732?text=${encodeURIComponent(msg)}`;
  const local = ['localhost', '127.0.0.1'].includes(location.hostname);
  $('#supRemoto').classList.toggle('oculto', !local);
  if (!local) $('#supTexto').innerHTML = '<p class="dica">O acesso remoto só abre no computador onde o robô está instalado. Daqui você pode chamar o suporte pelo WhatsApp.</p>';
  $('#janelaSuporte').classList.remove('oculto');
}
$('#btSuporte').addEventListener('click', abrirSuporte);
$('#supFechar').addEventListener('click', () => $('#janelaSuporte').classList.add('oculto'));
$('#supRemoto').addEventListener('click', async () => {
  $('#supRemoto').disabled = true;
  $('#supTexto').innerHTML = '<p class="dica">Abrindo o acesso remoto… Na primeira vez ele é baixado da internet e pode levar um minuto.</p>';
  try {
    const r = await api('/api/remoto/abrir', { method: 'POST' });
    $('#supTexto').innerHTML = `<p class="dica">O programa de acesso remoto (RustDesk) abriu numa janela. Passe para o suporte <b>o ID e a senha</b> que aparecem nela.</p>${r.id ? `<div class="sup-id">ID: ${esc(r.id.replace(/(\d{3})(?=\d)/g, '$1 '))}</div>` : ''}<p class="dica">Quando terminar, feche a janela do RustDesk.</p>`;
    const msg = `Olá! Preciso de suporte no robô de atendimento - ${config?.empresa || ''}.${r.id ? ` ID do acesso remoto: ${r.id}` : ''}`;
    $('#supZap').href = `https://wa.me/5563991203732?text=${encodeURIComponent(msg)}`;
  } catch (err) { $('#supTexto').innerHTML = `<p class="dica" style="color:var(--vermelho)">${esc(err.message)}</p>`; }
  $('#supRemoto').disabled = false;
});

iniciar();

// ---------- Abas dentro de Ajustes ----------
function abrirSubAjuste(nome) {
  document.querySelectorAll('#subAjustes button').forEach(b => b.classList.toggle('ativa', b.dataset.sub === nome));
  document.querySelectorAll('#abaAjustes .subaba').forEach(d => d.classList.toggle('oculto', d.dataset.sub !== nome));
  document.querySelector('#formAjustes .salvar-ajustes').classList.toggle('oculto', nome === 'sistema');
  document.querySelector('#formAjustes').classList.toggle('oculto', nome === 'sistema');
  try { localStorage.setItem('subAjuste', nome); } catch {}
}
document.querySelectorAll('#subAjustes button').forEach(b => b.addEventListener('click', () => abrirSubAjuste(b.dataset.sub)));
try { abrirSubAjuste(localStorage.getItem('subAjuste') || 'geral'); } catch { abrirSubAjuste('geral'); }

// ---------- Licença ----------
const dataBR = (iso) => String(iso || '').split('-').reverse().join('/');
async function carregarLicenca() {
  let L; try { L = await api('/api/licenca'); } catch { return; }
  $('#licCodigo').textContent = L.codigo;
  let txt;
  if (!L.ativo) txt = `<b style="color:#b91c1c">Licença vencida em ${dataBR(L.validade)}.</b> O robô parou de responder as clientes até ativar uma chave nova.`;
  else if (L.modo === 'teste') txt = `Período de teste: faltam <b>${L.dias} dia(s)</b> (até ${dataBR(L.validade)}).`;
  else txt = `Licença ativa até <b>${dataBR(L.validade)}</b> (faltam ${L.dias} dia(s)).`;
  $('#licInfo').innerHTML = txt;
  const av = $('#avisoLicenca');
  av.classList.remove('vencida');
  if (!L.ativo) { av.innerHTML = '⛔ Licença vencida: o robô parou de responder. <a id="avLic">Ativar agora</a>'; av.classList.add('vencida'); av.classList.remove('oculto'); }
  else if (L.dias <= 5) { av.innerHTML = `⚠️ ${L.modo === 'teste' ? 'O período de teste' : 'A licença'} vence em ${L.dias} dia(s) (${dataBR(L.validade)}). <a id="avLic">Renovar</a>`; av.classList.remove('oculto'); }
  else av.classList.add('oculto');
  const link = $('#avLic');
  if (link) link.onclick = () => { $('.menu-baixo button[data-aba="abaAjustes"]').click(); abrirSubAjuste('sistema'); };
}
$('#licAtivar').addEventListener('click', async () => {
  const chave = $('#licChave').value.trim();
  if (!chave) return avisar('Cole a chave da licença.', 'cancelado');
  try { const r = await api('/api/licenca', { method: 'POST', body: { chave } }); avisar(`Licença ativada até ${dataBR(r.validade)}. Obrigado!`); $('#licChave').value = ''; }
  catch (err) { avisar(err.message, 'cancelado'); }
  carregarLicenca();
});
$('#licCopiar').addEventListener('click', async () => {
  const c = $('#licCodigo').textContent;
  try { await navigator.clipboard.writeText(c); avisar('Código copiado.'); }
  catch { const t = document.createElement('textarea'); t.value = c; document.body.appendChild(t); t.select(); document.execCommand('copy'); t.remove(); avisar('Código copiado.'); }
});
setInterval(() => { if (token) carregarLicenca(); }, 30 * 60000);

// ---------- Sem zoom no celular (o iPhone ignora o "user-scalable=no", então bloqueamos o gesto de pinça) ----------
for (const ev of ['gesturestart', 'gesturechange', 'gestureend']) document.addEventListener(ev, (e) => e.preventDefault(), { passive: false });
document.addEventListener('touchmove', (e) => { if (e.touches && e.touches.length > 1) e.preventDefault(); }, { passive: false });
// sem zoom de dois toques (iPhone às vezes ignora o touch-action)
let ultimoToque = 0;
document.addEventListener('touchend', (e) => {
  const agora = Date.now();
  if (agora - ultimoToque < 350 && !e.target.closest('input, textarea, select')) e.preventDefault();
  ultimoToque = agora;
}, { passive: false });
// computador/notebook: sem zoom com Ctrl + rodinha do mouse e Ctrl + / Ctrl -
document.addEventListener('wheel', (e) => { if (e.ctrlKey || e.metaKey) e.preventDefault(); }, { passive: false });
document.addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && ['+', '=', '-', '_', '0'].includes(e.key)) e.preventDefault(); });

// ---------- Sininho de avisos ----------
const ICONE_AVISO = { atraso: '⏳', novo: '📅', cancelado: '❌', confirmado: '✅', caixa: '💰', lembrete: '🔔', outros: '🙋', whatsapp: '📱' };
let sinoVisto = 0;
try { sinoVisto = Number(localStorage.getItem('sinoVisto') || 0); } catch { /* sem memória */ }
async function carregarSino(abrindo = false) {
  let lista; try { lista = await api('/api/avisos'); } catch { return; }
  const novos = lista.filter((e) => e.id > sinoVisto).length;
  const num = $('#sinoNum');
  num.textContent = novos > 9 ? '9+' : novos;
  num.classList.toggle('oculto', !novos || abrindo);
  if (!abrindo && !$('#painelSino').classList.contains('oculto')) abrindo = true;
  const el = $('#sinoLista');
  if (!lista.length) { el.innerHTML = '<p class="dica" style="padding:10px 14px">Nenhum aviso nos últimos 3 dias.</p>'; return; }
  let dia = '', html = '';
  for (const e of lista) {
    const d = new Date(e.criado_em);
    const rot = d.toDateString() === new Date().toDateString() ? 'Hoje' : d.toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: '2-digit' });
    if (rot !== dia) { dia = rot; html += `<div class="sino-dia">${rot}</div>`; }
    const txt = String(e.texto).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
    html += `<div class="sino-item${e.id > sinoVisto ? ' novo' : ''}"><span class="ic">${ICONE_AVISO[e.tipo] || '•'}</span><div>${txt}<small>${d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</small></div></div>`;
  }
  el.innerHTML = html;
  if (abrindo && lista[0]) { sinoVisto = lista[0].id; try { localStorage.setItem('sinoVisto', sinoVisto); } catch { /* ok */ } num.classList.add('oculto'); }
}
$('#btSino').addEventListener('click', () => {
  const p = $('#painelSino');
  p.classList.toggle('oculto');
  if (!p.classList.contains('oculto')) carregarSino(true);
});
$('#sinoFechar').addEventListener('click', () => $('#painelSino').classList.add('oculto'));
setInterval(() => { if (token) carregarSino(); }, 15000);
setTimeout(() => { if (token) carregarSino(); }, 1500);
