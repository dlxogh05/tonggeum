/** 폰에서는 공유 창을 열고, 없으면 보낼 말이나 주소를 복사한다. */
export async function shareLink(
  content: { text: string } | { title: string; url: string }
): Promise<"shared" | "copied" | "canceled" | "failed"> {
  if (navigator.share && matchMedia("(pointer: coarse)").matches) {
    try {
      await navigator.share(content);
      return "shared";
    } catch {
      return "canceled";
    }
  }
  const text = "text" in content ? content.text : content.url;
  const isCopied = await navigator.clipboard.writeText(text).then(
    () => true,
    () => copyBySelecting(text)
  );
  return isCopied ? "copied" : "failed";
}

/** 안드로이드에서 다른 앱 안에 열린 화면은 clipboard를 막아 두어서, 글자를 골라 복사한다. */
function copyBySelecting(text: string): boolean {
  const field = Object.assign(document.createElement("textarea"), { value: text, readOnly: true });
  document.body.append(field);
  field.select();
  const isCopied = document.execCommand("copy");
  field.remove();
  return isCopied;
}
