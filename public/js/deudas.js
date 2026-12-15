window.Deudas = (() => {
    const formatMoney = n => 'S/ ' + Number(n).toLocaleString('es-PE',{minimumFractionDigits:2,maximumFractionDigits:2});
    const el = id => document.getElementById(id);
    const ocultar = (id, valor) => el(id).classList.toggle('hidden', valor);
    const manejar = fn => async event => {
        const boton = event.currentTarget;
        boton.disabled = true;
        try { await fn(); }
        catch (error) { Toast.error(error.message); }
        finally { boton.disabled = false; }
    };

    async function api(ruta, datos, method = 'POST') {
        const r = await solicitar('/api/deudas/' + ruta, datos && {
            method, headers:{'Content-Type':'application/json'}, body:JSON.stringify(datos)
        });
        const respuesta = await r.json();
        if (!r.ok) throw new Error(respuesta.mensaje);
        return respuesta;
    }

    function periodo() {
        const mes = el('gerente-anio').value + '-' + el('gerente-mes').value.padStart(2,'0');
        el('abrir-pdf').href = '/api/deudas/mensual?mes=' + mes;
        return mes;
    }

    let mesSeleccionadoAnual = '';

    function detalle(item, boton) {
        mesSeleccionadoAnual = item.mes;
        for (const b of el('barras').children) b.setAttribute('aria-pressed',String(b === boton));
        const liquidado = Math.max(0, +(item.total - item.saldo).toFixed(2));
        el('mes-detalle').textContent = [item.mes, 'Total ' + formatMoney(item.total),
            'Pendiente ' + formatMoney(item.saldo)].join(' · ');
        el('pdf-detalle').href = '/api/deudas/mensual?mes=' + item.mes;

        const resumen = el('resumen-mes-anual');
        if (resumen) {
            resumen.replaceChildren();
            for (const [titulo, valor, clase] of [
                ['Total del mes', formatMoney(item.total), 'bg-slate-50 border-slate-200 text-slate-900'],
                ['Ya liquidado (ver PDF)', formatMoney(liquidado), 'bg-emerald-50 border-emerald-200 text-emerald-800'],
                ['Pendiente por pagar', formatMoney(item.saldo), 'bg-blue-50 border-blue-200 text-blue-900']
            ]) {
                const card = document.createElement('div');
                card.className = 'rounded border p-2.5 ' + clase;
                const lbl = document.createElement('span');
                lbl.className = 'block text-[10px] uppercase font-semibold opacity-80';
                lbl.textContent = titulo;
                const num = document.createElement('strong');
                num.className = 'font-mono-numbers text-sm';
                num.textContent = valor;
                card.append(lbl, num);
                resumen.append(card);
            }
        }

        const lista = el('filas-detalle');
        lista.replaceChildren();
        if (!item.pendientes.length) {
            const vacio = document.createElement('p');
            vacio.className = 'text-xs text-slate-500 py-4 text-center bg-slate-50 rounded border border-slate-200';
            vacio.textContent = item.total > 0
                ? 'Todas las deudas de este mes ya están pagadas (consúltalas en el PDF).'
                : 'Sin deudas registradas en este mes.';
            lista.append(vacio);
            return;
        }

        const tabla = document.createElement('table');
        tabla.className = 'w-full text-left dense-table border border-slate-200 rounded';
        tabla.innerHTML = '<thead><tr><th>Vencimiento</th><th>Beneficiario</th><th>Concepto</th><th>Comprobante</th><th class="text-right">Importe</th></tr></thead>';
        const tbody = document.createElement('tbody');
        for (const deuda of item.pendientes) {
            const tr = document.createElement('tr');
            const tdFecha = document.createElement('td');
            tdFecha.className = 'font-mono-numbers text-xs text-slate-600';
            tdFecha.textContent = formatFechaDDMMAA(deuda.fecha);

            const tdProv = document.createElement('td');
            tdProv.className = 'text-xs text-slate-700';
            tdProv.textContent = deuda.proveedor;

            const tdConcepto = document.createElement('td');
            tdConcepto.className = 'text-xs font-medium text-slate-900';
            tdConcepto.style.whiteSpace = 'normal';
            const tituloConcepto = document.createElement('div');
            tituloConcepto.textContent = deuda.concepto;
            tdConcepto.append(tituloConcepto);
            if (deuda.detalles?.length) {
                const lineas = document.createElement('div');
                lineas.className = 'mt-1';
                Desglose.mostrar(lineas, deuda.detalles);
                tdConcepto.append(lineas);
            }

            const tdDoc = document.createElement('td');
            tdDoc.className = 'font-mono text-xs text-slate-600';
            tdDoc.textContent = deuda.documento || '—';

            const tdMonto = document.createElement('td');
            tdMonto.className = 'text-right font-mono-numbers font-semibold text-xs text-slate-900';
            tdMonto.textContent = formatMoney(deuda.monto);

            tr.append(tdFecha, tdProv, tdConcepto, tdDoc, tdMonto);
            tbody.append(tr);
        }
        tabla.append(tbody);
        lista.append(tabla);
    }

    async function anual() {
        const barras = el('barras');
        if (barras) barras.innerHTML = '<p class="col-span-12 text-center py-12 text-xs text-slate-500">Cargando gráfico de 12 meses...</p>';
        const {meses} = await api('anual');
        const max = Math.max(1,...meses.map(m => m.total));
        barras.replaceChildren();
        for (const item of meses) {
            const b = document.createElement('button');
            const liquidado = Math.max(0, +(item.total - item.saldo).toFixed(2));
            b.setAttribute('aria-label',item.mes + ' · ' + formatMoney(item.total));
            b.title = `${item.mes}\nTotal: ${formatMoney(item.total)}\nLiquidado: ${formatMoney(liquidado)}\nPendiente: ${formatMoney(item.saldo)} (${item.pendientes.length})`;
            const alturaTotal = item.total ? Math.max(4, Math.round(130 * item.total / max)) : 0;
            const alturaPend = item.total && item.saldo ? Math.max(2, Math.round(alturaTotal * (item.saldo / item.total))) : 0;
            const alturaPag = Math.max(0, alturaTotal - alturaPend);

            const barra = document.createElement('div');
            barra.className = 'barra-col';
            barra.style.height = alturaTotal + 'px';
            if (alturaPend > 0) {
                const p = document.createElement('div');
                p.className = 'barra-pendiente';
                p.style.height = alturaPend + 'px';
                barra.append(p);
            }
            if (alturaPag > 0) {
                const g = document.createElement('div');
                g.className = 'barra-pagada';
                g.style.height = alturaPag + 'px';
                barra.append(g);
            }

            const fecha = new Date(item.mes + '-01T12:00:00');
            const labelMonto = document.createElement('span');
            labelMonto.className = 'font-semibold text-[10px]';
            labelMonto.textContent = item.total ? item.total.toLocaleString('es-PE',{maximumFractionDigits:2}) : '0';
            const labelMes = document.createElement('span');
            labelMes.className = 'capitalize text-[11px]';
            labelMes.textContent = fecha.toLocaleDateString('es-PE',{month:'short',year:'2-digit'});

            b.append(labelMonto,barra,labelMes);
            b.onclick = () => detalle(item,b);
            barras.append(b);
        }
        barras.lastChild.click();
        if (barras.parentElement) barras.parentElement.scrollLeft = barras.scrollWidth;
    }

    async function avisos() {
        const boton = el('activar-avisos');
        const probar = el('probar-avisos');
        const estado = el('estado-avisos');
        if (!window.isSecureContext || !navigator.serviceWorker || !window.PushManager || !window.Notification) {
            boton.disabled = true;
            ocultar('probar-avisos',true);
            estado.textContent = 'Usa HTTPS o localhost y un navegador compatible con notificaciones push.';
            return;
        }
        const actualizar = sub => {
            boton.textContent = sub ? 'Desactivar avisos del dispositivo' : 'Activar avisos del dispositivo';
            ocultar('probar-avisos',!sub);
        };
        const registro = await navigator.serviceWorker.getRegistration('/');
        if (registro) registro.update().catch(() => {});
        actualizar(await registro?.pushManager.getSubscription());
        if (probar) probar.onclick = manejar(async () => {
            const sw = await navigator.serviceWorker.ready;
            const sub = await sw.pushManager.getSubscription();
            if (!sub) return actualizar(null);
            const prueba = crypto.randomUUID();
            let confirmar, temporizador;
            const mostrado = new Promise(resolve => { confirmar = resolve; });
            const recibir = ({data}) => {
                if (data?.tipo === 'aviso-mostrado' && data.prueba === prueba) confirmar(true);
            };
            navigator.serviceWorker.addEventListener('message', recibir);
            estado.textContent = 'Enviando prueba al dispositivo…';
            try {
                await api('probar-aviso',{suscripcion:sub.toJSON(),prueba});
                estado.textContent = 'Envío aceptado. Esperando confirmación del navegador…';
                temporizador = setTimeout(() => confirmar(false), 15000);
                if (await mostrado) {
                    estado.textContent = 'El navegador confirmó que mostró la notificación.';
                    Toast.success(estado.textContent);
                } else {
                    estado.textContent = 'Envío aceptado sin confirmación en 15 segundos. Revisa los permisos y vuelve a probar.';
                }
            } catch (error) {
                estado.textContent = 'No se pudo confirmar el envío. Desactiva y reactiva los avisos para renovar la suscripción.';
                throw error;
            } finally {
                clearTimeout(temporizador);
                navigator.serviceWorker.removeEventListener('message', recibir);
            }
        });
        boton.onclick = manejar(async () => {
            if (Notification.permission !== 'granted' && await Notification.requestPermission() !== 'granted') {
                estado.textContent = 'Habilita las notificaciones en los permisos del sitio.';
                return;
            }
            await navigator.serviceWorker.register('/sw.js');
            const sw = await navigator.serviceWorker.ready;
            let sub = await sw.pushManager.getSubscription();
            const activo = !sub;
            if (activo) {
                const {clave} = await api('clave');
                const bytes = atob(clave.replace(/-/g,'+').replace(/_/g,'/'));
                sub = await sw.pushManager.subscribe({userVisibleOnly:true,
                    applicationServerKey:Uint8Array.from(bytes,c=>c.charCodeAt(0))});
            }
            try { await api('dispositivo',{suscripcion:sub.toJSON(),activo}); }
            catch (error) {
                if (activo) await sub.unsubscribe();
                throw error;
            }
            if (!activo) await sub.unsubscribe();
            actualizar(activo && sub);
            estado.textContent = activo ? 'Avisos diarios activos, incluso al cerrar la pestaña.' : 'Avisos desactivados.';
        });
    }

    async function proveedor(item) {
        ocultar('pago-demo',true);
        if (item.categoria !== 'proveedores') return;
        try {
            const {demo,activos} = await api('medios');
            if (!demo || el('pagar-id').value !== String(item.id)) return;
            const selector = el('medio-elegido');
            selector.replaceChildren(...activos.map(m => new Option(m,m)));
            if (!activos.length) selector.add(new Option('El gerente debe habilitar un medio',''));
            el('simular').disabled = !activos.length;
            el('simular').onclick = manejar(async () => {
                if (!confirm('¿Simular el pago de ' + formatMoney(item.monto) + ' a ' + item.beneficiario + '?')) return;
                await api('simular',{id:item.id,medio:selector.value,confirmado:true,monto:item.monto});
                ocultar('modal-pagar-obligacion',true);
                Toast.success('Simulación guardada con voucher de prueba.');
                await AsistenteModule.cargarObligaciones();
            });
            ocultar('pago-demo',false);
        } catch (error) { Toast.error(error.message); }
    }

    function iniciar(user) {
        const admin = user.rol === 'gerente';
        ocultar('ver-anual',!admin);
        ocultar('medios-demo',true);
        avisos().catch(() => { el('estado-avisos').textContent = 'No se pudo consultar el permiso de avisos.'; });
        api('medios').then(({demo}) => {
            ocultar('modo-demo',!demo);
            ocultar('medios-demo',!demo || !admin);
        }).catch(e => Toast.error(e.message));
        if (!admin) return;
        const btnGrafico = el('btn-grafico-anual');
        if (btnGrafico) btnGrafico.onclick = () => {
            if (window.switchAppModule) window.switchAppModule('anual');
            else anual().catch(e => Toast.error(e.message));
        };
        el('gerente-mes').onchange = periodo;
        const envio = el('enviar-pdf');
        const envioAnual = el('btn-enviar-pdf-anual');
        envio.disabled = true;
        if (envioAnual) envioAnual.disabled = true;
        let correoDestinoActual = '';
        async function actualizarEstadoCorreo() {
            try {
                const {disponible, destinatario} = await api('correo');
                correoDestinoActual = destinatario || '';
                envio.disabled = !disponible;
                envio.textContent = disponible ? 'Enviar por correo' : 'Correo sin configurar';
                envio.title = disponible ? 'Elegir correo y enviar el reporte PDF' : 'Configura el correo SMTP en el módulo Configuración.';
                if (envioAnual) {
                    envioAnual.disabled = !disponible;
                    envioAnual.textContent = disponible ? 'Enviar PDF por correo' : 'Correo sin configurar';
                }
            } catch (e) {
                Toast.error(e.message);
            }
        }
        actualizarEstadoCorreo();
        window.Deudas_actualizarCorreo = actualizarEstadoCorreo;

        const abrirDialogoEnvio = (mes) => {
            const dialogo = el('modal-enviar-pdf');
            const inputDestino = el('enviar-pdf-destino');
            const aviso = el('enviar-pdf-aviso');
            el('enviar-pdf-mes').textContent = mes;
            if (inputDestino) inputDestino.value = correoDestinoActual;
            if (aviso) aviso.textContent = '';
            dialogo.showModal();
            el('form-enviar-pdf').onsubmit = async (e) => {
                e.preventDefault();
                const destino = inputDestino.value.trim();
                const btn = el('btn-confirmar-enviar-pdf');
                if (aviso) aviso.textContent = '';
                await window.conCarga(btn, 'Enviando PDF...', async () => {
                    try {
                        const r = await api('enviar', { mes, destino });
                        dialogo.close();
                        Toast.success(`El proveedor aceptó el PDF de ${mes} para ${r.destinatario || destino}. Revisa la bandeja de entrada.`);
                    } catch (err) {
                        if (aviso) aviso.textContent = err.message;
                    }
                });
            };
        };

        envio.onclick = manejar(async () => abrirDialogoEnvio(periodo()));
        if (envioAnual) envioAnual.onclick = manejar(async () => abrirDialogoEnvio(mesSeleccionadoAnual || periodo()));
        const opciones = [...el('config-demo').querySelectorAll('input')];
        el('medios-demo').onclick = manejar(async () => {
            const {activos} = await api('medios');
            opciones.forEach(o => { o.checked = activos.includes(o.value); });
            el('config-demo').showModal();
        });
        el('guardar-medios').onclick = manejar(async () => {
            await api('medios',{activos:opciones.filter(o=>o.checked).map(o=>o.value)},'PUT');
            el('config-demo').close();
            Toast.success('Medios de prueba actualizados.');
        });
    }
    return {
        iniciar,
        periodo,
        proveedor,
        cargarAnual: () => anual().catch(e => Toast.error(e.message)),
        actualizarEstadoCorreo: () => window.Deudas_actualizarCorreo && window.Deudas_actualizarCorreo()
    };
})();
