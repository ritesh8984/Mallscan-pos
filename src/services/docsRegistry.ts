import prdRaw from '../../docs/PRD.md?raw';
import requirementsRaw from '../../docs/Requirements.md?raw';
import architectureRaw from '../../docs/Architecture.md?raw';
import designRaw from '../../docs/Design.md?raw';
import rulesRaw from '../../docs/Rules.md?raw';
import phasesRaw from '../../docs/Phases.md?raw';
import memoryRaw from '../../docs/Memory.md?raw';

export interface BlueprintDoc {
  id: string;
  index: string;
  filename: string;
  title: string;
  summary: string;
  content: string;
}

export const BLUEPRINT_DOCS: readonly BlueprintDoc[] = [
  {
    id: 'prd',
    index: '01',
    filename: 'PRD.md',
    title: 'Product Requirements',
    summary: 'Goals, MVP scope, user stories & metrics',
    content: prdRaw,
  },
  {
    id: 'requirements',
    index: '02',
    filename: 'Requirements.md',
    title: 'Software Requirements',
    summary: 'FR-01 to FR-20, data schemas & validations',
    content: requirementsRaw,
  },
  {
    id: 'architecture',
    index: '03',
    filename: 'Architecture.md',
    title: 'System Architecture',
    summary: 'Tech stack, folder map, data flow & APIs',
    content: architectureRaw,
  },
  {
    id: 'design',
    index: '04',
    filename: 'Design.md',
    title: 'UI/UX Design Spec',
    summary: 'Palette, typography, layouts & states',
    content: designRaw,
  },
  {
    id: 'rules',
    index: '05',
    filename: 'Rules.md',
    title: 'Engineering Rules',
    summary: 'Approved libraries, security & guardrails',
    content: rulesRaw,
  },
  {
    id: 'phases',
    index: '06',
    filename: 'Phases.md',
    title: 'Implementation Phases',
    summary: '5-phase build roadmap & Definition of Done',
    content: phasesRaw,
  },
  {
    id: 'memory',
    index: '07',
    filename: 'Memory.md',
    title: 'Project Memory',
    summary: 'Context ledger, file map & phase status',
    content: memoryRaw,
  },
] as const;
