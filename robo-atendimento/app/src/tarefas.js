// Tarefas automáticas: lembretes para clientes e resumo do dia para a dona
import fs from 'node:fs';
import path from 'node:path';
import { db, pastaDados, lerConfig, lerValor, gravarValor, contato, registrarEvento } from './db.js';
import { momento, dataStr, paraHora, paraMin, dataBonita, horasLembretes } from './agenda.js';
import { prepararLembrete, jidDona, perguntaPresenca } from './atendimento.js';
import { enviar, estado } from './whatsapp.js';
import { montar } from './textos.js';

export async function lembretes() {
  const cfg = lerConfig();
  const horas = horasLembretes(cfg);
  if (!horas.length) return;
  const agora = new Date();
  const ags = db.prepare(`SELECT * FROM agendamentos WHERE status IN ('marcado','confirmado') AND data>=? AND cliente_jid IS NOT NULL
    AND cliente_jid NOT LIKE '%@simulacao'`).all(dataStr(agora));
  for (const a of ags) {
    const falta = (momento(a.data, a.inicio) - agora) / 3600000;
    if (falta <= 0) continue;
    const enviados = JSON.parse(a.lembretes_enviados || '[]');
    const devidos = horas.filter((h) => falta <= h && !enviados.includes(h));
    if (!devidos.length) continue;
    // manda só um lembrete por vez, mesmo que duas janelas tenham chegado juntas
    db.prepare('UPDATE agendamentos SET lembretes_enviados=? WHERE id=?').run(JSON.stringify([...enviados, ...devidos]), a.id);
    const foi = await enviar(a.cliente_jid, prepararLembrete(a, Math.min(...devidos)));
    if (foi) registrarEvento('lembrete', `Lembrete enviado para ${a.cliente_nome || 'a cliente'} — ${a.procedimento} ${dataBonita(a.data)} às ${paraHora(a.inicio)}`);
  }
}

// Tolerância de atraso: avisa a cliente que está atrasada e avisa a Dra. (sininho) quando passa da tolerância
export async function avisarAtrasos() {
  const cfg = lerConfig();
  const tol = Number(cfg.tolerancia_minutos) || 0;
  if (tol <= 0) return;
  const aviso = Math.min(Math.max(Number(cfg.aviso_atraso_minutos) || 5, 1), tol);
  const agora = new Date();
  const ags = db.prepare(`SELECT * FROM agendamentos WHERE data=? AND status IN ('marcado','confirmado') AND origem<>'teste'`).all(dataStr(agora));
  for (const a of ags) {
    const atraso = (agora - momento(a.data, a.inicio)) / 60000;
    if (atraso < aviso || atraso > tol + 90) continue; // muito tempo depois: não manda mais nada
    const ja = Number(a.atraso_avisado) || 0;
    if (!(ja & 1) && atraso < tol && a.cliente_jid && !String(a.cliente_jid).endsWith('@simulacao')) {
      db.prepare('UPDATE agendamentos SET atraso_avisado=? WHERE id=?').run(ja | 1, a.id);
      await enviar(a.cliente_jid, montar(cfg, 'atraso', { nome: a.cliente_nome, ag: a, tolerancia: tol }));
      registrarEvento('atraso', `${a.cliente_nome || 'Cliente'} está atrasada (${paraHora(a.inicio)}) — avisei sobre a tolerância de ${tol} min`);
    } else if (!(ja & 2) && atraso >= tol) {
      db.prepare('UPDATE agendamentos SET atraso_avisado=? WHERE id=?').run(ja | 3, a.id);
      registrarEvento('atraso', `${a.cliente_nome || 'Cliente'} passou da tolerância de ${tol} min (horário das ${paraHora(a.inicio)}). Marque "Atendido", "Faltou" ou remarque.`);
    }
  }
}

