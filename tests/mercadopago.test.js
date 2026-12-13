const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {chromium} = require('playwright');
const mp = require('../src/mercadopago');

const cuenta = {token:'APP_USR-solo-datos-ficticios',vendedor:'112233',comprador:'445566'};
const intento = {referencia:'cf-test',preferencia:'112233-prueba',centimos:112000,
    medio:'tarjeta',vence:new Date(Date.now()+1800000).toISOString()};
const pago = {id:123456,order:{id:54321},live_mode:false,external_reference:intento.referencia,
    collector_id:112233,payer:{id:445566},transaction_amount:1120,currency_id:'PEN',payment_type_id:'credit_card',
    transaction_amount_refunded:0,status:'approved',status_detail:'accredited',date_approved:new Date().toISOString()};
const url = 'https://sandbox.mercadopago.com.pe/checkout/v1/redirect?pref_id='+intento.preferencia;

// Sustituye el transporte completo. No se realizan solicitudes externas.
function transporte(t) {
    const estado = {creadas:[],resultados:[pago],pago:{...pago},preferencia:{},orden:{}};
    t.mock.method(global,'fetch',async (ruta,opciones)=>{
        const u = new URL(ruta);
        assert.equal(u.origin,'https://api.mercadopago.com');
        assert.equal(opciones.headers.Authorization,'Bearer '+cuenta.token);
        const ref = estado.pago.external_reference;
        switch (u.pathname) {
            case '/users/me':
                return Response.json({id:112233,site_id:'MPE',tags:['test_user'],...estado.usuario});
            case '/checkout/preferences': {
                const body = JSON.parse(opciones.body);
                estado.creadas.push(body);
                estado.pago.external_reference=body.external_reference;
                assert.equal(opciones.headers['X-Idempotency-Key'],body.external_reference);
                return Response.json({id:intento.preferencia,site_id:'MPE',collector_id:112233,
                    external_reference:body.external_reference,sandbox_init_point:url,...estado.preferencia});
            }
            case '/v1/payments/search':
                assert.equal(u.searchParams.get('external_reference'),ref);
                return Response.json({results:estado.resultados,paging:{total:estado.resultados.length}});
            case '/v1/payments/123456':
                return Response.json(estado.pago);
            case '/merchant_orders/54321':
                return Response.json({preference_id:intento.preferencia,external_reference:ref,
                    payments:[estado.pago],...estado.orden});
            default: throw Error('Ruta inesperada');
        }
    });
    return estado;
}

test('Formato de token de Checkout Pro y cuentas distintas',()=>{
    Object.assign(process.env,{MP_TEST_ACCESS_TOKEN:'APP_USR-no-valido',MP_TEST_COLLECTOR_ID:'112233',MP_TEST_BUYER_ID:'445566'});
    assert.equal(mp.credenciales(),null);
    process.env.MP_TEST_ACCESS_TOKEN=cuenta.token;
    assert.deepEqual(mp.credenciales(),cuenta);
    process.env.MP_TEST_BUYER_ID=cuenta.vendedor;
    assert.equal(mp.credenciales(),null);
});

test('Bloquea cuentas reales, ajenas o de otro país antes de crear preferencias',async t=>{
    const m=transporte(t);
    for (const usuario of [{tags:[]},{tags:null},{id:987},{site_id:'MLA'}]) {
        m.usuario=usuario;
        await assert.rejects(mp.crear(cuenta,intento),{estadoHttp:409});
        await assert.rejects(mp.consultar(cuenta,intento),{estadoHttp:409});
    }
    assert.equal(m.creadas.length,0);
});

test('No liquida una orden con más de un pago activo',async t=>{
    const m=transporte(t);
    m.orden.payments=[pago,{...pago,id:987}];
    await assert.rejects(mp.consultar(cuenta,intento),{estadoHttp:409});
});

test('Checkout exclusivo de Perú y restricción del medio',async t=>{
    const m=transporte(t);
    await mp.crear(cuenta,{...intento,medio:'billetera'});
    assert.equal(m.creadas[0].purpose,'wallet_purchase');
    assert(m.creadas[0].payment_methods.excluded_payment_types.some(e=>e.id==='credit_card'));
    for (const incorrecta of [{site_id:'MLA'},{collector_id:20},{external_reference:'otra'},
        {sandbox_init_point:url.replace('sandbox.','www.')},{sandbox_init_point:url+'extra'},
        {sandbox_init_point:undefined,init_point:url}]) {
        m.preferencia=incorrecta;
        await assert.rejects(mp.crear(cuenta,intento),{estadoHttp:409});
    }
});

test('Se comprueban el pago, la referencia, el vendedor, la moneda, el comprador y la orden',async t=>{
    const m=transporte(t);
    for (const cambio of [{id:1},{live_mode:true},{collector_id:666},{currency_id:'USD'},{transaction_amount:1119},
        {payment_type_id:'account_money'},{payer:{id:2}},{status_detail:'otra'},{transaction_amount_refunded:10},
        {status:'refunded'},{date_approved:null}]) {
        m.pago={...pago,...cambio};
        await assert.rejects(mp.consultar(cuenta,intento),{estadoHttp:409});
    }
    m.pago={...pago};
    m.orden={preference_id:'otra'};
    await assert.rejects(mp.consultar(cuenta,intento),{estadoHttp:409});
    m.orden={};
    m.resultados=[pago,pago];
    await assert.rejects(mp.consultar(cuenta,intento),{estadoHttp:409});
    m.resultados=[];
    assert.equal((await mp.consultar(cuenta,{...intento,vence:'2020-01-01'})).estado,'expirado');
    m.resultados=[{...pago,status:'rejected'}];
    assert.equal((await mp.consultar(cuenta,intento)).estado,'rechazado');
    m.resultados=[pago];
    m.pago.payment_type_id='account_money';
    assert.equal((await mp.consultar(cuenta,{...intento,medio:'billetera'})).estado,'aprobado');
});

