// Conversa com o cliente no WhatsApp (menu, agendamento, cancelamento, lembrete)
import { db, lerConfig, contato, salvarContato, registrarEvento } from './db.js';
import { receberAgendamento, FORMAS } from './caixa.js';
import { montar, OK, NAO_ENTENDI } from './textos.js';
import { entender, filtraPeriodo, limpar as limparTexto } from './entender.js';
import { perguntarIA, guardarHistorico } from './ia.js';
import {
  procedimentosAtivos, diasDisponiveis, horariosLivres, criarAgendamento, mudarStatus,
  paraHora, dataBonita, dinheiro, textoAgendamento, DIAS, paraMin, dataStr, momento, medidasDe,
} from './agenda.js';

const NUM = Array.from({ length: 100 }, (_, i) => `*${i}.*`);
const n = (i) => `*${i}.*`;
const TEMPO_SESSAO = 30 * 60 * 1000; // conversa parada há 30 min volta ao começo

export const jidDona = (cfg = lerConfig()) => `${String(cfg.telefone_dona).replace(/\D/g, '')}@s.whatsapp.net`;

const limpar = limparTexto;
function numero(t) {
  const m = String(t || '').trim().match(/^(\d{1,2})\b/);
  return m ? Number(m[1]) : null;
}

function textoMenu(cfg, nome, curto = false) {
  const opcoes = `${NUM[1]} Agendar um horário\n${NUM[2]} Procedimentos e valores\n${NUM[3]} Endereço e horários\n${NUM[4]} Meus agendamentos\n${NUM[5]} Outros assuntos (falar direto com a ${cfg.empresa})`;
  if (curto) return `Posso te ajudar em mais alguma coisa? 😊\n\n${opcoes}`;
  const ex = procedimentosAtivos(cfg)[0]?.nome?.toLowerCase() || 'um horário';
  return `${montar(cfg, 'saudacao', { nome })}\nAqui é o atendimento de *${cfg.empresa}*.\n\nComo posso te ajudar?\n\n${opcoes}\n\n_Pode responder com o número ou escrever do seu jeito, tipo: "quero marcar ${ex} sexta à tarde"_ 😉`;
}

function textoHorarioFuncionamento(cfg) {
  const linhas = [];
  for (let d = 1; d <= 7; d++) {
    const i = d % 7;
    const p = cfg.horarios[String(i)] || [];
    linhas.push(`• ${DIAS[i][0].toUpperCase() + DIAS[i].slice(1)}: ${p.length ? p.map(([a, b]) => `${a} às ${b}`).join(' e ') : 'fechado'}`);
  }
  return linhas.join('\n');
}

function precoTexto(p) {
  if (p.sob_avaliacao) return 'valor após avaliação';
  const meds = medidasDe(p);
  if (meds.length) return `a partir de ${dinheiro(Math.min(...meds.map((m) => Number(m.preco) || 0)))}`;
  return p.preco ? dinheiro(p.preco) : 'consulte';
}
function listaProcedimentos(cfg, comPreco = true) {
  return procedimentosAtivos(cfg).map((p, i) =>
    `${n(i + 1)} ${p.nome}${comPreco ? ` — ${precoTexto(p)} (${p.duracao} min)` : ''}`).join('\n');
}
/** Acha a medida que a cliente escreveu ("2,5", "1.5 ml", "a de 2 e meio"). */
function acharMedida(texto, proc) {
  const meds = medidasDe(proc);
  if (!meds.length) return null;
  const t = limpar(texto).replace(/(\d)\s*e meio/g, '$1,5').replace(/(\d)\.(\d)/g, '$1,$2');
  const nums = t.match(/\d+(,\d+)?/g) || [];
  const exato = meds.find((m) => t.includes(limpar(m.nome)));
  if (exato) return exato.nome;
  for (const num of nums) {
    const m = meds.find((x) => (limpar(x.nome).replace(/\./g, ',').match(/\d+(,\d+)?/) || [])[0] === num);
    if (m) return m.nome;
  }
  return null;
}

const NOME_PERIODO = { manha: 'de manhã', tarde: 'à tarde', noite: 'à noite' };

/**
 * Processa uma mensagem recebida. Retorna a lista de mensagens a enviar: [{ jid, texto }]
 */
