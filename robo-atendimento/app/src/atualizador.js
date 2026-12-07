// Atualização automática — Angelu's Sistemas
// Procura versão nova no GitHub (ao abrir e de 2 em 2 horas). Baixa só os arquivos que mudaram,
// confere cada um (SHA-256), guarda uma cópia dos antigos e só então troca. Depois reinicia o programa.
// Se algo der errado no meio, nada é trocado e o programa continua na versão que funcionava.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const BASE_ATUALIZACAO = process.env.ATUALIZACAO_URL || 'https://raw.githubusercontent.com/caiodocumentos12/mestre-gastrobar/main/robo-atendimento/';
const INTERVALO = 2 * 3600000;
const partes = (v) => String(v || '0').split('.').map((n) => parseInt(n, 10) || 0);
export function compara(a, b) {
  const x = partes(a), y = partes(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (x[i] || 0) - (y[i] || 0); if (d) return d > 0 ? 1 : -1; }
  return 0;
}
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

export const estadoAtualizacao = { disponivel: false, versao: null, verificadoEm: 0, situacao: 'ok', mensagem: '', notas: '' };
let cfg = null;
let rodando = false;

export function versaoDoApp(pastaApp) {
  try { return JSON.parse(fs.readFileSync(path.join(pastaApp, 'versao.json'), 'utf8')).versao; } catch { /* sem arquivo */ }
  try { return JSON.parse(fs.readFileSync(path.join(pastaApp, 'package.json'), 'utf8')).version; } catch { return '0.0.0'; }
}

async function baixar(url) {
  const r = await fetch(`${url}${url.includes('?') ? '&' : '?'}t=${Date.now()}`, { cache: 'no-store' });
  if (!r.ok) throw new Error(r.status === 404 ? 'SEM_ATUALIZACAO' : `Não consegui baixar (${r.status})`);
  return Buffer.from(await r.arrayBuffer());
}

export async function verificarAtualizacao(manual = false) {
  const E = estadoAtualizacao;
  if (!cfg) {
    // No servidor (Linux): roda o atualizador do servidor, que baixa a versão nova e reinicia o robô
    const script = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'atualizar.mjs');
    if (manual && fs.existsSync(script)) {
      try {
        const { spawn } = await import('node:child_process');
        const p = spawn(process.execPath, [script, '--reiniciar'], { cwd: path.dirname(script), detached: true, stdio: 'ignore' });
        p.unref();
        E.situacao = 'baixando';
        E.mensagem = 'Procurando atualização no servidor… Se tiver versão nova, o painel recarrega sozinho em 1 minutinho.';
      } catch (e) { E.mensagem = `Não consegui atualizar o servidor: ${e.message}`; }
      return E;
    }
    E.mensagem = fs.existsSync(script) ? 'O servidor procura atualização sozinho a cada 30 minutos.' : 'A atualização automática funciona no programa instalado no Windows.';
    return E;
  }
  if (rodando) return E;
  rodando = true;
  const atual = versaoDoApp(cfg.pastaApp);
  E.versao = atual;
  try {
    E.situacao = 'procurando'; E.mensagem = 'Procurando atualização...';
    let m;
    try { m = JSON.parse((await baixar(`${BASE_ATUALIZACAO}versao.json`)).toString('utf8')); }
    catch (e) { if (e.message === 'SEM_ATUALIZACAO') m = { versao: atual }; else throw e; }
    E.verificadoEm = Date.now(); E.notas = m.notas || '';
    if (!m.versao || compara(m.versao, atual) <= 0) { E.situacao = 'ok'; E.mensagem = `Você está na versão mais nova (${atual}).`; return E; }
    if (m.minimoInstalador && compara(cfg.versaoInstalador, m.minimoInstalador) < 0) {
      E.situacao = 'instalador'; E.mensagem = `A versão ${m.versao} precisa do programa novo. Chame o suporte.`; return E;
    }
    E.situacao = 'baixando'; E.mensagem = `Baixando a versão ${m.versao}...`;
    const RAIZ = path.join(cfg.pastaDados, 'atualizacao');
    const BAIXANDO = path.join(RAIZ, 'baixando');
    const ANTERIOR = path.join(RAIZ, 'anterior');
    fs.rmSync(BAIXANDO, { recursive: true, force: true });
    const trocar = [];
    for (const a of m.arquivos || []) {
      const rel = String(a.c || '').replace(/\\/g, '/');
      if (!rel || rel.includes('..') || path.isAbsolute(rel) || !/^(src|public)\/|^config\.padrao\.json$/.test(rel)) throw new Error(`Arquivo inválido na atualização: ${rel}`);
      const destino = path.join(cfg.pastaApp, rel);
      let igual = false;
      try { igual = sha256(fs.readFileSync(destino)) === a.sha; } catch { /* arquivo novo */ }
      if (igual) continue;
      const buf = await baixar(`${BASE_ATUALIZACAO}app/${rel.split('/').map(encodeURIComponent).join('/')}`);
      if (sha256(buf) !== a.sha) throw new Error(`O arquivo ${rel} veio diferente do esperado. Tento de novo mais tarde.`);
      const tmp = path.join(BAIXANDO, rel);
      fs.mkdirSync(path.dirname(tmp), { recursive: true }); fs.writeFileSync(tmp, buf);
      trocar.push(rel);
    }
    // tudo baixado e conferido: guarda os antigos e troca
    fs.rmSync(ANTERIOR, { recursive: true, force: true });
    for (const rel of trocar) {
      const destino = path.join(cfg.pastaApp, rel);
      if (fs.existsSync(destino)) { fs.mkdirSync(path.dirname(path.join(ANTERIOR, rel)), { recursive: true }); fs.copyFileSync(destino, path.join(ANTERIOR, rel)); }
      fs.mkdirSync(path.dirname(destino), { recursive: true });
      fs.copyFileSync(path.join(BAIXANDO, rel), destino);
    }
    fs.writeFileSync(path.join(cfg.pastaApp, 'versao.json'), JSON.stringify({ versao: m.versao, em: Date.now() }));
    fs.rmSync(BAIXANDO, { recursive: true, force: true });
    E.situacao = 'reiniciando'; E.mensagem = `Atualizado para a versão ${m.versao}. Reiniciando...`; E.versao = m.versao;
    console.log(`Atualizado para a versão ${m.versao} (${trocar.length} arquivo(s))`);
    setTimeout(() => cfg.aoAtualizar(m.versao), 2500);
  } catch (e) {
    E.situacao = manual ? 'erro' : 'ok';
    E.mensagem = manual ? `Não consegui atualizar agora: ${e.message}` : (E.mensagem.startsWith('Procurando') ? '' : E.mensagem);
    console.log(`Atualização: ${e.message}`);
  } finally { rodando = false; }
  return E;
}

/** Liga a atualização automática (só no programa instalado). */
export function iniciarAtualizador({ pastaApp, pastaDados, versaoInstalador, aoAtualizar }) {
  cfg = { pastaApp, pastaDados, versaoInstalador, aoAtualizar };
  estadoAtualizacao.disponivel = true;
  estadoAtualizacao.versao = versaoDoApp(pastaApp);
  setTimeout(() => verificarAtualizacao(false), 30000);
  setInterval(() => verificarAtualizacao(false), INTERVALO);
}
