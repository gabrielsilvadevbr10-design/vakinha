/**
 * Retry generating the main Amora photo with a simpler, more neutral prompt
 * to avoid the content filter that flagged the previous attempt.
 */
import ZAI from "z-ai-web-dev-sdk";
import { readFileSync, writeFileSync } from "fs";
import sharp from "sharp";

const SOURCE = "/home/z/my-project/assets/amora_main.jpeg";
const NAME = "amora_main";

// Simpler, more factual prompt — avoid emotional/intimate phrasing
const PROMPT =
  "Photorealistic studio portrait of an orange tabby cat sitting in a sunlit room, " +
  "neutral cream colored background, soft natural daylight from a window, " +
  "the cat is the same individual as in the reference image with identical orange fur " +
  "and white chest markings, looking toward the camera, sharp focus, shallow depth of field, " +
  "professional photography, high resolution";

async function main() {
  console.log("Initializing Z-AI SDK...");
  const zai = await ZAI.create();

  console.log(`[${NAME}] Reading source: ${SOURCE}`);
  const buf = readFileSync(SOURCE);
  const b64 = buf.toString("base64");
  const dataUrl = `data:image/jpeg;base64,${b64}`;

  console.log(`[${NAME}] Calling image edit API (size 1344x768)...`);
  const t0 = Date.now();
  const response = await zai.images.generations.edit({
    prompt: PROMPT,
    images: [{ url: dataUrl }],
    size: "1344x768",
  });
  console.log(`[${NAME}] API responded in ${Date.now() - t0}ms`);

  const outB64 = response.data?.[0]?.base64;
  if (!outB64) throw new Error(`[${NAME}] No base64 in response`);

  const pngBuf = Buffer.from(outB64, "base64");
  const pngPath = `/home/z/my-project/assets/${NAME}_v2.png`;
  writeFileSync(pngPath, pngBuf);
  console.log(`[${NAME}] PNG saved: ${pngPath} (${pngBuf.length} bytes)`);

  const jpegPath = `/home/z/my-project/public/${NAME}.jpeg`;
  await sharp(pngBuf, { density: 300 })
    .flatten({ background: "#ffffff" })
    .jpeg({ quality: 92, progressive: true, mozjpeg: true })
    .toFile(jpegPath);
  console.log(`[${NAME}] JPEG saved: ${jpegPath}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
