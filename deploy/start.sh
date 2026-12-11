#!/bin/sh
# Sobe o ambiente em um unico container:
# migracoes -> uvicorn em loopback -> Caddy na porta publica.
set -e

PORT="${PORT:-8080}"
export PORT
export HOME="${HOME:-/app}"

# Gate de basic auth do painel (opcional).
#
# O deploy/Caddyfile faz `import basic-auth.caddyfile` dentro do handle do SPA.
# Este script e o unico lugar que decide o conteudo do trecho:
#   - DEMO_BASIC_AUTH_HASH definido (demo): bloco basic_auth com usuario fixo
#     "demo";
#   - ausente (beta/producao): arquivo so com comentario, sem basic_auth; o
#     painel abre na tela de login web (organizacao e admin).
# O import e textual e resolvido antes do parse, entao o `caddy validate` nao
# ve um bloco basic_auth incompleto quando o gate esta desligado. O arquivo ja
# existe na imagem (criado no Dockerfile) e e gravavel pelo usuario da app.
BASIC_AUTH_SNIPPET=/etc/caddy/basic-auth.caddyfile

if [ -n "${DEMO_BASIC_AUTH_HASH:-}" ]; then
	# Bcrypt usa apenas [A-Za-z0-9./$]. Qualquer outro caractere (espaco,
	# quebra de linha, chave) permitiria injetar diretivas no Caddyfile.
	case "$DEMO_BASIC_AUTH_HASH" in
	*[!A-Za-z0-9./$]*)
		echo "DEMO_BASIC_AUTH_HASH invalido: use o hash bcrypt de 'caddy hash-password --plaintext'" >&2
		exit 1
		;;
	esac
	printf 'basic_auth {\n\tdemo %s\n}\n' "$DEMO_BASIC_AUTH_HASH" > "$BASIC_AUTH_SNIPPET"
	echo "basic auth do painel: ativo (DEMO_BASIC_AUTH_HASH definido)"
else
	printf '# DEMO_BASIC_AUTH_HASH ausente: gate desativado; o painel usa o login web.\n' > "$BASIC_AUTH_SNIPPET"
	echo "basic auth do painel: desativado (DEMO_BASIC_AUTH_HASH ausente)"
fi

cd /app/backend

mkdir -p "${JOGA_MEDIA_ROOT:-/app/backend/var/media}"

# Retry curto: o Session pooler do Supabase pode demorar no primeiro handshake.
attempt=1
while ! python -m alembic upgrade head; do
	if [ "$attempt" -ge 3 ]; then
		echo "migracao falhou apos 3 tentativas" >&2
		exit 1
	fi
	attempt=$((attempt + 1))
	sleep 5
done

# A API escuta apenas em loopback; quem expoe a porta publica e o Caddy.
# O Caddy resolve o IP real do cliente pelo CF-Connecting-IP (definido pelo
# Cloudflare), reescreve X-Forwarded-For com um unico IP e remove
# CF-Connecting-IP/True-Client-IP antes de chamar o uvicorn. O uvicorn confia
# apenas em 127.0.0.1 (--forwarded-allow-ips). Nao use o primeiro valor de
# X-Forwarded-For recebido do cliente: ele pode ser forjado.
# --proxy-headers: confia em X-Forwarded-Proto vindo do Caddy no mesmo container.
# Sem isso o uvicorn gera URLs absolutas em http:// atras da borda HTTPS.
python -m uvicorn app.main:app --host 127.0.0.1 --port 8000 \
	--proxy-headers --forwarded-allow-ips 127.0.0.1 &

# Worker de notificações (Outbox -> Expo Push), processo separado da API.
python -m workers.notification_dispatch &

# Espera a API ficar pronta antes de abrir a porta publica. Sem isso, o health
# check do Render recebe 502 do Caddy durante o cold start (migracoes + import)
# e marca o deploy como falho mesmo com a API subindo logo depois.
attempt=0
until curl -fsS "http://127.0.0.1:8000/api/v1/health/ready" >/dev/null 2>&1; do
	attempt=$((attempt + 1))
	if [ "$attempt" -ge 90 ]; then
		echo "API nao ficou pronta em 90s; abortando o boot" >&2
		exit 1
	fi
	sleep 1
done

exec caddy run --config /etc/caddy/Caddyfile --adapter caddyfile
