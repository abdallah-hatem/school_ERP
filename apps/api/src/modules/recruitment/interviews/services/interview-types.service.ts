import { HttpStatus, Injectable, NotFoundException } from '@nestjs/common';
import { AuditEntityType, ErrorCode, type ListItem, type Paginated } from '@school-erp/shared';
import { CodedException } from '../../../../common/errors/coded.exception';
import { AuditService } from '../../../../core/audit';
import { AfterCommit } from '../../../../database/transactions';
import { InterviewTypesRepository, type InterviewTypesQuery } from '../repositories/interview-types.repository';
import { movedOrder } from '../rounds.pure';

/** What an entry keeps of a type: its names, place in the list and whether it is shown. */
const snapshot = (t: ListItem) => ({ nameEn: t.nameEn, nameAr: t.nameAr, sortOrder: t.sortOrder, isActive: t.isActive });

/**
 * The school's interview round types (Settings → Recruitment, owner 2026-12-05): add, rename, hide /
 * show, move up / down — never deleted (a hidden type stays on the rounds that have it). Every write
 * is a `recruitment.interview_type.*` entry in its own transaction. Whole school: no stage scope.
 */
@Injectable()
export class InterviewTypesService {
  constructor(
    private readonly repository: InterviewTypesRepository,
    private readonly audit: AuditService,
    private readonly afterCommit: AfterCommit,
  ) {}

  /** The whole list in its order (shown ones, or all). */
  list(includeHidden = false): Promise<ListItem[]> {
    return this.repository.findAllOrdered(includeHidden);
  }

  /** One page (Settings, the round form's picker), searched by either name. */
  page(query: InterviewTypesQuery): Promise<Paginated<ListItem>> {
    return this.repository.findPage(query);
  }

  /** A new type, after the last one unless `sortOrder` says otherwise. */
  create(dto: { nameEn: string; nameAr: string; sortOrder?: number }): Promise<ListItem> {
    return this.afterCommit.inTransaction(async () => {
      const sortOrder = dto.sortOrder ?? (await this.repository.maxSortOrder()) + 1;
      const item = await this.repository.create({ nameEn: dto.nameEn, nameAr: dto.nameAr, sortOrder });
      await this.record('recruitment.interview_type.create', item, null);
      return item;
    });
  }

  /** Rename, hide, show (or a new place). A save that changes nothing writes no entry. */
  update(id: string, dto: { nameEn?: string; nameAr?: string; isActive?: boolean; sortOrder?: number }): Promise<ListItem> {
    return this.afterCommit.inTransaction(async () => {
      const before = await this.repository.findOne(id);
      if (!before) throw new NotFoundException();
      const after = await this.repository.update(id, {
        ...(dto.nameEn !== undefined ? { nameEn: dto.nameEn } : {}),
        ...(dto.nameAr !== undefined ? { nameAr: dto.nameAr } : {}),
        ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
        ...(dto.sortOrder !== undefined ? { sortOrder: dto.sortOrder } : {}),
      });
      await this.record('recruitment.interview_type.update', after, before);
      return after;
    });
  }

  /**
   * One place up or down the list (hidden types included, as Settings lists them). The list is
   * renumbered 1, 2, 3 … in its new order under a lock on every row; each type whose place changed is
   * one entry. Already first (up) or last (down): nothing changes, no entry.
   */
  move(id: string, direction: 'up' | 'down'): Promise<ListItem> {
    return this.afterCommit.inTransaction(async () => {
      await this.repository.lockAll();
      const all = await this.repository.findAllOrdered(true);
      const self = all.find((t) => t.id === id);
      if (!self) throw new NotFoundException();
      const order = movedOrder(
        all.map((t) => t.id),
        id,
        direction,
      );
      if (!order) {
        await this.record('recruitment.interview_type.update', self, self);
        return self;
      }
      const byId = new Map(all.map((t) => [t.id, t]));
      let moved = self;
      for (const [index, typeId] of order.entries()) {
        const before = byId.get(typeId)!;
        if (before.sortOrder === index + 1) continue;
        const after = await this.repository.update(typeId, { sortOrder: index + 1 });
        await this.record('recruitment.interview_type.update', after, before);
        if (typeId === id) moved = after;
      }
      return moved;
    });
  }

  /**
   * A type for a new choice on a round: unknown → 400 `FOREIGN_KEY_VIOLATION`, hidden → 400
   * `LIST_ITEM_HIDDEN` (the rule for every list, §3).
   */
  async selectable(id: string): Promise<ListItem> {
    const item = await this.repository.findOne(id);
    if (!item) throw new CodedException(HttpStatus.BAD_REQUEST, ErrorCode.FOREIGN_KEY_VIOLATION);
    if (!item.isActive) throw new CodedException(HttpStatus.BAD_REQUEST, ErrorCode.LIST_ITEM_HIDDEN);
    return item;
  }

  private record(action: 'recruitment.interview_type.create' | 'recruitment.interview_type.update', after: ListItem, before: ListItem | null) {
    return this.audit.record({
      action,
      entity: { type: AuditEntityType.RECRUITMENT_INTERVIEW_TYPE, id: after.id, label: { en: after.nameEn, ar: after.nameAr } },
      before: before ? snapshot(before) : null,
      after: snapshot(after),
    });
  }
}
