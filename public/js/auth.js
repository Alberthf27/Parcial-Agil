// auth.js - Control de Sesión, Roles y Permisos en el Cliente

const AUTH = {
    usuario: null,
    getUser: () => AUTH.usuario,
    setUser: user => { AUTH.usuario = user; },
    logout: async () => {
        await fetch('/api/auth/logout', {method:'POST'});
        window.location.reload();
    },

    isAuthenticated: () => {
        return AUTH.getUser() !== null;
    },

    isGerente: () => {
        const u = AUTH.getUser();
        return u && u.rol === 'gerente';
    },

    isAsistente: () => {
        const u = AUTH.getUser();
        return u && u.rol === 'asistente';
    }
};

// Eventos de Login y Control de Interfaz
document.addEventListener('DOMContentLoaded', () => {
    const formLogin = document.getElementById('form-login');
    const inputUsername = document.getElementById('login-username');
    const inputPassword = document.getElementById('login-password');
    const loginError = document.getElementById('login-error');
    const loginErrorText = document.getElementById('login-error-text');
    const btnLogout = document.getElementById('btn-logout');


    // Submit Login
    if (formLogin) {
        formLogin.addEventListener('submit', async (e) => {
            e.preventDefault();
            loginError.classList.add('hidden');

            const username = inputUsername.value.trim();
            const password = inputPassword.value.trim();

            if (!username || !password) {
                showError('Por favor complete su usuario y contraseña.');
                return;
            }

            const btnLogin = formLogin.querySelector('button[type="submit"]');
            await window.conCarga(btnLogin, 'Ingresando...', async () => {
                try {
                    const res = await API.login(username, password);
                    if (res.ok) {
                        AUTH.setUser(res.usuario);
                        renderAppView();
                    } else {
                        showError(res.mensaje || 'Credenciales inválidas.');
                    }
                } catch (err) {
                    showError('Error al conectar con el servidor.');
                }
            });
        });
    }

    // Logout
    if (btnLogout) {
        btnLogout.addEventListener('click', () => {
            AUTH.logout();
        });
    }

    function showError(msg) {
        loginErrorText.textContent = msg;
        loginError.classList.remove('hidden');
    }

    fetch('/api/auth/session').then(res => res.json()).then(({usuario}) => {
        if (usuario && !AUTH.getUser()) {
            AUTH.setUser(usuario);
            renderAppView();
        }
    }).catch(() => showError('No se pudo verificar la sesión.'));
});

