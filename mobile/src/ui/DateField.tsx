import { useState } from 'react';
import { Pressable, View } from 'react-native';

import { useTheme } from '../state/context';
import { BottomSheetFrame, useSheetClose } from './BottomSheetFrame';
import {
  dateKeyToLocalDate,
  fieldDate,
  localDateToKey,
  longDate,
  monthYearLabel,
} from './datetime';
import { Icon } from './icons';
import { Btn, Field, Row, Txt } from './kit';
import { Text } from './text';

const WEEK_HEADERS = ['D', 'S', 'T', 'Q', 'Q', 'S', 'S'];

function startOfDay(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

/**
 * Campo de data do lobby: mostra a data escolhida e abre um calendário em
 * bottom sheet (mesmo frame do app). O valor continua sendo `AAAA-MM-DD`, o
 * formato do contrato; nunca é digitado pelo jogador.
 */
export function DateField({
  value,
  onChange,
  label = 'Data',
}: {
  value: string;
  onChange: (value: string) => void;
  label?: string;
}) {
  const { palette, largeTargets, fontScale } = useTheme();
  const [open, setOpen] = useState(false);
  const display = fieldDate(value);

  return (
    <Field label={label}>
      <Pressable
        onPress={() => setOpen(true)}
        accessibilityRole="button"
        accessibilityLabel={`${label}: ${display}. Abrir calendário.`}
        style={({ pressed }) => ({
          width: '100%',
          minHeight: largeTargets ? 58 : 52,
          borderWidth: 1.5,
          borderColor: palette.lineStrong,
          borderRadius: 12,
          backgroundColor: palette.surface,
          paddingHorizontal: 14,
          paddingVertical: largeTargets ? 16 : 13,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          opacity: pressed ? 0.85 : 1,
        })}
      >
        <Text
          numberOfLines={1}
          maxFontSizeMultiplier={1.3}
          style={{
            flexShrink: 1,
            fontSize: Math.round(14 * fontScale * 10) / 10,
            color: palette.ink,
          }}
        >
          {display}
        </Text>
        <Icon name="cal" size={18} color={palette.muted} />
      </Pressable>
      <BottomSheetFrame
        visible={open}
        onClose={() => setOpen(false)}
        title="Escolher data"
        subtitle="O lobby começa nesse dia."
        accessibilityLabel={`Escolher data. Data atual: ${display}.`}
        footer={<CalendarFooter />}
      >
        {open ? <CalendarBody value={value} onPick={onChange} /> : null}
      </BottomSheetFrame>
    </Field>
  );
}

function CalendarFooter() {
  const close = useSheetClose();
  return (
    <Btn tone="ghost" onPress={() => close()}>
      Cancelar
    </Btn>
  );
}

function CalendarBody({ value, onPick }: { value: string; onPick: (value: string) => void }) {
  const { palette } = useTheme();
  const close = useSheetClose();
  const selected = dateKeyToLocalDate(value) ?? new Date();
  const [month, setMonth] = useState(
    () => new Date(selected.getFullYear(), selected.getMonth(), 1),
  );

  const today = startOfDay(new Date());
  const minDate = today;
  const firstWeekday = month.getDay();
  const daysInMonth = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const cells: (Date | null)[] = [
    ...Array.from({ length: firstWeekday }, () => null),
    ...Array.from(
      { length: daysInMonth },
      (_, index) => new Date(month.getFullYear(), month.getMonth(), index + 1, 12),
    ),
  ];

  const shiftMonth = (delta: number) => {
    setMonth((current) => new Date(current.getFullYear(), current.getMonth() + delta, 1));
  };

  return (
    <View style={{ gap: 12, paddingBottom: 8 }}>
      <Row between gap={8}>
        <Pressable
          onPress={() => shiftMonth(-1)}
          accessibilityRole="button"
          accessibilityLabel="Mês anterior"
          hitSlop={8}
          style={({ pressed }) => ({
            width: 42,
            height: 42,
            borderRadius: 12,
            borderWidth: 1,
            borderColor: palette.line,
            alignItems: 'center',
            justifyContent: 'center',
            opacity: pressed ? 0.7 : 1,
          })}
        >
          <Icon name="back" size={18} color={palette.ink} />
        </Pressable>
        <Txt variant="label" style={{ flexShrink: 1, textAlign: 'center' }}>
          {monthYearLabel(month)}
        </Txt>
        <Pressable
          onPress={() => shiftMonth(1)}
          accessibilityRole="button"
          accessibilityLabel="Próximo mês"
          hitSlop={8}
          style={({ pressed }) => ({
            width: 42,
            height: 42,
            borderRadius: 12,
            borderWidth: 1,
            borderColor: palette.line,
            alignItems: 'center',
            justifyContent: 'center',
            opacity: pressed ? 0.7 : 1,
          })}
        >
          <Icon name="next" size={18} color={palette.ink} />
        </Pressable>
      </Row>

      <View
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={{ flexDirection: 'row', flexWrap: 'wrap' }}
      >
        {WEEK_HEADERS.map((day, index) => (
          <View
            key={`${day}-${index}`}
            style={{ width: `${100 / 7}%`, paddingVertical: 4, alignItems: 'center' }}
          >
            <Text
              maxFontSizeMultiplier={1.2}
              style={{ fontSize: 11, lineHeight: 15, fontWeight: '800', color: palette.muted }}
            >
              {day}
            </Text>
          </View>
        ))}
      </View>
      <View accessibilityRole="none" style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
        {cells.map((date, index) => {
          if (!date) {
            return <View key={`empty-${index}`} style={{ width: `${100 / 7}%`, height: 44 }} />;
          }
          const key = localDateToKey(date);
          const isSelected = key === value;
          const isToday = startOfDay(date) === today;
          const disabled = startOfDay(date) < minDate;
          return (
            <View key={key} style={{ width: `${100 / 7}%`, padding: 2 }}>
              <Pressable
                onPress={() => close(() => onPick(key))}
                disabled={disabled}
                accessibilityRole="button"
                accessibilityLabel={longDate(date)}
                accessibilityState={{ selected: isSelected, disabled }}
                style={({ pressed }) => ({
                  height: 40,
                  borderRadius: 12,
                  alignItems: 'center',
                  justifyContent: 'center',
                  backgroundColor: isSelected ? palette.ink : 'transparent',
                  borderWidth: isToday && !isSelected ? 1 : 0,
                  borderColor: palette.lineStrong,
                  opacity: disabled ? 0.32 : pressed ? 0.8 : 1,
                })}
              >
                <Text
                  maxFontSizeMultiplier={1.3}
                  style={{
                    fontSize: 14,
                    lineHeight: 18,
                    fontWeight: isSelected ? '800' : '600',
                    fontVariant: ['tabular-nums'],
                    color: isSelected ? palette.onInk : palette.ink,
                  }}
                >
                  {date.getDate()}
                </Text>
              </Pressable>
            </View>
          );
        })}
      </View>
    </View>
  );
}
