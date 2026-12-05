// Uso (suporte Angelu's Sistemas): npm run apagar-senha
// Apaga a senha do painel. No próximo acesso o painel pede para criar uma senha nova.
import { db } from './db.js';
db.prepare("DELETE FROM config WHERE chave='senha_painel'").run();
db.prepare('DELETE FROM sessoes').run();
console.log('✅ Senha do painel apagada. Abra o painel e crie uma senha nova.');
