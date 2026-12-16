const {createHash} = require('node:crypto');
const {exigir,ahoraPeru} = require('./validacion');
const bancos = ['BCP','Interbank','BBVA','Scotiabank','Yape','Plin'];
const normal = s=>String(s??'').normalize('NFD').replace(/\p{M}/gu,'').toUpperCase().replace(/\s+/g,' ').trim();
const centimos = n=>Math.round(Number(n)*100);
const nombre = s=>normal(s).replace(/\./g,'').replace(/\b(SAC|SA|SAA|SRL|EIRL|PERU)\b/g,' ')
    .replace(/[^A-Z0-9]+/g,' ').trim();

function fechaPeru(valor) {
    if (!valor) return ahoraPeru();
    let s=String(valor).trim().replace(/^(\d\d)\/(\d\d)\/(\d{4})/,'$3-$2-$1').replace(' ','T');
    if (/^\d{4}-\d\d-\d\d$/.test(s)) s+='T00:00';
    if (!/(Z|[+-]\d\d:\d\d)$/i.test(s)) s+='-05:00';
    const ms=Date.parse(s);
    exigir(Number.isFinite(ms) && new Date(s.slice(0,10)+'T00:00Z').toISOString().slice(0,10)===s.slice(0,10),
        'Fecha de la alerta inválida.');
    return new Date(ms-18000000).toISOString().slice(0,19);
}

function extraerDestino(texto) {
    const etiqueta=texto.match(/\b(?:comercio|empresa|beneficiario|destinatario|destino)\s*:\s*([^\n;]+)/i);
    const partes=[...texto.matchAll(/\b(?:en|a)\s+(?!las\s+\d|tu\b|[*•]|\d{4}\b|S\/|PEN\b|USD\b)([^\n;]+)/gi)];
    const valor=etiqueta?.[1] || partes.at(-1)?.[1] || '';
    return valor.split(/(?:\s+|[,;]\s*)(?:el\s+(?:d[ií]a|\d)|con\s+(?:tu|su|la)|por\s+(?:un |el |S\/|PEN|US)|a las|tarjeta|operaci[oó]n|op\b\.?|c[oó]digo|nro|n[°º]|fecha|saldo|monto|desde|S\/|PEN\b|USD\b|US\$)/i)[0]
        .replace(/[.,:\s]+$/,'').trim();
}

