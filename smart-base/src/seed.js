// Seeder: popula o banco com massa de dados realista para BI & RAG (idempotente).
// Uso: node src/seed.js
//
// Volumes: 50 categorias, 350 usuários, 3.000 produtos (100% com custo),
// 5.000 chamados (com SLA e vínculo a produtos/pedidos), 1.000 artigos e
// 4.200 pedidos distribuídos em 15 meses com sazonalidade (picos em Black Friday e Natal),
// distribuição Pareto de produtos/clientes, combos de Market Basket e preservação de embeddings.
const { fakerPT_BR: faker } = require('@faker-js/faker');
const { prisma } = require('./db');
const D = require('./dados-eletronicos');

const TAMANHO_LOTE = 500;
const QTD = {
  usuarios: 350,
  fornecedores: 30,
  produtos: 3000,
  chamados: 5000,
  pedidos: 4200,
};

const NOMES_TEMAS_PROBLEMA = {
  'nao-liga': 'Aparelho não liga / Sem energia',
  bateria: 'Bateria e Carregamento',
  tela: 'Tela, Display e Touch',
  garantia: 'Acionamento de Garantia',
  troca: 'Troca, Devolução e Arrependimento',
  conectividade: 'Wi-Fi, Bluetooth e Rede',
  superaquecimento: 'Superaquecimento e Ruído Térmico',
  audio: 'Áudio, Microfone e Som',
  software: 'Travamento, Firmware e Aplicativo',
  conta: 'Acesso à Conta e Cadastro',
  entrega: 'Atraso de Entrega, Avaria e NF',
};

faker.seed(2026); // resultados reproduzíveis

const pick = (lista) => faker.helpers.arrayElement(lista);
const preencher = (texto, valores) => texto.replace(/\{(\w+)\}/g, (_, k) => valores[k] ?? `{${k}}`);
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const slugify = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');

function log(msg) {
  console.log(`[${new Date().toISOString().slice(11, 19)}] ${msg}`);
}

async function inserirEmLotes(nome, modelo, registros) {
  let feitos = 0;
  for (let i = 0; i < registros.length; i += TAMANHO_LOTE) {
    const lote = registros.slice(i, i + TAMANHO_LOTE);
    await prisma[modelo].createMany({ data: lote });
    feitos += lote.length;
    process.stdout.write(`\r    ${nome}: ${feitos}/${registros.length}`);
  }
  process.stdout.write('\n');
}

// Preserva embeddings existentes em tabelas temporárias para não exigir 10 min de recálculo
async function fazerBackupEmbeddings() {
  log('Salvando backup temporário dos embeddings existentes (se houver)...');
  await prisma.$executeRawUnsafe(`
    CREATE TEMP TABLE IF NOT EXISTS tmp_emb_produto AS
    SELECT id, embedding::text AS emb FROM produto WHERE embedding IS NOT NULL;
  `);
  await prisma.$executeRawUnsafe(`
    CREATE TEMP TABLE IF NOT EXISTS tmp_emb_chamado AS
    SELECT id, embedding::text AS emb FROM chamado_suporte WHERE embedding IS NOT NULL;
  `);
  await prisma.$executeRawUnsafe(`
    CREATE TEMP TABLE IF NOT EXISTS tmp_emb_artigo AS
    SELECT id, embedding::text AS emb FROM artigo_base WHERE embedding IS NOT NULL;
  `);
}

async function restaurarEmbeddings() {
  log('Restaurando embeddings preservados...');
  await prisma.$executeRawUnsafe(`
    UPDATE produto p SET embedding = t.emb::vector
    FROM tmp_emb_produto t WHERE p.id = t.id;
  `);
  await prisma.$executeRawUnsafe(`
    UPDATE chamado_suporte c SET embedding = t.emb::vector
    FROM tmp_emb_chamado t WHERE c.id = t.id;
  `);
  await prisma.$executeRawUnsafe(`
    UPDATE artigo_base a SET embedding = t.emb::vector
    FROM tmp_emb_artigo t WHERE a.id = t.id;
  `);
}

async function limpar() {
  log('Limpando tabelas (TRUNCATE ... RESTART IDENTITY CASCADE)...');
  await prisma.$executeRawUnsafe(
    'TRUNCATE TABLE "item_pedido", "pedido", "custo_produto", "chamado_suporte", "artigo_base", "produto", "fornecedor", "categoria", "usuario" RESTART IDENTITY CASCADE'
  );
}

