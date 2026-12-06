// Conexão com o WhatsApp (sem navegador, leve para servidor)
import makeWASocket, { useMultiFileAuthState, DisconnectReason, fetchLatestWaWebVersion, Browsers, isJidGroup } from '@whiskeysockets/baileys';
import pino from 'pino';
import QRCode from 'qrcode';
import fs from 'node:fs';
import path from 'node:path';
import { pastaDados, lerConfig, lerValor, salvarContato, registrarEvento } from './db.js';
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

export async function enviar(jid, texto) {
  if (!jid) return;
  if (!estado.conectado || !sock) { fila.push({ jid, texto }); return; }
  marcarTextoDoRobo(texto);
  try {
    const r = await sock.sendMessage(jid, { text: texto });
    if (r?.key?.id) { enviadasPeloRobo.add(r.key.id); if (enviadasPeloRobo.size > 2000) enviadasPeloRobo.clear(); }
  } catch (e) {
    console.error('Erro ao enviar para', jid, e.message);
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
    // áudio, figurinha, foto sem legenda...
    const respostas = await processar({ jid, texto: 'menu', nomeWhats: msg.pushName, tel });
    respostas.unshift({ jid, texto: 'Ainda não consigo ouvir áudios ou ver imagens. 🙏 Por favor, responda digitando.' });
    for (const r of respostas) { await enviar(r.jid, r.texto); await esperar(600); }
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
