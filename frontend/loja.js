const API_BASE = 'http://localhost:7000/api';
const TAMANHO_PAGINA = 24;

let produtos = [];
let carrinho = [];
let termoBusca = '';
let categoriaAtiva = 'todos';
let colecaoAtiva = 'ofertas';
let limiteExibido = TAMANHO_PAGINA;
let usuarioLogado = null;
let produtoSelecionado = null;
let etapaCheckout = 1;
let toastTimer = null;

document.addEventListener('DOMContentLoaded', () => {
    if (!verificarLoginLoja()) {
        return;
    }

    configurarEventos();
    if (window.LojaMotion) {
        window.LojaMotion.initStoreAnimations();
    }
    carregarProdutos();
});

function configurarEventos() {
    document.getElementById('btn-admin').addEventListener('click', acessarAdmin);
    document.getElementById('btn-perfil').addEventListener('click', abrirModalPerfil);
    document.getElementById('btn-fechar-perfil').addEventListener('click', fecharModalPerfil);
    document.getElementById('btn-sair').addEventListener('click', sairDaConta);
    document.getElementById('btn-perfil-admin').addEventListener('click', acessarAdmin);

    document.getElementById('btn-abrir-carrinho').addEventListener('click', () => abrirDrawerCarrinho(1));
    document.getElementById('btn-fechar-carrinho').addEventListener('click', fecharDrawerCarrinho);
    document.getElementById('drawer-carrinho-backdrop').addEventListener('click', (e) => {
        if (e.target.id === 'drawer-carrinho-backdrop') fecharDrawerCarrinho();
    });

    document.getElementById('btn-ir-entrega').addEventListener('click', () => irParaEtapa(2));
    document.getElementById('btn-voltar-carrinho').addEventListener('click', () => irParaEtapa(1));
    document.getElementById('btn-finalizar').addEventListener('click', finalizarCompra);
    document.getElementById('btn-novo-pedido').addEventListener('click', fecharDrawerCarrinho);

    document.getElementById('btn-fechar-produto').addEventListener('click', fecharModalProduto);
    document.getElementById('modal-produto-backdrop').addEventListener('click', (e) => {
        if (e.target.id === 'modal-produto-backdrop') fecharModalProduto();
    });
    document.getElementById('modal-perfil-backdrop').addEventListener('click', (e) => {
        if (e.target.id === 'modal-perfil-backdrop') fecharModalPerfil();
    });

    document.getElementById('btn-detalhe-adicionar').addEventListener('click', () => {
        if (produtoSelecionado) {
            adicionarAoCarrinho(produtoSelecionado);
            fecharModalProduto();
        }
    });

    document.getElementById('tab-desc').addEventListener('click', () => alternarAbaDetalhe('desc'));
    document.getElementById('tab-specs').addEventListener('click', () => alternarAbaDetalhe('specs'));

    const inputBusca = document.getElementById('busca-produtos');
    const btnLimpar = document.getElementById('btn-limpar-busca');
    inputBusca.addEventListener('input', () => {
        termoBusca = inputBusca.value;
        limiteExibido = TAMANHO_PAGINA;
        btnLimpar.classList.toggle('oculto', !termoBusca.trim());
        renderizarVitrine();
    });
    btnLimpar.addEventListener('click', () => {
        inputBusca.value = '';
        termoBusca = '';
        limiteExibido = TAMANHO_PAGINA;
        btnLimpar.classList.add('oculto');
        renderizarVitrine();
        inputBusca.focus();
    });

    document.querySelectorAll('#categorias-chips .category-chip').forEach((chip) => {
        chip.addEventListener('click', () => {
            categoriaAtiva = chip.dataset.categoria;
            limiteExibido = TAMANHO_PAGINA;
            document.querySelectorAll('#categorias-chips .category-chip').forEach((c) => c.classList.remove('active'));
            chip.classList.add('active');
            renderizarVitrine();
        });
    });

    document.querySelectorAll('.showcase-tabs .tab-pill').forEach((tab) => {
        tab.addEventListener('click', () => {
            colecaoAtiva = tab.dataset.colecao;
            document.querySelectorAll('.showcase-tabs .tab-pill').forEach((t) => {
                t.classList.remove('active');
                t.setAttribute('aria-selected', 'false');
            });
            tab.classList.add('active');
            tab.setAttribute('aria-selected', 'true');
            renderizarDestaques();
        });
    });

    document.getElementById('btn-carregar-mais').addEventListener('click', () => {
        limiteExibido += TAMANHO_PAGINA;
        renderizarVitrine(false);
    });

    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
            fecharDrawerCarrinho();
            fecharModalProduto();
            fecharModalPerfil();
        }
    });
}

