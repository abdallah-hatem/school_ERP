import { NewEmployeeSignedContract } from '@/modules/hr/contracts';
import { ApplicationEmployeePageSkeleton } from '@/modules/recruitment';

/** Create employee record: the Add employee form's skeleton under this page's header. */
export default function ApplicationEmployeeLoading() {
  return <ApplicationEmployeePageSkeleton contractExtra={<NewEmployeeSignedContract />} />;
}