async function seedCategorias() {
  log('Criando categorias e subcategorias...');
  const raizes = D.CATALOGO.map((c) => ({ nome: c.nome, slug: slugify(c.nome) }));
  await prisma.categoria.createMany({ data: raizes });
  const raizesDb = await prisma.categoria.findMany({ select: { id: true, slug: true } });
  const idRaiz = Object.fromEntries(raizesDb.map((r) => [r.slug, r.id]));

  const subs = [];
  for (const raiz of D.CATALOGO) {
    for (const sub of raiz.subs) {
      subs.push({ nome: sub.nome, slug: slugify(`${raiz.nome}-${sub.nome}`), paiId: idRaiz[slugify(raiz.nome)] });
    }
  }
  await prisma.categoria.createMany({ data: subs });

  const todas = await prisma.categoria.findMany({ select: { id: true, nome: true, slug: true, paiId: true } });
  log(`    ${todas.length} categorias (${raizes.length} raízes + ${subs.length} subcategorias)`);
  return todas;
}

async function seedUsuarios(agora) {
  log(`Criando ${QTD.usuarios} usuários...`);
  const usuarios = [
    { nome: 'Administrador da Loja', email: 'admin@smartbase.com.br', cidade: 'Lages', papel: 'ADMIN', createdAt: new Date(agora.getTime() - 500 * 86400000) },
    { nome: 'Usuário Teste', email: 'teste@smartbase.com', cidade: 'Lages', papel: 'CLIENTE', createdAt: new Date(agora.getTime() - 240 * 86400000) },
  ];
  for (let i = 0; i < 8; i++) {
    usuarios.push({
      nome: faker.person.fullName(),
      email: `atendente${i + 1}@smartbase.com.br`,
      cidade: 'Lages',
      papel: 'ATENDENTE',
      createdAt: new Date(agora.getTime() - 480 * 86400000),
    });
  }

  // Clientes com datas de entrada distribuídas ao longo dos últimos 16 meses (para análise de coorte e novos vs recorrentes)
  while (usuarios.length < QTD.usuarios) {
    const nome = faker.person.fullName();
    const diasAtras = faker.number.int({ min: 2, max: 460 });
    usuarios.push({
      nome,
      email: `${slugify(nome).replace(/-/g, '.')}.${usuarios.length}@${pick(['gmail.com', 'outlook.com', 'hotmail.com', 'yahoo.com.br'])}`,
      cidade: faker.location.city(),
      papel: 'CLIENTE',
      createdAt: new Date(agora.getTime() - diasAtras * 86400000),
    });
  }
  await inserirEmLotes('usuarios', 'usuario', usuarios);
  return prisma.usuario.findMany({ select: { id: true, papel: true, createdAt: true } });
}

async function seedFornecedores() {
  log(`Criando ${QTD.fornecedores} fornecedores...`);
  const fornecedores = [];
  for (let i = 0; i < QTD.fornecedores; i++) {
    const n = faker.string.numeric(8) + '0001' + faker.string.numeric(2);
    fornecedores.push({
      nome: `${faker.company.name()} Eletrônicos`,
      cnpj: `${n.slice(0, 2)}.${n.slice(2, 5)}.${n.slice(5, 8)}/${n.slice(8, 12)}-${n.slice(12, 14)}`,
      cidade: faker.location.city(),
    });
  }
  await inserirEmLotes('fornecedores', 'fornecedor', fornecedores);
  return prisma.fornecedor.findMany({ select: { id: true } });
}

function descricaoProduto(nome, sub) {
  const atributos = Object.entries(sub.atributos).map(([k, v]) => ({ k, v: pick(v) }));
  const valores = { nome, uso: sub.uso, tipo: sub.tipo };
  const specs = atributos.map((a) => `${a.k}: ${a.v}`).join('; ');
  return {
    atributos,
    texto: [
      preencher(pick(D.PRODUTO_ABERTURAS), valores),
      `Especificações principais — ${specs}.`,
      preencher(pick(D.PRODUTO_USO), valores),
      pick(D.PRODUTO_QUALIDADE),
      pick(D.PRODUTO_INCLUSOS),
      pick(D.PRODUTO_GARANTIA),
    ].join('\n\n'),
  };
}

const FAIXA_PRECO = {
  Smartphones: [699, 7999],
  'Notebooks e Computadores': [1499, 12999],
  'TVs e Monitores': [599, 8499],
  Áudio: [79, 2499],
  Games: [129, 4699],
  Acessórios: [29, 499],
  'Câmeras e Drones': [299, 9999],
  'Casa Inteligente': [59, 1499],
  'Redes e Conectividade': [79, 1399],
  Wearables: [129, 3299],
};

