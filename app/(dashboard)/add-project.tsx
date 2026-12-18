// Add Project — native port of HIT_Frontend's ProjectForm.tsx (single-scroll, 7 sections).
// Full parity with the website form: custom property type, lat/lng, custom amenities,
// additional charges, gallery/videos/brochure media, Save Draft + Publish.
//
// Create flow:
//   1) projectsApiExtended.create(payload with empty media) -> get id
//   2) upload cover / gallery / videos / brochure via mediaApi.uploadAndSave
//   3) projectsApiExtended.update(id, { media: {...} })
//   4) if publishing: projectsApiExtended.publish(id)
// Backend nested shape: pricing{}, configuration{}, media{}, cta{}, amenities[] top-level.

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View, Text, ScrollView, TextInput, Pressable,
  StyleSheet, ActivityIndicator, Image, Switch, KeyboardAvoidingView, Platform, Keyboard,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import * as ImagePicker from 'expo-image-picker';
import * as DocumentPicker from 'expo-document-picker';
import {
  ChevronLeft, Check, ImagePlus, Building2, ScrollText,
  Sparkles, SlidersHorizontal, IndianRupee, Phone, Plus, X,
  Film, FileText, Save,
} from '../../src/icons';
import { projectsApiExtended, mediaApi, groupChatApi } from '../../src/lib/api';
import { useToast } from '../../src/components/Toast';
import { colors } from '../../src/theme';
import UnitSetupForm, { UnitSetupDraft, draftToSetup, emptyUnitDraft } from '../../src/components/units/UnitSetupForm';
import { previewUnitSetup, unitModeFor } from '../../src/lib/units';
import { isPlotLike } from '../../src/lib/plotBookingStatus';
import { listLayouts } from '../../src/lib/plotMapEditorApi';
import { LAYOUT_ROW_LABEL, layoutRowState, showLayoutEditorSection, type LayoutRowState } from '../../src/lib/layoutEditorEntry';
import { LayoutTemplate } from '../../src/icons';
import { createSubmitGuard } from '../../src/lib/submitGuard';
import { planSubmit, UploadKey } from '../../src/lib/projectSubmit';
import PlotDetailsFields from '../../src/components/plotform/PlotDetailsFields';
import {
  PLOT_AMENITY_OPTIONS,
  PLOT_TYPE_LABELS,
  buildCreatePayload,
  categoryForPlotType,
  derivedPricePerSqFt as derivePricePerSqFt,
  emptyPlotFormValues,
  familyOf,
  priceInRupeesOf,
  validateCreateForm,
  type PlotFormValues,
  type PriceUnit,
} from '../../src/lib/propertySchema';

// ── Options (mirror HIT_Frontend propertyConfig + project.ts) ──
// The first chip row is the FAMILY the user is adding. Previous behaviour: three
// categories only, and the plot types were scattered inside them (Residential
// Plot and Farm Land under Residential, Commercial Plot / Land under Commercial,
// Residential + Commercial Plot under Mixed Use), so a plot was just one more
// flat-style type. Plots are now one family with their own fields; the
// `category` sent to the server is still Residential / Commercial / Mixed Use,
// derived from the plot type (propertySchema.categoryForPlotType).
const PLOT_GROUP = 'Plot / Land';
const CATEGORIES = [PLOT_GROUP, 'Residential', 'Commercial', 'Mixed Use'];

const CATEGORY_PROPERTY_TYPES: Record<string, string[]> = {
  [PLOT_GROUP]: PLOT_TYPE_LABELS,
  Residential: ['Apartment / Flat', 'Villa', 'Independent House', 'Row House', 'Township', 'Farm House', 'Studio Apartment', 'Penthouse', 'Duplex', 'Serviced Apartment', 'Other'],
  Commercial: ['Office Space', 'Retail', 'Showroom', 'Industry', 'Co-working Space', 'Warehouse / Storage', 'Hospitality', 'Other'],
  'Mixed Use': ['Residential + Retail', 'Residential + Office', 'Residential + Commercial Complex', 'Mixed-Use Tower', 'Mixed-Use Township', 'Residential + Hospitality', 'Integrated Development', 'Other'],
};

const PROJECT_STATUS = [
  { value: 'pre-launch', label: '🚀 Pre-Launch' },
  { value: 'under-construction', label: '🏗️ Under Construction' },
  { value: 'ready-to-move', label: '✅ Ready to Move' },
];

const BHK_OPTIONS = ['1BHK', '2BHK', '3BHK', '4BHK', '5BHK'];
const FACING_OPTIONS = ['East', 'West', 'North', 'South', 'North-East', 'North-West', 'South-East', 'South-West'];

// Full amenities list (matches HIT_Frontend AMENITIES)
const AMENITIES = [
  'Lift', 'Parking', 'Power Backup', 'Gym', 'Swimming Pool', 'Garden', 'Club House', 'Security',
  'Children Play Area', 'Jogging Track', 'Community Hall', 'Fire Safety', 'CCTV Surveillance',
  'Gated Community', 'Visitor Parking', 'Intercom Facility', '24x7 Water Supply', 'Rain Water Harvesting',
  'Sewage Treatment Plant', 'Waste Management', 'Solar Power', 'EV Charging Station', 'Indoor Games Room',
  'Outdoor Sports Court', 'Tennis Court', 'Basketball Court', 'Badminton Court', 'Cricket Pitch',
  'Multipurpose Hall', 'Amphitheatre', 'Yoga Deck', 'Meditation Area', 'Senior Citizen Zone', 'Pet Park',
  'Library', 'Business Center', 'Conference Room', 'Co-working Space', 'High-Speed Internet',
  'Shopping Complex', 'ATM', 'Restaurant / Cafeteria', 'Pharmacy', 'Medical Center', 'School / Day Care',
  'Guest Rooms', 'Terrace Garden', 'Landscape Garden', 'Water Features', 'BBQ Area', 'Open Air Theatre',
  'Golf Course', 'Lake View', 'Temple / Prayer Hall', 'Banquet Hall', 'Concierge Services',
  'Car Wash Area', 'Salon / Spa', 'Music Room', 'Dance Studio', 'Virtual Reality Room', 'Game Zone',
  'Arcade', 'Karaoke Room',
];
const AMENITIES_PREVIEW = 10; // "See more" reveals the rest (matches website)