function verificarLoginLoja() {
    try {
        const salvo = sessionStorage.getItem('gestaoLojaUsuario');
        if (!salvo) {
            window.location.href = 'login.html';
            return false;
        }
        usuarioLogado = JSON.parse(salvo);
        const nomeEl = document.getElementById('usuario-logado-nome');
        if (nomeEl && usuarioLogado?.nome) {
            nomeEl.textContent = usuarioLogado.nome.split(' ')[0];
        }
        preencherDadosUsuarioCheckout();
        return true;
    } catch (e) {
        window.location.href = 'login.html';
        return false;
    }
}

function preencherDadosUsuarioCheckout() {
    if (!usuarioLogado) return;
    const campoNome = document.getElementById('cliente-nome');
    const campoEmail = document.getElementById('cliente-email');
    const campoCidade = document.getElementById('cliente-cidade');
    if (campoNome && !campoNome.value) campoNome.value = usuarioLogado.nome || '';
    if (campoEmail && !campoEmail.value) campoEmail.value = usuarioLogado.email || '';
    if (campoCidade && !campoCidade.value) campoCidade.value = usuarioLogado.cidade || '';
}

function sairDaConta() {
    sessionStorage.removeItem('gestaoLojaUsuario');
    sessionStorage.removeItem('gestaoLojaAdmin');
    window.location.href = 'login.html';
}

function acessarAdmin() {
    if (sessionStorage.getItem('gestaoLojaAdmin') === 'true') {
        window.location.href = 'admin.html';
        return;
    }
    mostrarMensagem('Acesso restrito ao perfil Admin. Redirecionando para o login...', 'erro');
    setTimeout(() => {
        window.location.href = 'login.html';
    }, 1100);
}

async function carregarProdutos() {
    try {
        const resposta = await fetch(`${API_BASE}/produto`);
        produtos = await lerResposta(resposta);
        document.getElementById('hero-total-produtos').textContent = produtos.length.toLocaleString('pt-BR');
        renderizarDestaques();
        renderizarVitrine();
    } catch (erro) {
        console.error('[Gestão Loja] Falha ao carregar vitrine:', erro);
        mostrarMensagem(erro.message, 'erro');
    }
}

function inferirCategoria(nome) {
    const t = normalizarBusca(nome);
    if (t.includes('smartphone') || t.includes('iphone') || t.includes('celular')) return 'smartphones';
    if (t.includes('notebook') || t.includes('desktop') || t.includes('computador') || t.includes('tablet')) return 'notebooks';
    if (t.includes('tv') || t.includes('monitor') || t.includes('projetor')) return 'tvs';
    if (t.includes('fone') || t.includes('caixa de som') || t.includes('soundbar') || t.includes('microfone') || t.includes('console') || t.includes('controle') || t.includes('headset') || t.includes('gamer')) return 'audio';
    return 'acessorios';
}

function nomeCategoriaLegivel(chave) {
    const mapa = {
        smartphones: 'Smartphones',
        notebooks: 'Notebooks & PCs',
        tvs: 'TVs & Monitores',
        audio: 'Áudio & Games',
        acessorios: 'Acessórios & Casa',
    };
    return mapa[chave] || 'Eletrônicos';
}

