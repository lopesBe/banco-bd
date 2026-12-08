-- Migração 3: Colunas e índices de Business Intelligence (BI)
-- Aditiva e 100% retrocompatível com os DAOs Java existentes.

-- Novos valores para status_pedido
ALTER TYPE "status_pedido" ADD VALUE IF NOT EXISTS 'DEVOLVIDO';
ALTER TYPE "status_pedido" ADD VALUE IF NOT EXISTS 'EM_ATRASO';

-- Produto: custo unitário atual e estoque mínimo
ALTER TABLE "produto" ADD COLUMN "custo_unitario" DECIMAL(10,2);
ALTER TABLE "produto" ADD COLUMN "estoque_minimo" INTEGER NOT NULL DEFAULT 10;

-- Pedido: desconto, data de pagamento, prazo e entrega
ALTER TABLE "pedido" ADD COLUMN "desconto" DECIMAL(10,2) NOT NULL DEFAULT 0;
ALTER TABLE "pedido" ADD COLUMN "data_pagamento" TIMESTAMP(3);
ALTER TABLE "pedido" ADD COLUMN "prazo_entrega" DATE;
ALTER TABLE "pedido" ADD COLUMN "data_entrega" TIMESTAMP(3);

-- ItemPedido: snapshot do custo unitário na data da venda
ALTER TABLE "item_pedido" ADD COLUMN "custo_unitario" DECIMAL(10,2);

-- ChamadoSuporte: tema, SLA (primeira resposta e resolução) e vínculo com pedido
ALTER TABLE "chamado_suporte" ADD COLUMN "tema" VARCHAR(80);
ALTER TABLE "chamado_suporte" ADD COLUMN "id_pedido" INTEGER;
ALTER TABLE "chamado_suporte" ADD COLUMN "primeira_resposta_em" TIMESTAMP(3);
ALTER TABLE "chamado_suporte" ADD COLUMN "resolvido_em" TIMESTAMP(3);

ALTER TABLE "chamado_suporte"
  ADD CONSTRAINT "chamado_suporte_id_pedido_fkey"
  FOREIGN KEY ("id_pedido") REFERENCES "pedido"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

-- Índices compostos e de filtro para consultas analíticas de BI
CREATE INDEX "produto_estoque_idx" ON "produto"("estoque");
CREATE INDEX "pedido_status_data_idx" ON "pedido"("status", "data");
CREATE INDEX "pedido_created_at_idx" ON "pedido"("created_at");
CREATE INDEX "pedido_id_usuario_status_data_idx" ON "pedido"("id_usuario", "status", "data");
CREATE INDEX "item_pedido_id_pedido_id_produto_idx" ON "item_pedido"("id_pedido", "id_produto");
CREATE INDEX "chamado_suporte_id_pedido_idx" ON "chamado_suporte"("id_pedido");
CREATE INDEX "chamado_suporte_created_at_status_idx" ON "chamado_suporte"("created_at", "status");
CREATE INDEX "chamado_suporte_tema_idx" ON "chamado_suporte"("tema");
