import type { ReactNode } from 'react';
import { EditJobLayout } from '@/modules/recruitment';

/**
 * Reads the job's status before the page, so `loading.tsx` (inside this layout) draws the action
 * bar the loaded form will have. The page guards the screen (`requireScreen`) and loads the job.
 */
export default async function EditJobRouteLayout({ params, children }: { params: Promise<{ id: string }>; children: ReactNode }) {
  const { id } = await params;
  return <EditJobLayout id={id}>{children}</EditJobLayout>;
}
