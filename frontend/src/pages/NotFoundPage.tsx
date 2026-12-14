import React from 'react';
import { ArrowLeft } from 'lucide-react';
import { DLinkLogo } from '../components/DLinkLogo';

interface NotFoundPageProps {
  onBackHome: () => void;
}

export const NotFoundPage: React.FC<NotFoundPageProps> = ({ onBackHome }) => {
  return (
    <div className="min-h-screen flex flex-col bg-[#F3F1EC] text-[#111827]">
      <header className="border-b border-[#E2DFD7] bg-[#FDFCFA]/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-3xl items-center justify-between px-4 py-3.5 sm:px-6">
          <button
            type="button"
            onClick={onBackHome}
            className="inline-flex items-center focus:outline-none cursor-pointer"
            aria-label="Go to DLink Home"
          >
            <DLinkLogo compact showCampusTag={false} />
          </button>
        </div>
      </header>

      <main className="flex flex-1 items-center justify-center px-4 py-12">
        <section className="w-full max-w-md rounded-3xl border border-[#E2DFD7] bg-[#FDFCFA] p-7 sm:p-9 text-center shadow-xs space-y-5">
          <span className="inline-flex items-center rounded-full border border-[#E2DFD7] bg-[#F3F1EC] px-3 py-1 font-mono text-xs font-bold tracking-wider text-[#374151]">
            404 • NOT FOUND
          </span>

          <div className="space-y-2">
            <h1 className="font-display text-2xl sm:text-3xl font-extrabold tracking-tight text-[#111827]">
              Page not found
            </h1>
            <p className="text-sm text-[#374151] leading-relaxed">
              The page you requested does not exist or may have moved. Head back to the campus feed to continue exploring DLink.
            </p>
          </div>

          <button
            type="button"
            onClick={onBackHome}
            className="inline-flex items-center justify-center gap-2 rounded-full bg-[#111827] px-5 py-2.5 text-xs font-bold text-white shadow-xs hover:bg-[#1F2937] transition active:scale-[0.98] cursor-pointer"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Back to Home</span>
          </button>
        </section>
      </main>

      <footer className="border-t border-[#E2DFD7] px-4 py-4 text-center text-xs text-[#6B7280]">
        © {new Date().getFullYear()} DLink
      </footer>
    </div>
  );
};
