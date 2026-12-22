import { reloadToLatest, useUpdateStore } from '../../hooks/useVersionCheck';

const MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

/** 화면 위 가운데: 새 버전이 나왔을 때 강력 새로고침을 안내한다 */
export function UpdateBanner() {
  const ready = useUpdateStore((s) => s.ready);
  if (!ready) return null;
  return (
    <div className="pop-in pointer-events-auto fixed top-3 left-1/2 z-[95] flex w-[min(92vw,520px)] -translate-x-1/2 items-center gap-3 rounded-lg border border-[#ffba78]/40 bg-[#2a1c12f2] px-4 py-2.5 shadow-[0_8px_24px_rgb(0_0_0/0.45)]">
      <i className="h-2 w-2 shrink-0 rounded-full bg-[#ffba78] shadow-[0_0_8px_#ffba78]" />
      <p className="min-w-0 flex-1 text-[13px] leading-snug text-text [word-break:keep-all]">
        새 버전이 나왔어요. <b className="font-normal text-[#ffba78]">강력 새로고침</b>
        <span className="text-muted"> ({MAC ? 'Cmd + Shift + R' : 'Ctrl + Shift + R'})</span>해서 새 버전으로 플레이해 주세요.
      </p>
      <button
        onClick={() => void reloadToLatest()}
        className="shrink-0 rounded-md bg-[#ffba78] px-3 py-1 text-xs text-[#2a1c12] outline-none hover:brightness-110"
      >
        새로고침
      </button>
    </div>
  );
}
