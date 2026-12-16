# Guía de Flujos Principales — CashFlow Guard (Sustentación Final)

**URL Producción:** https://sistema-pagos-xe26.onrender.com  
**Cuentas base:**
- **Gerente (Administrador):** `gerente` / `[contrase?a privada]` (acceso total: Obligaciones, Dashboard, Proveedores, Evolución anual, Configuración, Auditoría, Usuarios)
- **Asistente (Operativo):** `asistente` / `[contrase?a privada]` (Obligaciones y pagos; **no** ve claves, tarjeta completa, usuarios ni configuración)

---

## Checklist rápido 5 minutos ANTES de proyectar

1. **Correo SMTP (para el PDF mensual por correo):** entrar como `gerente` → **Configuración** → **Correo para Reportes PDF** → guardar Gmail + Contraseña de aplicación (16 caracteres).
2. **Tarjeta Corporativa (EN PRIVADO, antes de conectar el proyector):** **Configuración** → **Tarjeta Corporativa** → **Registrar tarjeta** (guardar la tarjeta tokenizada en Mercado Pago). Al terminar, los datos del titular, vencimiento y correo quedan **enmascarados automáticamente**.
   - *Nota antifraude de Mercado Pago:* para pruebas reales de S/ 1.00 usar una tarjeta de una persona distinta al dueño de la cuenta de Mercado Pago (compañero o profesor).
3. **Avisos Push del dispositivo:** en Chrome/Edge (ventana normal, NO incógnito), hacer clic en **Activar avisos del dispositivo** (barra lateral izquierda) y aceptar el permiso del navegador.

---

## Flujo 1 — Catálogo de Proveedores (RUC SUNAT y DNI RENIEC)

1. Ir a **Proveedores** (`gerente`).
2. Ingresar un **RUC (11 dígitos)** o **DNI (8 dígitos)** y pulsar **Buscar**:
   - Busca primero en nuestra propia BD (Catálogo → Caché persistente `cache:padron_doc` → Historial) para **no gastar cuota externa repetida**.
   - Si es nuevo, consulta **SUNAT / RENIEC** en vivo y autocompleta la razón social o nombre completo.
3. Pulsar **`+ Agregar método`** para registrar uno o varios métodos de pago del proveedor (**Cuenta bancaria + CCI**, **Yape**, **Plin**, **Código de pago**). El proveedor **nunca** entrega credenciales de pasarela.
4. Guardar. La tabla muestra el tipo (`Empresa · RUC`, `PN con RUC` o `Persona Natural · DNI`), el indicador **`Tarjeta · Flujo automático`** y todas sus cuentas.

---

## Flujo 2 — Registro de Obligaciones (4 modalidades)

Ir a **Obligaciones**:

### 2A. Pago único (RUC o DNI)
- Clic en **`+ Nuevo`**.
- Ingresar **RUC o DNI** a la izquierda → pulsar **Buscar** → se autocompleta **Beneficiario** a la derecha.
  - Si es **DNI (8 dígitos)**, cambia automáticamente a *Recibo / Sin factura* y oculta *Serie* y *Número*.
- Completar concepto, importe, emisión y vencimiento → **Guardar**.

### 2B. Pago recurrente (2 a 12 periodos)
- En **`+ Nuevo`**, seleccionar **Programación: Recurrente**, frecuencia (`Mensual`, `Bimestral` o `Trimestral`) y periodos (ej. `6`).
- Crea todas las cuotas consecutivas en **una sola transacción**, ajustando fin de mes (`28/29/30/31`).
- En el listado por defecto (**`Corte: pendientes hasta el mes`**) solo aparece la cuota del mes actual (más vencidas anteriores). Las cuotas futuras quedan ocultas hasta cambiar el filtro a **`Futuras / Programadas`**.

### 2C. Préstamo bancario con interés compuesto
- En **`+ Nuevo`**, elegir Categoría **`Préstamo Bancario`**, marcar generación automática de cuotas, elegir **Interés Compuesto** (cuota francesa), capital, tasa mensual y número de cuotas.

