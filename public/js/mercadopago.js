window.PagoMP = (() => {
    const el = id => document.getElementById('mp-' + id);
    let configActual = {
        habilitado: false,
        sandbox: false,
        origen: null,
        publicKey: null,
        accessTokenMask: null,
        medios: [],
        notaAdmin: '',
        correoPagador: '',
        tarjetaGuardada: null,
        pagoUnClicListo: false
    };
    let mpSdk = null;
    let cardBrickController = null;
    let saveCardBrickController = null;
    let consulta = 0;
    let guardando = false;
    let itemActual = null;

    async function api(ruta, datos, method = 'GET') {
        const res = await fetch('/api/mp/' + ruta, datos ? {
            method,
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(datos)
        } : { method, cache: 'no-store' });
        const json = await res.json().catch(() => ({}));
        if (!res.ok || json.ok === false) throw new Error(json.mensaje || 'Error al comunicarse con Mercado Pago.');
        if (ruta === 'config' && method === 'GET' &&
            (!Array.isArray(json.medios) || !(json.tarjetaGuardada === null || json.tarjetaGuardada?.cardId))) {
            throw new Error('Respuesta de configuración incompleta.');
        }
        return json;
    }

    function obtenerSdk() {
        if (!configActual.publicKey || typeof window.MercadoPago !== 'function') return null;
        if (!mpSdk) {
            mpSdk = new window.MercadoPago(configActual.publicKey, { locale: 'es-PE' });
        }
        return mpSdk;
    }

    function etiquetaTipoTarjeta(tipo) {
        if (tipo === 'debit_card') return 'Débito';
        if (tipo === 'prepaid_card') return 'Prepago';
        return 'Crédito';
    }

    function formatoVencimiento(t) {
        if (!t?.expirationMonth || !t?.expirationYear) return '—';
        return `${String(t.expirationMonth).padStart(2, '0')}/${String(t.expirationYear).slice(-2)}`;
    }

    function enmascararNombre(nombre) {
        const texto = String(nombre || '').trim();
        if (!texto) return 'Titular protegido';
        return texto.split(/\s+/).map(p => (p.length <= 1 ? '•' : p[0] + '•'.repeat(Math.min(p.length - 1, 5)))).join(' ');
    }

    function enmascararCorreo(correo) {
        const texto = String(correo || '').trim();
        const at = texto.indexOf('@');
        if (at <= 0) return '••••@••••';
        const user = texto.slice(0, at);
        const dom = texto.slice(at + 1);
        return `${user[0]}•••@${dom[0] || '•'}•••`;
    }

    async function iniciar() {
        const turno = ++consulta;
        try {
            const config = await api('config');
            if (turno === consulta) configActual = config;
        } catch {
            // Silencioso si no hay sesión o red
        }
    }

    function estadoTarjeta(texto, detalle, color = 'text-slate-600') {
        const estado = el('estado-tarjeta');
        estado.textContent = texto;
        estado.className = 'text-xs font-semibold ' + color;
        el('detalle-estado').textContent = detalle;
    }

    async function desmontarSaveBrick() {
        if (saveCardBrickController && typeof saveCardBrickController.unmount === 'function') {
            try { await saveCardBrickController.unmount(); } catch {}
        }
        saveCardBrickController = null;
        const cont = el('save-card-brick-container');
        if (cont) cont.innerHTML = '';
    }

    async function renderSaveCardBrick() {
        await desmontarSaveBrick();
        const cont = el('save-card-brick-container');
        const aviso = el('tarjeta-aviso');
        if (!cont) return;
        if (aviso) aviso.textContent = '';

        const sdk = obtenerSdk();
        if (!sdk) {
            if (configActual.publicKey) {
                cont.textContent = 'No cargó Mercado Pago. Revisa la conexión y vuelve a abrir el formulario.';
                return;
            }
            cont.innerHTML = '<p class="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded p-3">Configura primero tus credenciales de Mercado Pago (Public Key y Access Token) para poder tokenizar tu tarjeta corporativa.</p>';
            return;
        }

        cont.innerHTML = '<p class="text-xs text-slate-500 py-4 text-center">Cargando formulario seguro PCI-DSS de Mercado Pago...</p>';
        const bricksBuilder = sdk.bricks();
        const emailDefault = configActual.sandbox ? el('tarjeta-email-input').value : configActual.correoPagador || '';

        saveCardBrickController = await bricksBuilder.create('cardPayment', 'mp-save-card-brick-container', {
            initialization: {
                amount: 1,
                payer: emailDefault ? { email: emailDefault } : {}
            },
            customization: {
                paymentMethods: { maxInstallments: 1 },
                visual: {
                    style: { theme: 'default' },
                    hideFormTitle: true,
                    texts: { formSubmit: 'Guardar tarjeta corporativa' }
                }
            },
            callbacks: {
                onReady: () => {
                    const p = cont.querySelector('p');
                    if (p) p.remove();
                },
                onSubmit: async (formData, additionalData) => {
                    if (guardando) return;
                    guardando = true;
                    el('btn-cancelar-reemplazo').disabled = true;
                    estadoTarjeta('Guardando…', 'Espera la confirmación antes de salir.');
                    if (aviso) aviso.textContent = 'Tokenizando y guardando tarjeta en Mercado Pago...';
                    const emailFinal = (el('tarjeta-email-input')?.value || '').trim() ||
                        formData?.payer?.email || emailDefault;
                    try {
                        const respuesta = await api('tarjeta-guardada', {
                            token: formData.token,
                            email: emailFinal,
                            paymentMethodId: formData.payment_method_id,
                            paymentTypeId: additionalData?.paymentTypeId || 'credit_card',
                            cardholderName: additionalData?.cardholderName || '',
                            payerDocType: formData?.payer?.identification?.type || 'DNI',
                            payerDocNumber: formData?.payer?.identification?.number || ''
                        }, 'POST');
                        if (!respuesta.tarjeta?.cardId) throw new Error('Falta la confirmación del servidor.');
                        await cargarAjustes(respuesta.tarjeta.cardId);
                    } catch (err) {
                        el('verificar').classList.remove('hidden');
                        estadoTarjeta('Sin confirmar', 'Verifica el estado antes de volver a ingresar la tarjeta.', 'text-rose-700');
                        if (aviso) aviso.textContent = err.message || 'No se pudo guardar la tarjeta.';
                        throw err;
                    } finally {
                        guardando = false;
                        el('btn-cancelar-reemplazo').disabled = false;
                    }
                },
                onError: (err) => {
                    if (aviso) aviso.textContent = err?.message || 'Revisa los datos de la tarjeta.';
                }
            }
        });
    }

    function renderBloqueTarjetaAdmin(tarjeta, forzarFormulario = false) {
        const vistaGuardada = el('tarjeta-guardada-view');
        const vistaVacia = el('tarjeta-empty-view');
        const vistaForm = el('tarjeta-form-view');
        const aviso = el('tarjeta-aviso');
        if (!vistaGuardada || !vistaForm) return;
        if (aviso) aviso.textContent = '';

        const mostrarGuardada = Boolean(tarjeta) && !forzarFormulario;
        const mostrarVacia = !tarjeta && !forzarFormulario;
        const mostrarForm = Boolean(forzarFormulario);
        const terminacion = tarjeta?.lastFour ? ' •••• ' + tarjeta.lastFour : '';
        el('verificar').classList.toggle('hidden', mostrarForm);
        if (mostrarForm) {
            estadoTarjeta('Sin guardar', tarjeta
                ? 'La tarjeta' + terminacion + ' sigue registrada hasta confirmar el reemplazo.'
                : 'Completa el formulario y pulsa Guardar tarjeta corporativa.');
        } else if (tarjeta) {
            estadoTarjeta('Guardada' + terminacion, (configActual.sandbox ? 'Modo de prueba. ' : '') +
                (configActual.habilitado
                    ? (configActual.pagoUnClicListo
                        ? 'Registro confirmado. Pago instantáneo 1-clic activo.'
                        : 'Registro confirmado por el servidor. El código de seguridad no se guarda.')
                    : 'Falta configurar Mercado Pago para usarla.'), 'text-emerald-800');
        } else {
            estadoTarjeta('Sin tarjeta', configActual.habilitado
                ? 'El servidor no tiene una tarjeta registrada.'
                : 'Primero configura Mercado Pago y pulsa Guardar Pasarela. Luego registra tu tarjeta aquí.');
        }

        vistaGuardada.classList.toggle('hidden', !mostrarGuardada);
        if (vistaVacia) vistaVacia.classList.toggle('hidden', !mostrarVacia);
        vistaForm.classList.toggle('hidden', !mostrarForm);

        const emailInput = el('tarjeta-email-input');
        el('aviso-prueba').classList.toggle('hidden', !configActual.sandbox);
        if (emailInput) {
            emailInput.readOnly = Boolean(configActual.sandbox);
            emailInput.value = configActual.sandbox
                ? (/^test_payer_\d{1,10}@testuser\.com$/.test(tarjeta?.email) ? tarjeta.email : 'test_payer_58319207@testuser.com')
                : tarjeta?.email || configActual.correoPagador || '';
        }

        const btnIniciar = el('btn-iniciar-registro');
        if (btnIniciar) {
            btnIniciar.textContent = configActual.habilitado ? 'Registrar tarjeta corporativa' : 'Configurar Mercado Pago';
            btnIniciar.onclick = () => {
                if (configActual.habilitado) return renderBloqueTarjetaAdmin(tarjeta, true);
                el('form-ajustes').closest('details').open = true;
                el('admin-public-key').focus();
            };
        }

        const btnCancelarReemplazo = el('btn-cancelar-reemplazo');
        if (btnCancelarReemplazo) {
            btnCancelarReemplazo.onclick = async () => {
                await desmontarSaveBrick();
                await cargarAjustes();
            };
        }

        if (mostrarGuardada) {
            desmontarSaveBrick();
            let revelar = false;
            const pintarDatos = () => {
                el('tarjeta-brand').textContent = `${tarjeta.brand || 'Tarjeta'} · ${etiquetaTipoTarjeta(tarjeta.paymentTypeId)}`;
                el('tarjeta-last4').textContent = `•••• •••• •••• ${tarjeta.lastFour || '****'}`;
                el('tarjeta-titular').textContent = revelar
                    ? (tarjeta.cardholderName || 'Titular registrado en MP')
                    : enmascararNombre(tarjeta.cardholderName);
                el('tarjeta-exp').textContent = revelar ? formatoVencimiento(tarjeta) : '••/••';
                el('tarjeta-correo').textContent = revelar
                    ? (tarjeta.email || '—')
                    : enmascararCorreo(tarjeta.email);
                const txtToggle = el('toggle-privacidad-txt');
                if (txtToggle) txtToggle.textContent = revelar ? 'Ocultar' : 'Mostrar';
            };
            pintarDatos();

            const btnToggle = el('btn-toggle-privacidad');
            if (btnToggle) {
                btnToggle.onclick = () => {
                    revelar = !revelar;
                    pintarDatos();
                };
            }

            const unClicActivo = el('un-clic-activo');
            const formUnClic = el('form-activar-un-clic');
            const cvvUnClic = el('un-clic-cvv');
            const avisoUnClic = el('un-clic-aviso');
            const btnActivarUnClic = el('btn-activar-un-clic');
            const btnDesactivarUnClic = el('btn-desactivar-un-clic');
            if (unClicActivo && formUnClic) {
                const listo = Boolean(configActual.pagoUnClicListo);
                unClicActivo.classList.toggle('hidden', !listo);
                formUnClic.classList.toggle('hidden', listo);
                if (avisoUnClic) avisoUnClic.textContent = '';
                if (cvvUnClic) cvvUnClic.value = '';

                formUnClic.onsubmit = async (e) => {
                    e.preventDefault();
                    const securityCode = String(cvvUnClic?.value || '').replace(/\D/g, '');
                    if (!/^\d{3,4}$/.test(securityCode)) {
                        if (avisoUnClic) avisoUnClic.textContent = 'Ingresa un CVV válido de 3 o 4 dígitos.';
                        return;
                    }
                    if (avisoUnClic) avisoUnClic.textContent = '';
                    if (btnActivarUnClic) btnActivarUnClic.disabled = true;
                    try {
                        await api('tarjeta-guardada/activar-un-clic', {
                            securityCode,
                            deviceSessionId: window.MP_DEVICE_SESSION_ID || undefined
                        }, 'POST');
                        Toast.success('Pago instantáneo 1-clic activado.');
                        await cargarAjustes();
                    } catch (err) {
                        if (avisoUnClic) avisoUnClic.textContent = err.message || 'No se pudo activar el pago 1-clic.';
                    } finally {
                        if (cvvUnClic) cvvUnClic.value = '';
                        if (btnActivarUnClic) btnActivarUnClic.disabled = false;
                    }
                };

                if (btnDesactivarUnClic) {
                    btnDesactivarUnClic.onclick = async () => {
                        btnDesactivarUnClic.disabled = true;
                        try {
                            await api('tarjeta-guardada/activar-un-clic', null, 'DELETE');
                            Toast.success('Pago 1-clic desactivado.');
                            await cargarAjustes();
                        } catch (err) {
                            Toast.error(err.message);
                        } finally {
                            btnDesactivarUnClic.disabled = false;
                        }
                    };
                }
            }

            const btnReemplazar = el('btn-reemplazar-tarjeta');
            if (btnReemplazar) {
                btnReemplazar.onclick = () => {
                    renderBloqueTarjetaAdmin(tarjeta, true);
                };
            }
            const btnEliminar = el('btn-eliminar-tarjeta');
            if (btnEliminar) {
                btnEliminar.onclick = async () => {
                    if (!confirm('¿Eliminar la tarjeta corporativa guardada en Mercado Pago?')) return;
                    btnEliminar.disabled = true;
                    try {
                        await api('tarjeta-guardada', null, 'DELETE');
                        Toast.success('Tarjeta corporativa eliminada.');
                        await cargarAjustes();
                    } catch (err) {
                        Toast.error(err.message);
                    } finally {
                        btnEliminar.disabled = false;
                    }
                };
            }
        } else if (mostrarForm) {
            renderSaveCardBrick().catch(() => {
                aviso.textContent = 'No se pudo iniciar el formulario. Cancela y vuelve a intentarlo.';
            });
        } else {
            desmontarSaveBrick();
        }
        if (window.lucide) window.lucide.createIcons();
    }

    async function cargarAjustes(idEsperado = null) {
        if (guardando && !idEsperado) return;
        const turno = ++consulta;
        const verificar = el('verificar');
        verificar.onclick = () => cargarAjustes();
        verificar.disabled = true;
        verificar.classList.remove('hidden');
        for (const vista of ['guardada', 'empty', 'form']) el('tarjeta-' + vista + '-view').classList.add('hidden');
        estadoTarjeta('Consultando…', 'Verificando el registro en el servidor.');
        try {
            const config = await api('config');
            if (turno !== consulta) return;
            if (idEsperado && config.tarjetaGuardada?.cardId !== idEsperado) {
                throw new Error('El registro leído no coincide con la tarjeta enviada.');
            }
            if (config.publicKey !== configActual.publicKey) mpSdk = null;
            configActual = config;
            renderBloqueTarjetaAdmin(configActual.tarjetaGuardada || null, false);
            if (idEsperado) Toast.success('Tarjeta guardada y confirmada por el servidor.');
            const estadoCreds = el('creds-estado');
            if (estadoCreds) {
                const origenTxt = configActual.origen === 'web' ? 'Web' : 'Servidor';
                estadoCreds.textContent = configActual.habilitado
                    ? (configActual.sandbox ? `Prueba · ${origenTxt}` : `Producción · ${origenTxt}`)
                    : 'Sin configurar';
                estadoCreds.className = configActual.habilitado
                    ? 'text-[11px] font-semibold px-2.5 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-800 whitespace-nowrap shrink-0'
                    : 'text-[11px] font-semibold px-2.5 py-0.5 rounded bg-amber-50 border border-amber-200 text-amber-800 whitespace-nowrap shrink-0';
            }

            const form = el('form-ajustes');
            if (form) {
                const chkTarjeta = form.querySelector('input[value="tarjeta"]');
                if (chkTarjeta) chkTarjeta.checked = configActual.medios.includes('tarjeta');
                if (el('admin-nota')) el('admin-nota').value = configActual.notaAdmin || '';
                if (el('admin-correo')) el('admin-correo').value = configActual.correoPagador || '';

                const pkInput = el('admin-public-key');
                const atInput = el('admin-access-token');
                if (pkInput) pkInput.value = configActual.publicKey || '';
                if (atInput) {
                    atInput.value = '';
                    atInput.placeholder = configActual.accessTokenMask
                        ? `${configActual.accessTokenMask} (dejar vacío para mantener)`
                        : 'APP_USR-... o TEST-...';
                }

                const btnReset = el('btn-reset-creds');
                if (btnReset) {
                    btnReset.classList.toggle('hidden', configActual.origen !== 'web');
                    btnReset.onclick = async () => {
                        if (!confirm('¿Limpiar las claves web y volver a las variables del servidor?')) return;
                        try {
                            const saved = await api('config', {
                                medios: configActual.medios,
                                notaAdmin: configActual.notaAdmin,
                                correoPagador: configActual.correoPagador,
                                limpiarCredenciales: true
                            }, 'PUT');
                            configActual = { ...configActual, ...saved };
                            mpSdk = null;
                            Toast.success('Claves web limpiadas.');
                            await cargarAjustes();
                        } catch (err) {
                            Toast.error(err.message);
                        }
                    };
                }
                if (el('ajustes-aviso')) el('ajustes-aviso').textContent = config.errorCuenta || '';

                form.onsubmit = async (e) => {
                    e.preventDefault();
                    if (!el('tarjeta-form-view').classList.contains('hidden') && configActual.habilitado) {
                        el('ajustes-aviso').textContent = 'Guardar Pasarela solo actualiza las claves y preferencias. Primero guarda la tarjeta en su formulario o cancela el registro.';
                        return;
                    }
                    const medios = chkTarjeta && chkTarjeta.checked ? ['tarjeta'] : [];
                    const btn = form.querySelector('button[type="submit"]');
                    btn.disabled = true;
                    if (el('ajustes-aviso')) el('ajustes-aviso').textContent = '';
                    try {
                        const payload = {
                            medios,
                            notaAdmin: el('admin-nota')?.value.trim() || '',
                            correoPagador: el('admin-correo')?.value.trim() || ''
                        };
                        const pk = pkInput ? pkInput.value.trim() : '';
                        const at = atInput ? atInput.value.trim() : '';
                        if (pk && pk !== (configActual.publicKey || '')) payload.publicKey = pk;
                        if (at) payload.accessToken = at;

                        const saved = await api('config', payload, 'PUT');
                        configActual = { ...configActual, ...saved };
                        mpSdk = null;
                        Toast.success('Configuración de Mercado Pago guardada.');
                        await cargarAjustes();
                    } catch (err) {
                        if (el('ajustes-aviso')) el('ajustes-aviso').textContent = err.message;
                    } finally {
                        btn.disabled = false;
                    }
                };
            }
        } catch (err) {
            if (turno !== consulta) return;
            estadoTarjeta('Sin confirmar', 'No se pudo verificar la tarjeta. Pulsa Verificar estado antes de registrarla otra vez.', 'text-rose-700');
            Toast.error(err.message);
        } finally {
            if (turno === consulta) verificar.disabled = false;
        }
    }

    function proveedor(item) {
        const box = el('proveedor-box');
        const tabs = el('modal-tabs');
        const manual = document.getElementById('pago-manual-fields');
        if (!box) return;

        box.classList.add('hidden');
        if (tabs) tabs.classList.add('hidden');
        if (manual) manual.classList.remove('hidden');

        if (!item || item.estado !== 'pendiente' || item.espera_pago || item.categoria !== 'proveedores') return;
        const tarjetaHabilitada = configActual.medios.includes('tarjeta') || Boolean(configActual.tarjetaGuardada);
        if (!configActual.habilitado || !tarjetaHabilitada) return;

        const badge = el('modo-badge');
        if (badge) badge.textContent = configActual.sandbox ? 'Modo Prueba' : 'Producción';

        const nota = el('nota-config');
        if (nota) {
            const t = configActual.tarjetaGuardada;
            const textoTarjeta = t
                ? `Tarjeta pre-configurada: ${t.brand} •••• ${t.lastFour} (${etiquetaTipoTarjeta(t.paymentTypeId)})`
                : (configActual.notaAdmin ? `Cuenta configurada: ${configActual.notaAdmin}` : '');
            if (textoTarjeta) {
                nota.textContent = textoTarjeta;
                nota.classList.remove('hidden');
            } else {
                nota.classList.add('hidden');
            }
        }

        const btnAbrir = document.getElementById('btn-abrir-mp');
        if (btnAbrir) {
            btnAbrir.onclick = () => abrirPagoDirecto(item);
        }

        const tabDirecto = el('modal-tab-directo');
        const tabVoucher = el('modal-tab-voucher');
        const seleccionar = (modo) => {
            const esDirecto = modo === 'directo';
            box.classList.toggle('hidden', !esDirecto);
            if (manual) manual.classList.toggle('hidden', esDirecto);
            if (tabDirecto) {
                tabDirecto.className = esDirecto
                    ? 'rounded py-1.5 px-2 bg-blue-600 text-white transition-subtle'
                    : 'rounded py-1.5 px-2 text-slate-600 hover:text-slate-900 transition-subtle';
            }
            if (tabVoucher) {
                tabVoucher.className = !esDirecto
                    ? 'rounded py-1.5 px-2 bg-slate-900 text-white transition-subtle'
                    : 'rounded py-1.5 px-2 text-slate-600 hover:text-slate-900 transition-subtle';
            }
        };

        if (tabs && tabDirecto && tabVoucher) {
            tabs.classList.remove('hidden');
            tabDirecto.onclick = () => seleccionar('directo');
            tabVoucher.onclick = () => seleccionar('voucher');
            seleccionar('directo');
        } else {
            box.classList.remove('hidden');
        }
    }

    async function desmontarBrick() {
        if (cardBrickController && typeof cardBrickController.unmount === 'function') {
            try { await cardBrickController.unmount(); } catch {}
        }
        cardBrickController = null;
        const cont = el('card-brick-container');
        if (cont) cont.innerHTML = '';
    }

    function mostrarConfirmacionPago(resp, item) {
        const modal = el('confirmacion-modal');
        if (!modal) return;
        const ob = resp?.obligacion || item || {};
        const conf = resp?.confirmacion_pasarela || ob.confirmacion_pasarela || {};
        const monto = Number(ob.monto ?? item?.monto ?? conf.amount ?? 0);
        const idDeuda = ob.id || item?.id;
        if (el('conf-mensaje')) el('conf-mensaje').textContent = resp?.mensaje || 'Pago procesado y certificado automáticamente.';
        if (el('conf-beneficiario')) el('conf-beneficiario').textContent = ob.beneficiario || item?.beneficiario || '—';
        if (el('conf-concepto')) el('conf-concepto').textContent = ob.descripcion || item?.descripcion || '—';
        if (el('conf-monto')) el('conf-monto').textContent = `S/ ${monto.toFixed(2)}`;
        if (el('conf-medio')) el('conf-medio').textContent = ob.metodo_pago || `MP · Tarjeta${conf.last_four_digits ? ' •••• ' + conf.last_four_digits : ''}`;
        if (el('conf-operacion')) el('conf-operacion').textContent = ob.nro_operacion || (resp?.paymentId ? `MP-${String(resp.paymentId).slice(-12)}` : '—');
        if (el('conf-estado')) el('conf-estado').textContent = `${conf.status || 'processed'} / ${conf.status_detail || 'accredited'}`;
        const linkPdf = el('conf-pdf');
        if (linkPdf && idDeuda) linkPdf.href = `/api/obligaciones/${idDeuda}/comprobante`;
        const btnCerrar = el('conf-cerrar');
        if (btnCerrar) btnCerrar.onclick = () => modal.close();
        if (window.lucide) window.lucide.createIcons();
        if (!modal.open) modal.showModal();
    }

    async function abrirPagoDirecto(item) {
        itemActual = item;
        try {
            const nueva = await api('config');
            if (nueva.publicKey !== configActual.publicKey) mpSdk = null;
            configActual = nueva;
        } catch (error) {
            Toast.error(error.message);
            return;
        }

        if (configActual.errorCuenta) {
            Toast.error(configActual.errorCuenta);
            return;
        }
        const tarjetaHabilitada = configActual.medios.includes('tarjeta') || Boolean(configActual.tarjetaGuardada);
        if (!configActual.habilitado || !tarjetaHabilitada) {
            Toast.warning('El gerente debe habilitar el pago con tarjeta en Configuración.');
            return;
        }

        const sdk = obtenerSdk();
        if (!sdk) {
            Toast.error('No se pudo cargar el SDK de Mercado Pago. Verifica tu conexión a internet.');
            return;
        }

        el('orden-empresa').textContent = (configActual.sandbox ? 'PRUEBA · Sin cargo real · ' : 'PRODUCCIÓN · Cargo real · ') +
            `${item.beneficiario} · ${item.descripcion}`;
        el('orden-total').textContent = `S/ ${Number(item.monto).toFixed(2)}`;
        const comercio = configActual.comercio;
        if (!configActual.sandbox && !comercio?.id) {
            Toast.error('No se pudo verificar la cuenta receptora. Actualiza la página.');
            return;
        }
        el('comercio').textContent = comercio?.id
            ? `Cuenta receptora de Mercado Pago · ${comercio.nombre} (ID ${comercio.id})`
            : 'Cuenta de prueba de Mercado Pago';
        itemActual = {...item, comercioId:comercio?.id};
        el('orden-estado').textContent = '';

        // Mostrar datos del proveedor (catálogo + obligación)
        const provInfo = el('orden-proveedor-info');
        if (provInfo) {
            provInfo.innerHTML = `<div class="font-semibold text-slate-900"></div><div class="font-mono text-[11px] text-slate-600 mt-0.5"></div>`;
            provInfo.children[0].textContent = item.beneficiario;
            provInfo.children[1].textContent = `RUC/DNI: ${item.ruc_beneficiario || 'S/N'}`;
            if (window.ProveedoresModule?.buscarParaDeuda) {
                window.ProveedoresModule.buscarParaDeuda(item).then(prov => {
                    if (!prov) return;
                    provInfo.replaceChildren();
                    const d1 = document.createElement('div');
                    d1.className = 'font-semibold text-slate-900';
                    d1.textContent = prov.razon_social + (prov.nombre_comercial ? ` (${prov.nombre_comercial})` : '');
                    const d2 = document.createElement('div');
                    d2.className = 'font-mono text-[11px] text-slate-600 mt-0.5';
                    d2.textContent = `${String(prov.ruc).length === 8 ? 'DNI' : 'RUC'}: ${prov.ruc}`;
                    provInfo.append(d1, d2);
                    const bancarios = [
                        prov.banco && prov.numero_cuenta ? `${prov.banco} · Cta: ${prov.numero_cuenta}` : (prov.banco || prov.numero_cuenta),
                        prov.cci ? `CCI: ${prov.cci}` : null,
                        prov.codigo_pago_referencia ? `Ref: ${prov.codigo_pago_referencia}` : null
                    ].filter(Boolean);
                    if (bancarios.length) {
                        const d3 = document.createElement('div');
                        d3.className = 'text-[11px] text-slate-700 font-mono mt-1 pt-1 border-t border-slate-200';
                        d3.textContent = bancarios.join('  |  ');
                        provInfo.append(d3);
                    }
                }).catch(() => {});
            }
        }

        const panelGuardada = el('panel-tarjeta-guardada');
        const panelOtra = el('panel-tarjeta');
        const btnUsarOtra = el('btn-usar-otra-tarjeta');
        const btnVolverGuardada = el('btn-volver-guardada');
        const tarjeta = configActual.tarjetaGuardada;

        const dialogo = el('orden');
        dialogo.onclose = () => { desmontarBrick(); };
        dialogo.showModal();

        async function mostrarVista(modo) {
            el('orden-estado').textContent = '';
            const esGuardada = modo === 'guardada' && Boolean(tarjeta);
            if (panelGuardada) panelGuardada.classList.toggle('hidden', !esGuardada);
            if (panelOtra) panelOtra.classList.toggle('hidden', esGuardada);
            if (btnVolverGuardada) btnVolverGuardada.classList.toggle('hidden', !tarjeta || esGuardada);

            if (esGuardada) {
                await desmontarBrick();
                const esUnClic = Boolean(configActual.pagoUnClicListo);
                el('orden-saved-brand').textContent = `${tarjeta.brand || 'Tarjeta'} · ${etiquetaTipoTarjeta(tarjeta.paymentTypeId)}`;
                el('orden-saved-last4').textContent = `•••• •••• •••• ${tarjeta.lastFour || '****'}`;
                el('orden-saved-meta').textContent = esUnClic
                    ? 'Pago instantáneo autorizado por Gerencia'
                    : 'Mercado Pago pide el CVV en cada pago. No se guarda.';
                const cvvWrap = el('saved-cvv-wrap');
                const cvvInput = el('saved-cvv');
                const btnConfirmar = el('btn-confirmar-saved');
                if (cvvWrap) cvvWrap.classList.toggle('hidden', esUnClic);
                if (cvvInput) {
                    cvvInput.required = !esUnClic;
                    cvvInput.value = '';
                    if (!esUnClic) setTimeout(() => cvvInput.focus(), 50);
                }
                if (btnConfirmar) {
                    btnConfirmar.textContent = esUnClic
                        ? `Pagar S/ ${Number(item.monto).toFixed(2)} ahora (1 clic)`
                        : 'Confirmar Pago';
                }
            } else {
                await renderCardBrick(sdk, item);
            }
        }

        if (btnUsarOtra) btnUsarOtra.onclick = () => mostrarVista('otra');
        if (btnVolverGuardada) btnVolverGuardada.onclick = () => mostrarVista('guardada');

        const formSaved = el('form-saved-card');
        if (formSaved) {
            formSaved.onsubmit = async (e) => {
                e.preventDefault();
                if (!tarjeta) return;
                const esUnClic = Boolean(configActual.pagoUnClicListo);
                const cvvInput = el('saved-cvv');
                let securityCode = '';
                if (!esUnClic) {
                    securityCode = String(cvvInput?.value || '').replace(/\D/g, '');
                    if (!/^\d{3,4}$/.test(securityCode)) {
                        el('orden-estado').textContent = 'Ingresa el código de seguridad (CVV) de 3 o 4 dígitos.';
                        return;
                    }
                }

                const btn = el('btn-confirmar-saved');
                await window.conCarga(btn, 'Procesando pago...', async () => {
                    el('orden-estado').textContent = esUnClic
                        ? 'Procesando pago instantáneo 1-clic...'
                        : 'Validando tarjeta y procesando pago...';
                    try {
                        const payload = {
                            comercioId: itemActual.comercioId,
                            id: itemActual.id,
                            revision: itemActual.revision,
                            medio: 'tarjeta',
                            usarTarjetaGuardada: true,
                            deviceSessionId: window.MP_DEVICE_SESSION_ID || undefined
                        };
                        if (esUnClic) {
                            payload.pagoUnClic = true;
                        } else {
                            const cardToken = await sdk.createCardToken({
                                cardId: tarjeta.cardId,
                                securityCode
                            });
                            if (!cardToken?.id) throw new Error('No se pudo tokenizar la tarjeta guardada.');
                            payload.token = cardToken.id;
                        }

                        const resp = await api('pagar', payload, 'POST');

                        if (cvvInput) cvvInput.value = '';
                        dialogo.close();
                        document.getElementById('modal-pagar-obligacion')?.classList.add('hidden');
                        Toast.success(resp.mensaje || 'Pago con tarjeta corporativa aprobado y certificado.');
                        mostrarConfirmacionPago(resp, itemActual);
                        if (window.AsistenteModule) await window.AsistenteModule.cargarObligaciones();
                    } catch (err) {
                        if (cvvInput) cvvInput.value = '';
                        el('orden-estado').textContent = err.message || 'No se pudo completar el pago con la tarjeta guardada.';
                    }
                });
            };
        }

        await mostrarVista(tarjeta ? 'guardada' : 'otra');
    }

    async function renderCardBrick(sdk, item) {
        await desmontarBrick();
        const cont = el('card-brick-container');
        if (!cont) return;
        cont.innerHTML = '<p class="text-xs text-slate-500 py-4 text-center">Cargando formulario seguro de tarjeta...</p>';

        const bricksBuilder = sdk.bricks();
        const settings = {
            initialization: {
                amount: Number(item.monto),
                payer: {
                    email: configActual.correoPagador || 'pagos@castillorobles.pe'
                }
            },
            customization: {
                paymentMethods: { maxInstallments: 1 },
                visual: {
                    style: { theme: 'default' },
                    hideFormTitle: true
                }
            },
            callbacks: {
                onReady: () => {
                    const p = cont.querySelector('p');
                    if (p) p.remove();
                },
                onSubmit: (formData, additionalData) => {
                    el('orden-estado').textContent = 'Procesando pago con tarjeta...';
                    return api('pagar', {
                        comercioId: itemActual.comercioId,
                        id: item.id,
                        revision: item.revision,
                        medio: 'tarjeta',
                        usarTarjetaGuardada: false,
                        token: formData.token,
                        paymentMethodId: formData.payment_method_id,
                        paymentTypeId: additionalData?.paymentTypeId || 'credit_card',
                        installments: formData.installments || 1,
                        payerEmail: formData.payer?.email || configActual.correoPagador,
                        payerDocType: formData.payer?.identification?.type,
                        payerDocNumber: formData.payer?.identification?.number,
                        lastFour: additionalData?.lastFourDigits || undefined,
                        deviceSessionId: window.MP_DEVICE_SESSION_ID || undefined
                    }, 'POST').then(async (resp) => {
                        el('orden').close();
                        document.getElementById('modal-pagar-obligacion')?.classList.add('hidden');
                        Toast.success(resp.mensaje || 'Pago con tarjeta aprobado y certificado.');
                        mostrarConfirmacionPago(resp, itemActual);
                        if (window.AsistenteModule) await window.AsistenteModule.cargarObligaciones();
                    }).catch((err) => {
                        el('orden-estado').textContent = err.message || 'No se pudo procesar el pago con tarjeta.';
                        throw err;
                    });
                },
                onError: (err) => {
                    el('orden-estado').textContent = err?.message || 'Revisa los datos de la tarjeta.';
                }
            }
        };

        cardBrickController = await bricksBuilder.create('cardPayment', 'mp-card-brick-container', settings);
    }

    return { iniciar, proveedor, cargarAjustes };
})();
