// Inteligência artificial (opcional) — Angelu's Sistemas
// Usa o Claude (Anthropic) para entender pedidos difíceis e responder dúvidas com as informações da clínica.
// Quem marca o horário continua sendo o robô: a IA só entende e conversa, nunca inventa horário.
import { procedimentosAtivos, dataStr, dataBonita, dinheiro } from './agenda.js';

const MODELO = 'claude-haiku-5-5';
const historicos = new Map(); // últimas mensagens de cada conversa (só na memória)

export function guardarHistorico(jid, quem, texto) {
  const h = historicos.get(jid) || [];
  h.push({ quem, texto: String(texto).slice(0, 600) });
  while (h.length > 10) h.shift();
  historicos.set(jid, h);
}

export const iaLigada = (cfg) => !!(cfg.ia_ligada && cfg.ia_chave);

function contexto(cfg) {
  const dias = [];
  const d = new Date();
  for (let i = 0; i < 15; i++) { dias.push(`${dataStr(d)} = ${dataBonita(dataStr(d))}`); d.setDate(d.getDate() + 1); }
  const NOMES = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
  const horarios = [1, 2, 3, 4, 5, 6, 0].map((i) => `${NOMES[i]}: ${(cfg.horarios[String(i)] || []).map(([a, b]) => `${a}-${b}`).join(', ') || 'fechado'}`).join('; ');
  return `Profissional/clínica: ${cfg.empresa}
Endereço: ${cfg.endereco}
Horário de atendimento: ${horarios}
Procedimentos (nome exato | duração | valor):
${procedimentosAtivos(cfg).map((p) => `- ${p.nome} | ${p.duracao} min | ${p.preco ? dinheiro(p.preco) : 'consultar'}`).join('\n')}
Informações extras escritas pela dona (use para responder dúvidas):
${cfg.ia_informacoes || '(nenhuma)'}
Hoje é ${dataBonita(dataStr(new Date()))} (${dataStr(new Date())}). Próximos dias: ${dias.join('; ')}`;
}

const INSTRUCOES = `Você é a assistente virtual de atendimento no WhatsApp descrita abaixo. Fale em português do Brasil, de forma calorosa, simples e curta (no máximo 3 frases), como uma pessoa gentil, com no máximo 1 ou 2 emojis.
Sua tarefa: ler a última mensagem da cliente (com o histórico) e responder SOMENTE com um JSON válido, sem nada antes ou depois, neste formato:
{"intencao": "agendar|valores|endereco|meus_agendamentos|cancelar|remarcar|duvida|saudacao|agradecimento|outro",
 "procedimento": "nome exato da lista ou null",
 "dia": "AAAA-MM-DD ou null",
 "periodo": "manha|tarde|noite ou null",
 "hora": "HH:MM ou null",
 "resposta": "texto para a cliente quando a intenção for duvida, saudacao, agradecimento ou outro; senão null",
 "precisa_humano": true ou false}
Regras importantes:
- Nunca confirme, marque, ofereça ou invente horários: quem marca é o sistema. Se a cliente quer marcar, só preencha procedimento/dia/periodo/hora com o que ela disse.
- Para dúvidas, use apenas as informações fornecidas. Se não souber, diga com carinho que vai passar a pergunta para a profissional e marque "precisa_humano": true.
- Não dê orientação médica além do que estiver nas informações extras. Em caso de reação, dor forte ou urgência, oriente procurar atendimento médico e marque "precisa_humano": true.
- "procedimento" deve ser exatamente um nome da lista (entenda apelidos, ex.: botox = toxina botulínica).`;

let chamarApi = async (cfg, corpo) => {
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': cfg.ia_chave, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify(corpo),
    signal: AbortSignal.timeout(15000),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j?.error?.message || `erro ${r.status}`);
  return (j.content || []).map((c) => c.text || '').join('');
};
/** Só para os testes: troca a chamada real por uma falsa. */
export function trocarChamadaIA(fn) { chamarApi = fn; }

/** Pergunta à IA o que a cliente quis dizer. Retorna o objeto JSON ou null se não deu. */
export async function perguntarIA(cfg, jid, texto) {
  if (!iaLigada(cfg)) return null;
  const hist = (historicos.get(jid) || []).map((h) => `${h.quem === 'cliente' ? 'Cliente' : 'Atendimento'}: ${h.texto}`).join('\n');
  try {
    const bruto = await chamarApi(cfg, {
      model: MODELO, max_tokens: 400,
      system: `${INSTRUCOES}\n\n${contexto(cfg)}`,
      messages: [{ role: 'user', content: `Histórico recente:\n${hist || '(início da conversa)'}\n\nÚltima mensagem da cliente: ${texto}` }],
    });
    const m = bruto.match(/\{[\s\S]*\}/);
    if (!m) return null;
    const r = JSON.parse(m[0]);
    if (r.procedimento && !procedimentosAtivos(cfg).some((p) => p.nome === r.procedimento)) r.procedimento = null;
    if (r.dia && !/^\d{4}-\d{2}-\d{2}$/.test(r.dia)) r.dia = null;
    if (r.hora && !/^\d{1,2}:\d{2}$/.test(r.hora)) r.hora = null;
    return r;
  } catch (e) {
    console.error('IA:', e.message);
    return null;
  }
}

export async function testarIA(cfg) {
  if (!cfg.ia_chave) throw new Error('Coloque a chave da inteligência artificial primeiro.');
  const r = await perguntarIA({ ...cfg, ia_ligada: true }, 'teste-ia', 'Oi! Quanto custa e dói muito?');
  if (!r) throw new Error('A inteligência artificial não respondeu. Confira a chave.');
  return r.resposta || 'A inteligência artificial respondeu certinho. ✅';
}
