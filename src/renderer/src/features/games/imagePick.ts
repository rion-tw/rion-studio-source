import { type ChangeEvent, useEffect, useState } from "react";

import { LatestRequestGate } from "../../app/operationState";

export interface ImagePick {
  /** Drops the image that is still being processed, e.g. because the field was cleared. */
  cancel: () => void;
  isProcessing: boolean;
  pick: (event: ChangeEvent<HTMLInputElement>) => Promise<void>;
}

/**
 * Converts a picked image file for an editor field. Decoding time depends on
 * the file, so only the latest pick may update the form or report an error.
 */
export function useImagePick<T>(
  processImage: (file: File) => Promise<T>,
  onPicked: (image: T) => void,
  onError: (error: unknown | null) => void
): ImagePick {
  const [requests] = useState(() => new LatestRequestGate());
  const [isProcessing, setIsProcessing] = useState(false);
  useEffect(() => () => requests.invalidate(), [requests]);

  async function pick(event: ChangeEvent<HTMLInputElement>): Promise<void> {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;
    const request = requests.begin();
    setIsProcessing(true);
    try {
      const image = await processImage(file);
      if (!requests.isCurrent(request)) return;
      onPicked(image);
      onError(null);
    } catch (error) {
      if (requests.isCurrent(request)) onError(error);
    } finally {
      if (requests.isCurrent(request)) setIsProcessing(false);
    }
  }

  function cancel(): void {
    requests.invalidate();
    setIsProcessing(false);
  }

  return { cancel, isProcessing, pick };
}

export function loadImageFile(file: File, failureMessage: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(image);
    };
    image.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error(failureMessage));
    };
    image.src = objectUrl;
  });
}
