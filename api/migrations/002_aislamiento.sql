-- Aislamiento por empresa en el motor (Row-Level Security).
--
-- La API declara en cada sentencia para quién consulta mediante SESSION_CONTEXT. Estas funciones
-- deciden qué filas existen para esa consulta. Sin contexto no hay filas: si alguien olvida
-- declararlo, la consulta sale vacía en vez de mostrar los datos de todos.

CREATE SCHEMA security;
GO

CREATE FUNCTION security.is_company(@company_id INT)
RETURNS TABLE WITH SCHEMABINDING AS
RETURN SELECT 1 AS allowed
  WHERE @company_id = CAST(SESSION_CONTEXT(N'company_id') AS INT);
GO

-- Cuentas: además las lee el ingreso, que todavía no sabe de qué empresa es la persona.
CREATE FUNCTION security.can_use_account(@company_id INT)
RETURNS TABLE WITH SCHEMABINDING AS
RETURN SELECT 1 AS allowed
  WHERE @company_id = CAST(SESSION_CONTEXT(N'company_id') AS INT)
     OR CAST(SESSION_CONTEXT(N'scope') AS VARCHAR(10)) = 'identity';
GO

-- Las cuentas de plataforma no pertenecen a ninguna empresa y solo las crea quien administra la
-- base: la cuenta de la API no puede, aunque la aplicación tenga un error.
CREATE FUNCTION security.can_create_account(@company_id INT)
RETURNS TABLE WITH SCHEMABINDING AS
RETURN SELECT 1 AS allowed
  WHERE @company_id = CAST(SESSION_CONTEXT(N'company_id') AS INT)
     OR (@company_id IS NULL AND IS_ROLEMEMBER('db_owner') = 1);
GO

-- Empresas: cada una se ve a sí misma. La plataforma ve la lista, pero no lo que hay dentro.
CREATE FUNCTION security.can_see_company(@company_id INT)
RETURNS TABLE WITH SCHEMABINDING AS
RETURN SELECT 1 AS allowed
  WHERE @company_id = CAST(SESSION_CONTEXT(N'company_id') AS INT)
     OR CAST(SESSION_CONTEXT(N'scope') AS VARCHAR(10)) IN ('identity', 'platform');
GO

CREATE FUNCTION security.can_manage_company(@company_id INT)
RETURNS TABLE WITH SCHEMABINDING AS
RETURN SELECT 1 AS allowed
  WHERE @company_id = CAST(SESSION_CONTEXT(N'company_id') AS INT)
     OR CAST(SESSION_CONTEXT(N'scope') AS VARCHAR(10)) = 'platform';
GO

-- Auditoría: los movimientos sin empresa pertenecen a la plataforma.
CREATE FUNCTION security.can_audit(@company_id INT)
RETURNS TABLE WITH SCHEMABINDING AS
RETURN SELECT 1 AS allowed
  WHERE @company_id = CAST(SESSION_CONTEXT(N'company_id') AS INT)
     OR (@company_id IS NULL AND CAST(SESSION_CONTEXT(N'scope') AS VARCHAR(10)) IN ('identity', 'platform'));
GO

-- FILTER oculta las filas ajenas al leer, modificar y borrar. BLOCK impide crear filas para otra
-- empresa o trasladarlas a ella.
CREATE SECURITY POLICY security.company_isolation
  ADD FILTER PREDICATE security.can_see_company(id) ON dbo.companies,
  ADD BLOCK PREDICATE security.can_manage_company(id) ON dbo.companies AFTER UPDATE,
  ADD FILTER PREDICATE security.can_use_account(company_id) ON dbo.users,
  ADD BLOCK PREDICATE security.can_create_account(company_id) ON dbo.users AFTER INSERT,
  ADD BLOCK PREDICATE security.can_use_account(company_id) ON dbo.users AFTER UPDATE,
  ADD FILTER PREDICATE security.is_company(company_id) ON dbo.categories,
  ADD BLOCK PREDICATE security.is_company(company_id) ON dbo.categories AFTER INSERT,
  ADD BLOCK PREDICATE security.is_company(company_id) ON dbo.categories AFTER UPDATE,
  ADD FILTER PREDICATE security.is_company(company_id) ON dbo.sla_policies,
  ADD BLOCK PREDICATE security.is_company(company_id) ON dbo.sla_policies AFTER INSERT,
  ADD BLOCK PREDICATE security.is_company(company_id) ON dbo.sla_policies AFTER UPDATE,
  ADD FILTER PREDICATE security.is_company(company_id) ON dbo.tickets,
  ADD BLOCK PREDICATE security.is_company(company_id) ON dbo.tickets AFTER INSERT,
  ADD BLOCK PREDICATE security.is_company(company_id) ON dbo.tickets AFTER UPDATE,
  ADD FILTER PREDICATE security.is_company(company_id) ON dbo.ticket_messages,
  ADD BLOCK PREDICATE security.is_company(company_id) ON dbo.ticket_messages AFTER INSERT,
  ADD FILTER PREDICATE security.can_audit(company_id) ON dbo.audit_log,
  ADD BLOCK PREDICATE security.can_audit(company_id) ON dbo.audit_log AFTER INSERT
  WITH (STATE = ON);
