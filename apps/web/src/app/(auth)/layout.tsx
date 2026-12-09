export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <main id="main" className="flex min-h-dvh items-center justify-center px-4 py-10">
      <div className="w-full max-w-sm">
        <p className="mb-6 text-center text-title font-semibold text-brand">FSM</p>
        <div className="rounded-lg border border-border bg-surface p-6">{children}</div>
      </div>
    </main>
  );
}
