// Acesso remoto para o suporte (Angelu's Sistemas) — igual ao do Mestre Gastrobar.
// Abre o RustDesk (gratuito), que mostra o ID e a senha deste computador. Na primeira vez ele é
// baixado do site oficial do projeto (GitHub do RustDesk) e fica guardado na pasta de dados.
import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFile } from 'node:child_process';
import { pastaDados } from './db.js';

const API = 'https://api.github.com/repos/rustdesk/rustdesk/releases/latest';
const PASTA = path.join(pastaDados, '..', 'suporte-remoto');
const EXE = path.join(PASTA, 'rustdesk.exe');
let baixando = null;
const existe = () => { try { return fs.statSync(EXE).size > 3e6; } catch { return false; } };

async function baixar() {
  if (existe()) return;
  if (process.platform !== 'win32') throw new Error('O acesso remoto só funciona no Windows.');
  const r = await fetch(API, { headers: { 'User-Agent': 'AngelusSistemas', Accept: 'application/vnd.github+json' } });
  if (!r.ok) throw new Error(`Não consegui falar com o site do RustDesk (${r.status}).`);
  const rel = await r.json();
  const a = (rel.assets || []).find((x) => /x86_64\.exe$/i.test(x.name) && !/sciter/i.test(x.name)) || (rel.assets || []).find((x) => /\.exe$/i.test(x.name) && /64/.test(x.name));
  if (!a) throw new Error('Não achei o arquivo do RustDesk para Windows.');
  if (!/^https:\/\/github\.com\/rustdesk\/rustdesk\/releases\/download\//.test(a.browser_download_url)) throw new Error('Endereço de download inesperado.');
  const d = await fetch(a.browser_download_url, { headers: { 'User-Agent': 'AngelusSistemas' } });
  if (!d.ok) throw new Error(`Falha ao baixar o RustDesk (${d.status}).`);
  const buf = Buffer.from(await d.arrayBuffer());
  if (buf.length < 3e6 || buf[0] !== 0x4d || buf[1] !== 0x5a) throw new Error('O arquivo baixado não parece um programa válido.');
  fs.mkdirSync(PASTA, { recursive: true });
  fs.writeFileSync(`${EXE}.tmp`, buf); fs.renameSync(`${EXE}.tmp`, EXE);
  console.log(`RustDesk baixado: ${a.name}`);
}
const lerId = () => new Promise((ok) => {
  execFile(EXE, ['--get-id'], { timeout: 8000, windowsHide: true }, (e, out) => {
    const id = String(out || '').replace(/\s/g, '').match(/\d{8,12}/); ok(id ? id[0] : '');
  });
});
export async function abrirRemoto() {
  if (!baixando) baixando = baixar().finally(() => { baixando = null; });
  await baixando;
  const p = spawn(EXE, [], { detached: true, stdio: 'ignore', windowsHide: false }); p.unref();
  await new Promise((r) => setTimeout(r, 3500));
  let id = ''; try { id = await lerId(); } catch { /* sem id */ }
  console.log(`Acesso remoto aberto${id ? ` · ID ${id}` : ''}`);
  return { ok: true, id };
}
