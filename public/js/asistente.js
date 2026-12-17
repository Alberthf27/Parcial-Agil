function horaLima() {
    return new Date(Date.now() - 5 * 3600000).toISOString();
}

// asistente.js - Módulo de Gestión Operativa del Asistente

function validarDocIdentidad(doc) {
    if (!doc || doc.trim() === '') return { valido: false, mensaje: 'Debe ingresar el RUC o DNI del beneficiario.' };
    const limpio = doc.trim();
    if (!/^\d+$/.test(limpio)) return { valido: false, mensaje: 'El RUC o DNI debe contener únicamente dígitos numéricos.' };
    if (limpio.length === 8) return { valido: true, tipo: 'DNI' };
    if (limpio.length === 11) {
        if (!/^(10|15|16|17|20)\d{9}$/.test(limpio)) {
            return { valido: false, mensaje: 'RUC inválido. Los RUC en Perú deben iniciar con 10, 15, 16, 17 o 20.' };
        }
        return { valido: true, tipo: 'RUC' };
    }
    return { valido: false, mensaje: 'El documento debe tener 8 dígitos (DNI) o 11 dígitos (RUC).' };
}

function validarAnioCoherente(fechaStr) {
    if (!fechaStr) return false;
    const y = parseInt(fechaStr.split('-')[0], 10);
    return !isNaN(y) && y >= 2020 && y <= 2035;
}

function esModoRecurrenteCrear() {
    const recRadio = document.getElementById('crear-prog-recurrente');
    const cat = document.getElementById('crear-categoria')?.value;
    return Boolean(recRadio && recRadio.checked && cat !== 'prestamo');
}

function mostrarIdentidad(modo, tipo, item = {}) {
    const visible = Documento.numerado(tipo);
    const grupo = document.getElementById(modo + '-identidad');
    const opcional = modo === 'crear' && esModoRecurrenteCrear();
    grupo.classList.toggle('hidden', !visible);
    for (const campo of ['serie','numero']) {
        const input = document.getElementById(modo + '-' + campo);
        input.disabled = !visible;
        input.required = visible && !opcional;
        if (item[campo] !== undefined || Object.keys(item).length === 0) {
            input.value = item[campo] || '';
        }
    }
    document.getElementById(modo + '-serie').placeholder =
        tipo === 'Boleta de Venta' ? 'B001' : tipo === 'Recibo por Honorarios' ? 'E001' : 'F001';
    avisoProveedor(modo);
}

function leerIdentidad(modo, tipo, ruc) {
    const grupo = document.getElementById(modo + '-identidad');
    const [serie, numero] = grupo.querySelectorAll('input');
    const opcional = modo === 'crear' && esModoRecurrenteCrear();
    if (opcional && !serie.value.trim() && !numero.value.trim()) {
        return { serie: null, numero: null, confirmar_razon_social: document.getElementById(modo + '-confirmar-ruc').checked };
    }
    const identidad = Documento.validar(tipo, ruc, serie.disabled ? null : serie.value,
        numero.disabled ? null : numero.value);
    return {...identidad, confirmar_razon_social:document.getElementById(modo + '-confirmar-ruc').checked};
}

function avisoProveedor(modo, respuesta) {
    const alerta = document.getElementById(modo + '-alerta-ruc');
    const check = alerta.querySelector('input');
    check.checked = false;
    check.required = Boolean(respuesta);
    alerta.classList.toggle('hidden', !respuesta);
    if (respuesta) {
        alerta.querySelector('span').textContent = 'Este RUC figura como «' + respuesta.proveedor +
            '». Confirmo que revisé la nueva razón social y deseo continuar.';
        check.focus();
    }
}