// Renderizar la vista según el rol autenticado
function renderAppView() {
    const viewLogin = document.getElementById('view-login');
    const viewApp = document.getElementById('view-app');
    const moduleAsistente = document.getElementById('module-asistente');
    const moduleGerente = document.getElementById('module-gerente');
    const userDisplayName = document.getElementById('user-display-name');
    const userDisplayRole = document.getElementById('user-display-role');

    if (!AUTH.isAuthenticated()) {
        viewLogin.classList.remove('hidden');
        viewApp.classList.add('hidden');
        return;
    }

    const user = AUTH.getUser();
    Deudas.iniciar(user);
    if (window.PagoMP) PagoMP.iniciar(user);
    viewLogin.classList.add('hidden');
    viewApp.classList.remove('hidden');

    userDisplayName.textContent = user.nombre_completo || user.username;
    userDisplayRole.textContent = user.rol === 'gerente' ? 'Gerente' : 'Asistente';

    const navButtons = {
        salidas: document.getElementById('nav-btn-salidas'),
        asistente: document.getElementById('nav-btn-asistente'),
        pagados: document.getElementById('nav-btn-pagados'),
        gerente: document.getElementById('nav-btn-gerente'),
        proveedores: document.getElementById('nav-btn-proveedores'),
        anual: document.getElementById('ver-anual'),
        config: document.getElementById('mp-configurar'),
        auditoria: document.getElementById('nav-btn-auditoria'),
        usuarios: document.getElementById('nav-btn-usuarios')
    };

    const sections = {
        salidas: document.getElementById('module-salidas'),
        asistente: moduleAsistente,
        pagados: document.getElementById('module-pagados'),
        gerente: moduleGerente,
        proveedores: document.getElementById('module-proveedores'),
        anual: document.getElementById('module-anual'),
        config: document.getElementById('module-config'),
        auditoria: document.getElementById('module-auditoria'),
        usuarios: document.getElementById('module-usuarios')
    };

    const titles = {
        salidas: 'Salidas Bancarias (Conciliación)',
        asistente: 'Control de Obligaciones y Deudas',
        pagados: 'Historial de Pagos Realizados',
        gerente: 'Panel de deudas y reportes',
        proveedores: 'Catálogo de Proveedores',
        anual: 'Evolución Anual (12 Meses)',
        config: 'Configuración · Tarjeta Corporativa y Correo',
        auditoria: 'Auditoría de Movimientos',
        usuarios: 'Gestión de Usuarios y Cuentas'
    };

    function switchModule(modulo) {
        const target = sections[modulo] ? modulo : 'asistente';
        const periodoEl = document.getElementById('container-periodo-gerente');
        if (periodoEl) periodoEl.classList.toggle('hidden', target !== 'gerente');

        Object.entries(sections).forEach(([key, sec]) => {
            if (sec) sec.classList.toggle('hidden', key !== target);
        });

        Object.entries(navButtons).forEach(([key, btn]) => {
            if (!btn) return;
            const active = key === target;
            btn.classList.toggle('bg-slate-800', active);
            btn.classList.toggle('text-white', active);
            btn.classList.toggle('border-slate-700', active);
            btn.classList.toggle('text-slate-400', !active);
            const icon = btn.querySelector('.nav-icon');
            if (icon) {
                icon.classList.toggle('text-blue-400', active);
                icon.classList.toggle('text-slate-400', !active);
            }
        });

        const breadcrumb = document.getElementById('view-title-breadcrumb');
        if (breadcrumb) breadcrumb.textContent = titles[target] || 'Castillo Robles';

        if (target === 'salidas') {
            window.Conciliacion.cargar();
        } else if (target === 'gerente' && window.GerenteModule?.init) {
            window.GerenteModule.init();
        } else if (target === 'asistente' && window.AsistenteModule?.init) {
            window.AsistenteModule.init();
        } else if (target === 'pagados' && window.AsistenteModule?.cargarPagados) {
            window.AsistenteModule.cargarPagados();
        } else if (target === 'proveedores' && window.ProveedoresModule?.cargar) {
            window.ProveedoresModule.cargar();
        } else if (target === 'anual' && window.Deudas?.cargarAnual) {
            window.Deudas.cargarAnual();
        } else if (target === 'config') {
            if (window.PagoMP?.cargarAjustes) window.PagoMP.cargarAjustes();
            if (window.AdminModules?.cargarSmtp) window.AdminModules.cargarSmtp();
            if (window.AdminModules?.cargarConsultaDoc) window.AdminModules.cargarConsultaDoc();
        } else if (target === 'auditoria' && window.AdminModules?.cargarAuditoria) {
            window.AdminModules.cargarAuditoria();
        } else if (target === 'usuarios' && window.AdminModules?.cargarUsuarios) {
            window.AdminModules.cargarUsuarios();
        }

        if (window.lucide) {
            window.lucide.createIcons();
        }
    }

    window.switchAppModule = switchModule;
    if (window.AdminModules?.bindEvents) window.AdminModules.bindEvents();
    if (window.ProveedoresModule?.bindEvents) window.ProveedoresModule.bindEvents();

    document.body.dataset.rol = user.rol || '';
    if (user.rol === 'gerente') {
        Object.entries(navButtons).forEach(([key, btn]) => {
            if (!btn) return;
            btn.classList.remove('hidden');
            btn.onclick = () => switchModule(key);
        });
        switchModule('gerente');
    } else {
        Object.entries(navButtons).forEach(([key, btn]) => {
            if (!btn) return;
            if (key === 'asistente' || key === 'pagados' || key === 'salidas' || key === 'proveedores') {
                btn.classList.remove('hidden');
                btn.onclick = () => switchModule(key);
            } else {
                btn.classList.add('hidden');
                btn.onclick = null;
            }
        });
        switchModule('asistente');
    }

    if (window.lucide) {
        window.lucide.createIcons();
    }
}

