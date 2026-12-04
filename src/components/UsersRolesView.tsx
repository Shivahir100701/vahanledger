import React, { useCallback, useEffect, useState } from 'react';
import { Shield, UserPlus } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { ROLE_DEFINITIONS, RoleKey } from '../shared/erp-types';

interface TeamMemberRow {
  assignmentId: number;
  userId: number;
  email: string;
  fullName: string;
  phone: string | null;
  isSuperAdmin: boolean;
  userStatus: string;
  lastLoginAt: string | null;
  role: RoleKey;
  permissions: string[];
  assignmentStatus: 'active' | 'inactive';
}

export function UsersRolesView() {
  const { erp } = useAuth();
  const [members, setMembers] = useState<TeamMemberRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [inviteForm, setInviteForm] = useState({
    fullName: '',
    email: '',
    phone: '',
    role: 'dispatcher' as RoleKey,
  });
  const [saving, setSaving] = useState(false);

  const loadMembers = useCallback(async () => {
    try {
      setLoading(true);
      const res = await apiRequest<TeamMemberRow[]>('/api/users');
      setMembers(res);
    } catch (err: any) {
      setError(err?.message || 'Failed to load team members');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (erp?.activeCompany.id) loadMembers();
  }, [erp?.activeCompany.id, loadMembers]);

  const handleInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setSaving(true);
      setError(null);
      await apiRequest('/api/users/invite', { method: 'POST', body: inviteForm });
      setInviteForm({ fullName: '', email: '', phone: '', role: 'dispatcher' });
      await loadMembers();
    } catch (err: any) {
      setError(err?.message || 'Could not assign user');
    } finally {
      setSaving(false);
    }
  };

  const handleRoleUpdate = async (assignmentId: number, role: RoleKey, status: 'active' | 'inactive') => {
    try {
      setError(null);
      await apiRequest(`/api/users/${assignmentId}/role`, {
        method: 'PUT',
        body: { role, status },
      });
      await loadMembers();
    } catch (err: any) {
      setError(err?.message || 'Role update failed');
    }
  };

  return (
    <div className="space-y-6 max-w-6xl">
      <div>
        <h1 className="font-display text-2xl font-bold text-slate-900">Users, Roles &amp; Permissions (RBAC)</h1>
        <p className="text-xs text-slate-500 mt-1">
          Company-scoped access control for {erp?.activeCompany.name} — supports Owner, Super ERP Expert (Model B), and Central Billing Specialist (Model A)
        </p>
      </div>

      {error && (
        <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">{error}</div>
      )}

      {/* Assign User Form */}
      <form onSubmit={handleInvite} className="bg-white rounded-lg border border-slate-200 p-5 space-y-4">
        <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
          <UserPlus className="w-4 h-4 text-blue-700" />
          <span>Authorize Team Member or Central Specialist</span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
          <input
            required
            placeholder="Full Name"
            value={inviteForm.fullName}
            onChange={(e) => setInviteForm({ ...inviteForm, fullName: e.target.value })}
            className="px-3 py-2 text-xs rounded-md border border-slate-300"
          />
          <input
            required
            type="email"
            placeholder="Google Account Email"
            value={inviteForm.email}
            onChange={(e) => setInviteForm({ ...inviteForm, email: e.target.value })}
            className="px-3 py-2 text-xs rounded-md border border-slate-300"
          />
          <select
            value={inviteForm.role}
            onChange={(e) => setInviteForm({ ...inviteForm, role: e.target.value as RoleKey })}
            className="px-3 py-2 text-xs rounded-md border border-slate-300"
          >
            {(Object.keys(ROLE_DEFINITIONS) as RoleKey[]).map((key) => (
              <option key={key} value={key}>
                {ROLE_DEFINITIONS[key].label}
              </option>
            ))}
          </select>
          <button
            type="submit"
            disabled={saving}
            className="px-4 py-2 text-xs font-semibold rounded-lg bg-blue-700 text-white hover:bg-blue-800 cursor-pointer"
          >
            {saving ? 'Assigning...' : 'Grant Access'}
          </button>
        </div>
      </form>

      {/* Active Team Table */}
      <div className="bg-white rounded-lg border border-slate-200 overflow-hidden">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
              <th className="py-2.5 px-4">User</th>
              <th className="py-2.5 px-3">Assigned Role</th>
              <th className="py-2.5 px-3">Permissions Count</th>
              <th className="py-2.5 px-3">Status</th>
              <th className="py-2.5 px-4 text-right">Last Sign-In</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 text-xs">
            {loading ? (
              <tr><td colSpan={5} className="py-8 text-center text-slate-400">Loading users...</td></tr>
            ) : (
              members.map((m) => (
                <tr key={m.assignmentId} className="hover:bg-slate-50/80">
                  <td className="py-2.5 px-4">
                    <div className="font-semibold text-slate-900">
                      {m.fullName} {m.isSuperAdmin && <span className="text-blue-700 font-normal">· Platform Admin</span>}
                    </div>
                    <div className="font-mono text-slate-500">{m.email}</div>
                  </td>
                  <td className="py-2.5 px-3">
                    <select
                      value={m.role}
                      onChange={(e) => handleRoleUpdate(m.assignmentId, e.target.value as RoleKey, m.assignmentStatus)}
                      className="px-2.5 py-1.5 text-xs rounded-md border border-slate-200 bg-white"
                    >
                      {(Object.keys(ROLE_DEFINITIONS) as RoleKey[]).map((key) => (
                        <option key={key} value={key}>{ROLE_DEFINITIONS[key].label}</option>
                      ))}
                    </select>
                  </td>
                  <td className="py-2.5 px-3 font-mono text-slate-600">
                    {m.permissions.length} scopes
                  </td>
                  <td className="py-2.5 px-3">
                    <select
                      value={m.assignmentStatus}
                      onChange={(e) => handleRoleUpdate(m.assignmentId, m.role, e.target.value as 'active' | 'inactive')}
                      className="px-2.5 py-1.5 text-xs rounded-md border border-slate-200 bg-white"
                    >
                      <option value="active">Active</option>
                      <option value="inactive">Suspended</option>
                    </select>
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono text-slate-500">
                    {m.lastLoginAt ? new Date(m.lastLoginAt).toLocaleString('en-IN') : 'Invited'}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Role Matrix Reference */}
      <div className="bg-white rounded-lg border border-slate-200 p-5">
        <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 mb-4">
          <Shield className="w-4 h-4 text-slate-600" />
          <span>Role Capability Matrix</span>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {(Object.entries(ROLE_DEFINITIONS) as Array<[RoleKey, typeof ROLE_DEFINITIONS[RoleKey]]>).map(
            ([key, def]) => (
              <div key={key} className="p-3.5 rounded-lg border border-slate-200 bg-slate-50/50">
                <div className="text-xs font-semibold text-slate-900">{def.label}</div>
                <p className="text-xs text-slate-600 mt-1">{def.description}</p>
                <div className="mt-2 font-mono text-[11px] text-slate-500">
                  {def.permissions.join(' · ')}
                </div>
              </div>
            )
          )}
        </div>
      </div>
    </div>
  );
}
