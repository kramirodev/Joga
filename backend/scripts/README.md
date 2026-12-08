# Scripts operacionais

## `verify_owner_flows.py`

Verificação **por dentro** dos fluxos do dono: matchmaking, lobby fechado
(`CLOSED`/`AUTO`/`APPROVAL`), chaves de lobby, rateio e consumo de ingressos,
compra bloqueada na beta, insígnias, elos e requisitos (Passe de Elite, CEP,
REDE, cooldown de avatar). Usa os serviços e a API em processo (`TestClient`),
sem subir servidor nem chamar rede externa.

### Pré-requisitos

- Postgres local **dedicado a verificação** (o banco de exemplo é
  `joga_verify`).
- Extensão PostGIS criada no banco: `CREATE EXTENSION IF NOT EXISTS postgis;`
- Migrações aplicadas: `python -m alembic upgrade head`
- Dependências de desenvolvimento instaladas (inclui `Pillow`, usada na imagem
  de avatar).

### Como rodar

```powershell
cd backend
$env:JOGA_DATABASE_URL="postgresql+psycopg://joga:joga@127.0.0.1:5434/joga_verify"
python -m alembic upgrade head
python scripts/verify_owner_flows.py
```

### Guarda de banco

Antes de qualquer conexão, o script lê `JOGA_DATABASE_URL` e **recusa** (exit
sem conectar) qualquer URL cujo nome de banco não termine em `joga_verify`
(`assert_db_name`, chamada em `main()` antes de `create_engine`). Isso impede
que a verificação rode em `joga`, `joga_lobby_test` ou outro banco
compartilhado.

### O que ele altera

Depois da guarda, o script apaga os dados do banco de verificação:
`TRUNCATE ... RESTART IDENTITY CASCADE` em todas as tabelas do schema público
presentes em `Base.metadata`, e então semeia catálogo, temporada, esportes e
usuários de teste. **Não** rode contra banco com dados que importam.

### Saída

Imprime uma linha `[PASS]`/`[FAIL]` por verificação, seguida da matriz final
(`RESULTADO: n/m`) e da lista de falhas. Termina com **exit code 0** se tudo
passar e **1** se qualquer verificação falhar.

O script não depende de arquivos fora do repositório: usa `tempfile` para as
mídias do avatar e remove o diretório ao final.
