// Solo puede solicitar una revisión. No recibe importes, credenciales de pago ni destinatarios.
export async function revisar(env, request=fetch) {
    if(!env.CONCILIACION_CRON_SECRET) throw new Error('Falta el secreto del servicio');
    const url='https://sistema-pagos-xe26.onrender.com/api/conciliacion/revisar';
    const r=await request(url,{
        method:'POST',redirect:'error',signal:AbortSignal.timeout(115000),
        headers:{Authorization:'Bearer '+env.CONCILIACION_CRON_SECRET}
    });
    if(!r.ok || (await r.json()).ok!==true) throw new Error('Revisión incompleta, HTTP '+r.status);
}
export default {
    async scheduled(_evento,env) {
        await revisar(env);
    }
};
