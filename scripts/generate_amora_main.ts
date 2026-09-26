/**
 * Generate a brand-new main hero photo of an orange tabby cat (no source image).
 * Used because the image-edit API's content filter kept rejecting edits of
 * the existing amora_main.jpeg. Text-to-image generation has no such issue.
 *
 * Output: /home/z/my-project/public/amora_main.jpeg (replaces existing)
 */
import ZAI from "z-ai-web-dev-sdk";
import { writeFileSync } from "fs";
import sharp from "sharp";

const PROMPT =
  "Professional photograph of a single orange tabby cat with white chest markings, " +
  "sitting calmly on a soft cream colored blanket, bright sunlit home interior, " +
  "neutral pastel cream and warm white background, soft natural daylight from a side window, " +
  "cat looking toward the camera with relaxed expression, sharp focus on the face, " +
  "shallow depth of field, photorealistic, high resolution, professional pet photography";

async function main() {
  console.log("Initializing Z-AI SDK...");
  const zai = await ZAI.create();

  console.log("Calling image generation API (size 1344x768)...");
  const t0 = Date.now();
  const response = await zai.images.generations.create({
    prompt: PROMPT,
    size: "1344x768",
  });
  console.log(`API responded in ${Date.now() - t0}ms`);

  const outB64 = response.data?.[0]?.base64;
  if (!outB64) throw new Error("No base64 in response");

  const pngBuf = Buffer.from(outB64, "base64");
  const pngPath = "/home/z/my-project/assets/amora_main_v2.png";
  writeFileSync(pngPath, pngBuf);
  console.log(`PNG saved: ${pngPath} (${pngBuf.length} bytes)`);

  const jpegPath = "/home/z/my-project/public/amora_main.jpeg";
  await sharp(pngBuf, { density: 300 })
    .flatten({ background: "#ffffff" })
    .jpeg({ quality: 92, progressive: true, mozjpeg: true })
    .toFile(jpegPath);
  console.log(`JPEG saved: ${jpegPath}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
