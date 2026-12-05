// Fichas dos pacientes: dados, prescrições, recomendações e anotações. Angelu's Sistemas
import { db } from './db.js';
import { dataStr } from './agenda.js';

db.exec(`CREATE TABLE IF NOT EXISTS pacientes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nome TEXT NOT NULL,
  telefone TEXT,
  nascimento TEXT,
  endereco TEXT,
  alergias TEXT,
  observacoes TEXT,
  criado_em INTEGER,
  atualizado_em INTEGER
);
CREATE TABLE IF NOT EXISTS registros (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  paciente_id INTEGER NOT NULL,
  data TEXT NOT NULL,
  tipo TEXT NOT NULL,
  texto TEXT NOT NULL,
  criado_em INTEGER
);`);

export const TIPOS = {
  prescricao: 'Prescrição',
  recomendacao: 'Recomendação',
  procedimento: 'Procedimento realizado',
  anotacao: 'Anotação / evolução',
};

const digitos = (t) => String(t || '').replace(/\D/g, '');
const semAcento = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

/** Busca por nome (sem ligar para acento) ou pelos números do telefone. */
export function buscarPacientes(termo = '') {
  const todos = db.prepare(`SELECT p.*, (SELECT COUNT(*) FROM registros r WHERE r.paciente_id=p.id) AS qtd,
    (SELECT MAX(data) FROM registros r WHERE r.paciente_id=p.id) AS ultimo FROM pacientes p ORDER BY nome`).all();
  const t = semAcento(termo); const d = digitos(termo);
  if (!t) return todos;
  return todos.filter((p) => semAcento(p.nome).includes(t) || (d.length >= 3 && digitos(p.telefone).includes(d)));
}

export function salvarPaciente(dados) {
  const nome = String(dados.nome || '').trim();
  if (!nome) throw new Error('Informe o nome do paciente.');
  const campos = [nome, String(dados.telefone || '').trim(), dados.nascimento || '', String(dados.endereco || '').trim(),
    String(dados.alergias || '').trim(), String(dados.observacoes || '').trim(), Date.now()];
  if (dados.id) {
    db.prepare('UPDATE pacientes SET nome=?, telefone=?, nascimento=?, endereco=?, alergias=?, observacoes=?, atualizado_em=? WHERE id=?').run(...campos, Number(dados.id));
    return Number(dados.id);
  }
  return db.prepare('INSERT INTO pacientes(nome,telefone,nascimento,endereco,alergias,observacoes,atualizado_em,criado_em) VALUES(?,?,?,?,?,?,?,?)').run(...campos, Date.now()).lastInsertRowid;
}

/** Acha a ficha pelo telefone (ou nome igual); se não existir, cria. Usado pelo botão "Ficha" da agenda. */
export function fichaDoCliente(nome, telefone) {
  const d = digitos(telefone);
  const lista = db.prepare('SELECT id, nome, telefone FROM pacientes').all();
  const achou = (d.length >= 8 && lista.find((p) => digitos(p.telefone).endsWith(d.slice(-8))))
    || lista.find((p) => semAcento(p.nome) === semAcento(nome));
  return achou ? achou.id : salvarPaciente({ nome, telefone });
}

export function abrirFicha(id) {
  const p = db.prepare('SELECT * FROM pacientes WHERE id=?').get(Number(id));
  if (!p) throw new Error('Ficha não encontrada.');
  const registros = db.prepare('SELECT * FROM registros WHERE paciente_id=? ORDER BY data DESC, id DESC').all(p.id);
  // atendimentos da agenda com o mesmo telefone (ou o mesmo nome)
  const d = digitos(p.telefone);
  const ags = db.prepare("SELECT id,data,inicio,procedimento,medida,status,preco,valor_pago,cliente_nome,cliente_tel FROM agendamentos ORDER BY data DESC, inicio DESC").all()
    .filter((a) => (d.length >= 8 && digitos(a.cliente_tel).endsWith(d.slice(-8))) || semAcento(a.cliente_nome) === semAcento(p.nome));
  return { ...p, registros, atendimentos: ags };
}

export function adicionarRegistro(pacienteId, { data, tipo, texto }) {
  if (!db.prepare('SELECT id FROM pacientes WHERE id=?').get(Number(pacienteId))) throw new Error('Ficha não encontrada.');
  if (!TIPOS[tipo]) throw new Error('Tipo inválido.');
  const txt = String(texto || '').trim();
  if (!txt) throw new Error('Escreva o que foi prescrito ou anotado.');
  const dia = /^\d{4}-\d{2}-\d{2}$/.test(data || '') ? data : dataStr(new Date());
  db.prepare('INSERT INTO registros(paciente_id,data,tipo,texto,criado_em) VALUES(?,?,?,?,?)').run(Number(pacienteId), dia, tipo, txt, Date.now());
  db.prepare('UPDATE pacientes SET atualizado_em=? WHERE id=?').run(Date.now(), Number(pacienteId));
}

export function apagarRegistro(id) { db.prepare('DELETE FROM registros WHERE id=?').run(Number(id)); }

export function apagarPaciente(id) {
  db.prepare('DELETE FROM registros WHERE paciente_id=?').run(Number(id));
  db.prepare('DELETE FROM pacientes WHERE id=?').run(Number(id));
}
