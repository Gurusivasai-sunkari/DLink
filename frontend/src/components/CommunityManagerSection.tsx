import React, { useCallback, useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import type { Community, CommunityMember, UserProfile } from '../types';
import { apiClient, isBackendConfigured } from '../services/api';
import { mapBackendCommunity } from '../services/mappers';
import { authStorage } from '../features/auth/mockAuth';
import { COMMUNITY_COLOR_THEMES } from '../constants/communityAvatars';
import { CommunityIdentitySelector } from './CommunityIdentitySelector';
import { CommunityAvatar } from './chat/CommunityAvatar';
import { Modal } from './Modal';
import GlassSelect from './ui/GlassSelect';
import LabelInput from './ui/LabelInput';

interface CommunityManagerSectionProps {
  communities: Community[];
  students: UserProfile[];
  onCommunitiesChanged?: () => void;
  variant?: 'default' | 'governance';
  openCreateSignal?: number;
}

export const CommunityManagerSection: React.FC<CommunityManagerSectionProps> = ({
  communities,
  students,
  onCommunitiesChanged,
  variant = 'default',
  openCreateSignal = 0,
}) => {
  const [adminCommunities, setAdminCommunities] = useState<Community[]>(communities);
  const [loadingList, setLoadingList] = useState(false);
  const [commBusy, setCommBusy] = useState(false);
  const [commFeedback, setCommFeedback] = useState<string | null>(null);
  const [commError, setCommError] = useState<string | null>(null);
  const [commSearch, setCommSearch] = useState('');
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [editingComm, setEditingComm] = useState<Community | null>(null);
  const [manageMembersComm, setManageMembersComm] = useState<Community | null>(null);
  const [commMembersList, setCommMembersList] = useState<CommunityMember[]>([]);
  const [assignUserId, setAssignUserId] = useState('');
  const [assignRole, setAssignRole] = useState<
    'COMMUNITY_OWNER' | 'COMMUNITY_MODERATOR' | 'MEMBER'
  >('COMMUNITY_OWNER');

  // Create Community Form state
  const [cName, setCName] = useState('');
  const [cDesc, setCDesc] = useState('');
  const [cCategory, setCCategory] = useState<Community['category']>('department');
  const [cVisibility, setCVisibility] = useState<'PUBLIC' | 'PRIVATE'>('PUBLIC');
  const [cPurpose, setCPurpose] = useState('');
  const [cRules, setCRules] = useState(
    'Be respectful to all SRM AP peers.\nKeep discussions relevant and constructive.'
  );
  const [cDept, setCDept] = useState('');
  const [cHostel, setCHostel] = useState('');
  const [cClubType, setCClubType] = useState('');
  const [cInterestTags, setCInterestTags] = useState('');
  const [cLogoUrl, setCLogoUrl] = useState('');
  const [cCoverUrl, setCCoverUrl] = useState('');

  const refreshAdminCommunities = useCallback(async () => {
    if (!isBackendConfigured() || !authStorage.getToken()) return;
    setLoadingList(true);
    try {
      const res = await apiClient.listCommunities({ includeInactive: true });
      setAdminCommunities((res.communities || []).map(mapBackendCommunity));
      onCommunitiesChanged?.();
    } catch (err) {
      setCommError(err instanceof Error ? err.message : 'Failed to load communities.');
    } finally {
      setLoadingList(false);
    }
  }, [onCommunitiesChanged]);

  useEffect(() => {
    void refreshAdminCommunities();
  }, [refreshAdminCommunities]);

  const handleCreateAdminCommunity = async (e: React.FormEvent) => {
    e.preventDefault();
    setCommError(null);
    setCommFeedback(null);
    const rules = cRules
      .split('\n')
      .map((r) => r.trim())
      .filter(Boolean);
    if (!cName.trim() || !cDesc.trim() || !cPurpose.trim() || rules.length === 0) {
      setCommError('Name, description, purpose, and at least one guideline are required.');
      return;
    }
    setCommBusy(true);
    try {
      const res = await apiClient.createCommunity({
        name: cName.trim(),
        description: cDesc.trim(),
        category: cCategory,
        visibility: cVisibility,
        purpose: cPurpose.trim(),
        rules,
        department: cCategory === 'department' ? cDept.trim() || undefined : undefined,
        hostel: cCategory === 'hostel' ? cHostel.trim() || undefined : undefined,
        clubType: cCategory === 'club' ? cClubType.trim() || undefined : undefined,
        interestTags:
          cCategory === 'interest'
            ? cInterestTags
                .split(',')
                .map((t) => t.trim())
                .filter(Boolean)
            : [],
        logoUrl: cLogoUrl.trim() || undefined,
        coverUrl: cCoverUrl.trim() || undefined,
        isActive: true,
      });
      setCName('');
      setCDesc('');
      setCPurpose('');
      setCDept('');
      setCHostel('');
      setCClubType('');
      setCInterestTags('');
      setCLogoUrl('');
      setCCoverUrl('');
      setCommFeedback(`Created community "${res.community.name}".`);
      setCreateModalOpen(false);
      await refreshAdminCommunities();
    } catch (err) {
      setCommError(err instanceof Error ? err.message : 'Unable to create community.');
    } finally {
      setCommBusy(false);
    }
  };

  const openMemberManager = async (comm: Community) => {
    setManageMembersComm(comm);
    setCommMembersList(comm.members ?? []);
    if (isBackendConfigured() && authStorage.getToken()) {
      try {
        const res = await apiClient.listCommunityMembers(comm.id);
        setCommMembersList(res.members);
      } catch (err) {
        setCommError(err instanceof Error ? err.message : 'Unable to load members.');
      }
    }
  };

  useEffect(() => {
    if (variant === 'governance' && openCreateSignal > 0) {
      setCreateModalOpen(true);
    }
  }, [variant, openCreateSignal]);

  const displayCommunities = adminCommunities.length > 0 ? adminCommunities : communities;
  const filteredCommunities =
    variant === 'governance' && commSearch.trim()
      ? displayCommunities.filter((c) => {
          const q = commSearch.trim().toLowerCase();
          return (
            c.name.toLowerCase().includes(q) ||
            c.category.toLowerCase().includes(q) ||
            (c.description || '').toLowerCase().includes(q)
          );
        })
      : displayCommunities;

  const createFormBody = (
    <>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
          <LabelInput
            size="sm"
            label="Community Name"
            value={cName}
            onChange={setCName}
            required
          />
          <GlassSelect
            size="md"
            className="w-full"
            value={cCategory}
            onValueChange={(v) => setCCategory(v as Community['category'])}
            options={[
              { value: 'department', label: 'DEPARTMENT' },
              { value: 'hostel', label: 'HOSTEL' },
              { value: 'club', label: 'CLUB' },
              { value: 'interest', label: 'INTEREST' },
            ]}
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <GlassSelect
            size="md"
            className="w-full"
            value={cVisibility}
            onValueChange={(v) => setCVisibility(v as 'PUBLIC' | 'PRIVATE')}
            options={[
              { value: 'PUBLIC', label: 'PUBLIC (Discoverable & Open Join)' },
              { value: 'PRIVATE', label: 'PRIVATE (Approved Members Only)' },
            ]}
          />

          {cCategory === 'department' && (
            <GlassSelect
              size="md"
              className="w-full"
              value={cDept}
              onValueChange={setCDept}
              options={[
                { value: '', label: 'Select department (optional)' },
                ...Array.from(
                  new Set(students.map((s) => s.department).filter(Boolean))
                ).map((d) => ({ value: d, label: d })),
              ]}
            />
          )}
          {cCategory === 'hostel' && (
            <LabelInput
              size="sm"
              label="Hostel Name"
              value={cHostel}
              onChange={setCHostel}
            />
          )}
          {cCategory === 'club' && (
            <LabelInput
              size="sm"
              label="Club Type"
              value={cClubType}
              onChange={setCClubType}
            />
          )}
          {cCategory === 'interest' && (
            <LabelInput
              size="sm"
              label="Interest Tags"
              value={cInterestTags}
              onChange={setCInterestTags}
            />
          )}
        </div>

        <textarea
          rows={2}
          value={cDesc}
          onChange={(e) => setCDesc(e.target.value)}
          placeholder="Community description (required)"
          className="w-full rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] px-3 py-2 text-xs resize-none"
          required
        />
        <textarea
          rows={2}
          value={cPurpose}
          onChange={(e) => setCPurpose(e.target.value)}
          placeholder="Community purpose (required)"
          className="w-full rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] px-3 py-2 text-xs resize-none"
          required
        />
        <textarea
          rows={2}
          value={cRules}
          onChange={(e) => setCRules(e.target.value)}
          placeholder="Community guidelines (one per line, required)"
          className="w-full rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] px-3 py-2 text-xs resize-none"
          required
        />
        <CommunityIdentitySelector
          name={cName}
          category={cCategory}
          logoUrl={cLogoUrl}
          coverGradient={cCoverUrl || COMMUNITY_COLOR_THEMES[0].gradient}
          onChange={({ logoUrl, coverGradient }) => {
            setCLogoUrl(logoUrl);
            setCCoverUrl(coverGradient);
          }}
        />

        <div className="flex justify-end gap-2">
          {variant === 'governance' && (
            <button
              type="button"
              onClick={() => setCreateModalOpen(false)}
              className="rounded-xl border border-[#D3DED8] bg-white px-4 py-2 text-xs font-semibold text-[#103E38] cursor-pointer"
            >
              Cancel
            </button>
          )}
          <button
            type="submit"
            disabled={commBusy}
            className={
              variant === 'governance'
                ? 'sa-primary-btn inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold cursor-pointer disabled:opacity-50'
                : 'inline-flex items-center gap-1.5 rounded-xl bg-[#3F4E42] px-4 py-2 text-xs font-semibold text-white hover:bg-[#324035] disabled:opacity-50 cursor-pointer'
            }
          >
            <Plus className="h-3.5 w-3.5" />
            {commBusy ? 'Creating...' : 'Create & Publish Community'}
          </button>
        </div>
    </>
  );

  return (
    <div className="space-y-5">
      {commError && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700">
          {commError}
        </div>
      )}
      {commFeedback && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-700">
          {commFeedback}
        </div>
      )}

      {variant === 'governance' ? (
        <>
          <div className="sa-panel p-5 md:p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-[19px] md:text-[21px] font-bold tracking-[-0.02em] text-[#103E38]">
                  Official communities ({filteredCommunities.length})
                </h2>
                <p className="text-[13px] text-[#5B726E]">
                  Manage official campus groups, visibility, and membership.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCreateModalOpen(true)}
                className="sa-primary-btn inline-flex items-center gap-1.5 px-4 py-2.5 text-[14px] font-bold cursor-pointer"
              >
                <Plus className="h-4 w-4" />
                Create community
              </button>
            </div>
            <input
              type="text"
              value={commSearch}
              onChange={(e) => setCommSearch(e.target.value)}
              placeholder="Search communities by name, category, or description..."
              aria-label="Search communities"
              className="w-full rounded-xl border border-[#CFDBD6] bg-white px-4 py-2.5 text-[14px] text-[#103E38] placeholder:text-[#5B726E] focus:outline-none focus:border-[#00564C]"
            />
          </div>
          <Modal
            open={createModalOpen}
            onClose={() => setCreateModalOpen(false)}
            title="Create Official Community"
            subtitle="Configure category, visibility, guidelines, and visual identity."
          >
            <form onSubmit={handleCreateAdminCommunity} className="space-y-3">
              {createFormBody}
            </form>
          </Modal>
        </>
      ) : (
        <form
          onSubmit={handleCreateAdminCommunity}
          className="rounded-2xl border border-[#E7E3DC] bg-white p-4 sm:p-5 space-y-3"
        >
          <h2 className="font-display text-sm font-bold text-[#20211F]">
            Create Official Community
          </h2>
          {createFormBody}
        </form>
      )}

      {/* Existing Communities List */}
      <div className="space-y-2.5">
        {loadingList && filteredCommunities.length === 0 ? (
          <div className="rounded-2xl border border-[#E7E3DC] bg-white p-6 text-center text-xs text-[#77766F]">
            Loading communities...
          </div>
        ) : filteredCommunities.length === 0 ? (
          <div className="rounded-2xl border border-[#E7E3DC] bg-white p-6 text-center text-xs text-[#77766F]">
            {commSearch.trim()
              ? 'No communities match your search.'
              : 'No communities created yet. Use Create community to publish the first official community.'}
          </div>
        ) : (
          filteredCommunities.map((c) => (
            <div
              key={c.id}
              className="rounded-2xl border border-[#E7E3DC] bg-white p-4 flex flex-wrap items-center justify-between gap-3"
            >
              <div className="flex items-center gap-3 min-w-0 flex-1">
                <CommunityAvatar community={c} size="sm" />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="rounded-full bg-[#EDF1EE] px-2 py-0.5 text-[10px] font-bold uppercase text-[#3F4E42]">
                      {c.category}
                    </span>
                    <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-[#55544E]">
                      {c.visibility || 'PUBLIC'}
                    </span>
                    {c.isArchived ? (
                      <span className="rounded-full bg-rose-100 px-2 py-0.5 text-[10px] font-semibold text-rose-700">
                        Archived
                      </span>
                    ) : c.isActive === false ? (
                      <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-700">
                        Inactive
                      </span>
                    ) : (
                      <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
                        Active
                      </span>
                    )}
                    <span className="text-[11px] text-[#77766F]">
                      {c.memberCount} members
                    </span>
                  </div>
                  <p className="mt-1 font-display text-sm font-bold text-[#20211F] truncate">
                    {c.name}
                  </p>
                  <p className="text-xs text-[#55544E] line-clamp-1">{c.description}</p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => openMemberManager(c)}
                  className="rounded-lg border border-[#E7E3DC] px-2.5 py-1.5 text-[11px] font-semibold text-[#20211F] hover:bg-[#F5F2EC] cursor-pointer"
                >
                  Members & Roles
                </button>
                <button
                  type="button"
                  onClick={() => setEditingComm(c)}
                  className="rounded-lg border border-[#E7E3DC] px-2.5 py-1.5 text-[11px] font-semibold text-[#20211F] hover:bg-[#F5F2EC] cursor-pointer"
                >
                  Edit
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      await apiClient.updateCommunity(c.id, { isActive: !(c.isActive ?? true) });
                      await refreshAdminCommunities();
                    } catch (err) {
                      setCommError(err instanceof Error ? err.message : 'Update failed.');
                    }
                  }}
                  className="rounded-lg border border-amber-200 px-2.5 py-1.5 text-[11px] font-semibold text-amber-700 hover:bg-amber-50 cursor-pointer"
                >
                  {c.isActive === false ? 'Activate' : 'Deactivate'}
                </button>
                {!c.isArchived && (
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        await apiClient.updateCommunity(c.id, { isArchived: true });
                        await refreshAdminCommunities();
                      } catch (err) {
                        setCommError(err instanceof Error ? err.message : 'Archive failed.');
                      }
                    }}
                    className="rounded-lg border border-rose-200 px-2.5 py-1.5 text-[11px] font-semibold text-rose-700 hover:bg-rose-50 cursor-pointer"
                  >
                    Archive
                  </button>
                )}
              </div>
            </div>
          ))
        )}
      </div>

      {/* Edit Community Modal */}
      <Modal
        open={Boolean(editingComm)}
        onClose={() => setEditingComm(null)}
        title={`Edit ${editingComm?.name ?? 'Community'}`}
      >
        {editingComm && (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setCommError(null);
              try {
                await apiClient.updateCommunity(editingComm.id, {
                  name: editingComm.name,
                  description: editingComm.description,
                  purpose: editingComm.purpose,
                  visibility: editingComm.visibility || 'PUBLIC',
                  logoUrl: editingComm.logoUrl || '',
                  coverUrl: editingComm.coverGradient || '',
                });
                setCommFeedback(`Updated community "${editingComm.name}".`);
                setEditingComm(null);
                await refreshAdminCommunities();
              } catch (err) {
                setCommError(err instanceof Error ? err.message : 'Unable to update community.');
              }
            }}
            className="space-y-3"
          >
            <LabelInput
              size="sm"
              label="Community Name"
              value={editingComm.name}
              onChange={(val) => setEditingComm({ ...editingComm, name: val })}
              required
            />
            <GlassSelect
              size="md"
              className="w-full"
              value={editingComm.visibility || 'PUBLIC'}
              onValueChange={(v) =>
                setEditingComm({
                  ...editingComm,
                  visibility: v as 'PUBLIC' | 'PRIVATE',
                })
              }
              options={[
                { value: 'PUBLIC', label: 'PUBLIC' },
                { value: 'PRIVATE', label: 'PRIVATE' },
              ]}
            />
            <textarea
              rows={2}
              value={editingComm.description}
              onChange={(e) =>
                setEditingComm({ ...editingComm, description: e.target.value })
              }
              className="w-full rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] px-3 py-2 text-xs resize-none"
              required
            />
            <textarea
              rows={2}
              value={editingComm.purpose || ''}
              onChange={(e) =>
                setEditingComm({ ...editingComm, purpose: e.target.value })
              }
              placeholder="Purpose"
              className="w-full rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] px-3 py-2 text-xs resize-none"
            />
            <CommunityIdentitySelector
              name={editingComm.name}
              category={editingComm.category}
              logoUrl={editingComm.logoUrl || ''}
              coverGradient={editingComm.coverGradient || COMMUNITY_COLOR_THEMES[0].gradient}
              onChange={({ logoUrl, coverGradient }) =>
                setEditingComm({
                  ...editingComm,
                  logoUrl: logoUrl || undefined,
                  coverGradient,
                })
              }
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingComm(null)}
                className="rounded-xl border border-[#E7E3DC] px-4 py-2 text-xs font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-xl bg-[#3F4E42] px-4 py-2 text-xs font-semibold text-white cursor-pointer"
              >
                Save Changes
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* Community Members & Roles Manager Modal */}
      <Modal
        open={Boolean(manageMembersComm)}
        onClose={() => setManageMembersComm(null)}
        title={`Manage Members — ${manageMembersComm?.name ?? ''}`}
      >
        {manageMembersComm && (
          <div className="space-y-4">
            <div className="flex flex-wrap gap-2">
              <GlassSelect
                size="md"
                className="flex-1 min-w-[160px]"
                value={assignUserId}
                onValueChange={setAssignUserId}
                options={[
                  { value: '', label: 'Select user to add/assign role...' },
                  ...students.map((s) => ({
                    value: s.id,
                    label: `${s.displayName} (${s.handle})`,
                  })),
                ]}
              />
              <GlassSelect
                size="md"
                value={assignRole}
                onValueChange={(v) => setAssignRole(v as any)}
                options={[
                  { value: 'COMMUNITY_OWNER', label: 'COMMUNITY_OWNER' },
                  { value: 'COMMUNITY_MODERATOR', label: 'COMMUNITY_MODERATOR' },
                  { value: 'MEMBER', label: 'MEMBER' },
                ]}
              />
              <button
                type="button"
                disabled={!assignUserId}
                onClick={async () => {
                  if (!assignUserId) return;
                  await apiClient.updateCommunityMember(manageMembersComm.id, assignUserId, {
                    role: assignRole,
                    status: 'JOINED',
                  });
                  await openMemberManager(manageMembersComm);
                  await refreshAdminCommunities();
                }}
                className="rounded-xl bg-[#3F4E42] px-3 py-2 text-xs font-semibold text-white disabled:opacity-40 cursor-pointer"
              >
                Assign
              </button>
            </div>

            <div className="space-y-2 max-h-72 overflow-y-auto">
              {commMembersList.length === 0 ? (
                <p className="text-xs text-[#77766F]">No members yet.</p>
              ) : (
                commMembersList.map((m) => (
                  <div
                    key={m.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] p-2.5"
                  >
                    <div>
                      <p className="text-xs font-bold text-[#20211F]">
                        {m.displayName || m.name}
                      </p>
                      <p className="text-[11px] text-[#77766F]">
                        {m.role} • {m.status || 'JOINED'}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {m.status === 'PENDING' && (
                        <button
                          type="button"
                          onClick={async () => {
                            await apiClient.updateCommunityMember(manageMembersComm.id, m.id, {
                              status: 'JOINED',
                            });
                            await openMemberManager(manageMembersComm);
                            await refreshAdminCommunities();
                          }}
                          className="rounded-lg bg-emerald-600 px-2 py-1 text-[10px] font-semibold text-white cursor-pointer"
                        >
                          Approve
                        </button>
                      )}
                      <GlassSelect
                        size="sm"
                        value={m.role}
                        onValueChange={async (v) => {
                          await apiClient.updateCommunityMember(manageMembersComm.id, m.id, {
                            role: v as any,
                          });
                          await openMemberManager(manageMembersComm);
                          await refreshAdminCommunities();
                        }}
                        options={[
                          { value: 'COMMUNITY_OWNER', label: 'COMMUNITY_OWNER' },
                          { value: 'COMMUNITY_MODERATOR', label: 'COMMUNITY_MODERATOR' },
                          { value: 'MEMBER', label: 'MEMBER' },
                        ]}
                      />
                      <button
                        type="button"
                        onClick={async () => {
                          await apiClient.removeCommunityMember(manageMembersComm.id, m.id);
                          await openMemberManager(manageMembersComm);
                          await refreshAdminCommunities();
                        }}
                        className="rounded-lg border border-rose-200 px-2 py-1 text-[10px] font-semibold text-rose-600 hover:bg-rose-50 cursor-pointer"
                      >
                        Remove
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};
