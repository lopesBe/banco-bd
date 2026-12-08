# Documentação de Métricas de Business Intelligence — Smart-Base

Este documento descreve a definição de negócio, a fórmula matemática e a consulta SQL real (PostgreSQL 16 + `pgvector`) de cada indicador implementado no módulo administrativo de Business Intelligence.

---

## 1. Arquitetura Analítica no PostgreSQL

Para garantir performance sub-segundo em agregações de milhares de pedidos, itens e chamados, a camada analítica combina:
- **Views transacionais em tempo real**:
  - `vw_bi_pedidos_enriquecidos`: unifica pedidos, clientes, descontos, receita líquida, CMV, margem bruta e ordem de compra do cliente (`ROW_NUMBER()`).
  - `vw_bi_curva_abc_estoque`: classificação Pareto ABC (`SUM() OVER`), dias sem venda, giro de 90 dias, cobertura em dias, capital imobilizado e sugestão de reposição.
  - `vw_bi_clientes_rfm`: quintis de Recência, Frequência e Valor Monetário via `NTILE(5) OVER (...)`.
  - `vw_bi_coorte_mensal`: retenção longitudinal por safra de aquisição (`DATE_TRUNC('month', ...)`).
  - `vw_bi_suporte_produtos`: SLA por prioridade, taxa de defeito por produto e correlação com cancelamentos/devoluções.
- **Materialized Views (pré-agregadas com índices únicos)**:
  - `mv_bi_vendas_diarias`: evolução diária com média móvel de 7 dias.
  - `mv_bi_market_basket`: pares de produtos comprados juntos com Suporte, Confiança e Lift.

---

## 2. KPIs Executivos (Topo do Dashboard)

Todos os KPIs calculam automaticamente a comparação percentual contra o **período imediatamente anterior de mesma duração**:

$$\text{Variação (\%)} = \frac{\text{Valor}_{\text{atual}} - \text{Valor}_{\text{anterior}}}{|\text{Valor}_{\text{anterior}}|} \times 100$$

### 2.1 Faturamento Bruto
- **Definição:** Soma total dos itens pedidos no período antes de descontos, cancelamentos ou devoluções.
- **Fórmula:** $\sum (\text{quantidade} \times \text{preço\_unitário})$
- **SQL:**
  ```sql
  SELECT COALESCE(SUM(valor_bruto), 0) AS faturamento_bruto
  FROM vw_bi_pedidos_enriquecidos
  WHERE data BETWEEN :inicio AND :fim;
  ```

### 2.2 Faturamento Líquido
- **Definição:** Receita efetivamente retida pela loja, excluindo pedidos com status `CANCELADO` ou `DEVOLVIDO` e deduzindo descontos promocionais.
- **Fórmula:** $\sum_{\text{status} \notin \{\text{CANCELADO, DEVOLVIDO}\}} \max(\text{total} - \text{desconto}, 0)$
- **SQL:**
  ```sql
  SELECT COALESCE(SUM(receita_liquida), 0) AS faturamento_liquido
  FROM vw_bi_pedidos_enriquecidos
  WHERE data BETWEEN :inicio AND :fim;
  ```

### 2.3 Nº de Pedidos e Taxa de Cancelamento / Devolução
- **Definição:** Volume total de pedidos captados e percentual perdido por cancelamento ou devolução pós-venda.
- **Fórmula:** $\text{Taxa Cancel./Dev. (\%)} = \frac{\text{Pedidos Cancelados ou Devolvidos}}{\text{Total de Pedidos}} \times 100$
- **SQL:**
  ```sql
  SELECT
      COUNT(*) AS num_pedidos,
      ROUND((COUNT(*) FILTER (WHERE status IN ('CANCELADO', 'DEVOLVIDO'))::NUMERIC
             / GREATEST(COUNT(*), 1)) * 100, 2) AS taxa_cancelamento_pct
  FROM pedido
  WHERE data BETWEEN :inicio AND :fim;
  ```

