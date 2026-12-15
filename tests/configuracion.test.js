const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {chromium} = require('playwright');

test('Configuración conserva la tarjeta y distingue fallos de lectura de una tarjeta ausente', async t => {
    const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'config-test-'));
    t.after(() => fs.rmSync(dir, {recursive:true, force:true}));
    Object.assign(process.env, {
        DATABASE_URL:'', LOCAL_DB_PATH:path.join(dir,'test.json'), DB_SEED_SAMPLES:'false',
        REPORTE_AUTOMATICO:'false'
    });
    const mp = require('../src/mercadopago');
    t.mock.method(mp, 'credencialesEfectivas', () => ({publicKey:'TEST-demo', accessToken:'TEST-demo'}));
    t.mock.method(mp, 'obtenerOCrearCustomer', async () => ({id:'demo'}));
    t.mock.method(mp, 'guardarTarjetaCustomer', async () => ({
        cardId:'demo-id', lastFour:'0604', brand:'Visa', paymentMethodId:'visa', paymentTypeId:'debit_card'
    }));
    const db = require('../src/db');
    await db.initDatabase();
    const data = JSON.parse(fs.readFileSync(process.env.LOCAL_DB_PATH));
    assert.equal(data.obligaciones.length,0);
    const gerente = data.usuarios.find(u => u.rol === 'gerente');
    const server = require('../src/server').listen(0,'127.0.0.1');
    t.after(() => server.close());
    await require('node:events').once(server,'listening');
    const browser = await chromium.launch(fs.existsSync('/usr/bin/chromium') ?
        {executablePath:'/usr/bin/chromium'} : process.platform === 'win32' ? {channel:'msedge'} : {});
    t.after(() => browser.close());
    const page = await browser.newPage();
    page.setDefaultTimeout(5000);
    await page.route('https://**/*', r => r.abort());
    await page.addInitScript(() => {
        PushManager.prototype.getSubscription = async () => ({toJSON: () => ({endpoint:'https://example.invalid'})});
        window.MercadoPago = class {
            async createCardToken({cardId,securityCode}) {
                if (cardId !== 'demo-id') throw Error('Tarjeta inesperada');
                return {id:securityCode === '000' ? 'intento-rechazado' : 'intento-aprobado'};
            }
            bricks() {
                return {create: async (_,id,{callbacks}) => {
                    const button = document.createElement('button');
                    button.id = 'guardar-demo';
                    button.textContent = 'Guardar';
                    button.onclick = () => callbacks.onSubmit({token:'demo',payment_method_id:'visa'});
                    document.getElementById(id).replaceChildren(button);
                    callbacks.onReady();
                    return {unmount: () => button.remove()};
                }};
            }
        };
    });
    await page.goto('http://127.0.0.1:' + server.address().port);
    await page.context().grantPermissions(['notifications']);
    await page.evaluate(async () => {
        await navigator.serviceWorker.register('/sw.js');
        await navigator.serviceWorker.ready;
    });
    await page.reload();
    await page.fill('#login-username',gerente.username);
    await page.fill('#login-password',gerente.password_hash);
    await page.click('button[type=submit]');
    let prueba;
    await page.route('**/api/deudas/probar-aviso', r => {
        prueba = r.request().postDataJSON().prueba;
        return r.fulfill({json:{ok:true,cantidad:0}});
    });
    await page.click('#probar-avisos');
    const estado = page.locator('#estado-avisos');
    await estado.filter({hasText:'Esperando confirmación'}).waitFor();
    const worker = page.context().serviceWorkers()[0];
    const simularPush = id => worker.evaluate(async prueba => {
        const hoy = new Date(Date.now()-5*3600000).toISOString().slice(0,10);
        const evento = new PushEvent('push',{data:JSON.stringify({cantidad:0,hoy,prueba})});
        let tarea;
        evento.waitUntil = promesa => { tarea = promesa; };
        self.dispatchEvent(evento);
        await tarea;
    },id);
    await simularPush('otra-prueba');
    assert.match(await estado.textContent(),/Esperando confirmación/);
    await simularPush(prueba);
    await estado.filter({hasText:'confirmó que mostró'}).waitFor();
    await page.click('#mp-configurar');
    await page.click('#mp-btn-iniciar-registro');
    assert.match(await page.inputValue('#mp-tarjeta-email-input'),/^test_payer_\d{1,10}@testuser\.com$/);
    assert.equal(await page.isVisible('#mp-aviso-prueba'),true);
    await page.click('#module-config details:has(#mp-form-ajustes) > summary');
    await page.click('#mp-form-ajustes button[type=submit]');
    assert.match(await page.innerText('#mp-ajustes-aviso'), /Primero guarda la tarjeta/);
    assert.equal(await page.isVisible('#guardar-demo'),true);
    await page.click('#guardar-demo');
    const confirmada = async () => {
        await page.waitForSelector('#mp-tarjeta-guardada-view');
        assert.match(await page.innerText('#mp-estado-tarjeta'), /Guardada.*0604/);
        assert.equal(await page.isVisible('#mp-tarjeta-form-view'),false);
    };
    await confirmada();
    await page.click('#nav-btn-gerente');
    await page.click('#mp-configurar');
    await confirmada();
    await page.reload();
    await page.click('#mp-configurar');
    await confirmada();
    await page.route('**/api/mp/config',r => r.fulfill({status:503, json:{}}),{times:1});
    await page.click('#mp-verificar');
    await page.getByText('Sin confirmar',{exact:true}).waitFor();
    assert.equal(await page.isVisible('#mp-tarjeta-empty-view'),false);
    await page.click('#mp-verificar');
    await confirmada();
    await t.test('Proveedor, factura, rechazo de CVV, reintento y comprobante', async () => {
        const ordenes = [];
        mp.setFetchImpl(async (url, opts) => {
            if (url.includes('/payments/search?')) return Response.json({results:[]});
            if (!url.endsWith('/v1/orders')) throw Error('Ruta inesperada');
            const body = JSON.parse(opts.body);
            ordenes.push({clave:opts.headers['X-Idempotency-Key'],body});
            const rechazo = body.transactions.payments[0].payment_method.token === 'intento-rechazado';
            return Response.json({
                id:'orden-demo', external_reference:body.external_reference, total_amount:body.total_amount,
                status:rechazo ? 'failed' : 'processed',
                status_detail:rechazo ? 'cc_rejected_bad_filled_security_code' : 'accredited'
            });
        });
        t.after(() => mp.resetFetchImpl());
        await page.click('#nav-btn-proveedores');
        await page.fill('#prov-ruc','16123456789');
        await page.fill('#prov-razon','Suministros de prueba');
        await page.click('#btn-prov-guardar');
        await page.locator('#tabla-proveedores').getByText('Suministros de prueba').first().waitFor();
        await page.click('#nav-btn-asistente');
        await page.click('#btn-open-modal-crear');
        await page.selectOption('#crear-categoria','proveedores');
        await page.selectOption('#crear-proveedor-id','1');
        await page.fill('#crear-serie','F001');
        await page.fill('#crear-numero','345');
        await page.fill('#crear-descripcion','Material de oficina');
        await page.fill('#crear-monto','25.90');
        await page.click('#form-crear-obligacion button[type=submit]');
        const fila = page.locator('#tabla-obligaciones-asistente tr').filter({hasText:'Material de oficina'});
        await fila.getByText('Pagar',{exact:true}).click();
        await page.click('#btn-abrir-mp');
        await page.waitForSelector('#mp-saved-cvv');
        assert.match(await page.innerText('#mp-orden-proveedor-info'),/Suministros de prueba/);
        const pagar = async codigo => {
            await page.fill('#mp-saved-cvv',codigo);
            const respuesta = page.waitForResponse(r=>r.url().endsWith('/api/mp/pagar'));
            await page.click('#mp-btn-confirmar-saved');
            return respuesta;
        };
        assert.equal((await pagar('000')).status(),402);
        await page.locator('#mp-orden-estado').filter({hasText:'CVV'}).waitFor();
        assert.equal((await db.query('SELECT * FROM obligaciones WHERE id = $1',[1])).rows[0].estado,'pendiente');
        const pagada = await (await pagar('123')).json();
        assert.equal(pagada.obligacion.estado,'pagado');
        assert.equal(Number(pagada.obligacion.proveedor_id),1);
        assert.equal(ordenes.length,2);
        assert.notEqual(ordenes[0].clave,ordenes[1].clave);
        for (const {body} of ordenes) {
            assert.equal(body.external_reference,'CG-DEUDA-1-REV-0');
            assert.equal(body.total_amount,'25.90');
        }
        await fila.waitFor({state:'hidden'});
        const pdf = await page.request.get(new URL('/api/obligaciones/1/comprobante',page.url()).href);
        assert.equal((await pdf.body()).toString('ascii',0,5),'%PDF-');
    });
    await page.reload();
    await page.click('#nav-btn-asistente');
    await page.click('#btn-open-modal-crear');
    await page.selectOption('#crear-categoria','prestamo');
    await page.check('#modalidad-auto');
    await page.fill('#crear-monto','1000');
    await page.fill('#crear-num-cuotas','3');
    assert.equal(await page.textContent('#display-monto-cuota'),'1 × S/ 333.34 y 2 × S/ 333.33');
    await page.fill('#crear-interes','5');
    for (const [tipo,total] of [['simple','1050.00'],['simple_mensual','1150.00'],['compuesto','1101.63']]) {
        await page.selectOption('#crear-tipo-interes',tipo);
        assert.equal(await page.textContent('#calc-prestamo-total'),'S/ ' + total);
    }
    await page.reload();
    await page.click('#nav-btn-asistente');
    await page.click('#btn-open-modal-importar');
    await page.fill('#imp-texto', [
        'Concepto\tFecha de emisión\tFecha de vencimiento\tCuota\tMonto',
        'Ejemplo A\t01/01/2026\t28/02/2026\t2\t350',
        'Ejemplo B\t01/01/2026\t28/02/2026\t3\tS/ -120.00'
    ].join('\n'));
    await page.click('#imp-modo-lista');
    const vista = await page.innerText('#imp-preview-tbody');
    assert.match(vista, /28-02-26/);
    assert.match(vista, /350\.00/);
    assert.doesNotMatch(vista, /Ejemplo B/);
});