// Margens típicas de varejo de eletrônicos por categoria (custo = preco * fator)
const FATOR_CUSTO = {
  Smartphones: [0.68, 0.80],
  'Notebooks e Computadores': [0.70, 0.82],
  'TVs e Monitores': [0.68, 0.80],
  Áudio: [0.50, 0.68],
  Games: [0.64, 0.78],
  Acessórios: [0.35, 0.55],
  'Câmeras e Drones': [0.65, 0.78],
  'Casa Inteligente': [0.52, 0.68],
  'Redes e Conectividade': [0.55, 0.70],
  Wearables: [0.56, 0.72],
};

async function seedProdutos(categorias, fornecedores, agora) {
  log(`Criando ${QTD.produtos} produtos com custos e níveis realistas de estoque...`);
  const porNome = Object.fromEntries(categorias.map((c) => [c.nome, c]));
  const subs = [];
  for (const raiz of D.CATALOGO) for (const sub of raiz.subs) subs.push({ raiz, sub, cat: porNome[sub.nome] });

  const produtos = [];
  for (let i = 0; i < QTD.produtos; i++) {
    const { raiz, sub, cat } = subs[i % subs.length];
    const marca = pick(sub.marcas);
    const serie = `${faker.string.alpha({ length: 1, casing: 'upper' })}${faker.number.int({ min: 10, max: 99 })}${pick(['', 'e', ' Pro', ' Plus', ' Lite', ' Max'])}`;
    const { atributos, texto } = descricaoProduto('{nome}', sub);
    const nome = `${cap(sub.tipo)} ${marca} ${serie} ${atributos[0].v}`.slice(0, 200);
    const [min, max] = FAIXA_PRECO[raiz.nome];
    const [cMin, cMax] = FATOR_CUSTO[raiz.nome];

    const preco = Math.round(faker.number.float({ min, max, fractionDigits: 2 }) * 100) / 100;
    const custoUnitario = Math.round(preco * faker.number.float({ min: cMin, max: cMax, fractionDigits: 4 }) * 100) / 100;

    // Os primeiros ~120 produtos serão best-sellers (Curva A); alguns terão estoque propositalmente baixo (< 7 dias de cobertura) para acionar alertas de ruptura
    let estoque;
    let estoqueMinimo;
    if (i < 25) {
      // Alguns best-sellers com risco de ruptura iminente
      estoque = i % 3 === 0 ? faker.number.int({ min: 1, max: 5 }) : faker.number.int({ min: 18, max: 95 });
      estoqueMinimo = 15;
    } else if (i < 250) {
      estoque = faker.number.int({ min: 10, max: 140 });
      estoqueMinimo = 12;
    } else if (i > 2400) {
      // Produtos de cauda longa / estoque parado com capital imobilizado
      estoque = faker.number.int({ min: 15, max: 90 });
      estoqueMinimo = 5;
    } else {
      estoque = faker.number.int({ min: 0, max: 80 });
      estoqueMinimo = 8;
    }

    produtos.push({
      nome,
      descricao: texto.replace('{nome}', nome).replace(/\{nome\}/g, nome),
      preco,
      custoUnitario,
      estoque,
      estoqueMinimo,
      sku: `SKU-${String(i + 1).padStart(5, '0')}`,
      categoriaId: cat.id,
      fornecedorId: pick(fornecedores).id,
      createdAt: new Date(agora.getTime() - faker.number.int({ min: 180, max: 540 }) * 86400000),
    });
  }
  await inserirEmLotes('produtos', 'produto', produtos);
  return prisma.produto.findMany({
    select: { id: true, nome: true, preco: true, custoUnitario: true, categoriaId: true, estoque: true },
    orderBy: { id: 'asc' },
  });
}

async function seedCustos(produtos, agora) {
  log('Criando histórico de custos para 100% dos produtos...');
  const custos = produtos.map((p) => ({
    produtoId: p.id,
    custo: Number(p.custoUnitario),
    dataAtualizacao: new Date(agora.getTime() - faker.number.int({ min: 10, max: 300 }) * 86400000),
  }));
  await inserirEmLotes('custos', 'custoProduto', custos);
}

