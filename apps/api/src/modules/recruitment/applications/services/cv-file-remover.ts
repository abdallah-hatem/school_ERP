import { Injectable } from '@nestjs/common';
import { FileStorageService } from '../../../../core/settings';
import { AfterCommit } from '../../../../database/transactions';
import { ApplicationsRepository } from '../repositories/applications.repository';

/** A deleted application's CV link isn't a file address the storage knows: nothing was deleted. */
export class CvNotOursError extends Error {
  constructor(readonly applicationId: string) {
    // Ids only: the address itself is never in an error (Errors).
    super(`CV link of application ${applicationId} is not a stored file address`);
    this.name = 'CvNotOursError';
  }
}

/**
 * Deletes a deleted application's CV file, then clears its link (`ApplicationsRepository.clearCv`, in
 * a transaction of its own) — the one way both Delete now (after its commit) and the nightly purge
 * (its own and the CVs left marked) remove a CV. Throws, leaving the record marked
 * (`cv_pending_delete`) for the next night, when the file is there but won't go, or when the link
 * isn't an address the storage can parse (`CvNotOursError`) — never clearing a link silently.
 */
@Injectable()
export class CvFileRemover {
  constructor(
    private readonly files: FileStorageService,
    private readonly applications: ApplicationsRepository,
    private readonly afterCommit: AfterCommit,
  ) {}

  async remove(applicationId: string, cvUrl: string): Promise<void> {
    if ((await this.files.discard(cvUrl)) === 'not-ours') throw new CvNotOursError(applicationId);
    await this.afterCommit.inTransaction(() => this.applications.clearCv(applicationId));
  }
}
