import React, { useState } from 'react';
import { ArrowDown, Mic, Volume2 } from 'lucide-react';
import type { UIStrings } from '../data/translations';

interface HeroSectionProps {
  t: UIStrings;
  onStartSpeaking: () => void;
  onBrowseServices: () => void;
}

export const HeroSection: React.FC<HeroSectionProps> = ({
  t,
  onStartSpeaking,
  onBrowseServices,
}) => {
  const [imgFailed, setImgFailed] = useState(false);

  return (
    <section
      id="top"
      className="border-b border-slate-200 bg-white py-10 sm:py-14 dark:border-slate-800 dark:bg-slate-950"
    >
      <div className="mx-auto max-w-6xl px-4 sm:px-6">
        <div className="grid grid-cols-1 items-stretch gap-8 lg:grid-cols-12 lg:gap-10">
          {/* Left Column: Proposition & Primary CTA */}
          <div className="flex flex-col justify-between lg:col-span-7">
            <div>
              <p className="text-sm font-medium text-orange-700 dark:text-amber-400">
                {t.hero.eyebrow}
              </p>
              <h1
                className="mt-3 font-display font-bold tracking-tight text-slate-900 dark:text-white"
                style={{
                  fontSize: 'clamp(2.15rem, 3.8vw, 3.45rem)',
                  lineHeight: 1.12,
                  textWrap: 'balance',
                }}
              >
                {t.hero.headline}
              </h1>
              <p className="mt-5 max-w-2xl text-base leading-relaxed text-slate-600 sm:text-lg dark:text-slate-300">
                {t.hero.subheadline}
              </p>
            </div>

            <div className="mt-8 flex flex-wrap items-center gap-4">
              <button
                type="button"
                onClick={onStartSpeaking}
                className="inline-flex items-center gap-2.5 rounded-xl bg-orange-700 px-6 py-3.5 text-base font-semibold text-white transition-colors hover:bg-orange-800 dark:bg-amber-500 dark:text-slate-950 dark:hover:bg-amber-400 whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-600"
              >
                <Mic className="h-5 w-5" aria-hidden="true" />
                <span>{t.hero.primaryCta}</span>
              </button>

              <button
                type="button"
                onClick={onBrowseServices}
                className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-5 py-3.5 text-base font-medium text-slate-800 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-600"
              >
                <span>{t.hero.secondaryCta}</span>
                <ArrowDown className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </div>

          {/* Right Column: Editorial Photography */}
          <div className="lg:col-span-5">
            <div className="relative h-64 w-full overflow-hidden rounded-2xl border border-slate-200 bg-slate-100 sm:h-80 lg:h-full lg:min-h-[340px] dark:border-slate-800 dark:bg-slate-900">
              {!imgFailed ? (
                <img
                  src="/src/assets/images/hero_janavani_access_1795761407743.jpg"
                  alt="Indian farmer and student using voice-guided digital public services together"
                  referrerPolicy="no-referrer"
                  onError={() => setImgFailed(true)}
                  className="h-full w-full object-cover"
                />
              ) : (
                <div className="flex h-full w-full flex-col items-center justify-center bg-gradient-to-br from-slate-100 via-orange-50 to-slate-200 p-6 text-center dark:from-slate-900 dark:via-slate-800 dark:to-slate-950">
                  <Volume2 className="h-12 w-12 text-orange-700 dark:text-amber-400" />
                  <p className="mt-3 font-display text-lg font-semibold text-slate-900 dark:text-white">
                    {t.brandName}
                  </p>
                  <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">{t.tagline}</p>
                </div>
              )}
              <div
                className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-slate-950/75 via-slate-950/25 to-transparent p-5"
                aria-hidden="true"
              >
                <p className="text-sm font-medium text-white">{t.tagline}</p>
              </div>
            </div>
          </div>
        </div>

        {/* Full-Width 3-Column Editorial Capability Strip */}
        <div className="mt-10 grid grid-cols-1 gap-6 border-t border-slate-200 pt-8 md:grid-cols-3 dark:border-slate-800">
          {t.hero.pillars.map((pillar) => (
            <div key={pillar.num} className="space-y-1.5">
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                <span className="mr-2 font-mono text-sm font-semibold text-orange-700 dark:text-amber-400">
                  {pillar.num}
                </span>
                {pillar.title}
              </h2>
              <p className="text-sm leading-relaxed text-slate-600 dark:text-slate-300">
                {pillar.desc}
              </p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
};
