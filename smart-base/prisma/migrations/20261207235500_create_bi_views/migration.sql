-- Migração 4: Views e Materialized Views SQL para o Módulo de Business Intelligence (BI)
-- Utiliza CTEs, agregações condicionais e Window Functions (ROW_NUMBER, SUM OVER, AVG OVER, NTILE).

-- 1) View base enriquecida de pedidos (receita bruta, descontos, receita líquida, CMV, margem e ordem de compra do cliente)
CREATE OR REPLACE VIEW vw_bi_pedidos_enriquecidos AS
WITH itens_agg AS (
    SELECT
        ip.id_pedido,
        SUM(ip.quantidade)::INT AS total_itens,
        SUM(ip.quantidade * ip.preco_unitario)::NUMERIC(14,2) AS subtotal_itens,
        SUM(ip.quantidade * COALESCE(ip.custo_unitario, pr.custo_unitario, pr.preco * 0.65))::NUMERIC(14,2) AS cmv_total
    FROM item_pedido ip
    JOIN produto pr ON pr.id = ip.id_produto
    GROUP BY ip.id_pedido
)
SELECT
    p.id,
    p.id_usuario,
    u.nome AS cliente_nome,
    u.email AS cliente_email,
    u.cidade AS cliente_cidade,
    p.data,
    p.created_at,
    p.status::TEXT AS status,
    p.total::NUMERIC(14,2) AS valor_bruto,
    COALESCE(p.desconto, 0)::NUMERIC(14,2) AS desconto,
    CASE
        WHEN p.status IN ('CANCELADO', 'DEVOLVIDO') THEN 0::NUMERIC(14,2)
        ELSE GREATEST(p.total - COALESCE(p.desconto, 0), 0)::NUMERIC(14,2)
    END AS receita_liquida,
    COALESCE(ia.total_itens, 0) AS total_itens,
    CASE
        WHEN p.status IN ('CANCELADO', 'DEVOLVIDO') THEN 0::NUMERIC(14,2)
        ELSE COALESCE(ia.cmv_total, 0)::NUMERIC(14,2)
    END AS cmv,
    CASE
        WHEN p.status IN ('CANCELADO', 'DEVOLVIDO') THEN 0::NUMERIC(14,2)
        ELSE (GREATEST(p.total - COALESCE(p.desconto, 0), 0) - COALESCE(ia.cmv_total, 0))::NUMERIC(14,2)
    END AS margem_bruta,
    ROW_NUMBER() OVER (PARTITION BY p.id_usuario ORDER BY p.created_at ASC, p.id ASC) AS ordem_compra_cliente,
    p.data_pagamento,
    p.prazo_entrega,
    p.data_entrega
FROM pedido p
JOIN usuario u ON u.id = p.id_usuario
LEFT JOIN itens_agg ia ON ia.id_pedido = p.id;

-- 2) Materialized View de evolução diária de vendas com média móvel de 7 dias (Window Function)
DROP MATERIALIZED VIEW IF EXISTS mv_bi_vendas_diarias CASCADE;
CREATE MATERIALIZED VIEW mv_bi_vendas_diarias AS
WITH base_diaria AS (
    SELECT
        p.data AS dia,
        COUNT(*)::INT AS qtd_pedidos,
        COUNT(*) FILTER (WHERE p.status NOT IN ('CANCELADO', 'DEVOLVIDO'))::INT AS qtd_pedidos_validos,
        COUNT(*) FILTER (WHERE p.status IN ('CANCELADO', 'DEVOLVIDO'))::INT AS qtd_cancelados_devolvidos,
        COALESCE(SUM(p.valor_bruto), 0)::NUMERIC(14,2) AS faturamento_bruto,
        COALESCE(SUM(p.receita_liquida), 0)::NUMERIC(14,2) AS faturamento_liquido,
        COALESCE(SUM(p.margem_bruta), 0)::NUMERIC(14,2) AS margem_bruta,
        COALESCE(SUM(p.total_itens) FILTER (WHERE p.status NOT IN ('CANCELADO', 'DEVOLVIDO')), 0)::INT AS itens_vendidos
    FROM vw_bi_pedidos_enriquecidos p
    GROUP BY p.data
)
SELECT
    dia,
    qtd_pedidos,
    qtd_pedidos_validos,
    qtd_cancelados_devolvidos,
    faturamento_bruto,
    faturamento_liquido,
    margem_bruta,
    itens_vendidos,
    ROUND(
        AVG(faturamento_liquido) OVER (
            ORDER BY dia ASC
            ROWS BETWEEN 6 PRECEDING AND CURRENT ROW
        ),
        2
    )::NUMERIC(14,2) AS media_movel_7d
