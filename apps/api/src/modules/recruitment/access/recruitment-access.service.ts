import { Injectable } from '@nestjs/common';
import {
  normalizeApplicantEmail,
  normalizeApplicantPhone,
  type AuthUser,
  type PermissionKey,
} from '@school-erp/shared';
import type { Request } from 'express';
import { CLS_REQ, ClsService } from 'nestjs-cls';
import { PermissionsService } from '../../../core/permissions';
import { ALL_JOBS, intersectScopes, toJobScope, type JobScope } from '../jobs/jobs.pure';
import { RecruitmentContactRepository } from './recruitment-contact.repository';

/** The applicant contact that is the signed-in user's own (G-3): their linked employee's, normalised. */
export interface OwnContact {
  emailNorm: string | null;
  phoneNorm: string | null;
}

/**
 * Which jobs (and so which applications) the signed-in user may see or act on, per recruitment key
 * (§2, spec → New permissions). The guard only checks that a key is held; this decides the rows. The
 * user comes from the request context; outside a request (the nightly jobs, the seed) there is none
 * and every job is covered — the system itself acts.
 */
@Injectable()
export class RecruitmentAccessService {
  constructor(
    private readonly permissions: PermissionsService,
    private readonly contacts: RecruitmentContactRepository,
    private readonly cls: ClsService,
  ) {}

  /** The jobs `key` covers for the current user. */
  async scope(key: PermissionKey): Promise<JobScope> {
    const user = this.user();
    if (!user) return ALL_JOBS;
    return toJobScope(await this.permissions.scopeFor(user, key));
  }

  /** The jobs every one of `keys` covers (a write needs its own key and the view key, spec → New permissions). */
  async scopeOfAll(...keys: PermissionKey[]): Promise<JobScope> {
    let scope: JobScope = ALL_JOBS;
    for (const key of keys) scope = intersectScopes(scope, await this.scope(key));
    return scope;
  }

  /** The jobs `key` covers for a given user (a file opened by them, where the user is passed in). */
  async scopeOf(user: Pick<AuthUser, 'id'>, key: PermissionKey): Promise<JobScope> {
    return toJobScope(await this.permissions.scopeFor(user, key));
  }

  /** Whether the current user holds `key` at all (any scope); outside a request the system does. */
  async holds(key: PermissionKey): Promise<boolean> {
    const user = this.user();
    if (!user) return true;
    return (await this.permissions.scopeFor(user, key)) !== null;
  }

  /** The signed-in user's id, or null outside a request (the system acts). */
  actorId(): string | null {
    return this.user()?.id ?? null;
  }

  /**
   * The current user's own applicant contact (G-3, G-6): their linked employee's email and phone in
   * their matching forms. Null when there is no user or no linked employee — never matched.
   */
  async ownContact(): Promise<OwnContact | null> {
    const user = this.user();
    return user ? this.ownContactOf(user) : null;
  }

  /** `ownContact` for a given user (a file opened by them, where the user is passed in). */
  async ownContactOf(user: Pick<AuthUser, 'id'>): Promise<OwnContact | null> {
    const employeeId = await this.permissions.linkedEmployeeOf(user);
    if (!employeeId) return null;
    const contact = await this.contacts.employeeContact(employeeId);
    if (!contact) return null;
    const emailNorm = contact.email ? normalizeApplicantEmail(contact.email) || null : null;
    const phoneNorm = contact.phone ? normalizeApplicantPhone(contact.phone) : null;
    return emailNorm || phoneNorm ? { emailNorm, phoneNorm } : null;
  }

  private user(): Pick<AuthUser, 'id'> | undefined {
    if (!this.cls.isActive()) return undefined;
    return this.cls.get<(Request & { user?: AuthUser }) | undefined>(CLS_REQ)?.user;
  }
}
