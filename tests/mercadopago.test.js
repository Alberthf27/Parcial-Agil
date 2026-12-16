const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cg-mp-'));
process.env.LOCAL_DB_PATH = path.join(tmpDir, 'db.json');
process.env.DATABASE_URL = '';
process.env.MP_PUBLIC_KEY = 'TEST-11111111-2222-3333-4444-555555555555';
process.env.MP_ACCESS_TOKEN = 'TEST-9999999999999999-000000-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa-123456789';

const db = require('../src/db');
const mp = require('../src/mercadopago');
const app = require('../src/server');

async function reqJson(baseUrl, ruta, { method = 'GET', body, cookie } = {}) {
    const res = await fetch(baseUrl + ruta, {
        method,
        headers: {
            ...(cookie ? { Cookie: cookie } : {}),
            ...(body ? { 'Content-Type': 'application/json' } : {})
        },
        body: body ? JSON.stringify(body) : undefined
    });
    const setCookie = res.headers.get('set-cookie');
    const data = await res.json().catch(() => ({}));
    return { status: res.status, data, cookie: setCookie ? setCookie.split(';')[0] : cookie };
}

test('Dos tokens APP_USR pueden identificar cuentas de prueba y de producción distintas', async () => {
    const cuenta = tags => async () => Response.json({tags,id:123,nickname:'Comercio'});
    const prueba = await mp.verificarEntorno({accessToken:'APP_USR-prueba-local'},cuenta(['test_user']));
    const real = await mp.verificarEntorno({accessToken:'APP_USR-real-local'},cuenta([]));
    assert.equal(mp.esSandbox(prueba),true);
    assert.equal(mp.esSandbox(real),false);
    assert.deepEqual(real.comercio, {id:'123',nombre:'Comercio'});
    await assert.rejects(mp.verificarEntorno({accessToken:'APP_USR-invalido-local'},cuenta(undefined)),/verificar la cuenta/);
});

test('La configuración impide publicar un Access Token como Public Key', () => {
    const {MP_PUBLIC_KEY:pk, MP_ACCESS_TOKEN:at} = process.env;
    assert.equal(mp.validarCredenciales(at, pk), null);
    assert.equal(mp.credencialesEfectivas({publicKey:at, accessToken:pk}), null);
    assert.equal(mp.validarCredenciales(at, at), null);
    assert.equal(mp.validarCredenciales(pk, pk), null);
    assert.deepEqual(mp.validarCredenciales(pk, at), {publicKey:pk, accessToken:at});
});

