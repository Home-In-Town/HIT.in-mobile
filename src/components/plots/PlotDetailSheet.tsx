// PlotDetailSheet — bottom-sheet modal shown when a user taps a plot polygon
// on the interactive plot layout screen.
//
// Design: white card, neutral border (colors.line), brand-orange action buttons.
// Status pills keep their own semantic colours. Plain StyleSheet — NO NativeWind
// (crashes production builds). Icons from src/icons.ts.
//
// D11 status control: status Picker is rendered ONLY when
// statusControlMode({signedIn, canEditStatus, lastError}) === 'edit'.
// On 401/403: hides the control for the session, keeps the previous status.
// On 409: reloads the layout, shows a message, control stays usable.
// On 400/other 4xx: shows the server message, control stays usable.
// On network/5xx: shows an error toast (statusControlMode keeps it read-only).
// Request/response handling lives in lib/plotStatusApi.ts.

import React, { useEffect, useState } from 'react';
import Constants from 'expo-constants';
import {
  View,
  Text,
  StyleSheet,
  Modal,
  Pressable,
  TouchableOpacity,
  Linking,
  Alert,
  ActivityIndicator,
  ScrollView,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  X, Phone, MessageCircle, MapPin, Ruler, IndianRupee, ChevronDown,
} from '../../icons';
import { colors, radius, spacing } from '../../theme';
import {
  formatPanelLines,
  PLOT_STATUS_LABELS,
  PLOT_STATUS_COLORS,
} from '../../lib/plotLayout';
import {
  statusControlMode,
  StatusControlInput,
} from '../../lib/statusControl';
import { patchPlotStatus, ServerPlotCounts } from '../../lib/plotStatusApi';
import type { LayoutPlot, PublicLayout, PlotStatus } from '../../types/plots';
import { WHATSAPP_GREEN } from '../../theme';

export type PlotDetailSheetProps = {
  plot: LayoutPlot;
  layout: PublicLayout;
  signedIn: boolean;
  canEditStatus: boolean | null | undefined;
  // `counts` is the server's post-change tally, used to refresh the legend.
  onStatusChange?: (plotId: string, newStatus: PlotStatus, counts?: ServerPlotCounts | null) => void;
  // Called after a 409 so the screen can refetch the layout.
  onConflict?: () => void | Promise<void>;
  onClose: () => void;
};

const STATUSES: PlotStatus[] = ['available', 'booked', 'sold', 'on-hold'];

const STATUS_PILL_COLORS: Record<
  PlotStatus,
  { bg: string; border: string; text: string }
> = {
  available: { bg: colors.greenBg, border: colors.greenBorder, text: colors.greenText },
  booked: { bg: colors.redBg, border: colors.redBorder, text: colors.redText },
  // Sold was the same red as booked, so the two pills read identically; slate matches the map.
  sold: { bg: colors.slateBg, border: colors.slateBorder, text: colors.slateText },
  'on-hold': { bg: colors.amberBg, border: colors.amberBorder, text: colors.amberText },
};