// Gera data/hora realista nos últimos 15 meses com sazonalidade (Black Friday, Natal, Dia das Mães/Pais) e curva horária
function sortearDataHoraPedido(agora, minTimestamp) {
  // Construir buckets mensais nos últimos 15 meses até `agora`
  const fimMs = agora.getTime();
  const inicioGlobalMs = Math.max(minTimestamp, fimMs - 450 * 86400000);
  if (inicioGlobalMs >= fimMs - 86400000) {
    return new Date(fimMs - faker.number.int({ min: 1, max: 20 }) * 3600000);
  }

  // Tenta até 8 vezes aplicando peso sazonal (rejeição/aceitação) para concentrar vendas em Nov (Black Friday) e Dez (Natal)
  let escolhida = null;
  for (let tentativa = 0; tentativa < 8; tentativa++) {
    const t = faker.number.int({ min: inicioGlobalMs, max: fimMs });
    const d = new Date(t);
    const mes = d.getUTCMonth() + 1; // 1..12
    const dia = d.getUTCDate();

    let peso = 0.42;
    if (mes === 11) {
      peso = dia >= 20 ? 1.0 : 0.72; // Black Friday explode na última semana de novembro
    } else if (mes === 12) {
      peso = dia <= 23 ? 0.92 : 0.55; // Natal forte até dia 23
    } else if (mes === 5 || mes === 8) {
      peso = 0.58; // Dia das Mães / Pais
    } else if (mes === 1 || mes === 2) {
      peso = 0.36; // Pós-festas mais calmo
    }

    // Crescimento orgânico leve nos últimos 60 dias para métricas recentes saudáveis
    if (fimMs - t <= 60 * 86400000) {
      peso = Math.min(1.0, peso + 0.14);
    }

    if (faker.number.float({ min: 0, max: 1 }) <= peso) {
      escolhida = d;
      break;
    }
  }
  if (!escolhida) escolhida = new Date(faker.number.int({ min: inicioGlobalMs, max: fimMs }));

  // Ajusta horário do dia realista para e-commerce (picos 10h-14h e 19h-22h; madrugada baixa)
  const hora = faker.helpers.weightedArrayElement([
    { value: 0, weight: 2 }, { value: 1, weight: 1 }, { value: 2, weight: 1 }, { value: 3, weight: 1 },
    { value: 4, weight: 1 }, { value: 5, weight: 1 }, { value: 6, weight: 2 }, { value: 7, weight: 4 },
    { value: 8, weight: 7 }, { value: 9, weight: 11 }, { value: 10, weight: 15 }, { value: 11, weight: 16 },
    { value: 12, weight: 17 }, { value: 13, weight: 15 }, { value: 14, weight: 14 }, { value: 15, weight: 12 },
    { value: 16, weight: 11 }, { value: 17, weight: 11 }, { value: 18, weight: 13 }, { value: 19, weight: 18 },
    { value: 20, weight: 22 }, { value: 21, weight: 21 }, { value: 22, weight: 14 }, { value: 23, weight: 6 },
  ]);
  const minuto = faker.number.int({ min: 0, max: 59 });
  const segundo = faker.number.int({ min: 0, max: 59 });

  const finalDate = new Date(escolhida);
  finalDate.setHours(hora, minuto, segundo, 0);
  if (finalDate.getTime() > fimMs) {
    return new Date(fimMs - faker.number.int({ min: 600, max: 28000 }) * 1000);
  }
  return finalDate;
}

