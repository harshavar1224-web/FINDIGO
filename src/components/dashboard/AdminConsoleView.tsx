import { useCallback, useEffect, useState } from 'react';
import { ShieldAlert } from 'lucide-react';
import { apiRequest } from '../../lib/api.ts';
import { useAuth } from '../../context/AuthContext.tsx';
import type {
  AgentLogEntry,
  AuditLogEntry,
  ItemReport,
  MatchRecord,
  RecoveryCaseView,
  UserProfile,
  VerificationCaseView,
} from '../../types/reclaim.ts';
import { StatusIndicator } from '../ui/StatusBadge.tsx';

interface AdminData {
  users: UserProfile[];
  reports: ItemReport[];
  duplicates: ItemReport[];
  suspiciousClaims: VerificationCaseView[];
  matches: MatchRecord[];
  recoveryCases: RecoveryCaseView[];
  agentLogs: AgentLogEntry[];
  auditLogs: AuditLogEntry[];
}

export function AdminConsoleView() {
  const { pushToast } = useAuth();
  const [data, setData] = useState<AdminData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [subTab, setSubTab] = useState<'overview' | 'users' | 'reports' | 'claims' | 'logs'>('overview');

  const loadAdmin = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<AdminData>('/api/admin/overview');
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load admin console.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAdmin();
  }, [loadAdmin]);

  const toggleSuspend = async (userId: string, currentSuspended: boolean) => {
    try {
      await apiRequest(`/api/admin/users/${userId}`, {
        method: 'PATCH',
        body: JSON.stringify({ isSuspended: !currentSuspended }),
      });
      pushToast('success', currentSuspended ? 'User reinstated.' : 'User suspended.');
      await loadAdmin();
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Action failed.');
    }
  };

  const moderateReport = async (reportId: string, status: 'active' | 'flagged' | 'closed') => {
    try {
      await apiRequest(`/api/admin/reports/${reportId}`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      pushToast('success', `Report updated to ${status}.`);
      await loadAdmin();
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Moderation failed.');
    }
  };

  if (loading) {
    return <div className="p-6 text-sm text-[#64717D]">Loading Administrator Console...</div>;
  }

  if (error || !data) {
    return (
      <div className="rounded-2xl border border-[#C86D72] bg-white p-6 text-sm text-[#8B353B]">
        {error || 'Administrator privileges required.'}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="rounded-3xl border border-[#3B4D60] bg-[#1A2D42] text-white p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-md">
        <div>
          <div className="flex items-center gap-2 text-[#A5C4E0] text-xs font-num font-bold">
            <ShieldAlert className="w-4 h-4" aria-hidden="true" />
            <span>ADMINISTRATOR MODERATION CONSOLE</span>
          </div>
          <h1 className="mt-1 font-display text-2xl font-bold text-white">
            Platform Governance &amp; Audit
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-1 p-1 rounded-[10px] bg-[#2E4156] border border-[#3B4D60]">
          {([
            { id: 'overview', label: 'Overview' },
            { id: 'users', label: 'Users' },
            { id: 'reports', label: 'Reports' },
            { id: 'claims', label: 'Claims' },
            { id: 'logs', label: 'Audit Logs' },
          ] as const).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id)}
              className={`px-3 py-1.5 rounded-[8px] text-xs font-medium transition-colors ${
                subTab === t.id
                  ? 'bg-white text-[#1A2D42] font-semibold'
                  : 'text-[#C0C8CA] hover:text-white'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {subTab === 'overview' && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="rounded-2xl border border-[#C5CDD1] bg-white p-5 shadow-[0_1px_3px_rgba(26,45,66,0.06)]">
              <span className="text-xs text-[#64717D]">Registered Accounts</span>
              <p className="mt-2 font-num text-2xl font-bold text-[#1A2D42] tabular-nums">{data.users.length}</p>
            </div>
            <div className="rounded-2xl border border-[#C5CDD1] bg-white p-5 shadow-[0_1px_3px_rgba(26,45,66,0.06)]">
              <span className="text-xs text-[#64717D]">Pending Duplicates</span>
              <p className="mt-2 font-num text-2xl font-bold text-[#D5A65B] tabular-nums">
                {data.duplicates.length}
              </p>
            </div>
            <div className="rounded-2xl border border-[#C5CDD1] bg-white p-5 shadow-[0_1px_3px_rgba(26,45,66,0.06)]">
              <span className="text-xs text-[#64717D]">Flagged / Review Claims</span>
              <p className="mt-2 font-num text-2xl font-bold text-[#C86D72] tabular-nums">
                {data.suspiciousClaims.length}
              </p>
            </div>
            <div className="rounded-2xl border border-[#C5CDD1] bg-white p-5 shadow-[0_1px_3px_rgba(26,45,66,0.06)]">
              <span className="text-xs text-[#64717D]">Recovery Cases</span>
              <p className="mt-2 font-num text-2xl font-bold text-[#438C78] tabular-nums">
                {data.recoveryCases.length}
              </p>
            </div>
          </div>

          <div className="rounded-2xl border border-[#C5CDD1] bg-white p-5 shadow-[0_1px_3px_rgba(26,45,66,0.06)]">
            <h2 className="text-sm font-display font-bold text-[#1A2D42] mb-3">AI Match Monitoring</h2>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-[#C5CDD1] text-[#64717D]">
                    <th className="py-2 pr-4">Match ID</th>
                    <th className="py-2 pr-4">Classification</th>
                    <th className="py-2 pr-4">Confidence</th>
                    <th className="py-2 pr-4">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#D4D8DD]">
                  {data.matches.slice(0, 8).map((m) => (
                    <tr key={m.id}>
                      <td className="py-2.5 pr-4 font-num text-[#64717D]">{m.id.slice(0, 14)}</td>
                      <td className="py-2.5 pr-4 text-[#263442] font-medium">{m.classification}</td>
                      <td className="py-2.5 pr-4 font-num font-bold text-[#1A2D42] tabular-nums">
                        {m.confidenceScore}%
                      </td>
                      <td className="py-2.5 pr-4">
                        <StatusIndicator status={m.status} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {subTab === 'users' && (
        <div className="rounded-2xl border border-[#C5CDD1] bg-white overflow-x-auto shadow-[0_1px_3px_rgba(26,45,66,0.06)]">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-[#C5CDD1] bg-[#D4D8DD]/45 text-[#64717D]">
                <th className="p-4">Name</th>
                <th className="p-4">Email</th>
                <th className="p-4">Role</th>
                <th className="p-4">Account State</th>
                <th className="p-4 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#D4D8DD]">
              {data.users.map((u) => (
                <tr key={u.id}>
                  <td className="p-4 font-semibold text-[#263442]">{u.fullName}</td>
                  <td className="p-4 font-num text-[#64717D]">{u.email}</td>
                  <td className="p-4 capitalize font-medium text-[#2E4156]">{u.role}</td>
                  <td className="p-4">
                    <StatusIndicator status={u.isSuspended ? 'flagged' : 'verified'} />
                  </td>
                  <td className="p-4 text-right">
                    <button
                      type="button"
                      onClick={() => void toggleSuspend(u.id, u.isSuspended)}
                      className="px-3 py-1.5 rounded-[10px] bg-[#D4D8DD] text-xs font-medium text-[#263442] hover:bg-[#1A2D42] hover:text-white transition-colors"
                    >
                      {u.isSuspended ? 'Reinstate' : 'Suspend'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {subTab === 'reports' && (
        <div className="rounded-2xl border border-[#C5CDD1] bg-white overflow-x-auto shadow-[0_1px_3px_rgba(26,45,66,0.06)]">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-[#C5CDD1] bg-[#D4D8DD]/45 text-[#64717D]">
                <th className="p-4">Ref</th>
                <th className="p-4">Item</th>
                <th className="p-4">Type</th>
                <th className="p-4">Status</th>
                <th className="p-4 text-right">Moderation</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#D4D8DD]">
              {data.reports.map((r) => (
                <tr key={r.id}>
                  <td className="p-4 font-num font-semibold text-[#2E4156]">{r.referenceCode}</td>
                  <td className="p-4 text-[#263442] font-semibold">{r.itemName}</td>
                  <td className="p-4 capitalize text-[#64717D]">{r.reportType}</td>
                  <td className="p-4">
                    <StatusIndicator status={r.status} />
                  </td>
                  <td className="p-4 text-right space-x-2">
                    <button
                      type="button"
                      onClick={() => void moderateReport(r.id, 'flagged')}
                      className="px-2.5 py-1 rounded-[8px] border border-[#C86D72]/60 bg-white text-[#8B353B] hover:bg-[#C86D72]/15"
                    >
                      Flag
                    </button>
                    <button
                      type="button"
                      onClick={() => void moderateReport(r.id, 'active')}
                      className="px-2.5 py-1 rounded-[8px] bg-[#1A2D42] text-white hover:bg-[#2E4156]"
                    >
                      Approve
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {subTab === 'claims' && (
        <div className="rounded-2xl border border-[#C5CDD1] bg-white p-5 space-y-3 shadow-[0_1px_3px_rgba(26,45,66,0.06)]">
          <h2 className="text-sm font-display font-bold text-[#1A2D42]">
            Suspicious Claims &amp; Review Queue
          </h2>
          {data.suspiciousClaims.length === 0 ? (
            <p className="text-xs text-[#64717D]">No suspicious or escalated verification claims.</p>
          ) : (
            data.suspiciousClaims.map((vc) => (
              <div key={vc.id} className="rounded-2xl border border-[#C5CDD1] bg-[#D4D8DD]/40 p-4 flex items-center justify-between text-xs">
                <div>
                  <span className="font-num font-semibold text-[#1A2D42]">{vc.id.slice(0, 12)}</span>
                  <p className="mt-1 text-[#64717D]">
                    Attempts: {vc.attemptCount}/{vc.maxAttempts}
                  </p>
                </div>
                <StatusIndicator status={vc.verificationStatus} />
              </div>
            ))
          )}
        </div>
      )}

      {subTab === 'logs' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="rounded-2xl border border-[#C5CDD1] bg-white p-5 space-y-3 shadow-[0_1px_3px_rgba(26,45,66,0.06)]">
            <h2 className="text-sm font-display font-bold text-[#1A2D42]">Security Audit Logs</h2>
            <div className="space-y-2 max-h-96 overflow-y-auto">
              {data.auditLogs.map((al) => (
                <div key={al.id} className="border-b border-[#D4D8DD] pb-2 text-xs">
                  <div className="flex justify-between gap-2">
                    <span className="font-num font-semibold text-[#1A2D42]">{al.action}</span>
                    <span className="font-num text-[11px] text-[#87929B]">
                      {new Date(al.createdAt).toLocaleString()}
                    </span>
                  </div>
                  <p className="text-[#64717D] mt-0.5">
                    {al.actorEmail || 'System'} · {al.entityType} ({al.detail || al.entityId})
                  </p>
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-2xl border border-[#C5CDD1] bg-white p-5 space-y-3 shadow-[0_1px_3px_rgba(26,45,66,0.06)]">
            <h2 className="text-sm font-display font-bold text-[#1A2D42]">Agent Execution Logs</h2>
            <div className="space-y-2 max-h-96 overflow-y-auto">
              {data.agentLogs.map((ag) => (
                <div key={ag.id} className="border-b border-[#D4D8DD] pb-2 text-xs">
                  <div className="flex justify-between gap-2">
                    <span className="font-num font-semibold text-[#2E4156]">{ag.action}</span>
                    <span className="font-num text-[11px] text-[#438C78] font-semibold">{ag.executionStatus}</span>
                  </div>
                  <p className="text-[#64717D] mt-0.5">{ag.outputSummary}</p>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
