package com.loja.dao;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.sql.Connection;
import java.sql.Date;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * DAO analítico de Business Intelligence e gestão administrativa estendida (Suporte, Categorias e Estoque).
 * Todas as consultas utilizam SQL real no PostgreSQL 16 (CTEs, Window Functions, Views, Materialized Views e pgvector).
 */
public class BiDAO {

    public record PeriodoFiltro(LocalDate inicio, LocalDate fim, LocalDate inicioAnterior, LocalDate fimAnterior, String categoria) {
        public long dias() {
            return Math.max(1, ChronoUnit.DAYS.between(inicio, fim) + 1);
        }
    }

    public PeriodoFiltro resolverPeriodo(String periodo, String inicioStr, String fimStr, String categoria) throws SQLException {
        LocalDate refMax = obterDataReferencia();
        LocalDate inicio;
        LocalDate fim = refMax;

        String p = (periodo == null || periodo.isBlank()) ? "30d" : periodo.trim().toLowerCase();
        switch (p) {
            case "hoje" -> inicio = refMax;
            case "7d" -> inicio = refMax.minusDays(6);
            case "30d" -> inicio = refMax.minusDays(29);
            case "90d" -> inicio = refMax.minusDays(89);
            case "ano" -> inicio = refMax.minusDays(364);
            case "personalizado" -> {
                inicio = (inicioStr != null && !inicioStr.isBlank()) ? LocalDate.parse(inicioStr.trim()) : refMax.minusDays(29);
                fim = (fimStr != null && !fimStr.isBlank()) ? LocalDate.parse(fimStr.trim()) : refMax;
                if (fim.isBefore(inicio)) {
                    LocalDate tmp = inicio;
                    inicio = fim;
                    fim = tmp;
                }
            }
            default -> inicio = refMax.minusDays(29);
        }

        long dias = Math.max(1, ChronoUnit.DAYS.between(inicio, fim) + 1);
        LocalDate fimAnt = inicio.minusDays(1);
        LocalDate iniAnt = fimAnt.minusDays(dias - 1);
        String catLimpa = (categoria != null && !categoria.isBlank() && !"todas".equalsIgnoreCase(categoria.trim()))
                ? categoria.trim()
                : null;
        return new PeriodoFiltro(inicio, fim, iniAnt, fimAnt, catLimpa);
    }

    private LocalDate obterDataReferencia() throws SQLException {
        String sql = "SELECT COALESCE(MAX(data), CURRENT_DATE) AS max_data FROM pedido";
        try (Connection conn = ConnectionFactory.getConnection();
             Statement stmt = conn.createStatement();
             ResultSet rs = stmt.executeQuery(sql)) {
            if (rs.next()) {
                Date d = rs.getDate("max_data");
                if (d != null) {
                    return d.toLocalDate();
                }
            }
        }
        return LocalDate.now();
    }

    // =========================================================================
    // 2.1 KPIs NO TOPO (com comparação automática vs período anterior)
    // =========================================================================
    public Map<String, Object> obterKpis(PeriodoFiltro pf) throws SQLException {
        try (Connection conn = ConnectionFactory.getConnection()) {
            Map<String, Double> atual = calcularBlocoKpi(conn, pf.inicio(), pf.fim(), pf.categoria());
            Map<String, Double> anterior = calcularBlocoKpi(conn, pf.inicioAnterior(), pf.fimAnterior(), pf.categoria());

            Map<String, Object> resultado = new LinkedHashMap<>();
            resultado.put("periodo", mapaPeriodo(pf));

            Map<String, Object> cards = new LinkedHashMap<>();
            for (String chave : atual.keySet()) {
                double vAtual = atual.getOrDefault(chave, 0.0);
                double vAnt = anterior.getOrDefault(chave, 0.0);
                double variacaoPct = (Math.abs(vAnt) < 0.0001)
                        ? (vAtual > 0 ? 100.0 : 0.0)
                        : arredondar(((vAtual - vAnt) / Math.abs(vAnt)) * 100.0, 2);

                Map<String, Object> item = new LinkedHashMap<>();
                item.put("atual", arredondar(vAtual, 2));
                item.put("anterior", arredondar(vAnt, 2));
                item.put("variacaoPct", variacaoPct);
                cards.put(chave, item);
            }
            resultado.put("kpis", cards);
            return resultado;
        }
    }

    private Map<String, Double> calcularBlocoKpi(Connection conn, LocalDate ini, LocalDate fim, String categoriaRaiz) throws SQLException {
        String sql = """
                WITH itens_filtrados AS (
                    SELECT
                        p.id AS id_pedido,
                        p.id_usuario,
                        p.data,
                        p.status::TEXT AS status,
                        p.total AS total_pedido,
                        COALESCE(p.desconto, 0) AS desconto_pedido,
                        ip.quantidade,
                        ip.preco_unitario,
                        COALESCE(ip.custo_unitario, pr.custo_unitario, pr.preco * 0.65) AS custo_unit,
                        COALESCE(cat_pai.nome, cat.nome, 'Sem Categoria') AS cat_raiz
                    FROM pedido p
                    JOIN item_pedido ip ON ip.id_pedido = p.id
                    JOIN produto pr ON pr.id = ip.id_produto
                    LEFT JOIN categoria cat ON cat.id = pr.id_categoria
                    LEFT JOIN categoria cat_pai ON cat_pai.id = cat.id_pai
                    WHERE p.data BETWEEN ? AND ?
                      AND (? IS NULL OR COALESCE(cat_pai.nome, cat.nome, 'Sem Categoria') = ?)
                ),
                pedidos_agregados AS (
                    SELECT
                        id_pedido,
                        id_usuario,
                        data,
                        status,
                        SUM(quantidade * preco_unitario) AS bruto_itens,
                        CASE
                            WHEN MAX(total_pedido) > 0
                            THEN MAX(desconto_pedido) * (SUM(quantidade * preco_unitario) / MAX(total_pedido))
                            ELSE 0
                        END AS desconto_proporcional,
                        SUM(quantidade) AS qtd_itens,
                        SUM(quantidade * custo_unit) AS cmv_itens
                    FROM itens_filtrados
                    GROUP BY id_pedido, id_usuario, data, status
                ),
                primeira_compra_global AS (
                    SELECT id_usuario, MIN(data) AS data_primeira
                    FROM pedido
                    WHERE status NOT IN ('CANCELADO', 'DEVOLVIDO')
                    GROUP BY id_usuario
                ),
                clientes_periodo AS (
                    SELECT
                        pa.id_usuario,
                        COUNT(*) FILTER (WHERE pa.status NOT IN ('CANCELADO', 'DEVOLVIDO')) AS compras_no_periodo,
                        pcg.data_primeira
                    FROM pedidos_agregados pa
                    LEFT JOIN primeira_compra_global pcg ON pcg.id_usuario = pa.id_usuario
                    WHERE pa.status NOT IN ('CANCELADO', 'DEVOLVIDO')
                    GROUP BY pa.id_usuario, pcg.data_primeira
                ),
                chamados_periodo AS (
                    SELECT
                        COUNT(*) FILTER (WHERE cs.status IN ('ABERTO', 'EM_ANDAMENTO', 'AGUARDANDO_CLIENTE')) AS abertos
                    FROM chamado_suporte cs
                    LEFT JOIN categoria cat ON cat.id = cs.id_categoria
                    LEFT JOIN categoria cat_pai ON cat_pai.id = cat.id_pai
                    WHERE cs.created_at::DATE BETWEEN ? AND ?
                      AND (? IS NULL OR COALESCE(cat_pai.nome, cat.nome, 'Sem Categoria') = ?)
                )
                SELECT
                    COALESCE(SUM(pa.bruto_itens), 0) AS faturamento_bruto,
                    COALESCE(SUM(GREATEST(pa.bruto_itens - pa.desconto_proporcional, 0)) FILTER (WHERE pa.status NOT IN ('CANCELADO', 'DEVOLVIDO')), 0) AS faturamento_liquido,
                    COUNT(*)::INT AS num_pedidos,
                    COUNT(*) FILTER (WHERE pa.status NOT IN ('CANCELADO', 'DEVOLVIDO'))::INT AS pedidos_validos,
                    COUNT(*) FILTER (WHERE pa.status IN ('CANCELADO', 'DEVOLVIDO'))::INT AS pedidos_cancelados,
                    COALESCE(SUM(pa.qtd_itens) FILTER (WHERE pa.status NOT IN ('CANCELADO', 'DEVOLVIDO')), 0) AS total_itens_validos,
                    COALESCE(SUM(GREATEST(pa.bruto_itens - pa.desconto_proporcional, 0) - pa.cmv_itens) FILTER (WHERE pa.status NOT IN ('CANCELADO', 'DEVOLVIDO')), 0) AS margem_bruta_rs,
                    (SELECT COUNT(*) FROM clientes_periodo WHERE data_primeira BETWEEN ? AND ?) AS clientes_novos,
                    (SELECT COUNT(*) FROM clientes_periodo WHERE data_primeira < ?) AS clientes_recorrentes,
                    (SELECT COUNT(*) FROM clientes_periodo) AS clientes_ativos,
                    (SELECT COUNT(*) FROM clientes_periodo WHERE compras_no_periodo >= 2 OR data_primeira < ?) AS clientes_recompra,
                    (SELECT abertos FROM chamados_periodo) AS chamados_abertos
                FROM pedidos_agregados pa
                """;

        Map<String, Double> m = new LinkedHashMap<>();
        try (PreparedStatement stmt = conn.prepareStatement(sql)) {
            Date dIni = Date.valueOf(ini);
            Date dFim = Date.valueOf(fim);
            stmt.setDate(1, dIni);
            stmt.setDate(2, dFim);
            stmt.setString(3, categoriaRaiz);
            stmt.setString(4, categoriaRaiz);
            stmt.setDate(5, dIni);
            stmt.setDate(6, dFim);
            stmt.setString(7, categoriaRaiz);
            stmt.setString(8, categoriaRaiz);
            stmt.setDate(9, dIni);
            stmt.setDate(10, dFim);
            stmt.setDate(11, dIni);
            stmt.setDate(12, dIni);

            try (ResultSet rs = stmt.executeQuery()) {
                if (rs.next()) {
                    double bruto = rs.getDouble("faturamento_bruto");
                    double liquido = rs.getDouble("faturamento_liquido");
                    int numPedidos = rs.getInt("num_pedidos");
                    int validos = rs.getInt("pedidos_validos");
                    int cancelados = rs.getInt("pedidos_cancelados");
                    double itensValidos = rs.getDouble("total_itens_validos");
                    double margemRs = rs.getDouble("margem_bruta_rs");
                    double novos = rs.getDouble("clientes_novos");
                    double recorrentes = rs.getDouble("clientes_recorrentes");
                    double ativos = rs.getDouble("clientes_ativos");
                    double recompra = rs.getDouble("clientes_recompra");
                    double chamadosAbertos = rs.getDouble("chamados_abertos");

                    double ticketMedio = validos > 0 ? liquido / validos : 0.0;
                    double itensPorPedido = validos > 0 ? itensValidos / validos : 0.0;
                    double margemPct = liquido > 0 ? (margemRs / liquido) * 100.0 : 0.0;
                    double taxaCancelamento = numPedidos > 0 ? ((double) cancelados / numPedidos) * 100.0 : 0.0;
                    double taxaRecompra = ativos > 0 ? (recompra / ativos) * 100.0 : 0.0;

                    m.put("faturamentoBruto", bruto);
                    m.put("faturamentoLiquido", liquido);
                    m.put("numPedidos", (double) numPedidos);
                    m.put("pedidosValidos", (double) validos);
                    m.put("ticketMedio", ticketMedio);
                    m.put("itensPorPedido", itensPorPedido);
                    m.put("margemBrutaRs", margemRs);
                    m.put("margemBrutaPct", margemPct);
                    m.put("taxaCancelamentoPct", taxaCancelamento);
                    m.put("clientesNovos", novos);
                    m.put("clientesRecorrentes", recorrentes);
                    m.put("taxaRecompraPct", taxaRecompra);
                    m.put("chamadosAbertos", chamadosAbertos);
                }
            }
        }
        return m;
    }

