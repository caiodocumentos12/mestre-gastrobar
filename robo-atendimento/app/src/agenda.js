// Cálculo de horários livres e criação de agendamentos
import { db, lerConfig, registrarEvento, lerValor, gravarValor } from './db.js';

export const DIAS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];

export const paraMin = (hhmm) => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m; };
export const paraHora = (min) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
export const dataStr = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const deStr = (s) => { const [a, m, d] = s.split('-').map(Number); return new Date(a, m - 1, d); };
export const dataBonita = (s) => { const d = deStr(s); const dia = DIAS[d.getDay()]; return `${dia[0].toUpperCase() + dia.slice(1)}, ${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`; };
export const dinheiro = (v) => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
export const momento = (data, min) => { const d = deStr(data); d.setMinutes(min); return d; };

/** Horas antes do atendimento em que o cliente recebe lembrete (ex.: [24, 2]). */
export function horasLembretes(cfg = lerConfig()) {
  const l = Array.isArray(cfg.lembretes_horas) ? cfg.lembretes_horas : [cfg.lembrete_horas_antes || 24];
  return [...new Set(l.map(Number).filter((h) => h > 0))].sort((a, b) => b - a);
}

export function procedimentosAtivos(cfg = lerConfig()) {
  return cfg.procedimentos.filter((p) => p.ativo !== false);
}

/** Lista os inícios (em minutos) livres numa data para uma duração. */
export function horariosLivres(data, duracao, { ignorarId = null, cfg = lerConfig() } = {}) {
  const periodos = periodosDoDia(data, cfg);
  const ags = db.prepare("SELECT id,inicio,fim FROM agendamentos WHERE data=? AND status NOT IN ('cancelado')").all(data)
    .filter((a) => a.id !== ignorarId);
  const bloq = db.prepare('SELECT inicio,fim FROM bloqueios WHERE data=?').all(data);
  const agora = new Date();
  const limite = new Date(agora.getTime() + (cfg.antecedencia_minima_minutos || 0) * 60000);
  const passo = cfg.intervalo_minutos || 30;
  const livres = [];
  for (const [a, b] of periodos) {
    const ini = a, fimP = b;
    for (let t = ini; t + duracao <= fimP; t += passo) {
      const f = t + duracao;
      if (momento(data, t) < limite) continue;
      if (bloq.some((x) => t < x.fim && f > x.inicio)) continue;
      const ocupados = ags.filter((x) => t < x.fim && f > x.inicio).length;
      if (ocupados >= (cfg.profissionais || 1)) continue;
      livres.push(t);
    }
  }
  return livres;
}

/**
 * Horários que a DONA pode escolher no painel: basta o quadradinho do começo estar livre.
 * O procedimento ocupa sozinho os quadradinhos seguintes (ex.: 60 min às 14:00 pega 14:00 e 14:30),
 * mesmo que estejam fechados ou fora do horário — só não passa por cima de outra cliente.
 */
export function horariosPainel(data, duracao, { ignorarId = null, cfg = lerConfig() } = {}) {
  const passo = cfg.intervalo_minutos || 30;
  const ags = db.prepare("SELECT id,inicio,fim FROM agendamentos WHERE data=? AND status NOT IN ('cancelado')").all(data)
    .filter((a) => a.id !== ignorarId);
  const agora = new Date();
  const livres = [];
  for (const s of gradeDoDia(data, cfg).slots) {
    const t = s.t, f = t + duracao;
    if (f > 1440) continue;
    if (momento(data, t) < agora) continue;
    const ocupaComeco = ags.filter((x) => t < x.fim && t + passo > x.inicio).length >= (cfg.profissionais || 1);
    if (s.estado !== 'livre' && !(s.estado === 'agendado' && !ocupaComeco)) continue;
    if (ags.filter((x) => t < x.fim && f > x.inicio).length >= (cfg.profissionais || 1)) continue;
    livres.push(t);
  }
  return livres;
}

/** Períodos de atendimento de uma data (em minutos): horário padrão da semana + horários abertos só nesse dia. */
export function periodosDoDia(data, cfg = lerConfig()) {
  const passo = cfg.intervalo_minutos || 30;
  const lista = (cfg.horarios[String(deStr(data).getDay())] || []).map(([a, b]) => [paraMin(a), paraMin(b)]);
  for (const t of lerValor(`abertos:${data}`, [])) lista.push([t, t + passo]);
  lista.sort((x, y) => x[0] - y[0]);
  const juntos = [];
  for (const [a, b] of lista) { const u = juntos[juntos.length - 1]; if (u && a <= u[1]) u[1] = Math.max(u[1], b); else juntos.push([a, b]); }
  return juntos;
}