async function seedPedidos(usuarios, produtos, categorias, agora) {
  log(`Criando ${QTD.pedidos} pedidos com sazonalidade, Curva ABC, RFM e Market Basket...`);
  const clientes = usuarios.filter((u) => u.papel === 'CLIENTE');

  // Perfis de clientes para produzir todos os 5 segmentos RFM claramente:
  // Campeões (~10%), Leais (~20%), Em risco (~15% - compravam bastante mas pararam há >75d),
  // Hibernando (~30% - 1-2 compras antigas), Novos (~25% - cadastrados/comprando recentemente)
  const perfisClientes = clientes.map((c, idx) => {
    const r = idx / clientes.length;
    if (r < 0.10) return { ...c, perfil: 'CAMPEAO', peso: 16, maxRecenciaDias: 22 };
    if (r < 0.30) return { ...c, perfil: 'LEAL', peso: 8, maxRecenciaDias: 45 };
    if (r < 0.45) return { ...c, perfil: 'EM_RISCO', peso: 7, minDiasAtras: 78, maxDiasAtras: 220 };
    if (r < 0.75) return { ...c, perfil: 'HIBERNANDO', peso: 2, minDiasAtras: 110, maxDiasAtras: 430 };
    return { ...c, perfil: 'NOVO', peso: 3, recentOnlyDias: 35 };
  });

  const poolClientes = perfisClientes.map((c) => ({ value: c, weight: c.peso }));

  // Distribuição Pareto (Curva ABC) nos produtos:
  // Top 90 produtos concentram ~80% da receita (Classe A), próximos 360 ~15% (Classe B), restantes ~5% (Classe C, com centenas sem venda nos últimos 90d = estoque parado)
  const prodClasseA = produtos.slice(0, 90);
  const prodClasseB = produtos.slice(90, 450);
  const prodClasseCAtivos = produtos.slice(450, 1750);
  // produtos 1750..2999 ficam praticamente sem vendas recentes ("estoque parado")

  // Pares intencionais de Market Basket (Cross-sell forte para aparecer com Suporte, Confiança e Lift claros)
  const combosCrossSell = [
    [produtos[0], produtos[20], produtos[23]],   // Smartphone Android + Carregador GaN + Capa Protetora
    [produtos[1], produtos[21], produtos[12]],   // iPhone + Cabo Lightning/USB-C + Fone Bluetooth
    [produtos[4], produtos[18], produtos[19]],   // Notebook Gamer + Periférico Gamer + Headset Gamer
    [produtos[16], produtos[17], produtos[19]],  // Console + Controle Sem Fio + Headset Gamer
    [produtos[8], produtos[14], produtos[21]],   // Smart TV 4K + Soundbar + Cabo HDMI 2.1
    [produtos[5], produtos[10], produtos[20]],   // Notebook Trabalho + Monitor Escritório + Carregador
    [produtos[24], produtos[22]],                // Câmera Digital + Power Bank
    [produtos[32], produtos[33]],                // Assistente Virtual + Lâmpada Inteligente
  ].filter((c) => c.every(Boolean));

  // Alguns produtos específicos com maior propensão a defeito/devolução (para correlação suporte x cancelamento)
  const idsProblematicos = new Set([produtos[2]?.id, produtos[13]?.id, produtos[26]?.id, produtos[35]?.id, produtos[42]?.id].filter(Boolean));

  const pedidos = [];
  const itensPorIndice = [];

  for (let i = 0; i < QTD.pedidos; i++) {
    const cli = faker.helpers.weightedArrayElement(poolClientes);
    let dataHora;

    if (cli.perfil === 'EM_RISCO' || cli.perfil === 'HIBERNANDO') {
      const diasAtras = faker.number.int({ min: cli.minDiasAtras, max: cli.maxDiasAtras });
      dataHora = sortearDataHoraPedido(
        new Date(agora.getTime() - cli.minDiasAtras * 86400000),
        agora.getTime() - diasAtras * 86400000 - 30 * 86400000
      );
    } else if (cli.perfil === 'NOVO') {
      dataHora = sortearDataHoraPedido(agora, agora.getTime() - cli.recentOnlyDias * 86400000);
    } else {
      dataHora = sortearDataHoraPedido(agora, Math.min(cli.createdAt.getTime(), agora.getTime() - 60 * 86400000));
    }

    // Seleciona itens do pedido (18% dos pedidos compram um combo de cross-sell)
    let escolhidos = [];
    if (faker.datatype.boolean(0.18) && combosCrossSell.length > 0) {
      const combo = pick(combosCrossSell);
      escolhidos = faker.datatype.boolean(0.75) ? [...combo] : combo.slice(0, 2);
    } else {
      const qtdItens = faker.helpers.weightedArrayElement([
        { value: 1, weight: 46 }, { value: 2, weight: 32 }, { value: 3, weight: 15 }, { value: 4, weight: 7 },
      ]);
      const usados = new Set();
      while (escolhidos.length < qtdItens) {
        const estrato = faker.helpers.weightedArrayElement([
          { value: prodClasseA, weight: 74 },
          { value: prodClasseB, weight: 19 },
          { value: prodClasseCAtivos, weight: 7 },
        ]);
        const p = pick(estrato);
        if (!usados.has(p.id)) {
          usados.add(p.id);
          escolhidos.push(p);
        }
      }
    }

    const itens = escolhidos.map((p) => ({
      produtoId: p.id,
      quantidade: Number(p.preco) > 2500 ? 1 : faker.helpers.weightedArrayElement([{ value: 1, weight: 75 }, { value: 2, weight: 20 }, { value: 3, weight: 5 }]),
      precoUnitario: Number(p.preco),
      custoUnitario: Number(p.custoUnitario),
    }));

    const temProblematico = itens.some((it) => idsProblematicos.has(it.produtoId));
    const total = Math.round(itens.reduce((s, it) => s + it.precoUnitario * it.quantidade, 0) * 100) / 100;

    // Desconto promocional (maior em Black Friday / Natal)
    const mes = dataHora.getMonth() + 1;
    const pctDesconto = (mes === 11 || mes === 12)
      ? (faker.datatype.boolean(0.55) ? faker.number.float({ min: 0.05, max: 0.15 }) : 0)
      : (faker.datatype.boolean(0.22) ? faker.number.float({ min: 0.03, max: 0.08 }) : 0);
    const desconto = Math.round(total * pctDesconto * 100) / 100;

    const diasDesdePedido = (agora.getTime() - dataHora.getTime()) / 86400000;
    let status;
    if (temProblematico && faker.datatype.boolean(0.28)) {
      status = pick(['CANCELADO', 'DEVOLVIDO']);
    } else if (diasDesdePedido < 2) {
      status = faker.helpers.weightedArrayElement([
        { value: 'PENDENTE', weight: 30 }, { value: 'PAGO', weight: 45 }, { value: 'ENVIADO', weight: 18 },
        { value: 'CANCELADO', weight: 7 },
      ]);
    } else if (diasDesdePedido < 9) {
      status = faker.helpers.weightedArrayElement([
        { value: 'PAGO', weight: 20 }, { value: 'ENVIADO', weight: 42 }, { value: 'ENTREGUE', weight: 25 },
        { value: 'EM_ATRASO', weight: 6 }, { value: 'CANCELADO', weight: 5 }, { value: 'DEVOLVIDO', weight: 2 },
      ]);
    } else {
      status = faker.helpers.weightedArrayElement([
        { value: 'ENTREGUE', weight: 86 }, { value: 'EM_ATRASO', weight: 3 },
        { value: 'CANCELADO', weight: 6 }, { value: 'DEVOLVIDO', weight: 5 },
      ]);
    }

    const prazoEntrega = new Date(dataHora.getTime() + 7 * 86400000);
    const pago = !['PENDENTE', 'CANCELADO'].includes(status) || faker.datatype.boolean(0.3);
    const dataPagamento = pago ? new Date(dataHora.getTime() + faker.number.int({ min: 5, max: 720 }) * 60000) : null;
    const dataEntrega = (status === 'ENTREGUE' || status === 'DEVOLVIDO')
      ? new Date(Math.min(agora.getTime(), dataHora.getTime() + faker.number.int({ min: 2, max: 9 }) * 86400000))
      : null;

    pedidos.push({
      usuarioId: cli.id,
      data: dataHora,
      total,
      desconto,
      status,
      dataPagamento,
      prazoEntrega,
      dataEntrega,
      createdAt: dataHora,
      updatedAt: dataEntrega || dataPagamento || dataHora,
    });
    itensPorIndice.push(itens);
  }

  await inserirEmLotes('pedidos', 'pedido', pedidos);

  const idsPedidos = await prisma.pedido.findMany({
    select: { id: true, usuarioId: true, status: true, createdAt: true },
    orderBy: { id: 'asc' },
  });
  const itens = [];
  idsPedidos.forEach((p, idx) => itensPorIndice[idx].forEach((it) => itens.push({ pedidoId: p.id, ...it })));
  await inserirEmLotes('itens de pedido', 'itemPedido', itens);

  return { pedidosCriados: idsPedidos, itensPorIndice, idsProblematicos };
}

