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

            const metodos = Array.isArray(p.metodos_pago) && p.metodos_pago.length
                ? p.metodos_pago
                : ((p.banco || p.numero_cuenta || p.cci || p.codigo_pago_referencia)
                    ? [{ tipo: 'cuenta_bancaria', banco: p.banco, numero: p.numero_cuenta || p.codigo_pago_referencia, cci: p.cci }]
                    : []);
            const etiquetasTipo = {
                cuenta_bancaria: 'Banco',
                yape: 'Yape',
                plin: 'Plin',
                codigo_pago: 'Código',
                otro: 'Otro'
            };
            for (const m of metodos) {
                const d = document.createElement('div');
                d.className = 'text-xs text-slate-700';
                const pref = m.tipo === 'cuenta_bancaria'
                    ? (m.banco || 'Banco')
                    : (etiquetasTipo[m.tipo] || 'Otro');
                const partes = [pref, m.numero].filter(Boolean).join(' · ');
                d.textContent = partes + (m.cci ? ` (CCI: ${m.cci})` : '');
                if (m.cci) d.classList.add('font-mono', 'text-[11px]');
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

            const esGerente = document.body.dataset.rol === 'gerente';
            const tdAcc = document.createElement('td');
            tdAcc.className = 'text-center whitespace-nowrap';
            if (!esGerente) {
                const spanLectura = document.createElement('span');
                spanLectura.className = 'text-[11px] text-slate-400 font-medium';
                spanLectura.textContent = 'Solo lectura';
                tdAcc.append(spanLectura);
            } else {
                const accWrap = document.createElement('div');
                accWrap.className = 'inline-flex flex-col gap-1 min-w-[68px]';

                const btnEdit = document.createElement('button');
                btnEdit.type = 'button';
                btnEdit.className = 'px-2 py-1 rounded border border-slate-400 bg-white hover:bg-slate-100 text-[11px] font-semibold text-slate-700';
                btnEdit.textContent = 'Editar';
                btnEdit.onclick = () => llenarForm(p);
                accWrap.append(btnEdit);

                const btnToggle = document.createElement('button');
                btnToggle.type = 'button';
                const estaActivo = p.activo !== false;
                btnToggle.className = estaActivo
                    ? 'px-2 py-1 rounded border border-amber-300 bg-amber-50 hover:bg-amber-100 text-[11px] font-semibold text-amber-800'
                    : 'px-2 py-1 rounded border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-[11px] font-semibold text-emerald-800';
                btnToggle.textContent = estaActivo ? 'Archivar' : 'Activar';
                btnToggle.onclick = async () => {
                    await window.conCarga(btnToggle, estaActivo ? '...' : '...', async () => {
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
                accWrap.append(btnToggle);
                tdAcc.append(accWrap);
            }

            tr.append(tdRuc, tdNombre, tdBanco, tdEstado, tdAcc);
            tbody.append(tr);
        }
    }

    function agregarFilaMetodo(m = {}) {
        const cont = el('prov-metodos-lista');
        if (!cont) return;
        if (cont.children.length >= 10) {
            return Toast.warning('Puedes agregar hasta 10 métodos de pago por proveedor.');
        }
        const row = document.createElement('div');
        row.className = 'prov-metodo-row p-2.5 rounded-lg bg-slate-50 border border-slate-200 space-y-2';
        const tipoInit = m.tipo || 'cuenta_bancaria';
        row.innerHTML = `
            <div class="flex items-center gap-1.5">
                <select class="pm-tipo flex-1 px-2 py-1.5 rounded border border-slate-300 bg-white text-xs text-slate-900 font-medium">
                    <option value="cuenta_bancaria">Cuenta bancaria</option>
                    <option value="yape">Yape</option>
                    <option value="plin">Plin</option>
                    <option value="codigo_pago">Código de pago / Referencia</option>
                </select>
                <button type="button" class="pm-quitar px-2 py-1 rounded text-rose-600 hover:bg-rose-50 text-xs font-bold" title="Quitar método">×</button>
            </div>
            <div class="grid grid-cols-2 gap-1.5 pm-campos">
                <input type="text" class="pm-banco px-2.5 py-1.5 rounded border border-slate-300 bg-white text-xs text-slate-900" maxlength="80" placeholder="BCP / BBVA / Interbank">
                <input type="text" class="pm-numero px-2.5 py-1.5 rounded border border-slate-300 bg-white font-mono text-xs text-slate-900" maxlength="60" placeholder="N° Cuenta">
            </div>
            <input type="text" class="pm-cci w-full px-2.5 py-1.5 rounded border border-slate-300 bg-white font-mono text-xs text-slate-900" maxlength="20" inputmode="numeric" placeholder="CCI (20 dígitos, opcional)">
        `;

        const selTipo = row.querySelector('.pm-tipo');
        const inpBanco = row.querySelector('.pm-banco');
        const inpNum = row.querySelector('.pm-numero');
        const inpCci = row.querySelector('.pm-cci');
        const btnQuitar = row.querySelector('.pm-quitar');

        selTipo.value = tipoInit;
        inpBanco.value = m.banco || '';
        inpNum.value = m.numero || '';
        inpCci.value = m.cci || '';

        const ajustarCampos = () => {
            const t = selTipo.value;
            const esBilletera = t === 'yape' || t === 'plin';
            const esCodigo = t === 'codigo_pago';
            inpBanco.classList.toggle('hidden', esBilletera);
            inpCci.classList.toggle('hidden', esBilletera || esCodigo);
            inpNum.classList.toggle('col-span-2', esBilletera);
            inpBanco.placeholder = esCodigo ? 'Servicio / Entidad' : 'BCP / BBVA / Interbank';
            inpNum.placeholder = esBilletera ? 'Celular 9 dígitos (ej. 988940558)' : (esCodigo ? 'Código de pago' : 'N° Cuenta (solo dígitos/guiones)');
            inpNum.maxLength = esBilletera ? 9 : 40;
            inpNum.inputMode = esCodigo ? 'text' : 'numeric';
        };
        ajustarCampos();
        selTipo.onchange = ajustarCampos;
        inpNum.addEventListener('input', e => {
            const t = selTipo.value;
            if (t === 'yape' || t === 'plin') {
                e.target.value = e.target.value.replace(/\D/g, '').slice(0, 9);
            } else if (t === 'cuenta_bancaria') {
                e.target.value = e.target.value.replace(/[^\d\- ]/g, '').slice(0, 32);
            }
        });
        inpCci.addEventListener('input', e => {
            e.target.value = e.target.value.replace(/\D/g, '').slice(0, 20);
        });
        btnQuitar.onclick = () => row.remove();
        cont.append(row);
    }

    function leerMetodosForm() {
        const cont = el('prov-metodos-lista');
        if (!cont) return { metodos: [] };
        const metodos = [];
        const vistos = new Set();
        for (const row of cont.querySelectorAll('.prov-metodo-row')) {
            const tipo = row.querySelector('.pm-tipo')?.value || 'cuenta_bancaria';
            const banco = (row.querySelector('.pm-banco')?.value || '').trim();
            const numero = (row.querySelector('.pm-numero')?.value || '').trim();
            const cci = (row.querySelector('.pm-cci')?.value || '').replace(/\D/g, '').trim();
            if (!banco && !numero && !cci) continue;

            if (tipo === 'yape' || tipo === 'plin') {
                const cel = numero.replace(/\D/g, '');
                if (!/^9\d{8}$/.test(cel)) {
                    return { error: `${tipo === 'yape' ? 'Yape' : 'Plin'} requiere un celular peruano de 9 dígitos que empiece con 9.` };
                }
                const clave = `${tipo}:${cel}`;
                if (vistos.has(clave)) return { error: `El número ${cel} está repetido.` };
                vistos.add(clave);
                metodos.push({ tipo, banco: '', numero: cel, cci: '' });
                continue;
            }

            if (tipo === 'cuenta_bancaria') {
                if (banco.length < 2) return { error: 'Indica el nombre del banco (ej. BCP, BBVA, Interbank).' };
                if (!numero && !cci) return { error: `Ingresa el N° de cuenta o CCI para ${banco}.` };
                if (numero) {
                    const dig = numero.replace(/\D/g, '');
                    if (!/^[\d\- ]+$/.test(numero) || dig.length < 8 || dig.length > 24 || /^0+$/.test(dig)) {
                        return { error: `N° de cuenta inválido en ${banco} (debe tener entre 8 y 24 dígitos).` };
                    }
                }
                if (cci && (!/^\d{20}$/.test(cci) || /^0+$/.test(cci))) {
                    return { error: `El CCI en ${banco} debe tener exactamente 20 dígitos válidos.` };
                }
                const clave = `cta:${(numero || cci).replace(/\D/g, '')}`;
                if (vistos.has(clave)) return { error: `La cuenta ${numero || cci} está repetida.` };
                vistos.add(clave);
                metodos.push({ tipo, banco, numero, cci });
                continue;
            }

            if (tipo === 'codigo_pago') {
                if (numero.length < 3) return { error: 'El código de pago debe tener al menos 3 caracteres.' };
                metodos.push({ tipo, banco, numero, cci: '' });
                continue;
            }

            metodos.push({ tipo, banco, numero, cci });
        }
        return { metodos };
    }

    function llenarForm(p) {
        el('prov-form-id').value = p.id;
        el('prov-form-titulo').textContent = `Editar proveedor`;
        el('prov-ruc').value = p.ruc || '';
        el('prov-razon').value = p.razon_social || '';
        el('prov-comercial').value = p.nombre_comercial || '';
        el('prov-correo').value = p.correo || '';
        el('prov-telefono').value = p.telefono || '';

        const cont = el('prov-metodos-lista');
        if (cont) {
            cont.replaceChildren();
            const lista = Array.isArray(p.metodos_pago) && p.metodos_pago.length
                ? p.metodos_pago
                : ((p.banco || p.numero_cuenta || p.cci || p.codigo_pago_referencia)
                    ? [{ tipo: 'cuenta_bancaria', banco: p.banco, numero: p.numero_cuenta || p.codigo_pago_referencia, cci: p.cci }]
                    : [{}]);
            lista.forEach(m => agregarFilaMetodo(m));
        }

        el('btn-prov-cancelar').classList.remove('hidden');
        el('btn-prov-guardar').textContent = 'Actualizar proveedor';
    }

    function resetForm() {
        el('prov-form-id').value = '';
        el('prov-form-titulo').textContent = 'Nuevo proveedor';
        el('form-proveedor-admin')?.reset();
        const cont = el('prov-metodos-lista');
        if (cont) {
            cont.replaceChildren();
            agregarFilaMetodo();
        }
        el('btn-prov-cancelar')?.classList.add('hidden');
        if (el('btn-prov-guardar')) el('btn-prov-guardar').textContent = 'Guardar proveedor';
    }

    async function cargar() {
        const esGerente = document.body.dataset.rol === 'gerente';
        el('form-proveedor')?.parentElement?.classList.toggle('hidden', !esGerente);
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
        el('btn-prov-add-metodo')?.addEventListener('click', () => agregarFilaMetodo());
        if (el('prov-metodos-lista') && !el('prov-metodos-lista').children.length) {
            agregarFilaMetodo();
        }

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

        const form = el('form-proveedor-admin');
        if (form) {
            form.onsubmit = async (e) => {
                e.preventDefault();
                const ruc = el('prov-ruc').value.trim();
                if (!esDocProvValido(ruc)) {
                    return Toast.error('Documento inválido. Ingresa un DNI (8 dígitos) o un RUC SUNAT válido (11 dígitos).');
                }
                const lectura = leerMetodosForm();
                if (lectura.error) return Toast.error(lectura.error);

                const id = el('prov-form-id').value;
                const payload = {
                    ruc,
                    razon_social: el('prov-razon').value.trim(),
                    nombre_comercial: el('prov-comercial').value.trim(),
                    correo: el('prov-correo').value.trim(),
                    telefono: el('prov-telefono').value.trim(),
                    metodos_pago: lectura.metodos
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
