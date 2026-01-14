/**
 * Google-Level Role-Based Access Control (RBAC) Middleware
 * 
 * Features:
 * - Role hierarchy
 * - Permission-based access control
 * - Resource-level permissions
 * - Dynamic policy evaluation
 * - Audit logging
 * - API key scopes
 */

import { Request, Response, NextFunction } from 'express';
import { logger } from '../../utils/logger';
import { metricsRegistry } from '../../monitoring/metrics';

// ============================================================================
// Types & Interfaces
// ============================================================================

export enum Role {
  SUPER_ADMIN = 'SUPER_ADMIN',
  ADMIN = 'ADMIN',
  MANAGER = 'MANAGER',
  ANALYST = 'ANALYST',
  OPERATOR = 'OPERATOR',
  VIEWER = 'VIEWER',
  API_SERVICE = 'API_SERVICE'
}

export enum Permission {
  // Campaign permissions
  CAMPAIGN_CREATE = 'campaign:create',
  CAMPAIGN_READ = 'campaign:read',
  CAMPAIGN_UPDATE = 'campaign:update',
  CAMPAIGN_DELETE = 'campaign:delete',
  CAMPAIGN_PUBLISH = 'campaign:publish',
  
  // Ad permissions
  AD_CREATE = 'ad:create',
  AD_READ = 'ad:read',
  AD_UPDATE = 'ad:update',
  AD_DELETE = 'ad:delete',
  AD_APPROVE = 'ad:approve',
  
  // Analytics permissions
  ANALYTICS_READ = 'analytics:read',
  ANALYTICS_EXPORT = 'analytics:export',
  ANALYTICS_ADVANCED = 'analytics:advanced',
  
  // Experiment permissions
  EXPERIMENT_CREATE = 'experiment:create',
  EXPERIMENT_READ = 'experiment:read',
  EXPERIMENT_UPDATE = 'experiment:update',
  EXPERIMENT_DELETE = 'experiment:delete',
  EXPERIMENT_LAUNCH = 'experiment:launch',
  
  // Feature flag permissions
  FEATURE_FLAG_READ = 'feature_flag:read',
  FEATURE_FLAG_UPDATE = 'feature_flag:update',
  FEATURE_FLAG_KILL = 'feature_flag:kill',
  
  // User management permissions
  USER_CREATE = 'user:create',
  USER_READ = 'user:read',
  USER_UPDATE = 'user:update',
  USER_DELETE = 'user:delete',
  USER_INVITE = 'user:invite',
  
  // Billing permissions
  BILLING_READ = 'billing:read',
  BILLING_UPDATE = 'billing:update',
  
  // System permissions
  SYSTEM_CONFIG = 'system:config',
  SYSTEM_MONITOR = 'system:monitor',
  SYSTEM_AUDIT = 'system:audit',
  
  // API permissions
  API_READ = 'api:read',
  API_WRITE = 'api:write',
  API_ADMIN = 'api:admin'
}

export interface User {
  id: string;
  email: string;
  roles: Role[];
  permissions: Permission[];
  organizationId: string;
  teamIds: string[];
  apiKeyScopes?: Permission[];
  metadata: Record<string, unknown>;
}

export interface Resource {
  type: string;
  id: string;
  ownerId?: string;
  organizationId?: string;
  teamId?: string;
}

export interface PolicyContext {
  user: User;
  resource?: Resource;
  action: Permission;
  environment: {
    ipAddress?: string;
    userAgent?: string;
    timestamp: Date;
  };
}

export interface Policy {
  id: string;
  name: string;
  description: string;
  effect: 'ALLOW' | 'DENY';
  conditions: PolicyCondition[];
  priority: number;
}

export interface PolicyCondition {
  attribute: string;
  operator: 'EQUALS' | 'NOT_EQUALS' | 'IN' | 'NOT_IN' | 'CONTAINS' | 'MATCHES';
  value: string | string[];
}

