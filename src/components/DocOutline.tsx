import type { TocHeading } from '../services/markdownParser';

interface DocOutlineProps {
  headings: TocHeading[];
}

export function DocOutline({ headings }: DocOutlineProps) {
  const outlineItems = headings.filter((h) => h.level === 2 || h.level === 3);

  if (outlineItems.length === 0) {
    return null;
  }

  return (
    <aside
      aria-label="Table of contents"
      className="hidden w-60 shrink-0 xl:block"
    >
      <div className="sticky top-24 border-l border-slate-200 pl-4">
        <p className="text-xs font-semibold text-slate-900">On this page</p>
        <nav className="mt-3 max-h-[calc(100vh-9rem)] overflow-y-auto pr-2">
          <ul className="space-y-1.5">
            {outlineItems.map((heading) => (
              <li key={heading.id}>
                <a
                  href={`#${heading.id}`}
                  className={`block truncate py-0.5 text-xs transition-colors hover:text-indigo-600 focus-visible:text-indigo-600 focus-visible:outline-none ${
                    heading.level === 3
                      ? 'pl-3 text-slate-500'
                      : 'font-medium text-slate-600'
                  }`}
                >
                  {heading.text}
                </a>
              </li>
            ))}
          </ul>
        </nav>
      </div>
    </aside>
  );
}
