import { apiClient } from "./api-client.js";

const app = document.querySelector("#app");
const identityKey = "sarembok_identity";
let identity = null;
try {
  identity = JSON.parse(localStorage.getItem(identityKey) || "null");
} catch {
  localStorage.removeItem(identityKey);
}

async function ensureIdentity() {
  const result = await apiClient.getCurrentUser();
  if (result.state === "data") {
    identity = result.data.user;
    localStorage.setItem(identityKey, JSON.stringify(identity));
    return true;
  }
  identity = null;
  localStorage.removeItem(identityKey);
  location.replace("/login.html");
  return false;
}

const route = async () => {
  if (!await ensureIdentity()) return;
  const savedRoute = sessionStorage.getItem("sarembok_route");
  if (savedRoute) sessionStorage.removeItem("sarembok_route");
  const path = (savedRoute || (location.pathname === "/enterprise.html" ? "/" : location.pathname)).replace(/\/$/, "") || "/";
  if (location.pathname === "/enterprise.html" || savedRoute) history.replaceState({}, "", path);
  if (["/login", "/login.html"].includes(path)) { location.replace("/login.html"); return; }
  if (["/create-account", "/create-account.html"].includes(path)) { location.replace("/create-account.html"); return; }
  renderShell(path);
};

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, char => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[char]));
}

function header() {
  return `<header class="enterprise-header">
    <div class="brand"><span class="brand-mark">S</span><span>Sarembok Enterprise</span></div>
    <div class="header-actions"><span>${escapeHtml(identity.tenant || "No tenant")}</span><button class="secondary" id="logout" title="Sign out"><i data-lucide="log-out"></i> Sign out</button></div>
  </header>`;
}

function topNav(path) {
  const links = [["/", "Operations"], ["/tenants", "Tenants"], ["/governance", "Governance"], ["/audit", "Audit Evidence"]];
  return `<nav class="enterprise-nav" aria-label="Primary">${links.map(([href,label]) => `<a class="${path === href ? "active" : ""}" href="${href}" data-route>${label}</a>`).join("")}</nav>`;
}

function sidebar(path) {
  const items = path === "/tenants"
    ? [["/tenants","building-2","Organizations"],["/tenants","key-round","Identity mappings"],["/tenants","shield-check","Roles"],["/tenants","gauge","Quotas"]]
    : path === "/governance"
    ? [["/governance","clipboard-check","Approvals"],["/governance","list-checks","Policies"],["/governance","users","Role maps"]]
    : path === "/audit"
    ? [["/audit","search","Event search"],["/audit","download","Exports"],["/audit","archive","Retention"]]
    : [["/","layout-dashboard","Executive overview"],["/tenants","building-2","Organizations"],["/governance","clipboard-check","Approvals"],["/audit","archive","Evidence exports"]];
  const label = path === "/tenants" ? "Tenant" : path === "/governance" ? "Governance" : path === "/audit" ? "Evidence" : "Workspace";
  return `<aside class="enterprise-sidebar"><div class="sidebar-label">${label}</div>${items.map(([,icon,label],index) => `<a class="${index === 0 ? "active" : ""}" href="${items[index][0]}" data-route title="${label}"><i data-lucide="${icon}"></i><span>${label}</span></a>`).join("")}</aside>`;
}

function loadingState() {
  return `<section class="card"><div class="card-body loading-stack"><div class="skeleton" style="width:92%"></div><div class="skeleton" style="width:76%"></div><div class="skeleton" style="width:84%"></div></div></section>`;
}
function errorState(message) {
  return `<section class="state-message error"><strong>Control plane unavailable</strong><p>${escapeHtml(message || "Unable to reach the enterprise control plane.")}</p><button class="secondary" id="retry">Retry</button></section>`;
}
function emptyState() {
  return `<section class="state-message"><i data-lucide="search-x"></i><strong>No live records available</strong><p>Records will appear here when the connected service has data.</p></section>`;
}
function badge(value) {
  const className = /healthy|active|approved|verified/i.test(value) ? "success" : /pending|needs review|medium/i.test(value) ? "warning" : /high|rejected/i.test(value) ? "danger" : "";
  return `<span class="badge ${className}">${escapeHtml(value)}</span>`;
}

