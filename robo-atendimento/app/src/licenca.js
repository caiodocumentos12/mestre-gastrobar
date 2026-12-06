// =====================================================================
//  Licença do Robô de Atendimento (Angelu's Sistemas)
//  Mesmo esquema do Mestre Gastrobar: cada computador/servidor tem um
//  "código da máquina"; o Caio gera a chave no Mestre Licenças (aba
//  "Licença Gastrobar") com a data de validade. A chave é assinada:
//  não dá para inventar nem usar em outra máquina. Funciona sem internet.
// =====================================================================
import crypto from 'node:crypto';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { lerValor, gravarValor } from './db.js';

const DIAS_TESTE = 15;
const BASE = Date.UTC(2024, 0, 1);
const DIA = 86400000;
const PREFIXO = 'MESTRE-GASTROBAR'; // usa o mesmo gerador do Mestre Licenças
// chave pública do Caio (a privada fica só no Mestre Licenças)
const PUBLICA = '3d5ff92214efd73ebf6d8b7675490e5dad0d9410db5081aae185e93d0d85a636';

const ALFA = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
function b32(buf) {
  let bits = 0, val = 0, s = '';
  for (const b of buf) { val = (val << 8) | b; bits += 8; while (bits >= 5) { s += ALFA[(val >>> (bits - 5)) & 31]; bits -= 5; } }
  if (bits > 0) s += ALFA[(val << (5 - bits)) & 31];
  return s;
}
function deB32(txt) {
  const s = String(txt || '').toUpperCase().replace(/[^0-9A-Z]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  let bits = 0, val = 0; const out = [];
  for (const ch of s) { const i = ALFA.indexOf(ch); if (i < 0) return null; val = (val << 5) | i; bits += 5; if (bits >= 8) { out.push((val >>> (bits - 8)) & 255); bits -= 8; } }
  return Buffer.from(out);
}
const dataISO = (t) => new Date(t).toISOString().slice(0, 10);

let codigoGuardado = null;
export function codigoMaquina() {
  if (codigoGuardado) return codigoGuardado;
  let base = '';
  try {
    if (process.platform === 'win32') {
      const r = execFileSync('reg', ['query', 'HKLM\\SOFTWARE\\Microsoft\\Cryptography', '/v', 'MachineGuid', '/reg:64'], { encoding: 'utf8', windowsHide: true, timeout: 5000 });
      const m = r.match(/MachineGuid\s+REG_SZ\s+([\w-]+)/i); if (m) base = m[1];
    } else {
      for (const arq of ['/etc/machine-id', '/var/lib/dbus/machine-id']) {
        try { const t = execFileSync('cat', [arq], { encoding: 'utf8', timeout: 3000 }).trim(); if (t) { base = t; break; } } catch { /* tenta o próximo */ }
      }
    }
  } catch { /* usa o plano B */ }
  if (!base) {
    const macs = Object.values(os.networkInterfaces()).flat().filter((n) => n && !n.internal && n.mac && n.mac !== '00:00:00:00:00:00').map((n) => n.mac).sort();
    base = os.hostname() + '|' + (macs[0] || '');
  }
  const h = b32(crypto.createHash('sha256').update(PREFIXO + '|' + base).digest()).slice(0, 10);
  codigoGuardado = h.slice(0, 5) + '-' + h.slice(5);
  return codigoGuardado;
}

const mensagem = (codigo, fim) => Buffer.from(PREFIXO + '|' + codigo + '|' + fim, 'utf8');
const chavePublica = () => crypto.createPublicKey({ key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), Buffer.from(PUBLICA, 'hex')]), format: 'der', type: 'spki' });

function lerChave(codigo, chave) {
  const buf = deB32(chave);
  if (!buf || buf.length < 66) return { ok: false, erro: 'Chave incompleta. Confira se copiou ela inteira.' };
  const fim = dataISO(BASE + buf.readUInt16BE(0) * DIA);
  const ok = crypto.verify(null, mensagem(codigo, fim), chavePublica(), buf.subarray(2, 66));
  return ok ? { ok: true, fim } : { ok: false, erro: 'Esta chave não é deste computador ou foi digitada errada.' };
}

export function estadoLicenca() {
  const codigo = codigoMaquina();
  let inicio = lerValor('licenca_inicio', 0);
  if (!inicio) { inicio = Date.now(); gravarValor('licenca_inicio', inicio); }
  const chave = lerValor('licenca_chave', '');
  let fim = 0, modo = 'teste';
  if (chave) { const r = lerChave(codigo, chave); if (r.ok) { fim = Date.parse(r.fim + 'T23:59:59-03:00'); modo = 'licenca'; } }
  if (!fim) fim = inicio + DIAS_TESTE * DIA;
  const ativo = fim > Date.now();
  return { codigo, modo: ativo ? modo : 'vencida', eraTeste: modo === 'teste', ativo, fim, validade: dataISO(fim - 3 * 3600000), dias: Math.max(0, Math.ceil((fim - Date.now()) / DIA)), diasTeste: DIAS_TESTE };
}

export function ativarLicenca(chave) {
  const codigo = codigoMaquina();
  const r = lerChave(codigo, chave);
  if (!r.ok) return { ok: false, erro: r.erro, ...estadoLicenca() };
  if (Date.parse(r.fim + 'T23:59:59-03:00') < Date.now()) return { ok: false, erro: 'Esta chave já venceu em ' + r.fim.split('-').reverse().join('/') + '.', ...estadoLicenca() };
  gravarValor('licenca_chave', String(chave).trim());
  console.log('Licença ativada até ' + r.fim);
  return { ok: true, ...estadoLicenca() };
}

export const licencaAtiva = () => estadoLicenca().ativo;
