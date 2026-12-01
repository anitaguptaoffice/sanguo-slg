/** 底部工具栏「更多」二级收纳（真机 HUD 止血）。 */

export const TOOLBAR_MORE_DRAWER_SELECTOR = '[data-role="toolbar-more-drawer"]';

export function syncToolbarMoreDrawer(
  toolbar: HTMLElement | null | undefined,
  open: boolean,
): void {
  if (!toolbar) return;
  const drawer = toolbar.querySelector<HTMLElement>(TOOLBAR_MORE_DRAWER_SELECTOR);
  const toggle = toolbar.querySelector<HTMLButtonElement>('[data-action="toggle-toolbar-more"]');
  if (!drawer || !toggle) return;
  const focusWasInside = drawer.contains(document.activeElement);
  drawer.classList.toggle("hidden", !open);
  toggle.setAttribute("aria-expanded", open ? "true" : "false");
  if (!open && focusWasInside) toggle.focus({ preventScroll: true });
}

export function isToolbarMoreDrawerOpen(toolbar: HTMLElement | null | undefined): boolean {
  const drawer = toolbar?.querySelector<HTMLElement>(TOOLBAR_MORE_DRAWER_SELECTOR);
  return drawer != null && !drawer.classList.contains("hidden");
}

export function bindToolbarMoreDismissal(toolbar: HTMLElement): () => void {
  const closeOutside = (event: Event) => {
    if (event.target instanceof Node && !toolbar.contains(event.target) && isToolbarMoreDrawerOpen(toolbar)) {
      syncToolbarMoreDrawer(toolbar, false);
    }
  };
  const escape = (event: KeyboardEvent) => {
    if (event.key !== "Escape" || !isToolbarMoreDrawerOpen(toolbar)) return;
    event.preventDefault();
    event.stopPropagation();
    syncToolbarMoreDrawer(toolbar, false);
    toolbar.querySelector<HTMLButtonElement>('[data-action="toggle-toolbar-more"]')?.focus();
  };
  document.addEventListener("pointerdown", closeOutside);
  document.addEventListener("focusin", closeOutside);
  toolbar.addEventListener("keydown", escape);
  return () => {
    document.removeEventListener("pointerdown", closeOutside);
    document.removeEventListener("focusin", closeOutside);
    toolbar.removeEventListener("keydown", escape);
  };
}
