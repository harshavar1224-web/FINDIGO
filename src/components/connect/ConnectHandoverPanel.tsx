import React, { useState } from 'react';
import {
  CalendarClock,
  CheckCircle2,
  Handshake,
  Lock,
  MapPin,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import type {
  ConnectConversationView,
  ConnectHandoverRecord,
  DecryptedConnectPayload,
  GeoLocationDetails,
} from '../../types/reclaim.ts';
import { useAuth } from '../../context/AuthContext.tsx';
import { LiveMapLocationPicker } from '../maps/LiveMapLocationPicker.tsx';
import { IndiaMiniMapPreview } from './IndiaMiniMapPreview.tsx';

export interface DecryptedHandoverItem {
  record: ConnectHandoverRecord;
  proposal?: DecryptedConnectPayload['handover'];
}

interface ConnectHandoverPanelProps {
  conversation: ConnectConversationView;
  handovers: DecryptedHandoverItem[];
  onProposeHandover: (input: {
    locationLabel: string;
    area?: string;
    city?: string;
    latitude?: number | null;
    longitude?: number | null;
    proposedTime: string;
    note?: string;
  }) => Promise<void>;
  onHandoverAction: (
    handoverId: string,
    action: 'accept' | 'decline' | 'mark_handed_over' | 'owner_confirm_receipt'
  ) => Promise<void>;
}

export function ConnectHandoverPanel({
  conversation,
  handovers,
  onProposeHandover,
  onHandoverAction,
}: ConnectHandoverPanelProps) {
  const { user } = useAuth();
  const isOwner = conversation.myRole === 'owner';
  const [locationLabel, setLocationLabel] = useState('');
  const [pickedGeo, setPickedGeo] = useState<GeoLocationDetails | null>(null);
  const [proposedTime, setProposedTime] = useState('');
  const [note, setNote] = useState('');
  const [showMapPicker, setShowMapPicker] = useState(false);
  const [busy, setBusy] = useState(false);

  const handlePropose = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!locationLabel.trim() || !proposedTime.trim()) return;
    setBusy(true);
    try {
      await onProposeHandover({
        locationLabel: locationLabel.trim(),
        area: pickedGeo?.area,
        city: pickedGeo?.city,
        latitude: pickedGeo?.latitude ?? null,
        longitude: pickedGeo?.longitude ?? null,
        proposedTime: proposedTime.trim(),
        note: note.trim(),
      });
      setLocationLabel('');
      setPickedGeo(null);
      setProposedTime('');
      setNote('');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="p-4 space-y-4 bg-[#D4D8DD]/25 border-b border-[#C5CDD1] max-h-[360px] overflow-y-auto">
      {/* Safety Guidance Banner */}
      <div className="rounded-xl border border-[#3B4D60] bg-[#2E4156] p-3 text-xs text-white flex items-start gap-2.5">
        <ShieldCheck className="w-4 h-4 text-[#86C9B6] shrink-0 mt-0.5" />
        <span>
          <strong>Safe Handover Protocol:</strong> Meet only in well-lit public places (police help desk, campus security, metro station concourse, or bank lobby). Never share your home address, financial PINs, or OTPs. Only the original owner can confirm receipt and mark the lost item recovered.
        </span>
      </div>

      {conversation.status !== 'recovered' && conversation.status !== 'closed' && (
        <form onSubmit={handlePropose} className="rounded-xl border border-[#C5CDD1] bg-white p-3.5 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-display font-bold text-[#1A2D42] flex items-center gap-1.5">
              <Handshake className="w-4 h-4 text-[#2E4156]" />
              <span>Propose Public Handover Point</span>
            </span>
            <button
              type="button"
              onClick={() => setShowMapPicker(true)}
              className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#1A2D42] hover:underline cursor-pointer"
            >
              <MapPin className="w-3.5 h-3.5" />
              <span>Pick Public Spot on India Map</span>
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <input
              type="text"
              value={locationLabel}
              onChange={(e) => setLocationLabel(e.target.value)}
              placeholder="e.g. Central Library Security Desk, Bengaluru"
              className="glass-input px-3 py-2 text-xs"
              required
            />
            <input
              type="datetime-local"
              value={proposedTime}
              onChange={(e) => setProposedTime(e.target.value)}
              aria-label="Proposed handover date and time"
              className="glass-input px-3 py-2 text-xs font-num"
              required
            />
          </div>

          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Optional public landmark note (never enter home address)..."
              className="glass-input flex-1 px-3 py-2 text-xs"
            />
            <button
              type="submit"
              disabled={busy || !locationLabel.trim() || !proposedTime.trim()}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#1A2D42] text-white text-xs font-semibold hover:bg-[#2E4156] disabled:opacity-50 cursor-pointer"
            >
              <Lock className="w-3.5 h-3.5" />
              <span>Send Encrypted Proposal</span>
            </button>
          </div>
        </form>
      )}

      {handovers.length > 0 && (
        <div className="space-y-3">
          {handovers.map(({ record, proposal }) => {
            const iProposed = record.proposedBy === user?.id;
            return (
              <div key={record.id} className="rounded-xl border border-[#C5CDD1] bg-white p-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-display font-bold text-[#1A2D42] flex items-center gap-1.5">
                    <CalendarClock className="w-4 h-4 text-[#2E4156]" />
                    <span>{proposal?.locationLabel || 'Encrypted Public Handover'}</span>
                  </span>
                  <span className="px-2 py-0.5 rounded bg-[#638AAE]/15 text-[10px] font-bold uppercase text-[#1A2D42]">
                    {record.status.replace('_', ' ')}
                  </span>
                </div>

                {proposal && (
                  <div className="text-xs text-[#64717D] space-y-1">
                    <p className="font-num text-[#263442]">
                      Proposed Time: {new Date(proposal.proposedTime).toLocaleString()}
                    </p>
                    {proposal.note && <p>Note: {proposal.note}</p>}
                    {proposal.latitude != null && proposal.longitude != null && (
                      <IndiaMiniMapPreview
                        latitude={proposal.latitude}
                        longitude={proposal.longitude}
                        label={proposal.locationLabel}
                        heightClass="h-32"
                      />
                    )}
                  </div>
                )}

                {conversation.status !== 'recovered' && conversation.status !== 'closed' && (
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    {!iProposed && record.status === 'proposed' && (
                      <>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={async () => {
                            setBusy(true);
                            try {
                              await onHandoverAction(record.id, 'accept');
                            } finally {
                              setBusy(false);
                            }
                          }}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#438C78] text-white text-xs font-semibold hover:bg-[#357563] cursor-pointer"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Accept Meetup</span>
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={async () => {
                            setBusy(true);
                            try {
                              await onHandoverAction(record.id, 'decline');
                            } finally {
                              setBusy(false);
                            }
                          }}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[#C86D72] text-[#8B353B] text-xs font-semibold hover:bg-[#C86D72]/10 cursor-pointer"
                        >
                          <XCircle className="w-3.5 h-3.5" />
                          <span>Decline</span>
                        </button>
                      </>
                    )}

                    {(record.status === 'accepted' || record.status === 'proposed') && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={async () => {
                          setBusy(true);
                          try {
                            await onHandoverAction(record.id, 'mark_handed_over');
                          } finally {
                            setBusy(false);
                          }
                        }}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[#C5CDD1] bg-[#D4D8DD]/45 text-xs font-semibold text-[#1A2D42] hover:bg-[#D4D8DD] cursor-pointer"
                      >
                        <Handshake className="w-3.5 h-3.5" />
                        <span>Mark Item Handed Over</span>
                      </button>
                    )}

                    {isOwner && record.status !== 'completed' && record.status !== 'declined' && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={async () => {
                          setBusy(true);
                          try {
                            await onHandoverAction(record.id, 'owner_confirm_receipt');
                          } finally {
                            setBusy(false);
                          }
                        }}
                        className="inline-flex items-center gap-1 px-3.5 py-1.5 rounded-lg bg-[#1A2D42] text-white text-xs font-semibold hover:bg-[#2E4156] cursor-pointer"
                      >
                        <ShieldCheck className="w-3.5 h-3.5 text-[#86C9B6]" />
                        <span>Confirm Receipt &amp; Mark Recovered</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {showMapPicker && (
        <LiveMapLocationPicker
          initialLat={pickedGeo?.latitude ?? null}
          initialLng={pickedGeo?.longitude ?? null}
          onConfirm={(geo) => {
            setPickedGeo(geo);
            setLocationLabel(
              geo.placeName || geo.area || geo.city || geo.formattedAddress
            );
            setShowMapPicker(false);
          }}
          onClose={() => setShowMapPicker(false)}
        />
      )}
    </div>
  );
}
