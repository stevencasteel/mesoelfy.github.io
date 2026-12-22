export const DOM_ID = {
  APP_ROOT: 'global-app-root',
  LAB_PARAMS: 'lab-params',
} as const;

export const DOM_ATTR = {
  INTERACTIVE: 'data-interactive'
} as const;

/** Window event: the dashboard moved or rescaled, so measured hit-boxes must be refreshed. */
export const LAYOUT_EVENT = 'meso:layout';
/** Window event: a (new) engine has booted, so windows and hit zones must register with it. */
export const ENGINE_READY_EVENT = 'meso:engine-ready';
