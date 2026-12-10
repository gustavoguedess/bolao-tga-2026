# Bolão The Game Awards 2026 — Plano

Cerimônia: 10/12/2026. Capas dos jogos em `capas/`.

## 1. Categorias

- Cada pessoa vota em quem acha que ganha cada categoria.
- Votos públicos, alteráveis até o admin clicar em **🔒 Trancar votos**.
- Quando o admin marca o vencedor: a lista fica cinza, o vencedor fica colorido e cada opção mostra bolinhas (foto + nome) de quem votou nela.
- Acerto de categoria: **1 ponto**, com ranking próprio, separado das previsões.
- Categoria com vencedor definido não aceita mais votos, nem de quem foi reaberto, nem do admin.
- O ranking das categorias fica fixo na página de categorias enquanto se rola: na lateral no computador, numa faixa no topo no celular.

## 2. Previsões

### Criação
- **Sem limite** de previsões por pessoa, até o trancamento. Cada previsão é pontuada separadamente.
- Sempre escritas de forma **positiva** (algo que acontece). ❌ "Silksong não aparece" → ✅ "Silksong aparece".
- O autor escolhe a própria aposta: **Sim** (padrão) ou **Não**. Pode mudar até o trancamento.
- Card mostra: texto, autor, aposta do autor.

### Votação
- Todos votam **Sim** ou **Não**. Votos públicos, alteráveis até o trancamento.
- Mostra o horário da última alteração de cada voto.

### Pontuação
- Quem acertou o lado ganha `1 + log₂(votantes ÷ acertos)`.
- Mínimo de **3 votantes** (autor + 2); abaixo disso a previsão é anulada.
- **Bônus do profeta:** autor que apostou **Sim** ganha **o dobro** se acontecer e no máximo 50% votaram Sim. Recebe o selo 🔮 Profeta.
- Autor que apostou Não ganha pontos normais, sem bônus.
- O card mostra ao vivo: "Se acontecer: Sim ganha X · Autor ganha Y" / "Se não acontecer: Não ganha Z", ou "⚠️ Precisa de mais N voto(s)".

Exemplo com 10 votantes (acontecendo):

| Votaram Sim | Cada Sim | Autor (Sim) |
|---|---|---|
| 9 | 1,2 | 1,2 (sem bônus) |
| 5 | 2,0 | 4,0 |
| 3 | 2,7 | 5,5 |
| só o autor | — | 8,6 |

### Denúncias (só enquanto a votação estiver aberta)
- **🚩 Óbvia** ou **🔁 Repetida** (seleciona qual previsão é igual).
- Uma denúncia por pessoa por previsão, pode trocar ou desfazer. Autor não denuncia a própria.
- Contagens visíveis no card.
- Admin decide e remove. Repetidas: padrão manter a mais antiga; votos da removida migram para a que ficou (só de quem ainda não votou lá).

Exemplos de óbvias (serão removidas):
- "GTA VI vai ganhar pelo menos um prêmio"
- "Geoff Keighley vai apresentar o show"
- "Vai ter trailer de algum jogo novo"
- "Algum jogo da Nintendo vai aparecer"
- "Alguém vai agradecer a família no discurso"

### Durante o show
- Ao trancar, todas as previsões começam como **❌ Não cumprida** → ranking parcial já pontua quem votou Não.
- Admin muda para **✅ Cumprida** conforme acontece.
- Qualquer pessoa pode avisar **📣 Aconteceu!** (com detalhe opcional) ou **Isso não aconteceu** (para corrigir engano). É só sugestão; o admin decide.
- Painel do admin mostra os avisos no topo, com quem avisou e em que cada um tinha votado.
- Ranking marcado como **🔴 AO VIVO · parcial** até o admin clicar em **🏁 Encerrar evento**.

## 3. Rankings

- Dois rankings **separados**: **Categorias** (1 ponto por acerto) e **Previsões**. Não existe ranking geral somando os dois.
- Selo 🔮 Profeta para quem acertou previsão improvável como autor.

## 3b. Acesso e perfil

- Qualquer pessoa vê o bolão inteiro (votos, previsões, resultados e rankings) sem login. O login só aparece ao clicar em "Entrar para participar".
- Sem upload de foto: cada pessoa escolhe um personagem de videogame da galeria (`site/chars/`). Cada personagem só pode ter um dono.
- Cada pessoa tem um **login** (fixo, usado com o PIN) e um **nome de exibição** (editável em "Seu perfil"; em branco = login). Nomes visíveis não se repetem. O admin vê os dois.
- Previsão marcada como cumprida ou anulada também não aceita mais votos.

## 4. Painel do admin

- 🔒 Trancar votos (fecha votos, criação de previsões e denúncias). A votação termina no início do evento; o trancamento é manual.
- 🔓 Reabrir para uma pessoa: libera votos/previsões só para ela, até o admin trancar de novo (ex.: alguém que esqueceu de votar). Fica registrado no card: "voto ajustado após o trancamento".
- ✏️ Ajuste manual: o admin pode editar qualquer voto ou previsão a qualquer momento, também com registro visível.
- Reabrir para todos: desfaz o trancamento geral.
- Marcar vencedor de cada categoria.
- Marcar previsões como Cumprida / Não cumprida / Anular.
- Fila de denúncias (ordenada por contagem) e de avisos "Aconteceu!".
- 🏁 Encerrar evento.

## 5. Fluxo da noite

1. Antes do show: criar previsões, votar, denunciar.
2. 🔒 Trancar: tudo vira "não cumprida", ranking parcial aparece.
3. Durante o show: avisos chegam, admin confirma; admin marca vencedores das categorias.
4. 🏁 Encerrar: ranking final + selos.

## Participantes
- 6 a 10 pessoas.
- O site precisa estar no ar antes do show de 10/12/2026.