test('Mercado Pago Customers & Cards y Orders API: solo Tarjeta (debit/credit) y confirmación JSON', async () => {
    const creds = mp.credenciales();
    assert.ok(creds);
    assert.equal(mp.esSandbox(creds), true);

    // 1. Rechazar Yape explícitamente (solo tarjeta permitida en pasarela)
    await assert.rejects(() => mp.pagarOrden({
        accessToken: creds.accessToken,
        referencia: 'CG-YAPE-NO',
        monto: 100,
        medio: 'yape',
        token: 'tok_yape'
    }), /únicamente tarjeta/i);

    // 2. Customers & Cards API: search vacío -> create -> save card -> delete card
    const calls = [];
    const mockCustomersFetch = async (url, opts) => {
        calls.push({ url, method: opts.method, body: opts.body ? JSON.parse(opts.body) : null });
        if (url.includes('/v1/customers/search')) {
            return { ok: true, status: 200, json: async () => ({ results: [] }) };
        }
        if (url === 'https://api.mercadopago.com/v1/customers' && opts.method === 'POST') {
            return { ok: true, status: 201, json: async () => ({ id: 'CUST_9001', email: 'gerencia@castillorobles.pe' }) };
        }
        if (url === 'https://api.mercadopago.com/v1/customers/CUST_9001/cards' && opts.method === 'POST') {
            return {
                ok: true,
                status: 201,
                json: async () => ({
                    id: 'CARD_777',
                    last_four_digits: '4242',
                    expiration_month: 12,
                    expiration_year: 2030,
                    cardholder: { name: 'CARLOS MENDOZA' },
                    payment_method: { id: 'debvisa', name: 'Visa Débito', payment_type_id: 'debit_card' }
                })
            };
        }
        if (url === 'https://api.mercadopago.com/v1/customers/CUST_9001/cards/CARD_777' && opts.method === 'DELETE') {
            return { ok: true, status: 200, json: async () => ({ id: 'CARD_777' }) };
        }
        throw new Error('Unexpected URL: ' + url);
    };

    const customer = await mp.obtenerOCrearCustomer({
        accessToken: creds.accessToken,
        email: 'gerencia@castillorobles.pe'
    }, mockCustomersFetch);
    assert.equal(customer.id, 'CUST_9001');

    const savedCard = await mp.guardarTarjetaCustomer({
        accessToken: creds.accessToken,
        customerId: customer.id,
        token: 'tok_secure_mp_001'
    }, mockCustomersFetch);
    assert.equal(savedCard.cardId, 'CARD_777');
    assert.equal(savedCard.lastFour, '4242');
    assert.equal(savedCard.paymentTypeId, 'debit_card');
    assert.equal(savedCard.paymentMethodId, 'debvisa');

    const delRes = await mp.eliminarTarjetaCustomer({
        accessToken: creds.accessToken,
        customerId: customer.id,
        cardId: savedCard.cardId
    }, mockCustomersFetch);
    assert.equal(delRes.eliminada, true);
    assert.equal(calls.length, 4);

    // 3. pagarOrden con tarjeta guardada (debit_card respetado + payer.customer_id + JSON confirmación)
    let capturedOrder = null;
    const mockOrderFetch = async (url, opts) => {
        assert.equal(url, 'https://api.mercadopago.com/v1/orders');
        assert.equal(opts.method, 'POST');
        assert.ok(opts.headers['X-Idempotency-Key']);
        capturedOrder = JSON.parse(opts.body);
        return {
            ok: true,
            status: 200,
            json: async () => ({
                id: 'ORDPE01SAVED123',
                status: 'processed',
                status_detail: 'accredited',
                total_amount: '1120.00',
                last_updated_date: '2026-12-14T20:00:00Z',
                transactions: {
                    payments: [{
                        id: 'PAYPE01SAVED456',
                        status: 'processed',
                        status_detail: 'accredited',
                        amount: '1120.00',
                        payment_method: { id: 'debvisa', type: 'debit_card', last_four_digits: '4242' }
                    }]
                }
            })
        };
    };

    const cardRes = await mp.pagarOrden({
        accessToken: creds.accessToken,
        referencia: 'CG-4-saved',
        monto: 1120,
        medio: 'tarjeta',
        token: 'fresh_cvv_tok_999',
        customerId: 'CUST_9001',
        paymentMethodId: 'debvisa',
        paymentTypeId: 'debit_card',
        installments: 1,
        payerEmail: 'gerencia@castillorobles.pe',
        lastFour: '4242'
    }, mockOrderFetch);

    assert.equal(cardRes.aprobado, true);
    assert.deepEqual(capturedOrder.payer, {customer_id:'CUST_9001'});
    assert.equal(capturedOrder.transactions.payments[0].payment_method.type, 'debit_card');
    assert.equal(capturedOrder.transactions.payments[0].payment_method.id, 'debvisa');
    assert.deepEqual(cardRes.confirmacion, {
        order_id: 'ORDPE01SAVED123',
        payment_id: 'PAYPE01SAVED456',
        status: 'processed',
        status_detail: 'accredited',
        amount: 1120,
        payment_method_id: 'debvisa',
        payment_type_id: 'debit_card',
        last_four_digits: '4242',
        processed_at: '2026-12-14T20:00:00Z'
    });

    // 4. Rechazo por fondos insuficientes
    await assert.rejects(() => mp.pagarOrden({
        accessToken: creds.accessToken,
        referencia: 'CG-REJ',
        monto: 50,
        medio: 'tarjeta',
        token: 'tok',
        paymentMethodId: 'visa',
        paymentTypeId: 'credit_card'
    }, async () => ({
        ok: true,
        status: 200,
        json: async () => ({
            id: 'ORD-REJ',
            status: 'failed',
            transactions: { payments: [{ status: 'failed', status_detail: 'cc_rejected_insufficient_amount' }] }
        })
    })), /Fondos insuficientes/);
});

