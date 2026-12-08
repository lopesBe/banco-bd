const API_BASE = 'http://localhost:7000/api';
const ITENS_POR_PAGINA = 20;

const tabelas = {
    cliente: {
        titulo: 'Cadastro de Clientes',
        rota: 'cliente',
        ancora: 'crud-anchor-cliente',
        busca: ['nome', 'email', 'cidade'],
        campos: [
            { nome: 'id', rotulo: 'ID', readonly: true },
            { nome: 'nome', rotulo: 'Nome Completo', obrigatorio: true },
            { nome: 'email', rotulo: 'E-mail', tipo: 'email', obrigatorio: true },
            { nome: 'cidade', rotulo: 'Cidade', obrigatorio: true },
            { nome: 'dataCadastro', rotulo: 'Data Cadastro (yyyy-MM-dd)', readonly: true },
        ],
    },
    produto: {
        titulo: 'Catálogo de Produtos',
        rota: 'produto',
        ancora: 'crud-anchor-produto',
        busca: ['sku', 'nome', 'categoriaNome', 'preco'],
        campos: [
            { nome: 'id', rotulo: 'ID', readonly: true },
            { nome: 'sku', rotulo: 'SKU', readonly: true },
            { nome: 'nome', rotulo: 'Nome do Produto', obrigatorio: true },
            { nome: 'preco', rotulo: 'Preço de Venda (R$)', obrigatorio: true, numerico: true },
            { nome: 'custoUnitario', rotulo: 'Custo Unitário (R$)', numerico: true },
            { nome: 'estoque', rotulo: 'Estoque Atual', numerico: true },
            { nome: 'estoqueMinimo', rotulo: 'Estoque Mínimo', numerico: true },
            { nome: 'idCategoria', rotulo: 'Subcategoria', tipo: 'select', fonte: 'categorias' },
            { nome: 'idFornecedor', rotulo: 'Fornecedor', tipo: 'select', fonte: 'fornecedores' },
        ],
        render: {
            preco: (r) => `R$ ${formatarMoeda(r.preco)}`,
            custoUnitario: (r) => r.custoUnitario != null ? `R$ ${formatarMoeda(r.custoUnitario)}` : '-',
            idCategoria: (r) => r.categoriaNome || nomePorId(dadosApoio.categorias, r.idCategoria),
            idFornecedor: (r) => nomePorId(dadosApoio.fornecedores, r.idFornecedor),
        },
    },
    fornecedor: {
        titulo: 'Fornecedores Homologados',
        rota: 'fornecedor',
        ancora: 'crud-anchor-fornecedor',
        busca: ['nome', 'cnpj', 'cidade'],
        campos: [
            { nome: 'id', rotulo: 'ID', readonly: true },
            { nome: 'nome', rotulo: 'Razão / Fantasia', obrigatorio: true },
            { nome: 'cnpj', rotulo: 'CNPJ', obrigatorio: true },
            { nome: 'cidade', rotulo: 'Cidade', obrigatorio: true },
        ],
    },
    custo_produto: {
        titulo: 'Histórico de Custos de Aquisição',
        rota: 'custo_produto',
        ancora: 'crud-anchor-custo_produto',
        busca: ['idProduto', 'custo', 'dataAtualizacao'],
        campos: [
            { nome: 'id', rotulo: 'ID', readonly: true },
            { nome: 'idProduto', rotulo: 'Produto', tipo: 'select', fonte: 'produtos', obrigatorio: true },
            { nome: 'custo', rotulo: 'Custo (R$)', obrigatorio: true, numerico: true },
            { nome: 'dataAtualizacao', rotulo: 'Data Atualização (yyyy-MM-dd)', obrigatorio: true },
        ],
        render: {
            idProduto: (r) => nomePorId(dadosApoio.produtos, r.idProduto),
            custo: (r) => `R$ ${formatarMoeda(r.custo)}`,
        },
    },
    pedido: {
        titulo: 'Gestão de Pedidos',
        rota: 'pedido',
        ancora: 'crud-anchor-pedido',
        fluxoPedido: true,
        filtroColuna: {
            campo: 'status',
            rotulo: 'Todos os Status',
            opcoes: ['PENDENTE', 'PAGO', 'ENVIADO', 'ENTREGUE', 'EM_ATRASO', 'CANCELADO', 'DEVOLVIDO'],
        },
        busca: ['id', 'idCliente', 'data', 'status', 'total'],
        campos: [
            { nome: 'id', rotulo: 'ID', readonly: true },
            { nome: 'idCliente', rotulo: 'Cliente', tipo: 'select', fonte: 'clientes', obrigatorio: true },
            { nome: 'data', rotulo: 'Data (yyyy-MM-dd)', obrigatorio: true },
            {
                nome: 'status',
                rotulo: 'Status do Pedido',
                tipo: 'select_fixo',
                opcoes: ['PENDENTE', 'PAGO', 'ENVIADO', 'ENTREGUE', 'EM_ATRASO', 'CANCELADO', 'DEVOLVIDO'],
            },
            { nome: 'desconto', rotulo: 'Desconto (R$)', numerico: true },
            { nome: 'total', rotulo: 'Total Bruto (R$)', readonly: true, numerico: true },
        ],
        render: {
            idCliente: (r) => nomePorId(dadosApoio.clientes, r.idCliente),
            total: (r) => `R$ ${formatarMoeda(r.total)}`,
            desconto: (r) => `R$ ${formatarMoeda(r.desconto || 0)}`,
            status: (r) => renderBadgeStatus(r.status || 'PENDENTE'),
        },
    },
};

