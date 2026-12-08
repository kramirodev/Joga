import { useId, useState, type FormEvent } from "react";

import { ErrorNotice } from "../../components/Feedback";
import { CheckboxField, TextField } from "../../components/ui/Field";
import { Modal } from "../../components/ui/Modal";
import { adminErrorMessage } from "../../lib/admin";
import { ApiError } from "../../lib/api";
import { requestIdOf } from "../../lib/format";
import {
  passwordConfirmationError,
  passwordError,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
} from "../../lib/validation";
import type { AdminUserSummary } from "../../types";

const FIRST_FIELD_ID = "admin-password-new";
const CONFIRM_FIELD_ID = "admin-password-confirm";

/**
 * Erros do endpoint de senha. `weak_password` vem do servidor com a mesma
 * política do app; 404/401/403 recebem texto próprio em vez do genérico.
 */
function requestErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 404) {
      return error.code === "user_not_found"
        ? "Usuário não encontrado. Ele pode ter sido removido."
        : "Não foi possível concluir a definição de senha. Tente novamente.";
    }
    if (error.status === 401) return "Sua sessão expirou. Entre novamente para continuar.";
    if (error.status === 403) return "Sua conta não tem permissão para definir esta senha.";
    if (
      error.code === "weak_password" ||
      error.code === "invalid_password" ||
      error.code === "password_too_short" ||
      error.code === "password_too_long" ||
      error.code === "password_equals_email"
    ) {
      return "A senha não atende à política: use de 10 a 128 caracteres, evite senhas comuns e não repita o e-mail.";
    }
  }
  return adminErrorMessage(error);
}

export function AdminUserPasswordDialog({
  open,
  user,
  busy,
  error,
  onClose,
  onSubmit,
}: {
  open: boolean;
  user: AdminUserSummary | null;
  busy: boolean;
  error: unknown;
  onClose: () => void;
  onSubmit: (password: string) => void;
}) {
  const formId = useId();
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [visible, setVisible] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  function close() {
    if (busy) return;
    onClose();
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const errors: Record<string, string> = {};
    const passwordValidation = passwordError(password, user?.email ?? undefined);
    if (passwordValidation) errors.password = passwordValidation;
    const confirmationValidation = passwordConfirmationError(password, confirmation);
    if (confirmationValidation) errors.confirmation = confirmationValidation;
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) {
      const firstId = errors.password ? FIRST_FIELD_ID : CONFIRM_FIELD_ID;
      document.getElementById(firstId)?.focus();
      return;
    }
    onSubmit(password);
  }

  return (
    <Modal
      open={open}
      title="Definir nova senha"
      description="A administração define a senha diretamente; a pessoa troca depois no app."
      onClose={close}
      closeOnOverlay={!busy}
      size="sm"
      footer={
        <>
          <button type="button" className="button button--ghost" onClick={close} disabled={busy}>
            Cancelar
          </button>
          <button
            type="submit"
            form={formId}
            className="button button--primary"
            disabled={busy}
            aria-busy={busy || undefined}
          >
            {busy ? "Salvando..." : "Definir senha"}
          </button>
        </>
      }
    >
      <form id={formId} className="form" onSubmit={submit} noValidate>
        {user ? (
          <div className="dialog-summary">
            <strong>{user.display_name?.trim() || user.email || "Sem nome"}</strong>
            <span>{user.email ?? "Sem e-mail"}</span>
          </div>
        ) : null}

        <p className="admin-password__warning" role="note">
          Ao salvar, todas as sessões deste usuário serão encerradas. A nova senha não será exibida
          novamente: avise a pessoa para trocá-la no app.
        </p>

        {error ? (
          <ErrorNotice message={requestErrorMessage(error)} requestId={requestIdOf(error)} />
        ) : null}

        <TextField
          id={FIRST_FIELD_ID}
          label="Nova senha"
          type={visible ? "text" : "password"}
          autoComplete="new-password"
          minLength={PASSWORD_MIN_LENGTH}
          maxLength={PASSWORD_MAX_LENGTH}
          value={password}
          onChange={(event) => {
            setPassword(event.target.value);
            if (fieldErrors.password) {
              setFieldErrors((current) => ({ ...current, password: "" }));
            }
          }}
          error={fieldErrors.password}
          hint="De 10 a 128 caracteres. Evite senhas comuns e não use o e-mail."
          disabled={busy}
          data-autofocus
          required
        />

        <TextField
          id={CONFIRM_FIELD_ID}
          label="Confirmar nova senha"
          type={visible ? "text" : "password"}
          autoComplete="new-password"
          maxLength={PASSWORD_MAX_LENGTH}
          value={confirmation}
          onChange={(event) => {
            setConfirmation(event.target.value);
            if (fieldErrors.confirmation) {
              setFieldErrors((current) => ({ ...current, confirmation: "" }));
            }
          }}
          error={fieldErrors.confirmation}
          disabled={busy}
          required
        />

        <CheckboxField
          id="admin-password-visible"
          label="Mostrar senhas"
          hint="O campo volta a ficar oculto ao fechar o diálogo."
          checked={visible}
          onChange={setVisible}
          disabled={busy}
        />
      </form>
    </Modal>
  );
}
