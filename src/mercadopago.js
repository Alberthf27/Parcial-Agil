const crypto = require('node:crypto');
const { exigir } = require('./validacion');

const MENSAJES_ERROR = {
    invalid_transaction_amount: 'Mercado Pago rechazó el importe de esta operación. La deuda sigue pendiente. Verifica los límites con el emisor antes de reintentar.',
    cc_rejected_insufficient_amount: 'Fondos insuficientes en la tarjeta.',
    cc_rejected_bad_filled_security_code: 'Código de seguridad (CVV) incorrecto.',
    cc_rejected_bad_filled_date: 'Fecha de vencimiento de la tarjeta incorrecta.',
    cc_rejected_bad_filled_card_number: 'Número de tarjeta inválido.',
    cc_rejected_bad_filled_other: 'Revisa los datos de la tarjeta e intenta nuevamente.',
    cc_rejected_call_for_authorize: 'El banco requiere autorización para esta operación.',
    cc_rejected_card_disabled: 'La tarjeta se encuentra inactiva o bloqueada para compras online.',
    cc_rejected_max_attempts: 'Se alcanzó el límite de intentos permitidos.',
    cc_rejected_high_risk: 'Operación rechazada por validación de seguridad de Mercado Pago.',
    cc_rejected_other_reason: 'El pago fue rechazado por el emisor.',
    rejected_high_risk: 'Operación rechazada por controles de seguridad de Mercado Pago.',
    rejected_by_issuer: 'El pago fue rechazado por el banco emisor.',
    rejected_insufficient_data: 'Faltan datos del pagador o de la tarjeta para autorizar el pago.',
    rejected_by_regulations: 'Operación rechazada por regulaciones del medio de pago.',
    rejected_other_reason: 'El pago fue rechazado por el emisor.',
    bad_filled_security_code: 'Código de seguridad (CVV) incorrecto.'
};

const TIPOS_TARJETA_VALIDOS = ['credit_card', 'debit_card', 'prepaid_card'];

let defaultFetchImpl = null;

function setFetchImpl(fn) {
    defaultFetchImpl = typeof fn === 'function' ? fn : null;
}

function resetFetchImpl() {
    defaultFetchImpl = null;
}

function resolverFetch(fetchImpl) {
    return fetchImpl || defaultFetchImpl || fetch;
}

function validarCredenciales(publicKey, accessToken) {
    const pk = String(publicKey || '').trim();
    const at = String(accessToken || '').trim();
    // La clave pública se devuelve al navegador. Nunca admitir un token privado aquí.
    const formatoPublico = /^(?:TEST|APP_USR)-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
    if (!formatoPublico.test(pk) || formatoPublico.test(at)) return null;
    if (!/^(?:TEST|APP_USR)-[A-Za-z0-9_-]{12,}$/.test(at)) return null;
    return { publicKey: pk, accessToken: at };
}

function credenciales() {
    return validarCredenciales(process.env.MP_PUBLIC_KEY, process.env.MP_ACCESS_TOKEN);
}

function credencialesEfectivas(guardadas) {
    const web = guardadas && typeof guardadas === 'object'
        ? validarCredenciales(guardadas.publicKey, guardadas.accessToken)
        : null;
    // Una configuración web inválida no debe cambiar silenciosamente de comercio.
    if (guardadas != null) return web ? { ...web, origen: 'web' } : null;
    const env = credenciales();
    if (env) return { ...env, origen: 'env' };
    return null;
}

function enmascarar(valor) {
    const s = String(valor || '').trim();
    if (!s) return '';
    if (s.length <= 12) return '••••••••';
    return `${s.slice(0, 10)}••••${s.slice(-6)}`;
}

function esSandbox(creds) {
    return creds?.sandbox ?? Boolean(creds?.accessToken?.startsWith('TEST-'));
}

