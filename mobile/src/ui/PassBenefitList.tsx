import { useState } from 'react';
import { Pressable, View } from 'react-native';

import { useNav, useTheme } from '../state/context';
import { BottomSheetFrame, useSheetClose } from './BottomSheetFrame';
import { Badge, Btn, BtnRow, TextBtn, Txt } from './kit';
import { Icon } from './icons';
import { entitlementDetail, type SeasonPassBenefitDetail } from './seasonPass';
import { Text } from './text';

/** Ícones fixos da lista, sem relação com o código do benefício. */
const BENEFIT_ICONS = ['trophy', 'globe', 'lock', 'shield'] as const;

function BenefitSheetFooter({
  detail,
  onAction,
}: {
  detail: SeasonPassBenefitDetail;
  onAction: (route: string) => void;
}) {
  const close = useSheetClose();
  const action = detail.action;
  if (!action) {
    return <TextBtn onPress={() => close()}>Fechar</TextBtn>;
  }
  return (
    <BtnRow>
      <Btn tone="ghost" onPress={() => close()}>
        Fechar
      </Btn>
      <Btn tone="primary" onPress={() => close(() => onAction(action.route))}>
        {action.label}
      </Btn>
    </BtnRow>
  );
}

function BenefitSheet({ code, onClose }: { code: string | null; onClose: () => void }) {
  const nav = useNav();
  const detail = code ? entitlementDetail(code) : null;
  return (
    <BottomSheetFrame
      visible={detail !== null}
      onClose={onClose}
      title={detail?.title}
      subtitle="Benefício do Passe de Elite"
      accessibilityLabel={detail ? `Benefício ${detail.title}` : 'Benefício do Passe de Elite'}
      footer={
        detail ? (
          <BenefitSheetFooter detail={detail} onAction={(route) => nav.go(route)} />
        ) : (
          <TextBtn onPress={onClose}>Fechar</TextBtn>
        )
      }
    >
      {detail ? (
        <View style={{ gap: 16, paddingBottom: 4 }}>
          <Badge tone="lime">PASSE DE ELITE</Badge>
          <View style={{ gap: 4 }}>
            <Txt variant="h3">O que libera</Txt>
            <Txt variant="tiny">{detail.summary}</Txt>
          </View>
          {detail.example ? (
            <View style={{ gap: 4 }}>
              <Txt variant="h3">Exemplo</Txt>
              <Txt variant="tiny">{detail.example}</Txt>
            </View>
          ) : null}
        </View>
      ) : null}
    </BottomSheetFrame>
  );
}

/**
 * Lista de benefícios do Passe. Cada linha abre o detalhe do que libera e,
 * quando existe, o atalho para a função. O sheet fecha no mesmo ponto da tela.
 */
export function PassBenefitList({ codes }: { codes: string[] }) {
  const { palette } = useTheme();
  const [selected, setSelected] = useState<string | null>(null);

  return (
    <>
      <View>
        {codes.map((code, index) => {
          const detail = entitlementDetail(code);
          const last = index === codes.length - 1;
          return (
            <Pressable
              key={`${code}-${index}`}
              onPress={() => setSelected(code)}
              accessibilityRole="button"
              accessibilityLabel={detail.title}
              accessibilityHint="Abre um detalhe com o que este benefício libera."
              style={({ pressed }) => ({
                flexDirection: 'row',
                alignItems: 'center',
                gap: 10,
                minHeight: 52,
                paddingVertical: 10,
                borderBottomWidth: last ? 0 : 1,
                borderBottomColor: palette.line,
                backgroundColor: pressed ? palette.surface3 : 'transparent',
              })}
            >
              <Icon
                name={BENEFIT_ICONS[index % BENEFIT_ICONS.length]}
                size={16}
                color={palette.ink}
              />
              <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                <Text
                  style={{ fontSize: 14, lineHeight: 19, fontWeight: '800', color: palette.ink }}
                >
                  {detail.title}
                </Text>
                <Text
                  numberOfLines={2}
                  style={{ fontSize: 12.5, lineHeight: 17, color: palette.muted }}
                >
                  {detail.summary}
                </Text>
              </View>
              <Icon name="next" size={14} color={palette.muted} />
            </Pressable>
          );
        })}
      </View>
      <BenefitSheet code={selected} onClose={() => setSelected(null)} />
    </>
  );
}