function iconeProduto(nome) {
    const t = normalizarBusca(nome);
    if (t.includes('smartphone') || t.includes('iphone') || t.includes('celular')) return 'fa-mobile-screen-button';
    if (t.includes('notebook')) return 'fa-laptop';
    if (t.includes('desktop') || t.includes('computador')) return 'fa-desktop';
    if (t.includes('tablet')) return 'fa-tablet-screen-button';
    if (t.includes('monitor') || t.includes('tv')) return 'fa-tv';
    if (t.includes('fone') || t.includes('headset')) return 'fa-headphones';
    if (t.includes('mouse')) return 'fa-computer-mouse';
    if (t.includes('teclado')) return 'fa-keyboard';
    if (t.includes('camera') || t.includes('drone')) return 'fa-camera';
    if (t.includes('roteador') || t.includes('switch')) return 'fa-wifi';
    return 'fa-microchip';
}

function seloEstoque(produto) {
    if (produto.id % 11 === 0) return { classe: 'low', texto: 'Últimas unidades' };
    return { classe: 'ok', texto: 'Disponível' };
}

function criarCardProduto(produto, ehOferta = false) {
    const cat = inferirCategoria(produto.nome);
    const icone = iconeProduto(produto.nome);
    const selo = seloEstoque(produto);
    const preco = Number(produto.preco || 0);
    const precoAntigo = ehOferta ? preco * 1.18 : null;
    const parcela = preco / 12;

    const card = document.createElement('article');
    card.className = 'produto-card';
    card.innerHTML = `
        <div class="produto-thumb" tabindex="0" role="button" aria-label="Ver detalhes de ${escaparHtml(produto.nome)}">
            <span class="stock-badge ${selo.classe}">${selo.texto}</span>
            ${ehOferta ? '<span class="discount-badge">-15%</span>' : ''}
            <i class="fa-solid ${icone} produto-thumb-icon" aria-hidden="true"></i>
        </div>
        <div class="produto-body">
            <span class="produto-cat-label">${nomeCategoriaLegivel(cat)}</span>
            <button type="button" class="produto-title-btn">${escaparHtml(produto.nome)}</button>
        </div>
        <div class="produto-pricing">
            ${precoAntigo ? `<span class="price-old">R$ ${formatarMoeda(precoAntigo)}</span>` : ''}
            <strong class="price-current">R$ ${formatarMoeda(preco)}</strong>
            <span class="price-installments">12x de R$ ${formatarMoeda(parcela)} sem juros</span>
        </div>
        <div class="produto-actions">
            <button type="button" class="btn-coral btn-card-add">
                <i class="fa-solid fa-cart-plus" aria-hidden="true"></i>
                Adicionar
            </button>
            <button type="button" class="btn-navy-outline btn-card-details" aria-label="Detalhes do produto">
                <i class="fa-solid fa-eye" aria-hidden="true"></i>
            </button>
        </div>
    `;

    card.querySelector('.produto-thumb').addEventListener('click', () => abrirModalProduto(produto, ehOferta));
    card.querySelector('.produto-thumb').addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            abrirModalProduto(produto, ehOferta);
        }
    });
    card.querySelector('.produto-title-btn').addEventListener('click', () => abrirModalProduto(produto, ehOferta));
    card.querySelector('.btn-card-details').addEventListener('click', () => abrirModalProduto(produto, ehOferta));
    card.querySelector('.btn-card-add').addEventListener('click', () => adicionarAoCarrinho(produto));

    return card;
}

function renderizarDestaques() {
    const grid = document.getElementById('grid-destaques');
    grid.innerHTML = '';
    if (!produtos.length) return;

    let lista = [];
    if (colecaoAtiva === 'ofertas') {
        lista = produtos.filter((_, idx) => idx % 5 === 0).slice(0, 4);
    } else if (colecaoAtiva === 'lancamentos') {
        lista = [...produtos].slice(-4).reverse();
    } else {
        lista = produtos.slice(0, 4);
    }

    lista.forEach((p) => grid.appendChild(criarCardProduto(p, colecaoAtiva === 'ofertas')));
    if (window.LojaMotion) {
        window.LojaMotion.animateProductCards(grid);
    }
}