### 2D. Importador universal Excel / CSV / Matriz de doble entrada
- Clic en **`Importar Excel`** (junto a `+ Nuevo`).
- Subir `.xlsx`, `.xls`, `.csv` (soporta varias hojas) **o pegar directo desde Excel (`Ctrl+C` → `Ctrl+V`)**.
- Elegir:
  - **Modo Matriz (meses en columnas):** ideal para cuadros de doble entrada con conceptos en filas y meses (`Ene`, `Feb`, `Oct-26`, `Mes 1`...) en columnas. Desmarca columnas de totales/basura, elige `Desde fila` / `Hasta fila` y día de vencimiento.
  - **Modo Lista (1 fila = 1 obligación):** asigna cada columna (`Concepto`, `Beneficiario`, `RUC/DNI`, `Monto`, `Vencimiento`...) u `Omitir`.
- Limpia automáticamente `S/`, `$`, separadores de miles (`1,250.50` o `1.250,50`), fechas seriales de Excel y filas de `TOTAL`.
- Verifica la vista previa y pulsa **Importar obligaciones** (guardado atómico en BD).

---

## Flujo 3 — Pago de Deudas (Directo con Tarjeta + Voucher Antifraude)

En cualquier deuda pendiente → clic en **`Pagar`**:

### 3A. Pago Directo con Tarjeta (Mercado Pago PCI-DSS)
- Pestaña **Pago Directo (Tarjeta)** → **Pagar con Tarjeta**:
  - Muestra la tarjeta corporativa pre-configurada (`•••• •••• •••• 1234`, sin exponer titular ni vencimiento) y pide **solo el CVV oculto (`•••`)**.
  - Incluye opción **Usar otra tarjeta** por si el evaluador desea probar con otra tarjeta en vivo.
- **Fiabilidad nivel fintech:**
  - La referencia `CG-DEUDA-{id}-REV-{rev}` permite conciliar los pagos con `GET /v1/payments/search` y `POST /api/mp/webhook`. La cabecera `X-Idempotency-Key` se calcula con la referencia y el token. Al reenviar el mismo token se conserva la clave. Tras un rechazo, un token nuevo genera otra clave.
  - Solo si Mercado Pago responde `processed / accredited`, guarda el JSON oficial en `confirmacion_pasarela`, genera el **PDF certificado** automáticamente y cambia el estado a `pagado`.

### 3B. Pago Manual con Voucher (Antifraude)
- Pestaña **Voucher manual**: exige método, fecha/hora, **N° de operación único**, archivo (JPG/PNG/PDF) y casilla de declaración.
- Bloquea **imágenes duplicadas** por huella **SHA-256** (aunque se renombre el archivo) y **N° de operación repetido**.

---

## Flujo 4 — Notificaciones Push en el Dispositivo

- Con **Activar avisos del dispositivo** activado, crear una obligación con fecha de vencimiento **HOY** (puede ser con la pestaña minimizada o cerrada).
- El backend dispara inmediatamente la notificación **Web Push (VAPID persistido en PostgreSQL)** directo al sistema operativo del dispositivo sin entrar al sistema ni abrir correo.

---

## Flujo 5 — Gráfico Dinámico de 12 Meses + Reporte Mensual PDF por Correo

1. Ir a **Evolución anual** (`gerente`).
2. Muestra el gráfico interactivo de los **últimos 12 meses** (barras comparativas pendiente vs. pagado).
3. **Segundo nivel de navegación.** Al hacer clic en una barra mensual se muestra el resumen del mes (total, liquidado y pendiente) y la lista de deudas pendientes. Las deudas ya pagadas se consultan exclusivamente en el reporte mensual PDF, conforme al requerimiento 1.
4. Pulsar **Descargar PDF** o **Enviar por correo** para emitir el reporte mensual oficial en PDF al correo configurado.

---

## Flujo 6 — Auditoría, Roles y Seguridad (Respuestas clave)

- **Auditoría (`/api/admin/auditoria`):** registra cada creación, importación Excel, edición, anulación con motivo, pago con tarjeta/voucher y cambios de configuración con usuario y hora de Lima (`America/Lima`). Nada se borra físicamente.
- **PCI-DSS:** el backend rechaza con `400` cualquier petición que envíe `cardNumber`, `pan` o `cvv`.
- **Roles y Privacidad:** `asistente` no recibe credenciales, correo, titular ni vencimiento de la tarjeta (`GET /api/mp/config`).
