// Conexão com o WhatsApp (sem navegador, leve para servidor)
import makeWASocket, { useMultiFileAuthState, DisconnectReason, fetchLatestWaWebVersion, Browsers, isJidGroup } from '@whiskeysockets/baileys';
import pino from 'pino';
import QRCode from 'qrcode';
import fs from 'node:fs';
import path from 'node:path';
import { db, pastaDados, lerConfig, lerValor, salvarContato, registrarEvento } from './db.js';
import { processar, processarDona } from './atendimento.js';
import { licencaAtiva } from './licenca.js';

const pastaSessao = path.join(pastaDados, 'sessao-whatsapp');
const log = pino({ level: 'silent' });

export const estado = { conectado: false, qr: null, numero: null, codigo: null };
let sock = null;
export const fila = [];
const enviadasPeloRobo = new Set();
// Textos que o robô está mandando/mandou há pouco. Serve para reconhecer o "eco" da própria mensagem
// mesmo quando ele chega antes do WhatsApp devolver o código dela (antes isso pausava a conversa por engano).
const textosDoRobo = new Map(); // texto -> horário
const limparTexto = (t) => String(t || '').replace(/\s+/g, ' ').trim();
function marcarTextoDoRobo(texto) {
  const agora = Date.now();
  textosDoRobo.set(limparTexto(texto), agora);
  for (const [k, t] of textosDoRobo) if (agora - t > 10 * 60000) textosDoRobo.delete(k);
}
const foiORobo = (msg, texto) => enviadasPeloRobo.has(msg.key.id) || (texto && textosDoRobo.has(limparTexto(texto)));

const soDigitos = (j) => (j && j.endsWith('@s.whatsapp.net') ? j.split('@')[0].split(':')[0] : null);

// Número digitado no painel (ex.: 62 99999-9999) nem sempre é o "endereço" real no WhatsApp:
// em muitos DDDs a conta está registrada SEM o 9 da frente (556299999999). Mandar para o endereço
// errado não dá erro — a mensagem simplesmente nunca chega. Por isso conferimos com o WhatsApp antes.
const jidsConferidos = new Map(); // jid digitado -> jid real (ou null se não tem WhatsApp)
function variantesBR(num) {
  const v = [num];
  if (num.startsWith('55')) {
    const ddd = num.slice(2, 4), resto = num.slice(4);
    if (resto.length === 9 && resto[0] === '9') v.push(`55${ddd}${resto.slice(1)}`);
    if (resto.length === 8) v.push(`55${ddd}9${resto}`);
    if (resto.length === 10 && resto.startsWith('99')) v.push(`55${ddd}${resto.slice(1)}`, `55${ddd}${resto.slice(2)}`); // 9 digitado a mais
  }
  return [...new Set(v)];
}
export async function jidReal(jid) {
  if (!jid || !jid.endsWith('@s.whatsapp.net') || !sock) return jid;
  if (jidsConferidos.has(jid)) return jidsConferidos.get(jid);
  const num = jid.split('@')[0].split(':')[0];
  try {
    const r = await sock.onWhatsApp(...variantesBR(num));
    if (!Array.isArray(r)) return jid; // WhatsApp não respondeu: tenta do jeito que está
    const achou = (r || []).find((x) => x?.exists);
    const real = achou ? (achou.jid || `${achou.number || num}@s.whatsapp.net`) : null;
    jidsConferidos.set(jid, real);
    if (real && real !== jid) {
      try { db.prepare('UPDATE agendamentos SET cliente_jid=? WHERE cliente_jid=?').run(real, jid); } catch { /* segue */ }
    }
    return real;
  } catch (e) {
    console.error('Não consegui conferir o número', num, e.message);
    return jid; // sem resposta do WhatsApp: tenta do jeito que está
  }
}

/** Manda uma mensagem. Devolve true se saiu, false se não deu (ex.: número sem WhatsApp). */
export async function enviar(jid, texto) {
  if (!jid) return false;
  if (!estado.conectado || !sock) { fila.push({ jid, texto }); return true; }
  const destino = await jidReal(jid);
  if (!destino) {
    console.error('Número sem WhatsApp:', jid);
    registrarEvento('erro', `⚠️ Mensagem NÃO enviada: o número ${jid.split('@')[0]} não tem WhatsApp. Confira o telefone no agendamento.`);
    return false;
  }
  marcarTextoDoRobo(texto);
  try {
    const r = await sock.sendMessage(destino, { text: texto });
    if (r?.key?.id) { enviadasPeloRobo.add(r.key.id); if (enviadasPeloRobo.size > 2000) enviadasPeloRobo.clear(); }
    return true;
  } catch (e) {
    console.error('Erro ao enviar para', destino, e.message);
    return false;
  }
}

async function esperar(ms) { return new Promise((r) => setTimeout(r, ms)); }