FROM base_diaria
ORDER BY dia ASC;

CREATE UNIQUE INDEX mv_bi_vendas_diarias_dia_idx ON mv_bi_vendas_diarias(dia);

-- 3) View global de Curva ABC (Pareto 80 / 15 / 5), giro e cobertura de estoque (90 dias de referência)
CREATE OR REPLACE VIEW vw_bi_curva_abc_estoque AS
WITH ref_data AS (
    SELECT COALESCE(MAX(data), CURRENT_DATE) AS max_dia FROM pedido
),
vendas_prod AS (
    SELECT
        pr.id AS id_produto,
        pr.sku,
        pr.nome,
        COALESCE(cat_pai.nome, cat.nome, 'Sem Categoria') AS categoria_raiz,
        COALESCE(cat.nome, 'Sem Subcategoria') AS subcategoria,
        pr.preco::NUMERIC(12,2) AS preco,
        COALESCE(pr.custo_unitario, pr.preco * 0.65)::NUMERIC(12,2) AS custo_unitario,
        pr.estoque,
        pr.estoque_minimo,
        COALESCE(SUM(ip.quantidade) FILTER (WHERE p.status NOT IN ('CANCELADO', 'DEVOLVIDO')), 0)::INT AS qtd_vendida_total,
        COALESCE(SUM(ip.quantidade * ip.preco_unitario) FILTER (WHERE p.status NOT IN ('CANCELADO', 'DEVOLVIDO')), 0)::NUMERIC(14,2) AS receita_total,
        COALESCE(SUM(ip.quantidade * (ip.preco_unitario - COALESCE(ip.custo_unitario, pr.custo_unitario, pr.preco * 0.65))) FILTER (WHERE p.status NOT IN ('CANCELADO', 'DEVOLVIDO')), 0)::NUMERIC(14,2) AS margem_total,
        COALESCE(SUM(ip.quantidade) FILTER (WHERE p.status NOT IN ('CANCELADO', 'DEVOLVIDO') AND p.data >= ((SELECT max_dia FROM ref_data) - INTERVAL '90 days')), 0)::INT AS qtd_vendida_90d,
        MAX(p.data) FILTER (WHERE p.status NOT IN ('CANCELADO', 'DEVOLVIDO')) AS ultima_venda
    FROM produto pr
    LEFT JOIN categoria cat ON cat.id = pr.id_categoria
    LEFT JOIN categoria cat_pai ON cat_pai.id = cat.id_pai
    LEFT JOIN item_pedido ip ON ip.id_produto = pr.id
    LEFT JOIN pedido p ON p.id = ip.id_pedido
    GROUP BY pr.id, pr.sku, pr.nome, cat_pai.nome, cat.nome, pr.preco, pr.custo_unitario, pr.estoque, pr.estoque_minimo
),
pareto AS (
    SELECT
        vp.*,
        (vp.estoque * vp.custo_unitario)::NUMERIC(14,2) AS capital_imobilizado,
        CASE
            WHEN vp.ultima_venda IS NULL THEN 999
            ELSE ((SELECT max_dia FROM ref_data) - vp.ultima_venda)::INT
        END AS dias_sem_venda,
        ROUND((vp.qtd_vendida_90d::NUMERIC / 90.0), 4) AS media_diaria_90d,
        SUM(vp.receita_total) OVER () AS receita_global,
        SUM(vp.receita_total) OVER (ORDER BY vp.receita_total DESC, vp.id_produto ASC) AS receita_acumulada
    FROM vendas_prod vp
)
SELECT
    id_produto,
    sku,
    nome,
    categoria_raiz,
    subcategoria,
    preco,
    custo_unitario,
    estoque,
    estoque_minimo,
    qtd_vendida_total,
    qtd_vendida_90d,
    receita_total,
    margem_total,
    capital_imobilizado,
    ultima_venda,
    dias_sem_venda,
    media_diaria_90d,
    CASE
        WHEN media_diaria_90d > 0 THEN ROUND(estoque::NUMERIC / media_diaria_90d, 1)
        ELSE NULL
    END AS cobertura_dias,
    CASE
        WHEN estoque > 0 THEN ROUND(qtd_vendida_90d::NUMERIC / estoque::NUMERIC, 2)
        ELSE 0
    END AS giro_90d,
    CASE
        WHEN receita_global > 0 THEN ROUND((receita_total / receita_global) * 100, 4)
        ELSE 0
    END AS participacao_pct,
    CASE
        WHEN receita_global > 0 THEN ROUND((receita_acumulada / receita_global) * 100, 2)
        ELSE 100
    END AS participacao_acumulada_pct,
    CASE
        WHEN receita_total = 0 THEN 'C'
        WHEN receita_global > 0 AND ((receita_acumulada - receita_total) / receita_global) < 0.80 THEN 'A'
        WHEN receita_global > 0 AND ((receita_acumulada - receita_total) / receita_global) < 0.95 THEN 'B'
        ELSE 'C'
    END AS classe_abc,
    GREATEST(CEIL(media_diaria_90d * 30)::INT - estoque, GREATEST(estoque_minimo - estoque, 0)) AS sugestao_reposicao
