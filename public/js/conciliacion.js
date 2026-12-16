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
    async function cargar(mensaje=''){
        aviso('Actualizando…');
        try{
            const [config,datos]=await Promise.all([api('config'),api('salidas?estado='+encodeURIComponent(el('filtro').value))]);
            gerente=!!config.webhookSecret;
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
        if(!el('auto').checked) return;
        if(!confirm('¿Sincronizar y conciliar cada minuto mientras esta pantalla esté abierta?')){
            el('auto').checked=false;
            return;
        }
        await sincronizar();
    });
    setInterval(async()=>{
        if(!gerente || !el('auto').checked || el('sync').disabled || document.hidden ||
            document.getElementById('module-salidas').classList.contains('hidden')) return;
        try{await sincronizar();}catch(e){aviso(e.message);}
    },60000);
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
