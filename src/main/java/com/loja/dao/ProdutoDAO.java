package com.loja.dao;

import com.loja.model.Produto;

import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.ArrayList;
import java.util.List;

/**
 * DAO com consultas da tabela produto.
 */
public class ProdutoDAO implements CrudDAO<Produto> {

    @Override
    public void inserir(Produto produto) throws SQLException {
        String sql = "INSERT INTO produto (nome, preco, custo_unitario, estoque, estoque_minimo, id_categoria, id_fornecedor, sku) VALUES (?, ?, ?, ?, ?, ?, ?, ?)";

        try (Connection conn = ConnectionFactory.getConnection();
             PreparedStatement stmt = conn.prepareStatement(sql)) {
            stmt.setString(1, produto.getNome());
            stmt.setBigDecimal(2, produto.getPreco());
            stmt.setBigDecimal(3, produto.getCustoUnitario() != null ? produto.getCustoUnitario() : (produto.getPreco() != null ? produto.getPreco().multiply(new java.math.BigDecimal("0.65")) : null));
            stmt.setInt(4, produto.getEstoque() != null ? produto.getEstoque() : 0);
            stmt.setInt(5, produto.getEstoqueMinimo() != null ? produto.getEstoqueMinimo() : 10);
            definirIntOpcional(stmt, 6, produto.getIdCategoria());
            definirFornecedor(stmt, 7, produto.getIdFornecedor());
            String sku = (produto.getSku() != null && !produto.getSku().isBlank())
                    ? produto.getSku().trim()
                    : "SKU-" + java.util.UUID.randomUUID().toString().substring(0, 12).toUpperCase();
            stmt.setString(8, sku);
            stmt.executeUpdate();
        }
    }

    @Override
    public List<Produto> listarTodos() throws SQLException {
        String sql = """
                SELECT p.id, p.sku, p.nome, p.preco, p.custo_unitario, p.estoque, p.estoque_minimo,
                       p.id_categoria, COALESCE(c.nome, 'Sem categoria') AS categoria_nome, p.id_fornecedor
                FROM produto p
                LEFT JOIN categoria c ON c.id = p.id_categoria
                ORDER BY p.id
                """;
        List<Produto> produtos = new ArrayList<>();

        try (Connection conn = ConnectionFactory.getConnection();
             Statement stmt = conn.createStatement();
             ResultSet rs = stmt.executeQuery(sql)) {
            while (rs.next()) {
                produtos.add(montarProduto(rs));
            }
        }

        return produtos;
    }

    @Override
    public Produto buscarPorId(int id) throws SQLException {
        String sql = """
                SELECT p.id, p.sku, p.nome, p.preco, p.custo_unitario, p.estoque, p.estoque_minimo,
                       p.id_categoria, COALESCE(c.nome, 'Sem categoria') AS categoria_nome, p.id_fornecedor
                FROM produto p
                LEFT JOIN categoria c ON c.id = p.id_categoria
                WHERE p.id = ?
                """;

        try (Connection conn = ConnectionFactory.getConnection();
             PreparedStatement stmt = conn.prepareStatement(sql)) {
            stmt.setInt(1, id);
            try (ResultSet rs = stmt.executeQuery()) {
                if (rs.next()) {
                    return montarProduto(rs);
                }
            }
        }

        return null;
    }

    @Override
    public boolean atualizar(Produto produto) throws SQLException {
        String sql = """
                UPDATE produto
                SET nome = ?,
                    preco = ?,
                    custo_unitario = COALESCE(?, custo_unitario),
                    estoque = COALESCE(?, estoque),
                    estoque_minimo = COALESCE(?, estoque_minimo),
                    id_categoria = COALESCE(?, id_categoria),
                    id_fornecedor = ?
                WHERE id = ?
                """;

        try (Connection conn = ConnectionFactory.getConnection();
             PreparedStatement stmt = conn.prepareStatement(sql)) {
            stmt.setString(1, produto.getNome());
            stmt.setBigDecimal(2, produto.getPreco());
            stmt.setBigDecimal(3, produto.getCustoUnitario());
            definirIntOpcional(stmt, 4, produto.getEstoque());
            definirIntOpcional(stmt, 5, produto.getEstoqueMinimo());
            definirIntOpcional(stmt, 6, produto.getIdCategoria());
            definirFornecedor(stmt, 7, produto.getIdFornecedor());
            stmt.setInt(8, produto.getId());
            return stmt.executeUpdate() > 0;
        }
    }

    @Override
    public boolean deletar(int id) throws SQLException {
        String sql = "DELETE FROM produto WHERE id = ?";

        try (Connection conn = ConnectionFactory.getConnection();
             PreparedStatement stmt = conn.prepareStatement(sql)) {
            stmt.setInt(1, id);
            return stmt.executeUpdate() > 0;
        }
    }

    /**
     * No novo schema o fornecedor é opcional (FK anulável): id 0 significa "sem fornecedor".
     */
    private void definirFornecedor(PreparedStatement stmt, int indice, int idFornecedor) throws SQLException {
        if (idFornecedor > 0) {
            stmt.setInt(indice, idFornecedor);
        } else {
            stmt.setNull(indice, java.sql.Types.INTEGER);
        }
    }

    private void definirIntOpcional(PreparedStatement stmt, int indice, Integer valor) throws SQLException {
        if (valor != null && valor >= 0) {
            stmt.setInt(indice, valor);
        } else {
            stmt.setNull(indice, java.sql.Types.INTEGER);
        }
    }

    private Produto montarProduto(ResultSet rs) throws SQLException {
        Produto produto = new Produto();
        produto.setId(rs.getInt("id"));
        produto.setSku(rs.getString("sku"));
        produto.setNome(rs.getString("nome"));
        produto.setPreco(rs.getBigDecimal("preco"));
        produto.setCustoUnitario(rs.getBigDecimal("custo_unitario"));
        produto.setEstoque(rs.getInt("estoque"));
        produto.setEstoqueMinimo(rs.getInt("estoque_minimo"));
        int idCat = rs.getInt("id_categoria");
        produto.setIdCategoria(rs.wasNull() ? null : idCat);
        produto.setCategoriaNome(rs.getString("categoria_nome"));
        produto.setIdFornecedor(rs.getInt("id_fornecedor"));
        return produto;
    }
}
