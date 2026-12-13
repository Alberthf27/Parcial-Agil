window.PagoMP = (() => {
    const el = id => document.getElementById('mp-'+id);
    const nombres = {tarjeta:'Tarjeta',billetera:'Billetera de Mercado Pago'};
    let sandbox = false;
    let sesion = 0;
    let timer;

    async function api(ruta,datos,method='POST') {
        const r = await solicitar('/api/mp/'+ruta,datos && {
            method,headers:{'Content-Type':'application/json'},body:JSON.stringify(datos)
        });
        const resultado = await r.json();
        if (!r.ok) throw new Error(resultado.mensaje || 'No se pudo consultar Mercado Pago.');
        return resultado;
    }

    async function iniciar(user) {
        const turno = ++sesion;
        sandbox = false;
        el('modo').hidden = el('configurar').hidden = true;
        try {
            const config = await api('config');
            if (turno!==sesion || !config.sandbox) return;
            sandbox = true;
            el('modo').hidden = false;
            document.getElementById('activar-avisos').hidden = true;
            el('configurar').hidden = user.rol!=='gerente';
            el('configurar').onclick = ajustes;
            if (user.rol==='asistente') AsistenteModule.renderTabla();
        } catch { Toast.warning('No se pudo consultar el modo de pago.'); }
    }

    async function ajustes() {
        try {
            const config = await api('config');
            el('cuenta').textContent = config.configurado ? 'Vendedor de prueba · '+config.vendedor :
                'Faltan credenciales válidas. Configura .env.mp.local y reinicia el servidor de pruebas.';
            const form = el('form');
            form.hidden = !config.configurado;
            el('ruc').value = config.ruc;
            const opciones = [...form.querySelectorAll('[type=checkbox]')];
            opciones.forEach(o=>{o.checked=config.medios.includes(o.value);});
            el('aviso').textContent = '';
            el('ajustes').showModal();
            form.onsubmit = async e=>{
                e.preventDefault();
                const boton = form.querySelector('button');
                boton.disabled = true;
                try {
                    await api('config',{ruc:el('ruc').value,medios:opciones.filter(o=>o.checked).map(o=>o.value)},'PUT');
                    el('ajustes').close();
                    Toast.success('Medios de prueba actualizados.');
                } catch (error) { el('aviso').textContent = error.message; }
                finally { boton.disabled=false; }
            };
        } catch (e) { Toast.error(e.message); }
    }

    async function abrir(item) {
        const dialogo = el('orden');
        const turno = ++sesion;
        const vigente = () => dialogo.open && turno===sesion;
        el('empresa').textContent = item.beneficiario+' · '+item.ruc_beneficiario+' · '+item.descripcion;
        el('total').textContent = 'S/ '+item.monto.toFixed(2);
        el('estado').textContent = 'Consultando…';
        el('eleccion').hidden = el('verificar').hidden = el('abrir').hidden = el('voucher').hidden = true;
        el('abrir').removeAttribute('href');
        dialogo.onclose = ()=>clearInterval(timer);
        dialogo.showModal();
        let ocupado = false;
        const mensajes = {
            esperando:'Abre el checkout y usa exclusivamente la cuenta compradora de prueba.',
            pendiente:'Mercado Pago está procesando la operación. No vuelvas a pagar.',
            rechazado:'Intento rechazado o cancelado. Puedes volver a usar la misma orden mientras siga vigente.',
            expirado:'La orden venció sin pagos activos. Puedes iniciar otra desde la lista.',
            aprobado:'Pago de prueba verificado. Se generó la constancia.'
        };
        async function operar(crear) {
            if (ocupado || !vigente()) return;
            ocupado = el('crear').disabled = el('verificar').disabled = true;
            try {
                const r = crear ? await api('iniciar',{id:item.id,revision:item.revision,
                    confirmado:true,medio:el('medio').value}) : await api('verificar',{id:item.id});
                const fin = ['aprobado','expirado'].includes(r.estado);
                if (crear || fin) await AsistenteModule.cargarObligaciones();
                if (!vigente()) return;
                el('eleccion').hidden = true;
                el('estado').textContent = mensajes[r.estado];
                el('verificar').hidden = fin;
                el('abrir').hidden = !r.url;
                if (r.url) el('abrir').href = r.url;
                if (r.estado==='aprobado') {
                    el('voucher').href = '/api/obligaciones/'+item.id+'/comprobante';
                    el('voucher').hidden = false;
                }
                clearInterval(timer);
                if (!fin) timer = setInterval(()=>operar(false),15000);
            } catch (e) {
                if (vigente()) {
                    clearInterval(timer);
                    el('estado').textContent = e.message;
                    el('abrir').hidden = true;
                    el('verificar').hidden = crear;
                }
            } finally {
                ocupado=false;
                if (vigente()) el('crear').disabled=el('verificar').disabled=false;
            }
        }
        el('crear').disabled=el('verificar').disabled=false;
        el('crear').onclick = ()=>operar(true);
        el('verificar').onclick = ()=>operar(false);
        if (item.pagoMpEnCurso) return operar(false);
        try {
            const config = await api('config');
            if (!vigente()) return;
            if (!config.configurado) throw new Error('Faltan credenciales de prueba en el servidor.');
            if (config.ruc!==item.ruc_beneficiario || !config.medios.length)
                throw new Error('El gerente debe habilitar un medio para este RUC.');
            el('medio').replaceChildren(...config.medios.map(m=>new Option(nombres[m],m)));
            el('eleccion').hidden = false;
            el('estado').textContent = '';
        } catch(e) { if (vigente()) el('estado').textContent = e.message; }
    }

    function acciones(tr,item) {
        if (!sandbox || AUTH.isGerente() || item.categoria!=='proveedores' || item.estado!=='pendiente') return;
        const b = document.createElement('button');
        b.type='button';
        b.className='mp-accion';
        b.textContent=item.pagoMpEnCurso ? 'Verificar pago' : 'Mercado Pago';
        b.onclick=e=>{e.stopPropagation(); abrir(item);};
        tr.lastElementChild.append(b);
    }
    return {iniciar,acciones};
})();