export async function processar({ jid, texto, nomeWhats = null, tel = null }) {
  const cfg = lerConfig();
  const teste = jid.endsWith('@simulacao');
  const saida = [];
  const responder = (t) => { saida.push({ jid, texto: t }); guardarHistorico(jid, 'robo', t); };
  const avisarDona = (t) => saida.push({ jid: jidDona(cfg), texto: t });

  let c = contato(jid) || salvarContato(jid, { nome: null, tel, estado: null, pausado_ate: 0 });
  if (tel && !c.tel) c = salvarContato(jid, { tel });

  // A dona respondeu essa cliente por conta própria: o robô fica quieto um tempo
  if (c.pausado_ate && c.pausado_ate > Date.now()) return saida;
  guardarHistorico(jid, 'cliente', texto);

  let est = c.estado ? JSON.parse(c.estado) : null;
  const sessaoNova = !est || (Date.now() - (c.atualizado_em || 0) > TEMPO_SESSAO && est.etapa !== 'lembrete');
  if (sessaoNova) est = null;

  const t = limpar(texto);
  const num = numero(texto);
  const nlu = entender(texto, cfg);
  const nomeCliente = c.nome || nomeWhats;
  const salvar = (novo) => { est = novo; c = salvarContato(jid, { estado: novo ? JSON.stringify(novo) : null }); };
  const menu = (curto = false) => { salvar({ etapa: 'menu' }); responder(textoMenu(cfg, nomeCliente, curto)); };
  const procs = procedimentosAtivos(cfg);

  // ---------------- inteligência artificial (quando ligada) ----------------
  /** Tenta entender com a IA. Retorna true se resolveu (respondeu ou avançou). */
  const tentarIA = async (repetir) => {
    const r = await perguntarIA(cfg, jid, texto);
    if (!r) return false;
    if (r.precisa_humano) avisarDona(`💬 *${nomeCliente || 'Uma cliente'}* mandou uma mensagem que o robô não soube responder:\n\n"${String(texto).slice(0, 300)}"${tel ? `\n\n📞 wa.me/${tel}` : ''}`);
    const info = {
      procIdx: r.procedimento ? procs.findIndex((p) => p.nome === r.procedimento) : null,
      data: r.dia || null, periodo: r.periodo || null,
      minutos: r.hora ? paraMin(r.hora.padStart(5, '0')) : null,
    };
    if (info.procIdx === -1) info.procIdx = null;
    if (r.intencao === 'agendar' && (info.procIdx !== null || info.data || est?.proc)) { avancar(info); return true; }
    if (r.intencao === 'valores' && !r.resposta) { mostrarValores(info.procIdx); return true; }
    if (r.intencao === 'endereco' && !r.resposta) { mostrarEndereco(); return true; }
    if (r.intencao === 'meus_agendamentos' || r.intencao === 'cancelar' || r.intencao === 'remarcar') { meusAgendamentos(); return true; }
    if (r.resposta) { responder(repetir ? `${r.resposta}\n\n${repetir}` : r.resposta); if (!est) salvar({ etapa: 'menu' }); return true; }
    return false;
  };
  const naoEntendi = async (repetir) => {
    if (await tentarIA(repetir)) return;
    responder(`${NAO_ENTENDI()} ${repetir}\n\n_Se quiser voltar ao começo, digite *0*._`);
  };

  /** Opção "Outros": manda UMA mensagem, avisa a dona e o robô fica quieto com essa pessoa. */
  const falarComDona = () => {
    responder(montar(cfg, 'outros', { nome: nomeCliente || '' }));
    avisarDona(`🙋 *${nomeCliente || 'Uma cliente'}* escolheu *Outros assuntos* e quer falar com você pessoalmente.${tel ? `\n\n📞 wa.me/${tel}` : ''}\n\n_O robô não vai responder essa pessoa pelas próximas ${cfg.pausa_outros_horas || 24} horas._`);
    c = salvarContato(jid, { estado: null, pausado_ate: Date.now() + (cfg.pausa_outros_horas || 24) * 3600000 });
    if (!teste) registrarEvento('outros', `${nomeCliente || 'Uma cliente'} quer falar com você pessoalmente (Outros assuntos)${tel ? ` — ${tel}` : ''}`);
    est = null;
  };

  // ---------------- respostas prontas ----------------
  const mostrarValores = (procIdx) => {
    if (procIdx !== null && procIdx !== undefined && procs[procIdx]) {
      const p = procs[procIdx];
      salvar({ etapa: 'menu', oferta: procIdx });
      const meds = medidasDe(p);
      if (p.sob_avaliacao) {
        responder(`*${p.nome}* ✨ (cerca de ${p.duracao} min)\n\nEsse procedimento é personalizado para cada pessoa, então o *valor fica disponível após a avaliação* com a ${cfg.empresa}. 💜\n\nQuer que eu veja um horário para você?`);
        return;
      }
      responder(meds.length
        ? `*${p.nome}* ✨ (cerca de ${p.duracao} min)\n\n${meds.map((m) => `• ${m.nome}: ${dinheiro(m.preco)}`).join('\n')}\n\nQuer que eu veja um horário para você? 😊`
        : `*${p.nome}*: ${p.preco ? dinheiro(p.preco) : 'valor sob consulta'} (cerca de ${p.duracao} min) ✨\n\nQuer que eu veja um horário para você? 😊`);
      return;
    }
    salvar({ etapa: 'menu' });
    responder(`*Procedimentos e valores — ${cfg.empresa}*\n\n${listaProcedimentos(cfg)}\n\nQuer agendar algum? É só me dizer qual. 😊`);
  };
  const mostrarEndereco = () => {
    salvar({ etapa: 'menu' });
    responder(`📍 *Endereço:*\n${cfg.endereco}\n\n🕐 *Horários de atendimento:*\n${textoHorarioFuncionamento(cfg)}\n\nQuer marcar um horário? 😊`);
  };

  // ---------------- agendamento ----------------
  const pedirProcedimento = (dicas = {}) => {
    salvar({ etapa: 'proc', ...dicas });
    responder(`${OK()} Qual procedimento você quer fazer?\n\n${listaProcedimentos(cfg)}\n\n_Pode responder com o número ou o nome._`);
  };
  const pedirDia = (procIdx, dicas = {}) => {
    const proc = procs[procIdx];
    const dias = diasDisponiveis(proc.duracao, 7, cfg);
    if (!dias.length) {
      responder(`Poxa, não encontrei horários livres para *${proc.nome}* nos próximos dias. 😕\nPor favor, tente de novo mais tarde que novos horários podem abrir. 🙏`);
      avisarDona(`⚠️ ${nomeCliente || 'Uma cliente'} quis agendar *${proc.nome}*, mas não havia horário livre.`);
      salvar({ etapa: 'menu' });
      return;
    }
    salvar({ etapa: 'dia', proc: proc.nome, medida: est?.proc === proc.nome ? (est?.medida || null) : null, dias, remarcarId: est?.remarcarId || null, periodo: dicas.periodo || null, minutos: dicas.minutos ?? null });
    responder(`*${proc.nome}* ✨\n\nQual dia fica melhor para você?\n\n${dias.map((d, i) => `${n(i + 1)} ${dataBonita(d)}`).join('\n')}\n\n_Pode responder com o número ou escrever, tipo "sexta" ou "amanhã"._`);
  };
  const pedirHora = (data, dicas = {}) => {
    const proc = cfg.procedimentos.find((p) => p.nome === est.proc);
    const todas = horariosLivres(data, proc.duracao, { cfg });
    if (!todas.length) {
      responder(`Em *${dataBonita(data)}* não tenho horário livre. 😕 Vamos ver outro dia?`);
      pedirDia(procs.indexOf(proc), dicas);
      return;
    }
    const periodo = dicas.periodo || null;
    let horas = filtraPeriodo(todas, periodo);
    let aviso = '';
    if (periodo && !horas.length) { aviso = `${NOME_PERIODO[periodo][0].toUpperCase()}${NOME_PERIODO[periodo].slice(1)} não tenho, mas tenho estes:\n\n`; horas = todas; }
    // pediu uma hora específica?
    if (dicas.minutos !== null && dicas.minutos !== undefined) {
      if (todas.includes(dicas.minutos)) { salvar({ ...est, etapa: 'hora', data, horas: todas, hora: dicas.minutos }); est.hora = dicas.minutos; pedirNome(); return; }
      const perto = [...todas].sort((a, b) => Math.abs(a - dicas.minutos) - Math.abs(b - dicas.minutos)).slice(0, 4).sort((a, b) => a - b);
      aviso = `Às ${paraHora(dicas.minutos)} não tenho livre 😕, mas tenho estes horários perto:\n\n`;
      horas = perto;
    }
    const compacto = horas.length > 8;
    salvar({ ...est, etapa: 'hora', data, horas, periodo, compacto });
    const titulo = aviso || `Horários livres ${periodo ? `${NOME_PERIODO[periodo]} ` : ''}em *${dataBonita(data)}*:\n\n`;
    if (compacto) {
      const grupos = [['☀️ Manhã', filtraPeriodo(horas, 'manha')], ['🌤️ Tarde', filtraPeriodo(horas, 'tarde')], ['🌙 Noite', filtraPeriodo(horas, 'noite')]]
        .filter(([, l]) => l.length).map(([g, l]) => `${g}: ${l.map(paraHora).join(' · ')}`).join('\n');
      responder(`${titulo}${grupos}\n\n_Qual horário fica melhor? Me diga a hora, tipo "14h" ou "9:30"._ 😊`);
      return;
    }
    responder(`${titulo}${horas.map((h, i) => `${n(i + 1)} ${paraHora(h)}`).join('\n')}\n\n_Qual fica melhor? Pode responder com o número ou a hora, tipo "14h"._`);
  };
  const pedirNome = () => {
    const sugestao = c.nome || nomeWhats;
    salvar({ ...est, etapa: 'nome', sugestao });
    responder(sugestao
      ? `${OK()} Posso marcar no nome de *${sugestao}*?\n\n${NUM[1]} Sim\nOu me diga o nome completo de quem vai ser atendida.`
      : 'Qual o *nome completo* de quem vai ser atendida?');
  };
  const pedirConfirmacao = (nome) => {
    salvar({ ...est, etapa: 'confirma', nome });
    responder(`Confere para mim, por favor:\n\n*${est.proc}${est.medida ? ` — ${est.medida}` : ''}*\n📅 ${dataBonita(est.data)} às *${paraHora(est.hora)}*\n👤 ${nome}\n\nPosso confirmar?\n${NUM[1]} Sim, pode confirmar\n${NUM[2]} Quero outro horário`);
  };
  /** Vai para o próximo passo que falta, usando o que a cliente já disse. */
  const avancar = (info) => {
    const procIdx = info.procIdx ?? (est?.proc ? procs.findIndex((p) => p.nome === est.proc) : null);
    const dicas = { periodo: info.periodo ?? est?.periodo ?? null, minutos: info.minutos ?? est?.minutos ?? null };
    if (procIdx === null || procIdx < 0) { pedirProcedimento({ data: info.data || est?.data || null, ...dicas, remarcarId: est?.remarcarId || null }); return; }
    const proc = procs[procIdx];
    const data = info.data || (est?.etapa !== 'dia' ? est?.data : null) || null;
    const mesmoProc = est?.proc === proc.nome;
    const medida = info.medida || acharMedida(texto, proc) || (mesmoProc ? est?.medida : null) || null;
    salvar({ ...(est || {}), etapa: 'dia', proc: proc.nome, medida, remarcarId: est?.remarcarId || null });
    const meds = medidasDe(proc);
    if (meds.length && !medida) {
      salvar({ ...est, etapa: 'medida', data, periodo: dicas.periodo, minutos: dicas.minutos });
      responder(`*${proc.nome}* ✨\n\nQual medida você quer?\n\n${meds.map((m, i) => `${n(i + 1)} ${m.nome} — ${dinheiro(m.preco)}`).join('\n')}\n\n_Pode responder com o número ou a medida, tipo "${meds[meds.length - 1].nome}"._`);
      return;
    }
    if (!data) { pedirDia(procIdx, dicas); return; }
    const limite = new Date(); limite.setDate(limite.getDate() + (cfg.dias_a_frente || 14));
    if (momento(data, 0) > limite) { responder(`Ainda não abri a agenda para ${dataBonita(data)}. 😊 Vou te mostrar os dias que tenho:`); pedirDia(procIdx, dicas); return; }
    pedirHora(data, dicas);
  };
  const meusAgendamentos = () => {
    const hoje = new Date(); const s = dataStr(hoje);
    const ags = db.prepare("SELECT * FROM agendamentos WHERE cliente_jid=? AND data>=? AND status IN ('marcado','confirmado') ORDER BY data,inicio").all(jid, s)
      .filter((a) => momento(a.data, a.inicio) > hoje);
    if (!ags.length) { salvar({ etapa: 'menu' }); responder('Você não tem nenhum horário marcado comigo no momento. 🙂\n\nQuer marcar um? É só me dizer qual procedimento.'); return; }
    if (ags.length === 1) { salvar({ etapa: 'acao_ag', id: ags[0].id }); responder(`Você tem este horário comigo:\n\n${textoAgendamento(ags[0])}\n\nQuer fazer alguma mudança?\n${NUM[1]} Remarcar\n${NUM[2]} Cancelar\n${NUM[0]} Não, está tudo certo`); return; }
    salvar({ etapa: 'escolher_ag', ids: ags.map((a) => a.id) });
    responder(`Seus horários comigo:\n\n${ags.map((a, i) => `${n(i + 1)} ${a.procedimento} — ${dataBonita(a.data)} às ${paraHora(a.inicio)}`).join('\n')}\n\nPara *remarcar* ou *cancelar*, me diga o número.`);
  };
  const remarcar = (ag) => {
    const idx = procs.findIndex((p) => p.nome === ag.procedimento);
    if (idx < 0) { responder('Esse procedimento não está mais disponível para agendar por aqui. 😕 Posso cancelar esse horário para você escolher outro?'); return; }
    responder('Vamos remarcar! 😊 Seu horário atual continua guardado até você confirmar o novo.');
    salvar({ etapa: 'dia', proc: ag.procedimento, medida: ag.medida || null, remarcarId: ag.id });
    pedirDia(idx);
  };
  const cancelar = (ag) => {
    const c2 = mudarStatus(ag.id, 'cancelado');
    if (!teste) registrarEvento('cancelado', `Cancelado pelo cliente: ${c2.cliente_nome} — ${c2.procedimento} em ${dataBonita(c2.data)} às ${paraHora(c2.inicio)}`);
    salvar({ etapa: 'menu' });
    responder(`Prontinho, cancelei seu horário:\n\n${textoAgendamento(c2)}\n\nQuando quiser marcar de novo, é só me chamar. 💜`);
    avisarDona(`❌ *Cancelamento pelo cliente*\n\n${textoAgendamento(c2)}\nO horário ficou livre de novo.`);
  };
  const confirmar = () => {
    try {
      const ag = criarAgendamento({ data: est.data, inicio: est.hora, procedimento: est.proc, medida: est.medida || null, cliente_nome: est.nome, cliente_jid: jid, cliente_tel: tel || c.tel, origem: teste ? 'teste' : 'whatsapp' });
      if (est.remarcarId) {
        const antigo = mudarStatus(est.remarcarId, 'cancelado');
        salvar({ etapa: 'menu' });
        if (!teste) registrarEvento('novo', `Remarcado: ${ag.cliente_nome} — de ${dataBonita(antigo.data)} ${paraHora(antigo.inicio)} para ${dataBonita(ag.data)} ${paraHora(ag.inicio)}`);
        responder(`✅ *Remarcado!*\n\n${textoAgendamento(ag)}\n📍 ${cfg.endereco}\n\nO horário antigo (${dataBonita(antigo.data)} às ${paraHora(antigo.inicio)}) foi liberado. Até logo! 💜`);
        avisarDona(`🔄 *Remarcação pelo cliente*\n\nDe: ${dataBonita(antigo.data)} às ${paraHora(antigo.inicio)}\nPara:\n${textoAgendamento(ag)}`);
        return;
      }
      salvar({ etapa: 'menu' });
      responder(montar(cfg, 'confirmacao', { nome: ag.cliente_nome, ag }));
      avisarDona(`🗓️ *Novo agendamento pelo robô*\n\n${textoAgendamento(ag)}${ag.cliente_tel ? `\n📞 wa.me/${ag.cliente_tel}` : ''}`);
    } catch (e) {
      if (e.message === 'HORARIO_OCUPADO') { responder('Poxa, esse horário acabou de ser ocupado. 😕 Escolhe outro para mim?'); pedirHora(est.data); }
      else throw e;
    }
  };

  // ---------------- começo de conversa / voltar ----------------
  if (['0', 'menu', 'voltar', 'inicio', 'comecar', 'começar'].includes(t) && est?.etapa !== 'lembrete') { menu(!sessaoNova); return saida; }
  if (!est) {
    if (nlu.intencao && !['saudacao', 'agradecimento'].includes(nlu.intencao)) {
      // já chegou pedindo algo: cumprimenta e resolve
      responder(`${montar(cfg, 'saudacao', { nome: nomeCliente })}`);
      salvar({ etapa: 'menu' });
    } else if (nlu.intencao === 'saudacao' || !t || num !== null) { menu(); return saida; }
    else {
      salvar({ etapa: 'menu' });
      if (await tentarIA()) return saida;
      menu(); return saida;
    }
  }

  // ---------------- máquina de etapas ----------------
  switch (est.etapa) {
    case 'menu':
      const temOferta = est.oferta !== undefined && est.oferta !== null;
      if (num === 1) { if (temOferta) avancar({ procIdx: est.oferta }); else pedirProcedimento(); return saida; }
      if (nlu.sim && temOferta) { avancar({ ...nlu, procIdx: nlu.procIdx ?? est.oferta }); return saida; }
      if (num === 2) { mostrarValores(null); return saida; }
      if (num === 3) { mostrarEndereco(); return saida; }
      if (num === 4) { meusAgendamentos(); return saida; }
      if (num === 5 || nlu.intencao === 'outros') { falarComDona(); return saida; }
      if (nlu.intencao === 'valores') { mostrarValores(nlu.procIdx); return saida; }
      if (nlu.intencao === 'endereco') { mostrarEndereco(); return saida; }
      if (['meus', 'cancelar', 'remarcar'].includes(nlu.intencao)) { meusAgendamentos(); return saida; }
      if (nlu.intencao === 'agendar') { avancar(nlu); return saida; }
      if (nlu.intencao === 'duvida') {
        if (await tentarIA()) return saida;
        if (nlu.procIdx !== null) { mostrarValores(nlu.procIdx); return saida; }
        responder('Boa pergunta! 😊 Vou passar para a Marilene te responder direitinho assim que ela puder. Enquanto isso, posso te ajudar a marcar um horário?');
        avisarDona(`💬 *${nomeCliente || 'Uma cliente'}* fez uma pergunta:\n\n"${String(texto).slice(0, 300)}"${tel ? `\n\n📞 wa.me/${tel}` : ''}`);
        return saida;
      }
      if (nlu.intencao === 'agradecimento') { responder('Imagina! 💜 Qualquer coisa é só me chamar.'); return saida; }
      if (nlu.intencao === 'saudacao') { menu(true); return saida; }
      if (nlu.nao) { responder('Tudo bem! 😊 Se precisar de algo, é só me chamar.'); salvar({ etapa: 'menu' }); return saida; }
      if (await tentarIA()) return saida;
      menu(true);
      return saida;

    case 'proc': {
      const idx = num && num >= 1 && num <= procs.length ? num - 1 : nlu.procIdx;
      if (idx !== null && idx !== undefined) { avancar({ ...nlu, procIdx: idx, data: nlu.data || est.data }); return saida; }
      if (nlu.intencao === 'valores') { mostrarValores(null); return saida; }
      await naoEntendi('Qual procedimento você quer? Pode mandar o número ou o nome. 😊');
      return saida;
    }
    case 'medida': {
      const proc = procs.find((p) => p.nome === est.proc);
      const meds = medidasDe(proc);
      let medida = acharMedida(texto, proc);
      if (!medida && num && num >= 1 && num <= meds.length && !/[,.]/.test(String(texto))) medida = meds[num - 1].nome;
      if (medida) { salvar({ ...est, medida }); avancar({ procIdx: procs.indexOf(proc), data: nlu.data || est.data, periodo: nlu.periodo || est.periodo, minutos: nlu.minutos ?? est.minutos, medida }); return saida; }
      await naoEntendi(`Qual medida? ${meds.map((m, i) => `${n(i + 1)} ${m.nome}`).join('  ')}`);
      return saida;
    }
    case 'dia': {
      let data = num && num >= 1 && num <= est.dias.length ? est.dias[num - 1] : nlu.data;
      const dicas = { periodo: nlu.periodo || est.periodo, minutos: nlu.minutos ?? est.minutos };
      if (data) { pedirHora(data, dicas); return saida; }
      if (nlu.periodo) { salvar({ ...est, periodo: nlu.periodo }); responder(`${OK()} ${NOME_PERIODO[nlu.periodo]} então. E qual dia? 😊\n\n${est.dias.map((d, i) => `${n(i + 1)} ${dataBonita(d)}`).join('\n')}`); return saida; }
      if (/\b(qualquer|tanto faz|o mais cedo|mais proximo|primeiro)\b/.test(t)) { pedirHora(est.dias[0], dicas); return saida; }
      await naoEntendi('Qual dia fica melhor? Pode mandar o número ou escrever, tipo "sexta". 😊');
      return saida;
    }
    case 'hora': {
      if (est.compacto && num !== null && nlu.minutos === null && /^\d{1,2}$/.test(t)) {
        // na lista agrupada não tem número: "9" quer dizer 9h, "2" quer dizer 14h
        let h = num; if (h >= 1 && h <= 6) h += 12;
        pedirHora(est.data, { minutos: h * 60 }); return saida;
      }
      if (!est.compacto && num && num >= 1 && num <= est.horas.length && nlu.minutos === null) { est.hora = est.horas[num - 1]; pedirNome(); return saida; }
      if (nlu.data && nlu.data !== est.data) { pedirHora(nlu.data, { periodo: nlu.periodo, minutos: nlu.minutos }); return saida; }
      if (nlu.minutos !== null) { pedirHora(est.data, { minutos: nlu.minutos }); return saida; }
      if (nlu.periodo) { pedirHora(est.data, { periodo: nlu.periodo }); return saida; }
      if (/\b(outro dia|outra data|outro)\b/.test(t) || nlu.nao) { pedirDia(procs.findIndex((p) => p.nome === est.proc)); return saida; }
      if (/\b(qualquer|tanto faz|o primeiro|mais cedo)\b/.test(t)) { est.hora = est.horas[0]; pedirNome(); return saida; }
      await naoEntendi('Qual horário fica melhor? Pode mandar o número ou a hora, tipo "14h". 😊');
      return saida;
    }
    case 'nome': {
      let nome = null;
      if ((num === 1 || nlu.sim) && est.sugestao) nome = est.sugestao;
      else if (String(texto).trim().length >= 3 && !/\d/.test(t) && !nlu.sim && !nlu.nao) nome = String(texto).trim().replace(/\s+/g, ' ').replace(/^(e |é |eh |meu nome e |me chamo |sou a |sou o |nome: )/i, '');
      if (!nome) { await naoEntendi('Me diz o nome completo de quem vai ser atendida, por favor. 😊'); return saida; }
      salvarContato(jid, { nome });
      pedirConfirmacao(nome);
      return saida;
    }
    case 'confirma':
      if (num === 1 || nlu.sim) { confirmar(); return saida; }
      if (nlu.data && nlu.data !== est.data) { pedirHora(nlu.data, { periodo: nlu.periodo, minutos: nlu.minutos }); return saida; }
      if (num === 2 || nlu.nao || nlu.minutos !== null || nlu.periodo) { pedirHora(est.data, { periodo: nlu.periodo, minutos: nlu.minutos }); return saida; }
      await naoEntendi(`Posso confirmar? ${NUM[1]} Sim  ${NUM[2]} Outro horário`);
      return saida;

    case 'escolher_ag':
      if (num && num >= 1 && num <= est.ids.length) {
        const ag = db.prepare('SELECT * FROM agendamentos WHERE id=?').get(est.ids[num - 1]);
        if (nlu.intencao === 'cancelar') { cancelar(ag); return saida; }
        if (nlu.intencao === 'remarcar') { remarcar(ag); return saida; }
        salvar({ etapa: 'acao_ag', id: ag.id });
        responder(`${textoAgendamento(ag)}\n\nO que você quer fazer?\n${NUM[1]} Remarcar\n${NUM[2]} Cancelar\n${NUM[0]} Nada, está tudo certo`);
      } else await naoEntendi('Me diz o número do horário, por favor. 😊');
      return saida;

    case 'acao_ag': {
      const ag = db.prepare('SELECT * FROM agendamentos WHERE id=?').get(est.id);
      if (!ag || ag.status === 'cancelado') { menu(true); return saida; }
      if (num === 1 || nlu.intencao === 'remarcar') { remarcar(ag); return saida; }
      if (num === 2 || nlu.intencao === 'cancelar') { cancelar(ag); return saida; }
      if (nlu.nao || /\b(nada|ta certo|esta certo|tudo certo)\b/.test(t)) { salvar({ etapa: 'menu' }); responder('Combinado! Te espero então. 💜'); return saida; }
      await naoEntendi(`${NUM[1]} Remarcar  ${NUM[2]} Cancelar`);
      return saida;
    }

    case 'lembrete': {
      const ag = db.prepare('SELECT * FROM agendamentos WHERE id=?').get(est.id);
      if (!ag || ag.status === 'cancelado') { menu(); return saida; }
      if (num === 1 || nlu.sim || /\b(vou|estarei|confirmad|to indo|estou indo|combinado)\b/.test(t)) {
        mudarStatus(ag.id, 'confirmado');
        if (!teste) registrarEvento('confirmado', `Presença confirmada: ${ag.cliente_nome} — ${paraHora(ag.inicio)}`);
        salvar({ etapa: 'menu' });
        responder('Oba, obrigada por confirmar! 💜 Te espero.');
        avisarDona(`👍 *Presença confirmada*\n\n${textoAgendamento(ag)}`);
        return saida;
      }
      if (num === 2 || nlu.intencao === 'remarcar' || nlu.intencao === 'cancelar' || nlu.nao || /\b(nao vou|nao vai dar|nao consigo|imprevisto)\b/.test(t)) {
        if (nlu.intencao === 'remarcar' || num === 2 || /\b(nao vou|nao vai dar|nao consigo|imprevisto)\b/.test(t)) {
          salvar({ etapa: 'acao_ag', id: ag.id });
          responder(`Sem problemas! 😊 O que você prefere?\n${NUM[1]} Remarcar para outro dia\n${NUM[2]} Só cancelar`);
          return saida;
        }
        cancelar(ag);
        return saida;
      }
      if (await tentarIA()) return saida;
      menu(true);
      return saida;
    }
    default:
      menu();
      return saida;
  }
}