test('Orders muestra el motivo de rechazo sin exponer identificadores ni repetir el cobro', async () => {
    for (const anidado of [true, false]) {
        let llamadas = 0;
        await assert.rejects(mp.pagarOrden({
            accessToken:'TEST-local', referencia:'CG-DEUDA-62-REV-0', monto:1,
            token:'demo', paymentMethodId:'debvisa', paymentTypeId:'debit_card'
        }, async () => {
            llamadas++;
            return Response.json({
                errors:[{code:'failed',message:'The following transactions failed',
                    details:anidado ? [] : ['pay_demo: invalid_transaction_amount']}],
                data:anidado ? {transactions:{payments:[{status:'failed',status_detail:'invalid_transaction_amount'}]}} : undefined
            }, {status:402});
        }), e => /rechazó el importe/.test(e.message) && !e.message.includes('pay_demo'));
        assert.equal(llamadas,1);
    }
});

test('Solo una búsqueda válida y vacía permite iniciar otra orden', async () => {
    const buscar = respuesta => mp.buscarPagoAprobadoPorReferencia({
        accessToken:'TEST-local', referencia:'CG-DEUDA-42-REV-3'
    }, async () => respuesta);
    await assert.rejects(buscar(Response.json({}, {status:503})), /No se inició otro cobro/);
    await assert.rejects(buscar(Response.json({})), /No se inició otro cobro/);
    await assert.rejects(buscar(Response.json({results:[{}]})), /incompleta/);
    assert.equal(await buscar(Response.json({results:[]})),null);
});

test('Un rechazo permite otro token sin cambiar la referencia ni duplicar el mismo intento', async () => {
    const referencia = 'CG-DEUDA-42-REV-3';
    const claves = [];
    const enviar = token => mp.pagarOrden({
        accessToken:'TEST-local', referencia, token, monto:20, paymentMethodId:'visa'
    }, async (_, opts) => {
        const orden = JSON.parse(opts.body);
        assert.equal(orden.external_reference, referencia);
        claves.push(opts.headers['X-Idempotency-Key']);
        const rechazo = orden.transactions.payments[0].payment_method.token === 'token1';
        return {ok:true, json:async()=>({
            id:'orden', status:rechazo ? 'failed' : 'processed', total_amount:'20.00',
            status_detail:rechazo ? 'cc_rejected_bad_filled_security_code' : 'accredited'
        })};
    });
    await assert.rejects(enviar(' token1 '), /CVV/);
    await assert.rejects(enviar('token1'), /CVV/);
    assert.equal((await enviar('token2')).aprobado,true);
    assert.match(claves[0], /^[a-f0-9]{48}$/);
    assert.equal(claves[0],claves[1]);
    assert.notEqual(claves[1],claves[2]);
});

