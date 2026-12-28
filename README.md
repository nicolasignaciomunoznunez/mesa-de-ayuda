# Mesa de ayuda multiempresa

[![CI](https://github.com/nicolasignaciomunoznunez/mesa-de-ayuda/actions/workflows/ci.yml/badge.svg)](https://github.com/nicolasignaciomunoznunez/mesa-de-ayuda/actions/workflows/ci.yml)

Mesa de ayuda para varias empresas en una sola instalación, con los datos de cada una aislados por SQL Server. Node.js con Express, React y SQL Server.

![Solicitudes pendientes, con el plazo que le queda a cada una](docs/solicitudes.png)

## Qué hace

- **Aislamiento por empresa en la base de datos.** SQL Server decide qué filas existen para cada consulta. Si a una consulta se le olvida el `WHERE`, igual devuelve solo los datos de su empresa.
- **Cuatro permisos.** Administración, atención (ve todas las solicitudes de su empresa), solicitante (solo las suyas) y plataforma (crea y suspende empresas, sin acceso a sus solicitudes).
- **Plazos que se pausan.** Cada prioridad tiene un plazo de respuesta y otro de solución. El segundo se detiene mientras se espera a quien hizo la solicitud.
- **Conversación y notas internas.** Las notas del equipo nunca salen de la API hacia quien solicita.
- **Reportes.** Cumplimiento de plazos, tiempos, carga por persona y tendencia semanal, con exportación a CSV.
- **Auditoría en un libro mayor.** SQL Server 2022 encadena los movimientos y rechaza cambiarlos o borrarlos.

| Una solicitud | Reportes |
| --- | --- |
| ![Conversación de una solicitud con una nota interna](docs/solicitud.png) | ![Reportes de cumplimiento y tendencia](docs/reportes.png) |

## Probarlo

Con Docker:

```bash
cp .env.example .env
# Completa DB_PASSWORD y DB_ADMIN_PASSWORD, cada una con: openssl rand -base64 24
docker compose up -d --build
docker compose run --rm seed
```

El último comando carga dos empresas ficticias y muestra las cuentas con su contraseña. La aplicación queda en <http://localhost:3000>.

Para desarrollar, con Node.js 22 y SQL Server 2022 en tu equipo:

```bash
npm ci
npm run db:migrate   # crea la base, las tablas, el aislamiento y la cuenta de la aplicación
npm run db:seed      # opcional: datos ficticios
npm run dev:api      # en una terminal
npm run dev:web      # en otra: http://localhost:5173
```

Para empezar sin datos ficticios, crea la cuenta que administrará las empresas con `npm run user:platform -- correo@ejemplo.cl Nombre Apellido`. Se ingresa con el código de empresa `plataforma`.

## Cómo funciona el aislamiento

```mermaid
flowchart LR
  A[Sesión] -->|empresa de la cuenta| B["req.db = forCompany(id)"]
  B -->|fija SESSION_CONTEXT en el mismo lote| C[SQL Server]
  C --> D{Política de seguridad}
  D -->|misma empresa| E[Fila visible]
  D -->|otra, o sin contexto| F[Fila inexistente]
```

1. La empresa sale de la sesión guardada en la base, nunca de un dato que envíe el navegador.
2. Los módulos no reciben la conexión, sino un acceso ya limitado a esa empresa. No hay una función para consultar sin alcance.
3. Cada sentencia fija su contexto en el mismo lote en que se ejecuta. Una conexión reutilizada del pool no arrastra la empresa anterior.
4. La [política de seguridad](api/migrations/002_aislamiento.sql) filtra lecturas y cambios, y bloquea inserciones para otra empresa. Sin contexto no devuelve nada.
5. Las claves foráneas incluyen la empresa, así que una solicitud no puede apuntar a una persona o categoría ajena.
6. La API no arranca si la política está desactivada, y una prueba falla si se agrega una tabla con `company_id` sin protegerla.

## Decisiones de seguridad

| Riesgo | Qué se hace | Dónde |
| --- | --- | --- |
| Acceso a datos de otra empresa | Seguridad a nivel de fila, descrita arriba. Una solicitud ajena responde 404. | [`db.js`](api/src/db.js) |
| Acceso a solicitudes de colegas | Toda consulta de solicitudes incluye el filtro de visibilidad de la persona. | [`tickets.js`](api/src/modules/tickets.js) |
| Compromiso de la API | Su cuenta de SQL Server no puede cambiar tablas ni la política, trasladar filas entre empresas ni crear cuentas de plataforma. | [`migrate.js`](api/src/migrate.js) |
| Deducir quiénes son los otros clientes | Numeración propia por empresa y correos únicos solo dentro de cada una. | [`001_tablas.sql`](api/migrations/001_tablas.sql) |
| Robo de sesión | Token opaco en cookie `HttpOnly`, `Secure` y `SameSite=Strict`. En la base queda solo su SHA-256. Suspender una empresa o quitar un acceso lo corta al instante. | [`sessions.js`](api/src/lib/sessions.js) |
| Fuerza bruta y enumeración de cuentas | Argon2id, cupo de intentos por cuenta y dirección, que se descuenta antes de verificar, y la misma respuesta si falla la empresa, el correo o la contraseña. | [`login-guard.js`](api/src/lib/login-guard.js) |
| CSRF y XSS | Comprobación de `Origin` en cada escritura y una CSP sin scripts en línea. | [`security.js`](api/src/middleware/security.js) |
| Inyección SQL | Valores siempre como parámetros; el orden y las columnas salen de listas fijas. | [`tickets.js`](api/src/modules/tickets.js) |
| Fórmulas maliciosas en CSV | Se neutraliza todo texto que quedaría al inicio de una celda, separe la planilla por coma, punto y coma o tabulación. | [`csv.js`](api/src/lib/csv.js) |
| Cambios simultáneos | Control de versión: la segunda persona recibe un aviso y no pisa a la primera. | [`tickets.js`](api/src/modules/tickets.js) |

### Comprobar la auditoría

```bash
npm run --silent db:ledger -- digest > resumen.json   # guárdalo fuera del servidor
npm run --silent db:ledger -- verify resumen.json     # recalcula la cadena y la compara
```

### Límites conocidos

- La política protege de errores en el código de la API. Quien lograra ejecutar SQL propio con su cuenta podría declarar otra empresa: contra eso están los parámetros y los permisos mínimos.
- Las tablas de sesiones y de intentos de ingreso no llevan empresa, porque se consultan antes de saber cuál es. Quien ejecutara SQL propio con la cuenta de la API podría abrir una sesión a nombre de cualquiera, incluida la plataforma.
- Quien crea una empresa recibe la contraseña temporal de su primera cuenta y podría usarla antes que su dueño. Se notaría: tendría que cambiarla, y la persona ya no podría ingresar con la que le entregaron. Evitarlo exige enviar la activación por un canal aparte, como el correo.
- Alguien con muchas direcciones puede agotar el cupo de una cuenta por 15 minutos. En ese lapso la persona solo ingresa desde una dirección que haya usado en los últimos 30 días.
- El límite general de solicitudes por IP se cuenta en la memoria del proceso. Con varias instancias hay que llevarlo a un almacén compartido, como Redis.
- Los plazos corren en horas continuas, no en horario laboral. No incluye archivos adjuntos, avisos por correo ni segundo factor.

## Pruebas

```bash
npm test                            # API y reglas de plazos
npm run build && npm run test:e2e   # recorrido completo en Chrome
npm run lint
```

Las pruebas usan SQL Server real y la misma cuenta de permisos mínimos que la aplicación. Cada archivo crea su propia base y la borra al terminar. Usan la cuenta administradora de tu `.env`, o la que indiques con `TEST_DB_HOST`, `TEST_DB_PORT`, `TEST_DB_ADMIN_USER` y `TEST_DB_ADMIN_PASSWORD`. Con `CHROME_PATH` se puede usar otro Chromium.

## Estructura

```
api/   API en Express: módulos, middleware, migraciones, scripts y pruebas
web/   Interfaz en React con Vite
e2e/   Recorrido en el navegador
```
