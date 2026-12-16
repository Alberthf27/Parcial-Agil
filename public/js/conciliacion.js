window.Conciliacion=(()=>{
    const el=id=>document.getElementById('sal-'+id);
    const aviso=msg=>{el('aviso').textContent=msg;};
    let gerente=false;
    async function api(path,body) {
        const r=await solicitar('/api/conciliacion/'+path, body && {
            method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)
        });
        const data=await r.json();
        if(!r.ok) throw Error(data.mensaje||'No se pudo completar la operación.');
        return data;
    }
    const accion=fn=>async e=>{
        e.preventDefault();
        const btn=e.submitter||e.currentTarget;
        btn.disabled=true;
        try { await fn(); } catch(error){aviso(error.message);}
        finally {btn.disabled=false;}
    };
    function nodo(padre,tag,texto,clase='') {
        const n=document.createElement(tag);
        n.textContent=texto;
        n.className=clase;
        padre.append(n);
        return n;
    }
    function fila(s,pendientes) {
        const tr=nodo(el('filas'),'tr','','border-t align-top');
        const celda=t=>nodo(tr,'td',t,'p-3');
        celda(s.fecha_hora_evento.replace('T',' '));
        const origen=celda(s.banco_origen||'Sin identificar');
        nodo(origen,'div',s.payload_json.simulada?'SIMULACIÓN':s.origen,'text-xs text-slate-500');
        celda(s.comercio_destino||'Sin identificar');
        celda(s.tarjeta_ult4?'•••• '+s.tarjeta_ult4:'—');
        celda(s.moneda+' '+Number(s.monto).toFixed(2)).classList.add('whitespace-nowrap','font-semibold');
        celda(s.nro_operacion);
        const estado=celda('');
        const acciones=nodo(celda(''),'div','','flex gap-2 flex-wrap min-w-[200px] items-center');
        const boton=(texto,fn)=>{nodo(acciones,'button',texto,'font-semibold text-blue-700 py-1').onclick=accion(fn);};
        if(s.estado==='pendiente_vinculacion'){
            nodo(estado,'span','Pendiente de vincular','text-amber-800 bg-amber-50 font-semibold');
            if(s.motivo_estado) nodo(estado,'p',s.motivo_estado);
            const ids=new Set(s.candidatas.map(o=>o.id));
            const lista=nodo(acciones,'select','','w-full max-w-[260px] border rounded p-2');
            lista.setAttribute('aria-label','Deuda para salida '+s.id);
            lista.add(new Option('Seleccionar deuda',''));
            for(const o of [...s.candidatas,...pendientes.filter(o=>!ids.has(o.id))]){
                const ok=ids.has(o.id);
                const op=new Option((ok?'✓ ':'')+'#'+o.id+' · '+o.beneficiario+' · '+o.descripcion+' · S/ '+Number(o.monto).toFixed(2)+' · '+String(o.fecha_vencimiento).slice(0,10),o.id);
                op.disabled=!ok;
                lista.add(op);
            }
            boton('Vincular y Certificar',async()=>{
                if(!lista.value) throw Error('Selecciona una deuda de igual monto y moneda.');
                if(!confirm('¿Marcar como pagada la deuda '+lista.selectedOptions[0].text+' con esta alerta?')) return;
                await api('salidas/'+s.id+'/vincular',{obligacion_id:Number(lista.value)});
                await cargar('Salida vinculada y PDF generado.');
            });
            if(gerente) boton('Descartar',async()=>{
                const motivo=prompt('Motivo del descarte');
                if(motivo===null) return;
                await api('salidas/'+s.id+'/descartar',{motivo});
                await cargar('Salida descartada.');
            });
        }else if(s.estado==='conciliada'){
            nodo(estado,'span',s.motivo_estado==='Conciliación manual'?'Conciliada manualmente':'Conciliada automáticamente','text-emerald-800 bg-emerald-50 font-semibold');
            const pdf=nodo(acciones,'a','PDF #'+s.obligacion_id,'text-blue-700 font-semibold');
            pdf.href='/api/obligaciones/'+Number(s.obligacion_id)+'/comprobante';
            pdf.target='_blank';
            pdf.rel='noopener';
        }else{
            nodo(estado,'strong','Descartada','text-slate-500');
            nodo(estado,'p',s.motivo_estado);
        }
        boton('Ver JSON',()=>{
            el('json').querySelector('pre').textContent=JSON.stringify(s.payload_json,null,2);
            el('json').showModal();
        });
    }
    const hora=ms=>new Date(ms).toLocaleString('es-PE',{timeZone:'America/Lima'});
    function esperas(deudas,servicio){
        el('auto').disabled=!servicio.configurado;
        el('auto').checked=servicio.activa;
        const alerta=servicio.fallos || (servicio.ultima && Date.now()-servicio.ultima>900000);
        el('servicio').textContent=!servicio.configurado?'Servicio programado sin configurar.':
            !servicio.ultima?'Esperando la primera revisión programada.':
            (alerta?'Revisión incompleta o atrasada. Usa Actualizar o Sincronizar. ':'')+
            'Última revisión del servidor (Lima) · '+hora(servicio.ultima)+
            (servicio.ultimaSync?' · Última consulta de salidas correcta · '+hora(servicio.ultimaSync):'');
        el('servicio').classList.toggle('text-red-700',!!alerta);
        const panel=el('esperas');
        panel.replaceChildren();
        for(const o of deudas.filter(x=>x.espera_pago)){
            const e=o.espera_pago;
            const tarjeta=e.tipo==='tarjeta';
            const vencida=Date.now()-e.inicio>=900000;
            const div=nodo(panel,'div','','rounded-lg p-3 bg-amber-50 border border-amber-200 text-amber-950 text-sm');
            nodo(div,'strong',(vencida?'Requiere revisión':'Esperando confirmación')+' · #'+o.id+' · '+o.beneficiario+' · S/ '+Number(o.monto).toFixed(2));
            nodo(div,'p',hora(e.inicio)+' · '+(tarjeta?'Tarjeta · '+e.referencia:'Pago externo')+
                ' · No pagues de nuevo. '+(tarjeta?'Revisa el cargo con Mercado Pago.':'Vincula una salida o adjunta el comprobante del pago efectuado.'),'text-xs my-2');
            const boton=(texto,fn)=>{nodo(div,'button',texto,'border rounded bg-white p-2 text-xs mr-2 font-semibold').onclick=accion(fn);};
            if(tarjeta) boton('Verificar sin cobrar',async()=>{
                const r=await api('esperas/'+o.id,{accion:'verificar'});
                await cargar(r.mensaje);
            });
            else boton('Adjuntar voucher',async()=>{
                window.switchAppModule('asistente');
                const modulo=window.AsistenteModule;
                const actual=await api('salidas');
                const deuda=actual.pendientes.find(d=>d.id===o.id && d.espera_pago?.inicio===e.inicio);
                if(!deuda){window.Toast.error('La deuda cambió. Actualiza la bandeja.');return;}
                modulo.obligaciones=modulo.obligaciones.filter(d=>d.id!==o.id);
                modulo.obligaciones.push({...deuda,monto:Number(deuda.monto)});
                modulo.abrirModalPagar(o.id);
            });
            if(gerente && (!tarjeta||vencida)) boton('Confirmé que no hubo cargo',async()=>{
                const motivo=prompt('Solo si el banco confirmó que no se debitó el pago. Indica cómo lo verificaste (mínimo 8 caracteres).');
                if(!motivo || !confirm('¿Liberar la deuda para volver a pagar? Si hay un cargo pendiente podrías pagar dos veces.')) return;
                const r=await api('esperas/'+o.id,{accion:'liberar',motivo,inicio:e.inicio});
                await cargar(r.mensaje);
            });
        }
    }
    async function cargar(mensaje=''){
        aviso('Actualizando…');
        try{
            const [config,datos]=await Promise.all([api('config'),api('salidas?estado='+encodeURIComponent(el('filtro').value))]);
            gerente=!!config.webhookSecret;
            esperas(datos.pendientes,config.servicio);
            el('gerencia').classList.toggle('hidden',!gerente);
            el('url').value=config.webhookUrl;
            el('secreto').value=config.webhookSecret||'';
            el('secreto').type='password';
            el('mostrar').textContent='Mostrar';
            el('resumen').textContent=config.stats.conciliadas+' conciliadas · '+config.stats.pendientes+' pendientes';
            el('filas').replaceChildren();
            datos.salidas.forEach(s=>fila(s,datos.pendientes));
            if(!datos.salidas.length) nodo(nodo(el('filas'),'tr',''),'td','Sin salidas para este filtro.','p-6 text-center text-slate-500').colSpan=8;
            aviso(mensaje);
        }catch(e){aviso(e.message);}
    }
    document.getElementById('config-salidas').onclick=()=>window.switchAppModule('salidas');
    el('filtro').onchange=el('recargar').onclick=()=>cargar();
    const sincronizar=async()=>{
        aviso('Consultando salidas acreditadas de Mercado Pago…');
        const r=await api('sincronizar-mp',{});
        const mensaje=r.total+' salidas acreditadas en 24 h · '+r.nuevas+' nuevas · '+r.conciliadas+' conciliadas ahora.';
        if(r.nuevas) await cargar(mensaje);
        else aviso(mensaje);
    };
    el('sync').onclick=accion(async()=>{
        if(confirm('¿Importar egresos de las últimas 24 horas? Una coincidencia única marcará la deuda como pagada.')) await sincronizar();
    });
    el('auto').onchange=accion(async()=>{
        const activa=el('auto').checked;
        if(!confirm(activa?'¿Consultar y conciliar salidas incluso con el navegador cerrado?':'¿Pausar la importación de salidas? Se seguirán verificando los cargos de tarjeta en espera.')){
            el('auto').checked=!activa;
            return;
        }
        try {
            await api('automatica',{activa});
            await cargar(activa?'Sincronización activada en el servidor.':'Sincronización de salidas pausada.');
        } catch(e){el('auto').checked=!activa;throw e;}
    });
    el('esperar').onclick=async()=>{
        if(!confirm('¿Ya hiciste el pago por otro medio? Se bloqueará otro cobro hasta comprobar la salida.')) return;
        const id=document.getElementById('pagar-id').value;
        const revision=Number(document.getElementById('form-pagar-obligacion').dataset.revision);
        try{
            await api('esperas/'+id,{accion:'esperar',revision});
            document.getElementById('modal-pagar-obligacion').classList.add('hidden');
            window.switchAppModule('salidas');
        }catch(e){window.Toast.error(e.message);}
    };
    el('mostrar').onclick=()=>{
        const ver=el('secreto').type==='password';
        el('secreto').type=ver?'text':'password';
        el('mostrar').textContent=ver?'Ocultar':'Mostrar';
    };
    el('copiar').onclick=accion(async()=>{
        await navigator.clipboard.writeText(el('secreto').value);
        aviso('Secreto copiado.');
    });
    el('rotar').onclick=accion(async()=>{
        if(!confirm('¿Invalidar el secreto anterior? Deberás actualizar los dispositivos conectados.')) return;
        await api('rotar-secreto',{});
        await cargar('Secreto renovado.');
    });
    el('prueba').onsubmit=accion(async()=>{
        if(!confirm('La prueba modifica registros reales y puede liquidar una deuda. ¿Procesar esta alerta?')) return;
        const r=await api('simular',{texto:el('texto').value});
        el('filtro').value='';
        await cargar(r.duplicada?'Alerta duplicada. Se conserva el registro anterior.':
            r.conciliada?'Conciliada con la deuda #'+r.obligacion_id+'. PDF disponible.':'Pendiente de vincular. Revisa las candidatas.');
    });
    return {cargar};
})();