function textoChamado(problema, produtoNome) {
  const valores = { produto: produtoNome ?? 'aparelho', meses: faker.number.int({ min: 1, max: 18 }) };
  const titulo = preencher(pick(problema.titulos), valores).slice(0, 250);
  const partes = [
    pick(D.CHAMADO_ABERTURAS),
    produtoNome ? preencher(pick(D.CHAMADO_CONTEXTO), valores) : null,
    preencher(pick(problema.sintomas), valores),
    faker.helpers.maybe(() => pick(D.CHAMADO_TENTATIVAS), { probability: 0.85 }),
    faker.helpers.maybe(() => pick(D.CHAMADO_TENTATIVAS), { probability: 0.4 }),
    pick(D.CHAMADO_FECHOS),
  ].filter(Boolean);
  if (produtoNome) partes.splice(2, 0, `Produto envolvido: ${produtoNome}.`);
  return { titulo, descricao: partes.join('\n\n') };
}

// SLA alvo em horas por prioridade: URGENTE=4h/12h, ALTA=8h/24h, MEDIA=16h/48h, BAIXA=24h/72h
function gerarTemposSla(criado, status, prioridade, agora) {
  if (status === 'ABERTO') {
    return { primeiraRespostaEm: null, resolvidoEm: null };
  }
  const metas = {
    URGENTE: { respMax: 5, resMax: 16 },
    ALTA: { respMax: 10, resMax: 30 },
    MEDIA: { respMax: 20, resMax: 56 },
    BAIXA: { respMax: 30, resMax: 84 },
  }[prioridade];

  const horasResp = faker.number.float({ min: 0.3, max: metas.respMax, fractionDigits: 2 });
  const primeiraRespostaEm = new Date(Math.min(agora.getTime(), criado.getTime() + horasResp * 3600000));

  if (status !== 'RESOLVIDO' && status !== 'FECHADO') {
    return { primeiraRespostaEm, resolvidoEm: null };
  }

  const horasRes = horasResp + faker.number.float({ min: 1.0, max: metas.resMax, fractionDigits: 2 });
  const resolvidoEm = new Date(Math.min(agora.getTime(), criado.getTime() + horasRes * 3600000));
  return { primeiraRespostaEm, resolvidoEm };
}

