// Caixa: recebimentos dos procedimentos, entradas avulsas e despesas — Angelu's Sistemas
import { db, registrarEvento } from './db.js';
import { dataStr, paraHora, dinheiro, dataBonita } from './agenda.js';

export const FORMAS = { pix: 'Pix', dinheiro: 'Dinheiro', debito: 'Cartão de débito', credito: 'Cartão de crédito' };

const agoraHora = () => { const d = new Date(); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };

// ---------------- produtos ----------------
export function listarProdutos(todos = false) {
  return db.prepare(`SELECT * FROM produtos ${todos ? '' : 'WHERE ativo=1'} ORDER BY nome`).all();
}
export function salvarProduto({ id, nome, preco, estoque, ativo = true }) {
  nome = String(nome || '').trim().slice(0, 80);
  if (!nome) throw new Error('Digite o nome do produto.');
  const p = Math.round(Number(String(preco ?? 0).replace(',', '.')) * 100) / 100;
  if (!(p >= 0)) throw new Error('Preço inválido.');
  const est = estoque === '' || estoque === null || estoque === undefined ? null : Number(String(estoque).replace(',', '.'));
  if (est !== null && Number.isNaN(est)) throw new Error('Estoque inválido.');
  if (id) db.prepare('UPDATE produtos SET nome=?, preco=?, estoque=?, ativo=? WHERE id=?').run(nome, p, est, ativo ? 1 : 0, id);
  else db.prepare('INSERT INTO produtos(nome,preco,estoque,ativo) VALUES(?,?,?,?)').run(nome, p, est, ativo ? 1 : 0);
}

/** Confere os produtos da venda e devolve as linhas prontas (com preço e nome). */
function prepararItens(itens = []) {
  const linhas = [];
  for (const it of itens || []) {
    const qtd = Number(it.qtd);
    if (!(qtd > 0)) continue;
    const p = db.prepare('SELECT * FROM produtos WHERE id=?').get(Number(it.produto_id));
    if (!p) throw new Error('Produto não encontrado.');
    const ja = linhas.filter((l) => l.p.id === p.id).reduce((s, l) => s + l.qtd, 0);
    if (p.estoque !== null && p.estoque !== undefined && ja + qtd > p.estoque) throw new Error(`Só tem ${p.estoque} de "${p.nome}" no estoque.`);
    const preco = it.preco !== undefined && it.preco !== null && it.preco !== '' ? Math.round(Number(it.preco) * 100) / 100 : p.preco;
    linhas.push({ p, qtd, valor: Math.round(preco * qtd * 100) / 100 });
  }
  return linhas;
}
function lancarItens(linhas, forma, quem, agendamentoId = null) {
  for (const l of linhas) {
    db.prepare('INSERT INTO caixa(data,hora,tipo,descricao,valor,forma,agendamento_id,criado_em,produto_id,qtd) VALUES(?,?,?,?,?,?,?,?,?,?)')
      .run(dataStr(new Date()), agoraHora(), 'entrada', `🛍️ ${l.p.nome}${l.qtd !== 1 ? ` (${l.qtd}x)` : ''}${quem ? ` — ${quem}` : ''}`, l.valor, forma, agendamentoId, Date.now(), l.p.id, l.qtd);
    if (l.p.estoque !== null && l.p.estoque !== undefined) db.prepare('UPDATE produtos SET estoque = estoque - ? WHERE id=?').run(l.qtd, l.p.id);
  }
}

/** Venda só de produtos (sem atendimento). */
export function venderProdutos({ itens, forma, cliente }) {
  if (!FORMAS[forma]) throw new Error('Escolha a forma de pagamento.');
  const linhas = prepararItens(itens);
  if (!linhas.length) throw new Error('Escolha pelo menos um produto.');
  lancarItens(linhas, forma, String(cliente || '').trim().slice(0, 60));
  const total = linhas.reduce((s, l) => s + l.valor, 0);
  registrarEvento('caixa', `Venda de produtos: ${dinheiro(total)} (${FORMAS[forma]})`);
  return { total };
}

