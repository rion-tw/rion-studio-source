import type { AppLanguage } from "../../shared/types";

export type DesktopNotificationContent =
  | Readonly<{ kind: "roleCrashed"; roleName: string }>
  | Readonly<{ kind: "macroFailed"; macroName: string }>
  | Readonly<{ kind: "timerElapsed"; roleName: string; minutes: number }>
  | Readonly<{ kind: "downloadFinished"; fileName: string }>
  | Readonly<{ kind: "downloadFailed"; fileName: string }>
  | Readonly<{ kind: "breakReminder"; minutes: number }>
  | Readonly<{ kind: "test" }>;

export interface NativeNotification {
  on: ((event: "click" | "close", listener: () => void) => unknown) &
    ((event: "failed", listener: (event: unknown, error: string) => void) => unknown);
  show: () => void;
}

export interface DesktopNotificationsInput {
  readonly create: (options: { title: string; body: string }) => NativeNotification;
  readonly isSupported: () => boolean;
  readonly onError: (error: Error, content: DesktopNotificationContent) => void;
}

type Text = readonly [title: string, body: string];

/** An unreferenced native notification loses its click handler. */
const RETAINED_NOTIFICATION_LIMIT = 20;

function text(language: AppLanguage, content: DesktopNotificationContent): Text {
  const index = ({ "zh-TW": 0, "zh-CN": 1, ja: 2, en: 3 } as const)[language];
  const pick = (...options: readonly [Text, Text, Text, Text]) => options[index];
  switch (content.kind) {
    case "roleCrashed": {
      const { roleName } = content;
      return pick(
        [`「${roleName}」的遊戲頁面已停止`, "請到主視窗重新載入或重新啟動。"],
        [`「${roleName}」的游戏页面已停止`, "请到主窗口重新加载或重新启动。"],
        [`「${roleName}」のゲームページが停止しました`, "メインウインドウで再読み込みまたは再起動してください。"],
        [`${roleName}'s game page stopped`, "Reload or restart it from the main window."]
      );
    }
    case "macroFailed": {
      const { macroName } = content;
      return pick(
        [`巨集「${macroName}」已停止`, "執行時發生錯誤，原因請看執行紀錄。"],
        [`宏「${macroName}」已停止`, "运行时发生错误，原因请看运行记录。"],
        [`マクロ「${macroName}」が停止しました`, "実行中にエラーが発生しました。実行履歴で原因を確認できます。"],
        [`Macro “${macroName}” stopped`, "It ran into an error. See its run history for the reason."]
      );
    }
    case "timerElapsed": {
      const { minutes, roleName } = content;
      return pick(
        ["時間到", `「${roleName}」的 ${minutes} 分鐘計時已結束。`],
        ["时间到", `「${roleName}」的 ${minutes} 分钟计时已结束。`],
        ["時間です", `「${roleName}」の ${minutes} 分タイマーが終了しました。`],
        ["Time's up", `${roleName}'s ${minutes}-minute timer finished.`]
      );
    }
    case "downloadFailed": {
      const { fileName } = content;
      return pick(
        ["下載沒有完成", `「${fileName}」下載中斷，請到網頁再試一次。`],
        ["下载没有完成", `「${fileName}」下载中断，请到网页再试一次。`],
        ["ダウンロードできませんでした", `「${fileName}」が中断されました。ページでもう一度お試しください。`],
        ["Download didn't finish", `${fileName} was interrupted. Try again from the page.`]
      );
    }
    case "downloadFinished": {
      const { fileName } = content;
      return pick(
        ["下載完成", fileName],
        ["下载完成", fileName],
        ["ダウンロードが完了しました", fileName],
        ["Download finished", fileName]
      );
    }
    case "breakReminder": {
      const { minutes } = content;
      return pick(
        ["休息一下吧", `你已經連續玩了 ${minutes} 分鐘。`],
        ["休息一下吧", `你已经连续玩了 ${minutes} 分钟。`],
        ["少し休憩しましょう", `${minutes} 分続けてプレイしています。`],
        ["Time for a break", `You have been playing for ${minutes} minutes.`]
      );
    }
    case "test":
      return pick(
        ["Rion Studio 的通知", "看到這則訊息，代表通知可以正常顯示。"],
        ["Rion Studio 的通知", "看到这条消息，说明通知可以正常显示。"],
        ["Rion Studio の通知", "このメッセージが見えていれば、通知は正常です。"],
        ["Rion Studio notifications", "Seeing this message means notifications work."]
      );
  }
}

export class DesktopNotifications {
  readonly #input: DesktopNotificationsInput;
  readonly #retained = new Set<NativeNotification>();

  constructor(input: DesktopNotificationsInput) {
    this.#input = input;
  }

  show(language: AppLanguage, content: DesktopNotificationContent, onClick: () => void): void {
    if (!this.#input.isSupported()) {
      this.#input.onError(new Error("This system does not support notifications."), content);
      return;
    }
    const [title, body] = text(language, content);
    const notification = this.#input.create({ title, body });
    const release = () => { this.#retained.delete(notification); };
    notification.on("click", () => { release(); onClick(); });
    notification.on("close", release);
    notification.on("failed", (_event, error) => {
      release();
      this.#input.onError(new Error(error || "The system rejected the notification."), content);
    });
    this.#retained.add(notification);
    for (const oldest of this.#retained) {
      if (this.#retained.size <= RETAINED_NOTIFICATION_LIMIT) break;
      this.#retained.delete(oldest);
    }
    notification.show();
  }

  dispose(): void {
    this.#retained.clear();
  }
}
