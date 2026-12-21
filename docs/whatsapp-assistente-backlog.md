# Assistente de produção no WhatsApp — backlog

Número oficial +55 47 9189-3069 (API oficial da Meta), fluxos no n8n da Everlenz
(`infrastructure/n8n/*-oficial.json`, gerados por `build-workflow.mjs`).

## O que já existe

- Resumo diário quando o dia de produção fecha (texto + imagens de produção e paradas). Fora da
  janela de 24 h sai o template `resumo_producao_pronto` com o botão *Ver resumo*.
- Perguntas: produção de agora, de um dia, de um período (até 62 dias), comparação entre dias e
  paradas de um dia. A resposta é escrita pela plataforma, no layout do resumo diário.
- Mensagem de voz: transcrita (whisper-1) e respondida como se fosse texto (2026-12-21).
- Menu (2026-12-21): "oi", "menu", "ajuda" ou qualquer coisa que não seja consulta mandam uma
  lista interativa com 10 perguntas (`code/menu.mjs`). O toque volta como `q:<x>` e vira a
  pergunta escrita. Quem tem mais de uma cerâmica vê "Todas agora" e "Ranking". Na Evolution, a
  mensageira descreve o menu em texto.
- Análises (2026-12-21, `apps/api/src/assistant-insights.ts`): como fecha o mês (projeção e
  quanto falta por dia), onde perdi produção (motivos, maiores paradas, microparadas), por que um
  dia variou (efeito das paradas contra o do ritmo), tendência semana a semana, turnos, melhores e
  piores horários, ranking entre cerâmicas e todas agora (visão do dono). Períodos de até 31 dias,
  só com dias fechados.

## Escolhidos para fazer (2026-12-21)

1. **Fechamento por turno** — quando o turno fecha ("Fecha após", 057): produção do turno, paradas,
   horário real de início, pausas e fim contra o cadastrado (aderência, 050).
2. ~~**Menu com botões**~~ feito (lista interativa, ver acima) — lista interativa com "Agora", "Ontem", "Paradas de hoje", "Semana",
   "Gráfico". Só dentro da janela de 24 h (mensagem interativa não é template).
3. **Avisos de manutenção** — desgaste da extrusora (`wear.ts`, 032/033): perda de rendimento da
   boquilha na semana. Semanal, para não virar ruído.
4. **Visão do dono** — sob demanda já existe ("Todas agora" e "Ranking"); falta o envio diário — só para usuários com **mais de uma cerâmica**: uma mensagem consolidada com
   todas as plantas, ranking e destaque da pior do dia, no lugar de uma mensagem por máquina.

Alertas fora da janela de 24 h são templates pagos: cada item proativo precisa de opt-in por
pessoa e de um limite por dia.

## O que um gestor analítico perguntaria (candidatos)

**Meta e fechamento do mês**
- "Vamos fechar o mês em quanto?" — projeção pelo ritmo dos dias produtivos.
- "Quanto preciso produzir por dia até o fim do mês para bater a meta?"
- "Em quantos dias do mês batemos a meta?"

**Onde se perde produção**
- "Com o que perdemos mais tempo este mês?" — Pareto das paradas (duração e quantidade).
- "Quantas paradas curtas tivemos ontem?" — microparadas somadas, que ninguém anota.
- "Quanto tempo perdemos com início atrasado e volta de pausa?" — aderência ao turno em minutos
  e em peças.
- "Por que ontem rendeu menos?" — explicação juntando paradas, ritmo por hora e turno.

**Tendência e comparação**
- "A produção está caindo?" — últimas 4 semanas, com a direção e o tamanho da variação.
- "Compara esta semana com a mesma semana do mês passado."
- "Qual foi o melhor e o pior dia do mês, e o que aconteceu neles?"
- "Qual turno rende mais?" / "A noite rende menos que o dia?"
- "Em que hora a linha rende mais?" — ritmo médio por hora do dia.

**Várias plantas (dono)**
- "Qual cerâmica teve o melhor aproveitamento na semana?" — ranking por % da meta e por
  disponibilidade.
- "Qual planta mais piorou em relação ao mês passado?"

**Saúde do equipamento e dos dados**
- "A boquilha da Capixaba precisa de troca?" — desgaste e tendência.
- "Alguma IHM está sem comunicar?" / "Teve buraco de dados hoje?"

**Argamassa**
- "Quanto misturamos e ensacamos hoje, e por que a diferença?" (reconciliação com causa).
- "Quanto de aditivo por tonelada esta semana?" / "Custo de insumos por saco."

**Rotina**
- Resumo executivo semanal na segunda de manhã (semana anterior × meta × semana retrasada).