### 2.4 Ticket Médio e Itens por Pedido
- **Definição:** Gasto médio líquido e tamanho médio da cesta por pedido válido.
- **Fórmulas:**
  - $\text{Ticket Médio} = \frac{\text{Faturamento Líquido}}{\text{Pedidos Válidos}}$
  - $\text{Itens por Pedido} = \frac{\sum \text{Quantidade de Itens Válidos}}{\text{Pedidos Válidos}}$
- **SQL:**
  ```sql
  SELECT
      ROUND(SUM(receita_liquida) / GREATEST(COUNT(*), 1), 2) AS ticket_medio,
      ROUND(SUM(total_itens)::NUMERIC / GREATEST(COUNT(*), 1), 2) AS itens_por_pedido
  FROM vw_bi_pedidos_enriquecidos
  WHERE status NOT IN ('CANCELADO', 'DEVOLVIDO')
    AND data BETWEEN :inicio AND :fim;
  ```

### 2.5 Margem Bruta (R$ e %)
- **Definição:** Lucro bruto comercial após deduzir o Custo da Mercadoria Vendida (`custo_unitario` congelado no item do pedido).
- **Fórmulas:**
  - $\text{Margem Bruta (R\$)} = \text{Faturamento Líquido} - \text{CMV}$
  - $\text{Margem Bruta (\%)} = \frac{\text{Margem Bruta (R\$)}}{\text{Faturamento Líquido}} \times 100$
- **SQL:**
  ```sql
  SELECT
      SUM(margem_bruta) AS margem_bruta_rs,
      ROUND((SUM(margem_bruta) / GREATEST(SUM(receita_liquida), 1)) * 100, 2) AS margem_bruta_pct
  FROM vw_bi_pedidos_enriquecidos
  WHERE status NOT IN ('CANCELADO', 'DEVOLVIDO')
    AND data BETWEEN :inicio AND :fim;
  ```

### 2.6 Novos Clientes vs. Recorrentes e Taxa de Recompra
- **Definição:** Separa compradores cuja 1ª compra histórica ocorreu dentro do período (*Novos*) daqueles que já haviam comprado antes (*Recorrentes*), além da proporção de clientes com recompra.
- **SQL:**
  ```sql
  WITH primeira_global AS (
      SELECT id_usuario, MIN(data) AS data_primeira
      FROM pedido
      WHERE status NOT IN ('CANCELADO', 'DEVOLVIDO')
      GROUP BY id_usuario
  ),
  ativos AS (
      SELECT p.id_usuario, COUNT(*) AS compras_periodo, pg.data_primeira
      FROM pedido p
      JOIN primeira_global pg ON pg.id_usuario = p.id_usuario
      WHERE p.status NOT IN ('CANCELADO', 'DEVOLVIDO')
        AND p.data BETWEEN :inicio AND :fim
      GROUP BY p.id_usuario, pg.data_primeira
  )
  SELECT
      COUNT(*) FILTER (WHERE data_primeira BETWEEN :inicio AND :fim) AS clientes_novos,
      COUNT(*) FILTER (WHERE data_primeira < :inicio) AS clientes_recorrentes,
      ROUND((COUNT(*) FILTER (WHERE compras_periodo >= 2 OR data_primeira < :inicio)::NUMERIC
             / GREATEST(COUNT(*), 1)) * 100, 2) AS taxa_recompra_pct
  FROM ativos;
  ```

---

## 3. Vendas e Receita

### 3.1 Evolução Temporal com Média Móvel de 7 Dias
- **Definição:** Série histórica suavizada por janela deslizante de 7 períodos (`Window Function`) para eliminar ruído diário.
- **SQL (`mv_bi_vendas_diarias`):**
  ```sql
  SELECT
      dia,
      faturamento_liquido,
      margem_bruta,
      ROUND(
          AVG(faturamento_liquido) OVER (
              ORDER BY dia ASC
              ROWS BETWEEN 6 PRECEDING AND CURRENT ROW
          ), 2
      ) AS media_movel_7d
  FROM mv_bi_vendas_diarias
  WHERE dia BETWEEN :inicio AND :fim;
  ```

