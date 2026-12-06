#!/usr/bin/env bash
# Instala o Robô de Atendimento no servidor (Ubuntu). Angelu's Sistemas.
# Uso:  curl -fsSL https://raw.githubusercontent.com/caiodocumentos12/mestre-gastrobar/main/robo-atendimento/servidor/instalar.sh | sudo bash
set -e
BASE="https://raw.githubusercontent.com/caiodocumentos12/mestre-gastrobar/main/robo-atendimento"
PASTA="/opt/robo-atendimento"
PORTA="${PORTA:-80}"
export DEBIAN_FRONTEND=noninteractive

echo "==> 1/6 Atualizando o sistema..."
apt-get update -y >/dev/null
apt-get install -y curl ca-certificates ufw cron >/dev/null

echo "==> 2/6 Instalando o Node.js..."
if ! command -v node >/dev/null 2>&1 || [ "$(node -v | cut -c2- | cut -d. -f1)" -lt 20 ]; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash - >/dev/null
  apt-get install -y nodejs >/dev/null
fi
echo "    Node $(node -v)"

echo "==> 3/6 Instalando o pm2 (mantém o robô sempre ligado)..."
npm install -g pm2 >/dev/null 2>&1

echo "==> 4/6 Baixando o robô..."
mkdir -p "$PASTA/app" "$PASTA/dados"
curl -fsSL "$BASE/servidor/package.json?t=$(date +%s)" -o "$PASTA/app/package.json"
curl -fsSL "$BASE/servidor/atualizar.mjs?t=$(date +%s)" -o "$PASTA/atualizar.mjs"
cd "$PASTA/app"
npm install --omit=dev >/dev/null 2>&1
node "$PASTA/atualizar.mjs"

echo "==> 5/6 Ligando o robô..."
pm2 delete robo-atendimento >/dev/null 2>&1 || true
PASTA_DADOS="$PASTA/dados" PORTA="$PORTA" TZ="America/Sao_Paulo" pm2 start src/index.js --name robo-atendimento --time >/dev/null
pm2 save >/dev/null
pm2 startup systemd -u root --hp /root >/dev/null 2>&1 || true
pm2 save >/dev/null
# procura atualização a cada 30 minutos
( crontab -l 2>/dev/null | grep -v atualizar.mjs || true; echo "*/30 * * * * cd $PASTA/app && /usr/bin/node $PASTA/atualizar.mjs --reiniciar >> $PASTA/atualizacao.log 2>&1" ) | crontab -
# cópia de segurança diária fica em $PASTA/dados/copias-de-seguranca (o próprio robô faz)

echo "==> 6/6 Liberando o acesso no firewall..."
ufw allow OpenSSH >/dev/null 2>&1 || true
ufw allow "$PORTA"/tcp >/dev/null 2>&1 || true
yes | ufw enable >/dev/null 2>&1 || true

IP="$(curl -s https://api.ipify.org || hostname -I | awk '{print $1}')"
echo ""
echo "============================================================"
echo " PRONTO! Robo instalado e ligado."
echo " Painel:  http://$IP$( [ "$PORTA" = "80" ] || echo ":$PORTA" )"
echo " Ver o robo:       pm2 logs robo-atendimento"
echo " Reiniciar o robo: pm2 restart robo-atendimento"
echo "============================================================"