// File-size limits (mobile — 10 MB for images, generous for video/brochure)
const IMG_MAX_BYTES = 10 * 1024 * 1024;     // cover + gallery: 10 MB
const BROCHURE_MAX_BYTES = 10 * 1024 * 1024; // 10 MB
const VIDEO_MAX_BYTES = 50 * 1024 * 1024;    // 50 MB
const MAX_VIDEOS = 2;

type Media = { uri: string; name: string; mimeType: string };

export default function AddProjectScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const toast = useToast();
  // Set when this form is opened from a group's ⋮ → "Upload Properties". Before,
  // that entry point dropped the group: the property got only its own auto
  // property group and never showed up in the group the user started from.
  const { fromRoomId } = useLocalSearchParams<{ fromRoomId?: string }>();
  const sourceRoomId = typeof fromRoomId === 'string' && fromRoomId ? fromRoomId : '';

  // Section 1 — Basic
  const [name, setName] = useState('');
  // The family chip the user picked (Plot / Land, Residential, Commercial, Mixed
  // Use). The `category` that is validated and sent is derived below.
  const [group, setGroup] = useState('');
  const [propertyType, setPropertyType] = useState('');
  const [customType, setCustomType] = useState('');
  const [city, setCity] = useState('');
  const [location, setLocation] = useState('');
  const [latitude, setLatitude] = useState('');
  const [longitude, setLongitude] = useState('');
  const [googleMapLink, setGoogleMapLink] = useState('');

  // Section 2 — Legal & Trust
  const [reraApproved, setReraApproved] = useState(false);
  const [reraNumber, setReraNumber] = useState('');
  const [projectStatus, setProjectStatus] = useState('under-construction');

  // Section 3 — Amenities
  const [amenities, setAmenities] = useState<string[]>([]);
  const [showAllAmenities, setShowAllAmenities] = useState(false);
  const [customAmenity, setCustomAmenity] = useState('');

  // Section 4 — Configuration
  const [bhkOptions, setBhkOptions] = useState<string[]>([]);
  const [carpetAreaRange, setCarpetAreaRange] = useState('');
  const [floorRange, setFloorRange] = useState('');
  const [plotSizeRange, setPlotSizeRange] = useState('');
  const [gatedCommunity, setGatedCommunity] = useState(false);
  // Optional FLAT unit inventory (towers x floors). Sent as `unitSetup`; the server
  // generates the units, so a raw unit list is never posted from here. Plots / lands
  // have no unit inventory at all: their booking status comes from the Layout Editor
  // map. Previous behaviour: a plot-block form (PlotSetupForm) was offered here too,
  // which gave plots a second, competing source of booking status.
  const [unitsEnabled, setUnitsEnabled] = useState(false);
  const [unitDraft, setUnitDraft] = useState<UnitSetupDraft>(() => emptyUnitDraft());
  const [facingOptions, setFacingOptions] = useState<string[]>([]);
  // Plot / land fields. Held even while another family is selected: the type can
  // change several times while the form is filled in, and typed numbers should
  // survive that (they are only sent for the plot family).
  const [plot, setPlot] = useState<PlotFormValues>(() => emptyPlotFormValues());

  // Section 5 — Pricing
  const [startingPrice, setStartingPrice] = useState('');
  // Unit for the starting price. Value entered is multiplied by this on save so
  // pricing.startingPrice is always stored in RUPEES (what the match engine expects).
  const [priceUnit, setPriceUnit] = useState<PriceUnit>('lakh');
  const [priceRange, setPriceRange] = useState('');
  const [paymentPlan, setPaymentPlan] = useState('');
  const [bankLoanAvailable, setBankLoanAvailable] = useState(false);
  // Additional charges (optional)
  const [gstPercentage, setGstPercentage] = useState('');
  const [stampDutyPercentage, setStampDutyPercentage] = useState('');
  const [registrationCharges, setRegistrationCharges] = useState('');
  const [maintenanceCharges, setMaintenanceCharges] = useState('');
  const [otherCharges, setOtherCharges] = useState('');

  // Section 6 — Media
  const [coverImage, setCoverImage] = useState<Media | null>(null);
  const [galleryImages, setGalleryImages] = useState<Media[]>([]);
  const [videos, setVideos] = useState<Media[]>([]);
  const [brochure, setBrochure] = useState<Media | null>(null);

  // Section 7 — CTA
  const [ctaButtonText, setCtaButtonText] = useState('Book Site Visit');
  const [whatsappNumber, setWhatsappNumber] = useState('');
  const [callNumber, setCallNumber] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [progress, setProgress] = useState('');

  // Resumable submit (P7-06). Once POST /projects has succeeded the id is kept,
  // and each media item that uploaded is remembered, so Retry continues where
  // the failure happened. Previously a retry re-ran the whole flow and created
  // a second project, leaving the first as an orphaned draft.
  const createdIdRef = useRef<string | null>(null);
  const uploadedRef = useRef(new Set<string>());
  // Synchronous double-tap guard: `disabled={submitting}` only takes effect a
  // render later, so two fast taps both used to start a create.
  const guardRef = useRef(createSubmitGuard());
  // After the create, the form is frozen: a retry does not resend the fields,
  // so edits made then would be silently dropped. Media indices also have to
  // stay stable for the uploaded-set to mean anything.
  const [locked, setLocked] = useState(false);

  // Effective property type (custom overrides dropdown when "Other")
  const effectiveType = propertyType === 'Other' ? customType.trim() : propertyType;
  // Category sent to the server. For the plot family it follows the plot type
  // (Residential Plot -> Residential, Industrial Plot -> Commercial, ...), the
  // same mapping the server applies; otherwise it is the chip itself.
  const category = group === PLOT_GROUP ? (categoryForPlotType(effectiveType) ?? '') : group;
  // One decision for the whole form: which field groups to show, what to
  // validate and what to send all read this (propertySchema.familyOf).
  // Previous behaviour: isPlotType() here, which also matched any custom type
  // containing "plot" or "land" as a substring ("Plotted Development").
  const family = useMemo(() => familyOf({ propertyType: effectiveType, category }), [effectiveType, category]);
  // Classified by propertyType as well as the family: a plot label (or a custom type
  // the server's normaliser reads as land, e.g. "Open Land") must never get BHK or
  // flat units, whatever the category chip says.
  const isPlot = family === 'plot' || isPlotLike({ propertyType: effectiveType });
  // The flat tower x floor grid is for flats / apartments only. Previous behaviour:
  // plots were offered a plot-block form (PlotSetupForm) here; their booking status
  // now comes only from the Layout Editor map. A custom type the server's normaliser
  // reads as land also gets no flat grid, because the server would store it as a plot.
  const inventoryAvailable = !isPlot && unitModeFor({ propertyType: effectiveType }) !== 'plot';

  // Family flip. Previous behaviour: BHK / carpet / floors / unit draft kept their
  // typed values after the type was switched to a plot (and plot fields after a
  // switch back), so the stale values were still in state and could reach the
  // payload. Now each side is cleared when the form leaves it. The first render is
  // skipped so an untouched form is not reset.
  const wasPlotRef = useRef(isPlot);
  useEffect(() => {
    if (wasPlotRef.current === isPlot) return;
    wasPlotRef.current = isPlot;
    if (isPlot) {
      setBhkOptions([]); setCarpetAreaRange(''); setFloorRange('');
      setUnitsEnabled(false); setUnitDraft(emptyUnitDraft());
    } else {
      setPlot(emptyPlotFormValues());
    }
  }, [isPlot]);

  // Optional Layout Editor section (plot / land only). The project has to exist
  // before the editor can attach layout images, so "Open Layout Editor" creates it
  // as a draft first (createdIdRef, the same id the final Save / Publish reuses, so
  // no second project is created) and then opens the existing native editor.
  const [layoutState, setLayoutState] = useState<LayoutRowState>('none');
  const [openingEditor, setOpeningEditor] = useState(false);
  const refreshLayoutState = async () => {
    const id = createdIdRef.current;
    if (!id) return;
    try {
      const r = await listLayouts(id);
      setLayoutState(layoutRowState(r.layouts));
    } catch { /* the row just keeps its last state; the editor shows real errors */ }
  };
  useFocusEffect(useCallback(() => { refreshLayoutState(); }, []));

  const openLayoutEditor = async () => {
    if (openingEditor || submitting) return;
    const err = validate();
    if (err) { toast.show(err, 'error'); return; }
    setOpeningEditor(true);
    try {
      if (!createdIdRef.current) {
        const created = await projectsApiExtended.create(buildPayload());
        if (!created.id) throw new Error('Project created but no id returned');
        createdIdRef.current = created.id;
        setLocked(true);
        Keyboard.dismiss();
      }
      router.push({
        pathname: '/(dashboard)/layout-editor',
        params: { projectId: createdIdRef.current, name: name.trim(), from: 'add-project' },
      } as any);
    } catch (e: any) {
      toast.show(`Layout Editor: ${e?.message || 'Could not save the project draft'}`, 'error');
    } finally {
      setOpeningEditor(false);
    }
  };
  const isMixed = family === 'mixed_use';
  const propertyTypes = group ? (CATEGORY_PROPERTY_TYPES[group] || []) : [];
  const amenityOptions = isPlot ? PLOT_AMENITY_OPTIONS : AMENITIES;
  const visibleAmenities = isPlot || showAllAmenities ? amenityOptions : AMENITIES.slice(0, AMENITIES_PREVIEW);

  const toggleIn = (arr: string[], val: string, setter: (v: string[]) => void) => {
    setter(arr.includes(val) ? arr.filter((a) => a !== val) : [...arr, val]);
  };

  // ── Media pickers ──
  // On Android 13+ the system photo picker doesn't need runtime storage permission,
  // so we don't hard-block on it — we only request, then try to open the picker and
  // surface any real error. This fixes "cover image add nahi ho raha".
  const ensurePhotoPerm = async (): Promise<boolean> => {
    try {
      const perm = await ImagePicker.getMediaLibraryPermissionsAsync();
      if (perm.granted) return true;
      const req = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (req.granted) return true;
      // Not granted, but on modern Android the picker may still work — let it try.
      return true;
    } catch {
      return true; // still attempt to open the picker
    }
  };

  const pickCover = async () => {
    try {
      await ensurePhotoPerm();
      const res = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.7 });
      if (res.canceled || !res.assets?.length) return;
      const a = res.assets[0];
      if (a.fileSize && a.fileSize > IMG_MAX_BYTES) { toast.show('Cover image too large (max 10 MB)', 'error'); return; }
      setCoverImage({ uri: a.uri, name: a.fileName || `cover-${Date.now()}.jpg`, mimeType: a.mimeType || 'image/jpeg' });
    } catch (e: any) {
      toast.show(e?.message || 'Could not open image picker', 'error');
    }
  };

  const pickGallery = async () => {
    try {
      await ensurePhotoPerm();
      const res = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.7, allowsMultipleSelection: true });
      if (res.canceled || !res.assets?.length) return;
      const picked: Media[] = [];
      for (const a of res.assets) {
        if (a.fileSize && a.fileSize > IMG_MAX_BYTES) continue; // skip oversized
        picked.push({ uri: a.uri, name: a.fileName || `photo-${Date.now()}-${picked.length}.jpg`, mimeType: a.mimeType || 'image/jpeg' });
      }
      if (picked.length < res.assets.length) toast.show('Some photos skipped (over 10 MB)', 'info');
      setGalleryImages((prev) => [...prev, ...picked]);
    } catch (e: any) {
      toast.show(e?.message || 'Could not open image picker', 'error');
    }
  };

  const pickVideo = async () => {
    if (videos.length >= MAX_VIDEOS) { toast.show(`Max ${MAX_VIDEOS} videos`, 'error'); return; }
    try {
      await ensurePhotoPerm();
      const res = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['videos'], quality: 0.7 });
      if (res.canceled || !res.assets?.length) return;
      const a = res.assets[0];
      if (a.fileSize && a.fileSize > VIDEO_MAX_BYTES) { toast.show('Video too large (max 50 MB)', 'error'); return; }
      setVideos((prev) => [...prev, { uri: a.uri, name: a.fileName || `video-${Date.now()}.mp4`, mimeType: a.mimeType || 'video/mp4' }]);
    } catch (e: any) {
      toast.show(e?.message || 'Could not open video picker', 'error');
    }
  };

  const pickBrochure = async () => {
    try {
      const res = await DocumentPicker.getDocumentAsync({ type: 'application/pdf', copyToCacheDirectory: true });
      if (res.canceled || !res.assets?.length) return;
      const a = res.assets[0];
      if (a.size && a.size > BROCHURE_MAX_BYTES) { toast.show('Brochure too large (max 10 MB)', 'error'); return; }
      setBrochure({ uri: a.uri, name: a.name || `brochure-${Date.now()}.pdf`, mimeType: a.mimeType || 'application/pdf' });
    } catch (e: any) {
      toast.show(e?.message || 'Could not open file picker', 'error');
    }
  };

  const addCustomAmenity = () => {
    const v = customAmenity.trim();
    if (!v) return;
    if (!amenities.includes(v)) setAmenities((prev) => [...prev, v]);
    setCustomAmenity('');
  };

  // The form as one plain object: validation and the payload are pure functions
  // of it (src/lib/propertySchema.ts, jest-tested). Previous behaviour: both
  // lived in this component and read twenty state variables directly.
  // skipUnits: the render-time price hint needs none of the inventory work.
  function formValues(skipUnits = false) {
    // Flat inventory only; a plot never sends a unitSetup (its status is the layout map).
    const unitSetup = !skipUnits && unitsEnabled && inventoryAvailable ? draftToSetup(unitDraft) : null;
    const unitRaw = unitSetup ? previewUnitSetup(unitSetup as any).error : null;
    return {
      name, category, propertyType: effectiveType, city, location, latitude, longitude, googleMapLink,
      // Plot family: BHK / carpet / floors are never sent, even if state still holds
      // values typed before the type was switched to a plot.
      reraApproved, reraNumber, projectStatus, amenities,
      bhkOptions: isPlot ? [] : bhkOptions, carpetAreaRange: isPlot ? '' : carpetAreaRange, floorRange: isPlot ? '' : floorRange,
      plotSizeRange, gatedCommunity, facingOptions, startingPrice, priceUnit, priceRange, paymentPlan,
      bankLoanAvailable, gstPercentage, stampDutyPercentage, registrationCharges, maintenanceCharges,
      otherCharges, ctaButtonText, whatsappNumber, callNumber, hasCover: !!coverImage,
      unitError: unitRaw ? `Unit inventory: ${unitRaw}` : null,
      unitSetup, plot,
    };
  }

  function validate(): string | null {
    if (!group) return 'Select a category';
    if (!effectiveType) return propertyType === 'Other' ? 'Enter a custom property type' : 'Select a property type';
    return validateCreateForm(formValues());
  }

  // Entered price in full rupees (the stored/match unit) and the auto price per
  // sq ft shown under it. Both come from propertySchema so the hint and the
  // payload can never disagree.
  const priceInRupees = priceInRupeesOf({ startingPrice, priceUnit });
  const derivedPricePerSqFt = derivePricePerSqFt(formValues(true));

  function buildPayload() {
    return buildCreatePayload(formValues());
  }
  const submit = async (publish: boolean) => {
    const err = validate();
    if (err) { toast.show(err, 'error'); return; }
    setSubmitting(true);
    // BUG-21: Keyboard.dismiss() must fire here, right after setSubmitting, so
    // the keyboard is dismissed on every submit path — including publish retries
    // after a media-upload failure. Previously Keyboard.dismiss() was only inside
    // the plan.create branch, so a retry (where plan.create is false) never
    // dismissed the keyboard.
    Keyboard.dismiss();
    // Names the step that failed in the error toast (R28). Previously every
    // failure read the same, so the user could not tell which file to fix.
    let failingLabel = 'Create project';
    try {
      const plan = planSubmit({
        createdId: createdIdRef.current,
        done: uploadedRef.current,
        publish,
        state: { cover: !!coverImage, gallery: galleryImages.length, videos: videos.length, brochure: !!brochure },
      });

      // 1) Create project (no media yet) → id. Skipped on a retry.
      if (plan.create) {
        setProgress('Creating project…');
        const created = await projectsApiExtended.create(buildPayload());
        if (!created.id) throw new Error('Project created but no id returned');
        createdIdRef.current = created.id;
        setLocked(true);
        Keyboard.dismiss();
      }
      const id = createdIdRef.current!;

      // 2) Upload media. The backend /files/proxy-upload persists each item to the
      // project doc itself ($set cover/brochure, $push gallery/videos), so no extra
      // linking update is needed afterwards. Only items not yet uploaded are sent:
      // a gallery/video item re-sent on retry would be $pushed twice.
      for (const key of plan.uploads) {
        const [kind, idxStr] = key.split(':');
        const i = Number(idxStr);
        let item: Media | null = null;
        let type: 'cover' | 'gallery' | 'video' | 'brochure' = 'cover';
        if (kind === 'cover') {
          item = coverImage; type = 'cover'; failingLabel = 'Cover';
          setProgress('Uploading cover…');
        } else if (kind === 'gallery') {
          item = galleryImages[i]; type = 'gallery'; failingLabel = `Photo ${i + 1}/${galleryImages.length}`;
          setProgress(`Uploading photo ${i + 1}/${galleryImages.length}…`);
        } else if (kind === 'video') {
          item = videos[i]; type = 'video'; failingLabel = `Video ${i + 1}/${videos.length}`;
          setProgress(`Uploading video ${i + 1}/${videos.length}…`);
        } else {
          item = brochure; type = 'brochure'; failingLabel = 'Brochure';
          setProgress('Uploading brochure…');
        }
        if (!item) continue;
        await mediaApi.uploadAndSave({ ...item, projectId: id, type });
        uploadedRef.current.add(key as UploadKey);
      }

      // 3) Publish if requested
      if (plan.publish) {
        failingLabel = 'Publish';
        setProgress('Publishing…');
        await projectsApiExtended.publish(id);
      }

      createdIdRef.current = null;
      uploadedRef.current = new Set<string>();

      // Opened from a group: share the PUBLISHED property into that group as a
      // project-linked property card (View Property / Join Group). Drafts are not
      // shared — a draft must not reach other members before it is published. A
      // failed share does not undo the saved project; the user is told instead.
      if (sourceRoomId && publish) {
        try {
          setProgress('Adding to group…');
          const rupees = priceInRupeesOf({ startingPrice, priceUnit });
          await groupChatApi.postMessage(sourceRoomId, {
            messageType: 'inventory_card',
            inventoryCard: {
              project: id,
              projectName: name.trim(),
              propertyType: effectiveType,
              bhkOptions: isPlot ? [] : bhkOptions,
              carpetAreaRange: isPlot ? '' : carpetAreaRange,
              // Cards store price in LAKHS (MessageBubble renders min * 100000).
              priceRange: { min: rupees ? Math.round((rupees / 100000) * 100) / 100 : 0, max: 0 },
              area: location.trim(),
              city: city.trim(),
              possessionStatus: projectStatus,
              urgency: 'normal',
            },
          });
          toast.show('Property published and added to the group', 'success');
        } catch (e: any) {
          toast.show(`Published, but could not add to the group: ${e?.message || 'try Post Property'}`, 'error');
        }
        router.back();
        return;
      }

      toast.show(publish ? 'Project published' : 'Draft saved', 'success');
      if (sourceRoomId) { router.back(); return; }
      router.replace('/(dashboard)/projects' as any);
    } catch (e: any) {
      toast.show(`${failingLabel}: ${e?.message || 'Failed to create project'}`, 'error');
    } finally {
      setSubmitting(false);
      setProgress('');
    }
  };

  return (
    <KeyboardAvoidingView
      style={{ flex: 1, backgroundColor: colors.cream }}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      {/* Header */}
      <View style={[s.header, { paddingTop: insets.top + 8 }]}>
        <Pressable onPress={() => router.back()} hitSlop={8} style={s.backBtn}>
          <ChevronLeft size={24} color={colors.ink} />
        </Pressable>
        <Text style={s.headerTitle}>Create New Project</Text>
        <View style={{ width: 28 }} />
      </View>

      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ padding: 16, paddingBottom: insets.bottom + (submitting ? 240 : 120) }}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
      >
        {/* Frozen once the project exists on the server (see `locked`).
            pointerEvents on a wrapper rather than editable={false} on every
            input, chip, switch, picker and unit form; the ScrollView itself
            still scrolls, and the visual design is unchanged. */}
        <View pointerEvents={locked ? 'none' : 'auto'}>
        {/* Section 1 — Basic Details */}
        <Section icon={<Building2 size={16} color={colors.brand} />} title="Basic Details" n={1}>
          <Field label="Project Name" required>
            <TextInput style={s.input} value={name} onChangeText={setName} placeholder="e.g. Green Valley Residency" placeholderTextColor={colors.muted} />
          </Field>

          <Field label="Category" required>
            <Chips options={CATEGORIES} selected={group ? [group] : []} onToggle={(v) => { setGroup(v); setPropertyType(''); setCustomType(''); }} single />
          </Field>

          {group ? (
            <Field label="Property Type" required>
              <Chips options={propertyTypes} selected={propertyType ? [propertyType] : []} onToggle={(v) => setPropertyType(v)} single />
              {propertyType === 'Other' ? (
                <TextInput style={[s.input, { marginTop: 8 }]} value={customType} onChangeText={setCustomType} placeholder="Enter custom property type" placeholderTextColor={colors.muted} />
              ) : null}
            </Field>
          ) : null}

          <Field label="City" required>
            <TextInput style={s.input} value={city} onChangeText={setCity} placeholder="e.g. Pune" placeholderTextColor={colors.muted} />
          </Field>

          <Field label="Location / Area" required>
            <TextInput style={s.input} value={location} onChangeText={setLocation} placeholder="e.g. Baner" placeholderTextColor={colors.muted} />
          </Field>

          <View style={s.row2}>
            <View style={{ flex: 1 }}>
              <Field label="Latitude">
                <TextInput style={s.input} value={latitude} onChangeText={setLatitude} placeholder="18.5204" placeholderTextColor={colors.muted} keyboardType="decimal-pad" />
              </Field>
            </View>
            <View style={{ flex: 1 }}>
              <Field label="Longitude">
                <TextInput style={s.input} value={longitude} onChangeText={setLongitude} placeholder="73.8567" placeholderTextColor={colors.muted} keyboardType="decimal-pad" />
              </Field>
            </View>
          </View>

          <Field label="Google Map Link" required>
            <TextInput style={s.input} value={googleMapLink} onChangeText={setGoogleMapLink} placeholder="https://maps.google.com/..." placeholderTextColor={colors.muted} autoCapitalize="none" keyboardType="url" />
          </Field>
        </Section>

        {/* Section 2 — Legal & Trust */}
        <Section icon={<ScrollText size={16} color={colors.brand} />} title="Legal & Trust" n={2}>
          <View style={s.toggleRow}>
            <Text style={s.toggleLabel}>RERA Approved</Text>
            <Switch value={reraApproved} onValueChange={setReraApproved} trackColor={{ true: colors.brand }} thumbColor="#fff" />
          </View>
          {reraApproved ? (
            <Field label="RERA Number" required>
              <TextInput style={s.input} value={reraNumber} onChangeText={setReraNumber} placeholder="e.g. P52100012345" placeholderTextColor={colors.muted} autoCapitalize="characters" />
            </Field>
          ) : null}

          <Field label="Project Status" required>
            <Chips
              options={PROJECT_STATUS.map((p) => p.label)}
              selected={[PROJECT_STATUS.find((p) => p.value === projectStatus)?.label || '']}
              onToggle={(label) => { const f = PROJECT_STATUS.find((p) => p.label === label); if (f) setProjectStatus(f.value); }}
              single
            />
          </Field>
        </Section>

        {/* Section 3 — Amenities */}
        <Section icon={<Sparkles size={16} color={colors.brand} />} title="Amenities" n={3}>
          <Field label="Select Amenities" required>
            <Chips options={visibleAmenities} selected={amenities} onToggle={(v) => toggleIn(amenities, v, setAmenities)} />
            {/* The plot family offers its own short list (walls, roads, drainage...), not the tower amenities. */}
            {!isPlot ? (
              <Pressable onPress={() => setShowAllAmenities((p) => !p)} style={s.seeMore}>
                <Text style={s.seeMoreText}>{showAllAmenities ? 'See less' : `See more (${AMENITIES.length - AMENITIES_PREVIEW})`}</Text>
              </Pressable>
            ) : null}
            {/* custom amenities that aren't in the active list. A selection made under
                another family stays selected and visible here, so a type switch loses nothing. */}
            {amenities.filter((a) => !amenityOptions.includes(a)).length ? (
              <View style={[s.chipsWrap, { marginTop: 8 }]}>
                {amenities.filter((a) => !amenityOptions.includes(a)).map((a) => (
                  <Pressable key={a} onPress={() => toggleIn(amenities, a, setAmenities)} style={[s.chip, s.chipOn]}>
                    <Text style={[s.chipText, s.chipTextOn]}>{a}</Text>
                    <X size={12} color="#fff" />
                  </Pressable>
                ))}
              </View>
            ) : null}
            <View style={s.addRow}>
              <TextInput style={[s.input, { flex: 1 }]} value={customAmenity} onChangeText={setCustomAmenity} placeholder="Add custom amenity" placeholderTextColor={colors.muted} onSubmitEditing={addCustomAmenity} />
              <Pressable onPress={addCustomAmenity} style={s.addBtn}><Plus size={18} color="#fff" /></Pressable>
            </View>
          </Field>
        </Section>

        {/* Section 4 — Configuration */}
        {effectiveType ? (
          <Section icon={<SlidersHorizontal size={16} color={colors.brand} />} title="Configuration" n={4}>
            {!isPlot ? (
              <>
                <Field label="BHK Options" required={!isPlot && !isMixed}>
                  <Chips options={BHK_OPTIONS} selected={bhkOptions} onToggle={(v) => toggleIn(bhkOptions, v, setBhkOptions)} />
                </Field>
                <Field label="Carpet Area Range" required={!isPlot && !isMixed}>
                  <TextInput style={s.input} value={carpetAreaRange} onChangeText={setCarpetAreaRange} placeholder="e.g. 650 - 1200 sqft" placeholderTextColor={colors.muted} />
                </Field>
                <Field label="Floor Range">
                  <TextInput style={s.input} value={floorRange} onChangeText={setFloorRange} placeholder="e.g. 1 - 25" placeholderTextColor={colors.muted} />
                </Field>
              </>
            ) : null}

            {/* Plot / land family: its own fields; BHK, carpet and floor above are not
                rendered. Previous behaviour: one free-text plot-size box. */}
            {isPlot ? <PlotDetailsFields value={plot} onChange={setPlot} /> : null}

            {isMixed ? (
              <Field label="Plot Size Range (sqft)">
                <TextInput style={s.input} value={plotSizeRange} onChangeText={setPlotSizeRange} placeholder="e.g. 1000 - 2500 sqft" placeholderTextColor={colors.muted} />
              </Field>
            ) : null}
            {(isPlot || isMixed) ? (
              <View style={s.toggleRow}>
                <Text style={s.toggleLabel}>Gated Community</Text>
                <Switch value={gatedCommunity} onValueChange={setGatedCommunity} trackColor={{ true: colors.brand }} thumbColor="#fff" />
              </View>
            ) : null}

            <Field label="Direction / Facing">
              <Chips options={FACING_OPTIONS} selected={facingOptions} onToggle={(v) => toggleIn(facingOptions, v, setFacingOptions)} />
            </Field>

            {/* Flat unit inventory (towers x floors), flats / apartments only.
                Optional; can also be set up later from the property detail
                sheet. Plots / lands have no unit grid: their booking status comes
                from the Layout Editor section at the bottom of this form. */}
            {inventoryAvailable ? (
            <>
              <View style={s.toggleRow}>
                <Text style={s.toggleLabel}>Unit Inventory (vacant / booked grid)</Text>
                <Switch
                  value={unitsEnabled}
                  onValueChange={(on) => {
                    setUnitsEnabled(on);
                    // Pre-fill BHK when exactly one is selected above.
                    if (on && !unitDraft.bhk && bhkOptions.length === 1) setUnitDraft({ ...unitDraft, bhk: bhkOptions[0] });
                  }}
                  trackColor={{ true: colors.brand }}
                  thumbColor="#fff"
                />
              </View>
              {unitsEnabled ? (
                <UnitSetupForm value={unitDraft} onChange={setUnitDraft} bhkOptions={BHK_OPTIONS} />
              ) : null}
            </>
            ) : null}
          </Section>
        ) : null}

        {/* Section 5 — Pricing */}
        <Section icon={<IndianRupee size={16} color={colors.brand} />} title="Pricing & Payment" n={5}>
          <Field label="Starting Price" required>
            <TextInput style={s.input} value={startingPrice} onChangeText={setStartingPrice} placeholder="e.g. 80" placeholderTextColor={colors.muted} keyboardType="numeric" />
            <View style={[s.chipsWrap, { marginTop: 8 }]}>
              {([
                { key: 'thousand', label: 'Thousand' },
                { key: 'lakh', label: 'Lakh' },
                { key: 'cr', label: 'Crore' },
              ] as const).map(u => (
                <Pressable
                  key={u.key}
                  onPress={() => setPriceUnit(u.key)}
                  style={[s.chip, priceUnit === u.key && s.chipOn]}
                >
                  <Text style={[s.chipText, priceUnit === u.key && s.chipTextOn]}>{u.label}</Text>
                </Pressable>
              ))}
            </View>
          </Field>
          {priceInRupees ? (
            <Text style={s.hint}>= ₹{priceInRupees.toLocaleString('en-IN')}</Text>
          ) : null}
          {derivedPricePerSqFt ? (
            <Text style={s.hint}>Price / sq ft (auto): ₹{derivedPricePerSqFt.toLocaleString('en-IN')}</Text>
          ) : null}
          <Field label="Price Range">
            <TextInput style={s.input} value={priceRange} onChangeText={setPriceRange} placeholder="e.g. 85L - 1.5Cr" placeholderTextColor={colors.muted} />
          </Field>
          <Field label="Payment Plan">
            <TextInput style={s.input} value={paymentPlan} onChangeText={setPaymentPlan} placeholder="e.g. 10:80:10" placeholderTextColor={colors.muted} />
          </Field>
          <View style={s.toggleRow}>
            <Text style={s.toggleLabel}>Bank Loan Available</Text>
            <Switch value={bankLoanAvailable} onValueChange={setBankLoanAvailable} trackColor={{ true: colors.brand }} thumbColor="#fff" />
          </View>

          <Text style={s.subHeading}>Additional Charges (optional)</Text>
          <View style={s.row2}>
            <View style={{ flex: 1 }}>
              <Field label="GST (%)">
                <TextInput style={s.input} value={gstPercentage} onChangeText={setGstPercentage} placeholder="5" placeholderTextColor={colors.muted} keyboardType="numeric" />
              </Field>
            </View>
            <View style={{ flex: 1 }}>
              <Field label="Stamp Duty (%)">
                <TextInput style={s.input} value={stampDutyPercentage} onChangeText={setStampDutyPercentage} placeholder="6" placeholderTextColor={colors.muted} keyboardType="numeric" />
              </Field>
            </View>
          </View>
          <Field label="Registration Charges (₹)">
            <TextInput style={s.input} value={registrationCharges} onChangeText={setRegistrationCharges} placeholder="e.g. 30000" placeholderTextColor={colors.muted} keyboardType="numeric" />
          </Field>
          <Field label="Maintenance Charges">
            <TextInput style={s.input} value={maintenanceCharges} onChangeText={setMaintenanceCharges} placeholder="e.g. ₹3/sq ft/month" placeholderTextColor={colors.muted} />
          </Field>
          <Field label="Other Charges">
            <TextInput style={s.input} value={otherCharges} onChangeText={setOtherCharges} placeholder="Any other charges" placeholderTextColor={colors.muted} />
          </Field>
        </Section>

        {/* Section 6 — Media */}
        <Section icon={<ImagePlus size={16} color={colors.brand} />} title="Media & Brochure" n={6}>
          <Field label="Cover Image" required>
            {coverImage ? (
              <Pressable onPress={pickCover} style={s.coverWrap}>
                <Image source={{ uri: coverImage.uri }} style={s.coverImg} resizeMode="cover" />
                <View style={s.coverOverlay}><Text style={s.coverOverlayText}>Tap to change</Text></View>
              </Pressable>
            ) : (
              <Pressable onPress={pickCover} style={s.uploadBox}>
                <ImagePlus size={26} color={colors.brand} />
                <Text style={s.uploadBoxText}>Tap to select cover image</Text>
                <Text style={s.uploadBoxSub}>JPG / PNG · max 10 MB</Text>
              </Pressable>
            )}
          </Field>

          <Field label="Gallery Images">
            {galleryImages.length ? (
              <View style={s.thumbRow}>
                {galleryImages.map((g, i) => (
                  <View key={i} style={s.thumb}>
                    <Image source={{ uri: g.uri }} style={s.thumbImg} resizeMode="cover" />
                    <Pressable onPress={() => setGalleryImages((prev) => prev.filter((_, idx) => idx !== i))} style={s.thumbX}>
                      <X size={12} color="#fff" />
                    </Pressable>
                  </View>
                ))}
              </View>
            ) : null}
            <Pressable onPress={pickGallery} style={s.smallUpload}>
              <ImagePlus size={16} color={colors.brand} />
              <Text style={s.smallUploadText}>Add photos</Text>
            </Pressable>
          </Field>

          <Field label="Project Videos">
            {videos.length ? (
              <View style={{ gap: 6, marginBottom: 8 }}>
                {videos.map((v, i) => (
                  <View key={i} style={s.fileChip}>
                    <Film size={14} color={colors.brand} />
                    <Text style={s.fileChipText} numberOfLines={1}>{v.name}</Text>
                    <Pressable onPress={() => setVideos((prev) => prev.filter((_, idx) => idx !== i))} hitSlop={6}><X size={14} color={colors.muted} /></Pressable>
                  </View>
                ))}
              </View>
            ) : null}
            {videos.length < MAX_VIDEOS ? (
              <Pressable onPress={pickVideo} style={s.smallUpload}>
                <Film size={16} color={colors.brand} />
                <Text style={s.smallUploadText}>Add video (max 50 MB)</Text>
              </Pressable>
            ) : null}
          </Field>

          <Field label="Brochure (PDF)">
            {brochure ? (
              <View style={s.fileChip}>
                <FileText size={14} color={colors.brand} />
                <Text style={s.fileChipText} numberOfLines={1}>{brochure.name}</Text>
                <Pressable onPress={() => setBrochure(null)} hitSlop={6}><X size={14} color={colors.muted} /></Pressable>
              </View>
            ) : (
              <Pressable onPress={pickBrochure} style={s.smallUpload}>
                <FileText size={16} color={colors.brand} />
                <Text style={s.smallUploadText}>Attach PDF (max 10 MB)</Text>
              </Pressable>
            )}
          </Field>
        </Section>

        {/* Section 7 — Contact / CTA */}
        <Section icon={<Phone size={16} color={colors.brand} />} title="Contact Configuration" n={7}>
          <Field label="CTA Button Text" required>
            <TextInput style={s.input} value={ctaButtonText} onChangeText={setCtaButtonText} placeholder="Book Site Visit" placeholderTextColor={colors.muted} />
          </Field>
          <Field label="WhatsApp Number" required>
            <TextInput style={s.input} value={whatsappNumber} onChangeText={setWhatsappNumber} placeholder="10-digit number" placeholderTextColor={colors.muted} keyboardType="phone-pad" />
          </Field>
          <Field label="Call Number" required>
            <TextInput style={s.input} value={callNumber} onChangeText={setCallNumber} placeholder="10-digit number" placeholderTextColor={colors.muted} keyboardType="phone-pad" />
          </Field>
        </Section>
        </View>

        {/* Layout Editor (optional), plot / land only, never for flats. Outside the
            frozen wrapper above so it still works after the draft has been created.
            Booking status for plots comes only from the map published here. */}
        {showLayoutEditorSection(isPlot) ? (
          <View style={s.section}>
            <View style={s.sectionHead}>
              <View style={s.sectionIcon}><LayoutTemplate size={16} color={colors.brand} /></View>
              <Text style={s.sectionTitle}>Layout Editor (optional)</Text>
            </View>
            <Text style={s.layoutHint}>
              Add your layout image(s), generate the plot map, check & fix it and publish. Plot booking status is shown from this map. You can skip this and do it later.
            </Text>
            <Text style={s.layoutState}>{LAYOUT_ROW_LABEL[layoutState]}</Text>
            <Pressable
              style={[s.layoutBtn, (openingEditor || submitting) && { opacity: 0.6 }]}
              onPress={openLayoutEditor}
              disabled={openingEditor || submitting}
              accessibilityRole="button"
              accessibilityLabel="Open Layout Editor"
            >
              {openingEditor ? <ActivityIndicator color={colors.brand} /> : <Text style={s.layoutBtnText}>{createdIdRef.current ? 'Open Layout Editor' : 'Save draft & open Layout Editor'}</Text>}
            </Pressable>
          </View>
        ) : null}

        {progress ? <Text style={s.progress}>{progress}</Text> : null}

        {/* Save Draft + Publish (matches website's two actions) */}
        <View style={s.actionRow}>
          <Pressable style={[s.draftBtn, submitting && { opacity: 0.6 }]} onPress={() => guardRef.current.run(() => submit(false))} disabled={submitting}>
            {submitting ? <ActivityIndicator color={colors.brand} /> : <><Save size={18} color={colors.brand} /><Text style={s.draftText}>{locked ? 'Retry · Save Draft' : 'Save Draft'}</Text></>}
          </Pressable>
          <Pressable style={[s.publishBtn, submitting && { opacity: 0.6 }]} onPress={() => guardRef.current.run(() => submit(true))} disabled={submitting}>
            {submitting ? <ActivityIndicator color="#fff" /> : <><Check size={18} color="#fff" strokeWidth={2.5} /><Text style={s.publishText}>{locked ? 'Retry · Publish' : 'Publish'}</Text></>}
          </Pressable>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

