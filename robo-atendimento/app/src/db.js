// Banco de dados local (arquivo dados/biomed.db) — Angelu's Sistemas
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// No programa .exe a pasta de dados vem do Windows (AppData); no servidor fica em ./dados
export const pastaDados = process.env.PASTA_DADOS || path.join(raiz, 'dados');
fs.mkdirSync(pastaDados, { recursive: true });

const { Banco } = await import('./banco.js');
export const db = new Banco(path.join(pastaDados, 'biomed.db'));

db.exec(`
CREATE TABLE IF NOT EXISTS agendamentos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  data TEXT NOT NULL,            -- AAAA-MM-DD
  inicio INTEGER NOT NULL,       -- minutos desde 00:00
  fim INTEGER NOT NULL,
  procedimento TEXT NOT NULL,
  preco REAL DEFAULT 0,
  cliente_nome TEXT,
  cliente_jid TEXT,
  cliente_tel TEXT,
  status TEXT NOT NULL DEFAULT 'marcado', -- marcado | confirmado | cancelado | concluido | faltou
  origem TEXT DEFAULT 'whatsapp',
  lembrete_enviado INTEGER DEFAULT 0,
  obs TEXT,
  criado_em TEXT DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_ag_data ON agendamentos(data);
CREATE TABLE IF NOT EXISTS bloqueios (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  data TEXT NOT NULL, inicio INTEGER NOT NULL, fim INTEGER NOT NULL, motivo TEXT
);
CREATE TABLE IF NOT EXISTS contatos (
  jid TEXT PRIMARY KEY, nome TEXT, tel TEXT,
  estado TEXT, atualizado_em INTEGER, pausado_ate INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS config (chave TEXT PRIMARY KEY, valor TEXT);
CREATE TABLE IF NOT EXISTS sessoes (token TEXT PRIMARY KEY, criado_em INTEGER);
CREATE TABLE IF NOT EXISTS eventos (
  id INTEGER PRIMARY KEY AUTOINCREMENT, tipo TEXT, texto TEXT, criado_em INTEGER
);
`);

// Colunas novas (atualização da versão 1.2)
const colunas = db.prepare('PRAGMA table_info(agendamentos)').all().map((c) => c.name);
if (!colunas.includes('lembretes_enviados')) db.exec("ALTER TABLE agendamentos ADD COLUMN lembretes_enviados TEXT DEFAULT '[]'");
if (!colunas.includes('presenca_perguntada')) db.exec('ALTER TABLE agendamentos ADD COLUMN presenca_perguntada INTEGER DEFAULT 0');
// Caixa (versão 1.7)
if (!colunas.includes('medida')) db.exec('ALTER TABLE agendamentos ADD COLUMN medida TEXT');
if (!colunas.includes('pago')) db.exec('ALTER TABLE agendamentos ADD COLUMN pago INTEGER DEFAULT 0');
if (!colunas.includes('valor_pago')) db.exec('ALTER TABLE agendamentos ADD COLUMN valor_pago REAL');
if (!colunas.includes('atraso_avisado')) db.exec('ALTER TABLE agendamentos ADD COLUMN atraso_avisado INTEGER DEFAULT 0');
if (!colunas.includes('forma_pagamento')) db.exec('ALTER TABLE agendamentos ADD COLUMN forma_pagamento TEXT');
db.exec(`CREATE TABLE IF NOT EXISTS caixa (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  data TEXT NOT NULL,             -- AAAA-MM-DD
  hora TEXT,                      -- HH:MM
  tipo TEXT NOT NULL,             -- entrada | saida
  descricao TEXT,
  valor REAL NOT NULL,
  forma TEXT,                     -- pix | dinheiro | debito | credito
  agendamento_id INTEGER,
  criado_em INTEGER
)`);
// Produtos à venda (versão 2.0)
db.exec(`CREATE TABLE IF NOT EXISTS produtos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nome TEXT NOT NULL,
  preco REAL NOT NULL DEFAULT 0,
  estoque REAL,                  -- vazio = não controla estoque
  ativo INTEGER DEFAULT 1
)`);
const colCaixa = db.prepare('PRAGMA table_info(caixa)').all().map((c) => c.name);
if (!colCaixa.includes('produto_id')) db.exec('ALTER TABLE caixa ADD COLUMN produto_id INTEGER');
if (!colCaixa.includes('qtd')) db.exec('ALTER TABLE caixa ADD COLUMN qtd REAL');

// ---------- configuração ----------
const padrao = JSON.parse(fs.readFileSync(path.join(raiz, 'config.padrao.json'), 'utf8'));

// ---------- carga única dos dados reais da Dra. Marilene (dez/2026) ----------
{
  const feito = db.prepare("SELECT valor FROM config WHERE chave='dados_marilene_v1'").get();
  if (!feito) {
    const linha = db.prepare("SELECT valor FROM config WHERE chave='geral'").get();
    const salva = linha ? JSON.parse(linha.valor) : {};
    for (const k of ['empresa', 'endereco', 'horarios', 'procedimentos']) salva[k] = padrao[k];
    if (!salva.ia_informacoes) salva.ia_informacoes = padrao.ia_informacoes;
    db.prepare("INSERT INTO config(chave,valor) VALUES('geral',?) ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor").run(JSON.stringify(salva));
    db.prepare("INSERT INTO config(chave,valor) VALUES('dados_marilene_v1','true') ON CONFLICT(chave) DO NOTHING").run();
  }
}