function renderizarVitrine(animar = true) {
    const grid = document.getElementById('lista-produtos');
    const totalEl = document.getElementById('total-produtos');
    const wrapMais = document.getElementById('wrap-carregar-mais');
    const termo = normalizarBusca(termoBusca);

    const filtrados = produtos.filter((p) => {
        const bateNome = !termo || normalizarBusca(p.nome).includes(termo);
        const bateCat = categoriaAtiva === 'todos' || inferirCategoria(p.nome) === categoriaAtiva;
        return bateNome && bateCat;
    });

    totalEl.textContent = `${filtrados.length.toLocaleString('pt-BR')} ${filtrados.length === 1 ? 'produto' : 'produtos'}`;
    grid.innerHTML = '';

    if (!filtrados.length) {
        wrapMais.classList.add('oculto');
        grid.innerHTML = `
            <div class="empty-state">
                <i class="fa-solid fa-magnifying-glass" style="font-size:32px; color: var(--text-secondary);"></i>
                <h3>Nenhum produto encontrado</h3>
                <p>Tente buscar por outro termo ou limpe o filtro de categoria.</p>
            </div>
        `;
        return;
    }

    const visiveis = filtrados.slice(0, limiteExibido);
    visiveis.forEach((p) => grid.appendChild(criarCardProduto(p, false)));

    wrapMais.classList.toggle('oculto', visiveis.length >= filtrados.length);
    if (animar && window.LojaMotion) {
        window.LojaMotion.animateProductCards(grid);
    }
}

/* =========================================================
   CARRINHO & CHECKOUT
   ========================================================= */
function adicionarAoCarrinho(produto) {
    const item = carrinho.find((reg) => Number(reg.produto.id) === Number(produto.id));
    if (item) {
        item.quantidade += 1;
    } else {
        carrinho.push({ produto, quantidade: 1 });
    }
    atualizarBadgeCarrinho();
    exibirToastCarrinho(produto.nome);
    if (!document.getElementById('drawer-carrinho-backdrop').classList.contains('oculto')) {
        renderizarItensCarrinho();
    }
}

function atualizarBadgeCarrinho() {
    const totalItens = carrinho.reduce((acc, item) => acc + item.quantidade, 0);
    const badge = document.getElementById('header-cart-count');
    badge.textContent = totalItens;
    if (window.LojaMotion) {
        window.LojaMotion.animateCounter(badge);
    }
}

function exibirToastCarrinho(nomeProduto) {
    const toast = document.getElementById('cart-toast');
    document.getElementById('toast-subtitulo').textContent = nomeProduto;
    toast.classList.remove('oculto');

    if (window.LojaMotion) {
        window.LojaMotion.playLottie(document.getElementById('lottie-cart-add'), 'cart-add');
        window.LojaMotion.animateModalIn(toast);
    }

    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
        toast.classList.add('oculto');
    }, 2600);
}

function abrirDrawerCarrinho(etapaInicial = 1) {
    const backdrop = document.getElementById('drawer-carrinho-backdrop');
    backdrop.classList.remove('oculto');
    backdrop.setAttribute('aria-hidden', 'false');
    irParaEtapa(etapaInicial);
    if (window.LojaMotion) {
        window.LojaMotion.animatePanelSwitch(document.getElementById('drawer-carrinho-panel'));
    }
}

function fecharDrawerCarrinho() {
    const backdrop = document.getElementById('drawer-carrinho-backdrop');
    backdrop.classList.add('oculto');
    backdrop.setAttribute('aria-hidden', 'true');
}

