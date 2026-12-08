package com.loja.api;

import com.google.gson.Gson;
import com.google.gson.JsonObject;
import com.loja.dao.BiDAO;
import com.loja.dao.BiDAO.PeriodoFiltro;
import spark.Request;

import static spark.Spark.before;
import static spark.Spark.get;
import static spark.Spark.halt;
import static spark.Spark.post;
import static spark.Spark.put;

/**
 * Controller REST do módulo de Business Intelligence (BI) e operações administrativas avançadas.
 * Protegido por verificação de papel ADMIN no header X-User-Role.
 */
public class BiController {

    private final Gson gson;
    private final BiDAO biDAO;

    public BiController(Gson gson) {
        this.gson = gson;
        this.biDAO = new BiDAO();
    }

    public void registrarRotas() {
        // Proteção RBAC para todas as rotas de BI (acesso restrito ao papel ADMIN)
        before("/api/bi/*", (req, res) -> {
            if ("OPTIONS".equalsIgnoreCase(req.requestMethod())) {
                return;
            }
            String papel = req.headers("X-User-Role");
            if (!"ADMIN".equalsIgnoreCase(papel)) {
                res.type("application/json");
                halt(403, gson.toJson(new ApiResponse("Acesso negado: o módulo de Business Intelligence é restrito ao papel ADMIN.")));
            }
        });

        get("/api/bi/kpis", (req, res) -> {
            res.type("application/json");
            try {
                PeriodoFiltro pf = lerFiltro(req);
                return gson.toJson(biDAO.obterKpis(pf));
            } catch (Exception e) {
                res.status(500);
                return gson.toJson(new ApiResponse("Erro ao consultar KPIs: " + e.getMessage()));
            }
        });

        get("/api/bi/vendas", (req, res) -> {
            res.type("application/json");
            try {
                PeriodoFiltro pf = lerFiltro(req);
                String granularidade = req.queryParams("granularidade");
                return gson.toJson(biDAO.obterAnaliseVendas(pf, granularidade));
            } catch (Exception e) {
                res.status(500);
                return gson.toJson(new ApiResponse("Erro ao consultar análise de vendas: " + e.getMessage()));
            }
        });

        get("/api/bi/produtos-estoque", (req, res) -> {
            res.type("application/json");
            try {
                PeriodoFiltro pf = lerFiltro(req);
                int diasSemVenda = parseInteiro(req.queryParams("diasSemVenda"), 60);
                return gson.toJson(biDAO.obterAnaliseProdutosEstoque(pf, diasSemVenda));
            } catch (Exception e) {
                res.status(500);
                return gson.toJson(new ApiResponse("Erro ao consultar produtos e estoque: " + e.getMessage()));
            }
        });

        get("/api/bi/clientes", (req, res) -> {
            res.type("application/json");
            try {
                String segmento = req.queryParams("segmento");
                return gson.toJson(biDAO.obterAnaliseClientes(segmento));
            } catch (Exception e) {
                res.status(500);
                return gson.toJson(new ApiResponse("Erro ao consultar análise de clientes: " + e.getMessage()));
            }
        });

        get("/api/bi/suporte", (req, res) -> {
            res.type("application/json");
            try {
                PeriodoFiltro pf = lerFiltro(req);
                return gson.toJson(biDAO.obterAnaliseSuporte(pf));
            } catch (Exception e) {
                res.status(500);
                return gson.toJson(new ApiResponse("Erro ao consultar pós-venda e suporte: " + e.getMessage()));
            }
        });

        get("/api/bi/insights", (req, res) -> {
            res.type("application/json");
            try {
                PeriodoFiltro pf = lerFiltro(req);
                return gson.toJson(biDAO.gerarInsightsAutomaticos(pf));
            } catch (Exception e) {
                res.status(500);
                return gson.toJson(new ApiResponse("Erro ao gerar insights automáticos: " + e.getMessage()));
            }
        });

        post("/api/bi/refresh", (req, res) -> {
            res.type("application/json");
            try {
                biDAO.atualizarMaterializedViews();
                return gson.toJson(new ApiResponse("Materialized views atualizadas com sucesso."));
            } catch (Exception e) {
                res.status(500);
                return gson.toJson(new ApiResponse("Erro ao atualizar views materializadas: " + e.getMessage()));
            }
        });

        // Rotas administrativas auxiliares para o Painel (Categorias, Chamados de Suporte e Reposição rápida de Estoque)
        get("/api/categoria", (req, res) -> {
            res.type("application/json");
            try {
                return gson.toJson(biDAO.listarCategorias());
            } catch (Exception e) {
                res.status(500);
                return gson.toJson(new ApiResponse("Erro ao listar categorias: " + e.getMessage()));
            }
        });

        get("/api/chamado", (req, res) -> {
            res.type("application/json");
            try {
                int limite = parseInteiro(req.queryParams("limite"), 500);
                return gson.toJson(biDAO.listarChamadosAdmin(limite));
            } catch (Exception e) {
                res.status(500);
                return gson.toJson(new ApiResponse("Erro ao listar chamados: " + e.getMessage()));
            }
        });

        put("/api/chamado/:id", (req, res) -> {
            res.type("application/json");
            try {
                int id = Integer.parseInt(req.params(":id"));
                JsonObject body = gson.fromJson(req.body(), JsonObject.class);
                String status = body != null && body.has("status") && !body.get("status").isJsonNull()
                        ? body.get("status").getAsString() : null;
                String prioridade = body != null && body.has("prioridade") && !body.get("prioridade").isJsonNull()
                        ? body.get("prioridade").getAsString() : null;
                boolean ok = biDAO.atualizarStatusChamado(id, status, prioridade);
                if (!ok) {
                    res.status(404);
                    return gson.toJson(new ApiResponse("Chamado não encontrado."));
                }
                return gson.toJson(new ApiResponse("Chamado atualizado com sucesso."));
            } catch (Exception e) {
                res.status(400);
                return gson.toJson(new ApiResponse("Erro ao atualizar chamado: " + e.getMessage()));
            }
        });

        put("/api/estoque/:id", (req, res) -> {
            res.type("application/json");
            try {
                int id = Integer.parseInt(req.params(":id"));
                JsonObject body = gson.fromJson(req.body(), JsonObject.class);
                int estoque = body != null && body.has("estoque") ? body.get("estoque").getAsInt() : 0;
                Integer estoqueMin = (body != null && body.has("estoqueMinimo") && !body.get("estoqueMinimo").isJsonNull())
                        ? body.get("estoqueMinimo").getAsInt() : null;
                boolean ok = biDAO.ajustarEstoqueProduto(id, estoque, estoqueMin);
                if (!ok) {
                    res.status(404);
                    return gson.toJson(new ApiResponse("Produto não encontrado."));
                }
                return gson.toJson(new ApiResponse("Estoque atualizado com sucesso."));
            } catch (Exception e) {
                res.status(400);
                return gson.toJson(new ApiResponse("Erro ao atualizar estoque: " + e.getMessage()));
            }
        });
    }

    private PeriodoFiltro lerFiltro(Request req) throws Exception {
        return biDAO.resolverPeriodo(
                req.queryParams("periodo"),
                req.queryParams("inicio"),
                req.queryParams("fim"),
                req.queryParams("categoria")
        );
    }

    private int parseInteiro(String valor, int padrao) {
        if (valor == null || valor.isBlank()) return padrao;
        try {
            return Integer.parseInt(valor.trim());
        } catch (NumberFormatException e) {
            return padrao;
        }
    }
}
