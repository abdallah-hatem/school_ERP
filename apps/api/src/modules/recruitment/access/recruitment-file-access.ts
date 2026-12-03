import { Injectable, type OnModuleInit } from '@nestjs/common';
import { FileFolders } from '../../../core/settings';
import { ApplicationCvService } from '../applications/services/application-cv.service';
import { RECRUITMENT_CV_FOLDER } from '../applications/services/application-intake.service';

/**
 * Tells core's file storage whose recruitment files are whose (docs/ARCHITECTURE.md → Security →
 * Files follow their record): CVs are a **sensitive** folder — `recruitment.applications.view`
 * covering the application's job, never one's own application or a deleted one; each opening is
 * recorded (`recruitment.application.cv_open`). A .docx is always downloaded, never shown in the tab
 * (`FileStorageService.open`). Nothing here is public: the website never serves or links a CV.
 */
@Injectable()
export class RecruitmentFileAccess implements OnModuleInit {
  constructor(
    private readonly folders: FileFolders,
    private readonly cvs: ApplicationCvService,
  ) {}

  onModuleInit(): void {
    this.folders.register(RECRUITMENT_CV_FOLDER, {
      owner: 'recruitment.application',
      permission: 'recruitment.applications.view',
      canOpen: (user, url) => this.cvs.canOpen(user, url),
      onOpen: (_user, url) => this.cvs.recordOpened(url),
      // Saved as `APP-0012.docx` / `.pdf`, never the random storage name.
      downloadName: (url) => this.cvs.downloadName(url),
    });
  }
}
