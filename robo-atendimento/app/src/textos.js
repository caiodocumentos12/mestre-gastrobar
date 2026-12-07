// Textos do robô — a dona pode trocar todos em Ajustes > Mensagens. Angelu's Sistemas
import { paraHora, dataBonita, dataStr, deStr } from './agenda.js';

export const MENSAGENS_PADRAO = {
  saudacao: 'Oi, {nome}! 😊 Que bom ter você por aqui!\nOlá, {nome}! 💜 Seja muito bem-vinda!\nOi, {nome}, tudo bem? 🌸 Que alegria falar com você!',
  confirmacao: '✅ Prontinho, {nome}! Seu horário está confirmado:\n\n{agendamento}\n📍 {endereco}\n\nVou te mandar um lembrete antes, tá? Qualquer coisa é só me chamar. Até logo! 💜',
  lembrete_vespera: 'Oi, {nome}! 😊 Passando para lembrar do seu horário {quando} com *{empresa}*:\n\n{agendamento}\n📍 {endereco}',
  lembrete_hoje: 'Oi, {nome}! ⏰ Seu horário é hoje às *{hora}*, daqui a pouquinho!\n\n{agendamento}\n📍 {endereco}\n\nTe espero! 💜',
  falta: 'Oi, {nome}! Senti sua falta hoje. 💜\n\nAconteceu algum imprevisto? Se quiser marcar um novo horário, é só responder *1*.',
  atraso: 'Oi, {nome}! 😊 Seu horário era às *{hora}* e ainda não te vimos por aqui.\n\nNossa tolerância de atraso é de *{tolerancia} minutos* (até as {limite}). Está a caminho? Se não for conseguir vir, responda aqui que a gente remarca. 💜',
  outros: 'Combinado, {nome}! 💜 Vou avisar a *{empresa}* e ela vai te responder pessoalmente por aqui, assim que puder. É só mandar sua mensagem. 😊',
  obrigado: 'Oi, {nome}! Obrigada pela visita hoje 💜 Espero que tenha gostado! Qualquer dúvida sobre os cuidados, é só me chamar por aqui.',
};

const sorteia = (lista) => lista[Math.floor(Math.random() * lista.length)];
export const OK = () => sorteia(['Perfeito!', 'Ótimo!', 'Combinado!', 'Maravilha!', 'Que bom!']);
export const NAO_ENTENDI = () => sorteia(['Desculpa, não entendi direitinho 🙈', 'Hmm, não consegui entender 😅', 'Opa, acho que não entendi 🙈']);

export function mensagens(cfg) {
  const m = { ...MENSAGENS_PADRAO, ...(cfg.mensagens || {}) };
  for (const k of Object.keys(MENSAGENS_PADRAO)) if (typeof m[k] !== 'string') m[k] = MENSAGENS_PADRAO[k];
  return m;
}

/** "amanhã", "hoje" ou "na sexta, 12/12" */
export function quandoTexto(data) {
  const hoje = dataStr(new Date());
  const amanha = new Date(); amanha.setDate(amanha.getDate() + 1);
  if (data === hoje) return 'hoje';
  if (data === dataStr(amanha)) return 'amanhã';
  const d = deStr(data);
  return `${d.getDay() === 0 || d.getDay() === 6 ? 'no' : 'na'} ${dataBonita(data).toLowerCase()}`;
}

/** Monta um texto trocando {nome}, {hora}... Na saudação (várias linhas), escolhe uma linha por vez. */
export function montar(cfg, chave, vars = {}) {
  let t = mensagens(cfg)[chave] || '';
  if (chave === 'saudacao') {
    const linhas = t.split('\n').map((l) => l.trim()).filter(Boolean);
    t = linhas.length ? sorteia(linhas) : '';
  }
  const ag = vars.ag;
  const valores = {
    nome: vars.nome ? String(vars.nome).split(' ')[0] : '',
    empresa: cfg.empresa || '',
    endereco: cfg.endereco || '',
    procedimento: ag ? `${ag.procedimento}${ag.medida ? ` ${ag.medida}` : ''}` : (vars.procedimento || ''),
    data: ag ? dataBonita(ag.data) : '',
    hora: ag ? paraHora(ag.inicio) : '',
    quando: ag ? quandoTexto(ag.data) : '',
    tolerancia: vars.tolerancia != null ? String(vars.tolerancia) : '',
    limite: ag && vars.tolerancia != null ? paraHora(ag.inicio + Number(vars.tolerancia)) : '',
    agendamento: ag ? `*${ag.procedimento}${ag.medida ? ` — ${ag.medida}` : ''}*\n📅 ${dataBonita(ag.data)} às *${paraHora(ag.inicio)}*\n👤 ${ag.cliente_nome || ''}` : '',
  };
  t = t.replace(/\{(\w+)\}/g, (m, k) => (k in valores ? valores[k] : m));
  // sem nome: "Oi, !" vira "Oi!"
  return t.replace(/,\s*([!?.])/g, '$1').replace(/ {2,}/g, ' ').trim();
}
