import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Calendar,
  CheckCircle2,
  Loader2,
  Lock,
  MapPin,
  RefreshCw,
  Sparkles,
  Wand2,
} from 'lucide-react';
import { ApiError, apiRequest } from '../lib/api.ts';
import { useAuth } from '../context/AuthContext.tsx';
import {
  ITEM_CATEGORIES,
  type AiPhotoExtractionResult,
  type GeoLocationDetails,
  type ItemCategory,
  type ItemReport,
  type ReportType,
} from '../types/reclaim.ts';
import { ImageUploader } from '../components/ui/ImageUploader.tsx';
import { CategorySelect } from '../components/ui/CategorySelect.tsx';
import { TimePicker } from '../components/ui/TimePicker.tsx';
import { LocationCombobox } from '../components/ui/LocationCombobox.tsx';
import { ItemImage } from '../components/ui/ItemImage.tsx';
import { LiveMapLocationPicker } from '../components/maps/LiveMapLocationPicker.tsx';

interface ReportWizardPageProps {
  reportType?: ReportType;
  onNavigate: (path: string) => void;
}

type AiPopulatedKey =
  | 'itemName'
  | 'category'
  | 'brand'
  | 'primaryColor'
  | 'secondaryColor'
  | 'itemType'
  | 'modelInfo'
  | 'material'
  | 'distinctiveFeatures';

function logWizardAi(stage: string, meta: Record<string, unknown> = {}) {
  console.info(
    JSON.stringify({
      scope: 'AI_IMAGE_PIPELINE_CLIENT',
      timestamp: new Date().toISOString(),
      stage,
      ...meta,
    })
  );
}

