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
    let serie = [], leyendo = false;
    const valorMes = m => el('anual-metrica').value==='liquidado' ? Math.max(0,Math.round((m.total-m.saldo)*100)/100) : m[el('anual-metrica').value];
    const normalizar = texto => texto.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();

    function detalle(item, boton) {
        if(mesSeleccionadoAnual!==item.mes) el('anual-buscar').value='';
        const anterior=serie[serie.indexOf(item)-1];
        const valor=valorMes(item);
        const diferencia=anterior?Math.round((valor-valorMes(anterior))*100)/100:0;
        const cambio=anterior && valorMes(anterior)>0 ? ' ('+(100*diferencia/valorMes(anterior)).toFixed(1)+'%)':'';
        const variacion=anterior ? (diferencia===0?'Sin cambios':(diferencia>0?'Subió ':'Bajó ')+formatMoney(Math.abs(diferencia))+cambio)+' frente a '+anterior.mes : 'Primer mes del período';
        el('anual-comparacion').textContent=el('anual-metrica').selectedOptions[0].text+' · '+item.mes+' · '+formatMoney(valor)+' · '+variacion;
        mesSeleccionadoAnual = item.mes;
        for (const b of el('barras').children) b.setAttribute('aria-pressed',String(b === boton));
        const liquidado = Math.max(0, +(item.total - item.saldo).toFixed(2));
        el('mes-detalle').textContent = [item.mes, 'Total ' + formatMoney(item.total),
            'Pendiente ' + formatMoney(item.saldo)].join(' · ');
        el('pdf-detalle').href = '/api/deudas/mensual?mes=' + item.mes;

        const resumen = el('resumen-mes-anual');
        if (resumen) {
            resumen.replaceChildren();
            const enMora = Number(item.enMoraCount || 0);
            const moraLegal = Number(item.moraLegal || 0);
            for (const [titulo, valor, clase] of [
                ['Total del mes', formatMoney(item.total), 'bg-slate-50 border-slate-200 text-slate-900'],
                ['Ya liquidado (ver PDF)', formatMoney(liquidado), 'bg-emerald-50 border-emerald-200 text-emerald-800'],
                ['Pendiente por pagar', formatMoney(item.saldo), 'bg-blue-50 border-blue-200 text-blue-900'],
                [
                    enMora > 0 ? `Mora legal (${enMora} venc.) · 0.03%/día` : 'Mora legal (0.03%/día)',
                    enMora > 0 ? `+ ${formatMoney(moraLegal)}` : 'S/ 0.00 · Al día',
                    enMora > 0 ? 'bg-rose-50 border-rose-300 text-rose-800' : 'bg-slate-50 border-slate-200 text-slate-600'
                ]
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
        const consulta=normalizar(el('anual-buscar').value.trim());
        const visibles=item.pendientes.filter(d=>normalizar([d.proveedor,d.concepto,d.documento].join(' ')).includes(consulta));
        visibles.sort(el('anual-orden').value==='monto'?(a,b)=>b.monto-a.monto:(a,b)=>a.fecha.localeCompare(b.fecha));
        el('anual-coincidencias').textContent=visibles.length+' de '+item.pendientes.length+' pendientes · '+formatMoney(visibles.reduce((s,d)=>s+Math.round(d.monto*100),0)/100);
        if (!visibles.length) {
            const vacio = document.createElement('p');
            vacio.className = 'text-xs text-slate-500 py-4 text-center bg-slate-50 rounded border border-slate-200';
            vacio.textContent = item.pendientes.length ? 'Sin coincidencias para esta búsqueda.' : item.total > 0
                ? 'Todas las deudas de este mes ya están pagadas (consúltalas en el PDF).'
                : 'Sin deudas registradas en este mes.';
            lista.append(vacio);
            return;
        }

        const tabla = document.createElement('table');
        tabla.className = 'w-full text-left dense-table border border-slate-200 rounded';
        tabla.innerHTML = '<thead><tr><th>Vencimiento</th><th>Beneficiario</th><th>Concepto</th><th>Comprobante</th><th class="text-right">Importe</th><th class="text-right">Mora / Penalidad</th></tr></thead>';
        const tbody = document.createElement('tbody');
        for (const deuda of visibles) {
            const tr = document.createElement('tr');
            if (deuda.enMora) tr.className = 'bg-rose-50/60';
            const tdFecha = document.createElement('td');
            tdFecha.className = 'font-mono-numbers text-xs ' + (deuda.enMora ? 'text-rose-700 font-bold' : 'text-slate-600');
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

            const tdMora = document.createElement('td');
            tdMora.className = 'text-right whitespace-nowrap text-xs';
            if (deuda.enMora) {
                const badge = document.createElement('span');
                badge.className = 'inline-block px-2 py-0.5 rounded bg-rose-100 text-rose-800 border border-rose-300 font-mono font-semibold text-[11px]';
                badge.textContent = `+ ${formatMoney(deuda.moraLegal || 0)} (${deuda.diasMora}d)`;
                tdMora.append(badge);
            } else {
                const ok = document.createElement('span');
                ok.className = 'text-[11px] text-emerald-700 font-medium';
                ok.textContent = 'Al día';
                tdMora.append(ok);
            }

            tr.append(tdFecha, tdProv, tdConcepto, tdDoc, tdMonto, tdMora);
            tbody.append(tr);
        }
        tabla.append(tbody);
        lista.append(tabla);
    }

    async function anual() {
        if(leyendo) return;
        leyendo=true;
        try {
            const {meses}=await api('anual');
            el('anual-hora').textContent='Actualizado '+new Date().toLocaleTimeString('es-PE',{timeZone:'America/Lima',hour:'2-digit',minute:'2-digit'})+' · Lima';
            if(JSON.stringify(serie)!==JSON.stringify(meses)){
                serie=meses;
                graficar();
            }
        } catch(e){
            el('anual-hora').textContent='Sin actualizar · Reintenta';
            throw e;
        } finally {leyendo=false;}
    }
    function graficar(){
        const meses=serie;
        if(!meses.length) return;
        const barras = el('barras');
        const max = Math.max(0.01,...meses.map(valorMes));
        barras.replaceChildren();
        for (const item of meses) {
            const b = document.createElement('button');
            const liquidado = Math.max(0, +(item.total - item.saldo).toFixed(2));
            const tieneMora = Number(item.enMoraCount || 0) > 0;
            b.title = `${item.mes}\nTotal: ${formatMoney(item.total)}\nLiquidado: ${formatMoney(liquidado)}\nPendiente: ${formatMoney(item.saldo)} (${item.pendientes.length})` +
                (tieneMora ? `\nEN MORA: ${item.enMoraCount} deuda(s) · Penalidad est.: +${formatMoney(item.moraLegal || 0)}` : '');
            const valor=valorMes(item);
            b.setAttribute('aria-label',b.title.replaceAll('\n',' · '));
            const alturaTotal = valor ? Math.max(4, Math.round(130 * valor / max)) : 0;
            const alturaPend = el('anual-metrica').value==='liquidado'?0:valor && item.saldo ? Math.max(2, Math.round(alturaTotal * (item.saldo / valor))) : 0;
            const alturaPag = Math.max(0, alturaTotal - alturaPend);

            const barra = document.createElement('div');
            barra.className = 'barra-col';
            barra.style.height = alturaTotal + 'px';
            if (alturaPend > 0) {
                const p = document.createElement('div');
                p.className = 'barra-pendiente';
                if (tieneMora) p.style.background = '#dc2626';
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
            labelMonto.className = 'font-semibold text-[10px]' + (tieneMora ? ' text-rose-700' : '');
            labelMonto.textContent = valor.toLocaleString('es-PE',{minimumFractionDigits:2,maximumFractionDigits:2});
            const labelMes = document.createElement('span');
            labelMes.className = 'capitalize text-[11px]' + (tieneMora ? ' text-rose-700 font-bold' : '');
            labelMes.textContent = fecha.toLocaleDateString('es-PE',{month:'short',year:'2-digit'});

            if (tieneMora) {
                const badgeMora = document.createElement('span');
                badgeMora.className = 'text-[9px] font-bold px-1.5 py-0.5 rounded bg-rose-600 text-white uppercase tracking-tight';
                badgeMora.textContent = 'MORA';
                b.append(badgeMora);
            }
            b.append(labelMonto,barra,labelMes);
            b.onclick = () => detalle(item,b);
            barras.append(b);
        }
        const elegir=i=>{
            const boton=barras.children[i];
            boton.click();
            const cont=barras.parentElement;
            cont.scrollLeft+=boton.getBoundingClientRect().left-cont.getBoundingClientRect().left-(cont.clientWidth-boton.offsetWidth)/2;
        };
        const actual=meses.findIndex(m=>m.mes===mesSeleccionadoAnual);
        elegir(actual<0?meses.length-1:actual);
        el('anual-max').onclick=()=>elegir(meses.map(valorMes).lastIndexOf(Math.max(...meses.map(valorMes))));
        el('anual-hoy').onclick=()=>elegir(meses.length-1);
        el('anual-buscar').oninput=el('anual-orden').onchange=()=>barras.querySelector('[aria-pressed=true]').click();
    }
    el('anual-metrica').onchange=graficar;
    el('anual-recargar').onclick=manejar(anual);
    setInterval(()=>{
        if(!document.hidden && !el('module-anual').classList.contains('hidden')) anual().catch(()=>{});
    },60000);

    async function avisos() {
        const boton = el('activar-avisos');
        const estado = el('estado-avisos');
        if (!boton || !estado) return;
        if (!window.isSecureContext || !navigator.serviceWorker || !window.PushManager || !window.Notification) {
            boton.disabled = true;
            estado.textContent = 'Usa HTTPS o localhost y un navegador compatible con notificaciones push.';
            return;
        }
        const esGerente = () => document.body.dataset.rol === 'gerente';
        const actualizar = sub => {
            if (sub && !esGerente()) {
                boton.textContent = 'Avisos activos en este dispositivo';
                boton.disabled = true;
                return;
            }
            boton.disabled = false;
            boton.textContent = sub ? 'Desactivar avisos del dispositivo' : 'Activar avisos del dispositivo';
        };
        const registro = await navigator.serviceWorker.getRegistration('/');
        if (registro) registro.update().catch(() => {});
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
            if (!activo && !esGerente()) {
                Toast.warning('Solo el gerente puede desactivar las notificaciones del dispositivo.');
                actualizar(sub);
                return;
            }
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