export interface AuditEntry {
  timestamp: Date;
  userId: string;
  action: Permission;
  resource?: Resource;
  result: 'ALLOWED' | 'DENIED';
  reason: string;
  ipAddress?: string;
}

// ============================================================================
// Role Hierarchy & Permission Mapping
// ============================================================================

const ROLE_HIERARCHY: Record<Role, Role[]> = {
  [Role.SUPER_ADMIN]: [Role.ADMIN, Role.MANAGER, Role.ANALYST, Role.OPERATOR, Role.VIEWER],
  [Role.ADMIN]: [Role.MANAGER, Role.ANALYST, Role.OPERATOR, Role.VIEWER],
  [Role.MANAGER]: [Role.ANALYST, Role.OPERATOR, Role.VIEWER],
  [Role.ANALYST]: [Role.VIEWER],
  [Role.OPERATOR]: [Role.VIEWER],
  [Role.VIEWER]: [],
  [Role.API_SERVICE]: []
};

const ROLE_PERMISSIONS: Record<Role, Permission[]> = {
  [Role.SUPER_ADMIN]: Object.values(Permission),
  
  [Role.ADMIN]: [
    Permission.CAMPAIGN_CREATE, Permission.CAMPAIGN_READ, Permission.CAMPAIGN_UPDATE, 
    Permission.CAMPAIGN_DELETE, Permission.CAMPAIGN_PUBLISH,
    Permission.AD_CREATE, Permission.AD_READ, Permission.AD_UPDATE, 
    Permission.AD_DELETE, Permission.AD_APPROVE,
    Permission.ANALYTICS_READ, Permission.ANALYTICS_EXPORT, Permission.ANALYTICS_ADVANCED,
    Permission.EXPERIMENT_CREATE, Permission.EXPERIMENT_READ, Permission.EXPERIMENT_UPDATE,
    Permission.EXPERIMENT_DELETE, Permission.EXPERIMENT_LAUNCH,
    Permission.FEATURE_FLAG_READ, Permission.FEATURE_FLAG_UPDATE, Permission.FEATURE_FLAG_KILL,
    Permission.USER_CREATE, Permission.USER_READ, Permission.USER_UPDATE, Permission.USER_INVITE,
    Permission.BILLING_READ, Permission.BILLING_UPDATE,
    Permission.SYSTEM_MONITOR, Permission.SYSTEM_AUDIT,
    Permission.API_READ, Permission.API_WRITE
  ],
  
  [Role.MANAGER]: [
    Permission.CAMPAIGN_CREATE, Permission.CAMPAIGN_READ, Permission.CAMPAIGN_UPDATE,
    Permission.CAMPAIGN_PUBLISH,
    Permission.AD_CREATE, Permission.AD_READ, Permission.AD_UPDATE, Permission.AD_APPROVE,
    Permission.ANALYTICS_READ, Permission.ANALYTICS_EXPORT,
    Permission.EXPERIMENT_CREATE, Permission.EXPERIMENT_READ, Permission.EXPERIMENT_UPDATE,
    Permission.EXPERIMENT_LAUNCH,
    Permission.FEATURE_FLAG_READ,
    Permission.USER_READ, Permission.USER_INVITE,
    Permission.BILLING_READ,
    Permission.API_READ, Permission.API_WRITE
  ],
  
  [Role.ANALYST]: [
    Permission.CAMPAIGN_READ,
    Permission.AD_READ,
    Permission.ANALYTICS_READ, Permission.ANALYTICS_EXPORT, Permission.ANALYTICS_ADVANCED,
    Permission.EXPERIMENT_READ,
    Permission.FEATURE_FLAG_READ,
    Permission.API_READ
  ],
  
  [Role.OPERATOR]: [
    Permission.CAMPAIGN_READ, Permission.CAMPAIGN_UPDATE,
    Permission.AD_READ, Permission.AD_UPDATE,
    Permission.ANALYTICS_READ,
    Permission.EXPERIMENT_READ,
    Permission.FEATURE_FLAG_READ, Permission.FEATURE_FLAG_UPDATE,
    Permission.SYSTEM_MONITOR,
    Permission.API_READ, Permission.API_WRITE
  ],
  
  [Role.VIEWER]: [
    Permission.CAMPAIGN_READ,
    Permission.AD_READ,
    Permission.ANALYTICS_READ,
    Permission.EXPERIMENT_READ,
    Permission.FEATURE_FLAG_READ,
    Permission.API_READ
  ],
  
  [Role.API_SERVICE]: [
    Permission.CAMPAIGN_READ,
    Permission.AD_READ,
    Permission.ANALYTICS_READ,
    Permission.API_READ, Permission.API_WRITE
  ]
};