function irParaEtapa(etapa) {
    etapaCheckout = etapa;
    const etapa1El = document.getElementById('etapa-carrinho');
    const etapa2El = document.getElementById('form-checkout');
    const etapa3El = document.getElementById('etapa-status');
    const footerEl = document.getElementById('drawer-footer-acoes');
    const btnIrEntrega = document.getElementById('btn-ir-entrega');
    const acoesEtapa2 = document.getElementById('acoes-etapa-2');
    const resumoBox = document.getElementById('resumo-pedido-box');

    etapa1El.classList.toggle('oculto', etapa !== 1);
    etapa2El.classList.toggle('oculto', etapa !== 2);
    etapa3El.classList.toggle('oculto', etapa !== 3);
    footerEl.classList.toggle('oculto', etapa === 3);

    btnIrEntrega.classList.toggle('oculto', etapa !== 1);
    acoesEtapa2.classList.toggle('oculto', etapa !== 2);
    resumoBox.classList.toggle('oculto', etapa === 3 || !carrinho.length);

    document.getElementById('step-1').className = `step-pill ${etapa === 1 ? 'active' : 'done'}`;
    document.getElementById('step-2').className = `step-pill ${etapa === 2 ? 'active' : etapa > 2 ? 'done' : ''}`;
    document.getElementById('step-3').className = `step-pill ${etapa === 3 ? 'active' : ''}`;

    if (etapa === 1) {
        renderizarItensCarrinho();
    } else if (etapa === 2) {
        if (!carrinho.length) {
            irParaEtapa(1);
            return;
        }
        preencherDadosUsuarioCheckout();
    }
}

function renderizarItensCarrinho() {
    const lista = document.getElementById('itens-carrinho');
    const resumoBox = document.getElementById('resumo-pedido-box');
    const btnIrEntrega = document.getElementById('btn-ir-entrega');
    lista.innerHTML = '';

    if (!carrinho.length) {
        resumoBox.classList.add('oculto');
        btnIrEntrega.disabled = true;
        lista.innerHTML = `
            <div class="empty-state">
                <div id="lottie-empty-cart" class="lottie-box-md"></div>
                <h3>Seu carrinho está vazio</h3>
                <p>Adicione produtos da vitrine para continuar.</p>
            </div>
        `;
        if (window.LojaMotion) {
            window.LojaMotion.playLottie(document.getElementById('lottie-empty-cart'), 'empty-cart', { loop: true });
        }
        return;
    }

    resumoBox.classList.remove('oculto');
    btnIrEntrega.disabled = false;

    carrinho.forEach((item, indice) => {
        const row = document.createElement('div');
        row.className = 'cart-item-row';
        row.innerHTML = `
            <div class="cart-item-info">
                <strong>${escaparHtml(item.produto.nome)}</strong>
                <span>R$ ${formatarMoeda(item.produto.preco)} cada</span>
                <span>Subtotal: <strong>R$ ${formatarMoeda(subtotal(item))}</strong></span>
            </div>
            <div class="cart-item-controls">
                <input type="number" min="1" value="${item.quantidade}" data-indice="${indice}" aria-label="Quantidade">
                <button type="button" class="close-btn" data-remover="${indice}" aria-label="Remover item">
                    <i class="fa-solid fa-trash"></i>
                </button>
            </div>
        `;
        lista.appendChild(row);
    });

    lista.querySelectorAll('input[type="number"]').forEach((input) => {
        input.addEventListener('change', () => {
            const idx = Number(input.dataset.indice);
            carrinho[idx].quantidade = Math.max(1, Number(input.value) || 1);
            atualizarBadgeCarrinho();
            renderizarItensCarrinho();
        });
    });

    lista.querySelectorAll('[data-remover]').forEach((btn) => {
        btn.addEventListener('click', () => {
            carrinho.splice(Number(btn.dataset.remover), 1);
            atualizarBadgeCarrinho();
            renderizarItensCarrinho();
        });
    });

    const totalStr = `R$ ${formatarMoeda(totalCarrinho())}`;
    document.getElementById('resumo-subtotal').textContent = totalStr;
    document.getElementById('total-carrinho').textContent = totalStr;
}

