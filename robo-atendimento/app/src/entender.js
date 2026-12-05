// Entende o que a cliente escreveu do jeito dela (sem precisar de números). Angelu's Sistemas
import { procedimentosAtivos, dataStr } from './agenda.js';

export const limpar = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim();
const PALAVRAS_FRACAS = new Set(['de', 'da', 'do', 'das', 'dos', 'e', 'com', 'para', 'aplicacao', 'sessao', 'procedimento', 'tratamento', 'a', 'o', 'em', 'no', 'na']);
const DIAS_SEMANA = [['domingo', 'dom'], ['segunda', 'seg'], ['terca', 'ter'], ['quarta', 'qua'], ['quinta', 'qui'], ['sexta', 'sex'], ['sabado', 'sab']];

function acharProcedimento(t, cfg) {
  const lista = procedimentosAtivos(cfg);
  let melhor = null, pontos = 0, empate = false;
  lista.forEach((p, i) => {
    let s = 0;
    const apelidos = String(p.apelidos || '').split(',').map(limpar).filter(Boolean);
    const nome = limpar(p.nome);
    if (t.includes(nome)) s = 100;
    for (const a of apelidos) if (a && new RegExp(`\\b${a.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(t)) s = Math.max(s, 90);
    if (!s) {
      for (const w of nome.split(' ')) {
        if (w.length < 4 || PALAVRAS_FRACAS.has(w)) continue;
        const raiz = w.slice(0, Math.max(4, w.length - 2)); // "limpeza" pega "limpezas"
        if (new RegExp(`\\b${raiz.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`).test(t)) s += 10;
      }
    }
    if (s > pontos) { melhor = i; pontos = s; empate = false; } else if (s && s === pontos) empate = true;
  });
  return pontos && !empate ? melhor : null;
}

function acharData(t) {
  const hoje = new Date(); hoje.setHours(0, 0, 0, 0);
  const mais = (n) => { const d = new Date(hoje); d.setDate(d.getDate() + n); return dataStr(d); };
  if (/\bdepois de amanha\b/.test(t)) return mais(2);
  if (/\bamanha\b/.test(t)) return mais(1);
  if (/\bhoje\b/.test(t)) return mais(0);
  let m = t.match(/\b(\d{1,2})\s*\/\s*(\d{1,2})(?:\s*\/\s*(\d{2,4}))?\b/);
  if (m) {
    let ano = m[3] ? Number(m[3].length === 2 ? `20${m[3]}` : m[3]) : hoje.getFullYear();
    let d = new Date(ano, Number(m[2]) - 1, Number(m[1]));
    if (!m[3] && d < hoje) d = new Date(ano + 1, Number(m[2]) - 1, Number(m[1]));
    if (!Number.isNaN(d.getTime())) return dataStr(d);
  }
  m = t.match(/\bdia (\d{1,2})\b/);
  if (m) {
    let d = new Date(hoje.getFullYear(), hoje.getMonth(), Number(m[1]));
    if (d < hoje) d = new Date(hoje.getFullYear(), hoje.getMonth() + 1, Number(m[1]));
    return dataStr(d);
  }
  for (let i = 0; i < 7; i++) {
    const [longo, curto] = DIAS_SEMANA[i];
    if (new RegExp(`\\b(${longo}(-feira| feira)?|${curto})\\b`).test(t)) {
      const prox = /\b(que vem|proxima|proximo)\b/.test(t);
      let n = (i - hoje.getDay() + 7) % 7;
      if (prox && n === 0) n = 7;
      return mais(n);
    }
  }
  return null;
}

function acharPeriodo(t) {
  if (/\b(manha|cedo|cedinho)\b/.test(t)) return 'manha';
  if (/\b(tarde|depois do almoco)\b/.test(t)) return 'tarde';
  if (/\b(noite|noitinha)\b/.test(t)) return 'noite';
  return null;
}

function acharHora(t, periodo) {
  const sem = t.replace(/\b\d{1,2}\s*\/\s*\d{1,2}(\s*\/\s*\d{2,4})?\b/g, ' ').replace(/\bdia \d{1,2}\b/g, ' ');
  let m = sem.match(/\b(\d{1,2})\s*(?::|h)\s*(\d{2})\b/) || sem.match(/\b(\d{1,2})\s*(?:h|hs|horas?)\b/) || sem.match(/\b(?:as|a partir das|umas|tipo)\s+(\d{1,2})\b/);
  if (!m) return null;
  let h = Number(m[1]); const min = Number(m[2] || 0);
  if (h > 23 || min > 59) return null;
  if (h < 12 && h >= 1 && (periodo === 'tarde' || periodo === 'noite' || (h <= 6 && periodo !== 'manha'))) h += 12;
  return h * 60 + min;
}

/** Retorna o que deu para entender da mensagem. */
export function entender(texto, cfg) {
  const t = limpar(texto);
  const periodo = acharPeriodo(t);
  const r = {
    t,
    procIdx: acharProcedimento(t, cfg),
    data: acharData(t),
    periodo,
    minutos: acharHora(t, periodo),
    sim: /^(sim|s|ss|isso|isso mesmo|pode|pode sim|pode ser|ok|okay|confirmo|confirmar|confirma|claro|quero|beleza|blz|perfeito|certo|com certeza|fechado|bora|vamos|ta bom|tá bom|ta otimo|otimo)\b/.test(t),
    nao: /^(nao|n|nao quero|negativo|nenhum|nenhuma)\b/.test(t) || /\b(outro|outra) (horario|dia|data|hora)\b/.test(t),
    intencao: null,
  };
  if (/^(5\W*)?(outros?|outros? assuntos?|outra coisa)$/.test(t.trim()) || /\bfalar (direto |pessoalmente )?com (a |o )?(marilene|doutora|dra|dona|atendente|alguem|uma pessoa|voce)\b/.test(t)) r.intencao = 'outros';
  else if (/\b(remarc|mudar (o )?(meu )?horario|trocar (o )?(meu )?horario|adiar)/.test(t)) r.intencao = 'remarcar';
  else if (/\b(cancel|desmarc)/.test(t)) r.intencao = 'cancelar';
  else if (/\b(meus? (agendamentos?|horarios?)|meu horario|quando (e|eh) (o )?meu|que horas (e|eh) (o )?meu)\b/.test(t)) r.intencao = 'meus';
  else if (/\b(quanto custa|quanto (e|eh|fica|sai|ta)|valor|valores|preco|precos|tabela|orcamento)\b/.test(t)) r.intencao = 'valores';
  else if (/\b(endereco|onde fica|onde voces ficam|localizacao|como chego|horario de funcionamento|que horas abre|que horas fecha|abre|funciona)\b/.test(t)) r.intencao = 'endereco';
  else if (/\b(agend|marca|horario|vaga|disponive|disponibilidade|atendimento|consulta|quero fazer|gostaria de fazer|quero um|queria)/.test(t)) r.intencao = 'agendar';
  else if (/^(oi+|ola|opa|bom dia|boa tarde|boa noite|hey|eai|e ai|tudo bem)\b/.test(t)) r.intencao = 'saudacao';
  else if (/\b(obrigad|valeu|agradec|brigad)/.test(t)) r.intencao = 'agradecimento';
  if (['remarcar', 'cancelar', 'valores', 'endereco', 'meus'].includes(r.intencao)) r.sim = false;
  // é uma dúvida? ("o botox dói?", "pode fazer grávida?", "quanto tempo dura?")
  r.pergunta = /\?/.test(String(texto)) || /\b(doi|dor|dura|demora|precisa|aceita|aceitam|parcela|parcelas|cartao|pix)\b/.test(t) || /\b(pode fazer|posso fazer|como funciona|quanto tempo|e normal|cuidado|resultado|gravid|amament|alergi|contraindic|inchad|roxo|vermelh)/.test(t);
  const pediuHorario = /\b(agend|marca|vaga|disponive|disponibilidade|quero fazer|gostaria de fazer)/.test(t);
  if (r.pergunta && !pediuHorario && (!r.intencao || r.intencao === 'agendar') && r.data === null && r.minutos === null) r.intencao = 'duvida';
  if (!r.intencao && (r.procIdx !== null || r.data || r.minutos !== null) && !r.sim && !r.nao) r.intencao = 'agendar';
  return r;
}

export function filtraPeriodo(horas, periodo) {
  if (!periodo) return horas;
  return horas.filter((h) => (periodo === 'manha' ? h < 720 : periodo === 'tarde' ? h >= 720 && h < 1080 : h >= 1080));
}