// ============================================================================
// RBAC Service
// ============================================================================

export class RBACService {
  private policies: Policy[] = [];
  private auditLog: AuditEntry[] = [];

  // Prometheus metrics
  private authorizationChecks = metricsRegistry.counter({
    name: 'rbac_authorization_checks_total',
    help: 'Total authorization checks',
    labelNames: ['action', 'result']
  });

  private authorizationLatency = metricsRegistry.histogram({
    name: 'rbac_authorization_latency_ms',
    help: 'Authorization check latency',
    labelNames: ['action'],
    buckets: [0.1, 0.5, 1, 2, 5, 10]
  });

  constructor() {
    this.initializeDefaultPolicies();
  }

  /**
   * Check if user has permission
   */
  hasPermission(user: User, permission: Permission): boolean {
    // Check direct permissions
    if (user.permissions.includes(permission)) {
      return true;
    }

    // Check API key scopes
    if (user.apiKeyScopes && user.apiKeyScopes.includes(permission)) {
      return true;
    }

    // Check role-based permissions (with hierarchy)
    const effectiveRoles = this.getEffectiveRoles(user.roles);
    for (const role of effectiveRoles) {
      if (ROLE_PERMISSIONS[role]?.includes(permission)) {
        return true;
      }
    }

    return false;
  }

  /**
   * Check authorization with full context
   */
  async authorize(context: PolicyContext): Promise<{ allowed: boolean; reason: string }> {
    const startTime = Date.now();
    
    try {
      // Check basic permission
      if (!this.hasPermission(context.user, context.action)) {
        this.recordAudit(context, false, 'No permission');
        this.authorizationChecks.inc({ action: context.action, result: 'denied' });
        return { allowed: false, reason: 'Insufficient permissions' };
      }

      // Check resource-level access
      if (context.resource) {
        const resourceAccess = this.checkResourceAccess(context);
        if (!resourceAccess.allowed) {
          this.recordAudit(context, false, resourceAccess.reason);
          this.authorizationChecks.inc({ action: context.action, result: 'denied' });
          return resourceAccess;
        }
      }

      // Evaluate policies
      const policyResult = this.evaluatePolicies(context);
      if (!policyResult.allowed) {
        this.recordAudit(context, false, policyResult.reason);
        this.authorizationChecks.inc({ action: context.action, result: 'denied' });
        return policyResult;
      }

      this.recordAudit(context, true, 'Authorized');
      this.authorizationChecks.inc({ action: context.action, result: 'allowed' });
      return { allowed: true, reason: 'Authorized' };
    } finally {
      this.authorizationLatency.observe({ action: context.action }, Date.now() - startTime);
    }
  }

  /**
   * Get effective roles including hierarchy
   */
  getEffectiveRoles(roles: Role[]): Role[] {
    const effective = new Set<Role>();
    
    for (const role of roles) {
      effective.add(role);
      const inherited = ROLE_HIERARCHY[role] || [];
      for (const inheritedRole of inherited) {
        effective.add(inheritedRole);
      }
    }

    return Array.from(effective);
  }

