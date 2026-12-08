// Painel da clínica (abre no notebook e no celular pelo navegador)
import express from 'express';
import { createRequire } from 'node:module';
import crypto from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { estadoLicenca, ativarLicenca } from './licenca.js';
import { db, pastaDados, lerConfig, salvarConfig, lerValor, gravarValor, registrarEvento } from './db.js';
import { horariosLivres, horariosPainel, criarAgendamento, editarAgendamento, mudarStatus, paraHora, paraMin, dataBonita, textoAgendamento, momento, gradeDoDia, alternarJanela } from './agenda.js';
import { estado, enviar, desconectarWhatsApp, codigoPorTelefone } from './whatsapp.js';
import { processar } from './atendimento.js';
import { receberAgendamento, lancar, estornar, resumoCaixa, listarProdutos, salvarProduto, venderProdutos } from './caixa.js';
import { estadoAtualizacao, verificarAtualizacao, versaoDoApp } from './atualizador.js';
import { abrirRemoto } from './remoto.js';
import { testarIA } from './ia.js';
import { MENSAGENS_PADRAO } from './textos.js';
import { TIPOS, buscarPacientes, salvarPaciente, abrirFicha, adicionarRegistro, apagarRegistro, apagarPaciente, fichaDoCliente } from './fichas.js';

export const SUPORTE = { empresa: "Angelu's Sistemas", whatsapp: '(63) 99120-3732', wa: '5563991203732' };
const raizApp = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ehLocal = (req) => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress);

const publico = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');

const hashSenha = (senha, sal = crypto.randomBytes(16).toString('hex')) =>
  `${sal}:${crypto.scryptSync(String(senha), sal, 64).toString('hex')}`;
const conferirSenha = (senha, salvo) => {
  if (!salvo) return false;
  const [sal, h] = salvo.split(':');
  const novo = crypto.scryptSync(String(senha), sal, 64).toString('hex');
  return crypto.timingSafeEqual(Buffer.from(h, 'hex'), Buffer.from(novo, 'hex'));
};

const tentativas = new Map();

// Carrega já no começo as peças que o Express só usa na primeira mensagem do painel.
// Assim, se o Windows mexer na pasta temporária depois, o painel continua funcionando.
try {
  const exigir = createRequire(import.meta.url);
  exigir('raw-body'); exigir('iconv-lite').getCodec('utf-8');
} catch (e) { console.error('Aviso ao preparar o painel:', e.message); }

