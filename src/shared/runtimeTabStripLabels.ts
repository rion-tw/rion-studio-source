import type { AppLanguage } from "./types";

export type RuntimeTabStripLabels = {
  automaticInputPaused: string;
  automaticInputRestartRequired: string;
  closeWindow: string;
  closeTab: string;
  enterFullscreen: string;
  exitFullscreen: string;
  maximizeWindow: string;
  minimizeWindow: string;
  openLauncher: string;
  openTabMenu: string;
  playingAudio: string;
  restoreWindow: string;
  scrollLeft: string;
  scrollRight: string;
  statusActivating: string;
  statusDegraded: string;
  statusDormant: string;
  statusFailed: string;
  tabMuted: string;
  windowControls: string;
};

const runtimeTabStripTranslations: Record<AppLanguage, RuntimeTabStripLabels> = {
  en: {
    automaticInputPaused: "Automatic input is paused. Complete verification and return to the game to resume automatically.",
    automaticInputRestartRequired: "Automatic input is paused. Restart the role.",
    closeWindow: "Close window",
    closeTab: "Stop and close tab",
    enterFullscreen: "Enter full screen",
    exitFullscreen: "Exit full screen",
    maximizeWindow: "Maximize window",
    minimizeWindow: "Minimize window",
    openLauncher: "Open role or workspace",
    openTabMenu: "Open tab menu",
    playingAudio: "Playing audio",
    restoreWindow: "Restore window",
    scrollLeft: "Scroll tabs left",
    scrollRight: "Scroll tabs right",
    statusActivating: "Starting tab…",
    statusDegraded: "Some features are currently unavailable.",
    statusDormant: "Not started. Select to start this tab.",
    statusFailed: "Couldn’t start this tab. Select to try again.",
    tabMuted: "Tab muted",
    windowControls: "Window controls"
  },
  "zh-TW": {
    automaticInputPaused: "自動輸入已暫停，完成驗證並返回遊戲後將自動恢復。",
    automaticInputRestartRequired: "自動輸入已暫停，需重啟角色。",
    closeWindow: "關閉視窗",
    closeTab: "停止並關閉分頁",
    enterFullscreen: "進入全螢幕",
    exitFullscreen: "離開全螢幕",
    maximizeWindow: "最大化視窗",
    minimizeWindow: "最小化視窗",
    openLauncher: "開啟角色或工作區",
    openTabMenu: "開啟分頁選單",
    playingAudio: "正在播放聲音",
    restoreWindow: "還原視窗",
    scrollLeft: "向左捲動分頁",
    scrollRight: "向右捲動分頁",
    statusActivating: "正在啟動分頁…",
    statusDegraded: "部分功能目前無法使用。",
    statusDormant: "尚未啟動。選取時啟動此分頁。",
    statusFailed: "無法啟動分頁。選取以重試。",
    tabMuted: "分頁已靜音",
    windowControls: "視窗控制項"
  },
  "zh-CN": {
    automaticInputPaused: "自动输入已暂停，完成验证并返回游戏后将自动恢复。",
    automaticInputRestartRequired: "自动输入已暂停，需要重启角色。",
    closeWindow: "关闭窗口",
    closeTab: "停止并关闭标签页",
    enterFullscreen: "进入全屏",
    exitFullscreen: "退出全屏",
    maximizeWindow: "最大化窗口",
    minimizeWindow: "最小化窗口",
    openLauncher: "打开角色或工作区",
    openTabMenu: "打开标签页菜单",
    playingAudio: "正在播放声音",
    restoreWindow: "还原窗口",
    scrollLeft: "向左滚动标签页",
    scrollRight: "向右滚动标签页",
    statusActivating: "正在启动标签页…",
    statusDegraded: "部分功能当前无法使用。",
    statusDormant: "尚未启动。选择时启动此标签页。",
    statusFailed: "无法启动标签页。选择以重试。",
    tabMuted: "标签页已静音",
    windowControls: "窗口控件"
  },
  ja: {
    automaticInputPaused: "自動入力を一時停止しました。認証を完了してゲームに戻ると自動的に再開します。",
    automaticInputRestartRequired: "自動入力を一時停止しました。ロールを再起動してください。",
    closeWindow: "ウインドウを閉じる",
    closeTab: "停止してタブを閉じる",
    enterFullscreen: "フルスクリーンにする",
    exitFullscreen: "フルスクリーンを解除",
    maximizeWindow: "ウインドウを最大化",
    minimizeWindow: "ウインドウを最小化",
    openLauncher: "ロールまたはワークスペースを開く",
    openTabMenu: "タブメニューを開く",
    playingAudio: "音声を再生中",
    restoreWindow: "ウインドウを元に戻す",
    scrollLeft: "タブを左へスクロール",
    scrollRight: "タブを右へスクロール",
    statusActivating: "タブを起動中…",
    statusDegraded: "一部の機能は現在利用できません。",
    statusDormant: "まだ起動していません。選択するとこのタブを起動します。",
    statusFailed: "タブを起動できませんでした。選択すると再試行します。",
    tabMuted: "タブはミュート中",
    windowControls: "ウインドウコントロール"
  }
};

export function runtimeTabStripLabels(language: AppLanguage): RuntimeTabStripLabels {
  return runtimeTabStripTranslations[language] ?? runtimeTabStripTranslations.en;
}
