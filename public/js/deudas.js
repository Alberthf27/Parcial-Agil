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

    function detalle(item, boton) {
        for (const b of el('barras').children) b.setAttribute('aria-pressed',String(b === boton));
        el('mes-detalle').textContent = [item.mes, 'Total ' + formatMoney(item.total),
            'Pendiente ' + formatMoney(item.saldo)].join(' · ');
        el('pdf-detalle').href = '/api/deudas/mensual?mes=' + item.mes;
        const lista = el('filas-detalle');
        lista.replaceChildren();
        if (!item.pendientes.length) lista.textContent = 'Sin deudas pendientes en este mes.';
        for (const deuda of item.pendientes) {
            const fila = document.createElement('p');
            fila.textContent = [formatFechaDDMMAA(deuda.fecha), deuda.proveedor, deuda.documento, deuda.concepto,
                formatMoney(deuda.monto)].filter(Boolean).join(' · ');
            const lineas = document.createElement('div');
            Desglose.mostrar(lineas,deuda.detalles);
            lista.append(fila,lineas);
        }
    }

    async function anual() {
        const {meses} = await api('anual');
        const max = Math.max(1,...meses.map(m => m.total));
        const barras = el('barras');
        barras.replaceChildren();
        for (const item of meses) {
            const b = document.createElement('button');
            b.setAttribute('aria-label',item.mes + ' · ' + formatMoney(item.total));
            const barra = document.createElement('i');
            barra.style.height = (item.total ? Math.max(3,130 * item.total / max) : 0) + 'px';
            const fecha = new Date(item.mes + '-01T12:00:00');
            b.append(item.total.toLocaleString('es-PE',{maximumFractionDigits:2}),barra,
                fecha.toLocaleDateString('es-PE',{month:'short',year:'2-digit'}));
            b.onclick = () => detalle(item,b);
            barras.append(b);
        }
        barras.lastChild.click();
        el('anual').showModal();
        barras.parentElement.scrollLeft = barras.scrollWidth;
    }

    async function avisos() {
        const boton = el('activar-avisos');
        const estado = el('estado-avisos');
        if (!window.isSecureContext || !navigator.serviceWorker || !window.PushManager || !window.Notification) {
            boton.disabled = true;
            estado.textContent = 'Usa HTTPS o localhost y un navegador compatible con notificaciones push.';
            return;
        }
        const actualizar = sub => {
            boton.textContent = sub ? 'Desactivar avisos del dispositivo' : 'Activar avisos del dispositivo';
        };
        const registro = await navigator.serviceWorker.getRegistration('/');
        actualizar(await registro?.pushManager.getSubscription());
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
        el('ver-anual').onclick = manejar(anual);
        el('gerente-mes').onchange = periodo;
        const envio = el('enviar-pdf');
        envio.disabled = true;
        api('correo').then(({disponible}) => {
            envio.disabled = !disponible;
            envio.textContent = disponible ? 'Enviar por correo' : 'Correo sin configurar';
            envio.title = disponible ? 'Enviar al destinatario configurado' : 'Configura SMTP y REPORTE_EMAIL en el servidor.';
        }).catch(e => Toast.error(e.message));
        envio.onclick = manejar(async () => {
            const mes = periodo();
            if (!confirm('¿Enviar el PDF de ' + mes + ' al correo configurado?')) return;
            await api('enviar',{mes});
            Toast.success('El servidor de correo aceptó el reporte.');
        });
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
    return {iniciar,periodo,proveedor};
})();
