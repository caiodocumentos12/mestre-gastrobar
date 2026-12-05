// Atualizador do robô no servidor (Angelu's Sistemas). Baixa só os arquivos que mudaram no GitHub.
// Uso: node atualizar.mjs [--reiniciar]
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execSync } from 'node:child_process';

const BASE = 'https://raw.githubusercontent.com/caiodocumentos12/mestre-gastrobar/main/robo-atendimento/';
const APP = '/opt/robo-atendimento/app';
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const baixar = async (u) => { const r = await fetch(`${u}?t=${Date.now()}`, { cache: 'no-store' }); if (!r.ok) throw new Error(`${r.status} em ${u}`); return Buffer.from(await r.arrayBuffer()); };

const m = JSON.parse((await baixar(`${BASE}versao.json`)).toString('utf8'));
let atual = '0';
try { atual = JSON.parse(fs.readFileSync(path.join(APP, 'versao.json'), 'utf8')).versao; } catch { /* primeira vez */ }
const trocar = [];
for (const a of m.arquivos) {
  const rel = a.c;
  if (rel.includes('..') || !/^(src|public)\/|^config\.padrao\.json$/.test(rel)) throw new Error(`arquivo inválido: ${rel}`);
  const destino = path.join(APP, rel);
  try { if (sha(fs.readFileSync(destino)) === a.sha) continue; } catch { /* novo */ }
  const buf = await baixar(`${BASE}app/${rel}`);
  if (sha(buf) !== a.sha) throw new Error(`${rel} veio diferente (o GitHub ainda está liberando). Tento depois.`);
  trocar.push([destino, buf]);
}
for (const [destino, buf] of trocar) { fs.mkdirSync(path.dirname(destino), { recursive: true }); fs.writeFileSync(destino, buf); }
fs.writeFileSync(path.join(APP, 'versao.json'), JSON.stringify({ versao: m.versao, em: Date.now() }));
console.log(trocar.length ? `Atualizado de ${atual} para ${m.versao} (${trocar.length} arquivo(s)).` : `Já está na versão ${m.versao}.`);
if (trocar.length && process.argv.includes('--reiniciar')) execSync('pm2 restart robo-atendimento', { stdio: 'inherit' });
