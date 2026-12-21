'use client';

import { useRouter } from 'next/navigation';
import { setActiveOrganization } from '@/lib/client-api';
import { clearFieldCache } from '@/lib/field-cache';

/** For someone working for more than one business: which one the field app shows. */
export function WorkspaceSwitcher({
  current,
  options,
}: {
  current: string;
  options: { id: string; name: string }[];
}) {
  const router = useRouter();
  async function change(id: string) {
    // The saved offline copy belongs to the business being left.
    await clearFieldCache();
    setActiveOrganization(id);
    router.push('/field/today');
    router.refresh();
  }
  return (
    <label className="mt-3 grid gap-1 text-label font-medium">
      Business
      <select
        value={current}
        onChange={(e) => void change(e.target.value)}
        className="h-11 rounded-md border border-border-strong bg-surface px-3 text-body"
      >
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.name}
          </option>
        ))}
      </select>
    </label>
  );
}
