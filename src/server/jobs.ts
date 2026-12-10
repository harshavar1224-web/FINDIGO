import crypto from 'node:crypto';
import { db, mapItemRow } from './db.ts';
import {
  toolAnalyzeItemReport,
  toolSearchAndScoreMatches,
} from './agents/recoveryAgent.ts';
import { isEligibleForScheduledCleanup } from '../lib/verification/evaluator.ts';
import { recordAuditLog } from './security.ts';
import { expireStaleLocationSessions } from './connectRoutes.ts';

let processing = false;
let schedulerStarted = false;

// In-memory public discovery cache (explicitly invalidated on create, update, mark-found, archive, delete, cleanup)
const publicQueryCache = new Map<string, { payload: unknown; expiresAt: number }>();

export function getCachedPublicQuery<T>(key: string): T | null {
  const entry = publicQueryCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    publicQueryCache.delete(key);
    return null;
  }
  return entry.payload as T;
}

export function setCachedPublicQuery(key: string, payload: unknown, ttlMs = 30_000): void {
  publicQueryCache.set(key, { payload, expiresAt: Date.now() + ttlMs });
}

export function invalidatePublicQueryCache(): void {
  publicQueryCache.clear();
}

export function enqueueItemInvestigationJob(itemId: string): string {
  const jobId = crypto.randomUUID();
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO processing_jobs (id, job_type, payload_json, status, attempts, created_at, updated_at)
     VALUES (?, 'investigate_item', ?, 'pending', 0, ?, ?)`
  ).run(jobId, JSON.stringify({ itemId }), now, now);

  // Trigger async execution without blocking HTTP response
  setTimeout(() => {
    void processPendingJobs();
  }, 25);

  return jobId;
}

export async function processPendingJobs(): Promise<void> {
  if (processing) return;
  processing = true;
  try {
    const pending = db
      .prepare("SELECT * FROM processing_jobs WHERE status IN ('pending', 'retry') AND attempts < 3 ORDER BY created_at ASC LIMIT 5")
      .all();

    for (const job of pending) {
      const id = String(job.id);
      const attempts = Number(job.attempts) + 1;
      const now = new Date().toISOString();
      db.prepare("UPDATE processing_jobs SET status = 'running', attempts = ?, updated_at = ? WHERE id = ?").run(
        attempts,
        now,
        id
      );

      try {
        const payload = JSON.parse(String(job.payload_json)) as { itemId: string };
        await toolAnalyzeItemReport(payload.itemId);
        await toolSearchAndScoreMatches(payload.itemId);
        db.prepare("UPDATE processing_jobs SET status = 'completed', updated_at = ? WHERE id = ?").run(
          new Date().toISOString(),
          id
        );
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Unknown processing error';
        const nextStatus = attempts >= 3 ? 'failed' : 'retry';
        db.prepare(
          'UPDATE processing_jobs SET status = ?, last_error = ?, updated_at = ? WHERE id = ?'
        ).run(nextStatus, message, new Date().toISOString(), id);
      }
    }
  } finally {
    processing = false;
  }
}

/**
 * Server-side scheduled cleanup job for recovered / FOUND items (SLA <= 24 hours).
 * Strips remaining public visibility flags, clears public search index entries,
 * closes stale pending matches, and records audit logs while keeping the owner's
 * private recovery record, photo, and recovery timeline intact.
 */
export function runScheduledRecoveryCleanup(nowMs: number = Date.now(), maxAgeHours = 24): {
  cleanedCount: number;
  cleanedItemIds: string[];
} {
  const candidateRows = db
    .prepare(
      `SELECT * FROM items
       WHERE status IN ('FOUND', 'recovered', 'OWNER_ARCHIVE')
         AND (public_visible != 0 OR public_cleaned_at IS NULL OR search_index_text != '')`
    )
    .all();

  const cleanedItemIds: string[] = [];
  const nowIso = new Date(nowMs).toISOString();

  for (const row of candidateRows) {
    const item = mapItemRow(row);
    if (
      !isEligibleForScheduledCleanup(
        {
          status: item.status,
          publicVisible: item.publicVisible,
          publicCleanedAt: item.publicCleanedAt,
          foundAt: item.foundAt,
          updatedAt: item.updatedAt,
        },
        nowMs,
        maxAgeHours
      ) &&
      String(row.search_index_text ?? '') === ''
    ) {
      continue;
    }

    db.prepare(
      `UPDATE items
       SET public_visible = 0,
           search_index_text = '',
           public_cleaned_at = COALESCE(public_cleaned_at, ?)
       WHERE id = ?`
    ).run(nowIso, item.id);

    db.prepare(
      `UPDATE matches
       SET status = 'recovered', updated_at = ?
       WHERE (lost_item_id = ? OR found_item_id = ?) AND status IN ('pending', 'verifying')`
    ).run(nowIso, item.id, item.id);

    recordAuditLog(
      null,
      'SCHEDULED_PUBLIC_CLEANUP',
      'item',
      item.id,
      `Cleaned public listing & search index references for ${item.referenceCode} (owner private recovery record preserved)`
    );

    cleanedItemIds.push(item.id);
  }

  if (cleanedItemIds.length > 0) {
    invalidatePublicQueryCache();
  }

  return {
    cleanedCount: cleanedItemIds.length,
    cleanedItemIds,
  };
}

export function startBackgroundScheduler(): void {
  if (schedulerStarted) return;
  schedulerStarted = true;

  // Run initial cleanup shortly after boot
  const bootTimer = setTimeout(() => {
    try {
      runScheduledRecoveryCleanup();
    } catch (err) {
      console.error('Initial scheduled cleanup failed:', err);
    }
  }, 1_500);
  bootTimer.unref();

  // Execute every 1 minute for live location expiry & every 15 minutes for public recovery cleanup
  const locExpiryInterval = setInterval(() => {
    try {
      expireStaleLocationSessions();
    } catch {
      // ignore
    }
  }, 60_000);
  locExpiryInterval.unref();

  const interval = setInterval(() => {
    try {
      runScheduledRecoveryCleanup();
    } catch (err) {
      console.error('Periodic scheduled cleanup failed:', err);
    }
  }, 15 * 60_000);
  interval.unref();
}