FROM pareto;

-- 4) Materialized View de Market Basket Analysis (pares de produtos comprados juntos com Suporte, Confiança e Lift)
DROP MATERIALIZED VIEW IF EXISTS mv_bi_market_basket CASCADE;
CREATE MATERIALIZED VIEW mv_bi_market_basket AS
WITH pedidos_validos AS (
    SELECT id FROM pedido WHERE status NOT IN ('CANCELADO', 'DEVOLVIDO')
),
total_ped AS (
    SELECT GREATEST(COUNT(*), 1)::NUMERIC AS n FROM pedidos_validos
),
itens_distintos AS (
    SELECT DISTINCT ip.id_pedido, ip.id_produto
    FROM item_pedido ip
    JOIN pedidos_validos pv ON pv.id = ip.id_pedido
),
freq_produto AS (
    SELECT id_produto, COUNT(*)::NUMERIC AS pedidos_com_produto
    FROM itens_distintos
    GROUP BY id_produto
),
pares AS (
    SELECT
        a.id_produto AS id_produto_a,
        b.id_produto AS id_produto_b,
        COUNT(*)::INT AS vezes_juntos
    FROM itens_distintos a
    JOIN itens_distintos b
      ON a.id_pedido = b.id_pedido
     AND a.id_produto < b.id_produto
    GROUP BY a.id_produto, b.id_produto
    HAVING COUNT(*) >= 2
)
SELECT
    pa.id_produto_a,
    pra.nome AS produto_a,
    pra.preco::NUMERIC(10,2) AS preco_a,
    pa.id_produto_b,
    prb.nome AS produto_b,
    prb.preco::NUMERIC(10,2) AS preco_b,
    pa.vezes_juntos,
    ROUND((pa.vezes_juntos::NUMERIC / tp.n) * 100, 3) AS suporte_pct,
    ROUND((pa.vezes_juntos::NUMERIC / fpa.pedidos_com_produto) * 100, 2) AS confianca_a_para_b_pct,
    ROUND((pa.vezes_juntos::NUMERIC / fpb.pedidos_com_produto) * 100, 2) AS confianca_b_para_a_pct,
    ROUND(
        (pa.vezes_juntos::NUMERIC / tp.n) /
        ((fpa.pedidos_com_produto / tp.n) * (fpb.pedidos_com_produto / tp.n)),
        2
    ) AS lift
FROM pares pa
CROSS JOIN total_ped tp
JOIN freq_produto fpa ON fpa.id_produto = pa.id_produto_a
JOIN freq_produto fpb ON fpb.id_produto = pa.id_produto_b
JOIN produto pra ON pra.id = pa.id_produto_a
JOIN produto prb ON prb.id = pa.id_produto_b
ORDER BY pa.vezes_juntos DESC, lift DESC;

CREATE UNIQUE INDEX mv_bi_market_basket_par_idx ON mv_bi_market_basket(id_produto_a, id_produto_b);