// Depois do horário, pergunta para a dona se a cliente veio (uma pergunta por vez)
export async function perguntarPresenca() {
  const cfg = lerConfig();
  if (cfg.perguntar_presenca === false) return;
  const agora = new Date();
  if (agora.getHours() < 7 || agora.getHours() >= 21) return;
  const dona = contato(jidDona(cfg));
  const est = dona?.estado ? JSON.parse(dona.estado) : null;
  if (est?.etapa === 'pagamento' && Date.now() - (dona.atualizado_em || 0) < 3 * 3600000) {
    const p = db.prepare('SELECT pago FROM agendamentos WHERE id=?').get(est.id);
    if (p && !p.pago) return; // esperando ela dizer como a cliente pagou
  }
  if (est?.etapa === 'presenca') {
    const pendente = db.prepare('SELECT status FROM agendamentos WHERE id=?').get(est.id);
    if (pendente && ['marcado', 'confirmado'].includes(pendente.status)) return; // ainda esperando a resposta
  }
  const ontem = new Date(agora); ontem.setDate(ontem.getDate() - 2);
  const candidatos = db.prepare(`SELECT * FROM agendamentos WHERE status IN ('marcado','confirmado') AND presenca_perguntada=0
    AND origem!='teste' AND data BETWEEN ? AND ? ORDER BY data,inicio`).all(dataStr(ontem), dataStr(agora));
  const ag = candidatos.find((a) => momento(a.data, a.fim) <= new Date(agora.getTime() - 15 * 60000));
  if (!ag) return;
  db.prepare('UPDATE agendamentos SET presenca_perguntada=1 WHERE id=?').run(ag.id);
  await enviar(jidDona(cfg), perguntaPresenca(ag));
}

async function resumoDiario() {
  const cfg = lerConfig();
  if (!cfg.resumo_diario_hora) return;
  const agora = new Date();
  const hoje = dataStr(agora);
  const minAgora = agora.getHours() * 60 + agora.getMinutes();
  if (minAgora < paraMin(cfg.resumo_diario_hora) || lerValor('ultimo_resumo') === hoje) return;
  gravarValor('ultimo_resumo', hoje);
  const ags = db.prepare("SELECT * FROM agendamentos WHERE data=? AND status IN ('marcado','confirmado') ORDER BY inicio").all(hoje);
  const texto = ags.length
    ? `☀️ *Bom dia! Agenda de hoje (${dataBonita(hoje)})*\n\n${ags.map((a) => `• ${paraHora(a.inicio)} — ${a.cliente_nome} (${a.procedimento})${a.status === 'confirmado' ? ' ✅' : ''}`).join('\n')}\n\nTotal: ${ags.length} atendimento(s).\n\n_Depois de cada horário eu te pergunto se a cliente veio. Mande *hoje* ou *amanhã* a qualquer hora para ver a agenda._`
    : `☀️ Bom dia! Hoje (${dataBonita(hoje)}) ainda não há atendimentos marcados.`;
  const ontem = new Date(agora); ontem.setDate(ontem.getDate() - 1);
  const cx = db.prepare("SELECT COALESCE(SUM(CASE WHEN tipo='entrada' THEN valor ELSE -valor END),0) s, COUNT(*) n FROM caixa WHERE data=?").get(dataStr(ontem));
  const extra = cx.n ? `\n\n💰 Caixa de ontem: *${cx.s.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}*` : '';
  await enviar(jidDona(cfg), texto + extra);
}

// Cópia de segurança da agenda uma vez por dia (guarda as últimas 14)
async function copiaDeSeguranca() {
  const hoje = dataStr(new Date());
  if (lerValor('ultima_copia') === hoje) return;
  const pasta = path.join(pastaDados, 'copias-de-seguranca');
  fs.mkdirSync(pasta, { recursive: true });
  await db.backup(path.join(pasta, `agenda-${hoje}.db`));
  gravarValor('ultima_copia', hoje);
  const arquivos = fs.readdirSync(pasta).filter((f) => f.startsWith('agenda-')).sort();
  while (arquivos.length > 14) fs.rmSync(path.join(pasta, arquivos.shift()));
}

export function iniciarTarefas() {
  setTimeout(() => copiaDeSeguranca().catch((e) => console.error('Erro na cópia de segurança:', e)), 10000);
  setInterval(() => copiaDeSeguranca().catch((e) => console.error('Erro na cópia de segurança:', e)), 60 * 60 * 1000);
  setInterval(async () => {
    if (!estado.conectado) return;
    try { await lembretes(); await avisarAtrasos(); await perguntarPresenca(); await resumoDiario(); } catch (e) { console.error('Erro nas tarefas:', e); }
  }, 60 * 1000);
}
