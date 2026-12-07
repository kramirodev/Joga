import { useState } from "react";
import { NavLink, useLocation, useNavigate } from "react-router-dom";

import { useAuth } from "../lib/auth-context";
import {
  MODERATION_NOTIFICATIONS_ENABLED,
  MODERATION_READ_CAPABILITY,
  PLATFORM_ADMIN_CAPABILITY,
} from "../lib/features";
import { NotificationCenter } from "./NotificationCenter";
import { PasswordDialog } from "./PasswordDialog";

function Icon({ name }: { name: string }) {
  return (
    <span className="material-symbols-outlined app-nav__icon" aria-hidden="true">
      {name}
    </span>
  );
}

function organizationIdFrom(pathname: string): string | null {
  const match = /^\/organizations\/([^/]+)/.exec(pathname);
  return match ? match[1] : null;
}

function areaCopy(pathname: string): {
  tag: string;
  pill: string;
  role: string;
  initials: string;
  trail: string[];
} {
  if (pathname.startsWith("/admin")) {
    const trail = ["Administração"];
    if (pathname.startsWith("/admin/users")) trail.push("Usuários");
    else if (pathname.startsWith("/admin/sports")) trail.push("Esportes");
    else if (pathname.startsWith("/admin/observability")) trail.push("Monitoramento");
    else if (pathname.startsWith("/admin/finance")) trail.push("Financeiro da plataforma");
    else if (pathname.startsWith("/admin/venues/")) {
      trail.push("Quadras", "Detalhe da quadra");
    } else if (pathname.startsWith("/admin/venues")) trail.push("Quadras");

    return {
      tag: "Administração",
      pill: "Administração",
      role: "Administração da plataforma",
      initials: "AD",
      trail,
    };
  }

  if (pathname.startsWith("/moderation")) {
    return {
      tag: "Moderação",
      pill: "Moderação",
      role: "Moderação da comunidade",
      initials: "MO",
      trail: ["Moderação"],
    };
  }

  if (pathname.startsWith("/organizations/")) {
    const establishment = /^\/organizations\/[^/]+\/venues\/[^/]+/.test(pathname);
    return {
      tag: "Painel",
      pill: "Gestão",
      role: "Gestão de organizações",
      initials: "GE",
      trail: establishment
        ? ["Organizações", "Painel da organização", "Estabelecimento"]
        : ["Organizações", "Painel da organização"],
    };
  }

  return {
    tag: "Painel",
    pill: "Gestão",
    role: "Gestão de organizações",
    initials: "GE",
    trail: ["Organizações"],
  };
}