/** Mensagem de lembrete enviada antes do horário. `horas` = quantas horas faltam. */
export function prepararLembrete(ag, horas = 24) {
  salvarContato(ag.cliente_jid, { estado: JSON.stringify({ etapa: 'lembrete', id: ag.id }) });
  const cfg = lerConfig();
  const opcoes = ag.status === 'confirmado'
    ? 'Se surgir algum imprevisto, é só me avisar por aqui. 😉'
    : `Você confirma?\n${NUM[1]} Sim, estarei lá\n${NUM[2]} Preciso remarcar ou cancelar`;
  const chave = horas <= 3 ? 'lembrete_hoje' : 'lembrete_vespera';
  return `${montar(cfg, chave, { nome: ag.cliente_nome, ag })}\n\n${opcoes}`;
}

// ================= Conversa com a dona (Marilene) =================

/** Pergunta para a dona se a cliente compareceu. */
export function perguntaPresenca(ag) {
  salvarContato(jidDona(), { estado: JSON.stringify({ etapa: 'presenca', id: ag.id }) });
  return `📋 *A cliente veio?*\n\n${textoAgendamento(ag)}\n\n${NUM[1]} Veio (atendida)\n${NUM[2]} Não veio (faltou)\n\n_É só responder com o número._`;
}

/** Agenda de um dia em texto (para a dona). */
export function textoAgendaDia(data) {
  const ags = db.prepare("SELECT * FROM agendamentos WHERE data=? AND status!='cancelado' AND origem!='teste' ORDER BY inicio").all(data);
  const marca = { confirmado: ' ✅', concluido: ' ✔️ veio', faltou: ' ❌ faltou' };
  if (!ags.length) return `📅 *${dataBonita(data)}*: nenhum atendimento marcado.`;
  return `📅 *Agenda — ${dataBonita(data)}*\n\n${ags.map((a) => `• ${paraHora(a.inicio)} — ${a.cliente_nome} (${a.procedimento})${marca[a.status] || ''}`).join('\n')}`;
}

