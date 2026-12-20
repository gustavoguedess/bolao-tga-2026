# Como colocar o Bolão TGA 2026 no ar

> **Histórico.** Isto descreve a versão ao vivo, com banco de dados. Depois do show o site virou estático (dados em `site/snapshot.json`) e é publicado no GitHub Pages: veja o README.

## Rodar no seu PC (para testar e programar)
Não precisa de Supabase nem de conta nenhuma.

```
cd local
npm install     # só na primeira vez
npm start       # abre em http://localhost:3000
```

- O banco roda dentro do Node (PGlite) usando o mesmo `supabase/schema.sql`. Os dados ficam em `local/data/`.
- `npm run reset` apaga tudo e começa do zero. Use depois de mudar o `schema.sql`. **Pare o servidor (Ctrl+C) antes.**
- Para uma segunda instância com dados separados: `PORT=3100 DATA_DIR=/outra/pasta npm start`.
- Para simular vários amigos, abra janelas anônimas ou navegadores diferentes: cada um vira um "aparelho".
- Edite os arquivos de `site/` e recarregue a página: não precisa reiniciar o servidor.
- Só funciona neste PC (escuta em 127.0.0.1).

---

## 1. Supabase (banco de dados)
1. Crie um projeto em https://supabase.com.
2. **Authentication → Sign In / Providers**: ative **Allow anonymous sign-ins**.
3. **SQL Editor → New query**: cole o conteúdo de `supabase/schema.sql` e clique em **Run**. Rode só uma vez.
4. **Project Settings → API**: copie a **Project URL** e a chave **anon public**.

## 2. Configurar o site
Abra `site/config.js` e cole a URL e a chave nos lugares indicados.

## 3. Publicar (Netlify, grátis)
1. Entre em https://app.netlify.com/drop e crie a conta.
2. Arraste a pasta `site/` inteira para a página.
3. Copie o link gerado (dá para renomear em **Site configuration → Change site name**).

## 4. Antes de mandar o link para os amigos
- **Entre você primeiro.** A primeira pessoa a se cadastrar vira admin.
- Escolha um PIN de que você vá lembrar: ele serve para entrar em outro aparelho.

## Na hora do show
1. **Admin → 🔒 Trancar votos** quando o show começar.
2. Marque os vencedores na aba **Categorias** (botão 🏆 em cada indicado).
3. Confira os **📣 Avisos** no painel Admin e marque as previsões cumpridas.
4. No fim, **🏁 Encerrar evento**.

## Corrigir indicados
A lista fica em `site/data.js`. Depois de editar, arraste a pasta `site/` de novo no Netlify (aba **Deploys**).
Não mude o id (`gta6`, `zelda`...) de um indicado que já recebeu votos.
