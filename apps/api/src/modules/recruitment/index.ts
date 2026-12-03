// Recruitment's front door. Only the app module imports it: recruitment sits above hr, and nothing
// below it (core, hr) may depend on it.
export { RecruitmentModule } from './recruitment.module';