  /**
   * Get all permissions for user
   */
  getAllPermissions(user: User): Permission[] {
    const permissions = new Set<Permission>(user.permissions);
    
    // Add API key scopes
    if (user.apiKeyScopes) {
      for (const scope of user.apiKeyScopes) {
        permissions.add(scope);
      }
    }

    // Add role-based permissions
    const effectiveRoles = this.getEffectiveRoles(user.roles);
    for (const role of effectiveRoles) {
      const rolePermissions = ROLE_PERMISSIONS[role] || [];
      for (const perm of rolePermissions) {
        permissions.add(perm);
      }
    }

    return Array.from(permissions);
  }

  /**
   * Check resource-level access
   */
  private checkResourceAccess(context: PolicyContext): { allowed: boolean; reason: string } {
    const { user, resource } = context;
    if (!resource) return { allowed: true, reason: 'No resource' };

    // Super admin has access to everything
    if (user.roles.includes(Role.SUPER_ADMIN)) {
      return { allowed: true, reason: 'Super admin' };
    }

    // Check organization match
    if (resource.organizationId && resource.organizationId !== user.organizationId) {
      return { allowed: false, reason: 'Organization mismatch' };
    }

    // Check team membership for team resources
    if (resource.teamId && !user.teamIds.includes(resource.teamId)) {
      // Admins can access all teams in their org
      if (!user.roles.includes(Role.ADMIN)) {
        return { allowed: false, reason: 'Not a team member' };
      }
    }

    // Check ownership for certain actions
    const ownerOnlyActions = [Permission.CAMPAIGN_DELETE, Permission.AD_DELETE, Permission.EXPERIMENT_DELETE];
    if (ownerOnlyActions.includes(context.action)) {
      if (resource.ownerId && resource.ownerId !== user.id) {
        // Managers and above can delete any resource in their scope
        if (!user.roles.some(r => [Role.MANAGER, Role.ADMIN, Role.SUPER_ADMIN].includes(r))) {
          return { allowed: false, reason: 'Not the resource owner' };
        }
      }
    }

    return { allowed: true, reason: 'Resource access granted' };
  }

  /**
   * Evaluate custom policies
   */
  private evaluatePolicies(context: PolicyContext): { allowed: boolean; reason: string } {
    // Sort policies by priority (higher = evaluated first)
    const sortedPolicies = [...this.policies].sort((a, b) => b.priority - a.priority);

    for (const policy of sortedPolicies) {
      const matches = this.evaluateConditions(policy.conditions, context);
      
      if (matches) {
        if (policy.effect === 'DENY') {
          return { allowed: false, reason: `Denied by policy: ${policy.name}` };
        }
        // ALLOW policies just continue
      }
    }

    return { allowed: true, reason: 'No blocking policy' };
  }

  /**
   * Evaluate policy conditions
   */
  private evaluateConditions(conditions: PolicyCondition[], context: PolicyContext): boolean {
    for (const condition of conditions) {
      let value: unknown;

      // Get attribute value
      switch (condition.attribute) {
        case 'user.role':
          value = context.user.roles;
          break;
        case 'user.organization':
          value = context.user.organizationId;
          break;
        case 'resource.type':
          value = context.resource?.type;
          break;
        case 'environment.ip':
          value = context.environment.ipAddress;
          break;
        case 'time.hour':
          value = context.environment.timestamp.getHours();
          break;
        default:
          value = undefined;
      }

      // Evaluate condition
      let matches = false;
      switch (condition.operator) {
        case 'EQUALS':
          matches = value === condition.value;
          break;
        case 'NOT_EQUALS':
          matches = value !== condition.value;
          break;
        case 'IN':
          matches = Array.isArray(condition.value) && 
                   (Array.isArray(value) 
                     ? value.some(v => condition.value.includes(v))
                     : condition.value.includes(value as string));
          break;
        case 'NOT_IN':
          matches = Array.isArray(condition.value) && !condition.value.includes(value as string);
          break;
        case 'CONTAINS':
          matches = typeof value === 'string' && value.includes(condition.value as string);
          break;
        case 'MATCHES':
          matches = typeof value === 'string' && new RegExp(condition.value as string).test(value);
          break;
      }

      if (!matches) return false;
    }

    return true;
  }

