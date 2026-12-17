CREATE TABLE enterprise_users (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE enterprise_tenants (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE enterprise_roles (
    id TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL REFERENCES enterprise_tenants(id) ON DELETE CASCADE,
    principal_id TEXT NOT NULL REFERENCES enterprise_users(id) ON DELETE CASCADE,
    role TEXT NOT NULL CHECK (role IN ('admin', 'operator', 'auditor', 'viewer')),
    created_at TIMESTAMPTZ NOT NULL,
    UNIQUE (tenant_id, principal_id)
);

CREATE TABLE enterprise_sessions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES enterprise_users(id) ON DELETE CASCADE,
    expires_at TIMESTAMPTZ NOT NULL,
    revoked BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE TABLE enterprise_policies (
    id TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL REFERENCES enterprise_tenants(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    status TEXT NOT NULL,
    config TEXT NOT NULL DEFAULT '{}',
    CHECK (config::jsonb IS NOT NULL)
);

CREATE TABLE enterprise_approvals (
    id TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL REFERENCES enterprise_tenants(id) ON DELETE RESTRICT,
    policy_name TEXT NOT NULL,
    requester_id TEXT NOT NULL REFERENCES enterprise_users(id) ON DELETE RESTRICT,
    impact TEXT NOT NULL CHECK (impact IN ('low', 'medium', 'high')),
    state TEXT NOT NULL CHECK (state IN ('pending', 'approved', 'rejected')),
    rationale TEXT,
    decided_by TEXT REFERENCES enterprise_users(id) ON DELETE RESTRICT,
    created_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE enterprise_audit_events (
    id TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL REFERENCES enterprise_tenants(id) ON DELETE RESTRICT,
    actor_id TEXT NOT NULL REFERENCES enterprise_users(id) ON DELETE RESTRICT,
    action TEXT NOT NULL,
    occurred_at TIMESTAMPTZ NOT NULL,
    details TEXT NOT NULL DEFAULT '{}',
    CHECK (details::jsonb IS NOT NULL)
);

CREATE TABLE enterprise_audit_exports (
    id TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL REFERENCES enterprise_tenants(id) ON DELETE RESTRICT,
    created_by TEXT NOT NULL REFERENCES enterprise_users(id) ON DELETE RESTRICT,
    status TEXT NOT NULL CHECK (status IN ('pending', 'completed', 'failed')),
    blob_name TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL,
    event_ids TEXT NOT NULL,
    CHECK (event_ids::jsonb IS NOT NULL)
);

CREATE INDEX enterprise_roles_principal_idx ON enterprise_roles (principal_id);
CREATE INDEX enterprise_sessions_user_expiry_idx ON enterprise_sessions (user_id, expires_at);
CREATE INDEX enterprise_policies_tenant_idx ON enterprise_policies (tenant_id);
CREATE INDEX enterprise_approvals_tenant_state_created_idx
    ON enterprise_approvals (tenant_id, state, created_at DESC);
CREATE INDEX enterprise_audit_events_tenant_occurred_idx
    ON enterprise_audit_events (tenant_id, occurred_at DESC, id DESC);
CREATE INDEX enterprise_audit_exports_tenant_created_idx
    ON enterprise_audit_exports (tenant_id, created_at DESC);