let tabelaAtual = 'produto';
let registrosAtuais = [];
let registrosFiltrados = [];
let itensTemporariosPedido = [];
let paginaAtual = 1;
let ordenacao = { campo: 'id', asc: false };
let apoioCarregado = false;

const buscasPorTabela = {};
const dadosApoio = {
    clientes: [],
    fornecedores: [],
    produtos: [],
    categorias: [],
    itensPedido: [],
};

let tituloTabela;
let cabecalhoTabela;
let corpoTabela;
let formRegistro;
let mensagem;
let totalRegistros;
let campoBusca;
let filtroExtraCrud;

document.addEventListener('DOMContentLoaded', inicializarCrudAdmin);

function inicializarCrudAdmin() {
    if (!protegerAdmin()) return;

    tituloTabela = document.getElementById('titulo-tabela');
    cabecalhoTabela = document.getElementById('cabecalho-tabela');
    corpoTabela = document.getElementById('corpo-tabela');
    formRegistro = document.getElementById('form-registro');
    mensagem = document.getElementById('mensagem');
    totalRegistros = document.getElementById('total-registros');
    campoBusca = document.getElementById('campo-busca');
    filtroExtraCrud = document.getElementById('filtro-extra-crud');

    document.getElementById('btn-atualizar').addEventListener('click', () => carregarRegistros(true));
    document.getElementById('btn-salvar').addEventListener('click', salvarRegistro);
    document.getElementById('btn-editar').addEventListener('click', editarRegistro);
    document.getElementById('btn-deletar').addEventListener('click', deletarRegistro);
    document.getElementById('btn-limpar').addEventListener('click', limparFormulario);
    document.getElementById('btn-voltar-loja').addEventListener('click', () => { window.location.href = 'index.html'; });
    document.getElementById('btn-sair-admin').addEventListener('click', sairAdmin);
    document.getElementById('btn-limpar-busca').addEventListener('click', limparBusca);
    document.getElementById('btn-exportar-crud').addEventListener('click', exportarTabelaCrudCsv);

    campoBusca.addEventListener('input', () => {
        paginaAtual = 1;
        filtrarRegistros();
    });
    filtroExtraCrud.addEventListener('change', () => {
        paginaAtual = 1;
        filtrarRegistros();
    });

    document.getElementById('btn-pag-ant').addEventListener('click', () => {
        if (paginaAtual > 1) {
            paginaAtual--;
            renderizarTabela();
        }
    });
    document.getElementById('btn-pag-prox').addEventListener('click', () => {
        const totalPaginas = Math.max(1, Math.ceil(registrosFiltrados.length / ITENS_POR_PAGINA));
        if (paginaAtual < totalPaginas) {
            paginaAtual++;
            renderizarTabela();
        }
    });

    // Busca global no header filtra a tabela CRUD ativa quando visível
    const buscaGlobal = document.getElementById('global-admin-search');
    if (buscaGlobal) {
        buscaGlobal.addEventListener('input', () => {
            const ws = document.getElementById('shared-crud-workspace');
            if (ws && !ws.classList.contains('oculto')) {
                campoBusca.value = buscaGlobal.value;
                paginaAtual = 1;
                filtrarRegistros();
            }
            if (typeof window.filtrarFilaChamadosGlobal === 'function') {
                window.filtrarFilaChamadosGlobal(buscaGlobal.value);
            }
        });
    }

    // Preenche informações do usuário logado na topbar
    try {
        const sessao = JSON.parse(sessionStorage.getItem('gestaoLojaUsuario') || '{}');
        if (sessao.nome) document.getElementById('topbar-user-nome').textContent = sessao.nome;
        if (sessao.papel) document.getElementById('topbar-user-papel').textContent = sessao.papel;
    } catch (_) {
        // fallback padrão
    }
}