/** Grade de UM dia (painel): cada janelinha com livre / fechado / agendado / fora do horário. */
export function gradeDoDia(data, cfg = lerConfig()) {
  const passo = cfg.intervalo_minutos || 30;
  const padrao = (cfg.horarios[String(deStr(data).getDay())] || []).map(([a, b]) => [paraMin(a), paraMin(b)]);
  const abertos = new Set(lerValor(`abertos:${data}`, []));
  const bloq = db.prepare('SELECT inicio,fim FROM bloqueios WHERE data=?').all(data);
  const ags = db.prepare("SELECT inicio,fim,cliente_nome,procedimento FROM agendamentos WHERE data=? AND status NOT IN ('cancelado')").all(data);
  let ini = 360, fim = 1320;
  for (const [a, b] of padrao) { ini = Math.min(ini, a); fim = Math.max(fim, b); }
  ini = Math.floor(ini / 60) * 60; fim = Math.ceil(fim / 60) * 60;
  const slots = [];
  for (let t = ini; t < fim; t += passo) {
    const f = t + passo;
    const ag = ags.find((x) => t < x.fim && f > x.inicio);
    const noPadrao = padrao.some(([a, b]) => t >= a && f <= b);
    const aberto = noPadrao || abertos.has(t);
    const fechado = bloq.some((x) => t < x.fim && f > x.inicio);
    const estado = ag ? 'agendado' : !aberto ? 'fora' : fechado ? 'fechado' : 'livre';
    slots.push({ t, hora: paraHora(t), estado, extra: !noPadrao && abertos.has(t), cliente: ag ? `${ag.cliente_nome} — ${ag.procedimento}` : null });
  }
  return { data, passo, slots };
}

/** Clicou numa janelinha do dia: fecha se estava livre, abre se estava fechada ou fora do horário. */
export function alternarJanela(data, t, cfg = lerConfig()) {
  const passo = cfg.intervalo_minutos || 30;
  const g = gradeDoDia(data, cfg).slots.find((s) => s.t === t);
  if (!g) throw new Error('Horário inválido.');
  if (g.estado === 'agendado') throw new Error(`Esse horário já está marcado: ${g.cliente}. Para liberar, cancele o agendamento na Agenda.`);
  const abertos = new Set(lerValor(`abertos:${data}`, []));
  const tirarBloqueio = () => {
    for (const b of db.prepare('SELECT * FROM bloqueios WHERE data=? AND inicio < ? AND fim > ?').all(data, t + passo, t)) {
      db.prepare('DELETE FROM bloqueios WHERE id=?').run(b.id);
      if (b.inicio < t) db.prepare('INSERT INTO bloqueios(data,inicio,fim,motivo) VALUES(?,?,?,?)').run(data, b.inicio, t, b.motivo || '');
      if (b.fim > t + passo) db.prepare('INSERT INTO bloqueios(data,inicio,fim,motivo) VALUES(?,?,?,?)').run(data, t + passo, b.fim, b.motivo || '');
    }
  };
  if (g.estado === 'livre') {
    if (g.extra) abertos.delete(t);
    else db.prepare('INSERT INTO bloqueios(data,inicio,fim,motivo) VALUES(?,?,?,?)').run(data, t, t + passo, 'fechado na grade do dia');
  } else if (g.estado === 'fechado') tirarBloqueio();
  else if (g.estado === 'fora') { abertos.add(t); tirarBloqueio(); }
  gravarValor(`abertos:${data}`, [...abertos].sort((a, b) => a - b));
  return gradeDoDia(data, cfg);
}

/** Próximos dias que têm pelo menos um horário livre. */
export function diasDisponiveis(duracao, qtd = 6, cfg = lerConfig()) {
  const dias = [];
  const d = new Date(); d.setHours(0, 0, 0, 0);
  for (let i = 0; i <= (cfg.dias_a_frente || 14) && dias.length < qtd; i++) {
    const s = dataStr(d);
    if (horariosLivres(s, duracao, { cfg }).length) dias.push(s);
    d.setDate(d.getDate() + 1);
  }
  return dias;
}

/** Medidas do procedimento (ex.: 1,5 ml = R$ 900). */
export const medidasDe = (proc) => (Array.isArray(proc?.medidas) ? proc.medidas.filter((m) => m && m.nome) : []);
export const nomeProc = (a) => `${a.procedimento}${a.medida ? ` — ${a.medida}` : ''}`;