// En Orders también se emiten tokens APP_USR para cuentas de prueba.
let cuentaVerificada;
async function verificarEntorno(creds, fetchImpl) {
    if (!creds || creds.accessToken.startsWith('TEST-')) return creds;
    const huella = crypto.createHash('sha256').update(creds.accessToken).digest('hex');
    if (cuentaVerificada?.huella !== huella || cuentaVerificada.expira <= Date.now()) {
        const {respuesta, data} = await mpJsonRequest('https://api.mercadopago.com/users/me',
            {accessToken:creds.accessToken},fetchImpl);
        exigir(respuesta.ok && Array.isArray(data?.tags),
            'No se pudo verificar la cuenta de Mercado Pago. Revisa el Access Token antes de continuar.',503);
        cuentaVerificada = {huella, sandbox:data.tags.includes('test_user'), expira:Date.now()+300000,
            comercio:data.id ? {id:String(data.id), nombre:String(data.nickname || '')} : null};
    }
    return {...creds, sandbox:cuentaVerificada.sandbox, comercio:cuentaVerificada.comercio};
}

async function mpJsonRequest(url, { accessToken, method = 'GET', body, headers = {} }, fetchImpl) {
    const fn = resolverFetch(fetchImpl);
    let respuesta;
    try {
        respuesta = await fn(url, {
            method,
            signal: AbortSignal.timeout(15000),
            headers: {
                'Authorization': `Bearer ${accessToken}`,
                'Accept': 'application/json',
                ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
                ...headers
            },
            ...(body !== undefined ? { body: JSON.stringify(body) } : {})
        });
    } catch {
        exigir(false, 'No se pudo conectar con Mercado Pago. Intenta nuevamente.', 503);
    }
    const data = await respuesta.json().catch(() => ({}));
    return { respuesta, data };
}

async function obtenerOCrearCustomer({ accessToken, email }, fetchImpl) {
    exigir(accessToken, 'Faltan credenciales de Mercado Pago en el servidor.', 503);
    const correo = String(email || '').trim().toLowerCase();
    exigir(correo && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correo), 'Ingresa un correo válido para asociar la tarjeta corporativa.');

    const searchUrl = `https://api.mercadopago.com/v1/customers/search?email=${encodeURIComponent(correo)}`;
    const { respuesta: rSearch, data: dSearch } = await mpJsonRequest(searchUrl, { accessToken, method: 'GET' }, fetchImpl);
    if (rSearch.ok && Array.isArray(dSearch?.results) && dSearch.results.length > 0) {
        const encontrado = dSearch.results[0];
        if (encontrado?.id) {
            return { id: String(encontrado.id), email: encontrado.email || correo };
        }
    }

    const { respuesta: rCreate, data: dCreate } = await mpJsonRequest('https://api.mercadopago.com/v1/customers', {
        accessToken,
        method: 'POST',
        body: { email: correo }
    }, fetchImpl);
    if (!rCreate.ok || !dCreate?.id) {
        const detalle = dCreate?.cause?.[0]?.description || dCreate?.message || `Error ${rCreate.status}`;
        exigir(false, `No se pudo registrar el cliente en Mercado Pago: ${detalle}`, rCreate.status >= 500 ? 502 : 400);
    }
    return { id: String(dCreate.id), email: dCreate.email || correo };
}