export async function conectar() {
  fs.mkdirSync(pastaSessao, { recursive: true });
  const { state, saveCreds } = await useMultiFileAuthState(pastaSessao);
  let version;
  try { const r = await fetchLatestWaWebVersion(); if (r?.isLatest !== false && r?.version) version = r.version; } catch { /* usa a versão padrão */ }
  estado.codigo = null;

  sock = makeWASocket({
    auth: state, logger: log, version,
    browser: Browsers.windows('Chrome'),
    markOnlineOnConnect: false,
    syncFullHistory: false,
  });
  sock.ev.on('creds.update', saveCreds);

  sock.ev.on('connection.update', async ({ connection, lastDisconnect, qr }) => {
    if (qr) {
      estado.qr = await QRCode.toDataURL(qr);
      console.log('📱 QR Code novo: abra o painel e escaneie com o WhatsApp da clínica.');
    }
    if (connection === 'open') {
      estado.conectado = true; estado.qr = null;
      estado.numero = soDigitos(sock.user?.id) || sock.user?.id;
      console.log('✅ WhatsApp conectado:', estado.numero);
      registrarEvento('whatsapp', 'WhatsApp conectado');
      while (fila.length) { const m = fila.shift(); await enviar(m.jid, m.texto); await esperar(800); }
    }
    if (connection === 'close') {
      estado.conectado = false;
      estado.qr = null; // o código antigo expira: não mostrar mais
      const codigo = lastDisconnect?.error?.output?.statusCode;
      if (codigo === DisconnectReason.loggedOut) {
        console.log('⚠️ WhatsApp foi desconectado pelo celular. Apagando sessão para gerar novo QR Code.');
        registrarEvento('whatsapp', 'WhatsApp desconectado — escaneie o QR Code de novo no painel');
        fs.rmSync(pastaSessao, { recursive: true, force: true });
      }
      setTimeout(() => conectar().catch(console.error), 3000);
    }
  });

  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    if (type !== 'notify') return;
    for (const msg of messages) {
      try { await tratarMensagem(msg); } catch (e) { console.error('Erro na conversa:', e); }
    }
  });
}

async function tratarMensagem(msg) {
  const jid = msg.key.remoteJid;
  if (!jid || isJidGroup(jid) || jid === 'status@broadcast' || jid.endsWith('@newsletter') || jid.endsWith('@broadcast')) return;

  const cfg = lerConfig();
  const m = msg.message || {};
  const texto = m.conversation || m.extendedTextMessage?.text || m.buttonsResponseMessage?.selectedDisplayText
    || m.listResponseMessage?.title || m.imageMessage?.caption || m.videoMessage?.caption || '';
  const tel = soDigitos(jid) || soDigitos(msg.key.remoteJidAlt) || soDigitos(msg.key.senderPn) || null;
  const dona = String(cfg.telefone_dona).replace(/\D/g, '');
  const conversaComigoMesmo = jid === sock.user?.lid?.replace(/:\d+@/, '@') || (tel && tel === estado.numero);

  // Mensagens da dona (Marilene) — inclusive quando o número dos avisos é o mesmo do robô
  const daDona = (!msg.key.fromMe && tel && tel === dona) || (msg.key.fromMe && conversaComigoMesmo && dona === estado.numero);
  if (daDona) {
    if (foiORobo(msg, texto)) return;
    for (const r of processarDona(texto)) { await enviar(r.jid, r.texto); await esperar(500); }
    return;
  }

  // A atendente respondeu manualmente pelo celular → robô fica quieto nessa conversa
  if (msg.key.fromMe) {
    if (!foiORobo(msg, texto) && !conversaComigoMesmo) {
      salvarContato(jid, { estado: null, pausado_ate: Date.now() + (cfg.pausa_atendente_horas || 3) * 3600000 });
    }
    return;
  }
  if (tel && tel === dona) return;
  if (lerValor('robo_ligado', true) === false) return;
  if (!licencaAtiva()) return; // licença vencida: o robô fica quieto até ativar

  if (!texto) {
    // áudio, figurinha, foto sem legenda, reação...: o robô não responde nada
    // (a Dra. vê a mensagem normalmente no WhatsApp e responde se quiser)
    return;
  }

  try { await sock.readMessages([msg.key]); await sock.sendPresenceUpdate('composing', jid); } catch { /* ignora */ }
  await esperar(900);
  const respostas = await processar({ jid, texto, nomeWhats: msg.pushName, tel });
  for (const r of respostas) { await enviar(r.jid, r.texto); await esperar(500); }
}

/** Gera o código de 8 letras para conectar pelo número de telefone (sem QR Code). */
export async function codigoPorTelefone(numero) {
  let n = String(numero || '').replace(/\D/g, '');
  if (n.length <= 11) n = `55${n}`;
  if (!sock || estado.conectado) throw new Error('O WhatsApp já está conectado ou ainda está iniciando. Aguarde alguns segundos.');
  const codigo = await sock.requestPairingCode(n);
  estado.codigo = codigo.replace(/(.{4})(.{4})/, '$1-$2');
  return estado.codigo;
}

export async function desconectarWhatsApp() {
  try { await sock?.logout(); } catch { /* ignora */ }
  fs.rmSync(pastaSessao, { recursive: true, force: true });
}
