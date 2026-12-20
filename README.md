# Bolão The Game Awards 2026

Bolão entre amigos para o The Game Awards 2026: cada pessoa vota em quem ganha cada categoria e faz previsões do que vai ser anunciado no show. Rankings separados para categorias e previsões, painel de admin para trancar a votação e marcar resultados ao vivo.

> **O bolão terminou.** O site agora é estático e só de consulta: os dados foram congelados em `site/snapshot.json` e ele é publicado no GitHub Pages a cada push na `main` (`.github/workflows/pages.yml`).

## Estrutura

| Pasta | O que é |
|---|---|
| `site/` | O site (HTML/CSS/JS puro, sem build). É o que vai para o GitHub Pages. |
| `site/snapshot.json` | Os dados finais do bolão (participantes, votos, resultados, previsões), exportados do banco. |
| `site/static-client.js` | Imita o supabase-js lendo o `snapshot.json`; qualquer escrita é recusada. |
| `supabase/schema.sql` | Banco de dados da versão ao vivo (histórico). |
| `local/` | Servidor da versão ao vivo (Node + Postgres/PGlite), usado no Render durante o show (histórico). |
| `PLANO.md` | Regras do bolão e decisões de design. |
| `COMO-PUBLICAR.md` | Como a versão ao vivo era publicada (histórico). |

## Ver no PC

Qualquer servidor estático serve, por exemplo:

```
cd site
python3 -m http.server 8000     # http://localhost:8000
```

## Créditos das imagens

Capas, logos, fotos e personagens pertencem aos respectivos donos e foram obtidos da Wikipedia, Wikimedia Commons, Steam, Liquipedia e YouTube, para uso em um bolão privado entre amigos.