async function guardarTarjetaCustomer({ accessToken, customerId, token }, fetchImpl) {
    exigir(accessToken, 'Faltan credenciales de Mercado Pago en el servidor.', 503);
    exigir(customerId && String(customerId).trim(), 'Identificador de cliente inválido.');
    exigir(typeof token === 'string' && token.trim().length > 0, 'Token de tarjeta inválido.');

    const url = `https://api.mercadopago.com/v1/customers/${encodeURIComponent(String(customerId).trim())}/cards`;
    const { respuesta, data } = await mpJsonRequest(url, {
        accessToken,
        method: 'POST',
        body: { token: token.trim() }
    }, fetchImpl);

    if (!respuesta.ok || !data?.id) {
        const detalle = data?.cause?.[0]?.description || data?.errors?.[0]?.message || data?.message || `Error ${respuesta.status}`;
        exigir(false, `Mercado Pago no pudo guardar la tarjeta: ${detalle}`, respuesta.status >= 500 ? 502 : 400);
    }

    const pm = data.payment_method || {};
    const tipoReal = TIPOS_TARJETA_VALIDOS.includes(pm.payment_type_id) ? pm.payment_type_id : 'credit_card';

    return {
        customerId: String(customerId).trim(),
        cardId: String(data.id),
        brand: String(pm.name || pm.id || 'Tarjeta'),
        lastFour: String(data.last_four_digits || '').replace(/\D/g, '').slice(-4),
        expirationMonth: Number(data.expiration_month) || null,
        expirationYear: Number(data.expiration_year) || null,
        cardholderName: String(data.cardholder?.name || '').trim(),
        paymentMethodId: String(pm.id || '').trim(),
        paymentTypeId: tipoReal
    };
}

async function eliminarTarjetaCustomer({ accessToken, customerId, cardId }, fetchImpl) {
    exigir(accessToken, 'Faltan credenciales de Mercado Pago en el servidor.', 503);
    exigir(customerId && cardId, 'Datos de tarjeta guardada incompletos.');

    const url = `https://api.mercadopago.com/v1/customers/${encodeURIComponent(String(customerId).trim())}/cards/${encodeURIComponent(String(cardId).trim())}`;
    const { respuesta, data } = await mpJsonRequest(url, { accessToken, method: 'DELETE' }, fetchImpl);
    if (!respuesta.ok && respuesta.status !== 404) {
        const detalle = data?.message || `Error ${respuesta.status}`;
        exigir(false, `No se pudo eliminar la tarjeta en Mercado Pago: ${detalle}`, respuesta.status >= 500 ? 502 : 400);
    }
    return { eliminada: true };
}

async function crearCardTokenDesdeServidor({ publicKey, cardId, securityCode, deviceSessionId }, fetchImpl) {
    const pk = String(publicKey || '').trim();
    const cid = String(cardId || '').trim();
    const cvv = String(securityCode || '').trim();
    exigir(pk, 'Falta la clave pública de Mercado Pago.', 503);
    exigir(cid, 'Identificador de tarjeta guardada inválido.', 400);
    exigir(/^\d{3,4}$/.test(cvv), 'Ingresa un código de seguridad (CVV) válido de 3 o 4 dígitos.', 400);

    const fn = resolverFetch(fetchImpl);
    const headers = {
        'Accept': 'application/json',
        'Content-Type': 'application/json'
    };
    const devId = String(deviceSessionId || '').trim();
    if (devId) headers['X-meli-session-id'] = devId;

    let respuesta;
    try {
        respuesta = await fn(`https://api.mercadopago.com/v1/card_tokens?public_key=${encodeURIComponent(pk)}`, {
            method: 'POST',
            signal: AbortSignal.timeout(15000),
            headers,
            body: JSON.stringify({ card_id: cid, security_code: cvv })
        });
    } catch {
        exigir(false, 'No se pudo conectar con Mercado Pago para tokenizar la tarjeta. Intenta nuevamente.', 503);
    }

    const data = await respuesta.json().catch(() => ({}));
    if (!respuesta.ok || !data?.id) {
        const detalle = data?.cause?.[0]?.description || data?.errors?.[0]?.message || data?.message || `Error ${respuesta.status}`;
        exigir(false, `Mercado Pago rechazó el código de seguridad (CVV): ${detalle}`, respuesta.status >= 500 ? 502 : 400);
    }
    return { id: String(data.id), lastFour: data.last_four_digits || null };
}

