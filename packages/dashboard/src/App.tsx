import { useEffect, useMemo, useState } from 'react';
import ReactFlow, { Background, Controls, type Edge, type Node } from 'reactflow';
import { createTranslator, detectInitialLocale, type Locale } from './i18n';
import { buildMarkdownReport } from './markdown';
import { compareBundles, diffEvidence } from './snapshot';

type RunStatus = 'pending' | 'running' | 'completed' | 'failed' | 'cancelled' | 'warning';
type Severity = 'low' | 'medium' | 'high' | 'critical';
type TabId = 'autopsy' | 'evidence' | 'replay' | 'causality' | 'memory' | 'rules' | 'export' | 'compare';

type EventItem = {
  id: string;
  run_id: string;
  parent_event_id?: string;
  timestamp: string;
  agent_id: string;
  event_type: string;
  name?: string;
  status: RunStatus;
  step_index?: number;
  reasoning_summary?: string;
  payload: Record<string, unknown>;
  metadata: Record<string, unknown>;
};

type RunRecord = {
  id: string;
  agent_id: string;
  agent_name?: string;
  status: RunStatus;
  source: string;
  started_at: string;
  ended_at?: string;
  metadata: Record<string, unknown>;
};

type EvidenceLink = {
  event_id: string;
  role: 'source' | 'influence' | 'decision' | 'action' | 'failure' | 'recovery';
  causal_weight: number;
  explanation: string;
};

type MemoryToxicologyFinding = {
  memory_event_id: string;
  toxicity_type: 'stale' | 'contradictory' | 'irrelevant' | 'unused' | 'overweighted';
  toxicity_score: number;
  contaminated_decision_event_id?: string;
  explanation: string;
};

type PreventiveRule = {
  rule_id: string;
  title: string;
  rule: string;
  trigger: string;
  required_action: string;
  severity: Severity;
  export_format: 'json' | 'yaml' | 'text';
};

type RiskSignal = {
  signal_id: string;
  label: string;
  severity: Severity;
  evidence_event_ids: string[];
  explanation: string;
};

type DiagnosisReport = {
  case_id?: string;
  verdict?: 'success' | 'failure' | 'partial' | 'unknown';
  summary: string;
  executive_summary?: string;
  what_happened: string;
  why_it_happened: string;
  deviation_point: string | null;
  failure_cause: string | null;
  prevention_rule: string | null;
  root_cause?: string;
  first_anomaly_event_id?: string;
  fatal_decision_event_id?: string;
  contributing_factors?: string[];
  evidence_chain?: EvidenceLink[];
  memory_toxicology?: MemoryToxicologyFinding[];
  preventive_rules?: PreventiveRule[];
  risk_signals?: RiskSignal[];
  trust_score?: number;
  risk_score?: number;
  useless_tools: Array<{ tool_name: string; reason: string }>;
  misleading_memories: Array<{ memory_key: string; reason: string }>;
  recommendations: string[];
  generated_by: string;
  confidence: number;
};

type RunListItem = {
  run: RunRecord;
  stats: {
    event_count: number;
    tool_calls: number;
    memory_reads: number;
    errors: number;
    total_cost_usd: number;
    total_input_tokens: number;
    total_output_tokens: number;
  };
  diagnosis_summary: string | null;
};

type RunBundle = {
  run: RunRecord;
  events: EventItem[];
  diagnosis: DiagnosisReport | null;
};

const API_BASE = import.meta.env.VITE_APO_API_BASE ?? 'http://127.0.0.1:4000';
const STATUS_FILTERS: Array<'all' | RunStatus> = ['all', 'failed', 'running', 'completed', 'warning'];

const tabs: Array<{ id: TabId }> = [
  { id: 'autopsy' },
  { id: 'evidence' },
  { id: 'replay' },
  { id: 'causality' },
  { id: 'memory' },
  { id: 'rules' },
  { id: 'export' },
  { id: 'compare' }
];

function panelTitle(status: RunStatus) {
  switch (status) {
    case 'failed':
      return 'border-rose-400/40 bg-rose-500/10 text-rose-100';
    case 'completed':
      return 'border-emerald-400/40 bg-emerald-500/10 text-emerald-100';
    case 'running':
      return 'border-cyan-400/40 bg-cyan-500/10 text-cyan-100';
    default:
      return 'border-white/15 bg-white/5 text-slate-100';
  }
}

function severityTone(severity: Severity = 'medium') {
  switch (severity) {
    case 'critical': return 'border-rose-300/40 bg-rose-500/15 text-rose-50';
    case 'high': return 'border-orange-300/40 bg-orange-500/15 text-orange-50';
    case 'medium': return 'border-amber-300/40 bg-amber-500/15 text-amber-50';
    default: return 'border-emerald-300/40 bg-emerald-500/15 text-emerald-50';
  }
}

function jsonPreview(value: unknown) {
  return JSON.stringify(value, null, 2);
}

