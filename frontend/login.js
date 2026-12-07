const API_BASE = 'http://localhost:7000/api';

const USUARIOS = {
    teste: {
        usuario: 'teste',
        senha: 'teste123',
        nome: 'Usuário Teste',
        email: 'teste@smartbase.com',
        cidade: 'Lages',
        papel: 'CLIENTE',
        destino: 'index.html',
    },
    admin: {
        usuario: 'admin',
        senha: 'admin123',
        nome: 'Administrador',
        email: 'admin@smartbase.com',
        cidade: 'Lages',
        papel: 'ADMIN',
        destino: 'admin.html',
    },
};

document.addEventListener('DOMContentLoaded', () => {
    if (window.LojaMotion) {
        window.LojaMotion.initLoginAnimations();
    }

    const tabLogin = document.getElementById('tab-login');
    const tabCadastro = document.getElementById('tab-cadastro');
    const formLogin = document.getElementById('form-login');
    const formCadastro = document.getElementById('form-cadastro');
    const inputUsuario = document.getElementById('login-usuario');
    const inputSenha = document.getElementById('login-senha');

    tabLogin.addEventListener('click', () => alternarModo('login'));
    tabCadastro.addEventListener('click', () => alternarModo('cadastro'));

    document.querySelectorAll('.toggle-password-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
            const target = document.getElementById(btn.dataset.toggleTarget);
            if (!target) return;
            const mostrar = target.type === 'password';
            target.type = mostrar ? 'text' : 'password';
            const icone = btn.querySelector('i');
            if (icone) {
                icone.className = mostrar ? 'fa-solid fa-eye-slash' : 'fa-solid fa-eye';
            }
        });
    });

    document.getElementById('btn-esqueci-senha').addEventListener('click', () => {
        mostrarMensagem(
            'Para contas de demonstração use "teste / teste123" ou "admin / admin123". Se criou uma conta nova, acesse com seu e-mail cadastrado.',
            'sucesso'
        );
    });

    formLogin.addEventListener('submit', (evento) => {
        evento.preventDefault();
        limparErrosCampos();
        autenticar(inputUsuario.value, inputSenha.value);
    });

    formCadastro.addEventListener('submit', (evento) => {
        evento.preventDefault();
        limparErrosCampos();
        cadastrarUsuario();
    });

    document.querySelectorAll('.conta-card').forEach((card) => {
        card.addEventListener('click', () => {
            alternarModo('login');
            limparErrosCampos();
            inputUsuario.value = card.dataset.usuario;
            inputSenha.value = card.dataset.senha;
            inputUsuario.focus();
        });
    });
});

function alternarModo(modo) {
    const tabLogin = document.getElementById('tab-login');
    const tabCadastro = document.getElementById('tab-cadastro');
    const formLogin = document.getElementById('form-login');
    const formCadastro = document.getElementById('form-cadastro');
    esconderMensagem();
    limparErrosCampos();

    const ehLogin = modo === 'login';
    tabLogin.classList.toggle('active', ehLogin);
    tabLogin.setAttribute('aria-selected', String(ehLogin));
    tabCadastro.classList.toggle('active', !ehLogin);
    tabCadastro.setAttribute('aria-selected', String(!ehLogin));

    formLogin.classList.toggle('oculto', !ehLogin);
    formCadastro.classList.toggle('oculto', ehLogin);

    if (window.LojaMotion) {
        window.LojaMotion.animatePanelSwitch(ehLogin ? formLogin : formCadastro);
    }
}

function marcarErroCampo(inputId, erroId, mensagem) {
    const input = document.getElementById(inputId);
    const erroEl = document.getElementById(erroId);
    if (input) {
        input.classList.add('is-invalid');
        if (window.LojaMotion) {
            window.LojaMotion.shakeField(input.closest('.input-wrap') || input);
        }
    }
    if (erroEl) {
        erroEl.textContent = mensagem;
        erroEl.classList.remove('oculto');
    }
}

function limparErrosCampos() {
    document.querySelectorAll('.field-control.is-invalid').forEach((el) => el.classList.remove('is-invalid'));
    document.querySelectorAll('.field-error-text').forEach((el) => {
        el.textContent = '';
        el.classList.add('oculto');
    });
}

async function autenticar(usuarioDigitado, senhaDigitada) {
    const chave = String(usuarioDigitado || '').trim().toLowerCase();
    const senha = String(senhaDigitada || '').trim();

    if (!chave) {
        marcarErroCampo('login-usuario', 'erro-login-usuario', 'Informe seu usuário ou e-mail.');
        return;
    }
    if (!senha) {
        marcarErroCampo('login-senha', 'erro-login-senha', 'Digite sua senha.');
        return;
    }

    const conta = USUARIOS[chave];
    if (conta && conta.senha === senha) {
        concluirLogin(conta);
        return;
    }

    const contasLocais = JSON.parse(localStorage.getItem('gestaoLojaContasLocais') || '{}');
    const contaLocal = contasLocais[chave];
    if (contaLocal && contaLocal.senha === senha) {
        concluirLogin({ ...contaLocal, destino: 'index.html' });
        return;
    }

    marcarErroCampo('login-usuario', 'erro-login-usuario', 'Verifique o usuário informado.');
    marcarErroCampo('login-senha', 'erro-login-senha', 'Senha incorreta.');
    mostrarMensagem('Usuário ou senha inválidos. Use "teste / teste123" ou "admin / admin123".', 'erro');
}

