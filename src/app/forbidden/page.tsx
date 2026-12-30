import Link from "next/link";

export default function Forbidden() {
  return (
    <div className="flex min-h-screen items-center justify-center px-4">
      <div className="card max-w-md p-6 text-center">
        <h1>Access denied</h1>
        <p className="mt-2 text-sm text-slate-500">Your role does not have permission to view this page.</p>
        <Link href="/dashboard" className="btn-primary mt-4">
          Back to dashboard
        </Link>
      </div>
    </div>
  );
}
