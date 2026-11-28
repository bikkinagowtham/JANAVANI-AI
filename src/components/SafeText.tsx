import React from 'react';

interface SafeTextProps {
  text: string;
  className?: string;
}

function renderInline(line: string): React.ReactNode[] {
  const parts = line.split(/(\*\*[^*]+\*\*)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={idx} className="font-semibold text-slate-900 dark:text-white">
          {part.slice(2, -2)}
        </strong>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

export const SafeText: React.FC<SafeTextProps> = ({ text, className = '' }) => {
  const lines = text.split('\n');

  return (
    <div className={`space-y-2 leading-relaxed ${className}`}>
      {lines.map((rawLine, index) => {
        const line = rawLine.trim();
        if (!line) {
          return <div key={index} className="h-1" aria-hidden="true" />;
        }

        if (line.startsWith('### ') || line.startsWith('## ')) {
          const clean = line.replace(/^#{2,3}\s+/, '');
          return (
            <h4
              key={index}
              className="pt-1 font-display text-base font-semibold text-slate-900 dark:text-slate-100"
            >
              {renderInline(clean)}
            </h4>
          );
        }

        if (line.startsWith('- ') || line.startsWith('* ')) {
          return (
            <div key={index} className="flex items-start gap-2.5 pl-1">
              <span
                className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-orange-600 dark:bg-amber-400"
                aria-hidden="true"
              />
              <p className="flex-1">{renderInline(line.slice(2))}</p>
            </div>
          );
        }

        const numbered = line.match(/^(\d+[.)])\s+(.*)$/);
        if (numbered) {
          return (
            <div key={index} className="flex items-start gap-2.5 pl-1">
              <span className="font-mono text-sm font-semibold text-orange-700 dark:text-amber-400 shrink-0">
                {numbered[1]}
              </span>
              <p className="flex-1">{renderInline(numbered[2])}</p>
            </div>
          );
        }

        return <p key={index}>{renderInline(line)}</p>;
      })}
    </div>
  );
};