const AJUDA_DONA = 'Comandos que você pode me mandar:\n\n• *hoje* — agenda de hoje\n• *amanhã* — agenda de amanhã\n• *caixa* — quanto entrou hoje\n• números — responder as minhas perguntas';

/** Processa uma mensagem da dona. Retorna [{ jid, texto }]. */
export function processarDona(texto) {
  const cfg = lerConfig();
  const jid = jidDona(cfg);
  const saida = [];
  const t = limpar(texto);
  const num = numero(texto);
  const c = contato(jid);
  const est = c?.estado ? JSON.parse(c.estado) : null;

  if (est?.etapa === 'presenca' && (num === 1 || num === 2 || /^(veio|sim|nao|faltou|nao veio)/.test(t))) {
    const ag = db.prepare('SELECT * FROM agendamentos WHERE id=?').get(est.id);
    salvarContato(jid, { estado: null });
    if (!ag) return saida;
    const veio = num === 1 || /^(veio|sim)/.test(t);
    mudarStatus(ag.id, veio ? 'concluido' : 'faltou');
    registrarEvento(veio ? 'confirmado' : 'cancelado', `${ag.cliente_nome} ${veio ? 'foi atendida' : 'faltou'} (${paraHora(ag.inicio)})`);
    const obrigado = veio && ag.cliente_jid && !ag.cliente_jid.endsWith('@simulacao') ? montar(cfg, 'obrigado', { nome: ag.cliente_nome, ag }) : '';
    if (obrigado) { salvarContato(ag.cliente_jid, { estado: JSON.stringify({ etapa: 'menu' }) }); saida.push({ jid: ag.cliente_jid, texto: obrigado }); }
    if (veio && !ag.pago && !(Number(ag.preco) > 0)) {
      salvarContato(jid, { estado: JSON.stringify({ etapa: 'valor_pago', id: ag.id }) });
      saida.push({ jid, texto: `✔️ Anotado: *${ag.cliente_nome}* foi atendida.\n\n💰 *Qual foi o valor do procedimento?*\n\n_Responda só o valor, tipo: 350 ou 1.200,50_` });
      return saida;
    }
    if (veio && !ag.pago) {
      salvarContato(jid, { estado: JSON.stringify({ etapa: 'pagamento', id: ag.id }) });
      saida.push({ jid, texto: `✔️ Anotado: *${ag.cliente_nome}* foi atendida.\n\n💰 *Como ela pagou?* (${dinheiro(ag.preco)})\n\n${NUM[1]} Pix\n${NUM[2]} Dinheiro\n${NUM[3]} Cartão de débito\n${NUM[4]} Cartão de crédito\n${NUM[5]} Ainda não pagou\n\n_Se o valor foi diferente, ajuste depois no Caixa do painel._` });
      return saida;
    }
    saida.push({ jid, texto: veio ? `✔️ Anotado: *${ag.cliente_nome}* foi atendida.` : `❌ Anotado: *${ag.cliente_nome}* faltou.` });
    if (!veio && cfg.avisar_cliente_falta !== false && ag.cliente_jid && !ag.cliente_jid.endsWith('@simulacao')) {
      salvarContato(ag.cliente_jid, { estado: JSON.stringify({ etapa: 'menu' }) });
      saida.push({ jid: ag.cliente_jid, texto: montar(cfg, 'falta', { nome: ag.cliente_nome, ag }) });
      saida.push({ jid, texto: 'Mandei uma mensagem para ela oferecendo remarcar. 😉' });
    }
    return saida;
  }
  if (est?.etapa === 'valor_pago') {
    const m = String(texto).replace(/r\$|\s/gi, '').match(/^\d[\d.,]*$/);
    if (!m) { saida.push({ jid, texto: 'Me diga só o valor, por favor. Ex.: 350 ou 1.200,50' }); return saida; }
    const bruto = m[0];
    const valor = Number(bruto.includes(',') ? bruto.replace(/\./g, '').replace(',', '.') : /^\d{1,3}(\.\d{3})+$/.test(bruto) ? bruto.replace(/\./g, '') : bruto);
    const ag = db.prepare('SELECT * FROM agendamentos WHERE id=?').get(est.id);
    if (!ag || !(valor > 0)) { salvarContato(jid, { estado: null }); return saida; }
    db.prepare('UPDATE agendamentos SET preco=? WHERE id=?').run(valor, ag.id);
    salvarContato(jid, { estado: JSON.stringify({ etapa: 'pagamento', id: ag.id }) });
    saida.push({ jid, texto: `💰 *Como ela pagou?* (${dinheiro(valor)})\n\n${NUM[1]} Pix\n${NUM[2]} Dinheiro\n${NUM[3]} Cartão de débito\n${NUM[4]} Cartão de crédito\n${NUM[5]} Ainda não pagou` });
    return saida;
  }
  if (est?.etapa === 'pagamento' && num >= 1 && num <= 5) {
    const ag = db.prepare('SELECT * FROM agendamentos WHERE id=?').get(est.id);
    salvarContato(jid, { estado: null });
    if (!ag) return saida;
    if (num === 5) { saida.push({ jid, texto: `Certo! *${ag.cliente_nome}* ficou na lista *A receber* do Caixa. 📝` }); return saida; }
    const forma = ['pix', 'dinheiro', 'debito', 'credito'][num - 1];
    try {
      receberAgendamento(ag.id, { valor: ag.preco, forma });
      saida.push({ jid, texto: `💰 Lançado no caixa: ${dinheiro(ag.preco)} no ${FORMAS[forma]} — ${ag.cliente_nome}.` });
    } catch (e) { saida.push({ jid, texto: e.message }); }
    return saida;
  }
  if (/^caixa/.test(t)) {
    const r = db.prepare("SELECT COALESCE(SUM(CASE WHEN tipo='entrada' THEN valor ELSE 0 END),0) e, COALESCE(SUM(CASE WHEN tipo='saida' THEN valor ELSE 0 END),0) s FROM caixa WHERE data=?").get(dataStr(new Date()));
    saida.push({ jid, texto: `💰 *Caixa de hoje*\n\nEntradas: ${dinheiro(r.e)}\nSaídas: ${dinheiro(r.s)}\n*Saldo: ${dinheiro(r.e - r.s)}*` });
    return saida;
  }
  if (/^hoje|agenda/.test(t)) { saida.push({ jid, texto: textoAgendaDia(dataStr(new Date())) }); return saida; }
  if (/^amanha/.test(t)) { const d = new Date(); d.setDate(d.getDate() + 1); saida.push({ jid, texto: textoAgendaDia(dataStr(d)) }); return saida; }
  if (/^(ajuda|menu|comandos|\?)/.test(t)) { saida.push({ jid, texto: AJUDA_DONA }); return saida; }
  return saida; // outras conversas da dona são ignoradas
}

export { paraMin };