async function seedChamados(usuarios, produtos, categorias, dadosPedidos, agora) {
  log(`Criando ${QTD.chamados} chamados de suporte com SLA e correlação pós-venda...`);
  const clientes = usuarios.filter((u) => u.papel === 'CLIENTE');
  const atendentes = usuarios.filter((u) => u.papel === 'ATENDENTE' || u.papel === 'ADMIN');
  const raizes = categorias.filter((c) => c.paiId === null);
  const semProduto = new Set(['conta', 'entrega']);
  const prodPorId = Object.fromEntries(produtos.map((p) => [p.id, p]));
  const listaProblematicos = [...dadosPedidos.idsProblematicos].map((id) => prodPorId[id]).filter(Boolean);
  const topVendidos = produtos.slice(0, 180);

  // Pedidos cancelados/devolvidos para vincular chamados reais de pós-venda
  const pedidosCriticos = dadosPedidos.pedidosCriados
    .map((p, idx) => ({ ...p, itens: dadosPedidos.itensPorIndice[idx] }))
    .filter((p) => p.status === 'CANCELADO' || p.status === 'DEVOLVIDO');

  const chamados = [];
  for (let i = 0; i < QTD.chamados; i++) {
    const problema = pick(D.PROBLEMAS);
    let produto = null;
    let pedidoId = null;
    let solicitanteId = pick(clientes).id;
    let criado = new Date(agora.getTime() - faker.number.int({ min: 0, max: 430 }) * 86400000 - faker.number.int({ min: 0, max: 80000 }) * 1000);

    // 22% dos chamados vêm diretamente de pedidos problemáticos/devolvidos ou dos produtos com alta taxa de defeito
    if (i < Math.min(1100, pedidosCriticos.length * 2) && pedidosCriticos.length > 0 && faker.datatype.boolean(0.65)) {
      const ped = pick(pedidosCriticos);
      const item = pick(ped.itens);
      produto = prodPorId[item.produtoId] || null;
      pedidoId = ped.id;
      solicitanteId = ped.usuarioId;
      criado = new Date(Math.min(agora.getTime(), ped.createdAt.getTime() + faker.number.int({ min: 1, max: 12 }) * 86400000));
    } else if (!semProduto.has(problema.chave) || faker.datatype.boolean(0.3)) {
      if (listaProblematicos.length > 0 && faker.datatype.boolean(0.24)) {
        produto = pick(listaProblematicos); // concentra defeitos visíveis para os insights automáticos
      } else if (faker.datatype.boolean(0.65)) {
        produto = pick(topVendidos);
      } else {
        produto = pick(produtos);
      }
    }

    const { titulo, descricao } = textoChamado(problema, produto?.nome);
    const diasIdade = (agora.getTime() - criado.getTime()) / 86400000;
    const status = diasIdade < 10
      ? faker.helpers.weightedArrayElement([
          { value: 'ABERTO', weight: 38 }, { value: 'EM_ANDAMENTO', weight: 30 },
          { value: 'AGUARDANDO_CLIENTE', weight: 12 }, { value: 'RESOLVIDO', weight: 15 }, { value: 'FECHADO', weight: 5 },
        ])
      : faker.helpers.weightedArrayElement([
          { value: 'ABERTO', weight: 6 }, { value: 'EM_ANDAMENTO', weight: 8 },
          { value: 'AGUARDANDO_CLIENTE', weight: 5 }, { value: 'RESOLVIDO', weight: 46 }, { value: 'FECHADO', weight: 35 },
        ]);

    const prioridade = faker.helpers.weightedArrayElement([
      { value: 'BAIXA', weight: 20 }, { value: 'MEDIA', weight: 45 }, { value: 'ALTA', weight: 25 }, { value: 'URGENTE', weight: 10 },
    ]);

    const { primeiraRespostaEm, resolvidoEm } = gerarTemposSla(criado, status, prioridade, agora);

    chamados.push({
      titulo,
      descricao,
      status,
      prioridade,
      tema: NOMES_TEMAS_PROBLEMA[problema.chave] || problema.chave,
      solicitanteId,
      atendenteId: status === 'ABERTO' ? null : pick(atendentes).id,
      produtoId: produto?.id ?? null,
      categoriaId: produto?.categoriaId ?? pick(raizes).id,
      pedidoId,
      primeiraRespostaEm,
      resolvidoEm,
      createdAt: criado,
      updatedAt: resolvidoEm || primeiraRespostaEm || criado,
    });
  }
  await inserirEmLotes('chamados', 'chamadoSuporte', chamados);
}

