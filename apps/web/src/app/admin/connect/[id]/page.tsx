import type { Metadata } from 'next';
import { ApproveConnection } from '@/components/admin/ApproveConnection';

export const metadata: Metadata = { title: 'Approve an app', robots: { index: false, follow: false } };

// Each request id is known only at request time, so the shell is URL-specific and nothing is prerendered.
export const instant = false;

// A client-rendered shell, like /admin: the request's details come from the API, which finds the request only
// through a cookie this browser got when the app's sign-in started.
export default async function ApproveConnectionPage(props: PageProps<'/admin/connect/[id]'>) {
  const { id } = await props.params;
  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-3xl font-bold">Approve an app</h1>
      <ApproveConnection id={id} />
    </div>
  );
}