export default function PlotDetailSheet({
  plot,
  layout,
  signedIn,
  canEditStatus,
  onStatusChange,
  onConflict,
  onClose,
}: PlotDetailSheetProps) {
  const insets = useSafeAreaInsets();

  // Track any auth error from PATCH calls this session so D11 can hide the control
  const [lastError, setLastError] = useState<StatusControlInput['lastError']>('none');
  const [currentStatus, setCurrentStatus] = useState<PlotStatus>(plot.status);
  // Follow the prop when the screen refetches (409 reload), otherwise the sheet
  // would keep showing the stale status it opened with.
  useEffect(() => {
    setCurrentStatus(plot.status);
  }, [plot.status]);
  const [statusLoading, setStatusLoading] = useState(false);
  const [showStatusPicker, setShowStatusPicker] = useState(false);

  const lines = formatPanelLines({ ...plot, status: currentStatus }, layout);
  const controlMode = statusControlMode({ signedIn, canEditStatus, lastError });
  const pillColors = STATUS_PILL_COLORS[currentStatus] ?? STATUS_PILL_COLORS.available;

  const projectId = layout.projectId;
  // Same source as plot-layout.tsx and lib/api.ts. Before: `global.__HIT_API_URL__`
  // (never set anywhere) or a hardcoded Cloud Run URL, so a changed apiUrl in the
  // Expo config moved the screen but not this PATCH.
  const baseUrl =
    (Constants.expoConfig?.extra as { apiUrl?: string } | undefined)?.apiUrl ||
    'https://sales-website-backend-624770114041.asia-south1.run.app/api';

  async function patchStatus(newStatus: PlotStatus) {
    setStatusLoading(true);
    setShowStatusPicker(false);
    try {
      const { tokenStorage } = await import('../../lib/storage');
      const token = await tokenStorage.get();
      const result = await patchPlotStatus({
        baseUrl,
        projectId,
        plotId: plot.id,
        status: newStatus,
        token,
      });
      switch (result.kind) {
        case 'auth':
          // D11: hide the control for this session on auth failure only
          setLastError(result.code);
          Alert.alert('Permission denied', 'You do not have permission to change plot status.');
          return;
        case 'conflict':
          // 409: someone else changed the plot. Not a permission problem, so the
          // control stays usable; reload so the sheet shows the current status.
          setLastError('409');
          Alert.alert('Plot changed', 'This plot was just updated by someone else. Showing the latest status.');
          await onConflict?.();
          return;
        case 'client':
          // 400 etc.: bad request, nothing wrong with the session.
          setLastError('4xx');
          Alert.alert('Error', result.message);
          return;
        case 'server':
          setLastError('5xx');
          Alert.alert('Error', 'Could not update status. Please try again.');
          return;
        case 'network':
          setLastError('network');
          Alert.alert('Network error', 'Could not reach the server. Please try again.');
          return;
        case 'ok':
          setLastError('none');
          setCurrentStatus(result.status);
          onStatusChange?.(plot.id, result.status, result.counts);
          return;
      }
    } catch {
      setLastError('network');
      Alert.alert('Network error', 'Could not reach the server. Please try again.');
    } finally {
      setStatusLoading(false);
    }
  }

  function openWhatsApp() {
    const number = layout.cta?.whatsappNumber;
    if (!number || !lines.whatsapp) return;
    const url = `https://wa.me/${number}?text=${encodeURIComponent(lines.whatsapp)}`;
    Linking.openURL(url);
  }

  function callNumber() {
    const number = layout.cta?.phoneNumber;
    if (!number) return;
    Linking.openURL(`tel:${number}`);
  }

  return (
    <Modal
      visible
      transparent
      animationType="slide"
      onRequestClose={onClose}
    >
      <View style={s.overlay}>
        <Pressable style={s.backdrop} onPress={onClose} accessibilityLabel="Close plot details" />

        <View
          style={[s.sheet, { paddingBottom: insets.bottom + spacing.lg }]}
          accessibilityRole="summary"
          // 'region' is not a valid accessibilityRole in RN; use 'none' and label
        >
          {/* Grabber + close */}
          <View style={s.topBar}>
            <View style={s.grabber} />
            <TouchableOpacity
              onPress={onClose}
              hitSlop={10}
              style={s.closeBtn}
              accessibilityRole="button"
              accessibilityLabel="Close plot details"
            >
              <X size={18} color={colors.ink} />
            </TouchableOpacity>
          </View>

          <ScrollView
            showsVerticalScrollIndicator={false}
            contentContainerStyle={s.content}
          >
            {/* Plot number + status pill */}
            <View style={s.headerRow}>
              <Text style={s.plotNumber}>
                {lines.number ? `Plot ${lines.number}` : 'Plot'}
              </Text>
              <View
                style={[
                  s.statusPill,
                  { backgroundColor: pillColors.bg, borderColor: pillColors.border },
                ]}
              >
                <Text style={[s.statusPillText, { color: pillColors.text }]}>
                  {lines.status ?? currentStatus}
                </Text>
              </View>
            </View>

            {/* Facing */}
            {lines.facing ? (
              <View style={s.infoRow}>
                <Compass size={14} color={colors.muted} />
                <Text style={s.infoText}>Facing: {lines.facing}</Text>
              </View>
            ) : null}

            {/* Area */}
            {lines.areaSqFt ? (
              <View style={s.infoRow}>
                <Ruler size={14} color={colors.muted} />
                <Text style={s.infoText}>
                  {lines.areaSqFt}
                  {lines.areaSqM ? `  (${lines.areaSqM})` : ''}
                </Text>
              </View>
            ) : null}

            {/* Price */}
            {lines.priceLine ? (
              <View style={s.infoRow}>
                <IndianRupee size={14} color={colors.muted} />
                <Text style={s.infoText}>{lines.priceLine}</Text>
              </View>
            ) : null}

            {/* Unit details */}
            {lines.unitCorner ? (
              <View style={s.infoRow}>
                <MapPin size={14} color={colors.muted} />
                <Text style={s.infoText}>Corner: {lines.unitCorner}</Text>
              </View>
            ) : null}
            {lines.unitDimensions ? (
              <View style={s.infoRow}>
                <Ruler size={14} color={colors.muted} />
                <Text style={s.infoText}>{lines.unitDimensions}</Text>
              </View>
            ) : null}

            {/* D11 status control — only shown when mode is 'edit' */}
            {controlMode === 'edit' ? (
              <View style={s.statusSection}>
                <Text style={s.sectionLabel}>Update Status</Text>
                <TouchableOpacity
                  style={s.statusSelector}
                  onPress={() => setShowStatusPicker(true)}
                  accessibilityRole="button"
                  accessibilityLabel={`Change plot status, currently ${PLOT_STATUS_LABELS[currentStatus]}`}
                  disabled={statusLoading}
                >
                  <Text style={s.statusSelectorText}>
                    {PLOT_STATUS_LABELS[currentStatus] ?? currentStatus}
                  </Text>
                  {statusLoading ? (
                    <ActivityIndicator size="small" color={colors.brand} />
                  ) : (
                    <ChevronDown size={16} color={colors.muted} />
                  )}
                </TouchableOpacity>

                {/* Inline status picker */}
                {showStatusPicker ? (
                  <View style={s.pickerDropdown}>
                    {STATUSES.map((st) => (
                      <TouchableOpacity
                        key={st}
                        style={[
                          s.pickerOption,
                          currentStatus === st && s.pickerOptionSelected,
                        ]}
                        onPress={() => patchStatus(st)}
                        accessibilityRole="button"
                        accessibilityLabel={`Set status to ${PLOT_STATUS_LABELS[st]}`}
                      >
                        <Text
                          style={[
                            s.pickerOptionText,
                            currentStatus === st && s.pickerOptionTextSelected,
                          ]}
                        >
                          {PLOT_STATUS_LABELS[st]}
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                ) : null}
              </View>
            ) : null}

            {/* CTA buttons */}
            <View style={s.ctaRow}>
              {layout.cta?.phoneNumber ? (
                <TouchableOpacity
                  style={[s.ctaBtn, s.ctaBtnPrimary]}
                  onPress={callNumber}
                  accessibilityRole="button"
                  accessibilityLabel="Call the builder"
                >
                  <Phone size={16} color="#fff" />
                  <Text style={s.ctaBtnTextPrimary}>
                    {layout.cta?.buttonText || 'Call'}
                  </Text>
                </TouchableOpacity>
              ) : null}

              {layout.cta?.whatsappNumber && lines.whatsapp ? (
                <TouchableOpacity
                  style={[s.ctaBtn, s.ctaBtnWhatsApp]}
                  onPress={openWhatsApp}
                  accessibilityRole="button"
                  accessibilityLabel="Enquire on WhatsApp"
                >
                  <MessageCircle size={16} color="#fff" />
                  <Text style={s.ctaBtnTextPrimary}>WhatsApp</Text>
                </TouchableOpacity>
              ) : null}
            </View>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

// Compass icon is not in the icon barrel yet — use MapPin as a stand-in with a
// direction label. If Compass gets added to icons.ts later, swap the import.
function Compass(props: { size: number; color: string }) {
  return <MapPin {...props} />;
}

const s = StyleSheet.create({
  overlay: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: 'rgba(0,0,0,0.45)',
  },
  backdrop: {
    ...StyleSheet.absoluteFillObject,
  },
  sheet: {
    backgroundColor: colors.white,
    borderTopLeftRadius: radius['2xl'],
    borderTopRightRadius: radius['2xl'],
    borderWidth: 1,
    borderColor: colors.line,
    maxHeight: '80%',
  },
  topBar: {
    paddingTop: spacing.sm,
    paddingBottom: spacing.xs,
    alignItems: 'center',
  },
  grabber: {
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.line,
  },
  closeBtn: {
    position: 'absolute',
    right: 14,
    top: 8,
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: colors.cream,
    alignItems: 'center',
    justifyContent: 'center',
  },
  content: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    gap: spacing.sm,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: spacing.xs,
  },
  plotNumber: {
    fontSize: 20,
    fontWeight: '800',
    color: colors.ink,
    letterSpacing: -0.3,
  },
  statusPill: {
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
    borderRadius: radius.full,
    borderWidth: 1,
  },
  statusPillText: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.3,
    textTransform: 'uppercase',
  },
  infoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  infoText: {
    fontSize: 13,
    color: colors.ink,
    fontWeight: '500',
  },
  statusSection: {
    marginTop: spacing.sm,
    gap: spacing.xs,
  },
  sectionLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.muted,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  statusSelector: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    backgroundColor: colors.cream,
  },
  statusSelectorText: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.ink,
  },
  pickerDropdown: {
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.md,
    backgroundColor: colors.white,
    overflow: 'hidden',
  },
  pickerOption: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  pickerOptionSelected: {
    backgroundColor: colors.brandTint,
  },
  pickerOptionText: {
    fontSize: 14,
    color: colors.ink,
    fontWeight: '500',
  },
  pickerOptionTextSelected: {
    color: colors.brand,
    fontWeight: '700',
  },
  ctaRow: {
    flexDirection: 'row',
    gap: spacing.sm,
    marginTop: spacing.md,
  },
  ctaBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    paddingVertical: spacing.md,
    borderRadius: radius.lg,
  },
  ctaBtnPrimary: {
    backgroundColor: colors.brand,
  },
  ctaBtnWhatsApp: {
    backgroundColor: WHATSAPP_GREEN,
  },
  ctaBtnTextPrimary: {
    color: '#fff',
    fontWeight: '700',
    fontSize: 14,
  },
});