function AiGeneratedBadge() {
  return (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[6px] bg-[#638AAE]/15 border border-[#638AAE]/40 text-[10px] font-semibold text-[#2E4156]">
      <Sparkles className="w-2.5 h-2.5 text-[#638AAE]" aria-hidden="true" />
      <span>AI Generated</span>
    </span>
  );
}

export function ReportWizardPage({ onNavigate }: ReportWizardPageProps) {
  const { user, pushToast } = useAuth();
  const [step, setStep] = useState(1);

  // Step 1: Photos & AI Vision Extraction
  const [imageUrls, setImageUrls] = useState<string[]>([]);
  const [uploadingPhotos, setUploadingPhotos] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [aiStatusNote, setAiStatusNote] = useState<string | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiPreview, setAiPreview] = useState<AiPhotoExtractionResult | null>(null);
  const [aiFields, setAiFields] = useState<Partial<Record<AiPopulatedKey, boolean>>>({});
  const manualEditsRef = useRef<Set<AiPopulatedKey>>(new Set());
  const analysisRequestIdRef = useRef(0);
  const analysisAbortRef = useRef<AbortController | null>(null);
  const lastAnalyzedSignatureRef = useRef<string>('');

  // Step 2: Item Details
  const [itemName, setItemName] = useState('');
  const [category, setCategory] = useState<ItemCategory>('Electronics');
  const [customCategory, setCustomCategory] = useState('');
  const [brand, setBrand] = useState('');
  const [primaryColor, setPrimaryColor] = useState('');
  const [secondaryColor, setSecondaryColor] = useState('');
  const [itemType, setItemType] = useState('');
  const [modelInfo, setModelInfo] = useState('');
  const [material, setMaterial] = useState('');
  const [distinctiveFeatures, setDistinctiveFeatures] = useState('');

  const markManualEdit = useCallback((field: AiPopulatedKey) => {
    manualEditsRef.current.add(field);
    setAiFields((prev) => (prev[field] ? { ...prev, [field]: false } : prev));
  }, []);

  useEffect(() => {
    return () => {
      analysisAbortRef.current?.abort();
    };
  }, []);

  // Step 3: Description & Location
  const [description, setDescription] = useState('');
  const [generalLocation, setGeneralLocation] = useState('');
  const [locationDetails, setLocationDetails] = useState<GeoLocationDetails | null>(null);
  const [showMapModal, setShowMapModal] = useState(false);
  const [locationType, setLocationType] = useState('Campus / Public Venue');
  const [confidentialAttributes, setConfidentialAttributes] = useState('');
  const [contactMethod, setContactMethod] = useState<
    'in_app_only' | 'email_after_confirmation' | 'campus_security_desk'
  >(user?.contactPreference ?? 'in_app_only');

  const handleMapLocationConfirm = useCallback(
    (loc: GeoLocationDetails) => {
      setLocationDetails(loc);
      const readableParts = [
        loc.placeName && loc.placeName !== 'Selected Point' ? loc.placeName : '',
        loc.area,
        loc.city,
        loc.state,
      ].filter((v, idx, arr) => Boolean(v) && arr.indexOf(v) === idx);
      const friendly =
        readableParts.length > 0
          ? readableParts.join(', ')
          : loc.formattedAddress;
      setGeneralLocation(friendly);
      setFieldErrors((f) => ({ ...f, generalLocation: false }));
      setShowMapModal(false);
      pushToast('success', `Location pinned: ${loc.placeName || loc.formattedAddress}`);
    },
    [pushToast]
  );

  // Step 4: Date & Approximate Time
  const [reportedAt, setReportedAt] = useState(new Date().toISOString().slice(0, 10));
  const [approximateTime, setApproximateTime] = useState('02:30 PM');

  // Submission State
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, boolean>>({});
  const [createdItem, setCreatedItem] = useState<ItemReport | null>(null);

  const applyAiExtraction = useCallback(
    (result: AiPhotoExtractionResult, forceOverwrite: boolean) => {
      try {
        const nextFlags: Partial<Record<AiPopulatedKey, boolean>> = { ...aiFields };
        const edited = manualEditsRef.current;

        const canUpdate = (field: AiPopulatedKey, currentVal: string) => {
          if (edited.has(field)) return false;
          return forceOverwrite || currentVal.trim().length === 0;
        };

        const updatedFieldNames: string[] = [];

        if (result.itemName && result.itemName !== 'Unknown' && canUpdate('itemName', itemName)) {
          setItemName(result.itemName);
          nextFlags.itemName = true;
          updatedFieldNames.push('itemName');
        }

        if (
          result.category &&
          ITEM_CATEGORIES.includes(result.category as ItemCategory) &&
          !edited.has('category') &&
          (forceOverwrite || !aiFields.category)
        ) {
          setCategory(result.category as ItemCategory);
          nextFlags.category = true;
          updatedFieldNames.push('category');
        }

        if (result.brand && canUpdate('brand', brand)) {
          setBrand(result.brand);
          nextFlags.brand = true;
          updatedFieldNames.push('brand');
        }

        if (result.primaryColor && result.primaryColor !== 'Unknown' && canUpdate('primaryColor', primaryColor)) {
          setPrimaryColor(result.primaryColor);
          nextFlags.primaryColor = true;
          updatedFieldNames.push('primaryColor');
        }

        if (result.secondaryColor && canUpdate('secondaryColor', secondaryColor)) {
          setSecondaryColor(result.secondaryColor);
          nextFlags.secondaryColor = true;
          updatedFieldNames.push('secondaryColor');
        }

        if (result.itemType && result.itemType !== 'Unknown' && canUpdate('itemType', itemType)) {
          setItemType(result.itemType);
          nextFlags.itemType = true;
          updatedFieldNames.push('itemType');
        }

        if (result.modelInfo && result.modelInfo !== 'Unknown' && canUpdate('modelInfo', modelInfo)) {
          setModelInfo(result.modelInfo);
          nextFlags.modelInfo = true;
          updatedFieldNames.push('modelInfo');
        }

        if (result.material && result.material !== 'Unknown' && canUpdate('material', material)) {
          setMaterial(result.material);
          nextFlags.material = true;
          updatedFieldNames.push('material');
        }

        const combinedMarks = [
          result.distinctiveFeatures,
          result.visibleDamage && result.visibleDamage !== 'None visible' && result.visibleDamage !== 'None'
            ? `Visible wear: ${result.visibleDamage}`
            : '',
          result.visibleText && result.visibleText !== 'None visible' && result.visibleText !== 'None'
            ? `Visible text: ${result.visibleText}`
            : '',
        ]
          .filter((s) => s && s !== 'None' && s !== 'Unknown')
          .join(' · ');

        if (combinedMarks && canUpdate('distinctiveFeatures', distinctiveFeatures)) {
          setDistinctiveFeatures(combinedMarks);
          nextFlags.distinctiveFeatures = true;
          updatedFieldNames.push('distinctiveFeatures');
        }

        setAiFields(nextFlags);
        logWizardAi('FORM_FIELDS_UPDATED', {
          updatedFields: updatedFieldNames,
          preservedManualEdits: Array.from(edited),
        });
      } catch (err) {
        logWizardAi('FORM_UPDATE_FAILED', {
          error: err instanceof Error ? err.message : 'Unknown form update error',
        });
      }
    },
    [
      aiFields,
      brand,
      distinctiveFeatures,
      itemName,
      itemType,
      material,
      modelInfo,
      primaryColor,
      secondaryColor,
    ]
  );

  const runPhotoAnalysis = useCallback(
    async (urlsToAnalyze: string[], forceOverwrite: boolean) => {
      if (urlsToAnalyze.length === 0) return;
      const signature = urlsToAnalyze.join('|');
      if (!forceOverwrite && signature === lastAnalyzedSignatureRef.current) return;

      analysisAbortRef.current?.abort();
      const controller = new AbortController();
      analysisAbortRef.current = controller;
      const requestSeq = ++analysisRequestIdRef.current;

      setAnalyzing(true);
      setAiError(null);
      setAiStatusNote(null);
      setError(null);

      logWizardAi('AI_ANALYSIS_TRIGGERED', {
        imageCount: urlsToAnalyze.length,
        forceRefresh: forceOverwrite,
        requestSeq,
      });

      try {
        const res = await apiRequest<{ extraction: AiPhotoExtractionResult }>(
          '/api/ai/analyze-photo',
          {
            method: 'POST',
            signal: controller.signal,
            body: JSON.stringify({
              imageUrls: urlsToAnalyze.slice(0, 2),
              forceRefresh: forceOverwrite,
            }),
          }
        );

        if (requestSeq !== analysisRequestIdRef.current) {
          return;
        }

        lastAnalyzedSignatureRef.current = signature;
        setAiPreview(res.extraction);
        setAiError(null);
        applyAiExtraction(res.extraction, forceOverwrite);
        setAiStatusNote('AI analysis completed. Please review the suggested details.');
        logWizardAi('AI_ANALYSIS_COMPLETED', {
          requestSeq,
          backendRequestId: res.extraction.requestId,
          cached: Boolean(res.extraction.cached),
          category: res.extraction.category,
        });
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          return;
        }
        if (requestSeq !== analysisRequestIdRef.current) {
          return;
        }

        const detail =
          err instanceof ApiError
            ? err.message
            : err instanceof Error
              ? err.message
              : 'Unable to analyze this image. Please try again.';

        setAiPreview(null);
        setAiError('Unable to analyze this image. Please try again.');
        setAiStatusNote(detail);
        logWizardAi('AI_REQUEST_FAILED', {
          requestSeq,
          failureStage: err instanceof ApiError ? err.failureStage : undefined,
          backendRequestId: err instanceof ApiError ? err.requestId : undefined,
          error: detail,
        });
      } finally {
        if (requestSeq === analysisRequestIdRef.current) {
          setAnalyzing(false);
        }
      }
    },
    [applyAiExtraction]
  );

  const handlePhotosChanged = (nextUrls: string[]) => {
    setImageUrls(nextUrls);
    if (nextUrls.length === 0) {
      analysisAbortRef.current?.abort();
      analysisRequestIdRef.current += 1;
      setAnalyzing(false);
      setAiPreview(null);
      setAiStatusNote(null);
      setAiError(null);
      lastAnalyzedSignatureRef.current = '';
      return;
    }
    const nextSignature = nextUrls.join('|');
    if (nextSignature !== lastAnalyzedSignatureRef.current) {
      void runPhotoAnalysis(nextUrls, false);
    }
  };

  if (!user) {
    return (
      <div className="max-w-2xl mx-auto px-6 py-16">
        <div className="rounded-2xl border border-[#C5CDD1] bg-white p-8 text-center shadow-[0_1px_3px_rgba(26,45,66,0.06)]">
          <Lock className="w-8 h-8 text-[#1A2D42] mx-auto mb-3" aria-hidden="true" />
          <h1 className="font-display text-2xl font-bold text-[#1A2D42]">
            Sign in to file a lost item report
          </h1>
          <p className="mt-2 text-sm text-[#64717D] max-w-md mx-auto">
            Authentication ties your report securely to your account so only you can mark it as found, manage private verification clues, and receive match alerts.
          </p>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => onNavigate('/auth')}
              className="px-5 py-2.5 rounded-[10px] bg-[#1A2D42] text-white text-sm font-semibold hover:bg-[#2E4156]"
            >
              Sign In or Create Account
            </button>
            <button
              type="button"
              onClick={() => onNavigate('/explore')}
              className="px-5 py-2.5 rounded-[10px] bg-[#D4D8DD] text-sm font-medium text-[#263442] hover:bg-[#C0C8CA]"
            >
              Browse Explore
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (createdItem) {
    const resolvedCategory =
      createdItem.category === 'Other' && createdItem.customCategory
        ? `Other — ${createdItem.customCategory}`
        : createdItem.category;
    return (
      <div className="max-w-2xl mx-auto px-6 py-16">
        <div className="rounded-2xl border border-[#C5CDD1] bg-white p-8 text-center shadow-[0_1px_3px_rgba(26,45,66,0.06)]">
          <CheckCircle2 className="w-10 h-10 text-[#438C78] mx-auto mb-4" aria-hidden="true" />
          <p className="font-num text-xs font-bold text-[#2E4156]">
            REPORT REFERENCE ID: {createdItem.referenceCode}
          </p>
          <h1 className="mt-2 font-display text-2xl font-bold text-[#1A2D42]">
            Lost Item Report Submitted
          </h1>
          <p className="mt-2 text-sm text-[#64717D] leading-relaxed">
            FINDIGO has stored &ldquo;{createdItem.itemName}&rdquo;, indexed it for active discovery, and evaluated candidate matches.
          </p>

          <div className="mt-6 rounded-2xl border border-[#C5CDD1] bg-[#D4D8DD]/45 p-4 text-left text-xs space-y-2">
            <div className="flex justify-between gap-4">
              <span className="text-[#64717D]">Status</span>
              <span className="text-[#1A2D42] font-semibold">{createdItem.status}</span>
            </div>
            <div className="flex justify-between gap-4">
              <span className="text-[#64717D]">Category</span>
              <span className="text-[#263442] font-medium">{resolvedCategory}</span>
            </div>
            <div className="flex justify-between gap-4">
              <span className="text-[#64717D]">General Area</span>
              <span className="text-[#263442] font-medium">{createdItem.generalLocation}</span>
            </div>
            <div className="flex justify-between gap-4">
              <span className="text-[#64717D]">Date &amp; Approximate Time</span>
              <span className="text-[#263442] font-num font-medium">
                {createdItem.reportedAt} · {createdItem.approximateTime}
              </span>
            </div>
          </div>

          <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => onNavigate('/dashboard?tab=lost')}
              className="px-5 py-2.5 rounded-[10px] bg-[#1A2D42] text-white text-sm font-semibold hover:bg-[#2E4156]"
            >
              View in Lost Items
            </button>
            <button
              type="button"
              onClick={() => onNavigate('/dashboard?tab=matches')}
              className="px-5 py-2.5 rounded-[10px] bg-[#D4D8DD] text-sm font-medium text-[#263442] hover:bg-[#C0C8CA]"
            >
              Inspect AI Matches
            </button>
          </div>
        </div>
      </div>
    );
  }

  const validateStep2 = () => {
    const errs: Record<string, boolean> = {};
    let msg: string | null = null;
    if (itemName.trim().length < 2) {
      errs.itemName = true;
      msg = msg || 'Please enter the item name (at least 2 characters).';
    }
    if (category === 'Other' && customCategory.trim().length < 2) {
      errs.customCategory = true;
      msg = msg || 'Please specify your item category when "Other" is selected.';
    }
    if (primaryColor.trim().length < 2) {
      errs.primaryColor = true;
      msg = msg || 'Please enter the primary color.';
    }
    setFieldErrors(errs);
    return msg;
  };

  const validateStep3 = () => {
    const errs: Record<string, boolean> = {};
    let msg: string | null = null;
    if (description.trim().length < 10) {
      errs.description = true;
      msg = msg || 'Please describe your lost item (at least 10 characters).';
    }
    if (generalLocation.trim().length < 2) {
      errs.generalLocation = true;
      msg = msg || 'Please provide the general location or building where it was lost.';
    }
    setFieldErrors(errs);
    return msg;
  };

  const validateStep4 = () => {
    const errs: Record<string, boolean> = {};
    let msg: string | null = null;
    if (!reportedAt) {
      errs.reportedAt = true;
      msg = msg || 'Please select the date your item was lost.';
    }
    if (!approximateTime || approximateTime.trim().length < 2) {
      errs.approximateTime = true;
      msg = msg || 'Please select an approximate time.';
    }
    setFieldErrors(errs);
    return msg;
  };

  const handleSubmit = async () => {
    const err2 = validateStep2();
    if (err2) {
      setError(err2);
      setStep(2);
      return;
    }
    const err3 = validateStep3();
    if (err3) {
      setError(err3);
      setStep(3);
      return;
    }
    const err4 = validateStep4();
    if (err4) {
      setError(err4);
      setStep(4);
      return;
    }

    setError(null);
    setSubmitting(true);
    try {
      const payload = {
        itemName: itemName.trim(),
        category,
        customCategory: category === 'Other' ? customCategory.trim() : null,
        brand: brand.trim() || 'Unknown',
        primaryColor: primaryColor.trim(),
        secondaryColor: secondaryColor.trim(),
        itemType: itemType.trim(),
        modelInfo: modelInfo.trim(),
        material: material.trim(),
        description: description.trim(),
        distinctiveFeatures: distinctiveFeatures.trim(),
        confidentialAttributes: confidentialAttributes.trim(),
        imageUrls,
        reportedAt,
        approximateTime,
        generalLocation: generalLocation.trim(),
        locationType: locationType.trim() || 'Public Venue',
        latitude: locationDetails?.latitude ?? null,
        longitude: locationDetails?.longitude ?? null,
        formattedAddress: locationDetails?.formattedAddress ?? null,
        placeName: locationDetails?.placeName ?? null,
        street: locationDetails?.street ?? null,
        area: locationDetails?.area ?? null,
        city: locationDetails?.city ?? null,
        district: locationDetails?.district ?? null,
        state: locationDetails?.state ?? null,
        postalCode: locationDetails?.postalCode ?? null,
        country: locationDetails?.country ?? null,
        locationSelectedAt: locationDetails?.timestamp ?? (locationDetails ? new Date().toISOString() : null),
        contactMethod,
      };

      const res = await apiRequest<{ item: ItemReport }>('/api/reports/lost', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setCreatedItem(res.item);
      pushToast('success', `Report ${res.item.referenceCode} submitted and investigation triggered.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to submit report.');
    } finally {
      setSubmitting(false);
    }
  };

  const steps = [
    { num: 1, label: 'Upload Your Item' },
    { num: 2, label: 'Item Details' },
    { num: 3, label: 'Description & Location' },
    { num: 4, label: 'Date & Time' },
    { num: 5, label: 'Review & Submit' },
  ];

  const displayCategory =
    category === 'Other' && customCategory.trim()
      ? `Other (${customCategory.trim()})`
      : category;

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 pt-10 pb-24">
      <div className="mb-8">
        <p className="font-num text-xs font-bold uppercase tracking-wider text-[#2E4156]">
          Lost Item Intake · Step {step} of 5
        </p>
        <h1 className="mt-1 font-display text-3xl font-bold text-[#1A2D42]">
          Report a Lost Item
        </h1>
        <p className="mt-1.5 text-sm text-[#64717D]">
          Upload clear reference photos for AI-assisted identification, refine item details, and set private verification clues.
        </p>
      </div>

      {/* 5-Step Progress Indicator */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 mb-8">
        {steps.map((s) => (
          <button
            key={s.num}
            type="button"
            disabled={s.num > step && !createdItem}
            onClick={() => {
              if (s.num < step) {
                setError(null);
                setStep(s.num);
              }
            }}
            className={`rounded-[12px] border px-3 py-2.5 text-xs text-left transition-colors ${
              step === s.num
                ? 'border-[#1A2D42] bg-[#1A2D42] text-white font-semibold shadow-sm'
                : step > s.num
                  ? 'border-[#3B4D60] bg-[#2E4156] text-white font-medium cursor-pointer hover:bg-[#1A2D42]'
                  : 'border-[#C5CDD1] bg-white/80 text-[#64717D] cursor-default'
            }`}
          >
            <span className="font-num font-bold block text-[11px]">0{s.num}</span>
            <span className="truncate block mt-0.5">{s.label}</span>
          </button>
        ))}
      </div>

      {error && (
        <div
          role="alert"
          className="mb-6 rounded-[14px] border border-[#C86D72] bg-white px-4 py-3 text-sm text-[#8B353B] flex items-center gap-2.5"
        >
          <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      {/* Glassmorphism Stage Container */}
      <div className="glass-stage-bg rounded-3xl border border-[#C5CDD1] p-6 sm:p-8 shadow-[0_8px_32px_rgba(26,45,66,0.08)]">
        {/* STEP 1: UPLOAD YOUR ITEM */}
        {step === 1 && (
          <div className="space-y-6">
            <div>
              <h2 className="text-xl font-display font-bold text-[#1A2D42]">
                Let&apos;s identify your lost item.
              </h2>
              <p className="mt-1 text-sm text-[#64717D]">
                Upload a clear photograph. Our AI will automatically analyze the visible details.
              </p>
            </div>

            <ImageUploader
              value={imageUrls}
              onChange={handlePhotosChanged}
              onUploadStateChange={setUploadingPhotos}
              maxFiles={2}
            />

            {/* Manual Trigger + Analysis Indicator */}
            <div
              className={`flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl border p-4 backdrop-blur-md ${
                aiError
                  ? 'border-[#C86D72] bg-white/90'
                  : 'border-[#C5CDD1] bg-white/75'
              }`}
            >
              <div className="flex items-center gap-3 min-w-0">
                {analyzing ? (
                  <Loader2 className="w-5 h-5 text-[#2E4156] animate-spin shrink-0" aria-hidden="true" />
                ) : aiError ? (
                  <AlertCircle className="w-5 h-5 text-[#8B353B] shrink-0" aria-hidden="true" />
                ) : (
                  <Sparkles className="w-5 h-5 text-[#2E4156] shrink-0" aria-hidden="true" />
                )}
                <div className="min-w-0">
                  <p className={`text-xs font-semibold ${aiError ? 'text-[#8B353B]' : 'text-[#1A2D42]'}`}>
                    {analyzing
                      ? 'Analyzing your item...'
                      : aiError
                        ? aiError
                        : aiPreview
                          ? 'AI Visual Extraction Complete'
                          : imageUrls.length > 0
                            ? 'AI Visual Extraction Ready'
                            : 'Optional Photo AI Extraction'}
                  </p>
                  <p className="text-xs text-[#64717D] mt-0.5">
                    {analyzing
                      ? 'Extracting category, brand, primary colors, material, item type, and distinctive cues.'
                      : aiStatusNote ||
                        'Upload up to 2 photos (JPG, JPEG, PNG, WEBP). You can always refine extracted attributes in the next step.'}
                  </p>
                </div>
              </div>

              {imageUrls.length > 0 && (
                <button
                  type="button"
                  disabled={analyzing || uploadingPhotos}
                  onClick={() => void runPhotoAnalysis(imageUrls, true)}
                  className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-[10px] text-white text-xs font-semibold disabled:opacity-55 whitespace-nowrap shrink-0 cursor-pointer ${
                    aiError
                      ? 'bg-[#8B353B] hover:bg-[#70282D]'
                      : 'bg-[#2E4156] hover:bg-[#1A2D42]'
                  }`}
                >
                  {aiError ? (
                    <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                  ) : (
                    <Wand2 className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                  <span>
                    {analyzing
                      ? 'Analyzing...'
                      : aiError
                        ? 'Retry Analysis'
                        : 'Analyze Item'}
                  </span>
                </button>
              )}
            </div>

            {/* Extracted Attribute Preview */}
            {aiPreview && (
              <div className="rounded-2xl border border-[#C5CDD1] bg-white/85 backdrop-blur-md p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold uppercase tracking-wider text-[#2E4156]">
                    Extracted Visual Details
                  </span>
                  <AiGeneratedBadge />
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
                  <div>
                    <span className="text-[#64717D] block">Suggested Name</span>
                    <span className="font-semibold text-[#1A2D42]">{aiPreview.itemName || '—'}</span>
                  </div>
                  <div>
                    <span className="text-[#64717D] block">Category</span>
                    <span className="font-semibold text-[#1A2D42]">{aiPreview.category}</span>
                  </div>
                  <div>
                    <span className="text-[#64717D] block">Brand</span>
                    <span className="font-semibold text-[#1A2D42]">{aiPreview.brand}</span>
                  </div>
                  <div>
                    <span className="text-[#64717D] block">Colors</span>
                    <span className="font-semibold text-[#1A2D42]">
                      {aiPreview.primaryColor || '—'}
                      {aiPreview.secondaryColor && aiPreview.secondaryColor !== 'None'
                        ? ` / ${aiPreview.secondaryColor}`
                        : ''}
                    </span>
                  </div>
                  <div>
                    <span className="text-[#64717D] block">Item Type</span>
                    <span className="font-semibold text-[#1A2D42]">{aiPreview.itemType || '—'}</span>
                  </div>
                  <div>
                    <span className="text-[#64717D] block">Material / Shape</span>
                    <span className="font-semibold text-[#1A2D42]">
                      {[aiPreview.material, aiPreview.shape].filter(Boolean).join(' · ') || '—'}
                    </span>
                  </div>
                </div>
              </div>
            )}

            <div className="pt-2 flex items-center justify-between gap-3">
              <span className="text-xs text-[#64717D]">
                {imageUrls.length === 0
                  ? 'No photo yet? You can continue and enter item details manually.'
                  : `${imageUrls.length} of 2 photo(s) attached`}
              </span>
              <button
                type="button"
                disabled={analyzing || uploadingPhotos}
                onClick={() => {
                  setError(null);
                  setStep(2);
                }}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-[12px] bg-[#1A2D42] text-white text-sm font-semibold hover:bg-[#2E4156] disabled:opacity-60 cursor-pointer"
              >
                <span>Continue to Item Details</span>
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          </div>
        )}

        {/* STEP 2: ITEM DETAILS */}
        {step === 2 && (
          <div className="space-y-5">
            <div>
              <h2 className="text-xl font-display font-bold text-[#1A2D42]">
                Step 2: Item Details
              </h2>
              <p className="mt-1 text-sm text-[#64717D]">
                Verify or edit the extracted attributes. Fields marked AI Generated were pre-filled from your photo.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <label htmlFor="item-name" className="text-xs font-semibold text-[#263442]">
                    Item Name *
                  </label>
                  {aiFields.itemName && <AiGeneratedBadge />}
                </div>
                <input
                  id="item-name"
                  type="text"
                  value={itemName}
                  onChange={(e) => {
                    markManualEdit('itemName');
                    setItemName(e.target.value);
                    setFieldErrors((f) => ({ ...f, itemName: false }));
                  }}
                  placeholder="e.g. Black Sony Wireless Headphones"
                  className={`glass-input w-full px-3.5 py-2.5 text-sm ${
                    fieldErrors.itemName ? 'glass-input-error' : ''
                  }`}
                />
              </div>

              <div>
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <label htmlFor="item-category" className="text-xs font-semibold text-[#263442]">
                    Category *
                  </label>
                  {aiFields.category && <AiGeneratedBadge />}
                </div>
                <CategorySelect
                  id="item-category"
                  value={category}
                  ariaLabel="Item Category"
                  onChange={(val) => {
                    markManualEdit('category');
                    setCategory(val as ItemCategory);
                    if (val !== 'Other') {
                      setCustomCategory('');
                      setFieldErrors((f) => ({ ...f, customCategory: false }));
                    }
                  }}
                />
              </div>

              {category === 'Other' && (
                <div className="sm:col-span-2">
                  <label
                    htmlFor="custom-category"
                    className="block text-xs font-semibold text-[#1A2D42] mb-1.5"
                  >
                    Specify your item category *
                  </label>
                  <input
                    id="custom-category"
                    type="text"
                    required
                    value={customCategory}
                    onChange={(e) => {
                      setCustomCategory(e.target.value);
                      setFieldErrors((f) => ({ ...f, customCategory: false }));
                    }}
                    placeholder="e.g. Musical Instrument, Medical Device, Sports Gear"
                    className={`glass-input w-full px-3.5 py-2.5 text-sm ${
                      fieldErrors.customCategory ? 'glass-input-error' : ''
                    }`}
                  />
                </div>
              )}

              <div>
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <label htmlFor="item-brand" className="text-xs font-semibold text-[#263442]">
                    Brand
                  </label>
                  {aiFields.brand && <AiGeneratedBadge />}
                </div>
                <input
                  id="item-brand"
                  type="text"
                  value={brand}
                  onChange={(e) => {
                    markManualEdit('brand');
                    setBrand(e.target.value);
                  }}
                  placeholder="Unknown if unbranded or unclear"
                  className="glass-input w-full px-3.5 py-2.5 text-sm"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <div className="flex items-center justify-between gap-1 mb-1.5">
                    <label htmlFor="item-pcolor" className="text-xs font-semibold text-[#263442]">
                      Primary Color *
                    </label>
                    {aiFields.primaryColor && <AiGeneratedBadge />}
                  </div>
                  <input
                    id="item-pcolor"
                    type="text"
                    value={primaryColor}
                    onChange={(e) => {
                      markManualEdit('primaryColor');
                      setPrimaryColor(e.target.value);
                      setFieldErrors((f) => ({ ...f, primaryColor: false }));
                    }}
                    placeholder="e.g. Midnight Navy"
                    className={`glass-input w-full px-3.5 py-2.5 text-sm ${
                      fieldErrors.primaryColor ? 'glass-input-error' : ''
                    }`}
                  />
                </div>
                <div>
                  <div className="flex items-center justify-between gap-1 mb-1.5">
                    <label htmlFor="item-scolor" className="text-xs font-semibold text-[#263442]">
                      Secondary Color
                    </label>
                    {aiFields.secondaryColor && <AiGeneratedBadge />}
                  </div>
                  <input
                    id="item-scolor"
                    type="text"
                    value={secondaryColor}
                    onChange={(e) => {
                      markManualEdit('secondaryColor');
                      setSecondaryColor(e.target.value);
                    }}
                    placeholder="None or Silver"
                    className="glass-input w-full px-3.5 py-2.5 text-sm"
                  />
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <label htmlFor="item-type" className="text-xs font-semibold text-[#263442]">
                    Item Type
                  </label>
                  {aiFields.itemType && <AiGeneratedBadge />}
                </div>
                <input
                  id="item-type"
                  type="text"
                  value={itemType}
                  onChange={(e) => {
                    markManualEdit('itemType');
                    setItemType(e.target.value);
                  }}
                  placeholder="e.g. Over-Ear Headphones, Bi-fold Wallet"
                  className="glass-input w-full px-3.5 py-2.5 text-sm"
                />
              </div>

              <div>
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <label htmlFor="item-model" className="text-xs font-semibold text-[#263442]">
                    Model Info
                  </label>
                  {aiFields.modelInfo && <AiGeneratedBadge />}
                </div>
                <input
                  id="item-model"
                  type="text"
                  value={modelInfo}
                  onChange={(e) => {
                    markManualEdit('modelInfo');
                    setModelInfo(e.target.value);
                  }}
                  placeholder="e.g. WH-1000XM5 or Unknown"
                  className="glass-input w-full px-3.5 py-2.5 text-sm"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <label htmlFor="item-material" className="text-xs font-semibold text-[#263442]">
                    Material
                  </label>
                  {aiFields.material && <AiGeneratedBadge />}
                </div>
                <input
                  id="item-material"
                  type="text"
                  value={material}
                  onChange={(e) => {
                    markManualEdit('material');
                    setMaterial(e.target.value);
                  }}
                  placeholder="e.g. Matte Plastic, Brushed Aluminum, Leather"
                  className="glass-input w-full px-3.5 py-2.5 text-sm"
                />
              </div>

              <div>
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <label htmlFor="item-marks" className="text-xs font-semibold text-[#263442]">
                    Distinctive Features
                  </label>
                  {aiFields.distinctiveFeatures && <AiGeneratedBadge />}
                </div>
                <input
                  id="item-marks"
                  type="text"
                  value={distinctiveFeatures}
                  onChange={(e) => {
                    markManualEdit('distinctiveFeatures');
                    setDistinctiveFeatures(e.target.value);
                  }}
                  placeholder="Visible scratches, stickers, keychains, engraving, or wear marks..."
                  className="glass-input w-full px-3.5 py-2.5 text-sm"
                />
              </div>
            </div>

            <div className="pt-3 flex items-center justify-between">
              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setStep(1);
                }}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-[12px] bg-white/80 border border-[#C5CDD1] text-sm font-medium text-[#263442] hover:bg-white cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4" aria-hidden="true" />
                <span>Back</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const errMsg = validateStep2();
                  if (errMsg) {
                    setError(errMsg);
                  } else {
                    setError(null);
                    setStep(3);
                  }
                }}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-[12px] bg-[#1A2D42] text-white text-sm font-semibold hover:bg-[#2E4156] cursor-pointer"
              >
                <span>Continue to Description &amp; Location</span>
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          </div>
        )}

        {/* STEP 3: DESCRIPTION AND LOCATION */}
        {step === 3 && (
          <div className="space-y-5">
            <div>
              <h2 className="text-xl font-display font-bold text-[#1A2D42]">
                Step 3: Description and Location
              </h2>
              <p className="mt-1 text-sm text-[#64717D]">
                Write your own description of the lost item and indicate the general area where you last had it.
              </p>
            </div>

            <div>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                <label htmlFor="item-desc" className="text-xs font-semibold text-[#263442]">
                  Describe your lost item *
                </label>
                {aiPreview?.suggestedDescription &&
                  aiPreview.suggestedDescription !== 'Unknown' && (
                    <button
                      type="button"
                      onClick={() => {
                        setDescription((prev) =>
                          prev.trim()
                            ? `${prev.trim()} ${aiPreview.suggestedDescription}`
                            : aiPreview.suggestedDescription
                        );
                        setFieldErrors((f) => ({ ...f, description: false }));
                      }}
                      className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#2E4156] hover:text-[#1A2D42] underline cursor-pointer"
                    >
                      <Sparkles className="w-3 h-3" aria-hidden="true" />
                      <span>Insert AI visual summary draft</span>
                    </button>
                  )}
              </div>
              <textarea
                id="item-desc"
                rows={4}
                value={description}
                onChange={(e) => {
                  setDescription(e.target.value);
                  setFieldErrors((f) => ({ ...f, description: false }));
                }}
                placeholder="Add additional details about your item, its appearance or any unique characteristics you remember..."
                className={`glass-input w-full px-3.5 py-3 text-sm leading-relaxed ${
                  fieldErrors.description ? 'glass-input-error' : ''
                }`}
              />
              <p className="mt-1 text-[11px] text-[#64717D]">
                Minimum 10 characters. Write this in your own words to improve matching accuracy.
              </p>
            </div>

            {/* Live Rapido-Style Map Location Card */}
            <div className="rounded-2xl border border-[#C5CDD1] bg-[#D4D8DD]/25 p-4 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <span className="text-xs font-bold text-[#1A2D42] uppercase tracking-wide flex items-center gap-1.5">
                    <MapPin className="w-3.5 h-3.5 text-[#2E4156]" />
                    Interactive Map Pinpoint (Rapido-Style Live Pin)
                  </span>
                  <p className="text-[11px] text-[#64717D] mt-0.5">
                    Pan the live map beneath a fixed central pin, use autocomplete or current GPS, and switch 3D / Satellite view.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowMapModal(true)}
                  className="inline-flex items-center gap-2 px-3.5 py-2 rounded-[10px] bg-[#1A2D42] text-white text-xs font-semibold hover:bg-[#2E4156] transition-colors shrink-0 shadow-sm cursor-pointer"
                >
                  <MapPin className="w-3.5 h-3.5 text-[#C0C8CA]" />
                  <span>{locationDetails ? 'Adjust Pinned Spot' : 'Pin on Live Map'}</span>
                </button>
              </div>

              {locationDetails && (
                <div className="flex items-start gap-3 rounded-xl border border-[#438C78]/30 bg-[#438C78]/10 p-3 text-xs text-[#263442]">
                  <CheckCircle2 className="w-4 h-4 text-[#438C78] shrink-0 mt-0.5" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-[#1A2D42]">
                        {locationDetails.placeName || 'Pinned Spot'}
                      </span>
                    </div>
                    <p className="text-[11px] text-[#64717D] truncate mt-0.5">
                      {locationDetails.formattedAddress}
                    </p>
                  </div>
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label
                  htmlFor="item-location"
                  className="block text-xs font-semibold text-[#263442] mb-1.5"
                >
                  General Lost Location *
                </label>
                <LocationCombobox
                  id="item-location"
                  value={generalLocation}
                  hasError={fieldErrors.generalLocation}
                  onChange={(val) => {
                    setGeneralLocation(val);
                    setFieldErrors((f) => ({ ...f, generalLocation: false }));
                  }}
                />
              </div>

              <div>
                <label
                  htmlFor="item-loctype"
                  className="block text-xs font-semibold text-[#263442] mb-1.5"
                >
                  Location Type
                </label>
                <input
                  id="item-loctype"
                  type="text"
                  value={locationType}
                  onChange={(e) => setLocationType(e.target.value)}
                  placeholder="Library, Cafe, Transit, Auditorium"
                  className="glass-input w-full px-3.5 py-2.5 text-sm"
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="item-confidential"
                className="block text-xs font-semibold text-[#1A2D42] mb-1.5"
              >
                Private Verification Clue (Hidden from Public — Optional)
              </label>
              <textarea
                id="item-confidential"
                rows={2}
                value={confidentialAttributes}
                onChange={(e) => setConfidentialAttributes(e.target.value)}
                placeholder="Hidden proof only you know: inner pocket contents, engraved initials, serial suffix, lock-screen photo..."
                className="glass-input w-full px-3.5 py-2.5 text-sm"
              />
            </div>

            <div>
              <label
                htmlFor="contact-pref"
                className="block text-xs font-semibold text-[#263442] mb-1.5"
              >
                Preferred Contact Channel (for {user.email})
              </label>
              <select
                id="contact-pref"
                value={contactMethod}
                onChange={(e) =>
                  setContactMethod(
                    e.target.value as
                      | 'in_app_only'
                      | 'email_after_confirmation'
                      | 'campus_security_desk'
                  )
                }
                className="glass-input w-full px-3.5 py-2.5 text-sm cursor-pointer"
              >
                <option value="in_app_only">Private in-app case messaging only (Recommended)</option>
                <option value="email_after_confirmation">
                  Share email only after human confirmation
                </option>
                <option value="campus_security_desk">Coordinate through security desk</option>
              </select>
            </div>

            <div className="pt-3 flex items-center justify-between">
              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setStep(2);
                }}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-[12px] bg-white/80 border border-[#C5CDD1] text-sm font-medium text-[#263442] hover:bg-white cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4" aria-hidden="true" />
                <span>Back</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const errMsg = validateStep3();
                  if (errMsg) {
                    setError(errMsg);
                  } else {
                    setError(null);
                    setStep(4);
                  }
                }}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-[12px] bg-[#1A2D42] text-white text-sm font-semibold hover:bg-[#2E4156] cursor-pointer"
              >
                <span>Continue to Date &amp; Time</span>
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          </div>
        )}

        {/* STEP 4: DATE AND APPROXIMATE TIME */}
        {step === 4 && (
          <div className="space-y-6">
            <div>
              <h2 className="text-xl font-display font-bold text-[#1A2D42]">
                Step 4: Date and Approximate Time
              </h2>
              <p className="mt-1 text-sm text-[#64717D]">
                Select the date and approximate hour when your item went missing.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
              <div>
                <label
                  htmlFor="item-date"
                  className="block text-xs font-semibold text-[#263442] mb-1.5"
                >
                  Date Lost *
                </label>
                <div className="relative">
                  <Calendar
                    className="w-4 h-4 text-[#2E4156] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none z-10"
                    aria-hidden="true"
                  />
                  <input
                    id="item-date"
                    type="date"
                    value={reportedAt}
                    max={new Date().toISOString().slice(0, 10)}
                    onChange={(e) => {
                      setReportedAt(e.target.value);
                      setFieldErrors((f) => ({ ...f, reportedAt: false }));
                    }}
                    className={`glass-input w-full pl-10 pr-3.5 py-2.5 text-sm font-num ${
                      fieldErrors.reportedAt ? 'glass-input-error' : ''
                    }`}
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="item-approx-time"
                  className="block text-xs font-semibold text-[#263442] mb-1.5"
                >
                  Approximate Time *
                </label>
                <TimePicker
                  id="item-approx-time"
                  value={approximateTime}
                  hasError={fieldErrors.approximateTime}
                  onChange={(formatted) => {
                    setApproximateTime(formatted);
                    setFieldErrors((f) => ({ ...f, approximateTime: false }));
                  }}
                />
              </div>
            </div>

            <div className="rounded-2xl border border-[#C5CDD1] bg-white/70 p-4 text-xs text-[#64717D]">
              Selected window:{' '}
              <span className="font-num font-semibold text-[#1A2D42]">
                {reportedAt || '—'} around {approximateTime}
              </span>
              . FINDIGO prioritizes candidate sightings reported at or after this timeframe.
            </div>

            <div className="pt-3 flex items-center justify-between">
              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setStep(3);
                }}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-[12px] bg-white/80 border border-[#C5CDD1] text-sm font-medium text-[#263442] hover:bg-white cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4" aria-hidden="true" />
                <span>Back</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const errMsg = validateStep4();
                  if (errMsg) {
                    setError(errMsg);
                  } else {
                    setError(null);
                    setStep(5);
                  }
                }}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-[12px] bg-[#1A2D42] text-white text-sm font-semibold hover:bg-[#2E4156] cursor-pointer"
              >
                <span>Review Summary</span>
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          </div>
        )}

        {/* STEP 5: REVIEW AND SUBMIT */}
        {step === 5 && (
          <div className="space-y-6">
            <div>
              <h2 className="text-xl font-display font-bold text-[#1A2D42]">
                Step 5: Review and Submit
              </h2>
              <p className="mt-1 text-sm text-[#64717D]">
                Inspect every detail below. Your report is published only when you click Submit Lost Item.
              </p>
            </div>

            {imageUrls.length > 0 && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {imageUrls.map((url, idx) => (
                  <div
                    key={url}
                    className="rounded-2xl overflow-hidden border border-[#C5CDD1] bg-white"
                  >
                    <ItemImage
                      src={url}
                      alt={`${itemName || 'Lost item'} photo ${idx + 1}`}
                      category={category}
                      className="w-full h-44"
                    />
                  </div>
                ))}
              </div>
            )}

            <div className="rounded-2xl border border-[#C5CDD1] bg-white/85 backdrop-blur-md p-5 space-y-3 text-sm">
              <div className="flex justify-between gap-4">
                <span className="text-[#64717D]">Item Name</span>
                <span className="text-[#1A2D42] font-semibold text-right">{itemName}</span>
              </div>
              <div className="flex justify-between gap-4">
                <span className="text-[#64717D]">Category</span>
                <span className="text-[#263442] font-medium text-right">{displayCategory}</span>
              </div>
              <div className="flex justify-between gap-4">
                <span className="text-[#64717D]">Brand &amp; Model</span>
                <span className="text-[#263442] text-right">
                  {brand || 'Unknown'}
                  {modelInfo ? ` · ${modelInfo}` : ''}
                </span>
              </div>
              {itemType && (
                <div className="flex justify-between gap-4">
                  <span className="text-[#64717D]">Item Type</span>
                  <span className="text-[#263442] text-right">{itemType}</span>
                </div>
              )}
              {material && (
                <div className="flex justify-between gap-4">
                  <span className="text-[#64717D]">Material</span>
                  <span className="text-[#263442] text-right">{material}</span>
                </div>
              )}
              <div className="flex justify-between gap-4">
                <span className="text-[#64717D]">Colors</span>
                <span className="text-[#263442] text-right">
                  {primaryColor}
                  {secondaryColor && secondaryColor !== 'None' ? ` / ${secondaryColor}` : ''}
                </span>
              </div>
              {distinctiveFeatures && (
                <div className="flex justify-between gap-4">
                  <span className="text-[#64717D]">Distinctive Features</span>
                  <span className="text-[#263442] text-right max-w-md">{distinctiveFeatures}</span>
                </div>
              )}
              <div className="flex justify-between gap-4">
                <span className="text-[#64717D]">General Location</span>
                <div className="text-right max-w-md">
                  <span className="text-[#263442] font-medium block">{generalLocation}</span>
                  {locationDetails?.formattedAddress &&
                    locationDetails.formattedAddress !== generalLocation && (
                      <span className="text-[11px] text-[#64717D] block mt-0.5">
                        {locationDetails.formattedAddress}
                      </span>
                    )}
                </div>
              </div>
              <div className="flex justify-between gap-4">
                <span className="text-[#64717D]">Date &amp; Approximate Time</span>
                <span className="text-[#263442] font-num font-medium text-right">
                  {reportedAt} · {approximateTime}
                </span>
              </div>
              <div className="pt-2 border-t border-[#D4D8DD]">
                <span className="text-xs font-semibold text-[#64717D] block">Description</span>
                <p className="mt-1 text-xs text-[#263442] leading-relaxed">{description}</p>
              </div>
              {confidentialAttributes && (
                <div className="pt-2 border-t border-[#D4D8DD]">
                  <span className="text-xs font-semibold text-[#1A2D42] block">
                    Private Verification Clue (Hidden from Public)
                  </span>
                  <p className="mt-1 text-xs text-[#263442]">{confidentialAttributes}</p>
                </div>
              )}
            </div>

            <div className="rounded-2xl border border-[#3B4D60] bg-[#2E4156] p-4 flex items-start gap-3 text-xs text-white">
              <Sparkles className="w-4 h-4 text-[#D4D8DD] shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                Upon submission, FINDIGO indexes your report for active community discovery and evaluates matching sightings automatically.
              </span>
            </div>

            <div className="pt-2 flex items-center justify-between">
              <button
                type="button"
                onClick={() => setStep(4)}
                disabled={submitting}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-[12px] bg-white/80 border border-[#C5CDD1] text-sm font-medium text-[#263442] hover:bg-white cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4" aria-hidden="true" />
                <span>Back</span>
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => void handleSubmit()}
                className="px-6 py-3 rounded-[12px] bg-[#1A2D42] text-white text-sm font-semibold hover:bg-[#2E4156] disabled:opacity-60 cursor-pointer"
              >
                {submitting ? 'Submitting & Running AI Match...' : 'Submit Lost Item'}
              </button>
            </div>
          </div>
        )}
      </div>

      {showMapModal && (
        <LiveMapLocationPicker
          initialLat={locationDetails?.latitude ?? null}
          initialLng={locationDetails?.longitude ?? null}
          initialAddress={generalLocation}
          onConfirm={handleMapLocationConfirm}
          onClose={() => setShowMapModal(false)}
        />
      )}
    </div>
  );
}
