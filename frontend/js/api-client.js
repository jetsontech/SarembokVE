import "./api-types.js";

const TOKEN_KEY = "sarembok_tokens";
const API_ROOT = "/api";

class ApiRequestError extends Error {
  constructor(message, status) {
    super(message);
    this.name = "ApiRequestError";
    this.status = status;
  }
}

function readTokens() {
  try {
    return JSON.parse(localStorage.getItem(TOKEN_KEY) || "null");
  } catch {
    return null;
  }
}

function storeTokens(tokens) {
  localStorage.setItem(TOKEN_KEY, JSON.stringify({
    accessToken: tokens.accessToken,
    refreshToken: tokens.refreshToken
  }));
}

function clearTokens() {
  localStorage.removeItem(TOKEN_KEY);
}

async function request(path, options = {}, canRefresh = true) {
  const headers = new Headers(options.headers || {});
  if (options.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  const tokens = readTokens();
  if (tokens?.accessToken && !path.endsWith("/auth/login") && !path.endsWith("/auth/register")) {
    headers.set("Authorization", `Bearer ${tokens.accessToken}`);
  }

  const response = await fetch(`${API_ROOT}${path}`, { ...options, headers });
  if (response.status === 401 && canRefresh && tokens?.refreshToken &&
      !path.endsWith("/auth/refresh")) {
    const refreshed = await fetch(`${API_ROOT}/v1/auth/refresh`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refreshToken: tokens.refreshToken })
    });
    if (refreshed.ok) {
      storeTokens(await refreshed.json());
      return request(path, options, false);
    }
    clearTokens();
  }

  const raw = await response.text();
  let value = null;
  if (raw) {
    try {
      value = JSON.parse(raw);
    } catch {
      value = raw;
    }
  }
  if (!response.ok) {
    throw new ApiRequestError(value?.error?.message || `Request failed (${response.status})`, response.status);
  }
  return value;
}

async function result(operation) {
  try {
    return { state: "data", data: await operation(), error: null };
  } catch (error) {
    return {
      state: "error",
      data: null,
      error: error instanceof Error ? error.message : "The control plane request failed."
    };
  }
}

function tenantSummary(tenant) {
  return {
    id: tenant.id,
    name: tenant.name,
    executions: null,
    policyBlocks: null,
    approvals: null,
    status: "Active"
  };
}

function identityFrom(user, tenant) {
  return {
    id: user.id,
    name: user.name || user.email,
    email: user.email,
    tenant: tenant?.name || "No tenant",
    role: tenant?.role || "viewer"
  };
}

async function currentTenants() {
  const response = await request("/v1/tenants");
  return response.tenants;
}

async function establishIdentity(tokens, user, createdTenant = null) {
  storeTokens(tokens);
  const tenants = createdTenant ? [createdTenant] : await currentTenants();
  return identityFrom(user, tenants[0]);
}

/** @type {import("./api-types.js").ApiClient} */
export const apiClient = {
  async login(email, password) {
    return result(async () => {
      const tokens = await request("/v1/auth/login", {
        method: "POST",
        body: JSON.stringify({ email, password })
      });
      return { user: await establishIdentity(tokens, tokens.user) };
    });
  },

  async createAccount(name, email, password) {
    return result(async () => {
      const tokens = await request("/v1/auth/register", {
        method: "POST",
        body: JSON.stringify({ email, password, tenantName: name })
      });
      return { user: await establishIdentity(tokens, tokens.user, {
        ...tokens.tenant,
        role: "admin"
      }) };
    });
  },

  async getCurrentUser() {
    return result(async () => {
      if (!readTokens()?.accessToken) {
        throw new ApiRequestError("Sign in to continue.", 401);
      }
      const response = await request("/v1/auth/me");
      const tenants = await currentTenants();
      return { user: identityFrom(response.user, tenants[0]) };
    });
  },

  async logout() {
    return result(async () => {
      const tokens = readTokens();
      try {
        if (tokens?.accessToken) {
          await request("/v1/auth/logout", { method: "POST" });
        }
      } finally {
        clearTokens();
      }
      return { status: "logged_out" };
    });
  },

  async getSummary() {
    return result(async () => {
      const tenants = await currentTenants();
      return {
        summary: {
          activeTenants: tenants.length,
          executions: "Not reported",
          policyBlocks: "—",
          pendingApprovals: "—",
          highImpact: "—"
        }
      };
    });
  },

  async getTenants() {
    return result(async () => ({ tenants: (await currentTenants()).map(tenantSummary) }));
  },

  async getOrganizations() {
    return result(async () => {
      const tenants = await currentTenants();
      const details = await Promise.all(tenants.map(tenant =>
        request(`/v1/tenants/${encodeURIComponent(tenant.id)}`)
      ));
      return {
        organizations: tenants.map((tenant, index) => ({
          id: tenant.id,
          organization: tenant.name,
          region: "Not configured",
          members: details[index].tenant.memberCount,
          sso: "Not configured",
          status: "Active"
        }))
      };
    });
  },

  async getPolicies() {
    return result(() => request("/v1/policies"));
  },

  async getApprovals() {
    return result(async () => {
      const response = await request("/v1/approvals");
      return {
        approvals: response.approvals.map(approval => ({
          id: approval.id,
          policy: approval.policy,
          request: approval.id,
          requester: approval.requesterId,
          impact: approval.impact,
          state: approval.state
        }))
      };
    });
  },

  async getAuditEvents() {
    return result(async () => {
      const [response, tenants] = await Promise.all([
        request("/v1/audit/events"),
        currentTenants()
      ]);
      const tenantNames = new Map(tenants.map(tenant => [tenant.id, tenant.name]));
      return {
        auditEvents: response.events.map(event => ({
          id: event.id,
          event: event.action,
          tenant: tenantNames.get(event.tenantId) || event.tenantId,
          actor: event.actorId,
          timestamp: new Date(event.occurredAt).toLocaleString(),
          integrity: "Recorded"
        }))
      };
    });
  },

  async getTenant(tenantId) {
    return result(() => request(`/v1/tenants/${encodeURIComponent(tenantId)}`));
  },

  async assignRole(tenantId, principalId, role) {
    return result(() => request(`/v1/tenants/${encodeURIComponent(tenantId)}/roles`, {
      method: "POST",
      body: JSON.stringify({ principalId, role })
    }));
  },

  async decideApproval(id, decision, rationale) {
    return result(() => request(`/v1/approvals/${encodeURIComponent(id)}/decision`, {
      method: "POST",
      body: JSON.stringify({
        decision: decision === "approve" ? "approved" : "rejected",
        rationale
      })
    }));
  },

  async createExport(eventIds, format) {
    return result(() => request("/v1/audit/exports", {
      method: "POST",
      body: JSON.stringify({ eventIds, format })
    }));
  },

  async getExport(exportId) {
    return result(() => request(`/v1/audit/exports/${encodeURIComponent(exportId)}`));
  },

  async downloadExport(exportId) {
    return result(() => request(`/v1/audit/exports/${encodeURIComponent(exportId)}/download`));
  }
};