async function finalizarCompra() {
    const campoNome = document.getElementById('cliente-nome');
    const campoEmail = document.getElementById('cliente-email');
    const campoCidade = document.getElementById('cliente-cidade');

    const nome = campoNome.value.trim();
    const email = campoEmail.value.trim().toLowerCase();
    const cidade = campoCidade.value.trim();

    if (!nome || !email || !cidade) {
        [campoNome, campoEmail, campoCidade].forEach((c) => {
            if (!c.value.trim()) {
                c.classList.add('is-invalid');
                if (window.LojaMotion) window.LojaMotion.shakeField(c);
            } else {
                c.classList.remove('is-invalid');
            }
        });
        mostrarMensagem('Informe nome, e-mail e cidade para finalizar.', 'erro');
        return;
    }

    irParaEtapa(3);
    const lottieBox = document.getElementById('lottie-checkout-status');
    const titulo = document.getElementById('checkout-status-titulo');
    const desc = document.getElementById('checkout-status-desc');
    const btnNovo = document.getElementById('btn-novo-pedido');

    titulo.textContent = 'Processando pedido...';
    desc.textContent = 'Validando itens e registrando sua compra no sistema.';
    btnNovo.classList.add('oculto');
    if (window.LojaMotion) {
        window.LojaMotion.playLottie(lottieBox, 'loading', { loop: true });
    }

    try {
        const pedido = await enviarCheckout(nome, email, cidade);
        carrinho = [];
        atualizarBadgeCarrinho();
        document.getElementById('step-3').className = 'step-pill done';

        titulo.textContent = `Pedido #${pedido.idPedido} confirmado!`;
        desc.textContent = `Total pago: R$ ${formatarMoeda(pedido.total)}. Obrigado por comprar conosco!`;
        btnNovo.classList.remove('oculto');
        if (window.LojaMotion) {
            window.LojaMotion.playLottie(lottieBox, 'success');
        }
    } catch (erro) {
        titulo.textContent = 'Não foi possível concluir o pedido';
        desc.textContent = erro.message;
        btnNovo.textContent = 'Voltar e tentar novamente';
        btnNovo.classList.remove('oculto');
        if (window.LojaMotion) {
            window.LojaMotion.playLottie(lottieBox, 'error');
        }
    }
}

async function enviarCheckout(nome, email, cidade) {
    const payload = {
        cliente: { nome, email, cidade },
        itens: carrinho.map((item) => ({
            idProduto: item.produto.id,
            quantidade: item.quantidade,
        })),
    };
    const resposta = await fetch(`${API_BASE}/checkout`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
    });
    return lerResposta(resposta);
}

/* =========================================================
   DETALHE DO PRODUTO E PERFIL
   ========================================================= */
function abrirModalProduto(produto, ehOferta = false) {
    produtoSelecionado = produto;
    const cat = nomeCategoriaLegivel(inferirCategoria(produto.nome));
    const icone = iconeProduto(produto.nome);
    const selo = seloEstoque(produto);
    const preco = Number(produto.preco || 0);

    document.getElementById('detalhe-categoria').textContent = cat;
    document.getElementById('detalhe-nome').textContent = produto.nome;
    document.getElementById('detalhe-icone-principal').className = `fa-solid ${icone}`;

    const seloEl = document.getElementById('detalhe-estoque-selo');
    seloEl.className = `stock-badge ${selo.classe}`;
    seloEl.textContent = selo.texto;

    const precoAntigoEl = document.getElementById('detalhe-preco-antigo');
    if (ehOferta) {
        precoAntigoEl.textContent = `R$ ${formatarMoeda(preco * 1.18)}`;
        precoAntigoEl.classList.remove('oculto');
    } else {
        precoAntigoEl.classList.add('oculto');
    }

    document.getElementById('detalhe-preco').textContent = `R$ ${formatarMoeda(preco)}`;
    document.getElementById('detalhe-parcelas').textContent = `Em até 12x de R$ ${formatarMoeda(preco / 12)} sem juros`;
    document.getElementById('detalhe-descricao-longa').textContent =
        `${produto.nome} faz parte da nossa linha selecionada de ${cat}. Produto original com certificação, nota fiscal eletrônica e suporte técnico dedicado.`;

    document.getElementById('detalhe-specs-lista').innerHTML = `
        <li><span>Código do produto</span><strong>#${produto.id}</strong></li>
        <li><span>Categoria</span><strong>${cat}</strong></li>
        <li><span>Garantia oficial</span><strong>12 meses</strong></li>
        <li><span>Disponibilidade</span><strong>${selo.texto}</strong></li>
    `;

    const miniaturas = document.querySelectorAll('#detalhe-miniaturas .gallery-thumb');
    const iconesGaleria = [icone, 'fa-cube', 'fa-box-open'];
    miniaturas.forEach((btn, idx) => {
        btn.classList.toggle('active', idx === 0);
        btn.querySelector('i').className = `fa-solid ${iconesGaleria[idx]}`;
        btn.onclick = () => {
            miniaturas.forEach((b) => b.classList.remove('active'));
            btn.classList.add('active');
            document.getElementById('detalhe-icone-principal').className = `fa-solid ${iconesGaleria[idx]}`;
        };
    });

    alternarAbaDetalhe('desc');
    const backdrop = document.getElementById('modal-produto-backdrop');
    backdrop.classList.remove('oculto');
    backdrop.setAttribute('aria-hidden', 'false');
    if (window.LojaMotion) {
        window.LojaMotion.animateModalIn(document.getElementById('modal-produto-panel'));
    }
}

