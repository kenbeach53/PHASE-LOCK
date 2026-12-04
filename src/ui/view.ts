export type ViewId = 'metronome' | 'orbit' | 'lab';

export interface View {
  id: ViewId;
  el: HTMLElement;
  /** called when the view becomes visible */
  activate(): void;
  /** called when the view is hidden: stop its audio */
  deactivate(): void;
  /** render one animation frame; `now` is audible AudioContext time */
  frame(now: number): void;
  togglePlay(): void;
  /** view-specific keyboard shortcuts; return true when handled */
  onKey?(e: KeyboardEvent): boolean;
}
