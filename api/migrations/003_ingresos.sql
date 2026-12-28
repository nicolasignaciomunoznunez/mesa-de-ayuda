-- Intentos de ingreso por cuenta y dirección. Con un solo contador por cuenta, cualquiera que
-- conociera un correo podía dejar fuera a su dueño fallando cinco veces.
CREATE TABLE login_attempts (
  user_id INT NOT NULL REFERENCES users (id),
  -- Dirección de origen, o '*' para el total de la cuenta.
  address VARCHAR(50) NOT NULL,
  attempts INT NOT NULL,
  window_ends_at DATETIME2(3) NOT NULL,
  last_success_at DATETIME2(3) NULL,
  PRIMARY KEY (user_id, address),
  INDEX ix_login_attempts_window (window_ends_at)
);
GO

DECLARE @sql NVARCHAR(MAX) = (
  SELECT STRING_AGG(N'ALTER TABLE dbo.users DROP CONSTRAINT ' + QUOTENAME(d.name) + N';', N' ')
    FROM sys.default_constraints d
    JOIN sys.columns c ON c.object_id = d.parent_object_id AND c.column_id = d.parent_column_id
   WHERE d.parent_object_id = OBJECT_ID('dbo.users') AND c.name = 'failed_logins');
EXEC (@sql);
ALTER TABLE users DROP COLUMN failed_logins, locked_until;
GO

-- El ingreso ya no modifica cuentas, así que su alcance deja de permitirlo para otras empresas.
-- Queda solo el cambio de contraseña de quien opera la plataforma, que no tiene empresa.
CREATE FUNCTION security.can_update_account(@company_id INT)
RETURNS TABLE WITH SCHEMABINDING AS
RETURN SELECT 1 AS allowed
  WHERE @company_id = CAST(SESSION_CONTEXT(N'company_id') AS INT)
     OR (@company_id IS NULL
         AND SESSION_CONTEXT(N'company_id') IS NULL
         AND CAST(SESSION_CONTEXT(N'scope') AS VARCHAR(10)) = 'identity');
GO

ALTER SECURITY POLICY security.company_isolation
  ALTER BLOCK PREDICATE security.can_update_account(company_id) ON dbo.users AFTER UPDATE,
  ADD BLOCK PREDICATE security.can_update_account(company_id) ON dbo.users BEFORE UPDATE;