    // =========================================================================
    // 2.2 VENDAS E RECEITA
    // =========================================================================
    public Map<String, Object> obterAnaliseVendas(PeriodoFiltro pf, String granularidade) throws SQLException {
        try (Connection conn = ConnectionFactory.getConnection()) {
            Map<String, Object> resp = new LinkedHashMap<>();
            resp.put("periodo", mapaPeriodo(pf));
            resp.put("evolucao", consultarEvolucaoVendas(conn, pf, granularidade));
            resp.put("mapaCalor", consultarMapaCalorDiaHora(conn, pf));
            resp.put("porCategoria", consultarVendasPorCategoria(conn, pf));
            resp.put("porSubcategoria", consultarVendasPorSubcategoria(conn, pf));
            resp.put("sazonalidadeProjecao", consultarSazonalidadeEProjecao(conn, pf.categoria()));
            return resp;
        }
    }

    private List<Map<String, Object>> consultarEvolucaoVendas(Connection conn, PeriodoFiltro pf, String granularidade) throws SQLException {
        String g = (granularidade == null) ? "diaria" : granularidade.trim().toLowerCase();
        if (pf.categoria() == null && "diaria".equals(g)) {
            String sqlMv = """
                    SELECT dia::TEXT AS rotulo, qtd_pedidos, qtd_pedidos_validos,
                           faturamento_bruto, faturamento_liquido, margem_bruta, media_movel_7d
                    FROM mv_bi_vendas_diarias
                    WHERE dia BETWEEN ? AND ?
                    ORDER BY dia ASC
                    """;
            List<Map<String, Object>> lista = new ArrayList<>();
            try (PreparedStatement stmt = conn.prepareStatement(sqlMv)) {
                stmt.setDate(1, Date.valueOf(pf.inicio()));
                stmt.setDate(2, Date.valueOf(pf.fim()));
                try (ResultSet rs = stmt.executeQuery()) {
                    while (rs.next()) {
                        Map<String, Object> row = new LinkedHashMap<>();
                        row.put("periodo", rs.getString("rotulo"));
                        row.put("pedidos", rs.getInt("qtd_pedidos"));
                        row.put("faturamentoBruto", rs.getDouble("faturamento_bruto"));
                        row.put("faturamentoLiquido", rs.getDouble("faturamento_liquido"));
                        row.put("margemBruta", rs.getDouble("margem_bruta"));
                        row.put("mediaMovel7d", rs.getDouble("media_movel_7d"));
                        lista.add(row);
                    }
                }
            }
            return lista;
        }

        String trunc = switch (g) {
            case "semanal" -> "week";
            case "mensal" -> "month";
            default -> "day";
        };

        String sql = """
                WITH serie AS (
                    SELECT
                        DATE_TRUNC('%s', p.data)::DATE AS bucket,
                        COUNT(DISTINCT p.id)::INT AS pedidos,
                        COALESCE(SUM(ip.quantidade * ip.preco_unitario), 0) AS bruto,
                        COALESCE(SUM(
                            CASE WHEN p.status IN ('CANCELADO', 'DEVOLVIDO') THEN 0
                                 ELSE ip.quantidade * ip.preco_unitario *
                                      (CASE WHEN p.total > 0 THEN GREATEST(p.total - COALESCE(p.desconto, 0), 0) / p.total ELSE 1 END)
                            END
                        ), 0) AS liquido,
                        COALESCE(SUM(
                            CASE WHEN p.status IN ('CANCELADO', 'DEVOLVIDO') THEN 0
                                 ELSE ip.quantidade * (ip.preco_unitario - COALESCE(ip.custo_unitario, pr.custo_unitario, pr.preco * 0.65))
                            END
                        ), 0) AS margem
                    FROM pedido p
                    JOIN item_pedido ip ON ip.id_pedido = p.id
                    JOIN produto pr ON pr.id = ip.id_produto
                    LEFT JOIN categoria cat ON cat.id = pr.id_categoria
                    LEFT JOIN categoria cat_pai ON cat_pai.id = cat.id_pai
                    WHERE p.data BETWEEN ? AND ?
                      AND (? IS NULL OR COALESCE(cat_pai.nome, cat.nome, 'Sem Categoria') = ?)
                    GROUP BY bucket
                )
                SELECT
                    bucket::TEXT AS rotulo,
                    pedidos,
                    ROUND(bruto::NUMERIC, 2) AS faturamento_bruto,
                    ROUND(liquido::NUMERIC, 2) AS faturamento_liquido,
                    ROUND(margem::NUMERIC, 2) AS margem_bruta,
                    ROUND(AVG(liquido) OVER (ORDER BY bucket ASC ROWS BETWEEN 6 PRECEDING AND CURRENT ROW)::NUMERIC, 2) AS media_movel
                FROM serie
                ORDER BY bucket ASC
                """.formatted(trunc);

        List<Map<String, Object>> lista = new ArrayList<>();
        try (PreparedStatement stmt = conn.prepareStatement(sql)) {
            stmt.setDate(1, Date.valueOf(pf.inicio()));
            stmt.setDate(2, Date.valueOf(pf.fim()));
            stmt.setString(3, pf.categoria());
            stmt.setString(4, pf.categoria());
            try (ResultSet rs = stmt.executeQuery()) {
                while (rs.next()) {
                    Map<String, Object> row = new LinkedHashMap<>();
                    row.put("periodo", rs.getString("rotulo"));
                    row.put("pedidos", rs.getInt("pedidos"));
                    row.put("faturamentoBruto", rs.getDouble("faturamento_bruto"));
                    row.put("faturamentoLiquido", rs.getDouble("faturamento_liquido"));
                    row.put("margemBruta", rs.getDouble("margem_bruta"));
                    row.put("mediaMovel7d", rs.getDouble("media_movel"));
                    lista.add(row);
                }
            }
        }
        return lista;
    }

    private List<Map<String, Object>> consultarMapaCalorDiaHora(Connection conn, PeriodoFiltro pf) throws SQLException {
        String sql = """
                SELECT
                    EXTRACT(DOW FROM p.created_at)::INT AS dia_semana,
                    EXTRACT(HOUR FROM p.created_at)::INT AS hora,
                    COUNT(DISTINCT p.id)::INT AS pedidos,
                    ROUND(COALESCE(SUM(ip.quantidade * ip.preco_unitario), 0)::NUMERIC, 2) AS receita
                FROM pedido p
                JOIN item_pedido ip ON ip.id_pedido = p.id
                JOIN produto pr ON pr.id = ip.id_produto
                LEFT JOIN categoria cat ON cat.id = pr.id_categoria
                LEFT JOIN categoria cat_pai ON cat_pai.id = cat.id_pai
                WHERE p.status NOT IN ('CANCELADO', 'DEVOLVIDO')
                  AND p.data BETWEEN ? AND ?
                  AND (? IS NULL OR COALESCE(cat_pai.nome, cat.nome, 'Sem Categoria') = ?)
                GROUP BY dia_semana, hora
                ORDER BY dia_semana ASC, hora ASC
                """;
        List<Map<String, Object>> celulas = new ArrayList<>();
        try (PreparedStatement stmt = conn.prepareStatement(sql)) {
            stmt.setDate(1, Date.valueOf(pf.inicio()));
            stmt.setDate(2, Date.valueOf(pf.fim()));
            stmt.setString(3, pf.categoria());
            stmt.setString(4, pf.categoria());
            try (ResultSet rs = stmt.executeQuery()) {
                while (rs.next()) {
                    Map<String, Object> c = new LinkedHashMap<>();
                    c.put("diaSemana", rs.getInt("dia_semana"));
                    c.put("hora", rs.getInt("hora"));
                    c.put("pedidos", rs.getInt("pedidos"));
                    c.put("receita", rs.getDouble("receita"));
                    celulas.add(c);
                }
            }
        }
        return celulas;
    }

    private List<Map<String, Object>> consultarVendasPorCategoria(Connection conn, PeriodoFiltro pf) throws SQLException {
        String sql = """
                WITH cat_agg AS (
                    SELECT
                        COALESCE(cat_pai.nome, cat.nome, 'Sem Categoria') AS categoria,
                        COUNT(DISTINCT p.id)::INT AS pedidos,
                        SUM(ip.quantidade)::INT AS unidades,
                        SUM(ip.quantidade * ip.preco_unitario)::NUMERIC(14,2) AS receita,
                        SUM(ip.quantidade * (ip.preco_unitario - COALESCE(ip.custo_unitario, pr.custo_unitario, pr.preco * 0.65)))::NUMERIC(14,2) AS margem
                    FROM pedido p
                    JOIN item_pedido ip ON ip.id_pedido = p.id
                    JOIN produto pr ON pr.id = ip.id_produto
                    LEFT JOIN categoria cat ON cat.id = pr.id_categoria
                    LEFT JOIN categoria cat_pai ON cat_pai.id = cat.id_pai
                    WHERE p.status NOT IN ('CANCELADO', 'DEVOLVIDO')
                      AND p.data BETWEEN ? AND ?
                    GROUP BY COALESCE(cat_pai.nome, cat.nome, 'Sem Categoria')
                )
                SELECT
                    categoria,
                    pedidos,
                    unidades,
                    receita,
                    margem,
                    ROUND((receita / GREATEST(SUM(receita) OVER (), 1)) * 100, 2) AS participacao_pct
                FROM cat_agg
                ORDER BY receita DESC
                """;
        List<Map<String, Object>> lista = new ArrayList<>();
        try (PreparedStatement stmt = conn.prepareStatement(sql)) {
            stmt.setDate(1, Date.valueOf(pf.inicio()));
            stmt.setDate(2, Date.valueOf(pf.fim()));
            try (ResultSet rs = stmt.executeQuery()) {
                while (rs.next()) {
                    Map<String, Object> m = new LinkedHashMap<>();
                    m.put("categoria", rs.getString("categoria"));
                    m.put("pedidos", rs.getInt("pedidos"));
                    m.put("unidades", rs.getInt("unidades"));
                    m.put("receita", rs.getDouble("receita"));
                    m.put("margem", rs.getDouble("margem"));
                    m.put("participacaoPct", rs.getDouble("participacao_pct"));
                    lista.add(m);
                }
            }
        }
        return lista;
    }

