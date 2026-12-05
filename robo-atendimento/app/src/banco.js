// Banco SQLite em WebAssembly (funciona no Windows, Linux e Mac sem compilar nada) — Angelu's Sistemas
// Imita a forma de uso do better-sqlite3: db.prepare(sql).get/all/run, db.exec, db.backup
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const initSqlJs = require('sql.js/dist/sql-wasm.js');
const SQL = await initSqlJs({ wasmBinary: fs.readFileSync(path.join(path.dirname(require.resolve('sql.js/dist/sql-wasm.js')), 'sql-wasm.wasm')) });

function parametros(args) {
  if (args.length === 1 && args[0] && typeof args[0] === 'object' && !Array.isArray(args[0])) {
    const o = {};
    for (const [k, v] of Object.entries(args[0])) o[`@${k}`] = v === undefined ? null : v;
    return o;
  }
  return args.map((v) => (v === undefined ? null : typeof v === 'boolean' ? Number(v) : v));
}

export class Banco {
  constructor(arquivo) {
    this.arquivo = arquivo;
    this.db = fs.existsSync(arquivo) ? new SQL.Database(fs.readFileSync(arquivo)) : new SQL.Database();
    this.timer = null;
    process.once('exit', () => this.salvarAgora());
  }
  pragma() { /* sem efeito aqui */ }
  /** Troca todo o banco pelo arquivo recebido (importar dados de outro computador). */
  substituir(buf) { const novo = new SQL.Database(buf); novo.exec('SELECT count(*) FROM sqlite_master'); this.db.close(); this.db = novo; this.salvarAgora(); }
  exec(sql) { this.db.exec(sql); this.agendarSalvar(); }
  prepare(sql) {
    const banco = this;
    const rodar = (args, fn) => {
      const st = banco.db.prepare(sql);
      try { st.bind(parametros(args)); return fn(st); } finally { st.free(); }
    };
    return {
      get: (...a) => rodar(a, (st) => (st.step() ? st.getAsObject() : undefined)),
      all: (...a) => rodar(a, (st) => { const l = []; while (st.step()) l.push(st.getAsObject()); return l; }),
      run: (...a) => {
        rodar(a, (st) => st.step());
        const changes = banco.db.getRowsModified();
        const id = banco.db.exec('SELECT last_insert_rowid()')[0]?.values[0][0];
        banco.agendarSalvar();
        return { changes, lastInsertRowid: id };
      },
    };
  }
  agendarSalvar() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.salvarAgora(), 300);
  }
  salvarAgora() {
    clearTimeout(this.timer);
    const tmp = `${this.arquivo}.tmp`;
    fs.writeFileSync(tmp, Buffer.from(this.db.export()));
    fs.renameSync(tmp, this.arquivo);
  }
  async backup(destino) {
    fs.writeFileSync(destino, Buffer.from(this.db.export()));
  }
}
