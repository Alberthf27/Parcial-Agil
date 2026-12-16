const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {chromium}=require('playwright');

test('Gerencia revisa una salida en la web y abre el JSON y el certificado',async t=>{
    const dir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'salida-ui-'));
    t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
    Object.assign(process.env,{DATABASE_URL:'',LOCAL_DB_PATH:path.join(dir,'db.json'),DB_SEED_SAMPLES:'false',
        MP_PUBLIC_KEY:'',MP_ACCESS_TOKEN:'',CORREO_PRUEBA_INICIAL:'',REPORTE_AUTOMATICO:'false'});
    const db=require('../src/db');
    await db.initDatabase();
    await db.crear([{monto:27.43,beneficiario:'Librería Central',descripcion:'Cuadernos',categoria:'proveedores',
        fecha_emision:'2026-01-01',fecha_vencimiento:'2026-12-15'}],1);
    const server=require('../src/server').listen(0,'127.0.0.1');
    t.after(()=>server.close());
    await require('node:events').once(server,'listening');
    const base='http://127.0.0.1:'+server.address().port;
    const browser=await chromium.launch(process.platform==='win32'?{channel:'msedge'}:
        fs.existsSync('/usr/bin/chromium')?{executablePath:'/usr/bin/chromium'}:{});
    t.after(()=>browser.close());
    const page=await browser.newPage();
    page.setDefaultTimeout(5000);
    const errores=[];
    page.on('pageerror',e=>errores.push(e.message));
    page.on('dialog',d=>d.accept());
    await page.route('https://**/*',r=>r.abort());
    const usuarios=JSON.parse(fs.readFileSync(process.env.LOCAL_DB_PATH)).usuarios;
    for(const u of usuarios.filter(u=>['gerente','asistente'].includes(u.rol))){
        await page.request.post(base+'/api/auth/login',{data:{username:u.username,password:u.password_hash}});
        await page.goto(base);
        if(u.rol==='gerente'){
            await page.click('#mp-configurar');
            await page.click('#config-salidas');
            await page.fill('#sal-texto','BCP Pagaste S/ 27.43 en Librería Central con tu tarjeta ****1234. Operación 70012345');
            await page.click('#sal-prueba button');
        }else await page.click('#nav-btn-salidas');
        await page.locator('#sal-filas').getByText('Conciliada automáticamente').waitFor();
        assert.equal(await page.isVisible('#sal-gerencia'),u.rol==='gerente');
        await page.getByText('Ver JSON',{exact:true}).click();
        assert.equal(JSON.parse(await page.innerText('#sal-json pre')).monto,27.43);
        await page.click('#sal-json button');
        const r=await page.request.get(base+await page.locator('#sal-filas a').getAttribute('href'));
        assert.equal((await r.body()).toString('ascii',0,5),'%PDF-');
        await page.request.post(base+'/api/auth/logout');
    }
    assert.deepEqual(errores,[]);
});