function protegerAdmin() {
    try {
        const sessao = JSON.parse(sessionStorage.getItem('gestaoLojaUsuario') || 'null');
        const flagAdmin = sessionStorage.getItem('gestaoLojaAdmin') === 'true';
        if (flagAdmin && (!sessao || sessao.papel === 'ADMIN')) {
            return true;
        }
    } catch (_) {
        // ignora erro de parse
    }
    window.location.href = 'login.html';
    return false;
}

function sairAdmin() {
    sessionStorage.removeItem('gestaoLojaUsuario');
    sessionStorage.removeItem('gestaoLojaAdmin');
    window.location.href = 'login.html';
}

// Exposto globalmente para o roteador de abas em admin-bi.js anexar o CRUD na view correspondente
window.ativarCrudNaSecao = async function ativarCrudNaSecao(chave) {
    if (!tabelas[chave]) return;
    const workspace = document.getElementById('shared-crud-workspace');
    const ancora = document.getElementById(tabelas[chave].ancora);
    if (workspace && ancora) {
        ancora.appendChild(workspace);
        workspace.classList.remove('oculto');
    }
    await selecionarTabela(chave);
};

window.ocultarCrudCompartilhado = function ocultarCrudCompartilhado() {
    const workspace = document.getElementById('shared-crud-workspace');
    if (workspace) workspace.classList.add('oculto');
};

async function selecionarTabela(chave) {
    tabelaAtual = chave;
    paginaAtual = 1;
    ordenacao = { campo: 'id', asc: chave !== 'pedido' };
    tituloTabela.textContent = tabelas[chave].titulo;

    limparMensagem();
    campoBusca.value = buscasPorTabela[chave] || '';
    configurarFiltroExtra(chave);

    if (!apoioCarregado) {
        await carregarDadosApoio();
    }
    montarCabecalho();
    montarFormulario();
    atualizarBotoesContexto();
    await carregarRegistros(false);
}

function configurarFiltroExtra(chave) {
    const fc = tabelas[chave].filtroColuna;
    if (!fc) {
        filtroExtraCrud.classList.add('oculto');
        filtroExtraCrud.innerHTML = '';
        return;
    }
    filtroExtraCrud.classList.remove('oculto');
    filtroExtraCrud.innerHTML = `<option value="">${fc.rotulo}</option>` +
        fc.opcoes.map((op) => `<option value="${op}">${op}</option>`).join('');
}

async function carregarDadosApoio() {
    try {
        const [clientes, fornecedores, produtos, categorias] = await Promise.all([
            buscarLista('cliente'),
            buscarLista('fornecedor'),
            buscarLista('produto'),
            buscarLista('categoria'),
        ]);
        dadosApoio.clientes = clientes;
        dadosApoio.fornecedores = fornecedores;
        dadosApoio.produtos = produtos;
        dadosApoio.categorias = categorias;
        apoioCarregado = true;
    } catch (erro) {
        console.error('[Smart-Base] Falha ao carregar dados auxiliares:', erro);
    }
}

async function buscarLista(rota) {
    const resposta = await fetch(`${API_BASE}/${rota}`);
    const dados = await lerResposta(resposta);
    return Array.isArray(dados) ? dados : [];
}

function montarCabecalho() {
    const campos = tabelas[tabelaAtual].campos;
    cabecalhoTabela.innerHTML = '<tr>' + campos.map((campo) => {
        const seta = ordenacao.campo === campo.nome
            ? (ordenacao.asc ? ' <i class="fa-solid fa-caret-up"></i>' : ' <i class="fa-solid fa-caret-down"></i>')
            : '';
        const clsNum = campo.numerico ? ' adm-num' : '';
        return `<th class="ordenable${clsNum}" data-campo="${campo.nome}">${campo.rotulo}${seta}</th>`;
    }).join('') + '</tr>';

    cabecalhoTabela.querySelectorAll('th.ordenable').forEach((th) => {
        th.addEventListener('click', () => {
            const c = th.dataset.campo;
            if (ordenacao.campo === c) {
                ordenacao.asc = !ordenacao.asc;
            } else {
                ordenacao.campo = c;
                ordenacao.asc = true;
            }
            ordenarFiltrados();
            montarCabecalho();
            renderizarTabela();
        });
    });
}