    private List<Map<String, Object>> consultarVendasPorSubcategoria(Connection conn, PeriodoFiltro pf) throws SQLException {
        String sql = """
                WITH sub_agg AS (
                    SELECT
                        COALESCE(cat_pai.nome, cat.nome, 'Sem Categoria') AS categoria_raiz,
                        COALESCE(cat.nome, 'Sem Subcategoria') AS subcategoria,
                        SUM(ip.quantidade)::INT AS unidades,
                        SUM(ip.quantidade * ip.preco_unitario)::NUMERIC(14,2) AS receita
                    FROM pedido p
                    JOIN item_pedido ip ON ip.id_pedido = p.id
                    JOIN produto pr ON pr.id = ip.id_produto
                    LEFT JOIN categoria cat ON cat.id = pr.id_categoria
                    LEFT JOIN categoria cat_pai ON cat_pai.id = cat.id_pai
                    WHERE p.status NOT IN ('CANCELADO', 'DEVOLVIDO')
                      AND p.data BETWEEN ? AND ?
                      AND (? IS NULL OR COALESCE(cat_pai.nome, cat.nome, 'Sem Categoria') = ?)
                    GROUP BY categoria_raiz, subcategoria
                )
                SELECT
                    categoria_raiz,
                    subcategoria,
                    unidades,
                    receita,
                    ROUND((receita / GREATEST(SUM(receita) OVER (), 1)) * 100, 2) AS participacao_pct
                FROM sub_agg
                ORDER BY receita DESC
                LIMIT 15
                """;
        List<Map<String, Object>> lista = new ArrayList<>();
        try (PreparedStatement stmt = conn.prepareStatement(sql)) {
            stmt.setDate(1, Date.valueOf(pf.inicio()));
            stmt.setDate(2, Date.valueOf(pf.fim()));
            stmt.setString(3, pf.categoria());
            stmt.setString(4, pf.categoria());
            try (ResultSet rs = stmt.executeQuery()) {
                while (rs.next()) {
                    Map<String, Object> m = new LinkedHashMap<>();
                    m.put("categoriaRaiz", rs.getString("categoria_raiz"));
                    m.put("subcategoria", rs.getString("subcategoria"));
                    m.put("unidades", rs.getInt("unidades"));
                    m.put("receita", rs.getDouble("receita"));
                    m.put("participacaoPct", rs.getDouble("participacao_pct"));
                    lista.add(m);
                }
            }
        }
        return lista;
    }

    private Map<String, Object> consultarSazonalidadeEProjecao(Connection conn, String categoriaRaiz) throws SQLException {
        // Agrupa os últimos 14 meses completos + mês corrente e calcula regressão linear SQL (REGR_SLOPE / REGR_INTERCEPT)
        String sql = """
                WITH mensal AS (
                    SELECT
                        DATE_TRUNC('month', p.data)::DATE AS mes_ref,
                        TO_CHAR(DATE_TRUNC('month', p.data), 'YYYY-MM') AS mes_rotulo,
                        COUNT(DISTINCT p.id)::INT AS pedidos,
                        ROUND(COALESCE(SUM(ip.quantidade * ip.preco_unitario), 0)::NUMERIC, 2) AS receita
                    FROM pedido p
                    JOIN item_pedido ip ON ip.id_pedido = p.id
                    JOIN produto pr ON pr.id = ip.id_produto
                    LEFT JOIN categoria cat ON cat.id = pr.id_categoria
                    LEFT JOIN categoria cat_pai ON cat_pai.id = cat.id_pai
                    WHERE p.status NOT IN ('CANCELADO', 'DEVOLVIDO')
                      AND (? IS NULL OR COALESCE(cat_pai.nome, cat.nome, 'Sem Categoria') = ?)
                    GROUP BY mes_ref, mes_rotulo
                    ORDER BY mes_ref ASC
                ),
                numerado AS (
                    SELECT
                        ROW_NUMBER() OVER (ORDER BY mes_ref ASC)::INT AS idx,
                        COUNT(*) OVER ()::INT AS total_meses,
                        mes_ref,
                        mes_rotulo,
                        pedidos,
                        receita
                    FROM mensal
                )
                SELECT
                    idx,
                    total_meses,
                    mes_ref,
                    mes_rotulo,
                    pedidos,
                    receita
                FROM numerado
                ORDER BY idx ASC
                """;

        List<Map<String, Object>> historico = new ArrayList<>();
        List<Double> xs = new ArrayList<>();
        List<Double> ys = new ArrayList<>();
        LocalDate ultimoMes = LocalDate.now().withDayOfMonth(1);

        try (PreparedStatement stmt = conn.prepareStatement(sql)) {
            stmt.setString(1, categoriaRaiz);
            stmt.setString(2, categoriaRaiz);
            try (ResultSet rs = stmt.executeQuery()) {
                while (rs.next()) {
                    int idx = rs.getInt("idx");
                    int totalMeses = rs.getInt("total_meses");
                    Date d = rs.getDate("mes_ref");
                    if (d != null) ultimoMes = d.toLocalDate();
                    double rec = rs.getDouble("receita");

                    Map<String, Object> m = new LinkedHashMap<>();
                    m.put("mes", rs.getString("mes_rotulo"));
                    m.put("pedidos", rs.getInt("pedidos"));
                    m.put("receita", rec);
                    m.put("estimativa", false);
                    historico.add(m);

                    // Usa os meses fechados (exclui o último mês parcial se houver > 4 meses) para não distorcer a projeção
                    if (totalMeses <= 4 || idx < totalMeses) {
                        xs.add((double) idx);
                        ys.add(rec);
                    }
                }
            }
        }

        // Regressão linear simples combinada com média móvel ponderada dos últimos 3 meses fechados
        double projecao = 0.0;
        if (ys.size() >= 2) {
            int n = ys.size();
            double sumX = 0, sumY = 0, sumXY = 0, sumX2 = 0;
            for (int i = 0; i < n; i++) {
                sumX += xs.get(i);
                sumY += ys.get(i);
                sumXY += xs.get(i) * ys.get(i);
                sumX2 += xs.get(i) * xs.get(i);
            }
            double denom = (n * sumX2 - sumX * sumX);
            double slope = Math.abs(denom) > 0.0001 ? (n * sumXY - sumX * sumY) / denom : 0;
            double intercept = (sumY - slope * sumX) / n;
            double regLinear = intercept + slope * (historico.size() + 1);

            int u = ys.size();
            double mmp = u >= 3
                    ? (ys.get(u - 1) * 3 + ys.get(u - 2) * 2 + ys.get(u - 3) * 1) / 6.0
                    : (ys.get(u - 1) * 2 + ys.get(u - 2)) / 3.0;
            projecao = Math.max(0, arredondar((regLinear * 0.55) + (mmp * 0.45), 2));
        } else if (!ys.isEmpty()) {
            projecao = ys.get(0);
        }

        String proximoMesRotulo = ultimoMes.plusMonths(1).toString().substring(0, 7);
        Map<String, Object> resp = new LinkedHashMap<>();
        resp.put("historicoMensal", historico);
        resp.put("proximoMes", Map.of(
                "mes", proximoMesRotulo,
                "receitaProjetada", projecao,
                "metodo", "Combinação de Regressão Linear + Média Móvel Ponderada (3 meses fechados) — Estimativa estatística"
        ));
        return resp;
    }

    // =========================================================================
    // 2.3 PRODUTOS E ESTOQUE (Top 10, Curva ABC, Estoque Parado, Ruptura e Market Basket)
    // =========================================================================
    public Map<String, Object> obterAnaliseProdutosEstoque(PeriodoFiltro pf, int diasSemVenda) throws SQLException {
        int limiarParado = diasSemVenda > 0 ? diasSemVenda : 60;
        try (Connection conn = ConnectionFactory.getConnection()) {
            Map<String, Object> resp = new LinkedHashMap<>();
            resp.put("periodo", mapaPeriodo(pf));
            resp.put("topReceita", consultarTopProdutos(conn, pf, "receita"));
            resp.put("topQuantidade", consultarTopProdutos(conn, pf, "quantidade"));
            resp.put("topMargem", consultarTopProdutos(conn, pf, "margem"));
            resp.put("resumoCurvaAbc", consultarResumoAbc(conn, pf.categoria()));
            resp.put("paretoAbc", consultarItensParetoAbc(conn, pf.categoria()));
            resp.put("rupturaIminente", consultarRupturaIminente(conn, pf.categoria()));
            resp.put("estoqueParado", consultarEstoqueParado(conn, pf.categoria(), limiarParado));
            resp.put("marketBasket", consultarMarketBasket(conn, pf.categoria()));
            return resp;
        }
    }

    private List<Map<String, Object>> consultarTopProdutos(Connection conn, PeriodoFiltro pf, String criterio) throws SQLException {
        String orderCol = switch (criterio) {
            case "quantidade" -> "unidades DESC";
            case "margem" -> "margem DESC";
            default -> "receita DESC";
        };
        String sql = """
                SELECT
                    pr.id,
                    pr.sku,
                    pr.nome,
                    COALESCE(cat_pai.nome, cat.nome, 'Sem Categoria') AS categoria,
                    pr.estoque,
                    SUM(ip.quantidade)::INT AS unidades,
                    ROUND(SUM(ip.quantidade * ip.preco_unitario)::NUMERIC, 2) AS receita,
                    ROUND(SUM(ip.quantidade * (ip.preco_unitario - COALESCE(ip.custo_unitario, pr.custo_unitario, pr.preco * 0.65)))::NUMERIC, 2) AS margem
                FROM pedido p
                JOIN item_pedido ip ON ip.id_pedido = p.id
                JOIN produto pr ON pr.id = ip.id_produto
                LEFT JOIN categoria cat ON cat.id = pr.id_categoria
                LEFT JOIN categoria cat_pai ON cat_pai.id = cat.id_pai
                WHERE p.status NOT IN ('CANCELADO', 'DEVOLVIDO')
                  AND p.data BETWEEN ? AND ?
                  AND (? IS NULL OR COALESCE(cat_pai.nome, cat.nome, 'Sem Categoria') = ?)
                GROUP BY pr.id, pr.sku, pr.nome, categoria, pr.estoque
                ORDER BY %s
                LIMIT 10
                """.formatted(orderCol);

        List<Map<String, Object>> lista = new ArrayList<>();
        try (PreparedStatement stmt = conn.prepareStatement(sql)) {
            stmt.setDate(1, Date.valueOf(pf.inicio()));
            stmt.setDate(2, Date.valueOf(pf.fim()));
            stmt.setString(3, pf.categoria());
            stmt.setString(4, pf.categoria());
            try (ResultSet rs = stmt.executeQuery()) {
                while (rs.next()) {
                    double rec = rs.getDouble("receita");
                    double mar = rs.getDouble("margem");
                    Map<String, Object> m = new LinkedHashMap<>();
                    m.put("id", rs.getInt("id"));
                    m.put("sku", rs.getString("sku"));
                    m.put("nome", rs.getString("nome"));
                    m.put("categoria", rs.getString("categoria"));
                    m.put("estoque", rs.getInt("estoque"));
                    m.put("unidades", rs.getInt("unidades"));
                    m.put("receita", rec);
                    m.put("margem", mar);
                    m.put("margemPct", rec > 0 ? arredondar((mar / rec) * 100.0, 1) : 0.0);
                    lista.add(m);
                }
            }
        }
        return lista;
    }