function formatTime(value: string) {
  return new Intl.DateTimeFormat('es', { hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(new Date(value));
}

function eventTone(event: EventItem, active = false) {
  if (active) return 'timeline-active';
  if (event.status === 'failed' || event.event_type === 'error.raised') return 'timeline-failed';
  if (event.event_type === 'decision.made') return 'timeline-decision';
  if (event.event_type === 'memory.read') return 'timeline-memory';
  if (event.event_type === 'tool.call') return 'timeline-tool';
  return 'timeline-neutral';
}

function fallbackEvidenceChain(events: EventItem[]): EvidenceLink[] {
  return events.map((event) => ({
    event_id: event.id,
    role: event.event_type === 'memory.read' ? 'influence' : event.event_type === 'decision.made' ? 'decision' : event.event_type === 'tool.call' ? 'action' : event.status === 'failed' ? 'failure' : 'source',
    causal_weight: event.status === 'failed' ? 0.9 : 0.5,
    explanation: event.reasoning_summary ?? `${event.event_type} evidence item.`
  }));
}

function factsUntil(events: EventItem[], index: number) {
  const frame = events.slice(0, index + 1);
  return {
    knownFacts: frame.map((event) => event.reasoning_summary).filter(Boolean).slice(-3) as string[],
    activeMemories: frame.filter((event) => event.event_type === 'memory.read').map((event) => String(event.payload.memory_key ?? event.id)),
    assumptions: frame.filter((event) => event.event_type === 'decision.made').map((event) => String(event.payload.decision ?? event.payload.selected_option ?? 'decision without explicit option')),
    risk: Math.min(100, frame.filter((event) => event.status === 'failed' || event.event_type === 'error.raised').length * 30 + frame.filter((event) => event.event_type === 'memory.read').length * 10)
  };
}

export function App() {
  const [runs, setRuns] = useState<RunListItem[]>([]);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [bundle, setBundle] = useState<RunBundle | null>(null);
  const [loading, setLoading] = useState(true);
  const [bundleLoading, setBundleLoading] = useState(false);
  const [runsError, setRunsError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | RunStatus>('all');
  const [activeTab, setActiveTab] = useState<TabId>('autopsy');
  const [replayIndex, setReplayIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [locale, setLocale] = useState<Locale>(() => detectInitialLocale());
  const t = useMemo(() => createTranslator(locale), [locale]);
  const [copyToast, setCopyToast] = useState<string | null>(null);
  useEffect(() => {
    if (!copyToast) return;
    const timer = window.setTimeout(() => setCopyToast(null), 2000);
    return () => window.clearTimeout(timer);
  }, [copyToast]);

  const [compareWithRunId, setCompareWithRunId] = useState<string | null>(null);
  const [compareBundle, setCompareBundle] = useState<RunBundle | null>(null);
  const [compareLoading, setCompareLoading] = useState(false);

  useEffect(() => {
    if (activeTab !== 'compare' || !selectedRunId) {
      setCompareWithRunId(null);
      setCompareBundle(null);
      return;
    }
    setCompareWithRunId(null);
    setCompareBundle(null);
  }, [activeTab, selectedRunId]);

  useEffect(() => {
    if (!compareWithRunId || compareWithRunId === selectedRunId) {
      setCompareBundle(null);
      return;
    }
    let active = true;
    setCompareLoading(true);
    (async () => {
      try {
        const response = await fetch(`${API_BASE}/v1/runs/${compareWithRunId}`);
        if (!response.ok) throw new Error(`API ${response.status}`);
        const data = (await response.json()) as RunBundle;
        if (active) setCompareBundle(data);
      } catch {
        if (active) setCompareBundle(null);
      } finally {
        if (active) setCompareLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [compareWithRunId, selectedRunId]);

  useEffect(() => {
    let active = true;
    async function loadRuns() {
      try {
        const response = await fetch(`${API_BASE}/v1/runs`);
        if (!response.ok) throw new Error(`APO API responded ${response.status}`);
        const data = (await response.json()) as { items: RunListItem[] };
        if (!active) return;
        setRuns(data.items);
        setRunsError(null);
        setSelectedRunId((current) => current ?? data.items[0]?.run.id ?? null);
      } catch (error) {
        if (!active) return;
        setRunsError(error instanceof Error ? error.message : 'Error desconocido');
      } finally {
        if (active) setLoading(false);
      }
    }
    void loadRuns();
    const timer = window.setInterval(() => void loadRuns(), 4000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    if (!selectedRunId) return;
    let active = true;
    async function loadBundle() {
      setBundleLoading(true);
      try {
        const response = await fetch(`${API_BASE}/v1/runs/${selectedRunId}`);
        if (!response.ok) throw new Error(`Case API responded ${response.status}`);
        const data = (await response.json()) as RunBundle;
        if (!active) return;
        setBundle(data);
        setReplayIndex(0);
        setRunsError(null);
      } catch (error) {
        if (!active) return;
        setRunsError(error instanceof Error ? error.message : 'Error cargando Case');
      } finally {
        if (active) setBundleLoading(false);
      }
    }
    void loadBundle();
    const timer = window.setInterval(() => void loadBundle(), 4000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [selectedRunId]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    window.localStorage?.setItem('apo.locale', locale);
  }, [locale]);

  useEffect(() => {
    if (!playing || !bundle?.events.length) return;
    const timer = window.setInterval(() => {
      setReplayIndex((current) => {
        if (current >= bundle.events.length - 1) {
          setPlaying(false);
          return current;
        }
        return current + 1;
      });
    }, 900);
    return () => window.clearInterval(timer);
  }, [playing, bundle?.events.length]);

  const events = bundle?.events ?? [];
  const filteredRuns = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();
    return runs.filter((item) => {
      const matchesStatus = statusFilter === 'all' || item.run.status === statusFilter;
      const searchable = [item.run.id, item.run.agent_id, item.run.agent_name, item.run.source, item.diagnosis_summary]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return matchesStatus && (!normalizedQuery || searchable.includes(normalizedQuery));
    });
  }, [query, runs, statusFilter]);
  const diagnosis = bundle?.diagnosis ?? null;
  const evidenceChain = diagnosis?.evidence_chain?.length ? diagnosis.evidence_chain : fallbackEvidenceChain(events);
  const currentEvent = events[replayIndex] ?? null;
  const frameState = factsUntil(events, replayIndex);
  const memoryReads = events.filter((event) => event.event_type === 'memory.read');
  const errors = events.filter((event) => event.event_type === 'error.raised' || event.status === 'failed');
  const totals = useMemo(() => events.reduce((acc, event) => {
    const usage = (event.payload.token_usage ?? event.payload) as Record<string, unknown>;
    acc.cost += typeof usage.cost_usd === 'number' ? usage.cost_usd : 0;
    acc.input += typeof usage.input_tokens === 'number' ? usage.input_tokens : 0;
    acc.output += typeof usage.output_tokens === 'number' ? usage.output_tokens : 0;
    return acc;
  }, { cost: 0, input: 0, output: 0 }), [events]);

  const expensiveTools = useMemo(() => events
    .filter((event) => event.event_type === 'tool.call')
    .map((event) => {
      const usage = (event.payload.token_usage ?? event.payload) as Record<string, unknown>;
      const cost = typeof usage.cost_usd === 'number' ? usage.cost_usd : 0;
      return { event, cost };
    })
    .filter((entry) => entry.cost > 0)
    .sort((a, b) => b.cost - a.cost)
    .slice(0, 3), [events]);

  const wastedEvents = useMemo(() => {
    const repeated = new Set<string>();
    const lastOutputs = new Map<string, string>();
    for (const event of events) {
      if (event.event_type !== 'tool.call') continue;
      const name = String(event.payload.tool_name ?? event.name ?? '');
      const output = String(event.payload.result_preview ?? event.payload.message ?? '');
      const prev = lastOutputs.get(name);
      if (prev && output && (prev === output || prev.includes(output) || output.includes(prev))) {
        repeated.add(event.id);
      }
      if (output) lastOutputs.set(name, output);
    }
    const decisions = events.filter((event) => event.event_type === 'decision.made');
    const useless = events.filter((event) => event.event_type === 'tool.call' && event.status !== 'failed')
      .filter((event) => {
        const name = String(event.payload.tool_name ?? event.name ?? '').toLowerCase();
        const readLike = ['clone', 'search', 'read', 'fetch', 'stat', 'ls', 'preview', 'sleep', 'noop'].some((t) => name.includes(t));
        return readLike && !decisions.some((decision) => JSON.stringify(decision.payload).toLowerCase().includes(name));
      });
    const unused = events.filter((event) => event.event_type === 'memory.read')
      .filter((event) => !decisions.some((decision) => decision.parent_event_id === event.id || JSON.stringify(decision.payload).toLowerCase().includes(String(event.payload.memory_key ?? '').toLowerCase())));
    return new Set([...repeated, ...useless.map((e) => e.id), ...unused.map((e) => e.id)]);
  }, [events]);

  const wastedRatio = events.length === 0 ? 0 : Math.round((wastedEvents.size / events.length) * 100);
  const efficiencyScore = Math.max(0, Math.min(100, 100 - wastedRatio));

  const eventToolName = (event: EventItem) => String(event.payload.tool_name ?? event.name ?? 'unknown-tool');

  const selectedIndex = selectedRunId ? filteredRuns.findIndex((item) => item.run.id === selectedRunId) : -1;
  const goToPrev = () => {
    if (selectedIndex > 0) setSelectedRunId(filteredRuns[selectedIndex - 1].run.id);
  };
  const goToNext = () => {
    if (selectedIndex >= 0 && selectedIndex < filteredRuns.length - 1) setSelectedRunId(filteredRuns[selectedIndex + 1].run.id);
  };

  const flow = useMemo(() => {
    const activeEvidenceIds = new Set(evidenceChain.map((item) => item.event_id));
    const STAGE_Y: Record<string, number> = {
      'memory.read': 20,
      'decision.made': 120,
      'tool.call': 230,
      'error.raised': 340,
      'run.end': 440,
      'run.start': 20,
      'step.start': 20,
      'step.end': 440,
      'cost.updated': 340,
      'message': 230,
      'subagent.spawned': 120,
      'subagent.completed': 340
    };
    const stageColors: Record<string, string> = {
      'memory.read': 'rgba(251,191,36,0.18)',
      'decision.made': 'rgba(34,211,238,0.18)',
      'tool.call': 'rgba(167,139,250,0.18)',
      'error.raised': 'rgba(244,63,94,0.18)',
      'run.end': 'rgba(15,23,42,0.92)'
    };
    const stageCounts: Record<string, number> = {};
    const nodes: Node[] = events.map((event) => {
      const isActive = event.id === currentEvent?.id;
      const isEvidence = activeEvidenceIds.has(event.id);
      const stage = event.event_type;
      const count = stageCounts[stage] = (stageCounts[stage] ?? 0) + 1;
      const stageY = STAGE_Y[stage] ?? 115;
      return {
        id: event.id,
        position: { x: count * 170 - 120, y: stageY },
        data: { label: `${event.event_type}\n${isEvidence ? 'evidence' : event.status}` },
        style: {
          width: 150,
          borderRadius: 16,
          border: isActive ? '2px solid #67e8f9' : isEvidence ? '1px solid rgba(251,191,36,0.8)' : '1px solid rgba(255,255,255,0.12)',
          background: isActive ? 'rgba(8,145,178,0.35)' : stageColors[stage] ?? (event.status === 'failed' ? 'rgba(244,63,94,0.18)' : 'rgba(15,23,42,0.92)'),
          color: '#e5eefb',
          fontSize: 11,
          whiteSpace: 'pre-line'
        }
      };
    });
    const edges: Edge[] = events.filter((event) => event.parent_event_id).map((event) => ({
      id: `${event.parent_event_id}-${event.id}`,
      source: event.parent_event_id!,
      target: event.id,
      animated: event.id === currentEvent?.id || evidenceChain.some((item) => item.event_id === event.id)
    }));
    return { nodes, edges };
  }, [events, currentEvent?.id, evidenceChain]);

  return (
    <div className="min-h-screen overflow-x-hidden px-4 py-5 text-slate-100 sm:px-5 sm:py-6">
      <div className="pointer-events-none fixed inset-0 -z-10 overflow-hidden">
        <div className="absolute left-[-12rem] top-[-10rem] h-96 w-96 rounded-full bg-cyan-500/20 blur-3xl" />
        <div className="absolute right-[-10rem] top-24 h-[30rem] w-[30rem] rounded-full bg-rose-500/10 blur-3xl" />
      </div>
      <div className="mx-auto grid min-w-0 max-w-[1600px] gap-4 xl:grid-cols-[340px_minmax(0,1fr)]">
        <aside className="card max-h-[30rem] min-w-0 overflow-hidden p-4 xl:sticky xl:top-5 xl:max-h-[calc(100vh-2.5rem)]">
          <div className="mb-4 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-xs uppercase tracking-[0.35em] text-cyan-200">APO</div>
              <h1 className="mt-2 text-2xl font-semibold leading-tight sm:text-3xl xl:text-2xl">{t('lab.title')}</h1>
              <p className="mt-2 text-xs text-slate-400">{t('lab.tagline')}</p>
            </div>
            <div className="flex shrink-0 flex-col items-end gap-2">
              <span className="badge">{t('sidebar.cases')}</span>
              <button
                type="button"
                onClick={() => setLocale(locale === 'en' ? 'es' : 'en')}
                className="rounded-full border border-white/10 bg-white/5 px-2 py-1 text-[10px] uppercase tracking-[0.18em] text-slate-300 transition hover:bg-white/10"
                aria-label={t('lang.label')}
              >
                {locale === 'en' ? 'ES' : 'EN'}
              </button>
            </div>
          </div>
          <div className="mb-3 flex items-center justify-between gap-2">
            <div className="text-[10px] uppercase tracking-[0.18em] text-slate-400">{selectedRunId && filteredRuns.length > 0 ? t('nav.counter', { current: selectedIndex + 1, total: filteredRuns.length }) : ''}</div>
            <div className="flex shrink-0 gap-2">
              <button type="button" onClick={goToPrev} disabled={selectedIndex <= 0} className="rounded-full border border-white/10 bg-white/5 px-2 py-1 text-[10px] uppercase tracking-[0.18em] text-slate-300 transition hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-30">‹ {t('nav.prev')}</button>
              <button type="button" onClick={goToNext} disabled={selectedIndex < 0 || selectedIndex >= filteredRuns.length - 1} className="rounded-full border border-white/10 bg-white/5 px-2 py-1 text-[10px] uppercase tracking-[0.18em] text-slate-300 transition hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-30">{t('nav.next')} ›</button>
            </div>
          </div>
          <div className="mb-3 space-y-2">
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t('sidebar.search')}
              className="w-full rounded-2xl border border-white/10 bg-slate-950/60 px-3 py-2 text-sm text-slate-100 outline-none transition placeholder:text-slate-500 focus:border-cyan-300/60"
            />
            <div className="custom-scroll flex gap-2 overflow-x-auto pb-1">
              {STATUS_FILTERS.map((status) => (
                <button
                  key={status}
                  type="button"
                  onClick={() => setStatusFilter(status)}
                  className={`shrink-0 rounded-full border px-3 py-1 text-[10px] uppercase tracking-[0.18em] transition ${statusFilter === status ? 'border-cyan-300 bg-cyan-300 text-slate-950' : 'border-white/10 bg-white/5 text-slate-300 hover:bg-white/10'}`}
                >
                  {status}
                </button>
              ))}
            </div>
          </div>
          <div className="custom-scroll max-h-[18rem] space-y-3 overflow-auto pr-1 xl:max-h-[calc(100vh-17rem)]">
            {loading && <div className="text-sm text-slate-300">{t('sidebar.loading')}</div>}
            {runsError && <div className="rounded-2xl border border-rose-300/30 bg-rose-500/10 p-3 text-sm text-rose-50"><div className="font-semibold">{t('sidebar.error.title')}</div><div className="mt-1 text-xs text-rose-100/80">{t('sidebar.error.hint', { base: API_BASE })}</div><div className="mt-2 break-all text-[11px] text-rose-100/60">{runsError}</div></div>}
            {!loading && !runsError && runs.length === 0 && <div className="rounded-2xl border border-white/10 bg-white/5 p-4 text-sm text-slate-300">{t('sidebar.empty.all')}</div>}
            {!loading && !runsError && runs.length > 0 && filteredRuns.length === 0 && <div className="rounded-2xl border border-white/10 bg-white/5 p-4 text-sm text-slate-300">{t('sidebar.empty.filter')}</div>}
            {filteredRuns.map((item) => <button key={item.run.id} type="button" onClick={() => setSelectedRunId(item.run.id)} className={`w-full min-w-0 rounded-2xl border px-4 py-3 text-left transition ${item.run.id === selectedRunId ? panelTitle(item.run.status) : 'border-white/10 bg-slate-950/40 hover:bg-white/10'}`}><div className="flex items-start justify-between gap-3"><div className="min-w-0"><div className="text-sm font-semibold">{item.run.agent_name ?? item.run.agent_id}</div><div className="mt-1 break-all text-xs text-slate-300">{t('sidebar.case.id', { id: item.run.id })}</div></div><span className="badge shrink-0">{item.run.status}</span></div><div className="mt-3 grid grid-cols-2 gap-2 text-xs text-slate-300"><div>{t('sidebar.stats.evidence', { n: item.stats.event_count })}</div><div>{t('sidebar.stats.errors', { n: item.stats.errors })}</div><div>{t('sidebar.stats.tools', { n: item.stats.tool_calls })}</div><div>{t('sidebar.stats.memory', { n: item.stats.memory_reads })}</div></div>{item.diagnosis_summary && <p className="clamp-2 mt-3 text-xs text-slate-200">{item.diagnosis_summary}</p>}</button>)}
          </div>
        </aside>
        <main className="min-w-0 space-y-4">
          {bundle ? <>
            <section className="card p-5">
              <div className="flex flex-wrap items-center gap-3"><span className="badge">{bundle.run.status}</span><span className="badge">{bundle.run.source}</span><span className="badge">{bundle.run.agent_name ?? bundle.run.agent_id}</span></div>
              <div className="mt-4 flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between"><div><div className="text-xs uppercase tracking-[0.3em] text-slate-400">{t('case.selected')}</div><h2 className="mt-2 break-all text-3xl font-semibold">{bundle.run.id}</h2><p className="mt-2 max-w-3xl text-sm text-slate-300">{t('lab.subtitle')}</p></div><div className="grid grid-cols-3 gap-2 text-center"><div className="rounded-2xl border border-cyan-300/20 bg-cyan-400/10 px-3 py-3"><div className="text-[10px] uppercase tracking-[0.2em] text-cyan-100">{t('case.trust')}</div><div className="text-2xl font-semibold">{diagnosis?.trust_score ?? Math.max(0, 100 - errors.length * 20)}</div></div><div className="rounded-2xl border border-rose-300/20 bg-rose-500/10 px-3 py-3"><div className="text-[10px] uppercase tracking-[0.2em] text-rose-100">{t('case.risk')}</div><div className="text-2xl font-semibold">{diagnosis?.risk_score ?? Math.min(100, errors.length * 30)}</div></div><div className="rounded-2xl border border-white/10 bg-slate-950/40 px-3 py-3"><div className="text-[10px] uppercase tracking-[0.2em] text-slate-400">{t('case.confidence')}</div><div className="text-2xl font-semibold">{Math.round((diagnosis?.confidence ?? 0) * 100)}%</div></div></div></div>
              <div className="mt-5 grid gap-3 md:grid-cols-4"><div className="card p-4"><div className="text-xs text-slate-400">{t('case.evidence')}</div><div className="mt-2 text-2xl font-semibold">{events.length}</div></div><div className="card p-4"><div className="text-xs text-slate-400">{t('case.evidenceChain')}</div><div className="mt-2 text-2xl font-semibold">{evidenceChain.length}</div></div><div className="card p-4"><div className="text-xs text-slate-400">{t('case.riskSignals')}</div><div className="mt-2 text-2xl font-semibold">{diagnosis?.risk_signals?.length ?? errors.length}</div></div><div className="card p-4"><div className="text-xs text-slate-400">{t('case.costTokens')}</div><div className="mt-2 text-sm font-semibold">${totals.cost.toFixed(4)} · {totals.input}/{totals.output}</div></div></div>
            </section>
            <nav className="card flex gap-2 overflow-x-auto p-2">{tabs.map((tab) => <button key={tab.id} type="button" onClick={() => setActiveTab(tab.id)} className={`shrink-0 rounded-full px-4 py-2 text-sm font-semibold transition ${activeTab === tab.id ? 'bg-cyan-300 text-slate-950' : 'bg-white/5 text-slate-200 hover:bg-white/10'}`}>{t(`tab.${tab.id}`)}</button>)}</nav>
            {bundleLoading && <section className="card p-4 text-sm text-slate-300">{t('export.refreshing')}</section>}
            {activeTab === 'autopsy' && <section className="card p-5"><h3 className="text-xl font-semibold">{t('autopsy.title')}</h3><div className="mt-4 grid gap-4 lg:grid-cols-[1.2fr_0.8fr]"><div className="rounded-3xl border border-cyan-300/20 bg-cyan-400/10 p-4"><div className="text-xs uppercase tracking-[0.25em] text-cyan-100">{t('autopsy.executive')}</div><p className="mt-3 text-lg font-semibold text-white">{diagnosis?.executive_summary ?? diagnosis?.summary ?? t('autopsy.executive.empty')}</p><div className="mt-4 text-sm text-cyan-50/80"><strong>{t('autopsy.root')}:</strong> {diagnosis?.root_cause ?? diagnosis?.failure_cause ?? t('common.na')}</div></div><div className="space-y-3 text-sm"><div className="rounded-2xl border border-white/10 bg-slate-950/40 p-3"><strong>{t('autopsy.verdict')}:</strong> {diagnosis?.verdict ?? bundle.run.status}</div><div className="rounded-2xl border border-white/10 bg-slate-950/40 p-3"><strong>{t('autopsy.anomaly')}:</strong> {diagnosis?.first_anomaly_event_id ?? t('common.na')}</div><div className="rounded-2xl border border-white/10 bg-slate-950/40 p-3"><strong>{t('autopsy.fatal')}:</strong> {diagnosis?.fatal_decision_event_id ?? diagnosis?.deviation_point ?? t('common.na')}</div></div></div>{(expensiveTools.length > 0 || typeof efficiencyScore === 'number') && <div className="mt-5 grid gap-3 lg:grid-cols-[0.9fr_1.1fr]"><div className="rounded-3xl border border-violet-300/20 bg-violet-500/10 p-4"><div className="text-xs uppercase tracking-[0.25em] text-violet-100">{t('autopsy.expensive')}</div><div className="mt-2 space-y-2">{expensiveTools.map((entry) => <div key={entry.event.id} className="flex items-center justify-between gap-3 text-sm"><span className="break-all font-semibold">{eventToolName(entry.event)}</span><span className="badge">${entry.cost.toFixed(4)}</span></div>)}</div></div><div className="rounded-3xl border border-emerald-300/20 bg-emerald-500/10 p-4"><div className="flex items-center justify-between"><div className="text-xs uppercase tracking-[0.25em] text-emerald-100">{t('autopsy.efficiency')}</div><div className="text-2xl font-semibold text-emerald-50">{efficiencyScore}/100</div></div><div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-emerald-950/60"><div className="h-full bg-emerald-400" style={{ width: `${efficiencyScore}%` }} /></div><div className="mt-3 text-xs text-emerald-50/80">{t('autopsy.wasted', { pct: wastedRatio })}</div></div></div>}<div className="mt-5"><h4 className="font-semibold">{t('autopsy.factors')}</h4><ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-slate-200">{(diagnosis?.contributing_factors?.length ? diagnosis.contributing_factors : [t('autopsy.factors.empty')]).map((factor) => <li key={factor}>{factor}</li>)}</ul></div><div className="mt-5"><h4 className="font-semibold">{t('autopsy.evidence')}</h4><div className="mt-2 grid gap-2 md:grid-cols-2">{evidenceChain.slice(0, 4).map((link) => <div key={`${link.event_id}-${link.role}`} className="rounded-2xl border border-white/10 bg-slate-950/40 p-3 text-sm"><div className="font-semibold">{link.role} · {link.event_id}</div><p className="mt-1 text-slate-300">{link.explanation}</p></div>)}</div></div></section>}
            {activeTab === 'evidence' && <section className="card p-5"><h3 className="text-xl font-semibold">{t('evidence.title')}</h3><p className="mt-2 text-sm text-slate-300">{t('evidence.subtitle')}</p><div className="mt-4 space-y-3">{evidenceChain.map((link, index) => <div key={`${link.event_id}-${index}`} className="timeline-item timeline-active"><div className="flex flex-wrap items-center justify-between gap-3"><div className="font-semibold">#{index + 1} {link.role} · {link.event_id}</div><span className="badge">{t('evidence.weight', { pct: Math.round(link.causal_weight * 100) })}</span></div><p className="mt-2 text-sm text-slate-200">{link.explanation}</p></div>)}</div></section>}
            {activeTab === 'replay' && <section className="card p-5"><div className="flex flex-wrap items-center justify-between gap-3"><div><h3 className="text-xl font-semibold">{t('replay.title')}</h3><p className="mt-2 text-sm text-slate-300">{t('replay.subtitle')}</p></div><div className="flex flex-wrap gap-2"><button className="badge" onClick={() => setPlaying(true)}>{t('replay.play')}</button><button className="badge" onClick={() => setPlaying(false)}>{t('replay.pause')}</button><button className="badge" onClick={() => setReplayIndex((value) => Math.max(0, value - 1))}>{t('replay.prev')}</button><button className="badge" onClick={() => setReplayIndex((value) => Math.min(events.length - 1, value + 1))}>{t('replay.next')}</button><button className="badge" onClick={() => { setReplayIndex(0); setPlaying(false); }}>{t('replay.reset')}</button></div></div><div className="mt-5 grid gap-4 lg:grid-cols-[1fr_1fr]"><div className="space-y-3">{events.map((event, index) => <button type="button" key={event.id} onClick={() => setReplayIndex(index)} className={`timeline-item block w-full text-left ${eventTone(event, index === replayIndex)}`}><div className="flex justify-between gap-2"><strong>{event.event_type}</strong><span>{formatTime(event.timestamp)}</span></div><p className="mt-1 text-sm text-slate-200">{event.reasoning_summary ?? event.id}</p></button>)}</div><div className="rounded-3xl border border-white/10 bg-slate-950/40 p-4"><h4 className="font-semibold">{t('replay.state')}</h4><div className="mt-3 text-sm text-slate-300"><strong>{t('replay.current')}:</strong> {currentEvent?.event_type ?? t('common.na')} · {currentEvent?.id ?? t('common.na')}</div><div className="mt-3"><strong>{t('replay.facts')}</strong><ul className="mt-1 list-disc pl-5 text-sm text-slate-300">{frameState.knownFacts.map((fact) => <li key={fact}>{fact}</li>)}</ul></div><div className="mt-3 text-sm"><strong>{t('replay.memories')}:</strong> {frameState.activeMemories.join(', ') || t('replay.memories.none')}</div><div className="mt-3 text-sm"><strong>{t('replay.assumptions')}:</strong> {frameState.assumptions.join(', ') || t('replay.memories.none')}</div><div className="mt-3 text-sm"><strong>{t('replay.risk')}:</strong> {frameState.risk}/100</div><pre className="mt-3 overflow-auto rounded-xl bg-black/30 p-3 text-xs text-slate-300">{jsonPreview(currentEvent?.payload ?? {})}</pre></div></div></section>}
            {activeTab === 'causality' && <section className="card p-5"><h3 className="text-xl font-semibold">{t('causality.title')}</h3><p className="mt-2 text-sm text-slate-300">{t('causality.subtitle')}</p><div className="mt-4 h-[480px] overflow-hidden rounded-2xl border border-white/10 bg-slate-950/40"><ReactFlow nodes={flow.nodes} edges={flow.edges} fitView fitViewOptions={{ padding: 0.2 }}><Background /><Controls /></ReactFlow></div><div className="mt-3 flex flex-wrap gap-2 text-[10px] uppercase tracking-[0.15em] text-slate-400"><span className="inline-flex items-center gap-1"><span className="inline-block h-2 w-2 rounded-full bg-amber-400" />{t('causality.legend.memory')}</span><span className="inline-flex items-center gap-1"><span className="inline-block h-2 w-2 rounded-full bg-cyan-400" />{t('causality.legend.decision')}</span><span className="inline-flex items-center gap-1"><span className="inline-block h-2 w-2 rounded-full bg-violet-400" />{t('causality.legend.tool')}</span><span className="inline-flex items-center gap-1"><span className="inline-block h-2 w-2 rounded-full bg-rose-400" />{t('causality.legend.error')}</span><span className="inline-flex items-center gap-1"><span className="inline-block h-2 w-2 rounded-full bg-slate-500" />{t('causality.legend.outcome')}</span></div></section>}
            {activeTab === 'memory' && <section className="card p-5"><h3 className="text-xl font-semibold">{t('memory.title')}</h3><p className="mt-2 text-sm text-slate-300">{t('memory.subtitle')}</p><div className="mt-4 grid gap-3 md:grid-cols-2">{(diagnosis?.memory_toxicology?.length ? diagnosis.memory_toxicology : memoryReads.map((memory) => ({ memory_event_id: memory.id, toxicity_type: 'unused' as const, toxicity_score: 20, contaminated_decision_event_id: undefined, explanation: t('memory.unused.fallback') }))).map((finding) => <div key={finding.memory_event_id} className="rounded-2xl border border-amber-300/20 bg-amber-500/10 p-4"><div className="flex justify-between gap-3"><strong>{finding.toxicity_type}</strong><span className="badge">{finding.toxicity_score}/100</span></div><div className="mt-2 break-all text-sm text-slate-300">{t('memory.evidence')}: {finding.memory_event_id}</div><div className="mt-1 break-all text-sm text-slate-300">{t('memory.contaminated')}: {finding.contaminated_decision_event_id ?? t('common.na')}</div><p className="mt-3 text-sm">{finding.explanation}</p></div>)}</div></section>}
            {activeTab === 'rules' && <section className="card p-5"><h3 className="text-xl font-semibold">{t('rules.title')}</h3><p className="mt-2 text-sm text-slate-300">{t('rules.subtitle')}</p><div className="mt-4 space-y-3">{(diagnosis?.preventive_rules?.length ? diagnosis.preventive_rules : []).map((rule) => <div key={rule.rule_id} className={`rounded-2xl border p-4 ${severityTone(rule.severity)}`}><div className="flex flex-wrap items-center justify-between gap-3"><h4 className="font-semibold">{rule.title}</h4><button type="button" className="rounded-full bg-white/15 px-3 py-1 text-xs" onClick={() => void navigator.clipboard?.writeText(JSON.stringify(rule, null, 2))}>{t('rules.copy')}</button></div><p className="mt-2 text-sm">{rule.rule}</p><div className="mt-2 text-xs opacity-85"><strong>{t('rules.trigger')}:</strong> {rule.trigger}</div><div className="mt-1 text-xs opacity-85"><strong>{t('rules.action')}:</strong> {rule.required_action}</div></div>)}{!diagnosis?.preventive_rules?.length && <div className="rounded-2xl border border-white/10 bg-white/5 p-4 text-sm text-slate-300">{t('rules.empty')}</div>}</div></section>}
            {activeTab === 'export' && <section className="card p-5"><h3 className="text-xl font-semibold">{t('export.title')}</h3><p className="mt-2 text-sm text-slate-300">{t('export.subtitle')}</p><div className="mt-4 flex flex-wrap gap-2"><a className="inline-flex rounded-full border border-cyan-300/30 bg-cyan-300/10 px-4 py-2 text-xs font-semibold uppercase tracking-[0.18em] text-cyan-50 transition hover:bg-cyan-300/20" href={`${API_BASE}/v1/cases/${encodeURIComponent(bundle.run.id)}/export`} target="_blank" rel="noreferrer">{t('export.autopsy.json')}</a><a className="inline-flex rounded-full border border-white/20 bg-white/10 px-4 py-2 text-xs font-semibold uppercase tracking-[0.18em] text-slate-100 transition hover:bg-white/20" href={`${API_BASE}/v1/runs/${encodeURIComponent(bundle.run.id)}/export`} target="_blank" rel="noreferrer">{t('export.legacy.json')}</a><button type="button" className="inline-flex rounded-full border border-emerald-300/30 bg-emerald-300/10 px-4 py-2 text-xs font-semibold uppercase tracking-[0.18em] text-emerald-50 transition hover:bg-emerald-300/20" onClick={() => { const md = buildMarkdownReport(bundle); void navigator.clipboard?.writeText(md); setCopyToast(t('export.copied')); }}>{t('export.markdown')}</button></div><pre className="mt-4 overflow-auto rounded-xl bg-black/30 p-3 text-xs text-slate-300">{jsonPreview({ case: bundle.run, evidence_count: events.length, autopsy: diagnosis, preventive_rules: diagnosis?.preventive_rules ?? [] })}</pre></section>}
            {activeTab === 'compare' && (() => {
              const comparisonPicks = filteredRuns.filter((item) => item.run.id !== selectedRunId);
              return (
                <section className="card p-5">
                  <h3 className="text-xl font-semibold">{t('compare.title')}</h3>
                  <p className="mt-2 text-sm text-slate-300">{t('compare.subtitle')}</p>
                  <div className="mt-4 flex flex-wrap items-center gap-3">
                    <span className="badge">{t('compare.column.a')}</span>
                    <span className="break-all text-sm text-slate-100">{bundle.run.id}</span>
                  </div>
                  <label className="mt-4 block text-xs uppercase tracking-[0.18em] text-slate-400">{t('compare.pick')}</label>
                  <select value={compareWithRunId ?? ''} onChange={(event) => setCompareWithRunId(event.target.value || null)} className="mt-2 w-full rounded-2xl border border-white/10 bg-slate-950/60 px-3 py-2 text-sm text-slate-100 outline-none focus:border-cyan-300/60">
                    <option value="">{t('compare.pick.none')}</option>
                    {comparisonPicks.map((item) => <option key={item.run.id} value={item.run.id}>{item.run.agent_name ?? item.run.agent_id} — {item.run.id}</option>)}
                  </select>
                  {compareLoading && <p className="mt-4 text-sm text-slate-300">{t('compare.loading')}</p>}
                  {compareBundle && bundle && (() => {
                    const cmp = compareBundles(bundle, compareBundle, t);
                    const diff = diffEvidence(bundle, compareBundle);
                    const verdictKey = cmp.verdict === 'A' ? 'compare.summary.a' : cmp.verdict === 'B' ? 'compare.summary.b' : cmp.verdict === 'tie' ? 'compare.summary.tie' : 'compare.summary.mixed';
                    const verdictTone = cmp.verdict === 'A' ? 'border-emerald-300/30 bg-emerald-500/10 text-emerald-50' : cmp.verdict === 'B' ? 'border-cyan-300/30 bg-cyan-400/10 text-cyan-50' : 'border-white/10 bg-white/5 text-slate-200';
                    return (
                      <div className="mt-5 space-y-5">
                        <div className={`rounded-2xl border p-4 text-sm font-semibold ${verdictTone}`}>{t(verdictKey)}</div>
                        <div className="grid gap-4 lg:grid-cols-3">
                          <div className="rounded-2xl border border-white/10 bg-slate-950/40 p-4"><div className="text-xs uppercase tracking-[0.18em] text-slate-400">{t('compare.column.a')}</div><div className="mt-1 break-all text-sm font-semibold">{bundle.run.id}</div><div className="mt-1 text-xs text-slate-400">{bundle.run.status}</div></div>
                          <div className="rounded-2xl border border-white/10 bg-slate-950/40 p-4 text-center"><div className="text-xs uppercase tracking-[0.18em] text-slate-400">{t('compare.title')}</div><div className="mt-2 text-2xl font-semibold">vs</div></div>
                          <div className="rounded-2xl border border-white/10 bg-slate-950/40 p-4"><div className="text-xs uppercase tracking-[0.18em] text-slate-400">{t('compare.column.b')}</div><div className="mt-1 break-all text-sm font-semibold">{compareBundle.run.id}</div><div className="mt-1 text-xs text-slate-400">{compareBundle.run.status}</div></div>
                        </div>
                        <div className="overflow-x-auto rounded-2xl border border-white/10 bg-slate-950/40"><table className="w-full text-sm"><thead><tr className="text-xs uppercase tracking-[0.18em] text-slate-400"><th className="px-4 py-2 text-left">Metric</th><th className="px-4 py-2 text-right">{t('compare.column.a')}</th><th className="px-4 py-2 text-right">{t('compare.column.b')}</th><th className="px-4 py-2 text-right">Δ</th></tr></thead><tbody>{cmp.metrics.map((metric) => { const tone = metric.direction === 'better' ? 'text-emerald-300' : metric.direction === 'worse' ? 'text-rose-300' : 'text-slate-300'; const sign = metric.delta !== null && metric.delta > 0 ? '+' : ''; return <tr key={metric.key} className="border-t border-white/5"><td className="px-4 py-2 text-left text-slate-200">{metric.label}</td><td className="px-4 py-2 text-right">{metric.aValue ?? '—'}</td><td className="px-4 py-2 text-right">{metric.bValue ?? '—'}</td><td className={`px-4 py-2 text-right ${tone}`}>{metric.delta === null ? '—' : `${sign}${typeof metric.delta === 'number' ? metric.delta : metric.delta}`}</td></tr>; })}</tbody></table></div>
                        <div className="grid gap-3 lg:grid-cols-3">
                          <div className="rounded-2xl border border-cyan-300/20 bg-cyan-400/10 p-4"><div className="text-xs uppercase tracking-[0.18em] text-cyan-100">{t('compare.evidence.shared')}</div><div className="mt-2 break-all text-sm text-slate-200">{diff.shared.length === 0 ? '—' : diff.shared.join(', ')}</div></div>
                          <div className="rounded-2xl border border-emerald-300/20 bg-emerald-500/10 p-4"><div className="text-xs uppercase tracking-[0.18em] text-emerald-100">{t('compare.evidence.added')}</div><div className="mt-2 break-all text-sm text-slate-200">{diff.added.length === 0 ? '—' : diff.added.join(', ')}</div></div>
                          <div className="rounded-2xl border border-rose-300/20 bg-rose-500/10 p-4"><div className="text-xs uppercase tracking-[0.18em] text-rose-100">{t('compare.evidence.removed')}</div><div className="mt-2 break-all text-sm text-slate-200">{diff.removed.length === 0 ? '—' : diff.removed.join(', ')}</div></div>
                        </div>
                        {diff.shared.length + diff.added.length + diff.removed.length === 0 && <p className="text-sm text-slate-300">{t('compare.diff.none')}</p>}
                      </div>
                    );
                  })()}
                </section>
              );
            })()}
          </> : <section className="card p-8 text-sm text-slate-300">{t('sidebar.empty.select')}</section>}
        </main>
      </div>
      {copyToast && <div role="status" aria-live="polite" className="pointer-events-none fixed bottom-6 left-1/2 z-50 -translate-x-1/2 rounded-full border border-emerald-300/30 bg-emerald-400/20 px-4 py-2 text-sm font-semibold text-emerald-50 shadow-lg backdrop-blur">{copyToast}</div>}
    </div>
  );
}
