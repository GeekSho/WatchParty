const MOBILE_UA_RE = /Android|iPhone|iPad|iPod|Mobile/i;

type NavigatorWithUAData = Navigator & {
  userAgentData?: { mobile?: boolean };
};

export function canHostStream(): boolean {
  if (typeof window === "undefined" || typeof navigator === "undefined") {
    return false;
  }

  const nav = navigator as NavigatorWithUAData;
  if (nav.userAgentData?.mobile === true || MOBILE_UA_RE.test(navigator.userAgent)) {
    return false;
  }

  return typeof navigator.mediaDevices?.getDisplayMedia === "function";
}
