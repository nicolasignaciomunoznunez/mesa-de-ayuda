-- Toda tabla con datos de una empresa lleva company_id, y sus claves foráneas lo incluyen:
-- ni siquiera por error una solicitud puede apuntar a una persona o categoría de otra empresa.

CREATE TABLE companies (
  id INT IDENTITY PRIMARY KEY,
  slug VARCHAR(40) NOT NULL CONSTRAINT uq_companies_slug UNIQUE,
  name NVARCHAR(120) NOT NULL,
  active BIT NOT NULL DEFAULT 1,
  next_ticket_number INT NOT NULL DEFAULT 1,
  created_at DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME(),
  -- Reservado para el ingreso de quienes operan la plataforma.
  CONSTRAINT ck_companies_slug CHECK (slug <> 'plataforma')
);

CREATE TABLE users (
  id INT IDENTITY PRIMARY KEY,
  company_id INT NULL REFERENCES companies (id),
  email VARCHAR(254) NOT NULL,
  name NVARCHAR(120) NOT NULL,
  role VARCHAR(20) NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  must_change_password BIT NOT NULL DEFAULT 1,
  active BIT NOT NULL DEFAULT 1,
  failed_logins TINYINT NOT NULL DEFAULT 0,
  locked_until DATETIME2(3) NULL,
  created_at DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME(),
  -- El correo es único dentro de cada empresa. Si lo fuera en todo el sistema, el error al crear
  -- una cuenta revelaría quién es cliente de otra empresa.
  CONSTRAINT uq_users_email UNIQUE (company_id, email),
  CONSTRAINT uq_users_company UNIQUE (company_id, id),
  CONSTRAINT ck_users_role CHECK (
    (role = 'platform' AND company_id IS NULL)
    OR (role IN ('admin', 'agent', 'requester') AND company_id IS NOT NULL)
  )
);

CREATE TABLE sessions (
  token_hash BINARY(32) NOT NULL PRIMARY KEY,
  user_id INT NOT NULL REFERENCES users (id),
  created_at DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME(),
  last_seen_at DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME(),
  expires_at DATETIME2(3) NOT NULL,
  INDEX ix_sessions_user (user_id),
  INDEX ix_sessions_expires (expires_at)
);

CREATE TABLE categories (
  id INT IDENTITY PRIMARY KEY,
  company_id INT NOT NULL REFERENCES companies (id),
  name NVARCHAR(80) NOT NULL,
  active BIT NOT NULL DEFAULT 1,
  CONSTRAINT uq_categories_name UNIQUE (company_id, name),
  CONSTRAINT uq_categories_company UNIQUE (company_id, id)
);

CREATE TABLE sla_policies (
  company_id INT NOT NULL REFERENCES companies (id),
  priority VARCHAR(10) NOT NULL CHECK (priority IN ('urgent', 'high', 'normal', 'low')),
  response_minutes INT NOT NULL CHECK (response_minutes > 0),
  resolve_minutes INT NOT NULL,
  PRIMARY KEY (company_id, priority),
  CONSTRAINT ck_sla_order CHECK (resolve_minutes >= response_minutes)
);

CREATE TABLE tickets (
  id INT IDENTITY PRIMARY KEY,
  company_id INT NOT NULL REFERENCES companies (id),
  -- Correlativo propio de cada empresa: un id global revelaría el volumen de las demás.
  number INT NOT NULL,
  subject NVARCHAR(200) NOT NULL,
  description NVARCHAR(MAX) NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'in_progress', 'waiting', 'resolved', 'closed')),
  priority VARCHAR(10) NOT NULL CHECK (priority IN ('urgent', 'high', 'normal', 'low')),
  category_id INT NULL,
  requester_id INT NOT NULL,
  assignee_id INT NULL,
  created_at DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME(),
  updated_at DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME(),
  response_due_at DATETIME2(3) NOT NULL,
  first_response_at DATETIME2(3) NULL,
  resolve_due_at DATETIME2(3) NOT NULL,
  -- Desde cuándo está detenido el reloj de solución (en espera, resuelta o cerrada).
  stopped_at DATETIME2(3) NULL,
  paused_ms BIGINT NOT NULL DEFAULT 0,
  resolved_at DATETIME2(3) NULL,
  -- Aumenta con cada cambio de campos: permite avisar si dos personas editan a la vez.
  revision INT NOT NULL DEFAULT 1,
  CONSTRAINT uq_tickets_number UNIQUE (company_id, number),
  CONSTRAINT uq_tickets_company UNIQUE (company_id, id),
  CONSTRAINT fk_tickets_category FOREIGN KEY (company_id, category_id) REFERENCES categories (company_id, id),
  CONSTRAINT fk_tickets_requester FOREIGN KEY (company_id, requester_id) REFERENCES users (company_id, id),
  CONSTRAINT fk_tickets_assignee FOREIGN KEY (company_id, assignee_id) REFERENCES users (company_id, id),
  CONSTRAINT ck_tickets_clock CHECK (
    (status IN ('open', 'in_progress') AND stopped_at IS NULL)
    OR (status IN ('waiting', 'resolved', 'closed') AND stopped_at IS NOT NULL)
  ),
  INDEX ix_tickets_status (company_id, status, resolve_due_at),
  INDEX ix_tickets_requester (company_id, requester_id, created_at),
  INDEX ix_tickets_assignee (company_id, assignee_id, status),
  INDEX ix_tickets_created (company_id, created_at)
);

CREATE TABLE ticket_messages (
  id INT IDENTITY PRIMARY KEY,
  company_id INT NOT NULL,
  ticket_id INT NOT NULL,
  author_id INT NOT NULL,
  -- reply: la ven todos; note: solo el equipo; event: cambio registrado por el sistema.
  kind VARCHAR(10) NOT NULL CHECK (kind IN ('reply', 'note', 'event')),
  body NVARCHAR(MAX) NULL,
  data NVARCHAR(1000) NULL CHECK (ISJSON(data) = 1),
  created_at DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME(),
  CONSTRAINT fk_messages_ticket FOREIGN KEY (company_id, ticket_id) REFERENCES tickets (company_id, id),
  CONSTRAINT fk_messages_author FOREIGN KEY (company_id, author_id) REFERENCES users (company_id, id),
  INDEX ix_messages_ticket (company_id, ticket_id, id)
);

-- Libro mayor de SQL Server 2022: el motor encadena cada fila con SHA-256 y rechaza UPDATE y DELETE
-- de cualquier cuenta, incluida la administradora.
CREATE TABLE audit_log (
  id INT IDENTITY PRIMARY KEY,
  company_id INT NULL,
  actor_id INT NULL,
  action VARCHAR(50) NOT NULL,
  entity VARCHAR(30) NOT NULL,
  entity_id INT NULL,
  details NVARCHAR(2000) NOT NULL,
  ip VARCHAR(45) NULL,
  created_at DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME(),
  INDEX ix_audit_company (company_id, id)
) WITH (LEDGER = ON (APPEND_ONLY = ON));
