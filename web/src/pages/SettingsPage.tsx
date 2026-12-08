import { useState } from "react";

import { PasswordDialog } from "../components/PasswordDialog";
import { PageHeader, SectionHeading } from "../components/ui/PageHeader";
import { applyThemePreference, type ThemePreference } from "../lib/theme";
import { useThemePreference } from "../lib/useTheme";
import { useDocumentTitle } from "../lib/useDocumentTitle";

const THEME_OPTIONS: Array<{
  value: ThemePreference;
  label: string;
  icon: string;
  hint: string;
}> = [
  {
    value: "system",
    label: "Sistema",
    icon: "brightness_auto",
    hint: "Segue a preferência do dispositivo.",
  },
  {
    value: "light",
    label: "Claro",
    icon: "light_mode",
    hint: "Fundo claro em todas as telas.",
  },
  {
    value: "dark",
    label: "Escuro",
    icon: "dark_mode",
    hint: "Fundo escuro em todas as telas.",
  },
];

export function SettingsPage() {
  useDocumentTitle("Configurações");
  const preference = useThemePreference();
  const [passwordOpen, setPasswordOpen] = useState(false);

  return (
    <>
      <PageHeader
        eyebrow="Preferências"
        title="Configurações"
        description="Ajustes deste navegador. Nada aqui altera a operação da organização."
      />

      <section className="card">
        <SectionHeading
          title="Aparência"
          description="Escolha como o painel deve aparecer. A preferência fica salva neste navegador."
        />
        <fieldset className="theme-fieldset" aria-describedby="theme-hint">
          <legend className="field__label">Tema</legend>
          <div className="theme-options">
            {THEME_OPTIONS.map((option) => (
              <label
                key={option.value}
                className={
                  preference === option.value ? "theme-option is-selected" : "theme-option"
                }
              >
                <input
                  type="radio"
                  name="theme-preference"
                  value={option.value}
                  checked={preference === option.value}
                  onChange={() => applyThemePreference(option.value)}
                  className="theme-option__input"
                />
                <span className="material-symbols-outlined" aria-hidden="true">
                  {option.icon}
                </span>
                <span className="theme-option__label">{option.label}</span>
                <span className="theme-option__hint">{option.hint}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <p className="hint" id="theme-hint">
          Em Sistema, o painel acompanha o tema claro ou escuro do seu dispositivo e volta a mudar
          quando ele mudar.
        </p>
      </section>

      <p className="settings-account">
        Precisa trocar a senha?{" "}
        <button
          type="button"
          className="button button--link button--inline"
          onClick={() => setPasswordOpen(true)}
        >
          Alterar senha
        </button>
      </p>

      <PasswordDialog open={passwordOpen} onClose={() => setPasswordOpen(false)} />
    </>
  );
}
