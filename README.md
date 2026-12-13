# CashFlow Guard — Control Financiero y Gestión de Pasivos

Sistema corporativo para la gestión ágil de obligaciones financieras, prevención de penalizaciones y control de mora tributaria y comercial.

---

## 1. Visión General del Negocio

El sistema resuelve el principal dolor financiero de las organizaciones operativas: **evitar el cobro de moras, intereses bancarios y multas fiscales (SUNAT) causadas por vencimientos inadvertidos**.

- **Perfil Asistente (Operativo):**
  - Registro de obligaciones con validación fiscal de RUC y Tipo de Comprobante.
  - Semáforo de urgencia en tiempo real (Mora Activa, Vencimiento Inminente $\le 3$ días, Plazo Regular y Liquidado).
  - Certificación y pago al 100% adjuntando comprobante bancario (JPG, PNG, WEBP, PDF) y código de operación.
  - Anulación formal de registros por error de digitación.
  - Búsqueda y filtrado instantáneo por texto libre (concepto, proveedor, RUC).
- **Perfil Gerente (Supervisión Ejecutiva):**
  - Monitoreo en tiempo real de **4 KPIs Clave del Periodo**: Total Compromisos, Total Liquidado (con porcentaje de avance), Total Pendiente en Plazo y Total en Riesgo de Mora.
  - Auditoría visual de comprobantes y vouchers en pantalla completa.
  - Desglose presupuestario por categoría de gasto.
  - Exportación consolidada en formato **CSV compatible con Excel** para contabilidad.

---

## 2. Credenciales de Acceso

| Perfil | Usuario | Contraseña | Rol y Permisos |
| :--- | :--- | :--- | :--- |
| **Gerente** | `gerente` | `gerente123` | Supervisión ejecutiva, auditoría de vouchers, KPIs y exportación |
| **Asistente** | `asistente` | `asistente123` | Registro de pasivos, certificación de vouchers y anulación por error |

*(La pantalla de inicio de sesión incluye botones de 1 clic para autocompletar credenciales en pruebas).*

---

## 3. Arquitectura del Sistema

```text
Paarcial_Agile/
│
├── docs/                      # Documentación técnica y especificaciones
│   ├── AGENT_CONTEXT.md       # Contexto maestro del sistema y reglas de negocio
│   ├── SCRUM_SPRINT.md        # Historias de usuario (HU-01 a HU-06) y criterios de aceptación
│   └── DATABASE_SCHEMA.sql    # Esquema relacional DDL (PostgreSQL)
│
├── src/                       # Código de la API REST (Node.js / Express)
│   ├── server.js              # Inicialización de Express y middlewares
│   ├── db.js                  # Conector Neon PostgreSQL y motor local fallback
│   └── routes/                # Rutas modulares
│       ├── auth.js            # Autenticación y gestión de roles
│       ├── obligaciones.js    # CRUD, semáforo, validación fiscal y anulación
│       └── dashboard.js       # Cálculo de los 4 KPIs y exportación CSV
│
├── tests/                     # Suite de Pruebas Automatizadas
│   └── e2e.test.js            # Pruebas End-to-End con Playwright
│
├── uploads/                   # Comprobantes históricos y de demostración
│
├── public/                    # Frontend Modular (Vanilla JS, Tailwind CSS, Lucide Icons)
│   ├── index.html             # Interfaz SPA corporativa (Light Mode)
│   ├── css/styles.css         # Tipografía Plus Jakarta Sans / JetBrains Mono y Toasts
│   └── js/
│       ├── api.js             # Cliente HTTP desacoplado
│       ├── auth.js            # Control de sesión
│       ├── asistente.js       # Módulo operativo
│       ├── gerente.js         # Módulo ejecutivo
│       └── app.js             # Notificaciones Toast y ciclo de vida
│
├── package.json
└── README.md
```

---

## 4. Mitigaciones de Integridad y Errores Implementadas

