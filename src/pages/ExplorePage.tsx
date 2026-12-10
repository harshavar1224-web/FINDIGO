import { useCallback, useEffect, useState } from 'react';
import { Calendar, HandHeart, MapPin, Plus, Search, ShieldCheck } from 'lucide-react';
import { apiRequest } from '../lib/api.ts';
import { useAuth } from '../context/AuthContext.tsx';
import type { GeoLocationDetails, ItemReport } from '../types/reclaim.ts';
import { isItemPubliclyDiscoverable } from '../lib/verification/evaluator.ts';
import { ItemImage } from '../components/ui/ItemImage.tsx';
import { StatusIndicator } from '../components/ui/StatusBadge.tsx';
import { EmptyState } from '../components/ui/EmptyState.tsx';
import { SkeletonCard } from '../components/ui/SkeletonCard.tsx';
import { CategorySelect } from '../components/ui/CategorySelect.tsx';
import { LiveMapLocationPicker } from '../components/maps/LiveMapLocationPicker.tsx';
import { FoundItemContactModal } from '../components/connect/FoundItemContactModal.tsx';

interface ExplorePageProps {
  onNavigate: (path: string) => void;
}

export function ExplorePage({ onNavigate }: ExplorePageProps) {
  const { user } = useAuth();
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('all');
  const [matchStatus, setMatchStatus] = useState('all');
  const [locationFilter, setLocationFilter] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [page, setPage] = useState(1);
  const [showMapPicker, setShowMapPicker] = useState(false);

  const [items, setItems] = useState<ItemReport[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedItem, setSelectedItem] = useState<ItemReport | null>(null);
  const [contactTarget, setContactTarget] = useState<ItemReport | null>(null);

  const handleTriggerFoundContact = (item: ItemReport) => {
    if (!user) {
      onNavigate('/auth');
      return;
    }
    setSelectedItem(null);
    setContactTarget(item);
  };

  const handleMapFilterSelect = useCallback((loc: GeoLocationDetails) => {
    const chosen = loc.area || loc.placeName || loc.city || loc.formattedAddress;
    setLocationFilter(chosen);
    setPage(1);
    setShowMapPicker(false);
  }, []);

  const loadReports = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({
        q: query,
        category,
        reportType: 'lost',
        matchStatus,
        location: locationFilter,
        dateFrom,
        page: String(page),
        limit: '9',
      });
      const data = await apiRequest<{
        items: ItemReport[];
        total: number;
        totalPages: number;
      }>(`/api/reports?${params.toString()}`);

      const discoverable = data.items.filter((item) => isItemPubliclyDiscoverable(item));
      setItems(discoverable);
      setTotal(data.total);
      setTotalPages(data.totalPages);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load reports.');
    } finally {
      setLoading(false);
    }
  }, [query, category, matchStatus, locationFilter, dateFrom, page]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadReports();
    }, 150);
    return () => clearTimeout(timer);
  }, [loadReports]);

  return (
    <div className="max-w-7xl mx-auto px-6 py-10">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-8 border-b border-[#C5CDD1]">
        <div>
          <p className="font-num text-xs font-bold uppercase tracking-wider text-[#2E4156]">
            Active Discovery Index
          </p>
          <h1 className="mt-1 font-display text-3xl font-bold text-[#1A2D42]">
            Explore Active Lost Item Reports
          </h1>
          <p className="mt-2 text-sm text-[#64717D] max-w-2xl">
            Browse currently missing items. Recovered and owner-archived items are automatically removed from public search and discovery.
          </p>
        </div>
        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={() => onNavigate('/report/lost')}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-[12px] bg-[#1A2D42] text-white text-sm font-semibold hover:bg-[#2E4156] transition-colors whitespace-nowrap cursor-pointer"
          >
            <Plus className="w-4 h-4" aria-hidden="true" />
            <span>Report Lost Item</span>
          </button>
        </div>
      </div>

      {/* Glassmorphism Search & Filters */}
      <div className="mt-6 glass-stage-bg rounded-3xl border border-[#C5CDD1] p-5 space-y-4 shadow-[0_8px_32px_rgba(26,45,66,0.08)]">
        <div className="relative">
          <Search className="w-4 h-4 text-[#2E4156] absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none z-10" />
          <input
            type="search"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setPage(1);
            }}
            aria-label="Natural language item search"
            placeholder='Try "Black wireless headphones near central library" or "brown leather wallet"...'
            className="glass-input w-full pl-11 pr-4 py-3 text-sm"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <label htmlFor="filter-category" className="block text-xs font-semibold text-[#263442] mb-1">
              Category
            </label>
            <CategorySelect
              id="filter-category"
              includeAllOption
              ariaLabel="Filter by category"
              value={category}
              onChange={(val) => {
                setCategory(val);
                setPage(1);
              }}
            />
          </div>

          <div>
            <label htmlFor="filter-status" className="block text-xs font-semibold text-[#263442] mb-1">
              Active Status
            </label>
            <select
              id="filter-status"
              value={matchStatus}
              onChange={(e) => {
                setMatchStatus(e.target.value);
                setPage(1);
              }}
              className="glass-input w-full px-3.5 py-2.5 text-sm cursor-pointer"
            >
              <option value="all">All Active Lost</option>
              <option value="active">Lost · Active</option>
              <option value="matched">Match Found</option>
            </select>
          </div>

          <div>
            <div className="flex items-center justify-between mb-1">
              <label htmlFor="filter-location" className="block text-xs font-semibold text-[#263442]">
                General Area
              </label>
              <button
                type="button"
                onClick={() => setShowMapPicker(true)}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#1A2D42] hover:text-[#2E4156] cursor-pointer"
                title="Select location on live map"
              >
                <MapPin className="w-3 h-3 text-[#2E4156]" />
                <span>Pick on Map</span>
              </button>
            </div>
            <input
              id="filter-location"
              type="text"
              value={locationFilter}
              onChange={(e) => {
                setLocationFilter(e.target.value);
                setPage(1);
              }}
              placeholder="e.g. Library, Union, or pick on map"
              className="glass-input w-full px-3.5 py-2.5 text-sm"
            />
          </div>

          <div>
            <label htmlFor="filter-date" className="block text-xs font-semibold text-[#263442] mb-1">
              Lost Date From
            </label>
            <input
              id="filter-date"
              type="date"
              value={dateFrom}
              onChange={(e) => {
                setDateFrom(e.target.value);
                setPage(1);
              }}
              className="glass-input w-full px-3.5 py-2.5 text-sm font-num"
            />
          </div>
        </div>
      </div>

      {/* Results Header */}
      <div className="mt-6 flex items-center justify-between text-xs text-[#64717D]">
        <span className="font-num font-medium tabular-nums">
          {total} active lost report(s) available
        </span>
        {(query || category !== 'all' || matchStatus !== 'all' || locationFilter || dateFrom) && (
          <button
            type="button"
            onClick={() => {
              setQuery('');
              setCategory('all');
              setMatchStatus('all');
              setLocationFilter('');
              setDateFrom('');
              setPage(1);
            }}
            className="text-[#1A2D42] font-semibold hover:underline cursor-pointer"
          >
            Reset all filters
          </button>
        )}
      </div>

      {/* Content Grid */}
      <div className="mt-5">
        {loading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {Array.from({ length: 6 }).map((_, i) => (
              <SkeletonCard key={i} />
            ))}
          </div>
        ) : error ? (
          <EmptyState
            title="Could not load reports"
            description={error}
            actionLabel="Retry"
            onAction={() => void loadReports()}
          />
        ) : items.length === 0 ? (
          <EmptyState
            title="No active lost reports match your filter"
            description="Try broadening your natural-language description or clearing location and date filters."
            actionLabel="Clear Filters"
            onAction={() => {
              setQuery('');
              setCategory('all');
              setMatchStatus('all');
              setLocationFilter('');
              setDateFrom('');
            }}
          />
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {items.map((item) => {
              const displayCat =
                item.category === 'Other' && item.customCategory
                  ? `${item.category} (${item.customCategory})`
                  : item.category;
              return (
                <article
                  key={item.id}
                  className="rounded-2xl border border-[#C5CDD1] bg-white overflow-hidden flex flex-col hover:border-[#2E4156] transition-colors shadow-[0_1px_3px_rgba(26,45,66,0.06)]"
                >
                  <ItemImage
                    src={item.imageUrls[0]}
                    alt={item.itemName}
                    category={item.category}
                    className="w-full h-48"
                  />
                  <div className="p-5 flex-1 flex flex-col">
                    <div className="flex items-center justify-between gap-2 text-xs text-[#64717D]">
                      <span className="font-num font-semibold text-[#2E4156]">
                        {item.referenceCode}
                      </span>
                      <StatusIndicator status={item.status} />
                    </div>

                    <h2 className="mt-2.5 text-base font-display font-bold text-[#263442] line-clamp-1">
                      {item.itemName}
                    </h2>

                    <div className="mt-1 flex items-center gap-2 text-xs text-[#64717D]">
                      <span>{displayCat}</span>
                      <span aria-hidden="true">·</span>
                      <span>{item.primaryColor}</span>
                    </div>

                    <p className="mt-3 text-sm text-[#64717D] line-clamp-2 flex-1">
                      {item.description}
                    </p>

                    <div className="mt-4 pt-3 border-t border-[#D4D8DD] space-y-1.5 text-xs text-[#64717D]">
                      <div className="flex items-center gap-1.5">
                        <MapPin className="w-3.5 h-3.5 shrink-0 text-[#2E4156]" aria-hidden="true" />
                        <span className="truncate">{item.generalLocation}</span>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5">
                          <Calendar className="w-3.5 h-3.5 shrink-0 text-[#2E4156]" aria-hidden="true" />
                          <span className="font-num tabular-nums">Lost {item.reportedAt}</span>
                        </span>
                        <span className="font-num text-[11px] text-[#87929B]">
                          {item.approximateTime}
                        </span>
                      </div>
                    </div>

                    <div className="mt-4 flex flex-col sm:flex-row gap-2">
                      <button
                        type="button"
                        onClick={() => setSelectedItem(item)}
                        className="flex-1 py-2.5 px-3 rounded-[10px] border border-[#C5CDD1] bg-[#D4D8DD]/65 text-xs font-semibold text-[#263442] hover:bg-[#2E4156] hover:text-white hover:border-[#2E4156] transition-colors cursor-pointer"
                      >
                        Inspect Details
                      </button>
                      {(!user || user.id !== item.ownerId) && item.reportType === 'lost' && (
                        <button
                          type="button"
                          onClick={() => handleTriggerFoundContact(item)}
                          className="flex-1 inline-flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-[10px] bg-[#1A2D42] text-white text-xs font-semibold hover:bg-[#2E4156] transition-colors cursor-pointer"
                        >
                          <HandHeart className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                          <span>I Found This Item</span>
                        </button>
                      )}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>

      {/* Pagination */}
      {totalPages > 1 && (
        <div className="mt-8 flex items-center justify-center gap-3">
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            className="px-4 py-2 rounded-[10px] border border-[#C5CDD1] bg-white text-xs font-medium text-[#263442] disabled:opacity-40 hover:bg-[#C0C8CA]/45"
          >
            Previous
          </button>
          <span className="font-num text-xs text-[#263442] font-medium tabular-nums">
            Page {page} of {totalPages}
          </span>
          <button
            type="button"
            disabled={page >= totalPages}
            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            className="px-4 py-2 rounded-[10px] border border-[#C5CDD1] bg-white text-xs font-medium text-[#263442] disabled:opacity-40 hover:bg-[#C0C8CA]/45"
          >
            Next
          </button>
        </div>
      )}

      {/* Privacy-Safe Detail Modal */}
      {selectedItem && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#1A2D42]/65 backdrop-blur-[2px] p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="explore-modal-title"
        >
          <div className="w-full max-w-2xl rounded-[20px] border border-[#C5CDD1] bg-white overflow-hidden shadow-2xl max-h-[90vh] flex flex-col">
            <ItemImage
              src={selectedItem.imageUrls[0]}
              alt={selectedItem.itemName}
              category={selectedItem.category}
              className="w-full h-56 shrink-0"
            />
            <div className="p-6 overflow-y-auto space-y-4">
              <div className="flex items-center justify-between gap-2">
                <span className="font-num text-xs font-semibold text-[#2E4156]">
                  {selectedItem.referenceCode}
                </span>
                <StatusIndicator status={selectedItem.status} />
              </div>
              <h2 id="explore-modal-title" className="text-xl font-display font-bold text-[#1A2D42]">
                {selectedItem.itemName}
              </h2>
              <p className="text-sm text-[#64717D] leading-relaxed">{selectedItem.description}</p>

              <div className="grid grid-cols-2 gap-3 text-xs bg-[#D4D8DD]/45 border border-[#C5CDD1] rounded-2xl p-4">
                <div>
                  <span className="text-[#64717D] block">Category</span>
                  <span className="text-[#263442] font-semibold">
                    {selectedItem.category === 'Other' && selectedItem.customCategory
                      ? `Other (${selectedItem.customCategory})`
                      : selectedItem.category}
                  </span>
                </div>
                <div>
                  <span className="text-[#64717D] block">Brand</span>
                  <span className="text-[#263442] font-semibold">{selectedItem.brand}</span>
                </div>
                <div>
                  <span className="text-[#64717D] block">General Lost Location</span>
                  <span className="text-[#263442] font-semibold block">{selectedItem.generalLocation}</span>
                  {selectedItem.formattedAddress &&
                    selectedItem.formattedAddress !== selectedItem.generalLocation && (
                      <span className="text-[11px] text-[#64717D] block mt-0.5">
                        {selectedItem.formattedAddress}
                      </span>
                    )}
                </div>
                <div>
                  <span className="text-[#64717D] block">Lost Date &amp; Time</span>
                  <span className="text-[#263442] font-num font-semibold">
                    {selectedItem.reportedAt} · {selectedItem.approximateTime}
                  </span>
                </div>
              </div>

              <div className="rounded-2xl border border-[#3B4D60] bg-[#2E4156] p-3.5 flex items-start gap-2.5 text-xs text-white">
                <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5 text-[#D4D8DD]" aria-hidden="true" />
                <span>
                  Confidential identifying attributes and direct contact details are hidden. Only the original owner who created this report can mark it as found in Lost Items.
                </span>
              </div>

              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setSelectedItem(null)}
                  className="px-4 py-2.5 rounded-[10px] bg-[#D4D8DD] text-sm font-medium text-[#263442] hover:bg-[#C0C8CA]"
                >
                  Close
                </button>
                {user && selectedItem.ownerId === user.id ? (
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedItem(null);
                      onNavigate('/dashboard?tab=lost');
                    }}
                    className="px-4 py-2.5 rounded-[10px] bg-[#1A2D42] text-white text-sm font-semibold hover:bg-[#2E4156]"
                  >
                    Manage in Lost Items
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => handleTriggerFoundContact(selectedItem)}
                    className="inline-flex items-center gap-2 px-4 py-2.5 rounded-[10px] bg-[#1A2D42] text-white text-sm font-semibold hover:bg-[#2E4156] cursor-pointer"
                  >
                    <HandHeart className="w-4 h-4" aria-hidden="true" />
                    <span>{user ? 'I Found This Item' : 'Sign In — I Found This Item'}</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {contactTarget && (
        <FoundItemContactModal
          item={contactTarget}
          onClose={() => setContactTarget(null)}
          onOpenedConversation={(convId, pendingDraft) => {
            if (pendingDraft && typeof window !== 'undefined') {
              window.sessionStorage.setItem(`findigo_connect_draft:${convId}`, pendingDraft);
            }
            setContactTarget(null);
            onNavigate(`/dashboard?tab=messages&connect=${encodeURIComponent(convId)}`);
          }}
        />
      )}

      {showMapPicker && (
        <LiveMapLocationPicker
          initialAddress={locationFilter}
          onConfirm={handleMapFilterSelect}
          onClose={() => setShowMapPicker(false)}
        />
      )}
    </div>
  );
}
