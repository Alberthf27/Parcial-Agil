window.AdminModules = (() => {
    const el = id => document.getElementById(id);

    async function api(url, data, method = 'GET') {
        const res = await fetch(url, data ? {
            method,
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(data)
        } : { method });
        const json = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(json.mensaje || 'Error en la operación.');
        return json;
    }

    function formatFechaHora(iso) {
        if (!iso) return '—';
        try {
            return new Date(iso).toLocaleString('es-PE', {
                day: '2-digit', month: '2-digit', year: '2-digit',
                hour: '2-digit', minute: '2-digit'
            });
        } catch {
            return String(iso).slice(0, 16);
        }
    }

    const ETIQUETAS_ACCION = {
        'pago.mercadopago': { texto: 'Pago Tarjeta (MP)', clase: 'bg-emerald-100 text-emerald-800 border-emerald-200' },
        'pago.mercadopago.reconciliado': { texto: 'Pago Conciliado (MP)', clase: 'bg-teal-100 text-teal-800 border-teal-200' },
        'pago.voucher': { texto: 'Pago con Voucher', clase: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
        'deuda.creada': { texto: 'Deuda creada', clase: 'bg-blue-50 text-blue-700 border-blue-200' },
        'deuda.importada': { texto: 'Importación Excel', clase: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
        'deuda.recurrente': { texto: 'Deuda recurrente', clase: 'bg-violet-50 text-violet-700 border-violet-200' },
        'prestamo.creado': { texto: 'Préstamo creado', clase: 'bg-indigo-50 text-indigo-700 border-indigo-200' },
        'deuda.editada': { texto: 'Deuda editada', clase: 'bg-amber-50 text-amber-800 border-amber-200' },
        'deuda.anulada': { texto: 'Deuda anulada', clase: 'bg-rose-50 text-rose-700 border-rose-200' },
        'proveedor.creado': { texto: 'Proveedor creado', clase: 'bg-cyan-50 text-cyan-800 border-cyan-200' },
        'proveedor.editado': { texto: 'Proveedor editado', clase: 'bg-cyan-50 text-cyan-800 border-cyan-200' },
        'proveedor.archivado': { texto: 'Proveedor archivado', clase: 'bg-amber-50 text-amber-800 border-amber-200' },
        'proveedor.activado': { texto: 'Proveedor activado', clase: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
        'config.mercadopago': { texto: 'Config. Mercado Pago', clase: 'bg-purple-50 text-purple-800 border-purple-200' },
        'config.tarjeta_guardada': { texto: 'Tarjeta guardada', clase: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
        'config.tarjeta_eliminada': { texto: 'Tarjeta eliminada', clase: 'bg-rose-50 text-rose-700 border-rose-200' },
        'config.smtp': { texto: 'Config. Correo SMTP', clase: 'bg-sky-50 text-sky-800 border-sky-200' },
        'reporte.enviado': { texto: 'PDF Enviado', clase: 'bg-teal-50 text-teal-800 border-teal-200' },
        'usuario.creado': { texto: 'Usuario creado', clase: 'bg-slate-100 text-slate-800 border-slate-300' },
        'usuario.editado': { texto: 'Usuario editado', clase: 'bg-slate-100 text-slate-800 border-slate-300' },
        'usuario.eliminado': { texto: 'Usuario eliminado', clase: 'bg-rose-50 text-rose-800 border-rose-200' }
    };

    let eventosCache = [];

    function renderAuditoria(filtro = '') {
        const tbody = el('tabla-auditoria');
        if (!tbody) return;
        const q = filtro.trim().toLowerCase();
        const lista = q
            ? eventosCache.filter(e =>
                (e.usuario_nombre || '').toLowerCase().includes(q) ||
                (e.accion || '').toLowerCase().includes(q) ||
                (e.detalle || '').toLowerCase().includes(q)
            )
            : eventosCache;

        tbody.replaceChildren();
        if (!lista.length) {
            tbody.innerHTML = '<tr><td colspan="4" class="text-center py-8 text-xs text-slate-500">Sin eventos registrados todavía.</td></tr>';
            return;
        }
        for (const ev of lista) {
            const meta = ETIQUETAS_ACCION[ev.accion] || { texto: ev.accion, clase: 'bg-slate-100 text-slate-700 border-slate-200' };
            const tr = document.createElement('tr');

            const tdFecha = document.createElement('td');
            tdFecha.className = 'font-mono-numbers text-xs text-slate-600 whitespace-nowrap';
            tdFecha.textContent = formatFechaHora(ev.created_at);

            const tdUser = document.createElement('td');
            tdUser.className = 'text-xs';
            tdUser.innerHTML = `<span class="font-semibold text-slate-900"></span> <span class="text-[10px] uppercase font-mono px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 border border-slate-200 ml-1"></span>`;
            tdUser.children[0].textContent = ev.usuario_nombre || 'Sistema';
            tdUser.children[1].textContent = ev.rol || 'sistema';

            const tdAccion = document.createElement('td');
            tdAccion.className = 'whitespace-nowrap';
            const badge = document.createElement('span');
            badge.className = `inline-block text-[11px] font-semibold px-2 py-0.5 rounded border ${meta.clase}`;
            badge.textContent = meta.texto;
            tdAccion.append(badge);

            const tdDet = document.createElement('td');
            tdDet.className = 'text-xs text-slate-700';
            tdDet.textContent = ev.detalle || '—';

            tr.append(tdFecha, tdUser, tdAccion, tdDet);
            tbody.append(tr);
        }
    }

    async function cargarAuditoria() {
        const tbody = el('tabla-auditoria');
        if (tbody) tbody.innerHTML = '<tr><td colspan="4" class="text-center py-6 text-xs text-slate-400">Cargando eventos...</td></tr>';
        try {
            const { eventos } = await api('/api/admin/auditoria?limite=150');
            eventosCache = eventos || [];
            const buscador = el('buscador-auditoria');
            renderAuditoria(buscador ? buscador.value : '');
        } catch (err) {
            Toast.error(err.message);
        }
    }

    async function cargarUsuarios() {
        const tbody = el('tabla-usuarios');
        if (!tbody) return;
        tbody.innerHTML = '<tr><td colspan="5" class="text-center py-6 text-xs text-slate-400">Cargando usuarios...</td></tr>';
        try {
            const { usuarios } = await api('/api/admin/usuarios');
            const actual = AUTH.getUser();
            tbody.replaceChildren();
            if (!usuarios.length) {
                tbody.innerHTML = '<tr><td colspan="5" class="text-center py-6 text-xs text-slate-500">Sin usuarios registrados.</td></tr>';
                return;
            }
            for (const u of usuarios) {
                const tr = document.createElement('tr');

                const tdUser = document.createElement('td');
                tdUser.className = 'font-mono text-xs font-semibold text-slate-900';
                tdUser.textContent = '@' + u.username;

                const tdNombre = document.createElement('td');
                tdNombre.className = 'text-xs text-slate-800 font-medium';
                tdNombre.textContent = u.nombre_completo;

                const tdRol = document.createElement('td');
                tdRol.className = 'whitespace-nowrap';
                const badge = document.createElement('span');
                badge.className = u.rol === 'gerente'
                    ? 'inline-block whitespace-nowrap text-[11px] font-semibold px-2 py-0.5 rounded bg-blue-50 text-blue-700 border border-blue-200 uppercase'
                    : 'inline-block whitespace-nowrap text-[11px] font-semibold px-2 py-0.5 rounded bg-slate-100 text-slate-700 border border-slate-200 uppercase';
                badge.textContent = u.rol;
                tdRol.append(badge);

                const tdFecha = document.createElement('td');
                tdFecha.className = 'font-mono-numbers text-xs text-slate-500 whitespace-nowrap';
                tdFecha.textContent = formatFechaHora(u.created_at);

                const tdAcc = document.createElement('td');
                tdAcc.className = 'text-center whitespace-nowrap space-x-1';

                const btnEdit = document.createElement('button');
                btnEdit.type = 'button';
                btnEdit.className = 'px-2.5 py-1 rounded border border-slate-300 bg-white hover:bg-slate-100 text-xs font-medium text-slate-700';
                btnEdit.textContent = 'Editar';
                btnEdit.onclick = () => llenarFormUsuario(u);
                tdAcc.append(btnEdit);

                if (actual && actual.id !== u.id) {
                    const btnDel = document.createElement('button');
                    btnDel.type = 'button';
                    btnDel.className = 'px-2.5 py-1 rounded border border-rose-200 bg-rose-50 hover:bg-rose-100 text-xs font-medium text-rose-700';
                    btnDel.textContent = 'Eliminar';
                    btnDel.onclick = async () => {
                        if (!confirm(`¿Eliminar la cuenta @${u.username}?`)) return;
                        try {
                            await api(`/api/admin/usuarios/${u.id}`, null, 'DELETE');
                            Toast.success(`Usuario @${u.username} eliminado.`);
                            await cargarUsuarios();
                        } catch (err) {
                            Toast.error(err.message);
                        }
                    };
                    tdAcc.append(btnDel);
                }

                tr.append(tdUser, tdNombre, tdRol, tdFecha, tdAcc);
                tbody.append(tr);
            }
        } catch (err) {
            Toast.error(err.message);
        }
    }

    function llenarFormUsuario(u) {
        el('usuario-form-id').value = u.id;
        el('usuario-form-titulo').textContent = `Editar @${u.username}`;
        const inputUser = el('usuario-username');
        inputUser.value = u.username;
        inputUser.disabled = true;
        el('usuario-nombre').value = u.nombre_completo;
        el('usuario-rol').value = u.rol;
        el('usuario-password').value = '';
        el('usuario-password').required = false;
        el('usuario-password').placeholder = 'Dejar vacío para mantener';
        el('btn-usuario-cancelar').classList.remove('hidden');
        el('btn-usuario-guardar').textContent = 'Actualizar';
    }

    function resetFormUsuario() {
        el('usuario-form-id').value = '';
        el('usuario-form-titulo').textContent = 'Nueva cuenta';
        const inputUser = el('usuario-username');
        inputUser.value = '';
        inputUser.disabled = false;
        el('usuario-nombre').value = '';
        el('usuario-rol').value = 'asistente';
        el('usuario-password').value = '';
        el('usuario-password').required = true;
        el('usuario-password').placeholder = 'Mínimo 6 caracteres';
        el('btn-usuario-cancelar').classList.add('hidden');
        el('btn-usuario-guardar').textContent = 'Crear cuenta';
    }

    async function cargarSmtp() {
        const estado = el('smtp-estado-badge');
        try {
            const cfg = await api('/api/deudas/smtp');
            if (estado) {
                const modoTxt = cfg.mode === 'brevo' ? 'API Brevo (443)'
                    : cfg.mode === 'resend' ? 'API Resend (443)'
                    : `SMTP (${cfg.origen === 'web' ? 'Web' : 'Servidor'})`;
                estado.textContent = cfg.disponible ? `Configurado · ${modoTxt}` : 'Sin configurar';
                const requiereApi = location.hostname.endsWith('.onrender.com') && cfg.mode === 'smtp';
                if (requiereApi) estado.textContent = 'SMTP · En Render Free usa HTTPS';
                estado.className = cfg.disponible && !requiereApi
                    ? 'text-[11px] font-semibold px-2.5 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-800 whitespace-nowrap shrink-0'
                    : 'text-[11px] font-semibold px-2.5 py-0.5 rounded bg-amber-50 border border-amber-200 text-amber-800 whitespace-nowrap shrink-0';
            }
            if (el('smtp-api-key')) {
                el('smtp-api-key').value = '';
                el('smtp-api-key').placeholder = cfg.hasApiKey
                    ? `${cfg.apiKeyMask} (guardada — dejar vacío para mantener)`
                    : 'xkeysib-... (Brevo gratis) o re_... (Resend)';
            }
            if (el('smtp-host')) el('smtp-host').value = cfg.host || 'smtp.gmail.com';
            if (el('smtp-port')) el('smtp-port').value = cfg.port || 587;
            if (el('smtp-user')) el('smtp-user').value = cfg.user || '';
            if (el('smtp-pass')) {
                el('smtp-pass').value = '';
                el('smtp-pass').placeholder = cfg.hasPass ? '•••••••••••• (guardada — dejar vacío para mantener)' : '16 caracteres (opcional si usas API Key)';
            }
            if (el('smtp-from')) el('smtp-from').value = cfg.from || '';
            if (el('smtp-destinatario')) el('smtp-destinatario').value = cfg.destinatario || '';
            const administrado = cfg.origen === 'env' && cfg.hasApiKey;
            for (const campo of ['api-key','user','from','pass','host','port']) {
                el('smtp-'+campo).disabled = administrado;
            }
            if (administrado) {
                el('smtp-ayuda').textContent = cfg.mode === 'resend' && cfg.from.includes('@resend.dev')
                    ? 'Resend configurado en el servidor. Solo puedes enviar al correo de registro hasta verificar un dominio.'
                    : 'El servidor administra las credenciales. Puedes cambiar el destinatario.';
                el('btn-guardar-smtp').textContent = 'Guardar destinatario';
            }
        } catch (err) {
            if (estado) estado.textContent = 'No se pudo verificar';
        }
    }

    async function cargarConsultaDoc() {
        const badge = el('consulta-doc-estado-badge');
        try {
            const cfg = await api('/api/proveedores/consulta-config');
            if (badge) {
                badge.textContent = cfg.disponible
                    ? `Activo · ${cfg.origen === 'web' ? 'Web' : 'Servidor'}`
                    : 'Solo local';
                badge.className = cfg.disponible
                    ? 'text-[11px] font-semibold px-2.5 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-800 whitespace-nowrap shrink-0'
                    : 'text-[11px] font-semibold px-2.5 py-0.5 rounded bg-slate-100 border border-slate-200 text-slate-700 whitespace-nowrap shrink-0';
            }
            const input = el('consulta-doc-token');
            if (input) {
                input.value = '';
                input.placeholder = cfg.tokenMask
                    ? `${cfg.tokenMask} (guardado — pega otro para reemplazar)`
                    : 'Pega aquí tu token gratis de decolecta.com';
            }
            const btnReset = el('btn-limpiar-consulta-doc');
            if (btnReset) btnReset.classList.toggle('hidden', cfg.origen !== 'web');
        } catch {}
    }

    let bound = false;
    function bindEvents() {
        if (bound) return;
        bound = true;

        const formDoc = el('form-consulta-doc-config');
        if (formDoc) {
            formDoc.onsubmit = async (e) => {
                e.preventDefault();
                const btn = el('btn-guardar-consulta-doc');
                await window.conCarga(btn, 'Guardando...', async () => {
                    try {
                        await api('/api/proveedores/consulta-config', {
                            token: el('consulta-doc-token').value.trim()
                        }, 'PUT');
                        Toast.success('Token SUNAT / RENIEC guardado y activo.');
                        await cargarConsultaDoc();
                    } catch (err) {
                        Toast.error(err.message);
                    }
                });
            };
        }
        el('btn-limpiar-consulta-doc')?.addEventListener('click', async () => {
            if (!confirm('¿Quitar el token SUNAT/RENIEC guardado?')) return;
            try {
                await api('/api/proveedores/consulta-config', { limpiar: true }, 'PUT');
                Toast.success('Token eliminado.');
                await cargarConsultaDoc();
            } catch (err) {
                Toast.error(err.message);
            }
        });

        const buscadorAud = el('buscador-auditoria');
        if (buscadorAud) buscadorAud.addEventListener('input', e => renderAuditoria(e.target.value));
        const btnRefAud = el('btn-refresh-auditoria');
        if (btnRefAud) btnRefAud.addEventListener('click', cargarAuditoria);

        const formUser = el('form-usuario-admin');
        if (formUser) {
            formUser.onsubmit = async (e) => {
                e.preventDefault();
                const id = el('usuario-form-id').value;
                const payload = {
                    username: el('usuario-username').value.trim(),
                    nombre_completo: el('usuario-nombre').value.trim(),
                    rol: el('usuario-rol').value,
                    password: el('usuario-password').value.trim()
                };
                const btn = el('btn-usuario-guardar');
                await window.conCarga(btn, 'Guardando...', async () => {
                    try {
                        if (id) {
                            await api(`/api/admin/usuarios/${id}`, payload, 'PATCH');
                            Toast.success('Cuenta actualizada.');
                        } else {
                            await api('/api/admin/usuarios', payload, 'POST');
                            Toast.success(`Cuenta @${payload.username} creada.`);
                        }
                        resetFormUsuario();
                        await cargarUsuarios();
                    } catch (err) {
                        Toast.error(err.message);
                    }
                });
            };
        }
        const btnCancelUser = el('btn-usuario-cancelar');
        if (btnCancelUser) btnCancelUser.addEventListener('click', resetFormUsuario);

        const formSmtp = el('form-smtp-config');
        if (formSmtp) {
            el('smtp-api-key').addEventListener('input', () => {
                const clave = el('smtp-api-key').value.trim();
                if (clave.startsWith('re_') && (!el('smtp-user').value || el('smtp-user').value.endsWith('@gmail.com'))) {
                    el('smtp-user').value = 'onboarding@resend.dev';
                }
                if (clave.startsWith('xkeysib-') && el('smtp-user').value === 'onboarding@resend.dev') {
                    el('smtp-user').value = '';
                }
            });
            el('btn-probar-correo').onclick = async () => {
                const estado = el('smtp-prueba-estado');
                if (el('smtp-api-key').value.trim()) {
                    estado.textContent = 'Guarda la clave antes de enviar el PDF de prueba.';
                    return;
                }
                const destino = el('smtp-destinatario').value.trim();
                if (!destino || !el('smtp-destinatario').checkValidity()) {
                    estado.textContent = 'Ingresa un destinatario válido para la prueba.';
                    return;
                }
                await window.conCarga(el('btn-probar-correo'),'Enviando...',async()=>{
                    try {
                        await api('/api/deudas/probar-correo',{destino},'POST');
                        estado.textContent = 'El servicio aceptó el PDF. Revisa la bandeja de entrada y spam de ' + destino + '.';
                    } catch (err) { estado.textContent = err.message; }
                });
            };
            formSmtp.onsubmit = async (e) => {
                e.preventDefault();
                const btn = el('btn-guardar-smtp');
                await window.conCarga(btn, 'Guardando...', async () => {
                    try {
                        await api('/api/deudas/smtp', {
                            apiKey: el('smtp-api-key') ? el('smtp-api-key').value.trim() : '',
                            host: el('smtp-host').value.trim(),
                            port: Number(el('smtp-port').value) || 587,
                            user: el('smtp-user').value.trim(),
                            pass: el('smtp-pass').value.trim(),
                            from: el('smtp-from').value.trim(),
                            destinatario: el('smtp-destinatario').value.trim()
                        }, 'PUT');
                        Toast.success('Configuración guardada. Envía un PDF para comprobar la recepción.');
                        await cargarSmtp();
                        if (window.Deudas && typeof Deudas.actualizarEstadoCorreo === 'function') {
                            Deudas.actualizarEstadoCorreo();
                        }
                    } catch (err) {
                        Toast.error(err.message);
                    }
                });
            };
        }
    }

    return { bindEvents, cargarAuditoria, cargarUsuarios, cargarSmtp, cargarConsultaDoc };
})();
