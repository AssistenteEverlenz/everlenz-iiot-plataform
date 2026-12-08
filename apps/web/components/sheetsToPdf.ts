/*
 * A4 sheets drawn as SVG (the monthly balance) turned into a PDF file in the browser.
 *
 * Phones do not print a page: their "print" is the share sheet, and a web page cannot reach it
 * through window.print(). So on a phone the page builds the PDF itself and hands the file to the
 * share sheet (navigator.share), from where it goes to WhatsApp, e-mail or the files app.
 *
 * Each sheet is rendered to a canvas at three times its size, with the brand font embedded in the
 * SVG (an SVG drawn as an image cannot reach the page's fonts), and placed as a JPEG on one A4
 * page. The text is not selectable; the sheet looks the same as on paper.
 */

const SCALE = 3;
const A4 = { width: 595.28, height: 841.89 };
const FONT_FILES = [
  ['/fonts/montserrat/montserrat-latin.woff2', 'U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD'],
  ['/fonts/montserrat/montserrat-latin-ext.woff2', 'U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C0, U+2113, U+2C60-2C7F, U+A720-A7FF'],
] as const;

let fontStyle: Promise<string> | null = null;

function toBase64(buffer: ArrayBuffer) {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

/** The Montserrat @font-face rules with the font files inlined, fetched once per page. */
function embeddedFonts() {
  fontStyle ??= Promise.all(
    FONT_FILES.map(async ([url, range]) => {
      const response = await fetch(url);
      if (!response.ok) throw new Error(`fonte ${url}: ${response.status}`);
      const data = toBase64(await response.arrayBuffer());
      return `@font-face{font-family:Montserrat;font-style:normal;font-weight:400 700;src:url(data:font/woff2;base64,${data}) format('woff2');unicode-range:${range};}`;
    }),
  )
    .then((rules) => `<style>${rules.join('')}</style>`)
    .catch((error) => {
      fontStyle = null;
      throw error;
    });
  return fontStyle;
}

async function sheetToJpeg(svg: string, style: string) {
  // The style goes right after the root tag, so the sheet's text finds the brand font.
  const withFont = svg.replace(/^(<svg[^>]*>)/, `$1${style}`);
  const width = Number(/width="(\d+(?:\.\d+)?)"/.exec(svg)?.[1] ?? 794);
  const height = Number(/height="(\d+(?:\.\d+)?)"/.exec(svg)?.[1] ?? 1123);
  const url = URL.createObjectURL(new Blob([withFont], { type: 'image/svg+xml' }));
  try {
    const image = new Image();
    image.decoding = 'sync';
    image.src = url;
    await image.decode();
    // Safari lays out the embedded font a moment after decoding: drawing at once can still use
    // the fallback face.
    await new Promise((resolve) => setTimeout(resolve, 120));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(width * SCALE);
    canvas.height = Math.round(height * SCALE);
    const context = canvas.getContext('2d');
    if (!context) throw new Error('canvas indisponível');
    context.fillStyle = '#FFFFFF';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.9));
    if (!blob) throw new Error('não foi possível desenhar a folha');
    return new Uint8Array(await blob.arrayBuffer());
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** The sheets as one A4 PDF file, ready to share or download. */
export async function sheetsToPdf(svgs: string[], fileName: string, title: string) {
  const [{ PDFDocument }, style] = await Promise.all([import('pdf-lib'), embeddedFonts()]);
  const pdf = await PDFDocument.create();
  pdf.setTitle(title);
  pdf.setCreator('Everlenz IIoT');
  pdf.setProducer('Everlenz IIoT');
  for (const svg of svgs) {
    const jpeg = await pdf.embedJpg(await sheetToJpeg(svg, style));
    const page = pdf.addPage([A4.width, A4.height]);
    page.drawImage(jpeg, { x: 0, y: 0, width: A4.width, height: A4.height });
  }
  const bytes = await pdf.save();
  return new File([bytes as BlobPart], fileName, { type: 'application/pdf' });
}

/**
 * Hands the PDF to the phone's share sheet; where files cannot be shared, downloads it instead.
 * Must run straight from the tap: the share sheet refuses a call that waited for anything.
 */
export function shareOrDownload(file: File, title: string) {
  if (typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] })) {
    return navigator.share({ files: [file], title }).catch((error: unknown) => {
      // Closing the share sheet is a choice, not a failure.
      if (error instanceof DOMException && error.name === 'AbortError') return;
      throw error;
    });
  }
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = file.name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  return Promise.resolve();
}
