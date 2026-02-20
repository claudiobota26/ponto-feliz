# Ponto Feliz com Neon

## 1) Criar base de dados no Neon
1. No Neon, cria um projeto e copia a connection string (Postgres).
2. No projeto local, cria `.env` com base em `.env.example`.
3. Cola a `DATABASE_URL` no `.env`.

## 2) Instalar e correr
```bash
npm install
npm run dev
```

Abre: `http://localhost:3000`

## Como funciona a sincronização
- Ao abrir a app, o frontend tenta carregar estado do Neon em `/api/state`.
- Quando alteras registos/sumários, o frontend guarda localmente e sincroniza automaticamente com Neon.
- O backend guarda tudo numa tabela única (`app_state`) com `entries` e `summaries` em JSONB.
- O backend também atualiza `app_daily_log` com linhas por dia (`day`, `total_ms`, `total_label`, `summary_text`) para veres data/horas/sumário diretamente no Neon.

## Notas
- Se o backend estiver desligado, a app continua com `localStorage` e sincroniza quando voltar a ligar.
- Para produção, protege o acesso e usa autenticação por utilizador.