export function AppHeader() {
  const { signOut, capabilities } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const moderationArea = location.pathname.startsWith("/moderation");
  const adminArea = location.pathname.startsWith("/admin");
  const canModerate = capabilities.includes(MODERATION_READ_CAPABILITY);
  const canAdmin = capabilities.includes(PLATFORM_ADMIN_CAPABILITY);
  // Administradores da plataforma também precisam descobrir a área de moderação.
  // A autorização real continua no servidor (GET /moderation/me).
  const showModerationLink = canModerate || canAdmin;
  const [passwordOpen, setPasswordOpen] = useState(false);

  async function handleSignOut() {
    await signOut();
    navigate("/login", { replace: true });
  }

  const brandTarget = adminArea && canAdmin ? "/admin/users" : moderationArea ? "/moderation" : "/";
  const area = areaCopy(location.pathname);
  const showGovernance = showModerationLink || canAdmin;
  const organizationId = organizationIdFrom(location.pathname);
  const organizationTab = new URLSearchParams(location.search).get("tab");

  return (
    <>
      <aside className="app-sidebar">
        <div className="app-sidebar__top">
          <NavLink to={brandTarget} className="sidebar-brand">
            <span className="sidebar-brand__word">JOGA</span>
            <span className="sidebar-brand__dot" aria-hidden="true" />
            <span className="sidebar-brand__tag">{area.tag}</span>
            <span className="sr-only"> — início</span>
          </NavLink>

          <nav className="app-nav" aria-label="Navegação principal">
            <div className="app-nav__group">
              <span className="app-nav__group-label">Operação</span>
              <NavLink
                to="/"
                className={({ isActive }) =>
                  isActive ? "app-nav__link is-active" : "app-nav__link"
                }
              >
                <Icon name="corporate_fare" />
                <span>Organizações</span>
              </NavLink>
              {organizationId ? (
                <>
                  <NavLink
                    to={`/organizations/${organizationId}`}
                    className={
                      organizationTab === null ||
                      !["bookings", "financial"].includes(organizationTab)
                        ? "app-nav__link is-active"
                        : "app-nav__link"
                    }
                  >
                    <Icon name="space_dashboard" />
                    <span>Painel</span>
                  </NavLink>
                  <NavLink
                    to={`/organizations/${organizationId}?tab=bookings`}
                    className={
                      organizationTab === "bookings" ? "app-nav__link is-active" : "app-nav__link"
                    }
                  >
                    <Icon name="event_available" />
                    <span>Reservas</span>
                  </NavLink>
                  <NavLink
                    to={`/organizations/${organizationId}?tab=financial`}
                    className={
                      organizationTab === "financial" ? "app-nav__link is-active" : "app-nav__link"
                    }
                  >
                    <Icon name="account_balance_wallet" />
                    <span>Financeiro</span>
                  </NavLink>
                </>
              ) : null}
            </div>

            {showGovernance ? (
              <div className="app-nav__group">
                <span className="app-nav__group-label">Governança &amp; Admin</span>
                {showModerationLink ? (
                  <NavLink
                    to="/moderation"
                    className={({ isActive }) =>
                      isActive ? "app-nav__link is-active" : "app-nav__link"
                    }
                  >
                    <Icon name="gavel" />
                    <span>Moderação</span>
                  </NavLink>
                ) : null}
                {canAdmin ? (
                  <>
                    <NavLink
                      to="/admin/users"
                      className={({ isActive }) =>
                        isActive ? "app-nav__link is-active" : "app-nav__link"
                      }
                    >
                      <Icon name="group" />
                      <span>Usuários</span>
                    </NavLink>
                    <NavLink
                      to="/admin/sports"
                      className={({ isActive }) =>
                        isActive ? "app-nav__link is-active" : "app-nav__link"
                      }
                    >
                      <Icon name="emoji_events" />
                      <span>Esportes</span>
                    </NavLink>
                    <NavLink
                      to="/admin/venues"
                      className={({ isActive }) =>
                        isActive ? "app-nav__link is-active" : "app-nav__link"
                      }
                    >
                      <Icon name="stadium" />
                      <span>Quadras</span>
                    </NavLink>
                    <NavLink
                      to="/admin/finance"
                      className={({ isActive }) =>
                        isActive ? "app-nav__link is-active" : "app-nav__link"
                      }
                    >
                      <Icon name="account_balance" />
                      <span>Financeiro</span>
                    </NavLink>
                    <NavLink
                      to="/admin/observability"
                      className={({ isActive }) =>
                        isActive ? "app-nav__link is-active" : "app-nav__link"
                      }
                    >
                      <Icon name="monitoring" />
                      <span>Monitoramento</span>
                    </NavLink>
                  </>
                ) : null}
              </div>
            ) : null}
          </nav>
        </div>

        <div className="app-sidebar__user">
          <span className="app-sidebar__avatar" aria-hidden="true">
            {area.initials}
          </span>
          <div className="app-sidebar__identity">
            <p className="app-sidebar__name">Conta autenticada</p>
            <p className="app-sidebar__role">{area.role}</p>
          </div>
        </div>
      </aside>

      <header className="app-header">
        <div className="app-header__inner">
          <nav className="breadcrumb" aria-label="Trilha de navegação">
            {area.trail.map((item, index) => (
              <span key={`${item}-${index}`} className="breadcrumb__item">
                {index > 0 ? (
                  <span className="breadcrumb__separator" aria-hidden="true">
                    /
                  </span>
                ) : null}
                <span
                  className={index === area.trail.length - 1 ? "is-current" : undefined}
                  aria-current={index === area.trail.length - 1 ? "page" : undefined}
                >
                  {item}
                </span>
              </span>
            ))}
          </nav>

          <div className="app-header__actions">
            <span className="app-header__pill">{area.pill}</span>
            {canModerate && MODERATION_NOTIFICATIONS_ENABLED ? <NotificationCenter /> : null}
            <button
              type="button"
              className="button button--ghost button--compact"
              aria-label="Alterar senha"
              onClick={() => setPasswordOpen(true)}
            >
              <span className="material-symbols-outlined" aria-hidden="true">
                shield_lock
              </span>
              <span>Senha</span>
            </button>
            <button
              type="button"
              className="button button--ghost button--compact"
              onClick={handleSignOut}
            >
              <span className="material-symbols-outlined" aria-hidden="true">
                logout
              </span>
              <span>Sair</span>
            </button>
          </div>
        </div>
        <PasswordDialog open={passwordOpen} onClose={() => setPasswordOpen(false)} />
      </header>
    </>
  );
}
