/**
 * Re-encode a single task photo before sending it. Canvas output strips the
 * original file metadata and keeps the request below the chat JSON budget.
 */
export async function prepareAthenaPhoto(file: File): Promise<string> {
  if (file.size > 20 * 1024 * 1024) throw new Error("Choose a photo smaller than 20 MB.");
  const objectUrl = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = objectUrl;
    await image.decode();
    const scale = Math.min(1, 1280 / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("This browser could not prepare the photo.");
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    for (const quality of [0.82, 0.65, 0.45]) {
      const dataUrl = canvas.toDataURL("image/jpeg", quality);
      const data = dataUrl.slice("data:image/jpeg;base64,".length);
      if (dataUrl.startsWith("data:image/jpeg;base64,") && data.length <= 700_000) return data;
    }
    throw new Error("Choose a smaller photo.");
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
