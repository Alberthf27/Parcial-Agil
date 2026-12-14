const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cg-mp-'));
process.env.LOCAL_DB_PATH = path.join(tmpDir, 'db.json');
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

test('Mercado Pago Orders API: credenciales y pagarOrden (Yape y Tarjeta)', async () => {
    const creds = mp.credenciales();
    assert.ok(creds);
    assert.equal(mp.esSandbox(creds), true);

    let capturedBody = null;
    const mockFetch = async (url, opts) => {
        assert.equal(url, 'https://api.mercadopago.com/v1/orders');
        assert.equal(opts.method, 'POST');
        assert.ok(opts.headers['X-Idempotency-Key']);
        capturedBody = JSON.parse(opts.body);
        return {
            ok: true,
            status: 200,
            json: async () => ({
                id: 'ORDPE01TEST123',
                status: 'processed',
                status_detail: 'accredited',
                transactions: {
                    payments: [{ id: 'PAYPE01TEST456', status: 'processed', status_detail: 'accredited' }]
                }
            })
        };
    };

    const yapeRes = await mp.pagarOrden({
        accessToken: creds.accessToken,
        referencia: 'CG-1-abc',
        monto: 120.5,
        medio: 'yape',
        token: 'yape_tok_123',
        payerPhone: '987654321',
        payerEmail: 'pagos@castillorobles.pe'
    }, mockFetch);

    assert.equal(yapeRes.aprobado, true);
    assert.equal(yapeRes.paymentId, 'PAYPE01TEST456');
    assert.equal(capturedBody.total_amount, '120.50');
    assert.equal(capturedBody.transactions.payments[0].payment_method.id, 'yape');
    assert.equal(capturedBody.transactions.payments[0].payment_method.type, 'debit_card');
    assert.equal(capturedBody.payer.phone.area_code, '51');

    const cardRes = await mp.pagarOrden({
        accessToken: creds.accessToken,
        referencia: 'CG-2-def',
        monto: 300,
        medio: 'tarjeta',
        token: 'card_tok_789',
        paymentMethodId: 'visa',
        paymentTypeId: 'credit_card',
        installments: 1,
        payerEmail: 'admin@castillorobles.pe',
        payerDocType: 'DNI',
        payerDocNumber: '12345678'
    }, mockFetch);

    assert.equal(cardRes.aprobado, true);
    assert.equal(capturedBody.transactions.payments[0].payment_method.id, 'visa');
    assert.equal(capturedBody.transactions.payments[0].payment_method.installments, 1);

    await assert.rejects(() => mp.pagarOrden({
        accessToken: creds.accessToken,
        referencia: 'CG-3-rej',
        monto: 50,
        medio: 'yape',
        token: 'tok',
        payerPhone: '987654321'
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

test('Rutas /api/mp: configuración por gerente y bloqueo a asistente sin habilitar', async () => {
    await db.initDatabase();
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

        // Asistente no puede configurar medios
        const denyConfig = await reqJson(baseUrl, '/api/mp/config', {
            method: 'PUT',
            cookie: loginAsist.cookie,
            body: { medios: ['yape'] }
        });
        assert.equal(denyConfig.status, 403);

        // Gerente habilita Yape y Tarjeta
        const okConfig = await reqJson(baseUrl, '/api/mp/config', {
            method: 'PUT',
            cookie: loginGerente.cookie,
            body: { medios: ['yape', 'tarjeta'], notaAdmin: 'Visa •••• 0604', correoPagador: 'gerencia@castillorobles.pe' }
        });
        assert.equal(okConfig.status, 200);
        assert.deepEqual(okConfig.data.medios, ['yape', 'tarjeta']);

        // Verificar GET /api/mp/config no expone accessToken
        const getCfg = await reqJson(baseUrl, '/api/mp/config', { cookie: loginAsist.cookie });
        assert.equal(getCfg.status, 200);
        assert.equal(getCfg.data.habilitado, true);
        assert.equal(getCfg.data.accessToken, undefined);
        assert.equal(getCfg.data.notaAdmin, 'Visa •••• 0604');

        // Gerente puede pagar proveedores, pero una deuda que no es proveedor devuelve 409
        const denyPay = await reqJson(baseUrl, '/api/mp/pagar', {
            method: 'POST',
            cookie: loginGerente.cookie,
            body: { id: 1, medio: 'yape', token: 'tok' }
        });
        assert.equal(denyPay.status, 409);
    } finally {
        await new Promise(resolve => server.close(resolve));
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
});
