import { Pressable, View } from 'react-native';

import { useNav, useTheme } from '../state/context';
import { selectedCardThemeId } from '../state/profileEdit';
import { Icon } from './icons';
import { Text } from './text';
import { ThemeArt } from './themeArtView';
import { SOLID_CARD_THEME_ID, themes, type CardThemeId, type ThemeArtKey } from './themes';

/**
 * Seletor único do card do perfil (arte do servidor ou fundo sólido).
 *
 * Reutilizado em Personalização e na tela de edição do perfil. A escolha é
 * enviada na hora; se a sincronização falhar, o card continua salvo no
 * aparelho e a tentativa é repetida na próxima abertura.
 */
export function CardThemePicker() {
  const nav = useNav();
  const { palette, cardThemeId, setCardTheme } = useTheme();
  const cardThemes = themes.filter((theme) => theme.id !== 'claro' && theme.id !== 'escuro');
  const cardOptions: {
    id: CardThemeId;
    name: string;
    art: ThemeArtKey | null;
    samples: string[];
    active: string;
    activeInk: string;
  }[] = [
    ...cardThemes.map((theme) => ({
      id: theme.id,
      name: theme.name,
      art: theme.art,
      samples: [theme.palette.bg, theme.palette.brand, theme.palette.ink],
      active: theme.palette.brand,
      activeInk: theme.palette.brandInk,
    })),
    {
      // Fundo sólido: usa a superfície do card e a marca do tema atual do app.
      id: SOLID_CARD_THEME_ID,
      name: 'Sem arte',
      art: null,
      samples: [palette.surface2, palette.ink, palette.line],
      active: palette.brand,
      activeInk: palette.brandInk,
    },
  ];
  const selectedId = selectedCardThemeId(cardThemeId, cardOptions, SOLID_CARD_THEME_ID);

  return (
    <View style={{ gap: 8 }}>
      {cardOptions.map((option) => {
        const selected = option.id === selectedId;
        return (
          <Pressable
            key={option.id}
            accessibilityRole="radio"
            accessibilityState={{ selected }}
            accessibilityLabel={
              option.art ? `Tema ${option.name}` : `Card ${option.name.toLowerCase()}`
            }
            onPress={() => {
              void setCardTheme(option.id).then((synced) => {
                if (!synced) {
                  nav.toast(
                    'Card salvo neste aparelho. Vamos tentar enviar de novo quando você abrir o app.',
                  );
                }
              });
            }}
            style={({ pressed }) => ({
              flexDirection: 'row',
              alignItems: 'center',
              gap: 12,
              padding: 8,
              borderRadius: 12,
              borderWidth: 1.5,
              borderColor: selected ? palette.brand : palette.line,
              backgroundColor: selected ? palette.surface2 : palette.surface,
              opacity: pressed ? 0.9 : 1,
            })}
          >
            <View
              style={{
                width: 64,
                height: 46,
                borderRadius: 9,
                overflow: 'hidden',
                backgroundColor: palette.surface2,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              {option.art ? (
                <ThemeArt art={option.art} />
              ) : (
                <Text style={{ fontSize: 9, fontWeight: '900', color: palette.ink }}>JOGA.</Text>
              )}
            </View>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text
                numberOfLines={1}
                style={{ fontSize: 14, fontWeight: '800', color: palette.ink }}
              >
                {option.name}
              </Text>
              <Text style={{ fontSize: 12, color: palette.muted, marginTop: 1 }}>
                {option.art ? 'Arte do card' : 'Fundo sólido'}
              </Text>
              <View style={{ flexDirection: 'row', gap: 4, marginTop: 6 }}>
                {option.samples.map((color, index) => (
                  <View
                    key={`${option.id}-sample-${index}`}
                    style={{
                      width: 18,
                      height: 6,
                      borderRadius: 3,
                      backgroundColor: color,
                      borderWidth: 1,
                      borderColor: palette.line,
                    }}
                  />
                ))}
              </View>
            </View>
            <View
              style={{
                width: 24,
                height: 24,
                borderRadius: 12,
                borderWidth: 1.5,
                borderColor: selected ? option.active : palette.line,
                backgroundColor: selected ? option.active : 'transparent',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              {selected ? <Icon name="check" size={14} color={option.activeInk} /> : null}
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}
