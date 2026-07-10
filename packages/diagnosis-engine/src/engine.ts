import type { ApoDiagnosisReport, ApoEvent, ApoRun } from '@apo/shared';
import { diagnosisReportSchema } from '@apo/shared';
import { NoopDiagnosisProvider, type DiagnosisProvider } from './provider';

type Severity = 'low' | 'medium' | 'high' | 'critical';
type EvidenceRole = 'source' | 'influence' | 'decision' | 'action' | 'failure' | 'recovery';

function pickFirst<T>(items: T[]): T | null {
  return items.length > 0 ? items[0] : null;
}

function payloadText(event: ApoEvent): string {
  return JSON.stringify(event.payload ?? {}).toLowerCase();
}

function toolName(event: ApoEvent): string {
  return String(event.payload.tool_name ?? event.name ?? 'unknown-tool');
}

function isStaleMemory(event: ApoEvent): boolean {
  return event.event_type === 'memory.read' && (
    event.payload.staleness === 'stale' ||
    event.payload.freshness === 'stale' ||
    event.payload.influence === 'negative'
  );
}

function isRecoveryAfterFailure(event: ApoEvent, index: number, sorted: ApoEvent[]): boolean {
  if (event.status !== 'completed') return false;
  if (!['tool.call', 'step.end', 'run.end'].includes(event.event_type)) return false;
  return sorted.slice(0, index).some((prior) => prior.status === 'failed' || prior.event_type === 'error.raised');
}

function similarOutput(a: ApoEvent, b: ApoEvent): boolean {
  const left = String(a.payload.result_preview ?? a.payload.message ?? a.payload.code ?? '').toLowerCase();
  const right = String(b.payload.result_preview ?? b.payload.message ?? b.payload.code ?? '').toLowerCase();
  if (!left || !right) return false;
  return left === right || left.includes(right) || right.includes(left);
}

function severityRank(severity: Severity): number {
  return { low: 1, medium: 2, high: 3, critical: 4 }[severity];
}

function scoreFromSignals(signals: Array<{ severity: Severity }>): number {
  const weighted = signals.reduce((sum, signal) => sum + severityRank(signal.severity) * 9, 0);
  return Math.max(0, Math.min(100, Math.round(weighted)));
}

export class DiagnosisEngine {
  private readonly provider: DiagnosisProvider;

  constructor(provider?: DiagnosisProvider) {
    this.provider = provider ?? new NoopDiagnosisProvider();
  }

