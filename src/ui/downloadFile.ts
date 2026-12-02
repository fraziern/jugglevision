/** Offers `text` to the user as a file download. */
export function downloadTextFile(
  fileName: string,
  text: string,
  mimeType = 'application/json',
): void {
  const url = URL.createObjectURL(new Blob([text], { type: mimeType }));
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.append(link);
  link.click();
  link.remove();
  // Revoke after the browser has had the chance to start the download.
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 10_000);
}
