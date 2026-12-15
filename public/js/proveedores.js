window.ProveedoresModule = (() => {
    const el = id => document.getElementById(id);
    let cacheTodos = [];
    let cacheActivos = [];

    function validarRucSunatCliente(ruc) {
        if (!/^(10|15|16|17|20)\d{9}$/.test(ruc)) return false;
        const pesos = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
        let suma = 0;
        for (let i = 0; i < 10; i++) suma += Number(ruc[i]) * pesos[i];
        return Number(ruc[10]) === ((11 - (suma % 11)) % 10);
    }

    async function cargarActivos(forzar = false) {
        if (!forzar && cacheActivos.length) return cacheActivos;
        try {
            const res = await API.getProveedores({ activo: true });
            if (res.ok) cacheActivos = res.proveedores || [];
        } catch {}
        return cacheActivos;
    }

    async function buscarParaDeuda(item) {
        const lista = await cargarActivos();
        if (item.proveedor_id) {
            const byId = lista.find(p => Number(p.id) === Number(item.proveedor_id));
            if (byId) return byId;
            try {
                const res = await API.getProveedor(item.proveedor_id);
                if (res.ok && res.proveedor) return res.proveedor;
            } catch {}
        }
        if (item.ruc_beneficiario) {
            const byRuc = lista.find(p => p.ruc === item.ruc_beneficiario);
            if (byRuc) return byRuc;
        }
        return null;
    }

    function renderTabla() {
        const tbody = el('tabla-proveedores');
        if (!tbody) return;
        const q = (el('buscador-proveedores')?.value || '').trim().toLowerCase();
        const soloActivos = el('filtro-estado-proveedores')?.value === 'activos';

        const filtrados = cacheTodos.filter(p => {
            if (soloActivos && p.activo === false) return false;
            if (!q) return true;
            return (p.ruc || '').toLowerCase().includes(q) ||
                (p.razon_social || '').toLowerCase().includes(q) ||
                (p.nombre_comercial || '').toLowerCase().includes(q) ||
                (p.banco || '').toLowerCase().includes(q);
        });

        tbody.replaceChildren();
        if (!filtrados.length) {
            tbody.innerHTML = '<tr><td colspan="5" class="text-center py-8 text-xs text-slate-500">Sin proveedores registrados con este filtro.</td></tr>';
            return;
        }

        for (const p of filtrados) {
            const tr = document.createElement('tr');
            if (p.activo === false) tr.className = 'opacity-60 bg-slate-50/70';

            const tdRuc = document.createElement('td');
            tdRuc.className = 'whitespace-nowrap';
            const divDoc = document.createElement('div');
            divDoc.className = 'font-mono text-xs font-semibold text-slate-900';
            divDoc.textContent = p.ruc;
            const tipoBadge = document.createElement('span');
            const esDni = String(p.ruc || '').length === 8;
            const esRuc10 = String(p.ruc || '').startsWith('10');
            tipoBadge.className = esDni
                ? 'inline-block mt-0.5 text-[10px] font-semibold px-1.5 py-0.5 rounded bg-violet-50 text-violet-700 border border-violet-200'
                : (esRuc10
                    ? 'inline-block mt-0.5 text-[10px] font-semibold px-1.5 py-0.5 rounded bg-sky-50 text-sky-700 border border-sky-200'
                    : 'inline-block mt-0.5 text-[10px] font-semibold px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 border border-slate-200');
            tipoBadge.textContent = esDni ? 'Persona Natural · DNI' : (esRuc10 ? 'PN con RUC' : 'Empresa · RUC');
            tdRuc.append(divDoc, tipoBadge);

            const tdNombre = document.createElement('td');
            tdNombre.className = 'text-xs';
            const divRazon = document.createElement('div');
            divRazon.className = 'font-semibold text-slate-900';
            divRazon.textContent = p.razon_social;
            tdNombre.append(divRazon);
            if (p.nombre_comercial) {
                const sub = document.createElement('div');
                sub.className = 'text-[11px] text-slate-500';
                sub.textContent = p.nombre_comercial;
                tdNombre.append(sub);
            }
            if (p.correo || p.telefono) {
                const cont = document.createElement('div');
                cont.className = 'text-[11px] text-slate-500';
                cont.textContent = [p.correo, p.telefono].filter(Boolean).join(' · ');
                tdNombre.append(cont);
            }

            const tdBanco = document.createElement('td');
            tdBanco.className = 'text-xs text-slate-700 space-y-1';
            const badgeAuto = document.createElement('span');
            badgeAuto.className = 'inline-flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded bg-blue-50 text-blue-700 border border-blue-200';
            badgeAuto.textContent = 'Tarjeta · Flujo automático';
            tdBanco.append(badgeAuto);

            const lineas = [];
            if (p.banco || p.numero_cuenta) lineas.push([p.banco, p.numero_cuenta].filter(Boolean).join(' · '));
            if (p.cci) lineas.push('CCI: ' + p.cci);
            if (p.codigo_pago_referencia) lineas.push('Ref: ' + p.codigo_pago_referencia);
            for (const l of lineas) {
                const d = document.createElement('div');
                d.className = l.startsWith('CCI:') ? 'font-mono text-[11px] text-slate-600' : 'text-xs';
                d.textContent = l;
                tdBanco.append(d);
            }

            const tdEstado = document.createElement('td');
            tdEstado.className = 'whitespace-nowrap';
            const badge = document.createElement('span');
            badge.className = p.activo !== false
                ? 'inline-block text-[11px] font-semibold px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200'
                : 'inline-block text-[11px] font-semibold px-2 py-0.5 rounded bg-slate-200 text-slate-600 border border-slate-300';
            badge.textContent = p.activo !== false ? 'Activo' : 'Archivado';
            tdEstado.append(badge);

            const tdAcc = document.createElement('td');
            tdAcc.className = 'text-center whitespace-nowrap space-x-1';

            const btnEdit = document.createElement('button');
            btnEdit.type = 'button';
            btnEdit.className = 'px-2.5 py-1 rounded border border-slate-300 bg-white hover:bg-slate-100 text-xs font-medium text-slate-700';
            btnEdit.textContent = 'Editar';
            btnEdit.onclick = () => llenarForm(p);
            tdAcc.append(btnEdit);

            const btnToggle = document.createElement('button');
            btnToggle.type = 'button';
            const estaActivo = p.activo !== false;
            btnToggle.className = estaActivo
                ? 'px-2.5 py-1 rounded border border-amber-200 bg-amber-50 hover:bg-amber-100 text-xs font-medium text-amber-800'
                : 'px-2.5 py-1 rounded border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-xs font-medium text-emerald-800';
            btnToggle.textContent = estaActivo ? 'Archivar' : 'Activar';
            btnToggle.onclick = async () => {
                await window.conCarga(btnToggle, estaActivo ? 'Archivando...' : 'Activando...', async () => {
                    try {
                        const res = await API.cambiarEstadoProveedor(p.id, !estaActivo);
                        if (!res.ok) return Toast.error(res.mensaje || 'No se pudo cambiar el estado.');
                        Toast.success(estaActivo ? 'Proveedor archivado.' : 'Proveedor reactivado.');
                        await cargar();
                    } catch {
                        Toast.error('Error de conexión.');
                    }
                });
            };
            tdAcc.append(btnToggle);

            tr.append(tdRuc, tdNombre, tdBanco, tdEstado, tdAcc);
            tbody.append(tr);
        }
    }

    function llenarForm(p) {
        el('prov-form-id').value = p.id;
        el('prov-form-titulo').textContent = `Editar proveedor`;
        el('prov-ruc').value = p.ruc || '';
        el('prov-razon').value = p.razon_social || '';
        el('prov-comercial').value = p.nombre_comercial || '';
        el('prov-correo').value = p.correo || '';
        el('prov-telefono').value = p.telefono || '';
        el('prov-banco').value = p.banco || '';
        el('prov-cuenta').value = p.numero_cuenta || '';
        el('prov-cci').value = p.cci || '';
        el('prov-ref').value = p.codigo_pago_referencia || '';
        el('btn-prov-cancelar').classList.remove('hidden');
        el('btn-prov-guardar').textContent = 'Actualizar proveedor';
    }

    function resetForm() {
        el('prov-form-id').value = '';
        el('prov-form-titulo').textContent = 'Nuevo proveedor';
        el('form-proveedor-admin')?.reset();
        el('btn-prov-cancelar')?.classList.add('hidden');
        if (el('btn-prov-guardar')) el('btn-prov-guardar').textContent = 'Guardar proveedor';
    }

    async function cargar() {
        const tbody = el('tabla-proveedores');
        if (tbody) tbody.innerHTML = '<tr><td colspan="5" class="text-center py-6 text-xs text-slate-400">Cargando proveedores...</td></tr>';
        try {
            const res = await API.getProveedores();
            if (!res.ok) return Toast.error(res.mensaje || 'No se pudo cargar proveedores.');
            cacheTodos = res.proveedores || [];
            cacheActivos = cacheTodos.filter(p => p.activo !== false);
            renderTabla();
        } catch {
            Toast.error('No se pudo conectar con el catálogo de proveedores.');
        }
    }

    let bound = false;
    function bindEvents() {
        if (bound) return;
        bound = true;

        el('buscador-proveedores')?.addEventListener('input', renderTabla);
        el('filtro-estado-proveedores')?.addEventListener('change', renderTabla);
        el('btn-prov-cancelar')?.addEventListener('click', resetForm);

        const esDocProvValido = (v) => (/^\d{8}$/.test(v) && !/^0+$/.test(v)) || validarRucSunatCliente(v);

        const consultarRucProv = async (silencioso = false) => {
            const doc = (el('prov-ruc')?.value || '').trim();
            const estadoEl = el('prov-ruc-estado');
            if (!esDocProvValido(doc)) {
                if (!silencioso) Toast.warning('Ingresa un DNI válido (8 dígitos) o un RUC SUNAT válido (11 dígitos).');
                return;
            }
            const btn = el('btn-buscar-prov-ruc');
            const etiqueta = doc.length === 8 ? 'RENIEC' : 'SUNAT';
            if (estadoEl) {
                estadoEl.textContent = `Consultando ${etiqueta}...`;
                estadoEl.className = 'text-[11px] text-slate-500 mt-1';
            }
            await window.conCarga(btn, 'Buscando...', async () => {
                try {
                    const res = await API.consultarDocumento(doc);
                    if (res.ok && res.nombre) {
                        if (el('prov-razon')) el('prov-razon').value = res.nombre;
                        const extra = [res.estado, res.condicion].filter(Boolean).join(' · ');
                        if (estadoEl) {
                            estadoEl.textContent = `✓ ${res.fuente.toUpperCase()}${extra ? ` · ${extra}` : ''}`;
                            estadoEl.className = 'text-[11px] font-semibold text-emerald-700 mt-1';
                        }
                        if (!silencioso) Toast.success(`Datos completados (${res.fuente.toUpperCase()}).`);
                    } else {
                        if (estadoEl) {
                            estadoEl.textContent = silencioso ? '' : (res.mensaje || 'Sin resultados.');
                            estadoEl.className = 'text-[11px] text-amber-700 mt-1';
                        }
                        if (!silencioso) Toast.warning(res.mensaje || `No se encontraron datos para ese ${doc.length === 8 ? 'DNI' : 'RUC'}.`);
                    }
                } catch {
                    if (estadoEl) estadoEl.textContent = '';
                    if (!silencioso) Toast.error('Error al consultar el documento.');
                }
            });
        };

        el('btn-buscar-prov-ruc')?.addEventListener('click', () => consultarRucProv(false));
        el('prov-ruc')?.addEventListener('input', e => {
            e.target.value = e.target.value.replace(/\D/g, '').slice(0, 11);
            if (el('prov-ruc-estado')) el('prov-ruc-estado').textContent = '';
            if ((e.target.value.length === 8 || e.target.value.length === 11) && !(el('prov-razon')?.value || '').trim() && esDocProvValido(e.target.value)) {
                consultarRucProv(true);
            }
        });
        el('prov-cci')?.addEventListener('input', e => {
            e.target.value = e.target.value.replace(/\D/g, '').slice(0, 20);
        });

        const form = el('form-proveedor-admin');
        if (form) {
            form.onsubmit = async (e) => {
                e.preventDefault();
                const ruc = el('prov-ruc').value.trim();
                if (!esDocProvValido(ruc)) {
                    return Toast.error('Documento inválido. Ingresa un DNI (8 dígitos) o un RUC SUNAT válido (11 dígitos).');
                }
                const cci = el('prov-cci').value.trim();
                if (cci && !/^\d{20}$/.test(cci)) {
                    return Toast.error('El CCI debe tener exactamente 20 dígitos numéricos.');
                }

                const id = el('prov-form-id').value;
                const payload = {
                    ruc,
                    razon_social: el('prov-razon').value.trim(),
                    nombre_comercial: el('prov-comercial').value.trim(),
                    correo: el('prov-correo').value.trim(),
                    telefono: el('prov-telefono').value.trim(),
                    banco: el('prov-banco').value.trim(),
                    numero_cuenta: el('prov-cuenta').value.trim(),
                    cci,
                    codigo_pago_referencia: el('prov-ref').value.trim()
                };

                const btn = el('btn-prov-guardar');
                await window.conCarga(btn, 'Guardando...', async () => {
                    try {
                        const res = id
                            ? await API.actualizarProveedor(id, payload)
                            : await API.crearProveedor(payload);
                        if (!res.ok) return Toast.error(res.mensaje || 'Error al guardar proveedor.');
                        Toast.success(id ? 'Proveedor actualizado.' : 'Proveedor registrado en el catálogo.');
                        resetForm();
                        await cargar();
                    } catch {
                        Toast.error('Error de conexión con el servidor.');
                    }
                });
            };
        }
    }

    return { bindEvents, cargar, cargarActivos, buscarParaDeuda, validarRucSunatCliente };
})();