### 3.2 Mapa de Calor (Dia da Semana × Hora)
- **Definição:** Matriz de concentração de pedidos válidos para orientar disparos de campanhas e promoções relâmpago.
- **SQL:**
  ```sql
  SELECT
      EXTRACT(DOW FROM created_at)::INT AS dia_semana,
      EXTRACT(HOUR FROM created_at)::INT AS hora,
      COUNT(*)::INT AS pedidos,
      SUM(total - COALESCE(desconto, 0)) AS receita
  FROM pedido
  WHERE status NOT IN ('CANCELADO', 'DEVOLVIDO')
    AND data BETWEEN :inicio AND :fim
  GROUP BY dia_semana, hora
  ORDER BY dia_semana, hora;
  ```

### 3.3 Sazonalidade Mensal e Projeção do Próximo Mês
- **Definição:** Série histórica mensal de 15 meses com estimativa para o próximo mês combinando **Regressão Linear** ($y = a + bx$) sobre os meses fechados (55%) e **Média Móvel Ponderada** dos últimos 3 meses fechados com pesos $(3, 2, 1)$ (45%).

---

## 4. Produtos, Estoque e Market Basket

### 4.1 Curva ABC (Gráfico de Pareto 80 / 15 / 5)
- **Definição:** Classifica o portfólio conforme sua contribuição acumulada para a receita:
  - **Classe A:** até 80% da receita acumulada.
  - **Classe B:** de 80% a 95% da receita acumulada (15%).
  - **Classe C:** últimos 5% da receita ou itens sem venda.
- **SQL (`vw_bi_curva_abc_estoque`):**
  ```sql
  SELECT
      sku, nome, receita_total, participacao_acumulada_pct,
      CASE
          WHEN receita_total = 0 THEN 'C'
          WHEN ((receita_acumulada - receita_total) / receita_global) < 0.80 THEN 'A'
          WHEN ((receita_acumulada - receita_total) / receita_global) < 0.95 THEN 'B'
          ELSE 'C'
      END AS classe_abc
  FROM pareto;
  ```

### 4.2 Giro de Estoque, Cobertura em Dias, Ruptura Iminente e Capital Imobilizado
- **Fórmulas:**
  - $\text{Média Diária (90d)} = \frac{\text{Unidades Vendidas nos últimos 90 dias}}{90}$
  - $\text{Cobertura (dias)} = \frac{\text{Estoque Atual}}{\text{Média Diária (90d)}}$ *(Alerta de ruptura quando $< 7\text{ dias}$)*
  - $\text{Sugestão de Reposição (30d)} = \max(\lceil \text{Média Diária} \times 30 \rceil - \text{Estoque Atual}, \text{Estoque Mínimo} - \text{Estoque Atual}, 0)$
  - $\text{Capital Imobilizado (R\$)} = \text{Estoque Atual} \times \text{Custo Unitário}$

### 4.3 Market Basket Analysis (Cross-Sell)
- **Fórmulas para o par $(A, B)$:**
  - $\text{Suporte}(A, B) = \frac{\text{Pedidos contendo } A \text{ e } B}{\text{Total de Pedidos Válidos}}$
  - $\text{Confiança}(A \rightarrow B) = \frac{\text{Pedidos contendo } A \text{ e } B}{\text{Pedidos contendo } A}$
  - $\text{Lift}(A, B) = \frac{\text{Suporte}(A, B)}{\text{Suporte}(A) \times \text{Suporte}(B)}$ *(Lift $> 1$ indica associação positiva acima do acaso)*
- **SQL (`mv_bi_market_basket`):**
  ```sql
  SELECT produto_a, produto_b, vezes_juntos, suporte_pct, confianca_a_para_b_pct, lift
  FROM mv_bi_market_basket
  ORDER BY vezes_juntos DESC, lift DESC
  LIMIT 15;
  ```

---

