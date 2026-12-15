const enviarNotificacion = async (...args) => (await import('web-push')).sendNotification(...args);
const crypto = require('node:crypto');
const db = require('./db');
const {ahoraPeru, exigir} = require('./validacion');
const {mesRelativo, correoListo, enviar, deudas} = require('./reportes');

let claves;
async function vapid() {
    if (!claves) {
        const {VAPID_PUBLIC_KEY:publicKey,VAPID_PRIVATE_KEY:privateKey} = process.env;
        if (publicKey && privateKey) {
            claves = {publicKey,privateKey};
        } else {
            const guardadas = (await db.preferencias('vapid:keys'))['vapid:keys'];
            if (guardadas?.publicKey && guardadas?.privateKey) {
                claves = {publicKey: guardadas.publicKey, privateKey: guardadas.privateKey};
            } else {
                const push = await import('web-push');
                const generadas = push.generateVAPIDKeys();
                await db.guardar('vapid:keys', generadas, true);
                const actuales = (await db.preferencias('vapid:keys'))['vapid:keys'];
                claves = actuales?.publicKey && actuales?.privateKey ? actuales : generadas;
            }
        }
    }
    return claves;
}

function claveDispositivo(sub) {
    let url;
    try { url = new URL(sub.endpoint); } catch { exigir(false,'Suscripción inválida.'); }
    exigir(url.protocol==='https:' && !url.port && !url.username && !url.password &&
        /^(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|([a-z0-9-]+\.)*push\.apple\.com|([a-z0-9-]+\.)*notify\.windows\.com)$/.test(url.hostname)
        && typeof sub.keys?.p256dh==='string' && typeof sub.keys?.auth==='string' &&
        Buffer.from(sub.keys.p256dh,'base64url').length===65 && Buffer.from(sub.keys.auth,'base64url').length===16,
        'Servicio de notificaciones o claves no válidos.');
    return 'push:'+crypto.createHash('sha256').update(url.href).digest('hex');
}

// Reserva compartida para evitar envíos simultáneos en varios servidores.
async function unaVez(clave,accion) {
    if (!await db.guardar(clave,true,true)) return false;
    try { await accion(); return true; }
    catch (e) { await db.guardar(clave,null); throw e; }
}

async function enviarPushConVapid(clave, sub, hoy, cantidad, enviarPush, detalle, prueba) {
    const subject = process.env.VAPID_SUBJECT ||
        (process.env.SMTP_USER ? 'mailto:' + process.env.SMTP_USER : 'mailto:admin@example.org');
    const payload = detalle ? {hoy,cantidad,detalle} : {hoy,cantidad};
    if (prueba) payload.prueba = prueba;
    try {
        await enviarPush(sub,JSON.stringify(payload),{
            TTL:Math.max(1,Math.floor((Date.parse(hoy+'T23:59:59-05:00')-Date.now())/1000)),
            timeout:10000, vapidDetails:{subject,...await vapid()}
        });
    } catch(e) {
        if ([404,410].includes(e.statusCode)) await db.guardar(clave,null);
        throw e;
    }
}

async function avisar(clave, sub, hoy, cantidad, enviarPush) {
    return unaVez('aviso:'+clave+':'+hoy,()=>enviarPushConVapid(clave,sub,hoy,cantidad,enviarPush));
}

async function contarVencenHoy(hoy) {
    return (await deudas()).filter(o=>o.estado==='pendiente' && o.fecha_vencimiento===hoy).length;
}

async function notificarHoy(detalle, enviarPush = enviarNotificacion) {
    const hoy = ahoraPeru().slice(0,10);
    const dispositivos = Object.entries(await db.preferencias('push:'));
    if (!dispositivos.length) return 0;
    const cantidad = await contarVencenHoy(hoy);
    if (!cantidad) return 0;
    for (const [k,sub] of dispositivos) {
        const marca = 'aviso:'+k+':'+hoy;
        await db.guardar(marca,true,true);
        await enviarPushConVapid(k,sub,hoy,cantidad,enviarPush,detalle)
            .catch(async () => {
                await db.guardar(marca,null);
                console.warn('No se pudo entregar un aviso de vencimiento.');
            });
    }
    return dispositivos.length;
}

async function probarDispositivo(clave, sub, enviarPush = enviarNotificacion, prueba) {
    const hoy = ahoraPeru().slice(0,10);
    const cantidad = await contarVencenHoy(hoy);
    await enviarPushConVapid(clave, sub, hoy, cantidad, enviarPush, null, prueba);
    return cantidad;
}

async function revisar(enviarPush = enviarNotificacion) {
    const hoy = ahoraPeru().slice(0,10);
    const dispositivos = Object.entries(await db.preferencias('push:'));
    if (dispositivos.length) {
        const cantidad = await contarVencenHoy(hoy);
        if (cantidad) for (const [k,sub] of dispositivos) {
            await avisar(k,sub,hoy,cantidad,enviarPush).catch(()=>console.warn('No se pudo entregar un aviso de vencimiento.'));
        }
    }
    if (process.env.REPORTE_AUTOMATICO==='true' && await correoListo()) {
        const mes = mesRelativo(hoy.slice(0,7),-1);
        await unaVez('correo:'+mes,()=>enviar(mes));
    }
}

function iniciar() {
    const destino = process.env.CORREO_PRUEBA_INICIAL?.trim();
    if (destino) {
        const clave = 'prueba:correo:' + crypto.createHash('sha256').update(destino).digest('hex');
        db.guardar(clave,true,true).then(async reservado => {
            if (!reservado) return;
            await require('./reportes').enviarPrueba(destino);
            console.log('PDF de prueba aceptado por el proveedor.');
        }).catch(e => console.error('Falló el PDF de prueba inicial', e.estadoHttp || e.name));
    }
    const ejecutar = () => revisar().catch(e=>console.error('Error en entregas programadas',e.code || e.name));
    ejecutar();
    setInterval(ejecutar, 5*60*1000).unref();
}
module.exports = {iniciar, revisar, notificarHoy, probarDispositivo, vapid, claveDispositivo, unaVez};