function montarFormulario() {
    formRegistro.innerHTML = '';
    tabelas[tabelaAtual].campos.forEach((campo) => {
        const div = document.createElement('div');
        div.className = 'adm-field';
        if (campo.tipo === 'select') {
            div.innerHTML = htmlSelect(campo);
        } else if (campo.tipo === 'select_fixo') {
            div.innerHTML = htmlSelectFixo(campo);
        } else {
            div.innerHTML = htmlInput(campo);
        }
        formRegistro.appendChild(div);
    });

    if (tabelas[tabelaAtual].fluxoPedido) {
        prepararFormularioPedido();
    }
}

function htmlInput(campo) {
    const reqMark = campo.obrigatorio ? ' <span style="color:var(--adm-coral)">*</span>' : '';
    return `
        <label for="crud-${campo.nome}">${campo.rotulo}${reqMark}</label>
        <input class="adm-input" id="crud-${campo.nome}" name="${campo.nome}" type="${campo.tipo === 'email' ? 'email' : 'text'}" ${campo.readonly ? 'readonly' : ''}>
        <span class="adm-field-error" id="err-${campo.nome}"></span>
    `;
}

function htmlSelectFixo(campo) {
    return `
        <label for="crud-${campo.nome}">${campo.rotulo}</label>
        <select class="adm-select" id="crud-${campo.nome}" name="${campo.nome}">
            ${campo.opcoes.map((op) => `<option value="${op}">${op}</option>`).join('')}
        </select>
        <span class="adm-field-error" id="err-${campo.nome}"></span>
    `;
}

function htmlSelect(campo) {
    const opcoes = (dadosApoio[campo.fonte] || []).slice(0, 600);
    const reqMark = campo.obrigatorio ? ' <span style="color:var(--adm-coral)">*</span>' : '';
    return `
        <label for="crud-${campo.nome}">${campo.rotulo}${reqMark}</label>
        <select class="adm-select" id="crud-${campo.nome}" name="${campo.nome}">
            <option value="">Selecione...</option>
            ${opcoes.map((item) => `<option value="${item.id}">${escapeHtml(item.nome)}</option>`).join('')}
        </select>
        <span class="adm-field-error" id="err-${campo.nome}"></span>
    `;
}

function prepararFormularioPedido() {
    const elData = document.getElementById('crud-data');
    const elTotal = document.getElementById('crud-total');
    if (elData) elData.value = dataHoje();
    if (elTotal) elTotal.value = '0.00';
    itensTemporariosPedido = [];

    const opcoesProd = dadosApoio.produtos.slice(0, 500);
    const bloco = document.createElement('div');
    bloco.style.borderTop = '1px solid var(--adm-border)';
    bloco.style.paddingTop = '12px';
    bloco.style.display = 'grid';
    bloco.style.gap = '10px';
    bloco.innerHTML = `
        <strong style="font-size:13px; color:var(--adm-navy);">Itens do Pedido</strong>
        <div style="display:grid; grid-template-columns:1fr 84px; gap:8px;">
            <select id="pedido-produto" class="adm-select">
                <option value="">Produto...</option>
                ${opcoesProd.map((p) => `<option value="${p.id}">${escapeHtml(p.nome)} - R$ ${formatarMoeda(p.preco)}</option>`).join('')}
            </select>
            <input id="pedido-quantidade" class="adm-input" type="number" min="1" value="1">
        </div>
        <button id="btn-adicionar-item" class="adm-btn adm-btn-outline adm-btn-sm" type="button">
            <i class="fa-solid fa-plus"></i> Adicionar Item
        </button>
        <div class="adm-table-scroll" style="max-height:180px;">
            <table class="adm-table">
                <thead>
                    <tr><th>Produto</th><th class="adm-num">Qtd</th><th class="adm-num">Subtotal</th><th></th></tr>
                </thead>
                <tbody id="pedido-itens-corpo"></tbody>
            </table>
        </div>
    `;
    formRegistro.appendChild(bloco);
    document.getElementById('btn-adicionar-item').addEventListener('click', adicionarItemPedidoTemporario);
    renderizarItensTemporarios();
}