## 5. Clientes (RFM, LTV/CAC e Coorte Mensal)

### 5.1 Segmentação RFM com Quintis (`NTILE(5)`)
- **Definição:** Pontua cada cliente comprador de 1 a 5 em:
  - **R (Recência):** menor número de dias desde a última compra recebe nota `5`.
  - **F (Frequência):** maior número de pedidos válidos recebe nota `5`.
  - **M (Monetário / LTV):** maior receita líquida acumulada recebe nota `5`.
- **Regras de Segmento:**
  - **Campeões:** $R \ge 4$, $F \ge 4$ e $M \ge 4$
  - **Novos:** $R \ge 4$ e $F \le 2$
  - **Leais:** $R \ge 3$ e $F \ge 3$ (exceto Campeões)
  - **Em risco:** $R \le 2$ e ($F \ge 3$ ou $M \ge 3$)
  - **Hibernando:** demais clientes com baixa recência e baixa frequência.
- **SQL (`vw_bi_clientes_rfm`):**
  ```sql
  SELECT
      (6 - NTILE(5) OVER (ORDER BY recencia_dias ASC, valor_monetario DESC)) AS r_score,
      NTILE(5) OVER (ORDER BY frequencia ASC, valor_monetario ASC) AS f_score,
      NTILE(5) OVER (ORDER BY valor_monetario ASC, frequencia ASC) AS m_score
  FROM com_recencia;
  ```

### 5.2 Relação LTV / CAC
- **Fórmula:** $\text{Índice LTV/CAC} = \frac{\text{LTV Médio Global}}{\text{CAC Editável}}$ *(Referência saudável de e-commerce: $\ge 3{,}0\text{x}$)*.

### 5.3 Análise de Coorte Mensal (Retenção)
- **Fórmula:** $\text{Retenção}_{s, m} (\%) = \frac{\text{Clientes da safra } s \text{ ativos no mês } s + m}{\text{Total de clientes adquiridos na safra } s} \times 100$
- **SQL:** `SELECT * FROM vw_bi_coorte_mensal WHERE indice_mes <= 11;`

---

## 6. Pós-Venda, Suporte e Agrupamento Semântico (`pgvector`)

### 6.1 SLA de Primeira Resposta e Resolução
- **Metas por Prioridade:**
  - `URGENTE`: 1ª resposta até **4h** | Resolução até **12h**
  - `ALTA`: 1ª resposta até **8h** | Resolução até **24h**
  - `MEDIA`: 1ª resposta até **16h** | Resolução até **48h**
  - `BAIXA`: 1ª resposta até **24h** | Resolução até **72h**
- **SQL:** `AVG(EXTRACT(EPOCH FROM (resolvido_em - created_at)) / 3600.0)` e proporção dentro da meta com `FILTER (WHERE ...)`.

### 6.2 Taxa de Defeito por Produto e Correlação com Cancelamentos
- **Fórmulas:**
  - $\text{Taxa de Defeito (\%)} = \frac{\text{Chamados vinculados ao produto}}{\text{Unidades vendidas do produto}} \times 100$
  - $\text{Correlação Linear de Pearson } (r) = \texttt{CORR}(\text{taxa\_defeito\_pct}, \text{taxa\_cancelamento\_prod\_pct})$

### 6.3 Agrupamento Semântico de Problemas com `pgvector`
- **Definição:** Utiliza os vetores de 384 dimensões (`Xenova/all-MiniLM-L6-v2`) armazenados em `chamado_suporte.embedding` e o operador de distância de cosseno `<=>` do `pgvector` para medir a coesão semântica de cada cluster de reclamações:
- **SQL:**
  ```sql
  SELECT
      f.tema,
      COUNT(*) AS quantidade,
      ROUND(AVG(1 - (f.embedding <=> a.emb_ancora))::NUMERIC, 3) AS similaridade_media_pgvector
  FROM filtrados f
  JOIN ancoras a ON a.tema = f.tema
  GROUP BY f.tema
  ORDER BY quantidade DESC;
  ```
