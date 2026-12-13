self.addEventListener('push', event => {
    const {cantidad,hoy} = event.data.json();
    const actual = new Date(Date.now()-5*3600000).toISOString().slice(0,10);
    if (actual !== hoy) return;
    event.waitUntil(self.registration.showNotification('CashFlow Guard · Vence hoy',{
        body:cantidad === 1 ? 'Una deuda pendiente vence hoy.' : cantidad+' deudas pendientes vencen hoy.',
        tag:'deudas-'+hoy
    }));
});
self.addEventListener('notificationclick',event=>{
    event.notification.close();
    event.waitUntil(self.clients.openWindow('/'));
});