    private List<Map<String, Object>> consultarResumoAbc(Connection conn, String categoriaRaiz) throws SQLException {
        String sql = """
                SELECT
                    classe_abc,
                    COUNT(*)::INT AS qtd_produtos,
                    ROUND(SUM(receita_total)::NUMERIC, 2) AS receita_total,
                    ROUND(SUM(capital_imobilizado)::NUMERIC, 2) AS capital_imobilizado,
                    ROUND((SUM(receita_total) / GREATEST(SUM(SUM(receita_total)) OVER (), 1)) * 100, 2) AS share_receita_pct
                FROM vw_bi_curva_abc_estoque
                WHERE (? IS NULL OR categoria_raiz = ?)
                GROUP BY classe_abc
                ORDER BY classe_abc ASC
                """;
        List<Map<String, Object>> lista = new ArrayList<>();
        try (PreparedStatement stmt = conn.prepareStatement(sql)) {
            stmt.setString(1, categoriaRaiz);
            stmt.setString(2, categoriaRaiz);
            try (ResultSet rs = stmt.executeQuery()) {
                while (rs.next()) {
                    Map<String, Object> m = new LinkedHashMap<>();
                    m.put("classe", rs.getString("classe_abc"));
                    m.put("qtdProdutos", rs.getInt("qtd_produtos"));
                    m.put("receitaTotal", rs.getDouble("receita_total"));
                    m.put("capitalImobilizado", rs.getDouble("capital_imobilizado"));
                    m.put("shareReceitaPct", rs.getDouble("share_receita_pct"));
                    lista.add(m);
                }
            }
        }
        return lista;
    }

    private List<Map<String, Object>> consultarItensParetoAbc(Connection conn, String categoriaRaiz) throws SQLException {
        String sql = """
                SELECT id_produto, sku, nome, categoria_raiz, preco, estoque, qtd_vendida_total,
                       receita_total, participacao_pct, participacao_acumulada_pct, classe_abc, cobertura_dias, giro_90d
                FROM vw_bi_curva_abc_estoque
                WHERE (? IS NULL OR categoria_raiz = ?)
                  AND receita_total > 0
                ORDER BY receita_total DESC
                LIMIT 40
                """;
        List<Map<String, Object>> lista = new ArrayList<>();
        try (PreparedStatement stmt = conn.prepareStatement(sql)) {
            stmt.setString(1, categoriaRaiz);
            stmt.setString(2, categoriaRaiz);
            try (ResultSet rs = stmt.executeQuery()) {
                while (rs.next()) {
                    Map<String, Object> m = new LinkedHashMap<>();
                    m.put("id", rs.getInt("id_produto"));
                    m.put("sku", rs.getString("sku"));
                    m.put("nome", rs.getString("nome"));
                    m.put("categoria", rs.getString("categoria_raiz"));
                    m.put("preco", rs.getDouble("preco"));
                    m.put("estoque", rs.getInt("estoque"));
                    m.put("qtdVendida", rs.getInt("qtd_vendida_total"));
                    m.put("receita", rs.getDouble("receita_total"));
                    m.put("participacaoPct", rs.getDouble("participacao_pct"));
                    m.put("acumuladoPct", rs.getDouble("participacao_acumulada_pct"));
                    m.put("classeAbc", rs.getString("classe_abc"));
                    m.put("coberturaDias", rs.getObject("cobertura_dias") != null ? rs.getDouble("cobertura_dias") : null);
                    m.put("giro90d", rs.getDouble("giro_90d"));
                    lista.add(m);
                }
            }
        }
        return lista;
    }

    private List<Map<String, Object>> consultarRupturaIminente(Connection conn, String categoriaRaiz) throws SQLException {
        String sql = """
                SELECT id_produto, sku, nome, categoria_raiz, classe_abc, estoque, estoque_minimo,
                       ROUND(media_diaria_90d::NUMERIC, 2) AS venda_diaria, cobertura_dias, sugestao_reposicao,
                       ROUND((sugestao_reposicao * custo_unitario)::NUMERIC, 2) AS custo_reposicao
                FROM vw_bi_curva_abc_estoque
                WHERE ((cobertura_dias IS NOT NULL AND cobertura_dias < 7.0) OR (qtd_vendida_90d > 0 AND estoque = 0))
                  AND (? IS NULL OR categoria_raiz = ?)
                ORDER BY classe_abc ASC, COALESCE(cobertura_dias, 0) ASC, media_diaria_90d DESC
                LIMIT 30
                """;
        List<Map<String, Object>> lista = new ArrayList<>();
        try (PreparedStatement stmt = conn.prepareStatement(sql)) {
            stmt.setString(1, categoriaRaiz);
            stmt.setString(2, categoriaRaiz);
            try (ResultSet rs = stmt.executeQuery()) {
                while (rs.next()) {
                    Map<String, Object> m = new LinkedHashMap<>();
                    m.put("id", rs.getInt("id_produto"));
                    m.put("sku", rs.getString("sku"));
                    m.put("nome", rs.getString("nome"));
                    m.put("categoria", rs.getString("categoria_raiz"));
                    m.put("classeAbc", rs.getString("classe_abc"));
                    m.put("estoque", rs.getInt("estoque"));
                    m.put("estoqueMinimo", rs.getInt("estoque_minimo"));
                    m.put("vendaDiaria", rs.getDouble("venda_diaria"));
                    m.put("coberturaDias", rs.getObject("cobertura_dias") != null ? rs.getDouble("cobertura_dias") : 0.0);
                    m.put("sugestaoReposicao", rs.getInt("sugestao_reposicao"));
                    m.put("custoReposicao", rs.getDouble("custo_reposicao"));
                    lista.add(m);
                }
            }
        }
        return lista;
    }

    private Map<String, Object> consultarEstoqueParado(Connection conn, String categoriaRaiz, int diasSemVenda) throws SQLException {
        String sqlResumo = """
                SELECT
                    COUNT(*)::INT AS total_skus_parados,
                    COALESCE(SUM(estoque), 0)::INT AS unidades_paradas,
                    ROUND(COALESCE(SUM(capital_imobilizado), 0)::NUMERIC, 2) AS capital_total_imobilizado
                FROM vw_bi_curva_abc_estoque
                WHERE estoque > 0
                  AND dias_sem_venda >= ?
                  AND (? IS NULL OR categoria_raiz = ?)
                """;

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("diasCorte", diasSemVenda);

        try (PreparedStatement stmt = conn.prepareStatement(sqlResumo)) {
            stmt.setInt(1, diasSemVenda);
            stmt.setString(2, categoriaRaiz);
            stmt.setString(3, categoriaRaiz);
            try (ResultSet rs = stmt.executeQuery()) {
                if (rs.next()) {
                    out.put("totalSkusParados", rs.getInt("total_skus_parados"));
                    out.put("unidadesParadas", rs.getInt("unidades_paradas"));
                    out.put("capitalTotalImobilizado", rs.getDouble("capital_total_imobilizado"));
                }
            }
        }

        String sqlItens = """
                SELECT id_produto, sku, nome, categoria_raiz, estoque, custo_unitario, preco,
                       capital_imobilizado, dias_sem_venda, ultima_venda::TEXT AS ultima_venda
                FROM vw_bi_curva_abc_estoque
                WHERE estoque > 0
                  AND dias_sem_venda >= ?
                  AND (? IS NULL OR categoria_raiz = ?)
                ORDER BY capital_imobilizado DESC
                LIMIT 30
                """;
        List<Map<String, Object>> itens = new ArrayList<>();
        try (PreparedStatement stmt = conn.prepareStatement(sqlItens)) {
            stmt.setInt(1, diasSemVenda);
            stmt.setString(2, categoriaRaiz);
            stmt.setString(3, categoriaRaiz);
            try (ResultSet rs = stmt.executeQuery()) {
                while (rs.next()) {
                    Map<String, Object> m = new LinkedHashMap<>();
                    m.put("id", rs.getInt("id_produto"));
                    m.put("sku", rs.getString("sku"));
                    m.put("nome", rs.getString("nome"));
                    m.put("categoria", rs.getString("categoria_raiz"));
                    m.put("estoque", rs.getInt("estoque"));
                    m.put("custoUnitario", rs.getDouble("custo_unitario"));
                    m.put("preco", rs.getDouble("preco"));
                    m.put("capitalImobilizado", rs.getDouble("capital_imobilizado"));
                    m.put("diasSemVenda", rs.getInt("dias_sem_venda"));
                    m.put("ultimaVenda", rs.getString("ultima_venda"));
                    itens.add(m);
                }
            }
        }
        out.put("itens", itens);
        return out;
    }