export function criarAgendamento({ data, inicio, procedimento, medida = null, cliente_nome, cliente_jid, cliente_tel, origem = 'whatsapp', obs = null }) {
  const cfg = lerConfig();
  const proc = cfg.procedimentos.find((p) => p.nome === procedimento);
  if (!proc) throw new Error('Procedimento não encontrado');
  const medidas = medidasDe(proc);
  const med = medida ? medidas.find((m) => m.nome === medida) : null;
  if (medidas.length && !med) throw new Error('Escolha a medida do procedimento.');
  const preco = med ? Number(med.preco) || 0 : proc.preco;
  if (!horariosLivres(data, proc.duracao, { cfg }).includes(inicio) && origem !== 'painel') {
    throw new Error('HORARIO_OCUPADO');
  }
  // Lembretes cuja janela já passou na hora de marcar não são enviados (ex.: marcou para daqui a 5h → não manda o de 24h)
  const horasAte = (momento(data, inicio) - new Date()) / 3600000;
  const jaPassou = horasLembretes(cfg).filter((h) => horasAte <= h + 0.5);
  const r = db.prepare(`INSERT INTO agendamentos(data,inicio,fim,procedimento,medida,preco,cliente_nome,cliente_jid,cliente_tel,origem,lembretes_enviados,obs)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`).run(data, inicio, inicio + proc.duracao, proc.nome, med ? med.nome : null, preco, cliente_nome, cliente_jid, cliente_tel, origem, JSON.stringify(jaPassou), obs);
  const ag = db.prepare('SELECT * FROM agendamentos WHERE id=?').get(r.lastInsertRowid);
  if (origem !== 'teste') registrarEvento('novo', `Novo agendamento: ${cliente_nome} — ${proc.nome}${med ? ` ${med.nome}` : ''} em ${dataBonita(data)} às ${paraHora(inicio)}`);
  return ag;
}

/** Corrige um agendamento já feito (nome, telefone, procedimento, medida, dia, hora, observação). */
export function editarAgendamento(id, { data, inicio, procedimento, medida = null, cliente_nome, cliente_jid, cliente_tel, obs = null }) {
  const cfg = lerConfig();
  const antes = db.prepare('SELECT * FROM agendamentos WHERE id=?').get(id);
  if (!antes) throw new Error('Agendamento não encontrado.');
  const proc = cfg.procedimentos.find((p) => p.nome === procedimento);
  if (!proc) throw new Error('Procedimento não encontrado.');
  const medidas = medidasDe(proc);
  const med = medida ? medidas.find((m) => m.nome === medida) : null;
  if (medidas.length && !med) throw new Error('Escolha a medida do procedimento.');
  // se mudou o procedimento/medida, o preço acompanha; se não mudou, mantém o preço que estava (pode ter sido ajustado)
  const mudouProc = proc.nome !== antes.procedimento || (med ? med.nome : null) !== (antes.medida || null);
  const preco = mudouProc ? (med ? Number(med.preco) || 0 : proc.preco) : antes.preco;
  const mudouHora = data !== antes.data || inicio !== antes.inicio;
  let lembretes = antes.lembretes_enviados;
  if (mudouHora) {
    const horasAte = (momento(data, inicio) - new Date()) / 3600000;
    lembretes = JSON.stringify(horasLembretes(cfg).filter((h) => horasAte <= h + 0.5));
  }
  db.prepare(`UPDATE agendamentos SET data=?, inicio=?, fim=?, procedimento=?, medida=?, preco=?, cliente_nome=?, cliente_jid=?, cliente_tel=?, obs=?,
    lembretes_enviados=?, presenca_perguntada=CASE WHEN ? THEN 0 ELSE presenca_perguntada END WHERE id=?`)
    .run(data, inicio, inicio + (mudouProc ? proc.duracao : antes.fim - antes.inicio), proc.nome, med ? med.nome : null, preco,
      cliente_nome, cliente_jid, cliente_tel, obs, lembretes, mudouHora ? 1 : 0, id);
  const ag = db.prepare('SELECT * FROM agendamentos WHERE id=?').get(id);
  if (antes.origem !== 'teste') registrarEvento('novo', `Agendamento corrigido: ${ag.cliente_nome} — ${nomeProc(ag)} em ${dataBonita(ag.data)} às ${paraHora(ag.inicio)}`);
  return { ag, mudouHora };
}

export function mudarStatus(id, status) {
  db.prepare('UPDATE agendamentos SET status=? WHERE id=?').run(status, id);
  return db.prepare('SELECT * FROM agendamentos WHERE id=?').get(id);
}

export function textoAgendamento(a) {
  return `*${nomeProc(a)}*\n📅 ${dataBonita(a.data)} às *${paraHora(a.inicio)}*\n👤 ${a.cliente_nome || 'Cliente'}`;
}