async function cadastrarUsuario() {
    const nome = document.getElementById('cad-nome').value.trim();
    const email = document.getElementById('cad-email').value.trim().toLowerCase();
    const cidade = document.getElementById('cad-cidade').value.trim();
    const senha = document.getElementById('cad-senha').value.trim();

    let invalido = false;
    if (nome.length < 3) {
        marcarErroCampo('cad-nome', 'erro-cad-nome', 'Informe seu nome completo (mínimo 3 letras).');
        invalido = true;
    }
    if (!email || !email.includes('@')) {
        marcarErroCampo('cad-email', 'erro-cad-email', 'Informe um e-mail válido.');
        invalido = true;
    }
    if (cidade.length < 2) {
        marcarErroCampo('cad-cidade', 'erro-cad-cidade', 'Informe sua cidade.');
        invalido = true;
    }
    if (senha.length < 4) {
        marcarErroCampo('cad-senha', 'erro-cad-senha', 'A senha deve ter pelo menos 4 caracteres.');
        invalido = true;
    }
    if (invalido) return;

    const btn = document.getElementById('btn-cadastrar');
    btn.disabled = true;

    try {
        const hoje = new Date().toISOString().slice(0, 10);
        const resp = await fetch(`${API_BASE}/cliente`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ nome, email, cidade, dataCadastro: hoje }),
        });

        if (!resp.ok) {
            const dados = await resp.json().catch(() => ({}));
            throw new Error(dados.mensagem || 'Não foi possível concluir o cadastro.');
        }

        const contasLocais = JSON.parse(localStorage.getItem('gestaoLojaContasLocais') || '{}');
        contasLocais[email] = { usuario: email, senha, nome, email, cidade, papel: 'CLIENTE' };
        localStorage.setItem('gestaoLojaContasLocais', JSON.stringify(contasLocais));

        concluirLogin({ usuario: email, nome, email, cidade, papel: 'CLIENTE', destino: 'index.html' }, 'Conta criada com sucesso!');
    } catch (erro) {
        mostrarMensagem(erro.message, 'erro');
        btn.disabled = false;
    }
}

function concluirLogin(conta, tituloSucesso = 'Acesso confirmado!') {
    const sessao = {
        usuario: conta.usuario,
        nome: conta.nome,
        email: conta.email,
        cidade: conta.cidade,
        papel: conta.papel,
    };

    sessionStorage.setItem('gestaoLojaUsuario', JSON.stringify(sessao));
    if (conta.papel === 'ADMIN') {
        sessionStorage.setItem('gestaoLojaAdmin', 'true');
    } else {
        sessionStorage.removeItem('gestaoLojaAdmin');
    }

    const mainContent = document.getElementById('auth-main-content');
    const successState = document.getElementById('auth-success-state');
    const titleEl = document.getElementById('auth-success-title');
    const descEl = document.getElementById('auth-success-desc');

    if (mainContent && successState) {
        mainContent.classList.add('oculto');
        successState.classList.remove('oculto');
        if (titleEl) titleEl.textContent = tituloSucesso;
        if (descEl) {
            descEl.textContent = conta.papel === 'ADMIN'
                ? 'Abrindo o painel administrativo...'
                : 'Abrindo a vitrine da loja...';
        }
        const lottieBox = document.getElementById('lottie-login-sucesso');
        if (window.LojaMotion && lottieBox) {
            window.LojaMotion.playLottie(lottieBox, 'success', {
                onComplete: () => {
                    window.location.href = conta.destino;
                },
            });
            setTimeout(() => {
                window.location.href = conta.destino;
            }, 950);
            return;
        }
    }

    window.location.href = conta.destino;
}

function mostrarMensagem(texto, tipo) {
    const el = document.getElementById('mensagem-login');
    const textoEl = document.getElementById('mensagem-login-texto');
    const lottieErro = document.getElementById('lottie-login-erro');
    el.className = `store-alert ${tipo}`;
    textoEl.textContent = texto;

    if (tipo === 'erro' && lottieErro && window.LojaMotion) {
        lottieErro.classList.remove('oculto');
        window.LojaMotion.playLottie(lottieErro, 'error');
    } else if (lottieErro) {
        lottieErro.classList.add('oculto');
    }
}

function esconderMensagem() {
    const el = document.getElementById('mensagem-login');
    if (el) el.classList.add('oculto');
}