function parsearAlertaBancaria(body) {
    exigir(body && typeof body==='object' && !Array.isArray(body),'Se requiere una alerta JSON.');
    const texto=[body.titulo,body.texto||body.texto_crudo].filter(Boolean).join('\n').trim();
    exigir(texto.length<=12000,'La alerta supera los 12 000 caracteres.');
    exigir(!/\b(?:RECIBID[AO]|RECIBIO|YAPEO|PLINEO|TE ENVIO|DEPOSITO RECIBIDO|PENDIENTE|CANCELAD[AO]|NO AUTORIZAD[AO]|INTENTO DE|CODIGO DE SEGURIDAD|CVV|CVC)\b/.test(normal(texto)),
        'Solo se admiten avisos de egresos confirmados sin códigos de seguridad.');
    const fuente=normal([body.banco_origen,body.app,texto].join(' '));
    const banco=bancos.find(b=>normal(body.banco_origen)===normal(b)) ||
        bancos.find(b=>fuente.includes(normal(b))) || String(body.banco_origen||'').trim() || null;
    const origen=String(body.origen||'manual_json');
    exigir(origen.length<=40 && (banco||'').length<=60,'Banco u origen demasiado largo.');
    exigir(!/\b(RECIBISTE|TE YAPEARON|TE ENVIARON|TE PLINEARON|ABONO|REEMBOLSO|DEVOLUCION|RECHAZAD[AO]|DENEGAD[AO]|FALLID[AO]|ANULAD[AO]|EXTORN[AO]|NO SE REALIZO|NO SE PUDO|PENDIENTE DE|CLAVE DINAMICA|OTP)\b/.test(normal(texto)),
        'La alerta no corresponde a una salida completada.');
    const patron=/(S\/\.?|PEN\b|US\$|USD\b)\s*([+-]?\d+(?:[.,]\d+)*)/gi;
    const encontrados=[...texto.matchAll(patron)];
    const moneda=normal(body.moneda || encontrados[0]?.[1] || 'PEN').replace(/^S\/\.?$/,'PEN').replace(/^US\$$/,'USD');
    exigir(['PEN','USD'].includes(moneda),'Moneda no admitida.');
    const raw=String(body.monto ?? encontrados[0]?.[2] ?? '').trim();
    exigir(/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$|^(?:\d+|\d{1,3}(?:\.\d{3})+),\d{1,2}$/.test(raw),
        'Indica un monto positivo con hasta dos decimales.');
    const monto=Number(/,\d{1,2}$/.test(raw)?raw.replace(/\./g,'').replace(',','.'):raw.replace(/,/g,''));
    exigir(monto>0 && monto<1e10,'El monto debe ser positivo y válido.');
    const destino=String(body.comercio_destino||extraerDestino(texto)).trim()||null;
    exigir(!/(?:\d[ -]?){13,19}/.test(texto),'Oculta números de tarjeta o cuenta antes de enviar la alerta.');
    exigir((destino||'').length<=180,'Destinatario demasiado largo.');
    const tarjeta=String(body.tarjeta_ult4||texto.match(/(?:[*•x]{2,}|terminad[ao] en|tarjeta[^\d\n]{0,30})\s*(\d{4})\b/i)?.[1]||'')||null;
    exigir(!tarjeta || /^\d{4}$/.test(tarjeta),'Solo se admiten los últimos cuatro dígitos.');
    const op=String(body.nro_operacion||texto.match(/\b(?:operaci[oó]n|op\.?|c[oó]digo|nro\.?|n[°º])[\s:#.-]*(?:(?:nro\.?|n[°º])\s*)?(\d{4,12})\b/i)?.[1]||'').trim();
    exigir(!op || /^[A-Za-z0-9_-]{1,80}$/.test(op),'Número de operación inválido.');
    const enviada=body.fecha_hora_evento||body.fecha_hora;
    const fecha=fechaPeru(enviada);
    // Si no hay reloj de origen, la misma entrega debe seguir siendo idempotente al minuto siguiente.
    const identidad=op||normal(texto)||normal([destino,tarjeta].join('|'));
    const hash=createHash('sha256').update([normal(banco),monto.toFixed(2),moneda,identidad,enviada?fecha.slice(0,16):''].join('|')).digest('hex');
    const numero=op||'SAL-'+String(parseInt(hash.slice(0,12),16)%100000000).padStart(8,'0');
    const payload={hash_evento:hash,origen,banco_origen:banco,monto,moneda,comercio_destino:destino,
        tarjeta_ult4:tarjeta,nro_operacion:numero,fecha_hora_evento:fecha,operacion_generada:!op};
    return {...payload,texto_crudo:texto||null,payload_json:payload};
}

function buscarCoincidencias(salida,obligacionesPendientes,proveedores=[]) {
    const destino=nombre(salida.comercio_destino);
    const candidatas=obligacionesPendientes.filter(o=>o.estado==='pendiente' &&
        (o.moneda||'PEN')===(salida.moneda||'PEN') && centimos(o.monto)===centimos(salida.monto));
    const exactas=candidatas.filter(o=>{
        const p=proveedores.find(p=>Number(p.id)===Number(o.proveedor_id) || (o.ruc_beneficiario && p.ruc===o.ruc_beneficiario));
        return destino && [o.beneficiario,o.descripcion,p?.razon_social,p?.nombre_comercial].map(nombre)
            .some(n=>n===destino || (destino.length>=4 && (' '+n+' ').includes(' '+destino+' ')));
    });
    const elegibles=salida.comercio_destino ? exactas : candidatas;
    const obligacion=elegibles.length===1 ? elegibles[0] : null;
    return {auto_match:!!obligacion,obligacion,candidatas};
}
module.exports={parsearAlertaBancaria,buscarCoincidencias,centimos};
