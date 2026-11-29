import { useMemo, useState } from 'react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Menu,
  ScanBarcode,
  X,
} from 'lucide-react';
import { BLUEPRINT_DOCS } from '../services/docsRegistry';
import { filterDocs, parseMarkdown } from '../services/markdownParser';
import { DocsSidebar } from './DocsSidebar';
import { MarkdownRenderer } from './MarkdownRenderer';
import { DocOutline } from './DocOutline';

interface DocsExplorerProps {
  embedded?: boolean;
}

export function DocsExplorer({ embedded = false }: DocsExplorerProps) {
  const [activeDocId, setActiveDocId] = useState<string>(BLUEPRINT_DOCS[0].id);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [mobileMenuOpen, setMobileMenuOpen] = useState<boolean>(false);
  const [copyStatus, setCopyStatus] = useState<'idle' | 'copied' | 'error'>('idle');

  const filteredResults = useMemo(
    () => filterDocs(BLUEPRINT_DOCS, searchQuery),
    [searchQuery]
  );

  const activeIndex = useMemo(() => {
    const idx = BLUEPRINT_DOCS.findIndex((doc) => doc.id === activeDocId);
    return idx >= 0 ? idx : 0;
  }, [activeDocId]);

  const activeDoc = BLUEPRINT_DOCS[activeIndex];
  const prevDoc = activeIndex > 0 ? BLUEPRINT_DOCS[activeIndex - 1] : null;
  const nextDoc =
    activeIndex < BLUEPRINT_DOCS.length - 1 ? BLUEPRINT_DOCS[activeIndex + 1] : null;

  const parsedDoc = useMemo(() => parseMarkdown(activeDoc.content), [activeDoc.content]);

  const lineCount = useMemo(
    () => activeDoc.content.trim().split('\n').length,
    [activeDoc.content]
  );

  const handleSelectDoc = (docId: string) => {
    setActiveDocId(docId);
    setMobileMenuOpen(false);
    setCopyStatus('idle');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleCopyMarkdown = async () => {
    try {
      await navigator.clipboard.writeText(activeDoc.content);
      setCopyStatus('copied');
      window.setTimeout(() => setCopyStatus('idle'), 2000);
    } catch {
      setCopyStatus('error');
      window.setTimeout(() => setCopyStatus('idle'), 2500);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      {/* Top Bar */}
      <header
        className={`sticky z-20 border-b border-slate-200 bg-white ${
          embedded ? 'top-14 lg:top-0' : 'top-0'
        }`}
      >
        <div className="mx-auto flex h-16 max-w-[1440px] items-center justify-between gap-2 px-3 sm:gap-4 sm:px-6">
          {/* Zone 1: Brand + Contextual Breadcrumb */}
          <div className="flex min-w-0 items-center gap-2 sm:gap-3">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open documentation navigation"
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-slate-200 text-slate-700 transition-colors hover:bg-slate-50 lg:hidden"
            >
              <Menu className="h-5 w-5" />
            </button>

            <div className="flex min-w-0 items-center gap-2">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-indigo-600 text-white">
                <ScanBarcode aria-hidden="true" className="h-4 w-4" />
              </div>
              <span className="text-sm font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 sm:text-base">
                MallScan POS
              </span>
              <span aria-hidden="true" className="hidden text-slate-300 sm:inline">
                /
              </span>
              <span className="hidden truncate font-mono text-xs text-slate-500 sm:inline">
                docs/{activeDoc.filename}
              </span>
            </div>
          </div>

          {/* Zone 2 & 3: Phase 0 Badge + Primary Action */}
          <div className="flex shrink-0 items-center gap-2 sm:gap-3">
            <span className="inline-flex items-center rounded-md border border-emerald-200 bg-emerald-50 px-2 py-1 text-[11px] font-semibold text-emerald-700 whitespace-nowrap shrink-0 sm:px-2.5 sm:text-xs">
              Phase 0: Blueprint Ready
            </span>

            <button
              type="button"
              onClick={handleCopyMarkdown}
              className="hidden h-10 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 sm:inline-flex whitespace-nowrap shrink-0"
            >
              {copyStatus === 'copied' ? (
                <>
                  <Check aria-hidden="true" className="h-3.5 w-3.5 text-emerald-600" />
                  <span className="text-emerald-700">Copied</span>
                </>
              ) : copyStatus === 'error' ? (
                <span className="text-rose-600">Copy unavailable</span>
              ) : (
                <>
                  <Copy aria-hidden="true" className="h-3.5 w-3.5 text-slate-500" />
                  <span>Copy Markdown</span>
                </>
              )}
            </button>
          </div>
        </div>
      </header>

      {/* Mobile Navigation Drawer */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-40 lg:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Blueprint documents menu"
        >
          <div
            className="fixed inset-0 bg-slate-900/40"
            onClick={() => setMobileMenuOpen(false)}
          />
          <div className="fixed inset-y-0 left-0 flex w-80 max-w-[85vw] flex-col bg-white shadow-xl">
            <div className="flex h-16 items-center justify-between border-b border-slate-200 px-4">
              <span className="text-sm font-semibold text-slate-900">
                Blueprint Docs (7)
              </span>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                aria-label="Close documentation navigation"
                className="flex h-11 w-11 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="min-h-0 flex-1">
              <DocsSidebar
                inputId="mobile-docs-search"
                results={filteredResults}
                activeDocId={activeDoc.id}
                searchQuery={searchQuery}
                onSearchChange={setSearchQuery}
                onSelectDoc={handleSelectDoc}
              />
            </div>
          </div>
        </div>
      )}

      {/* Main Workspace */}
      <div className="mx-auto flex max-w-[1440px]">
        {/* Desktop Sidebar */}
        <aside className="hidden w-72 shrink-0 border-r border-slate-200 bg-white lg:block">
          <div className="sticky top-16 h-[calc(100vh-4rem)]">
            <DocsSidebar
              inputId="desktop-docs-search"
              results={filteredResults}
              activeDocId={activeDoc.id}
              searchQuery={searchQuery}
              onSearchChange={setSearchQuery}
              onSelectDoc={handleSelectDoc}
            />
          </div>
        </aside>

        {/* Center Reader + Right Outline */}
        <main className="min-w-0 flex-1 px-4 py-6 sm:px-8 sm:py-8">
          <div className="mx-auto flex max-w-6xl items-start gap-10">
            <article className="min-w-0 flex-1">
              {/* Document Metadata Header */}
              <div className="mb-4 flex items-center justify-between gap-2 text-xs text-slate-500">
                <div className="flex min-w-0 items-center gap-2">
                  <span className="shrink-0 font-mono font-medium text-indigo-600">
                    docs/{activeDoc.filename}
                  </span>
                  <span aria-hidden="true" className="hidden sm:inline">
                    ·
                  </span>
                  <span className="hidden truncate sm:inline">{activeDoc.summary}</span>
                </div>
                <span className="shrink-0 font-mono tabular-nums text-slate-400">
                  {lineCount} lines
                </span>
              </div>

              {/* Document Content Card */}
              <div className="rounded-xl border border-slate-200 bg-white p-6 sm:p-10">
                <MarkdownRenderer blocks={parsedDoc.blocks} />
              </div>

              {/* Sequential Prev / Next Navigation */}
              <nav
                aria-label="Document pagination"
                className="mt-6 grid grid-cols-1 gap-3 sm:grid-cols-2"
              >
                <div>
                  {prevDoc && (
                    <button
                      type="button"
                      onClick={() => handleSelectDoc(prevDoc.id)}
                      className="flex min-h-[60px] w-full items-center gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 text-left transition-colors hover:border-indigo-300 hover:bg-indigo-50/30"
                    >
                      <ChevronLeft aria-hidden="true" className="h-4 w-4 shrink-0 text-slate-400" />
                      <div className="min-w-0">
                        <p className="text-xs text-slate-500">Previous document</p>
                        <p className="truncate font-mono text-sm font-semibold text-slate-900">
                          {prevDoc.filename}
                        </p>
                      </div>
                    </button>
                  )}
                </div>
                <div>
                  {nextDoc && (
                    <button
                      type="button"
                      onClick={() => handleSelectDoc(nextDoc.id)}
                      className="flex min-h-[60px] w-full items-center justify-end gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 text-right transition-colors hover:border-indigo-300 hover:bg-indigo-50/30"
                    >
                      <div className="min-w-0">
                        <p className="text-xs text-slate-500">Next document</p>
                        <p className="truncate font-mono text-sm font-semibold text-slate-900">
                          {nextDoc.filename}
                        </p>
                      </div>
                      <ChevronRight aria-hidden="true" className="h-4 w-4 shrink-0 text-slate-400" />
                    </button>
                  )}
                </div>
              </nav>
            </article>

            {/* Sticky Table of Contents */}
            <DocOutline headings={parsedDoc.headings} />
          </div>
        </main>
      </div>
    </div>
  );
}
