import { useEffect, useRef, useState, type FocusEvent, type KeyboardEvent } from "react";
import { Link, NavLink, useLocation, useNavigate } from "react-router-dom";

import { useAuth } from "../lib/auth-context";
import { MODERATION_READ_CAPABILITY, PLATFORM_ADMIN_CAPABILITY } from "../lib/features";
import { NotificationCenter } from "./NotificationCenter";
import { PasswordDialog } from "./PasswordDialog";
import { useToast } from "./ui/toast-context";
import { toggleThemePreference } from "../lib/theme";
import { useEffectiveTheme } from "../lib/useTheme";
import { usePendingBookingRequests } from "../lib/usePendingBookingRequests";

const REQUEST_TOAST_COOLDOWN_MS = 60_000;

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
    else if (pathname.startsWith("/admin/insights")) trail.push("Inteligência");
    else if (pathname.startsWith("/admin/events")) trail.push("Eventos");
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
    return {
      tag: "Painel",
      pill: "Gestão",
      role: "Gestão de organizações",
      initials: "GE",
      // O cabeçalho da própria página carrega a trilha específica da organização.
      trail: [],
    };
  }

  return {
    tag: "Painel",
    pill: "Gestão",
    role: "Gestão de organizações",
    initials: "GE",
    trail: pathname === "/" ? ["Organizações"] : [],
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
  const effectiveTheme = useEffectiveTheme();
  const nextThemeLabel =
    effectiveTheme === "dark" ? "Mudar para tema claro" : "Mudar para tema escuro";

  async function handleSignOut() {
    await signOut();
    navigate("/login", { replace: true });
  }

  const brandTarget = adminArea && canAdmin ? "/admin/users" : moderationArea ? "/moderation" : "/";
  const area = areaCopy(location.pathname);
  const showGovernance = showModerationLink || canAdmin;
  const organizationId = organizationIdFrom(location.pathname);
  const organizationTab = new URLSearchParams(location.search).get("tab");

  function organizationHref(tab: string) {
    const params = new URLSearchParams(location.search);
    params.set("tab", tab);
    return `/organizations/${organizationId}?${params.toString()}`;
  }
  const pendingRequests = usePendingBookingRequests(organizationId);
  const pendingCount = pendingRequests.isError ? 0 : (pendingRequests.data?.total ?? 0);
  const pendingLabel =
    pendingCount === 1
      ? "1 solicitação aguardando resposta"
      : `${pendingCount} solicitações aguardando resposta`;
  const toast = useToast();
  const previousPending = useRef<number | null>(null);
  const lastRequestToastAt = useRef(0);
  const navRef = useRef<HTMLElement | null>(null);

  // A navegação é uma lista de links: Tab/Enter já funcionam. As setas, Home e
  // End só movem o foco entre os itens, sem transformar a barra em menu nem
  // esconder links do Tab.
  function handleNavKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const links = Array.from(event.currentTarget.querySelectorAll<HTMLElement>(".app-nav__link"));
    if (links.length === 0) return;
    const current = links.indexOf(document.activeElement as HTMLElement);
    const last = links.length - 1;
    let next: number | null = null;
    if (event.key === "ArrowRight" || event.key === "ArrowDown") {
      next = current < 0 ? 0 : (current + 1) % links.length;
    } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
      next = current <= 0 ? last : current - 1;
    } else if (event.key === "Home") {
      next = 0;
    } else if (event.key === "End") {
      next = last;
    }
    if (next === null) return;
    event.preventDefault();
    links[next]?.focus();
  }

  const panelActive =
    organizationTab === null || !["bookings", "financial"].includes(organizationTab);
  const bookingsActive = organizationTab === "bookings";
  const financialActive = organizationTab === "financial";

  function revealNavLink(link: HTMLElement | null) {
    const nav = navRef.current;
    if (!nav || !link) return;
    if (nav.scrollWidth <= nav.clientWidth) return;
    const navRect = nav.getBoundingClientRect();
    const linkRect = link.getBoundingClientRect();
    if (linkRect.left >= navRect.left && linkRect.right <= navRect.right) return;
    nav.scrollLeft += linkRect.left - navRect.left - (navRect.width - linkRect.width) / 2;
  }

  // Na barra horizontal do mobile o link ativo pode começar fora da área
  // visível; centraliza-o para a navegação não esconder onde o operador está.
  useEffect(() => {
    const nav = navRef.current;
    if (!nav) return;
    const centerActive = () => {
      revealNavLink(nav.querySelector<HTMLElement>(".app-nav__link.is-active"));
    };
    centerActive();
    // A fonte de ícones chega depois da primeira pintura e muda a largura dos
    // links; recentraliza quando as fontes terminam de carregar.
    void document.fonts?.ready.then(centerActive);
  }, [location.pathname, location.search]);

  // Tab/Shift+Tab e as setas movem o foco entre os links; o alvo focado também
  // precisa ficar inteiro na faixa rolável.
  function handleNavFocus(event: FocusEvent<HTMLElement>) {
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;
    revealNavLink(target.closest<HTMLElement>(".app-nav__link"));
  }

  useEffect(() => {
    previousPending.current = null;
    lastRequestToastAt.current = 0;
  }, [organizationId]);

  useEffect(() => {
    const total = pendingRequests.data?.total;
    if (total === undefined) return;
    const previous = previousPending.current;
    previousPending.current = total;
    if (previous === null || total <= previous) return;
    const now = Date.now();
    // Evita repetir o aviso quando a contagem oscila em sequência.
    if (now - lastRequestToastAt.current < REQUEST_TOAST_COOLDOWN_MS) return;
    lastRequestToastAt.current = now;
    toast.push({
      title: "Nova solicitação de reserva",
      description: pendingLabel + ". Abra Reservas para responder.",
      tone: "info",
    });
  }, [pendingRequests.data?.total, pendingLabel, toast]);

  return (
    <>
      <aside className="app-sidebar">
        <div className="app-sidebar__top">
          <Link to={brandTarget} className="sidebar-brand">
            <span className="sidebar-brand__word">JOGA</span>
            <span className="sidebar-brand__dot" aria-hidden="true" />
            <span className="sidebar-brand__tag">{area.tag}</span>
            <span className="sr-only"> — início</span>
          </Link>

          <nav
            className="app-nav"
            aria-label="Navegação principal"
            ref={navRef}
            onKeyDown={handleNavKeyDown}
            onFocus={handleNavFocus}
          >
            <div className="app-nav__group">
              <span className="app-nav__group-label">Operação</span>
              <NavLink
                to="/"
                end
                className={({ isActive }) =>
                  isActive ? "app-nav__link is-active" : "app-nav__link"
                }
              >
                <Icon name="corporate_fare" />
                <span>Organizações</span>
              </NavLink>
              {organizationId ? (
                <>
                  <Link
                    to={`/organizations/${organizationId}`}
                    className={panelActive ? "app-nav__link is-active" : "app-nav__link"}
                    aria-current={panelActive ? "page" : undefined}
                  >
                    <Icon name="space_dashboard" />
                    <span>Painel</span>
                  </Link>
                  <Link
                    to={organizationHref("bookings")}
                    className={bookingsActive ? "app-nav__link is-active" : "app-nav__link"}
                    aria-current={bookingsActive ? "page" : undefined}
                  >
                    <Icon name="event_available" />
                    <span>Reservas</span>
                    {pendingCount > 0 ? (
                      <span className="app-nav__badge" aria-label={pendingLabel}>
                        {pendingCount}
                      </span>
                    ) : null}
                  </Link>
                  <Link
                    to={organizationHref("financial")}
                    className={financialActive ? "app-nav__link is-active" : "app-nav__link"}
                    aria-current={financialActive ? "page" : undefined}
                  >
                    <Icon name="account_balance_wallet" />
                    <span>Financeiro</span>
                  </Link>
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
                      <span>Financeiro da plataforma</span>
                    </NavLink>
                    <NavLink
                      to="/admin/insights"
                      className={({ isActive }) =>
                        isActive ? "app-nav__link is-active" : "app-nav__link"
                      }
                    >
                      <Icon name="insights" />
                      <span>Inteligência</span>
                    </NavLink>
                    <NavLink
                      to="/admin/events"
                      className={({ isActive }) =>
                        isActive ? "app-nav__link is-active" : "app-nav__link"
                      }
                    >
                      <Icon name="history" />
                      <span>Eventos</span>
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

        <div className="app-sidebar__footer">
          <NavLink
            to="/settings"
            className={({ isActive }) => (isActive ? "app-nav__link is-active" : "app-nav__link")}
          >
            <Icon name="settings" />
            <span>Configurações</span>
          </NavLink>
          <div className="app-sidebar__user">
            <span className="app-sidebar__avatar" aria-hidden="true">
              {area.initials}
            </span>
            <div className="app-sidebar__identity">
              <p className="app-sidebar__name">Conta autenticada</p>
              <p className="app-sidebar__role">{area.role}</p>
            </div>
          </div>
        </div>
      </aside>

      <header className="app-header">
        <div className="app-header__inner">
          {area.trail.length > 0 ? (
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
          ) : null}

          <div className="app-header__actions">
            <span className="app-header__pill">{area.pill}</span>
            <button
              type="button"
              className="button button--ghost button--compact"
              aria-label={nextThemeLabel}
              title={nextThemeLabel}
              onClick={toggleThemePreference}
            >
              <span className="material-symbols-outlined" aria-hidden="true">
                {effectiveTheme === "dark" ? "light_mode" : "dark_mode"}
              </span>
            </button>
            <NotificationCenter />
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
