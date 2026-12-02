import React, { useEffect, useState } from 'react'
import { Alert, StyleSheet, Text, View } from 'react-native'
import { board } from '../api/board'
import { useStatus } from '../stores/useStatus'
import { useTheme } from '../stores/useTheme'
import { toast } from '../stores/useToast'
import { userMessage } from '../lib/errors'
import { Button, Card } from './ui'
import { spacing, font } from '../theme'

const DEG = Math.PI / 180

type Axis = 'x' | 'y'

const FLIP: Record<Axis, { title: string; check: string }> = {
  x: { title: 'Flip rotation?', check: '“Turn right” moved the ball counter-clockwise' },
  y: { title: 'Flip in and out?', check: '“Edge” moved the ball toward the center' },
}

/**
 * Motor direction (Settings › Homing, round tables): test each motor with a
 * short jog, then flip one that runs backwards. Flipping is $Config/FlipAxis,
 * which toggles ":low" on that motor's direction_pin in config.yaml ON THE
 * BOARD (x = θ, y = ρ), so the app never round-trips the file; the table then
 * restarts to load it and homes. Hidden on firmware without the command.
 *
 * Direction convention: the previews draw θ clockwise (x = r·cosθ, y = r·sinθ
 * with screen y down, the same frame AlignOrientation's "rotate right" nudge
 * uses), so on a correctly wired table +θ turns the ball clockwise seen from
 * above, and ρ = 1 is the edge.
 */
export function MotorDirection({ base }: { base: string }) {
  const colors = useTheme((s) => s.colors)
  const status = useStatus((s) => s.status)
  const [supported, setSupported] = useState(false)
  const [flipping, setFlipping] = useState<Axis | null>(null)

  useEffect(() => {
    let live = true
    setSupported(false)
    board
      .axisPolarity(base)
      .then((p) => live && setSupported(p != null))
      .catch(() => live && setSupported(false))
    return () => {
      live = false
    }
  }, [base])

  if (!supported) return null

  const isAlarm = status?.state === 'Alarm'
  // Jogs need Idle (goto is idle-gated), like AlignOrientation's nudges.
  const canMove = !isAlarm && (status?.state === 'Idle' || status?.state === 'Jog') && !status?.playlist
  // The firmware flips at Idle or Alarm; nothing may be running or queued.
  const canFlip =
    !!status && (status.state === 'Idle' || isAlarm) && !status.playlist && !status.isRunning && !status.isPaused && !status.isHoming

  const run = async (doing: string, fn: () => Promise<void>) => {
    try {
      await fn()
    } catch (e) {
      toast.error(userMessage(e, doing))
    }
  }
  const turn = (deg: number) =>
    run('rotate the arm', () => board.rotateTo(base, (useStatus.getState().status?.theta ?? 0) + deg * DEG))

  const flip = (axis: Axis) => {
    Alert.alert(FLIP[axis].title, `Only do this if ${FLIP[axis].check}. The table saves the change, restarts and homes.`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Flip and restart',
        style: 'destructive',
        onPress: async () => {
          setFlipping(axis)
          try {
            await board.flipAxis(base, axis)
            // The reply can lose the race with the reboot; the flip is saved either way.
            await board.reboot(base).catch(() => {})
            toast.success('Saved — the table is restarting and will home')
          } catch (e) {
            toast.error(userMessage(e, 'flip the motor direction'))
          } finally {
            setFlipping(null)
          }
        },
      },
    ])
  }

  return (
    <Card>
      <Text style={[styles.label, { color: colors.foreground, marginTop: 0 }]}>Motor direction</Text>
      <Text style={[styles.hint, { color: colors.mutedForeground }]}>
        If the ball turns or moves the wrong way, that motor runs backwards. Test each one, and flip it only if it’s wrong.
      </Text>

      <Text style={[styles.label, { color: colors.foreground }]}>Rotation</Text>
      <Text style={[styles.hint, { color: colors.mutedForeground }]}>“Turn right” should move the ball clockwise, seen from above.</Text>
      <View style={styles.row}>
        <Button title="Turn left" icon="rotate-left" variant="secondary" disabled={!canMove} onPress={() => turn(-45)} style={styles.half} />
        <Button title="Turn right" icon="rotate-right" variant="secondary" disabled={!canMove} onPress={() => turn(45)} style={styles.half} />
      </View>
      <Button title="Flip rotation" icon="flip" variant="ghost" disabled={!canFlip} loading={flipping === 'x'} onPress={() => flip('x')} style={styles.flip} />

      <Text style={[styles.label, { color: colors.foreground }]}>In and out</Text>
      <Text style={[styles.hint, { color: colors.mutedForeground }]}>“Edge” should move the ball outward.</Text>
      <View style={styles.row}>
        <Button title="Center" icon="filter-center-focus" variant="secondary" disabled={!canMove} onPress={() => run('move the ball', () => board.moveToCenter(base))} style={styles.half} />
        <Button title="Edge" icon="trip-origin" variant="secondary" disabled={!canMove} onPress={() => run('move the ball', () => board.moveToPerimeter(base))} style={styles.half} />
      </View>
      <Button title="Flip in and out" icon="swap-vert" variant="ghost" disabled={!canFlip} loading={flipping === 'y'} onPress={() => flip('y')} style={styles.flip} />

      {isAlarm ? (
        <Text style={[styles.hint, { color: colors.mutedForeground, marginTop: spacing.sm }]}>Home the table first to test it.</Text>
      ) : !canMove ? (
        <Text style={[styles.hint, { color: colors.mutedForeground, marginTop: spacing.sm }]}>Testing moves the ball, so it needs the table stopped — not just paused.</Text>
      ) : null}
    </Card>
  )
}

const styles = StyleSheet.create({
  label: { fontSize: font.size.sm, fontWeight: font.weight.medium, marginBottom: spacing.xs, marginTop: spacing.md },
  hint: { fontSize: font.size.sm, marginBottom: spacing.sm },
  row: { flexDirection: 'row', gap: spacing.sm },
  half: { flex: 1 },
  flip: { marginTop: spacing.sm },
})
