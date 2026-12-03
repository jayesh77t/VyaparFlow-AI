import type Database from 'better-sqlite3';
import crypto from 'node:crypto';
import { SIEService } from './sie.ts';

export type BenchmarkMode = 'exact_keyword' | 'sie_retrieval' | 'sie_retrieval_rerank';

export interface BenchmarkModeSummary {
  mode: BenchmarkMode;
  top1Accuracy: number;
  top3Accuracy: number;
  recallAt3: number;
  precisionAt3: number;
  mrr: number;
  ambiguityDetectionRate: number;
  abstentionRate: number;
  avgLatencyMs: number;
  failureRate: number;
}

export async function runEvaluationBenchmark(
  db: Database.Database,
  workspaceId: string,
  actorName: string
) {
  const cases = db
    .prepare('SELECT * FROM benchmark_cases WHERE workspace_id = ?')
    .all(workspaceId) as Array<{
    id: string;
    query: string;
    category: string;
    expected_entity_type: 'product' | 'customer' | 'invoice';
    expected_entity_ids_json: string;
    is_ambiguous: number;
    notes: string;
  }>;

  const sie = new SIEService(db, workspaceId);
  const runId = `bmr_${crypto.randomUUID().slice(0, 12)}`;
  const modes: BenchmarkMode[] = ['exact_keyword', 'sie_retrieval', 'sie_retrieval_rerank'];

  const summaries: BenchmarkModeSummary[] = [];
  const caseResults: Array<Record<string, unknown>> = [];

  const insertResult = db.prepare(
    `INSERT INTO benchmark_results (
      id, workspace_id, benchmark_run_id, case_id, mode, matched_ids_json,
      top1_hit, top3_hit, reciprocal_rank, precision_at_3, ambiguity_detected, abstained, latency_ms, failed
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );

  const summaryMap: Record<string, BenchmarkModeSummary> = {};

  for (const mode of modes) {
    let top1Sum = 0;
    let top3Sum = 0;
    let recallSum = 0;
    let precSum = 0;
    let mrrSum = 0;
    let ambTotal = 0;
    let ambDetected = 0;
    let abstainedCount = 0;
    let latencySum = 0;
    let failCount = 0;

    for (const c of cases) {
      const expectedIds = JSON.parse(c.expected_entity_ids_json || '[]') as string[];
      const start = Date.now();
      let matchedIds: string[] = [];
      let failed = false;
      let ambiguityDetected = false;
      let abstained = false;

      try {
        if (mode === 'exact_keyword') {
          const ret = await sie.retrieve({
            query: c.query,
            entityTypes: [c.expected_entity_type],
            limit: 5,
            workflow: 'benchmark_exact',
            modeOverride: 'exact_keyword',
          });
          matchedIds = ret.candidates.slice(0, 3).map((x) => x.id);
          if (ret.candidates.length === 0) abstained = true;
          if (ret.candidates.length >= 2 && Math.abs((ret.candidates[0]?.keywordScore ?? 0) - (ret.candidates[1]?.keywordScore ?? 0)) < 0.08) {
            ambiguityDetected = true;
          }
        } else if (mode === 'sie_retrieval') {
          const ret = await sie.retrieve({
            query: c.query,
            entityTypes: [c.expected_entity_type],
            limit: 5,
            workflow: 'benchmark_sie_retrieve',
            modeOverride: 'hybrid_sie',
          });
          matchedIds = ret.candidates.slice(0, 3).map((x) => x.id);
          if (ret.candidates.length === 0) abstained = true;
          if (ret.candidates.length >= 2 && Math.abs((ret.candidates[0]?.vectorScore ?? 0) - (ret.candidates[1]?.vectorScore ?? 0)) < 0.08) {
            ambiguityDetected = true;
          }
        } else {
          const ret = await sie.retrieve({
            query: c.query,
            entityTypes: [c.expected_entity_type],
            limit: 6,
            workflow: 'benchmark_sie_rerank',
            modeOverride: 'hybrid_sie',
          });
          const rr = await sie.rerank({
            query: c.query,
            candidates: ret.candidates,
            workflow: 'benchmark_sie_rerank',
          });
          matchedIds = rr.candidates.slice(0, 3).map((x) => x.id);
          if (rr.candidates.length === 0) abstained = true;
          if (rr.candidates.length >= 2 && Math.abs((rr.candidates[0]?.rerankScore ?? 0) - (rr.candidates[1]?.rerankScore ?? 0)) < 0.1) {
            ambiguityDetected = true;
          }
        }
      } catch {
        failed = true;
      }

      const latencyMs = Math.max(1, Date.now() - start);
      const top1Hit = matchedIds.length > 0 && expectedIds.includes(matchedIds[0]) ? 1 : 0;
      const hitsInTop3 = matchedIds.filter((id) => expectedIds.includes(id));
      const top3Hit = hitsInTop3.length > 0 ? 1 : 0;
      const recall3 = expectedIds.length > 0 ? hitsInTop3.length / expectedIds.length : 0;
      const prec3 = matchedIds.length > 0 ? hitsInTop3.length / Math.min(3, matchedIds.length) : 0;
      const firstRankIdx = matchedIds.findIndex((id) => expectedIds.includes(id));
      const rr = firstRankIdx >= 0 ? 1 / (firstRankIdx + 1) : 0;

      top1Sum += top1Hit;
      top3Sum += top3Hit;
      recallSum += recall3;
      precSum += prec3;
      mrrSum += rr;
      if (c.is_ambiguous) {
        ambTotal++;
        if (ambiguityDetected) ambDetected++;
      }
      if (abstained) abstainedCount++;
      latencySum += latencyMs;
      if (failed) failCount++;

      caseResults.push({
        caseId: c.id,
        query: c.query,
        category: c.category,
        expectedIds,
        isAmbiguous: Boolean(c.is_ambiguous),
        mode,
        matchedIds,
        top1Hit: Boolean(top1Hit),
        top3Hit: Boolean(top3Hit),
        reciprocalRank: Number(rr.toFixed(3)),
        ambiguityDetected,
        abstained,
        latencyMs,
        failed,
      });

      (insertResult as unknown as { pending?: Array<unknown[]> }).pending =
        (insertResult as unknown as { pending?: Array<unknown[]> }).pending || [];
      (insertResult as unknown as { pending: Array<unknown[]> }).pending.push([
        `bmres_${crypto.randomUUID().slice(0, 12)}`,
        workspaceId,
        runId,
        c.id,
        mode,
        JSON.stringify(matchedIds),
        top1Hit,
        top3Hit,
        Number(rr.toFixed(3)),
        Number(prec3.toFixed(3)),
        ambiguityDetected ? 1 : 0,
        abstained ? 1 : 0,
        latencyMs,
        failed ? 1 : 0,
      ]);
    }

    const n = Math.max(1, cases.length);
    const summary: BenchmarkModeSummary = {
      mode,
      top1Accuracy: Number(((top1Sum / n) * 100).toFixed(1)),
      top3Accuracy: Number(((top3Sum / n) * 100).toFixed(1)),
      recallAt3: Number(((recallSum / n) * 100).toFixed(1)),
      precisionAt3: Number(((precSum / n) * 100).toFixed(1)),
      mrr: Number((mrrSum / n).toFixed(3)),
      ambiguityDetectionRate: ambTotal > 0 ? Number(((ambDetected / ambTotal) * 100).toFixed(1)) : 100,
      abstentionRate: Number(((abstainedCount / n) * 100).toFixed(1)),
      avgLatencyMs: Number((latencySum / n).toFixed(1)),
      failureRate: Number(((failCount / n) * 100).toFixed(1)),
    };
    summaries.push(summary);
    summaryMap[mode] = summary;
  }

  const tx = db.transaction(() => {
    db.prepare(
      `INSERT INTO benchmark_runs (id, workspace_id, dataset_name, is_synthetic, modes_compared_json, summary_json, created_by, created_at)
       VALUES (?, ?, ?, 1, ?, ?, ?, ?)`
    ).run(
      runId,
      workspaceId,
      'VyaparFlow Synthetic Multilingual Ground-Truth Dataset (v1)',
      JSON.stringify(modes),
      JSON.stringify(summaries),
      actorName,
      new Date().toISOString()
    );

    const rows = (insertResult as unknown as { pending?: Array<unknown[]> }).pending || [];
    for (const r of rows) {
      insertResult.run(...r);
    }
  });
  tx();

  return {
    runId,
    datasetName: 'VyaparFlow Synthetic Multilingual Ground-Truth Dataset (v1)',
    isSynthetic: true,
    totalCases: cases.length,
    summaries,
    caseResults,
  };
}
