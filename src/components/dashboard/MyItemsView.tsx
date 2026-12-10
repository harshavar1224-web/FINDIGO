import { useEffect, useMemo, useState } from 'react';
import {
  Archive,
  Calendar,
  CheckCircle2,
  Clock,
  Eye,
  MapPin,
  PackageCheck,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import type { GeoLocationDetails, ItemCategory, ItemReport } from '../../types/reclaim.ts';
import { apiRequest } from '../../lib/api.ts';
import { useAuth } from '../../context/AuthContext.tsx';
import {
  isItemActiveStatus,
  isItemArchivedStatus,
  isItemFoundStatus,
} from '../../lib/verification/evaluator.ts';
import { ItemImage } from '../ui/ItemImage.tsx';
import { StatusIndicator } from '../ui/StatusBadge.tsx';
import { EmptyState } from '../ui/EmptyState.tsx';
import { ConfirmModal } from '../ui/ConfirmModal.tsx';
import { CategorySelect } from '../ui/CategorySelect.tsx';
import { LiveMapLocationPicker } from '../maps/LiveMapLocationPicker.tsx';

interface MyItemsViewProps {
  items: ItemReport[];
  onRefresh: () => Promise<void>;
  onNavigate: (path: string) => void;
}

type StatusFilterTab = 'all' | 'active' | 'found' | 'archived';
type ScopeFilter = 'all' | 'mine';
type SortOption = 'newest' | 'oldest' | 'lost_date' | 'name_asc';

export function MyItemsView({ items, onRefresh, onNavigate }: MyItemsViewProps) {
  const { user, pushToast } = useAuth();
  const [statusFilter, setStatusFilter] = useState<StatusFilterTab>('all');
  const [scope, setScope] = useState<ScopeFilter>('all');
  const [localSearch, setLocalSearch] = useState('');
  const [sortBy, setSortBy] = useState<SortOption>('newest');

  const [busyId, setBusyId] = useState<string | null>(null);
  const [foundTarget, setFoundTarget] = useState<ItemReport | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ItemReport | null>(null);
  const [inspectTarget, setInspectTarget] = useState<ItemReport | null>(null);
  const [editTarget, setEditTarget] = useState<ItemReport | null>(null);

  // Edit form fields
  const [editName, setEditName] = useState('');
  const [editCategory, setEditCategory] = useState<ItemCategory>('Electronics');
  const [editCustomCategory, setEditCustomCategory] = useState('');
  const [editBrand, setEditBrand] = useState('');
  const [editPrimaryColor, setEditPrimaryColor] = useState('');
  const [editDescription, setEditDescription] = useState('');
  const [editLocation, setEditLocation] = useState('');
  const [editLocationDetails, setEditLocationDetails] = useState<GeoLocationDetails | null>(null);
  const [showEditMapModal, setShowEditMapModal] = useState(false);
  const [editLostDate, setEditLostDate] = useState('');
  const [editStatus, setEditStatus] = useState<'LOST' | 'ARCHIVED'>('LOST');
  const [editSaving, setEditSaving] = useState(false);

  useEffect(() => {
    if (!editTarget) return;
    setEditName(editTarget.itemName);
    setEditCategory(editTarget.category);
    setEditCustomCategory(editTarget.customCategory ?? '');
    setEditBrand(editTarget.brand);
    setEditPrimaryColor(editTarget.primaryColor);
    setEditDescription(editTarget.description);
    setEditLocation(editTarget.generalLocation);
    if (editTarget.latitude && editTarget.longitude) {
      setEditLocationDetails({
        latitude: editTarget.latitude,
        longitude: editTarget.longitude,
        formattedAddress: editTarget.formattedAddress || editTarget.generalLocation,
        placeName: editTarget.placeName || '',
        street: editTarget.street || '',
        area: editTarget.area || '',
        city: editTarget.city || '',
        district: editTarget.district || '',
        state: editTarget.state || '',
        postalCode: editTarget.postalCode || '',
        country: editTarget.country || '',
        timestamp: editTarget.locationSelectedAt || undefined,
      });
    } else {
      setEditLocationDetails(null);
    }
    setEditLostDate(editTarget.reportedAt);
    setEditStatus(isItemArchivedStatus(editTarget.status) ? 'ARCHIVED' : 'LOST');
  }, [editTarget]);

  const lostItems = useMemo(
    () => items.filter((i) => i.reportType === 'lost' && i.status !== 'duplicate_merged'),
    [items]
  );

  // Dedicated owner-only list of recovered / archived items (never visible to other users)
  const myRecoveredItems = useMemo(() => {
    if (!user) return [];
    return lostItems
      .filter(
        (i) =>
          i.ownerId === user.id &&
          (isItemFoundStatus(i.status) || i.status === 'OWNER_ARCHIVE')
      )
      .sort((a, b) => {
        const dateA = new Date(a.foundAt ?? a.updatedAt).getTime();
        const dateB = new Date(b.foundAt ?? b.updatedAt).getTime();
        return dateB - dateA;
      });
  }, [lostItems, user]);

  const scopedItems = useMemo(() => {
    if (scope === 'mine' && user) {
      return lostItems.filter((i) => i.ownerId === user.id);
    }
    return lostItems;
  }, [lostItems, scope, user]);

  const statusCounts = useMemo(
    () => ({
      all: scopedItems.length,
      active: scopedItems.filter((i) => isItemActiveStatus(i.status)).length,
      found: scopedItems.filter((i) => isItemFoundStatus(i.status)).length,
      archived: scopedItems.filter((i) => isItemArchivedStatus(i.status)).length,
    }),
    [scopedItems]
  );

  const visibleItems = useMemo(() => {
    let list = scopedItems;

    if (statusFilter === 'active') {
      list = list.filter((i) => isItemActiveStatus(i.status));
    } else if (statusFilter === 'found') {
      list = list.filter((i) => isItemFoundStatus(i.status));
    } else if (statusFilter === 'archived') {
      list = list.filter((i) => isItemArchivedStatus(i.status));
    }

    const q = localSearch.trim().toLowerCase();
    if (q) {
      list = list.filter((i) =>
        `${i.itemName} ${i.category} ${i.customCategory ?? ''} ${i.description} ${i.generalLocation} ${i.formattedAddress ?? ''} ${i.placeName ?? ''} ${i.area ?? ''} ${i.city ?? ''} ${i.state ?? ''} ${i.postalCode ?? ''} ${i.referenceCode}`
          .toLowerCase()
          .includes(q)
      );
    }

    return [...list].sort((a, b) => {
      if (sortBy === 'oldest') {
        return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
      }
      if (sortBy === 'lost_date') {
        return b.reportedAt.localeCompare(a.reportedAt);
      }
      if (sortBy === 'name_asc') {
        return a.itemName.localeCompare(b.itemName);
      }
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    });
  }, [scopedItems, statusFilter, localSearch, sortBy]);

  const handleConfirmFound = async () => {
    if (!foundTarget || busyId) return;
    setBusyId(foundTarget.id);
    try {
      await apiRequest(`/api/reports/${foundTarget.id}/mark-found`, {
        method: 'POST',
      });
      pushToast(
        'success',
        'Item marked as FOUND. Public listings cleared and moved to My Recovered Items.'
      );
      setFoundTarget(null);
      await onRefresh();
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Unable to mark item as found.');
    } finally {
      setBusyId(null);
    }
  };

  const handleArchiveRecovered = async (item: ItemReport) => {
    if (busyId) return;
    setBusyId(item.id);
    try {
      await apiRequest(`/api/reports/${item.id}/archive`, {
        method: 'POST',
      });
      pushToast('success', `"${item.itemName}" moved to Owner Archive.`);
      await onRefresh();
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Unable to archive item.');
    } finally {
      setBusyId(null);
    }
  };

  const handleRerunMatch = async (itemId: string) => {
    setBusyId(itemId);
    try {
      await apiRequest('/api/ai/analyze', {
        method: 'POST',
        body: JSON.stringify({ itemId }),
      });
      const res = await apiRequest<{ matches: unknown[] }>('/api/matches/run', {
        method: 'POST',
        body: JSON.stringify({ itemId }),
      });
      pushToast(
        'success',
        `Investigation refreshed. ${res.matches.length} candidate match(es) evaluated.`
      );
      await onRefresh();
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Unable to run matching.');
    } finally {
      setBusyId(null);
    }
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editTarget) return;
    if (editCategory === 'Other' && editCustomCategory.trim().length < 2) {
      pushToast('error', 'Please specify your custom category when Other is selected.');
      return;
    }
    setEditSaving(true);
    try {
      await apiRequest(`/api/reports/${editTarget.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          itemName: editName,
          category: editCategory,
          customCategory: editCategory === 'Other' ? editCustomCategory.trim() : null,
          brand: editBrand || 'Unknown',
          primaryColor: editPrimaryColor,
          description: editDescription,
          generalLocation: editLocation,
          latitude: editLocationDetails?.latitude ?? editTarget.latitude ?? null,
          longitude: editLocationDetails?.longitude ?? editTarget.longitude ?? null,
          formattedAddress: editLocationDetails?.formattedAddress ?? editTarget.formattedAddress ?? null,
          placeName: editLocationDetails?.placeName ?? editTarget.placeName ?? null,
          street: editLocationDetails?.street ?? editTarget.street ?? null,
          area: editLocationDetails?.area ?? editTarget.area ?? null,
          city: editLocationDetails?.city ?? editTarget.city ?? null,
          district: editLocationDetails?.district ?? editTarget.district ?? null,
          state: editLocationDetails?.state ?? editTarget.state ?? null,
          postalCode: editLocationDetails?.postalCode ?? editTarget.postalCode ?? null,
          country: editLocationDetails?.country ?? editTarget.country ?? null,
          locationSelectedAt: editLocationDetails?.timestamp ?? editTarget.locationSelectedAt ?? null,
          reportedAt: editLostDate,
          status: isItemFoundStatus(editTarget.status)
            ? undefined
            : editStatus === 'ARCHIVED'
              ? 'ARCHIVED'
              : isItemArchivedStatus(editTarget.status)
                ? 'LOST'
                : undefined,
        }),
      });
      pushToast('success', `Updated "${editName}".`);
      setEditTarget(null);
      await onRefresh();
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Unable to update report.');
    } finally {
      setEditSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget || busyId) return;
    const deletedName = deleteTarget.itemName;
    const deletedRef = deleteTarget.referenceCode;
    setBusyId(deleteTarget.id);
    try {
      await apiRequest(`/api/reports/${deleteTarget.id}`, { method: 'DELETE' });
      pushToast('success', `Deleted "${deletedName}" (${deletedRef}) permanently.`);
      setDeleteTarget(null);
      await onRefresh();
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Unable to delete report.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-8">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#1A2D42]">Lost Items</h1>
          <p className="mt-1 text-sm text-[#64717D]">
            Manage active lost-item reports, run AI matching, mark your recovered belongings as found, or remove reports anytime.
          </p>
        </div>
        <button
          type="button"
          onClick={() => onNavigate('/report/lost')}
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-[12px] bg-[#1A2D42] text-white text-xs font-semibold hover:bg-[#2E4156] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Plus className="w-4 h-4" aria-hidden="true" />
          <span>Report Lost Item</span>
        </button>
      </div>

      {/* Filters, Search & Sort Bar (Glassmorphism) */}
      <div className="glass-stage-bg rounded-3xl border border-[#C5CDD1] p-4 sm:p-5 space-y-4 shadow-[0_8px_32px_rgba(26,45,66,0.06)]">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          {/* Status Filter Tabs */}
          <div className="flex flex-wrap items-center gap-1.5 p-1 rounded-[12px] bg-white/65 border border-[#C5CDD1] w-fit">
            {(
              [
                { id: 'all', label: `All Items (${statusCounts.all})` },
                { id: 'active', label: `Active (${statusCounts.active})` },
                { id: 'found', label: `Found (${statusCounts.found})` },
                { id: 'archived', label: `Owner Archive (${statusCounts.archived})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStatusFilter(tab.id)}
                className={`px-3 py-1.5 rounded-[9px] text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  statusFilter === tab.id
                    ? 'bg-[#1A2D42] text-white font-semibold shadow-xs'
                    : 'text-[#64717D] hover:text-[#263442]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {/* Ownership Scope Switch */}
          <div className="flex items-center gap-1 p-1 rounded-[12px] bg-white/65 border border-[#C5CDD1] w-fit">
            <button
              type="button"
              onClick={() => setScope('all')}
              className={`px-3 py-1.5 rounded-[9px] text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                scope === 'all'
                  ? 'bg-[#2E4156] text-white font-semibold'
                  : 'text-[#64717D] hover:text-[#263442]'
              }`}
            >
              All Visible
            </button>
            <button
              type="button"
              onClick={() => setScope('mine')}
              className={`px-3 py-1.5 rounded-[9px] text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                scope === 'mine'
                  ? 'bg-[#2E4156] text-white font-semibold'
                  : 'text-[#64717D] hover:text-[#263442]'
              }`}
            >
              My Reports Only
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
          <div className="sm:col-span-8 relative">
            <Search className="w-4 h-4 text-[#2E4156] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none z-10" />
            <input
              type="search"
              value={localSearch}
              onChange={(e) => setLocalSearch(e.target.value)}
              aria-label="Search lost items"
              placeholder="Search by item name, category, location, or reference code..."
              className="glass-input w-full pl-10 pr-4 py-2.5 text-sm"
            />
          </div>

          <div className="sm:col-span-4">
            <label htmlFor="lost-sort" className="sr-only">
              Sort lost items
            </label>
            <select
              id="lost-sort"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SortOption)}
              className="glass-input w-full px-3.5 py-2.5 text-sm cursor-pointer"
            >
              <option value="newest">Sort: Newest First</option>
              <option value="oldest">Sort: Oldest First</option>
              <option value="lost_date">Sort: Lost Date</option>
              <option value="name_asc">Sort: Name (A–Z)</option>
            </select>
          </div>
        </div>
      </div>

      {/* Lost Items Grid */}
      {visibleItems.length === 0 ? (
        <EmptyState
          title="No lost item reports match your filter"
          description="File a lost item report or clear the active filters to view available lost-item listings."
          actionLabel="Report a Lost Item"
          onAction={() => onNavigate('/report/lost')}
        />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {visibleItems.map((item) => {
            const isOwner = Boolean(user && item.ownerId === user.id);
            const isFound = isItemFoundStatus(item.status);
            const isActive = isItemActiveStatus(item.status);
            const isArchived = isItemArchivedStatus(item.status);
            const displayCat =
              item.category === 'Other' && item.customCategory
                ? `${item.category} (${item.customCategory})`
                : item.category;

            return (
              <article
                key={item.id}
                data-testid={`lost-item-card-${item.id}`}
                className="rounded-2xl border border-[#C5CDD1] bg-white overflow-hidden flex flex-col shadow-[0_1px_3px_rgba(26,45,66,0.06)] hover:border-[#2E4156] transition-colors"
              >
                <div className="grid grid-cols-1 sm:grid-cols-12 flex-1">
                  <div className="sm:col-span-5">
                    <ItemImage
                      src={item.imageUrls[0]}
                      alt={item.itemName}
                      category={item.category}
                      className="w-full h-52 sm:h-full"
                    />
                  </div>

                  <div className="sm:col-span-7 p-5 flex flex-col justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div className="flex items-center gap-2">
                          <span className="font-num font-semibold text-[#2E4156]">
                            {item.referenceCode}
                          </span>
                          {isOwner ? (
                            <span className="px-2 py-0.5 rounded-[6px] bg-[#1A2D42] text-[10px] font-semibold text-white">
                              Your Report
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 rounded-[6px] bg-[#D4D8DD] border border-[#C5CDD1] text-[10px] font-medium text-[#263442]">
                              Community Report
                            </span>
                          )}
                        </div>
                        <StatusIndicator status={item.status} />
                      </div>

                      <h2 className="mt-2.5 text-base font-display font-bold text-[#1A2D42]">
                        {item.itemName}
                      </h2>

                      <p className="mt-0.5 text-xs font-medium text-[#64717D]">
                        {displayCat} · {item.brand} · {item.primaryColor}
                      </p>

                      <p className="mt-2 text-xs text-[#64717D] line-clamp-2 leading-relaxed">
                        {item.description}
                      </p>

                      <div className="mt-3 pt-3 border-t border-[#D4D8DD] space-y-1.5 text-xs text-[#64717D]">
                        <div className="flex items-center gap-1.5">
                          <MapPin className="w-3.5 h-3.5 text-[#2E4156] shrink-0" aria-hidden="true" />
                          <span className="truncate">{item.generalLocation}</span>
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5">
                            <Calendar className="w-3.5 h-3.5 text-[#2E4156] shrink-0" aria-hidden="true" />
                            <span className="font-num tabular-nums">Lost: {item.reportedAt}</span>
                          </span>
                          <span className="inline-flex items-center gap-1 text-[11px] text-[#87929B]">
                            <Clock className="w-3 h-3 text-[#64717D]" aria-hidden="true" />
                            <span className="font-num tabular-nums">{item.approximateTime}</span>
                          </span>
                        </div>
                        {isFound && item.foundAt && (
                          <div className="text-[11px] font-semibold text-[#438C78] font-num">
                            Recovered on {new Date(item.foundAt).toLocaleString()}
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Action Area — Strict Owner-Only Controls */}
                    <div className="pt-3 border-t border-[#D4D8DD] space-y-2">
                      {isOwner ? (
                        <>
                          <div className="flex flex-wrap items-center gap-2">
                            {isActive && (
                              <button
                                type="button"
                                disabled={busyId === item.id}
                                onClick={() => setFoundTarget(item)}
                                className="flex-1 min-w-[140px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-[10px] bg-[#1A2D42] text-xs font-bold text-white hover:bg-[#2E4156] transition-colors disabled:opacity-60 whitespace-nowrap cursor-pointer"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                                <span>FOUND THIS ITEM</span>
                              </button>
                            )}

                            {isFound && (
                              <button
                                type="button"
                                disabled={busyId === item.id}
                                onClick={() => void handleArchiveRecovered(item)}
                                className="flex-1 min-w-[140px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-[10px] bg-[#438C78]/12 border border-[#438C78]/45 text-xs font-semibold text-[#296354] hover:bg-[#438C78]/20 whitespace-nowrap cursor-pointer"
                              >
                                <Archive className="w-3.5 h-3.5" aria-hidden="true" />
                                <span>Move to Owner Archive</span>
                              </button>
                            )}

                            {isArchived && (
                              <span className="flex-1 inline-flex items-center justify-center px-3 py-2 rounded-[10px] bg-[#D4D8DD] border border-[#C5CDD1] text-xs font-semibold text-[#64717D] whitespace-nowrap">
                                Owner Archive (Private)
                              </span>
                            )}

                            <button
                              type="button"
                              onClick={() => setEditTarget(item)}
                              aria-label={`Edit ${item.itemName}`}
                              className="inline-flex items-center gap-1 px-2.5 py-2 rounded-[10px] border border-[#C5CDD1] bg-white text-xs font-medium text-[#263442] hover:bg-[#D4D8DD] cursor-pointer"
                            >
                              <Pencil className="w-3.5 h-3.5 text-[#2E4156]" aria-hidden="true" />
                              <span>Edit</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => setDeleteTarget(item)}
                              aria-label={`Delete ${item.itemName}`}
                              className="inline-flex items-center gap-1 px-2.5 py-2 rounded-[10px] border border-[#C86D72]/50 bg-white text-xs font-medium text-[#8B353B] hover:bg-[#C86D72]/15 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>Delete</span>
                            </button>
                          </div>

                          {isActive && (
                            <div className="flex items-center justify-between gap-2">
                              <button
                                type="button"
                                disabled={busyId === item.id}
                                onClick={() => void handleRerunMatch(item.id)}
                                className="inline-flex items-center gap-1.5 text-xs font-medium text-[#2E4156] hover:text-[#1A2D42] hover:underline disabled:opacity-50 cursor-pointer"
                              >
                                <RefreshCw
                                  className={`w-3.5 h-3.5 ${busyId === item.id ? 'animate-spin' : ''}`}
                                  aria-hidden="true"
                                />
                                <span>Re-run AI Match</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => setInspectTarget(item)}
                                className="inline-flex items-center gap-1 text-xs font-medium text-[#64717D] hover:text-[#263442] cursor-pointer"
                              >
                                <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                                <span>Details</span>
                              </button>
                            </div>
                          )}
                        </>
                      ) : (
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] text-[#64717D]">
                            Creator-locked actions
                          </span>
                          <button
                            type="button"
                            onClick={() => setInspectTarget(item)}
                            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-[10px] bg-[#D4D8DD] border border-[#C5CDD1] text-xs font-semibold text-[#263442] hover:bg-[#C0C8CA] cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5 text-[#1A2D42]" aria-hidden="true" />
                            <span>Inspect Details</span>
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Dedicated Owner-Only Section: My Recovered Items */}
      <section
        aria-labelledby="my-recovered-items-heading"
        className="rounded-3xl border border-[#3B4D60] bg-[#1A2D42] text-white p-6 space-y-4 shadow-md"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-[#3B4D60]">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#2E4156] border border-[#3B4D60] flex items-center justify-center shrink-0">
              <PackageCheck className="w-5 h-5 text-[#86C9B6]" aria-hidden="true" />
            </div>
            <div>
              <h2 id="my-recovered-items-heading" className="text-lg font-display font-bold text-white">
                My Recovered Items
              </h2>
              <p className="text-xs text-[#C0C8CA]">
                Private recovery history visible only to you. Public search listings and AI matching stop immediately when an item is marked FOUND.
              </p>
            </div>
          </div>
          <span className="font-num text-xs font-semibold px-3 py-1 rounded-[8px] bg-[#2E4156] border border-[#3B4D60] text-[#D4D8DD] whitespace-nowrap">
            {myRecoveredItems.length} Recovered Record(s)
          </span>
        </div>

        {myRecoveredItems.length === 0 ? (
          <div className="rounded-2xl border border-[#3B4D60] bg-[#2E4156]/60 p-5 text-xs text-[#C0C8CA]">
            You have no recovered items yet. Once you click &ldquo;FOUND THIS ITEM&rdquo; on one of your active lost reports, its private recovery record appears here.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {myRecoveredItems.map((rec) => (
              <div
                key={`recovered-${rec.id}`}
                data-testid={`recovered-item-card-${rec.id}`}
                className="rounded-2xl border border-[#3B4D60] bg-[#2E4156] p-4 flex flex-col sm:flex-row gap-4"
              >
                <ItemImage
                  src={rec.imageUrls[0]}
                  alt={rec.itemName}
                  category={rec.category}
                  compact
                  className="w-full sm:w-24 h-24 rounded-[12px] shrink-0"
                />
                <div className="flex-1 min-w-0 flex flex-col justify-between gap-2">
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-num text-[11px] font-semibold text-[#C0C8CA]">
                        {rec.referenceCode}
                      </span>
                      <StatusIndicator
                        status={rec.status === 'OWNER_ARCHIVE' ? 'OWNER_ARCHIVE' : 'FOUND'}
                        variant="dark"
                      />
                    </div>
                    <h3 className="mt-1 text-sm font-display font-bold text-white truncate">
                      {rec.itemName}
                    </h3>
                    <div className="mt-1.5 space-y-0.5 text-[11px] text-[#D4D8DD] font-num">
                      <p>Original Report Date: {rec.reportedAt}</p>
                      <p className="text-[#86C9B6]">
                        Recovered Date:{' '}
                        {rec.foundAt
                          ? new Date(rec.foundAt).toLocaleDateString()
                          : new Date(rec.updatedAt).toLocaleDateString()}
                      </p>
                      <p className="text-[#C0C8CA]">
                        Status: {rec.status === 'OWNER_ARCHIVE' ? 'OWNER ARCHIVE' : 'FOUND'} · Removed from Explore
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[#3B4D60]">
                    {rec.status !== 'OWNER_ARCHIVE' && (
                      <button
                        type="button"
                        disabled={busyId === rec.id}
                        onClick={() => void handleArchiveRecovered(rec)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-[8px] bg-[#1A2D42] border border-[#3B4D60] text-[11px] font-semibold text-white hover:bg-[#3B4D60] cursor-pointer"
                      >
                        <Archive className="w-3 h-3" aria-hidden="true" />
                        <span>Move to Archive</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setInspectTarget(rec)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-[8px] bg-white/10 text-[11px] font-medium text-[#D4D8DD] hover:bg-white/20 cursor-pointer"
                    >
                      <Eye className="w-3 h-3" aria-hidden="true" />
                      <span>History</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeleteTarget(rec)}
                      aria-label={`Delete recovered item ${rec.itemName}`}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-[8px] border border-[#C86D72]/50 text-[11px] font-medium text-[#F4B6B9] hover:bg-[#C86D72]/20 ml-auto cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" aria-hidden="true" />
                      <span>Delete</span>
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Found Confirmation Dialog */}
      <ConfirmModal
        open={Boolean(foundTarget)}
        title="Confirm Item Recovery"
        description="Have you successfully recovered your lost item? Marking it FOUND removes it immediately from Explore and public AI matching while preserving it under My Recovered Items."
        confirmLabel="Yes, I Found It."
        cancelLabel="Cancel"
        loading={Boolean(busyId)}
        itemPreview={
          foundTarget
            ? {
                name: foundTarget.itemName,
                imageUrl: foundTarget.imageUrls[0],
                category: foundTarget.category,
              }
            : undefined
        }
        onCancel={() => setFoundTarget(null)}
        onConfirm={() => void handleConfirmFound()}
      />

      {/* Delete Confirmation Modal (with Item Name, Photograph & exact prompt) */}
      <ConfirmModal
        open={Boolean(deleteTarget)}
        title="Delete Lost Item Report"
        description="Are you sure you want to delete this item report?"
        confirmLabel="Delete"
        cancelLabel="Cancel"
        tone="danger"
        loading={Boolean(busyId)}
        itemPreview={
          deleteTarget
            ? {
                name: deleteTarget.itemName,
                imageUrl: deleteTarget.imageUrls[0],
                category:
                  deleteTarget.category === 'Other' && deleteTarget.customCategory
                    ? `Other (${deleteTarget.customCategory})`
                    : deleteTarget.category,
              }
            : undefined
        }
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => void handleDelete()}
      />

      {/* Edit Lost Item Modal (Owner Only + Glassmorphism) */}
      {editTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#1A2D42]/65 backdrop-blur-[2px] p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="edit-lost-item-title"
        >
          <div className="w-full max-w-lg rounded-[20px] glass-stage-bg bg-white border border-[#C5CDD1] p-6 shadow-2xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-3 border-b border-[#C5CDD1]">
              <h2 id="edit-lost-item-title" className="text-lg font-display font-bold text-[#1A2D42]">
                Edit Lost Item Report
              </h2>
              <button
                type="button"
                onClick={() => setEditTarget(null)}
                aria-label="Close edit modal"
                className="p-1.5 rounded-[8px] text-[#64717D] hover:bg-white/70"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveEdit} className="mt-4 space-y-3.5">
              <div>
                <label htmlFor="edit-name" className="block text-xs font-semibold text-[#263442] mb-1">
                  Item Name
                </label>
                <input
                  id="edit-name"
                  type="text"
                  required
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="glass-input w-full px-3.5 py-2.5 text-sm"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="edit-cat" className="block text-xs font-semibold text-[#263442] mb-1">
                    Category
                  </label>
                  <CategorySelect
                    id="edit-cat"
                    value={editCategory}
                    onChange={(val) => {
                      setEditCategory(val as ItemCategory);
                      if (val !== 'Other') setEditCustomCategory('');
                    }}
                  />
                </div>
                <div>
                  <label htmlFor="edit-color" className="block text-xs font-semibold text-[#263442] mb-1">
                    Primary Color
                  </label>
                  <input
                    id="edit-color"
                    type="text"
                    required
                    value={editPrimaryColor}
                    onChange={(e) => setEditPrimaryColor(e.target.value)}
                    className="glass-input w-full px-3.5 py-2.5 text-sm"
                  />
                </div>
              </div>

              {editCategory === 'Other' && (
                <div>
                  <label htmlFor="edit-custom-cat" className="block text-xs font-semibold text-[#1A2D42] mb-1">
                    Specify your item category *
                  </label>
                  <input
                    id="edit-custom-cat"
                    type="text"
                    required
                    value={editCustomCategory}
                    onChange={(e) => setEditCustomCategory(e.target.value)}
                    className="glass-input w-full px-3.5 py-2.5 text-sm"
                  />
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="edit-brand" className="block text-xs font-semibold text-[#263442] mb-1">
                    Brand
                  </label>
                  <input
                    id="edit-brand"
                    type="text"
                    value={editBrand}
                    onChange={(e) => setEditBrand(e.target.value)}
                    className="glass-input w-full px-3.5 py-2.5 text-sm"
                  />
                </div>
                <div>
                  <label htmlFor="edit-date" className="block text-xs font-semibold text-[#263442] mb-1">
                    Lost Date
                  </label>
                  <input
                    id="edit-date"
                    type="date"
                    required
                    value={editLostDate}
                    onChange={(e) => setEditLostDate(e.target.value)}
                    className="glass-input w-full px-3.5 py-2.5 text-sm font-num"
                  />
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label htmlFor="edit-loc" className="block text-xs font-semibold text-[#263442]">
                    General Lost Location
                  </label>
                  <button
                    type="button"
                    onClick={() => setShowEditMapModal(true)}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#1A2D42] hover:text-[#2E4156] cursor-pointer"
                  >
                    <MapPin className="w-3.5 h-3.5 text-[#2E4156]" />
                    <span>{editLocationDetails ? 'Adjust Map Pin' : 'Pin on Live Map'}</span>
                  </button>
                </div>
                <input
                  id="edit-loc"
                  type="text"
                  required
                  value={editLocation}
                  onChange={(e) => setEditLocation(e.target.value)}
                  className="glass-input w-full px-3.5 py-2.5 text-sm"
                />
                {editLocationDetails && (
                  <div className="mt-1.5 flex items-center justify-between gap-2 px-3 py-1.5 rounded-lg border border-[#438C78]/30 bg-[#438C78]/10 text-[11px] text-[#263442]">
                    <span className="truncate font-medium">{editLocationDetails.formattedAddress}</span>
                  </div>
                )}
              </div>

              <div>
                <label htmlFor="edit-desc" className="block text-xs font-semibold text-[#263442] mb-1">
                  Description
                </label>
                <textarea
                  id="edit-desc"
                  rows={3}
                  required
                  value={editDescription}
                  onChange={(e) => setEditDescription(e.target.value)}
                  className="glass-input w-full px-3.5 py-2.5 text-sm"
                />
              </div>

              {!isItemFoundStatus(editTarget.status) && editTarget.status !== 'OWNER_ARCHIVE' && (
                <div>
                  <label htmlFor="edit-status" className="block text-xs font-semibold text-[#263442] mb-1">
                    Report Status
                  </label>
                  <select
                    id="edit-status"
                    value={editStatus}
                    onChange={(e) => setEditStatus(e.target.value as 'LOST' | 'ARCHIVED')}
                    className="glass-input w-full px-3.5 py-2.5 text-sm cursor-pointer"
                  >
                    <option value="LOST">Active (Lost)</option>
                    <option value="ARCHIVED">Archived</option>
                  </select>
                </div>
              )}

              <div className="pt-3 flex items-center justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setEditTarget(null)}
                  className="px-4 py-2 rounded-[10px] bg-white/80 border border-[#C5CDD1] text-sm font-medium text-[#263442] hover:bg-white cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={editSaving}
                  className="px-4 py-2 rounded-[10px] bg-[#1A2D42] text-sm font-semibold text-white hover:bg-[#2E4156] disabled:opacity-60 cursor-pointer"
                >
                  {editSaving ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {showEditMapModal && (
        <LiveMapLocationPicker
          initialLat={editLocationDetails?.latitude ?? editTarget?.latitude ?? null}
          initialLng={editLocationDetails?.longitude ?? editTarget?.longitude ?? null}
          initialAddress={editLocation}
          onConfirm={(loc) => {
            setEditLocationDetails(loc);
            const parts = [
              loc.placeName && loc.placeName !== 'Selected Point' ? loc.placeName : '',
              loc.area,
              loc.city,
              loc.state,
            ].filter((v, idx, arr) => Boolean(v) && arr.indexOf(v) === idx);
            setEditLocation(parts.length > 0 ? parts.join(', ') : loc.formattedAddress);
            setShowEditMapModal(false);
          }}
          onClose={() => setShowEditMapModal(false)}
        />
      )}

      {/* Inspect Details Modal */}
      {inspectTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#1A2D42]/65 backdrop-blur-[2px] p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="inspect-lost-title"
        >
          <div className="w-full max-w-xl rounded-[20px] border border-[#C5CDD1] bg-white overflow-hidden shadow-2xl max-h-[90vh] flex flex-col">
            <ItemImage
              src={inspectTarget.imageUrls[0]}
              alt={inspectTarget.itemName}
              category={inspectTarget.category}
              className="w-full h-56 shrink-0"
            />
            <div className="p-6 overflow-y-auto space-y-4">
              <div className="flex items-center justify-between gap-2">
                <span className="font-num text-xs font-semibold text-[#2E4156]">
                  {inspectTarget.referenceCode}
                </span>
                <StatusIndicator status={inspectTarget.status} />
              </div>
              <h2 id="inspect-lost-title" className="text-xl font-display font-bold text-[#1A2D42]">
                {inspectTarget.itemName}
              </h2>
              <p className="text-sm text-[#64717D] leading-relaxed">{inspectTarget.description}</p>

              <div className="grid grid-cols-2 gap-3 text-xs bg-[#D4D8DD]/45 border border-[#C5CDD1] rounded-2xl p-4">
                <div>
                  <span className="text-[#64717D] block">Category</span>
                  <span className="text-[#263442] font-semibold">
                    {inspectTarget.category === 'Other' && inspectTarget.customCategory
                      ? `Other (${inspectTarget.customCategory})`
                      : inspectTarget.category}
                  </span>
                </div>
                <div>
                  <span className="text-[#64717D] block">Brand &amp; Color</span>
                  <span className="text-[#263442] font-semibold">
                    {inspectTarget.brand} · {inspectTarget.primaryColor}
                  </span>
                </div>
                <div>
                  <span className="text-[#64717D] block">General Lost Location</span>
                  <span className="text-[#263442] font-semibold block">{inspectTarget.generalLocation}</span>
                  {inspectTarget.formattedAddress &&
                    inspectTarget.formattedAddress !== inspectTarget.generalLocation && (
                      <span className="text-[11px] text-[#64717D] block mt-0.5">
                        {inspectTarget.formattedAddress}
                      </span>
                    )}
                </div>
                <div>
                  <span className="text-[#64717D] block">Lost Date &amp; Time</span>
                  <span className="text-[#263442] font-num font-semibold">
                    {inspectTarget.reportedAt} · {inspectTarget.approximateTime}
                  </span>
                </div>
              </div>

              <div className="rounded-2xl border border-[#3B4D60] bg-[#2E4156] p-3.5 flex items-start gap-2.5 text-xs text-white">
                <ShieldCheck className="w-4 h-4 text-[#D4D8DD] shrink-0 mt-0.5" aria-hidden="true" />
                <span>
                  {user && inspectTarget.ownerId === user.id
                    ? 'You are the verified creator of this report. Only you can edit, archive, delete, or mark this item as found.'
                    : 'Only the original creator of this lost-item report can mark it as found, edit it, or delete it.'}
                </span>
              </div>

              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setInspectTarget(null)}
                  className="px-4 py-2 rounded-[10px] bg-[#D4D8DD] text-sm font-medium text-[#263442] hover:bg-[#C0C8CA]"
                >
                  Close
                </button>
                {user &&
                  inspectTarget.ownerId === user.id &&
                  isItemActiveStatus(inspectTarget.status) && (
                    <button
                      type="button"
                      onClick={() => {
                        const target = inspectTarget;
                        setInspectTarget(null);
                        setFoundTarget(target);
                      }}
                      className="px-4 py-2 rounded-[10px] bg-[#1A2D42] text-white text-sm font-semibold hover:bg-[#2E4156]"
                    >
                      FOUND THIS ITEM
                    </button>
                  )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
