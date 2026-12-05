import { Injectable } from '@nestjs/common';
import { TransactionHost } from '@nestjs-cls/transactional';
import { Prisma } from '@prisma/client';
import { PAGINATION, type ListItem, type Paginated } from '@school-erp/shared';
import { searchWhere } from '../../../../common/repositories/search';
import type { DbAdapter, DbClient } from '../../../../database/transactions';

/** The columns that reach a response: the shared `ListItem` shape. */
const TYPE_SELECT = { id: true, nameEn: true, nameAr: true, sortOrder: true, isActive: true } as const;

/** The list's order: by position, then English name, then id (stable across pages). */
const ORDER: Prisma.RecruitmentInterviewTypeOrderByWithRelationInput[] = [{ sortOrder: 'asc' }, { nameEn: 'asc' }, { id: 'asc' }];

export interface InterviewTypesQuery {
  includeHidden?: boolean;
  page?: number;
  limit?: number;
  search?: string;
  ids?: string[];
  excludeIds?: string[];
}

/**
 * The school's interview round types (owner, 2026-12-05): pages searched by either name (the shared
 * search columns), the whole list, and the writes — all in the caller's transaction when one is open.
 */
@Injectable()
export class InterviewTypesRepository {
  constructor(private readonly txHost: TransactionHost<DbAdapter>) {}

  private get db(): DbClient {
    return this.txHost.tx;
  }

  /** The whole list in its order (for a move, which renumbers it). */
  findAllOrdered(includeHidden: boolean): Promise<ListItem[]> {
    return this.db.recruitmentInterviewType.findMany({
      where: includeHidden ? {} : { isActive: true },
      orderBy: ORDER,
      select: TYPE_SELECT,
    });
  }

  /** One page, searched by either name; `ids` (a picker's chosen one) and `excludeIds` narrow it. */
  async findPage(query: InterviewTypesQuery): Promise<Paginated<ListItem>> {
    const page = query.page ?? PAGINATION.defaultPage;
    const limit = Math.min(query.limit ?? PAGINATION.defaultLimit, PAGINATION.maxLimit);
    const where: Prisma.RecruitmentInterviewTypeWhereInput = {
      AND: [
        query.includeHidden ? {} : { isActive: true },
        query.ids ? { id: { in: query.ids } } : {},
        query.excludeIds?.length ? { id: { notIn: query.excludeIds } } : {},
        searchWhere(query.search) ?? {},
      ],
    };
    const [data, total] = await Promise.all([
      this.db.recruitmentInterviewType.findMany({ where, orderBy: ORDER, select: TYPE_SELECT, skip: (page - 1) * limit, take: limit }),
      this.db.recruitmentInterviewType.count({ where }),
    ]);
    return { data, total, page, limit, hasNextPage: page * limit < total, hasPreviousPage: page > 1 };
  }

  findOne(id: string): Promise<ListItem | null> {
    return this.db.recruitmentInterviewType.findUnique({ where: { id }, select: TYPE_SELECT });
  }

  async maxSortOrder(): Promise<number> {
    const row = await this.db.recruitmentInterviewType.aggregate({ _max: { sortOrder: true } });
    return row._max.sortOrder ?? 0;
  }

  create(data: { nameEn: string; nameAr: string; sortOrder: number }): Promise<ListItem> {
    return this.db.recruitmentInterviewType.create({ data, select: TYPE_SELECT });
  }

  update(id: string, data: { nameEn?: string; nameAr?: string; isActive?: boolean; sortOrder?: number }): Promise<ListItem> {
    return this.db.recruitmentInterviewType.update({ where: { id }, data, select: TYPE_SELECT });
  }

  /** Every type's row locked, in id order: two moves at once renumber one after the other. */
  async lockAll(): Promise<void> {
    await this.db.$queryRaw`SELECT "id" FROM "recruitment_interview_types" ORDER BY "id" FOR UPDATE`;
  }
}