async function pagarOrden({
    accessToken,
    referencia,
    monto,
    medio = 'tarjeta',
    token,
    paymentMethodId,
    paymentTypeId,
    installments,
    customerId,
    payerEmail,
    payerDocType,
    payerDocNumber,
    lastFour,
    deviceSessionId,
    descripcion,
    beneficiario
}, fetchImpl) {
    exigir(accessToken, 'Faltan credenciales de Mercado Pago en el servidor.', 503);
    exigir(medio === 'tarjeta', 'El pago directo a proveedores admite únicamente tarjeta (crédito o débito).');
    exigir(typeof token === 'string' && token.trim().length > 0, 'Token de tarjeta inválido.');
    exigir(typeof paymentMethodId === 'string' && paymentMethodId.trim().length > 0, 'Falta el identificador de la tarjeta.');

    const total = Number(monto).toFixed(2);
    const email = (payerEmail && payerEmail.includes('@')) ? payerEmail.trim() : 'pagos@castillorobles.pe';
    const tipoTarjeta = TIPOS_TARJETA_VALIDOS.includes(paymentTypeId) ? paymentTypeId : 'credit_card';

    // Orders no admite combinar customer_id con email/identification de un pagador nuevo (causa processing_error en Producción).
    const idCliente = String(customerId || '').trim();
    const payer = idCliente ? { customer_id: idCliente } : { email };
    if (!idCliente && payerDocNumber && String(payerDocNumber).trim()) {
        payer.identification = {
            type: payerDocType || 'DNI',
            number: String(payerDocNumber).trim()
        };
    }

    const paymentMethod = {
        id: paymentMethodId.trim(),
        type: tipoTarjeta,
        token: token.trim(),
        installments: Math.max(1, parseInt(installments, 10) || 1)
    };

    const tituloItem = String(descripcion || beneficiario || 'Pago a proveedor').trim().slice(0, 120);
    const descOrden = String(
        [beneficiario, descripcion].filter(Boolean).join(' - ') || 'Pago de obligación corporativa'
    ).trim().slice(0, 200);

    const body = {
        type: 'online',
        processing_mode: 'automatic',
        external_reference: referencia,
        description: descOrden,
        total_amount: total,
        payer,
        items: [{
            title: tituloItem,
            description: descOrden,
            quantity: 1,
            unit_price: total,
            category_id: 'services'
        }],
        transactions: {
            payments: [{
                amount: total,
                payment_method: paymentMethod
            }]
        }
    };

    // El mismo token conserva la clave si se retransmite la solicitud.
    const claveIntento = crypto.createHash('sha256')
        .update(`${referencia}:${token.trim()}`).digest('hex').slice(0, 48);
    const headersOrden = { 'X-Idempotency-Key': claveIntento };
    const devId = String(deviceSessionId || '').trim();
    if (devId) headersOrden['X-meli-session-id'] = devId;
    const { respuesta, data } = await mpJsonRequest('https://api.mercadopago.com/v1/orders', {
        accessToken,
        method: 'POST',
        headers: headersOrden,
        body
    }, fetchImpl);

    if (!respuesta.ok) {
        // Orders incluye el motivo del pago dentro de data, incluso en respuestas 4xx.
        const error = data?.errors?.[0];
        const fallido = (data?.data ?? data)?.transactions?.payments?.[0];
        const codigo = [fallido?.status_detail, String(error?.details?.[0] ?? '').split(':').pop().trim(), error?.code]
            .find(c => Object.hasOwn(MENSAJES_ERROR, c));
        if (respuesta.status >= 500 || [408,409,429].includes(respuesta.status)) exigir(false, 'No se pudo confirmar el resultado con Mercado Pago.', 502);
        if (codigo) exigir(false, MENSAJES_ERROR[codigo], 402);
        if (error?.code === 'failed' || fallido?.status === 'failed') {
            const detalle = [fallido?.status_detail, String(error?.details?.[0] ?? '').split(':').pop().trim()]
                .find(d => d && /^[a-z0-9_ -]{3,60}$/i.test(d) && !/^pay_/i.test(d));
            const sufijo = detalle ? ` (${detalle})` : '';
            exigir(false, `Mercado Pago rechazó la operación${sufijo}. Consulta el detalle en la actividad del comercio antes de reintentar.`, 402);
        }
        const detalle = error?.message || data?.message || `Error ${respuesta.status}`;
        exigir(false, `Mercado Pago rechazó la solicitud: ${detalle}`, 400);
    }

    const pago = data?.transactions?.payments?.[0] || {};
    const status = pago.status || data.status;
    const statusDetail = pago.status_detail || data.status_detail || '';

    if (status === 'processed' && (pago.id || data.id) && (statusDetail === 'accredited' || !statusDetail)) {
        const pmResp = pago.payment_method || {};
        const confirmacion = {
            order_id: data.id,
            payment_id: pago.id || data.id,
            status,
            status_detail: statusDetail || 'accredited',
            amount: Number(pago.amount ?? data.total_amount),
            payment_method_id: pmResp.id || paymentMethod.id,
            payment_type_id: pmResp.type || paymentMethod.type,
            last_four_digits: pmResp.last_four_digits || pago.card?.last_four_digits || lastFour || null,
            processed_at: pago.date_approved || data.last_updated_date || new Date().toISOString()
        };
        return {
            aprobado: true,
            externalReference: data.external_reference ?? referencia,
            currency: pago.currency_id ?? data.currency_id,
            orderId: confirmacion.order_id,
            paymentId: confirmacion.payment_id,
            statusDetail: confirmacion.status_detail,
            confirmacion
        };
    }

    if (!['failed','rejected','cancelled','canceled'].includes(status)) {
        exigir(false, 'El pago quedó pendiente de validación adicional en Mercado Pago. Verifica antes de reintentar.', 409);
    }

    const msgRechazo = MENSAJES_ERROR[statusDetail] || `Pago rechazado (${statusDetail || status || 'failed'}).`;
    exigir(false, msgRechazo, 402);
}