// ---------- 2.1.5: solta as conversas que ficaram pausadas por engano (eco da mensagem do robô) ----------
if (!db.prepare("SELECT valor FROM config WHERE chave='solta_pausas_v1'").get()) {
  db.prepare('UPDATE contatos SET pausado_ate=0 WHERE pausado_ate > 0').run();
  db.prepare("INSERT INTO config(chave,valor) VALUES('solta_pausas_v1','true') ON CONFLICT(chave) DO NOTHING").run();
}

// ---------- 2.1.6: procedimentos personalizados começam marcados como "valor após avaliação" ----------
if (!db.prepare("SELECT valor FROM config WHERE chave='sob_avaliacao_v1'").get()) {
  const l = db.prepare("SELECT valor FROM config WHERE chave='geral'").get();
  if (l) {
    const g = JSON.parse(l.valor);
    if (Array.isArray(g.procedimentos)) for (const p of g.procedimentos) if (/terapia regenerativa capilar|bioestimula/i.test(p.nome) && p.sob_avaliacao === undefined) p.sob_avaliacao = true;
    db.prepare("UPDATE config SET valor=? WHERE chave='geral'").run(JSON.stringify(g));
  }
  db.prepare("INSERT INTO config(chave,valor) VALUES('sob_avaliacao_v1','true') ON CONFLICT(chave) DO NOTHING").run();
}

// ---------- 2.1.8: pausa de quando a dona responde na mão passa para 3 horas ----------
if (!db.prepare("SELECT valor FROM config WHERE chave='pausa3h_v1'").get()) {
  const l = db.prepare("SELECT valor FROM config WHERE chave='geral'").get();
  if (l) { const g = JSON.parse(l.valor); if (g.pausa_atendente_horas === undefined || Number(g.pausa_atendente_horas) === 4) { g.pausa_atendente_horas = 3; db.prepare("UPDATE config SET valor=? WHERE chave='geral'").run(JSON.stringify(g)); } }
  db.prepare("INSERT INTO config(chave,valor) VALUES('pausa3h_v1','true') ON CONFLICT(chave) DO NOTHING").run();
}

// ---------- 2.1.8: zera os TESTES para começar a usar de verdade (uma vez só, e só até 06/12/2026) ----------
// Apaga agendamentos, caixa, conversas e avisos. NÃO mexe em produtos, procedimentos, horários, senha nem WhatsApp.
if (!db.prepare("SELECT valor FROM config WHERE chave='zerar_testes_v1'").get()) {
  if (new Date() < new Date(2026, 11, 7)) {
    try {
      const pasta = path.join(pastaDados, 'copias-de-seguranca'); fs.mkdirSync(pasta, { recursive: true });
      fs.writeFileSync(path.join(pasta, 'antes-de-zerar-testes.db'), Buffer.from(db.db.export()));
    } catch (e) { console.log('Cópia antes de zerar:', e.message); }
    // devolve ao estoque o que saiu nas vendas de teste
    for (const r of db.prepare('SELECT produto_id, SUM(qtd) q FROM caixa WHERE produto_id IS NOT NULL AND qtd IS NOT NULL GROUP BY produto_id').all()) {
      db.prepare('UPDATE produtos SET estoque = estoque + ? WHERE id=?').run(r.q, r.produto_id);
    }
    db.exec('DELETE FROM caixa; DELETE FROM agendamentos; DELETE FROM contatos; DELETE FROM eventos;');
    console.log('Testes zerados: agendamentos, caixa, conversas e avisos apagados (produtos mantidos).');
  }
  db.prepare("INSERT INTO config(chave,valor) VALUES('zerar_testes_v1','true') ON CONFLICT(chave) DO NOTHING").run();
}

export function lerConfig() {
  const linha = db.prepare("SELECT valor FROM config WHERE chave='geral'").get();
  const salva = linha ? JSON.parse(linha.valor) : {};
  return { ...padrao, ...salva };
}
export function salvarConfig(nova) {
  const atual = lerConfig();
  const final = { ...atual, ...nova };
  db.prepare("INSERT INTO config(chave,valor) VALUES('geral',?) ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor")
    .run(JSON.stringify(final));
  return final;
}
export function lerValor(chave, padraoValor = null) {
  const l = db.prepare('SELECT valor FROM config WHERE chave=?').get(chave);
  return l ? JSON.parse(l.valor) : padraoValor;
}
export function gravarValor(chave, valor) {
  db.prepare('INSERT INTO config(chave,valor) VALUES(?,?) ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor')
    .run(chave, JSON.stringify(valor));
}

// ---------- contatos / estado da conversa ----------
export function contato(jid) {
  return db.prepare('SELECT * FROM contatos WHERE jid=?').get(jid) || null;
}
export function salvarContato(jid, dados) {
  const c = contato(jid) || { jid, nome: null, tel: null, estado: null, pausado_ate: 0 };
  const n = { ...c, ...dados, atualizado_em: Date.now() };
  db.prepare(`INSERT INTO contatos(jid,nome,tel,estado,atualizado_em,pausado_ate) VALUES(@jid,@nome,@tel,@estado,@atualizado_em,@pausado_ate)
    ON CONFLICT(jid) DO UPDATE SET nome=@nome, tel=@tel, estado=@estado, atualizado_em=@atualizado_em, pausado_ate=@pausado_ate`).run(n);
  return n;
}

// ---------- eventos para o painel ----------
export function registrarEvento(tipo, texto) {
  db.prepare('INSERT INTO eventos(tipo,texto,criado_em) VALUES(?,?,?)').run(tipo, texto, Date.now());
}
