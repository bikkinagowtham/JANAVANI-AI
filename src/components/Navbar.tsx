import React, { useState } from 'react';
import { Menu, Mic, X } from 'lucide-react';
import type { UIStrings } from '../data/translations';
import type { WorkspaceSectionId } from '../types';

interface NavbarProps {
  t: UIStrings;
  activeSection: WorkspaceSectionId;
  onNavigate: (section: WorkspaceSectionId) => void;
  onStartSpeaking: () => void;
}

export const Navbar: React.FC<NavbarProps> = ({
  t,
  activeSection,
  onNavigate,
  onStartSpeaking,
}) => {
  const [mobileOpen, setMobileOpen] = useState(false);

  const navItems: Array<{ id: WorkspaceSectionId; label: string }> = [
    { id: 'assistant', label: t.nav.assistant },
    { id: 'village', label: t.nav.village },
    { id: 'vision', label: t.nav.vision },
    { id: 'journeys', label: t.nav.journeys },
    { id: 'alerts', label: t.nav.alerts },
  ];

  const allMobileItems: Array<{ id: WorkspaceSectionId; label: string }> = [
    { id: 'assistant', label: t.nav.assistant },
    { id: 'village', label: t.nav.village },
    { id: 'vision', label: t.nav.vision },
    { id: 'journeys', label: t.nav.journeys },
    { id: 'coach', label: t.nav.coach },
    { id: 'alerts', label: t.nav.alerts },
    { id: 'services', label: t.nav.services },
    { id: 'documents', label: t.nav.documents },
    { id: 'eligibility', label: t.nav.eligibility },
    { id: 'forms', label: t.nav.forms },
    { id: 'reminders', label: t.nav.reminders },
    { id: 'grievance', label: t.nav.grievance },
    { id: 'scam', label: t.nav.scam },
    { id: 'dashboard', label: t.nav.dashboard },
  ];

  const handleNavClick = (id: WorkspaceSectionId) => {
    setMobileOpen(false);
    onNavigate(id);
  };

  return (
    <header className="sticky top-0 z-40 border-b border-slate-200 bg-white/95 backdrop-blur-md dark:border-slate-800 dark:bg-slate-950/95">
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-8 px-4 py-3.5 sm:px-6">
        {/* Zone 1: Single-element wordmark */}
        <a
          href="#top"
          onClick={(e) => {
            e.preventDefault();
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }}
          className="font-display text-lg font-extrabold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-orange-600"
        >
          {t.brandName}
        </a>

        {/* Zone 2: 5 concise single-line text navigation links */}
        <nav className="hidden md:flex items-center gap-6" aria-label="Primary navigation">
          {navItems.map((item) => {
            const isActive = activeSection === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleNavClick(item.id)}
                className={`relative py-1 text-sm font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-orange-600 ${
                  isActive
                    ? 'text-orange-700 dark:text-amber-400'
                    : 'text-slate-600 hover:text-slate-950 dark:text-slate-300 dark:hover:text-white'
                }`}
              >
                {item.label}
                {isActive && (
                  <span
                    className="absolute inset-x-0 -bottom-0.5 h-0.5 bg-orange-600 dark:bg-amber-400"
                    aria-hidden="true"
                  />
                )}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: 1 primary CTA (+ mobile menu trigger on small screens) */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onStartSpeaking}
            className="inline-flex items-center gap-2 rounded-lg bg-orange-700 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-orange-800 dark:bg-amber-500 dark:text-slate-950 dark:hover:bg-amber-400 whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-600"
          >
            <Mic className="h-4 w-4" aria-hidden="true" />
            <span>{t.nav.startSpeaking}</span>
          </button>

          <button
            type="button"
            onClick={() => setMobileOpen((prev) => !prev)}
            className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-100 md:hidden dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
            aria-label={mobileOpen ? 'Close navigation menu' : 'Open navigation menu'}
            aria-expanded={mobileOpen}
          >
            {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </div>
      </div>

      {mobileOpen && (
        <nav
          className="border-t border-slate-200 bg-white px-4 py-3 md:hidden dark:border-slate-800 dark:bg-slate-950"
          aria-label="Mobile navigation"
        >
          <div className="grid grid-cols-2 gap-1.5">
            {allMobileItems.map((item) => {
              const isActive = activeSection === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleNavClick(item.id)}
                  className={`flex items-center justify-between rounded-lg px-3 py-2 text-left text-xs font-medium ${
                    isActive
                      ? 'bg-orange-50 text-orange-800 dark:bg-amber-500/15 dark:text-amber-300'
                      : 'text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-900'
                  }`}
                >
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>
        </nav>
      )}
    </header>
  );
};