// ── Sub-components ──
function Section({ icon, title, n, children }: { icon: React.ReactNode; title: string; n: number; children: React.ReactNode }) {
  return (
    <View style={s.section}>
      <View style={s.sectionHead}>
        <View style={s.sectionIcon}>{icon}</View>
        <Text style={s.sectionTitle}>{title}</Text>
        <View style={s.sectionNum}><Text style={s.sectionNumText}>{n}</Text></View>
      </View>
      {children}
    </View>
  );
}

function Field({ label, required, children }: { label: string; required?: boolean; children: React.ReactNode }) {
  return (
    <View style={s.field}>
      <Text style={s.label}>{label}{required ? <Text style={{ color: colors.red }}> *</Text> : null}</Text>
      {children}
    </View>
  );
}

function Chips({ options, selected, onToggle, single }: { options: string[]; selected: string[]; onToggle: (v: string) => void; single?: boolean }) {
  return (
    <View style={s.chipsWrap}>
      {options.map((opt) => {
        const on = selected.includes(opt);
        return (
          <Pressable key={opt} onPress={() => onToggle(opt)} style={[s.chip, on && s.chipOn]}>
            <Text style={[s.chipText, on && s.chipTextOn]}>{opt}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const s = StyleSheet.create({
  header: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 12, paddingBottom: 10,
    backgroundColor: 'transparent', borderBottomWidth: 1, borderBottomColor: colors.line,
  },
  backBtn: { padding: 2 },
  headerTitle: { fontSize: 15, fontWeight: '800', color: colors.ink },

  section: { backgroundColor: colors.white, borderRadius: 16, borderWidth: 1, borderColor: colors.line, padding: 14, marginBottom: 14 },
  sectionHead: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 12 },
  sectionIcon: { width: 30, height: 30, borderRadius: 9, backgroundColor: colors.brandTint, alignItems: 'center', justifyContent: 'center' },
  sectionTitle: { flex: 1, fontSize: 14, fontWeight: '800', color: colors.ink },
  sectionNum: { width: 22, height: 22, borderRadius: 11, backgroundColor: colors.cream, alignItems: 'center', justifyContent: 'center' },
  sectionNumText: { fontSize: 10, fontWeight: '800', color: colors.muted2 },

  field: { marginBottom: 14 },
  label: { fontSize: 11.5, fontWeight: '700', color: colors.muted2, marginBottom: 7 },
  input: { borderWidth: 1, borderColor: colors.line, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, fontSize: 13, color: colors.ink, backgroundColor: colors.white },
  hint: { fontSize: 11, color: colors.brand, fontWeight: '700', marginTop: -6, marginBottom: 12 },
  row2: { flexDirection: 'row', gap: 12 },
  subHeading: { fontSize: 11, fontWeight: '800', color: colors.muted2, textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 10, marginTop: 2 },

  toggleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 },
  toggleLabel: { fontSize: 12.5, fontWeight: '700', color: colors.ink },

  chipsWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 20, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.white },
  chipOn: { backgroundColor: colors.brand, borderColor: colors.brand },
  chipText: { fontSize: 11.5, fontWeight: '700', color: colors.muted2 },
  chipTextOn: { color: '#fff' },
  seeMore: { marginTop: 8 },
  seeMoreText: { fontSize: 11.5, fontWeight: '800', color: colors.brand },
  addRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 10 },
  addBtn: { width: 42, height: 42, borderRadius: 10, backgroundColor: colors.brand, alignItems: 'center', justifyContent: 'center' },

  uploadBox: { borderWidth: 1.5, borderColor: colors.line, borderStyle: 'dashed', borderRadius: 12, alignItems: 'center', justifyContent: 'center', paddingVertical: 28, gap: 6 },
  uploadBoxText: { fontSize: 12, fontWeight: '700', color: colors.ink },
  uploadBoxSub: { fontSize: 10, color: colors.muted },
  coverWrap: { borderRadius: 12, overflow: 'hidden', height: 180 },
  coverImg: { width: '100%', height: '100%' },
  coverOverlay: { position: 'absolute', bottom: 0, left: 0, right: 0, backgroundColor: 'rgba(0,0,0,0.5)', paddingVertical: 6, alignItems: 'center' },
  coverOverlayText: { color: '#fff', fontSize: 11, fontWeight: '700' },

  thumbRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 8 },
  thumb: { width: 72, height: 72, borderRadius: 10, overflow: 'hidden', position: 'relative' },
  thumbImg: { width: '100%', height: '100%' },
  thumbX: { position: 'absolute', top: 3, right: 3, width: 20, height: 20, borderRadius: 10, backgroundColor: 'rgba(0,0,0,0.6)', alignItems: 'center', justifyContent: 'center' },
  smallUpload: { flexDirection: 'row', alignItems: 'center', gap: 8, alignSelf: 'flex-start', borderWidth: 1, borderColor: `${colors.brand}44`, backgroundColor: colors.primaryLight, paddingHorizontal: 14, paddingVertical: 10, borderRadius: 10 },
  smallUploadText: { fontSize: 11.5, fontWeight: '800', color: colors.brand },
  fileChip: { flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderColor: colors.line, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, backgroundColor: colors.cream },
  fileChipText: { flex: 1, fontSize: 11.5, fontWeight: '600', color: colors.ink },

  layoutHint: { fontSize: 12, color: colors.muted2, lineHeight: 17, marginBottom: 8 },
  layoutState: { fontSize: 12, fontWeight: '700', color: colors.ink, marginBottom: 10 },
  layoutBtn: { alignItems: 'center', justifyContent: 'center', borderWidth: 1.5, borderColor: colors.brand, borderRadius: 12, paddingVertical: 12 },
  layoutBtnText: { color: colors.brand, fontSize: 13, fontWeight: '800' },

  progress: { fontSize: 12, fontWeight: '700', color: colors.brand, textAlign: 'center', marginBottom: 10 },
  actionRow: { flexDirection: 'row', gap: 10, marginTop: 4 },
  draftBtn: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, borderWidth: 1.5, borderColor: colors.brand, borderRadius: 14, paddingVertical: 14 },
  draftText: { color: colors.brand, fontSize: 13.5, fontWeight: '800' },
  publishBtn: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, backgroundColor: colors.brand, borderRadius: 14, paddingVertical: 14 },
  publishText: { color: '#fff', fontSize: 13.5, fontWeight: '800' },
});
