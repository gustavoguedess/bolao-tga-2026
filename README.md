# Bolão The Game Awards 2026

Bolão entre amigos para o The Game Awards 2026: cada pessoa vota em quem ganha cada categoria e faz previsões do que vai ser anunciado no show. Rankings separados para categorias e previsões, painel de admin para trancar a votação e marcar resultados ao vivo.

## Estrutura

| Pasta | O que é |
|---|---|
| `site/` | O site (HTML/CSS/JS puro, sem build). É o que vai para a hospedagem. |
| `supabase/schema.sql` | Banco de dados com todas as regras (rode uma vez no Supabase). |
| `local/` | Servidor para testar no seu PC sem Supabase (`npm install && npm start`). |
| `PLANO.md` | Regras do bolão e decisões de design. |
| `COMO-PUBLICAR.md` | Passo a passo para rodar local e publicar. |

## Rodar no PC

```
cd local
npm install
npm start        # http://localhost:3000
```

## Publicar

1. Crie um projeto no [Supabase](https://supabase.com), ative "Allow anonymous sign-ins" e rode `supabase/schema.sql` no SQL Editor.
2. Preencha `site/config.js` com a Project URL e a chave anon public.
3. Publique a pasta `site/` como site estático (Render, Netlify, GitHub Pages...).

Detalhes em [COMO-PUBLICAR.md](COMO-PUBLICAR.md).

## Créditos das imagens

Capas, logos, fotos e personagens pertencem aos respectivos donos e foram obtidos da Wikipedia, Wikimedia Commons, Steam, Liquipedia e YouTube, para uso em um bolão privado entre amigos.