export function iniciarPainel({ servidor = '' } = {}) {
  const app = express();
  app.use(express.json());
  if (servidor) {
    // programa do notebook: abre o painel do servidor (o /api/inicio continua aqui para o programa saber que ligou)
    app.use((req, res, next) => {
      if (req.path === '/api/inicio') return next();
      if (req.path.startsWith('/api/')) return res.status(410).json({ erro: `O robô agora roda no servidor: ${servidor}` });
      res.redirect(302, servidor + (req.originalUrl || '/'));
    });
  }
  app.use(express.static(publico));

  // ---------- acesso ----------
  app.get('/api/inicio', (req, res) => res.json({ robo: 'angelo-sistema', temSenha: !!lerValor('senha_painel'), empresa: lerConfig().empresa }));

  app.post('/api/senha/criar', (req, res) => {
    if (lerValor('senha_painel')) return res.status(400).json({ erro: 'A senha já foi criada.' });
    const { senha } = req.body || {};
    if (!senha || String(senha).length < 4) return res.status(400).json({ erro: 'A senha precisa ter pelo menos 4 caracteres.' });
    gravarValor('senha_painel', hashSenha(senha));
    res.json({ token: novaSessao() });
  });

  app.post('/api/login', (req, res) => {
    const ip = req.ip; const t = tentativas.get(ip) || { n: 0, ate: 0 };
    if (t.ate > Date.now()) return res.status(429).json({ erro: 'Muitas tentativas. Aguarde alguns minutos.' });
    if (!conferirSenha(req.body?.senha || '', lerValor('senha_painel'))) {
      t.n += 1; if (t.n >= 5) { t.ate = Date.now() + 5 * 60000; t.n = 0; } tentativas.set(ip, t);
      return res.status(401).json({ erro: 'Senha incorreta.' });
    }
    tentativas.delete(ip);
    res.json({ token: novaSessao() });
  });

  function novaSessao() {
    const token = crypto.randomBytes(24).toString('hex');
    db.prepare('INSERT INTO sessoes(token,criado_em) VALUES(?,?)').run(token, Date.now());
    return token;
  }

  app.use('/api', (req, res, next) => {
    const token = (req.headers.authorization || '').replace('Bearer ', '');
    if (token && db.prepare('SELECT 1 FROM sessoes WHERE token=?').get(token)) return next();
    res.status(401).json({ erro: 'Faça login novamente.' });
  });

  // ---------- situação do robô ----------
  app.get('/api/status', (req, res) => res.json({
    conectado: estado.conectado, qr: estado.qr, numero: estado.numero, robo_ligado: lerValor('robo_ligado', true) !== false,
  }));
  // ---------- licença ----------
  app.get('/api/licenca', (req, res) => res.json(estadoLicenca()));
  app.post('/api/licenca', (req, res) => { const r = ativarLicenca(req.body?.chave); res.status(r.ok ? 200 : 400).json(r.ok ? r : { ...r, erro: r.erro }); });
  app.post('/api/robo', (req, res) => { gravarValor('robo_ligado', !!req.body?.ligado); res.json({ ok: true }); });
  app.post('/api/whatsapp/codigo', async (req, res) => {
    try { res.json({ codigo: await codigoPorTelefone(req.body?.numero) }); }
    catch (e) { res.status(400).json({ erro: e.message || 'Não consegui gerar o código. Tente de novo.' }); }
  });
  app.post('/api/whatsapp/desconectar', async (req, res) => { await desconectarWhatsApp(); res.json({ ok: true }); });

  // ---------- agenda ----------
  app.get('/api/agenda', (req, res) => {
    const { de, ate } = req.query;
    const lista = db.prepare('SELECT * FROM agendamentos WHERE data BETWEEN ? AND ? ORDER BY data,inicio').all(de, ate || de);
    res.json(lista.map((a) => ({ ...a, hora: paraHora(a.inicio), hora_fim: paraHora(a.fim) })));
  });

  app.get('/api/horarios', (req, res) => {
    const cfg = lerConfig();
    const proc = cfg.procedimentos.find((p) => p.nome === req.query.procedimento);
    if (!proc) return res.json([]);
    const ignorarId = Number(req.query.ignorar) || null;
    const livres = (req.query.painel ? horariosPainel : horariosLivres)(req.query.data, proc.duracao, { cfg, ignorarId });
    // editando: o horário que já era dele aparece sempre, mesmo que esteja fora da grade
    if (ignorarId) {
      const a = db.prepare('SELECT data,inicio FROM agendamentos WHERE id=?').get(ignorarId);
      if (a && a.data === req.query.data && !livres.includes(a.inicio)) { livres.push(a.inicio); livres.sort((x, y) => x - y); }
    }
    res.json(livres.map(paraHora));
  });

  app.post('/api/agendamentos', async (req, res) => {
    const { nome, tel, procedimento, medida, data, hora, obs, avisar } = req.body || {};
    if (!nome || !procedimento || !data || !hora) return res.status(400).json({ erro: 'Preencha nome, procedimento, data e horário.' });
    let telefone = String(tel || '').replace(/\D/g, '');
    if (telefone && telefone.length <= 11) telefone = `55${telefone}`;
    const jid = telefone ? `${telefone}@s.whatsapp.net` : null;
    try {
      const ag = criarAgendamento({ data, inicio: paraMin(hora), procedimento, medida: medida || null, cliente_nome: nome, cliente_jid: jid, cliente_tel: telefone || null, origem: 'painel', obs });
      if (avisar && jid) await enviar(jid, `Olá, ${nome.split(' ')[0]}! 😊 Seu horário com *${lerConfig().empresa}* foi marcado:\n\n${textoAgendamento(ag)}\n📍 ${lerConfig().endereco}`);
      res.json(ag);
    } catch (e) { res.status(400).json({ erro: e.message }); }
  });

  app.put('/api/agendamentos/:id', async (req, res) => {
    const { nome, tel, procedimento, medida, data, hora, obs, avisar } = req.body || {};
    if (!nome || !procedimento || !data || !hora) return res.status(400).json({ erro: 'Preencha nome, procedimento, data e horário.' });
    let telefone = String(tel || '').replace(/\D/g, '');
    if (telefone && telefone.length <= 11) telefone = `55${telefone}`;
    const jid = telefone ? `${telefone}@s.whatsapp.net` : null;
    try {
      const { ag, mudouHora } = editarAgendamento(Number(req.params.id), { data, inicio: paraMin(hora), procedimento, medida: medida || null, cliente_nome: nome, cliente_jid: jid, cliente_tel: telefone || null, obs: obs || null });
      if (avisar && jid && momento(ag.data, ag.inicio) > new Date()) {
        await enviar(jid, `Olá, ${nome.split(' ')[0]}! 😊 ${mudouHora ? 'Seu horário foi *alterado*' : 'Atualizamos o seu agendamento'} com *${lerConfig().empresa}*:\n\n${textoAgendamento(ag)}\n📍 ${lerConfig().endereco}`);
      }
      res.json(ag);
    } catch (e) { res.status(400).json({ erro: e.message }); }
  });

  app.post('/api/agendamentos/:id/status', async (req, res) => {
    const { status, avisar } = req.body || {};
    if (!['marcado', 'confirmado', 'cancelado', 'concluido', 'faltou'].includes(status)) return res.status(400).json({ erro: 'Situação inválida.' });
    const ag = mudarStatus(Number(req.params.id), status);
    if (!ag) return res.status(404).json({ erro: 'Agendamento não encontrado.' });
    if (status === 'cancelado') {
      registrarEvento('cancelado', `Cancelado pela clínica: ${ag.cliente_nome} — ${ag.procedimento} em ${dataBonita(ag.data)} às ${paraHora(ag.inicio)}`);
      if (avisar && ag.cliente_jid && momento(ag.data, ag.inicio) > new Date()) {
        await enviar(ag.cliente_jid, `Olá, ${(ag.cliente_nome || '').split(' ')[0]}! Precisamos cancelar o seu horário:\n\n${textoAgendamento(ag)}\n\nPedimos desculpas. 🙏 Para marcar outro dia, é só responder *1*.`);
      }
    }
    res.json(ag);
  });

  // ---------- atualização e suporte ----------
  app.get('/api/atualizacao', (req, res) => res.json({ ...estadoAtualizacao, versao: estadoAtualizacao.versao || versaoDoApp(raizApp), suporte: SUPORTE, local: ehLocal(req) }));
  app.post('/api/atualizacao/verificar', async (req, res) => res.json({ ...(await verificarAtualizacao(true)), suporte: SUPORTE }));
  app.post('/api/remoto/abrir', async (req, res) => {
    if (!ehLocal(req)) return res.status(403).json({ erro: 'O acesso remoto só abre no computador onde o robô está instalado.' });
    try { res.json(await abrirRemoto()); } catch (e) { res.status(409).json({ erro: e.message }); }
  });

  // ---------- caixa ----------
  app.post('/api/agendamentos/:id/receber', (req, res) => {
    try { res.json(receberAgendamento(Number(req.params.id), req.body || {})); }
    catch (e) { res.status(400).json({ erro: e.message }); }
  });
  app.get('/api/produtos', (req, res) => res.json(listarProdutos(req.query.todos === '1')));
  app.post('/api/produtos', (req, res) => {
    try { salvarProduto(req.body || {}); res.json(listarProdutos(true)); } catch (e) { res.status(400).json({ erro: e.message }); }
  });
  app.post('/api/caixa/venda', (req, res) => {
    try { res.json(venderProdutos(req.body || {})); } catch (e) { res.status(400).json({ erro: e.message }); }
  });
  app.get('/api/caixa', (req, res) => res.json(resumoCaixa(req.query.de, req.query.ate || req.query.de)));
  app.post('/api/caixa', (req, res) => {
    try { lancar(req.body || {}); res.json({ ok: true }); } catch (e) { res.status(400).json({ erro: e.message }); }
  });
  app.delete('/api/caixa/:id', (req, res) => {
    try { estornar(Number(req.params.id)); res.json({ ok: true }); } catch (e) { res.status(400).json({ erro: e.message }); }
  });

  // ---------- levar os dados para outro computador / servidor ----------
  app.get('/api/dados/exportar', (req, res) => {
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Disposition', 'attachment; filename="dados-robo.db"');
    res.send(Buffer.from(db.db.export()));
  });
  app.post('/api/dados/importar', express.raw({ type: 'application/octet-stream', limit: '200mb' }), (req, res) => {
    const buf = req.body;
    if (!Buffer.isBuffer(buf) || buf.length < 100 || buf.subarray(0, 15).toString() !== 'SQLite format 3') return res.status(400).json({ erro: 'Esse arquivo não é uma cópia dos dados do robô.' });
    try {
      const pasta = path.join(pastaDados, 'copias-de-seguranca'); fs.mkdirSync(pasta, { recursive: true });
      fs.writeFileSync(path.join(pasta, `antes-de-importar-${Date.now()}.db`), Buffer.from(db.db.export()));
      db.substituir(buf);
      registrarEvento('sistema', 'Dados importados de outro computador');
      res.json({ ok: true });
    } catch (e) { res.status(400).json({ erro: `Não consegui importar: ${e.message}` }); }
  });

  // ---------- fichas dos pacientes ----------
  const tenta = (fn) => (req, res) => { try { res.json(fn(req) ?? { ok: true }); } catch (e) { res.status(400).json({ erro: e.message }); } };
  app.get('/api/pacientes', tenta((req) => ({ tipos: TIPOS, lista: buscarPacientes(req.query.q || '') })));
  app.post('/api/pacientes', tenta((req) => ({ id: salvarPaciente(req.body || {}) })));
  app.post('/api/pacientes/do-cliente', tenta((req) => ({ id: fichaDoCliente(req.body?.nome || 'Cliente', req.body?.telefone || '') })));
  app.get('/api/pacientes/:id', tenta((req) => ({ tipos: TIPOS, ...abrirFicha(req.params.id) })));
  app.delete('/api/pacientes/:id', tenta((req) => apagarPaciente(req.params.id)));
  app.post('/api/pacientes/:id/registros', tenta((req) => adicionarRegistro(req.params.id, req.body || {})));
  app.delete('/api/registros/:id', tenta((req) => apagarRegistro(req.params.id)));

  // ---------- grade de um dia específico ----------
  app.get('/api/dia/:data', (req, res) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(req.params.data)) return res.status(400).json({ erro: 'Data inválida.' });
    res.json(gradeDoDia(req.params.data));
  });
  app.post('/api/dia/:data/janela', (req, res) => {
    try { res.json(alternarJanela(req.params.data, Number(req.body?.t))); } catch (e) { res.status(400).json({ erro: e.message }); }
  });

  // ---------- bloqueios (almoço, folga, feriado) ----------
  app.get('/api/bloqueios', (req, res) => {
    const lista = db.prepare("SELECT * FROM bloqueios WHERE data >= date('now','localtime','-1 day') ORDER BY data,inicio").all();
    res.json(lista.map((b) => ({ ...b, hora: paraHora(b.inicio), hora_fim: paraHora(b.fim) })));
  });
  app.post('/api/bloqueios', (req, res) => {
    const { data, inicio, fim, motivo } = req.body || {};
    if (!data) return res.status(400).json({ erro: 'Informe a data.' });
    const i = inicio ? paraMin(inicio) : 0; const f = fim ? paraMin(fim) : 24 * 60;
    if (f <= i) return res.status(400).json({ erro: 'O horário final precisa ser depois do inicial.' });
    db.prepare('INSERT INTO bloqueios(data,inicio,fim,motivo) VALUES(?,?,?,?)').run(data, i, f, motivo || '');
    res.json({ ok: true });
  });
  app.delete('/api/bloqueios/:id', (req, res) => { db.prepare('DELETE FROM bloqueios WHERE id=?').run(Number(req.params.id)); res.json({ ok: true }); });

  // ---------- ajustes ----------
  app.get('/api/config', (req, res) => {
    const { ia_chave: chave, ...resto } = lerConfig();
    res.json({ ...resto, ia_tem_chave: !!chave, mensagens_padrao: MENSAGENS_PADRAO });
  });
  app.post('/api/ia/testar', async (req, res) => {
    try { res.json({ resposta: await testarIA(lerConfig()) }); } catch (e) { res.status(400).json({ erro: e.message }); }
  });
  app.put('/api/config', (req, res) => {
    const permitidos = ['empresa', 'endereco', 'telefone_dona', 'intervalo_minutos', 'profissionais', 'antecedencia_minima_minutos',
      'dias_a_frente', 'lembretes_horas', 'perguntar_presenca', 'avisar_cliente_falta', 'resumo_diario_hora', 'pausa_atendente_horas', 'pausa_outros_horas', 'tolerancia_minutos', 'aviso_atraso_minutos', 'horarios', 'procedimentos', 'mensagens', 'ia_ligada', 'ia_chave', 'ia_informacoes'];
    const novo = {};
    for (const k of permitidos) if (k in (req.body || {})) novo[k] = req.body[k];
    if ('ia_chave' in novo && !String(novo.ia_chave || '').trim()) delete novo.ia_chave; // em branco = mantém a chave salva
    const { ia_chave: chave, ...resto } = salvarConfig(novo);
    res.json({ ...resto, ia_tem_chave: !!chave, mensagens_padrao: MENSAGENS_PADRAO });
  });
  app.post('/api/senha/trocar', (req, res) => {
    const { atual, nova } = req.body || {};
    if (!conferirSenha(atual || '', lerValor('senha_painel'))) return res.status(400).json({ erro: 'Senha atual incorreta.' });
    if (!nova || String(nova).length < 4) return res.status(400).json({ erro: 'A nova senha precisa ter pelo menos 4 caracteres.' });
    gravarValor('senha_painel', hashSenha(nova));
    res.json({ ok: true });
  });

  // ---------- testar conversa (simulador, não usa o WhatsApp) ----------
  const JID_TESTE = 'cliente-teste@simulacao';
  app.post('/api/simular', async (req, res) => {
    const texto = String(req.body?.texto || '').slice(0, 500);
    const respostas = await processar({ jid: JID_TESTE, texto, nomeWhats: 'Cliente Teste', tel: null });
    res.json(respostas.map((r) => ({ para: r.jid === JID_TESTE ? 'cliente' : 'dona', texto: r.texto })));
  });
  app.post('/api/simular/reiniciar', (req, res) => {
    db.prepare('DELETE FROM contatos WHERE jid=?').run(JID_TESTE);
    const r = db.prepare("DELETE FROM agendamentos WHERE origem='teste' OR cliente_jid=?").run(JID_TESTE);
    res.json({ apagados: r.changes });
  });

  // ---------- avisos para o painel ----------
  app.get('/api/avisos', (req, res) => {
    const desde = Date.now() - 3 * 86400000;
    res.json(db.prepare("SELECT * FROM eventos WHERE criado_em>=? AND tipo<>'sistema' ORDER BY id DESC LIMIT 80").all(desde));
  });
  app.get('/api/eventos', (req, res) => {
    const desde = Number(req.query.desde || 0);
    if (!desde) { const u = db.prepare('SELECT MAX(id) m FROM eventos').get(); return res.json({ ultimo: u.m || 0, eventos: [] }); }
    const ev = db.prepare('SELECT * FROM eventos WHERE id>? ORDER BY id').all(desde);
    res.json({ ultimo: ev.length ? ev[ev.length - 1].id : desde, eventos: ev });
  });

  // Se a porta estiver ocupada por outro programa, tenta as próximas
  const inicial = Number(process.env.PORTA || lerConfig().porta || 3000);
  return new Promise((ok, erro) => {
    const tentar = (porta, restantes) => {
      const servidor = app.listen(porta, '0.0.0.0');
      servidor.once('listening', () => { console.log(`🖥️  Painel rodando em http://127.0.0.1:${porta}`); ok(porta); });
      servidor.once('error', (e) => {
        if (e.code === 'EADDRINUSE' && restantes > 0) { console.log(`Porta ${porta} ocupada, tentando ${porta + 1}...`); tentar(porta + 1, restantes - 1); }
        else erro(e);
      });
    };
    tentar(inicial, 30);
  });
}