async function carregarRegistros(forcarApoio = false) {
    try {
        if (forcarApoio) await carregarDadosApoio();
        if (tabelaAtual === 'pedido' && dadosApoio.itensPedido.length === 0) {
            dadosApoio.itensPedido = await buscarLista('item_pedido');
        }
        const resposta = await fetch(urlTabela());
        const dados = await lerResposta(resposta);
        registrosAtuais = Array.isArray(dados) ? dados : [];
        aplicarFiltro();
        renderizarTabela();
    } catch (erro) {
        registrosAtuais = [];
        registrosFiltrados = [];
        renderizarTabela();
        mostrarMensagem(erro.message, 'erro');
    }
}

function renderizarTabela() {
    const campos = tabelas[tabelaAtual].campos;
    corpoTabela.innerHTML = '';
    totalRegistros.textContent = `${registrosFiltrados.length} ${registrosFiltrados.length === 1 ? 'registro' : 'registros'}`;

    const totalPaginas = Math.max(1, Math.ceil(registrosFiltrados.length / ITENS_POR_PAGINA));
    if (paginaAtual > totalPaginas) paginaAtual = totalPaginas;

    const inicio = (paginaAtual - 1) * ITENS_POR_PAGINA;
    const fatia = registrosFiltrados.slice(inicio, inicio + ITENS_POR_PAGINA);

    document.getElementById('crud-pag-atual').textContent = `${paginaAtual} / ${totalPaginas}`;
    document.getElementById('crud-paginacao-info').textContent = registrosFiltrados.length
        ? `Exibindo ${inicio + 1}–${Math.min(inicio + ITENS_POR_PAGINA, registrosFiltrados.length)} de ${registrosFiltrados.length}`
        : 'Nenhum registro para exibir';
    document.getElementById('btn-pag-ant').disabled = paginaAtual <= 1;
    document.getElementById('btn-pag-prox').disabled = paginaAtual >= totalPaginas;

    if (!fatia.length) {
        corpoTabela.innerHTML = `<tr><td colspan="${campos.length}" style="text-align:center; padding:24px; color:var(--adm-text-secondary);">Nenhum registro encontrado para os filtros aplicados.</td></tr>`;
        return;
    }

    fatia.forEach((registro) => {
        const linha = document.createElement('tr');
        linha.style.cursor = 'pointer';
        linha.innerHTML = campos.map((campo) => {
            const cls = campo.numerico ? ' class="adm-num"' : '';
            const htmlValor = tabelas[tabelaAtual].render?.[campo.nome]
                ? tabelas[tabelaAtual].render[campo.nome](registro)
                : escapeHtml(String(valor(campoValor(registro, campo.nome))));
            return `<td${cls}>${htmlValor}</td>`;
        }).join('');
        linha.addEventListener('click', () => selecionarRegistro(linha, registro));
        corpoTabela.appendChild(linha);
    });
}

function selecionarRegistro(linha, registro) {
    corpoTabela.querySelectorAll('tr').forEach((tr) => tr.classList.remove('selecionado'));
    linha.classList.add('selecionado');
    limparErrosValidacao();

    tabelas[tabelaAtual].campos.forEach((campo) => {
        const elemento = document.getElementById(`crud-${campo.nome}`);
        if (elemento) {
            elemento.value = valor(campoValor(registro, campo.nome));
        }
    });

    if (tabelas[tabelaAtual].fluxoPedido) {
        carregarItensDoPedidoSelecionado(registro.id);
    }
}

function validarFormularioCrud() {
    limparErrosValidacao();
    let valido = true;
    tabelas[tabelaAtual].campos.forEach((campo) => {
        if (campo.readonly) return;
        const el = document.getElementById(`crud-${campo.nome}`);
        const err = document.getElementById(`err-${campo.nome}`);
        if (!el) return;
        const val = el.value.trim();

        if (campo.obrigatorio && !val) {
            el.classList.add('invalido');
            if (err) err.textContent = 'Campo obrigatório.';
            valido = false;
        } else if (campo.tipo === 'email' && val && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val)) {
            el.classList.add('invalido');
            if (err) err.textContent = 'Informe um e-mail válido.';
            valido = false;
        } else if (campo.numerico && val && Number.isNaN(Number(val.replace(',', '.')))) {
            el.classList.add('invalido');
            if (err) err.textContent = 'Informe um valor numérico válido.';
            valido = false;
        }
    });
    return valido;
}

