const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');

test('El Worker solo dispara una revisión autenticada y detecta fallos del servidor',async()=>{
    const {revisar}=await import('../workers/conciliacion/index.mjs');
    const env={CONCILIACION_CRON_SECRET:'prueba'};
    await revisar(env,async(url,opts)=>{
        assert.equal(new URL(url).pathname,'/api/conciliacion/revisar');
        assert.equal(opts.method,'POST');
        assert.equal(opts.headers.Authorization,'Bearer prueba');
        assert.equal(opts.redirect,'error');
        return Response.json({ok:true});
    });
    await assert.rejects(revisar(env,async()=>Response.json({ok:false},{status:503})),/incompleta/);
});

test('Timeout, reinicio, bloqueo de segundo pago y recuperación por consulta programada',async t=>{
    const dir=fs.mkdtempSync(path.join(require('os').tmpdir(),'guard-cron-'));
    t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
    Object.assign(process.env,{DATABASE_URL:'',LOCAL_DB_PATH:path.join(dir,'db.json'),DB_SEED_SAMPLES:'false',
        CONCILIACION_CRON_SECRET:'demo-cron',CONCILIACION_CUENTA_MP:'',CORREO_PRUEBA_INICIAL:'',
        MP_PUBLIC_KEY:'TEST-11111111-2222-3333-4444-555555555555',MP_ACCESS_TOKEN:'TEST-0000000000000000'});
    const db=require('../src/db');
    await db.initDatabase();
    const u=JSON.parse(fs.readFileSync(process.env.LOCAL_DB_PATH)).usuarios.find(u=>u.rol==='gerente');
    const mp=require('../src/mercadopago');
    let aprobada=false,cobros=0,caida=false;
    mp.setFetchImpl(async(url,opts)=>{
        if(opts.method==='POST'){
            cobros++;
            throw Error('Timeout');
        }
        if(caida) return Response.json({},{status:503});
        return Response.json({results:aprobada?[{id:'M777',status:'approved',status_detail:'accredited',
            transaction_amount:15,currency_id:'PEN',external_reference:'CG-DEUDA-1-REV-0'}]:[]});
    });
    t.after(()=>mp.resetFetchImpl());
    const server=require('../src/server').listen(0,'127.0.0.1');
    await require('node:events').once(server,'listening');
    t.after(()=>{server.close();server.closeAllConnections();});
    const base='http://127.0.0.1:'+server.address().port+'/api/';
    const post=(ruta,body,headers={})=>fetch(base+ruta,{method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(body)});
    const login=await post('auth/login',{username:u.username,password:u.password_hash});
    const sesion={cookie:login.headers.get('set-cookie').split(';')[0]};
    const fila={beneficiario:'Tienda',monto:15,descripcion:'Cuadernos',categoria:'proveedores',fecha_vencimiento:'2026-01-01'};
    await db.crear([fila,{...fila,monto:31}],1);
    const pagar=()=>post('mp/pagar',{id:1,revision:0,token:'tarjeta-no-guardar',paymentMethodId:'visa'},sesion);
    assert.equal((await pagar()).status,409);
    await db.initDatabase();
    const [o]=await db.listarEsperas();
    assert.equal(o.espera_pago.tipo,'tarjeta');
    assert.ok(!JSON.stringify(o).includes('tarjeta-no-guardar'));
    assert.equal((await pagar()).status,409);
    assert.equal(await db.actualizar(1,{estado:'anulado'},null,0),undefined);
    assert.ok(await db.cambiarEspera(1,0,o.espera_pago,{...o.espera_pago,inicio:Date.now()-90000}));
    assert.equal((await post('conciliacion/revisar',{},sesion)).status,401);
    const cron=()=>post('conciliacion/revisar',{},{Authorization:'Bearer demo-cron'});
    caida=true;
    assert.equal((await cron()).status,503);
    assert.equal((await db.listarEsperas()).length,1);
    caida=false;
    aprobada=true;
    assert.equal((await cron()).status,200);
    assert.equal((await cron()).status,200);
    assert.equal((await db.listarEsperas()).length,0);
    assert.equal(cobros,1);
    assert.equal(Buffer.from((await db.comprobante(1)).base64,'base64').toString('ascii',0,5),'%PDF-');
    assert.equal((await post('conciliacion/esperas/2',{accion:'esperar',revision:0},sesion)).status,200);
    const [externo]=await db.listarEsperas();
    assert.equal(externo.espera_pago.tipo,'externo');
    assert.equal((await post('conciliacion/simular',{monto:31},sesion)).status,201);
    assert.equal((await db.listarEsperas()).length,1);
    assert.equal((await post('conciliacion/esperas/2',{accion:'liberar',motivo:'Revisado con el banco',inicio:externo.espera_pago.inicio},sesion)).status,200);
    assert.equal((await db.listarEsperas()).length,0);
});
