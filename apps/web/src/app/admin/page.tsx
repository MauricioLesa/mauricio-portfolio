import type { Metadata } from 'next';
import { AdminSession } from '@/components/admin/AdminSession';

export const metadata: Metadata = { title: 'Admin', robots: { index: false, follow: false } };

// T061: a client-rendered shell; everything it shows comes from the API at /api/auth/session (FR-002).
export default function AdminPage() {
  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-3xl font-bold">Admin</h1>
      <AdminSession />
    </div>
  );
}
