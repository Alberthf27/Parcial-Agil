// Actualizar también en dispositivos que ya tenían la aplicación abierta.
self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
self.addEventListener('push', event => {
    const {cantidad,hoy,detalle,prueba} = event.data.json();
    const actual = new Date(Date.now()-5*3600000).toISOString().slice(0,10);
    if (actual !== hoy) return;
    const resumen = cantidad === 0
        ? 'Notificaciones activas. Hoy no tienes deudas pendientes por vencer.'
        : cantidad === 1 ? 'Una deuda pendiente vence hoy.' : cantidad+' deudas pendientes vencen hoy.';
    const cuerpo = detalle ? `${detalle} — ${resumen}` : resumen;
    const titulo = prueba ? 'Prueba de avisos' : 'Deuda vence hoy';
    event.waitUntil(self.registration.showNotification('CashFlow Guard · ' + titulo,{
        body:cuerpo,
        tag:prueba ? 'prueba-avisos' : detalle ? 'deuda-'+Date.now() : 'deudas-'+hoy,
        renotify:true,
        requireInteraction:true,
        vibrate:[200,100,200]
    }).then(async () => {
        if (!prueba) return;
        const ventanas = await self.clients.matchAll({type:'window',includeUncontrolled:true});
        for (const cliente of ventanas) cliente.postMessage({tipo:'aviso-mostrado',prueba});
    }));
});
self.addEventListener('notificationclick',event=>{
    event.notification.close();
    event.waitUntil(self.clients.openWindow('/'));
});
