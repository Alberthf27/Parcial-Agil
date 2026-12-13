// Checkout Pro. El titular del token es el vendedor de prueba, no el pagador.
const {exigir} = require('./validacion');
const tipos = {tarjeta:['credit_card','debit_card','prepaid_card'], billetera:['account_money']};

function credenciales() {
    const token = process.env.MP_TEST_ACCESS_TOKEN;
    const vendedor = process.env.MP_TEST_COLLECTOR_ID;
    const comprador = process.env.MP_TEST_BUYER_ID;
    if (!/^(?:TEST|APP_USR)-[A-Za-z0-9_-]{12,}$/.test(token || '') || !/^[1-9]\d{0,15}$/.test(vendedor || '') ||
        !/^[1-9]\d{0,15}$/.test(comprador || '') || vendedor === comprador) return null;
    return {token,vendedor,comprador};
}

async function api(ruta, cuenta, body, referencia) {
    let respuesta;
    try {
        respuesta = await fetch('https://api.mercadopago.com'+ruta,{
            method:body ? 'POST' : 'GET', redirect:'error', signal:AbortSignal.timeout(10000),
            headers:{Authorization:'Bearer '+cuenta.token, Accept:'application/json',
                ...(body && {'Content-Type':'application/json','X-Idempotency-Key':referencia})},
            body:body && JSON.stringify(body)
        });
    } catch {
        exigir(false,'Sin conexión con Mercado Pago. La deuda sigue pendiente.',503);
    }
    exigir(respuesta.ok,'Mercado Pago no aceptó la consulta ('+respuesta.status+'). Revisa la cuenta de prueba.',502);
    return respuesta.json();
}

function comprobar(condicion) {
    exigir(condicion,'Mercado Pago devolvió datos que no coinciden con la operación de prueba. Revisa la cuenta y la preferencia.',409);
}

// El prefijo APP_USR también existe en producción. Ante datos incompletos, bloquear.
async function verificarVendedor(cuenta) {
    const usuario = await api('/users/me',cuenta);
    exigir(usuario?.site_id==='MPE' && String(usuario.id)===cuenta.vendedor &&
        Array.isArray(usuario.tags) && usuario.tags.includes('test_user'),
        'No se pudo confirmar el vendedor de prueba de Perú. Operación bloqueada.',409);
}

async function crear(cuenta, intento) {
    await verificarVendedor(cuenta);
    const {referencia,medio,centimos,vence} = intento;
    const excluir = ['ticket','bank_transfer','atm',...Object.values(tipos).flat()]
        .filter(tipo=>!tipos[medio].includes(tipo));
    const preferencia = await api('/checkout/preferences',cuenta,{
        items:[{id:referencia,title:'CashFlow Guard - Prueba de proveedor',quantity:1,
            unit_price:centimos/100,currency_id:'PEN'}],
        external_reference:referencia,
        expires:true,expiration_date_from:new Date().toISOString(),expiration_date_to:vence,
        payment_methods:{installments:1,excluded_payment_types:excluir.map(id=>({id}))},
        ...(medio==='billetera' && {purpose:'wallet_purchase'})
    },referencia);
    comprobar(preferencia.site_id==='MPE' && String(preferencia.collector_id)===cuenta.vendedor &&
        preferencia.external_reference===referencia && typeof preferencia.id==='string' && preferencia.id);
    // Rechazar init_point productivo incluso si falta el enlace de prueba.
    const url = URL.canParse(preferencia.sandbox_init_point) && new URL(preferencia.sandbox_init_point);
    const peru = url && (url.origin==='https://sandbox.mercadopago.com.pe' ||
        (url.origin==='https://sandbox.mercadopago.com' && url.pathname.startsWith('/mpe/')));
    comprobar(peru && !url.username && !url.password &&
        url.searchParams.get('pref_id')===preferencia.id);
    return {preferencia:preferencia.id,url:url.href};
}

async function consultar(cuenta,intento) {
    await verificarVendedor(cuenta);
    const {referencia,preferencia,centimos,medio} = intento;
    const busqueda = await api('/v1/payments/search?external_reference='+encodeURIComponent(referencia)+'&limit=50',cuenta);
    const resultados = busqueda.results;
    comprobar(Array.isArray(resultados) && Number(busqueda.paging?.total)===resultados.length);
    const posibles = resultados.filter(p=>!['rejected','cancelled'].includes(p.status));
    if (!posibles.length) {
        if (Date.now()>Date.parse(intento.vence)+120000) return {estado:'expirado'};
        return {estado:resultados.length ? 'rechazado' : 'esperando'};
    }
    comprobar(posibles.length===1 && /^[1-9]\d*$/.test(String(posibles[0].id)));
    const pago = await api('/v1/payments/'+posibles[0].id,cuenta);
    comprobar(String(pago.id)===String(posibles[0].id) && pago.live_mode===false &&
        pago.external_reference===referencia && String(pago.collector_id)===cuenta.vendedor &&
        pago.currency_id==='PEN' && pago.transaction_amount===centimos/100);
    if (['pending','in_process','authorized','in_mediation'].includes(pago.status)) return {estado:'pendiente'};
    comprobar(pago.status==='approved' && pago.status_detail==='accredited' &&
        String(pago.payer?.id)===cuenta.comprador && tipos[medio].includes(pago.payment_type_id) &&
        pago.transaction_amount_refunded===0 && !pago.refunds?.length &&
        Number.isFinite(Date.parse(pago.date_approved)) && /^[1-9]\d*$/.test(String(pago.order?.id)));
    const orden = await api('/merchant_orders/'+pago.order.id,cuenta);
    comprobar(orden.preference_id===preferencia && orden.external_reference===referencia &&
        Array.isArray(orden.payments) &&
        orden.payments.filter(p=>!['rejected','cancelled'].includes(p.status)).length===1 &&
        orden.payments?.some(p=>String(p.id)===String(pago.id) && p.status==='approved'));
    return {estado:'aprobado',operacion:String(pago.id),fecha:pago.date_approved};
}
module.exports = {credenciales,crear,consultar,tipos};