  /**
   * Record audit entry
   */
  private recordAudit(context: PolicyContext, allowed: boolean, reason: string): void {
    const entry: AuditEntry = {
      timestamp: new Date(),
      userId: context.user.id,
      action: context.action,
      resource: context.resource,
      result: allowed ? 'ALLOWED' : 'DENIED',
      reason,
      ipAddress: context.environment.ipAddress
    };

    this.auditLog.push(entry);

    // Keep only last 10000 entries
    if (this.auditLog.length > 10000) {
      this.auditLog = this.auditLog.slice(-10000);
    }

    // Log denied attempts
    if (!allowed) {
      logger.warn('Authorization denied', {
        userId: context.user.id,
        action: context.action,
        reason
      });
    }
  }

  /**
   * Get audit log
   */
  getAuditLog(filters?: {
    userId?: string;
    action?: Permission;
    result?: 'ALLOWED' | 'DENIED';
    startDate?: Date;
    endDate?: Date;
  }): AuditEntry[] {
    let entries = this.auditLog;

    if (filters?.userId) {
      entries = entries.filter(e => e.userId === filters.userId);
    }
    if (filters?.action) {
      entries = entries.filter(e => e.action === filters.action);
    }
    if (filters?.result) {
      entries = entries.filter(e => e.result === filters.result);
    }
    if (filters?.startDate) {
      entries = entries.filter(e => e.timestamp >= filters.startDate!);
    }
    if (filters?.endDate) {
      entries = entries.filter(e => e.timestamp <= filters.endDate!);
    }

    return entries.reverse();
  }

  /**
   * Add custom policy
   */
  addPolicy(policy: Policy): void {
    this.policies.push(policy);
    logger.info('Policy added', { policyId: policy.id, name: policy.name });
  }

  /**
   * Remove policy
   */
  removePolicy(policyId: string): boolean {
    const index = this.policies.findIndex(p => p.id === policyId);
    if (index !== -1) {
      this.policies.splice(index, 1);
      return true;
    }
    return false;
  }

  /**
   * Initialize default policies
   */
  private initializeDefaultPolicies(): void {
    // Deny access outside business hours for certain actions
    this.addPolicy({
      id: 'business-hours-restriction',
      name: 'Business Hours Restriction',
      description: 'Restrict sensitive operations to business hours',
      effect: 'DENY',
      conditions: [
        { attribute: 'time.hour', operator: 'NOT_IN', value: ['9', '10', '11', '12', '13', '14', '15', '16', '17'] }
      ],
      priority: 10
    });
  }
}

// ============================================================================
// Express Middleware
// ============================================================================

const rbacService = new RBACService();

/**
 * Require specific permission
 */
export function requirePermission(...permissions: Permission[]) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const user = (req as any).user as User;
    
    if (!user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }

    for (const permission of permissions) {
      const context: PolicyContext = {
        user,
        action: permission,
        resource: (req as any).resource,
        environment: {
          ipAddress: req.ip,
          userAgent: req.get('user-agent'),
          timestamp: new Date()
        }
      };

      const result = await rbacService.authorize(context);
      
      if (!result.allowed) {
        res.status(403).json({
          error: 'Access denied',
          message: result.reason,
          requiredPermission: permission
        });
        return;
      }
    }

    next();
  };
}

/**
 * Require specific role
 */
export function requireRole(...roles: Role[]) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const user = (req as any).user as User;
    
    if (!user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }

    const effectiveRoles = rbacService.getEffectiveRoles(user.roles);
    const hasRole = roles.some(role => effectiveRoles.includes(role));

    if (!hasRole) {
      res.status(403).json({
        error: 'Access denied',
        message: 'Insufficient role privileges',
        requiredRoles: roles
      });
      return;
    }

    next();
  };
}

// Export service instance
export { rbacService };