function fecharModalProduto() {
    const backdrop = document.getElementById('modal-produto-backdrop');
    backdrop.classList.add('oculto');
    backdrop.setAttribute('aria-hidden', 'true');
}

function alternarAbaDetalhe(aba) {
    const ehDesc = aba === 'desc';
    document.getElementById('tab-desc').classList.toggle('active', ehDesc);
    document.getElementById('tab-specs').classList.toggle('active', !ehDesc);
    document.getElementById('conteudo-tab-desc').classList.toggle('oculto', !ehDesc);
    document.getElementById('conteudo-tab-specs').classList.toggle('oculto', ehDesc);
}

function abrirModalPerfil() {
    if (usuarioLogado) {
        document.getElementById('perfil-nome').textContent = usuarioLogado.nome || '—';
        document.getElementById('perfil-email').textContent = usuarioLogado.email || '—';
        document.getElementById('perfil-cidade').textContent = usuarioLogado.cidade || '—';
        document.getElementById('perfil-papel').textContent = usuarioLogado.papel || 'CLIENTE';
        const isAdmin = sessionStorage.getItem('gestaoLojaAdmin') === 'true';
        document.getElementById('btn-perfil-admin').classList.toggle('oculto', !isAdmin);
    }
    const backdrop = document.getElementById('modal-perfil-backdrop');
    backdrop.classList.remove('oculto');
    backdrop.setAttribute('aria-hidden', 'false');
    if (window.LojaMotion) {
        window.LojaMotion.animateModalIn(document.getElementById('modal-perfil-panel'));
    }
}

function fecharModalPerfil() {
    const backdrop = document.getElementById('modal-perfil-backdrop');
    backdrop.classList.add('oculto');
    backdrop.setAttribute('aria-hidden', 'true');
}

/* =========================================================
   UTILITÁRIOS
   ========================================================= */
async function lerResposta(resposta) {
    const texto = await resposta.text();
    const dados = texto ? JSON.parse(texto) : {};
    if (!resposta.ok) {
        throw new Error(dados.mensagem || `Erro HTTP ${resposta.status}.`);
    }
    return dados;
}

function normalizarBusca(valor) {
    return String(valor || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .trim();
}

function subtotal(item) {
    return Number(item.produto.preco || 0) * Number(item.quantidade || 0);
}

function totalCarrinho() {
    return carrinho.reduce((total, item) => total + subtotal(item), 0);
}

function formatarMoeda(valor) {
    return Number(valor || 0).toFixed(2);
}

function escaparHtml(texto) {
    return String(texto || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

function mostrarMensagem(texto, tipo) {
    const box = document.getElementById('mensagem-loja');
    const txt = document.getElementById('mensagem-loja-texto');
    const lottieBox = document.getElementById('lottie-loja-status');
    box.className = `store-alert ${tipo}`;
    txt.textContent = texto;
    if (lottieBox && window.LojaMotion) {
        lottieBox.classList.remove('oculto');
        window.LojaMotion.playLottie(lottieBox, tipo === 'erro' ? 'error' : 'success');
    }
    setTimeout(() => box.classList.add('oculto'), 4500);
}
