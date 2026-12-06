// Robô de Atendimento — Marilene Noleto | Angelu's Sistemas
process.env.TZ = process.env.TZ || 'America/Sao_Paulo';

const { conectar } = await import('./whatsapp.js');
const { iniciarPainel } = await import('./painel.js');
const { iniciarTarefas } = await import('./tarefas.js');
const { lerConfig } = await import('./db.js');

console.log("🤖 Robô de Atendimento — Angelu's Sistemas");
// No programa do notebook (Windows): se o robô já roda no servidor, o programa só abre o painel do servidor.
// Assim tudo o que a Dra. mudar vai direto para o servidor e não ficam dois robôs no mesmo WhatsApp.
const servidor = process.versions.electron && !process.env.ROBO_LOCAL ? String(lerConfig().servidor_painel || '').replace(/\/+$/, '') : '';
export const pronto = iniciarPainel({ servidor });
if (servidor) {
  console.log(`🌐 Robô rodando no servidor: ${servidor} (o programa abre o painel de lá)`);
} else {
  iniciarTarefas();
  const tentarConectar = () => conectar().catch((e) => { console.error('Erro ao conectar no WhatsApp, tentando de novo em 30s:', e.message); setTimeout(tentarConectar, 30000); });
  tentarConectar();
}

process.on('unhandledRejection', (e) => console.error('Erro não tratado:', e));
