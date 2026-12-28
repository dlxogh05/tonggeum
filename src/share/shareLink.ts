/** 폰에서는 공유 창을 열고, 없으면 주소를 복사한다. */
export async function shareLink(title: string, url: string): Promise<"shared" | "copied" | "canceled"> {
  if (navigator.share && matchMedia("(pointer: coarse)").matches) {
    try {
      await navigator.share({ title, url });
      return "shared";
    } catch {
      return "canceled";
    }
  }
  await navigator.clipboard.writeText(url);
  return "copied";
}
