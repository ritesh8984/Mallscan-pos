import { FileText, Search, X } from 'lucide-react';
import type { BlueprintDoc } from '../services/docsRegistry';
import type { DocSearchResult } from '../services/markdownParser';

interface DocsSidebarProps {
  inputId: string;
  results: DocSearchResult<BlueprintDoc>[];
  activeDocId: string;
  searchQuery: string;
  onSearchChange: (value: string) => void;
  onSelectDoc: (docId: string) => void;
}

export function DocsSidebar({
  inputId,
  results,
  activeDocId,
  searchQuery,
  onSearchChange,
  onSelectDoc,
}: DocsSidebarProps) {
  const isFiltering = searchQuery.trim().length > 0;

  return (
    <div className="flex h-full flex-col">
      <div className="border-b border-slate-200 p-4">
        <label htmlFor={inputId} className="sr-only">
          Search blueprint documents
        </label>
        <div className="relative">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400"
          />
          <input
            id={inputId}
            type="search"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Search docs (e.g. Gemini, GST)..."
            className="h-11 w-full rounded-lg border border-slate-200 bg-slate-50 pr-9 pl-9 text-sm text-slate-900 placeholder:text-slate-400 transition-colors focus:border-indigo-500 focus:bg-white focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/20"
          />
          {isFiltering && (
            <button
              type="button"
              onClick={() => onSearchChange('')}
              aria-label="Clear documentation search"
              className="absolute top-1/2 right-2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-md text-slate-400 transition-colors hover:bg-slate-200/70 hover:text-slate-700"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
        <div className="mt-3 flex items-center justify-between text-xs text-slate-500">
          <span>Blueprint specifications</span>
          <span className="font-mono tabular-nums">
            {results.length} / 7 files
          </span>
        </div>
      </div>

      <nav aria-label="Blueprint documentation files" className="flex-1 overflow-y-auto p-3">
        {results.length === 0 ? (
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-center">
            <p className="text-sm font-medium text-slate-900">No matching documents</p>
            <p className="mt-1 text-xs text-slate-500">
              No blueprint file contains &ldquo;{searchQuery.trim()}&rdquo;.
            </p>
            <button
              type="button"
              onClick={() => onSearchChange('')}
              className="mt-3 inline-flex h-10 items-center justify-center rounded-lg border border-slate-200 bg-white px-4 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100"
            >
              Clear search
            </button>
          </div>
        ) : (
          <ul className="space-y-1">
            {results.map(({ doc, matchCount }) => {
              const isActive = doc.id === activeDocId;
              return (
                <li key={doc.id}>
                  <button
                    type="button"
                    onClick={() => onSelectDoc(doc.id)}
                    aria-current={isActive ? 'page' : undefined}
                    className={`group flex min-h-[52px] w-full items-start gap-3 rounded-lg px-3 py-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
                      isActive
                        ? 'bg-indigo-50 text-indigo-900'
                        : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
                    }`}
                  >
                    <FileText
                      aria-hidden="true"
                      className={`mt-0.5 h-4 w-4 shrink-0 ${
                        isActive ? 'text-indigo-600' : 'text-slate-400 group-hover:text-slate-600'
                      }`}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={`truncate font-mono text-xs font-semibold ${
                            isActive ? 'text-indigo-700' : 'text-slate-900'
                          }`}
                        >
                          {doc.filename}
                        </span>
                        {isFiltering ? (
                          <span className="shrink-0 font-mono text-[11px] font-medium text-emerald-700 tabular-nums">
                            {matchCount} {matchCount === 1 ? 'hit' : 'hits'}
                          </span>
                        ) : (
                          <span className="shrink-0 font-mono text-[11px] text-slate-400 tabular-nums">
                            {doc.index}
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 truncate text-xs text-slate-500">{doc.title}</p>
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </nav>

      <div className="border-t border-slate-200 px-4 py-3 text-xs text-slate-500">
        <p className="font-medium text-slate-700">Scaffolded Directories</p>
        <p className="mt-1 font-mono text-[11px] leading-5 text-slate-500">
          docs/ · server/ · src/pages/ · src/components/ · src/services/ · src/types/ · src/data/
        </p>
      </div>
    </div>
  );
}