    private List<Map<String, Object>> consultarMarketBasket(Connection conn, String categoriaRaiz) throws SQLException {
        String sql = """
                SELECT
                    mb.id_produto_a, mb.produto_a, mb.preco_a,
                    mb.id_produto_b, mb.produto_b, mb.preco_b,
                    mb.vezes_juntos, mb.suporte_pct,
                    mb.confianca_a_para_b_pct, mb.confianca_b_para_a_pct, mb.lift
                FROM mv_bi_market_basket mb
                JOIN produto pa ON pa.id = mb.id_produto_a
                LEFT JOIN categoria ca ON ca.id = pa.id_categoria
                LEFT JOIN categoria cap ON cap.id = ca.id_pai
                JOIN produto pb ON pb.id = mb.id_produto_b
                LEFT JOIN categoria cb ON cb.id = pb.id_categoria
                LEFT JOIN categoria cbp ON cbp.id = cb.id_pai
                WHERE (? IS NULL
                       OR COALESCE(cap.nome, ca.nome, '') = ?
                       OR COALESCE(cbp.nome, cb.nome, '') = ?)
                ORDER BY mb.vezes_juntos DESC, mb.lift DESC
                LIMIT 15
                """;
        List<Map<String, Object>> lista = new ArrayList<>();
        try (PreparedStatement stmt = conn.prepareStatement(sql)) {
            stmt.setString(1, categoriaRaiz);
            stmt.setString(2, categoriaRaiz);
            stmt.setString(3, categoriaRaiz);
            try (ResultSet rs = stmt.executeQuery()) {
                while (rs.next()) {
                    Map<String, Object> m = new LinkedHashMap<>();
                    m.put("idProdutoA", rs.getInt("id_produto_a"));
                    m.put("produtoA", rs.getString("produto_a"));
                    m.put("precoA", rs.getDouble("preco_a"));
                    m.put("idProdutoB", rs.getInt("id_produto_b"));
                    m.put("produtoB", rs.getString("produto_b"));
                    m.put("precoB", rs.getDouble("preco_b"));
                    m.put("vezesJuntos", rs.getInt("vezes_juntos"));
                    m.put("suportePct", rs.getDouble("suporte_pct"));
                    m.put("confiancaAParaBPct", rs.getDouble("confianca_a_para_b_pct"));
                    m.put("confiancaBParaAPct", rs.getDouble("confianca_b_para_a_pct"));
                    m.put("lift", rs.getDouble("lift"));
                    m.put("precoComboSugerido", arredondar((rs.getDouble("preco_a") + rs.getDouble("preco_b")) * 0.92, 2));
                    lista.add(m);
                }
            }
        }
        return lista;
    }

    // =========================================================================
    // 2.4 CLIENTES (RFM NTILE, LTV, Coorte Mensal, Top Clientes e Inativos > 90d)
    // =========================================================================
    public Map<String, Object> obterAnaliseClientes(String segmentoFiltro) throws SQLException {
        try (Connection conn = ConnectionFactory.getConnection()) {
            Map<String, Object> resp = new LinkedHashMap<>();
            resp.put("segmentosRfm", consultarResumoRfm(conn));
            resp.put("clientesRfm", consultarListaClientesRfm(conn, segmentoFiltro));
            resp.put("coorteMensal", consultarCoorteMensal(conn));
            resp.put("topClientes", consultarTopClientes(conn));
            resp.put("inativos90d", consultarClientesInativos90d(conn));
            return resp;
        }
    }

    private List<Map<String, Object>> consultarResumoRfm(Connection conn) throws SQLException {
        String sql = """
                SELECT
                    segmento,
                    COUNT(*)::INT AS qtd_clientes,
                    ROUND(AVG(ltv)::NUMERIC, 2) AS ltv_medio,
                    ROUND(SUM(ltv)::NUMERIC, 2) AS receita_acumulada,
                    ROUND(AVG(frequencia)::NUMERIC, 1) AS frequencia_media,
                    ROUND(AVG(recencia_dias)::NUMERIC, 0) AS recencia_media_dias,
                    ROUND((COUNT(*)::NUMERIC / GREATEST(SUM(COUNT(*)) OVER (), 1)) * 100, 1) AS share_clientes_pct
                FROM vw_bi_clientes_rfm
                GROUP BY segmento
                ORDER BY receita_acumulada DESC
                """;
        List<Map<String, Object>> lista = new ArrayList<>();
        try (Statement stmt = conn.createStatement();
             ResultSet rs = stmt.executeQuery(sql)) {
            while (rs.next()) {
                Map<String, Object> m = new LinkedHashMap<>();
                m.put("segmento", rs.getString("segmento"));
                m.put("qtdClientes", rs.getInt("qtd_clientes"));
                m.put("ltvMedio", rs.getDouble("ltv_medio"));
                m.put("receitaAcumulada", rs.getDouble("receita_acumulada"));
                m.put("frequenciaMedia", rs.getDouble("frequencia_media"));
                m.put("recenciaMediaDias", rs.getInt("recencia_media_dias"));
                m.put("shareClientesPct", rs.getDouble("share_clientes_pct"));
                lista.add(m);
            }
        }
        return lista;
    }

    private List<Map<String, Object>> consultarListaClientesRfm(Connection conn, String segmentoFiltro) throws SQLException {
        String seg = (segmentoFiltro != null && !segmentoFiltro.isBlank() && !"todos".equalsIgnoreCase(segmentoFiltro))
                ? segmentoFiltro.trim()
                : null;
        String sql = """
                SELECT id_usuario, nome, email, cidade, recencia_dias, frequencia, ltv, ticket_medio,
                       r_score, f_score, m_score, rfm_codigo, segmento, ultima_compra::TEXT AS ultima_compra
                FROM vw_bi_clientes_rfm
                WHERE (? IS NULL OR segmento = ?)
                ORDER BY ltv DESC
                LIMIT 250
                """;
        List<Map<String, Object>> lista = new ArrayList<>();
        try (PreparedStatement stmt = conn.prepareStatement(sql)) {
            stmt.setString(1, seg);
            stmt.setString(2, seg);
            try (ResultSet rs = stmt.executeQuery()) {
                while (rs.next()) {
                    Map<String, Object> m = new LinkedHashMap<>();
                    m.put("id", rs.getInt("id_usuario"));
                    m.put("nome", rs.getString("nome"));
                    m.put("email", rs.getString("email"));
                    m.put("cidade", rs.getString("cidade"));
                    m.put("recenciaDias", rs.getInt("recencia_dias"));
                    m.put("frequencia", rs.getInt("frequencia"));
                    m.put("ltv", rs.getDouble("ltv"));
                    m.put("ticketMedio", rs.getDouble("ticket_medio"));
                    m.put("rScore", rs.getInt("r_score"));
                    m.put("fScore", rs.getInt("f_score"));
                    m.put("mScore", rs.getInt("m_score"));
                    m.put("rfmCodigo", rs.getInt("rfm_codigo"));
                    m.put("segmento", rs.getString("segmento"));
                    m.put("ultimaCompra", rs.getString("ultima_compra"));
                    lista.add(m);
                }
            }
        }
        return lista;
    }

    private List<Map<String, Object>> consultarCoorteMensal(Connection conn) throws SQLException {
        String sql = """
                SELECT coorte, tamanho_coorte, indice_mes, clientes_ativos, retencao_pct
                FROM vw_bi_coorte_mensal
                WHERE indice_mes <= 11
                ORDER BY mes_coorte DESC, indice_mes ASC
                """;
        List<Map<String, Object>> lista = new ArrayList<>();
        try (Statement stmt = conn.createStatement();
             ResultSet rs = stmt.executeQuery(sql)) {
            while (rs.next()) {
                Map<String, Object> m = new LinkedHashMap<>();
                m.put("coorte", rs.getString("coorte"));
                m.put("tamanhoCoorte", rs.getInt("tamanho_coorte"));
                m.put("indiceMes", rs.getInt("indice_mes"));
                m.put("clientesAtivos", rs.getInt("clientes_ativos"));
                m.put("retencaoPct", rs.getDouble("retencao_pct"));
                lista.add(m);
            }
        }
        return lista;
    }

    private List<Map<String, Object>> consultarTopClientes(Connection conn) throws SQLException {
        String sql = """
                SELECT id_usuario, nome, email, cidade, frequencia, ltv, ticket_medio, recencia_dias, segmento
                FROM vw_bi_clientes_rfm
                ORDER BY ltv DESC
                LIMIT 15
                """;
        List<Map<String, Object>> lista = new ArrayList<>();
        try (Statement stmt = conn.createStatement();
             ResultSet rs = stmt.executeQuery(sql)) {
            while (rs.next()) {
                Map<String, Object> m = new LinkedHashMap<>();
                m.put("id", rs.getInt("id_usuario"));
                m.put("nome", rs.getString("nome"));
                m.put("email", rs.getString("email"));
                m.put("cidade", rs.getString("cidade"));
                m.put("frequencia", rs.getInt("frequencia"));
                m.put("ltv", rs.getDouble("ltv"));
                m.put("ticketMedio", rs.getDouble("ticket_medio"));
                m.put("recenciaDias", rs.getInt("recencia_dias"));
                m.put("segmento", rs.getString("segmento"));
                lista.add(m);
            }
        }
        return lista;
    }

    private List<Map<String, Object>> consultarClientesInativos90d(Connection conn) throws SQLException {
        String sql = """
                SELECT id_usuario, nome, email, cidade, recencia_dias, frequencia, ltv, ultima_compra::TEXT AS ultima_compra, segmento
                FROM vw_bi_clientes_rfm
                WHERE recencia_dias > 90
                ORDER BY ltv DESC
                LIMIT 30
                """;
        List<Map<String, Object>> lista = new ArrayList<>();
        try (Statement stmt = conn.createStatement();
             ResultSet rs = stmt.executeQuery(sql)) {
            while (rs.next()) {
                Map<String, Object> m = new LinkedHashMap<>();
                m.put("id", rs.getInt("id_usuario"));
                m.put("nome", rs.getString("nome"));
                m.put("email", rs.getString("email"));
                m.put("cidade", rs.getString("cidade"));
                m.put("recenciaDias", rs.getInt("recencia_dias"));
                m.put("frequencia", rs.getInt("frequencia"));
                m.put("ltv", rs.getDouble("ltv"));
                m.put("ultimaCompra", rs.getString("ultima_compra"));
                m.put("segmento", rs.getString("segmento"));
                lista.add(m);
            }
        }
        return lista;
    }

    // =========================================================================
    // 2.5 PÓS-VENDA E SUPORTE (SLA, Taxa de Defeito, Correlação e Clusters Semânticos pgvector)
    // =========================================================================
    public Map<String, Object> obterAnaliseSuporte(PeriodoFiltro pf) throws SQLException {
        try (Connection conn = ConnectionFactory.getConnection()) {
            Map<String, Object> resp = new LinkedHashMap<>();
            resp.put("periodo", mapaPeriodo(pf));
            resp.put("resumoSla", consultarResumoSla(conn, pf));
            resp.put("porStatus", consultarDistribuicaoChamados(conn, pf, "status::TEXT"));
            resp.put("porPrioridade", consultarDistribuicaoChamados(conn, pf, "prioridade::TEXT"));
            resp.put("porCategoria", consultarChamadosPorCategoria(conn, pf));
            resp.put("taxaDefeitoProdutos", consultarTaxaDefeitoProdutos(conn, pf.categoria()));
            resp.put("correlacaoCancelamentos", consultarCorrelacaoDefeitoCancelamento(conn, pf.categoria()));
            resp.put("temasSemanticos", consultarClustersSemanticosChamados(conn, pf));
            return resp;
        }
    }