function limparErrosValidacao() {
    formRegistro.querySelectorAll('.invalido').forEach((el) => el.classList.remove('invalido'));
    formRegistro.querySelectorAll('.adm-field-error').forEach((el) => { el.textContent = ''; });
}

async function salvarRegistro() {
    if (!validarFormularioCrud()) {
        mostrarMensagem('Corrija os campos destacados no formulário.', 'erro');
        return;
    }
    if (tabelas[tabelaAtual].fluxoPedido) {
        await salvarPedidoComItens();
        return;
    }

    try {
        const payload = dadosFormulario(false);
        const resposta = await fetch(urlTabela(), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
        });
        await lerResposta(resposta);
        notificarToast('Registro criado', `${tabelas[tabelaAtual].titulo} atualizado com sucesso.`, 'sucesso');
        limparFormulario();
        await carregarRegistros(true);
    } catch (erro) {
        mostrarMensagem(erro.message, 'erro');
    }
}

async function editarRegistro() {
    const id = document.getElementById('crud-id')?.value;
    if (!id) {
        mostrarMensagem('Clique em um registro da tabela antes de editar.', 'erro');
        return;
    }
    if (!validarFormularioCrud()) return;

    try {
        if (tabelas[tabelaAtual].fluxoPedido) {
            await salvarItensDoPedidoExistente(Number(id));
        }
        const payload = dadosFormulario(true);
        const resposta = await fetch(`${urlTabela()}/${id}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
        });
        await lerResposta(resposta);
        notificarToast('Alterações salvas', `Registro #${id} atualizado no banco.`, 'sucesso');
        await carregarRegistros(true);
    } catch (erro) {
        mostrarMensagem(erro.message, 'erro');
    }
}

async function deletarRegistro() {
    const id = document.getElementById('crud-id')?.value;
    if (!id) {
        mostrarMensagem('Selecione um registro na tabela antes de deletar.', 'erro');
        return;
    }
    if (!confirm(`Confirma a exclusão permanente do registro #${id}?`)) return;

    try {
        const resposta = await fetch(`${urlTabela()}/${id}`, { method: 'DELETE' });
        await lerResposta(resposta);
        notificarToast('Registro removido', `Item #${id} excluído com sucesso.`, 'sucesso');
        limparFormulario();
        await carregarRegistros(true);
    } catch (erro) {
        mostrarMensagem(erro.message, 'erro');
    }
}

async function salvarPedidoComItens() {
    try {
        if (!itensTemporariosPedido.length) {
            throw new Error('Adicione pelo menos um produto ao pedido.');
        }
        const pedido = dadosFormulario(false);
        const respostaPedido = await fetch(`${API_BASE}/pedido`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(pedido),
        });
        const pedidoCriado = await lerResposta(respostaPedido);
        for (const item of itensTemporariosPedido) {
            await criarItemPedido(pedidoCriado.id, item);
        }
        dadosApoio.itensPedido = await buscarLista('item_pedido');
        notificarToast('Pedido registrado', `Pedido #${pedidoCriado.id} salvo com ${itensTemporariosPedido.length} item(ns).`, 'sucesso');
        limparFormulario();
        await carregarRegistros(false);
    } catch (erro) {
        mostrarMensagem(erro.message, 'erro');
    }
}

async function salvarItensDoPedidoExistente(idPedido) {
    if (!itensTemporariosPedido.length) {
        throw new Error('O pedido precisa manter pelo menos um item.');
    }
    const itensAtuais = dadosApoio.itensPedido.filter((item) => Number(item.idPedido) === Number(idPedido));
    for (const item of itensAtuais) {
        await fetch(`${API_BASE}/item_pedido/${item.id}`, { method: 'DELETE' });
    }
    for (const item of itensTemporariosPedido) {
        await criarItemPedido(idPedido, item);
    }
    dadosApoio.itensPedido = await buscarLista('item_pedido');
}

async function criarItemPedido(idPedido, item) {
    const resposta = await fetch(`${API_BASE}/item_pedido`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            idPedido,
            idProduto: item.produto.id,
            quantidade: item.quantidade,
            precoUnitario: item.precoUnitario,
        }),
    });
    await lerResposta(resposta);
}

