import type { ReactNode } from 'react';
import { CheckSquare, Square } from 'lucide-react';
import type { InlineNode, MarkdownBlock } from '../services/markdownParser';

interface MarkdownRendererProps {
  blocks: MarkdownBlock[];
}

function renderInlineNodes(nodes: InlineNode[], keyPrefix: string): ReactNode[] {
  return nodes.map((node, index) => {
    const key = `${keyPrefix}-${index}`;
    switch (node.type) {
      case 'strong':
        return (
          <strong key={key} className="font-semibold text-slate-900">
            {renderInlineNodes(node.children, `${key}-b`)}
          </strong>
        );
      case 'em':
        return (
          <em key={key} className="italic text-slate-700">
            {node.value}
          </em>
        );
      case 'code':
        return (
          <code
            key={key}
            className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[0.85em] font-medium text-indigo-700"
          >
            {node.value}
          </code>
        );
      case 'link':
        return (
          <a
            key={key}
            href={node.href}
            target={node.href.startsWith('http') ? '_blank' : undefined}
            rel={node.href.startsWith('http') ? 'noopener noreferrer' : undefined}
            className="font-medium text-indigo-600 underline decoration-indigo-200 underline-offset-2 transition-colors hover:text-indigo-700 hover:decoration-indigo-500"
          >
            {node.label}
          </a>
        );
      case 'br':
        return <br key={key} />;
      case 'text':
      default:
        return <span key={key}>{node.value}</span>;
    }
  });
}

function alignmentClass(alignment: 'left' | 'center' | 'right' | undefined): string {
  if (alignment === 'right') return 'text-right font-mono tabular-nums';
  if (alignment === 'center') return 'text-center';
  return 'text-left';
}

export function MarkdownRenderer({ blocks }: MarkdownRendererProps) {
  return (
    <div className="space-y-5 text-[15px] leading-7 text-slate-700">
      {blocks.map((block, index) => {
        const key = `block-${index}`;

        switch (block.type) {
          case 'heading': {
            if (block.level === 1) {
              return (
                <h1
                  key={key}
                  id={block.id}
                  className="scroll-mt-24 text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl [text-wrap:balance]"
                >
                  {renderInlineNodes(block.children, key)}
                </h1>
              );
            }
            if (block.level === 2) {
              return (
                <h2
                  key={key}
                  id={block.id}
                  className="scroll-mt-24 border-b border-slate-200 pt-4 pb-2 text-lg font-semibold tracking-tight text-slate-900 sm:text-xl"
                >
                  {renderInlineNodes(block.children, key)}
                </h2>
              );
            }
            if (block.level === 3) {
              return (
                <h3
                  key={key}
                  id={block.id}
                  className="scroll-mt-24 pt-2 text-base font-semibold text-slate-900"
                >
                  {renderInlineNodes(block.children, key)}
                </h3>
              );
            }
            return (
              <h4
                key={key}
                id={block.id}
                className="scroll-mt-24 pt-1 text-sm font-semibold text-slate-800"
              >
                {renderInlineNodes(block.children, key)}
              </h4>
            );
          }

          case 'paragraph':
            return (
              <p key={key} className="leading-7 text-slate-700">
                {renderInlineNodes(block.children, key)}
              </p>
            );

          case 'hr':
            return <hr key={key} className="my-6 border-slate-200" />;

          case 'blockquote':
            return (
              <blockquote
                key={key}
                className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-700"
              >
                <div className="space-y-1.5">
                  {block.children.map((lineNodes, lineIdx) => (
                    <p key={`${key}-q-${lineIdx}`}>{renderInlineNodes(lineNodes, `${key}-q-${lineIdx}`)}</p>
                  ))}
                </div>
              </blockquote>
            );

          case 'code':
            return (
              <div
                key={key}
                className="overflow-hidden rounded-lg border border-slate-200 bg-slate-900 text-slate-100"
              >
                <div className="flex items-center justify-between border-b border-slate-800 bg-slate-950/60 px-4 py-2">
                  <span className="font-mono text-xs font-medium text-slate-400">
                    {block.language}
                  </span>
                </div>
                <pre className="overflow-x-auto p-4 font-mono text-[13px] leading-6 text-slate-100 tabular-nums">
                  <code>{block.content}</code>
                </pre>
              </div>
            );

          case 'list': {
            const hasTasks = block.items.some((item) => typeof item.checked === 'boolean');
            if (block.ordered) {
              return (
                <ol key={key} className="list-decimal space-y-2 pl-6 marker:font-mono marker:text-slate-400">
                  {block.items.map((item, itemIdx) => (
                    <li key={`${key}-li-${itemIdx}`} className="pl-1 leading-7 text-slate-700">
                      {renderInlineNodes(item.children, `${key}-li-${itemIdx}`)}
                    </li>
                  ))}
                </ol>
              );
            }
            if (hasTasks) {
              return (
                <ul key={key} className="space-y-2.5 pl-1">
                  {block.items.map((item, itemIdx) => (
                    <li
                      key={`${key}-task-${itemIdx}`}
                      className="flex items-start gap-2.5 leading-7 text-slate-700"
                    >
                      {item.checked ? (
                        <CheckSquare
                          aria-hidden="true"
                          className="mt-1.5 h-4 w-4 shrink-0 text-emerald-600"
                        />
                      ) : (
                        <Square
                          aria-hidden="true"
                          className="mt-1.5 h-4 w-4 shrink-0 text-slate-400"
                        />
                      )}
                      <span className={item.checked ? 'text-slate-900' : 'text-slate-700'}>
                        {renderInlineNodes(item.children, `${key}-task-${itemIdx}`)}
                      </span>
                    </li>
                  ))}
                </ul>
              );
            }
            return (
              <ul key={key} className="list-disc space-y-2 pl-6 marker:text-slate-400">
                {block.items.map((item, itemIdx) => (
                  <li key={`${key}-ul-${itemIdx}`} className="pl-1 leading-7 text-slate-700">
                    {renderInlineNodes(item.children, `${key}-ul-${itemIdx}`)}
                  </li>
                ))}
              </ul>
            );
          }

          case 'table':
            return (
              <div
                key={key}
                className="overflow-x-auto rounded-lg border border-slate-200 bg-white"
              >
                <table className="w-full min-w-[520px] border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50">
                      {block.headers.map((headerCell, cellIdx) => (
                        <th
                          key={`${key}-th-${cellIdx}`}
                          className={`px-4 py-2.5 text-xs font-semibold text-slate-700 ${alignmentClass(
                            block.alignments[cellIdx]
                          )}`}
                        >
                          {renderInlineNodes(headerCell, `${key}-th-${cellIdx}`)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {block.rows.map((row, rowIdx) => (
                      <tr
                        key={`${key}-tr-${rowIdx}`}
                        className="transition-colors hover:bg-slate-50/70"
                      >
                        {row.map((cell, cellIdx) => (
                          <td
                            key={`${key}-td-${rowIdx}-${cellIdx}`}
                            className={`px-4 py-3 align-top text-slate-700 ${alignmentClass(
                              block.alignments[cellIdx]
                            )}`}
                          >
                            {renderInlineNodes(cell, `${key}-td-${rowIdx}-${cellIdx}`)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );

          default:
            return null;
        }
      })}
    </div>
  );
}
