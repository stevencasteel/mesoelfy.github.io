import { IGameSystem, IInputService } from '@/engine/interfaces';

export class InputSystem implements IGameSystem, IInputService {
  private _cursor = { x: 0, y: 0 };
  private _bounds = { width: 30, height: 20 };

  public isLeftMouseDown: boolean = false;
  private keysDown = new Set<string>();
  private dashRequested: boolean = false;
  private overdriveRequested: boolean = false;
  private clickPending: boolean = false;
  private listenersAttached: boolean = false;

  constructor() {
    this.attachListeners();
  }

  private isEditableTarget(target: EventTarget | null): boolean {
    if (!target || typeof HTMLElement === 'undefined') return false;
    if (!(target instanceof HTMLElement)) return false;
    const tag = target.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || target.isContentEditable;
  }

  private handleMouseDown = (e: MouseEvent): void => {
    if (e.button === 0) {
      this.isLeftMouseDown = true;
      this.clickPending = true;
    } else if (e.button === 1) {
      if (!this.isEditableTarget(e.target)) {
        e.preventDefault();
        this.overdriveRequested = true;
      }
    } else if (e.button === 2) {
      if (!this.isEditableTarget(e.target)) {
        this.dashRequested = true;
      }
    }
  };

  private handleMouseUp = (e: MouseEvent): void => {
    if (e.button === 0) {
      this.isLeftMouseDown = false;
    }
  };

  private handleContextMenu = (e: MouseEvent): void => {
    if (!this.isEditableTarget(e.target)) {
      e.preventDefault();
    }
  };

  private handleKeyDown = (e: KeyboardEvent): void => {
    if (this.isEditableTarget(e.target)) return;

    this.keysDown.add(e.code);

    if (!e.repeat) {
      if (e.code === 'Space') {
        e.preventDefault();
        this.dashRequested = true;
      } else if (e.code === 'KeyQ') {
        this.overdriveRequested = true;
      }
    }
  };

  private handleKeyUp = (e: KeyboardEvent): void => {
    if (this.isEditableTarget(e.target)) return;
    this.keysDown.delete(e.code);
  };

  private handleBlur = (): void => {
    this.isLeftMouseDown = false;
    this.keysDown.clear();
  };

  private attachListeners(): void {
    if (this.listenersAttached || typeof window === 'undefined') return;
    window.addEventListener('mousedown', this.handleMouseDown);
    window.addEventListener('mouseup', this.handleMouseUp);
    window.addEventListener('contextmenu', this.handleContextMenu);
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('blur', this.handleBlur);
    this.listenersAttached = true;
  }

  update(_delta: number, _time: number): void {}

  teardown(): void {
    if (this.listenersAttached && typeof window !== 'undefined') {
      window.removeEventListener('mousedown', this.handleMouseDown);
      window.removeEventListener('mouseup', this.handleMouseUp);
      window.removeEventListener('contextmenu', this.handleContextMenu);
      window.removeEventListener('keydown', this.handleKeyDown);
      window.removeEventListener('keyup', this.handleKeyUp);
      window.removeEventListener('blur', this.handleBlur);
      this.listenersAttached = false;
    }
    this.isLeftMouseDown = false;
    this.dashRequested = false;
    this.overdriveRequested = false;
    this.clickPending = false;
    this.keysDown.clear();
  }

  public updateCursor(x: number, y: number) {
    this._cursor.x = x;
    this._cursor.y = y;
  }

  public updateBounds(width: number, height: number) {
    this._bounds.width = width;
    this._bounds.height = height;
  }

  public getCursor() {
    return this._cursor;
  }

  public getBounds() {
    return this._bounds;
  }

  public consumeDashRequest(): boolean {
    if (!this.dashRequested) return false;
    this.dashRequested = false;
    return true;
  }

  /** Programmatic equivalents of Space / KeyQ (touch UI buttons, tests). */
  public requestDash(): void {
    this.dashRequested = true;
  }

  public requestOverdrive(): void {
    this.overdriveRequested = true;
  }

  public consumeOverdriveRequest(): boolean {
    if (!this.overdriveRequested) return false;
    this.overdriveRequested = false;
    return true;
  }

  public isPressed(action: string): boolean {
    if (action === 'FIRE' || action === 'LEFT_MOUSE') return this.isLeftMouseDown;
    if (action === 'DASH') return this.keysDown.has('Space');
    if (action === 'OVERDRIVE') return this.keysDown.has('KeyQ');
    return this.keysDown.has(action);
  }

  public popClick(): boolean {
    if (!this.clickPending) return false;
    this.clickPending = false;
    return true;
  }
}