/** Recebe o pagamento de um atendimento: marca como pago (e atendido) e lança no caixa. */
export function receberAgendamento(id, { valor, forma, itens = [] }) {
  const ag = db.prepare('SELECT * FROM agendamentos WHERE id=?').get(id);
  if (!ag) throw new Error('Agendamento não encontrado.');
  if (ag.pago) throw new Error('Esse atendimento já está pago.');
  if (!FORMAS[forma]) throw new Error('Escolha a forma de pagamento.');
  const v = Math.round(Number(valor ?? ag.preco) * 100) / 100;
  if (!(v >= 0)) throw new Error('Valor inválido.');
  const linhas = prepararItens(itens);
  const status = ['marcado', 'confirmado', 'faltou'].includes(ag.status) ? 'concluido' : ag.status;
  db.prepare('UPDATE agendamentos SET pago=1, valor_pago=?, forma_pagamento=?, status=? WHERE id=?').run(v, forma, status, id);
  db.prepare('INSERT INTO caixa(data,hora,tipo,descricao,valor,forma,agendamento_id,criado_em) VALUES(?,?,?,?,?,?,?,?)')
    .run(dataStr(new Date()), agoraHora(), 'entrada', `${ag.procedimento}${ag.medida ? ` ${ag.medida}` : ''} — ${ag.cliente_nome || 'Cliente'}`, v, forma, id, Date.now());
  lancarItens(linhas, forma, ag.cliente_nome, id);
  const total = v + linhas.reduce((s, l) => s + l.valor, 0);
  if (ag.origem !== 'teste') registrarEvento('caixa', `Recebido ${dinheiro(total)} (${FORMAS[forma]}) — ${ag.cliente_nome}`);
  return db.prepare('SELECT * FROM agendamentos WHERE id=?').get(id);
}

/** Entrada avulsa ou despesa. */
export function lancar({ tipo, descricao, valor, forma, data }) {
  if (!['entrada', 'saida'].includes(tipo)) throw new Error('Tipo inválido.');
  const v = Math.round(Number(String(valor).replace(',', '.')) * 100) / 100;
  if (!(v > 0)) throw new Error('Digite um valor maior que zero.');
  if (!String(descricao || '').trim()) throw new Error('Escreva uma descrição.');
  db.prepare('INSERT INTO caixa(data,hora,tipo,descricao,valor,forma,agendamento_id,criado_em) VALUES(?,?,?,?,?,?,?,?)')
    .run(data || dataStr(new Date()), agoraHora(), tipo, String(descricao).trim().slice(0, 120), v, FORMAS[forma] ? forma : null, null, Date.now());
}

/** Apaga um lançamento. Se era o pagamento de um atendimento, ele volta para "a receber". */
export function estornar(id) {
  const m = db.prepare('SELECT * FROM caixa WHERE id=?').get(id);
  if (!m) throw new Error('Lançamento não encontrado.');
  if (m.produto_id) {
    // devolve o produto para o estoque
    db.prepare('UPDATE produtos SET estoque = estoque + ? WHERE id=? AND estoque IS NOT NULL').run(m.qtd || 1, m.produto_id);
  } else if (m.agendamento_id) db.prepare('UPDATE agendamentos SET pago=0, valor_pago=NULL, forma_pagamento=NULL WHERE id=?').run(m.agendamento_id);
  db.prepare('DELETE FROM caixa WHERE id=?').run(id);
}

export function resumoCaixa(de, ate) {
  const movimentos = db.prepare('SELECT * FROM caixa WHERE data BETWEEN ? AND ? ORDER BY data DESC, hora DESC, id DESC').all(de, ate);
  const totais = { entradas: 0, saidas: 0, saldo: 0, porForma: { pix: 0, dinheiro: 0, debito: 0, credito: 0 } };
  for (const m of movimentos) {
    if (m.tipo === 'entrada') { totais.entradas += m.valor; if (m.forma) totais.porForma[m.forma] += m.valor; }
    else totais.saidas += m.valor;
  }
  totais.saldo = totais.entradas - totais.saidas;
  const limite = new Date(); limite.setDate(limite.getDate() - 60);
  const aReceber = db.prepare(`SELECT * FROM agendamentos WHERE status='concluido' AND pago=0 AND origem!='teste' AND data>=? ORDER BY data DESC, inicio DESC`)
    .all(dataStr(limite)).map((a) => ({ ...a, hora: paraHora(a.inicio), dia: dataBonita(a.data) }));
  return { movimentos, totais, aReceber };
}

export function totalDoDia(data) {
  const r = db.prepare("SELECT COALESCE(SUM(CASE WHEN tipo='entrada' THEN valor ELSE -valor END),0) AS s, COUNT(*) AS n FROM caixa WHERE data=?").get(data);
  return { saldo: r.s, lancamentos: r.n };
}