    private Map<String, Object> consultarResumoSla(Connection conn, PeriodoFiltro pf) throws SQLException {
        // Metas de SLA de resolução por prioridade: URGENTE=12h, ALTA=24h, MEDIA=48h, BAIXA=72h
        String sql = """
                WITH base AS (
                    SELECT
                        cs.status::TEXT AS status,
                        cs.prioridade::TEXT AS prioridade,
                        EXTRACT(EPOCH FROM (cs.primeira_resposta_em - cs.created_at)) / 3600.0 AS h_resp,
                        EXTRACT(EPOCH FROM (cs.resolvido_em - cs.created_at)) / 3600.0 AS h_resol,
                        CASE cs.prioridade::TEXT
                            WHEN 'URGENTE' THEN 12.0
                            WHEN 'ALTA' THEN 24.0
                            WHEN 'MEDIA' THEN 48.0
                            ELSE 72.0
                        END AS meta_resol_h,
                        CASE cs.prioridade::TEXT
                            WHEN 'URGENTE' THEN 4.0
                            WHEN 'ALTA' THEN 8.0
                            WHEN 'MEDIA' THEN 16.0
                            ELSE 24.0
                        END AS meta_resp_h
                    FROM chamado_suporte cs
                    LEFT JOIN categoria cat ON cat.id = cs.id_categoria
                    LEFT JOIN categoria cat_pai ON cat_pai.id = cat.id_pai
                    WHERE cs.created_at::DATE BETWEEN ? AND ?
                      AND (? IS NULL OR COALESCE(cat_pai.nome, cat.nome, 'Sem Categoria') = ?)
                )
                SELECT
                    COUNT(*)::INT AS total_chamados,
                    COUNT(*) FILTER (WHERE status IN ('ABERTO', 'EM_ANDAMENTO', 'AGUARDANDO_CLIENTE'))::INT AS abertos,
                    COUNT(*) FILTER (WHERE status IN ('RESOLVIDO', 'FECHADO'))::INT AS resolvidos,
                    ROUND(COALESCE(AVG(h_resp), 0)::NUMERIC, 2) AS tempo_medio_primeira_resposta_h,
                    ROUND(COALESCE(AVG(h_resol), 0)::NUMERIC, 2) AS tempo_medio_resolucao_h,
                    ROUND(
                        (COUNT(*) FILTER (WHERE h_resp IS NOT NULL AND h_resp <= meta_resp_h)::NUMERIC /
                         GREATEST(COUNT(*) FILTER (WHERE h_resp IS NOT NULL), 1)) * 100,
                        1
                    ) AS sla_resposta_pct,
                    ROUND(
                        (COUNT(*) FILTER (WHERE h_resol IS NOT NULL AND h_resol <= meta_resol_h)::NUMERIC /
                         GREATEST(COUNT(*) FILTER (WHERE h_resol IS NOT NULL), 1)) * 100,
                        1
                    ) AS sla_resolucao_pct
                FROM base
                """;
        Map<String, Object> m = new LinkedHashMap<>();
        try (PreparedStatement stmt = conn.prepareStatement(sql)) {
            stmt.setDate(1, Date.valueOf(pf.inicio()));
            stmt.setDate(2, Date.valueOf(pf.fim()));
            stmt.setString(3, pf.categoria());
            stmt.setString(4, pf.categoria());
            try (ResultSet rs = stmt.executeQuery()) {
                if (rs.next()) {
                    m.put("totalChamados", rs.getInt("total_chamados"));
                    m.put("abertos", rs.getInt("abertos"));
                    m.put("resolvidos", rs.getInt("resolvidos"));
                    m.put("tempoMedioPrimeiraRespostaH", rs.getDouble("tempo_medio_primeira_resposta_h"));
                    m.put("tempoMedioResolucaoH", rs.getDouble("tempo_medio_resolucao_h"));
                    m.put("slaRespostaPct", rs.getDouble("sla_resposta_pct"));
                    m.put("slaResolucaoPct", rs.getDouble("sla_resolucao_pct"));
                }
            }
        }
        return m;
    }

    private List<Map<String, Object>> consultarDistribuicaoChamados(Connection conn, PeriodoFiltro pf, String exprColuna) throws SQLException {
        String sql = """
                SELECT
                    %s AS chave,
                    COUNT(*)::INT AS quantidade
                FROM chamado_suporte cs
                LEFT JOIN categoria cat ON cat.id = cs.id_categoria
                LEFT JOIN categoria cat_pai ON cat_pai.id = cat.id_pai
                WHERE cs.created_at::DATE BETWEEN ? AND ?
                  AND (? IS NULL OR COALESCE(cat_pai.nome, cat.nome, 'Sem Categoria') = ?)
                GROUP BY chave
                ORDER BY quantidade DESC
                """.formatted(exprColuna);
        List<Map<String, Object>> lista = new ArrayList<>();
        try (PreparedStatement stmt = conn.prepareStatement(sql)) {
            stmt.setDate(1, Date.valueOf(pf.inicio()));
            stmt.setDate(2, Date.valueOf(pf.fim()));
            stmt.setString(3, pf.categoria());
            stmt.setString(4, pf.categoria());
            try (ResultSet rs = stmt.executeQuery()) {
                while (rs.next()) {
                    Map<String, Object> m = new LinkedHashMap<>();
                    m.put("chave", rs.getString("chave"));
                    m.put("quantidade", rs.getInt("quantidade"));
                    lista.add(m);
                }
            }
        }
        return lista;
    }

    private List<Map<String, Object>> consultarChamadosPorCategoria(Connection conn, PeriodoFiltro pf) throws SQLException {
        String sql = """
                SELECT
                    COALESCE(cat_pai.nome, cat.nome, 'Geral / Conta') AS categoria,
                    COUNT(*)::INT AS quantidade,
                    COUNT(*) FILTER (WHERE cs.prioridade IN ('ALTA', 'URGENTE'))::INT AS criticos
                FROM chamado_suporte cs
                LEFT JOIN categoria cat ON cat.id = cs.id_categoria
                LEFT JOIN categoria cat_pai ON cat_pai.id = cat.id_pai
                WHERE cs.created_at::DATE BETWEEN ? AND ?
                GROUP BY categoria
                ORDER BY quantidade DESC
                """;
        List<Map<String, Object>> lista = new ArrayList<>();
        try (PreparedStatement stmt = conn.prepareStatement(sql)) {
            stmt.setDate(1, Date.valueOf(pf.inicio()));
            stmt.setDate(2, Date.valueOf(pf.fim()));
            try (ResultSet rs = stmt.executeQuery()) {
                while (rs.next()) {
                    Map<String, Object> m = new LinkedHashMap<>();
                    m.put("categoria", rs.getString("categoria"));
                    m.put("quantidade", rs.getInt("quantidade"));
                    m.put("criticos", rs.getInt("criticos"));
                    lista.add(m);
                }
            }
        }
        return lista;
    }

    private List<Map<String, Object>> consultarTaxaDefeitoProdutos(Connection conn, String categoriaRaiz) throws SQLException {
        String sql = """
                SELECT id_produto, sku, nome, categoria_raiz, unidades_vendidas, total_chamados,
                       chamados_abertos, taxa_defeito_pct, taxa_cancelamento_prod_pct, pedidos_cancelados_devolvidos
                FROM vw_bi_suporte_produtos
                WHERE unidades_vendidas >= 3
                  AND total_chamados >= 2
                  AND (? IS NULL OR categoria_raiz = ?)
                ORDER BY taxa_defeito_pct DESC, total_chamados DESC
                LIMIT 20
                """;
        List<Map<String, Object>> lista = new ArrayList<>();
        try (PreparedStatement stmt = conn.prepareStatement(sql)) {
            stmt.setString(1, categoriaRaiz);
            stmt.setString(2, categoriaRaiz);
            try (ResultSet rs = stmt.executeQuery()) {
                while (rs.next()) {
                    Map<String, Object> m = new LinkedHashMap<>();
                    m.put("id", rs.getInt("id_produto"));
                    m.put("sku", rs.getString("sku"));
                    m.put("nome", rs.getString("nome"));
                    m.put("categoria", rs.getString("categoria_raiz"));
                    m.put("unidadesVendidas", rs.getInt("unidades_vendidas"));
                    m.put("totalChamados", rs.getInt("total_chamados"));
                    m.put("chamadosAbertos", rs.getInt("chamados_abertos"));
                    m.put("taxaDefeitoPct", rs.getDouble("taxa_defeito_pct"));
                    m.put("taxaCancelamentoPct", rs.getDouble("taxa_cancelamento_prod_pct"));
                    m.put("pedidosCanceladosDevolvidos", rs.getInt("pedidos_cancelados_devolvidos"));
                    lista.add(m);
                }
            }
        }
        return lista;
    }

    private Map<String, Object> consultarCorrelacaoDefeitoCancelamento(Connection conn, String categoriaRaiz) throws SQLException {
        String sqlCoef = """
                SELECT
                    COALESCE(ROUND(CORR(taxa_defeito_pct, taxa_cancelamento_prod_pct)::NUMERIC, 3), 0) AS coef_pearson,
                    COUNT(*)::INT AS n_produtos
                FROM vw_bi_suporte_produtos
                WHERE unidades_vendidas >= 3
                  AND (? IS NULL OR categoria_raiz = ?)
                """;
        double pearson = 0.0;
        int n = 0;
        try (PreparedStatement stmt = conn.prepareStatement(sqlCoef)) {
            stmt.setString(1, categoriaRaiz);
            stmt.setString(2, categoriaRaiz);
            try (ResultSet rs = stmt.executeQuery()) {
                if (rs.next()) {
                    pearson = rs.getDouble("coef_pearson");
                    n = rs.getInt("n_produtos");
                }
            }
        }

        String sqlPontos = """
                SELECT id_produto, sku, nome, categoria_raiz, unidades_vendidas, total_chamados,
                       taxa_defeito_pct, taxa_cancelamento_prod_pct
                FROM vw_bi_suporte_produtos
                WHERE unidades_vendidas >= 3
                  AND (total_chamados > 0 OR pedidos_cancelados_devolvidos > 0)
                  AND (? IS NULL OR categoria_raiz = ?)
                ORDER BY total_chamados DESC, taxa_cancelamento_prod_pct DESC
                LIMIT 60
                """;
        List<Map<String, Object>> pontos = new ArrayList<>();
        try (PreparedStatement stmt = conn.prepareStatement(sqlPontos)) {
            stmt.setString(1, categoriaRaiz);
            stmt.setString(2, categoriaRaiz);
            try (ResultSet rs = stmt.executeQuery()) {
                while (rs.next()) {
                    Map<String, Object> p = new LinkedHashMap<>();
                    p.put("id", rs.getInt("id_produto"));
                    p.put("sku", rs.getString("sku"));
                    p.put("nome", rs.getString("nome"));
                    p.put("categoria", rs.getString("categoria_raiz"));
                    p.put("unidadesVendidas", rs.getInt("unidades_vendidas"));
                    p.put("totalChamados", rs.getInt("total_chamados"));
                    p.put("xTaxaDefeito", rs.getDouble("taxa_defeito_pct"));
                    p.put("yTaxaCancelamento", rs.getDouble("taxa_cancelamento_prod_pct"));
                    pontos.add(p);
                }
            }
        }

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("coeficientePearson", pearson);
        out.put("amostraProdutos", n);
        out.put("pontos", pontos);
        return out;
    }