function dataState(result, render) {
  if (result.state === "loading") return loadingState();
  if (result.state === "error") return errorState(result.error);
  if (result.state === "empty") return emptyState();
  return render(result.data);
}

function displayMetric(value) {
  return value == null ? "—" : escapeHtml(value);
}

async function renderOperations() {
  const mount = document.querySelector("#page-content");
  mount.innerHTML = loadingState();
  const [summaryResult, tenantResult] = await Promise.all([apiClient.getSummary(), apiClient.getTenants()]);
  if (summaryResult.state !== "data" || tenantResult.state !== "data") {
    mount.innerHTML = dataState(summaryResult.state === "data" ? tenantResult : summaryResult, () => "");
    bindRetry(mount);
    return;
  }
  const s = summaryResult.data.summary;
  mount.innerHTML = `
    <section class="hero"><span class="eyebrow">Enterprise operations</span><h1>Execution and governance overview</h1><p>Tenant health, execution volume, policy decisions, and approval workload across the last 30 days.</p></section>
    <section class="kpi-row">
      <article class="kpi"><span class="kpi-label">Active tenants</span><strong>${s.activeTenants}</strong><span class="badge success">+3 this month</span></article>
      <article class="kpi"><span class="kpi-label">Executions</span><strong>${escapeHtml(s.executions)}</strong><span class="badge">Not reported by API</span></article>
      <article class="kpi"><span class="kpi-label">Policy blocks</span><strong>${displayMetric(s.policyBlocks)}</strong><span class="badge">Not reported by API</span></article>
      <article class="kpi"><span class="kpi-label">Pending approvals</span><strong>${s.pendingApprovals}</strong></article>
    </section>
    ${dataState(tenantResult, data => data.tenants.length
      ? `<section class="card"><div class="card-header"><h2>Tenant health</h2><a class="secondary" role="button" href="/tenants" data-route>View all tenants</a></div><div class="card-body"><table><thead><tr><th>Tenant</th><th>Executions (30d)</th><th>Policy Blocks</th><th>Pending Approvals</th><th>Status</th></tr></thead><tbody>${data.tenants.map(t => `<tr><td>${escapeHtml(t.name)}</td><td>${displayMetric(t.executions)}</td><td>${displayMetric(t.policyBlocks)}</td><td>${displayMetric(t.approvals)}</td><td>${badge(t.status)}</td></tr>`).join("")}</tbody></table></div></section>`
      : emptyState())}
  `;
  bindRetry(mount);
}

async function renderTenants() {
  const mount = document.querySelector("#page-content");
  mount.innerHTML = `<div class="page-heading"><h1>Tenant Administration</h1></div>${loadingState()}`;
  const result = await apiClient.getOrganizations();
  mount.innerHTML = `<div class="page-heading"><h1>Tenant Administration</h1></div>` +
    dataState(result, data => data.organizations.length
      ? `<section class="card"><div class="card-header"><h2>Organizations</h2></div><div class="card-body"><table><thead><tr><th>Organization</th><th>Region</th><th>Members</th><th>SSO</th><th>Status</th></tr></thead><tbody>${data.organizations.map(t => `<tr><td>${escapeHtml(t.organization)}</td><td>${escapeHtml(t.region)}</td><td>${t.members}</td><td>${escapeHtml(t.sso)}</td><td>${badge(t.status)}</td></tr>`).join("")}</tbody></table></div></section>`
      : emptyState());
  bindRetry(mount);
}