-- 5) View de Segmentação RFM com quintis via NTILE(5)
CREATE OR REPLACE VIEW vw_bi_clientes_rfm AS
WITH ref_data AS (
    SELECT COALESCE(MAX(data), CURRENT_DATE) AS max_dia FROM pedido
),
metricas_cliente AS (
    SELECT
        u.id AS id_usuario,
        u.nome,
        u.email,
        COALESCE(u.cidade, 'Não informada') AS cidade,
        u.created_at::DATE AS data_cadastro,
        COUNT(p.id) FILTER (WHERE p.status NOT IN ('CANCELADO', 'DEVOLVIDO'))::INT AS frequencia,
        COALESCE(SUM(p.receita_liquida), 0)::NUMERIC(14,2) AS valor_monetario,
        MAX(p.data) FILTER (WHERE p.status NOT IN ('CANCELADO', 'DEVOLVIDO')) AS ultima_compra,
        MIN(p.data) FILTER (WHERE p.status NOT IN ('CANCELADO', 'DEVOLVIDO')) AS primeira_compra
    FROM usuario u
    LEFT JOIN vw_bi_pedidos_enriquecidos p ON p.id_usuario = u.id
    WHERE u.papel = 'CLIENTE'
    GROUP BY u.id, u.nome, u.email, u.cidade, u.created_at
),
com_recencia AS (
    SELECT
        mc.*,
        CASE
            WHEN mc.ultima_compra IS NULL THEN 999
            ELSE GREATEST(((SELECT max_dia FROM ref_data) - mc.ultima_compra)::INT, 0)
        END AS recencia_dias
    FROM metricas_cliente mc
    WHERE mc.frequencia > 0
),
quintis AS (
    SELECT
        cr.*,
        -- Menor recência = melhor nota (5)
        (6 - NTILE(5) OVER (ORDER BY cr.recencia_dias ASC, cr.valor_monetario DESC))::INT AS r_score,
        NTILE(5) OVER (ORDER BY cr.frequencia ASC, cr.valor_monetario ASC)::INT AS f_score,
        NTILE(5) OVER (ORDER BY cr.valor_monetario ASC, cr.frequencia ASC)::INT AS m_score
    FROM com_recencia cr
)
SELECT
    id_usuario,
    nome,
    email,
    cidade,
    data_cadastro,
    primeira_compra,
    ultima_compra,
    recencia_dias,
    frequencia,
    valor_monetario AS ltv,
    ROUND(valor_monetario / GREATEST(frequencia, 1), 2)::NUMERIC(12,2) AS ticket_medio,
    r_score,
    f_score,
    m_score,
    (r_score * 100 + f_score * 10 + m_score) AS rfm_codigo,
    CASE
        WHEN r_score >= 4 AND f_score >= 4 AND m_score >= 4 THEN 'Campeões'
        WHEN r_score >= 4 AND f_score <= 2 THEN 'Novos'
        WHEN r_score >= 3 AND f_score >= 3 THEN 'Leais'
        WHEN r_score <= 2 AND (f_score >= 3 OR m_score >= 3) THEN 'Em risco'
        ELSE 'Hibernando'
    END AS segmento
FROM quintis;

-- 6) View de Análise de Coorte Mensal (Retenção por mês da primeira compra)
CREATE OR REPLACE VIEW vw_bi_coorte_mensal AS
WITH compras_validas AS (
    SELECT
        id_usuario,
        DATE_TRUNC('month', data)::DATE AS mes_compra
    FROM pedido
    WHERE status NOT IN ('CANCELADO', 'DEVOLVIDO')
    GROUP BY id_usuario, DATE_TRUNC('month', data)::DATE
),
primeira AS (
    SELECT
        id_usuario,
        MIN(mes_compra) AS mes_coorte
    FROM compras_validas
    GROUP BY id_usuario
),
tamanho_coorte AS (
    SELECT
        mes_coorte,
        COUNT(*)::INT AS total_clientes
    FROM primeira
    GROUP BY mes_coorte
),
atividade AS (
    SELECT
        pr.mes_coorte,
        ((EXTRACT(YEAR FROM cv.mes_compra) - EXTRACT(YEAR FROM pr.mes_coorte)) * 12
         + (EXTRACT(MONTH FROM cv.mes_compra) - EXTRACT(MONTH FROM pr.mes_coorte)))::INT AS indice_mes,
        COUNT(DISTINCT cv.id_usuario)::INT AS clientes_ativos
    FROM compras_validas cv
    JOIN primeira pr ON pr.id_usuario = cv.id_usuario
    GROUP BY pr.mes_coorte, indice_mes
)
SELECT
    TO_CHAR(a.mes_coorte, 'YYYY-MM') AS coorte,
    a.mes_coorte,
    tc.total_clientes AS tamanho_coorte,
    a.indice_mes,
    a.clientes_ativos,
    ROUND((a.clientes_ativos::NUMERIC / GREATEST(tc.total_clientes, 1)) * 100, 1) AS retencao_pct