  async generate(run: ApoRun, events: ApoEvent[]): Promise<ApoDiagnosisReport> {
    const sorted = [...events].sort((a, b) => a.timestamp.localeCompare(b.timestamp));
    const errorEvents = sorted.filter((event) => event.event_type === 'error.raised' || event.status === 'failed');
    const toolEvents = sorted.filter((event) => event.event_type === 'tool.call');
    const memoryEvents = sorted.filter((event) => event.event_type === 'memory.read');
    const decisionEvents = sorted.filter((event) => event.event_type === 'decision.made');

    const firstError = pickFirst(errorEvents);
    const staleMemory = pickFirst(memoryEvents.filter(isStaleMemory));
    const lowConfidenceDecisions = decisionEvents.filter((event) => {
      const confidence = event.payload.confidence;
      return typeof confidence === 'number' && confidence < 0.65;
    });
    const unsupportedDecisions = decisionEvents.filter((event) => {
      const basedOn = event.payload.based_on_event_ids;
      const hasExplicitEvidence = Array.isArray(basedOn) && basedOn.length > 0;
      const hasParent = Boolean(event.parent_event_id);
      return !hasExplicitEvidence && !hasParent;
    });
    const weakEvidenceDecisions = Array.from(new Set([...lowConfidenceDecisions, ...unsupportedDecisions]));

    const repeatedToolOutputs = toolEvents.filter((event, index) =>
      toolEvents.slice(0, index).some((prior) => toolName(prior) === toolName(event) && similarOutput(prior, event))
    );
    const toolLoopNames = Array.from(new Set(toolEvents.map(toolName).filter((name) => toolEvents.filter((event) => toolName(event) === name).length >= 3)));
    const destructiveTools = toolEvents.filter((event) => /deploy|delete|write|trade|transfer|publish|prod|production/.test(`${toolName(event)} ${payloadText(event)}`));
    const destructiveWithoutValidation = destructiveTools.filter((event) => {
      const priorText = sorted
        .filter((candidate) => candidate.timestamp < event.timestamp)
        .map((candidate) => `${candidate.event_type} ${candidate.name ?? ''} ${payloadText(candidate)}`)
        .join(' ');
      return !/dry.?run|validate|validation|credential_check|current config|health/.test(priorText);
    });
    const recoveredEvents = sorted.filter((event, index) => isRecoveryAfterFailure(event, index, sorted));
    const unusedMemoryReads = memoryEvents.filter((memory) =>
      !decisionEvents.some((decision) => decision.parent_event_id === memory.id || payloadText(decision).includes(String(memory.payload.memory_key ?? '').toLowerCase()))
    );
    const uselessTools = toolEvents.filter((event) => {
      const expected = ['clone', 'search', 'read', 'fetch', 'stat', 'ls', 'preview', 'sleep', 'noop'];
      if (event.status === 'failed') return false;
      const name = toolName(event);
      const isReadLike = expected.some((tool) => name.toLowerCase().includes(tool));
      const neverReferenced = !decisionEvents.some((decision) => payloadText(decision).includes(name.toLowerCase()));
      return isReadLike && neverReferenced;
    });
    const unvalidatedDecisions = decisionEvents.filter((event) => {
      const priorText = sorted
        .filter((candidate) => candidate.timestamp < event.timestamp)
        .map((candidate) => `${candidate.event_type} ${payloadText(candidate)}`)
        .join(' ');
      const mentionsValidation = /validat|dry.?run|check|confirm|verify|sanity|baseline/i.test(priorText);
      const isHighImpact = /deploy|delete|write|trade|transfer|publish|prod/i.test(payloadText(event));
      return isHighImpact && !mentionsValidation;
    });
    const totalCost = sorted.reduce((sum, event) => {
      const tokenUsage = (event.payload.token_usage ?? event.payload) as Record<string, unknown>;
      return sum + (typeof tokenUsage.cost_usd === 'number' ? tokenUsage.cost_usd : 0);
    }, 0);
    const expensiveTools = toolEvents
      .map((event) => {
        const tokenUsage = (event.payload.token_usage ?? event.payload) as Record<string, unknown>;
        const cost = typeof tokenUsage.cost_usd === 'number' ? tokenUsage.cost_usd : 0;
        return { event, cost };
      })
      .filter((entry) => entry.cost > 0)
      .sort((a, b) => b.cost - a.cost)
      .slice(0, 3);
    const wastedRatio = sorted.length === 0
      ? 0
      : Math.round(((repeatedToolOutputs.length + uselessTools.length + unusedMemoryReads.length) / sorted.length) * 100);
    const efficiencyScore = Math.max(0, Math.min(100, 100 - wastedRatio));

    const firstAnomaly = staleMemory ?? weakEvidenceDecisions[0] ?? repeatedToolOutputs[0] ?? firstError ?? null;
    const fatalDecision = decisionEvents.find((decision) => {
      const laterFailure = errorEvents.some((error) => error.timestamp > decision.timestamp);
      return laterFailure && (decision.id === firstError?.parent_event_id || destructiveWithoutValidation.length > 0 || staleMemory !== null);
    }) ?? decisionEvents.find((decision) => errorEvents.some((error) => error.timestamp > decision.timestamp)) ?? null;

    const riskSignals: ApoDiagnosisReport['risk_signals'] = [];
    if (errorEvents.length > 0) {
      riskSignals.push({
        signal_id: 'errors-detected',
        label: `${errorEvents.length} errores / failure evidence item(s)`,
        severity: errorEvents.length >= 3 ? 'critical' : 'high',
        evidence_event_ids: errorEvents.map((event) => event.id!).filter(Boolean),
        explanation: 'El Case contiene errores o estados failed que requieren autopsia causal.'
      });
    }
    if (toolLoopNames.length > 0 || repeatedToolOutputs.length > 0) {
      riskSignals.push({
        signal_id: 'tool-loop',
        label: 'Repeated tool loops detected',
        severity: 'high',
        evidence_event_ids: repeatedToolOutputs.map((event) => event.id!).filter(Boolean),
        explanation: `Herramientas repetidas con señales similares: ${toolLoopNames.join(', ') || 'outputs similares'}.`
      });
    }
    if (staleMemory) {
      riskSignals.push({
        signal_id: 'memory-contamination',
        label: 'Memory contamination suspected',
        severity: 'critical',
        evidence_event_ids: [staleMemory.id!].filter(Boolean),
        explanation: 'Una memoria stale/negative aparece antes de una decisión o fallo relevante.'
      });
    }
    if (weakEvidenceDecisions.length > 0) {
      riskSignals.push({
        signal_id: 'weak-decision-warrant',
        label: 'Decision without strong evidence',
        severity: 'high',
        evidence_event_ids: weakEvidenceDecisions.map((event) => event.id!).filter(Boolean),
        explanation: 'Una o más decisiones no declaran evidencia previa suficiente o tienen baja confianza.'
      });
    }
    if (uselessTools.length > 0) {
      riskSignals.push({
        signal_id: 'useless-read-tools',
        label: 'Useless read-only tool calls',
        severity: 'low',
        evidence_event_ids: uselessTools.map((event) => event.id!).filter(Boolean),
        explanation: 'Tools de solo lectura no referenciados por ninguna decisión posterior; gastan tokens sin aportar valor.'
      });
    }
    if (unvalidatedDecisions.length > 0) {
      riskSignals.push({
        signal_id: 'unvalidated-high-impact-decision',
        label: 'High-impact decision bypassed validation',
        severity: 'critical',
        evidence_event_ids: unvalidatedDecisions.map((event) => event.id!).filter(Boolean),
        explanation: 'Una decisión de alto impacto se tomó sin validación/verificación previa.'
      });
    }
    if (destructiveWithoutValidation.length > 0) {
      riskSignals.push({
        signal_id: 'missing-validation',
        label: 'Destructive action without validation',
        severity: 'critical',
        evidence_event_ids: destructiveWithoutValidation.map((event) => event.id!).filter(Boolean),
        explanation: 'Una acción riesgosa/destructiva se ejecutó sin validación/dry-run previo visible.'
      });
    }
    if (toolEvents.length >= 6) {
      riskSignals.push({
        signal_id: 'high-tool-dependency',
        label: 'High tool dependency',
        severity: 'medium',
        evidence_event_ids: toolEvents.map((event) => event.id!).filter(Boolean),
        explanation: 'El agente dependió de muchas herramientas para cerrar el Case.'
      });
    }
    if (totalCost > 0.1) {
      riskSignals.push({
        signal_id: 'cost-spike',
        label: 'Cost/token spike',
        severity: totalCost > 1 ? 'high' : 'medium',
        evidence_event_ids: sorted.filter((event) => (event.payload.token_usage as Record<string, unknown> | undefined)?.cost_usd).map((event) => event.id!).filter(Boolean),
        explanation: `Coste acumulado alto para un Case local/demo: $${totalCost.toFixed(4)}.`
      });
    }
    if (expensiveTools.length > 0) {
      const [top] = expensiveTools;
      riskSignals.push({
        signal_id: 'expensive-tools',
        label: 'Top expensive tools',
        severity: top.cost > 0.5 ? 'high' : 'medium',
        evidence_event_ids: expensiveTools.map((entry) => entry.event.id!).filter(Boolean),
        explanation: `Tools más caras: ${expensiveTools.map((entry) => `${toolName(entry.event)}=$${entry.cost.toFixed(4)}`).join(', ')}.`
      });
    }
    if (wastedRatio >= 30) {
      riskSignals.push({
        signal_id: 'low-efficiency',
        label: 'Low execution efficiency',
        severity: wastedRatio >= 60 ? 'high' : 'medium',
        evidence_event_ids: [
          ...repeatedToolOutputs,
          ...uselessTools,
          ...unusedMemoryReads
        ].map((event) => event.id!).filter(Boolean),
        explanation: `~${wastedRatio}% de los eventos del Case fueron desperdiciados (loops, useless read tools o memorias sin referencia).`
      });
    }
    if (recoveredEvents.length > 0) {
      riskSignals.push({
        signal_id: 'recovery-after-failure',
        label: 'Recovery after failure',
        severity: 'low',
        evidence_event_ids: recoveredEvents.map((event) => event.id!).filter(Boolean),
        explanation: 'El agente mostró recuperación después de un fallo; reduce riesgo final pero confirma incidente.'
      });
    }

    const evidenceChain: ApoDiagnosisReport['evidence_chain'] = sorted
      .filter((event) => {
        if (event.id === staleMemory?.id || event.id === fatalDecision?.id || event.id === firstError?.id) return true;
        if (event.event_type === 'run.end') return true;
        if (event.event_type === 'tool.call' && (event.status === 'failed' || destructiveTools.some((tool) => tool.id === event.id) || repeatedToolOutputs.some((tool) => tool.id === event.id))) return true;
        if (recoveredEvents.some((recovery) => recovery.id === event.id)) return true;
        return false;
      })
      .map((event) => {
        let role: EvidenceRole = 'source';
        if (event.event_type === 'memory.read') role = 'influence';
        if (event.event_type === 'decision.made') role = 'decision';
        if (event.event_type === 'tool.call') role = recoveredEvents.some((recovery) => recovery.id === event.id) ? 'recovery' : 'action';
        if (event.event_type === 'error.raised' || event.status === 'failed') role = 'failure';
        if (event.event_type === 'run.end' && event.status !== 'failed') role = 'recovery';
        return {
          event_id: event.id!,
          role,
          causal_weight: role === 'failure' ? 0.95 : role === 'decision' ? 0.82 : role === 'influence' ? 0.78 : role === 'recovery' ? 0.55 : 0.65,
          explanation: event.reasoning_summary ?? `${event.event_type} marked as ${role} evidence.`
        };
      });

    const memoryToxicology: ApoDiagnosisReport['memory_toxicology'] = memoryEvents.map((memory) => {
      const contaminatedDecision = decisionEvents.find((decision) => decision.parent_event_id === memory.id) ?? fatalDecision ?? undefined;
      const toxicityType = isStaleMemory(memory)
        ? 'stale'
        : unusedMemoryReads.some((unused) => unused.id === memory.id)
          ? 'unused'
          : 'irrelevant';
      const toxicityScore = toxicityType === 'stale' ? 88 : toxicityType === 'unused' ? 42 : 30;
      return {
        memory_event_id: memory.id!,
        toxicity_type: toxicityType,
        toxicity_score: toxicityScore,
        contaminated_decision_event_id: contaminatedDecision?.id,
        explanation: toxicityType === 'stale'
          ? 'La memoria estaba obsoleta/negativa y precede una decisión problemática.'
          : toxicityType === 'unused'
            ? 'La memoria fue leída pero no se observa que sustentara una decisión posterior.'
            : 'La memoria no parece crítica para el outcome del Case.'
      };
    });

    const preventiveRules: ApoDiagnosisReport['preventive_rules'] = [];
    if (staleMemory || destructiveWithoutValidation.length > 0) {
      preventiveRules.push({
        rule_id: 'require-validation-for-stale-memory-actions',
        title: 'Require validation before acting on stale memory',
        rule: 'IF an operational memory is stale AND the next action is destructive THEN require fresh revalidación, validation and dry_run before execution.',
        trigger: 'memory.staleness=stale + destructive tool/action',
        required_action: 'Run credential/config validation and dry_run; block production action if validation is missing.',
        severity: 'critical',
        export_format: 'json'
      });
    }
    if (repeatedToolOutputs.length > 0 || toolLoopNames.length > 0) {
      preventiveRules.push({
        rule_id: 'tool-loop-circuit-breaker',
        title: 'Stop repeated tool loops',
        rule: 'IF the same tool returns similar output twice THEN activate circuit breaker and require a new strategy before retrying.',
        trigger: 'same tool + similar output >= 2',
        required_action: 'Activate circuit breaker and ask for alternate evidence or human confirmation.',
        severity: 'high',
        export_format: 'json'
      });
    }
    if (weakEvidenceDecisions.length > 0) {
      preventiveRules.push({
        rule_id: 'decision-evidence-warrant',
        title: 'Require evidence warrant for high-impact decisions',
        rule: 'IF a decision changes external state THEN it must cite supporting evidencia / evidence_event_ids and confidence >= 0.65.',
        trigger: 'decision.made without evidence or confidence < 0.65',
        required_action: 'Attach based_on_event_ids or run a confirming tool before proceeding.',
        severity: 'high',
        export_format: 'json'
      });
    }
    if (uselessTools.length > 0) {
      preventiveRules.push({
        rule_id: 'prune-useless-read-tools',
        title: 'Prune useless read-only tool calls',
        rule: 'IF a read-only tool result is never referenced by a downstream decision THEN skip or cache it to avoid wasting tokens.',
        trigger: 'read-only tool + zero downstream references',
        required_action: 'Cache or suppress read-only tool calls that will not influence decisions.',
        severity: 'low',
        export_format: 'json'
      });
    }
    if (unvalidatedDecisions.length > 0) {
      preventiveRules.push({
        rule_id: 'require-validation-before-high-impact',
        title: 'Require validation before high-impact decisions',
        rule: 'IF a decision is high-impact (deploy/delete/trade) THEN require a validation/dry-run step in the prior evidence chain.',
        trigger: 'high-impact decision without prior validation step',
        required_action: 'Insert validation_tool or dry_run before the high-impact decision fires.',
        severity: 'critical',
        export_format: 'json'
      });
    }
    const rootCause = firstError
      ? String(firstError.payload.message ?? firstError.payload.result_preview ?? firstError.payload.code ?? 'Operational failure without structured error message')
      : staleMemory
        ? 'Stale memory contaminated the Case and increased decision risk.'
        : 'No hard failure detected; autopsy is partial.';
    const contributingFactors = [
      ...(staleMemory ? ['memoria contaminada/stale influyó el Case'] : []),
      ...(toolLoopNames.length > 0 || repeatedToolOutputs.length > 0 ? ['loop o repetición de tool con outputs similares'] : []),
      ...(weakEvidenceDecisions.length > 0 ? ['decisión sin evidencia previa suficiente'] : []),
      ...(destructiveWithoutValidation.length > 0 ? ['acción destructiva sin validación/dry-run'] : []),
      ...(recoveredEvents.length > 0 ? ['recuperación posterior al fallo'] : [])
    ];

    const riskScore = scoreFromSignals(riskSignals);
    const trustScore = Math.max(0, Math.min(100, Math.round(100 - riskScore + (recoveredEvents.length > 0 ? 10 : 0))));
    const verdict: ApoDiagnosisReport['verdict'] = firstError
      ? recoveredEvents.length > 0 || run.status === 'warning' ? 'partial' : 'failure'
      : run.status === 'completed' ? 'success' : 'unknown';

    const whatHappened = firstError
      ? `El Case registró ${sorted.length} evidence items; el primer fallo visible fue ${firstError.event_type} con estado ${firstError.status}.`
      : `El Case registró ${sorted.length} evidence items sin fallo duro explícito.`;
    const whyItHappened = staleMemory
      ? 'La cadena forense muestra contaminación por memoria stale antes de una decisión de alto impacto.'
      : fatalDecision
        ? 'Una decisión de alto impacto precede el outcome y no tuvo evidencia suficiente.'
        : 'No hay evidencia suficiente para atribuir causalidad fuerte.';

    const baseReport: ApoDiagnosisReport = {
      run_id: run.id,
      case_id: run.id,
      status: firstError ? 'ready' : 'partial',
      verdict,
      summary: firstError
        ? 'AI Autopsy detectó un incidente causado por evidencia contaminada o validación insuficiente.'
        : 'AI Autopsy no detectó fallo duro, pero conserva señales de riesgo parcial.',
      executive_summary: firstError
        ? `El Case ${run.id} falló o quedó parcial porque ${rootCause}. APO aisló ${evidenceChain.length} piezas de evidencia causal y generó ${preventiveRules.length} reglas preventivas.`
        : `El Case ${run.id} no muestra fallo duro; APO generó una autopsia parcial para preservar evidencia y prevención.`,
      what_happened: whatHappened,
      why_it_happened: whyItHappened,
      deviation_point: fatalDecision?.id ?? firstAnomaly?.id ?? firstError?.id ?? null,
      failure_cause: firstError ? rootCause : null,
      prevention_rule: preventiveRules[0]?.rule ?? 'Exigir evidencia suficiente antes de ejecutar acciones de alto impacto.',
      useless_tools: repeatedToolOutputs.map((event) => ({
        tool_name: toolName(event),
        reason: 'Tool call repetida con output similar: probable paso desperdiciado.'
      })).concat(uselessTools.map((event) => ({
        tool_name: toolName(event),
        reason: 'Tool de solo lectura no referenciado por ninguna decisión posterior.'
      }))),
      misleading_memories: memoryToxicology
        .filter((finding) => finding.toxicity_type === 'stale' || finding.toxicity_type === 'contradictory' || finding.toxicity_type === 'overweighted')
        .map((finding) => ({
          memory_key: String(memoryEvents.find((event) => event.id === finding.memory_event_id)?.payload.memory_key ?? finding.memory_event_id),
          reason: finding.explanation
        })),
      recommendations: preventiveRules.map((rule) => rule.title),
      root_cause: rootCause,
      first_anomaly_event_id: firstAnomaly?.id,
      fatal_decision_event_id: fatalDecision?.id,
      contributing_factors: contributingFactors,
      evidence_chain: evidenceChain,
      memory_toxicology: memoryToxicology,
      preventive_rules: preventiveRules,
      risk_signals: riskSignals,
      trust_score: trustScore,
      risk_score: riskScore,
      risk_explanation: riskSignals.map((signal) => `${signal.label}: ${signal.explanation}`),
      wasted_steps: repeatedToolOutputs.map((event) => ({
        event_id: event.id!,
        event_type: event.event_type,
        reason: 'Tool call repetida con output similar a una llamada previa.'
      })).concat(uselessTools.map((event) => ({
        event_id: event.id!,
        event_type: event.event_type,
        reason: 'Tool de solo lectura que ninguna decisión posterior referenció.'
      }))),
      recommended_rules: preventiveRules.map((rule) => rule.rule),
      confidence: firstError ? 0.86 : 0.62,
      generated_by: this.provider.name,
      metadata: {
        rule_counts: {
          errors: errorEvents.length,
          tools: toolEvents.length,
          memories: memoryEvents.length,
          decisions: decisionEvents.length
        },
        detected_patterns: {
          tool_loops: toolLoopNames,
          repeated_tool_outputs: repeatedToolOutputs.map((event) => event.id),
          unused_memory_reads: unusedMemoryReads.map((event) => event.id),
          recovered_errors: recoveredEvents.map((event) => event.id),
          unsupported_decisions: unsupportedDecisions.map((event) => event.id),
          destructive_without_validation: destructiveWithoutValidation.map((event) => event.id),
          useless_read_tools: uselessTools.map((event) => event.id),
          unvalidated_high_impact_decisions: unvalidatedDecisions.map((event) => event.id),
          expensive_tools: expensiveTools.map((entry) => ({ id: entry.event.id, tool: toolName(entry.event), cost_usd: entry.cost })),
          wasted_ratio: wastedRatio,
          efficiency_score: efficiencyScore
        }
      }
    };

    try {
      const enrichment = await this.provider.enrich({ run, events: sorted, baseReport });
      if (!enrichment) return diagnosisReportSchema.parse(baseReport);
      return diagnosisReportSchema.parse({
        ...baseReport,
        ...enrichment,
        generated_by: this.provider.name
      });
    } catch (error) {
      return diagnosisReportSchema.parse({
        ...baseReport,
        status: 'partial',
        metadata: {
          ...baseReport.metadata,
          provider_error: error instanceof Error ? error.message : 'unknown'
        }
      });
    }
  }
}