async function renderGovernance() {
  const mount = document.querySelector("#page-content");
  mount.innerHTML = `<div class="page-heading"><h1>Governance</h1></div>${loadingState()}`;
  const [approvalsResult, policiesResult] = await Promise.all([
    apiClient.getApprovals(),
    apiClient.getPolicies()
  ]);
  const approvalSection = dataState(approvalsResult, data => data.approvals.length
    ? `<section class="card"><div class="card-header"><h2>Approval requests</h2></div><div class="card-body"><table><thead><tr><th>Policy</th><th>Request</th><th>Requester</th><th>Impact</th><th>State</th><th>Decision</th></tr></thead><tbody>${data.approvals.map(a => `<tr><td>${escapeHtml(a.policy)}</td><td>${escapeHtml(a.request)}</td><td>${escapeHtml(a.requester)}</td><td>${badge(a.impact)}</td><td>${badge(a.state)}</td><td>${a.state === "pending" ? `<button class="ghost" data-decision="${escapeHtml(a.id)}">Review</button>` : "—"}</td></tr>`).join("")}</tbody></table></div></section>`
    : emptyState());
  const policySection = dataState(policiesResult, data => data.policies.length
    ? `<section class="card"><div class="card-header"><h2>Policy catalog</h2></div><div class="card-body"><table><thead><tr><th>Policy</th><th>Status</th></tr></thead><tbody>${data.policies.map(policy => `<tr><td>${escapeHtml(policy.name)}</td><td>${badge(policy.status)}</td></tr>`).join("")}</tbody></table></div></section>`
    : `<section class="card"><div class="card-header"><h2>Policy catalog</h2></div>${emptyState()}</section>`);
  mount.innerHTML = `<div class="page-heading"><h1>Governance</h1></div>${approvalSection}${policySection}`;
  mount.querySelectorAll("[data-decision]").forEach(button => button.addEventListener("click", async () => {
    const rationale = window.prompt("Enter the decision rationale:");
    if (!rationale) return;
    const decision = window.confirm("Approve this request? Choose Cancel to reject it.") ? "approve" : "reject";
    const outcome = await apiClient.decideApproval(button.dataset.decision, decision, rationale);
    if (outcome.state === "error") window.alert(outcome.error);
    else renderGovernance();
  }));
  bindRetry(mount);
}

async function renderAudit() {
  const mount = document.querySelector("#page-content");
  mount.innerHTML = `<div class="page-heading"><h1>Audit Evidence</h1></div>${loadingState()}`;
  const result = await apiClient.getAuditEvents();
  mount.innerHTML = `<div class="page-heading"><h1>Audit Evidence</h1></div>` +
    dataState(result, data => data.auditEvents.length
      ? `<section class="card"><div class="card-header"><h2>Audit events</h2><button id="create-export"><i data-lucide="download"></i> Export visible events</button></div><div class="card-body"><table><thead><tr><th>Event</th><th>Tenant</th><th>Actor</th><th>Timestamp</th><th>Record status</th></tr></thead><tbody>${data.auditEvents.map(e => `<tr><td>${escapeHtml(e.event)}</td><td>${escapeHtml(e.tenant)}</td><td>${escapeHtml(e.actor)}</td><td>${escapeHtml(e.timestamp)}</td><td>${badge(e.integrity)}</td></tr>`).join("")}</tbody></table></div></section>`
      : emptyState());
  const createExport = mount.querySelector("#create-export");
  if (createExport && result.state === "data") {
    createExport.addEventListener("click", async () => {
      const created = await apiClient.createExport(result.data.auditEvents.map(event => event.id), "json");
      if (created.state === "error") window.alert(created.error);
      else window.alert(`Evidence export created: ${created.data.exportId}`);
    });
  }
  bindRetry(mount);
}

function bindRetry(root) {
  root.querySelectorAll("#retry").forEach(button => button.addEventListener("click", () => route()));
}

function renderShell(path) {
  app.innerHTML = `<div class="enterprise-root">${header()}${topNav(path)}<div class="enterprise-shell">${sidebar(path)}<main class="enterprise-main" id="page-content"></main></div></div>`;
  document.querySelector("#logout").addEventListener("click", async () => {
    await apiClient.logout();
    localStorage.removeItem(identityKey);
    location.assign("/login.html");
  });
  document.querySelectorAll("[data-route]").forEach(link => link.addEventListener("click", event => {
    event.preventDefault();
    history.pushState({}, "", link.getAttribute("href"));
    route();
  }));
  if (path === "/tenants") renderTenants();
  else if (path === "/governance") renderGovernance();
  else if (path === "/audit") renderAudit();
  else renderOperations();
  if (window.lucide) window.lucide.createIcons();
}

window.addEventListener("popstate", route);
route();
