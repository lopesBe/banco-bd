/**
 * Smart-Base — Motor de Business Intelligence, Gráficos Chart.js, Animações GSAP e Estados Lottie.
 * Consome dados SQL reais via /api/bi/* (restrito ao papel ADMIN).
 */
(function () {
    'use strict';

    const BI_API = 'http://localhost:7000/api';
    const REDUCE_MOTION = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    // Lê as cores diretamente das variáveis CSS centralizadas do tema
    function getThemeColors() {
        const s = getComputedStyle(document.documentElement);
        return {
            navy: s.getPropertyValue('--adm-navy').trim() || '#14213D',
            coral: s.getPropertyValue('--adm-coral').trim() || '#FF5C4D',
            coralSoft: 'rgba(255, 92, 77, 0.18)',
            navySoft: 'rgba(20, 33, 61, 0.14)',
            muted: s.getPropertyValue('--adm-text-secondary').trim() || '#5A6478',
            sand: '#8C7A5B',
            slateBlue: '#2C4875',
            grid: 'rgba(20, 33, 61, 0.08)',
            card: s.getPropertyValue('--adm-card-pure').trim() || '#FFFFFF',
            success: s.getPropertyValue('--adm-success').trim() || '#157347',
        };
    }

    const estadoBi = {
        viewAtual: 'dashboard',
        periodo: '30d',
        inicio: '',
        fim: '',
        categoria: 'todas',
        granularidadeVendas: 'diaria',
        criterioTopProdutos: 'topReceita',
        diasEstoqueParado: 60,
        segmentoRfm: 'todos',
        buscaGlobalChamados: '',
        cache: {
            kpis: null,
            insights: [],
            vendas: null,
            produtosEstoque: null,
            clientes: null,
            suporte: null,
            chamadosFila: [],
        },
        valoresKpiAnteriores: {},
        charts: {},
        lottieCache: {},
        toastTimer: null,
    };

    const META_VIEWS = {
        dashboard: {
            titulo: 'Dashboard Executivo',
            subtitulo: 'Visão consolidada de faturamento, margem, estoque e alertas acionáveis',
            mostraFiltroBi: true,
        },
        vendas: {
            titulo: 'Vendas & Receita',
            subtitulo: 'Evolução temporal, horários de pico, mix de categorias e projeção estatística',
            mostraFiltroBi: true,
        },
        estoque: {
            titulo: 'Estoque, Curva ABC & Cross-Sell',
            subtitulo: 'Análise de Pareto (80/15/5), alertas de ruptura (< 7d), capital parado e Market Basket',
            mostraFiltroBi: true,
        },
        clientes: {
            titulo: 'Clientes, Segmentação RFM & Coortes',
            subtitulo: 'Quintis RFM via NTILE(5), relação LTV/CAC, retenção mensal e cadastro de clientes',
            mostraFiltroBi: false,
            crud: 'cliente',
        },
        suporte: {
            titulo: 'Pós-Venda, Suporte & Qualidade',
            subtitulo: 'Cumprimento de SLA, taxa de defeito por produto, correlação com devoluções e clusters pgvector',
            mostraFiltroBi: true,
        },
        produtos: {
            titulo: 'Catálogo de Produtos',
            subtitulo: 'Gerenciamento completo de SKUs, preços, custos unitários e níveis de estoque',
            mostraFiltroBi: false,
            crud: 'produto',
        },
        pedidos: {
            titulo: 'Gestão de Pedidos',
            subtitulo: 'Consulta, criação, itens vinculados, descontos e atualização de status logístico',
            mostraFiltroBi: false,
            crud: 'pedido',
        },
        fornecedores: {
            titulo: 'Fornecedores',
            subtitulo: 'Cadastro e manutenção de parceiros e fabricantes de eletrônicos',
            mostraFiltroBi: false,
            crud: 'fornecedor',
        },
        custos: {
            titulo: 'Histórico de Custos',
            subtitulo: 'Rastreabilidade de custos de aquisição por produto e data de atualização',
            mostraFiltroBi: false,
            crud: 'custo_produto',
        },
        relatorios: {
            titulo: 'Central de Relatórios',
            subtitulo: 'Exportação imediata em CSV e impressão/PDF formatada para tomada de decisão',
            mostraFiltroBi: true,
        },
    };

    document.addEventListener('DOMContentLoaded', inicializarBi);

    async function inicializarBi() {
        configurarDefaultsChartJs();
        registrarEventosNavegacao();
        registrarEventosFiltros();
        registrarEventosExportacao();
        await popularCategoriasFiltro();
        await carregarDadosBiCompletos(true);
    }

    function configurarDefaultsChartJs() {
        if (!window.Chart) return;
        const c = getThemeColors();
        Chart.defaults.font.family = '"Plus Jakarta Sans", "Inter", system-ui, sans-serif';
        Chart.defaults.color = c.muted;
        Chart.defaults.plugins.legend.labels.usePointStyle = true;
        Chart.defaults.plugins.legend.labels.boxWidth = 8;
        Chart.defaults.animation.duration = REDUCE_MOTION ? 0 : 420;
    }

    // =========================================================================
    // NAVEGAÇÃO ENTRE SEÇÕES COM TRANSIÇÃO GSAP CURTA (0.25s)
    // =========================================================================
    function registrarEventosNavegacao() {
        document.querySelectorAll('.adm-nav-btn[data-view]').forEach((btn) => {
            btn.addEventListener('click', () => navegarParaView(btn.dataset.view));
        });

        const btnMobile = document.getElementById('btn-mobile-menu');
        const sidebar = document.getElementById('adm-sidebar');
        if (btnMobile && sidebar) {
            btnMobile.addEventListener('click', () => sidebar.classList.toggle('aberta'));
        }
    }

    async function navegarParaView(nomeView) {
        if (!META_VIEWS[nomeView]) return;
        estadoBi.viewAtual = nomeView;
        const meta = META_VIEWS[nomeView];

        document.querySelectorAll('.adm-nav-btn[data-view]').forEach((b) => {
            b.classList.toggle('ativo', b.dataset.view === nomeView);
        });
        document.getElementById('adm-sidebar')?.classList.remove('aberta');

        document.getElementById('topbar-titulo').textContent = meta.titulo;
        document.getElementById('topbar-subtitulo').textContent = meta.subtitulo;
        document.getElementById('bi-filter-bar').classList.toggle('oculto', !meta.mostraFiltroBi);

        document.querySelectorAll('.adm-view').forEach((sec) => {
            sec.classList.toggle('ativa', sec.id === `view-${nomeView}`);
        });

        const secaoAtiva = document.getElementById(`view-${nomeView}`);
        if (secaoAtiva && window.gsap && !REDUCE_MOTION) {
            gsap.fromTo(
                secaoAtiva,
                { autoAlpha: 0, y: 8 },
                { autoAlpha: 1, y: 0, duration: 0.26, ease: 'power2.out', clearProps: 'transform,opacity,visibility' }
            );
        }

        if (meta.crud && typeof window.ativarCrudNaSecao === 'function') {
            await window.ativarCrudNaSecao(meta.crud);
        } else if (typeof window.ocultarCrudCompartilhado === 'function') {
            window.ocultarCrudCompartilhado();
        }

        await atualizarSecaoVisivel();
    }

    window.irParaSecaoAdmin = navegarParaView;

    // =========================================================================
    // FILTROS GLOBAIS DE PERÍODO, DRILL-DOWN E CONTROLES INTERNOS
    // =========================================================================
    function registrarEventosFiltros() {
        document.querySelectorAll('.bi-period-btn[data-periodo]').forEach((btn) => {
            btn.addEventListener('click', () => {
                const p = btn.dataset.periodo;
                estadoBi.periodo = p;
                document.querySelectorAll('.bi-period-btn').forEach((b) => b.classList.toggle('ativo', b === btn));
                const boxDatas = document.getElementById('bi-custom-dates');
                if (p === 'personalizado') {
                    boxDatas.classList.remove('oculto');
                } else {
                    boxDatas.classList.add('oculto');
                    carregarDadosBiCompletos(false);
                }
            });
        });

        document.getElementById('btn-aplicar-datas')?.addEventListener('click', () => {
            estadoBi.inicio = document.getElementById('bi-data-inicio').value;
            estadoBi.fim = document.getElementById('bi-data-fim').value;
            carregarDadosBiCompletos(false);
        });

        document.getElementById('bi-filtro-categoria')?.addEventListener('change', (e) => {
            aplicarDrillDownCategoria(e.target.value);
        });

        document.getElementById('btn-limpar-drill')?.addEventListener('click', () => {
            aplicarDrillDownCategoria('todas');
        });

        document.getElementById('btn-refresh-bi')?.addEventListener('click', async () => {
            try {
                await fetchBi('/bi/refresh', { method: 'POST' });
                await carregarDadosBiCompletos(false);
                exibirToastLottie('Dados sincronizados', 'Views materializadas e indicadores recalculados.', 'sucesso');
            } catch (e) {
                exibirToastLottie('Falha ao atualizar', e.message, 'erro');
            }
        });

        // Sub-abas de granularidade de vendas
        document.querySelectorAll('#vendas-granularidade-tabs .adm-subtab').forEach((btn) => {
            btn.addEventListener('click', async () => {
                estadoBi.granularidadeVendas = btn.dataset.gran;
                document.querySelectorAll('#vendas-granularidade-tabs .adm-subtab').forEach((b) => b.classList.toggle('ativo', b === btn));
                await carregarVendas();
            });
        });

        // Sub-abas Top 10 produtos
        document.querySelectorAll('#top-produtos-tabs .adm-subtab').forEach((btn) => {
            btn.addEventListener('click', () => {
                estadoBi.criterioTopProdutos = btn.dataset.top;
                document.querySelectorAll('#top-produtos-tabs .adm-subtab').forEach((b) => b.classList.toggle('ativo', b === btn));
                renderizarGraficoTopProdutos();
            });
        });

        // Seletor de dias sem venda (estoque parado)
        document.getElementById('select-dias-parado')?.addEventListener('change', async (e) => {
            estadoBi.diasEstoqueParado = Number(e.target.value) || 60;
            await carregarProdutosEstoque();
        });

        // Calculadora LTV / CAC
        document.getElementById('input-cac-valor')?.addEventListener('input', atualizarIndicadoresCac);

        // Filtro de segmento RFM
        document.getElementById('filtro-segmento-rfm')?.addEventListener('change', (e) => {
            estadoBi.segmentoRfm = e.target.value;
            renderizarTabelaClientesRfm();
        });

        // Filtros da fila de chamados
        document.getElementById('filtro-status-chamado')?.addEventListener('change', renderizarFilaChamados);
        document.getElementById('filtro-prio-chamado')?.addEventListener('change', renderizarFilaChamados);
    }

    function aplicarDrillDownCategoria(novaCategoria) {
        const cat = (!novaCategoria || novaCategoria === 'todas') ? 'todas' : novaCategoria;
        estadoBi.categoria = cat;

        const sel = document.getElementById('bi-filtro-categoria');
        if (sel) sel.value = cat;

        const chip = document.getElementById('bi-drill-chip');
        const label = document.getElementById('bi-drill-label');
        if (cat === 'todas') {
            chip.classList.add('oculto');
        } else {
            label.textContent = `Drill-down: ${cat}`;
            chip.classList.remove('oculto');
        }
        carregarDadosBiCompletos(false);
    }

    async function popularCategoriasFiltro() {
        try {
            const lista = await fetchBi('/categoria');
            const raizes = (Array.isArray(lista) ? lista : []).filter((c) => !c.idPai);
            const sel = document.getElementById('bi-filtro-categoria');
            if (!sel) return;
            sel.innerHTML = '<option value="todas">Todas as Categorias</option>' +
                raizes.map((c) => `<option value="${escapeHtml(c.nome)}">${escapeHtml(c.nome)}</option>`).join('');
        } catch (e) {
            console.warn('[BI] Não foi possível listar categorias raízes:', e);
        }
    }

    // =========================================================================
    // CLIENTE HTTP COM HEADER RBAC (X-User-Role: ADMIN)
    // =========================================================================
    function obterPapelSessao() {
        try {
            const u = JSON.parse(sessionStorage.getItem('gestaoLojaUsuario') || '{}');
            if (u.papel) return u.papel;
        } catch (_) {}
        return sessionStorage.getItem('gestaoLojaAdmin') === 'true' ? 'ADMIN' : 'CLIENTE';
    }

    function queryFiltroPadrao(extras = {}) {
        const params = new URLSearchParams();
        params.set('periodo', estadoBi.periodo);
        if (estadoBi.inicio) params.set('inicio', estadoBi.inicio);
        if (estadoBi.fim) params.set('fim', estadoBi.fim);
        if (estadoBi.categoria && estadoBi.categoria !== 'todas') {
            params.set('categoria', estadoBi.categoria);
        }
        Object.entries(extras).forEach(([k, v]) => {
            if (v !== undefined && v !== null && v !== '') params.set(k, String(v));
        });
        return params.toString();
    }

    async function fetchBi(caminho, opcoes = {}) {
        const headers = Object.assign(
            { 'Content-Type': 'application/json', 'X-User-Role': obterPapelSessao() },
            opcoes.headers || {}
        );
        const resp = await fetch(`${BI_API}${caminho}`, Object.assign({}, opcoes, { headers }));
        const texto = await resp.text();
        const json = texto ? JSON.parse(texto) : {};
        if (!resp.ok) {
            throw new Error(json.mensagem || `Erro HTTP ${resp.status}`);
        }
        return json;
    }

    // =========================================================================
    // CARREGAMENTO ORQUESTRADO COM SKELETON / LOTTIE LOADING
    // =========================================================================
    async function carregarDadosBiCompletos(primeiraCarga) {
        if (primeiraCarga) {
            mostrarSkeletonKpis();
        }
        try {
            const qs = queryFiltroPadrao();
            const [kpis, insights, vendas, prodEst] = await Promise.all([
                fetchBi(`/bi/kpis?${qs}`),
                fetchBi(`/bi/insights?${qs}`),
                fetchBi(`/bi/vendas?${queryFiltroPadrao({ granularidade: estadoBi.granularidadeVendas })}`),
                fetchBi(`/bi/produtos-estoque?${queryFiltroPadrao({ diasSemVenda: estadoBi.diasEstoqueParado })}`),
            ]);

            estadoBi.cache.kpis = kpis;
            estadoBi.cache.insights = insights;
            estadoBi.cache.vendas = vendas;
            estadoBi.cache.produtosEstoque = prodEst;

            atualizarLegendaPeriodo(kpis.periodo);
            atualizarBadgesSidebar(kpis, prodEst);

            renderizarKpis(kpis.kpis, primeiraCarga);
            renderizarInsights(insights);
            renderizarGraficosDashboard(vendas);

            await atualizarSecaoVisivel();
        } catch (erro) {
            console.error('[BI] Erro ao carregar métricas:', erro);
            exibirToastLottie('Erro na consulta de BI', erro.message, 'erro');
        }
    }

    async function atualizarSecaoVisivel() {
        const v = estadoBi.viewAtual;
        if (v === 'vendas') {
            if (!estadoBi.cache.vendas) await carregarVendas();
            else renderizarSecaoVendas(estadoBi.cache.vendas);
        } else if (v === 'estoque') {
            if (!estadoBi.cache.produtosEstoque) await carregarProdutosEstoque();
            else renderizarSecaoEstoque(estadoBi.cache.produtosEstoque);
        } else if (v === 'clientes') {
            await carregarClientes();
        } else if (v === 'suporte') {
            await carregarSuporte();
        } else if (v === 'relatorios') {
            // Garante todos os caches carregados para exportação imediata
            if (!estadoBi.cache.clientes) await carregarClientes();
            if (!estadoBi.cache.suporte) await carregarSuporte();
        }
    }

    async function carregarVendas() {
        const vendas = await fetchBi(`/bi/vendas?${queryFiltroPadrao({ granularidade: estadoBi.granularidadeVendas })}`);
        estadoBi.cache.vendas = vendas;
        renderizarSecaoVendas(vendas);
    }

    async function carregarProdutosEstoque() {
        const pe = await fetchBi(`/bi/produtos-estoque?${queryFiltroPadrao({ diasSemVenda: estadoBi.diasEstoqueParado })}`);
        estadoBi.cache.produtosEstoque = pe;
        renderizarSecaoEstoque(pe);
    }

    async function carregarClientes() {
        const cli = await fetchBi('/bi/clientes');
        estadoBi.cache.clientes = cli;
        renderizarSecaoClientes(cli);
    }

    async function carregarSuporte() {
        const [sup, fila] = await Promise.all([
            fetchBi(`/bi/suporte?${queryFiltroPadrao()}`),
            fetchBi('/chamado?limite=400'),
        ]);
        estadoBi.cache.suporte = sup;
        estadoBi.cache.chamadosFila = Array.isArray(fila) ? fila : [];
        renderizarSecaoSuporte(sup);
        renderizarFilaChamados();
    }

    function atualizarLegendaPeriodo(p) {
        if (!p) return;
        const el = document.getElementById('bi-periodo-legenda');
        if (el) {
            el.textContent = `Período: ${formatarDataBr(p.inicio)} a ${formatarDataBr(p.fim)} (${p.dias}d) · vs. ${formatarDataBr(p.inicioAnterior)} a ${formatarDataBr(p.fimAnterior)}`;
        }
        const inData = document.getElementById('bi-data-inicio');
        const fiData = document.getElementById('bi-data-fim');
        if (inData && !inData.value) inData.value = p.inicio;
        if (fiData && !fiData.value) fiData.value = p.fim;
    }

    function atualizarBadgesSidebar(kpisResp, prodEst) {
        const rupturas = prodEst?.rupturaIminente?.length || 0;
        const badgeRup = document.getElementById('nav-badge-ruptura');
        if (badgeRup) {
            badgeRup.textContent = rupturas;
            badgeRup.classList.toggle('oculto', rupturas === 0);
        }

        const abertos = Math.round(kpisResp?.kpis?.chamadosAbertos?.atual || 0);
        const badgeSup = document.getElementById('nav-badge-suporte');
        if (badgeSup) {
            badgeSup.textContent = abertos;
            badgeSup.classList.toggle('oculto', abertos === 0);
        }
    }

    // =========================================================================
    // 2.1 RENDERIZAÇÃO DOS 10 KPIs + ANIMAÇÃO GSAP (CONTAGEM, STAGGER E FLASH)
    // =========================================================================
    function mostrarSkeletonKpis() {
        const grid = document.getElementById('bi-kpi-grid');
        if (!grid) return;
        grid.innerHTML = Array.from({ length: 10 })
            .map(() => '<div class="bi-kpi-card"><div class="bi-skeleton" style="height:16px; width:60%;"></div><div class="bi-skeleton" style="height:28px; width:80%; margin:6px 0;"></div><div class="bi-skeleton" style="height:14px; width:50%;"></div></div>')
            .join('');
    }

    function renderizarKpis(kpis, primeiraCarga) {
        const grid = document.getElementById('bi-kpi-grid');
        if (!grid || !kpis) return;

        const definicoes = [
            {
                chave: 'faturamentoLiquido',
                titulo: 'Faturamento Líquido',
                icone: 'fa-sack-dollar',
                formato: 'moeda',
                destaque: true,
                sub: () => `Bruto: R$ ${fmtMoeda(kpis.faturamentoBruto?.atual)}`,
                tooltip: 'Soma dos pedidos válidos (exclui Cancelados e Devolvidos) descontando cupons e abatimentos promocionais.',
            },
            {
                chave: 'faturamentoBruto',
                titulo: 'Faturamento Bruto',
                icone: 'fa-cash-register',
                formato: 'moeda',
                sub: () => `${Math.round(kpis.pedidosValidos?.atual || 0)} pedidos faturados`,
                tooltip: 'Valor total transacionado antes de descontos, cancelamentos e devoluções.',
            },
            {
                chave: 'numPedidos',
                titulo: 'Nº de Pedidos',
                icone: 'fa-bag-shopping',
                formato: 'inteiro',
                sub: () => `${Math.round(kpis.pedidosValidos?.atual || 0)} válidos no período`,
                tooltip: 'Quantidade total de pedidos realizados no intervalo filtrado.',
            },
            {
                chave: 'ticketMedio',
                titulo: 'Ticket Médio',
                icone: 'fa-receipt',
                formato: 'moeda',
                sub: () => 'Por pedido válido',
                tooltip: 'Fórmula: Faturamento Líquido ÷ Nº de Pedidos Válidos. Mede o gasto médio por compra.',
            },
            {
                chave: 'itensPorPedido',
                titulo: 'Itens por Pedido',
                icone: 'fa-basket-shopping',
                formato: 'decimal',
                sub: () => 'Média por cesta',
                tooltip: 'Fórmula: Total de Unidades Vendidas ÷ Pedidos Válidos. Sobe com boas estratégias de cross-sell.',
            },
            {
                chave: 'margemBrutaRs',
                titulo: 'Margem Bruta (R$)',
                icone: 'fa-coins',
                formato: 'moeda',
                destaque: true,
                sub: () => `Margem %: ${fmtPct(kpis.margemBrutaPct?.atual)}`,
                tooltip: 'Fórmula: Faturamento Líquido − CMV (Custo da Mercadoria Vendida no momento do pedido).',
            },
            {
                chave: 'margemBrutaPct',
                titulo: 'Margem Bruta (%)',
                icone: 'fa-percent',
                formato: 'pct',
                sub: () => 'Sobre receita líquida',
                tooltip: 'Fórmula: (Margem Bruta R$ ÷ Faturamento Líquido) × 100. Indica eficiência de precificação.',
            },
            {
                chave: 'taxaCancelamentoPct',
                titulo: 'Cancel. / Devolução',
                icone: 'fa-rotate-left',
                formato: 'pct',
                inverso: true,
                sub: () => 'Menor é melhor',
                tooltip: 'Fórmula: Pedidos Cancelados ou Devolvidos ÷ Total de Pedidos × 100.',
            },
            {
                chave: 'taxaRecompraPct',
                titulo: 'Taxa de Recompra',
                icone: 'fa-repeat',
                formato: 'pct',
                sub: () => `${Math.round(kpis.clientesNovos?.atual || 0)} novos · ${Math.round(kpis.clientesRecorrentes?.atual || 0)} recorr.`,
                tooltip: 'Proporção de clientes compradores no período que já realizaram mais de uma compra na loja.',
            },
            {
                chave: 'chamadosAbertos',
                titulo: 'Chamados em Aberto',
                icone: 'fa-headset',
                formato: 'inteiro',
                inverso: true,
                sub: () => 'Abertos / Em atendimento',
                tooltip: 'Chamados criados no período que seguem pendentes (Aberto, Em andamento ou Aguardando cliente).',
            },
        ];

        grid.innerHTML = definicoes.map((d) => {
            const dado = kpis[d.chave] || { atual: 0, anterior: 0, variacaoPct: 0 };
            const varPct = Number(dado.variacaoPct || 0);
            const bom = d.inverso ? varPct <= 0 : varPct >= 0;
            const clsDelta = Math.abs(varPct) < 0.05 ? 'neutro' : (bom ? 'positivo' : 'negativo');
            const seta = Math.abs(varPct) < 0.05 ? 'fa-minus' : (varPct > 0 ? 'fa-arrow-trend-up' : 'fa-arrow-trend-down');
            const sinal = varPct > 0 ? '+' : '';

            return `
                <article class="bi-kpi-card${d.destaque ? ' destaque' : ''}" data-kpi-key="${d.chave}">
                    <div class="bi-kpi-top">
                        <span class="bi-kpi-label">
                            ${d.titulo}
                            <button type="button" class="bi-help" data-tooltip="${escapeHtml(d.tooltip)}">?</button>
                        </span>
                        <span class="bi-kpi-icon"><i class="fa-solid ${d.icone}"></i></span>
                    </div>
                    <div class="bi-kpi-value" data-kpi-val="${dado.atual}" data-kpi-fmt="${d.formato}">${formatarKpi(dado.atual, d.formato)}</div>
                    <div class="bi-kpi-sub">${d.sub()}</div>
                    <div class="bi-kpi-footer">
                        <span class="bi-delta ${clsDelta}"><i class="fa-solid ${seta}"></i> ${sinal}${varPct.toFixed(1)}%</span>
                        <span style="color:var(--adm-text-secondary);">Ant: ${formatarKpi(dado.anterior, d.formato)}</span>
                    </div>
                </article>
            `;
        }).join('');

        animarKpisGsap(primeiraCarga);
    }

    function animarKpisGsap(primeiraCarga) {
        const cards = document.querySelectorAll('#bi-kpi-grid .bi-kpi-card');
        if (!window.gsap || REDUCE_MOTION) {
            cards.forEach((card) => {
                const key = card.dataset.kpiKey;
                const elVal = card.querySelector('.bi-kpi-value');
                estadoBi.valoresKpiAnteriores[key] = Number(elVal?.dataset.kpiVal || 0);
            });
            return;
        }

        if (primeiraCarga) {
            gsap.from(cards, {
                autoAlpha: 0,
                y: 12,
                duration: 0.35,
                stagger: 0.035,
                ease: 'power2.out',
                clearProps: 'transform,opacity,visibility',
            });
        }

        cards.forEach((card) => {
            const key = card.dataset.kpiKey;
            const elVal = card.querySelector('.bi-kpi-value');
            if (!elVal) return;

            const alvo = Number(elVal.dataset.kpiVal || 0);
            const fmt = elVal.dataset.kpiFmt;
            const anterior = estadoBi.valoresKpiAnteriores[key];
            const mudou = anterior !== undefined && Math.abs(anterior - alvo) > 0.01;

            const proxy = { val: anterior !== undefined ? anterior : 0 };
            gsap.to(proxy, {
                val: alvo,
                duration: 0.45,
                ease: 'power2.out',
                onUpdate: () => {
                    elVal.textContent = formatarKpi(proxy.val, fmt);
                },
            });

            // Destaque temporário (flash sutil) quando o valor mudou ao trocar período/filtro
            if (mudou && !primeiraCarga) {
                gsap.fromTo(
                    card,
                    { backgroundColor: '#FFF3E8', borderColor: '#FF5C4D' },
                    { backgroundColor: '#FFFFFF', borderColor: '#E2D8C3', duration: 0.48, ease: 'power1.out', clearProps: 'backgroundColor,borderColor' }
                );
            }
            estadoBi.valoresKpiAnteriores[key] = alvo;
        });
    }

    // =========================================================================
    // 2.6 PAINEL DE INSIGHTS E ALERTAS AUTOMÁTICOS
    // =========================================================================
    function renderizarInsights(insights) {
        const box = document.getElementById('bi-insights-container');
        if (!box) return;
        if (!Array.isArray(insights) || insights.length === 0) {
            renderizarEstadoVazioLottie(box, 'Nenhum alerta crítico detectado no período selecionado.');
            return;
        }

        const icones = {
            critico: 'fa-triangle-exclamation',
            atencao: 'fa-circle-exclamation',
            informativo: 'fa-lightbulb',
        };
        const badges = {
            critico: 'critico',
            atencao: 'pendente',
            informativo: 'informativo',
        };

        box.innerHTML = insights.map((ins) => `
            <div class="bi-insight-item ${ins.severidade}">
                <div class="bi-insight-head">
                    <strong><i class="fa-solid ${icones[ins.severidade] || 'fa-bolt'}"></i> ${escapeHtml(ins.titulo)}</strong>
                    <span class="adm-badge ${badges[ins.severidade] || 'informativo'}">${escapeHtml(ins.severidade)}</span>
                </div>
                <p class="bi-insight-msg">${escapeHtml(ins.mensagem)}</p>
                <button type="button" class="bi-insight-link" data-goto="${escapeHtml(ins.secaoDestino)}">
                    <span>${escapeHtml(ins.acaoLabel || 'Ver detalhes')}</span>
                    <i class="fa-solid fa-arrow-right"></i>
                </button>
            </div>
        `).join('');

        box.querySelectorAll('[data-goto]').forEach((btn) => {
            btn.addEventListener('click', () => navegarParaView(btn.dataset.goto));
        });
    }

    // =========================================================================
    // GRÁFICOS DO DASHBOARD EXECUTIVO (COM DRILL-DOWN POR CATEGORIA)
    // =========================================================================
    function renderizarGraficosDashboard(vendas) {
        if (!vendas || !window.Chart) return;
        const c = getThemeColors();
        const evo = vendas.evolucao || [];

        criarOuAtualizarChart('chart-dash-evolucao', {
            type: 'line',
            data: {
                labels: evo.map((x) => formatarRotuloCurto(x.periodo)),
                datasets: [
                    {
                        label: 'Faturamento Líquido (R$)',
                        data: evo.map((x) => x.faturamentoLiquido),
                        borderColor: c.navy,
                        backgroundColor: c.navySoft,
                        fill: true,
                        tension: 0.25,
                        borderWidth: 2,
                        pointRadius: evo.length > 45 ? 0 : 2.5,
                    },
                    {
                        label: 'Média Móvel 7d',
                        data: evo.map((x) => x.mediaMovel7d),
                        borderColor: c.coral,
                        borderDash: [5, 4],
                        borderWidth: 2.4,
                        pointRadius: 0,
                        tension: 0.3,
                        fill: false,
                    },
                ],
            },
            options: opcoesPadraoMoeda(),
        });

        const cats = (vendas.porCategoria || []).slice(0, 10);
        criarOuAtualizarChart('chart-dash-categorias', {
            type: 'bar',
            data: {
                labels: cats.map((x) => x.categoria),
                datasets: [
                    {
                        label: 'Receita (R$)',
                        data: cats.map((x) => x.receita),
                        backgroundColor: cats.map((x) => x.categoria === estadoBi.categoria ? c.coral : c.navy),
                        borderRadius: 6,
                    },
                ],
            },
            options: {
                indexAxis: 'y',
                responsive: true,
                maintainAspectRatio: false,
                onClick: (_, elements) => {
                    if (elements && elements.length > 0) {
                        const idx = elements[0].index;
                        const clicada = cats[idx]?.categoria;
                        if (clicada) {
                            aplicarDrillDownCategoria(estadoBi.categoria === clicada ? 'todas' : clicada);
                        }
                    }
                },
                plugins: {
                    legend: { display: false },
                    tooltip: {
                        callbacks: {
                            label: (ctx) => {
                                const item = cats[ctx.dataIndex];
                                return ` R$ ${fmtMoeda(item.receita)} (${item.participacaoPct}% do total)`;
                            },
                        },
                    },
                },
                scales: {
                    x: {
                        grid: { color: c.grid },
                        ticks: { callback: (v) => 'R$ ' + fmtAbrev(v) },
                    },
                    y: { grid: { display: false } },
                },
            },
        });
    }

    // =========================================================================
    // 2.2 SEÇÃO VENDAS E RECEITA (EVOLUÇÃO, HEATMAP DIA×HORA, SAZONALIDADE + PROJEÇÃO)
    // =========================================================================
    function renderizarSecaoVendas(vendas) {
        if (!vendas) return;
        const c = getThemeColors();
        const evo = vendas.evolucao || [];

        criarOuAtualizarChart('chart-vendas-principal', {
            type: 'bar',
            data: {
                labels: evo.map((x) => formatarRotuloCurto(x.periodo)),
                datasets: [
                    {
                        type: 'bar',
                        label: 'Faturamento Líquido (R$)',
                        data: evo.map((x) => x.faturamentoLiquido),
                        backgroundColor: c.navy,
                        borderRadius: 4,
                        order: 3,
                    },
                    {
                        type: 'bar',
                        label: 'Margem Bruta (R$)',
                        data: evo.map((x) => x.margemBruta),
                        backgroundColor: c.sand,
                        borderRadius: 4,
                        order: 2,
                    },
                    {
                        type: 'line',
                        label: 'Média Móvel (7 períodos)',
                        data: evo.map((x) => x.mediaMovel7d),
                        borderColor: c.coral,
                        backgroundColor: c.coral,
                        borderWidth: 2.5,
                        pointRadius: 2,
                        tension: 0.3,
                        order: 1,
                    },
                ],
            },
            options: opcoesPadraoMoeda(),
        });

        renderizarMapaCalorDiaHora(vendas.mapaCalor || []);
        renderizarSazonalidadeProjecao(vendas.sazonalidadeProjecao);
        renderizarSubcategoriasETabela(vendas.porSubcategoria || [], vendas.porCategoria || []);
    }

    function renderizarMapaCalorDiaHora(celulas) {
        const wrap = document.getElementById('vendas-heatmap-container');
        if (!wrap) return;
        if (!celulas.length) {
            renderizarEstadoVazioLottie(wrap, 'Sem pedidos suficientes no período para montar o mapa de calor.');
            return;
        }

        const dias = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
        const faixas = [
            { rotulo: '00–03h', ini: 0, fim: 3 },
            { rotulo: '04–07h', ini: 4, fim: 7 },
            { rotulo: '08–10h', ini: 8, fim: 10 },
            { rotulo: '11–13h', ini: 11, fim: 13 },
            { rotulo: '14–16h', ini: 14, fim: 16 },
            { rotulo: '17–19h', ini: 17, fim: 19 },
            { rotulo: '20–21h', ini: 20, fim: 21 },
            { rotulo: '22–23h', ini: 22, fim: 23 },
        ];

        const matriz = Array.from({ length: 7 }, () => Array.from({ length: faixas.length }, () => ({ pedidos: 0, receita: 0 })));
        let maxPedidos = 1;

        celulas.forEach((c) => {
            const d = Number(c.diaSemana);
            const h = Number(c.hora);
            const fIdx = faixas.findIndex((f) => h >= f.ini && h <= f.fim);
            if (d >= 0 && d < 7 && fIdx >= 0) {
                matriz[d][fIdx].pedidos += Number(c.pedidos || 0);
                matriz[d][fIdx].receita += Number(c.receita || 0);
                if (matriz[d][fIdx].pedidos > maxPedidos) maxPedidos = matriz[d][fIdx].pedidos;
            }
        });

        let html = '<table class="bi-heatmap-table"><thead><tr><th>Dia</th>' +
            faixas.map((f) => `<th>${f.rotulo}</th>`).join('') + '</tr></thead><tbody>';

        dias.forEach((nomeDia, dIdx) => {
            html += `<tr><th style="text-align:left;">${nomeDia}</th>`;
            matriz[dIdx].forEach((cel, fIdx) => {
                const intensidade = cel.pedidos / maxPedidos;
                const bg = corHeatmapNavyCoral(intensidade);
                const corTexto = intensidade > 0.52 ? '#FBF7EF' : '#14213D';
                html += `<td class="hm-cell" style="background:${bg}; color:${corTexto};" title="${nomeDia} (${faixas[fIdx].rotulo}): ${cel.pedidos} pedidos · R$ ${fmtMoeda(cel.receita)}">${cel.pedidos}</td>`;
            });
            html += '</tr>';
        });
        html += '</tbody></table>';
        wrap.innerHTML = html;
    }

    function renderizarSazonalidadeProjecao(saz) {
        if (!saz) return;
        const c = getThemeColors();
        const hist = saz.historicoMensal || [];
        const proj = saz.proximoMes;

        const labels = hist.map((h) => h.mes);
        const dadosReais = hist.map((h) => h.receita);
        const dadosProj = hist.map((_, idx) => (idx === hist.length - 1 ? hist[idx].receita : null));

        if (proj) {
            labels.push(`${proj.mes} (Est.)`);
            dadosReais.push(null);
            dadosProj.push(proj.receitaProjetada);
            const badge = document.getElementById('badge-projecao-mes');
            if (badge) {
                badge.textContent = `Próx. mês (${proj.mes}): ~R$ ${fmtAbrev(proj.receitaProjetada)}`;
            }
        }

        criarOuAtualizarChart('chart-vendas-sazonalidade', {
            type: 'line',
            data: {
                labels,
                datasets: [
                    {
                        label: 'Receita Mensal Realizada',
                        data: dadosReais,
                        borderColor: c.navy,
                        backgroundColor: c.navySoft,
                        fill: true,
                        borderWidth: 2.3,
                        tension: 0.25,
                    },
                    {
                        label: 'Projeção Estatística (Estimativa)',
                        data: dadosProj,
                        borderColor: c.coral,
                        backgroundColor: c.coralSoft,
                        borderDash: [6, 4],
                        borderWidth: 2.6,
                        pointRadius: 5,
                        pointBackgroundColor: c.coral,
                        tension: 0.1,
                    },
                ],
            },
            options: opcoesPadraoMoeda(),
        });
    }

    function renderizarSubcategoriasETabela(subs, cats) {
        const c = getThemeColors();
        const topSubs = subs.slice(0, 10);

        criarOuAtualizarChart('chart-vendas-subcategorias', {
            type: 'bar',
            data: {
                labels: topSubs.map((s) => s.subcategoria),
                datasets: [
                    {
                        label: 'Receita Subcategoria (R$)',
                        data: topSubs.map((s) => s.receita),
                        backgroundColor: c.slateBlue,
                        borderRadius: 5,
                    },
                ],
            },
            options: {
                indexAxis: 'y',
                responsive: true,
                maintainAspectRatio: false,
                plugins: { legend: { display: false } },
                scales: {
                    x: { grid: { color: c.grid }, ticks: { callback: (v) => 'R$ ' + fmtAbrev(v) } },
                    y: { grid: { display: false } },
                },
            },
        });

        const box = document.getElementById('tabela-vendas-categorias');
        if (!box) return;
        box.innerHTML = `
            <table class="adm-table">
                <thead>
                    <tr>
                        <th>Categoria (Clique p/ Drill-down)</th>
                        <th class="adm-num">Pedidos</th>
                        <th class="adm-num">Receita</th>
                        <th class="adm-num">Share</th>
                    </tr>
                </thead>
                <tbody>
                    ${cats.map((cat) => `
                        <tr data-drill-cat="${escapeHtml(cat.categoria)}" style="cursor:pointer;" class="${estadoBi.categoria === cat.categoria ? 'selecionado' : ''}">
                            <td><strong>${escapeHtml(cat.categoria)}</strong></td>
                            <td class="adm-num">${cat.pedidos}</td>
                            <td class="adm-num">R$ ${fmtMoeda(cat.receita)}</td>
                            <td class="adm-num">${fmtPct(cat.participacaoPct)}</td>
                        </tr>
                    `).join('')}
                </tbody>
            </table>
        `;
        box.querySelectorAll('[data-drill-cat]').forEach((tr) => {
            tr.addEventListener('click', () => {
                const clicada = tr.dataset.drillCat;
                aplicarDrillDownCategoria(estadoBi.categoria === clicada ? 'todas' : clicada);
            });
        });
    }

    // =========================================================================
    // 2.3 SEÇÃO PRODUTOS, ESTOQUE, CURVA ABC & MARKET BASKET
    // =========================================================================
    function renderizarSecaoEstoque(pe) {
        if (!pe) return;
        renderizarResumoCardsAbc(pe.resumoCurvaAbc || []);
        renderizarGraficoPareto(pe.paretoAbc || []);
        renderizarGraficoTopProdutos();
        renderizarTabelaRuptura(pe.rupturaIminente || []);
        renderizarTabelaEstoqueParado(pe.estoqueParado);
        renderizarTabelaMarketBasket(pe.marketBasket || []);
    }

    function renderizarResumoCardsAbc(resumo) {
        const box = document.getElementById('estoque-abc-cards');
        if (!box) return;
        const descricoes = {
            A: 'Alta Prioridade (~80% da Receita) — Controle rígido e zero ruptura',
            B: 'Intermediária (~15% da Receita) — Reposição programada',
            C: 'Cauda Longa (~5% da Receita) — Reduzir capital imobilizado',
        };
        box.innerHTML = ['A', 'B', 'C'].map((cls) => {
            const item = resumo.find((r) => r.classe === cls) || { qtdProdutos: 0, receitaTotal: 0, capitalImobilizado: 0, shareReceitaPct: 0 };
            return `
                <article class="adm-card adm-card-pure">
                    <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px;">
                        <span class="adm-badge classe-${cls.toLowerCase()}">Classe ${cls}</span>
                        <strong style="font-size:13px; color:var(--adm-navy);">${item.qtdProdutos} SKUs</strong>
                    </div>
                    <div style="font-size:22px; font-weight:800; color:var(--adm-navy);">R$ ${fmtMoeda(item.receitaTotal)}</div>
                    <div style="font-size:12px; color:var(--adm-text-secondary); margin:4px 0 8px;">
                        Participação na receita: <strong>${fmtPct(item.shareReceitaPct)}</strong> · Capital em estoque: <strong>R$ ${fmtMoeda(item.capitalImobilizado)}</strong>
                    </div>
                    <div style="font-size:11.5px; color:var(--adm-text-secondary); border-top:1px dashed var(--adm-border); padding-top:6px;">
                        ${descricoes[cls]}
                    </div>
                </article>
            `;
        }).join('');
    }

    function renderizarGraficoPareto(itens) {
        const c = getThemeColors();
        const fatia = itens.slice(0, 25);
        criarOuAtualizarChart('chart-estoque-pareto', {
            data: {
                labels: fatia.map((i) => i.sku),
                datasets: [
                    {
                        type: 'bar',
                        label: 'Receita Acumulada do SKU (R$)',
                        data: fatia.map((i) => i.receita),
                        backgroundColor: fatia.map((i) => i.classeAbc === 'A' ? c.navy : (i.classeAbc === 'B' ? c.slateBlue : c.sand)),
                        yAxisID: 'y',
                        borderRadius: 4,
                    },
                    {
                        type: 'line',
                        label: '% Receita Acumulada (Curva de Pareto)',
                        data: fatia.map((i) => i.acumuladoPct),
                        borderColor: c.coral,
                        backgroundColor: c.coral,
                        borderWidth: 2.5,
                        pointRadius: 2.5,
                        yAxisID: 'y1',
                        tension: 0.25,
                    },
                ],
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: {
                    tooltip: {
                        callbacks: {
                            title: (items) => {
                                const it = fatia[items[0].dataIndex];
                                return `${it.sku} — ${it.nome} (Classe ${it.classeAbc})`;
                            },
                        },
                    },
                },
                scales: {
                    y: {
                        type: 'linear',
                        position: 'left',
                        grid: { color: c.grid },
                        ticks: { callback: (v) => 'R$ ' + fmtAbrev(v) },
                    },
                    y1: {
                        type: 'linear',
                        position: 'right',
                        min: 0,
                        max: 100,
                        grid: { drawOnChartArea: false },
                        ticks: { callback: (v) => v + '%' },
                    },
                    x: { grid: { display: false } },
                },
            },
        });
    }

    function renderizarGraficoTopProdutos() {
        const pe = estadoBi.cache.produtosEstoque;
        if (!pe) return;
        const c = getThemeColors();
        const criterio = estadoBi.criterioTopProdutos;
        const lista = pe[criterio] || [];

        const campoValor = criterio === 'topQuantidade' ? 'unidades' : (criterio === 'topMargem' ? 'margem' : 'receita');
        const rotulo = criterio === 'topQuantidade' ? 'Unidades Vendidas' : (criterio === 'topMargem' ? 'Margem Bruta (R$)' : 'Receita (R$)');

        criarOuAtualizarChart('chart-top-produtos', {
            type: 'bar',
            data: {
                labels: lista.map((p) => truncar(p.nome, 24)),
                datasets: [
                    {
                        label: rotulo,
                        data: lista.map((p) => p[campoValor]),
                        backgroundColor: criterio === 'topMargem' ? c.coral : c.navy,
                        borderRadius: 5,
                    },
                ],
            },
            options: {
                indexAxis: 'y',
                responsive: true,
                maintainAspectRatio: false,
                plugins: { legend: { display: false } },
                scales: {
                    x: {
                        grid: { color: c.grid },
                        ticks: {
                            callback: (v) => criterio === 'topQuantidade' ? v : 'R$ ' + fmtAbrev(v),
                        },
                    },
                    y: { grid: { display: false } },
                },
            },
        });
    }

    function renderizarTabelaRuptura(lista) {
        const box = document.getElementById('tabela-ruptura-container');
        if (!box) return;
        if (!lista.length) {
            renderizarEstadoVazioLottie(box, 'Excelente! Nenhum produto ativo está com cobertura inferior a 7 dias.');
            return;
        }

        box.innerHTML = `
            <table class="adm-table">
                <thead>
                    <tr>
                        <th>SKU</th>
                        <th>Produto</th>
                        <th>Categoria</th>
                        <th>Curva</th>
                        <th class="adm-num">Estoque</th>
                        <th class="adm-num">Venda/dia</th>
                        <th class="adm-num">Cobertura</th>
                        <th class="adm-num">Sugestão Compra</th>
                        <th>Ação Rápida</th>
                    </tr>
                </thead>
                <tbody>
                    ${lista.map((r) => `
                        <tr>
                            <td><code>${escapeHtml(r.sku)}</code></td>
                            <td><strong>${escapeHtml(r.nome)}</strong></td>
                            <td>${escapeHtml(r.categoria)}</td>
                            <td><span class="adm-badge classe-${r.classeAbc.toLowerCase()}">Classe ${r.classeAbc}</span></td>
                            <td class="adm-num">${r.estoque} un</td>
                            <td class="adm-num">${r.vendaDiaria.toFixed(2)}/d</td>
                            <td class="adm-num"><span class="adm-badge critico">${r.coberturaDias.toFixed(1)} dias</span></td>
                            <td class="adm-num"><strong>+${r.sugestaoReposicao} un</strong> (R$ ${fmtMoeda(r.custoReposicao)})</td>
                            <td>
                                <button type="button" class="adm-btn adm-btn-coral adm-btn-sm" data-repor-id="${r.id}" data-repor-qtd="${r.estoque + r.sugestaoReposicao}">
                                    <i class="fa-solid fa-boxes-packing"></i> Repor (+${r.sugestaoReposicao})
                                </button>
                            </td>
                        </tr>
                    `).join('')}
                </tbody>
            </table>
        `;

        box.querySelectorAll('[data-repor-id]').forEach((btn) => {
            btn.addEventListener('click', async () => {
                const id = Number(btn.dataset.reporId);
                const novoEstoque = Number(btn.dataset.reporQtd);
                try {
                    btn.disabled = true;
                    await fetchBi(`/estoque/${id}`, {
                        method: 'PUT',
                        body: JSON.stringify({ estoque: novoEstoque }),
                    });
                    exibirToastLottie('Estoque reposto', `SKU atualizado para ${novoEstoque} unidades (cobertura de 30 dias).`, 'sucesso');
                    await carregarProdutosEstoque();
                } catch (e) {
                    btn.disabled = false;
                    exibirToastLottie('Erro ao repor', e.message, 'erro');
                }
            });
        });
    }

    function renderizarTabelaEstoqueParado(ep) {
        const resumoEl = document.getElementById('resumo-estoque-parado');
        const box = document.getElementById('tabela-estoque-parado');
        if (!box || !ep) return;

        if (resumoEl) {
            resumoEl.innerHTML = `Total identificado: <strong>${ep.totalSkusParados || 0} SKUs</strong> (${ep.unidadesParadas || 0} unidades) somando <strong style="color:var(--adm-danger);">R$ ${fmtMoeda(ep.capitalTotalImobilizado)}</strong> em capital imobilizado.`;
        }

        const itens = ep.itens || [];
        if (!itens.length) {
            renderizarEstadoVazioLottie(box, 'Nenhum SKU parado acima do corte selecionado.');
            return;
        }

        box.innerHTML = `
            <table class="adm-table">
                <thead>
                    <tr>
                        <th>SKU</th>
                        <th>Produto</th>
                        <th class="adm-num">Estoque</th>
                        <th class="adm-num">Dias s/ Venda</th>
                        <th class="adm-num">Capital Imobilizado</th>
                    </tr>
                </thead>
                <tbody>
                    ${itens.map((i) => `
                        <tr>
                            <td><code>${escapeHtml(i.sku)}</code></td>
                            <td>${escapeHtml(truncar(i.nome, 36))}</td>
                            <td class="adm-num">${i.estoque}</td>
                            <td class="adm-num">${i.diasSemVenda >= 900 ? 'Sem venda' : i.diasSemVenda + 'd'}</td>
                            <td class="adm-num"><strong>R$ ${fmtMoeda(i.capitalImobilizado)}</strong></td>
                        </tr>
                    `).join('')}
                </tbody>
            </table>
        `;
    }

    function renderizarTabelaMarketBasket(pares) {
        const box = document.getElementById('tabela-market-basket');
        if (!box) return;
        if (!pares.length) {
            renderizarEstadoVazioLottie(box, 'Sem pares frequentes suficientes para esta categoria.');
            return;
        }

        box.innerHTML = `
            <table class="adm-table">
                <thead>
                    <tr>
                        <th>Par de Produtos (Combo Sugerido)</th>
                        <th class="adm-num">Juntos</th>
                        <th class="adm-num">Confiança</th>
                        <th class="adm-num">Lift</th>
                    </tr>
                </thead>
                <tbody>
                    ${pares.map((p) => `
                        <tr>
                            <td>
                                <strong>${escapeHtml(truncar(p.produtoA, 34))}</strong>
                                <div style="font-size:11.5px; color:var(--adm-text-secondary);">+ ${escapeHtml(truncar(p.produtoB, 34))} · Combo (-8%): <strong>R$ ${fmtMoeda(p.precoComboSugerido)}</strong></div>
                            </td>
                            <td class="adm-num">${p.vezesJuntos}x</td>
                            <td class="adm-num">${fmtPct(p.confiancaAParaBPct)}</td>
                            <td class="adm-num"><span class="adm-badge pago">${p.lift}x</span></td>
                        </tr>
                    `).join('')}
                </tbody>
            </table>
        `;
    }

    // =========================================================================
    // 2.4 SEÇÃO CLIENTES (RFM NTILE, LTV/CAC, COORTE MENSAL E INATIVOS > 90D)
    // =========================================================================
    function renderizarSecaoClientes(cli) {
        if (!cli) return;
        const c = getThemeColors();
        const segs = cli.segmentosRfm || [];

        atualizarIndicadoresCac();

        criarOuAtualizarChart('chart-clientes-rfm', {
            type: 'bar',
            data: {
                labels: segs.map((s) => s.segmento),
                datasets: [
                    {
                        label: 'Receita Acumulada / LTV Total (R$)',
                        data: segs.map((s) => s.receitaAcumulada),
                        backgroundColor: segs.map((s) => s.segmento === 'Em risco' ? c.coral : c.navy),
                        borderRadius: 6,
                    },
                ],
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                onClick: (_, elements) => {
                    if (elements && elements.length > 0) {
                        const segClicado = segs[elements[0].index]?.segmento;
                        if (segClicado) {
                            estadoBi.segmentoRfm = segClicado;
                            document.getElementById('filtro-segmento-rfm').value = segClicado;
                            renderizarTabelaClientesRfm();
                        }
                    }
                },
                plugins: { legend: { display: false } },
                scales: {
                    y: { grid: { color: c.grid }, ticks: { callback: (v) => 'R$ ' + fmtAbrev(v) } },
                    x: { grid: { display: false } },
                },
            },
        });

        const resBox = document.getElementById('tabela-resumo-rfm');
        if (resBox) {
            resBox.innerHTML = `
                <table class="adm-table">
                    <thead>
                        <tr>
                            <th>Segmento</th>
                            <th class="adm-num">Clientes</th>
                            <th class="adm-num">LTV Médio</th>
                            <th class="adm-num">Freq. Média</th>
                            <th class="adm-num">Recência</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${segs.map((s) => `
                            <tr style="cursor:pointer;" data-seg-click="${escapeHtml(s.segmento)}">
                                <td>${badgeSegmentoRfm(s.segmento)}</td>
                                <td class="adm-num">${s.qtdClientes} (${s.shareClientesPct}%)</td>
                                <td class="adm-num">R$ ${fmtMoeda(s.ltvMedio)}</td>
                                <td class="adm-num">${s.frequenciaMedia}x</td>
                                <td class="adm-num">${s.recenciaMediaDias}d</td>
                            </tr>
                        `).join('')}
                    </tbody>
                </table>
            `;
            resBox.querySelectorAll('[data-seg-click]').forEach((tr) => {
                tr.addEventListener('click', () => {
                    estadoBi.segmentoRfm = tr.dataset.segClick;
                    document.getElementById('filtro-segmento-rfm').value = estadoBi.segmentoRfm;
                    renderizarTabelaClientesRfm();
                });
            });
        }

        renderizarCoorteMensal(cli.coorteMensal || []);
        renderizarTabelaClientesRfm();
    }

    function atualizarIndicadoresCac() {
        const cli = estadoBi.cache.clientes;
        if (!cli) return;
        const segs = cli.segmentosRfm || [];
        const totalClientes = segs.reduce((s, x) => s + x.qtdClientes, 0);
        const totalReceita = segs.reduce((s, x) => s + x.receitaAcumulada, 0);
        const ltvGlobal = totalClientes > 0 ? totalReceita / totalClientes : 0;

        const cac = Math.max(1, Number(document.getElementById('input-cac-valor')?.value || 180));
        const ratio = ltvGlobal / cac;

        const elLtv = document.getElementById('stat-ltv-medio');
        const elRatio = document.getElementById('stat-ltv-cac-ratio');
        const elInat = document.getElementById('stat-clientes-inativos');

        if (elLtv) elLtv.textContent = `R$ ${fmtMoeda(ltvGlobal)}`;
        if (elRatio) {
            elRatio.textContent = `${ratio.toFixed(1)}x`;
            elRatio.style.color = ratio >= 3 ? 'var(--adm-success)' : (ratio >= 1.5 ? 'var(--adm-warning)' : 'var(--adm-danger)');
        }
        if (elInat) elInat.textContent = `${(cli.inativos90d || []).length}+ clientes`;
    }

    function renderizarCoorteMensal(linhas) {
        const wrap = document.getElementById('coorte-heatmap-container');
        if (!wrap) return;
        if (!linhas.length) {
            renderizarEstadoVazioLottie(wrap, 'Sem histórico suficiente para matriz de coorte.');
            return;
        }

        const coortesMap = new Map();
        let maxMes = 0;
        linhas.forEach((l) => {
            if (!coortesMap.has(l.coorte)) {
                coortesMap.set(l.coorte, { tamanho: l.tamanhoCoorte, meses: {} });
            }
            coortesMap.get(l.coorte).meses[l.indiceMes] = l.retencaoPct;
            if (l.indiceMes > maxMes) maxMes = l.indiceMes;
        });

        const colMax = Math.min(maxMes, 8);
        const entradas = Array.from(coortesMap.entries()).slice(0, 12);

        let html = '<table class="bi-heatmap-table"><thead><tr><th style="text-align:left;">Safra</th><th>Clientes</th>';
        for (let m = 0; m <= colMax; m++) html += `<th>M+${m}</th>`;
        html += '</tr></thead><tbody>';

        entradas.forEach(([safra, info]) => {
            html += `<tr><th style="text-align:left;">${safra}</th><th>${info.tamanho}</th>`;
            for (let m = 0; m <= colMax; m++) {
                const pct = info.meses[m];
                if (pct === undefined) {
                    html += '<td style="background:transparent; color:var(--adm-border);">—</td>';
                } else {
                    const norm = m === 0 ? 0.85 : Math.min(1, pct / 45);
                    const bg = m === 0 ? 'var(--adm-navy)' : corHeatmapNavyCoral(norm);
                    const fg = (m === 0 || norm > 0.5) ? '#FBF7EF' : '#14213D';
                    html += `<td class="hm-cell" style="background:${bg}; color:${fg};" title="Safra ${safra} no mês M+${m}: ${pct}% de retenção">${pct.toFixed(0)}%</td>`;
                }
            }
            html += '</tr>';
        });
        html += '</tbody></table>';
        wrap.innerHTML = html;
    }

    function renderizarTabelaClientesRfm() {
        const box = document.getElementById('tabela-clientes-rfm');
        const cli = estadoBi.cache.clientes;
        if (!box || !cli) return;

        let lista;
        if (estadoBi.segmentoRfm === 'INATIVOS_90D') {
            lista = cli.inativos90d || [];
        } else if (estadoBi.segmentoRfm && estadoBi.segmentoRfm !== 'todos') {
            lista = (cli.clientesRfm || []).filter((c) => c.segmento === estadoBi.segmentoRfm);
        } else {
            lista = cli.clientesRfm || [];
        }

        if (!lista.length) {
            renderizarEstadoVazioLottie(box, 'Nenhum cliente encontrado neste segmento.');
            return;
        }

        box.innerHTML = `
            <table class="adm-table">
                <thead>
                    <tr>
                        <th>Cliente</th>
                        <th>Cidade</th>
                        <th>Segmento RFM</th>
                        <th class="adm-num">Score</th>
                        <th class="adm-num">Compras</th>
                        <th class="adm-num">Recência</th>
                        <th class="adm-num">Ticket Médio</th>
                        <th class="adm-num">LTV Acumulado</th>
                    </tr>
                </thead>
                <tbody>
                    ${lista.slice(0, 80).map((c) => `
                        <tr>
                            <td>
                                <strong>${escapeHtml(c.nome)}</strong>
                                <div style="font-size:11.5px; color:var(--adm-text-secondary);">${escapeHtml(c.email)}</div>
                            </td>
                            <td>${escapeHtml(c.cidade)}</td>
                            <td>${badgeSegmentoRfm(c.segmento)}</td>
                            <td class="adm-num"><code>${c.rfmCodigo || '-'}</code></td>
                            <td class="adm-num">${c.frequencia}</td>
                            <td class="adm-num">${c.recenciaDias}d (${c.ultimaCompra || '-'})</td>
                            <td class="adm-num">${c.ticketMedio != null ? 'R$ ' + fmtMoeda(c.ticketMedio) : '-'}</td>
                            <td class="adm-num"><strong>R$ ${fmtMoeda(c.ltv)}</strong></td>
                        </tr>
                    `).join('')}
                </tbody>
            </table>
        `;
    }

    // =========================================================================
    // 2.5 SEÇÃO PÓS-VENDA E SUPORTE (SLA, DEFEITOS, CORRELAÇÃO E CLUSTERS PGVECTOR)
    // =========================================================================
    function renderizarSecaoSuporte(sup) {
        if (!sup) return;
        const c = getThemeColors();
        const sla = sup.resumoSla || {};

        const cardsEl = document.getElementById('suporte-sla-cards');
        if (cardsEl) {
            cardsEl.innerHTML = `
                <article class="bi-kpi-card">
                    <span class="bi-kpi-label">Chamados no Período</span>
                    <div class="bi-kpi-value">${sla.totalChamados || 0}</div>
                    <div class="bi-kpi-sub">${sla.abertos || 0} em aberto · ${sla.resolvidos || 0} concluídos</div>
                </article>
                <article class="bi-kpi-card destaque">
                    <span class="bi-kpi-label">1ª Resposta Média</span>
                    <div class="bi-kpi-value">${Number(sla.tempoMedioPrimeiraRespostaH || 0).toFixed(1)}h</div>
                    <div class="bi-kpi-sub">SLA cumprido: <strong>${fmtPct(sla.slaRespostaPct)}</strong></div>
                </article>
                <article class="bi-kpi-card">
                    <span class="bi-kpi-label">Tempo Médio Resolução</span>
                    <div class="bi-kpi-value">${Number(sla.tempoMedioResolucaoH || 0).toFixed(1)}h</div>
                    <div class="bi-kpi-sub">Dentro da meta: <strong>${fmtPct(sla.slaResolucaoPct)}</strong></div>
                </article>
                <article class="bi-kpi-card">
                    <span class="bi-kpi-label">% Dentro do SLA Global</span>
                    <div class="bi-kpi-value">${fmtPct(sla.slaResolucaoPct)}</div>
                    <div class="bi-kpi-sub">Metas: Urg 12h · Alta 24h · Méd 48h</div>
                </article>
                <article class="bi-kpi-card">
                    <span class="bi-kpi-label">Correlação Defeito×Cancel.</span>
                    <div class="bi-kpi-value">r = ${Number(sup.correlacaoCancelamentos?.coeficientePearson || 0).toFixed(2)}</div>
                    <div class="bi-kpi-sub">Amostra: ${sup.correlacaoCancelamentos?.amostraProdutos || 0} produtos</div>
                </article>
            `;
        }

        // Clusters semânticos pgvector
        const temas = sup.temasSemanticos || [];
        criarOuAtualizarChart('chart-suporte-temas', {
            type: 'bar',
            data: {
                labels: temas.map((t) => t.tema),
                datasets: [
                    {
                        label: 'Chamados Agrupados',
                        data: temas.map((t) => t.quantidade),
                        backgroundColor: c.navy,
                        borderRadius: 5,
                    },
                    {
                        label: 'Alta / Urgente',
                        data: temas.map((t) => t.urgentes),
                        backgroundColor: c.coral,
                        borderRadius: 5,
                    },
                ],
            },
            options: {
                indexAxis: 'y',
                responsive: true,
                maintainAspectRatio: false,
                plugins: {
                    tooltip: {
                        callbacks: {
                            afterBody: (items) => {
                                const t = temas[items[0].dataIndex];
                                return `Coesão semântica (pgvector): ${(t.similaridadeMediaVector * 100).toFixed(1)}%\nEx.: "${t.exemploTitulo}"`;
                            },
                        },
                    },
                },
                scales: {
                    x: { grid: { color: c.grid } },
                    y: { grid: { display: false } },
                },
            },
        });

        // Scatter Correlação Taxa de Defeito x Taxa de Cancelamento
        const corr = sup.correlacaoCancelamentos || { coeficientePearson: 0, pontos: [] };
        const badgeP = document.getElementById('badge-pearson-suporte');
        if (badgeP) badgeP.textContent = `Pearson r = ${Number(corr.coeficientePearson || 0).toFixed(2)}`;

        criarOuAtualizarChart('chart-suporte-correlacao', {
            type: 'scatter',
            data: {
                datasets: [
                    {
                        label: 'Produtos (Defeito % × Cancelamento %)',
                        data: (corr.pontos || []).map((p) => ({
                            x: p.xTaxaDefeito,
                            y: p.yTaxaCancelamento,
                            nome: p.nome,
                            sku: p.sku,
                            chamados: p.totalChamados,
                        })),
                        backgroundColor: c.coral,
                        borderColor: c.navy,
                        borderWidth: 1.5,
                        pointRadius: 5.5,
                    },
                ],
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: {
                    tooltip: {
                        callbacks: {
                            label: (ctx) => {
                                const r = ctx.raw;
                                return `${r.sku} (${truncar(r.nome, 28)}): Defeito ${r.x}% | Cancel. ${r.y}% (${r.chamados} chamados)`;
                            },
                        },
                    },
                },
                scales: {
                    x: {
                        title: { display: true, text: 'Taxa de Defeito (Chamados ÷ Unidades Vendidas %)' },
                        grid: { color: c.grid },
                    },
                    y: {
                        title: { display: true, text: 'Pedidos Cancelados / Devolvidos (%)' },
                        grid: { color: c.grid },
                    },
                },
            },
        });

        // Chamados por categoria
        const porCat = (sup.porCategoria || []).slice(0, 10);
        criarOuAtualizarChart('chart-suporte-categorias', {
            type: 'bar',
            data: {
                labels: porCat.map((x) => x.categoria),
                datasets: [
                    { label: 'Total', data: porCat.map((x) => x.quantidade), backgroundColor: c.navy, borderRadius: 4 },
                    { label: 'Alta/Urgente', data: porCat.map((x) => x.criticos), backgroundColor: c.coral, borderRadius: 4 },
                ],
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                scales: {
                    x: { grid: { display: false } },
                    y: { grid: { color: c.grid } },
                },
            },
        });

        // Tabela de taxa de defeito por produto
        const defBox = document.getElementById('tabela-suporte-defeitos');
        const defs = sup.taxaDefeitoProdutos || [];
        if (defBox) {
            if (!defs.length) {
                renderizarEstadoVazioLottie(defBox, 'Sem produtos com chamados críticos na seleção atual.');
            } else {
                defBox.innerHTML = `
                    <table class="adm-table">
                        <thead>
                            <tr>
                                <th>Produto</th>
                                <th class="adm-num">Vendidos</th>
                                <th class="adm-num">Chamados</th>
                                <th class="adm-num">Taxa Defeito</th>
                                <th class="adm-num">Cancel./Dev.</th>
                            </tr>
                        </thead>
                        <tbody>
                            ${defs.map((d) => `
                                <tr>
                                    <td>
                                        <strong>${escapeHtml(truncar(d.nome, 34))}</strong>
                                        <div style="font-size:11px; color:var(--adm-text-secondary);">${escapeHtml(d.sku)} · ${escapeHtml(d.categoria)}</div>
                                    </td>
                                    <td class="adm-num">${d.unidadesVendidas}</td>
                                    <td class="adm-num">${d.totalChamados}</td>
                                    <td class="adm-num"><span class="adm-badge ${d.taxaDefeitoPct >= 25 ? 'critico' : 'pendente'}">${fmtPct(d.taxaDefeitoPct)}</span></td>
                                    <td class="adm-num">${fmtPct(d.taxaCancelamentoPct)}</td>
                                </tr>
                            `).join('')}
                        </tbody>
                    </table>
                `;
            }
        }
    }

    window.filtrarFilaChamadosGlobal = function filtrarFilaChamadosGlobal(termo) {
        estadoBi.buscaGlobalChamados = String(termo || '').toLowerCase().trim();
        if (estadoBi.viewAtual === 'suporte') renderizarFilaChamados();
    };

    function renderizarFilaChamados() {
        const box = document.getElementById('tabela-fila-chamados');
        if (!box) return;
        const stFiltro = document.getElementById('filtro-status-chamado')?.value || '';
        const prFiltro = document.getElementById('filtro-prio-chamado')?.value || '';
        const termo = estadoBi.buscaGlobalChamados;

        const filtrados = (estadoBi.cache.chamadosFila || []).filter((ch) => {
            if (stFiltro && ch.status !== stFiltro) return false;
            if (prFiltro && ch.prioridade !== prFiltro) return false;
            if (termo) {
                const alvo = `${ch.id} ${ch.titulo} ${ch.solicitanteNome} ${ch.produtoNome} ${ch.tema}`.toLowerCase();
                if (!alvo.includes(termo)) return false;
            }
            return true;
        });

        if (!filtrados.length) {
            renderizarEstadoVazioLottie(box, 'Nenhum chamado encontrado para os filtros selecionados.');
            return;
        }

        box.innerHTML = `
            <table class="adm-table">
                <thead>
                    <tr>
                        <th>#</th>
                        <th>Título / Tema</th>
                        <th>Cliente</th>
                        <th>Produto</th>
                        <th>Prioridade</th>
                        <th>Status</th>
                        <th>Abertura</th>
                        <th>Ação SLA</th>
                    </tr>
                </thead>
                <tbody>
                    ${filtrados.slice(0, 60).map((ch) => `
                        <tr>
                            <td class="adm-num">#${ch.id}</td>
                            <td>
                                <strong>${escapeHtml(truncar(ch.titulo, 46))}</strong>
                                <div style="font-size:11.5px; color:var(--adm-text-secondary);">${escapeHtml(ch.tema)} · ${escapeHtml(ch.categoriaNome)}</div>
                            </td>
                            <td>${escapeHtml(ch.solicitanteNome)}</td>
                            <td>${escapeHtml(truncar(ch.produtoNome, 28))}</td>
                            <td><span class="adm-badge ${ch.prioridade.toLowerCase()}">${ch.prioridade}</span></td>
                            <td><span class="adm-badge ${ch.status.toLowerCase()}">${ch.status.replace('_', ' ')}</span></td>
                            <td>${ch.dataAbertura || '-'}</td>
                            <td>
                                ${['RESOLVIDO', 'FECHADO'].includes(ch.status)
                                    ? '<span style="font-size:11.5px; color:var(--adm-success); font-weight:700;"><i class="fa-solid fa-check"></i> Concluído</span>'
                                    : `<button type="button" class="adm-btn adm-btn-navy adm-btn-sm" data-resolver-chamado="${ch.id}">Resolver</button>`}
                            </td>
                        </tr>
                    `).join('')}
                </tbody>
            </table>
        `;

        box.querySelectorAll('[data-resolver-chamado]').forEach((btn) => {
            btn.addEventListener('click', async () => {
                const id = Number(btn.dataset.resolverChamado);
                try {
                    btn.disabled = true;
                    await fetchBi(`/chamado/${id}`, {
                        method: 'PUT',
                        body: JSON.stringify({ status: 'RESOLVIDO' }),
                    });
                    exibirToastLottie('Chamado resolvido', `Chamado #${id} encerrado com registro automático de SLA.`, 'sucesso');
                    await carregarSuporte();
                } catch (e) {
                    btn.disabled = false;
                    exibirToastLottie('Erro ao atualizar chamado', e.message, 'erro');
                }
            });
        });
    }

    // =========================================================================
    // 2.7 EXPORTAÇÃO CSV E PDF + FEEDBACK VISUAL LOTTIE LOCAL (LAZY LOADING)
    // =========================================================================
    function registrarEventosExportacao() {
        document.querySelectorAll('[data-export-csv]').forEach((btn) => {
            btn.addEventListener('click', () => exportarDatasetCsv(btn.dataset.exportCsv));
        });

        document.querySelectorAll('[data-export-pdf]').forEach((btn) => {
            btn.addEventListener('click', () => exportarRelatorioPdf(btn.dataset.exportPdf));
        });
    }

    function exportarDatasetCsv(chave) {
        const c = estadoBi.cache;
        let nome = chave;
        let cab = [];
        let linhas = [];

        switch (chave) {
            case 'insights':
                nome = 'bi_insights_alertas';
                cab = ['Severidade', 'Título', 'Mensagem', 'Seção'];
                linhas = (c.insights || []).map((i) => [i.severidade, i.titulo, i.mensagem, i.secaoDestino]);
                break;
            case 'vendasEvolucao':
                nome = 'bi_evolucao_vendas';
                cab = ['Período', 'Pedidos', 'Faturamento Bruto (R$)', 'Faturamento Líquido (R$)', 'Margem Bruta (R$)', 'Média Móvel 7d (R$)'];
                linhas = (c.vendas?.evolucao || []).map((v) => [v.periodo, v.pedidos, v.faturamentoBruto, v.faturamentoLiquido, v.margemBruta, v.mediaMovel7d]);
                break;
            case 'vendasHeatmap':
                nome = 'bi_vendas_dia_hora';
                cab = ['Dia Semana (0=Dom)', 'Hora (0-23)', 'Pedidos', 'Receita (R$)'];
                linhas = (c.vendas?.mapaCalor || []).map((h) => [h.diaSemana, h.hora, h.pedidos, h.receita]);
                break;
            case 'vendasSubcategorias':
                nome = 'bi_vendas_subcategorias';
                cab = ['Categoria Raiz', 'Subcategoria', 'Unidades', 'Receita (R$)', 'Participação (%)'];
                linhas = (c.vendas?.porSubcategoria || []).map((s) => [s.categoriaRaiz, s.subcategoria, s.unidades, s.receita, s.participacaoPct]);
                break;
            case 'paretoAbc':
                nome = 'bi_curva_abc_pareto';
                cab = ['SKU', 'Produto', 'Categoria', 'Classe ABC', 'Preço (R$)', 'Estoque', 'Qtd Vendida', 'Receita Total (R$)', 'Share (%)', 'Acumulado (%)', 'Cobertura (dias)'];
                linhas = (c.produtosEstoque?.paretoAbc || []).map((p) => [p.sku, p.nome, p.categoria, p.classeAbc, p.preco, p.estoque, p.qtdVendida, p.receita, p.participacaoPct, p.acumuladoPct, p.coberturaDias ?? '']);
                break;
            case 'ruptura':
                nome = 'bi_alerta_ruptura_reposicao';
                cab = ['SKU', 'Produto', 'Categoria', 'Classe ABC', 'Estoque Atual', 'Venda Diária', 'Cobertura (dias)', 'Sugestão Compra (un)', 'Custo Estimado Reposição (R$)'];
                linhas = (c.produtosEstoque?.rupturaIminente || []).map((r) => [r.sku, r.nome, r.categoria, r.classeAbc, r.estoque, r.vendaDiaria, r.coberturaDias, r.sugestaoReposicao, r.custoReposicao]);
                break;
            case 'estoqueParado':
                nome = 'bi_estoque_parado_capital';
                cab = ['SKU', 'Produto', 'Categoria', 'Estoque', 'Custo Unit. (R$)', 'Capital Imobilizado (R$)', 'Dias Sem Venda', 'Última Venda'];
                linhas = (c.produtosEstoque?.estoqueParado?.itens || []).map((i) => [i.sku, i.nome, i.categoria, i.estoque, i.custoUnitario, i.capitalImobilizado, i.diasSemVenda, i.ultimaVenda || 'Nunca']);
                break;
            case 'marketBasket':
                nome = 'bi_market_basket_combos';
                cab = ['Produto A', 'Produto B', 'Vezes Comprados Juntos', 'Suporte (%)', 'Confiança A->B (%)', 'Lift', 'Preço Combo Sugerido (R$)'];
                linhas = (c.produtosEstoque?.marketBasket || []).map((m) => [m.produtoA, m.produtoB, m.vezesJuntos, m.suportePct, m.confiancaAParaBPct, m.lift, m.precoComboSugerido]);
                break;
            case 'rfmSegmentos':
                nome = 'bi_resumo_segmentos_rfm';
                cab = ['Segmento', 'Qtd Clientes', 'Share (%)', 'LTV Médio (R$)', 'Receita Acumulada (R$)', 'Frequência Média', 'Recência Média (dias)'];
                linhas = (c.clientes?.segmentosRfm || []).map((s) => [s.segmento, s.qtdClientes, s.shareClientesPct, s.ltvMedio, s.receitaAcumulada, s.frequenciaMedia, s.recenciaMediaDias]);
                break;
            case 'clientesRfmLista': {
                const seg = estadoBi.segmentoRfm;
                const fonte = seg === 'INATIVOS_90D'
                    ? (c.clientes?.inativos90d || [])
                    : (c.clientes?.clientesRfm || []).filter((x) => !seg || seg === 'todos' || x.segmento === seg);
                nome = `bi_clientes_rfm_${slugSimples(seg || 'todos')}`;
                cab = ['ID', 'Nome', 'Email', 'Cidade', 'Segmento', 'Recência (dias)', 'Frequência', 'LTV (R$)', 'Última Compra'];
                linhas = fonte.map((x) => [x.id, x.nome, x.email, x.cidade, x.segmento, x.recenciaDias, x.frequencia, x.ltv, x.ultimaCompra || '']);
                break;
            }
            case 'coorteMensal':
                nome = 'bi_coorte_retencao_mensal';
                cab = ['Safra (Coorte)', 'Tamanho Safra', 'Mês Relativo (M+N)', 'Clientes Ativos', 'Retenção (%)'];
                linhas = (c.clientes?.coorteMensal || []).map((cm) => [cm.coorte, cm.tamanhoCoorte, cm.indiceMes, cm.clientesAtivos, cm.retencaoPct]);
                break;
            case 'suporteTemas':
                nome = 'bi_suporte_temas_pgvector';
                cab = ['Tema', 'Quantidade', 'Urgentes/Altos', 'Participação (%)', 'Similaridade Média pgvector', 'Exemplo de Chamado'];
                linhas = (c.suporte?.temasSemanticos || []).map((t) => [t.tema, t.quantidade, t.urgentes, t.participacaoPct, t.similaridadeMediaVector, t.exemploTitulo]);
                break;
            case 'suporteDefeitos':
                nome = 'bi_suporte_taxa_defeito_produtos';
                cab = ['SKU', 'Produto', 'Categoria', 'Unidades Vendidas', 'Total Chamados', 'Taxa Defeito (%)', 'Taxa Cancelamento (%)'];
                linhas = (c.suporte?.taxaDefeitoProdutos || []).map((d) => [d.sku, d.nome, d.categoria, d.unidadesVendidas, d.totalChamados, d.taxaDefeitoPct, d.taxaCancelamentoPct]);
                break;
            default:
                break;
        }

        if (!linhas.length) {
            exibirToastLottie('Sem dados para exportar', 'Carregue a aba ou ajuste o período antes de exportar.', 'erro');
            return;
        }
        baixarCsvGenerico(nome, cab, linhas);
    }

    function baixarCsvGenerico(nomeBase, cabecalho, linhas) {
        const escaparCelula = (v) => {
            const s = String(v ?? '').replace(/"/g, '""');
            return /[;"\n\r]/.test(s) ? `"${s}"` : s;
        };
        const conteudo = '\uFEFF' + [cabecalho.map(escaparCelula).join(';')]
            .concat(linhas.map((l) => l.map(escaparCelula).join(';')))
            .join('\r\n');

        const blob = new Blob([conteudo], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = `${nomeBase}_${new Date().toISOString().slice(0, 10)}.csv`;
        document.body.appendChild(link);
        link.click();
        link.remove();
        URL.revokeObjectURL(url);

        exibirToastLottie('CSV exportado com sucesso', `Arquivo ${link.download} salvo (${linhas.length} linhas).`, 'sucesso');
    }

    window.baixarCsvGenerico = baixarCsvGenerico;

    function exportarRelatorioPdf(tituloRelatorio) {
        exibirToastLottie('Preparando PDF', `Abrindo visualização de impressão para "${tituloRelatorio}".`, 'sucesso');
        const tituloOriginal = document.title;
        document.title = `${tituloRelatorio} — Smart-Base`;
        setTimeout(() => {
            window.print();
            document.title = tituloOriginal;
        }, 320);
    }

    // =========================================================================
    // LOTTIE LOCAL COM LAZY LOADING (loading.json, empty.json, success.json, error.json)
    // =========================================================================
    async function obterJsonLottieLocal(tipo) {
        if (estadoBi.lottieCache[tipo]) return estadoBi.lottieCache[tipo];
        const mapa = {
            loading: 'assets/lottie/loading.json',
            vazio: 'assets/lottie/empty.json',
            sucesso: 'assets/lottie/success.json',
            erro: 'assets/lottie/error.json',
        };
        const resp = await fetch(mapa[tipo] || mapa.sucesso);
        const dados = await resp.json();
        estadoBi.lottieCache[tipo] = dados;
        return dados;
    }

    async function montarLottieNoElemento(container, tipo, loop = false) {
        if (!container || !window.lottie) return;
        container.innerHTML = '';
        try {
            const animationData = await obterJsonLottieLocal(tipo);
            window.lottie.loadAnimation({
                container,
                renderer: 'svg',
                loop: REDUCE_MOTION ? false : loop,
                autoplay: !REDUCE_MOTION,
                animationData: JSON.parse(JSON.stringify(animationData)),
            });
        } catch (_) {
            container.innerHTML = tipo === 'erro'
                ? '<i class="fa-solid fa-circle-xmark" style="color:var(--adm-coral); font-size:22px;"></i>'
                : '<i class="fa-solid fa-circle-check" style="color:var(--adm-success); font-size:22px;"></i>';
        }
    }

    function renderizarEstadoVazioLottie(container, mensagemTexto) {
        if (!container) return;
        container.innerHTML = `
            <div class="bi-empty-state">
                <div class="bi-lottie-slot"></div>
                <strong style="color:var(--adm-navy); font-size:13.5px;">Sem dados no período</strong>
                <span style="font-size:12.5px;">${escapeHtml(mensagemTexto)}</span>
            </div>
        `;
        const slot = container.querySelector('.bi-lottie-slot');
        montarLottieNoElemento(slot, 'vazio', false);
    }

    function exibirToastLottie(titulo, texto, tipo = 'sucesso') {
        const toast = document.getElementById('adm-toast');
        const slot = document.getElementById('adm-toast-lottie');
        if (!toast) return;

        document.getElementById('adm-toast-titulo').textContent = titulo;
        document.getElementById('adm-toast-texto').textContent = texto;
        toast.classList.remove('oculto');
        montarLottieNoElemento(slot, tipo === 'erro' ? 'erro' : 'sucesso', false);

        if (estadoBi.toastTimer) clearTimeout(estadoBi.toastTimer);
        estadoBi.toastTimer = setTimeout(() => {
            toast.classList.add('oculto');
        }, 4200);
    }

    window.exibirToastLottie = exibirToastLottie;

    // =========================================================================
    // UTILITÁRIOS DE GRÁFICOS E FORMATAÇÃO
    // =========================================================================
    function criarOuAtualizarChart(canvasId, config) {
        const canvas = document.getElementById(canvasId);
        if (!canvas || !window.Chart) return;
        if (estadoBi.charts[canvasId]) {
            estadoBi.charts[canvasId].destroy();
        }
        estadoBi.charts[canvasId] = new Chart(canvas.getContext('2d'), config);
    }

    function opcoesPadraoMoeda() {
        const c = getThemeColors();
        return {
            responsive: true,
            maintainAspectRatio: false,
            interaction: { mode: 'index', intersect: false },
            scales: {
                x: { grid: { display: false }, ticks: { maxTicksLimit: 12 } },
                y: {
                    grid: { color: c.grid },
                    ticks: { callback: (v) => 'R$ ' + fmtAbrev(v) },
                },
            },
        };
    }

    function corHeatmapNavyCoral(intensidade) {
        const t = Math.max(0, Math.min(1, Number(intensidade || 0)));
        if (t <= 0.02) return '#F4EDE0';
        if (t < 0.35) return '#D9DFEB';
        if (t < 0.65) return '#6B7FA6';
        if (t < 0.88) return '#1D2F57';
        return '#FF5C4D';
    }

    function badgeSegmentoRfm(segmento) {
        const mapa = {
            'Campeões': 'campeoes',
            Leais: 'leais',
            'Em risco': 'em-risco',
            Hibernando: 'hibernando',
            Novos: 'novos',
        };
        return `<span class="adm-badge ${mapa[segmento] || 'neutro'}">${escapeHtml(segmento)}</span>`;
    }

    function formatarKpi(valor, formato) {
        const n = Number(valor || 0);
        if (formato === 'moeda') return 'R$ ' + fmtMoeda(n);
        if (formato === 'pct') return fmtPct(n);
        if (formato === 'decimal') return n.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
        return Math.round(n).toLocaleString('pt-BR');
    }

    function fmtMoeda(v) {
        return Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    }

    function fmtPct(v) {
        return Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + '%';
    }

    function fmtAbrev(v) {
        const n = Number(v || 0);
        if (Math.abs(n) >= 1_000_000) return (n / 1_000_000).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + 'M';
        if (Math.abs(n) >= 1_000) return (n / 1_000).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + 'k';
        return n.toLocaleString('pt-BR', { maximumFractionDigits: 0 });
    }

    function formatarDataBr(iso) {
        if (!iso || typeof iso !== 'string') return '';
        const p = iso.slice(0, 10).split('-');
        return p.length === 3 ? `${p[2]}/${p[1]}/${p[0]}` : iso;
    }

    function formatarRotuloCurto(iso) {
        if (!iso) return '';
        const s = String(iso);
        if (s.length === 10) return `${s.slice(8, 10)}/${s.slice(5, 7)}`;
        return s;
    }

    function truncar(str, max) {
        const s = String(str || '');
        return s.length > max ? s.slice(0, max - 1) + '…' : s;
    }

    function slugSimples(s) {
        return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_');
    }

    function escapeHtml(str) {
        return String(str ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    }
})();