async function seedArtigos(usuarios, categorias, agora) {
  log('Criando artigos da base de conhecimento...');
  const autores = usuarios.filter((u) => u.papel !== 'CLIENTE');
  const artigos = [];
  for (const cat of categorias) {
    const ehRaiz = cat.paiId === null;
    let tipo = D.CATALOGO.flatMap((r) => r.subs).find((s) => s.nome === cat.nome)?.tipo;
    if (!tipo) tipo = `equipamento de ${cat.nome.toLowerCase()}`;
    for (const topico of D.TOPICOS_ARTIGO) {
      const criado = new Date(agora.getTime() - faker.number.int({ min: 15, max: 500 }) * 86400000);
      artigos.push({
        titulo: preencher(topico.titulo, { tipo }).slice(0, 250),
        conteudo: topico.paragrafos.map((p) => preencher(p, { tipo })).join('\n\n'),
        autorId: pick(autores).id,
        categoriaId: cat.id,
        publicado: ehRaiz ? true : faker.datatype.boolean(0.97),
        createdAt: criado,
        updatedAt: criado,
      });
    }
  }
  await inserirEmLotes('artigos', 'artigoBase', artigos);
}

async function atualizarMaterializedViews() {
  log('Atualizando Materialized Views de BI (mv_bi_vendas_diarias, mv_bi_market_basket)...');
  await prisma.$executeRawUnsafe('REFRESH MATERIALIZED VIEW mv_bi_vendas_diarias');
  await prisma.$executeRawUnsafe('REFRESH MATERIALIZED VIEW mv_bi_market_basket');
  await prisma.$executeRawUnsafe('ANALYZE "usuario", "categoria", "produto", "custo_produto", "pedido", "item_pedido", "chamado_suporte"');
}

async function main() {
  const inicio = Date.now();
  const agora = new Date();

  await fazerBackupEmbeddings();
  await limpar();

  const categorias = await seedCategorias();
  const usuarios = await seedUsuarios(agora);
  const fornecedores = await seedFornecedores();
  const produtos = await seedProdutos(categorias, fornecedores, agora);
  await seedCustos(produtos, agora);
  const dadosPedidos = await seedPedidos(usuarios, produtos, categorias, agora);
  await seedChamados(usuarios, produtos, categorias, dadosPedidos, agora);
  await seedArtigos(usuarios, categorias, agora);

  await restaurarEmbeddings();
  await atualizarMaterializedViews();

  const contagens = {
    categoria: await prisma.categoria.count(),
    usuario: await prisma.usuario.count(),
    fornecedor: await prisma.fornecedor.count(),
    produto: await prisma.produto.count(),
    custo_produto: await prisma.custoProduto.count(),
    chamado_suporte: await prisma.chamadoSuporte.count(),
    artigo_base: await prisma.artigoBase.count(),
    pedido: await prisma.pedido.count(),
    item_pedido: await prisma.itemPedido.count(),
  };
  console.table(contagens);
  log(`Seed concluído em ${((Date.now() - inicio) / 1000).toFixed(1)}s`);
}

main()
  .catch((e) => { console.error(e); process.exitCode = 1; })
  .finally(() => prisma.$disconnect());
