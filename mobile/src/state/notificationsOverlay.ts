/**
 * Central de notificações como overlay global.
 *
 * O id é o mesmo da rota antiga para os links existentes (`go="notifications"`)
 * e o deep link de notificação continuarem válidos. A rota é registrada com
 * `overlay` e o shell nunca a empilha: ela abre como sheet sobre a aba atual.
 */
export const NOTIFICATIONS_OVERLAY_ID = 'notifications';

export const NOTIFICATIONS_OVERLAY_TITLE = 'Notificações';
