export interface AppNotice {
  message: string;
  /** Offers to restore the deletion this notice reports. */
  canUndo: boolean;
  /** An earlier deletion still waits for room and can be restored as well. */
  canUndoEarlier: boolean;
}

export type NotifyUser = (message: string | null, options?: { canUndo?: boolean }) => void;
