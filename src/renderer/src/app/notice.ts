export interface AppNotice {
  message: string;
  /** Offers to restore the deletion this notice reports. */
  canUndo: boolean;
}

export type NotifyUser = (message: string | null, options?: { canUndo?: boolean }) => void;
