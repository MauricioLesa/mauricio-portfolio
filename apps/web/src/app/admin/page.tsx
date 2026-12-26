import type { Metadata } from 'next';
import { AdminSession } from '@/components/admin/AdminSession';
import { ConnectedApps } from '@/components/admin/ConnectedApps';

export const metadata: Metadata = { title: 'Admin', robots: { index: false, follow: false } };

// T061: a client-rendered shell; everything it shows comes from the API at /api/auth/session (FR-002).
export default function AdminPage() {
  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-3xl font-bold">Admin</h1>
      <AdminSession />
      <section className="flex flex-col gap-4" aria-labelledby="connected-apps">
        <h2 id="connected-apps" className="text-2xl font-bold">
          Connected apps
        </h2>
        <ConnectedApps />
      </section>
    </div>
  );
}
