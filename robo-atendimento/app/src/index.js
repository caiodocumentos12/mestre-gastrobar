// Robô de Atendimento — Marilene Noleto | Angelu's Sistemas
process.env.TZ = process.env.TZ || 'America/Sao_Paulo';

const { conectar } = await import('./whatsapp.js');
const { iniciarPainel } = await import('./painel.js');
const { iniciarTarefas } = await import('./tarefas.js');

console.log("🤖 Robô de Atendimento — Angelu's Sistemas");
export const pronto = iniciarPainel();
iniciarTarefas();
const tentarConectar = () => conectar().catch((e) => { console.error('Erro ao conectar no WhatsApp, tentando de novo em 30s:', e.message); setTimeout(tentarConectar, 30000); });
tentarConectar();

process.on('unhandledRejection', (e) => console.error('Erro não tratado:', e));