function normalizarPagoAprobado(p, fallbackOrderId = null) {
    if (!p || typeof p !== 'object') return null;
    const status = p.status;
    if (!p.id || (status !== 'approved' && status !== 'processed') ||
        (p.status_detail && p.status_detail!=='accredited') || Number(p.transaction_amount_refunded)>0) return null;
    const ordenMP = p.point_of_interaction?.references?.find?.(r => r.type === 'ORDER_MP');
    const confirmacion = {
        order_id: String(ordenMP?.id || p.order?.id || fallbackOrderId || p.id),
        payment_id: String(p.id),
        status: 'processed',
        status_detail: p.status_detail || 'accredited',
        amount: Number(p.transaction_amount || p.amount || 0),
        payment_method_id: p.payment_method_id || p.payment_method?.id || 'tarjeta',
        payment_type_id: p.payment_type_id || p.payment_method?.type || 'credit_card',
        last_four_digits: p.card?.last_four_digits || p.payment_method?.last_four_digits || null,
        processed_at: p.date_approved || p.date_last_updated || new Date().toISOString()
    };
    return {
        aprobado: true,
        reconciliado: true,
        currency: p.currency_id,
        externalReference: p.external_reference || null,
        orderId: confirmacion.order_id,
        paymentId: confirmacion.payment_id,
        statusDetail: confirmacion.status_detail,
        confirmacion
    };
}

// Reconciliación anti-doble cobro: verifica si Mercado Pago ya aprobó un pago previo con la misma referencia
async function buscarPagoAprobadoPorReferencia({ accessToken, referencia }, fetchImpl) {
    exigir(accessToken && referencia, 'Faltan datos para verificar pagos anteriores.', 503);
    const url = `https://api.mercadopago.com/v1/payments/search?external_reference=${encodeURIComponent(referencia)}&status=approved`;
    const { respuesta, data } = await mpJsonRequest(url, { accessToken, method: 'GET' }, fetchImpl);
    exigir(respuesta.ok && Array.isArray(data?.results),
        'No se pudieron verificar los pagos anteriores. No se inició otro cobro.', 503);
    if (!data.results.length) return null;
    const pago = normalizarPagoAprobado(data.results[0]);
    exigir(pago, 'Respuesta de pago anterior incompleta. Revisa la operación en Mercado Pago.', 409);
    return pago;
}

