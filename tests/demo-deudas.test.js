const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {chromium} = require('playwright');

test('El gerente habilita la tarjeta y el asistente simula un único pago con voucher', async t => {
    const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(),'demo-'));
    Object.assign(process.env,{DATABASE_URL:'',LOCAL_DB_PATH:path.join(dir,'deudas-demo.json'),
        NODE_ENV:'test',PAGOS_DEMO:'true',SMTP_HOST:'',REPORTE_AUTOMATICO:'false'});
    const app = require('../src/server');
    await require('../src/db').initDatabase();
    const server = app.listen(0,'127.0.0.1');
    t.after(() => { server.close(); fs.rmSync(dir,{recursive:true,force:true}); });
    await require('node:events').once(server,'listening');
    const base = 'http://127.0.0.1:'+server.address().port;
    const browser = await chromium.launch(fs.existsSync('/usr/bin/chromium') ?
        {executablePath:'/usr/bin/chromium'} : {channel:'msedge'});
    t.after(()=>browser.close());
    async function entrar(rol) {
        const p = await browser.newPage({viewport:{width:1440,height:900}});
        p.setDefaultTimeout(6000);
        await p.goto(base);
        await p.fill('#login-username',rol);
        await p.fill('#login-password',rol+'123');
        await p.click('#form-login button[type=submit]');
        await p.waitForSelector('#modo-demo');
        return p;
    }
    const g = await entrar('gerente');
    await g.click('#medios-demo');
    await g.check('#config-demo input[value=Tarjeta]');
    await g.click('#guardar-medios');
    await g.waitForSelector('#config-demo',{state:'hidden'});
    const p = await entrar('asistente');
    await p.selectOption('#filtro-mes-asistente','todos');
    await p.selectOption('#filtro-anio-asistente','todos');
    const fila = p.locator('#tabla-obligaciones-asistente tr').filter({hasText:'Distribuidora Industrial'});
    await fila.getByText('Pagar',{exact:true}).click();
    await p.waitForSelector('#simular');
    assert.equal(await p.inputValue('#medio-elegido'),'Tarjeta');
    const url = base+'/api/deudas/simular';
    const data = {id:4,medio:'Tarjeta',monto:1120,confirmado:true};
    assert.equal((await g.request.post(url,{data})).status(),403);
    assert.equal((await p.request.post(url,{data:{...data,medio:'Billetera digital'}})).status(),400);
    p.once('dialog',d=>d.accept());
    await p.click('#simular');
    await fila.waitFor({state:'hidden'});
    assert.equal((await p.request.post(url,{data})).status(),409);
    const voucher = await p.request.get(base+'/api/obligaciones/4/comprobante');
    assert.equal((await voucher.body()).toString('ascii',0,5),'%PDF-');
});
