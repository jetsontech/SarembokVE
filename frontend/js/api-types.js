/**
 * Plain-JavaScript API contracts shared by the static enterprise frontend.
 * @typedef {{id:string, name:string, executions:number|null, policyBlocks:number|null, approvals:number|null, status:string}} TenantSummary
 * @typedef {{id:string, organization:string, region:string, members:number, sso:string, status:string}} TenantOrganization
 * @typedef {{id:string, policy:string, request:string, requester:string, impact:string, state:string}} Approval
 * @typedef {{id:string, event:string, tenant:string, actor:string, timestamp:string, integrity:string}} AuditEvent
 * @typedef {{activeTenants:number, executions:string, policyBlocks:number|string, pendingApprovals:number|string, highImpact:number|string}} OperationsSummary
 * @typedef {{exportId:string, status:string, format?:string}} ExportResult
 * @typedef {{state:"data"|"error", data:Record<string, unknown>|null, error:string|null}} ApiResult
 * @typedef {{getSummary():Promise<ApiResult>, getTenants():Promise<ApiResult>, getOrganizations():Promise<ApiResult>, getPolicies():Promise<ApiResult>, getApprovals():Promise<ApiResult>, getAuditEvents():Promise<ApiResult>, getTenant(tenantId:string):Promise<ApiResult>, assignRole(tenantId:string, principalId:string, role:string):Promise<ApiResult>, decideApproval(id:string, decision:string, rationale:string):Promise<ApiResult>, createExport(eventIds:string[], format:string):Promise<ApiResult>, getExport(exportId:string):Promise<ApiResult>, downloadExport(exportId:string):Promise<ApiResult>, login(email:string,password:string):Promise<ApiResult>, createAccount(name:string,email:string,password:string):Promise<ApiResult>, getCurrentUser():Promise<ApiResult>, logout():Promise<ApiResult>}} ApiClient
 */
export {};
