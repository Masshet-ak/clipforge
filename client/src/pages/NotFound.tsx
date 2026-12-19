import { Link } from 'react-router-dom';
import { ArrowLeft, Compass, Scissors } from 'lucide-react';

export default function NotFound() {
  return (
    <div className="flex min-h-[70vh] items-center justify-center">
      <div className="panel relative w-full max-w-xl overflow-hidden px-6 py-12 text-center sm:px-12">
        <div className="pointer-events-none absolute -left-20 -top-24 h-56 w-56 rounded-full bg-brand-500/20 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-24 -right-16 h-56 w-56 rounded-full bg-cyan-500/15 blur-3xl" />
        <div className="relative">
          <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.22em] text-brand-300">Error 404</p>
          <p className="mt-4 font-display text-7xl font-bold leading-none tracking-tight text-white sm:text-8xl">
            4<span className="text-gradient">0</span>4
          </p>
          <h1 className="mt-4 font-display text-2xl font-bold tracking-tight text-white">This clip doesn’t exist.</h1>
          <p className="mx-auto mt-2 max-w-sm text-sm leading-relaxed text-ink-400">
            The page you were looking for may have been moved, deleted, or never made it past the cutting room floor.
          </p>
          <div className="mt-7 flex flex-col items-center justify-center gap-2.5 sm:flex-row">
            <Link to="/dashboard" className="btn btn-primary btn-md w-full sm:w-auto">
              <Compass className="h-4 w-4" />
              Go to dashboard
            </Link>
            <Link to="/" className="btn btn-secondary btn-md w-full sm:w-auto">
              <ArrowLeft className="h-4 w-4" />
              Back to home
            </Link>
          </div>
          <div className="mt-8 flex flex-wrap items-center justify-center gap-x-5 gap-y-2 border-t border-white/[0.06] pt-6 text-xs text-ink-400">
            <span className="inline-flex items-center gap-1.5">
              <Scissors className="h-3.5 w-3.5 text-brand-300" />
              Popular destinations:
            </span>
            <Link to="/youtube" className="link">
              YouTube clipper
            </Link>
            <Link to="/kick" className="link">
              Kick clipper
            </Link>
            <Link to="/exports" className="link">
              Exports
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