test('Rutas /api/mp: tarjeta corporativa guardada (PCI-DSS), pago a proveedor y confirmacion_pasarela', async () => {
    await db.initDatabase();

    let lastOrderPayload = null;
    mp.setFetchImpl(async (url, opts) => {
        if (url.includes('/v1/customers/search')) {
            return { ok: true, status: 200, json: async () => ({ results: [{ id: 'CUST_CORP_1', email: 'gerencia@castillorobles.pe' }] }) };
        }
        if (url === 'https://api.mercadopago.com/v1/customers/CUST_CORP_1/cards' && opts.method === 'POST') {
            return {
                ok: true,
                status: 201,
                json: async () => ({
                    id: 'CARD_CORP_888',
                    last_four_digits: '0604',
                    expiration_month: 8,
                    expiration_year: 2029,
                    cardholder: { name: 'CARLOS MENDOZA' },
                    payment_method: { id: 'debmaster', name: 'Mastercard Débito', payment_type_id: 'debit_card' }
                })
            };
        }
        if (url === 'https://api.mercadopago.com/v1/customers/CUST_CORP_1/cards/CARD_CORP_888' && opts.method === 'DELETE') {
            return { ok: true, status: 200, json: async () => ({ id: 'CARD_CORP_888' }) };
        }
        if (url.startsWith('https://api.mercadopago.com/v1/payments/search')) {
            // Simular que la deuda id 2 ya fue cobrada en un intento previo con timeout
            if (url.includes('CG-DEUDA-2-REV-')) {
                return {
                    ok: true,
                    status: 200,
                    json: async () => ({
                        results: [{
                            id: 'PAY_RECON_222',
                            status: 'approved',
                            status_detail: 'accredited',
                            transaction_amount: 2450.000000000001,
                            external_reference: 'CG-DEUDA-2-REV-0',
                            payment_method_id: 'debmaster',
                            payment_type_id: 'debit_card',
                            card: { last_four_digits: '0604' },
                            point_of_interaction: { references: [{type:'ORDER_MP', id:'ORD_RECON_222'}] },
                            date_approved: '2026-12-14T21:20:00Z'
                        }]
                    })
                };
            }
            return { ok: true, status: 200, json: async () => ({ results: [] }) };
        }
        if (url.startsWith('https://api.mercadopago.com/v1/payments/PAY_WH_') && opts.method === 'GET') {
            return {
                ok: true,
                status: 200,
                json: async () => ({
                    id: 'PAY_WH_777',
                    status: 'approved',
                    status_detail: 'accredited',
                    transaction_amount: url.endsWith('IMPORTE') ? 3199.99 : 3200,
                    currency_id: url.endsWith('MONEDA') ? 'USD' : 'PEN',
                    external_reference: url.endsWith('REVISION') ? 'CG-DEUDA-3-REV-1' : 'CG-DEUDA-3-REV-0',
                    payment_method_id: 'visa',
                    payment_type_id: 'credit_card',
                    card: { last_four_digits: '4242' },
                    order: { id: 'ORD_WH_777' },
                    date_approved: '2026-12-14T21:25:00Z'
                })
            };
        }
        if (url === 'https://api.mercadopago.com/v1/orders' && opts.method === 'POST') {
            lastOrderPayload = JSON.parse(opts.body);
            const esProv = String(lastOrderPayload.external_reference || '').startsWith('CG-DEUDA-4-');
            const orderId = esProv ? 'ORD_CORP_555' : 'ORD_SERV_111';
            const paymentId = esProv ? 'PAY_CORP_999' : 'PAY_SERV_111';
            return {
                ok: true,
                status: 200,
                json: async () => ({
                    id: orderId,
                    status: 'processed',
                    status_detail: 'accredited',
                    total_amount: lastOrderPayload.total_amount,
                    last_updated_date: '2026-12-14T21:15:00Z',
                    transactions: {
                        payments: [{
                            id: paymentId,
                            status: 'processed',
                            status_detail: 'accredited',
                            amount: lastOrderPayload.total_amount,
                            payment_method: { id: 'debmaster', type: 'debit_card', last_four_digits: '0604' }
                        }]
                    }
                })
            };
        }
        throw new Error('Mock MP inesperado: ' + url);
    });

    const server = await new Promise(resolve => {
        const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const baseUrl = `http://127.0.0.1:${server.address().port}`;

    try {
        const loginGerente = await reqJson(baseUrl, '/api/auth/login', {
            method: 'POST',
            body: { username: 'gerente', password: 'gerente123' }
        });
        assert.equal(loginGerente.status, 200);

        const loginAsist = await reqJson(baseUrl, '/api/auth/login', {
            method: 'POST',
            body: { username: 'asistente', password: 'asistente123' }
        });
        assert.equal(loginAsist.status, 200);

        // Rechazar Yape en PUT /api/mp/config
        const rejectYape = await reqJson(baseUrl, '/api/mp/config', {
            method: 'PUT',
            cookie: loginGerente.cookie,
            body: { medios: ['yape'] }
        });
        assert.equal(rejectYape.status, 400);

        // Asistente no puede acceder a /api/mp/tarjeta-guardada ni a PUT /api/mp/config
        assert.equal((await reqJson(baseUrl, '/api/mp/config', { method: 'PUT', cookie: loginAsist.cookie, body: { medios: ['tarjeta'] } })).status, 403);
        assert.equal((await reqJson(baseUrl, '/api/mp/tarjeta-guardada', { cookie: loginAsist.cookie })).status, 403);
        assert.equal((await reqJson(baseUrl, '/api/mp/tarjeta-guardada', { method: 'POST', cookie: loginAsist.cookie, body: { token: 'tok' } })).status, 403);

        // Protección PCI-DSS: rechazar si intentan enviar cardNumber o cvv
        const pciReject = await reqJson(baseUrl, '/api/mp/tarjeta-guardada', {
            method: 'POST',
            cookie: loginGerente.cookie,
            body: { token: 'tok_123', email: 'gerencia@castillorobles.pe', cardNumber: '4111111111111111' }
        });
        assert.equal(pciReject.status, 400);

        // Gerente guarda tarjeta corporativa mediante token seguro
        const saveRes = await reqJson(baseUrl, '/api/mp/tarjeta-guardada', {
            method: 'POST',
            cookie: loginGerente.cookie,
            body: { token: 'tok_corp_abc', email: 'test_payer_123@testuser.com' }
        });
        assert.equal(saveRes.status, 201);
        assert.equal(saveRes.data.tarjeta.cardId, 'CARD_CORP_888');
        assert.equal(saveRes.data.tarjeta.lastFour, '0604');
        assert.equal(saveRes.data.tarjeta.paymentTypeId, 'debit_card');

        // Verificar que GET /api/mp/config expone metadatos seguros y NO accessToken
        const getCfg = await reqJson(baseUrl, '/api/mp/config', { cookie: loginAsist.cookie });
        assert.equal(getCfg.status, 200);
        assert.equal(getCfg.data.habilitado, true);
        assert.equal(getCfg.data.accessToken, undefined);
        assert.equal(getCfg.data.tarjetaGuardada.lastFour, '0604');
        assert.equal(getCfg.data.tarjetaGuardada.customerId, undefined);
        assert.equal(getCfg.data.tarjetaGuardada.cardholderName, undefined);
        assert.equal(getCfg.data.tarjetaGuardada.expirationMonth, undefined);
        assert.equal(getCfg.data.tarjetaGuardada.expirationYear, undefined);
        assert.equal(getCfg.data.tarjetaGuardada.email, undefined);

        // Rechazar pago por Yape
        const rejectYapePay = await reqJson(baseUrl, '/api/mp/pagar', {
            method: 'POST',
            cookie: loginAsist.cookie,
            body: { id: 4, medio: 'yape', token: 'tok' }
        });
        assert.equal(rejectYapePay.status, 400);

        // También permite pagar directo con tarjeta a otras categorías (ej. servicios id 1) y bloquea doble pago
        const payOtherCat = await reqJson(baseUrl, '/api/mp/pagar', {
            method: 'POST',
            cookie: loginGerente.cookie,
            body: { id: 1, medio: 'tarjeta', usarTarjetaGuardada: true, token: 'tok_cvv_1' }
        });
        assert.equal(payOtherCat.status, 200);
        assert.equal(payOtherCat.data.obligacion.estado, 'pagado');

        const dupPay = await reqJson(baseUrl, '/api/mp/pagar', {
            method: 'POST',
            cookie: loginGerente.cookie,
            body: { id: 1, medio: 'tarjeta', usarTarjetaGuardada: true, token: 'tok_cvv_dup' }
        });
        assert.equal(dupPay.status, 409);

        // Pagar obligación de proveedor (id 4 semilla) usando la tarjeta guardada
        const payRes = await reqJson(baseUrl, '/api/mp/pagar', {
            method: 'POST',
            cookie: loginAsist.cookie,
            body: { id: 4, medio: 'tarjeta', usarTarjetaGuardada: true, token: 'tok_cvv_fresh' }
        });
        assert.equal(payRes.status, 200);
        assert.equal(payRes.data.ok, true);
        assert.equal(payRes.data.orderId, 'ORD_CORP_555');
        assert.equal(payRes.data.paymentId, 'PAY_CORP_999');
        assert.deepEqual(lastOrderPayload.payer, {customer_id:'CUST_CORP_1'});
        assert.equal(lastOrderPayload.transactions.payments[0].payment_method.type, 'debit_card');

        // Verificar confirmacion_pasarela guardada en la obligación y devuelta
        const conf = payRes.data.confirmacion_pasarela;
        assert.equal(conf.order_id, 'ORD_CORP_555');
        assert.equal(conf.payment_id, 'PAY_CORP_999');
        assert.equal(conf.payment_type_id, 'debit_card');
        assert.equal(conf.last_four_digits, '0604');
        assert.deepEqual(payRes.data.obligacion.confirmacion_pasarela, conf);
        assert.equal(payRes.data.obligacion.estado, 'pagado');

        // Verificar que el comprobante PDF certificado se generó y es descargable
        const pdfRes = await fetch(baseUrl + '/api/obligaciones/4/comprobante', {
            headers: { Cookie: loginAsist.cookie }
        });
        assert.equal(pdfRes.status, 200);
        assert.match(pdfRes.headers.get('content-type') || '', /application\/pdf/);

        // Reconciliación anti-doble cobro: deuda id 2 ya aprobada en MP por timeout previo -> NO vuelve a cobrar
        const prevOrderPayload = lastOrderPayload;
        const reconRes = await reqJson(baseUrl, '/api/mp/pagar', {
            method: 'POST',
            cookie: loginAsist.cookie,
            body: { id: 2, medio: 'tarjeta', usarTarjetaGuardada: true, token: 'tok_retry' }
        });
        assert.equal(reconRes.status, 200);
        assert.equal(reconRes.data.reconciliado, true);
        assert.equal(reconRes.data.paymentId, 'PAY_RECON_222');
        assert.equal(reconRes.data.orderId, 'ORD_RECON_222');
        assert.equal(reconRes.data.obligacion.estado, 'pagado');
        assert.equal(lastOrderPayload, prevOrderPayload); // Confirma que NO llamó a POST /v1/orders

        // Webhook server-to-server sin sesión: concilia deuda id 3 automáticamente consultando MP
        for (const caso of ['IMPORTE', 'MONEDA', 'REVISION']) {
            const intento = await reqJson(baseUrl, '/api/mp/webhook', {
                method: 'POST', body: { type: 'payment', data: { id: 'PAY_WH_' + caso } }
            });
            assert.equal(intento.data.conciliado, false, caso);
            assert.equal((await db.query('SELECT * FROM obligaciones WHERE id = $1', [3])).rows[0].estado, 'pendiente');
        }
        const whRes = await reqJson(baseUrl, '/api/mp/webhook', {
            method: 'POST',
            body: { type: 'payment', data: { id: 'PAY_WH_777' } }
        });
        assert.equal(whRes.status, 200);
        assert.equal(whRes.data.conciliado, true);
        assert.equal(whRes.data.deudaId, 3);
        const item3 = (await db.query('SELECT * FROM obligaciones WHERE id = $1', [3])).rows[0];
        assert.equal(item3.estado, 'pagado');
        assert.equal(item3.nro_operacion, 'MP-PAY_WH_777');

        // Gerente elimina la tarjeta corporativa guardada
        const delCardRes = await reqJson(baseUrl, '/api/mp/tarjeta-guardada', {
            method: 'DELETE',
            cookie: loginGerente.cookie
        });
        assert.equal(delCardRes.status, 200);

        const afterDel = await reqJson(baseUrl, '/api/mp/tarjeta-guardada', { cookie: loginGerente.cookie });
        assert.equal(afterDel.status, 200);
        assert.equal(afterDel.data.tarjeta, null);
    } finally {
        mp.resetFetchImpl();
        await new Promise(resolve => server.close(resolve));
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
});

test('Pago instantáneo 1-clic: activación cifrada por gerente, pago sin CVV por asistente con antifraude y limpieza automática', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cg-mp-1c-'));
    const prevLocalDb = process.env.LOCAL_DB_PATH;
    process.env.LOCAL_DB_PATH = path.join(dir, 'db.json');
    await db.initDatabase();

    let tokenSeq = 0;
    let lastCardTokenReq = null;
    let lastOrderReq = null;
    mp.setFetchImpl(async (url, opts) => {
        if (url.includes('/v1/customers/search')) {
            return { ok: true, status: 200, json: async () => ({ results: [{ id: 'CUST_1C_1', email: 'test_payer_999@testuser.com' }] }) };
        }
        if (url === 'https://api.mercadopago.com/v1/customers/CUST_1C_1/cards' && opts.method === 'POST') {
            return {
                ok: true,
                status: 201,
                json: async () => ({
                    id: 'CARD_1C_555',
                    last_four_digits: '1234',
                    expiration_month: 11,
                    expiration_year: 2030,
                    cardholder: { name: 'GERENTE GENERAL' },
                    payment_method: { id: 'visa', name: 'Visa', payment_type_id: 'credit_card' }
                })
            };
        }
        if (url.startsWith('https://api.mercadopago.com/v1/customers/CUST_1C_1/cards/') && opts.method === 'DELETE') {
            return { ok: true, status: 200, json: async () => ({ id: 'CARD_1C_555' }) };
        }
        if (url.startsWith('https://api.mercadopago.com/v1/card_tokens?public_key=') && opts.method === 'POST') {
            lastCardTokenReq = { url, headers: opts.headers, body: JSON.parse(opts.body) };
            tokenSeq++;
            return { ok: true, status: 201, json: async () => ({ id: `tok_server_${tokenSeq}`, last_four_digits: '1234' }) };
        }
        if (url.startsWith('https://api.mercadopago.com/v1/payments/search')) {
            return { ok: true, status: 200, json: async () => ({ results: [] }) };
        }
        if (url === 'https://api.mercadopago.com/v1/orders' && opts.method === 'POST') {
            const body = JSON.parse(opts.body);
            lastOrderReq = { headers: opts.headers, body };
            return {
                ok: true,
                status: 200,
                json: async () => ({
                    id: 'ORD_1C_777',
                    status: 'processed',
                    status_detail: 'accredited',
                    total_amount: body.total_amount,
                    last_updated_date: '2026-12-16T01:00:00Z',
                    transactions: {
                        payments: [{
                            id: 'PAY_1C_888',
                            status: 'processed',
                            status_detail: 'accredited',
                            amount: body.total_amount,
                            payment_method: { id: 'visa', type: 'credit_card', last_four_digits: '1234' }
                        }]
                    }
                })
            };
        }
        throw new Error('Mock MP 1-clic inesperado: ' + url);
    });

    const server = await new Promise(resolve => {
        const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const baseUrl = `http://127.0.0.1:${server.address().port}`;

    try {
        const loginGerente = await reqJson(baseUrl, '/api/auth/login', {
            method: 'POST',
            body: { username: 'gerente', password: 'gerente123' }
        });
        const loginAsist = await reqJson(baseUrl, '/api/auth/login', {
            method: 'POST',
            body: { username: 'asistente', password: 'asistente123' }
        });

        // 1. POST /api/mp/tarjeta-guardada rechaza PAN y CVV con 400 y guarda payerDocType/payerDocNumber
        const rejectCvvSave = await reqJson(baseUrl, '/api/mp/tarjeta-guardada', {
            method: 'POST',
            cookie: loginGerente.cookie,
            body: { token: 'tok_x', email: 'test_payer_999@testuser.com', cvv: '123' }
        });
        assert.equal(rejectCvvSave.status, 400);

        const saveCard = await reqJson(baseUrl, '/api/mp/tarjeta-guardada', {
            method: 'POST',
            cookie: loginGerente.cookie,
            body: {
                token: 'tok_save_1c',
                email: 'test_payer_999@testuser.com',
                payerDocType: 'DNI',
                payerDocNumber: '44556677'
            }
        });
        assert.equal(saveCard.status, 201);
        const storedCard = (await reqJson(baseUrl, '/api/mp/tarjeta-guardada', { cookie: loginGerente.cookie })).data.tarjeta;
        assert.equal(storedCard.payerDocType, 'DNI');
        assert.equal(storedCard.payerDocNumber, '44556677');

        // 2. Asistente no puede activar 1-clic (403); gerente sí, validando contra /v1/card_tokens y sin exponer CVV
        const asistActivar = await reqJson(baseUrl, '/api/mp/tarjeta-guardada/activar-un-clic', {
            method: 'POST',
            cookie: loginAsist.cookie,
            body: { securityCode: '456' }
        });
        assert.equal(asistActivar.status, 403);

        const gerActivar = await reqJson(baseUrl, '/api/mp/tarjeta-guardada/activar-un-clic', {
            method: 'POST',
            cookie: loginGerente.cookie,
            body: { securityCode: '456', deviceSessionId: 'dev-act-1' }
        });
        assert.equal(gerActivar.status, 200);
        assert.equal(gerActivar.data.pagoUnClicListo, true);
        assert.equal(lastCardTokenReq.body.card_id, 'CARD_1C_555');
        assert.equal(lastCardTokenReq.body.security_code, '456');
        assert.equal(lastCardTokenReq.headers['X-meli-session-id'], 'dev-act-1');
        assert.equal(lastCardTokenReq.headers.Authorization, undefined);

        const cfgAsist = await reqJson(baseUrl, '/api/mp/config', { cookie: loginAsist.cookie });
        assert.equal(cfgAsist.status, 200);
        assert.equal(cfgAsist.data.pagoUnClicListo, true);
        assert.ok(!JSON.stringify(cfgAsist.data).includes('456'));

        // 3. Asistente ejecuta pago 1-clic SIN token ni cvv -> backend crea card_token, envía X-meli-session-id y DNI, genera PDF y marca pagado
        const pay1c = await reqJson(baseUrl, '/api/mp/pagar', {
            method: 'POST',
            cookie: loginAsist.cookie,
            body: {
                id: 1,
                revision: 0,
                medio: 'tarjeta',
                usarTarjetaGuardada: true,
                pagoUnClic: true,
                deviceSessionId: 'dev-123'
            }
        });
        assert.equal(pay1c.status, 200);
        assert.equal(pay1c.data.obligacion.estado, 'pagado');
        assert.equal(pay1c.data.confirmacion_pasarela.order_id, 'ORD_1C_777');
        assert.equal(lastCardTokenReq.headers['X-meli-session-id'], 'dev-123');
        assert.equal(lastOrderReq.headers['X-meli-session-id'], 'dev-123');
        assert.deepEqual(lastOrderReq.body.payer, {
            customer_id: 'CUST_1C_1',
            identification: { type: 'DNI', number: '44556677' }
        });

        const pdf1c = await fetch(baseUrl + '/api/obligaciones/1/comprobante', {
            headers: { Cookie: loginAsist.cookie }
        });
        assert.equal(pdf1c.status, 200);
        assert.match(pdf1c.headers.get('content-type') || '', /application\/pdf/);

        // 5. Reemplazar o eliminar la tarjeta limpia automáticamente el CVV cifrado (pagoUnClicListo: false)
        const replaceCard = await reqJson(baseUrl, '/api/mp/tarjeta-guardada', {
            method: 'POST',
            cookie: loginGerente.cookie,
            body: { token: 'tok_replace', email: 'test_payer_999@testuser.com' }
        });
        assert.equal(replaceCard.status, 201);
        const cfgAfterReplace = await reqJson(baseUrl, '/api/mp/config', { cookie: loginGerente.cookie });
        assert.equal(cfgAfterReplace.data.pagoUnClicListo, false);

        // Reactivar y luego eliminar tarjeta -> también limpia CVV cifrado
        assert.equal((await reqJson(baseUrl, '/api/mp/tarjeta-guardada/activar-un-clic', {
            method: 'POST',
            cookie: loginGerente.cookie,
            body: { securityCode: '789' }
        })).status, 200);
        assert.equal((await reqJson(baseUrl, '/api/mp/tarjeta-guardada', {
            method: 'DELETE',
            cookie: loginGerente.cookie
        })).status, 200);
        const cfgAfterDel = await reqJson(baseUrl, '/api/mp/config', { cookie: loginGerente.cookie });
        assert.equal(cfgAfterDel.data.pagoUnClicListo, false);
    } finally {
        mp.resetFetchImpl();
        await new Promise(resolve => server.close(resolve));
        process.env.LOCAL_DB_PATH = prevLocalDb;
        fs.rmSync(dir, { recursive: true, force: true });
    }
});
