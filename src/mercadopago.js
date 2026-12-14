const { exigir } = require('./validacion');

const MENSAJES_ERROR = {
    cc_rejected_insufficient_amount: 'Fondos insuficientes en la tarjeta o cuenta Yape.',
    cc_rejected_bad_filled_security_code: 'Código de seguridad (CVV) o OTP incorrecto.',
    cc_rejected_bad_filled_date: 'Fecha de vencimiento de la tarjeta incorrecta.',
    cc_rejected_bad_filled_card_number: 'Número de tarjeta inválido.',
    cc_rejected_bad_filled_other: 'Revisa los datos ingresados e intenta nuevamente.',
    cc_rejected_call_for_authorize: 'El banco o Yape requiere autorización para esta operación.',
    cc_rejected_card_disabled: 'La tarjeta se encuentra inactiva o bloqueada para compras online.',
    cc_rejected_max_attempts: 'Se alcanzó el límite de intentos permitidos.',
    cc_rejected_high_risk: 'Operación rechazada por validación de seguridad de Mercado Pago.',
    cc_rejected_other_reason: 'El pago fue rechazado por el emisor.'
};

function validarCredenciales(publicKey, accessToken) {
    const pk = String(publicKey || '').trim();
    const at = String(accessToken || '').trim();
    if (!pk || !at) return null;
    if (!/^(?:TEST|APP_USR)-[A-Za-z0-9_-]{12,}$/.test(pk)) return null;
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
    if (web) return { ...web, origen: 'web' };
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
    return Boolean(creds?.publicKey?.startsWith('TEST-') || creds?.accessToken?.startsWith('TEST-'));
}

async function pagarOrden({
    accessToken,
    referencia,
    monto,
    medio,
    token,
    paymentMethodId,
    paymentTypeId,
    installments,
    payerEmail,
    payerDocType,
    payerDocNumber,
    payerPhone
}, fetchImpl = fetch) {
    exigir(accessToken, 'Faltan credenciales de Mercado Pago en el servidor.', 503);
    exigir(['yape', 'tarjeta'].includes(medio), 'Medio de pago no soportado.');
    exigir(typeof token === 'string' && token.trim().length > 0, 'Token de pago inválido.');

    const total = Number(monto).toFixed(2);
    const email = (payerEmail && payerEmail.includes('@')) ? payerEmail.trim() : 'pagos@castillorobles.pe';

    let paymentMethod;
    const payer = { email };

    if (medio === 'yape') {
        const telefono = String(payerPhone || '').replace(/\D/g, '');
        exigir(/^\d{9}$/.test(telefono), 'Ingresa un número de celular Yape válido de 9 dígitos.');
        payer.phone = { area_code: '51', number: telefono };
        paymentMethod = {
            id: 'yape',
            type: 'debit_card',
            token: token.trim()
        };
    } else {
        exigir(typeof paymentMethodId === 'string' && paymentMethodId.trim().length > 0, 'Falta el identificador de la tarjeta.');
        if (payerDocNumber && String(payerDocNumber).trim()) {
            payer.identification = {
                type: payerDocType || 'DNI',
                number: String(payerDocNumber).trim()
            };
        }
        paymentMethod = {
            id: paymentMethodId.trim(),
            type: paymentTypeId || 'credit_card',
            token: token.trim(),
            installments: Math.max(1, parseInt(installments, 10) || 1)
        };
    }

    const body = {
        type: 'online',
        processing_mode: 'automatic',
        external_reference: referencia,
        total_amount: total,
        payer,
        transactions: {
            payments: [{
                amount: total,
                payment_method: paymentMethod
            }]
        }
    };

    let respuesta;
    try {
        respuesta = await fetchImpl('https://api.mercadopago.com/v1/orders', {
            method: 'POST',
            signal: AbortSignal.timeout(15000),
            headers: {
                'Authorization': `Bearer ${accessToken}`,
                'Content-Type': 'application/json',
                'Accept': 'application/json',
                'X-Idempotency-Key': referencia
            },
            body: JSON.stringify(body)
        });
    } catch (err) {
        exigir(false, 'No se pudo conectar con Mercado Pago. La deuda sigue pendiente.', 503);
    }

    const data = await respuesta.json().catch(() => ({}));
    if (!respuesta.ok) {
        const detalle = data?.errors?.[0]?.message || data?.message || `Error ${respuesta.status}`;
        exigir(false, `Mercado Pago rechazó la solicitud: ${detalle}`, respuesta.status >= 500 ? 502 : 400);
    }

    const pago = data?.transactions?.payments?.[0] || {};
    const status = pago.status || data.status;
    const statusDetail = pago.status_detail || data.status_detail || '';

    if (status === 'processed' && (statusDetail === 'accredited' || !statusDetail)) {
        return {
            aprobado: true,
            orderId: data.id,
            paymentId: pago.id || data.id,
            statusDetail: statusDetail || 'accredited'
        };
    }

    if (status === 'action_required' || status === 'in_process' || status === 'pending') {
        exigir(false, 'El pago quedó pendiente de validación adicional en Mercado Pago. Verifica tu app antes de reintentar.', 409);
    }

    const msgRechazo = MENSAJES_ERROR[statusDetail] || `Pago rechazado (${statusDetail || status || 'failed'}).`;
    exigir(false, msgRechazo, 402);
}

module.exports = {
    credenciales,
    validarCredenciales,
    credencialesEfectivas,
    enmascarar,
    esSandbox,
    pagarOrden,
    MENSAJES_ERROR
};
