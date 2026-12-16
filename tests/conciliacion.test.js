const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {parsearAlertaBancaria:parsear,buscarCoincidencias:buscar}=require('../src/conciliacion');

for(const [banco,texto,monto,comercio] of [
    ['BCP','Pagaste S/ 120.50 en Librería Central con tu tarjeta ****1234. Operación 789456',120.5,'Librería Central'],
    ['Interbank','Compra por S/. 1,250.00. Comercio: Mercado Azul. Tarjeta terminada en 1234. Op. 789456',1250,'Mercado Azul'],
    ['BBVA','Transferencia PEN 45.00. Beneficiario: Luz Sur el día 01/05/2026. Tarjeta ••••1234. Código: 789456',45,'Luz Sur'],
    ['Yape','Yapeaste S/ 10.00 a Juan Pérez. N° 789456. Tarjeta 1234',10,'Juan Pérez'],
    ['Plin','Enviaste S/ 10,50 a Ana Ruiz por S/ 10,50. Nro 789456. Tarjeta 1234',10.5,'Ana Ruiz']
]) test('Alerta '+banco,()=>{
    const s=parsear({app:banco,texto});
    assert.equal(s.banco_origen,banco);
    assert.equal(s.comercio_destino,comercio);
    assert.equal(s.monto,monto);
    assert.equal(s.tarjeta_ult4,'1234');
    assert.equal(s.nro_operacion,'789456');
});
test('Monedas, hora Lima, hash estable y rechazo de importes o ingresos inválidos',()=>{
    for(const moneda of ['US$','USD']){
        const body={titulo:'Scotiabank',texto:'Compra '+moneda+' 10.00',fecha_hora:'2026-01-02T02:00:01Z'};
        const s=parsear(body);
        assert.equal(s.moneda,'USD');
        assert.equal(s.fecha_hora_evento,'2026-01-01T21:00:01');
        assert.match(s.nro_operacion,/^SAL-\d{8}$/);
        assert.equal(s.hash_evento,parsear(body).hash_evento);
    }
    for(const texto of ['sin monto','S/ 0.00','S/ -1.00','Recibiste S/ 1.00','Compra rechazada S/ 1.00'])
        assert.throws(()=>parsear({texto}),{estadoHttp:400});
});
test('Monto en céntimos, alias, homónimos y contradicciones',()=>{
    const uno={id:1,estado:'pendiente',monto:0.1+0.2,beneficiario:'Útiles Perú S.A.C.',proveedor_id:2};
    const dos={...uno,id:2,beneficiario:'Norte S.R.L.',proveedor_id:null};
    const s={monto:0.30};
    assert.ok(buscar(s,[uno]).auto_match);
    assert.equal(buscar({...s,comercio_destino:'Utiles'},[uno,dos]).obligacion.id,1);
    assert.ok(buscar({...s,comercio_destino:'Alfa'},[uno],[{id:2,nombre_comercial:'Alfa E.I.R.L.'}]).auto_match);
    assert.ok(!buscar({...s,comercio_destino:'Norte'},[uno]).auto_match);
    assert.ok(!buscar({...s,moneda:'USD'},[uno]).auto_match);
    assert.ok(!buscar(s,[uno,dos]).auto_match);
});
test('Webhook, permisos, conciliación, PDF e idempotencia',async t=>{
    const dir=fs.mkdtempSync(path.join(require('os').tmpdir(),'salidas-'));
    t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
    Object.assign(process.env,{DATABASE_URL:'',DB_SEED_SAMPLES:'false',LOCAL_DB_PATH:path.join(dir,'db.json'),
        CONCILIACION_WEBHOOK_SECRET:'',CORREO_PRUEBA_INICIAL:'',REPORTE_AUTOMATICO:'false'});
    const db=require('../src/db');
    await db.initDatabase();
    const users=JSON.parse(fs.readFileSync(process.env.LOCAL_DB_PATH)).usuarios;
    const server=require('../src/server').listen(0,'127.0.0.1');
    await require('node:events').once(server,'listening');
    t.after(()=>{server.close();server.closeAllConnections();});
    const base='http://127.0.0.1:'+server.address().port;
    async function login(rol){
        const u=users.find(x=>x.rol===rol);
        const r=await fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},
            body:JSON.stringify({username:u.username,password:u.password_hash})});
        assert.equal(r.status,200);
        return {cookie:r.headers.get('set-cookie').split(';')[0]};
    }
    const gerente=await login('gerente'),asistente=await login('asistente');
    async function api(ruta,body,headers={},status=200){
        const r=await fetch(base+'/api/conciliacion/'+ruta,{method:body?'POST':'GET',
            headers:{'Content-Type':'application/json',...headers},body:body?JSON.stringify(body):undefined});
        const data=await r.json();
        assert.equal(r.status,status,data.mensaje||ruta);
        return data;
    }
    const config=await api('config',null,gerente);
    assert.match(config.webhookSecret,/^[a-f0-9]{48}$/);
    assert.equal((await api('config',null,asistente)).webhookSecret,undefined);
    await api('rotar-secreto',{},asistente,403);
    await api('simular',{monto:25},asistente,403);
    await api('salidas',null,{},401);
    const datos={texto:'BCP Pagaste S/ 25.90 en Suministros Sur con tu tarjeta ****1234. Op. 987654'};
    for(const h of [{},{'x-webhook-secret':'incorrecto'}]) await api('webhook',datos,h,401);
    const secreto=(await api('rotar-secreto',{},gerente)).webhookSecret;
    await api('webhook',datos,{'x-webhook-secret':config.webhookSecret},401);
    const headers={'x-webhook-secret':secreto};
    await api('webhook',{monto:0},headers,400);
    const crear=(beneficiario,monto,ruc)=>({beneficiario,monto,ruc_beneficiario:ruc,descripcion:'Insumos',
        categoria:'proveedores',fecha_emision:'2026-01-01',fecha_vencimiento:'2026-01-01',detalles:[]});
    const [a,b,c]=await db.crear([crear('Suministros Sur SAC',25.9,'1'),crear('Roma',15,'2'),crear('Lima',15,'3')],1);
    const primera=await api('webhook',datos,headers,201);
    assert.equal(primera.conciliada,true);
    assert.equal(primera.obligacion_id,a.id);
    const pago=(await db.query('SELECT * FROM obligaciones WHERE id = $1',[a.id])).rows[0];
    assert.equal(pago.estado,'pagado');
    assert.deepEqual(pago.confirmacion_pasarela,primera.salida.payload_json);
    const pdf=await fetch(base+pago.comprobante_url,{headers:asistente});
    assert.equal(Buffer.from(await pdf.arrayBuffer()).subarray(0,5).toString(),'%PDF-');
    assert.ok((await api('webhook',datos,{Authorization:'Bearer '+secreto})).duplicada);
    const ambigua=await api('webhook?secret='+secreto,{monto:15,nro_operacion:'543212'}, {},201);
    assert.equal(ambigua.conciliada,false);
    const bandeja=await api('salidas?estado=pendiente_vinculacion',null,asistente);
    assert.equal(bandeja.salidas.length,1);
    assert.equal(bandeja.salidas[0].candidatas.length,2);
    const url='salidas/'+ambigua.salida.id;
    await api(url+'/descartar',{motivo:'Prueba'},asistente,403);
    const carreras=await Promise.all([b,c].map(o=>fetch(base+'/api/conciliacion/'+url+'/vincular',{
        method:'POST',headers:{...asistente,'Content-Type':'application/json'},body:JSON.stringify({obligacion_id:o.id})})));
    assert.deepEqual(carreras.map(r=>r.status).sort(),[200,409]);
    assert.equal((await db.query('SELECT * FROM obligaciones')).rows.filter(o=>o.estado==='pagado').length,2);
    const prueba=await api('simular',{texto:'Transferiste S/ 3.00 a Pruebas'},gerente,201);
    assert.equal(prueba.salida.payload_json.simulada,true);
    const id=prueba.salida.id;
    await api('salidas/'+id+'/vincular',{obligacion_id:(await api('salidas',null,gerente)).pendientes[0].id},gerente,409);
    await api('salidas/'+id+'/descartar',{motivo:'Ejemplo'},gerente);
    assert.equal((await db.obtenerSalidaBancaria(id)).estado,'descartada');
    assert.deepEqual((await api('config',null,gerente)).stats,{total:3,conciliadas:2,pendientes:0});
    await api('sincronizar-mp',{},asistente,403);
    const mp=require('../src/mercadopago');
    t.mock.method(mp,'verificarEntorno',async()=>({accessToken:'demo',comercio:{id:'18'},sandbox:false}));
    const pagoMP={id:882211,payer_id:18,collector:{id:21,first_name:'Mercado',last_name:'Central'},
        transaction_amount:32,currency_id:'PEN',live_mode:true,status:'approved',status_detail:'accredited',
        date_approved:new Date().toISOString()};
    mp.setFetchImpl(async(url,opts)=>{
        assert.equal(new URL(url).searchParams.get('payer.id'),'18');
        assert.equal(opts.method,'GET');
        return Response.json({results:[pagoMP,{...pagoMP,id:2,payer_id:7},{...pagoMP,id:3,status:'failed'},
            {...pagoMP,id:4,collector:{id:18}},{...pagoMP,id:5,status_detail:'partially_refunded'},
            {...pagoMP,id:6,live_mode:false},{...pagoMP,id:7,date_approved:'2020-01-01T00:00:00Z'}]});
    });
    t.after(()=>mp.resetFetchImpl());
    await db.crear([crear('Mercado Central',32,'4')],1);
    assert.deepEqual(await api('sincronizar-mp',{},gerente),{ok:true,total:1,nuevas:1,conciliadas:1});
    assert.equal((await api('sincronizar-mp',{},gerente)).nuevas,0);
    assert.equal((await db.listarSalidasBancarias())[0].payload_json.mercadopago.payment_id,'882211');
});
