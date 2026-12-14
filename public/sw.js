self.addEventListener('push', event => {
    const {cantidad,hoy,detalle} = event.data.json();
    const actual = new Date(Date.now()-5*3600000).toISOString().slice(0,10);
    if (actual !== hoy) return;
    const resumen = cantidad === 0
        ? 'Notificaciones activas. Hoy no tienes deudas pendientes por vencer.'
        : cantidad === 1 ? 'Una deuda pendiente vence hoy.' : cantidad+' deudas pendientes vencen hoy.';
    const cuerpo = detalle ? `${detalle} (${resumen})` : resumen;
    event.waitUntil(self.registration.showNotification('CashFlow Guard · Vence hoy',{
        body:cuerpo,
        tag:detalle ? 'deuda-'+Date.now() : 'deudas-'+hoy,
        renotify:true
    }));
});
self.addEventListener('notificationclick',event=>{
    event.notification.close();
    event.waitUntil(self.clients.openWindow('/'));
});