function adicionarItemPedidoTemporario() {
    const idProduto = Number(document.getElementById('pedido-produto').value);
    const quantidade = Number(document.getElementById('pedido-quantidade').value);
    const produto = dadosApoio.produtos.find((item) => Number(item.id) === idProduto);
    if (!produto || !quantidade || quantidade <= 0) {
        mostrarMensagem('Selecione um produto válido e quantidade maior que zero.', 'erro');
        return;
    }
    itensTemporariosPedido.push({ produto, quantidade, precoUnitario: Number(produto.preco) });
    renderizarItensTemporarios();
}

function renderizarItensTemporarios() {
    const corpo = document.getElementById('pedido-itens-corpo');
    if (!corpo) return;
    corpo.innerHTML = '';
    if (!itensTemporariosPedido.length) {
        corpo.innerHTML = '<tr><td colspan="4" style="text-align:center; color:var(--adm-text-secondary);">Sem itens adicionados.</td></tr>';
    } else {
        itensTemporariosPedido.forEach((item, idx) => {
            const tr = document.createElement('tr');
            tr.innerHTML = `
                <td>${escapeHtml(item.produto.nome)}</td>
                <td class="adm-num">${item.quantidade}</td>
                <td class="adm-num">R$ ${formatarMoeda(item.quantidade * item.precoUnitario)}</td>
                <td><button type="button" class="adm-btn adm-btn-danger adm-btn-sm" data-rm="${idx}"><i class="fa-solid fa-xmark"></i></button></td>
            `;
            corpo.appendChild(tr);
        });
        corpo.querySelectorAll('[data-rm]').forEach((b) => {
            b.addEventListener('click', () => {
                itensTemporariosPedido.splice(Number(b.dataset.rm), 1);
                renderizarItensTemporarios();
            });
        });
    }
    const total = itensTemporariosPedido.reduce((s, it) => s + it.quantidade * it.precoUnitario, 0);
    const elTotal = document.getElementById('crud-total');
    if (elTotal) elTotal.value = total.toFixed(2);
}

function carregarItensDoPedidoSelecionado(idPedido) {
    itensTemporariosPedido = dadosApoio.itensPedido
        .filter((item) => Number(item.idPedido) === Number(idPedido))
        .map((item) => ({
            produto: dadosApoio.produtos.find((p) => Number(p.id) === Number(item.idProduto)) || {
                id: item.idProduto,
                nome: `Produto #${item.idProduto}`,
                preco: item.precoUnitario,
            },
            quantidade: Number(item.quantidade),
            precoUnitario: Number(item.precoUnitario),
        }));
    renderizarItensTemporarios();
}

function filtrarRegistros() {
    buscasPorTabela[tabelaAtual] = campoBusca.value;
    aplicarFiltro();
    renderizarTabela();
}

function aplicarFiltro() {
    const termo = normalizarBusca(campoBusca.value);
    const fc = tabelas[tabelaAtual].filtroColuna;
    const valorExtra = fc ? filtroExtraCrud.value : '';
    const camposBusca = tabelas[tabelaAtual].busca || tabelas[tabelaAtual].campos.map((c) => c.nome);

    registrosFiltrados = registrosAtuais.filter((reg) => {
        if (valorExtra && String(campoValor(reg, fc.campo)).toUpperCase() !== valorExtra.toUpperCase()) {
            return false;
        }
        if (!termo) return true;
        return camposBusca.some((c) => normalizarBusca(campoValor(reg, c)).includes(termo));
    });
    ordenarFiltrados();
}

function ordenarFiltrados() {
    const c = ordenacao.campo;
    const mult = ordenacao.asc ? 1 : -1;
    registrosFiltrados.sort((a, b) => {
        const va = campoValor(a, c);
        const vb = campoValor(b, c);
        const na = Number(va);
        const nb = Number(vb);
        if (!Number.isNaN(na) && !Number.isNaN(nb) && va !== '' && vb !== '') {
            return (na - nb) * mult;
        }
        return String(va ?? '').localeCompare(String(vb ?? ''), 'pt-BR') * mult;
    });
}

function limparBusca() {
    campoBusca.value = '';
    if (filtroExtraCrud) filtroExtraCrud.value = '';
    buscasPorTabela[tabelaAtual] = '';
    paginaAtual = 1;
    aplicarFiltro();
    renderizarTabela();
}

function dadosFormulario(incluirId) {
    const dados = {};
    tabelas[tabelaAtual].campos.forEach((campo) => {
        if (campo.nome === 'id' && !incluirId) return;
        const el = document.getElementById(`crud-${campo.nome}`);
        if (!el) return;
        dados[campo.nome] = normalizarValor(campo.nome, el.value, campo.numerico);
    });
    return dados;
}

