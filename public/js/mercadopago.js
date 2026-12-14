window.PagoMP = (() => {
    const el = id => document.getElementById('mp-' + id);
    let configActual = { habilitado: false, sandbox: false, publicKey: null, medios: [], notaAdmin: '', correoPagador: '' };
    let mpSdk = null;
    let cardBrickController = null;
    let itemActual = null;

    async function api(ruta, datos, method = 'GET') {
        const res = await fetch('/api/mp/' + ruta, datos ? {
            method,
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(datos)
        } : { method });
        const json = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(json.mensaje || 'Error al comunicarse con Mercado Pago.');
        return json;
    }

    function obtenerSdk() {
        if (!configActual.publicKey || typeof window.MercadoPago !== 'function') return null;
        if (!mpSdk) {
            mpSdk = new window.MercadoPago(configActual.publicKey, { locale: 'es-PE' });
        }
        return mpSdk;
    }

    async function iniciar(user) {
        try {
            configActual = await api('config');
        } catch {
            // Silencioso si no hay sesión o red
        }
    }

    async function cargarAjustes() {
        try {
            configActual = await api('config');
            const estadoCreds = el('creds-estado');
            if (estadoCreds) {
                const origenTxt = configActual.origen === 'web' ? 'Guardadas en web' : 'Variables del servidor';
                estadoCreds.textContent = configActual.habilitado
                    ? (configActual.sandbox
                        ? `PRUEBA activa (${origenTxt}) · Sin cobros reales`
                        : `PRODUCCIÓN activa (${origenTxt}) · Cobros reales`)
                    : 'Sin credenciales de Mercado Pago configuradas.';
                estadoCreds.className = configActual.habilitado
                    ? 'text-xs font-semibold px-2.5 py-1 rounded bg-emerald-50 border border-emerald-200 text-emerald-800'
                    : 'text-xs font-semibold px-2.5 py-1 rounded bg-amber-50 border border-amber-200 text-amber-800';
            }

            const form = el('form-ajustes');
            if (!form) return;
            const chkYape = form.querySelector('input[value="yape"]');
            const chkTarjeta = form.querySelector('input[value="tarjeta"]');
            chkYape.checked = configActual.medios.includes('yape');
            chkTarjeta.checked = configActual.medios.includes('tarjeta');
            el('admin-nota').value = configActual.notaAdmin || '';
            el('admin-correo').value = configActual.correoPagador || '';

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
            el('ajustes-aviso').textContent = '';

            form.onsubmit = async (e) => {
                e.preventDefault();
                const medios = [];
                if (chkYape.checked) medios.push('yape');
                if (chkTarjeta.checked) medios.push('tarjeta');
                const btn = form.querySelector('button[type="submit"]');
                btn.disabled = true;
                el('ajustes-aviso').textContent = '';
                try {
                    const payload = {
                        medios,
                        notaAdmin: el('admin-nota').value.trim(),
                        correoPagador: el('admin-correo').value.trim()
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
                    el('ajustes-aviso').textContent = err.message;
                } finally {
                    btn.disabled = false;
                }
            };
        } catch (err) {
            Toast.error(err.message);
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

        if (!item || item.categoria !== 'proveedores' || item.estado !== 'pendiente') return;
        if (!configActual.habilitado || !configActual.medios.length) return;

        const badge = el('modo-badge');
        if (badge) badge.textContent = configActual.sandbox ? 'Modo Prueba' : 'Producción';

        const nota = el('nota-config');
        if (nota) {
            if (configActual.notaAdmin) {
                nota.textContent = `Cuenta configurada por admin: ${configActual.notaAdmin}`;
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

    async function abrirPagoDirecto(item) {
        itemActual = item;
        try {
            configActual = await api('config');
        } catch {}

        if (!configActual.habilitado || !configActual.medios.length) {
            Toast.warning('El administrador debe habilitar Yape o Tarjeta primero.');
            return;
        }

        const sdk = obtenerSdk();
        if (!sdk) {
            Toast.error('No se pudo cargar el SDK de Mercado Pago. Verifica tu conexión a internet.');
            return;
        }

        el('orden-empresa').textContent = `${item.beneficiario} · ${item.descripcion}`;
        el('orden-total').textContent = `S/ ${Number(item.monto).toFixed(2)}`;
        el('orden-estado').textContent = '';

        const tabYape = el('tab-yape');
        const tabTarjeta = el('tab-tarjeta');
        const panelYape = el('panel-yape');
        const panelTarjeta = el('panel-tarjeta');

        const tieneYape = configActual.medios.includes('yape');
        const tieneTarjeta = configActual.medios.includes('tarjeta');
        tabYape.classList.toggle('hidden', !tieneYape);
        tabTarjeta.classList.toggle('hidden', !tieneTarjeta);

        const correoInput = el('yape-email');
        if (correoInput && !correoInput.value) {
            correoInput.value = configActual.correoPagador || 'pagos@castillorobles.pe';
        }

        const dialogo = el('orden');
        dialogo.onclose = () => { desmontarBrick(); };
        dialogo.showModal();

        async function activarTab(medio) {
            el('orden-estado').textContent = '';
            tabYape.classList.toggle('bg-slate-900', medio === 'yape');
            tabYape.classList.toggle('text-white', medio === 'yape');
            tabYape.classList.toggle('bg-slate-100', medio !== 'yape');
            tabYape.classList.toggle('text-slate-700', medio !== 'yape');

            tabTarjeta.classList.toggle('bg-slate-900', medio === 'tarjeta');
            tabTarjeta.classList.toggle('text-white', medio === 'tarjeta');
            tabTarjeta.classList.toggle('bg-slate-100', medio !== 'tarjeta');
            tabTarjeta.classList.toggle('text-slate-700', medio !== 'tarjeta');

            panelYape.classList.toggle('hidden', medio !== 'yape');
            panelTarjeta.classList.toggle('hidden', medio !== 'tarjeta');

            if (medio === 'tarjeta') {
                await renderCardBrick(sdk, item);
            } else {
                await desmontarBrick();
            }
        }

        tabYape.onclick = () => activarTab('yape');
        tabTarjeta.onclick = () => activarTab('tarjeta');

        el('form-yape').onsubmit = async (e) => {
            e.preventDefault();
            const phoneNumber = el('yape-phone').value.replace(/\D/g, '');
            const otp = el('yape-otp').value.replace(/\D/g, '');
            const payerEmail = el('yape-email').value.trim();
            if (!/^\d{9}$/.test(phoneNumber)) {
                el('orden-estado').textContent = 'Ingresa un celular Yape válido de 9 dígitos.';
                return;
            }
            if (!/^\d{6}$/.test(otp)) {
                el('orden-estado').textContent = 'Ingresa el código de aprobación Yape de 6 dígitos.';
                return;
            }
            const btn = el('btn-pagar-yape');
            btn.disabled = true;
            el('orden-estado').textContent = 'Procesando pago con Yape...';
            try {
                const yape = sdk.yape({ otp, phoneNumber });
                const yapeToken = await yape.create();
                if (!yapeToken?.id) throw new Error('No se pudo generar el token de Yape.');

                const resp = await api('pagar', {
                    id: itemActual.id,
                    revision: itemActual.revision,
                    medio: 'yape',
                    token: yapeToken.id,
                    payerPhone: phoneNumber,
                    payerEmail
                }, 'POST');

                dialogo.close();
                document.getElementById('modal-pagar-obligacion')?.classList.add('hidden');
                Toast.success(resp.mensaje || 'Pago con Yape aprobado y certificado.');
                if (window.AsistenteModule) await window.AsistenteModule.cargarObligaciones();
            } catch (err) {
                el('orden-estado').textContent = err.message || 'No se pudo completar el pago con Yape.';
            } finally {
                btn.disabled = false;
            }
        };

        await activarTab(tieneYape ? 'yape' : 'tarjeta');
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
                paymentMethods: {
                    maxInstallments: 1
                },
                visual: {
                    style: { theme: 'default' }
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
                        id: item.id,
                        revision: item.revision,
                        medio: 'tarjeta',
                        token: formData.token,
                        paymentMethodId: formData.payment_method_id,
                        paymentTypeId: additionalData?.paymentTypeId || 'credit_card',
                        installments: formData.installments || 1,
                        payerEmail: formData.payer?.email || configActual.correoPagador,
                        payerDocType: formData.payer?.identification?.type,
                        payerDocNumber: formData.payer?.identification?.number
                    }, 'POST').then(async (resp) => {
                        el('orden').close();
                        document.getElementById('modal-pagar-obligacion')?.classList.add('hidden');
                        Toast.success(resp.mensaje || 'Pago con tarjeta aprobado y certificado.');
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
