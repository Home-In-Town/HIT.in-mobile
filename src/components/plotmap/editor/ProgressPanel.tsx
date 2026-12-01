// ProgressPanel: shows the generating layout and polls E6 (read only) until it
// leaves `generating`. Cancel and per-sheet Retry are button handlers owned by the
// screen; nothing here writes from an effect.
//
// Poll rules (design 7.3): a setTimeout chain, not setInterval, so a slow answer
// never stacks requests; only while the screen is focused and the app is active;
// 3 failures in a row show a banner and slow the chain to 6 s.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, AppState, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { colors, radius, spacing } from '../../../theme';
import EditorButton from './EditorButton';
import { getLayout } from '../../../lib/plotMapEditorApi';
import { describeSheetProblem, sheetActions } from '../../../lib/plotMapEditor';
import type { GetLayoutResponse, LayoutDetail } from '../../../types/plotmapEditor';

const POLL_MS = 3000;
const SLOW_POLL_MS = 6000;
const STALL_SEC = 17 * 60;

type Props = {
  projectId: string;
  layoutId: string;
  detail: LayoutDetail | null;
  /** Latest E6 result (the screen keeps it). */
  onDetail: (r: GetLayoutResponse) => void;
  /** Layout left `generating`, or vanished: the screen reloads E5. */
  onFinished: () => void;
  onCancel: () => void;
  onRetrySheet: (idx: number) => void;
  busy?: boolean;
  writeLocked?: boolean;
};

const STATE_LABEL: Record<string, string> = {
  queued: 'Line mein hai',
  generating: 'Ban rahi hai',
  done: 'Taiyaar',
  failed: 'Nahi ban payi',
};

const fmt = (sec: number) => `${Math.floor(sec / 60)}m ${Math.floor(sec % 60)}s`;

export default function ProgressPanel({
  projectId, layoutId, detail, onDetail, onFinished, onCancel, onRetrySheet, busy, writeLocked,
}: Props) {
  const [netErr, setNetErr] = useState(false);
  const cb = useRef({ onDetail, onFinished });
  cb.current = { onDetail, onFinished };

  useFocusEffect(
    useCallback(() => {
      let alive = true;
      let fails = 0;
      let timer: ReturnType<typeof setTimeout> | null = null;
      const schedule = () => {
        if (!alive) return;
        timer = setTimeout(tick, fails >= 3 ? SLOW_POLL_MS : POLL_MS);
      };
      const tick = async () => {
        if (!alive) return;
        if (AppState.currentState !== 'active') { schedule(); return; }
        try {
          const r = await getLayout(projectId, layoutId);
          if (!alive) return;
          fails = 0;
          setNetErr(false);
          cb.current.onDetail(r);
          if (r.layout.state !== 'generating') { cb.current.onFinished(); return; }
        } catch (e: any) {
          if (!alive) return;
          if (e?.code === 'LAYOUT_NOT_FOUND') { cb.current.onFinished(); return; }
          fails += 1;
          if (fails >= 3) setNetErr(true);
        }
        schedule();
      };
      schedule();
      return () => {
        alive = false;
        if (timer) clearTimeout(timer);
      };
    }, [projectId, layoutId]),
  );

  // Elapsed time shown from the server's number; a local clock would restart on every reopen.
  const elapsed = detail?.elapsedSec ?? detail?.generation?.elapsedSec ?? 0;
  const sheets = detail?.sheets ?? [];
  const actions = sheetActions('generating', sheets.length);
  const [, force] = useState(0);
  useEffect(() => {
    const t = setInterval(() => force((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, []);

  return (
    <ScrollView contentContainerStyle={s.wrap}>
      <View style={s.head}>
        <ActivityIndicator color={colors.brand} />
        <View style={{ flex: 1 }}>
          <Text style={s.title}>Layout ban raha hai</Text>
          <Text style={s.sub}>Ye screen band kar sakte ho, kaam server par chalta rahega.{elapsed ? ` (${fmt(elapsed)})` : ''}</Text>
        </View>
      </View>

      {netErr ? <Text style={s.net}>Network problem. Dobara koshish kar rahe hain.</Text> : null}
      {elapsed > STALL_SEC ? (
        <Text style={s.stall}>Zyada time lag raha hai. Chaho to Cancel karke dobara try karo.</Text>
      ) : null}

      {sheets.length === 0 ? (
        <View style={s.row}><Text style={s.name}>Sheet 1</Text><Text style={s.state}>Ban rahi hai</Text></View>
      ) : null}
      {sheets.map((sh) => {
        const failed = sh.state === 'failed' || !!sh.failure;
        const p = failed ? describeSheetProblem(sh, 'generating') : null;
        return (
          <View key={sh.idx} style={s.row}>
            <View style={{ flex: 1 }}>
              <Text style={s.name}>{sh.name || `Sheet ${sh.idx + 1}`}</Text>
              <Text style={[s.state, failed && s.stateErr]}>{STATE_LABEL[sh.state ?? 'queued'] ?? 'Line mein hai'}</Text>
              {p ? (
                <>
                  <Text style={s.problem}>{p.reason}</Text>
                  {p.serverMessage ? <Text style={s.problemSmall}>{p.serverMessage}</Text> : null}
                  {p.action !== 'retry_sheet' ? (
                    <Text style={s.problemSmall}>Hatana ho to review ke baad hata sakte ho.</Text>
                  ) : null}
                </>
              ) : null}
            </View>
            {failed && actions.retry ? (
              <EditorButton label="Retry" variant="secondary" onPress={() => onRetrySheet(sh.idx)} disabled={busy || writeLocked} />
            ) : null}
          </View>
        );
      })}

      <EditorButton label="Cancel karo" variant="danger" onPress={onCancel} busy={busy} disabled={writeLocked} style={{ marginTop: spacing.lg }} />
    </ScrollView>
  );
}

const s = StyleSheet.create({
  wrap: { padding: spacing.lg, paddingBottom: 40 },
  head: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, marginBottom: spacing.lg },
  title: { fontSize: 17, fontWeight: '800', color: colors.ink },
  sub: { fontSize: 12, color: colors.muted2, marginTop: 2 },
  net: {
    fontSize: 12, color: colors.amberText, backgroundColor: colors.amberBg, borderColor: colors.amberBorder,
    borderWidth: 1, borderRadius: radius.md, padding: spacing.md, marginBottom: spacing.md,
  },
  stall: {
    fontSize: 12, color: colors.amberText, backgroundColor: colors.amberBg, borderColor: colors.amberBorder,
    borderWidth: 1, borderRadius: radius.md, padding: spacing.md, marginBottom: spacing.md,
  },
  row: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.md, backgroundColor: colors.white,
    borderWidth: 1, borderColor: colors.line, borderRadius: radius.md, padding: spacing.md, marginTop: spacing.sm,
  },
  name: { fontSize: 14, fontWeight: '700', color: colors.ink },
  state: { fontSize: 12, color: colors.muted2, marginTop: 2 },
  stateErr: { color: colors.redText },
  problem: { fontSize: 12, color: colors.redText, marginTop: 4 },
  problemSmall: { fontSize: 11, color: colors.muted2, marginTop: 2 },
});