    /**
     * Agrupa temas mais frequentes nos chamados combinando o rótulo temático e a coesão semântica
     * via pgvector (`1 - (c.embedding <=> ancora.embedding)` — similaridade de cosseno no PostgreSQL).
     */
    private List<Map<String, Object>> consultarClustersSemanticosChamados(Connection conn, PeriodoFiltro pf) throws SQLException {
        String sql = """
                WITH filtrados AS (
                    SELECT
                        cs.id,
                        COALESCE(cs.tema, 'Outros Problemas') AS tema,
                        cs.titulo,
                        cs.prioridade::TEXT AS prioridade,
                        cs.embedding
                    FROM chamado_suporte cs
                    LEFT JOIN categoria cat ON cat.id = cs.id_categoria
                    LEFT JOIN categoria cat_pai ON cat_pai.id = cat.id_pai
                    WHERE cs.created_at::DATE BETWEEN ? AND ?
                      AND (? IS NULL OR COALESCE(cat_pai.nome, cat.nome, 'Sem Categoria') = ?)
                ),
                ancoras AS (
                    SELECT DISTINCT ON (tema)
                        tema,
                        id AS id_ancora,
                        titulo AS exemplo_titulo,
                        embedding AS emb_ancora
                    FROM filtrados
                    ORDER BY tema, (embedding IS NULL) ASC, id ASC
                ),
                agrupado AS (
                    SELECT
                        f.tema,
                        COUNT(*)::INT AS quantidade,
                        COUNT(*) FILTER (WHERE f.prioridade IN ('ALTA', 'URGENTE'))::INT AS urgentes,
                        a.exemplo_titulo,
                        ROUND(
                            COALESCE(
                                AVG(1 - (f.embedding <=> a.emb_ancora))
                                FILTER (WHERE f.embedding IS NOT NULL AND a.emb_ancora IS NOT NULL),
                                0
                            )::NUMERIC,
                            3
                        ) AS similaridade_media_pgvector
                    FROM filtrados f
                    JOIN ancoras a ON a.tema = f.tema
                    GROUP BY f.tema, a.exemplo_titulo
                )
                SELECT
                    tema,
                    quantidade,
                    urgentes,
                    exemplo_titulo,
                    similaridade_media_pgvector,
                    ROUND((quantidade::NUMERIC / GREATEST(SUM(quantidade) OVER (), 1)) * 100, 1) AS participacao_pct
                FROM agrupado
                ORDER BY quantidade DESC
                """;
        List<Map<String, Object>> lista = new ArrayList<>();
        try (PreparedStatement stmt = conn.prepareStatement(sql)) {
            stmt.setDate(1, Date.valueOf(pf.inicio()));
            stmt.setDate(2, Date.valueOf(pf.fim()));
            stmt.setString(3, pf.categoria());
            stmt.setString(4, pf.categoria());
            try (ResultSet rs = stmt.executeQuery()) {
                while (rs.next()) {
                    Map<String, Object> m = new LinkedHashMap<>();
                    m.put("tema", rs.getString("tema"));
                    m.put("quantidade", rs.getInt("quantidade"));
                    m.put("urgentes", rs.getInt("urgentes"));
                    m.put("exemploTitulo", rs.getString("exemplo_titulo"));
                    m.put("similaridadeMediaVector", rs.getDouble("similaridade_media_pgvector"));
                    m.put("participacaoPct", rs.getDouble("participacao_pct"));
                    lista.add(m);
                }
            }
        }
        return lista;
    }

    // =========================================================================
    // 2.6 INSIGHTS AUTOMÁTICOS (Regras SQL acionáveis com severidade e link de detalhe)
    // =========================================================================
    public List<Map<String, Object>> gerarInsightsAutomaticos(PeriodoFiltro pf) throws SQLException {
        List<Map<String, Object>> insights = new ArrayList<>();
        try (Connection conn = ConnectionFactory.getConnection()) {
            // 1. Variação de faturamento líquido no período e categoria que mais puxou a mudança
            Map<String, Double> kAtual = calcularBlocoKpi(conn, pf.inicio(), pf.fim(), pf.categoria());
            Map<String, Double> kAnt = calcularBlocoKpi(conn, pf.inicioAnterior(), pf.fimAnterior(), pf.categoria());
            double liqAtual = kAtual.getOrDefault("faturamentoLiquido", 0.0);
            double liqAnt = kAnt.getOrDefault("faturamentoLiquido", 0.0);
            if (liqAnt > 0) {
                double deltaPct = arredondar(((liqAtual - liqAnt) / liqAnt) * 100.0, 1);
                String catMotor = descobrirCategoriaMaiorVariacao(conn, pf, deltaPct < 0);
                if (deltaPct <= -5.0) {
                    insights.add(criarInsight(
                            "critico",
                            "Queda de Faturamento no Período",
                            String.format("Faturamento líquido caiu %.1f%% vs. período anterior%s.",
                                    Math.abs(deltaPct), catMotor != null ? ", puxado por " + catMotor : ""),
                            "vendas",
                            "Analisar Vendas e Categorias"
                    ));
                } else if (deltaPct >= 5.0) {
                    insights.add(criarInsight(
                            "informativo",
                            "Crescimento de Receita Líquida",
                            String.format("Faturamento líquido cresceu +%.1f%% vs. período anterior%s.",
                                    deltaPct, catMotor != null ? ", impulsionado por " + catMotor : ""),
                            "vendas",
                            "Ver Evolução de Vendas"
                    ));
                }
            }

            // 2. Ruptura iminente em produtos Classe A (< 7 dias de cobertura)
            String sqlRupturaA = """
                    SELECT COUNT(*)::INT AS qtd, COALESCE(ROUND(SUM(receita_total)::NUMERIC, 0), 0) AS rec
                    FROM vw_bi_curva_abc_estoque
                    WHERE classe_abc = 'A'
                      AND ((cobertura_dias IS NOT NULL AND cobertura_dias < 7.0) OR estoque = 0)
                      AND (? IS NULL OR categoria_raiz = ?)
                    """;
            try (PreparedStatement stmt = conn.prepareStatement(sqlRupturaA)) {
                stmt.setString(1, pf.categoria());
                stmt.setString(2, pf.categoria());
                try (ResultSet rs = stmt.executeQuery()) {
                    if (rs.next() && rs.getInt("qtd") > 0) {
                        int qtd = rs.getInt("qtd");
                        insights.add(criarInsight(
                                "critico",
                                "Risco de Ruptura na Curva A",
                                String.format("%d produto(s) Classe A estão com menos de 7 dias de cobertura de estoque. Reposição imediata recomendada para evitar perda de receita.", qtd),
                                "estoque",
                                "Ver Sugestões de Reposição"
                        ));
                    }
                }
            }

            // 3. Produto com taxa de defeito muito acima da média da sua categoria
            String sqlDefeito = """
                    WITH media_cat AS (
                        SELECT categoria_raiz, GREATEST(AVG(taxa_defeito_pct), 0.5) AS media_taxa
                        FROM vw_bi_suporte_produtos
                        WHERE unidades_vendidas >= 3
                        GROUP BY categoria_raiz
                    )
                    SELECT sp.nome, sp.categoria_raiz, sp.taxa_defeito_pct,
                           ROUND((sp.taxa_defeito_pct / mc.media_taxa)::NUMERIC, 1) AS multiplo
                    FROM vw_bi_suporte_produtos sp
                    JOIN media_cat mc ON mc.categoria_raiz = sp.categoria_raiz
                    WHERE sp.unidades_vendidas >= 4
                      AND sp.total_chamados >= 4
                      AND sp.taxa_defeito_pct >= mc.media_taxa * 2.2
                      AND (? IS NULL OR sp.categoria_raiz = ?)
                    ORDER BY multiplo DESC, sp.total_chamados DESC
                    LIMIT 1
                    """;
            try (PreparedStatement stmt = conn.prepareStatement(sqlDefeito)) {
                stmt.setString(1, pf.categoria());
                stmt.setString(2, pf.categoria());
                try (ResultSet rs = stmt.executeQuery()) {
                    if (rs.next()) {
                        insights.add(criarInsight(
                                "critico",
                                "Anomalia de Defeito Pós-Venda",
                                String.format("\"%s\" tem taxa de defeito de %.1f%% (%.1fx acima da média de %s). Avalie lote e fornecedor.",
                                        rs.getString("nome"), rs.getDouble("taxa_defeito_pct"), rs.getDouble("multiplo"), rs.getString("categoria_raiz")),
                                "suporte",
                                "Inspecionar Qualidade e Suporte"
                        ));
                    }
                }
            }

            // 4. Clientes "Em risco" com alto LTV acumulado
            String sqlRisco = """
                    SELECT COUNT(*)::INT AS qtd, COALESCE(ROUND(SUM(ltv)::NUMERIC, 2), 0) AS ltv_soma
                    FROM vw_bi_clientes_rfm
                    WHERE segmento = 'Em risco'
                    """;
            try (Statement stmt = conn.createStatement();
                 ResultSet rs = stmt.executeQuery(sqlRisco)) {
                if (rs.next() && rs.getInt("qtd") > 0) {
                    insights.add(criarInsight(
                            "atencao",
                            "Oportunidade de Reativação (RFM)",
                            String.format("%d clientes do segmento 'Em risco' somam R$ %s em LTV histórico. Sugerida campanha de reativação com cupom personalizado.",
                                    rs.getInt("qtd"), formatarMoedaBr(rs.getDouble("ltv_soma"))),
                            "clientes",
                            "Exportar Segmento Em Risco"
                    ));
                }
            }

            // 5. Capital imobilizado em estoque parado (> 60 dias sem venda)
            String sqlParado = """
                    SELECT COUNT(*)::INT AS skus, COALESCE(ROUND(SUM(capital_imobilizado)::NUMERIC, 2), 0) AS capital
                    FROM vw_bi_curva_abc_estoque
                    WHERE estoque > 0 AND dias_sem_venda >= 60
                      AND (? IS NULL OR categoria_raiz = ?)
                    """;
            try (PreparedStatement stmt = conn.prepareStatement(sqlParado)) {
                stmt.setString(1, pf.categoria());
                stmt.setString(2, pf.categoria());
                try (ResultSet rs = stmt.executeQuery()) {
                    if (rs.next() && rs.getInt("skus") > 0) {
                        insights.add(criarInsight(
                                "atencao",
                                "Capital Imobilizado em Estoque Parado",
                                String.format("R$ %s estão imobilizados em %d SKUs sem venda há 60+ dias. Considere liquidação ou kits promocionais.",
                                        formatarMoedaBr(rs.getDouble("capital")), rs.getInt("skus")),
                                "estoque",
                                "Analisar Estoque Parado"
                        ));
                    }
                }
            }

            // 6. Combo Cross-Sell de maior Lift / Confiança no Market Basket
            String sqlCombo = """
                    SELECT produto_a, produto_b, confianca_a_para_b_pct, lift, vezes_juntos
                    FROM mv_bi_market_basket
                    ORDER BY vezes_juntos DESC, lift DESC
                    LIMIT 1
                    """;
            try (Statement stmt = conn.createStatement();
                 ResultSet rs = stmt.executeQuery(sqlCombo)) {
                if (rs.next()) {
                    insights.add(criarInsight(
                            "informativo",
                            "Sugestão de Combo Cross-Sell",
                            String.format("%.1f%% de quem compra \"%s\" também leva \"%s\" (Lift %.1fx em %d pedidos). Crie um combo na vitrine.",
                                    rs.getDouble("confianca_a_para_b_pct"), rs.getString("produto_a"), rs.getString("produto_b"),
                                    rs.getDouble("lift"), rs.getInt("vezes_juntos")),
                            "produtos",
                            "Ver Market Basket"
                    ));
                }
            }
        }
        return insights;
    }