window.AsistenteModule = {
    obligaciones: [],
    paginaActual: 1,
    ITEMS_POR_PAGINA: 15,

    init: async () => {

        AsistenteModule.paginaActual = 1;
        document.getElementById('buscador-asistente').value = '';
        document.getElementById('filtro-categoria-asistente').value = 'todas';
        const selMes = document.getElementById('filtro-mes-asistente');
        const selAnio = document.getElementById('filtro-anio-asistente');
        const hoy = horaLima();
        configurarPeriodo(selAnio, selMes, false);
        selMes.value = String(Number(hoy.slice(5, 7)));
        selAnio.value = hoy.slice(0, 4);
        document.getElementById('filtro-estado-asistente').value = 'todos';

        document.getElementById('btn-open-modal-crear').classList.remove('hidden');
        AsistenteModule.bindEvents();
        await AsistenteModule.cargarObligaciones();
    },

    bindEvents: () => {
        if (AsistenteModule.eventsBound) return;
        AsistenteModule.eventsBound = true;
        // Filtros y Buscador en tiempo real
        const filtroMes = document.getElementById('filtro-mes-asistente');
        const filtroAnio = document.getElementById('filtro-anio-asistente');
        const filtroCat = document.getElementById('filtro-categoria-asistente');
        const filtroEst = document.getElementById('filtro-estado-asistente');
        const btnRefresh = document.getElementById('btn-refresh-asistente');
        const mesActualLima = () => {
            const ahoraLima = new Date(Date.now() - 5 * 3600000);
            return `${ahoraLima.getUTCFullYear()}-${String(ahoraLima.getUTCMonth() + 1).padStart(2, '0')}`;
        };
        const inputMesPdfOblig = document.getElementById('mes-pdf-obligaciones');
        if (inputMesPdfOblig && !inputMesPdfOblig.value) inputMesPdfOblig.value = mesActualLima();

        const obtenerParamsReporte = (usarFiltroObligaciones = false) => {
            let periodo = mesActualLima();
            let filtro = 'todo';
            if (usarFiltroObligaciones) {
                const mesPdf = document.getElementById('mes-pdf-obligaciones')?.value;
                if (mesPdf && /^\d{4}-\d{2}$/.test(mesPdf)) {
                    periodo = mesPdf;
                } else {
                    const a = document.getElementById('filtro-anio-asistente')?.value;
                    const m = document.getElementById('filtro-mes-asistente')?.value;
                    if (a && a !== 'todos' && m && m !== 'todos') periodo = `${a}-${String(m).padStart(2, '0')}`;
                }
                filtro = document.getElementById('filtro-pdf-obligaciones')?.value || 'todo';
            } else {
                const mesPagados = document.getElementById('filtro-mes-pagados')?.value;
                if (mesPagados && /^\d{4}-\d{2}$/.test(mesPagados)) periodo = mesPagados;
                filtro = document.getElementById('filtro-pdf-pagados')?.value || 'todo';
            }
            return { mes: periodo, filtro };
        };
        const abrirReporteMensual = (usarFiltroObligaciones = false) => {
            const { mes, filtro } = obtenerParamsReporte(usarFiltroObligaciones);
            window.open(`/api/deudas/mensual?mes=${encodeURIComponent(mes)}&filtro=${encodeURIComponent(filtro)}`, '_blank', 'noopener');
        };
        const enviarReporteMensual = async (btn, usarFiltroObligaciones = false) => {
            const { mes, filtro } = obtenerParamsReporte(usarFiltroObligaciones);
            await window.conCarga(btn, 'Enviando...', async () => {
                try {
                    const r = await fetch('/api/deudas/enviar', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ mes, filtro })
                    });
                    const data = await r.json().catch(() => ({}));
                    if (!r.ok || !data.ok) throw new Error(data.mensaje || 'No se pudo enviar el reporte mensual.');
                    window.Toast.success(`Reporte mensual ${mes} enviado a ${data.destinatario}.`);
                } catch (err) {
                    window.Toast.error(err.message);
                }
            });
        };
        const btnReporteMensual = document.getElementById('btn-reporte-mensual-asistente');
        if (btnReporteMensual) btnReporteMensual.onclick = () => abrirReporteMensual(false);
        const btnReporteOblig = document.getElementById('btn-reporte-mensual-obligaciones');
        if (btnReporteOblig) btnReporteOblig.onclick = () => abrirReporteMensual(true);
        const btnEnviarOblig = document.getElementById('btn-enviar-reporte-obligaciones');
        if (btnEnviarOblig) btnEnviarOblig.onclick = () => enviarReporteMensual(btnEnviarOblig, true);
        const btnEnviarPagados = document.getElementById('btn-enviar-reporte-pagados');
        if (btnEnviarPagados) btnEnviarPagados.onclick = () => enviarReporteMensual(btnEnviarPagados, false);
        const btnMenuToggle = document.getElementById('btn-nuevo-menu-toggle');
        const menuNuevo = document.getElementById('menu-nuevo-opciones');
        if (btnMenuToggle && menuNuevo) {
            btnMenuToggle.onclick = (e) => {
                e.stopPropagation();
                const abierto = !menuNuevo.classList.toggle('hidden');
                btnMenuToggle.setAttribute('aria-expanded', String(abierto));
            };
            document.addEventListener('click', (e) => {
                if (!menuNuevo.classList.contains('hidden') && !e.target.closest('#split-nuevo-wrap')) {
                    menuNuevo.classList.add('hidden');
                    btnMenuToggle.setAttribute('aria-expanded', 'false');
                }
            });
            document.getElementById('btn-open-modal-importar')?.addEventListener('click', () => {
                menuNuevo.classList.add('hidden');
                btnMenuToggle.setAttribute('aria-expanded', 'false');
            });
        }
        const buscador = document.getElementById('buscador-asistente');
        // Evitar que el navegador convierta un dato pegado en otro número válido.
        for (const id of ['crear-ruc','editar-ruc','pagar-nro-operacion']) {
            const campo = document.getElementById(id);
            campo.addEventListener('paste', e => {
                const valor = e.clipboardData.getData('text');
                if (!/^\d+$/.test(valor) || campo.value.length + valor.length -
                    (campo.selectionEnd - campo.selectionStart) > campo.maxLength) {
                    e.preventDefault();
                    window.Toast.warning('Revisa el número. Pega solo dígitos y respeta la longitud del campo.');
                }
            });
        }
        const inputCrearRuc = document.getElementById('crear-ruc');
        const inputEditarRuc = document.getElementById('editar-ruc');
        const soloDigitosRuc = (e) => { e.target.value = e.target.value.replace(/\D/g, '').slice(0, 11); };
        if (inputCrearRuc) inputCrearRuc.addEventListener('input', soloDigitosRuc);
        if (inputEditarRuc) inputEditarRuc.addEventListener('input', soloDigitosRuc);

        // Bloqueo de letra 'e', 'E', '+' y '-' en campos de monto
        const blockInvalidAmountKeys = (e) => {
            if (['e', 'E', '+', '-'].includes(e.key)) {
                e.preventDefault();
            }
        };
        const inputCrearMonto = document.getElementById('crear-monto');
        const inputEditarMonto = document.getElementById('editar-monto');
        if (inputCrearMonto) inputCrearMonto.addEventListener('keydown', blockInvalidAmountKeys);
        if (inputEditarMonto) inputEditarMonto.addEventListener('keydown', blockInvalidAmountKeys);

        // Sanitización de N° Operación (solo dígitos)
        for (const id of ['crear-monto','editar-monto','crear-interes','crear-num-cuotas']) {
            const input = document.getElementById(id);
            input.addEventListener('input', () => {
                input.setCustomValidity(/[eE+\-]/.test(input.value) ? 'Usa números sin signos ni exponentes.' : '');
            });
        }
        const inputNroOp = document.getElementById('pagar-nro-operacion');
        if (inputNroOp) {
            inputNroOp.addEventListener('input', (e) => {
                e.target.value = e.target.value.replace(/\D/g, '').slice(0, 12);
            });
        }


        const resetYcargar = () => {
            configurarPeriodo(filtroAnio, filtroMes, filtroEst.value === 'pagado');
            AsistenteModule.paginaActual = 1;
            AsistenteModule.cargarObligaciones();
        };

        const filtroModo = document.getElementById('filtro-modo-asistente');
        if (filtroModo) filtroModo.onchange = resetYcargar;
        filtroMes.onchange = () => {
            if (filtroMes.value !== 'todos' && filtroAnio.value === 'todos') {
                filtroAnio.value = horaLima().slice(0, 4);
            }
            resetYcargar();
        };
        filtroAnio.onchange = () => {
            resetYcargar();
        };
        if (filtroCat) filtroCat.onchange = resetYcargar;
        filtroEst.onchange = () => {
            resetYcargar();
        };
        if (btnRefresh) {
            btnRefresh.onclick = async () => {
                btnRefresh.disabled = true;
                btnRefresh.querySelectorAll('svg, i').forEach(el => el.classList.add('animate-spin'));
                try {
                    configurarPeriodo(filtroAnio, filtroMes, filtroEst.value === 'pagado');
                    AsistenteModule.paginaActual = 1;
                    await AsistenteModule.cargarObligaciones();
                    window.Toast?.info('Obligaciones actualizadas.');
                } finally {
                    btnRefresh.querySelectorAll('svg, i').forEach(el => el.classList.remove('animate-spin'));
                    btnRefresh.disabled = false;
                }
            };
        }

        if (buscador) {
            let timeoutId = null;
            buscador.oninput = () => {
                clearTimeout(timeoutId);
                timeoutId = setTimeout(() => {
                    AsistenteModule.paginaActual = 1;
                    AsistenteModule.cargarObligaciones();
                }, 200);
            };
        }

        // Paginación
        const btnPrev = document.getElementById('btn-prev-asistente');
        const btnNext = document.getElementById('btn-next-asistente');
        if (btnPrev) {
            btnPrev.onclick = () => {
                if (AsistenteModule.paginaActual > 1) {
                    AsistenteModule.paginaActual--;
                    AsistenteModule.renderTabla();
                }
            };
        }
        if (btnNext) {
            btnNext.onclick = () => {
                const total = AsistenteModule.obligaciones.length;
                const maxPag = Math.ceil(total / AsistenteModule.ITEMS_POR_PAGINA) || 1;
                if (AsistenteModule.paginaActual < maxPag) {
                    AsistenteModule.paginaActual++;
                    AsistenteModule.renderTabla();
                }
            };
        }

        // Modal Crear Obligación
        const btnOpenCrear = document.getElementById('btn-open-modal-crear');
        const modalCrear = document.getElementById('modal-crear-obligacion');
        const formCrear = document.getElementById('form-crear-obligacion');
        const selectCatCrear = document.getElementById('crear-categoria');
        const containerCuota = document.getElementById('container-cuota-prestamo');

        // Controles de Amortización de Préstamos
        const modManual = document.getElementById('modalidad-manual');
        const modAuto = document.getElementById('modalidad-auto');
        const subManual = document.getElementById('subcontainer-cuota-manual');
        const subAuto = document.getElementById('subcontainer-cuota-auto');
        const inputMonto = document.getElementById('crear-monto');
        const inputInteres = document.getElementById('crear-interes');
        const inputNumCuotas = document.getElementById('crear-num-cuotas');
        const displayMontoCuota = document.getElementById('display-monto-cuota');
        const calcCapital = document.getElementById('calc-prestamo-capital');
        const calcTasaLbl = document.getElementById('calc-prestamo-tasa-lbl');
        const calcInteres = document.getElementById('calc-prestamo-interes');
        const calcTotal = document.getElementById('calc-prestamo-total');
        const calcDiaMesPreview = document.getElementById('calc-dia-mes-preview');
        const inputEmision = document.getElementById('crear-emision');
        const inputVencimiento = document.getElementById('crear-vencimiento');
        const lblEmision = document.getElementById('lbl-crear-emision');
        const lblVencimiento = document.getElementById('lbl-crear-vencimiento');
        const avisoCrear = document.getElementById('crear-aviso-inline');

        const mostrarAvisoCrear = (msg, tipo = 'warning') => {
            if (!avisoCrear) return;
            avisoCrear.className = tipo === 'error'
                ? 'p-2 rounded border text-xs font-medium flex items-center gap-2 bg-rose-50 text-rose-800 border-rose-300'
                : 'p-2 rounded border text-xs font-medium flex items-center gap-2 bg-amber-50 text-amber-800 border-amber-300';
            avisoCrear.innerHTML = `<i data-lucide="alert-triangle" class="w-4 h-4 shrink-0"></i><span>${msg}</span>`;
            avisoCrear.classList.remove('hidden');
            if (window.lucide) window.lucide.createIcons();
        };

        const ocultarAvisoCrear = () => {
            if (avisoCrear) avisoCrear.classList.add('hidden');
        };

        const selectTipoInteres = document.getElementById('crear-tipo-interes');
        const actualizarSimuladorPrestamo = () => {
            if (selectCatCrear.value !== 'prestamo') return;

            const monto = parseFloat(inputMonto.value) || 0;
            const tasa = parseFloat(inputInteres.value) || 0;
            const cuotas = Math.max(1, Math.min(60, parseInt(inputNumCuotas.value, 10) || 1));
            const tipoInteres = selectTipoInteres ? selectTipoInteres.value : 'simple';

            const capitalCents = Math.round(monto * 100);
            if (!Number.isSafeInteger(capitalCents) || tasa < 0 || tasa > 100) return;
            const {total: totalCents, minimo, resto} = calcularPrestamo(capitalCents, tasa, tipoInteres, cuotas);

            const totalDeuda = totalCents / 100;
            const interesCalculado = Math.max(0, (totalCents - capitalCents) / 100);
            const cuotaBase = 'S/ ' + (minimo / 100).toFixed(2);

            if (calcCapital) calcCapital.textContent = `S/ ${monto.toFixed(2)}`;
            if (calcTasaLbl) calcTasaLbl.textContent = tasa + '% ' + (tipoInteres === 'compuesto' ? 'TEM' : tipoInteres === 'simple_mensual' ? 'mensual' : 'total');
            if (calcInteres) calcInteres.textContent = `+ S/ ${interesCalculado.toFixed(2)}`;
            if (calcTotal) calcTotal.textContent = `S/ ${totalDeuda.toFixed(2)}`;
            const cuotaPrincipal = ((minimo + (resto > 0 ? 1 : 0)) / 100).toFixed(2);
            if (displayMontoCuota) displayMontoCuota.textContent = `S/ ${cuotaPrincipal}`;

            if (inputEmision && inputEmision.value && calcDiaMesPreview) {
                const dia = inputEmision.value.split('-')[2] || '--';
                calcDiaMesPreview.textContent = dia;
            }

            const tbodyCrono = document.getElementById('tabla-cronograma-prestamo');
            if (tbodyCrono) {
                tbodyCrono.replaceChildren();
                const fechaBase = inputEmision?.value || horaLima().slice(0, 10);
                const [y0, m0, d0] = fechaBase.split('-').map(Number);
                for (let i = 0; i < cuotas; i++) {
                    const montoCents = minimo + (i < resto ? 1 : 0);
                    const targetMonthIdx = (m0 - 1) + i;
                    const yr = y0 + Math.floor(targetMonthIdx / 12);
                    const mo = (targetMonthIdx % 12) + 1;
                    const ultimoDia = new Date(yr, mo, 0).getDate();
                    const dy = Math.min(d0 || 1, ultimoDia);
                    const fechaStr = `${String(dy).padStart(2, '0')}-${String(mo).padStart(2, '0')}-${yr}`;

                    const tr = document.createElement('tr');
                    const tdNum = document.createElement('td');
                    tdNum.className = 'px-2 py-1 font-medium text-slate-700';
                    tdNum.textContent = `Cuota ${i + 1} de ${cuotas}`;
                    const tdFec = document.createElement('td');
                    tdFec.className = 'px-2 py-1 font-mono text-slate-600';
                    tdFec.textContent = fechaStr;
                    const tdImp = document.createElement('td');
                    tdImp.className = 'px-2 py-1 font-mono font-semibold text-right text-slate-900';
                    tdImp.textContent = `S/ ${(montoCents / 100).toFixed(2)}`;
                    tr.append(tdNum, tdFec, tdImp);
                    tbodyCrono.append(tr);
                }
            }
        };

        if (inputMonto) inputMonto.addEventListener('input', actualizarSimuladorPrestamo);
        if (inputInteres) inputInteres.addEventListener('input', actualizarSimuladorPrestamo);
        if (inputNumCuotas) inputNumCuotas.addEventListener('input', actualizarSimuladorPrestamo);
        if (selectTipoInteres) selectTipoInteres.addEventListener('change', actualizarSimuladorPrestamo);

        if (modManual && modAuto) {
            modManual.onchange = () => {
                if (modManual.checked) {
                    inputInteres.disabled = selectTipoInteres.disabled = true;
                    subManual.classList.remove('hidden');
                    subAuto.classList.add('hidden');
                    inputVencimiento.disabled = false;
                }
            };
            modAuto.onchange = () => {
                if (modAuto.checked) {
                    inputInteres.disabled = selectTipoInteres.disabled = false;
                    subManual.classList.add('hidden');
                    subAuto.classList.remove('hidden');
                    inputVencimiento.disabled = true;
                    actualizarSimuladorPrestamo();
                }
            };
        }

        // Validación reactiva de fechas (permite registrar deudas con vencimiento pasado respecto al registro)
        const validarFechasReactivo = () => {
            ocultarAvisoCrear();
            return true;
        };

        if (inputEmision) {
            inputEmision.addEventListener('change', () => {
                validarFechasReactivo();
                actualizarSimuladorPrestamo();
            });
        }
        if (inputVencimiento) {
            inputVencimiento.addEventListener('change', validarFechasReactivo);
        }

        const selectorTipo = document.getElementById('crear-tipo-comprobante');
        const containerProv = document.getElementById('container-crear-proveedor');
        const selectProv = document.getElementById('crear-proveedor-id');
        const containerProg = document.getElementById('container-programacion');
        const radioProgUnico = document.getElementById('crear-prog-unico');
        const radioProgRec = document.getElementById('crear-prog-recurrente');
        const containerRec = document.getElementById('container-recurrente');
        const selectFrecuencia = document.getElementById('crear-frecuencia');
        const inputPeriodos = document.getElementById('crear-periodos');
        const previewRec = document.getElementById('crear-recurrente-preview');

        let proveedoresActivosCrear = [];

        const cargarProveedoresSelect = async () => {
            if (!selectProv) return;
            proveedoresActivosCrear = window.ProveedoresModule?.cargarActivos
                ? await window.ProveedoresModule.cargarActivos(true)
                : [];
            selectProv.replaceChildren(new Option('— Ingresar manualmente —', ''));
            for (const p of proveedoresActivosCrear) {
                const docTag = String(p.ruc || '').length === 8 ? 'DNI' : 'RUC';
                const label = `${p.razon_social} · ${docTag} ${p.ruc}${p.banco ? ` (${p.banco})` : ''}`;
                selectProv.add(new Option(label, String(p.id)));
            }
        };

        const sumarMesesCliente = (iso, offset) => {
            if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return '';
            const [y, m, d] = iso.split('-').map(Number);
            const base = new Date(Date.UTC(y, (m - 1) + offset, 1));
            const ty = base.getUTCFullYear();
            const tm = base.getUTCMonth();
            const ultimo = new Date(Date.UTC(ty, tm + 1, 0)).getUTCDate();
            return new Date(Date.UTC(ty, tm, Math.min(d, ultimo))).toISOString().slice(0, 10);
        };

        const actualizarPreviewRecurrente = () => {
            if (!previewRec || !esModoRecurrenteCrear()) return;
            const freq = selectFrecuencia?.value || 'mensual';
            const salto = freq === 'trimestral' ? 3 : freq === 'bimestral' ? 2 : 1;
            const periodos = Math.min(12, Math.max(2, parseInt(inputPeriodos?.value, 10) || 2));
            const monto = parseFloat(inputMonto?.value) || 0;
            const f1 = inputVencimiento?.value || '';
            const fn = f1 ? sumarMesesCliente(f1, (periodos - 1) * salto) : '';
            previewRec.textContent = f1
                ? `${periodos} cuotas (${freq}) · Del ${formatFechaDDMMAA(f1)} al ${formatFechaDDMMAA(fn)} · S/ ${monto.toFixed(2)} c/u`
                : `${periodos} cuotas (${freq})`;
        };

        const actualizarVistaProgramacion = () => {
            const esPrestamo = selectCatCrear?.value === 'prestamo';
            if (containerProg) containerProg.classList.toggle('hidden', esPrestamo);
            const esRec = !esPrestamo && Boolean(radioProgRec?.checked);
            if (containerRec) containerRec.classList.toggle('hidden', !esRec);
            if (selectorTipo) mostrarIdentidad('crear', selectorTipo.value, {
                serie: document.getElementById('crear-serie')?.value,
                numero: document.getElementById('crear-numero')?.value
            });
            actualizarPreviewRecurrente();
        };

        if (selectProv) {
            selectProv.onchange = () => {
                const pid = Number(selectProv.value);
                const prov = proveedoresActivosCrear.find(p => Number(p.id) === pid);
                if (prov) {
                    document.getElementById('crear-beneficiario').value = prov.razon_social;
                    document.getElementById('crear-ruc').value = prov.ruc;
                    if (String(prov.ruc || '').length === 8 && selectorTipo && Documento.numerado(selectorTipo.value)) {
                        selectorTipo.value = 'Recibo Servicios Públicos';
                        mostrarIdentidad('crear', selectorTipo.value);
                    }
                    avisoProveedor('crear');
                }
            };
        }

        if (radioProgUnico) radioProgUnico.onchange = actualizarVistaProgramacion;
        if (radioProgRec) radioProgRec.onchange = actualizarVistaProgramacion;
        if (selectFrecuencia) selectFrecuencia.onchange = actualizarPreviewRecurrente;
        if (inputPeriodos) inputPeriodos.addEventListener('input', actualizarPreviewRecurrente);
        if (inputMonto) inputMonto.addEventListener('input', actualizarPreviewRecurrente);
        if (inputVencimiento) inputVencimiento.addEventListener('change', actualizarPreviewRecurrente);

        const consultarDocCrear = async (silencioso = false) => {
            const num = (document.getElementById('crear-ruc')?.value || '').replace(/\D/g, '');
            const estadoEl = document.getElementById('crear-ruc-estado');
            if (num.length !== 8 && num.length !== 11) {
                if (!silencioso) window.Toast.warning('Ingresa 8 dígitos (DNI) u 11 dígitos (RUC) para buscar.');
                return;
            }
            const btn = document.getElementById('btn-buscar-crear-ruc');
            if (btn) btn.disabled = true;
            if (estadoEl) {
                estadoEl.textContent = num.length === 11 ? 'Consultando SUNAT...' : 'Consultando RENIEC...';
                estadoEl.className = 'text-[10px] text-slate-500 mt-0.5';
            }
            try {
                const res = await API.consultarDocumento(num);
                if (res.ok && res.nombre) {
                    document.getElementById('crear-beneficiario').value = res.nombre;
                    if (res.proveedor_id && selectProv) {
                        selectProv.value = String(res.proveedor_id);
                    }
                    if (res.tipo === 'DNI' && selectorTipo && Documento.numerado(selectorTipo.value)) {
                        selectorTipo.value = 'Recibo Servicios Públicos';
                        mostrarIdentidad('crear', selectorTipo.value);
                    }
                    avisoProveedor('crear');
                    const extra = [res.estado, res.condicion].filter(Boolean).join(' · ');
                    if (estadoEl) {
                        estadoEl.textContent = `✓ ${res.fuente.toUpperCase()}${extra ? ` · ${extra}` : ''}`;
                        estadoEl.className = 'text-[10px] font-semibold text-emerald-700 mt-0.5';
                    }
                    if (!silencioso) window.Toast.success(`Completado (${res.fuente.toUpperCase()}).`);
                } else {
                    if (estadoEl) {
                        estadoEl.textContent = silencioso ? '' : (res.mensaje || 'Sin resultados.');
                        estadoEl.className = 'text-[10px] text-amber-700 mt-0.5';
                    }
                    if (!silencioso) window.Toast.warning(res.mensaje || 'No se encontraron datos.');
                }
            } catch {
                if (estadoEl) estadoEl.textContent = '';
                if (!silencioso) window.Toast.error('Error al consultar documento.');
            } finally {
                if (btn) btn.disabled = false;
            }
        };

        const btnBuscarCrearRuc = document.getElementById('btn-buscar-crear-ruc');
        if (btnBuscarCrearRuc) btnBuscarCrearRuc.onclick = () => consultarDocCrear(false);

        selectorTipo.onchange = () => mostrarIdentidad('crear', selectorTipo.value);
        for (const modo of ['crear','editar']) {
            for (const campo of ['ruc','beneficiario']) {
                document.getElementById(modo + '-' + campo).addEventListener('input', () => {
                    avisoProveedor(modo);
                    if (modo === 'crear' && campo === 'ruc') {
                        const rucVal = document.getElementById('crear-ruc').value.trim();
                        const estEl = document.getElementById('crear-ruc-estado');
                        if (estEl) estEl.textContent = '';
                        if (selectProv && selectProv.value) {
                            const prov = proveedoresActivosCrear.find(p => String(p.id) === selectProv.value);
                            if (!prov || prov.ruc !== rucVal) selectProv.value = '';
                        }
                        const benefVacio = !document.getElementById('crear-beneficiario').value.trim();
                        if (benefVacio && (rucVal.length === 8 || rucVal.length === 11)) {
                            consultarDocCrear(true);
                        }
                    }
                });
            }
        }

        if (btnOpenCrear) {
            btnOpenCrear.onclick = async () => {
                formCrear.reset();
                Desglose.crear.abrir();
                const hoyStr = horaLima().slice(0,10);
                inputEmision.max = hoyStr;
                document.getElementById('crear-emision').value = hoyStr;
                document.getElementById('crear-vencimiento').value = hoyStr;
                document.getElementById('crear-vencimiento').disabled = false;
                containerCuota.classList.add('hidden');
                subManual.classList.remove('hidden');
                subAuto.classList.add('hidden');
                modManual.checked = true;
                inputInteres.disabled = selectTipoInteres.disabled = true;
                if (radioProgUnico) radioProgUnico.checked = true;
                if (containerRec) containerRec.classList.add('hidden');
                if (containerProv) containerProv.classList.toggle('hidden', selectCatCrear.value !== 'proveedores');
                mostrarIdentidad('crear', selectorTipo.value);
                actualizarVistaProgramacion();
                ocultarAvisoCrear();
                modalCrear.classList.remove('hidden');
                if (selectCatCrear.value === 'proveedores') await cargarProveedoresSelect();
            };
        }

        if (selectCatCrear) {
            selectCatCrear.onchange = async (e) => {
                const tipoComp = document.getElementById('crear-tipo-comprobante');
                ocultarAvisoCrear();

                if (containerProv) containerProv.classList.toggle('hidden', e.target.value !== 'proveedores');
                if (selectProv && e.target.value !== 'proveedores') selectProv.value = '';

                if (e.target.value === 'prestamo') {
                    containerCuota.classList.remove('hidden');
                    if (radioProgUnico) radioProgUnico.checked = true;
                    if (lblEmision) lblEmision.textContent = 'Fecha Préstamo';
                    if (lblVencimiento) lblVencimiento.textContent = 'Primer Vcto.';
                    if (tipoComp) tipoComp.value = 'Liquidación de Crédito';
                    inputVencimiento.disabled = modAuto.checked;
                    actualizarSimuladorPrestamo();
                } else {
                    containerCuota.classList.add('hidden');
                    inputVencimiento.disabled = false;
                    if (lblEmision) lblEmision.textContent = 'F. Emisión';
                    if (lblVencimiento) lblVencimiento.textContent = 'F. Vencimiento';

                    if (e.target.value === 'impuesto') {
                        if (tipoComp) tipoComp.value = 'Declaración Jurada PDT';
                    } else if (e.target.value === 'servicio') {
                        if (tipoComp) tipoComp.value = 'Recibo Servicios Públicos';
                    } else {
                        if (tipoComp) tipoComp.value = 'Factura Electrónica';
                    }
                }
                mostrarIdentidad('crear', tipoComp.value);
                actualizarVistaProgramacion();
                if (e.target.value === 'proveedores') await cargarProveedoresSelect();
            };
        }

        if (formCrear) {
            formCrear.onsubmit = async (e) => {
                e.preventDefault();

                if (!validarFechasReactivo()) return;

                const categoria = document.getElementById('crear-categoria').value;
                const tipo_comprobante = document.getElementById('crear-tipo-comprobante').value;
                const descripcion = document.getElementById('crear-descripcion').value.trim();
                const beneficiario = document.getElementById('crear-beneficiario').value.trim();
                const ruc_beneficiario = document.getElementById('crear-ruc').value.trim();
                const monto = document.getElementById('crear-monto').value;
                const fecha_emision = document.getElementById('crear-emision').value;
                let fecha_vencimiento = document.getElementById('crear-vencimiento').value;

                const docCheck = validarDocIdentidad(ruc_beneficiario);
                if (!docCheck.valido) {
                    mostrarAvisoCrear(docCheck.mensaje, 'error');
                    return;
                }

                if (!validarAnioCoherente(fecha_emision) || (!inputVencimiento.disabled && !validarAnioCoherente(fecha_vencimiento))) {
                    mostrarAvisoCrear('Las fechas deben tener un año válido de 4 dígitos entre 2020 y 2035.', 'error');
                    return;
                }

                const esAutoCuotas = categoria === 'prestamo' && modAuto.checked;
                const esRecurrente = esModoRecurrenteCrear();
                const tasa_interes = parseFloat(inputInteres.value) || 0;
                const num_cuotas = parseInt(inputNumCuotas.value, 10) || 1;
                const cuota_info = categoria === 'prestamo' && !esAutoCuotas ? document.getElementById('crear-cuota').value.trim() : null;
                const proveedor_id = categoria === 'proveedores' && selectProv?.value ? Number(selectProv.value) : null;

                if (esAutoCuotas) {
                    fecha_vencimiento = fecha_emision;
                }

                const identidad = leerIdentidad('crear', tipo_comprobante, ruc_beneficiario);
                if (identidad.error) return mostrarAvisoCrear(identidad.error, 'error');
                const btnCrear = formCrear.querySelector('button[type="submit"]');
                await window.conCarga(btnCrear, 'Guardando...', async () => {
                    try {
                        const payload = {
                            detalles:Desglose.crear.leer(),
                            ...identidad,
                            categoria,
                            tipo_comprobante,
                            descripcion,
                            beneficiario,
                            ruc_beneficiario,
                            proveedor_id,
                            tipo_programacion: esRecurrente ? 'recurrente' : 'unico',
                            ...(esRecurrente ? {
                                frecuencia: selectFrecuencia?.value || 'mensual',
                                cantidad_periodos: parseInt(inputPeriodos?.value, 10) || 2
                            } : {}),
                            monto,
                            fecha_emision,
                            fecha_vencimiento,
                            cuota_info,
                            generar_cuotas: esAutoCuotas,
                            num_cuotas,
                            tasa_interes: esAutoCuotas ? tasa_interes : 0,
                            tipo_interes: categoria === 'prestamo' && selectTipoInteres ? selectTipoInteres.value : 'simple'
                        };
                        const res = await API.crearObligacion(payload);

                        if (res.confirmar_razon_social) return avisoProveedor('crear',res);
                        if (res.ok) {
                            modalCrear.classList.add('hidden');
                            window.Toast.success(res.mensaje || 'Obligación registrada con éxito en el sistema.');
                            await AsistenteModule.cargarObligaciones();
                        } else {
                            mostrarAvisoCrear(res.mensaje || 'Error al registrar la obligación.', 'error');
                        }
                    } catch (err) {
                        mostrarAvisoCrear('Error de conexión con el servidor.', 'error');
                    }
                });
            };
        }

        // Modal Registrar Pago con Método de Pago y Doble Verificación en 1 Paso
        const modalPagar = document.getElementById('modal-pagar-obligacion');
        const formPagar = document.getElementById('form-pagar-obligacion');
        const inputArchivo = document.getElementById('pagar-archivo');
        const previewPlaceholder = document.getElementById('preview-placeholder');
        const previewContainer = document.getElementById('preview-container');
        const previewImg = document.getElementById('preview-img');
        const previewFilename = document.getElementById('preview-filename');
        const checkDeclaracion = document.getElementById('pagar-declaracion-responsabilidad');
        const btnSubmitPago = document.getElementById('btn-submit-pago');

        if (inputArchivo) {
            inputArchivo.onchange = (e) => {
                const file = e.target.files[0];
                checkDeclaracion.checked = false;
                previewPlaceholder.classList.remove('hidden');
                previewContainer.classList.add('hidden');
                if (file && (!file.size || file.size > 10*1024*1024 || !/\.(jpe?g|png|webp|pdf)$/i.test(file.name))) {
                    inputArchivo.value = '';
                    window.Toast.warning('Usa JPG, PNG, WEBP o PDF no vacío de hasta 10 MB.');
                    return;
                }
                if (file) {
                    previewPlaceholder.classList.add('hidden');
                    previewContainer.classList.remove('hidden');
                    previewFilename.textContent = `${file.name} (${(file.size / 1024).toFixed(1)} KB)`;

                    if (file.type.startsWith('image/')) {
                        const reader = new FileReader();
                        reader.onload = (re) => {
                            previewImg.src = re.target.result;
                            previewImg.classList.remove('hidden');
                        };
                        reader.readAsDataURL(file);
                    } else {
                        previewImg.classList.add('hidden');
                    }
                }
            };
        }

        if (formPagar) {
            formPagar.onsubmit = async (e) => {
                e.preventDefault();
                const id = document.getElementById('pagar-id').value;
                const fecha_pago = document.getElementById('pagar-fecha').value;
                const horaInput = document.getElementById('pagar-hora');
                const hora_pago = (horaInput ? horaInput.value : '').trim();
                const nro_operacion = document.getElementById('pagar-nro-operacion').value.trim();
                const metodoSelect = document.getElementById('pagar-metodo');
                const metodo_pago = (metodoSelect ? metodoSelect.value : 'Transferencia Bancaria').trim();
                const file = inputArchivo.files[0];

                if (!/^\d{4,12}$/.test(nro_operacion)) {
                    window.Toast.warning('El N° de operación debe contener entre 4 y 12 dígitos numéricos sin letras.');
                    return;
                }

                if (!file) {
                    window.Toast.warning('Es obligatorio adjuntar el voucher bancario o PDF.');
                    return;
                }

                if (!Number(nro_operacion)) {
                    window.Toast.warning('El número de operación no puede contener solo ceros.');
                    return;
                }

                if (!checkDeclaracion.checked) {
                    window.Toast.warning('Debe marcar la casilla de doble verificación y responsabilidad.');
                    return;
                }

                const formData = new FormData();
                formData.append('revision',formPagar.dataset.revision);
                formData.append('fecha_pago', fecha_pago);
                formData.append('hora_pago', hora_pago);
                formData.append('nro_operacion', nro_operacion);
                formData.append('metodo_pago', metodo_pago);
                formData.append('declaracion', String(checkDeclaracion.checked));
                formData.append('comprobante', file);

                await window.conCarga(btnSubmitPago, 'Certificando...', async () => {
                    try {
                        const res = await API.pagarObligacion(id, formData);
                        if (res.ok) {
                            modalPagar.classList.add('hidden');
                            formPagar.reset();
                            previewPlaceholder.classList.remove('hidden');
                            previewContainer.classList.add('hidden');
                            window.Toast.success('Pago liquidado y comprobante archivado correctamente.');
                            await AsistenteModule.cargarObligaciones();
                        } else {
                            window.Toast.error(res.mensaje || 'Error al procesar el pago.');
                        }
                    } catch (err) {
                        window.Toast.error('Error de comunicación con el servidor.');
                    }
                });
            };
        }

        // Modal Editar Obligación (Emisión fija/solo lectura, solo vencimiento/monto/datos editables)
        const modalEditar = document.getElementById('modal-editar-obligacion');
        const formEditar = document.getElementById('form-editar-obligacion');
        const selectCatEditar = document.getElementById('editar-categoria');
        const containerCuotaEditar = document.getElementById('container-editar-cuota');

        if (selectCatEditar) {
            selectCatEditar.onchange = (e) => {
                if (e.target.value === 'prestamo') {
                    containerCuotaEditar.classList.remove('hidden');
                } else {
                    containerCuotaEditar.classList.add('hidden');
                }
            };
        }

        if (formEditar) {
            formEditar.onsubmit = async (e) => {
                e.preventDefault();
                const id = document.getElementById('editar-id').value;
                const categoria = document.getElementById('editar-categoria').value;
                const descripcion = document.getElementById('editar-descripcion').value.trim();
                const beneficiario = document.getElementById('editar-beneficiario').value.trim();
                const ruc_beneficiario = document.getElementById('editar-ruc').value.trim();
                const monto = document.getElementById('editar-monto').value;
                const fecha_emision = document.getElementById('editar-emision').value;
                const fecha_vencimiento = document.getElementById('editar-vencimiento').value;
                const cuota_info = categoria === 'prestamo' ? document.getElementById('editar-cuota').value.trim() : null;

                const docCheck = validarDocIdentidad(ruc_beneficiario);
                if (!docCheck.valido) {
                    window.Toast.error(docCheck.mensaje);
                    return;
                }

                if (!validarAnioCoherente(fecha_emision) || !validarAnioCoherente(fecha_vencimiento)) {
                    window.Toast.error('Las fechas deben tener un año válido entre 2020 y 2035.');
                    return;
                }

                if (fecha_vencimiento < fecha_emision) {
                    window.Toast.error('La fecha de vencimiento no puede ser anterior a la de emisión.');
                    return;
                }

                const identidad = leerIdentidad('editar', formEditar.dataset.tipo, ruc_beneficiario);
                if (identidad.error) return window.Toast.error(identidad.error);
                const btnEditar = formEditar.querySelector('button[type="submit"]');
                await window.conCarga(btnEditar, 'Guardando...', async () => {
                    try {
                        const res = await API.editarObligacion(id, {
                            detalles:Desglose.editar.leer(), revision:formEditar.dataset.revision,
                            ...identidad,
                            categoria,
                            descripcion,
                            beneficiario,
                            ruc_beneficiario,
                            monto,
                            fecha_emision,
                            fecha_vencimiento,
                            cuota_info
                        });

                        if (res.confirmar_razon_social) return avisoProveedor('editar',res);
                        if (res.ok) {
                            modalEditar.classList.add('hidden');
                            window.Toast.success('Obligación actualizada exitosamente.');
                            await AsistenteModule.cargarObligaciones();
                        } else {
                            window.Toast.error(res.mensaje || 'Error al actualizar.');
                        }
                    } catch (err) {
                        window.Toast.error('Error de comunicación con el servidor.');
                    }
                });
            };
        }

        // Modal Anular Obligación (Error Humano)
        const modalAnular = document.getElementById('modal-anular-obligacion');
        const formAnular = document.getElementById('form-anular-obligacion');
        if (formAnular) {
            formAnular.onsubmit = async (e) => {
                e.preventDefault();
                const id = document.getElementById('anular-id').value;
                const motivo = document.getElementById('anular-motivo').value.trim();
                const btnAnular = formAnular.querySelector('button[type="submit"]');

                await window.conCarga(btnAnular, 'Anulando...', async () => {
                    try {
                        const res = await API.anularObligacion(id, motivo, formAnular.dataset.revision);
                        if (res.ok) {
                            modalAnular.classList.add('hidden');
                            window.Toast.info('Obligación anulada y retirada de los pasivos exigibles.');
                            await AsistenteModule.cargarObligaciones();
                        } else {
                            window.Toast.error(res.mensaje || 'Error al anular la obligación.');
                        }
                    } catch (err) {
                        window.Toast.error('Error de conexión al anular.');
                    }
                });
            };
        }
    },

    solicitud: 0,
    cargarObligaciones: async () => {
        const turno = ++AsistenteModule.solicitud;
        const filtroModo = document.getElementById('filtro-modo-asistente');
        const filtroMes = document.getElementById('filtro-mes-asistente');
        const filtroAnio = document.getElementById('filtro-anio-asistente');
        const filtroCat = document.getElementById('filtro-categoria-asistente');
        const filtroEst = document.getElementById('filtro-estado-asistente');
        const buscador = document.getElementById('buscador-asistente');

        const modoVal = filtroModo ? filtroModo.value : 'actual';
        const mesVal = filtroMes && filtroMes.value !== 'todos' ? filtroMes.value : undefined;
        const anioVal = filtroAnio && filtroAnio.value !== 'todos' ? filtroAnio.value : undefined;
        const catVal = filtroCat ? filtroCat.value : 'todas';
        const estVal = filtroEst ? filtroEst.value : 'todos';
        const q = buscador ? buscador.value.trim() : '';

        try {
            const esFuturas = modoVal === 'futuras';
            const vista = esFuturas ? 'futuras' : ((!mesVal && !anioVal && modoVal === 'actual') ? 'periodo' : modoVal);
            const res = await API.getObligaciones({
                vista,
                mes: esFuturas ? undefined : mesVal,
                anio: esFuturas ? undefined : anioVal,
                categoria: catVal,
                estado: estVal,
                q
            });

            if (turno !== AsistenteModule.solicitud) return;
            if (!res.ok) return window.Toast.error(res.mensaje);
            AsistenteModule.obligaciones = res.obligaciones || [];
            AsistenteModule.renderTabla();
            AsistenteModule.actualizarContadores();
        } catch (error) {
            console.error('Error cargando obligaciones:', error);
            window.Toast.error('No se pudo sincronizar el listado con el servidor.');
        }
    },

    actualizarContadores: () => {
        let vencidos = 0;
        let porVencer = 0;
        let programados = 0;


        AsistenteModule.obligaciones.forEach(o => {
            if (o.estado === 'anulado') return;
            if (o.semaforo.codigo === 'vencido') vencidos++;
            else if (o.semaforo.codigo === 'por_vencer') porVencer++;
            else programados++;
        });

        document.getElementById('asistente-count-vencidos').textContent = vencidos;
        document.getElementById('asistente-count-porvencer').textContent = porVencer;
        document.getElementById('asistente-count-programados').textContent = programados;
        document.getElementById('asistente-count-pendientes').textContent = vencidos + porVencer + programados;
    },

    renderTabla: () => {
        const tbody = document.getElementById('tabla-obligaciones-asistente');
        tbody.innerHTML = '';

        const totalItems = AsistenteModule.obligaciones.length;
        const maxPag = Math.ceil(totalItems / AsistenteModule.ITEMS_POR_PAGINA) || 1;
        if (AsistenteModule.paginaActual > maxPag) {
            AsistenteModule.paginaActual = maxPag;
        }

        const infoPaginacion = document.getElementById('info-paginacion-asistente');
        const badgePagina = document.getElementById('badge-pagina-asistente');
        const btnPrev = document.getElementById('btn-prev-asistente');
        const btnNext = document.getElementById('btn-next-asistente');

        if (totalItems === 0) {
            tbody.innerHTML = `
                <tr>
                    <td colspan="7" class="py-10 text-center text-slate-400">
                        <i data-lucide="search-x" class="w-7 h-7 mx-auto mb-1 text-slate-300"></i>
                        <p class="font-medium text-xs">No se encontraron obligaciones con los criterios especificados.</p>
                    </td>
                </tr>
            `;
            if (infoPaginacion) infoPaginacion.textContent = 'Mostrando 0 registros';
            if (badgePagina) badgePagina.textContent = '1 / 1';
            if (btnPrev) btnPrev.disabled = true;
            if (btnNext) btnNext.disabled = true;
            if (window.lucide) window.lucide.createIcons();
            return;
        }

        const inicio = (AsistenteModule.paginaActual - 1) * AsistenteModule.ITEMS_POR_PAGINA;
        const fin = Math.min(inicio + AsistenteModule.ITEMS_POR_PAGINA, totalItems);
        const itemsPagina = AsistenteModule.obligaciones.slice(inicio, fin);

        if (infoPaginacion) infoPaginacion.textContent = `Mostrando ${inicio + 1} - ${fin} de ${totalItems} registros`;
        if (badgePagina) badgePagina.textContent = `${AsistenteModule.paginaActual} / ${maxPag}`;
        if (btnPrev) btnPrev.disabled = AsistenteModule.paginaActual <= 1;
        if (btnNext) btnNext.disabled = AsistenteModule.paginaActual >= maxPag;

        itemsPagina.forEach(item => {
            const tr = document.createElement('tr');
            tr.className = 'hover:bg-slate-50 transition-subtle border-b border-slate-100 cursor-pointer';
            tr.onclick = () => AsistenteModule.abrirDetalle(item);

            // Etiquetas sólidas de alto contraste con iconos simbólicos y texto descriptivo
            const acortarSemaforo = (etq, fallback) => {
                const t = String(etq || fallback || '').trim();
                if (/vence hoy/i.test(t)) return 'Vence hoy';
                return t;
            };
            const etiquetaComprobanteCorta = (tipo) => {
                const mapa = {
                    'Recibo Servicios Públicos': 'Recibo',
                    'Recibo por Honorarios': 'RxH',
                    'Declaración Jurada': 'Declaración',
                    'Cronograma Bancario': 'Cronograma'
                };
                return mapa[tipo] || tipo || 'Factura';
            };

            let semaforoHtml = '';
            if (item.estado === 'pagado') {
                semaforoHtml = '<span class="status-pill status-pagado whitespace-nowrap" title="Obligación liquidada al 100%"><i data-lucide="check" class="w-3.5 h-3.5 shrink-0"></i><span>Pagado</span></span>';
            } else if (item.estado === 'anulado') {
                semaforoHtml = '<span class="status-pill status-anulado whitespace-nowrap" title="Obligación anulada"><i data-lucide="ban" class="w-3.5 h-3.5 shrink-0"></i><span>Anulado</span></span>';
            } else if (item.semaforo.codigo === 'vencido') {
                const txt = acortarSemaforo(item.semaforo.etiqueta, 'Vencido');
                const hoyMs = Date.parse(horaLima().slice(0, 10) + 'T00:00:00Z');
                const vtoMs = Date.parse((item.fecha_vencimiento || '').slice(0, 10) + 'T00:00:00Z');
                const diasMora = (Number.isFinite(vtoMs) && vtoMs < hoyMs) ? Math.floor((hoyMs - vtoMs) / 86400000) : 0;
                const moraLegal = diasMora > 0 ? (Math.round(Math.round(Number(item.monto || 0) * 100) * 0.0003 * diasMora) / 100).toFixed(2) : null;
                const moraHtml = moraLegal ? `<span class="block mt-0.5 text-[10px] font-mono font-semibold text-rose-700" title="Interés moratorio legal referencial 0.03%/día (Art. 33 C.T.)">+ S/ ${moraLegal} mora (${diasMora}d)</span>` : '';
                semaforoHtml = `<div class="inline-flex flex-col items-start"><span class="status-pill status-vencido whitespace-nowrap" title="${item.semaforo.detalle_tiempo || item.semaforo.etiqueta || txt}"><i data-lucide="alert-octagon" class="w-3.5 h-3.5 shrink-0"></i><span>${txt}</span></span>${moraHtml}</div>`;
            } else if (item.semaforo.codigo === 'programado') {
                semaforoHtml = '<span class="status-pill status-programado whitespace-nowrap"><i data-lucide="calendar" class="w-3.5 h-3.5 shrink-0"></i><span>Programado</span></span>';
            } else {
                const txt = acortarSemaforo(item.semaforo.etiqueta, 'Por Vencer');
                semaforoHtml = `<span class="status-pill status-por-pagar whitespace-nowrap" title="${item.semaforo.detalle_tiempo || item.semaforo.etiqueta || txt}"><i data-lucide="clock" class="w-3.5 h-3.5 shrink-0"></i><span>${txt}</span></span>`;
            }

            const cuotaText = item.cuota_info ? ` <span class="text-slate-500 font-mono text-xs">(${item.cuota_info})</span>` : '';

            // Botones de acción compactos con soporte para Editar y Anular/Eliminar
            let actionHtml = '';
            if (item.estado === 'pagado') {
                actionHtml = `
                    <div class="inline-flex items-center gap-1.5 justify-center whitespace-nowrap">
                        <button type="button" onclick="event.stopPropagation(); window.GerenteModule.abrirVisorComprobante(${item.id})"
                            class="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-300 hover:bg-slate-100 text-slate-700 text-xs font-medium transition-subtle whitespace-nowrap shrink-0" title="Ver comprobante auditado">
                            <i data-lucide="file-check-2" class="w-3.5 h-3.5 text-emerald-600 shrink-0"></i>
                            <span>Auditar</span>
                        </button>
                        ${item.confirmacion_pasarela ? `<a href="/api/obligaciones/${Number(item.id)}/comprobante" download="comprobante-${Number(item.id)}.pdf" onclick="event.stopPropagation()" class="text-blue-700">PDF</a>` : ''}
                    </div>
                `;
            } else if (item.estado === 'anulado') {
                actionHtml = `
                    <div class="inline-flex items-center gap-1 justify-center whitespace-nowrap">
                        <span class="text-xs text-slate-400 font-mono">ANULADO</span>
                    </div>
                `;
            } else if (item.espera_pago) {
                actionHtml = `<button type="button" onclick="event.stopPropagation(); window.switchAppModule('salidas')"
                    class="rounded bg-amber-50 text-amber-900 font-semibold px-2 py-1">En espera · Revisar</button>`;
            } else {
                actionHtml = `
                    <div class="inline-flex items-center gap-1.5 justify-center whitespace-nowrap">
                        <button type="button" onclick="event.stopPropagation(); window.AsistenteModule.abrirModalPagar(${item.id})"
                            class="px-3 py-1 rounded bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold transition-subtle shadow-2xs whitespace-nowrap shrink-0" title="Registrar pago">
                            Pagar
                        </button>
                        <button type="button" onclick="event.stopPropagation(); window.AsistenteModule.abrirModalEditar(${item.id})"
                            class="p-1.5 rounded text-slate-400 hover:text-blue-600 hover:bg-blue-50 transition-subtle shrink-0" title="Editar obligación">
                            <i data-lucide="edit-3" class="w-3.5 h-3.5"></i>
                        </button>
                        <button type="button" onclick="event.stopPropagation(); window.AsistenteModule.abrirModalAnular(${item.id})"
                            class="p-1.5 rounded text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-subtle shrink-0" title="Anular obligación">
                            <i data-lucide="trash-2" class="w-3.5 h-3.5"></i>
                        </button>
                    </div>
                `;
            }

            const docSerie = Documento.etiqueta(item);
            const compHtml = `<span class="chip-category whitespace-nowrap" title="${item.tipo_comprobante || 'Factura'}">${etiquetaComprobanteCorta(item.tipo_comprobante)}</span>` +
                (docSerie ? `<span class="block text-[11px] font-mono text-slate-500 mt-0.5 whitespace-nowrap">${docSerie}</span>` : '');

            tr.innerHTML = `
                <td class="whitespace-nowrap">${semaforoHtml}</td>
                <td class="font-medium text-slate-900 text-[13px] leading-snug" title="${item.descripcion}">
                    ${item.descripcion}${cuotaText}
                </td>
                <td class="text-slate-700 text-[12.5px] leading-snug max-w-[240px] truncate" title="${item.beneficiario}">
                    ${item.beneficiario}
                </td>
                <td class="whitespace-nowrap">${compHtml}</td>
                <td class="font-mono-numbers text-slate-600 text-xs whitespace-nowrap" title="${item.fecha_vencimiento}">${typeof formatFechaDDMMAA === 'function' ? formatFechaDDMMAA(item.fecha_vencimiento) : item.fecha_vencimiento}</td>
                <td class="text-right font-mono-numbers font-semibold text-slate-900 text-[13.5px] whitespace-nowrap">
                    S/ ${item.monto.toLocaleString('es-PE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </td>
                <td class="text-center whitespace-nowrap">${actionHtml}</td>
            `;

            tbody.appendChild(tr);
        });

        if (window.lucide) window.lucide.createIcons();
    },

    abrirModalEditar: (id) => {
        const item = AsistenteModule.obligaciones.find(o => o.id === id);
        if (!item) return;

        document.getElementById('form-editar-obligacion').dataset.tipo = item.tipo_comprobante;
        mostrarIdentidad('editar',item.tipo_comprobante,item);
        document.getElementById('editar-id').value = item.id;
        document.getElementById('editar-categoria').value = item.categoria;
        document.getElementById('editar-descripcion').value = item.descripcion;
        document.getElementById('editar-beneficiario').value = item.beneficiario;
        document.getElementById('editar-ruc').value = item.ruc_beneficiario || '';
        document.getElementById('editar-monto').value = item.monto;
        document.getElementById('form-editar-obligacion').dataset.revision = item.revision;
        Desglose.editar.abrir(item.detalles);
        document.getElementById('editar-emision').value = item.fecha_emision;
        document.getElementById('editar-vencimiento').value = item.fecha_vencimiento;

        const containerCuotaEditar = document.getElementById('container-editar-cuota');
        const inputCuotaEditar = document.getElementById('editar-cuota');
        if (item.categoria === 'prestamo') {
            containerCuotaEditar.classList.remove('hidden');
            inputCuotaEditar.value = item.cuota_info || '';
        } else {
            containerCuotaEditar.classList.add('hidden');
            inputCuotaEditar.value = '';
        }

        document.getElementById('modal-editar-obligacion').classList.remove('hidden');
        if (window.lucide) window.lucide.createIcons();
    },

    abrirDetalle: (item) => {
        if (!item) return;

        const modal = document.getElementById('modal-detalle-obligacion');
        if (!modal) return;

        let badgeHtml = '';
        if (item.estado === 'pagado') {
            badgeHtml = '<span class="status-pill status-pagado"><span class="status-pill-dot"></span>Pagado</span>';
        } else if (item.estado === 'anulado') {
            badgeHtml = '<span class="status-pill status-anulado"><span class="status-pill-dot"></span>Anulado</span>';
        } else if (item.semaforo.codigo === 'programado') {
            badgeHtml = '<span class="status-pill status-programado"><span class="status-pill-dot"></span>Programado</span>';
        } else {
            badgeHtml = '<span class="status-pill status-por-pagar"><span class="status-pill-dot"></span>Por Pagar</span>';
        }

        document.getElementById('detalle-estado-badge').innerHTML = badgeHtml;
        document.getElementById('detalle-semaforo-tiempo').textContent = item.semaforo ? (item.semaforo.detalle_tiempo || item.semaforo.etiqueta) : '';
        document.getElementById('detalle-monto').textContent = `S/ ${(item.monto || 0).toLocaleString('es-PE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
        document.getElementById('detalle-concepto').textContent = item.descripcion;
        Desglose.mostrar(document.getElementById('detalle-lineas'),item.detalles);
        document.getElementById('detalle-tipo-comprobante').textContent = [item.tipo_comprobante, Documento.etiqueta(item)].filter(Boolean).join(' · ');
        document.getElementById('detalle-beneficiario').textContent = item.beneficiario;
        document.getElementById('detalle-ruc').textContent = item.ruc_beneficiario || 'No especificado (S/N)';
        document.getElementById('detalle-fecha-emision').textContent = item.fecha_emision || 'No registrada';
        document.getElementById('detalle-fecha-vencimiento').textContent = item.fecha_vencimiento;

        const containerCuota = document.getElementById('detalle-container-cuota');
        if (item.cuota_info || item.recurrencia_id) {
            containerCuota.classList.remove('hidden');
            const textoCuota = [item.cuota_info, item.recurrencia_id ? `Serie ${item.recurrencia_id}` : null].filter(Boolean).join(' · ');
            document.getElementById('detalle-cuota').textContent = textoCuota;
        } else {
            containerCuota.classList.add('hidden');
        }

        const containerLegal = document.getElementById('detalle-container-legal');
        if (item.advertencia_legal) {
            containerLegal.classList.remove('hidden');
            document.getElementById('detalle-legal-texto').textContent = item.advertencia_legal;
        } else {
            containerLegal.classList.add('hidden');
        }

        const containerPago = document.getElementById('detalle-container-pago');
        if (item.estado === 'pagado') {
            containerPago.classList.remove('hidden');
            document.getElementById('detalle-fecha-pago').textContent = item.fecha_pago || 'No registrada';
            document.getElementById('detalle-nro-operacion').textContent = `${item.nro_operacion || 'Sin Nro.'} (${item.metodo_pago || 'Transferencia'})`;
        } else {
            containerPago.classList.add('hidden');
        }

        const containerPasarela = document.getElementById('detalle-container-pasarela');
        if (containerPasarela) {
            if (item.confirmacion_pasarela && typeof item.confirmacion_pasarela === 'object') {
                containerPasarela.classList.remove('hidden');
                const jsonEl = document.getElementById('detalle-pasarela-json');
                if (jsonEl) jsonEl.textContent = JSON.stringify(item.confirmacion_pasarela, null, 2);
            } else {
                containerPasarela.classList.add('hidden');
            }
        }

        const containerAnulacion = document.getElementById('detalle-container-anulacion');
        if (item.estado === 'anulado') {
            containerAnulacion.classList.remove('hidden');
            document.getElementById('detalle-motivo-anulacion').textContent = item.motivo_anulacion || 'Sin motivo registrado.';
        } else {
            containerAnulacion.classList.add('hidden');
        }

        modal.classList.remove('hidden');
        if (window.lucide) window.lucide.createIcons();
    },

    abrirModalPagar: (id) => {
        const item = AsistenteModule.obligaciones.find(o => o.id === id);
        if (!item) return;

        const ahora = horaLima();
        document.getElementById('pagar-id').value = item.id;
        document.getElementById('sal-esperar').classList.toggle('hidden',Boolean(item.espera_pago));
        document.getElementById('form-pagar-obligacion').dataset.revision = item.revision;
        Desglose.mostrar(document.getElementById('pagar-lineas'),item.detalles);
        Deudas.proveedor(item);
        if (window.PagoMP) PagoMP.proveedor(item);
        document.getElementById('pagar-desc-resumen').textContent = [item.descripcion, Documento.etiqueta(item)].filter(Boolean).join(' · ');
        const docNum = String(item.ruc_beneficiario || '').trim();
        const docTipo = docNum.length === 8 ? 'DNI' : 'RUC';
        document.getElementById('pagar-benef-resumen').textContent = `${item.beneficiario} (${docTipo}: ${docNum || 'S/N'})`;
        document.getElementById('pagar-monto-resumen').textContent = `S/ ${item.monto.toFixed(2)}`;
        document.getElementById('pagar-fecha').value = ahora.slice(0,10);
        const inputHoraPagar = document.getElementById('pagar-hora');
        if (inputHoraPagar) inputHoraPagar.value = ahora.slice(11,16);
        document.getElementById('pagar-nro-operacion').value = '';

        const selMetodo = document.getElementById('pagar-metodo');
        if (selMetodo) selMetodo.value = 'Transferencia Bancaria';

        const checkDecl = document.getElementById('pagar-declaracion-responsabilidad');
        if (checkDecl) checkDecl.checked = false;

        const previewPlaceholder = document.getElementById('preview-placeholder');
        const previewContainer = document.getElementById('preview-container');
        previewPlaceholder.classList.remove('hidden');
        previewContainer.classList.add('hidden');
        document.getElementById('pagar-archivo').value = '';

        document.getElementById('modal-pagar-obligacion').classList.remove('hidden');
        if (window.lucide) window.lucide.createIcons();
    },

    abrirModalAnular: (id) => {
        const item = AsistenteModule.obligaciones.find(o => o.id === id);
        if (!item) return;

        document.getElementById('anular-id').value = item.id;
        document.getElementById('form-anular-obligacion').dataset.revision = item.revision;
        document.getElementById('anular-concepto-resumen').textContent = `${item.descripcion} — S/ ${item.monto.toFixed(2)} (${item.beneficiario})`;
        document.getElementById('anular-motivo').value = '';

        document.getElementById('modal-anular-obligacion').classList.remove('hidden');
        if (window.lucide) window.lucide.createIcons();
    },

    pagadosBound: false,
    cargarPagados: async () => {
        const tbody = document.getElementById('tabla-pagados');
        const resumen = document.getElementById('resumen-pagados');
        const buscador = document.getElementById('buscador-pagados');
        const filtroMes = document.getElementById('filtro-mes-pagados');
        if (!AsistenteModule.pagadosBound) {
            AsistenteModule.pagadosBound = true;
            buscador?.addEventListener('input', () => AsistenteModule.cargarPagados());
            filtroMes?.addEventListener('change', () => AsistenteModule.cargarPagados());
            document.getElementById('btn-refresh-pagados')?.addEventListener('click', () => AsistenteModule.cargarPagados());
            document.getElementById('btn-limpiar-mes-pagados')?.addEventListener('click', () => {
                if (filtroMes) filtroMes.value = '';
                AsistenteModule.cargarPagados();
            });
        }
        if (tbody) tbody.innerHTML = '<tr><td colspan="7" class="text-center py-8 text-xs text-slate-400">Cargando historial de pagos...</td></tr>';
        try {
            const params = new URLSearchParams();
            if (filtroMes?.value) params.set('mes', filtroMes.value);
            if (buscador?.value?.trim()) params.set('q', buscador.value.trim());
            const r = await fetch('/api/obligaciones/pagadas' + (params.toString() ? '?' + params : ''), { cache: 'no-store' });
            const data = await r.json();
            if (!r.ok || !data.ok) throw new Error(data.mensaje || 'No se pudo cargar el historial de pagos.');
            const pagos = data.pagos || [];
            if (resumen) {
                resumen.textContent = `${pagos.length} pago${pagos.length === 1 ? '' : 's'} · S/ ${Number(data.totalMonto || 0).toLocaleString('es-PE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
            }
            if (!tbody) return;
            if (!pagos.length) {
                tbody.innerHTML = '<tr><td colspan="7" class="text-center py-10 text-xs text-slate-500">No hay pagos registrados para el filtro seleccionado.</td></tr>';
                return;
            }
            tbody.replaceChildren();
            for (const p of pagos) {
                const tr = document.createElement('tr');
                tr.className = 'hover:bg-slate-50 border-b border-slate-200';
                const tdFecha = document.createElement('td');
                tdFecha.className = 'font-mono text-xs text-slate-700 whitespace-nowrap';
                tdFecha.textContent = `${p.fecha_pago || '—'} ${p.hora_pago || ''}`.trim();

                const tdBen = document.createElement('td');
                tdBen.className = 'text-xs';
                const dNom = document.createElement('div');
                dNom.className = 'font-semibold text-slate-900';
                dNom.textContent = p.beneficiario;
                const dRuc = document.createElement('div');
                dRuc.className = 'font-mono text-[11px] text-slate-500';
                dRuc.textContent = p.ruc_beneficiario || 'Sin RUC/DNI';
                tdBen.append(dNom, dRuc);

                const tdDesc = document.createElement('td');
                tdDesc.className = 'text-xs text-slate-800';
                tdDesc.textContent = p.descripcion;

                const tdMet = document.createElement('td');
                tdMet.className = 'text-xs text-slate-700';
                tdMet.textContent = p.metodo_pago || '—';

                const tdOp = document.createElement('td');
                tdOp.className = 'font-mono text-xs text-slate-800 font-semibold';
                tdOp.textContent = p.nro_operacion || '—';

                const tdMonto = document.createElement('td');
                tdMonto.className = 'text-right font-mono-numbers text-xs font-bold text-emerald-700 whitespace-nowrap';
                tdMonto.textContent = `S/ ${Number(p.monto || 0).toLocaleString('es-PE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

                const tdPdf = document.createElement('td');
                tdPdf.className = 'text-center whitespace-nowrap';
                const aPdf = document.createElement('a');
                aPdf.href = p.comprobante_url || `/api/obligaciones/${p.id}/comprobante`;
                aPdf.target = '_blank';
                aPdf.rel = 'noopener';
                aPdf.className = 'inline-flex items-center gap-1 px-2.5 py-1 rounded bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-semibold';
                aPdf.textContent = 'Ver PDF';
                tdPdf.append(aPdf);

                tr.append(tdFecha, tdBen, tdDesc, tdMet, tdOp, tdMonto, tdPdf);
                tbody.append(tr);
            }
            if (window.lucide) window.lucide.createIcons();
        } catch (err) {
            if (tbody) tbody.innerHTML = '<tr><td colspan="7" class="text-center py-8 text-xs text-rose-600">No se pudo cargar el historial de pagos.</td></tr>';
            window.Toast?.error(err.message);
        }
    }
};