FROM atividade a
JOIN tamanho_coorte tc ON tc.mes_coorte = a.mes_coorte
ORDER BY a.mes_coorte ASC, a.indice_mes ASC;

-- 7) View de Pós-Venda, SLA e Taxa de Defeito por Produto
CREATE OR REPLACE VIEW vw_bi_suporte_produtos AS
WITH vendas_por_prod AS (
    SELECT
        ip.id_produto,
        COALESCE(SUM(ip.quantidade) FILTER (WHERE p.status NOT IN ('CANCELADO', 'DEVOLVIDO')), 0)::INT AS unidades_vendidas,
        COUNT(DISTINCT p.id) FILTER (WHERE p.status IN ('CANCELADO', 'DEVOLVIDO'))::INT AS pedidos_cancelados_devolvidos,
        COUNT(DISTINCT p.id)::INT AS total_pedidos_produto
    FROM item_pedido ip
    JOIN pedido p ON p.id = ip.id_pedido
    GROUP BY ip.id_produto
),
chamados_por_prod AS (
    SELECT
        cs.id_produto,
        COUNT(*)::INT AS total_chamados,
        COUNT(*) FILTER (WHERE cs.status IN ('ABERTO', 'EM_ANDAMENTO', 'AGUARDANDO_CLIENTE'))::INT AS chamados_abertos,
        ROUND(AVG(EXTRACT(EPOCH FROM (cs.primeira_resposta_em - cs.created_at)) / 3600.0)::NUMERIC, 2) AS tmr_primeira_resposta_h,
        ROUND(AVG(EXTRACT(EPOCH FROM (cs.resolvido_em - cs.created_at)) / 3600.0)::NUMERIC, 2) AS tmr_resolucao_h
    FROM chamado_suporte cs
    WHERE cs.id_produto IS NOT NULL
    GROUP BY cs.id_produto
)
SELECT
    pr.id AS id_produto,
    pr.sku,
    pr.nome,
    COALESCE(cat_pai.nome, cat.nome, 'Sem Categoria') AS categoria_raiz,
    COALESCE(vp.unidades_vendidas, 0) AS unidades_vendidas,
    COALESCE(cp.total_chamados, 0) AS total_chamados,
    COALESCE(cp.chamados_abertos, 0) AS chamados_abertos,
    COALESCE(vp.pedidos_cancelados_devolvidos, 0) AS pedidos_cancelados_devolvidos,
    COALESCE(vp.total_pedidos_produto, 0) AS total_pedidos_produto,
    CASE
        WHEN COALESCE(vp.unidades_vendidas, 0) > 0
        THEN ROUND((COALESCE(cp.total_chamados, 0)::NUMERIC / vp.unidades_vendidas::NUMERIC) * 100, 2)
        ELSE 0
    END AS taxa_defeito_pct,
    CASE
        WHEN COALESCE(vp.total_pedidos_produto, 0) > 0
        THEN ROUND((COALESCE(vp.pedidos_cancelados_devolvidos, 0)::NUMERIC / vp.total_pedidos_produto::NUMERIC) * 100, 2)
        ELSE 0
    END AS taxa_cancelamento_prod_pct,
    cp.tmr_primeira_resposta_h,
    cp.tmr_resolucao_h
FROM produto pr
LEFT JOIN categoria cat ON cat.id = pr.id_categoria
LEFT JOIN categoria cat_pai ON cat_pai.id = cat.id_pai
LEFT JOIN vendas_por_prod vp ON vp.id_produto = pr.id
LEFT JOIN chamados_por_prod cp ON cp.id_produto = pr.id
WHERE COALESCE(cp.total_chamados, 0) > 0 OR COALESCE(vp.unidades_vendidas, 0) > 0;