    private String descobrirCategoriaMaiorVariacao(Connection conn, PeriodoFiltro pf, boolean buscarQueda) throws SQLException {
        String ordem = buscarQueda ? "diff ASC" : "diff DESC";
        String sql = """
                WITH por_cat AS (
                    SELECT
                        COALESCE(cat_pai.nome, cat.nome, 'Sem Categoria') AS cat,
                        COALESCE(SUM(ip.quantidade * ip.preco_unitario) FILTER (WHERE p.data BETWEEN ? AND ?), 0) AS atual,
                        COALESCE(SUM(ip.quantidade * ip.preco_unitario) FILTER (WHERE p.data BETWEEN ? AND ?), 0) AS anterior
                    FROM pedido p
                    JOIN item_pedido ip ON ip.id_pedido = p.id
                    JOIN produto pr ON pr.id = ip.id_produto
                    LEFT JOIN categoria cat ON cat.id = pr.id_categoria
                    LEFT JOIN categoria cat_pai ON cat_pai.id = cat.id_pai
                    WHERE p.status NOT IN ('CANCELADO', 'DEVOLVIDO')
                      AND p.data BETWEEN ? AND ?
                    GROUP BY COALESCE(cat_pai.nome, cat.nome, 'Sem Categoria')
                )
                SELECT cat, (atual - anterior) AS diff
                FROM por_cat
                ORDER BY %s
                LIMIT 1
                """.formatted(ordem);
        try (PreparedStatement stmt = conn.prepareStatement(sql)) {
            stmt.setDate(1, Date.valueOf(pf.inicio()));
            stmt.setDate(2, Date.valueOf(pf.fim()));
            stmt.setDate(3, Date.valueOf(pf.inicioAnterior()));
            stmt.setDate(4, Date.valueOf(pf.fimAnterior()));
            stmt.setDate(5, Date.valueOf(pf.inicioAnterior()));
            stmt.setDate(6, Date.valueOf(pf.fim()));
            try (ResultSet rs = stmt.executeQuery()) {
                if (rs.next()) {
                    return rs.getString("cat");
                }
            }
        }
        return null;
    }

    private Map<String, Object> criarInsight(String severidade, String titulo, String mensagem, String secaoDestino, String acaoLabel) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("severidade", severidade);
        m.put("titulo", titulo);
        m.put("mensagem", mensagem);
        m.put("secaoDestino", secaoDestino);
        m.put("acaoLabel", acaoLabel);
        return m;
    }

    // =========================================================================
    // ENDPOINTS ADMINISTRATIVOS EXTRAS: CATEGORIAS E CHAMADOS DE SUPORTE
    // =========================================================================
    public List<Map<String, Object>> listarCategorias() throws SQLException {
        String sql = """
                SELECT c.id, c.nome, c.slug, c.id_pai, cp.nome AS pai_nome
                FROM categoria c
                LEFT JOIN categoria cp ON cp.id = c.id_pai
                ORDER BY COALESCE(cp.nome, c.nome), c.id_pai NULLS FIRST, c.nome
                """;
        List<Map<String, Object>> lista = new ArrayList<>();
        try (Connection conn = ConnectionFactory.getConnection();
             Statement stmt = conn.createStatement();
             ResultSet rs = stmt.executeQuery(sql)) {
            while (rs.next()) {
                Map<String, Object> m = new LinkedHashMap<>();
                m.put("id", rs.getInt("id"));
                m.put("nome", rs.getString("nome"));
                m.put("slug", rs.getString("slug"));
                int paiId = rs.getInt("id_pai");
                m.put("idPai", rs.wasNull() ? null : paiId);
                m.put("paiNome", rs.getString("pai_nome"));
                lista.add(m);
            }
        }
        return lista;
    }

    public List<Map<String, Object>> listarChamadosAdmin(int limite) throws SQLException {
        String sql = """
                SELECT cs.id, cs.titulo, cs.status::TEXT AS status, cs.prioridade::TEXT AS prioridade,
                       COALESCE(cs.tema, 'Geral') AS tema,
                       cs.id_solicitante, u.nome AS solicitante_nome,
                       cs.id_produto, COALESCE(pr.nome, '-') AS produto_nome,
                       COALESCE(cat_pai.nome, cat.nome, 'Geral') AS categoria_nome,
                       cs.created_at::DATE::TEXT AS data_abertura,
                       cs.resolvido_em::DATE::TEXT AS data_resolucao
                FROM chamado_suporte cs
                JOIN usuario u ON u.id = cs.id_solicitante
                LEFT JOIN produto pr ON pr.id = cs.id_produto
                LEFT JOIN categoria cat ON cat.id = cs.id_categoria
                LEFT JOIN categoria cat_pai ON cat_pai.id = cat.id_pai
                ORDER BY cs.id DESC
                LIMIT ?
                """;
        List<Map<String, Object>> lista = new ArrayList<>();
        try (Connection conn = ConnectionFactory.getConnection();
             PreparedStatement stmt = conn.prepareStatement(sql)) {
            stmt.setInt(1, Math.max(50, Math.min(limite, 1500)));
            try (ResultSet rs = stmt.executeQuery()) {
                while (rs.next()) {
                    Map<String, Object> m = new LinkedHashMap<>();
                    m.put("id", rs.getInt("id"));
                    m.put("titulo", rs.getString("titulo"));
                    m.put("status", rs.getString("status"));
                    m.put("prioridade", rs.getString("prioridade"));
                    m.put("tema", rs.getString("tema"));
                    m.put("idSolicitante", rs.getInt("id_solicitante"));
                    m.put("solicitanteNome", rs.getString("solicitante_nome"));
                    int idProd = rs.getInt("id_produto");
                    m.put("idProduto", rs.wasNull() ? null : idProd);
                    m.put("produtoNome", rs.getString("produto_nome"));
                    m.put("categoriaNome", rs.getString("categoria_nome"));
                    m.put("dataAbertura", rs.getString("data_abertura"));
                    m.put("dataResolucao", rs.getString("data_resolucao"));
                    lista.add(m);
                }
            }
        }
        return lista;
    }

    public boolean atualizarStatusChamado(int id, String novoStatus, String novaPrioridade) throws SQLException {
        String st = novoStatus != null ? novoStatus.trim().toUpperCase() : "EM_ANDAMENTO";
        String pr = novaPrioridade != null ? novaPrioridade.trim().toUpperCase() : null;
        boolean resolvendo = "RESOLVIDO".equals(st) || "FECHADO".equals(st);

        String sql = """
                UPDATE chamado_suporte
                SET status = ?::status_chamado,
                    prioridade = COALESCE(?::prioridade_chamado, prioridade),
                    primeira_resposta_em = COALESCE(primeira_resposta_em, CURRENT_TIMESTAMP),
                    resolvido_em = CASE WHEN ? THEN COALESCE(resolvido_em, CURRENT_TIMESTAMP) ELSE resolvido_em END,
                    updated_at = CURRENT_TIMESTAMP
                WHERE id = ?
                """;
        try (Connection conn = ConnectionFactory.getConnection();
             PreparedStatement stmt = conn.prepareStatement(sql)) {
            stmt.setString(1, st);
            if (pr != null && !pr.isBlank()) {
                stmt.setString(2, pr);
            } else {
                stmt.setNull(2, java.sql.Types.VARCHAR);
            }
            stmt.setBoolean(3, resolvendo);
            stmt.setInt(4, id);
            return stmt.executeUpdate() > 0;
        }
    }

    public boolean ajustarEstoqueProduto(int idProduto, int novoEstoque, Integer novoEstoqueMinimo) throws SQLException {
        String sql = """
                UPDATE produto
                SET estoque = ?,
                    estoque_minimo = COALESCE(?, estoque_minimo),
                    updated_at = ?
                WHERE id = ?
                """;
        try (Connection conn = ConnectionFactory.getConnection();
             PreparedStatement stmt = conn.prepareStatement(sql)) {
            stmt.setInt(1, Math.max(0, novoEstoque));
            if (novoEstoqueMinimo != null && novoEstoqueMinimo >= 0) {
                stmt.setInt(2, novoEstoqueMinimo);
            } else {
                stmt.setNull(2, java.sql.Types.INTEGER);
            }
            stmt.setTimestamp(3, Timestamp.from(Instant.now()));
            stmt.setInt(4, idProduto);
            return stmt.executeUpdate() > 0;
        }
    }

    public void atualizarMaterializedViews() throws SQLException {
        try (Connection conn = ConnectionFactory.getConnection();
             Statement stmt = conn.createStatement()) {
            stmt.execute("REFRESH MATERIALIZED VIEW mv_bi_vendas_diarias");
            stmt.execute("REFRESH MATERIALIZED VIEW mv_bi_market_basket");
        }
    }

    private Map<String, Object> mapaPeriodo(PeriodoFiltro pf) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("inicio", pf.inicio().toString());
        m.put("fim", pf.fim().toString());
        m.put("inicioAnterior", pf.inicioAnterior().toString());
        m.put("fimAnterior", pf.fimAnterior().toString());
        m.put("dias", pf.dias());
        m.put("categoria", pf.categoria() != null ? pf.categoria() : "todas");
        return m;
    }

    private double arredondar(double valor, int casas) {
        if (Double.isNaN(valor) || Double.isInfinite(valor)) return 0.0;
        return BigDecimal.valueOf(valor).setScale(casas, RoundingMode.HALF_UP).doubleValue();
    }

    private String formatarMoedaBr(double valor) {
        return String.format(java.util.Locale.forLanguageTag("pt-BR"), "%,.2f", valor);
    }
}