function normalizarValor(nome, valorCampo, numerico) {
    const limpo = String(valorCampo ?? '').trim();
    if (limpo === '') return null;
    if (nome === 'id' || nome.startsWith('id') || nome === 'quantidade' || nome === 'estoque' || nome === 'estoqueMinimo') {
        return Number(limpo);
    }
    if (numerico) {
        return Number(limpo.replace(',', '.'));
    }
    return limpo;
}

function exportarTabelaCrudCsv() {
    if (!registrosFiltrados.length) {
        notificarToast('Sem dados', 'Não há registros filtrados para exportar.', 'erro');
        return;
    }
    const campos = tabelas[tabelaAtual].campos;
    const cab = campos.map((c) => c.rotulo);
    const linhas = registrosFiltrados.map((r) => campos.map((c) => campoValor(r, c.nome)));
    if (typeof window.baixarCsvGenerico === 'function') {
        window.baixarCsvGenerico(`cadastro_${tabelaAtual}`, cab, linhas);
    }
}

async function lerResposta(resposta) {
    const texto = await resposta.text();
    let dados = {};
    try {
        dados = texto ? JSON.parse(texto) : {};
    } catch (_) {
        throw new Error('Resposta inválida do servidor.');
    }
    if (!resposta.ok) {
        throw new Error(dados.mensagem || `Erro HTTP ${resposta.status}.`);
    }
    return dados;
}

function campoValor(registro, nomeCampo) {
    if (Object.prototype.hasOwnProperty.call(registro, nomeCampo)) return registro[nomeCampo];
    const snake = nomeCampo.replace(/[A-Z]/g, (l) => `_${l.toLowerCase()}`);
    if (Object.prototype.hasOwnProperty.call(registro, snake)) return registro[snake];
    return '';
}

function limparFormulario() {
    formRegistro.reset();
    limparErrosValidacao();
    corpoTabela.querySelectorAll('tr').forEach((tr) => tr.classList.remove('selecionado'));
    if (tabelas[tabelaAtual].fluxoPedido) {
        const elData = document.getElementById('crud-data');
        if (elData) elData.value = dataHoje();
        itensTemporariosPedido = [];
        renderizarItensTemporarios();
    }
}

function atualizarBotoesContexto() {
    document.getElementById('btn-salvar').innerHTML = tabelas[tabelaAtual].fluxoPedido
        ? '<i class="fa-solid fa-floppy-disk"></i> Salvar Pedido'
        : '<i class="fa-solid fa-floppy-disk"></i> Salvar Novo';
}

function urlTabela() {
    return `${API_BASE}/${tabelas[tabelaAtual].rota}`;
}

function valor(v) {
    return v === null || v === undefined ? '' : v;
}

function normalizarBusca(v) {
    return String(valor(v)).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
}

function nomePorId(lista, id) {
    if (!id) return '-';
    const item = lista.find((r) => Number(r.id) === Number(id));
    return item ? escapeHtml(item.nome) : `#${id}`;
}

function renderBadgeStatus(status) {
    const st = String(status || 'PENDENTE').toUpperCase();
    const cls = st.toLowerCase();
    const rotulos = {
        PAGO: 'Pago',
        PENDENTE: 'Pendente',
        ENVIADO: 'Enviado',
        ENTREGUE: 'Entregue',
        CANCELADO: 'Cancelado',
        DEVOLVIDO: 'Devolvido',
        EM_ATRASO: 'Em atraso',
    };
    return `<span class="adm-badge ${cls}">${rotulos[st] || st}</span>`;
}

function dataHoje() {
    return new Date().toISOString().slice(0, 10);
}

function formatarMoeda(v) {
    return Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function escapeHtml(str) {
    return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

function mostrarMensagem(texto, tipo) {
    if (tipo === 'erro') {
        notificarToast('Atenção', texto, 'erro');
    }
    mensagem.textContent = texto;
    mensagem.className = `adm-badge ${tipo === 'erro' ? 'critico' : 'pago'}`;
    mensagem.style.display = 'inline-flex';
    setTimeout(() => mensagem.classList.add('oculto'), 3800);
}

function limparMensagem() {
    mensagem.textContent = '';
    mensagem.className = 'oculto';
}

function notificarToast(titulo, texto, tipo) {
    if (typeof window.exibirToastLottie === 'function') {
        window.exibirToastLottie(titulo, texto, tipo);
    }
}