// Consulta oficial de un pago por ID (usado por webhook para verificar server-to-server sin confiar en payload externo)
async function obtenerPagoPorId({ accessToken, paymentId }, fetchImpl) {
    if (!accessToken || !paymentId) return null;
    const url = `https://api.mercadopago.com/v1/payments/${encodeURIComponent(String(paymentId))}`;
    const { respuesta, data } = await mpJsonRequest(url, { accessToken, method: 'GET' }, fetchImpl);
    if (!respuesta.ok) return null;
    return normalizarPagoAprobado(data);
}

// Solo lectura. El filtro del API no sustituye comprobar quién pagó cada movimiento.
async function salidasAcreditadas(creds, fetchImpl, dias=1) {
    const cuenta=creds?.comercio?.id;
    exigir(cuenta && !esSandbox(creds),'Se necesita una cuenta de producción verificada.',409);
    const pagos=[];
    for(let offset=0; offset<1000; offset+=50) {
        const params=new URLSearchParams({'payer.id':cuenta,range:'date_created',begin_date:'NOW-'+dias+'DAYS',
            end_date:'NOW',limit:'50',offset:String(offset),sort:'date_created',criteria:'desc'});
        const {respuesta,data}=await mpJsonRequest('https://api.mercadopago.com/v1/payments/search?'+params,
            {accessToken:creds.accessToken,method:'GET'},fetchImpl);
        exigir(respuesta.ok && Array.isArray(data?.results),'No se pudo consultar la cuenta pagadora.',502);
        for(const p of data.results) {
            const destino=p.collector?.id??p.collector_id;
            const fecha=Date.parse(p.date_approved);
            if(String(p.payer_id??p.payer?.id)!==String(cuenta) || !destino || String(destino)===String(cuenta)
                || p.live_mode!==true || p.status!=='approved' || p.status_detail!=='accredited'
                || p.currency_id!=='PEN' || !(Number(p.transaction_amount)>0) || !p.id
                || Number(p.transaction_amount_refunded)>0 || !Number.isFinite(fecha)
                || fecha<Date.now()-dias*86400000 || fecha>Date.now()+60000) continue;
            pagos.push({
                origen:'mercadopago_api',banco_origen:'Mercado Pago',moneda:'PEN',
                monto:Number(p.transaction_amount),nro_operacion:String(p.id),fecha_hora:p.date_approved,
                tarjeta_ult4:p.card?.last_four_digits||null,
                comercio_destino:[p.collector?.first_name,p.collector?.last_name].filter(Boolean).join(' ').trim()
                    || 'Comercio MP '+destino,
                confirmacion:{payment_id:String(p.id),payer_id:String(cuenta),collector_id:String(destino),
                    status:p.status,status_detail:p.status_detail,date_approved:p.date_approved,
                    descripcion:String(p.description||'').slice(0,180)}
            });
        }
        if(data.results.length<50 || offset+50>=data.paging?.total) return pagos;
    }
    exigir(false,'Demasiados movimientos para una sincronización de 24 horas.',409);
}

module.exports = {
    salidasAcreditadas,
    credenciales,
    validarCredenciales,
    credencialesEfectivas,
    enmascarar,
    esSandbox,
    verificarEntorno,
    obtenerOCrearCustomer,
    guardarTarjetaCustomer,
    eliminarTarjetaCustomer,
    crearCardTokenDesdeServidor,
    pagarOrden,
    buscarPagoAprobadoPorReferencia,
    obtenerPagoPorId,
    setFetchImpl,
    resetFetchImpl,
    MENSAJES_ERROR
};
