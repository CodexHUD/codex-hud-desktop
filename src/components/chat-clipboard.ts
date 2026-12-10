export async function copyChatText(value: string | (() => Promise<string>)) {
  if (
    typeof value === "function" &&
    typeof ClipboardItem !== "undefined" &&
    navigator.clipboard?.write
  ) {
    const content = value().then(
      (text) => new Blob([text], { type: "text/plain" }),
    );
    await navigator.clipboard.write([
      new ClipboardItem({ "text/plain": content }),
    ]);
  } else {
    await navigator.clipboard.writeText(
      typeof value === "string" ? value : await value(),
    );
  }
}