1. **Prevención de Error Humano:**
   - **Incoherencia de Fechas:** Bloqueo estricto si la fecha de vencimiento es anterior a la fecha de emisión.
   - **Duplicidad:** Las facturas, boletas y recibos por honorarios se identifican por RUC del emisor, tipo, serie y número. Los demás documentos se comparan por proveedor, importe y vencimiento.
   - **Anulación con Motivo:** Registro formal del motivo de error de digitación para retirar el pasivo sin borrar trazabilidad.
   - **Sistema Toast:** Eliminación de los `alert()` bloqueantes del navegador por notificaciones contextuales animadas.
2. **Rigor Legal y Fiscal (SUNAT / Perú):**
   - **Validación de RUC:** Comprobación de formato (11 dígitos, prefijos válidos 10, 15, 17, 20) o DNI (8 dígitos).
   - **Tipo de Comprobante:** Clasificación formal conforme al Reglamento de Comprobantes de Pago (*Factura Electrónica, Recibo por Honorarios, Recibo Servicios Públicos, Declaración Jurada PDT, Liquidación de Crédito*).
   - **Alerta de Sanción Tributaria:** Identificación automática de multas por omisión (Art. 178 Num. 1 C.T.) e intereses moratorios (TIM) para impuestos vencidos.

---

## 5. Instalación y Ejecución

### Prerrequisitos
- Node.js (v18 o superior)
- npm (v9 o superior)

### Pasos de Inicio
1. Instalar dependencias:
   ```bash
   npm install
   ```

2. Configuración de Base de Datos:
   - **Opción A (Recomendada):** Crear archivo `.env` en la raíz con la cadena de conexión de Neon:
     ```env
     PORT=3001
     DATABASE_URL=postgresql://usuario:password@ep-xyz.sa-east-1.aws.neon.tech/sistema_pagos?sslmode=verify-full
     ```
   - Para Neon por HTTPS usa `NEON_HTTP=true` con Node.js 20 o superior. Si el entorno requiere proxy, usa Node.js 24.5+ con `NODE_USE_ENV_PROXY=1`. El arranque inicializa el esquema y los datos de demostración en una transacción. Si falla PostgreSQL, se detiene el arranque.
   - **Opción B (Fallback Local):** Si `DATABASE_URL` no está definida, el sistema activa automáticamente su motor de persistencia local en `data/local_db.json`.

3. Iniciar el servidor:
   ```bash
   npm start
   ```

4. Abrir en el navegador:
   👉 **http://localhost:3001**

---

## 6. Pruebas Automatizadas

El proyecto incluye una suite completa de pruebas End-to-End con Playwright:

```bash
npm test
```

Valida:
- Rechazo de credenciales incorrectas.
- Acceso por roles y permisos diferenciados.
- Bloqueo de errores humanos de digitación (fechas incongruentes, montos inválidos).
- Registro con validación fiscal de RUC y Tipo de Comprobante.
- Buscador reactivo en tiempo real.
- Cálculo de los 4 KPIs del Dashboard Ejecutivo.
- Apertura y auditoría del visor de comprobantes.

### Validaciones de pagos

Con Node.js 20 o superior, ejecuta `npm ci` y `npm run dev`. Al iniciar, PostgreSQL crea la tabla `comprobantes` y los índices únicos. Si hay duplicados históricos, revisa los registros antes de migrar. La transacción se revierte sin eliminar datos. Los adjuntos anteriores en `uploads/` no adquieren huellas retroactivamente.

- El asistente puede registrar, editar, pagar o anular obligaciones pendientes. El gerente consulta y exporta. Las sesiones duran hasta ocho horas y terminan al reiniciar el servidor de desarrollo.
- Un número de operación solo puede liquidar una obligación. Se ignoran ceros iniciales al comparar. Los comprobantes nuevos se guardan en la base junto con una huella SHA-256 de los píxeles decodificados o los bytes del PDF. No hay verificación bancaria ni reconocimiento de texto.
- Para revisar vencimientos futuros usa los filtros de obligaciones programadas. Los reportes y filtros de pagos se limitan al periodo actual o anterior, hora de Lima.
- `npm run test:validaciones` crea una base JSON temporal. Para probar PostgreSQL, configura `TEST_PG_URL` con una base local vacía de nombre `cf_test_123` o equivalente con sufijo numérico. Quedarán datos de prueba en esa base. La suite de navegador `npm test` también crea registros, usa un servidor de pruebas.
