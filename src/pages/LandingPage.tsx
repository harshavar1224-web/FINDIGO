import { useEffect, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  Lock,
  ScanSearch,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { apiRequest } from '../lib/api.ts';
import { useAuth } from '../context/AuthContext.tsx';
import type { PlatformStats } from '../types/reclaim.ts';
import { ConfidenceMeter } from '../components/ui/ConfidenceMeter.tsx';
import { ItemImage } from '../components/ui/ItemImage.tsx';
import { FindigoLogo } from '../components/ui/BrandLogo.tsx';

interface LandingPageProps {
  onNavigate: (path: string) => void;
}

interface DemoPair {
  id: string;
  label: string;
  lostTitle: string;
  lostMeta: string;
  foundTitle: string;
  foundMeta: string;
  image: string;
  confidence: number;
  classification: string;
  signals: Array<{ name: string; score: number }>;
  explanation: string;
  questionPreview: string;
}

const DEMO_PAIRS: DemoPair[] = [
  {
    id: 'headphones',
    label: 'Wireless Headphones',
    lostTitle: 'Matte Black Wireless Headphones',
    lostMeta: 'Lost Dec 8 · Central Library North Wing',
    foundTitle: 'Black Over-Ear Headphones (Silver Hinges)',
    foundMeta: 'Found Dec 8 · Central Library 2nd Floor',
    image: '/src/assets/images/item_headphones_black_1796877880660.jpg',
    confidence: 92,
    classification: 'Strong potential match',
    signals: [
      { name: 'Semantic', score: 94 },
      { name: 'Visual', score: 96 },
      { name: 'Brand & Cat.', score: 100 },
      { name: 'Distinctive', score: 88 },
      { name: 'Proximity', score: 95 },
    ],
    explanation:
      'Strong match: both reports describe matte black over-ear wireless headphones with brushed silver hinges, a left hinge scuff, and were logged within 2 hours at Central University Library.',
    questionPreview:
      'Detective Question: What initials are etched inside the right headband adjustment slider?',
  },
  {
    id: 'backpack',
    label: 'Canvas Backpack',
    lostTitle: 'Navy Blue Canvas Commuter Backpack',
    lostMeta: 'Lost Dec 7 · Doe Memorial Reading Hall',
    foundTitle: 'Dark Blue Canvas Backpack with Leather Pulls',
    foundMeta: 'Found Dec 9 · Memorial Reading Hall East Bench',
    image: '/src/assets/images/item_backpack_blue_1796877878996.jpg',
    confidence: 79,
    classification: 'Likely match',
    signals: [
      { name: 'Semantic', score: 82 },
      { name: 'Visual', score: 88 },
      { name: 'Brand & Cat.', score: 84 },
      { name: 'Distinctive', score: 74 },
      { name: 'Proximity', score: 78 },
    ],
    explanation:
      'Likely match: matching navy canvas body, brown leather zipper pulls, Origin brand, and shared reading hall coordinates.',
    questionPreview:
      'Detective Question: Name two specific personal items kept inside the zippered inner pocket.',
  },
  {
    id: 'wallet',
    label: 'Leather Wallet',
    lostTitle: 'Brown Pebbled Leather Bifold Wallet',
    lostMeta: 'Lost Dec 6 · Student Union Atrium',
    foundTitle: 'Brown Leather Bifold Wallet',
    foundMeta: 'Found Dec 7 · Student Union Espresso Counter',
    image: '/src/assets/images/item_wallet_brown_1796877879693.jpg',
    confidence: 76,
    classification: 'Likely match',
    signals: [
      { name: 'Semantic', score: 80 },
      { name: 'Visual', score: 85 },
      { name: 'Brand & Cat.', score: 62 },
      { name: 'Distinctive', score: 75 },
      { name: 'Proximity', score: 92 },
    ],
    explanation:
      'Likely match: full-grain brown leather bifold with contrast cream stitching recovered in the same Student Union building within 15 hours.',
    questionPreview:
      'Detective Question: What transit card digits or keepsake photo were tucked behind the ID window?',
  },
];

const FAQS = [
  {
    q: 'How does FINDIGO protect confidential item details from false claims?',
    a: 'Every report separates public appearance fields from private ownership identifiers. Confidential attributes—such as inner engravings, serial fragments, or wallet contents—are never displayed publicly and are encrypted at rest.',
  },
  {
    q: 'Does AI automatically approve handing over an item?',
    a: 'No. FINDIGO uses AI to analyze photos, compute weighted match confidence, and evaluate verification answers, but human confirmation from the involved parties is strictly enforced before contact sharing or handover completion.',
  },
  {
    q: 'How do I mark my lost item as found once I get it back?',
    a: 'Open the Lost Items section in your dashboard and click "FOUND THIS ITEM" on your report. Only the authenticated original creator of that report is authorized to confirm recovery and update its status to FOUND.',
  },
  {
    q: 'Can I test the matching and verification workflow immediately?',
    a: 'Yes. Sign in with the built-in Demo Environment accounts on the Sign In page to inspect real seeded reports, trigger AI investigations, answer detective verification questions, and test owner-only recovery confirmation.',
  },
];

export function LandingPage({ onNavigate }: LandingPageProps) {
  const { user } = useAuth();
  const [selectedDemoId, setSelectedDemoId] = useState<string>('headphones');
  const [stats, setStats] = useState<PlatformStats | null>(null);
  const [openFaq, setOpenFaq] = useState<number | null>(0);

  useEffect(() => {
    void apiRequest<PlatformStats>('/api/stats')
      .then(setStats)
      .catch(() => null);
  }, []);

  const activeDemo = DEMO_PAIRS.find((p) => p.id === selectedDemoId) ?? DEMO_PAIRS[0];

  return (
    <div className="min-h-screen bg-[#D4D8DD] text-[#263442]">
      {/* HERO SECTION */}
      <section className="max-w-7xl mx-auto px-6 pt-12 pb-16 lg:pt-20 lg:pb-24">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-stretch">
          <div className="lg:col-span-6 flex flex-col justify-center">
            <p className="font-num text-xs font-bold uppercase tracking-wider text-[#2E4156] mb-4">
              FINDIGO · AI-Powered Lost &amp; Found Detective
            </p>
            <h1 className="font-display text-4xl sm:text-5xl lg:text-[54px] font-bold tracking-tight leading-[1.08] text-[#1A2D42] [text-wrap:balance]">
              Lost something? Let&apos;s bring it home.
            </h1>
            <p className="mt-5 text-base sm:text-lg text-[#64717D] leading-relaxed max-w-xl">
              An intelligent recovery network connecting lost belongings with the people who find them—investigating visual cues, calculating explainable match confidence, and verifying ownership before details are shared.
            </p>

            <div className="mt-8 flex flex-wrap items-center gap-4">
              <button
                type="button"
                onClick={() => onNavigate('/report/lost')}
                className="inline-flex items-center gap-2 px-6 py-3.5 rounded-[10px] bg-[#1A2D42] text-white text-sm font-semibold hover:bg-[#2E4156] transition-colors whitespace-nowrap shrink-0 shadow-xs"
              >
                <span>Report a Lost Item</span>
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => onNavigate('/explore')}
                className="inline-flex items-center gap-2 px-6 py-3.5 rounded-[10px] border border-[#C5CDD1] bg-white text-[#263442] text-sm font-semibold hover:bg-[#C0C8CA]/45 transition-colors whitespace-nowrap shrink-0"
              >
                <span>Explore FINDIGO</span>
              </button>
            </div>

            <div className="mt-10 pt-8 border-t border-[#C5CDD1] grid grid-cols-3 gap-3 sm:gap-6 max-w-lg">
              <div>
                <p className="font-num text-base sm:text-xl font-bold text-[#1A2D42] tabular-nums whitespace-nowrap">
                  6 Signals
                </p>
                <p className="text-xs text-[#64717D] mt-1">Weighted hybrid matching</p>
              </div>
              <div>
                <p className="font-num text-base sm:text-xl font-bold text-[#2E4156] tabular-nums whitespace-nowrap">
                  11 Stages
                </p>
                <p className="text-xs text-[#64717D] mt-1">Audited recovery tracker</p>
              </div>
              <div>
                <p className="font-num text-base sm:text-xl font-bold text-[#1A2D42] tabular-nums whitespace-nowrap">
                  Owner-Locked
                </p>
                <p className="text-xs text-[#64717D] mt-1">Encrypted private cues</p>
              </div>
            </div>
          </div>

          {/* Interactive Live Matching Demonstration (Dark Slate Feature Panel) */}
          <div className="lg:col-span-6 min-w-0 flex flex-col rounded-3xl border border-[#3B4D60] bg-[#1A2D42] text-white p-5 sm:p-6 shadow-xl">
            <div className="flex flex-col gap-3 pb-4 border-b border-[#3B4D60]">
              <div>
                <h2 className="text-sm font-display font-bold text-white">
                  Interactive AI Match Demonstration
                </h2>
                <p className="text-xs text-[#AAB7B7] mt-0.5">
                  Select a sample pair to inspect how FINDIGO correlates lost reports with evidence
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1 p-1 rounded-[10px] bg-[#2E4156] border border-[#3B4D60] w-fit max-w-full">
                {DEMO_PAIRS.map((pair) => (
                  <button
                    key={pair.id}
                    type="button"
                    onClick={() => setSelectedDemoId(pair.id)}
                    className={`px-3 py-1.5 rounded-[8px] text-xs font-medium transition-colors whitespace-nowrap ${
                      selectedDemoId === pair.id
                        ? 'bg-white text-[#1A2D42] font-semibold shadow-xs'
                        : 'text-[#C0C8CA] hover:text-white'
                    }`}
                  >
                    {pair.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="mt-5 grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="rounded-2xl border border-[#3B4D60] bg-[#2E4156] overflow-hidden min-w-0">
                <ItemImage src={activeDemo.image} alt={activeDemo.lostTitle} className="w-full h-32" />
                <div className="p-3.5">
                  <p className="text-[11px] font-semibold text-[#D5A65B]">LOST REPORT</p>
                  <p className="text-sm font-semibold text-white mt-1 line-clamp-2 min-h-[2.5rem]">
                    {activeDemo.lostTitle}
                  </p>
                  <p className="text-xs text-[#C0C8CA] mt-1">{activeDemo.lostMeta}</p>
                </div>
              </div>
              <div className="rounded-2xl border border-[#3B4D60] bg-[#2E4156] overflow-hidden min-w-0">
                <ItemImage src={activeDemo.image} alt={activeDemo.foundTitle} className="w-full h-32" />
                <div className="p-3.5">
                  <p className="text-[11px] font-semibold text-[#86C9B6]">MATCHED EVIDENCE</p>
                  <p className="text-sm font-semibold text-white mt-1 line-clamp-2 min-h-[2.5rem]">
                    {activeDemo.foundTitle}
                  </p>
                  <p className="text-xs text-[#C0C8CA] mt-1">{activeDemo.foundMeta}</p>
                </div>
              </div>
            </div>

            <div className="mt-5 pt-4 border-t border-[#3B4D60] space-y-4">
              <ConfidenceMeter
                score={activeDemo.confidence}
                classification={activeDemo.classification}
                dark
              />

              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                {activeDemo.signals.map((sig) => (
                  <div key={sig.name} className="rounded-[10px] bg-[#2E4156] border border-[#3B4D60] p-2.5">
                    <p className="text-[11px] text-[#C0C8CA] whitespace-nowrap">{sig.name}</p>
                    <p className="font-num text-sm font-bold text-white mt-1 tabular-nums">
                      {sig.score}%
                    </p>
                  </div>
                ))}
              </div>

              <p className="text-xs text-[#D4D8DD] leading-relaxed">{activeDemo.explanation}</p>

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-2 border-t border-[#3B4D60] text-xs">
                <span className="text-[#A5C4E0] font-medium leading-relaxed">
                  {activeDemo.questionPreview}
                </span>
                <button
                  type="button"
                  onClick={() => onNavigate('/explore')}
                  className="text-white font-semibold hover:underline whitespace-nowrap shrink-0 self-start sm:self-center"
                >
                  Inspect Live Feed
                </button>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 1. HOW FINDIGO WORKS */}
      <section id="how-it-works" className="border-t border-[#C5CDD1] bg-white py-20">
        <div className="max-w-7xl mx-auto px-6">
          <div className="max-w-2xl">
            <p className="font-num text-xs font-bold tracking-wider uppercase text-[#638AAE]">
              Workflow Architecture
            </p>
            <h2 className="mt-2 font-display text-3xl font-bold text-[#1A2D42]">
              How FINDIGO Works
            </h2>
            <p className="mt-3 text-base text-[#64717D]">
              Every report triggers structured vision extraction, cross-report similarity scoring, and
              private verification before contact details are ever shared.
            </p>
          </div>

          <div className="mt-12 grid grid-cols-1 md:grid-cols-3 gap-6">
            <div className="rounded-2xl border border-[#C5CDD1] bg-[#D4D8DD]/35 p-6">
              <p className="font-num text-xs font-bold text-[#2E4156]">01. Report &amp; Analyze</p>
              <h3 className="mt-3 text-lg font-display font-bold text-[#1A2D42]">
                Visual &amp; Structured Intake
              </h3>
              <p className="mt-2 text-sm text-[#64717D] leading-relaxed">
                Upload photographs and separate public details from private verification clues. Vision
                analysis extracts brand, color, material, and visible wear without guessing unknown traits.
              </p>
            </div>
            <div className="rounded-2xl border border-[#C5CDD1] bg-[#D4D8DD]/35 p-6">
              <p className="font-num text-xs font-bold text-[#2E4156]">02. Investigate &amp; Score</p>
              <h3 className="mt-3 text-lg font-display font-bold text-[#1A2D42]">
                Hybrid Confidence Engine
              </h3>
              <p className="mt-2 text-sm text-[#64717D] leading-relaxed">
                Six normalized signals compare semantic embeddings, visual attributes, distinctive marks,
                location distance, and time windows—producing clear, explainable confidence scores.
              </p>
            </div>
            <div className="rounded-2xl border border-[#C5CDD1] bg-[#D4D8DD]/35 p-6">
              <p className="font-num text-xs font-bold text-[#2E4156]">03. Verify &amp; Recover</p>
              <h3 className="mt-3 text-lg font-display font-bold text-[#1A2D42]">
                Detective Verification &amp; Handover
              </h3>
              <p className="mt-2 text-sm text-[#64717D] leading-relaxed">
                Tailored ownership questions test confidential details privately. Owners can confirm
                recovery directly in Lost Items or complete an audited 11-stage handover.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* 2. AI MATCH INTELLIGENCE & 3. SECURE OWNERSHIP VERIFICATION */}
      <section className="border-t border-[#C5CDD1] bg-[#D4D8DD] py-20">
        <div className="max-w-7xl mx-auto px-6 grid grid-cols-1 lg:grid-cols-2 gap-8">
          <div className="rounded-3xl border border-[#3B4D60] bg-[#2E4156] text-white p-8 flex flex-col justify-between shadow-md">
            <div>
              <div className="flex items-center gap-2.5 text-[#D4D8DD]">
                <ScanSearch className="w-5 h-5" aria-hidden="true" />
                <span className="text-sm font-semibold">AI Match Intelligence</span>
              </div>
              <h2 className="mt-4 font-display text-2xl font-bold text-white">
                Explainable scoring, never blind keyword search
              </h2>
              <p className="mt-3 text-sm text-[#D4D8DD] leading-relaxed">
                Two items in the same category never score high on category alone. Our scoring model
                weighs semantic similarity (25%), visual traits (25%), category &amp; brand (15%),
                distinctive markings (15%), location proximity (10%), and time window (10%).
              </p>
            </div>

            <div className="mt-8 space-y-3 border-t border-[#3B4D60] pt-6 text-sm">
              <div className="flex items-center justify-between">
                <span className="text-[#D4D8DD]">Strong potential match</span>
                <span className="font-num font-bold text-[#86C9B6] tabular-nums">85 – 100%</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[#D4D8DD]">Likely match</span>
                <span className="font-num font-bold text-[#A5C4E0] tabular-nums">70 – 84%</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[#D4D8DD]">Possible match</span>
                <span className="font-num font-bold text-[#E7C281] tabular-nums">50 – 69%</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[#AAB7B7]">Filtered below threshold</span>
                <span className="font-num text-[#AAB7B7] tabular-nums">&lt; 50%</span>
              </div>
            </div>
          </div>

          <div className="rounded-3xl border border-[#C5CDD1] bg-white p-8 flex flex-col justify-between shadow-[0_1px_3px_rgba(26,45,66,0.06)]">
            <div>
              <div className="flex items-center gap-2.5 text-[#1A2D42]">
                <Lock className="w-5 h-5" aria-hidden="true" />
                <span className="text-sm font-semibold">Secure Ownership Verification</span>
              </div>
              <h2 className="mt-4 font-display text-2xl font-bold text-[#1A2D42]">
                Proof before disclosure, human approval always
              </h2>
              <p className="mt-3 text-sm text-[#64717D] leading-relaxed">
                Confidential identifiers are encrypted with AES-256-GCM and withheld from public views.
                Only the verified original owner can authorize recovery or mark their lost item found.
              </p>
            </div>

            <ul className="mt-8 space-y-3 border-t border-[#D4D8DD] pt-6 text-sm text-[#263442]">
              <li className="flex items-start gap-2.5">
                <ShieldCheck className="w-4 h-4 text-[#438C78] mt-0.5 shrink-0" aria-hidden="true" />
                <span>Hidden answers are never revealed to claimants or public listings.</span>
              </li>
              <li className="flex items-start gap-2.5">
                <Sparkles className="w-4 h-4 text-[#638AAE] mt-0.5 shrink-0" aria-hidden="true" />
                <span>AI evaluates alignment, partial matches, and contradictions transparently.</span>
              </li>
              <li className="flex items-start gap-2.5">
                <CheckCircle2 className="w-4 h-4 text-[#1A2D42] mt-0.5 shrink-0" aria-hidden="true" />
                <span>Strict owner-only authorization protects every recovery confirmation.</span>
              </li>
            </ul>
          </div>
        </div>
      </section>

      {/* 4. RECOVERY JOURNEY & 5. REAL PLATFORM STATISTICS */}
      <section className="border-t border-[#C5CDD1] bg-white py-20">
        <div className="max-w-7xl mx-auto px-6">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-6">
            <div>
              <h2 className="font-display text-3xl font-bold text-[#1A2D42]">
                Tracked Recovery Journey
              </h2>
              <p className="mt-2 text-base text-[#64717D]">
                Every match advances through an auditable 11-stage investigation lifecycle.
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate(user ? '/dashboard' : '/auth')}
              className="text-sm font-semibold text-[#1A2D42] hover:text-[#2E4156] hover:underline whitespace-nowrap shrink-0"
            >
              {user ? 'Open your workspace' : 'Sign in to track active cases'}
            </button>
          </div>

          <div className="mt-10 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
            {[
              { step: '01', name: 'Report Submitted', desc: 'Photos & clues logged', active: true },
              { step: '02', name: 'AI Match Found', desc: 'Multi-signal scoring', active: true },
              { step: '03', name: 'Verification', desc: 'Private detective Q&A', active: false },
              { step: '04', name: 'Coordination', desc: 'Safe public desk meetup', active: false },
              { step: '05', name: 'Recovered', desc: 'Owner confirmed found', active: false },
            ].map((stage, idx) => (
              <div
                key={stage.step}
                className={`rounded-2xl border p-5 ${
                  idx === 0
                    ? 'bg-[#1A2D42] border-[#1A2D42] text-white'
                    : idx === 1
                      ? 'bg-[#2E4156] border-[#3B4D60] text-white'
                      : 'bg-[#D4D8DD]/45 border-[#C5CDD1] text-[#263442]'
                }`}
              >
                <span
                  className={`font-num text-xs font-bold ${
                    idx <= 1 ? 'text-[#C0C8CA]' : 'text-[#64717D]'
                  }`}
                >
                  {stage.step}
                </span>
                <h3 className="mt-2 text-sm font-display font-bold">{stage.name}</h3>
                <p className={`mt-1 text-xs ${idx <= 1 ? 'text-[#D4D8DD]' : 'text-[#64717D]'}`}>
                  {stage.desc}
                </p>
              </div>
            ))}
          </div>

          {/* Real Application Database Statistics */}
          <div className="mt-14 rounded-3xl border border-[#3B4D60] bg-[#1A2D42] text-white p-6 sm:p-8 shadow-lg">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-6 border-b border-[#3B4D60]">
              <div>
                <h3 className="text-base font-display font-bold text-white">
                  Live Platform Recovery Overview
                </h3>
                <p className="text-xs text-[#C0C8CA] mt-0.5">
                  Real-time counts from the application database
                </p>
              </div>
              <span className="px-3 py-1 rounded-[8px] bg-[#2E4156] border border-[#3B4D60] text-xs font-semibold text-[#D4D8DD] w-fit">
                {stats?.geminiConfigured ? 'Gemini AI: Active' : 'AI Mode: Local Heuristic'}
              </span>
            </div>

            <div className="mt-6 grid grid-cols-2 lg:grid-cols-4 gap-6">
              <div>
                <p className="text-xs text-[#C0C8CA]">Total Item Reports</p>
                <p className="mt-1 font-num text-2xl sm:text-3xl font-bold text-white tabular-nums">
                  {stats ? stats.totalReports : '—'}
                </p>
                <p className="text-[11px] text-[#AAB7B7] mt-1 tabular-nums">
                  {stats ? `${stats.demoReports} demo · ${stats.liveReports} user submissions` : 'Loading...'}
                </p>
              </div>
              <div>
                <p className="text-xs text-[#C0C8CA]">Active Investigations</p>
                <p className="mt-1 font-num text-2xl sm:text-3xl font-bold text-[#A5C4E0] tabular-nums">
                  {stats ? stats.activeInvestigations : '—'}
                </p>
                <p className="text-[11px] text-[#AAB7B7] mt-1">Open active cases</p>
              </div>
              <div>
                <p className="text-xs text-[#C0C8CA]">Identified Matches</p>
                <p className="mt-1 font-num text-2xl sm:text-3xl font-bold text-white tabular-nums">
                  {stats ? stats.potentialMatches : '—'}
                </p>
                <p className="text-[11px] text-[#AAB7B7] mt-1">Confidence ≥ 50%</p>
              </div>
              <div>
                <p className="text-xs text-[#C0C8CA]">Successfully Found</p>
                <p className="mt-1 font-num text-2xl sm:text-3xl font-bold text-[#86C9B6] tabular-nums">
                  {stats ? stats.recoveredItems : '—'}
                </p>
                <p className="text-[11px] text-[#AAB7B7] mt-1">Verified owner recoveries</p>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 6. FAQ */}
      <section className="border-t border-[#C5CDD1] bg-[#D4D8DD] py-20">
        <div className="max-w-4xl mx-auto px-6">
          <h2 className="font-display text-3xl font-bold text-[#1A2D42] text-center">
            Frequently Asked Questions
          </h2>
          <div className="mt-10 divide-y divide-[#D4D8DD] rounded-2xl border border-[#C5CDD1] bg-white overflow-hidden shadow-[0_1px_3px_rgba(26,45,66,0.06)]">
            {FAQS.map((item, idx) => {
              const isOpen = openFaq === idx;
              return (
                <div key={item.q}>
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    onClick={() => setOpenFaq(isOpen ? null : idx)}
                    className="w-full px-6 py-5 text-left flex items-center justify-between gap-4 hover:bg-[#D4D8DD]/25 transition-colors"
                  >
                    <span className="text-sm sm:text-base font-semibold text-[#263442]">{item.q}</span>
                    <ChevronDown
                      className={`w-4 h-4 text-[#2E4156] shrink-0 transition-transform ${
                        isOpen ? 'rotate-180' : ''
                      }`}
                    />
                  </button>
                  {isOpen && (
                    <div className="px-6 pb-5 text-sm text-[#64717D] leading-relaxed">
                      {item.a}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* 7. FINAL CTA */}
      <section className="border-t border-[#3B4D60] bg-[#2E4156] text-white py-20">
        <div className="max-w-4xl mx-auto px-6 text-center">
          <p className="font-num text-xs font-bold uppercase tracking-wider text-[#C0C8CA]">
            FINDIGO Recovery Network
          </p>
          <h2 className="mt-2 font-display text-3xl sm:text-4xl font-bold text-white [text-wrap:balance]">
            Your Lost Item. Its Way Back.
          </h2>
          <p className="mt-4 text-base text-[#D4D8DD] max-w-xl mx-auto">
            File a structured FINDIGO lost item report in under two minutes or browse active reports across campus and city spaces.
          </p>
          <div className="mt-8 flex flex-wrap items-center justify-center gap-4">
            <button
              type="button"
              onClick={() => onNavigate('/report/lost')}
              className="px-6 py-3.5 rounded-[10px] bg-white text-[#1A2D42] text-sm font-semibold hover:bg-[#D4D8DD] transition-colors whitespace-nowrap"
            >
              Report a Lost Item
            </button>
            <button
              type="button"
              onClick={() => onNavigate('/explore')}
              className="px-6 py-3.5 rounded-[10px] border border-[#3B4D60] bg-[#1A2D42] text-white text-sm font-medium hover:bg-[#1A2D42]/80 transition-colors whitespace-nowrap"
            >
              Explore Active Reports
            </button>
          </div>
        </div>
      </section>

      {/* 8. FOOTER */}
      <footer className="border-t border-[#3B4D60] bg-[#1A2D42] text-[#C0C8CA] py-10">
        <div className="max-w-7xl mx-auto px-6 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs">
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              aria-label={user ? 'FINDIGO Dashboard' : 'FINDIGO Home'}
              onClick={() => onNavigate(user ? '/dashboard' : '/')}
              className="hover:opacity-90 transition-opacity cursor-pointer"
            >
              <FindigoLogo size="sm" variant="dark" />
            </button>
            <span className="text-[#87929B]">·</span>
            <span className="text-[#C0C8CA]">AI-Powered Lost &amp; Found Detective</span>
          </div>
          <div className="flex items-center gap-6">
            <button type="button" onClick={() => onNavigate('/explore')} className="hover:text-white font-medium">
              Explore
            </button>
            <button type="button" onClick={() => onNavigate('/report/lost')} className="hover:text-white font-medium">
              Report Lost
            </button>
            <button
              type="button"
              onClick={() => onNavigate(user ? '/dashboard' : '/auth')}
              className="hover:text-white font-medium"
            >
              {user ? 'Dashboard' : 'Sign In'}
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
}