test('Fallo de conexión sin emitir un pago aprobado',async t=>{
    t.mock.method(global,'fetch',async()=>{throw Error('sin red');});
    await assert.rejects(mp.consultar(cuenta,intento),{estadoHttp:503});
});

test('Gerente y asistente completan una sola liquidación en Checkout Pro con transporte simulado',async t=>{
    const dir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'cf-mp-'));
    Object.assign(process.env,{NODE_ENV:'test',DATABASE_URL:'',LOCAL_DB_PATH:path.join(dir,'mp-sandbox.json'),
        MP_SANDBOX:'true',PAGOS_DEMO:'false',SMTP_HOST:'',REPORTE_AUTOMATICO:'false',
        MP_TEST_ACCESS_TOKEN:cuenta.token,MP_TEST_COLLECTOR_ID:cuenta.vendedor,MP_TEST_BUYER_ID:cuenta.comprador});
    const app=require('../src/server');
    await require('../src/db').initDatabase();
    const server=app.listen(0,'127.0.0.1');
    t.after(()=>{server.close();fs.rmSync(dir,{recursive:true,force:true});});
    await require('node:events').once(server,'listening');
    const base='http://127.0.0.1:'+server.address().port;
    const browser=await chromium.launch(fs.existsSync('/usr/bin/chromium') ? {executablePath:'/usr/bin/chromium'}:{channel:'msedge'});
    t.after(()=>browser.close());
    const m=transporte(t);
    m.resultados=[];
    async function entrar(rol) {
        const page=await browser.newPage({viewport:{width:1440,height:900}});
        page.setDefaultTimeout(8000);
        await page.goto(base);
        await page.fill('#login-username',rol);
        await page.fill('#login-password',rol+'123');
        await page.click('#form-login button[type=submit]');
        await page.waitForSelector('#mp-modo');
        return page;
    }
    const g=await entrar('gerente');
    const a=await entrar('asistente');
    const data={id:4,revision:0,confirmado:true,medio:'tarjeta'};
    const inicio=base+'/api/mp/iniciar';
    assert.equal((await g.request.post(inicio,{data})).status(),403);
    assert.equal((await a.request.post(inicio,{data})).status(),403);
    assert.equal((await a.request.put(base+'/api/mp/config',{data})).status(),403);
    await g.click('#mp-configurar');
    await g.fill('#mp-ruc','20502391044');
    await g.check('#mp-form input[value=tarjeta]');
    await g.click('#mp-form button');
    await g.waitForSelector('#mp-ajustes',{state:'hidden'});
    assert.equal((await a.request.post(inicio,{data:{...data,medio:'billetera'}})).status(),403);
    assert.equal((await a.request.post(inicio,{data:{...data,id:1}})).status(),409);
    await a.selectOption('#vista-deudas','periodo');
    await a.click('.mp-accion');
    await a.click('#mp-crear');
    await a.waitForSelector('#mp-abrir');
    assert.equal(await a.getAttribute('#mp-abrir','href'),url);
    assert.equal((await a.request.post(inicio,{data})).status(),409);
    assert.equal(m.creadas.length,1);
    assert.equal(m.creadas[0].items[0].unit_price,1120);
    assert.equal(m.creadas[0].items[0].currency_id,'PEN');
    assert.equal((await a.request.post(base+'/api/obligaciones/4/anular',{data:{motivo:'Pago iniciado'}})).status(),409);
    assert.equal((await a.request.post(base+'/api/obligaciones/4/pagar',{multipart:{nro_operacion:'12345'}})).status(),409);
    m.resultados=[pago];
    m.pago.status='pending';
    await a.click('#mp-verificar');
    await a.waitForSelector('#mp-abrir',{state:'hidden'});
    assert.match(await a.innerText('#mp-estado'),/procesando/);
    m.pago.status='approved';
    await a.click('#mp-verificar');
    await a.waitForSelector('#mp-voucher');
    const pdf=await a.request.get(base+await a.getAttribute('#mp-voucher','href'));
    assert.equal((await pdf.body()).toString('ascii',0,5),'%PDF-');
    assert.equal((await (await a.request.post(base+'/api/mp/verificar',{data:{id:4}})).json()).estado,'aprobado');
    assert.equal((await a.request.post(inicio,{data})).status(),409);
    assert.equal(m.creadas.length,1);
    const lista=await (await a.request.get(base+'/api/obligaciones?vista=periodo')).json();
    assert(!lista.obligaciones.some(d=>d.id===4));
    assert(!JSON.stringify(lista).includes(cuenta.token));
    process.env.MP_SANDBOX='false';
    assert.equal((await a.request.post(inicio,{data})).status(),403);
});
